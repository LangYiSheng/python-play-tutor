"""Separate fixed and knowledge-based objective practice work from previously saved assessments."""

from alembic import context, op
import sqlalchemy as sa

revision = "fa261214aa02"
down_revision = "e9261214aa01"
branch_labels = None
depends_on = None

TABLE = "course_studio_papers"
OLD_KEY = ["course_instance_id", "chapter_id", "teacher_id", "activity_key"]
PK = "pk_course_studio_papers"


def upgrade() -> None:
    # SQLite's original unnamed PK gets a deterministic name during the batch reflection.
    previous = f"{TABLE}_pkey" if context.is_offline_mode() else sa.inspect(op.get_bind()).get_pk_constraint(TABLE)["name"] or PK
    with op.batch_alter_table(TABLE, naming_convention={"pk": "pk_%(table_name)s"}) as batch:
        batch.add_column(sa.Column("workspace", sa.String(16), nullable=False, server_default="assessment"))
        batch.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
        batch.drop_constraint(previous, type_="primary")
        batch.create_primary_key(PK, [*OLD_KEY, "workspace"])


def downgrade() -> None:
    if not context.is_offline_mode() and op.get_bind().scalar(
        sa.text("SELECT 1 FROM course_studio_papers WHERE workspace <> 'assessment' AND paper IS NOT NULL LIMIT 1")
    ):
        raise RuntimeError("仍有练习工作草稿，无法安全降级")
    op.execute("DELETE FROM course_studio_papers WHERE workspace <> 'assessment' AND paper IS NULL")
    with op.batch_alter_table(TABLE) as batch:
        batch.drop_constraint(PK, type_="primary")
        batch.create_primary_key(f"{TABLE}_pkey", OLD_KEY)
        batch.drop_column("updated_at")
        batch.drop_column("workspace")
