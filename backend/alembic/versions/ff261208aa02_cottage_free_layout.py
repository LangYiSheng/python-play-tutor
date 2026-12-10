"""Migrate the six cottage slots to a class-scoped grid layout."""
import json

from alembic import context, op
import sqlalchemy as sa

revision = "ff261208aa02"
down_revision = "fe261208aa01"
branch_labels = None
depends_on = None

# Frozen coordinates from the original six slots, independent of future catalogs.
ANCHORS = {
    "rug_center": (8, 7), "desk_corner": (3, 8), "plant_left": (2, 4),
    "plant_right": (15, 4), "bookshelf_wall": (14, 3), "lamp_corner": (15, 9),
}
ANCHOR_TO_SLOT = {coords: slot for slot, coords in ANCHORS.items()}


def _case_coord(index: int) -> str:
    branches = " ".join(f"WHEN '{slot}' THEN {coords[index]}" for slot, coords in ANCHORS.items())
    return f"CASE slot {branches} END"


def upgrade() -> None:
    op.add_column("user_market_items", sa.Column("quantity", sa.Integer(), nullable=False, server_default="1"))
    op.create_table(
        "cottage_layouts",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("items", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("preset_key", sa.String(40)),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    x_expr = _case_coord(0)
    y_expr = _case_coord(1)
    layer_expr = "CASE WHEN slot = 'rug_center' THEN 'floor' ELSE 'furniture' END"
    dialect = op.get_context().dialect.name
    if dialect == "postgresql":
        op.execute(f"""
            INSERT INTO cottage_layouts (user_id, classroom_id, items)
            SELECT user_id, classroom_id,
                   json_agg(
                       json_build_object(
                           'instance_id', item_id || ':' || '1',
                           'item_id', item_id,
                           'x', {x_expr},
                           'y', {y_expr},
                           'variant', NULL,
                           'layer', {layer_expr}
                       )
                       ORDER BY slot
                   )
            FROM cottage_placements
            GROUP BY user_id, classroom_id
        """)
    else:
        op.execute(f"""
            INSERT INTO cottage_layouts (user_id, classroom_id, items)
            SELECT user_id, classroom_id,
                   json_group_array(
                       json_object(
                           'instance_id', item_id || ':' || '1',
                           'item_id', item_id,
                           'x', {x_expr},
                           'y', {y_expr},
                           'variant', NULL,
                           'layer', {layer_expr}
                       )
                   )
            FROM (
                SELECT user_id, classroom_id, slot, item_id
                FROM cottage_placements
                ORDER BY user_id, classroom_id, slot
            ) AS ordered_placements
            GROUP BY user_id, classroom_id
        """)


def downgrade() -> None:
    if not context.is_offline_mode():
        connection = op.get_bind()
        multi = connection.execute(sa.text("SELECT 1 FROM user_market_items WHERE quantity > 1 LIMIT 1")).first()
        if multi is not None:
            raise RuntimeError("无法无损降级：存在多件已购家具库存，请先恢复升级前数据库备份")
        placements = {
            (r[0], r[1], r[2]): r[3]
            for r in connection.execute(sa.text("SELECT user_id, classroom_id, slot, item_id FROM cottage_placements"))
        }
        for uid, cid, raw_items in connection.execute(sa.text("SELECT user_id, classroom_id, items FROM cottage_layouts")):
            items = json.loads(raw_items) if isinstance(raw_items, str) else (raw_items or [])
            seen_slots: set[str] = set()
            for item in items:
                if item.get("variant") is not None:
                    raise RuntimeError("无法无损降级：存在家具款式配置，请先恢复升级前数据库备份")
                slot = ANCHOR_TO_SLOT.get((item.get("x"), item.get("y")))
                if slot is None or slot in seen_slots or placements.get((uid, cid, slot)) != item.get("item_id"):
                    raise RuntimeError("无法无损降级：存在旧六槽位无法表示的小屋自由布局，请先恢复升级前数据库备份")
                seen_slots.add(slot)
    op.drop_table("cottage_layouts")
    op.drop_column("user_market_items", "quantity")
