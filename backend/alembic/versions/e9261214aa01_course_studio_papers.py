"""Keep private assessment assembly work separate from published activities."""

from alembic import op
import sqlalchemy as sa

revision = "e9261214aa01"
down_revision = "d8261210aa01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "course_studio_papers",
        sa.Column("course_instance_id", sa.Integer(), sa.ForeignKey("course_instances.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("chapter_id", sa.Integer(), sa.ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("teacher_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("activity_key", sa.String(100), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("paper", sa.JSON(none_as_null=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("course_studio_papers")
