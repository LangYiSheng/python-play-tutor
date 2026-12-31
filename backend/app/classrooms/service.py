"""Manage classrooms, memberships and isolated teacher preview identities."""

import secrets

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import hash_password, issue, preview_classroom, token_hash
from app.chapter_maps import geometry, land
from app.chapter_tasks.service import open_chapters
from app.classrooms.access import ClassroomPayload, classroom_payload, own_classroom
from app.classrooms.contracts import ClassroomInput, JoinInput
from app.course_scope import lock_course
from app.models import Chapter, Classroom, CourseInstance, Membership, PlayerPosition, TownPreviewStudent, User
from app.teaching.world.fixed import set_stage_override
from app.teacher_scope import own_course, require_scope


class ClassroomListItem(ClassroomPayload):
    course_name: str


def list_classrooms(db: Session, user: User, include_archived: bool = False) -> list[ClassroomListItem]:
    query = (
        select(Classroom, User.name, CourseInstance.name)
        .select_from(Classroom).join(CourseInstance, CourseInstance.id == Classroom.course_id)
        .join(User, User.id == CourseInstance.teacher_id)
    )
    preview = db.get(TownPreviewStudent, user.id)
    if preview:
        classroom = preview_classroom(db, preview)
        query = query.where(Classroom.id == classroom.id)
    elif include_archived and user.role in {"teacher", "admin"}:
        query = query.where(Classroom.status.in_(("active", "archived"))).order_by((Classroom.status == "active").desc())
    else:
        query = query.where(Classroom.status == "active")
    if user.role == "teacher":
        query = query.where(CourseInstance.teacher_id == user.id)
    elif not preview and user.role != "admin":
        memberships = select(Membership.classroom_id).where(Membership.user_id == user.id)
        query = query.where(Classroom.id.in_(memberships))
    return [{**classroom_payload(item, user, name), "course_name": course_name} for item, name, course_name in db.execute(query.order_by(Classroom.id))]


def create_classroom(course_id: int, body: ClassroomInput, db: Session, user: User):
    course = own_course(db, user, course_id, exclusive=True)
    user = db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if not user or user.disabled:
        raise HTTPException(401, "账号不可用")
    item = Classroom(name=body.name.strip(), course_id=course.id, join_code=secrets.token_urlsafe(9))
    db.add(item)
    db.commit()
    return classroom_payload(item, user, db.get(User, course.teacher_id).name)


def open_town_session(classroom_id: int, db: Session, user: User, credentials: HTTPAuthorizationCredentials, chapter_id: int | None = None):
    room = own_classroom(db, user, classroom_id, exclusive=True)
    return _launch_preview(room, db, user, credentials, chapter_id)


def open_course_town_session(course_id: int, db: Session, user: User, credentials: HTTPAuthorizationCredentials, chapter_id: int | None = None):
    # The course lock serializes first use. This storage scope has no roster or releases.
    course = own_course(db, user, course_id, exclusive=True)
    room = db.scalar(select(Classroom).where(Classroom.course_id == course.id, Classroom.status == "preview"))
    if room is None:
        room = Classroom(course_id=course.id, name="课程预览", status="preview", join_code=secrets.token_urlsafe(16))
        db.add(room)
        db.flush()
    return _launch_preview(room, db, user, credentials, chapter_id)


def _launch_preview(room: Classroom, db: Session, user: User, credentials: HTTPAuthorizationCredentials, chapter_id: int | None):
    classroom_id = room.id
    chapter = require_scope(db.get(Chapter, chapter_id), room.course_id) if chapter_id is not None else None
    if chapter is not None and chapter.id not in {item.id for item in open_chapters(db, room)}:
        raise HTTPException(403, "章节尚未开放")
    preview = db.scalar(
        select(TownPreviewStudent).where(
            TownPreviewStudent.teacher_id == user.id,
            TownPreviewStudent.classroom_id == classroom_id,
        )
    )
    if preview:
        student = db.get(User, preview.student_user_id)
        if not student or student.role != "student" or student.must_change_password:
            raise HTTPException(409, "本班的体验学生账号不可用")
    else:
        student = User(
            student_id=f"{secrets.randbelow(10**32):032d}",
            name="教师体验学生",
            role="student",
            password_hash=hash_password(secrets.token_urlsafe(32)),
        )
        db.add(student)
        db.flush()
        db.add(TownPreviewStudent(student_user_id=student.id, teacher_id=user.id, classroom_id=classroom_id))
    if chapter is not None:
        _lock_student_row(db, student.id)
        set_stage_override(db, student.id, room.id, chapter.id)
        position = db.get(PlayerPosition, (student.id, room.id))
        if position is None:
            position = PlayerPosition(user_id=student.id, classroom_id=room.id)
            db.add(position)
        land(position, chapter, geometry(chapter)["shrine_landing"])
    return issue(db, student, preview_teacher_token_hash=token_hash(credentials.credentials))


def _lock_student_row(db: Session, user_id: int) -> User | None:
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(User).where(User.id == user_id).values(id=User.id))
    return db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _acquire_and_verify_join(
    db: Session,
    user_id: int,
    classroom_id: int,
    code: str,
    *,
    require_student_id: bool = True,
) -> tuple[User, Classroom]:
    if db.get_bind().dialect.name == "sqlite":
        locked_user = _lock_student_row(db, user_id)
        lock_course(db, classroom_id, exclusive=False)
    else:
        # Shared course lock fences against concurrent archive/restore/bulk-roster exclusive locks
        # while allowing distinct students in the same course to join concurrently.
        lock_course(db, classroom_id, exclusive=False)
        locked_user = _lock_student_row(db, user_id)
    if not locked_user or locked_user.disabled or (require_student_id and not locked_user.student_id):
        db.commit()
        raise HTTPException(401, "账号不可用")
    if locked_user.role != "student" or db.get(TownPreviewStudent, locked_user.id):
        db.commit()
        raise HTTPException(403, "只有正式学生可以通过加入码加入班级")
    classroom = db.get(Classroom, classroom_id, populate_existing=True)
    if not classroom or classroom.status != "active" or classroom.join_code != code:
        db.commit()
        raise HTTPException(404, "加入码无效")
    if db.scalar(other_class_members(classroom).where(Membership.user_id == locked_user.id).limit(1)):
        db.commit()
        raise HTTPException(409, "已加入本课程的其他在教班级")
    return locked_user, classroom


def join_classroom(body: JoinInput, db: Session, user: User):
    if user.role != "student" or db.get(TownPreviewStudent, user.id):
        raise HTTPException(403, "只有正式学生可以通过加入码加入班级")
    code = body.join_code.strip()
    classroom_id = db.scalar(select(Classroom.id).where(Classroom.join_code == code))
    if classroom_id is None:
        raise HTTPException(404, "加入码无效")
    if db.get_bind().dialect.name == "sqlite":
        # End the read lookup before taking SQLite's write lock to avoid SHARED->RESERVED upgrade conflicts.
        db.commit()
    require_student_id = bool(user.student_id)
    locked_user, classroom = _acquire_and_verify_join(
        db, user.id, classroom_id, code, require_student_id=require_student_id
    )
    if not db.get(Membership, (locked_user.id, classroom.id), populate_existing=True):
        db.add(Membership(user_id=locked_user.id, classroom_id=classroom.id))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            locked_user, classroom = _acquire_and_verify_join(
                db, user.id, classroom_id, code, require_student_id=require_student_id
            )
            if not db.get(Membership, (locked_user.id, classroom.id), populate_existing=True):
                db.commit()
                raise
            db.commit()
    else:
        db.commit()
    teacher = db.get(User, classroom.teacher_id)
    result = classroom_payload(classroom, locked_user, teacher.name if teacher else None)
    db.commit()
    return result


def remove_member(classroom_id: int, student_id: int, db: Session, user: User):
    own_classroom(db, user, classroom_id)
    db.scalar(select(User.id).where(User.id == student_id).with_for_update())
    item = db.get(Membership, (student_id, classroom_id), populate_existing=True)
    if item:
        db.delete(item)
        db.commit()
    return {"ok": True}


def other_class_members(classroom):
    return select(Membership.user_id).join(Classroom, Classroom.id == Membership.classroom_id).where(
        Classroom.course_id == classroom.course_id, Classroom.id != classroom.id, Classroom.status == "active"
    )
