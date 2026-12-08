"""Store account-scoped controls, tutorial and release preferences."""

import sqlalchemy as sa
from alembic import op

revision = "b6261208aa01"
down_revision = "fd261205aa01"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "student_preferences",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("keybindings", sa.JSON(), nullable=False),
        sa.Column("tutorial_versions", sa.JSON(), nullable=False),
        sa.Column("tutorials_muted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("last_seen_release_seq", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("student_preferences")
