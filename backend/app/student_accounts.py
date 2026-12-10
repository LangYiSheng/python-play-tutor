"""Teacher-owned classroom account provisioning and bounded roster imports."""
import csv
import io
import re
import zipfile
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from itertools import islice
from xml.etree.ElementTree import ParseError
from defusedxml.common import DefusedXmlException
from typing import Annotated, Literal, TypedDict
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .account_ids import normalize_student_id
from .auth import hash_password, require_teacher
from app.classrooms.access import own_classroom
from .db import get_db
from .models import AuthSession, Chapter, ChapterRelease, Classroom, Membership, TownPreviewStudent, User
from .password_policy import MIN_PASSWORD_LENGTH
from .progress_reset import reset_students_progress

router = APIRouter(prefix="/teacher/classrooms/{classroom_id}/students", tags=["student accounts"])
MAX_ROWS = 500
MAX_FILE = 2 * 1024 * 1024
HEADER_ROWS = 20
HEADER_COLUMNS = 50


class AccountNameInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("姓名不能为空")
        return value.strip()


class StudentInput(AccountNameInput):
    student_id: str = Field(min_length=1, max_length=32)

    @field_validator("student_id")
    @classmethod
    def valid_id(cls, value: str) -> str:
        return normalize_student_id(value)


class CreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    students: list[StudentInput] = Field(min_length=1, max_length=MAX_ROWS)


def new_student_account(student_id: str, name: str, *, password_hash: str | None = None) -> User:
    return User(
        student_id=student_id,
        name=name,
        role="student",
        password_hash=password_hash if password_hash is not None else hash_password(student_id),
        must_change_password=True,
    )


class InspectedStudent(TypedDict):
    student_id: str
    name: str
    action: Literal["existing", "bind", "create"]


def inspect_students(db: Session, classroom_id: int, students: list[StudentInput],
                     row_numbers: list[int] | None = None) -> list[InspectedStudent]:
    seen: set[str] = set()
    errors: list[str] = []
    result: list[InspectedStudent] = []
    existing = {
        u.student_id: u
        for u in db.scalars(
            select(User)
            .where(User.student_id.in_([s.student_id for s in students]))
            .execution_options(populate_existing=True)
        )
    }
    previews = set(db.scalars(select(TownPreviewStudent.student_user_id).where(
        TownPreviewStudent.student_user_id.in_([u.id for u in existing.values()]))))
    members = set(db.scalars(select(Membership.user_id).where(Membership.classroom_id == classroom_id)))
    from .classrooms.service import other_class_members
    elsewhere = set(db.scalars(other_class_members(db.get(Classroom, classroom_id)).where(
        Membership.user_id.in_([u.id for u in existing.values()]))))
    indices = range(2, len(students) + 2) if row_numbers is None else row_numbers
    for index, student in zip(indices, students, strict=True):
        old = existing.get(student.student_id)
        if student.student_id in seen:
            errors.append(f"第{index}行：学号重复")
        elif old and (old.role != "student" or old.id in previews or (old.disabled and old.id not in members)):
            errors.append(f"第{index}行：该学号不能作为正式学生加入班级")
        elif old and old.id in elsewhere:
            errors.append(f"第{index}行：该学生已加入本课程的其他在教班级")
        elif old and old.id not in members and old.name != student.name:
            errors.append(f"第{index}行：学号与姓名不匹配，请核对名册")
        elif not old and len(student.student_id) < MIN_PASSWORD_LENGTH:
            errors.append(f"第{index}行：新生学号至少须有{MIN_PASSWORD_LENGTH}位，用于设置初始密码")
        else:
            action: Literal["existing", "bind", "create"] = ("existing" if old.id in members else "bind") if old else "create"
            result.append({"student_id": student.student_id, "name": old.name if old else student.name, "action": action})
        seen.add(student.student_id)
    if errors:
        raise HTTPException(422, "；".join(errors[:20]))
    return result


class RosterStudent(TypedDict):
    id: int
    student_id: str | None
    name: str
    must_change_password: bool
    disabled: bool


@router.get("")
def roster(classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> list[RosterStudent]:
    own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    rows = db.scalars(select(User).join(Membership).where(Membership.classroom_id == classroom_id, User.role == "student").order_by(User.student_id))
    return [{"id": u.id, "student_id": u.student_id, "name": u.name, "must_change_password": u.must_change_password,
             "disabled": u.disabled} for u in rows]


def _reload_active_teacher(db: Session, teacher_id: int) -> User:
    teacher = db.get(User, teacher_id, populate_existing=True)
    if not teacher or not teacher.student_id or teacher.disabled:
        db.commit()
        raise HTTPException(401, "账号不可用")
    if teacher.role not in {"teacher", "admin"}:
        db.commit()
        raise HTTPException(403, "需要教师权限")
    return teacher


def _lock_users_by_student_ids(db: Session, student_ids: Sequence[str]) -> list[User]:
    if not student_ids:
        return []
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(User).where(User.student_id.in_(student_ids)).values(id=User.id))
    return list(
        db.scalars(
            select(User)
            .where(User.student_id.in_(student_ids))
            .order_by(User.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


@router.post("", status_code=201)
def create_students(classroom_id: int, body: CreateInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    teacher_id = user.id
    own_classroom(db, user, classroom_id, exclusive=False)
    preview_rows = inspect_students(db, classroom_id, body.students)
    to_hash = [row["student_id"] for row in preview_rows if row["action"] == "create"]
    previously_existing_sids = {row["student_id"] for row in preview_rows if row["action"] != "create"}
    db.commit()

    prehashed = {sid: hash_password(sid) for sid in to_hash}

    reloaded_user = _reload_active_teacher(db, teacher_id)
    try:
        classroom = own_classroom(db, reloaded_user, classroom_id, exclusive=True)
        requested_by_sid = {s.student_id: s.name for s in body.students}
        # Lock all existing candidate User rows in ascending User.id order before re-validating
        # so refreshed role, name, disabled, and membership state are authoritative.
        locked_existing = _lock_users_by_student_ids(db, list(requested_by_sid))
        locked_by_sid = {u.student_id: u for u in locked_existing if u.student_id is not None}
        if any(sid not in locked_by_sid for sid in previously_existing_sids):
            db.rollback()
            raise HTTPException(409, "学号或班级关系已变化，请重新预览；本次未创建任何账号")
        rows = inspect_students(db, classroom_id, body.students)

        # Never compute scrypt inside the course exclusive lock: if any 'create' student_id
        # was not prehashed in Phase 2, roll back the entire batch with 409.
        if any(row["student_id"] not in prehashed for row in rows if row["action"] == "create"):
            db.rollback()
            raise HTTPException(409, "学号或班级关系已变化，请重新预览；本次未创建任何账号")

        bind_sids = [row["student_id"] for row in rows if row["action"] == "bind"]
        if bind_sids:
            if any(sid not in locked_by_sid for sid in bind_sids):
                db.rollback()
                raise HTTPException(409, "学号或班级关系已变化，请重新预览；本次未创建任何账号")
            bind_user_ids = [locked_by_sid[sid].id for sid in bind_sids]
            preview_ids = set(
                db.scalars(select(TownPreviewStudent.student_user_id).where(TownPreviewStudent.student_user_id.in_(bind_user_ids)))
            )
            current_members = _member_ids_in_classroom(db, classroom_id, bind_user_ids)
            from .classrooms.service import other_class_members

            elsewhere_ids = set(
                db.scalars(other_class_members(classroom).where(Membership.user_id.in_(bind_user_ids)))
            )
            for sid in bind_sids:
                bound_user = locked_by_sid[sid]
                if (
                    bound_user.role != "student"
                    or bound_user.disabled
                    or bound_user.id in preview_ids
                    or bound_user.name != requested_by_sid.get(sid)
                    or bound_user.id in current_members
                    or bound_user.id in elsewhere_ids
                ):
                    db.rollback()
                    raise HTTPException(409, "学号或班级关系已变化，请重新预览；本次未创建任何账号")

        new_users = [
            new_student_account(
                row["student_id"],
                row["name"],
                password_hash=prehashed[row["student_id"]],
            )
            for row in rows
            if row["action"] == "create"
        ]
        if new_users:
            db.add_all(new_users)
            db.flush()
        memberships = [
            Membership(user_id=locked_by_sid[sid].id, classroom_id=classroom_id)
            for sid in bind_sids
        ] + [
            Membership(user_id=student.id, classroom_id=classroom_id)
            for student in new_users
        ]
        if memberships:
            db.add_all(memberships)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "学号或班级关系已变化，请重新预览；本次未创建任何账号") from exc
    except HTTPException:
        db.rollback()
        raise
    created = len(new_users)
    bound = len(bind_sids)
    return {"created": created, "bound": bound, "existing": len(rows) - created - bound}


class DetectedColumns(TypedDict):
    header_row: int
    student_id_header: str
    student_id_column: int
    name_header: str
    name_column: int


@dataclass
class ParsedTable:
    students: list[StudentInput]
    row_numbers: list[int]
    detected_columns: DetectedColumns


class RosterParseError(ValueError):
    """User-facing validation failure during roster table parsing."""


MAX_TRAILING_EMPTY_ROWS = 200


@dataclass
class TableRow:
    values: Sequence[object]
    formulas: frozenset[int] = frozenset()


def header_pair(labels: Sequence[str]) -> tuple[int, int] | None:
    ids = sorted((i for i, label in enumerate(labels) if "学号" in label), key=lambda i: ("姓名" in labels[i], i))
    names = sorted((i for i, label in enumerate(labels) if "姓名" in label), key=lambda i: ("学号" in labels[i], i))
    return next(((i, j) for i in ids for j in names if i != j), None)


def parse_rows(rows: Iterable[TableRow]) -> ParsedTable:
    numbered = enumerate(rows, 1)
    formula_header = False
    for row_no, row in islice(numbered, HEADER_ROWS):
        labels = [re.sub(r"\s+", "", v) if isinstance(v, str) and i not in row.formulas else ""
                  for i, v in enumerate(row.values[:HEADER_COLUMNS])]
        pair = header_pair(labels)
        if pair:
            id_index, name_index = pair
            columns: DetectedColumns = {
                "header_row": row_no, "student_id_column": id_index + 1, "name_column": name_index + 1,
                "student_id_header": str(row.values[id_index]).strip(), "name_header": str(row.values[name_index]).strip(),
            }
            break
        if row.formulas:
            for i in row.formulas:
                labels[i] = str(row.values[i])
            formula_header |= header_pair(labels) is not None
    else:
        if formula_header:
            raise RosterParseError("表格不能包含公式")
        raise RosterParseError("未找到同时包含「学号」和「姓名」的表头列")

    students: list[StudentInput] = []
    row_numbers: list[int] = []
    empty_streak = 0
    for row_no, row in numbered:
        if not any(v is not None and (not isinstance(v, str) or v.strip()) for v in row.values):
            empty_streak += 1
            if empty_streak >= MAX_TRAILING_EMPTY_ROWS:
                break
            continue
        empty_streak = 0
        if len(students) == MAX_ROWS:
            raise RosterParseError("每次导入最多500名学生")
        if id_index in row.formulas or name_index in row.formulas:
            raise RosterParseError("表格不能包含公式")
        sid = row.values[id_index] if id_index < len(row.values) else None
        name = row.values[name_index] if name_index < len(row.values) else None
        if sid is not None and not isinstance(sid, str):
            raise RosterParseError(f"第{row_no}行：请将学号设为文本格式后重新填写，以保留前导零")
        try:
            students.append(StudentInput.model_validate({"student_id": sid, "name": name}))
        except ValidationError as exc:
            raise RosterParseError(f"第{row_no}行：学号须为1–32位数字，姓名须为1–80字") from exc
        row_numbers.append(row_no)
    if not students:
        raise RosterParseError("每次导入1–500名学生")
    return ParsedTable(students, row_numbers, columns)


def parse_table_with_meta(filename: str, data: bytes) -> ParsedTable:
    if len(data) > MAX_FILE:
        raise RosterParseError("文件不能超过2MB")
    if filename.lower().endswith(".csv"):
        try:
            content = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            content = data.decode("gb18030")
        reader = csv.reader(io.StringIO(content, newline=""), strict=True)
        return parse_rows(TableRow(row) for row in reader)
    if not filename.lower().endswith(".xlsx"):
        raise RosterParseError("仅支持CSV或.xlsx文件")

    from openpyxl import load_workbook
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) > 100 or sum(i.file_size for i in files) > 10 * 1024 * 1024:
            raise RosterParseError("工作簿解压后过大")
    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
    try:
        if len(workbook.worksheets) != 1:
            raise RosterParseError("请仅保留一个工作表")
        sheet = workbook.worksheets[0]
        sheet.reset_dimensions()

        def excel_rows() -> Iterator[TableRow]:
            # Read actual XML rows even when the producer supplied inaccurate sheet dimensions.
            for cells in sheet.iter_rows(max_col=HEADER_COLUMNS, max_row=1_048_576):
                yield TableRow([c.value for c in cells], frozenset(i for i, c in enumerate(cells) if c.data_type == "f"))

        return parse_rows(excel_rows())
    finally:
        workbook.close()


def parse_table(filename: str, data: bytes) -> list[StudentInput]:
    return parse_table_with_meta(filename, data).students


class ImportPreview(TypedDict):
    students: list[InspectedStudent]
    detected_columns: DetectedColumns


@router.post("/import-preview")
def preview_import(classroom_id: int, file: UploadFile, db: Annotated[Session, Depends(get_db)],
                   user: Annotated[User, Depends(require_teacher)]) -> ImportPreview:
    own_classroom(db, user, classroom_id)
    try:
        table = parse_table_with_meta(file.filename or "", file.file.read(MAX_FILE + 1))
    except (RosterParseError, ValueError, UnicodeError, csv.Error, zipfile.BadZipFile, KeyError, IndexError, TypeError, OSError, ParseError, DefusedXmlException) as exc:
        raise HTTPException(422, str(exc) if isinstance(exc, RosterParseError) else "表格无法读取，请检查文件格式") from exc
    finally:
        file.file.close()
    return {"students": inspect_students(db, classroom_id, table.students, table.row_numbers),
            "detected_columns": table.detected_columns}


class BatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_ids: list[str] = Field(min_length=1, max_length=MAX_ROWS)
    action: Literal["reset-password", "remove", "reset-progress"]
    reset_scope: Literal["all", "chapters"] = "all"
    chapter_ids: list[int] | None = Field(default=None, max_length=200)

    @field_validator("student_ids")
    @classmethod
    def valid_ids(cls, values):
        return sorted({normalize_student_id(v) for v in values})


def reset_account_password(db, account, password):
    if len(password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(422, f"账号长度不足{MIN_PASSWORD_LENGTH}位，请由管理员设置临时密码")
    account.password_hash = hash_password(password)
    account.must_change_password = True
    db.execute(delete(AuthSession).where(AuthSession.user_id == account.id))


def _member_ids_in_classroom(db: Session, classroom_id: int, user_ids: Sequence[int]) -> set[int]:
    if not user_ids:
        return set()
    return set(
        db.scalars(
            select(Membership.user_id).where(
                Membership.classroom_id == classroom_id,
                Membership.user_id.in_(user_ids),
            )
        )
    )


@router.post("/batch")
def batch_students(classroom_id: int, body: BatchInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    if body.action == "reset-password":
        teacher_id = user.id
        own_classroom(db, user, classroom_id, exclusive=False)
        preview_rows = list(db.scalars(select(User).where(User.student_id.in_(body.student_ids)).order_by(User.id)))
        preview_members = _member_ids_in_classroom(db, classroom_id, [u.id for u in preview_rows])
        if len(preview_rows) != len(body.student_ids) or any(u.role != "student" or u.id not in preview_members for u in preview_rows):
            db.commit()
            raise HTTPException(403, "只能操作当前班级的学生；本次未做任何修改")
        for student in preview_rows:
            if not student.student_id or len(student.student_id) < MIN_PASSWORD_LENGTH:
                db.commit()
                raise HTTPException(422, f"账号长度不足{MIN_PASSWORD_LENGTH}位，请由管理员设置临时密码")
        sids_to_hash = [student.student_id for student in preview_rows if student.student_id]
        db.commit()

        prehashed = {sid: hash_password(sid) for sid in sids_to_hash}

        reloaded_user = _reload_active_teacher(db, teacher_id)
        try:
            own_classroom(db, reloaded_user, classroom_id, exclusive=True)
            rows = _lock_users_by_student_ids(db, body.student_ids)
            member_ids = _member_ids_in_classroom(db, classroom_id, [u.id for u in rows])
            if len(rows) != len(body.student_ids) or any(u.role != "student" or u.id not in member_ids for u in rows):
                db.rollback()
                raise HTTPException(403, "只能操作当前班级的学生；本次未做任何修改")
            for student in rows:
                if not student.student_id or len(student.student_id) < MIN_PASSWORD_LENGTH:
                    db.rollback()
                    raise HTTPException(422, f"账号长度不足{MIN_PASSWORD_LENGTH}位，请由管理员设置临时密码")
                if student.student_id not in prehashed:
                    db.rollback()
                    raise HTTPException(409, "班级学生状态已变化，请刷新后重试；本次未做任何修改")
                student.password_hash = prehashed[student.student_id]
                student.must_change_password = True
            db.execute(delete(AuthSession).where(AuthSession.user_id.in_([s.id for s in rows])))
            db.commit()
        except HTTPException:
            db.rollback()
            raise
        return {"affected": len(rows)}

    classroom = own_classroom(db, user, classroom_id, exclusive=True)
    rows = list(
        db.scalars(
            select(User)
            .where(User.student_id.in_(body.student_ids))
            .order_by(User.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    member_ids = _member_ids_in_classroom(db, classroom_id, [u.id for u in rows])
    if len(rows) != len(body.student_ids) or any(u.role != "student" or u.id not in member_ids for u in rows):
        db.rollback()
        raise HTTPException(403, "只能操作当前班级的学生；本次未做任何修改")
    if body.action == "reset-progress":
        chapter_ids: list[int] | None = None
        if body.reset_scope == "chapters":
            if not body.chapter_ids:
                db.rollback()
                raise HTTPException(422, "请至少选择一个要重置的章节")
            chapter_ids = body.chapter_ids
        try:
            deleted = reset_students_progress(db, classroom, [s.id for s in rows], chapter_ids=chapter_ids)
            db.commit()
        except Exception:
            db.rollback()
            raise
        return {"affected": len(rows), "deleted": deleted}
    db.execute(
        delete(Membership).where(
            Membership.classroom_id == classroom_id,
            Membership.user_id.in_([s.id for s in rows]),
        )
    )
    db.commit()
    return {"affected": len(rows)}


template_router = APIRouter(tags=["student accounts"])


class ClassroomChapterOption(TypedDict):
    id: int
    order_index: int
    title: str
    release_status: str


@template_router.get("/teacher/classrooms/{classroom_id}/reset-chapters")
def classroom_chapters(
    classroom_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
) -> list[ClassroomChapterOption]:
    room = own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    releases = {
        r.chapter_id: r.status
        for r in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id == classroom_id))
    }
    chapters = db.scalars(
        select(Chapter)
        .where(Chapter.course_instance_id == room.course_id, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    return [
        {
            "id": ch.id,
            "order_index": ch.order_index,
            "title": ch.title,
            "release_status": releases.get(ch.id, "unpublished"),
        }
        for ch in chapters
    ]
TEMPLATE_EXAMPLES: tuple[tuple[str, str], ...] = (
    ("20260001", "张三"),
    ("20260002", "李四"),
)


def build_roster_template(fmt: Literal["xlsx", "csv"]) -> tuple[bytes, str, str]:
    if fmt == "csv":
        lines = ["学号,姓名", *(f"{sid},{name}" for sid, name in TEMPLATE_EXAMPLES)]
        payload = ("\ufeff" + "\r\n".join(lines) + "\r\n").encode("utf-8")
        return payload, "text/csv; charset=utf-8", "学生名册导入模板.csv"

    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.title = "学生名册"
    sheet.column_dimensions["A"].width = 18
    sheet.column_dimensions["A"].number_format = "@"
    sheet.column_dimensions["B"].width = 16
    sheet.column_dimensions["B"].number_format = "@"

    header_id = sheet.cell(row=1, column=1, value="学号")
    header_name = sheet.cell(row=1, column=2, value="姓名")
    header_id.number_format = "@"
    header_name.number_format = "@"

    for row_index, (sid, name) in enumerate(TEMPLATE_EXAMPLES, start=2):
        id_cell = sheet.cell(row=row_index, column=1, value=sid)
        name_cell = sheet.cell(row=row_index, column=2, value=name)
        id_cell.data_type = "s"
        id_cell.number_format = "@"
        name_cell.data_type = "s"
        name_cell.number_format = "@"

    # Pre-format all 500 importable rows as Text so leading zeros stay intact in Excel/WPS.
    for row_index in range(len(TEMPLATE_EXAMPLES) + 2, MAX_ROWS + 2):
        sheet.cell(row=row_index, column=1).number_format = "@"
        sheet.cell(row=row_index, column=2).number_format = "@"

    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    return (
        buffer.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "学生名册导入模板.xlsx",
    )


@template_router.get("/teacher/roster-template")
def roster_template(
    _user: Annotated[User, Depends(require_teacher)],
    fmt: Literal["xlsx", "csv"] = "xlsx",
) -> Response:
    payload, media_type, filename = build_roster_template(fmt)
    ascii_name = f"roster-template.{fmt}"
    encoded = quote(filename)
    headers = {
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}",
    }
    return Response(content=payload, media_type=media_type, headers=headers)
