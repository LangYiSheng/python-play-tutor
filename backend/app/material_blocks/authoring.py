"""Generate review drafts, then validate and persist the teacher's reviewed questions."""

import hashlib
import json
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from itertools import islice
from threading import Event
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from app.course_content.question_contracts import QuestionInput
from app.course_studio import adapter, exercise_store, jobs
from app.course_studio.engine import exercises
from app.models import Chapter, MaterialChapter, Question, QuestionChapter, QuestionKnowledgePoint, QuestionSecret, User
from app.teacher_scope import scoped_key

from . import contracts as c
from .models import MaterialInsertedPage
from .service import Catalog


def chapter_ids(cat: Catalog) -> list[int]:
    stmt = select(Chapter.id).join(MaterialChapter).where(MaterialChapter.material_id == cat.material.id, Chapter.course_instance_id == cat.course_id)
    if cat.viewer.role != "admin":
        stmt = stmt.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == cat.viewer.id))
    ids = list(cat.db.scalars(stmt.order_by(Chapter.order_index, Chapter.id)))
    if not ids:
        raise HTTPException(422, "请先将课件关联到课程章节")
    return ids


def generate(cat: Catalog, body: c.DraftRequest) -> c.Drafts:
    reason = adapter.authoring_unavailable_reason(cat.db)
    if reason:
        raise HTTPException(409, reason)
    point = cat.point(body.knowledge_point_id)
    chapters = chapter_ids(cat)
    if body.after_page_no is not None:
        cat.check_page(body.after_page_no)
    selected = set(body.page_nos or [])
    if point and not selected:
        seg_pages = {n for s in cat.segments if s.knowledge_point_id == point.id for n in s.pages}
        if not seg_pages:
            raise HTTPException(422, "该知识点在本课件中没有页码，请指定出题页码")
        capped = {n for n in seg_pages if body.after_page_no is None or n <= body.after_page_no}
        selected = capped or seg_pages
    for no in selected:
        cat.check_page(no)
    pages = [
        p
        for p in adapter.material_pages(cat.db, cat.material)
        if (not selected or p["page_no"] in selected) and p["page_no"] in cat.numbers and str(p.get("text") or "").strip()
    ]
    if not pages:
        raise HTTPException(422, "所选课件页没有可用于出题的原文，请先在精编课件中补齐原文")
    counts = (body.counts or c.Counts(single=2)).model_dump()
    llm = adapter.build_llm_client(cat.db)
    point_ids = [point.id] if point else []
    knowledge = {"sections": [{"points": [{"title": point.title, "pages": sorted(selected)}]}]} if point else None
    # All authorized inputs are in memory. Release the shared course lock during inference.
    cat.db.rollback()
    try:
        result = exercises.generate_exercises_from_pages(
            pages,
            llm,
            counts=counts,
            difficulty={"easy": "foundational", "balanced": "balanced", "hard": "challenging"}[body.difficulty],
            knowledge=knowledge,
            allow_short_answer=False,
            single_blank_only=True,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"随堂生题失败：{exc}") from exc
    used_pages = {p["page_no"] for p in pages}
    drafts = []
    raw_questions = result.get("questions") or []
    for raw in raw_questions:
        if not isinstance(raw, dict):
            continue
        kind = exercises.canonical_type(str(raw.get("type") or ""))
        if counts.get(kind, 0) <= 0:
            continue
        temp_id = str(uuid4())
        try:
            data = exercise_store.convert_generated_to_reborn(
                raw, stable_id=temp_id, chapter_id=chapters[0], knowledge_point_ids=point_ids, source={}
            )
            if not data:
                continue
            q = QuestionInput.model_validate({**data, "status": "ready"}, strict=True)
            no = int(raw.get("page") or raw.get("page_no") or 0)
            if no not in used_pages and len(used_pages) == 1:
                no = next(iter(used_pages))
            draft = c.Draft.model_validate(
                {
                    **q.model_dump(include={"title", "kind", "prompt", "options", "answer"}),
                    "temp_id": temp_id,
                    "page_no": no if no in used_pages else None,
                    "difficulty": str(raw.get("difficulty") or ""),
                    "explanation": str(raw.get("explanation") or ""),
                }
            )
        except (ValueError, TypeError):
            continue
        drafts.append(draft)
        counts[kind] -= 1
    if not drafts:
        details = "；".join(str(n) for n in result.get("notes", []) if n)
        raise HTTPException(502, details or "模型未生成符合题型与答案校验的客观题")
    return c.Drafts(drafts=drafts, skipped=len(raw_questions) - len(drafts))


def _default_counts_for(missing: int) -> c.Counts:
    if missing <= 1:
        return c.Counts(single=1)
    if missing == 2:
        return c.Counts(single=1, true_false=1)
    if missing == 3:
        return c.Counts(single=1, multiple=1, true_false=1)
    if missing == 4:
        return c.Counts(single=2, multiple=1, true_false=1)
    return c.Counts(single=2, multiple=1, true_false=1, fill_blank=1)


def _convert_drafts(
    raw_questions: list,
    counts: dict[str, int],
    *,
    chapter_id: int,
    point_ids: list[int],
    used_pages: set[int],
) -> tuple[list[c.Draft], int]:
    remaining = dict(counts)
    drafts: list[c.Draft] = []
    for raw in raw_questions:
        if not isinstance(raw, dict):
            continue
        kind = exercises.canonical_type(str(raw.get("type") or ""))
        if remaining.get(kind, 0) <= 0:
            continue
        temp_id = str(uuid4())
        try:
            data = exercise_store.convert_generated_to_reborn(
                raw, stable_id=temp_id, chapter_id=chapter_id, knowledge_point_ids=point_ids, source={}
            )
            if not data:
                continue
            q = QuestionInput.model_validate({**data, "status": "ready"}, strict=True)
            no = int(raw.get("page") or raw.get("page_no") or 0)
            if no not in used_pages and len(used_pages) == 1:
                no = next(iter(used_pages))
            draft = c.Draft.model_validate(
                {
                    **q.model_dump(include={"title", "kind", "prompt", "options", "answer"}),
                    "temp_id": temp_id,
                    "page_no": no if no in used_pages else None,
                    "difficulty": str(raw.get("difficulty") or ""),
                    "explanation": str(raw.get("explanation") or ""),
                }
            )
        except (ValueError, TypeError):
            continue
        drafts.append(draft)
        remaining[kind] -= 1
    return drafts, len(raw_questions) - len(drafts)


def generate_batch(
    cat: Catalog,
    body: c.BatchDraftRequest,
    *,
    on_group: Callable[[c.BatchDraftGroup], None] | None = None,
    check_cancel: Callable[[], None] | None = None,
) -> c.BatchDrafts:
    reason = adapter.authoring_unavailable_reason(cat.db)
    if reason:
        raise HTTPException(409, reason)
    chapters = chapter_ids(cat)
    all_pages = adapter.material_pages(cat.db, cat.material)
    valid_numbers = set(cat.numbers)
    plans: list[dict] = []
    seen_kps: set[int] = set()
    for item in body.items:
        if item.knowledge_point_id in seen_kps:
            continue
        seen_kps.add(item.knowledge_point_id)
        point = None
        try:
            point = cat.point(item.knowledge_point_id)
            assert point is not None
            if item.after_page_no is not None:
                cat.check_page(item.after_page_no)
            selected = set(item.page_nos or [])
            if not selected:
                seg_pages = {n for s in cat.segments if s.knowledge_point_id == point.id for n in s.pages}
                if not seg_pages:
                    plans.append({"kp_id": point.id, "kp_title": point.title, "error": "该知识点在本课件中没有页码"})
                    continue
                capped = {n for n in seg_pages if item.after_page_no is None or n <= item.after_page_no}
                selected = capped or seg_pages
            for no in selected:
                cat.check_page(no)
        except HTTPException as exc:
            plans.append({"kp_id": item.knowledge_point_id, "kp_title": point.title if point else "", "error": str(exc.detail)})
            continue
        pages = [
            p
            for p in all_pages
            if p["page_no"] in selected and p["page_no"] in valid_numbers and str(p.get("text") or "").strip()
        ]
        if not pages:
            plans.append({"kp_id": point.id, "kp_title": point.title, "error": "所选课件页没有可用原文，请先在精编课件中补齐原文"})
            continue
        counts = (item.counts or _default_counts_for(item.missing_count)).model_dump()
        plans.append(
            {
                "kp_id": point.id,
                "kp_title": point.title,
                "pages": pages,
                "selected": sorted(selected),
                "counts": counts,
                "error": "",
            }
        )
    stopped = Event()

    def check_stopped() -> None:
        if stopped.is_set():
            raise jobs.JobCancelled()

    llm = adapter.build_llm_client(cat.db, check_cancel=check_stopped) if check_cancel else adapter.build_llm_client(cat.db)
    difficulty_label = {"easy": "foundational", "balanced": "balanced", "hard": "challenging"}[body.difficulty]
    # All authorized inputs are in memory. Release the shared course lock during inference.
    cat.db.rollback()

    def generate_one(plan: dict) -> c.BatchDraftGroup:
        check_stopped()
        group = c.BatchDraftGroup(knowledge_point_id=plan["kp_id"], knowledge_point_title=plan["kp_title"])
        if plan["error"]:
            group.error = plan["error"]
            return group
        knowledge = {"sections": [{"points": [{"title": plan["kp_title"], "pages": plan["selected"]}]}]}
        try:
            result = exercises.generate_exercises_from_pages(
                plan["pages"], llm, counts=dict(plan["counts"]), difficulty=difficulty_label,
                knowledge=knowledge, allow_short_answer=False, single_blank_only=True,
            )
            group.drafts, group.skipped = _convert_drafts(
                result.get("questions") or [], plan["counts"], chapter_id=chapters[0],
                point_ids=[plan["kp_id"]], used_pages={p["page_no"] for p in plan["pages"]},
            )
            if len(group.drafts) < sum(plan["counts"].values()):
                details = "；".join(str(n) for n in result.get("notes", []) if n)
                group.error = details[:500] or "部分题目未通过题型或答案校验，请重试缺题。"
        except jobs.JobCancelled:
            raise
        except Exception as exc:
            group.error = f"随堂生题失败：{exc}"[:500]
        return group

    # Only the coordinating thread polls the database and saves partial results.
    groups: dict[int, c.BatchDraftGroup] = {}
    limit = 4
    remaining = iter(plans)
    with ThreadPoolExecutor(max_workers=limit) as pool:
        try:
            if check_cancel:
                check_cancel()
            pending = {pool.submit(generate_one, plan) for plan in islice(remaining, limit)}
            while pending:
                ready, pending = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
                for future in ready:
                    group = future.result()
                    groups[group.knowledge_point_id] = group
                    if on_group:
                        on_group(group)
                if check_cancel:
                    check_cancel()
                pending.update(pool.submit(generate_one, plan) for plan in islice(remaining, len(ready)))
        finally:
            stopped.set()
    return c.BatchDrafts(groups=[groups[plan["kp_id"]] for plan in plans])


def approve_batch(cat: Catalog, user: User, body: c.BatchApproveRequest) -> c.BatchApproval:
    created_ids: list[str] = []
    saved_ids: list[int] = []
    seen_page_ids: set[int] = set()
    for item_idx, item in enumerate(body.items):
        target = cat.resolve_batch_target(item, seen_page_ids)
        saved, ids = _approve_page(cat, user, item, target, request_id=body.request_id, item_idx=item_idx)
        created_ids.extend(ids)
        saved_ids.append(saved.id)
        seen_page_ids.add(saved.id)
    return approval_result(cat, saved_ids, created_ids)


def approval_result(cat: Catalog, saved_ids: list[int], created_ids: list[str]) -> c.BatchApproval:
    items = cat.listing().items
    pages = {p.id: p for p in items}
    questions = {q.id: q for pid in saved_ids if pid in pages for q in pages[pid].questions}
    if not set(saved_ids) <= pages.keys() or not set(created_ids) <= questions.keys():
        raise HTTPException(409, "已审核的随堂练习发生变化，请刷新课件")
    return c.BatchApproval(
        created_questions=[questions[qid] for qid in created_ids],
        created_pages=[pages[pid] for pid in saved_ids],
        items=items,
    )


def approve(cat: Catalog, user: User, body: c.Approve) -> c.Approval:
    page = cat.page(body.inserted_page_id) if body.inserted_page_id is not None else None
    saved, ids = _approve_page(cat, user, body, page)
    item = cat.items([saved])[0]
    by_id = {q.id: q for q in item.questions}
    return c.Approval(created_questions=[by_id[qid] for qid in ids], inserted_page=item)


def _approve_page(
    cat: Catalog, user: User, body: c.Approve, page: MaterialInsertedPage | None,
    *, request_id: str | None = None, item_idx: int = 0,
) -> tuple[MaterialInsertedPage, list[str]]:
    point = cat.point(body.knowledge_point_id)
    chapters = chapter_ids(cat) if point or body.approved_questions else []
    if point and point.chapter_id not in chapters:
        raise HTTPException(422, "所选知识点不属于当前课件关联的章节")
    existing = list(dict.fromkeys(body.existing_question_ids))
    if not 1 <= len(existing) + len(body.approved_questions) <= 5:
        raise HTTPException(422, "每页随堂练习须选择 1 至 5 道不同题目")
    created = []
    for q_idx, reviewed in enumerate(body.approved_questions):
        if reviewed.page_no is not None:
            cat.check_page(reviewed.page_no)
        resolved_page_no = reviewed.page_no if reviewed.page_no is not None else body.after_page_no
        if request_id is None:
            stable = f"ai-{uuid4().hex}"
        else:
            identity = json.dumps([cat.material.id, request_id, item_idx, q_idx, reviewed.title, reviewed.prompt])
            stable = f"ai-{hashlib.sha256(identity.encode()).hexdigest()[:24]}"
        question_id = scoped_key(cat.course_id, "question", stable)
        try:
            q = QuestionInput.model_validate(
                {
                    **reviewed.model_dump(exclude={"explanation", "difficulty", "page_no"}),
                    "id": stable,
                    "source_type": "ai_generated",
                    "status": "ready",
                    "chapter_ids": chapters,
                    "knowledge_point_ids": [point.id] if point else [],
                    "source": {
                        "material_id": cat.material.id,
                        "page_no": resolved_page_no,
                        "explanation": reviewed.explanation,
                        **({"difficulty": reviewed.difficulty} if reviewed.difficulty else {}),
                    },
                },
                strict=True,
            )
        except ValidationError as exc:
            raise HTTPException(422, exc.errors(include_input=False, include_context=False)) from exc
        if request_id is not None:
            prior = cat.db.get(Question, question_id, execution_options={"include_deleted": True})
            if prior is not None:
                if (prior.course_instance_id != cat.course_id or prior.deleted_at is not None
                        or prior.source_type != "ai_generated" or prior.status != "ready"):
                    raise HTTPException(409, "该审核请求的题目已变更，请重新审核")
                created.append(prior)
                continue
        row = Question(
            id=question_id,
            stable_id=stable,
            course_instance_id=cat.course_id,
            owner_id=cat.owner_id,
            source_type=q.source_type,
            status=q.status,
            title=q.title,
            prompt=q.prompt,
            kind=q.kind,
            options=q.options,
            source=q.source,
        )
        cat.db.add(row)
        cat.db.flush()
        cat.db.add(QuestionSecret(question_id=row.id, answer=q.answer, hidden_cases=[]))
        cat.db.add_all(QuestionChapter(question_id=row.id, chapter_id=cid) for cid in chapters)
        if point:
            cat.db.add(QuestionKnowledgePoint(question_id=row.id, knowledge_point_id=point.id))
        created.append(row)
    data = c.CreatePage(
        **body.model_dump(include=set(c.PageFields.model_fields)),
        sort_order=page.sort_order if page else 0,
        config=c.ExerciseConfig(question_ids=existing + [q.id for q in created]),
    )
    saved = cat.save(data, user, page)
    return saved, [q.id for q in created]
