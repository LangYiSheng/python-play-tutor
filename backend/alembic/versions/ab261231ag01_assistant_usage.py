"""Separate provider token reports from conservative assistant quota debits."""

import sqlalchemy as sa
from alembic import op

revision = "ab261231ag01"
down_revision = "ab261230af01"
branch_labels = None
depends_on = None

FIELDS = ("reported_tokens", "input_tokens", "output_tokens", "measured_calls")


def upgrade() -> None:
    for field in FIELDS:
        op.add_column("assistant_calls", sa.Column(field, sa.Integer(), nullable=True))
    op.create_index("ix_assistant_calls_created", "assistant_calls", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_assistant_calls_created", table_name="assistant_calls")
    for field in reversed(FIELDS):
        op.drop_column("assistant_calls", field)
