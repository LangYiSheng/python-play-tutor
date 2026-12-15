"""Remove script exercises and detach live assignments without deleting grades.

Downgrade restores only the column, never removed scripts. Restore the pre-upgrade
backup for a data rollback. This migration has no dependency on current app code.
"""

from collections import defaultdict, deque
from copy import deepcopy
import logging

from alembic import op
import sqlalchemy as sa

revision = "fa261215aa02"
down_revision = "fa261215aa01"
branch_labels = None
depends_on = None

_RETIRED = "interactive"
_OBJECTIVE = {"single_choice", "multiple_choice", "boolean", "fill", "code_order", "code_compare"}
_HISTORY = ("submissions", "practice_round_items", "material_exercise_attempts")
_DEFINITION = ("question_secrets", "question_chapters", "question_knowledge_points")


def _retire_minimum(target, label):
    counts = target.get("by_kind")
    if not isinstance(counts, dict) or _RETIRED not in counts:
        return False
    total = target.get("total", 0)
    if not all(type(value) is int and 0 <= value <= 500 for value in (total, *counts.values())):
        raise RuntimeError(f"{label} 的题型配额无效，迁移已停止")
    if counts[_RETIRED]:
        # A goal with only by_kind still implicitly required all its minima.
        total = max(total, sum(counts.values()))
        if total > 500:
            raise RuntimeError(f"{label} 的原题量超过 500，请先拆分练习")
        target["total"] = total
    del counts[_RETIRED]
    return True


def _can_cover(goals, available):
    """Frozen distinct-ID matching for overlapping knowledge points, excluding retired questions."""
    groups = {}
    for goal in goals:
        point = goal["knowledge_point_id"]
        minima = goal.get("by_kind", {})
        total = max(goal.get("total", 0), sum(minima.values()))
        if total <= 0 or total > len(available[point]):
            return False
        for kind, n in [*minima.items(), (None, total - sum(minima.values()))]:
            if n:
                groups[point, kind] = n
    choices = {
        group: [qid for qid, kind in available[group[0]].items() if group[1] is None or group[1] == kind]
        for group in groups
    }
    owners = {}
    for start in sorted(groups, key=lambda k: len(choices[k]) - groups[k]):
        for _ in range(groups[start]):
            queue = deque([start])
            via = {start: None}
            while queue:
                group = queue.popleft()
                for qid in choices[group]:
                    if qid not in owners:
                        while via[group] is not None:
                            owners[qid] = group
                            group, qid = via[group]
                        owners[qid] = group
                        break
                    other = owners[qid]
                    if other not in via:
                        via[other] = (group, qid)
                        queue.append(other)
                else:
                    continue
                break
            else:
                return False
    return True


def _fixed_practices(conn, tables, retired, conflicts):
    if not retired:
        return []
    links, activities = tables["activity_questions"], tables["activities"]
    ids = sa.select(tables["questions"].c.id).where(tables["questions"].c.kind == _RETIRED)
    affected = sa.select(links.c.activity_id).where(links.c.question_id.in_(ids))
    changes = []
    for activity in conn.execute(sa.select(activities).where(activities.c.id.in_(affected))):
        # Scripts have never been valid in an assessment. Never amend a signed exam here.
        if activity.kind != "practice" or (activity.content or {}).get("practice_rules"):
            conflicts.append(f"非固定练习 {activity.id} 异常引用旧题")
            continue
        ordered = sa.select(links.c.question_id).where(links.c.activity_id == activity.id).order_by(
            links.c.order_index, links.c.question_id)
        keep = [qid for qid in conn.scalars(ordered) if qid not in retired]
        changes.append((activity, keep))
    attempts = tables["assessment_attempts"]
    for attempt in conn.execute(sa.select(attempts.c.id, attempts.c.question_ids)):
        if retired.intersection(attempt.question_ids or []):
            conflicts.append(f"测验记录 {attempt.id} 引用了旧题")
    return changes


def _detach_fixed(conn, tables, changes):
    links, activities = tables["activity_questions"], tables["activities"]
    for activity, keep in changes:
        conn.execute(links.delete().where(links.c.activity_id == activity.id))
        if keep:
            conn.execute(links.insert(), [
                {"activity_id": activity.id, "question_id": qid, "order_index": index}
                for index, qid in enumerate(keep)
            ])
        else:
            # Keep the teacher's activity, but never publish an empty task.
            conn.execute(activities.update().where(activities.c.id == activity.id).values(
                content={**(activity.content or {}), "published": False}))


def _update_open_rounds(conn, tables, retired):
    rounds, items = tables["practice_rounds"], tables["practice_round_items"]
    q = tables["questions"]
    affected = sa.select(items.c.round_id).where(items.c.question_id.in_(
        sa.select(q.c.id).where(q.c.kind == _RETIRED)))
    query = sa.select(rounds).where(
        rounds.c.status == "in_progress", sa.or_(rounds.c.id.in_(affected), rounds.c.mode == "arena"))
    removed = abandoned = 0
    for row in conn.execute(query):
        filters = deepcopy(row.filters or {})
        if _RETIRED in (filters.get("kinds") or []):
            filters["kinds"] = [kind for kind in filters["kinds"] if kind != _RETIRED]
        entries = list(conn.execute(sa.select(items).where(items.c.round_id == row.id).order_by(items.c.position)))
        old = [item for item in entries if item.question_id in retired]
        if not old and filters == (row.filters or {}):
            continue
        values = {"revision": row.revision + 1, "filters": filters}
        if old:
            # An answered item may itself be a recovery parent. Preserve the evidence
            # and allow a fresh round instead of changing a grade or auto-settling.
            drop = {item.id for item in old if item.status == "unanswered" and item.submission_id is None}
            keep = [item for item in entries if item.id not in drop]
            if len(drop) != len(old) or not any(item.status == "unanswered" for item in keep):
                values["status"] = "abandoned"
                abandoned += 1
            if drop:
                conn.execute(items.delete().where(items.c.round_id == row.id, items.c.id.in_(drop)))
                removed += len(drop)
                values["total_count"] = len(keep)
                # Update left to right so the unique (round_id, position) is never occupied.
                # A consolidation block shares its base slot. Keep item IDs and parents intact.
                slots = {}
                for position, item in enumerate(keep):
                    slot = slots.setdefault(item.slot_index, len(slots))
                    if (position, slot) != (item.position, item.slot_index):
                        conn.execute(items.update().where(items.c.id == item.id).values(position=position, slot_index=slot))
        conn.execute(rounds.update().where(rounds.c.id == row.id).values(**values))
    return removed, abandoned


def _remove_definitions(conn, tables):
    q = tables["questions"]
    ids = sa.select(q.c.id).where(q.c.kind == _RETIRED)
    for name in (*_DEFINITION, "question_exposures"):
        table = tables[name]
        conn.execute(table.delete().where(table.c.question_id.in_(ids)))
    # The schema requires a non-null question ID for historical attempts. Use
    # the existing deleted_at filter, retaining only an inert identity for FKs.
    referenced = sa.or_(*(sa.select(1).select_from(tables[name]).where(
        tables[name].c.question_id == q.c.id).exists() for name in _HISTORY))
    archived = conn.execute(q.update().where(q.c.kind == _RETIRED, referenced).values(
        deleted_at=sa.func.coalesce(q.c.deleted_at, sa.func.now()), kind="retired", status="disabled",
        title="已删除题目", prompt="", options=[], samples=[], hints=[], starter_code="", source={},
        structure=sa.null(), interactive=sa.null(), content_revision=q.c.content_revision + 1,
    )).rowcount
    conn.execute(q.delete().where(q.c.kind == _RETIRED))
    return archived


def _pool_by_chapter(conn, tables, retired, conflicts):
    """Mirror chapter, ownership, status, usage, exam and inline exclusions at this revision."""
    pages = tables["material_inserted_pages"]
    materials = tables["materials"]
    inline = set()
    for row in conn.execute(sa.select(pages.c.id, pages.c.config, materials.c.deleted_at)
                            .select_from(pages.join(materials, pages.c.material_id == materials.c.id))
                            .where(pages.c.block_type == "exercise")):
        refs = (row.config or {}).get("question_ids") or []
        if retired.intersection(refs):
            conflicts.append(f"随堂插页 {row.id} 引用了旧题")
        if row.deleted_at is None:
            inline.update(refs)
    a = tables["activities"]
    links = tables["activity_questions"]
    exams = sa.select(links.c.question_id).select_from(links.join(a, links.c.activity_id == a.c.id)).where(
        a.c.kind == "assessment", a.c.deleted_at.is_(None))
    q = tables["questions"]
    chapters = tables["question_chapters"]
    points = tables["question_knowledge_points"]
    stmt = sa.select(
        q.c.course_instance_id, q.c.owner_id, q.c.id, q.c.kind, q.c.source,
        chapters.c.chapter_id, points.c.knowledge_point_id,
    ).select_from(q.join(chapters, q.c.id == chapters.c.question_id).join(points, q.c.id == points.c.question_id)).where(
        q.c.deleted_at.is_(None), q.c.status == "ready", q.c.id.not_in(exams),
        q.c.kind.in_([*_OBJECTIVE, _RETIRED]),
    )
    pools = defaultdict(list)
    for row in conn.execute(stmt):
        if row.id not in inline and (row.source or {}).get("usage") != "assessment":
            pools[row.course_instance_id, row.chapter_id].append(row)
    return pools


def _activity_updates(conn, tables, retired, conflicts):
    activities = tables["activities"]
    changes = []
    pools = None
    stmt = sa.select(activities).where(activities.c.kind == "practice")
    for row in conn.execute(stmt):
        content = deepcopy(row.content or {})
        goals = (content.get("practice_rules") or {}).get("goals") or []
        if not goals:
            continue
        changed = False
        for goal in goals:
            changed |= _retire_minimum(goal, f"活动 {row.id} 知识点 {goal.get('knowledge_point_id')}")
        if changed:
            changes.append((row.id, row.course_instance_id, content))
        if not (changed or retired) or row.deleted_at is not None:
            continue
        if pools is None:
            pools = _pool_by_chapter(conn, tables, retired, conflicts)
        relevant = {g["knowledge_point_id"] for g in goals}
        lost = False
        available = defaultdict(dict)
        for candidate in pools[row.course_instance_id, row.chapter_id]:
            point = candidate.knowledge_point_id
            if point not in relevant or candidate.owner_id not in (None, row.owner_id):
                continue
            if candidate.kind == _RETIRED:
                lost = True
            else:
                available[point][candidate.id] = candidate.kind
        if (changed or lost) and not _can_cover(goals, available):
            conflicts.append(f"活动 {row.id} 的知识点 {sorted(relevant)} 题池不足，不能保持原题量")
    # Also check inline references when no dynamic activity needed a pool.
    if retired and pools is None:
        _pool_by_chapter(conn, tables, retired, conflicts)
    return changes


def _paper_updates(conn, papers, retired):
    changes = []
    for row in conn.execute(sa.select(papers).where(papers.c.paper.is_not(None))):
        value = deepcopy(row.paper or {})
        key = {column.name: row._mapping[column] for column in papers.primary_key}
        label = f"组题草稿 {row.course_instance_id}/{row.chapter_id}/{row.teacher_id}/{row.workspace}/{row.activity_key}"
        if retired.intersection(value.get("question_ids") or []):
            value["question_ids"] = [qid for qid in value["question_ids"] if qid not in retired]
        state = value.get("state") or {}
        quotas = state.get("quotas")
        if isinstance(quotas, dict) and _RETIRED in quotas:
            if quotas[_RETIRED] and row.workspace == "fixed" and not state.get("fixedTarget"):
                state["fixedTarget"] = {"by_kind": dict(quotas)}
            del quotas[_RETIRED]
        _retire_minimum(state.get("fixedTarget") or {}, label)
        for goal in (state.get("goalsMap") or {}).values():
            _retire_minimum(goal, label)
        if value != row.paper:
            changes.append((key, value))
    return changes


def upgrade() -> None:
    conn = op.get_bind()
    meta = sa.MetaData()
    meta.reflect(conn, only=[
        "questions", "activities", "activity_questions", "course_instances", "course_studio_papers",
        "assessment_attempts", "materials", "material_inserted_pages", "practice_rounds", "question_exposures",
        *_DEFINITION, *_HISTORY,
    ], resolve_fks=False)
    tables = meta.tables
    questions = tables["questions"]
    activities = tables["activities"]
    papers = tables["course_studio_papers"]
    courses = tables["course_instances"]
    query = sa.select(questions.c.id, questions.c.course_instance_id).where(questions.c.kind == _RETIRED)
    legacy = dict(conn.execute(query).all())
    retired = set(legacy)
    conflicts = []
    fixed = _fixed_practices(conn, tables, retired, conflicts)
    activity_changes = _activity_updates(conn, tables, retired, conflicts)
    paper_changes = _paper_updates(conn, papers, retired)
    logging.getLogger("alembic.runtime.migration").info(
        "旧交互题 %d 道，涉及 %d 个练习配置、%d 份工作草稿", len(retired), len(activity_changes), len(paper_changes),
    )
    if conflicts:
        raise RuntimeError("交互题迁移已停止，未清理数据。请先核对备份并处理冲突：" + "；".join(conflicts[:20]))

    changed_courses = set(legacy.values())
    changed_courses.update(activity.course_instance_id for activity, _ in fixed)
    _detach_fixed(conn, tables, fixed)
    for aid, course_id, content in activity_changes:
        conn.execute(activities.update().where(activities.c.id == aid).values(content=content))
        changed_courses.add(course_id)
    for key, value in paper_changes:
        conn.execute(papers.update().filter_by(**key).values(
            paper=value, revision=papers.c.revision + 1, updated_at=sa.func.now(),
        ))
    removed, abandoned = _update_open_rounds(conn, tables, retired)
    archived = _remove_definitions(conn, tables) if retired else 0
    logging.getLogger("alembic.runtime.migration").info(
        "修改固定练习 %d 个，移除未答题位 %d 个，转为已中止的轮次 %d 个，保留历史外键占位 %d 个",
        len(fixed), removed, abandoned, archived,
    )
    for cid in changed_courses - {None}:
        conn.execute(courses.update().where(courses.c.id == cid).values(revision=courses.c.revision + 1))
    op.drop_column("questions", "interactive")


def downgrade() -> None:
    op.add_column("questions", sa.Column("interactive", sa.JSON(), nullable=True))
