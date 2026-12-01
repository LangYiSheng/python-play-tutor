"""Authorize teacher ownership of classrooms and enforce unique class codes."""

from typing import NotRequired, TypedDict

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.course_scope import lock_course
from app.models import Classroom, User


def own_classroom(db: Session, user: User, classroom_id: int, *, exclusive: bool = False,
                  statuses: tuple[str, ...] = ("active",)) -> Classroom:
    lock_course(db, classroom_id, exclusive=exclusive)
    classroom = db.get(Classroom, classroom_id, populate_existing=True)
    if not classroom or classroom.status not in statuses:
        raise HTTPException(404, "班级不存在")
    if user.role != "admin" and classroom.teacher_id != user.id:
        raise HTTPException(403, "只能管理自己的班级")
    return classroom


class ClassroomPayload(TypedDict):
    id: int
    course_id: int
    name: str
    teacher_id: int
    status: str
    teacher_name: NotRequired[str]
    join_code: NotRequired[str]


def classroom_payload(item: Classroom, user: User, teacher_name: str | None = None) -> ClassroomPayload:
    payload: ClassroomPayload = {"id": item.id, "course_id": item.course_id, "name": item.name,
                                 "teacher_id": item.teacher_id, "status": item.status}
    if teacher_name is not None:
        payload["teacher_name"] = teacher_name
    if item.status == "active" and (item.teacher_id == user.id or user.role == "admin"):
        payload["join_code"] = item.join_code
    return payload
