"""Student work lifecycle and one adoption bonus per learner, class and chapter."""

import sqlalchemy as sa
from alembic import op

revision = "b8261217"
down_revision = "b7261217"


def upgrade():
    op.add_column("student_works", sa.Column("expires", sa.DateTime(timezone=True)))
    op.add_column("student_works", sa.Column("request", sa.String, nullable=False, server_default=""))
    op.add_column("student_works", sa.Column("author_note", sa.String, nullable=False, server_default=""))
    op.add_column("student_works", sa.Column("version", sa.Integer, nullable=False, server_default="1"))
    op.create_index("ix_work_expiry", "student_works", ["expires"])
    op.add_column("currency_ledger", sa.Column("adoption_chapter", sa.Integer))
    # Give the first payment the unique slot. Historical payments are never rewritten or debited.
    op.execute("""
        WITH ranked AS (
            SELECT c.id, w.chapter, row_number() OVER (
                PARTITION BY c.classroom_id, c.user_id, w.chapter ORDER BY c.created_at, c.id
            ) AS position
            FROM currency_ledger c JOIN student_works w
              ON c.source_key = w.id AND c.user_id = w.author AND c.classroom_id = w.room
            WHERE c.source_type = 'adoption'
        )
        UPDATE currency_ledger SET adoption_chapter = ranked.chapter
        FROM ranked WHERE currency_ledger.id = ranked.id AND ranked.position = 1
    """)
    op.create_index("uq_adoption_chapter", "currency_ledger",
                    ["user_id", "classroom_id", "adoption_chapter"], unique=True)


def downgrade():
    op.drop_index("uq_adoption_chapter", table_name="currency_ledger")
    op.drop_column("currency_ledger", "adoption_chapter")
    op.drop_index("ix_work_expiry", table_name="student_works")
    for field in ("version", "author_note", "request", "expires"):
        op.drop_column("student_works", field)
