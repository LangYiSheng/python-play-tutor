"""Resolve report visibility and historical course labels once per request."""
from dataclasses import dataclass
from typing import TypeVar

from fastapi import HTTPException
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.models import Chapter, Classroom, Material, MaterialChapter, TownPreviewStudent, User
from .analytics_contracts import ChapterItem, Page, RoomItem

T = TypeVar("T")


def formal_students() -> Select[int]:
    return select(User.id).where(User.role == "student", User.id.not_in(select(TownPreviewStudent.student_user_id)))


def paginate(items: list[T], page: int, size: int) -> Page[T]:
    start = (page - 1) * size
    return {"total": len(items), "page": page, "size": size, "items": items[start:start + size]}


@dataclass
class Scope:
    classrooms: list[RoomItem]
    rooms: dict[int, str]
    chapters: dict[int, ChapterItem]
    current_chapters: set[int]
    materials: dict[int, str]
    material_chapters: dict[int, list[int]]


def course_scope(db: Session, course_id: int, classroom_id: int | None) -> Scope:
    classrooms: list[RoomItem] = [
        {"id": rid, "name": name, "status": status}
        for rid, name, status in db.execute(select(Classroom.id, Classroom.name, Classroom.status).where(
            Classroom.course_id == course_id, Classroom.status.in_(("active", "archived"))
        ).order_by(Classroom.status, Classroom.name, Classroom.id))
    ]
    rooms = {r["id"]: r["name"] for r in classrooms if classroom_id is None or classroom_id == r["id"]}
    if classroom_id is not None and not rooms:
        raise HTTPException(404, "此课程中找不到该班级")
    chapters: dict[int, ChapterItem] = {}
    current_chapters: set[int] = set()
    for cid, title, order, deleted_at in db.execute(select(Chapter.id, Chapter.title, Chapter.order_index, Chapter.deleted_at).where(
            Chapter.course_instance_id == course_id
        ).order_by(Chapter.order_index, Chapter.id).execution_options(include_deleted=True)):
        chapters[cid] = {"id": cid, "title": title, "order_index": order}
        if deleted_at is None:
            current_chapters.add(cid)
    materials = {mid: title for mid, title in db.execute(select(Material.id, Material.title).where(
        Material.course_instance_id == course_id).execution_options(include_deleted=True))}
    material_chapters: dict[int, list[int]] = {}
    for mid, cid in db.execute(select(MaterialChapter.material_id, MaterialChapter.chapter_id).join(Chapter).where(
        MaterialChapter.material_id.in_(materials), Chapter.course_instance_id == course_id
    ).order_by(Chapter.order_index, Chapter.id).execution_options(include_deleted=True)):
        material_chapters.setdefault(mid, []).append(cid)
    return Scope(classrooms, rooms, chapters, current_chapters, materials, material_chapters)
