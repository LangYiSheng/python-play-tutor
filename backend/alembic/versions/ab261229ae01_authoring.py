"""Add persistent teacher authoring plans, item leases, usage receipts and templates."""

from alembic import op
import sqlalchemy as sa

revision = "ab261229ae01"
down_revision = "fa261218ab01"


def upgrade():
    op.create_table(
        "authoring_jobs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("course_instance_id", sa.Integer(), nullable=False),
        sa.Column("teacher_id", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(length=100), nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("origin", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("counts", sa.JSON(), nullable=False),
        sa.Column("settings", sa.JSON(), nullable=False),
        sa.Column("context", sa.JSON(), nullable=False),
        sa.Column("pending_return", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["course_instance_id"], ["course_instances.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["teacher_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("course_instance_id", "teacher_id", "request_id", name="uq_authoring_request"),
    )
    op.create_index("ix_authoring_inbox", "authoring_jobs", ["course_instance_id", "teacher_id", "status"], unique=False)
    op.create_index(op.f("ix_authoring_jobs_teacher_id"), "authoring_jobs", ["teacher_id"], unique=False)
    op.create_table(
        "authoring_templates",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("course_instance_id", sa.Integer(), nullable=False),
        sa.Column("teacher_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("text", sa.String(length=3000), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["course_instance_id"], ["course_instances.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["teacher_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("course_instance_id", "teacher_id", "title", name="uq_authoring_template"),
    )
    op.create_index(op.f("ix_authoring_templates_teacher_id"), "authoring_templates", ["teacher_id"], unique=False)
    op.create_table(
        "authoring_actions",
        sa.Column("job_id", sa.String(length=36), nullable=False),
        sa.Column("request_id", sa.String(length=100), nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["job_id"], ["authoring_jobs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("job_id", "request_id"),
    )
    op.create_table(
        "authoring_calls",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("job_id", sa.String(length=36), nullable=False),
        sa.Column("lease", sa.String(length=36), nullable=False),
        sa.Column("slot_keys", sa.JSON(), nullable=False),
        sa.Column("model", sa.String(length=200), nullable=False),
        sa.Column("reserved", sa.Integer(), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("cache_hits", sa.Integer(), nullable=True),
        sa.Column("status_code", sa.Integer(), nullable=True),
        sa.Column("elapsed_ms", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cooldown", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["job_id"], ["authoring_jobs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_authoring_calls_created_at"), "authoring_calls", ["created_at"], unique=False)
    op.create_index(op.f("ix_authoring_calls_job_id"), "authoring_calls", ["job_id"], unique=False)
    op.create_table(
        "authoring_items",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("job_id", sa.String(length=36), nullable=False),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("plan", sa.JSON(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("checked", sa.Boolean(), nullable=False),
        sa.Column("skipped", sa.Boolean(), nullable=False),
        sa.Column("question_id", sa.String(length=100), nullable=True),
        sa.Column("operation", sa.String(length=20), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("lease", sa.String(length=36), nullable=True),
        sa.Column("expires", sa.DateTime(timezone=True), nullable=True),
        sa.Column("due", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["job_id"], ["authoring_jobs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("job_id", "key", name="uq_authoring_slot"),
    )
    op.create_index("ix_authoring_due", "authoring_items", ["status", "due"], unique=False)
    op.create_index(op.f("ix_authoring_items_lease"), "authoring_items", ["lease"], unique=False)


def downgrade():
    op.drop_index(op.f("ix_authoring_items_lease"), table_name="authoring_items")
    op.drop_index("ix_authoring_due", table_name="authoring_items")
    op.drop_table("authoring_items")
    op.drop_index(op.f("ix_authoring_calls_job_id"), table_name="authoring_calls")
    op.drop_index(op.f("ix_authoring_calls_created_at"), table_name="authoring_calls")
    op.drop_table("authoring_calls")
    op.drop_table("authoring_actions")
    op.drop_index(op.f("ix_authoring_templates_teacher_id"), table_name="authoring_templates")
    op.drop_table("authoring_templates")
    op.drop_index(op.f("ix_authoring_jobs_teacher_id"), table_name="authoring_jobs")
    op.drop_index("ix_authoring_inbox", table_name="authoring_jobs")
    op.drop_table("authoring_jobs")
