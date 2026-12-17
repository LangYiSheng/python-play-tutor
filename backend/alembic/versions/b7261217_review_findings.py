"""Store the teacher-facing findings with the submitted edition."""

import sqlalchemy as sa
from alembic import op

revision = "b7261217"
down_revision = "b6261217"


def upgrade():
    op.add_column("work_reviews", sa.Column("findings", sa.JSON))


def downgrade():
    op.drop_column("work_reviews", "findings")
