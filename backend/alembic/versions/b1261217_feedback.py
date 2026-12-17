from alembic import op
import sqlalchemy as sa

revision = "b1261217"
down_revision = "fa261216aa02"


def upgrade():
    op.create_table(
        "practice_ratings",
        sa.Column("room", sa.Integer, primary_key=True),
        sa.Column("learner", sa.Integer, primary_key=True),
        sa.Column("question", sa.String, primary_key=True),
        sa.Column("revision", sa.Integer),
        sa.Column("vote", sa.Integer, nullable=False),
        *(sa.Column(k, sa.String, nullable=False) for k in ("submission", "reason", "note")),
        *(sa.Column(k, sa.Boolean, nullable=False) for k in ("report", "preview", "resolved")),
    )


def downgrade():
    op.drop_table("practice_ratings")
