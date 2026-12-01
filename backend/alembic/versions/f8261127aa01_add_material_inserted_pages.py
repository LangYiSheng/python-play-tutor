"""Add material exercise pages and per-classroom attempt evidence."""

from alembic import op
import sqlalchemy as sa


revision = "f8261127aa01"
down_revision = "f7261127aa01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "material_inserted_pages",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("course_instance_id", sa.Integer(), nullable=False),
        sa.Column("material_id", sa.Integer(), nullable=False),
        sa.Column("after_page_no", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("block_type", sa.String(length=32), server_default="exercise", nullable=False),
        sa.Column("title", sa.String(length=200), server_default="", nullable=False),
        sa.Column("knowledge_point_id", sa.Integer(), nullable=True),
        sa.Column("review_page_no", sa.Integer(), nullable=True),
        sa.Column("required", sa.Boolean(), server_default=sa.text("(false)"), nullable=False),
        sa.Column("config", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("after_page_no >= 1", name="ck_material_inserted_pages_anchor"),
        sa.ForeignKeyConstraint(["course_instance_id"], ["course_instances.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["knowledge_point_id"], ["knowledge_points.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["material_id"], ["materials.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sqlite_autoincrement=True,
    )
    op.create_index(op.f("ix_material_inserted_pages_course_instance_id"), "material_inserted_pages", ["course_instance_id"], unique=False)
    op.create_index(op.f("ix_material_inserted_pages_knowledge_point_id"), "material_inserted_pages", ["knowledge_point_id"], unique=False)
    op.create_index("ix_material_inserted_pages_mat_pos", "material_inserted_pages", ["material_id", "after_page_no", "sort_order"], unique=False)
    op.create_index(op.f("ix_material_inserted_pages_material_id"), "material_inserted_pages", ["material_id"], unique=False)
    op.create_table(
        "material_exercise_attempts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("classroom_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("material_id", sa.Integer(), nullable=False),
        sa.Column("inserted_page_id", sa.Integer(), nullable=True),
        sa.Column("after_page_no", sa.Integer(), nullable=False),
        sa.Column("knowledge_point_id", sa.Integer(), nullable=True),
        sa.Column("question_id", sa.String(length=100), nullable=False),
        sa.Column("idempotency_key", sa.String(length=100), nullable=False),
        sa.Column("attempt_no", sa.Integer(), nullable=False),
        sa.Column("is_first_attempt", sa.Boolean(), server_default=sa.text("(true)"), nullable=False),
        sa.Column("answer", sa.JSON(), nullable=False),
        sa.Column("is_correct", sa.Boolean(), nullable=False),
        sa.Column("feedback", sa.JSON(), nullable=False),
        sa.Column("receipt", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["classroom_id"], ["classrooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["inserted_page_id"], ["material_inserted_pages.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["knowledge_point_id"], ["knowledge_points.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["material_id"], ["materials.id"]),
        sa.ForeignKeyConstraint(["question_id"], ["questions.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "classroom_id", "idempotency_key", name="uq_mat_ex_attempt_idem"),
    )
    op.create_index("ix_mat_ex_attempt_class_mat", "material_exercise_attempts", ["classroom_id", "material_id"], unique=False)
    op.create_index(
        "ix_mat_ex_attempt_lookup", "material_exercise_attempts", ["classroom_id", "user_id", "inserted_page_id", "question_id"], unique=False
    )
    op.create_index(op.f("ix_material_exercise_attempts_classroom_id"), "material_exercise_attempts", ["classroom_id"], unique=False)
    op.create_index(op.f("ix_material_exercise_attempts_inserted_page_id"), "material_exercise_attempts", ["inserted_page_id"], unique=False)
    op.create_index(op.f("ix_material_exercise_attempts_knowledge_point_id"), "material_exercise_attempts", ["knowledge_point_id"], unique=False)
    op.create_index(op.f("ix_material_exercise_attempts_material_id"), "material_exercise_attempts", ["material_id"], unique=False)
    op.create_index(op.f("ix_material_exercise_attempts_question_id"), "material_exercise_attempts", ["question_id"], unique=False)
    op.create_index(op.f("ix_material_exercise_attempts_user_id"), "material_exercise_attempts", ["user_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_material_exercise_attempts_user_id"), table_name="material_exercise_attempts")
    op.drop_index(op.f("ix_material_exercise_attempts_question_id"), table_name="material_exercise_attempts")
    op.drop_index(op.f("ix_material_exercise_attempts_material_id"), table_name="material_exercise_attempts")
    op.drop_index(op.f("ix_material_exercise_attempts_knowledge_point_id"), table_name="material_exercise_attempts")
    op.drop_index(op.f("ix_material_exercise_attempts_inserted_page_id"), table_name="material_exercise_attempts")
    op.drop_index(op.f("ix_material_exercise_attempts_classroom_id"), table_name="material_exercise_attempts")
    op.drop_index("ix_mat_ex_attempt_lookup", table_name="material_exercise_attempts")
    op.drop_index("ix_mat_ex_attempt_class_mat", table_name="material_exercise_attempts")
    op.drop_table("material_exercise_attempts")
    op.drop_index(op.f("ix_material_inserted_pages_material_id"), table_name="material_inserted_pages")
    op.drop_index("ix_material_inserted_pages_mat_pos", table_name="material_inserted_pages")
    op.drop_index(op.f("ix_material_inserted_pages_knowledge_point_id"), table_name="material_inserted_pages")
    op.drop_index(op.f("ix_material_inserted_pages_course_instance_id"), table_name="material_inserted_pages")
    op.drop_table("material_inserted_pages")
