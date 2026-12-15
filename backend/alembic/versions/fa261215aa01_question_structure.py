"""Add public data for structured objective practice questions."""

from alembic import op
import sqlalchemy as sa

revision = "fa261215aa01"
down_revision = "fa261214aa02"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("questions", sa.Column("structure", sa.JSON(), nullable=True))


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT 1 FROM questions WHERE structure IS NOT NULL LIMIT 1")):
        raise RuntimeError("已有结构化代码题，请先恢复升级前的备份")
    op.drop_column("questions", "structure")
