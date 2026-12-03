"""Assign deterministic outdoor maps to existing chapters."""

import hashlib
import json
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision = "fc261203aa01"
down_revision = "fb261203aa01"
branch_labels = None
depends_on = None


def upgrade():
    catalog = json.loads((Path(__file__).resolve().parents[3] / "shared/world/chapter_map_presets.json").read_text(encoding="utf-8"))
    db = op.get_bind()
    # SQLite can persist ALTER TABLE before Alembic records the revision.
    inspector = sa.inspect(db)
    for table, columns in (
        ("chapters", (sa.Column("map_mode", sa.String(24), nullable=False, server_default="procedural"),
                      sa.Column("map_config", sa.JSON()), sa.Column("map_compiled", sa.JSON()),
                      sa.Column("map_revision", sa.Integer(), nullable=False, server_default="1"))),
        ("player_positions", (sa.Column("map_revision", sa.Integer()),)),
    ):
        existing = {column["name"] for column in inspector.get_columns(table)}
        for column in columns:
            if column.name not in existing:
                op.add_column(table, column)
    chapters = sa.table("chapters", sa.column("id"), sa.column("course_instance_id"), sa.column("order_index"),
                        sa.column("stable_id"), sa.column("deleted_at"), sa.column("map_mode"),
                        sa.column("map_config", sa.JSON(none_as_null=True)), sa.column("map_compiled", sa.JSON(none_as_null=True)))
    c = chapters.c
    rows = db.execute(sa.select(c.id, c.course_instance_id, c.stable_id, c.order_index).where(c.deleted_at.is_(None))
                      .order_by(c.course_instance_id, c.order_index, c.id)).all()
    seen = set()
    fixed_ids: list[int] = []
    for chapter_id, course_id, stable_id, order in rows:
        if course_id not in seen:
            values = {"map_mode": "fixed_hub", "map_config": None, "map_compiled": None}
            seen.add(course_id)
            fixed_ids.append(int(chapter_id))
        else:
            theme = catalog["theme_order"][(max(2, order) - 2) % 5]
            options = catalog["presets_by_theme"][theme]
            digest = hashlib.sha256(f"{course_id}:{stable_id or chapter_id}:{order}".encode()).digest()
            values = {"map_mode": "procedural", **options[int.from_bytes(digest, "big") % len(options)]}
        db.execute(chapters.update().where(c.id == chapter_id).values(**values))
    positions = sa.table("player_positions", sa.column("chapter_id"), sa.column("map_revision"))
    p = positions.c
    if fixed_ids:
        db.execute(positions.update().where(p.map_revision.is_(None), p.chapter_id.is_(None) | p.chapter_id.in_(fixed_ids)).values(map_revision=1))
        db.execute(positions.update().where(p.map_revision.is_(None)).values(map_revision=0))
    else:
        db.execute(positions.update().where(p.map_revision.is_(None), p.chapter_id.is_(None)).values(map_revision=1))
        db.execute(positions.update().where(p.map_revision.is_(None)).values(map_revision=0))


def downgrade():
    op.drop_column("player_positions", "map_revision")
    for field in ("map_revision", "map_compiled", "map_config", "map_mode"):
        op.drop_column("chapters", field)
