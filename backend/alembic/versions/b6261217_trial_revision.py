"""Keep exhibition attempts tied to the edition that was actually tried."""

import sqlalchemy as sa
from alembic import op

revision = "b6261217"
down_revision = "b5261217"


def upgrade():
    op.add_column("work_views", sa.Column("revision", sa.Integer, nullable=False, server_default="1"))
    op.add_column("work_views", sa.Column("first_correct", sa.Boolean))
    op.execute("UPDATE work_views SET first_correct = correct")


def downgrade():
    op.drop_column("work_views", "first_correct")
    op.drop_column("work_views", "revision")
