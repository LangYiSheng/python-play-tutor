"""Chapter funnel and assessment grading computations for course insights."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from types import SimpleNamespace
from typing import TypedDict

from app.assessment_grades import evaluate_assessment_summary, resolve_assessment_state
from app.models import Activity, Chapter, Classroom, Material, MaterialChapter

STAGES: tuple[str, ...] = ("reading", "objective", "programming", "assessment")


class StageCounts(TypedDict):
    completed: int
    total: int


class ChapterStageCounts(TypedDict):
    task_count: int
    completed: int
    total: int


class ChapterFunnelItem(TypedDict):
    id: int
    title: str
    order_index: int
    threshold_stars: int
    required_max_stars: int
    average_stars: float | None
    unlocked_boss_count: int
    open_classrooms: int
    target_students: int
    stages: dict[str, ChapterStageCounts]


class ClassroomChapterProgressItem(TypedDict):
    classroom_id: int
    classroom_name: str
    student_count: int
    chapter_id: int
    chapter_title: str
    chapter_order: int
    stages: dict[str, ChapterStageCounts]


class AssessmentAverageItem(TypedDict):
    activity_id: str
    title: str
    chapter_id: int
    chapter_title: str
    expected_students: int
    tested_students: int
    graded_students: int
    average_score: float | None
    pass_count: int
    pass_rate: float | None


class AssessmentSummary(TypedDict):
    expected: int
    submitted: int
    graded: int
    grading: int
    attention: int
    reopened: int
    average_score: float | None
    pass_count: int


class CompletionSummary(TypedDict):
    required_completed: int
    required_total: int
    open_classroom_count: int
    by_stage: dict[str, StageCounts]


@dataclass
class ProgressComputation:
    stage_totals: dict[str, StageCounts]
    chapter_items: list[ChapterFunnelItem]
    assessment_averages: list[AssessmentAverageItem]
    classroom_chapters: list[ClassroomChapterProgressItem]
    assessment_summary: AssessmentSummary
    room_req_completed: Counter[int]
    room_req_total: Counter[int]
    room_exam_submitted: Counter[int]
    room_exam_expected: Counter[int]
    room_scores: dict[int, list[int]]
    student_req_completed: Counter[tuple[int, int]]
    student_req_total: Counter[tuple[int, int]]
    student_below_threshold: Counter[tuple[int, int]]
    student_threshold_chapters: Counter[tuple[int, int]]


def _evaluate_paper(
    attempt: SimpleNamespace | None,
    fixed_qids: list[str],
    binding_valid: bool,
    room_id: int,
    uid: int,
    act_id: str,
    assessment_sub_status: dict[tuple[int, int, str, str, str], str],
) -> tuple[str, int | None]:
    if attempt and attempt.state == "reopened":
        return "reopened", None
    sub_by_qid_sid: dict[tuple[str, str], str | None] = {}
    if attempt and attempt.state == "submitted":
        for qid, sid in (attempt.submission_ids or {}).items():
            if sid:
                sub_by_qid_sid[(qid, sid)] = assessment_sub_status.get((room_id, uid, act_id, qid, sid))
    qids, statuses_by_qid, locked = resolve_assessment_state(
        attempt.state if attempt else None,
        attempt.question_ids if attempt else None,
        attempt.submission_ids if attempt else None,
        fixed_qids,
        {},
        binding_valid=binding_valid,
        submission_status_by_qid_sid=sub_by_qid_sid,
    )
    summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=locked)
    return summary["status"], summary["score"]


def compute_chapter_and_assessment_progress(
    *,
    scoped_rooms: list[Classroom],
    chapters: list[Chapter],
    open_chapter_ids_by_room: dict[int, set[int]],
    roster_by_room: dict[int, set[int]],
    chapter_materials: dict[int, list[tuple[MaterialChapter, Material]]],
    published_by_chapter: dict[int, list[Activity]],
    ready_qids_by_activity: dict[str, list[str]],
    binding_valid_by_activity: dict[str, bool],
    unlocked: set[tuple[int, int, int]],
    bests: dict[tuple[int, str, int], int],
    attempts_by_key: dict[tuple[int, str, int], SimpleNamespace],
    assessment_sub_status: dict[tuple[int, int, str, str, str], str],
) -> ProgressComputation:
    stage_totals: dict[str, StageCounts] = {stage: {"completed": 0, "total": 0} for stage in STAGES}
    chapter_items: list[ChapterFunnelItem] = []
    assessment_averages: list[AssessmentAverageItem] = []
    classroom_chapters: list[ClassroomChapterProgressItem] = []
    room_req_completed: Counter[int] = Counter()
    room_req_total: Counter[int] = Counter()
    room_exam_submitted: Counter[int] = Counter()
    room_exam_expected: Counter[int] = Counter()
    room_scores: dict[int, list[int]] = defaultdict(list)
    student_req_completed: Counter[tuple[int, int]] = Counter()
    student_req_total: Counter[tuple[int, int]] = Counter()
    student_below_threshold: Counter[tuple[int, int]] = Counter()
    student_threshold_chapters: Counter[tuple[int, int]] = Counter()

    exam_expected = exam_submitted = exam_graded = exam_grading = exam_attention = exam_reopened = exam_pass = 0
    all_scores: list[int] = []

    for chapter in chapters:
        cid = chapter.id
        open_rooms = [room for room in scoped_rooms if cid in open_chapter_ids_by_room[room.id]]
        target_students = sum(len(roster_by_room[room.id]) for room in open_rooms)

        req_readings = [(link, mat) for link, mat in chapter_materials[cid] if link.task_role == "required"]
        req_objective = [
            act
            for act in published_by_chapter[cid]
            if act.kind == "practice"
            and act.content.get("practice_kind", "objective") != "programming"
            and act.content.get("required", True)
        ]
        req_programming = [
            act
            for act in published_by_chapter[cid]
            if act.kind == "practice"
            and act.content.get("practice_kind") == "programming"
            and act.content.get("required", True)
        ]
        assessments = sorted(
            (act for act in published_by_chapter[cid] if act.kind == "assessment"),
            key=lambda act: (act.content.get("order_index", 0), act.id),
        )
        tested: Counter[str] = Counter()
        grades: dict[str, list[int]] = defaultdict(list)

        ch_stages: dict[str, ChapterStageCounts] = {
            "reading": {"task_count": len(req_readings), "completed": 0, "total": len(req_readings) * target_students},
            "objective": {"task_count": len(req_objective), "completed": 0, "total": len(req_objective) * target_students},
            "programming": {
                "task_count": len(req_programming),
                "completed": 0,
                "total": len(req_programming) * target_students,
            },
            "assessment": {"task_count": len(assessments), "completed": 0, "total": len(assessments) * target_students},
        }

        required_count = len(req_readings) + len(req_objective) + len(req_programming)
        override = (chapter.content or {}).get("boss_star_threshold")
        threshold = 2 * required_count if override is None else min(override, 3 * required_count)
        task_keys = [f"reading:{cid}:{m.id}" for link, m in chapter_materials[cid] if link.task_role in {"required", "optional"}]
        task_keys.extend(a.id for a in published_by_chapter[cid] if a.kind == "practice")
        total_stars = unlocked_count = 0
        chapter_req_count = (
            len(req_readings) + len(req_objective) + len(req_programming) + len(assessments)
        )
        for room in open_rooms:
            roster = roster_by_room[room.id]
            for uid in roster:
                student_key = (room.id, uid)
                student_req_total[student_key] += chapter_req_count
                earned = sum(bests.get((room.id, task, uid), 0) for task in task_keys)
                total_stars += earned
                is_unlocked = (room.id, cid, uid) in unlocked or earned >= threshold
                unlocked_count += is_unlocked
                if threshold > 0:
                    student_threshold_chapters[student_key] += 1
                    if not is_unlocked:
                        student_below_threshold[student_key] += 1
            n_students = len(roster)
            room_stages: dict[str, ChapterStageCounts] = {
                stage: {
                    "task_count": counts["task_count"],
                    "completed": 0,
                    "total": counts["task_count"] * n_students,
                }
                for stage, counts in ch_stages.items()
            }
            room_req_total[room.id] += chapter_req_count * n_students
            room_exam_expected[room.id] += len(assessments) * n_students
            exam_expected += len(assessments) * n_students

            for _link, mat in req_readings:
                done = 0
                for uid in roster:
                    if bests.get((room.id, f"reading:{cid}:{mat.id}", uid), 0) >= 1:
                        done += 1
                        student_req_completed[(room.id, uid)] += 1
                room_stages["reading"]["completed"] += done

            for stage_key, group in (("objective", req_objective), ("programming", req_programming)):
                for act in group:
                    done = 0
                    for uid in roster:
                        if bests.get((room.id, act.id, uid), 0) >= 1:
                            done += 1
                            student_req_completed[(room.id, uid)] += 1
                    room_stages[stage_key]["completed"] += done

            for act in assessments:
                fixed = ready_qids_by_activity[act.id]
                b_valid = binding_valid_by_activity.get(act.id, True)
                done = 0
                for uid in roster:
                    key = (room.id, act.id, uid)
                    status, score = _evaluate_paper(
                        attempts_by_key.get(key),
                        fixed,
                        b_valid,
                        room.id,
                        uid,
                        act.id,
                        assessment_sub_status,
                    )
                    if status != "draft":
                        tested[act.id] += 1
                        exam_submitted += 1
                        room_exam_submitted[room.id] += 1
                    if status == "graded" and score is not None:
                        done += 1
                        student_req_completed[(room.id, uid)] += 1
                        grades[act.id].append(score)
                        exam_graded += 1
                        all_scores.append(score)
                        room_scores[room.id].append(score)
                        if score >= 60:
                            exam_pass += 1
                    elif status == "grading":
                        exam_grading += 1
                    elif status == "reopened":
                        exam_reopened += 1
                    elif status == "attention":
                        exam_attention += 1
                room_stages["assessment"]["completed"] += done

            for stage, counts in room_stages.items():
                ch_stages[stage]["completed"] += counts["completed"]
                room_req_completed[room.id] += counts["completed"]
            classroom_chapters.append(
                {
                    "classroom_id": room.id,
                    "classroom_name": room.name,
                    "student_count": n_students,
                    "chapter_id": cid,
                    "chapter_title": chapter.title,
                    "chapter_order": chapter.order_index,
                    "stages": room_stages,
                }
            )

        for act in assessments:
            scores = grades[act.id]
            passed = sum(score >= 60 for score in scores)
            assessment_averages.append(
                {
                    "activity_id": act.id,
                    "title": act.title,
                    "chapter_id": cid,
                    "chapter_title": chapter.title,
                    "expected_students": target_students,
                    "tested_students": tested[act.id],
                    "graded_students": len(scores),
                    "average_score": round(sum(scores) / len(scores), 1) if scores else None,
                    "pass_count": passed,
                    "pass_rate": round(100 * passed / len(scores), 1) if scores else None,
                }
            )

        for stage in STAGES:
            stage_totals[stage]["completed"] += ch_stages[stage]["completed"]
            stage_totals[stage]["total"] += ch_stages[stage]["total"]

        chapter_items.append(
            {
                "id": cid,
                "title": chapter.title,
                "order_index": chapter.order_index,
                "threshold_stars": threshold,
                "required_max_stars": 3 * required_count,
                "average_stars": round(total_stars / target_students, 1) if target_students else None,
                "unlocked_boss_count": unlocked_count,
                "open_classrooms": len(open_rooms),
                "target_students": target_students,
                "stages": ch_stages,
            }
        )

    assessment_summary: AssessmentSummary = {
        "expected": exam_expected,
        "submitted": exam_submitted,
        "graded": exam_graded,
        "grading": exam_grading,
        "attention": exam_attention, "reopened": exam_reopened,
        "average_score": round(sum(all_scores) / len(all_scores), 1) if all_scores else None,
        "pass_count": exam_pass,
    }
    return ProgressComputation(
        stage_totals=stage_totals,
        chapter_items=chapter_items,
        assessment_averages=assessment_averages,
        classroom_chapters=classroom_chapters,
        assessment_summary=assessment_summary,
        room_req_completed=room_req_completed,
        room_req_total=room_req_total,
        room_exam_submitted=room_exam_submitted,
        room_exam_expected=room_exam_expected,
        room_scores=room_scores,
        student_req_completed=student_req_completed,
        student_req_total=student_req_total,
        student_below_threshold=student_below_threshold,
        student_threshold_chapters=student_threshold_chapters,
    )
