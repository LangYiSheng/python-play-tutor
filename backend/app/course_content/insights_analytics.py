"""Batch course-level analytics for the teacher insights dashboard without N+1 queries."""
from collections import Counter, defaultdict
from types import SimpleNamespace
from typing import Any, TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session, lazyload

from app.assessment_grades import (
    ACCEPTED,
    GRADED,
    evaluate_assessment_summary,
    practice_completed,
    resolve_assessment_state,
)
from app.auth import as_utc
from app.chapter_tasks.rules import reading_task
from app.course_content.analytics_scope import formal_students
from app.course_content.learning import bound_activity_questions_batch
from app.integration_models import AssistantSession
from app.material_blocks.models import MaterialExerciseAttempt
from app.models import (
    Activity,
    ActivityProgress,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    Classroom,
    CourseInstance,
    LearningRecord,
    Material,
    MaterialChapter,
    MaterialParticipation,
    Membership,
    PracticeSession,
    Question,
    QuestionChapter,
    Submission,
    now,
)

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
    open_classrooms: int
    target_students: int
    stages: dict[str, ChapterStageCounts]


class ClassroomInsightItem(TypedDict):
    id: int
    name: str
    student_count: int
    active_students: int
    open_chapters: int
    total_chapters: int
    required_completed: int
    required_total: int
    assessment_submitted: int
    assessment_expected: int
    average_score: float | None
    assistant_messages: int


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


class DifficultQuestionItem(TypedDict):
    question_id: str
    title: str
    kind: str
    chapter_title: str | None
    attempts: int
    learners: int
    failed_attempts: int
    accepted_learners: int
    appended_count: int


class AssistantHotspotItem(TypedDict):
    key: str
    kind: str
    title: str
    chapter_title: str | None
    learners: int
    sessions: int
    messages: int


class AssessmentSummary(TypedDict):
    expected: int
    submitted: int
    graded: int
    grading: int
    attention: int
    average_score: float | None
    pass_count: int


class CompletionSummary(TypedDict):
    required_completed: int
    required_total: int
    open_classroom_count: int
    by_stage: dict[str, StageCounts]


class CourseInsightsExtras(TypedDict):
    active_students: int
    assistant_students: int
    completion: CompletionSummary
    assessment_summary: AssessmentSummary
    assessment_averages: list[AssessmentAverageItem]
    classroom_chapters: list[ClassroomChapterProgressItem]
    chapters: list[ChapterFunnelItem]
    classrooms: list[ClassroomInsightItem]
    difficult_questions: list[DifficultQuestionItem]
    assistant_hotspots: list[AssistantHotspotItem]


def _practice_completed(
    activity: Activity,
    session_items: list | None,
    accepted_qids: set[str],
    fixed_qids: list[str],
    *,
    binding_valid: bool = True,
) -> bool:
    return practice_completed(
        activity.content.get("practice_rules"),
        session_items,
        accepted_qids,
        fixed_qids,
        binding_valid=binding_valid,
    )


def _evaluate_paper(
    attempt: SimpleNamespace | None,
    fixed_qids: list[str],
    binding_valid: bool,
    room_id: int,
    uid: int,
    act_id: str,
    assessment_sub_status: dict[tuple[int, int, str, str, str], str],
    legacy_status_by_qid: dict[str, str],
) -> tuple[str, int | None]:
    sub_by_qid_sid: dict[tuple[str, str], str | None] = {}
    if attempt and attempt.state in {"submitted", "legacy"}:
        for qid, sid in (attempt.submission_ids or {}).items():
            if sid:
                sub_by_qid_sid[(qid, sid)] = assessment_sub_status.get((room_id, uid, act_id, qid, sid))
    qids, statuses_by_qid, locked, _ = resolve_assessment_state(
        attempt.state if attempt else None,
        attempt.question_ids if attempt else None,
        attempt.submission_ids if attempt else None,
        fixed_qids,
        {},
        legacy_status_by_qid,
        binding_valid=binding_valid,
        submission_status_by_qid_sid=sub_by_qid_sid,
    )
    summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=locked)
    return summary["status"], summary["score"]


def build_course_insights_extras(db: Session, course: CourseInstance) -> CourseInsightsExtras:
    course_id = course.id
    teacher_id = course.teacher_id
    students = formal_students()
    all_rooms = list(db.scalars(select(Classroom).where(
        Classroom.course_id == course_id, Classroom.status.in_(("active", "archived"))
    ).order_by(Classroom.id)))
    all_room_ids = [room.id for room in all_rooms]
    active_rooms = [room for room in all_rooms if room.status == "active"]
    active_room_ids = [room.id for room in active_rooms]

    roster_by_room: dict[int, set[int]] = defaultdict(set)
    if active_room_ids:
        member_rows = db.execute(
            select(Membership.classroom_id, Membership.user_id).where(
                Membership.classroom_id.in_(active_room_ids),
                Membership.user_id.in_(students),
            )
        )
        for room_id, uid in member_rows:
            roster_by_room[room_id].add(uid)

    chapters = list(
        db.scalars(
            select(Chapter)
            .where(
                Chapter.course_instance_id == course_id,
                Chapter.owner_id.is_(None) | (Chapter.owner_id == teacher_id),
            )
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    chapter_titles = {c.id: c.title for c in chapters}
    current_time = now()

    open_chapter_ids_by_room: dict[int, set[int]] = defaultdict(set)
    if active_room_ids and chapters:
        valid_chapter_ids = {c.id for c in chapters}
        for release in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id.in_(active_room_ids))):
            if (
                release.chapter_id in valid_chapter_ids
                and release.status == "published"
                and (release.opens_at is None or as_utc(release.opens_at) <= current_time)
            ):
                open_chapter_ids_by_room[release.classroom_id].add(release.chapter_id)

    chapter_materials: dict[int, list[tuple[MaterialChapter, Material]]] = defaultdict(list)
    if chapters:
        mat_rows = db.execute(
            select(MaterialChapter, Material)
            .join(Material, Material.id == MaterialChapter.material_id)
            .where(
                MaterialChapter.chapter_id.in_([c.id for c in chapters]),
                Material.course_instance_id == course_id,
                Material.owner_id.is_(None) | (Material.owner_id == teacher_id),
            )
            .order_by(MaterialChapter.order_index, Material.id)
        )
        for link, material in mat_rows:
            chapter_materials[link.chapter_id].append((link, material))

    activities = list(
        db.scalars(
            select(Activity)
            .options(lazyload(Activity.resources))
            .where(
                Activity.course_instance_id == course_id,
                Activity.owner_id.is_(None) | (Activity.owner_id == teacher_id),
                Activity.kind.in_(("practice", "assessment")),
            )
        )
    )
    published_by_chapter: dict[int, list[Activity]] = defaultdict(list)
    for act in activities:
        if act.content.get("published", True):
            published_by_chapter[act.chapter_id].append(act)

    ready_qids_by_activity, binding_valid_by_activity = bound_activity_questions_batch(
        db, activities, course_id=course_id, teacher_id=teacher_id
    )
    assessment_activity_ids = set(
        db.scalars(
            select(Activity.id)
            .where(Activity.course_instance_id == course_id, Activity.kind == "assessment")
            .execution_options(include_deleted=True)
        )
    )

    active_learners_by_room: dict[int, set[int]] = defaultdict(set)
    reading_evidence: dict[tuple[int, int, int, int], dict[str, Any]] = {}
    if active_room_ids:
        for mp in db.scalars(
            select(MaterialParticipation).where(
                MaterialParticipation.classroom_id.in_(active_room_ids),
                MaterialParticipation.user_id.in_(students),
            )
        ):
            reading_evidence[(mp.classroom_id, mp.chapter_id, mp.material_id, mp.user_id)] = mp.evidence
            if mp.user_id in roster_by_room[mp.classroom_id]:
                active_learners_by_room[mp.classroom_id].add(mp.user_id)
        for model in (ActivityProgress, LearningRecord, PracticeSession, AssessmentAttempt):
            for room_id, uid in db.execute(
                select(model.classroom_id, model.user_id).where(
                    model.classroom_id.in_(active_room_ids),
                    model.user_id.in_(students),
                )
            ):
                if uid in roster_by_room[room_id]:
                    active_learners_by_room[room_id].add(uid)

    practice_sessions: dict[tuple[int, str, int], list] = {}
    appended_by_qid: Counter[str] = Counter()
    if all_room_ids:
        for room_id, act_id, uid, items in db.execute(
            select(
                PracticeSession.classroom_id,
                PracticeSession.activity_id,
                PracticeSession.user_id,
                PracticeSession.items,
            ).where(
                PracticeSession.classroom_id.in_(all_room_ids),
                PracticeSession.user_id.in_(students),
            )
        ):
            if room_id in roster_by_room:
                practice_sessions[(room_id, act_id, uid)] = items
            for item in items:
                if item.get("appended"):
                    appended_by_qid[str(item.get("question_id", ""))] += 1

    attempts_by_key: dict[tuple[int, str, int], SimpleNamespace] = {}
    if active_room_ids:
        for room_id, act_id, uid, state, qids, sub_ids in db.execute(
            select(
                AssessmentAttempt.classroom_id,
                AssessmentAttempt.activity_id,
                AssessmentAttempt.user_id,
                AssessmentAttempt.state,
                AssessmentAttempt.question_ids,
                AssessmentAttempt.submission_ids,
            ).where(
                AssessmentAttempt.classroom_id.in_(active_room_ids),
                AssessmentAttempt.user_id.in_(students),
            )
        ):
            attempts_by_key[(room_id, act_id, uid)] = SimpleNamespace(
                state=state, question_ids=qids, submission_ids=sub_ids
            )

    assessment_sub_status: dict[tuple[int, int, str, str, str], str] = {}
    accepted_qids_by_key: dict[tuple[int, str, int], set[str]] = defaultdict(set)
    legacy_paper_rows: dict[tuple[int, str, int], dict[str, str]] = defaultdict(dict)
    question_attempts: Counter[str] = Counter()
    question_failed: Counter[str] = Counter()
    question_learners: dict[str, set[int]] = defaultdict(set)
    question_accepted_learners: dict[str, set[int]] = defaultdict(set)

    if all_room_ids:
        for room_id, uid, qid, correct in db.execute(
            select(MaterialExerciseAttempt.classroom_id, MaterialExerciseAttempt.user_id,
                   MaterialExerciseAttempt.question_id, MaterialExerciseAttempt.is_correct).where(
                MaterialExerciseAttempt.classroom_id.in_(all_room_ids),
                MaterialExerciseAttempt.user_id.in_(students),
            )
        ):
            if room_id in roster_by_room and uid in roster_by_room[room_id]:
                active_learners_by_room[room_id].add(uid)
            question_attempts[qid] += 1
            question_learners[qid].add(uid)
            if correct:
                question_accepted_learners[qid].add(uid)
            else:
                question_failed[qid] += 1
        fb_source = Submission.feedback["source"].as_string()
        for sub_id, room_id, act_id, uid, qid, mode, status, source in db.execute(
            select(
                Submission.id,
                Submission.classroom_id,
                Submission.activity_id,
                Submission.user_id,
                Submission.question_id,
                Submission.mode,
                Submission.status,
                fb_source,
            )
            .where(
                Submission.classroom_id.in_(all_room_ids),
                Submission.user_id.in_(students),
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ):
            if mode != "submit":
                continue
            if room_id in roster_by_room and uid in roster_by_room[room_id]:
                active_learners_by_room[room_id].add(uid)
            key = (room_id, act_id, uid)
            if source != "browser_practice" and act_id in assessment_activity_ids:
                assessment_sub_status[(room_id, uid, act_id, qid, sub_id)] = status
                legacy_paper_rows[key].setdefault(qid, status)
            if status not in GRADED:
                continue
            if status in ACCEPTED:
                accepted_qids_by_key[key].add(qid)
                question_accepted_learners[qid].add(uid)
            else:
                question_failed[qid] += 1
            question_attempts[qid] += 1
            question_learners[qid].add(uid)

    stage_totals: dict[str, StageCounts] = {stage: {"completed": 0, "total": 0} for stage in STAGES}
    chapter_items: list[ChapterFunnelItem] = []
    assessment_averages: list[AssessmentAverageItem] = []
    classroom_chapters: list[ClassroomChapterProgressItem] = []
    room_req_completed: Counter[int] = Counter()
    room_req_total: Counter[int] = Counter()
    room_exam_submitted: Counter[int] = Counter()
    room_exam_expected: Counter[int] = Counter()
    room_scores: dict[int, list[int]] = defaultdict(list)

    exam_expected = 0
    exam_submitted = 0
    exam_graded = 0
    exam_grading = 0
    exam_attention = 0
    exam_pass = 0
    all_scores: list[int] = []

    for chapter in chapters:
        cid = chapter.id
        open_rooms = [room for room in active_rooms if cid in open_chapter_ids_by_room[room.id]]
        target_students = sum(len(roster_by_room[room.id]) for room in open_rooms)

        req_readings = [(link, mat) for link, mat in chapter_materials[cid] if link.required]
        req_objective = [
            act for act in published_by_chapter[cid]
            if act.kind == "practice" and act.content.get("practice_kind", "objective") != "programming" and act.content.get("required", True)
        ]
        req_programming = [
            act for act in published_by_chapter[cid]
            if act.kind == "practice" and act.content.get("practice_kind") == "programming" and act.content.get("required", True)
        ]
        assessments = sorted((act for act in published_by_chapter[cid] if act.kind == "assessment"),
                             key=lambda act: (act.content.get("order_index", 0), act.id))
        tested: Counter[str] = Counter()
        grades: dict[str, list[int]] = defaultdict(list)

        ch_stages: dict[str, ChapterStageCounts] = {
            "reading": {"task_count": len(req_readings), "completed": 0, "total": len(req_readings) * target_students},
            "objective": {"task_count": len(req_objective), "completed": 0, "total": len(req_objective) * target_students},
            "programming": {"task_count": len(req_programming), "completed": 0, "total": len(req_programming) * target_students},
            "assessment": {"task_count": len(assessments), "completed": 0, "total": len(assessments) * target_students},
        }

        for room in open_rooms:
            roster = roster_by_room[room.id]
            n_students = len(roster)
            room_stages: dict[str, ChapterStageCounts] = {
                stage: {"task_count": counts["task_count"], "completed": 0, "total": counts["task_count"] * n_students}
                for stage, counts in ch_stages.items()
            }
            room_req_total[room.id] += (len(req_readings) + len(req_objective) + len(req_programming) + len(assessments)) * n_students
            room_exam_expected[room.id] += len(assessments) * n_students
            exam_expected += len(assessments) * n_students

            for link, mat in req_readings:
                done = 0
                for uid in roster:
                    ev = reading_evidence.get((room.id, cid, mat.id, uid))
                    if ev is not None and reading_task(link, mat, ev)["completed"]:
                        done += 1
                room_stages["reading"]["completed"] += done

            for stage_key, group in (("objective", req_objective), ("programming", req_programming)):
                for act in group:
                    fixed = ready_qids_by_activity[act.id]
                    b_valid = binding_valid_by_activity.get(act.id, True)
                    done = 0
                    for uid in roster:
                        key = (room.id, act.id, uid)
                        if _practice_completed(
                            act,
                            practice_sessions.get(key),
                            accepted_qids_by_key[key],
                            fixed,
                            binding_valid=b_valid,
                        ):
                            done += 1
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
                        legacy_paper_rows[key],
                    )
                    if status != "draft":
                        tested[act.id] += 1
                        exam_submitted += 1
                        room_exam_submitted[room.id] += 1
                    if status == "graded" and score is not None:
                        done += 1
                        grades[act.id].append(score)
                        exam_graded += 1
                        all_scores.append(score)
                        room_scores[room.id].append(score)
                        if score >= 60:
                            exam_pass += 1
                    elif status == "grading":
                        exam_grading += 1
                    elif status == "attention":
                        exam_attention += 1
                room_stages["assessment"]["completed"] += done
            for stage, counts in room_stages.items():
                ch_stages[stage]["completed"] += counts["completed"]
                room_req_completed[room.id] += counts["completed"]
            classroom_chapters.append({"classroom_id": room.id, "classroom_name": room.name, "student_count": n_students,
                                       "chapter_id": cid, "chapter_title": chapter.title, "chapter_order": chapter.order_index,
                                       "stages": room_stages})

        for act in assessments:
            scores = grades[act.id]
            passed = sum(score >= 60 for score in scores)
            assessment_averages.append({
                "activity_id": act.id, "title": act.title, "chapter_id": cid, "chapter_title": chapter.title,
                "expected_students": target_students, "tested_students": tested[act.id], "graded_students": len(scores),
                "average_score": round(sum(scores) / len(scores), 1) if scores else None, "pass_count": passed,
                "pass_rate": round(100 * passed / len(scores), 1) if scores else None,
            })

        for stage in STAGES:
            stage_totals[stage]["completed"] += ch_stages[stage]["completed"]
            stage_totals[stage]["total"] += ch_stages[stage]["total"]

        chapter_items.append(
            {
                "id": cid,
                "title": chapter.title,
                "order_index": chapter.order_index,
                "open_classrooms": len(open_rooms),
                "target_students": target_students,
                "stages": ch_stages,
            }
        )

    assistant_learners: set[int] = set()
    room_assistant_msgs: Counter[int] = Counter()
    hotspot_sessions: Counter[str] = Counter()
    hotspot_messages: Counter[str] = Counter()
    hotspot_learners: dict[str, set[int]] = defaultdict(set)
    hotspot_meta: dict[str, tuple[str, str, str | None]] = {}

    if all_room_ids:
        activity_lookup = {
            aid: SimpleNamespace(id=aid, kind=akind, title=atitle, chapter_id=ach_id)
            for aid, akind, atitle, ach_id in db.execute(
                select(Activity.id, Activity.kind, Activity.title, Activity.chapter_id)
                .where(Activity.course_instance_id == course_id)
                .execution_options(include_deleted=True)
            )
        }
        material_lookup = {
            mid: SimpleNamespace(id=mid, title=mtitle)
            for mid, mtitle in db.execute(
                select(Material.id, Material.title)
                .where(Material.course_instance_id == course_id)
                .execution_options(include_deleted=True)
            )
        }
        mat_chapter_map: dict[int, str] = {}
        for mc_mid, mc_cid in db.execute(
            select(MaterialChapter.material_id, MaterialChapter.chapter_id).where(
                MaterialChapter.chapter_id.in_(list(chapter_titles.keys()) or [-1])
            )
        ):
            mat_chapter_map.setdefault(mc_mid, chapter_titles.get(mc_cid, ""))

        sess_rows = db.scalars(
            select(AssistantSession)
            .where(
                AssistantSession.classroom_id.in_(all_room_ids),
                AssistantSession.user_id.in_(students),
            )
            .execution_options(include_deleted=True)
        )
        for sess in sess_rows:
            if not any(m.get("role") == "user" for m in sess.messages):
                continue
            msg_count = sum(1 for m in sess.messages if m.get("role") in {"user", "assistant"})
            assistant_learners.add(sess.user_id)
            room_assistant_msgs[sess.classroom_id] += msg_count
            if sess.material_id and sess.material_id in material_lookup:
                mat = material_lookup[sess.material_id]
                hkey = f"material:{mat.id}"
                hotspot_meta[hkey] = ("material", mat.title, mat_chapter_map.get(mat.id) or None)
            elif sess.activity_id and sess.activity_id in activity_lookup:
                act = activity_lookup[sess.activity_id]
                kind = "practice" if act.kind == "practice" else "learning"
                hkey = f"activity:{act.id}"
                hotspot_meta[hkey] = (kind, act.title, chapter_titles.get(act.chapter_id))
            else:
                continue
            hotspot_sessions[hkey] += 1
            hotspot_messages[hkey] += msg_count
            hotspot_learners[hkey].add(sess.user_id)

    difficult_questions: list[DifficultQuestionItem] = []
    candidate_qids = [qid for qid in question_attempts if question_failed[qid] or appended_by_qid[qid]]
    if candidate_qids:
        chunk_size = 400
        q_lookup: dict[str, SimpleNamespace] = {}
        q_chapter_map: dict[str, str] = {}
        for start in range(0, len(candidate_qids), chunk_size):
            q_chunk = candidate_qids[start : start + chunk_size]
            for qid, qtitle, qkind in db.execute(
                select(Question.id, Question.title, Question.kind)
                .where(Question.id.in_(q_chunk), Question.course_instance_id == course_id)
                .execution_options(include_deleted=True)
            ):
                q_lookup[qid] = SimpleNamespace(id=qid, title=qtitle, kind=qkind)
            for qid, ch_id in db.execute(
                select(QuestionChapter.question_id, QuestionChapter.chapter_id).where(
                    QuestionChapter.question_id.in_(q_chunk)
                )
            ):
                if ch_id in chapter_titles and qid not in q_chapter_map:
                    q_chapter_map[qid] = chapter_titles[ch_id]
        ranked_qids = sorted(
            (qid for qid in candidate_qids if qid in q_lookup),
            key=lambda qid: (
                question_failed[qid],
                appended_by_qid[qid],
                len(question_learners[qid]) - len(question_accepted_learners[qid]),
                question_attempts[qid],
            ),
            reverse=True,
        )[:8]
        for qid in ranked_qids:
            q = q_lookup[qid]
            difficult_questions.append(
                {
                    "question_id": qid,
                    "title": q.title,
                    "kind": q.kind,
                    "chapter_title": q_chapter_map.get(qid),
                    "attempts": question_attempts[qid],
                    "learners": len(question_learners[qid]),
                    "failed_attempts": question_failed[qid],
                    "accepted_learners": len(question_accepted_learners[qid]),
                    "appended_count": appended_by_qid[qid],
                }
            )

    ranked_hotspots = sorted(
        hotspot_meta.keys(),
        key=lambda k: (hotspot_messages[k], hotspot_sessions[k], len(hotspot_learners[k])),
        reverse=True,
    )[:8]
    assistant_hotspots: list[AssistantHotspotItem] = [
        {
            "key": k,
            "kind": hotspot_meta[k][0],
            "title": hotspot_meta[k][1],
            "chapter_title": hotspot_meta[k][2],
            "learners": len(hotspot_learners[k]),
            "sessions": hotspot_sessions[k],
            "messages": hotspot_messages[k],
        }
        for k in ranked_hotspots
    ]

    classroom_items: list[ClassroomInsightItem] = []
    all_active_learners: set[int] = set()
    for room in active_rooms:
        all_active_learners.update(active_learners_by_room[room.id])
        scores = room_scores[room.id]
        classroom_items.append(
            {
                "id": room.id,
                "name": room.name,
                "student_count": len(roster_by_room[room.id]),
                "active_students": len(active_learners_by_room[room.id]),
                "open_chapters": len(open_chapter_ids_by_room[room.id]),
                "total_chapters": len(chapters),
                "required_completed": room_req_completed[room.id],
                "required_total": room_req_total[room.id],
                "assessment_submitted": room_exam_submitted[room.id],
                "assessment_expected": room_exam_expected[room.id],
                "average_score": round(sum(scores) / len(scores), 1) if scores else None,
                "assistant_messages": room_assistant_msgs[room.id],
            }
        )

    req_completed_sum = sum(stage_totals[s]["completed"] for s in STAGES)
    req_total_sum = sum(stage_totals[s]["total"] for s in STAGES)

    return {
        "active_students": len(all_active_learners),
        "assistant_students": len(assistant_learners),
        "completion": {
            "required_completed": req_completed_sum,
            "required_total": req_total_sum,
            "open_classroom_count": sum(1 for room in active_rooms if open_chapter_ids_by_room[room.id]),
            "by_stage": stage_totals,
        },
        "assessment_summary": {
            "expected": exam_expected,
            "submitted": exam_submitted,
            "graded": exam_graded,
            "grading": exam_grading,
            "attention": exam_attention,
            "average_score": round(sum(all_scores) / len(all_scores), 1) if all_scores else None,
            "pass_count": exam_pass,
        },
        "chapters": chapter_items,
        "assessment_averages": assessment_averages,
        "classroom_chapters": classroom_chapters,
        "classrooms": classroom_items,
        "difficult_questions": difficult_questions,
        "assistant_hotspots": assistant_hotspots,
    }
