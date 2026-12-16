"""Move fixed practice drafts into activities and retire v2 comparison test sets."""

from datetime import UTC, datetime
from uuid import NAMESPACE_URL, uuid5

from alembic import op
import sqlalchemy as sa

revision = "fa261216aa02"
down_revision = "fa261216aa01"
branch_labels = None
depends_on = None


def _comparisons(conn, tables):
    q, secrets, versions = (tables[name] for name in ("questions", "question_secrets", "question_versions"))
    changed = set()
    # Append an edition. Issued round items and completed attempts retain their original revision.
    for row in conn.execute(sa.select(q.c.id, q.c.course_instance_id, q.c.definition_revision, q.c.structure)
                            .where(q.c.kind == "code_compare")).all():
        if (row.structure or {}).get("version") != 2 or "tests" not in row.structure:
            continue
        old = conn.execute(sa.select(versions).where(
            versions.c.question_id == row.id, versions.c.revision == row.definition_revision,
        )).one()
        structure = {k: v for k, v in row.structure.items() if k != "tests"}
        key = old.private_payload.get("answer")
        if key:
            # Keep observed results, discard the signature scoped to the previous structure.
            key = {"program": key["program"], "example": {
                k: v for k, v in key["example"].items() if k in {"input", "A", "B"}
            }}
            conn.execute(secrets.update().where(secrets.c.question_id == row.id).values(answer=key))
        current = old.revision + 1
        conn.execute(q.update().where(q.c.id == row.id).values(structure=structure, definition_revision=current))
        conn.execute(versions.insert().values(
            question_id=row.id, revision=current, created_at=datetime.now(UTC),
            public_payload={**old.public_payload, "structure": structure},
            private_payload={**old.private_payload, "answer": key},
            chapter_ids=old.chapter_ids, knowledge_point_ids=old.knowledge_point_ids,
        ))
        changed.add(row.course_instance_id)
    return changed


def _fixed_drafts(conn, tables):
    papers, jobs, course, chapter, activities, links, q, qc, kp, pages, materials = (tables[name] for name in (
        "course_studio_papers", "course_studio_jobs", "course_instances", "chapters", "activities",
        "activity_questions", "questions", "question_chapters", "knowledge_points", "material_inserted_pages", "materials",
    ))
    changed = set()
    # Only the course owner's unbound fixed paper becomes a draft. Never touch edits to live activities.
    stmt = (sa.select(papers, chapter.c.title)
            .join(course, course.c.id == papers.c.course_instance_id)
            .join(chapter, chapter.c.id == papers.c.chapter_id)
            .where(papers.c.workspace == "fixed", papers.c.activity_key == "", papers.c.paper.is_not(None),
                   papers.c.teacher_id == course.c.teacher_id, chapter.c.deleted_at.is_(None),
                   chapter.c.course_instance_id == course.c.id))
    for row in conn.execute(stmt).all():
        cid, chapter_id, owner = row.course_instance_id, row.chapter_id, row.teacher_id
        paper = row.paper
        state = paper["state"]
        ids = paper["question_ids"]
        if not ids and not paper["job_ids"]:
            continue
        title = (state.get("title") or "").strip() or row.title + " 固定题单"
        stable = "fixed-" + uuid5(NAMESPACE_URL, f"{cid}/{chapter_id}/{owner}/{row.revision}").hex
        aid = f"c{cid}-activity-{uuid5(NAMESPACE_URL, stable).hex}"
        highest = conn.scalar(sa.select(sa.func.max(activities.c.content["order_index"].as_integer())).where(
            activities.c.course_instance_id == cid, activities.c.chapter_id == chapter_id, activities.c.deleted_at.is_(None)))
        points = set(conn.scalars(sa.select(kp.c.id).where(kp.c.chapter_id == chapter_id, kp.c.course_instance_id == cid, kp.c.deleted_at.is_(None))))
        selected = [i for i in state.get("selectedKpIds", []) if i in points][:65]
        conn.execute(activities.insert().values(
            id=aid, stable_id=stable, course_instance_id=cid, owner_id=owner, chapter_id=chapter_id, title=title[:200],
            kind="practice", assistant_allowed=True, content={
                "practice_kind": "objective", "published": False, "required": state.get("required", True),
                "knowledge_point_ids": selected, "order_index": (highest or 0) + 1,
            },
        ))
        ready = set(conn.scalars(sa.select(q.c.id).join(qc, qc.c.question_id == q.c.id).where(
            q.c.id.in_(ids), qc.c.chapter_id == chapter_id, q.c.course_instance_id == cid,
            q.c.deleted_at.is_(None), q.c.status == "ready", q.c.kind != "python",
            sa.or_(q.c.owner_id == owner, q.c.owner_id.is_(None)),
            sa.func.coalesce(q.c.source["usage"].as_string(), "both") != "assessment",
        )))
        ready.difference_update(conn.scalars(sa.select(links.c.question_id).join(
            activities, activities.c.id == links.c.activity_id).where(
            activities.c.kind == "assessment", activities.c.course_instance_id == cid, activities.c.deleted_at.is_(None))))
        for config in conn.scalars(sa.select(pages.c.config).join(materials, materials.c.id == pages.c.material_id)
                                   .where(pages.c.course_instance_id == cid, pages.c.block_type == "exercise",
                                          materials.c.deleted_at.is_(None))):
            ready.difference_update(config.get("question_ids") or [])
        for index, qid in enumerate(i for i in ids if i in ready):
            conn.execute(links.insert().values(activity_id=aid, question_id=qid, order_index=index))
        for job in conn.execute(sa.select(jobs.c.id, jobs.c.payload).where(
            jobs.c.id.in_(paper["job_ids"]), jobs.c.course_instance_id == cid,
            jobs.c.requested_by == owner, jobs.c.kind == "exercises_generate",
        )).all():
            payload = job.payload
            if (payload.get("paper_mode") == "fixed" and payload.get("usage") == "both"
                    and payload.get("chapter_id") == chapter_id and not payload.get("paper_activity_id")):
                conn.execute(jobs.update().where(jobs.c.id == job.id).values(payload={**payload, "paper_activity_id": aid}))
        conn.execute(papers.update().where(*(col == row._mapping[col] for col in papers.primary_key.columns))
                     .values(activity_key=aid, paper={**paper, "state": {**state, "title": title[:200]}}))
        changed.add(cid)
    return changed


def upgrade() -> None:
    conn = op.get_bind()
    metadata = sa.MetaData()
    metadata.reflect(conn, only=[
        "course_studio_papers", "course_studio_jobs", "course_instances", "chapters", "activities",
        "activity_questions", "questions", "question_chapters", "knowledge_points", "material_inserted_pages", "materials",
        "question_secrets", "question_versions",
    ], resolve_fks=False)
    tables = metadata.tables
    changed = _comparisons(conn, tables) | _fixed_drafts(conn, tables)
    course = tables["course_instances"]
    if changed:
        conn.execute(course.update().where(course.c.id.in_(changed)).values(revision=course.c.revision + 1))


def downgrade() -> None:
    raise RuntimeError("题单和题目版本已经迁移，请恢复升级前备份")
