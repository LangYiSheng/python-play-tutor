from alembic import op
import sqlalchemy as sa

revision = "b4261217"
down_revision = "b3261217"


def upgrade():
    op.create_table(
        "work_views",
        sa.Column("work", sa.String, primary_key=True),
        sa.Column("learner", sa.Integer, primary_key=True),
        sa.Column("correct", sa.Boolean),
    )


def downgrade():
    op.drop_table("work_views")
