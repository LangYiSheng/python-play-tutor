from alembic import op
import sqlalchemy as sa

revision = "b3261217"
down_revision = "b2261217"

base = "(source_type='star_gain' AND amount=20) OR (source_type IN ('purchase','code_frame') AND amount<0)"
extra = " OR (source_type='adoption' AND amount=10) OR (source_type='recognition' AND amount=1) OR (source_type='featured' AND amount=30)"


def change(rule):
    with op.batch_alter_table("currency_ledger") as batch:
        batch.drop_constraint("ck_currency_source_amount", type_="check")
        batch.create_check_constraint("ck_currency_source_amount", rule)


def upgrade():
    change(base + extra)
    op.create_table(
        "work_reviews",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("work", sa.String, nullable=False),
        sa.Column("actor", sa.Integer, nullable=False),
        sa.Column("result", sa.String, nullable=False),
        sa.Column("revision", sa.Integer),
    )


def downgrade():
    change(base)
    op.drop_table("work_reviews")
