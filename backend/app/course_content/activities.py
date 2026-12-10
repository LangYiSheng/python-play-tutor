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
from app.integration_models import SubmissionDiagnostic, SubmissionPayload
from app.models import (
    Activity, ActivityQuestion,
    AssessmentAttempt,
    Classroom,
    KnowledgePoint,
    LearningRecord,
    PracticeRound,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    StorySession,
    TaskStarBest,
    Submission,
    TownPreviewStudent,
    User,
)
from app.practice_rules import PracticeRules, allocate_initial, candidate_pool
from app.progress_reset import PENDING_SUBMISSIONS, delete_rows
from app.question_usages import inserted_page_question_ids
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


def _delete_submission_details(db: Session, submission_ids: list[str]) -> None:
    for model in (SubmissionPayload, SubmissionDiagnostic):
        delete_rows(db, model, model.submission_id.in_(submission_ids))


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
        _delete_submission_details(db, preview_sub_ids)
        db.execute(
            delete(Submission)
            .where(Submission.id.in_(preview_sub_ids))
            .execution_options(synchronize_session=False)
        )
    delete_rows(db, PracticeRound, PracticeRound.activity_id == activity_id, PracticeRound.user_id.in_(preview_user_ids))
    delete_rows(db, TaskStarBest, TaskStarBest.task_key == activity_id,
                TaskStarBest.task_kind.in_(("objective", "programming")), TaskStarBest.user_id.in_(preview_user_ids))
    for model, attr in (
        (AssessmentAttempt, AssessmentAttempt.activity_id),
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
    # The activity update holds the exclusive course lock. Lock classrooms as well
    # so a concurrent archive cannot cross the preview/confirmation check.
    # Teacher preview accounts are isolated from formal student history checks.
    preview_user_ids = select(TownPreviewStudent.student_user_id)
    fingerprint = hashlib.sha256(json.dumps(activity_id).encode())
    batches = {}
    classrooms = {}
    users = set()
    pending = False
    for model in (AssessmentAttempt, Submission, PracticeRound, LearningRecord, StorySession, TaskStarBest):
        primary_key = list(model.__table__.primary_key.columns)
        activity_key = {StorySession: "pending_activity_id", TaskStarBest: "task_key"}.get(model, "activity_id")
        fields = [Classroom.id, Classroom.name, Classroom.status, model.user_id, *primary_key]
        if model is Submission:
            fields.append(Submission.status)
        query = (select(*fields).select_from(model).join(Classroom, Classroom.id == model.classroom_id)
                 .where(getattr(model, activity_key) == activity_id, ~model.user_id.in_(preview_user_ids)).order_by(*primary_key).with_for_update())
        if model is TaskStarBest:
            query = query.where(TaskStarBest.task_kind.in_(("objective", "programming")))
        rows = db.execute(query)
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
            "session_count": len(batches[PracticeRound]),
            "star_count": len(batches[TaskStarBest]),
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
                    _delete_submission_details(db, ids)
                condition = columns[0].in_(ids)
            else:
                condition = tuple_(*columns).in_(chunk)
            delete_rows(db, model, condition)
    db.flush()


def configure_practice(db, item, user, rules, published, requested_points=None):
    if item.content.get("practice_kind") == "programming":
        raise HTTPException(422, "编程练习仅支持固定题单")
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


def _practice_quotas(rules):
    if rules is None:
        return None
    # Older updates omitted default fields. A missing or zero minimum draws no questions.
    return [(goal["knowledge_point_id"], goal.get("total", 0),
             {kind: count for kind, count in goal.get("by_kind", {}).items() if count})
            for goal in rules["goals"]]


def update_activity(activity_id: str, body: ActivityUpdate, db: Session, user: User, course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)

    item = db.scalar(select(Activity).where(Activity.id == activity_id).with_for_update())
    if not item:
        raise HTTPException(404, "活动不存在")
    require_scope(item, instance_id)
    if item.owner_id != user.id and user.role != "admin":
        raise HTTPException(403, "共享种子不可覆盖，请创建教师自己的活动并绑定任务")
    summary = None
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
        rules = old_rules
        if "practice_rules" in changes:
            rules = body.practice_rules.model_dump() if body.practice_rules is not None else None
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
            summary = assign_activity_questions(
                db,
                item,
                body.question_ids,
                instance_id,
            )
        if not rules and content.get("published", True):
            selected = activity_questions(db, item)
            if not selected:
                raise HTTPException(422, "发布前请至少选择一道题")
            if content.get("practice_kind") == "programming" and any(not q.samples or q.kind != "python" for q in selected):
                raise HTTPException(422, "每道固定编程题须配置公开样例")
        if _practice_quotas(rules) != _practice_quotas(old_rules):
            message = ("该练习已有学生作答记录，修改知识点出题规则需先清除已有记录"
                       if rules is not None and old_rules is not None else
                       "该练习已有学生作答记录，修改出题方式需先清除已有记录")
            _confirm_and_clear_records(db, item.id, message, body.clear_existing_records, body.clear_records_token)
    commit_content(db, instance_id)
    return {"id": item.id, **({"amendment_summary": summary} if summary else {})}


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
            summary = assign_activity_questions(
                db,
                activity,
                body.question_ids,
                instance_id,
            )
        commit_content(db, instance_id)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "内容同时更新，请刷新后重试") from exc
    return {"id": activity.id, "question_ids": [q.id for q in activity_questions(db, activity)],
            **({"amendment_summary": summary} if summary else {})}


def assign_activity_questions(db, activity, question_ids, instance_id):
    if activity.content.get("practice_rules") is not None:
        raise HTTPException(422, "知识点练习按目标抽题，不能设置固定题单")
    if activity.kind not in {"practice", "assessment"}:
        raise HTTPException(422, "只有练习与测验活动可以选题")
    if activity.content.get("published", True) and not question_ids:
        raise HTTPException(422, "发布前请至少选择一道题")
    existing_ids = [q.id for q in activity_questions(db, activity)]
    if activity.kind == "assessment" and len(question_ids) > 100:
        raise HTTPException(422, "章节测验最多选择100道题")
    practice_occupied = set(db.scalars(select(ActivityQuestion.question_id).join(Activity).where(
        Activity.course_instance_id == instance_id, Activity.kind == "practice", ActivityQuestion.question_id.in_(question_ids)
    ))) if activity.kind == "assessment" else set()
    assessment_occupied = set(db.scalars(select(ActivityQuestion.question_id).join(Activity).where(
        Activity.course_instance_id == instance_id, Activity.kind == "assessment",
        Activity.deleted_at.is_(None), ActivityQuestion.question_id.in_(question_ids)))) if activity.kind == "practice" else set()
    inserted_occupied = inserted_page_question_ids(db, instance_id) & set(question_ids) if question_ids else set()
    stale_preview_rounds = []
    if activity.kind == "assessment" and question_ids:
        from app.models import PracticeRoundItem
        active_rounds = select(PracticeRound.id).where(
            PracticeRound.mode != "arena", PracticeRound.status == "in_progress",
            PracticeRound.id.in_(select(PracticeRoundItem.round_id).where(PracticeRoundItem.question_id.in_(question_ids))),
        )
        preview_users = select(TownPreviewStudent.student_user_id)
        if db.scalar(active_rounds.where(~PracticeRound.user_id.in_(preview_users)).limit(1)):
            raise HTTPException(409, "题目已进入学生练习题单，不能选入测验")
        stale_preview_rounds = list(db.scalars(active_rounds.where(PracticeRound.user_id.in_(preview_users))))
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
            if (question.source or {}).get("usage") == "inserted_page":
                raise HTTPException(422, "随堂专用题目不能选入练习活动")
            if question_id in assessment_occupied:
                raise HTTPException(422, "题目已被本章测验使用，不能同时选入练习")
            if question_id in inserted_occupied:
                raise HTTPException(422, "题目已被课件随堂练习使用，不能同时选入练习")
        if question.kind == "interactive" and activity.kind != "practice":
            raise HTTPException(422, "交互练习题只能用于练习活动")
        if activity.kind == "assessment":
            if (question.source or {}).get("usage") == "practice":
                raise HTTPException(422, "练习专用题目不能选入测验活动")
            if (question.source or {}).get("usage") == "inserted_page":
                raise HTTPException(422, "随堂专用题目不能选入测验活动")
            if question_id in practice_occupied:
                raise HTTPException(422, "题目已被本章练习使用，不能同时选入测验")
            if question_id in inserted_occupied:
                raise HTTPException(422, "题目已被课件随堂练习使用，不能同时选入测验")
        if question.owner_id not in {None, activity.owner_id}:
            raise HTTPException(403, "题目必须属于活动教师或共享题库")
        if question.status != "ready":
            raise HTTPException(422, "只有已就绪题目可以用于活动")
        if activity.chapter_id not in question_chapter_ids(db, question.id):
            raise HTTPException(422, "题目必须关联活动所在章节")
    with db.begin_nested():
        if question_ids != existing_ids:
            _clear_preview_activity_records(db, activity.id)
        if stale_preview_rounds:
            delete_rows(db, PracticeRound, PracticeRound.id.in_(stale_preview_rounds))
        set_activity_questions(db, activity, question_ids)
        db.flush()
        added = set(question_ids) - set(existing_ids)
        if activity.kind == "assessment" and added:
            chapters = select(QuestionChapter.chapter_id).where(QuestionChapter.question_id.in_(added))
            points = set(db.scalars(select(QuestionKnowledgePoint.knowledge_point_id).where(QuestionKnowledgePoint.question_id.in_(added))))
            practice_stmt = select(Activity).where(
                Activity.course_instance_id == instance_id,
                Activity.chapter_id.in_(chapters),
                Activity.kind == "practice",
                Activity.deleted_at.is_(None),
            )
            practices = list(db.scalars(practice_stmt))
            for practice in practices:
                rules = (practice.content or {}).get("practice_rules")
                if rules is None or (practice.content or {}).get("published", True) is False:
                    continue
                goal_kp_ids = [goal["knowledge_point_id"] for goal in rules.get("goals", [])]
                if points.isdisjoint(goal_kp_ids):
                    continue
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
                        f"选入测验会导致已发布知识点练习「{practice.title}」题量不足：{exc}",
                    ) from exc
    if activity.kind == "assessment":
        from app.assessment_amendments import amend_sheets, amendment_summary
        affected = amend_sheets(db, activity.id, question_ids)
        return amendment_summary(affected, set(question_ids) - set(existing_ids), (), set(existing_ids) - set(question_ids))
    return None
