"""Freeze each surviving question at upgrade without inventing historical answers."""

from collections import defaultdict
from datetime import UTC, datetime
from types import SimpleNamespace

from alembic import op
import sqlalchemy as sa

from app.question_format_v1 import snapshot_parts

revision = "fa261216aa01"
down_revision = "fa261215aa03"
branch_labels = None
depends_on = None

_EVIDENCE = ("practice_round_items", "submissions", "material_exercise_attempts")


def upgrade() -> None:
    op.add_column("questions", sa.Column("definition_revision", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("questions", sa.Column("origin", sa.String(24), nullable=False, server_default="imported"))
    # NULL denotes pre-migration evidence, for which revision 1 is a baseline only.
    for table in _EVIDENCE:
        op.add_column(table, sa.Column("question_revision", sa.Integer(), nullable=True))
    versions = op.create_table(
        "question_versions",
        sa.Column("question_id", sa.String(100), sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("public_payload", sa.JSON(), nullable=False),
        sa.Column("private_payload", sa.JSON(), nullable=False),
        sa.Column("chapter_ids", sa.JSON(), nullable=False),
        sa.Column("knowledge_point_ids", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    conn = op.get_bind()
    meta = sa.MetaData()
    names = ["questions", "question_secrets", "question_chapters", "question_knowledge_points"]
    meta.reflect(conn, only=names, resolve_fks=False)
    q, s, chapters, points = (meta.tables[name] for name in names)
    conn.execute(q.update().where(q.c.source_type == "ai_generated").values(origin="ai_generated"))
    now = datetime.now(UTC)
    last = None
    while True:
        query = sa.select(q, s.c.question_id, s.c.answer, s.c.hidden_cases).select_from(
            q.outerjoin(s, s.c.question_id == q.c.id)
        ).where(q.c.kind != "retired")
        if last is not None:
            query = query.where(q.c.id > last)
        batch = conn.execute(query.order_by(q.c.id).limit(250)).all()
        if not batch:
            break
        last = batch[-1].id
        ids = [row.id for row in batch]
        chapter_ids, point_ids = defaultdict(list), defaultdict(list)
        for link, col, out in ((chapters, chapters.c.chapter_id, chapter_ids), (points, points.c.knowledge_point_id, point_ids)):
            for qid, value in conn.execute(sa.select(link.c.question_id, col).where(link.c.question_id.in_(ids)).order_by(col)):
                out[qid].append(value)
        records = []
        for row in batch:
            secret = SimpleNamespace(answer=row.answer, hidden_cases=row.hidden_cases) if row.question_id is not None else None
            public, private = snapshot_parts(row, secret)
            records.append({
                "question_id": row.id, "revision": 1, "public_payload": public, "private_payload": private,
                "chapter_ids": chapter_ids[row.id], "knowledge_point_ids": point_ids[row.id], "created_at": now,
            })
        conn.execute(versions.insert(), records)


def downgrade() -> None:
    raise RuntimeError("题目版本已绑定作答与历史题位，请恢复升级前备份")
