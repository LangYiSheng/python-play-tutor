"""Install Songyin Market inventory and backfill previously earned stars."""
from alembic import op
import sqlalchemy as sa

revision = "fe261208aa01"
down_revision = "fd261205aa01"
branch_labels = None
depends_on = None


def scope(primary_key: bool = True) -> tuple[sa.Column, sa.Column]:
    return (
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, primary_key=primary_key),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False, primary_key=primary_key),
    )


def upgrade() -> None:
    op.create_table(
        "currency_ledger", sa.Column("id", sa.Integer(), primary_key=True), *scope(False),
        sa.Column("source_type", sa.String(16), nullable=False), sa.Column("source_key", sa.String(200), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False), sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "classroom_id", "source_type", "source_key", name="uq_currency_source"),
        sa.CheckConstraint("(source_type = 'star_gain' AND amount = 20) OR "
                           "(source_type IN ('purchase','code_frame') AND amount < 0)", name="ck_currency_source_amount"),
    )
    op.create_table("user_market_items", *scope(), sa.Column("item_id", sa.String(64), primary_key=True))
    op.create_table(
        "user_market_profiles", *scope(), sa.Column("outfit_id", sa.String(64), server_default="outfit_default", nullable=False),
        sa.Column("dye_id", sa.String(64), server_default="original", nullable=False), sa.Column("pet_id", sa.String(64)),
        sa.Column("pet_name", sa.String(12)), sa.Column("title_id", sa.String(64)),
        sa.Column("photo_wall_visible", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_table(
        "player_market_anchors", *scope(), sa.Column("chapter_id", sa.Integer(), sa.ForeignKey("chapters.id", ondelete="SET NULL")),
        sa.Column("map_revision", sa.Integer()),
        sa.Column("map_key", sa.String(40), nullable=False), sa.Column("tile_x", sa.Integer(), nullable=False),
        sa.Column("tile_y", sa.Integer(), nullable=False), sa.Column("direction", sa.String(8), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table("cottage_placements", *scope(), sa.Column("slot", sa.String(40), primary_key=True),
                    sa.Column("item_id", sa.String(64), nullable=False))
    op.create_table("cottage_code_frames", *scope(), sa.Column("slot", sa.String(40), primary_key=True),
                    sa.Column("submission_id", sa.String(36), sa.ForeignKey("submissions.id", ondelete="CASCADE"), nullable=False),
                    sa.Column("title", sa.String(80), nullable=False),
                    sa.Column("note", sa.String(300), nullable=False, server_default=""))
    op.execute("""
        INSERT INTO currency_ledger (user_id, classroom_id, source_type, source_key, amount, note, created_at)
        SELECT user_id, classroom_id, 'star_gain',
               'star:' || CAST(chapter_id AS VARCHAR) || ':' || task_key || ':' || CAST(level AS VARCHAR),
               20, '任务升星', updated_at
        FROM task_star_bests CROSS JOIN (SELECT 1 AS level UNION ALL SELECT 2 UNION ALL SELECT 3) AS levels
        WHERE level <= best_stars
        ON CONFLICT (user_id, classroom_id, source_type, source_key) DO NOTHING
    """)


def downgrade() -> None:
    # Restore any player parked in a market room back to their anchor (or safe town_hub spawn) before dropping market tables.
    valid_anchor = (
        "a.user_id = player_positions.user_id "
        "AND a.classroom_id = player_positions.classroom_id "
        "AND a.map_key NOT IN ('market_hub', 'market_tailor', 'market_academy', 'market_cottage') "
        "AND (a.chapter_id IS NULL OR EXISTS (SELECT 1 FROM chapters WHERE chapters.id = a.chapter_id))"
    )
    op.execute(f"""
        UPDATE player_positions
        SET map_key = COALESCE((SELECT a.map_key FROM player_market_anchors AS a WHERE {valid_anchor}), 'town_hub'),
            tile_x = COALESCE((SELECT a.tile_x FROM player_market_anchors AS a WHERE {valid_anchor}), 28),
            tile_y = COALESCE((SELECT a.tile_y FROM player_market_anchors AS a WHERE {valid_anchor}), 38),
            direction = COALESCE((SELECT a.direction FROM player_market_anchors AS a WHERE {valid_anchor}), 'down'),
            chapter_id = (SELECT a.chapter_id FROM player_market_anchors AS a WHERE {valid_anchor}),
            map_revision = (SELECT a.map_revision FROM player_market_anchors AS a WHERE {valid_anchor})
        WHERE map_key IN ('market_hub', 'market_tailor', 'market_academy', 'market_cottage')
    """)
    for name in ("cottage_code_frames", "cottage_placements", "player_market_anchors",
                 "user_market_profiles", "user_market_items", "currency_ledger"):
        op.drop_table(name)
