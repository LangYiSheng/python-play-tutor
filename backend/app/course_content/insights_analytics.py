"""Batch course-level analytics for the teacher insights dashboard without N+1 queries."""
from collections import defaultdict
from types import SimpleNamespace
from typing import Any, TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session, lazyload

from app.assessment_grades import ACCEPTED, GRADED
from app.auth import as_utc
from app.course_content.analytics_scope import RoomScope, formal_students
from app.course_content.insights_hotspots import (
    AssistantHotspotItem,
    DifficultQuestionItem,
    compute_assistant_hotspots,
    compute_difficult_questions,
)
from app.course_content.insights_progress import (
    STAGES,
    AssessmentAverageItem,
    AssessmentSummary,
    ChapterFunnelItem,
    ClassroomChapterProgressItem,
    CompletionSummary,
    compute_chapter_and_assessment_progress,
)
from app.course_content.learning import bound_activity_questions_batch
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
    Submission,
    now,
)


class ClassroomInsightItem(TypedDict):
    id: int
    name: str
    status: str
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


def _empty_extras() -> CourseInsightsExtras:
    return {
        "active_students": 0,
        "assistant_students": 0,
        "completion": {
            "required_completed": 0,
            "required_total": 0,
            "open_classroom_count": 0,
            "by_stage": {stage: {"completed": 0, "total": 0} for stage in STAGES},
        },
        "assessment_summary": {
            "expected": 0,
            "submitted": 0,
            "graded": 0,
            "grading": 0,
            "attention": 0,
            "average_score": None,
            "pass_count": 0,
        },
        "chapters": [],
        "assessment_averages": [],
        "classroom_chapters": [],
        "classrooms": [],
        "difficult_questions": [],
        "assistant_hotspots": [],
    }


def build_course_insights_extras(
    db: Session,
    course: CourseInstance,
    rooms: RoomScope,
) -> CourseInsightsExtras:
    scoped_room_ids = rooms.ids
    if not scoped_room_ids:
        return _empty_extras()

    course_id = course.id
    teacher_id = course.teacher_id
    students = formal_students()
    room_subq = rooms.id_subquery()
    room_map = {
        room.id: room
        for room in db.scalars(select(Classroom).where(Classroom.id.in_(room_subq)))
    }
    scoped_rooms = [room_map[rid] for rid in scoped_room_ids if rid in room_map]

    roster_by_room: dict[int, set[int]] = defaultdict(set)
    for room_id, uid in db.execute(
        select(Membership.classroom_id, Membership.user_id).where(
            Membership.classroom_id.in_(room_subq),
            Membership.user_id.in_(students),
        )
    ):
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
    if chapters:
        valid_chapter_ids = {c.id for c in chapters}
        for release in db.scalars(
            select(ChapterRelease).where(ChapterRelease.classroom_id.in_(room_subq))
        ):
            if (
                release.chapter_id in valid_chapter_ids
                and release.status == "published"
                and (release.opens_at is None or as_utc(release.opens_at) <= current_time)
            ):
                open_chapter_ids_by_room[release.classroom_id].add(release.chapter_id)

    chapter_materials: dict[int, list[tuple[MaterialChapter, Material]]] = defaultdict(list)
    if chapters:
        valid_chapter_ids = {c.id for c in chapters}
        for link, material in db.execute(
            select(MaterialChapter, Material)
            .join(Material, Material.id == MaterialChapter.material_id)
            .where(
                Material.course_instance_id == course_id,
                Material.owner_id.is_(None) | (Material.owner_id == teacher_id),
            )
            .order_by(MaterialChapter.order_index, Material.id)
        ):
            if link.chapter_id in valid_chapter_ids:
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
    for mp in db.scalars(
        select(MaterialParticipation).where(
            MaterialParticipation.classroom_id.in_(room_subq),
            MaterialParticipation.user_id.in_(students),
        )
    ):
        reading_evidence[(mp.classroom_id, mp.chapter_id, mp.material_id, mp.user_id)] = mp.evidence
        if mp.user_id in roster_by_room[mp.classroom_id]:
            active_learners_by_room[mp.classroom_id].add(mp.user_id)

    for model in (ActivityProgress, LearningRecord, PracticeSession, AssessmentAttempt):
        for room_id, uid in db.execute(
            select(model.classroom_id, model.user_id).where(
                model.classroom_id.in_(room_subq),
                model.user_id.in_(students),
            )
        ):
            if uid in roster_by_room[room_id]:
                active_learners_by_room[room_id].add(uid)

    practice_sessions: dict[tuple[int, str, int], list] = {}
    for room_id, act_id, uid, items in db.execute(
        select(
            PracticeSession.classroom_id,
            PracticeSession.activity_id,
            PracticeSession.user_id,
            PracticeSession.items,
        ).where(
            PracticeSession.classroom_id.in_(room_subq),
            PracticeSession.user_id.in_(students),
        )
    ):
        practice_sessions[(room_id, act_id, uid)] = items

    attempts_by_key: dict[tuple[int, str, int], SimpleNamespace] = {}
    for room_id, act_id, uid, state, qids, sub_ids in db.execute(
        select(
            AssessmentAttempt.classroom_id,
            AssessmentAttempt.activity_id,
            AssessmentAttempt.user_id,
            AssessmentAttempt.state,
            AssessmentAttempt.question_ids,
            AssessmentAttempt.submission_ids,
        ).where(
            AssessmentAttempt.classroom_id.in_(room_subq),
            AssessmentAttempt.user_id.in_(students),
        )
    ):
        attempts_by_key[(room_id, act_id, uid)] = SimpleNamespace(
            state=state, question_ids=qids, submission_ids=sub_ids
        )

    assessment_sub_status: dict[tuple[int, int, str, str, str], str] = {}
    accepted_qids_by_key: dict[tuple[int, str, int], set[str]] = defaultdict(set)
    legacy_paper_rows: dict[tuple[int, str, int], dict[str, str]] = defaultdict(dict)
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
            Submission.classroom_id.in_(room_subq),
            Submission.user_id.in_(students),
        )
        .order_by(Submission.created_at.desc(), Submission.id.desc())
    ):
        if mode != "submit":
            continue
        if uid in roster_by_room[room_id]:
            active_learners_by_room[room_id].add(uid)
        key = (room_id, act_id, uid)
        if source != "browser_practice" and act_id in assessment_activity_ids:
            assessment_sub_status[(room_id, uid, act_id, qid, sub_id)] = status
            legacy_paper_rows[key].setdefault(qid, status)
        if status in GRADED and status in ACCEPTED:
            accepted_qids_by_key[key].add(qid)

    progress = compute_chapter_and_assessment_progress(
        scoped_rooms=scoped_rooms,
        chapters=chapters,
        open_chapter_ids_by_room=open_chapter_ids_by_room,
        roster_by_room=roster_by_room,
        chapter_materials=chapter_materials,
        published_by_chapter=published_by_chapter,
        ready_qids_by_activity=ready_qids_by_activity,
        binding_valid_by_activity=binding_valid_by_activity,
        reading_evidence=reading_evidence,
        practice_sessions=practice_sessions,
        accepted_qids_by_key=accepted_qids_by_key,
        attempts_by_key=attempts_by_key,
        assessment_sub_status=assessment_sub_status,
        legacy_paper_rows=legacy_paper_rows,
    )

    assistant_learners, room_assistant_msgs, assistant_hotspots = compute_assistant_hotspots(
        db, course_id, rooms, chapter_titles
    )
    difficult_questions, inline_active_by_room = compute_difficult_questions(
        db, course_id, rooms, chapter_titles
    )
    for room_id, uids in inline_active_by_room.items():
        active_learners_by_room[room_id].update(uids & roster_by_room[room_id])

    classroom_items: list[ClassroomInsightItem] = []
    all_active_learners: set[int] = set()
    for room in scoped_rooms:
        all_active_learners.update(active_learners_by_room[room.id])
        scores = progress.room_scores[room.id]
        classroom_items.append(
            {
                "id": room.id,
                "name": room.name,
                "status": room.status,
                "student_count": len(roster_by_room[room.id]),
                "active_students": len(active_learners_by_room[room.id]),
                "open_chapters": len(open_chapter_ids_by_room[room.id]),
                "total_chapters": len(chapters),
                "required_completed": progress.room_req_completed[room.id],
                "required_total": progress.room_req_total[room.id],
                "assessment_submitted": progress.room_exam_submitted[room.id],
                "assessment_expected": progress.room_exam_expected[room.id],
                "average_score": round(sum(scores) / len(scores), 1) if scores else None,
                "assistant_messages": room_assistant_msgs[room.id],
            }
        )

    req_completed_sum = sum(progress.stage_totals[s]["completed"] for s in STAGES)
    req_total_sum = sum(progress.stage_totals[s]["total"] for s in STAGES)

    return {
        "active_students": len(all_active_learners),
        "assistant_students": len(assistant_learners),
        "completion": {
            "required_completed": req_completed_sum,
            "required_total": req_total_sum,
            "open_classroom_count": sum(1 for room in scoped_rooms if open_chapter_ids_by_room[room.id]),
            "by_stage": progress.stage_totals,
        },
        "assessment_summary": progress.assessment_summary,
        "chapters": progress.chapter_items,
        "assessment_averages": progress.assessment_averages,
        "classroom_chapters": progress.classroom_chapters,
        "classrooms": classroom_items,
        "difficult_questions": difficult_questions,
        "assistant_hotspots": assistant_hotspots,
    }
