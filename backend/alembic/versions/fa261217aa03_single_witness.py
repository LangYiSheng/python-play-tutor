"""Keep a single witness for each input-construction question."""
from datetime import UTC, datetime

from alembic import op
import sqlalchemy as sa

revision = "fa261217aa03"
down_revision = "fa261217aa02"
branch_labels = None
depends_on = None


def upgrade():
    conn = op.get_bind()
    meta = sa.MetaData()
    names = ["questions", "question_secrets", "question_versions", "course_instances",
             "practice_round_items", "practice_rounds"]
    meta.reflect(conn, only=names, resolve_fks=False)
    q, secrets, versions, courses, items, rounds = (meta.tables[name] for name in names)
    changed = set()
    live = sa.select(rounds.c.id).where(rounds.c.status == "in_progress")
    current = (
        sa.select(q.c.id, q.c.definition_revision, q.c.course_instance_id, secrets.c.answer)
        .join(secrets, secrets.c.question_id == q.c.id)
        .where(q.c.kind == "code_input")
    )
    for row in conn.execute(current).all():
        answer = row.answer
        if not isinstance(answer, dict) or not {"control", "control_observed"}.intersection(answer):
            continue
        # The signature covered the old answer. Preserve the observation only,
        # so a future edit or approval obtains fresh verification as usual.
        key = {k: v for k, v in answer.items() if k not in ("control", "control_observed", "verification")}
        old = conn.execute(sa.select(versions).where(
            versions.c.question_id == row.id, versions.c.revision == row.definition_revision)).one()
        revision_number = row.definition_revision + 1
        conn.execute(versions.insert().values(
            question_id=row.id, revision=revision_number, created_at=datetime.now(UTC),
            public_payload=old.public_payload, private_payload={**old.private_payload, "answer": key},
            chapter_ids=old.chapter_ids, knowledge_point_ids=old.knowledge_point_ids))
        conn.execute(q.update().where(q.c.id == row.id).values(definition_revision=revision_number))
        conn.execute(secrets.update().where(secrets.c.question_id == row.id).values(answer=key))
        conn.execute(items.update().where(items.c.question_id == row.id, items.c.round_id.in_(live),
                                         items.c.status == "unanswered").values(question_revision=revision_number))
        changed.add(row.course_instance_id)
    if changed:
        conn.execute(courses.update().where(courses.c.id.in_(changed)).values(revision=courses.c.revision + 1))


def downgrade():
    raise RuntimeError("已移除对照输入，回退请恢复升级前备份")
