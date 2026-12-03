"""Add high-concurrency indexes for judge queue, assistant budgets, and class rosters."""

import sqlalchemy as sa
from alembic import op

revision = "fb261203aa01"
down_revision = "fa261202aa01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_submissions_prepared_queue",
        "submissions",
        ["created_at", "id"],
        postgresql_where=sa.text("status = 'prepared'"),
        sqlite_where=sa.text("status = 'prepared'"),
    )
    op.create_index(
        "ix_submissions_classroom_mode_created",
        "submissions",
        ["classroom_id", "mode", "created_at"],
    )
    op.create_index(
        "ix_assistant_calls_user_created",
        "assistant_calls",
        ["user_id", "created_at"],
    )
    op.create_index(
        "ix_assistant_calls_classroom_created",
        "assistant_calls",
        ["classroom_id", "created_at"],
    )
    op.create_index(
        "ix_memberships_classroom_user",
        "memberships",
        ["classroom_id", "user_id"],
    )
    op.create_index(
        "ix_material_participation_classroom_user",
        "material_participation",
        ["classroom_id", "user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_material_participation_classroom_user", table_name="material_participation")
    op.drop_index("ix_memberships_classroom_user", table_name="memberships")
    op.drop_index("ix_assistant_calls_classroom_created", table_name="assistant_calls")
    op.drop_index("ix_assistant_calls_user_created", table_name="assistant_calls")
    op.drop_index("ix_submissions_classroom_mode_created", table_name="submissions")
    op.drop_index("ix_submissions_prepared_queue", table_name="submissions")
