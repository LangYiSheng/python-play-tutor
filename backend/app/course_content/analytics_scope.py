"""Resolve report visibility and historical course labels once per request."""
from dataclasses import dataclass
from typing import TypeVar

from fastapi import HTTPException
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.models import Chapter, Classroom, Material, MaterialChapter, TownPreviewStudent, User

from .analytics_contracts import ChapterItem, Page, RoomItem, RoomScopeName, ScopeEcho

T = TypeVar("T")


def formal_students() -> Select[int]:
    return select(User.id).where(
        User.role == "student",
        User.id.not_in(select(TownPreviewStudent.student_user_id)),
    )


def paginate(items: list[T], page: int, size: int) -> Page[T]:
    start = (page - 1) * size
    return {"total": len(items), "page": page, "size": size, "items": items[start : start + size]}


@dataclass(frozen=True)
class RoomScope:
    course_id: int
    classroom_id: int | None
    scope: RoomScopeName
    rooms: list[RoomItem]
    all_classrooms: list[RoomItem]
    archived_only: bool

    @property
    def ids(self) -> list[int]:
        return [r["id"] for r in self.rooms]

    def id_subquery(self) -> Select[int]:
        stmt = select(Classroom.id).where(Classroom.course_id == self.course_id)
        if self.classroom_id is not None:
            return stmt.where(
                Classroom.id == self.classroom_id,
                Classroom.status.in_(("active", "archived")),
            )
        if self.scope == "active":
            return stmt.where(Classroom.status == "active")
        return stmt.where(Classroom.status.in_(("active", "archived")))


def resolve_rooms(
    db: Session,
    course_id: int,
    classroom_id: int | None,
    scope: RoomScopeName,
) -> RoomScope:
    all_classrooms: list[RoomItem] = [
        {"id": rid, "name": name, "status": status}
        for rid, name, status in db.execute(
            select(Classroom.id, Classroom.name, Classroom.status)
            .where(Classroom.course_id == course_id, Classroom.status.in_(("active", "archived")))
            .order_by(Classroom.status, Classroom.name, Classroom.id)
        )
    ]
    if classroom_id is not None:
        matched = [r for r in all_classrooms if r["id"] == classroom_id]
        if not matched:
            raise HTTPException(404, "此课程中找不到该班级")
        archived_only = matched[0]["status"] == "archived"
        effective_scope: RoomScopeName = "all" if archived_only else scope
        return RoomScope(
            course_id=course_id,
            classroom_id=classroom_id,
            scope=effective_scope,
            rooms=matched,
            all_classrooms=all_classrooms,
            archived_only=archived_only,
        )
    selected = (
        [r for r in all_classrooms if r["status"] == "active"]
        if scope == "active"
        else list(all_classrooms)
    )
    return RoomScope(
        course_id=course_id,
        classroom_id=None,
        scope=scope,
        rooms=selected,
        all_classrooms=all_classrooms,
        archived_only=False,
    )


def scope_echo(rooms: RoomScope) -> ScopeEcho:
    return {
        "classroom_id": rooms.classroom_id,
        "scope": rooms.scope,
        "room_count": len(rooms.rooms),
        "archived_only": rooms.archived_only,
    }


@dataclass
class Scope:
    room_scope: RoomScope
    classrooms: list[RoomItem]
    rooms: dict[int, str]
    chapters: dict[int, ChapterItem]
    current_chapters: set[int]
    materials: dict[int, str]
    material_chapters: dict[int, list[int]]


def course_scope(
    db: Session,
    course_id: int,
    classroom_id: int | None,
    scope: RoomScopeName = "all",
) -> Scope:
    room_scope = resolve_rooms(db, course_id, classroom_id, scope)
    rooms = {r["id"]: r["name"] for r in room_scope.rooms}
    chapters: dict[int, ChapterItem] = {}
    current_chapters: set[int] = set()
    for cid, title, order, deleted_at in db.execute(
        select(Chapter.id, Chapter.title, Chapter.order_index, Chapter.deleted_at)
        .where(Chapter.course_instance_id == course_id)
        .order_by(Chapter.order_index, Chapter.id)
        .execution_options(include_deleted=True)
    ):
        chapters[cid] = {"id": cid, "title": title, "order_index": order}
        if deleted_at is None:
            current_chapters.add(cid)
    materials = {
        mid: title
        for mid, title in db.execute(
            select(Material.id, Material.title)
            .where(Material.course_instance_id == course_id)
            .execution_options(include_deleted=True)
        )
    }
    material_chapters: dict[int, list[int]] = {}
    if materials:
        for mid, cid in db.execute(
            select(MaterialChapter.material_id, MaterialChapter.chapter_id)
            .join(Material, Material.id == MaterialChapter.material_id)
            .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
            .where(
                Material.course_instance_id == course_id,
                Chapter.course_instance_id == course_id,
            )
            .order_by(Chapter.order_index, Chapter.id)
            .execution_options(include_deleted=True)
        ):
            material_chapters.setdefault(mid, []).append(cid)
    return Scope(
        room_scope=room_scope,
        classrooms=room_scope.all_classrooms,
        rooms=rooms,
        chapters=chapters,
        current_chapters=current_chapters,
        materials=materials,
        material_chapters=material_chapters,
    )
