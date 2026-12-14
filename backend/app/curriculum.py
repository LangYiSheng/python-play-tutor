"""Small teacher-owned curriculum authoring within the single Python course."""

import json
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .chapter_maps import assign_new_map, map_summary, reconcile_course_first_chapter_map, validate_chapter_map_submission
from .models import ChapterRelease, Classroom, Membership, PlayerPosition, TownPreviewStudent, now
from .auth import require_teacher
from .db import get_db
from .teacher_scope import own_course, teacher_instance_id, require_scope, new_stable_id, commit_content
from .material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from .models import Activity, Chapter, KnowledgePoint, QuestionKnowledgePoint, User

router = APIRouter(prefix="/teacher/courses/{course_id}", tags=["curriculum"])


def authoring_chapter(db, user, chapter_id, instance_id=None):
    chapter = db.get(Chapter, chapter_id)
    if not chapter:
        raise HTTPException(404, "章节不存在")
    require_scope(chapter, instance_id)
    if user.role != "admin" and chapter.owner_id not in {None, user.id}:
        raise HTTPException(403, "无权使用其他教师的私有章节")
    return chapter


def editable(item, user, instance_id=None):
    if not item:
        raise HTTPException(404, "条目不存在")
    require_scope(item, instance_id)
    if user.role != "admin" and item.owner_id != user.id:
        raise HTTPException(403, "只能编辑自己创建的条目，共享课程由管理员维护")
    return item


def validate_id_list(value):
    if not isinstance(value, list) or len(value) > 65 or any(type(item) is not int or item < 1 for item in value) or len(set(value)) != len(value):
        raise ValueError("知识点ID必须为最多65个不重复的正整数")
    return value


def validate_activity_points(db, user, chapter_id, ids, instance_id=None):
    authoring_chapter(db, user, chapter_id, instance_id)
    for point_id in ids:
        point = db.get(KnowledgePoint, point_id)
        if not point or point.course_instance_id != instance_id:
            raise HTTPException(422, "知识点必须存在且属于当前课程")
        authoring_chapter(db, user, point.chapter_id, instance_id)
        if user.role != "admin" and point.owner_id not in {None, user.id}:
            raise HTTPException(403, "无权绑定其他教师的私有知识点")


def chapter_payload(chapter):
    return {
        "id": chapter.id,
        "title": chapter.title,
        "order_index": chapter.order_index,
        "owner_id": chapter.owner_id,
        **map_summary(chapter),
        "course_id": chapter.course_instance_id,
    }


def point_payload(point):
    return {"id": point.id, "chapter_id": point.chapter_id, "title": point.title, "content": point.content, "owner_id": point.owner_id}


class ChapterMapInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    map_config: dict
    map_compiled: dict
    expected_revision: int = Field(ge=1, strict=True)


def _map_detail(db, course, chapter):
    open_rooms = db.scalar(select(func.count()).select_from(ChapterRelease)
        .join(Classroom, Classroom.id == ChapterRelease.classroom_id).where(
            Classroom.course_id == course.id, Classroom.status == "active", ChapterRelease.chapter_id == chapter.id,
            ChapterRelease.status == "published", ChapterRelease.opens_at.is_(None) | (ChapterRelease.opens_at <= now())))
    students = db.scalar(select(func.count(func.distinct(PlayerPosition.user_id))).select_from(PlayerPosition)
        .join(Classroom, Classroom.id == PlayerPosition.classroom_id)
        .join(Membership, (Membership.user_id == PlayerPosition.user_id) & (Membership.classroom_id == Classroom.id))
        .join(User, User.id == Membership.user_id).where(
            Classroom.course_id == course.id, Classroom.status == "active", PlayerPosition.chapter_id == chapter.id,
            User.role == "student", ~select(TownPreviewStudent.student_user_id).where(
                TownPreviewStudent.student_user_id == User.id).exists()))
    return {"chapter_id": chapter.id, "course_id": course.id, "title": chapter.title, "order_index": chapter.order_index,
            **map_summary(chapter), "map_compiled": chapter.map_compiled, "course_revision": course.revision,
            "open_classroom_count": open_rooms, "active_student_count": students}


@router.get("/chapters/{chapter_id}/map")
def get_map(course_id: int, chapter_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    course = own_course(db, user, course_id)
    return _map_detail(db, course, authoring_chapter(db, user, chapter_id, course.id))


@router.put("/chapters/{chapter_id}/map")
def save_map(course_id: int, chapter_id: int, body: ChapterMapInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    course = own_course(db, user, course_id, exclusive=True)
    chapter = authoring_chapter(db, user, chapter_id, course.id)
    if body.expected_revision != (chapter.map_revision or 1):
        raise HTTPException(409, "本章地图已更新，请刷新后重试")
    if chapter.map_mode == "fixed_hub":
        raise HTTPException(409, "课程首章固定使用经典青松主镇，不支持重新生成地图")
    try:
        validate_chapter_map_submission(body.map_config, body.map_compiled)
    except Exception as exc:
        raise HTTPException(422, str(exc)) from exc
    chapter.map_config, chapter.map_compiled = body.map_config, body.map_compiled
    chapter.map_revision = (chapter.map_revision or 1) + 1
    commit_content(db, course.id)
    return _map_detail(db, course, chapter)


class ChapterInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=200)
    order_index: int | None = Field(default=None, ge=1, strict=True)

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("标题不能为空白")
        return value.strip()


class ChapterUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    order_index: int | None = Field(default=None, ge=1, strict=True)

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if value is None or not value.strip():
            raise ValueError("标题不能为空")
        return value.strip()

    @field_validator("order_index")
    @classmethod
    def nonnull(cls, value):
        if value is None:
            raise ValueError("顺序不能为空")
        return value


def commit_metadata(db, instance_id=None):
    try:
        commit_content(db, instance_id)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "排序冲突或条目仍被引用，请刷新后重试") from exc


@router.post("/chapters", status_code=201)
def create_chapter(body: ChapterInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None):
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    order = body.order_index if body.order_index is not None else (db.scalar(select(func.max(Chapter.order_index)).where(Chapter.course_instance_id == instance_id)) or 0) + 1
    chapter = Chapter(title=body.title, order_index=order, owner_id=course.teacher_id, course_id=43,
                      course_instance_id=instance_id, stable_id=new_stable_id())
    assign_new_map(db, chapter)
    db.add(chapter)
    db.flush()
    reconcile_course_first_chapter_map(db, instance_id)
    commit_metadata(db, instance_id)
    return chapter_payload(chapter)


@router.put("/chapters/{chapter_id}")
def update_chapter(chapter_id: int, body: ChapterUpdate, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    chapter = editable(db.get(Chapter, chapter_id), user, instance_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(chapter, key, value)
    db.flush()
    reconcile_course_first_chapter_map(db, instance_id)
    commit_metadata(db, instance_id)
    return chapter_payload(chapter)


@router.delete("/chapters/{chapter_id}")
def delete_chapter(chapter_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    editable(db.get(Chapter, chapter_id), user, instance_id)
    raise HTTPException(409, "请先预览删除影响并完成二次确认")


class PointInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    chapter_id: int = Field(ge=1, strict=True)
    title: str = Field(min_length=1, max_length=200)
    content: dict = Field(default_factory=dict)

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("标题不能为空白")
        return value.strip()

    @field_validator("content")
    @classmethod
    def bounded(cls, value):
        if len(json.dumps(value, ensure_ascii=False)) > 30000:
            raise ValueError("知识点内容不能超过30000字符")
        return value


class PointUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: dict | None = None

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if value is None:
            raise ValueError("标题不能为空")
        return PointInput.nonblank(value)

    @field_validator("content")
    @classmethod
    def bounded(cls, value):
        if value is None:
            raise ValueError("知识点内容不能为null")
        return PointInput.bounded(value)


@router.post("/knowledge-points", status_code=201)
def create_point(body: PointInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None):
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    authoring_chapter(db, user, body.chapter_id, instance_id)
    point = KnowledgePoint(**body.model_dump(), owner_id=course.teacher_id, course_instance_id=instance_id, stable_id=new_stable_id())
    db.add(point)
    commit_metadata(db, instance_id)
    return point_payload(point)


@router.put("/knowledge-points/{point_id}")
def update_point(point_id: int, body: PointUpdate, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    point = editable(db.get(KnowledgePoint, point_id), user, instance_id)
    authoring_chapter(db, user, point.chapter_id, instance_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(point, key, value)
    commit_metadata(db, instance_id)
    return point_payload(point)


@router.delete("/knowledge-points/{point_id}")
def delete_point(point_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
                 course_id: int | None = None) -> dict[str, bool]:
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    point = editable(db.get(KnowledgePoint, point_id), user, instance_id)
    if any(db.scalar(select(model.id).where(model.knowledge_point_id == point_id).limit(1)) is not None
           for model in (MaterialInsertedPage, MaterialExerciseAttempt)):
        raise HTTPException(409, "知识点已关联随堂插页或作答记录，请调整插页或使用删除预览")
    links = select(Activity.content["knowledge_point_ids"]).where(Activity.course_instance_id == instance_id)
    if (db.scalar(select(QuestionKnowledgePoint.question_id).where(QuestionKnowledgePoint.knowledge_point_id == point_id).limit(1))
            or any(point_id in ids for ids in db.scalars(links) if ids)):
        raise HTTPException(409, "知识点已被活动引用，不能删除")
    db.delete(point)
    commit_metadata(db, instance_id)
    return {"ok": True}
