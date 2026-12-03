"""Validate ordered activity questions and server-verifiable reading requirements."""

from collections import Counter, defaultdict
from collections.abc import Sequence

from fastapi import HTTPException
from sqlalchemy import select

from app.models import Activity, ActivityQuestion, Question, QuestionChapter

_CHUNK_SIZE = 400


def is_bound_question_valid(
    *,
    activity_kind: str,
    course_instance_id: int,
    owner_id: int | None,
    q_course_instance_id: int,
    q_kind: str,
    q_status: str,
    q_owner_id: int | None,
    has_chapter_link: bool,
) -> bool:
    return (
        q_course_instance_id == course_instance_id
        and not (q_kind == "interactive" and activity_kind != "practice")
        and q_status == "ready"
        and has_chapter_link
        and q_owner_id in {None, owner_id}
    )


def bound_activity_questions_batch(
    db,
    activities: Sequence[Activity],
    *,
    course_id: int,
    teacher_id: int | None,
    include_raw_counts: bool = False,
):
    """Return all non-deleted bound question IDs per activity and whether the full binding is valid.

    Never shrinks the question list when a bound non-deleted question is disabled, unlinked from
    the chapter, or has invalid ownership/type, preventing partial legacy work from appearing complete.
    """
    qids_by_aid: dict[str, list[str]] = defaultdict(list)
    valid_by_aid: dict[str, bool] = {act.id: True for act in activities}
    raw_counts: Counter[str] = Counter()
    if not activities:
        return (qids_by_aid, valid_by_aid, raw_counts) if include_raw_counts else (qids_by_aid, valid_by_aid)
    meta = {
        act.id: (
            act.kind,
            act.course_instance_id if act.course_instance_id is not None else course_id,
            teacher_id if teacher_id is not None else act.owner_id,
        )
        for act in activities
    }
    act_ids = list(meta)
    for start in range(0, len(act_ids), _CHUNK_SIZE):
        chunk = act_ids[start : start + _CHUNK_SIZE]
        for aid, qid, q_deleted, q_course, q_kind, q_status, q_owner, qc_chapter_id in db.execute(
            select(
                ActivityQuestion.activity_id,
                ActivityQuestion.question_id,
                Question.deleted_at,
                Question.course_instance_id,
                Question.kind,
                Question.status,
                Question.owner_id,
                QuestionChapter.chapter_id,
            )
            .outerjoin(Question, Question.id == ActivityQuestion.question_id)
            .join(Activity, Activity.id == ActivityQuestion.activity_id)
            .outerjoin(
                QuestionChapter,
                (QuestionChapter.question_id == ActivityQuestion.question_id)
                & (QuestionChapter.chapter_id == Activity.chapter_id),
            )
            .where(ActivityQuestion.activity_id.in_(chunk))
            .order_by(ActivityQuestion.activity_id, ActivityQuestion.order_index, ActivityQuestion.question_id)
            .execution_options(include_deleted=True)
        ):
            raw_counts[aid] += 1
            qids_by_aid[aid].append(qid)
            if q_deleted is not None or q_status is None:
                valid_by_aid[aid] = False
                continue
            act_kind, act_course_id, owner_id = meta[aid]
            if not is_bound_question_valid(
                activity_kind=act_kind,
                course_instance_id=act_course_id,
                owner_id=owner_id,
                q_course_instance_id=q_course,
                q_kind=q_kind,
                q_status=q_status,
                q_owner_id=q_owner,
                has_chapter_link=qc_chapter_id is not None,
            ):
                valid_by_aid[aid] = False
    if include_raw_counts:
        return qids_by_aid, valid_by_aid, raw_counts
    return qids_by_aid, valid_by_aid


def learning_questions(db, activity, teacher_id=None):
    """Use the complete ordered binding, and reject invalid papers as a whole."""
    bound_rows = list(
        db.execute(
            select(ActivityQuestion.question_id, Question)
            .outerjoin(Question, Question.id == ActivityQuestion.question_id)
            .where(ActivityQuestion.activity_id == activity.id)
            .order_by(ActivityQuestion.order_index, ActivityQuestion.question_id)
            .execution_options(include_deleted=True)
        ).all()
    )
    if not bound_rows:
        return []
    questions: list[Question] = []
    for _, q in bound_rows:
        if q is None or q.deleted_at is not None:
            raise HTTPException(409, "活动存在尚未就绪的题目，请联系教师")
        questions.append(q)
    owner_id = teacher_id if teacher_id is not None else activity.owner_id
    qids = [q.id for q in questions]
    linked_qids: set[str] = set()
    for start in range(0, len(qids), _CHUNK_SIZE):
        chunk = qids[start : start + _CHUNK_SIZE]
        linked_qids.update(
            db.scalars(
                select(QuestionChapter.question_id).where(
                    QuestionChapter.chapter_id == activity.chapter_id,
                    QuestionChapter.question_id.in_(chunk),
                )
            )
        )
    for question in questions:
        if question.course_instance_id != activity.course_instance_id:
            raise HTTPException(403, "活动题目不属于当前班级课程")
        if question.kind == "interactive" and activity.kind != "practice":
            raise HTTPException(409, "交互练习题只能用于练习活动，请联系教师调整题单")
        if question.status != "ready":
            raise HTTPException(409, "活动存在尚未就绪的题目，请联系教师")
        if question.id not in linked_qids:
            raise HTTPException(409, "活动题目尚未关联当前章节")
        if question.owner_id not in {None, owner_id}:
            raise HTTPException(403, "活动题目不属于当前班级教师")
    return questions


def reading_completed(activity, progress, materials):
    from app.course_content.resources import reading_progress
    return reading_progress(activity, progress, materials)["completed"]
