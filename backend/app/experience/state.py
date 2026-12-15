"""Capture and replace scoped learner experience state."""

import hashlib
import json

from sqlalchemy import select

from app.course_scope import instance_id
from app.models import (
    Activity,
    ActivityQuestion,
    Chapter,
    ChapterRelease,
    CourseInstance,
    Material,
    PlayerPosition,
    Question,
)
from app.world_config import load_world_config


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def _compute_definition_hash(db, classroom_id):
    # Include current definitions, not only authoring revision: imports and media replacements also invalidate saves.
    course_id = instance_id(db, classroom_id)
    from app.material_blocks.models import MaterialInsertedPage
    from app.models import MaterialChapter
    result = {"world": load_world_config()}
    for model in (Chapter, Material, Activity, Question, MaterialInsertedPage):
        stmt = select(model).where(model.course_instance_id == course_id)
        model_rows = list(db.scalars(stmt))
        result[model.__tablename__] = sorted(
            [
                {
                    c.name: getattr(row, c.name)
                    for c in model.__table__.columns
                    # Adding an unused optional field must not invalidate saved checkpoints.
                    if not (model is Question and c.name == "structure" and row.structure is None)
                }
                for row in model_rows
            ],
            key=lambda row: str(row.get("id", row.get("key"))),
        )
    result["material_chapters"] = [list(row) for row in db.execute(
        select(MaterialChapter.chapter_id, MaterialChapter.material_id, MaterialChapter.task_role,
               MaterialChapter.rule, MaterialChapter.order_index).join(Material)
        .where(Material.course_instance_id == course_id).order_by(MaterialChapter.chapter_id, MaterialChapter.material_id))]
    result["releases"] = [
        {c.name: getattr(row, c.name) for c in ChapterRelease.__table__.columns}
        for row in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id == classroom_id).order_by(ChapterRelease.chapter_id))
    ]
    result["revision"] = db.get(CourseInstance, course_id).revision
    result["activity_questions"] = [
        (row.activity_id, row.question_id, row.order_index)
        for row in db.scalars(
            select(ActivityQuestion)
            .join(Activity)
            .where(Activity.course_instance_id == course_id)
            .order_by(ActivityQuestion.activity_id, ActivityQuestion.order_index)
        )
    ]
    return digest(result)


def definition_hash(db, classroom_id):
    return _compute_definition_hash(db, classroom_id)


POSITION_FIELDS = ("map_key", "tile_x", "tile_y", "direction", "chapter_id", "map_revision")


def own_rows(db, model, user, classroom_id):
    return list(db.scalars(select(model).where(model.user_id == user.id, model.classroom_id == classroom_id)))


def snapshot(db, user, classroom_id):
    from app.market.models import PlayerMarketAnchor
    from app.teaching.world.fixed import dev_override_chapter_id

    return {
        "player_positions": [{key: getattr(row, key) for key in POSITION_FIELDS}
                             for row in own_rows(db, PlayerPosition, user, classroom_id)],
        "player_market_anchors": [{key: getattr(row, key) for key in POSITION_FIELDS}
                                  for row in own_rows(db, PlayerMarketAnchor, user, classroom_id)],
        "stage_override": dev_override_chapter_id(db, user, classroom_id, None),
    }


def state_token(db, user, classroom_id, definition_hash: str | None = None):
    resolved = _compute_definition_hash(db, classroom_id) if definition_hash is None else definition_hash
    return digest([resolved, snapshot(db, user, classroom_id)])
