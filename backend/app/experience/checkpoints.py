"""Save and restore version-checked learner experience checkpoints."""

import json

from fastapi import HTTPException, Request
from sqlalchemy import delete, func, select

from app.chapter_maps import outdoor_reachable
from app.chapter_tasks.service import open_chapters
from app.course_content.access import authorize_classroom
from app.experience.access import guard
from app.experience.contracts import Actor, Db, RestoreInput, SaveInput
from app.experience.state import POSITION_FIELDS, definition_hash, snapshot, state_token
from app.models import Chapter, ExperienceCheckpoint, PlayerPosition, TownPreviewStudent
from app.teaching.world.fixed import set_stage_override
from app.world_config import validate_point


def save_checkpoint(body: SaveInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    if not body.name.strip() or len(json.dumps(body.client_state)) > 262144:
        raise HTTPException(422, "名称不能为空，本机阅读和草稿状态不能超过 256KB")
    if body.request_id:
        existing = db.get(ExperienceCheckpoint, str(body.request_id))
        if existing:
            if existing.user_id != user.id or existing.classroom_id != body.classroom_id or existing.name != body.name.strip():
                raise HTTPException(409, "保存请求已使用，请刷新后重试")
            return {"id": existing.id}
    count = db.scalar(
        select(func.count())
        .select_from(ExperienceCheckpoint)
        .where(ExperienceCheckpoint.user_id == user.id, ExperienceCheckpoint.classroom_id == body.classroom_id)
    )
    if count >= 20:
        raise HTTPException(409, "每班最多保存 20 个检查点，请先删除不需要的记录")
    row = ExperienceCheckpoint(
        user_id=user.id,
        classroom_id=body.classroom_id,
        name=body.name.strip(),
        definition_hash=definition_hash(db, body.classroom_id),
        snapshot={**snapshot(db, user, body.classroom_id), "client_state": body.client_state},
    )
    if body.request_id:
        row.id = str(body.request_id)
    db.add(row)
    db.commit()
    return {"id": row.id}


def checkpoint(db, user, classroom_id, checkpoint_id):
    row = db.get(ExperienceCheckpoint, checkpoint_id)
    if not row or row.user_id != user.id or row.classroom_id != classroom_id:
        raise HTTPException(404, "检查点不存在")
    return row


def preview_restore(checkpoint_id: str, classroom_id: int, request: Request, db: Db, user: Actor):
    guard(db, user, classroom_id, request)
    row = checkpoint(db, user, classroom_id, checkpoint_id)
    current_hash = definition_hash(db, classroom_id)
    if row.definition_hash != current_hash:
        raise HTTPException(409, "课程定义或发布状态已变化，此检查点已失效")
    return {"expected": state_token(db, user, classroom_id, definition_hash=current_hash), "name": row.name}


def restore_checkpoint(checkpoint_id: str, body: RestoreInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    row = checkpoint(db, user, body.classroom_id, checkpoint_id)
    current_hash = definition_hash(db, body.classroom_id)
    if row.definition_hash != current_hash or body.expected != state_token(db, user, body.classroom_id, definition_hash=current_hash):
        raise HTTPException(409, "检查点已失效或体验状态变化，请重新预览")
    data, owner = row.snapshot, {"user_id": user.id, "classroom_id": body.classroom_id}
    room = authorize_classroom(db, user, body.classroom_id)
    preview = db.get(TownPreviewStudent, user.id)
    is_preview = preview is not None and preview.classroom_id == body.classroom_id
    open_ids = {c.id for c in open_chapters(db, room)}
    override_id = data.get("stage_override")
    if override_id is not None:
        override_chapter = db.scalar(
            select(Chapter).where(
                Chapter.id == override_id,
                Chapter.course_instance_id == room.course_id,
                Chapter.deleted_at.is_(None),
            )
        )
        if override_chapter is None or (not is_preview and override_id not in open_ids):
            raise HTTPException(409, "检查点所在章节不可恢复")
    for saved in data[PlayerPosition.__tablename__]:
        chapter = None
        if saved.get("chapter_id") is not None:
            chapter = db.scalar(
                select(Chapter).where(
                    Chapter.id == saved["chapter_id"],
                    Chapter.course_instance_id == room.course_id,
                    Chapter.deleted_at.is_(None),
                )
            )
            if chapter is None or (not is_preview and chapter.id not in open_ids and chapter.id != override_id):
                raise HTTPException(409, "检查点所在章节已失效")
        if saved["map_key"] == "town_hub":
            if not outdoor_reachable(chapter, saved["tile_x"], saved["tile_y"]):
                raise HTTPException(409, "检查点位置在当前地图不可达")
        else:
            validate_point(saved["map_key"], saved["tile_x"], saved["tile_y"])
    set_stage_override(db, user.id, body.classroom_id, override_id)
    db.execute(delete(PlayerPosition).where(PlayerPosition.user_id == user.id, PlayerPosition.classroom_id == body.classroom_id))
    for saved in data[PlayerPosition.__tablename__]:
        db.add(PlayerPosition(**owner, **{key: saved.get(key) for key in POSITION_FIELDS}))
    db.commit()
    return {"ok": True, **owner, "client_state": data.get("client_state", {})}


def delete_checkpoint(checkpoint_id: str, classroom_id: int, request: Request, db: Db, user: Actor):
    guard(db, user, classroom_id, request, mutate=True)
    db.delete(checkpoint(db, user, classroom_id, checkpoint_id))
    db.commit()
    return {"ok": True}
