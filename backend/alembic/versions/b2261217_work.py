from alembic import op
import sqlalchemy as sa

revision = "b2261217"
down_revision = "b1261217"


def upgrade():
    op.create_table(
        "student_works",
        sa.Column("id", sa.String, primary_key=True),
        *(sa.Column(k, sa.Integer, nullable=False) for k in ("room", "author", "chapter")),
        sa.Column("data", sa.JSON, nullable=False),
        sa.Column("state", sa.String, nullable=False),
        sa.Column("question", sa.String),
        sa.Column("featured", sa.Boolean, nullable=False),
    )


def downgrade():
    op.drop_table("student_works")
