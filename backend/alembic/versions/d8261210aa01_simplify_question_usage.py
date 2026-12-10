"""Simplify legacy question source.usage values ('practice', 'inserted_page') into canonical general ('both')."""

from __future__ import annotations

import json

from alembic import context, op
import sqlalchemy as sa

revision = "d8261210aa01"
down_revision = "c7261209aa01"
branch_labels = None
depends_on = None

_LEGACY_GENERAL_USAGES = ("practice", "inserted_page")


def upgrade() -> None:
    """Normalize legacy static question usages into general ('both' / omitted key).

    Only static `source.usage` tags are simplified; dynamic three-way isolation
    (`used_in_assessment`, `used_in_practice`, `used_in_inserted_page`) stays intact.
    """
    dialect = op.get_context().dialect.name
    if context.is_offline_mode():
        if dialect == "postgresql":
            op.execute(
                """
                UPDATE questions
                SET source = (source::jsonb - 'usage')::json
                WHERE source IS NOT NULL
                  AND source->>'usage' IN ('practice', 'inserted_page')
                """
            )
        else:
            op.execute(
                """
                UPDATE questions
                SET source = json_remove(source, '$.usage')
                WHERE source IS NOT NULL
                  AND json_extract(source, '$.usage') IN ('practice', 'inserted_page')
                """
            )
        return

    connection = op.get_bind()
    if dialect == "postgresql":
        connection.execute(
            sa.text(
                """
                UPDATE questions
                SET source = (source::jsonb - 'usage')::json
                WHERE source IS NOT NULL
                  AND source->>'usage' IN ('practice', 'inserted_page')
                """
            )
        )
        return

    # SQLite and other dialects: safely deserialize, strip legacy usage key, and persist.
    questions_table = sa.table(
        "questions",
        sa.column("id", sa.String()),
        sa.column("source", sa.JSON()),
    )
    rows = connection.execute(sa.select(questions_table.c.id, questions_table.c.source)).all()
    for qid, raw_source in rows:
        if isinstance(raw_source, str):
            try:
                parsed = json.loads(raw_source)
            except (TypeError, ValueError):
                continue
        elif isinstance(raw_source, dict):
            parsed = dict(raw_source)
        else:
            continue
        if not isinstance(parsed, dict):
            continue
        if parsed.get("usage") in _LEGACY_GENERAL_USAGES:
            parsed.pop("usage", None)
            connection.execute(
                questions_table.update().where(questions_table.c.id == qid).values(source=parsed)
            )


def downgrade() -> None:
    """One-way data normalization: canonical general usage remains valid under prior schemas."""
    pass
