"""Classify untyped programming questions and keep work-in-progress papers editable."""
from datetime import UTC, datetime

from alembic import op
import sqlalchemy as sa

revision = "fa261217aa02"
down_revision = "fa261217aa01"
branch_labels = None
depends_on = None

_API = {"single_choice": "single", "multiple_choice": "multiple", "boolean": "true_false",
        "fill": "fill_blank", "code_order": "code_order", "code_compare": "code_compare", "code_input": "code_input"}
_CYCLES = {
    "balanced": ["single_choice", "multiple_choice", "boolean", "fill", "single_choice"],
    "choice_mix": ["single_choice", "boolean", "single_choice", "multiple_choice", "single_choice"],
    "single_tf": ["single_choice", "single_choice", "boolean", "single_choice", "single_choice"],
    "code": ["code_order", "code_compare"],
}


def _quantity(value):
    if isinstance(value, (int, float)):
        return int(min(500, max(0, value)))
    return 0


def _fixed(target, quotas):
    # Old explicit minima and discontinued presets become a single percentage mix.
    target = target if isinstance(target, dict) else {}
    minima = target.get("by_kind")
    counts = {key: _quantity(minima.get(key)) if isinstance(minima, dict) else 0 for key in _API}
    size = max(sum(counts.values()), _quantity(target.get("total")))
    preset = target.get("preset")
    if not any(counts.values()) and preset in ("balanced", "choice_mix"):
        return {"total": size, "preset": preset}
    if not target:
        counts = {key: _quantity(quotas.get(key)) for key in _API}
        size = sum(counts.values())
    cycle = _CYCLES.get(str(preset), _CYCLES["balanced"])
    for index in range(size - sum(counts.values())):
        counts[cycle[index % len(cycle)]] += 1
    if not size:
        return {"total": 0, "preset": "balanced"}
    ratios = {key: value * 100 // size for key, value in counts.items()}
    for key in sorted(counts, key=lambda k: counts[k] * 100 % size, reverse=True)[:100 - sum(ratios.values())]:
        ratios[key] += 1
    return {"total": size, "preset": "custom", "custom": {_API[k]: v for k, v in ratios.items()}}


def _paper(workspace, state):
    state = dict(state)
    quotas = dict(state["quotas"]) if isinstance(state.get("quotas"), dict) else {}
    if "unspecified" in quotas:
        quotas["design"] = _quantity(quotas.get("design")) + _quantity(quotas.pop("unspecified"))
        state["quotas"] = quotas
    if workspace in ("goals", "fixed"):
        if "fixedTarget" in state or workspace == "fixed":
            state["fixedTarget"] = _fixed(state.get("fixedTarget") or {}, quotas)
        if state.get("fillPreset") == "single_tf":
            state["fillPreset"] = "custom"
    return state


def upgrade():
    conn = op.get_bind()
    meta = sa.MetaData()
    names = ["questions", "question_versions", "course_instances", "course_studio_papers"]
    meta.reflect(conn, only=names, resolve_fks=False)
    questions, versions, courses, papers = (meta.tables[name] for name in names)
    changed = set()
    # Append a metadata edition only. Do not retarget completed or issued questions.
    query = sa.select(questions.c.id, questions.c.course_instance_id, questions.c.source,
                      questions.c.definition_revision).where(questions.c.kind == "python")
    for row in conn.execute(query).all():
        source = row.source or {}
        if source.get("coding_type") in ("fill_code", "debug", "design"):
            continue
        old = conn.execute(sa.select(versions).where(versions.c.question_id == row.id,
                                                    versions.c.revision == row.definition_revision)).one()
        current = row.definition_revision + 1
        source = {**source, "coding_type": "design"}
        public = old.public_payload
        conn.execute(versions.insert().values(
            question_id=row.id, revision=current, created_at=datetime.now(UTC),
            public_payload={**public, "source": {**public["source"], "coding_type": "design"}},
            private_payload={**old.private_payload, "source": source}, chapter_ids=old.chapter_ids,
            knowledge_point_ids=old.knowledge_point_ids))
        conn.execute(questions.update().where(questions.c.id == row.id).values(source=source, definition_revision=current))
        changed.add(row.course_instance_id)
    if changed:
        conn.execute(courses.update().where(courses.c.id.in_(changed)).values(revision=courses.c.revision + 1))

    for row in conn.execute(sa.select(papers).where(papers.c.paper.is_not(None))).all():
        if not row.paper or not isinstance(row.paper.get("state"), dict):
            continue
        state = _paper(row.workspace, row.paper["state"])
        if state != row.paper["state"]:
            conn.execute(papers.update().where(*(col == row._mapping[col] for col in papers.primary_key.columns))
                         .values(paper={**row.paper, "state": state}, revision=row.revision + 1))


def downgrade():
    raise RuntimeError("旧编程分类与题单配置已转换，请恢复升级前备份")
