import hashlib
import hmac
import secrets
import threading
from datetime import datetime, timedelta, UTC
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session
from .config import dev_tools_enabled
from .db import get_db
from .models import AuthSession, Classroom, TownPreviewStudent, User, WorldFlag
from .account_ids import normalize_student_id
from .password_policy import MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH

router = APIRouter(prefix="/auth", tags=["auth"])
bearer = HTTPBearer(auto_error=False)
_SCRYPT_SEMAPHORE = threading.BoundedSemaphore(8)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    with _SCRYPT_SEMAPHORE:
        digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
    return salt.hex() + ":" + digest.hex()


def verify_password(password: str, encoded: str) -> bool:
    salt_hex, _, digest = encoded.partition(":")
    if not salt_hex or not digest:
        return False
    try:
        salt = bytes.fromhex(salt_hex)
    except ValueError:
        return False
    with _SCRYPT_SEMAPHORE:
        computed = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1).hex()
    return hmac.compare_digest(computed, digest)


def public_user(user: User, *, town_preview: bool = False) -> dict:
    payload = {
        "id": user.id,
        "student_id": user.student_id,
        "name": user.name,
        "role": user.role,
        "must_change_password": user.must_change_password,
        "dev_tools_enabled": user.role == "student" and (town_preview or dev_tools_enabled()),
    }
    if town_preview:
        payload["town_preview"] = True
    return payload


def preview_classroom(db: Session, preview: TownPreviewStudent) -> Classroom:
    classroom = db.get(Classroom, preview.classroom_id)
    teacher = db.get(User, preview.teacher_id)
    if not classroom or classroom.status not in ("active", "preview") or not teacher or not teacher.student_id or teacher.disabled or teacher.must_change_password or (
        teacher.role != "admin" and (teacher.role != "teacher" or classroom.teacher_id != teacher.id)
    ):
        raise HTTPException(403, "此体验账号已无权进入班级")
    return classroom


def as_utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def current_user(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)], db: Annotated[Session, Depends(get_db)]) -> User:
    return session_user(request.url.path, credentials, db)


def session_user(path: str, credentials: HTTPAuthorizationCredentials | None, db: Session) -> User:
    if credentials is None:
        raise HTTPException(401, "请先登录")
    now = datetime.now(UTC)
    row = db.execute(
        select(
            AuthSession.expires_at,
            AuthSession.preview_teacher_token_hash,
            User,
        )
        .outerjoin(User, User.id == AuthSession.user_id)
        .where(AuthSession.token_hash == token_hash(credentials.credentials))
        .execution_options(populate_existing=True)
    ).first()
    if not row or as_utc(row[0]) <= now:
        raise HTTPException(401, "登录已过期")
    _, preview_teacher_token_hash, user = row
    if not user or not user.student_id or user.disabled:
        raise HTTPException(401, "账号不可用")
    if preview_teacher_token_hash:
        teacher_session = db.get(AuthSession, preview_teacher_token_hash)
        preview = db.get(TownPreviewStudent, user.id)
        if (user.role != "student" or not preview or not teacher_session or teacher_session.user_id != preview.teacher_id
                or as_utc(teacher_session.expires_at) <= now):
            raise HTTPException(401, "体验会话已结束，请从教师工作台重新进入")
        preview_classroom(db, preview)
        user._preview_classroom_id = preview.classroom_id
        user._preview_teacher_token_hash = preview_teacher_token_hash
    else:
        user._preview_classroom_id = None
        user._preview_teacher_token_hash = None
    if user.must_change_password and path not in {"/api/auth/me", "/api/auth/password", "/api/auth/logout"}:
        raise HTTPException(403, "请先修改初始密码")
    return user


def require_teacher(user: Annotated[User, Depends(current_user)]) -> User:
    if user.role not in {"teacher", "admin"}:
        raise HTTPException(403, "需要教师权限")
    return user


def require_admin(user: Annotated[User, Depends(require_teacher)]) -> User:
    if user.role != "admin":
        raise HTTPException(403, "需要管理员权限")
    return user


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)

    @field_validator("student_id")
    @classmethod
    def valid_student_id(cls, value: str) -> str:
        return normalize_student_id(value)


def issue(db, user, *, preview_teacher_token_hash: str | None = None):
    token = secrets.token_urlsafe(40)
    db.add(
        AuthSession(token_hash=token_hash(token), user_id=user.id, expires_at=datetime.now(UTC) + timedelta(days=7),
                    preview_teacher_token_hash=preview_teacher_token_hash)
    )
    db.commit()
    return {"access_token": token, "token_type": "bearer", "user": public_user(user, town_preview=preview_teacher_token_hash is not None)}


def _lock_user_for_update(db: Session, user_id: int) -> User | None:
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(User).where(User.id == user_id).values(id=User.id))
    return db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


@router.post("/login")
def login(body: LoginInput, db: Annotated[Session, Depends(get_db)]):
    snapshot = db.execute(
        select(
            User.id,
            User.password_hash,
            TownPreviewStudent.student_user_id,
        )
        .outerjoin(TownPreviewStudent, TownPreviewStudent.student_user_id == User.id)
        .where(User.student_id == body.student_id)
    ).first()
    db.commit()
    if not snapshot or snapshot[2] is not None:
        raise HTTPException(401, "账号或密码错误")
    user_id, expected_hash, _ = snapshot
    if not verify_password(body.password, expected_hash):
        raise HTTPException(401, "账号或密码错误")
    user = _lock_user_for_update(db, user_id)
    if (
        not user
        or user.student_id != body.student_id
        or db.get(TownPreviewStudent, user.id) is not None
        or not hmac.compare_digest(user.password_hash, expected_hash)
    ):
        db.commit()
        raise HTTPException(401, "账号或密码错误")
    if user.disabled:
        db.commit()
        raise HTTPException(401, "此账号已停用")
    return issue(db, user)


class PasswordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str | None = Field(default=None, min_length=1, max_length=MAX_PASSWORD_LENGTH)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)


@router.post("/password")
def change_password(
    body: PasswordInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)] = None,
):
    user_id = user.id
    if db.get(TownPreviewStudent, user_id):
        db.commit()
        raise HTTPException(403, "体验账号通过教师工作台进入")
    snapshot = db.execute(
        select(User.student_id, User.password_hash, User.must_change_password, User.disabled)
        .where(User.id == user_id)
    ).first()
    db.commit()
    if not snapshot or not snapshot[0] or snapshot[3]:
        raise HTTPException(401, "账号不可用")
    student_id, expected_hash, must_change_password, _ = snapshot
    if body.current_password is None and not must_change_password:
        raise HTTPException(400, "请输入当前密码")
    if body.current_password is not None and not verify_password(body.current_password, expected_hash):
        raise HTTPException(400, "当前密码不正确")
    if body.new_password == student_id or verify_password(body.new_password, expected_hash):
        raise HTTPException(422, "新密码不能与登录账号或当前密码相同")
    new_hash = hash_password(body.new_password)

    locked_user = _lock_user_for_update(db, user_id)
    if not locked_user or not locked_user.student_id or locked_user.disabled:
        db.commit()
        raise HTTPException(401, "账号不可用")
    if db.get(TownPreviewStudent, user_id):
        db.commit()
        raise HTTPException(403, "体验账号通过教师工作台进入")
    if credentials is not None:
        current_token_hash = token_hash(credentials.credentials)
        active_session = db.scalar(
            select(AuthSession)
            .where(AuthSession.token_hash == current_token_hash)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if not active_session or active_session.user_id != user_id or as_utc(active_session.expires_at) <= datetime.now(UTC):
            db.commit()
            raise HTTPException(401, "登录已过期")
    if not hmac.compare_digest(locked_user.password_hash, expected_hash):
        db.commit()
        if body.current_password is not None:
            raise HTTPException(400, "当前密码不正确")
        raise HTTPException(409, "密码已在其他请求中更新，请重新登录")
    if body.current_password is None and not locked_user.must_change_password:
        db.commit()
        raise HTTPException(400, "请输入当前密码")
    if body.new_password == locked_user.student_id:
        db.commit()
        raise HTTPException(422, "新密码不能与登录账号或当前密码相同")
    locked_user.password_hash = new_hash
    locked_user.must_change_password = False
    db.execute(delete(AuthSession).where(AuthSession.user_id == locked_user.id))
    return issue(db, locked_user)


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    return public_user(user, town_preview=db.get(TownPreviewStudent, user.id) is not None)


@router.post("/logout")
def logout(
    credentials: Annotated[HTTPAuthorizationCredentials, Depends(bearer)],
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_db)],
):
    user_id = user.id
    current_token_hash = token_hash(credentials.credentials)
    if db.get_bind().dialect.name == "sqlite":
        db.commit()
    _lock_user_for_update(db, user_id)
    session = db.scalar(
        select(AuthSession)
        .where(AuthSession.token_hash == current_token_hash, AuthSession.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if session:
        if user.role in ("admin", "teacher"):
            db.execute(delete(WorldFlag).where(WorldFlag.key == f"dev_demo_pass:{current_token_hash[:32]}"))
        db.delete(session)
    db.commit()
    return {"ok": True}
