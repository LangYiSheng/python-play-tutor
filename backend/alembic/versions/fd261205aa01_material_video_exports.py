"""Add material_video_exports table for synthesized lecture MP4 exports."""

import sqlalchemy as sa
from alembic import op

revision = "fd261205aa01"
down_revision = "c1261204aa01"
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    inspector = sa.inspect(db)
    if "material_video_exports" in set(inspector.get_table_names()):
        return
    op.create_table(
        "material_video_exports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "material_id",
            sa.Integer(),
            sa.ForeignKey("materials.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column(
            "course_instance_id",
            sa.Integer(),
            sa.ForeignKey("course_instances.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("storage_key", sa.Text(), nullable=False),
        sa.Column("source_fingerprint", sa.String(64), nullable=False, server_default=""),
        sa.Column("include_subtitles", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("page_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_pages", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("duration_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("chapters_meta", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_material_video_exports_material_id", "material_video_exports", ["material_id"], unique=True)
    op.create_index(
        "ix_material_video_exports_course_instance_id",
        "material_video_exports",
        ["course_instance_id"],
    )


def downgrade():
    op.drop_index("ix_material_video_exports_course_instance_id", table_name="material_video_exports")
    op.drop_index("ix_material_video_exports_material_id", table_name="material_video_exports")
    op.drop_table("material_video_exports")
