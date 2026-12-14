"""Batch course-level analytics for the teacher insights dashboard without N+1 queries."""

from collections import defaultdict
from types import SimpleNamespace
from typing import Literal, TypedDict

from sqlalchemy import select, union
from sqlalchemy.orm import Session, load_only

from app.auth import as_utc
from app.course_content.analytics_scope import RoomScope, formal_students
from app.course_content.insights_hotspots import (
    AssistantHotspotItem,
    AssistantQuestionCounts,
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
    PracticeRound,
    Submission,
    User,
    now,
)


AttentionReason = Literal["not_started", "below_threshold", "lagging"]


class AttentionStudentItem(TypedDict):
    user_id: int
    student_id: str | None
    name: str
    classroom_id: int
    classroom_name: str
    reason: AttentionReason
    required_completed: int
    required_total: int
    below_threshold_chapters: int
    open_chapters: int


class AttentionStudentsSummary(TypedDict):
    total: int
    not_started: int
    below_threshold: int
    lagging: int
    items: list[AttentionStudentItem]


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
    assistant_questions: int


class CourseInsightsExtras(TypedDict):
    assistant: dict[str, dict[str, int]]
    active_students: int
    assistant_students: int
    assistant_questions: AssistantQuestionCounts
    attention_students: AttentionStudentsSummary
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
        "assistant": {key: {"sessions": 0, "messages": 0} for key in ("learning", "practice")},
        "active_students": 0,
        "assistant_students": 0,
        "assistant_questions": {"learning": 0, "practice": 0, "total": 0},
        "attention_students": {
            "total": 0,
            "not_started": 0,
            "below_threshold": 0,
            "lagging": 0,
            "items": [],
        },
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
            "attention": 0, "reopened": 0,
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
            select(MaterialChapter, Material).options(load_only(MaterialChapter.task_role), load_only(Material.id))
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
    assessment_activity_ids = {act.id for act in activities if act.kind == "assessment"}

    active_learners_by_room: dict[int, set[int]] = defaultdict(set)
    # The roster already excludes previews. Only distinct participant identities
    # matter here, not reading evidence or an entire row per practice attempt.
    active = union(
        select(MaterialParticipation.classroom_id, MaterialParticipation.user_id)
        .where(MaterialParticipation.classroom_id.in_(room_subq)),
        select(LearningRecord.classroom_id, LearningRecord.user_id)
        .where(LearningRecord.classroom_id.in_(room_subq), LearningRecord.activity_id.is_not(None)),
        select(PracticeRound.classroom_id, PracticeRound.user_id)
        .where(PracticeRound.classroom_id.in_(room_subq), PracticeRound.activity_id.is_not(None)),
    )
    for room_id, uid in db.execute(active):
        if uid in roster_by_room[room_id]:
            active_learners_by_room[room_id].add(uid)

    from app.models import ChapterProgressState, TaskStarBest
    bests = {(room, key, uid): stars for room, key, uid, stars in db.execute(
        select(TaskStarBest.classroom_id, TaskStarBest.task_key, TaskStarBest.user_id, TaskStarBest.best_stars)
        .where(TaskStarBest.classroom_id.in_(room_subq), TaskStarBest.user_id.in_(students)))}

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
        if uid in roster_by_room[room_id]:
            active_learners_by_room[room_id].add(uid)
        attempts_by_key[(room_id, act_id, uid)] = SimpleNamespace(
            state=state, question_ids=qids, submission_ids=sub_ids
        )

    assessment_sub_status: dict[tuple[int, int, str, str, str], str] = {}
    fb_source = Submission.feedback["source"].as_string()
    for sub_id, room_id, act_id, uid, qid, status, source in db.execute(
        select(
            Submission.id,
            Submission.classroom_id,
            Submission.activity_id,
            Submission.user_id,
            Submission.question_id,
            Submission.status,
            fb_source,
        )
        .where(
            Submission.activity_id.is_not(None), Submission.classroom_id.in_(room_subq),
            Submission.user_id.in_(students), Submission.mode == "submit",
        )
    ):
        if uid in roster_by_room[room_id]:
            active_learners_by_room[room_id].add(uid)
        if source != "browser_practice" and act_id in assessment_activity_ids:
            assessment_sub_status[(room_id, uid, act_id, qid, sub_id)] = status

    progress = compute_chapter_and_assessment_progress(
        scoped_rooms=scoped_rooms,
        chapters=chapters,
        open_chapter_ids_by_room=open_chapter_ids_by_room,
        roster_by_room=roster_by_room,
        chapter_materials=chapter_materials,
        published_by_chapter=published_by_chapter,
        ready_qids_by_activity=ready_qids_by_activity,
        binding_valid_by_activity=binding_valid_by_activity,
        unlocked=set(db.execute(select(ChapterProgressState.classroom_id, ChapterProgressState.chapter_id,
                                       ChapterProgressState.user_id).where(ChapterProgressState.classroom_id.in_(room_subq),
                                       ChapterProgressState.boss_unlocked_at.is_not(None))).all()),
        bests=bests,
        attempts_by_key=attempts_by_key,
        assessment_sub_status=assessment_sub_status,
    )

    (
        assistant_learners,
        room_assistant_msgs,
        room_assistant_questions,
        assistant_questions,
        assistant_hotspots,
        assistant,
    ) = compute_assistant_hotspots(db, course_id, rooms, chapter_titles)
    difficult_questions, inline_active_by_room = compute_difficult_questions(
        db, course_id, rooms, chapter_titles
    )
    for room_id, uids in inline_active_by_room.items():
        active_learners_by_room[room_id].update(uids & roster_by_room[room_id])

    attention_candidates: list[
        tuple[int, float, int, int, int, int, Classroom, AttentionReason, int, int, int, int]
    ] = []
    not_started_count = 0
    below_threshold_count = 0
    lagging_count = 0
    for room in scoped_rooms:
        open_ch_count = len(open_chapter_ids_by_room[room.id])
        if open_ch_count == 0:
            continue
        active_set = active_learners_by_room[room.id]
        for uid in roster_by_room[room.id]:
            skey = (room.id, uid)
            req_total = progress.student_req_total[skey]
            req_done = progress.student_req_completed[skey]
            below_ch = progress.student_below_threshold[skey]
            threshold_ch = progress.student_threshold_chapters[skey]
            if req_total == 0 and threshold_ch == 0:
                continue
            reason: AttentionReason
            priority: int
            if uid not in active_set:
                reason = "not_started"
                priority = 0
                not_started_count += 1
            elif below_ch > 0:
                reason = "below_threshold"
                priority = 1
                below_threshold_count += 1
            elif req_total > 0 and req_done < req_total:
                reason = "lagging"
                priority = 2
                lagging_count += 1
            else:
                continue
            ratio = (req_done / req_total) if req_total > 0 else 0.0
            attention_candidates.append(
                (
                    priority,
                    ratio,
                    -below_ch,
                    -(req_total - req_done),
                    room.id,
                    uid,
                    room,
                    reason,
                    req_done,
                    req_total,
                    below_ch,
                    open_ch_count,
                )
            )
    attention_candidates.sort(key=lambda row: row[:6])
    top_candidates = attention_candidates[:5]
    top_uids = {row[5] for row in top_candidates}
    user_lookup: dict[int, tuple[str, str | None]] = {}
    if top_uids:
        for uid, uname, ustudent_id in db.execute(
            select(User.id, User.name, User.student_id).where(User.id.in_(top_uids))
        ):
            user_lookup[uid] = (uname, ustudent_id)
    attention_items: list[AttentionStudentItem] = []
    for _prio, _ratio, _neg_below, _neg_rem, _rid, uid, room, reason, req_done, req_total, below_ch, open_ch in top_candidates:
        uname, ustudent_id = user_lookup.get(uid, (f"学生 #{uid}", None))
        attention_items.append(
            {
                "user_id": uid,
                "student_id": ustudent_id,
                "name": uname,
                "classroom_id": room.id,
                "classroom_name": room.name,
                "reason": reason,
                "required_completed": req_done,
                "required_total": req_total,
                "below_threshold_chapters": below_ch,
                "open_chapters": open_ch,
            }
        )
    attention_summary: AttentionStudentsSummary = {
        "total": len(attention_candidates),
        "not_started": not_started_count,
        "below_threshold": below_threshold_count,
        "lagging": lagging_count,
        "items": attention_items,
    }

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
                "assistant_questions": room_assistant_questions[room.id],
            }
        )

    req_completed_sum = sum(progress.stage_totals[s]["completed"] for s in STAGES)
    req_total_sum = sum(progress.stage_totals[s]["total"] for s in STAGES)

    return {
        "active_students": len(all_active_learners),
        "assistant_students": len(assistant_learners),
        "assistant": assistant,
        "assistant_questions": assistant_questions,
        "attention_students": attention_summary,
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
