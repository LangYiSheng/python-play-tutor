"""Record the execution lane and the provider of each metered authoring request."""

import sqlalchemy as sa
from alembic import op

revision = "ab261230af01"
down_revision = "ab261229ae01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("authoring_calls", sa.Column("provider_id", sa.String(100), nullable=False, server_default="legacy"))
    op.add_column("authoring_calls", sa.Column("lane", sa.String(20), nullable=False, server_default="generate"))
    op.add_column("authoring_calls", sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"))
    # Old receipts only distinguish planning. A slot's current operation may
    # have changed many times since its original generation request.
    op.execute(
        "UPDATE authoring_calls SET attempt=0, lane=CASE WHEN job_id IN "
        "(SELECT id FROM authoring_jobs WHERE origin='allocation') THEN 'plan' ELSE 'legacy' END"
    )


def downgrade() -> None:
    op.drop_column("authoring_calls", "attempt")
    op.drop_column("authoring_calls", "lane")
    op.drop_column("authoring_calls", "provider_id")
