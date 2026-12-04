"""Manage ordered activities and their shared question associations."""

import hashlib
import json
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.content_relations import activity_questions, question_chapter_ids, set_activity_questions
from app.integration_models import SubmissionPayload
from app.models import (
    Activity,
    ActivityProgress,
    AssessmentAttempt,
    Classroom,
    KnowledgePoint,
    LearningRecord,
    PracticeSession,
    Question,
    StorySession,
    Submission,
    TownPreviewStudent,
    User,
)
from app.practice_rules import PracticeRules, allocate_initial, candidate_pool, chapter_activity_question_ids
from app.progress_reset import PENDING_SUBMISSIONS
from app.teacher_scope import commit_content, require_scope, scoped_key, own_course, teacher_instance_id


def unique_questions(value: list[str]) -> list[str]:
    if any(not key or len(key) > 100 for key in value) or len(set(value)) != len(value):
        raise ValueError("题目ID必须有效且不能重复")
    return value


QuestionIds = Annotated[list[str], Field(max_length=5000), AfterValidator(unique_questions)]


class ActivityQuestionsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_ids: QuestionIds
    clear_existing_records: bool = False
    clear_records_token: str | None = Field(default=None, min_length=16, max_length=128)


class ActivityOrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    previous: list[str]
    ordered: list[str]


def reorder_activities(db: Session, user: User, course_id: int, chapter_id: int,
                       body: ActivityOrderInput) -> dict[str, bool]:
    from app.curriculum import authoring_chapter

    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    authoring_chapter(db, user, chapter_id, instance_id)
    query = select(Activity).where(Activity.course_instance_id == instance_id, Activity.chapter_id == chapter_id,
                                   Activity.kind.in_(("practice", "assessment")))
    if user.role != "admin":
        query = query.where(Activity.owner_id.is_(None) | (Activity.owner_id == user.id))
    rows = sorted(db.scalars(query.order_by(Activity.id)), key=lambda item: item.content.get("order_index", 0))
    by_id = {item.id: item for item in rows}
    if len(body.ordered) != len(rows) or set(body.ordered) != set(by_id):
        raise HTTPException(409, "本章活动已变更，请按最新列表重新排序")
    if list(by_id) == body.ordered:
        return {"ok": True}
    if list(by_id) != body.previous:
        raise HTTPException(409, "活动顺序已变更，请按最新列表重新排序")
    for index, activity_id in enumerate(body.ordered, start=1):
        item = by_id[activity_id]
        item.content = {**item.content, "order_index": index}
    commit_content(db, instance_id)
    return {"ok": True}


class ActivityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    chapter_id: int
    title: str = Field(min_length=1, max_length=200)
    kind: Literal["practice", "assessment"]
    practice_kind: Literal["objective", "programming"] = "objective"
    required: bool = True
    order_index: int = Field(default=0, ge=0, le=100000)
    knowledge_point_ids: list[int] = Field(default_factory=list, max_length=65)
    question_ids: QuestionIds | None = None
    practice_rules: PracticeRules | None = None
    published: bool = True

    @field_validator("knowledge_point_ids", mode="before")
    @classmethod
    def valid_points(cls, value):
        from app.curriculum import validate_id_list

        return validate_id_list(value)


def create_activity(body: ActivityInput, db: Session, user: User, course_id: int | None = None):
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id

    runtime_id = scoped_key(instance_id, "activity", body.id)
    if db.get(Activity, runtime_id, execution_options={"include_deleted": True}):
        raise HTTPException(409, "活动ID已存在")
    from app.curriculum import validate_activity_points

    validate_activity_points(db, user, body.chapter_id, body.knowledge_point_ids, instance_id)
    order = body.order_index
    if "order_index" not in body.model_fields_set:
        highest = db.scalar(select(func.max(Activity.content["order_index"].as_integer())).where(
            Activity.course_instance_id == instance_id, Activity.chapter_id == body.chapter_id,
            Activity.kind.in_(("practice", "assessment"))))
        order = (highest or 0) + 1
    content = {"published": body.published, "knowledge_point_ids": body.knowledge_point_ids,
               "required": body.required if body.kind == "practice" else True, "order_index": order}
    if body.kind == "practice":
        content["practice_kind"] = body.practice_kind
    item = Activity(
        chapter_id=body.chapter_id, title=body.title, kind=body.kind, assistant_allowed=body.kind == "practice",
        id=runtime_id,
        stable_id=body.id,
        course_instance_id=instance_id,
        owner_id=course.teacher_id,
        content=content,
    )
    if body.practice_rules is not None:
        configure_practice(db, item, user, body.practice_rules.model_dump(), body.published, body.knowledge_point_ids or None)
    elif body.published and not body.question_ids:
        raise HTTPException(422, "发布前请至少选择一道题")
    with db.begin_nested():
        db.add(item)
        db.flush()
        if body.question_ids is not None:
            assign_activity_questions(db, item, body.question_ids, instance_id)
    commit_content(db, instance_id)
    return {"id": item.id}


class ActivityUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    practice_kind: Literal["objective", "programming"] | None = None
    required: bool | None = None
    order_index: int | None = Field(default=None, ge=0, le=100000)
    knowledge_point_ids: list[int] | None = Field(default=None, max_length=65)
    question_ids: QuestionIds | None = None
    practice_rules: PracticeRules | None = None
    published: bool | None = None
    clear_existing_records: bool = False
    clear_records_token: str | None = Field(default=None, min_length=16, max_length=128)

    @field_validator("knowledge_point_ids", mode="before")
    @classmethod
    def valid_points(cls, value):
        from app.curriculum import validate_id_list

        return validate_id_list(value)


def _clear_preview_activity_records(
    db: Session,
    activity_id: str,
) -> None:
    preview_user_ids = select(TownPreviewStudent.student_user_id)
    preview_subs = db.execute(
        select(Submission.id, Submission.status)
        .where(
            Submission.activity_id == activity_id,
            Submission.user_id.in_(preview_user_ids),
        )
        .with_for_update()
    ).all()
    if any(status in PENDING_SUBMISSIONS for _, status in preview_subs):
        raise HTTPException(409, "教师体验存档有正在判题的提交，请等待判题完成后再调整题目")
    preview_sub_ids = [sid for sid, _ in preview_subs]
    if preview_sub_ids:
        db.execute(
            delete(SubmissionPayload)
            .where(SubmissionPayload.submission_id.in_(preview_sub_ids))
            .execution_options(synchronize_session=False)
        )
        db.execute(
            delete(Submission)
            .where(Submission.id.in_(preview_sub_ids))
            .execution_options(synchronize_session=False)
        )
    for model, attr in (
        (AssessmentAttempt, AssessmentAttempt.activity_id),
        (PracticeSession, PracticeSession.activity_id),
        (ActivityProgress, ActivityProgress.activity_id),
        (LearningRecord, LearningRecord.activity_id),
        (StorySession, StorySession.pending_activity_id),
    ):
        db.execute(
            delete(model)
            .where(attr == activity_id, model.user_id.in_(preview_user_ids))
            .execution_options(synchronize_session=False)
        )


def _confirm_and_clear_records(
    db,
    activity_id,
    message,
    confirmed,
    token,
):
    # Both editing endpoints hold the exclusive course lock. Lock classrooms as well
    # so a concurrent archive cannot cross the preview/confirmation check.
    # Teacher preview accounts are isolated from formal student history checks.
    preview_user_ids = select(TownPreviewStudent.student_user_id)
    fingerprint = hashlib.sha256(json.dumps(activity_id).encode())
    batches = {}
    classrooms = {}
    users = set()
    pending = False
    for model in (AssessmentAttempt, Submission, PracticeSession, ActivityProgress, LearningRecord, StorySession):
        primary_key = list(model.__table__.primary_key.columns)
        activity_key = model.pending_activity_id if model is StorySession else model.activity_id
        fields = [Classroom.id, Classroom.name, Classroom.status, model.user_id, *primary_key]
        if model is Submission:
            fields.append(Submission.status)
        rows = db.execute(
            select(*fields).select_from(model).join(Classroom, Classroom.id == model.classroom_id)
            .where(activity_key == activity_id, ~model.user_id.in_(preview_user_ids))
            .order_by(*primary_key).with_for_update()
        )
        keys = []
        fingerprint.update(model.__tablename__.encode())
        for row in rows:
            room_id, name, status, uid = row[:4]
            if status != "active":
                raise HTTPException(409, "该活动在已归档或已删除班级中存在历史记录，为保护历史成绩不可清除；请新建活动")
            classrooms[room_id] = name
            users.add(uid)
            key = tuple(row[4:4 + len(primary_key)])
            keys.append(key)
            fingerprint.update(json.dumps([room_id, uid, *key], separators=(",", ":")).encode())
            if model is Submission and row[-1] in PENDING_SUBMISSIONS:
                pending = True
        batches[model] = keys

    if not users and not confirmed:
        _clear_preview_activity_records(db, activity_id)
        db.flush()
        return
    digest = fingerprint.hexdigest()
    if not confirmed or token != digest:
        raise HTTPException(409, {
            "code": "confirm_clear_records",
            "message": message,
            "stale": confirmed,
            "clear_records_token": digest,
            "classrooms": [{"id": cid, "name": classrooms[cid]} for cid in sorted(classrooms)],
            "student_count": len(users),
            "attempt_count": len(batches[AssessmentAttempt]),
            "submission_count": len(batches[Submission]),
            "session_count": len(batches[PracticeSession]),
            "progress_count": len(batches[ActivityProgress]),
        })
    if pending:
        raise HTTPException(409, "还有未完成或状态待确认的判题提交，请处理完成后再清除已有记录")

    _clear_preview_activity_records(db, activity_id)
    for model, keys in batches.items():
        columns = list(model.__table__.primary_key.columns)
        for start in range(0, len(keys), 200):
            chunk = keys[start:start + 200]
            if len(columns) == 1:
                ids = [key[0] for key in chunk]
                if model is Submission:
                    db.execute(delete(SubmissionPayload).where(SubmissionPayload.submission_id.in_(ids)))
                condition = columns[0].in_(ids)
            else:
                condition = tuple_(*columns).in_(chunk)
            db.execute(delete(model).where(condition).execution_options(synchronize_session=False))
    db.flush()


def configure_practice(db, item, user, rules, published, requested_points=None):
    from app.curriculum import validate_activity_points

    if item.kind != "practice" or rules is None or type(published) is not bool:
        raise HTTPException(422, "知识点练习需要有效的目标与发布状态")
    point_ids = [goal["knowledge_point_id"] for goal in rules["goals"]]
    if requested_points is not None and set(requested_points) != set(point_ids):
        raise HTTPException(422, "练习知识点必须与目标一致")
    validate_activity_points(db, user, item.chapter_id, point_ids, item.course_instance_id)
    points = list(db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(point_ids))))
    if any(point.chapter_id != item.chapter_id for point in points):
        raise HTTPException(422, "练习目标必须来自活动所属章节")
    if published:
        try:
            allocate_initial(rules, candidate_pool(db, item, rules=rules), shuffle=False, point_titles={p.id: p.title for p in points})
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
    item.content = {**item.content, "knowledge_point_ids": point_ids, "practice_rules": rules, "published": published}


def update_activity(activity_id: str, body: ActivityUpdate, db: Session, user: User, course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)

    item = db.scalar(select(Activity).where(Activity.id == activity_id).with_for_update())
    if not item:
        raise HTTPException(404, "活动不存在")
    require_scope(item, instance_id)
    if item.owner_id != user.id and user.role != "admin":
        raise HTTPException(403, "共享种子不可覆盖，请创建教师自己的活动并绑定任务")
    changes = body.model_dump(exclude_unset=True)
    content = dict(item.content)
    if any(changes.get(k) is None for k in {"required", "order_index", "title", "published"} & changes.keys()):
        raise HTTPException(422, "必填字段不能为空")
    with db.begin_nested():
        if "title" in changes:
            item.title = body.title
        for key in ("required", "published", "order_index"):
            if key in changes:
                content[key] = changes[key]
        if item.kind == "assessment":
            content["required"] = True
        elif body.practice_kind is not None and body.practice_kind != content.get("practice_kind", "objective"):
            raise HTTPException(422, "练习类别不能更换，请创建新的练习")
        old_rules = content.get("practice_rules")
        rules = changes.get("practice_rules", old_rules)
        rules_changed = rules != old_rules
        if rules_changed:
            _confirm_and_clear_records(
                db,
                item.id,
                "该练习已有学生作答记录，修改出题方式需先清除已有记录",
                body.clear_existing_records,
                body.clear_records_token,
            )
        if rules is not None:
            item.content = content
            configure_practice(db, item, user, rules, content.get("published", True), body.knowledge_point_ids)
            if old_rules is None:
                set_activity_questions(db, item, [])
        else:
            from app.curriculum import validate_activity_points
            if body.knowledge_point_ids is not None:
                validate_activity_points(db, user, item.chapter_id, body.knowledge_point_ids, instance_id)
                content["knowledge_point_ids"] = body.knowledge_point_ids
            item.content = {k: v for k, v in content.items() if k != "practice_rules"}
        if body.question_ids is not None:
            assign_activity_questions(
                db,
                item,
                body.question_ids,
                instance_id,
                clear_existing_records=body.clear_existing_records and not rules_changed,
                clear_records_token=body.clear_records_token,
            )
        if not rules and content.get("published", True) and not activity_questions(db, item):
            raise HTTPException(422, "发布前请至少选择一道题")
    commit_content(db, instance_id)
    return {"id": item.id}


def delete_activity(activity_id: str, db: Session, user: User, course_id: int | None = None):
    from app.curriculum import editable

    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    editable(db.scalar(select(Activity).where(Activity.id == activity_id).with_for_update()), user, instance_id)
    raise HTTPException(409, "请先预览删除影响并完成二次确认")


def update_activity_questions(activity_id: str, body: ActivityQuestionsInput, db: Session, user: User, course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    from app.curriculum import editable

    activity = editable(db.scalar(select(Activity).where(Activity.id == activity_id).with_for_update()), user, instance_id)
    try:
        with db.begin_nested():
            assign_activity_questions(
                db,
                activity,
                body.question_ids,
                instance_id,
                clear_existing_records=body.clear_existing_records,
                clear_records_token=body.clear_records_token,
            )
        commit_content(db, instance_id)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "内容同时更新，请刷新后重试") from exc
    return {"id": activity.id, "question_ids": [q.id for q in activity_questions(db, activity)]}


def assign_activity_questions(db, activity, question_ids, instance_id, *, clear_existing_records=False, clear_records_token=None):
    if activity.content.get("practice_rules") is not None:
        raise HTTPException(422, "知识点练习按目标抽题，不能设置固定题单")
    if activity.kind not in {"practice", "assessment"}:
        raise HTTPException(422, "只有练习与测验活动可以选题")
    if activity.content.get("published", True) and not question_ids:
        raise HTTPException(422, "发布前请至少选择一道题")
    existing_ids = [q.id for q in activity_questions(db, activity)]
    if activity.kind == "assessment" and len(question_ids) > 100:
        raise HTTPException(422, "章节测验最多选择100道题")
    if question_ids != existing_ids:
        message = ("该测验已有学生试卷记录，更换题集或顺序需先清除已有测验记录" if activity.kind == "assessment"
                   else "该练习已有学生作答记录，修改题单需先清除已有记录")
        _confirm_and_clear_records(
            db,
            activity.id,
            message,
            clear_existing_records,
            clear_records_token,
        )
    practice_occupied = (
        chapter_activity_question_ids(db, instance_id, activity.chapter_id, "practice", owner_id=activity.owner_id)
        if activity.kind == "assessment"
        else set()
    )
    assessment_occupied = (
        chapter_activity_question_ids(db, instance_id, activity.chapter_id, "assessment", owner_id=activity.owner_id)
        if activity.kind == "practice"
        else set()
    )
    stale_preview_sessions = []
    if activity.kind == "assessment" and question_ids:
        requested_set = set(question_ids)
        session_stmt = (
            select(PracticeSession, TownPreviewStudent.student_user_id)
            .outerjoin(TownPreviewStudent, TownPreviewStudent.student_user_id == PracticeSession.user_id)
            .join(Activity, Activity.id == PracticeSession.activity_id)
            .where(
                Activity.course_instance_id == instance_id,
                Activity.chapter_id == activity.chapter_id,
                Activity.kind == "practice",
                Activity.deleted_at.is_(None),
            )
        )
        if activity.owner_id is not None:
            session_stmt = session_stmt.where(Activity.owner_id.is_(None) | (Activity.owner_id == activity.owner_id))
        for session, preview_id in db.execute(session_stmt):
            if not any(isinstance(item, dict) and item.get("question_id") in requested_set for item in (session.items or [])):
                continue
            if preview_id is None:
                raise HTTPException(409, "题目已进入本章学生练习个人题单，不能同时选入测验")
            stale_preview_sessions.append(session)
    for question_id in sorted(question_ids):
        question = db.scalar(select(Question).where(Question.id == question_id).with_for_update())
        if not question:
            raise HTTPException(422, "选中的题目不存在")
        require_scope(question, instance_id)
        if activity.kind == "practice":
            coding = activity.content.get("practice_kind", "objective") == "programming"
            if (question.kind == "python") != coding or (coding and not question.samples):
                raise HTTPException(422, "练习题型与类别不符，编程练习须配置公开样例")
            if (question.source or {}).get("usage") == "assessment":
                raise HTTPException(422, "测验专用题目不能选入练习活动")
            if question_id in assessment_occupied:
                raise HTTPException(422, "题目已被本章测验使用，不能同时选入练习")
        if question.kind == "interactive" and activity.kind != "practice":
            raise HTTPException(422, "交互练习题只能用于练习活动")
        if activity.kind == "assessment":
            if (question.source or {}).get("usage") == "practice":
                raise HTTPException(422, "练习专用题目不能选入测验活动")
            if question_id in practice_occupied:
                raise HTTPException(422, "题目已被本章练习使用，不能同时选入测验")
        if question.owner_id not in {None, activity.owner_id}:
            raise HTTPException(403, "题目必须属于活动教师或共享题库")
        if question.status != "ready":
            raise HTTPException(422, "只有已就绪题目可以用于活动")
        if activity.chapter_id not in question_chapter_ids(db, question.id):
            raise HTTPException(422, "题目必须关联活动所在章节")
    with db.begin_nested():
        for preview_session in stale_preview_sessions:
            db.delete(preview_session)
        set_activity_questions(db, activity, question_ids)
        db.flush()
        if activity.kind == "assessment" and question_ids:
            practice_stmt = select(Activity).where(
                Activity.course_instance_id == instance_id,
                Activity.chapter_id == activity.chapter_id,
                Activity.kind == "practice",
                Activity.deleted_at.is_(None),
            )
            if activity.owner_id is not None:
                practice_stmt = practice_stmt.where(Activity.owner_id.is_(None) | (Activity.owner_id == activity.owner_id))
            practices = list(db.scalars(practice_stmt))
            for practice in practices:
                rules = (practice.content or {}).get("practice_rules")
                if rules is None or (practice.content or {}).get("published", True) is False:
                    continue
                goal_kp_ids = [goal["knowledge_point_id"] for goal in rules.get("goals", [])]
                point_titles = (
                    {
                        pt.id: pt.title
                        for pt in db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(goal_kp_ids)))
                    }
                    if goal_kp_ids
                    else {}
                )
                try:
                    allocate_initial(rules, candidate_pool(db, practice), shuffle=False, point_titles=point_titles)
                except ValueError as exc:
                    raise HTTPException(
                        409,
                        f"选入测验会导致本章已发布知识点练习「{practice.title}」题量不足：{exc}",
                    ) from exc
