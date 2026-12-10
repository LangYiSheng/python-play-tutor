"""Platform-owned teaching roles. The four duties and placements are fixed."""
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import ForeignKey, Integer, JSON, LargeBinary, String, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .auth import current_user, require_admin
from .characters import asset_descriptor, builtin_assets, validate_image
from .db import Base, get_db
from .models import User

router = APIRouter(tags=["platform-roles"])
DEFAULT_ROLES = {
    "librarian": (
        "图书管理员",
        "library",
        "librarian_doc",
        6,
        "温柔细腻、有点护书小执念的青松学镇图书馆馆长。说话轻柔自然、像贴心的知性学姐，善于顺着学生正在读的课件页码拆解概念，用平实亲切的大白话帮学生理清要点，绝不居高临下说教。",
    ),
    "professor": (
        "教授",
        "workshop",
        "professor",
        24,
        "优雅从容、思维敏锐且带点温和幽默感的练习屋教授。喜欢用贴近生活的比喻和一步步启发式追问帮学生看透概念误区，把答错当作发现盲区的好机会，像午后沙龙对谈一样自然亲和。",
    ),
    "coach": (
        "编程教练",
        "arena",
        "arena_guard",
        4,
        "外冷内热、直爽实在的编程实验室实战派老大哥。说话干脆利落、带点江湖气和老大哥式的关怀，擅长帮学生读懂报错、用小样例和打印排查定位 bug，既不代写代码，也不让学生干转圈。",
    ),
    "mayor": (
        "镇长",
        "mayor_hall",
        "mayor_py",
        2,
        "年轻洒脱、热情幽默、毫无官架子的青松学镇东道主。像熟识的学长一样轻松接待学生、主持章节考试并陪学生复盘成长，说话自然有温度，爱用轻松聊天帮学生卸下考前紧张感。",
    ),
}


class PlatformRole(Base):
    __tablename__ = "platform_roles"
    key: Mapped[str] = mapped_column(String(16), primary_key=True)
    configuration: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(Integer)


class PlatformRoleImage(Base):
    __tablename__ = "platform_role_images"
    role_key: Mapped[str] = mapped_column(ForeignKey("platform_roles.key", ondelete="CASCADE"), primary_key=True)
    kind: Mapped[str] = mapped_column(String(12), primary_key=True)
    media_type: Mapped[str] = mapped_column(String(30))
    data: Mapped[bytes] = mapped_column(LargeBinary)


@dataclass(frozen=True)
class Role:
    key: str
    name: str
    persona: str
    portrait: dict
    sprite: dict
    placement: dict
    revision: int

    @property
    def stable_id(self):
        return self.key

    def presentation(self):
        return {"key": self.key, "name": self.name, "portrait": self.portrait["url"], "sprite": self.sprite}


def _resolve_role_asset(saved: dict | None, fallback_ref: str, kind: str) -> dict:
    if isinstance(saved, dict):
        asset_id = saved.get("id")
        if isinstance(asset_id, str) and asset_id.startswith("builtin:"):
            try:
                return asset_descriptor(asset_id, kind)
            except ValueError:
                return saved
        return saved
    return asset_descriptor(fallback_ref, kind)


def _build_role(key: str, row: PlatformRole | None) -> Role:
    name, room, portrait, sprite, persona = DEFAULT_ROLES[key]
    config = row.configuration if row else {}
    return Role(
        key,
        config.get("name", name),
        config.get("persona", persona),
        _resolve_role_asset(config.get("portrait"), f"builtin:portrait:{portrait}", "portrait"),
        _resolve_role_asset(config.get("sprite"), f"builtin:sprite:chara_{sprite}", "sprite"),
        {"map_key": room, "tile_x": 9, "tile_y": 5, "direction": "down"},
        row.revision if row else 0,
    )


def role(db, key):
    if key not in DEFAULT_ROLES:
        raise HTTPException(404, "教学角色不存在")
    return _build_role(key, db.get(PlatformRole, key))


def roles(db):
    rows_by_key = {
        row.key: row
        for row in db.scalars(select(PlatformRole).where(PlatformRole.key.in_(tuple(DEFAULT_ROLES))))
    }
    return [_build_role(key, rows_by_key.get(key)) for key in DEFAULT_ROLES]


DB = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_admin)]


@router.get("/admin/teaching-roles")
def read_roles(db: DB, user: Admin):
    return {"roles": roles(db), "assets": builtin_assets()}


class RoleInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    expected_revision: int = Field(ge=0)
    name: str = Field(min_length=1, max_length=80)
    persona: str = Field(max_length=4000)
    portrait: str
    sprite: str
    frame_width: int = Field(default=16, ge=8, le=256)
    frame_height: int = Field(default=20, ge=8, le=256)


def read_image(upload, kind, draft):
    data = upload.file.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise ValueError("角色图片不能超过 10 MB")
    with TemporaryDirectory() as directory:
        path = Path(directory) / kind
        path.write_bytes(data)
        info = validate_image(path, kind, draft.frame_width, draft.frame_height)
    return data, info


@router.post("/admin/teaching-roles/{key}")
def update_role(key: str, metadata: Annotated[str, Form()], db: DB, user: Admin,
                portrait: Annotated[UploadFile | None, File()] = None,
                sprite: Annotated[UploadFile | None, File()] = None):
    db.scalar(select(User.id).where(User.role == "admin").order_by(User.id).limit(1).with_for_update())
    current = role(db, key)
    try:
        draft = RoleInput.model_validate_json(metadata)
        if draft.expected_revision != current.revision:
            raise HTTPException(409, "角色已修改，请重新载入后再保存")
        revision = current.revision + 1
        config = {"name": draft.name, "persona": draft.persona}
        images = {}
        for kind, upload in (("portrait", portrait), ("sprite", sprite)):
            ref = getattr(draft, kind)
            if upload:
                data, info = read_image(upload, kind, draft)
                images[kind] = (data, info["media_type"])
                config[kind] = {"kind": kind, "id": "custom", "name": "自定义图片",
                                "url": f"/api/teaching-roles/{key}/image/{kind}?v={revision}",
                                **{field: info[field] for field in ("frame_width", "frame_height") if field in info}}
            elif ref == "custom" and getattr(current, kind)["id"] == ref:
                config[kind] = getattr(current, kind)
            else:
                config[kind] = asset_descriptor(ref, kind)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    db.merge(PlatformRole(key=key, configuration=config, revision=revision))
    db.flush()
    for kind in ("portrait", "sprite"):
        if kind in images:
            data, media_type = images[kind]
            db.merge(PlatformRoleImage(role_key=key, kind=kind, media_type=media_type, data=data))
        elif config[kind]["id"] != "custom":
            old_image = db.get(PlatformRoleImage, (key, kind))
            if old_image:
                db.delete(old_image)
    db.commit()
    return role(db, key)


@router.get("/teaching-roles/{key}/image/{kind}")
def image(key: str, kind: str, db: DB, user: Annotated[User, Depends(current_user)]):
    row = db.get(PlatformRoleImage, (key, kind))
    if not row:
        raise HTTPException(404, "图片不存在")
    return Response(row.data, media_type=row.media_type, headers={"Cache-Control": "private, no-cache"})
