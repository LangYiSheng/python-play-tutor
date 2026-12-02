"""Add nullable chapter_id to player_positions for chapter-stage world travel."""

import sqlalchemy as sa
from alembic import op

revision = "fa261202aa01"
down_revision = "f8261127aa01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("player_positions") as batch_op:
        batch_op.add_column(sa.Column("chapter_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_player_positions_chapter_id",
            "chapters",
            ["chapter_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    with op.batch_alter_table("player_positions") as batch_op:
        batch_op.drop_constraint("fk_player_positions_chapter_id", type_="foreignkey")
        batch_op.drop_column("chapter_id")
