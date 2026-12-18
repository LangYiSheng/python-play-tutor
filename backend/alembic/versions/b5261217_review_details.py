"""Keep the review snapshot independent from the editable draft."""

import sqlalchemy as sa
from alembic import op

revision = "b5261217"
down_revision = "b4261217"


def upgrade():
    for name in ("report_reason", "report_note", "decision"):
        op.add_column("practice_ratings", sa.Column(name, sa.String, nullable=False, server_default=""))
    op.add_column(
        "practice_ratings", sa.Column("confirmed", sa.Boolean, nullable=False, server_default=sa.false())
    )
    op.add_column("practice_ratings", sa.Column("updated", sa.DateTime(timezone=True)))
    op.add_column("work_reviews", sa.Column("note", sa.String, nullable=False, server_default=""))
    op.add_column("work_reviews", sa.Column("snapshot", sa.JSON))
    op.add_column("work_reviews", sa.Column("created", sa.DateTime(timezone=True)))


def downgrade():
    for name in ("report_reason", "report_note", "decision", "confirmed", "updated"):
        op.drop_column("practice_ratings", name)
    for name in ("note", "snapshot", "created"):
        op.drop_column("work_reviews", name)
