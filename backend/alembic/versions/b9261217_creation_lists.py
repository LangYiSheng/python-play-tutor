"""Bound the cost of creation lists and preserve draft update times."""

import sqlalchemy as sa
from alembic import op

revision = "b9261217"
down_revision = "b8261217"

indexes = [
    ("student_works", "author_updated", ["room", "author", "updated"]),
    ("student_works", "state_chapter", ["room", "state", "chapter"]),
    ("work_reviews", "work_id", ["work", "id"]),
    ("practice_ratings", "question_version", ["room", "question", "revision"]),
    ("submissions", "room_question_user", ["classroom_id", "question_id", "user_id", "created_at"]),
]


def upgrade():
    op.add_column("student_works", sa.Column("updated", sa.DateTime(timezone=True)))
    for table, name, columns in indexes:
        op.create_index(f"ix_{table}_{name}", table, columns)
    op.execute("""UPDATE student_works SET updated =
        (SELECT max(created) FROM work_reviews WHERE work = student_works.id)""")


def downgrade():
    for table, name, columns in reversed(indexes):
        op.drop_index(f"ix_{table}_{name}", table_name=table)
    op.drop_column("student_works", "updated")
