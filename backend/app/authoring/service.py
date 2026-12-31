"""Teacher job lifecycle and the single approval boundary."""

from __future__ import annotations

import re
from collections import Counter
from typing import Any

from fastapi import HTTPException
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from ..auth import as_utc
from ..course_studio import adapter
from ..models import User, now
from ..teacher_scope import own_course
from . import review
from .contracts import Action, CreateJob, Plan, Slot, Template
from .evidence import Sources, digest, public_pages
from .models import AuthoringAction, AuthoringCall, AuthoringItem, AuthoringJob, AuthoringTemplate

ACTIVE = ("queued", "running")
_MODEL_ACTIONS = {"generate", "retry", "regenerate", "revise", "replace", "ai_review"}
_ANGLES = {
    "single_choice": ("追踪执行结果", "区分易混规则", "判断边界条件", "选择正确的实现", "诊断常见错误"),
    "multiple_choice": ("辨析多种执行结果", "比较等价写法", "识别错误推断", "检查适用条件"),
    "boolean": ("核对边界判断", "检验常见误解", "判断执行分支", "核对终止条件"),
    "fill": ("填写输出的一个整数", "填写变量最终的整数值", "填写循环体执行的次数", "填写符合给定约束的唯一整数"),
    "code_order": ("梳理执行顺序", "还原数据处理步骤", "整理分支层级"),
    "code_compare": ("区分两个实现", "找出边界反例"),
    "code_input": ("构造反例", "达到目标输出", "触发异常"),
    "python": ("实现具体任务", "处理边界情况", "拆解实际问题", "整理输入输出"),
}


def _plan(slot: Slot, index: int, request_id: str) -> dict:
    choices = _ANGLES[slot.kind]
    data = slot.model_dump(exclude_none=True)
    if slot.kind == "python":
        data.setdefault("coding_type", "design")
    # Replaying a request keeps its plan. New one-question trials need not
    # always start with the same prompt, even when their scope is identical.
    seed = int(digest([request_id, slot.chapter_id, slot.point_id, slot.kind])[:8], 16)
    return {**data, "angle": choices[(seed + index) % len(choices)]}


def _assert_configured(db: Session) -> None:
    if reason := adapter.authoring_unavailable_reason(db):
        raise HTTPException(409, reason)


def summary(job: AuthoringJob) -> dict:
    return {
        "id": job.id,
        "title": job.title,
        "origin": job.origin,
        "status": job.status,
        "revision": job.revision,
        "created_at": as_utc(job.created_at),
        "updated_at": as_utc(job.updated_at),
        **job.counts,
    }


def items_for(db: Session, job_id: str) -> list[AuthoringItem]:
    return list(db.scalars(select(AuthoringItem).where(AuthoringItem.job_id == job_id).order_by(AuthoringItem.ordinal)))


def get_job(db: Session, user: User, course: int, key: str, *, lock: bool = False) -> AuthoringJob:
    stmt = select(AuthoringJob).where(
        AuthoringJob.id == key, AuthoringJob.teacher_id == user.id, AuthoringJob.course_instance_id == course, AuthoringJob.origin != "allocation"
    )
    job = db.scalar(stmt.with_for_update() if lock else stmt)
    if job is None:
        raise HTTPException(404, "出题任务不存在")
    return job


def list_jobs(db: Session, user: User, course: int) -> dict:
    own_course(db, user, course)
    # One chapter per activity or lesson. Use the frozen plan even for jobs
    # created before chapter progress was shown. Never trust client UI state.
    chapter = (select(AuthoringItem.plan["chapter_id"].as_integer())
               .where(AuthoringItem.job_id == AuthoringJob.id, AuthoringItem.ordinal == 0)
               .limit(1).scalar_subquery())
    jobs = db.execute(_inbox_query(user, course).add_columns(chapter))
    return {"jobs": [{**summary(job), "chapter_id": chapter_id if job.origin != "bank" else None}
                     for job, chapter_id in jobs]}


def _inbox_query(user: User, course: int) -> Select[AuthoringJob]:
    from sqlalchemy.orm import defer

    return (
        select(AuthoringJob)
        .options(defer(AuthoringJob.context), defer(AuthoringJob.settings))
        .where(
            AuthoringJob.course_instance_id == course,
            AuthoringJob.teacher_id == user.id,
            (AuthoringJob.status.not_in(("done", "cancelled"))) | AuthoringJob.pending_return.is_(True),
        )
        .order_by(AuthoringJob.updated_at.desc())
    )


def _rules(job: AuthoringJob) -> dict:
    # The editor revision lives with the plan, never in a model's frozen instructions.
    return {k: v for k, v in job.settings.items() if k != "plan_revision"}


def _earlier_requirements(job: AuthoringJob, items: list[AuthoringItem]) -> list[dict]:
    # A single change to the remaining questions should not duplicate a long
    # prompt and its citations in every row of a 120-question response.
    current = _rules(job)
    groups: dict[str, dict] = {}
    for it in items:
        rules = it.evidence["rules"]
        if it.status in {"pending", "failed", "cancelled"} or rules == current:
            continue
        group = groups.setdefault(digest(rules), {
            "requirements": rules["requirements"], "difficulty": rules["difficulty"],
            "refs": rules.get("refs", []), "slot_ids": [],
        })
        group["slot_ids"].append(it.key)
    return list(groups.values())


def detail(db: Session, job: AuthoringJob, items: list[AuthoringItem] | None = None) -> dict:
    if items is None:
        items = items_for(db, job.id)
    slots = [
        {
            "point_id": it.plan.get("point_id"),
            **{k: v for k, v in it.plan.items() if k not in {"revision_note", "_submission"}},
            "topic": it.evidence["topic"],
            "evidence_pages": public_pages(it.evidence),
            "status": it.status,
            "reviewing": it.operation == "ai_review" and it.status in ACTIVE,
            "revising": it.operation in {"revise", "replace"} and it.status in ACTIVE,
            "retrying": bool(it.status in ACTIVE and it.result.get("retry_reason")),
            "attempts": it.attempts,
            "replacement": it.operation == "replace" or bool(it.result.get("replacement")),
            "has_held_draft": bool(it.result.get("held_draft")),
            "version": it.version,
            "question_id": it.question_id,
            "checked": it.checked,
            "skipped": it.skipped,
            **review.public_result(it.result, recheck=it.status == "review"),
        }
        for it in items
    ]
    requests, inputs, hits, outputs, reported = db.execute(
        select(
            func.count(),
            func.sum(AuthoringCall.input_tokens),
            func.sum(AuthoringCall.cache_hits),
            func.sum(AuthoringCall.output_tokens),
            func.count(AuthoringCall.cache_hits),
        ).where(AuthoringCall.job_id == job.id)
    ).one()
    return {
        **summary(job),
        **job.settings,
        "plan_revision": job.settings.get("plan_revision", 1),
        "earlier_requirements": _earlier_requirements(job, items),
        "request_id": job.request_id,
        "slots": slots,
        "context": job.context,
        "usage": {"requests": requests, "input": inputs or 0, "output": outputs or 0, "cached": (hits or 0) if reported == requests else None},
    }


def refresh(job: AuthoringJob, items: list[AuthoringItem], *, first: bool = False) -> None:
    counts = Counter(s.status for s in items)
    job.counts = {
        "total": len(items),
        "completed": counts["review"] + counts["approved"],
        "retrying": sum(1 for s in items if s.status in ACTIVE and (s.result or {}).get("retry_reason")),
        "failed": counts["failed"],
        "approved": counts["approved"],
        "review": counts["review"],
        "checked": sum(1 for s in items if s.checked and s.status == "review" and not s.skipped),
    }
    if job.status != "cancelled":
        if counts["running"]:
            job.status = "running"
        elif counts["queued"]:
            job.status = "queued"
        elif counts["review"]:
            job.status = "review"
        elif counts["failed"] or counts["cancelled"]:
            job.status = "failed"
        elif counts["pending"] or not items:
            job.status = "draft"
        else:
            job.status = "done"
    if not first:
        job.revision += 1
    job.updated_at = now()


def _save_context(job: AuthoringJob, value: dict | None) -> None:
    if value is not None:
        job.context = value
        job.pending_return = value.get("pending_return") is True and job.origin != "bank"


def create(db: Session, user: User, course: int, body: CreateJob) -> dict:
    own_course(db, user, course, exclusive=True)
    key = digest(body.model_dump())
    existing = db.scalar(
        select(AuthoringJob).where(
            AuthoringJob.course_instance_id == course, AuthoringJob.teacher_id == user.id, AuthoringJob.request_id == body.request_id
        )
    )
    if existing:
        if key != existing.digest:
            raise HTTPException(409, "请求编号已对应另一份计划")
        return detail(db, existing)
    wanted = set(body.generate_ids) if body.generate_ids is not None else {s.id for s in body.slots}
    if wanted:
        _assert_configured(db)
    settings = body.model_dump(include={"requirements", "difficulty", "refs", "source", "material_id"}, exclude_none=True)
    sources = Sources(db, user, course)
    if body.material_id:
        sources.book(body.material_id)
    job = AuthoringJob(
        course_instance_id=course,
        teacher_id=user.id,
        request_id=body.request_id,
        digest=key,
        title=body.title,
        origin=body.origin,
        settings=settings,
        status="draft",
    )
    _save_context(job, body.context)
    db.add(job)
    db.flush()
    items = []
    sequence: Counter[tuple[int, int | None, str]] = Counter()
    for index, slot in enumerate(body.slots):
        group = (slot.chapter_id, slot.point_id, slot.kind)
        plan = _plan(slot, sequence[group], body.request_id)
        sequence[group] += 1
        snapshot = sources.freeze(plan, settings)
        it = AuthoringItem(
            job_id=job.id, key=slot.id, ordinal=index, status="queued" if slot.id in wanted else "pending", plan=plan, evidence=snapshot
        )
        items.append(it)
        db.add(it)
    refresh(job, items, first=True)
    db.flush()
    result = detail(db, job, items)
    db.commit()
    return result


def _apply_plan(job: AuthoringJob, items: list[AuthoringItem], plan: Plan, sources: Sources) -> bool:
    # Only unsubmitted slots follow the editor. Workers and review actions
    # keep their own evidence, version and lease even while this plan changes.
    original = _rules(job)
    settings = {**original, **plan.model_dump(exclude={"slots"}, exclude_none=True)}
    changed = settings != original
    by_id = {it.key: it for it in items}
    for slot in plan.slots:
        item = by_id.get(slot.id)
        if not item:
            raise HTTPException(409, "题位已变化，请重新配题")
        if item.status not in {"failed", "pending", "cancelled"}:
            continue
        if any(getattr(slot, k) != item.plan.get(k) for k in ("kind", "point_id", "chapter_id", "after_page_no")) or (
            slot.kind == "python" and (slot.coding_type or "design") != item.plan["coding_type"]
        ):
            raise HTTPException(409, "题型、位置或知识点有变化，请重新配题")
        updated = {**item.plan, "note": slot.note, "refs": [r.model_dump(exclude_none=True) for r in slot.refs]}
        if updated != item.plan or settings != item.evidence["rules"]:
            item.plan = updated
            item.evidence = sources.freeze(updated, settings)
            changed = True
    job.settings = {**job.settings, **settings}
    return changed


def _queue(it: AuthoringItem, action: Action, sources: Sources, settings: dict) -> None:
    name = action.action
    allowed = {
        "generate": {"pending", "cancelled", "failed"},
        "retry": {"failed", "cancelled"},
        "regenerate": {"review", "failed", "cancelled"},
        "replace": {"review"},
        "revise": {"review"},
        "ai_review": {"review"},
    }
    if it.status not in allowed[name]:
        raise HTTPException(409, "该题不在可生成范围，请刷新任务")
    draft = it.result.get("suggestion")
    if draft and name != "revise" and not (name == "replace" and not it.result.get("replacement")):
        raise HTTPException(409, "请先采纳或放弃修改建议")
    if name == "ai_review":
        review.require_reviewable(it.result)
        sources.validate(it)
    if draft:
        # A follow-up must be able to fall back to the last verified suggestion.
        # Keep the accepted question pinned separately throughout the conversation.
        prior: dict[str, Any] = {"plan": it.plan, "evidence": it.evidence, "operation": it.operation}
        if name == "replace":
            prior.update(suggestion=draft, previous=it.result.get("previous"))
            it.result = {**it.result, "held_draft": prior, "suggestion": None, "previous": None}
        else:
            it.result = {**it.result, "prior": prior}
    elif it.result.get("question"):
        it.result = {**it.result, "original": {"plan": it.plan, "evidence": it.evidence, "checked": it.checked, "skipped": it.skipped}}
    plan = {k: v for k, v in it.plan.items() if not k.startswith("revision_")}
    if name == "revise":
        plan.update(
            revision_note=action.note,
            revision_refs=[r.model_dump(exclude_none=True) for r in action.refs]
            if "refs" in action.model_fields_set else it.plan.get("revision_refs", []),
            revision_history=[t for t in it.plan.get("revision_history", []) if t["round"] not in action.omit_rounds],
            revision_round=it.plan.get("revision_round", 0),
        )
    if name == "replace":
        plan.update(note=action.note, refs=[r.model_dump(exclude_none=True) for r in action.refs])
    if name in {"regenerate", "replace"}:
        angles = _ANGLES[it.plan["kind"]]
        plan["angle"] = angles[(angles.index(plan["angle"]) + 1) % len(angles)] if plan["angle"] in angles else angles[0]
    if name != "ai_review":
        # Never combine separate teacher submissions in one model request.
        # A bulk submit can still be packed into small compatible batches.
        plan["_submission"] = action.request_id
        it.plan = plan
        it.evidence = sources.freeze(plan, it.evidence["rules"] if it.status == "review" else settings)
    it.operation = name if name in {"revise", "replace", "ai_review"} else "generate"
    it.status = "queued"
    it.result = {k: v for k, v in it.result.items() if k not in {"error", "retry_reason", "_resume"}}
    it.attempts = 0
    it.checked = it.skipped = False
    it.due = now()


def suggest(it: AuthoringItem, result: dict[str, Any]) -> None:
    """Advance only after verification. Never nest a chain of private answers."""
    state = {k: v for k, v in it.result.items() if k not in {"prior", "retry_reason", "_resume"}}
    if it.operation == "revise":
        number = it.plan.get("revision_round", 0) + 1
        history = it.plan.get("revision_history", [])
        # Citation ordinals are local to a single message. Never replay an old
        # ordinal against another reference, or send a removed quote as history.
        text = re.sub(r"\[引用\d+]", "", it.plan.get("revision_note", "")).strip()
        if text:
            history = [*history, {"round": number, "note": text}][-6:]
        it.plan = {**it.plan, "revision_round": number, "revision_history": history}
    else:
        state["replacement"] = True
    previous = (state.get("suggestion") or {}).get("question")
    it.result = {**state, "previous": previous, "suggestion": result}


def restore(it: AuthoringItem) -> None:
    state = dict(it.result)
    state.pop("_resume", None)
    state.pop("error", None)
    # Cancel/failure rolls back one in-flight request. Discard of a completed
    # replacement restores any edit that was on screen before "换一道".
    prior = state.pop("prior", None) or state.pop("held_draft", None)
    if prior:
        it.plan, it.evidence, it.operation = prior["plan"], prior["evidence"], prior["operation"]
        if "suggestion" in prior:
            state.update(suggestion=prior["suggestion"], previous=prior["previous"])
            state.pop("replacement", None)
        it.result = state
        return
    previous = it.result.get("original")
    if previous:
        it.plan = previous["plan"]
        it.evidence = previous["evidence"]
        it.checked = previous["checked"]
        it.skipped = previous["skipped"]
        for key in ("original", "suggestion", "previous", "replacement"):
            state.pop(key, None)
        it.operation = "generate"
    it.result = state


def _review(it: AuthoringItem, action: Action, inventory: review.Inventory | None) -> None:
    data = it.result
    name = action.action
    if data.get("suggestion") and name not in {"accept", "discard"}:
        raise HTTPException(409, "请先确认是否采纳改题建议")
    if name == "check":
        review.require_valid(data)
        if data.get("duplicate") or data.get("suggestion"):
            raise HTTPException(409, "请先处理相似题或改题建议")
        it.checked = True
        it.skipped = False
    elif name == "uncheck":
        it.checked = False
    elif name in {"skip", "unskip"}:
        it.checked = False
        it.skipped = name == "skip"
    elif name == "keep":
        hit = data.get("duplicate")
        if not hit or hit["exact"]:
            raise HTTPException(409, "只能保留经核对的相似题")
        it.result = {**data, "duplicate": None, "kept": hit["signature"]}
    elif name == "edit":
        assert action.edit and inventory is not None
        it.result = review.edit_candidate(it, action.edit, inventory)
        it.checked = it.skipped = False
    elif name in {"accept", "discard"}:
        if not data.get("suggestion"):
            raise HTTPException(409, "改题建议已变化，请重新查看")
        if name == "accept":
            review.require_valid(data["suggestion"])
            it.result = data["suggestion"]
            it.operation = "generate"
            it.checked = it.skipped = False
        else:
            restore(it)


def act(db: Session, user: User, course_id: int, job_id: str, body: Action) -> dict:
    course = own_course(db, user, course_id, exclusive=True)
    job = get_job(db, user, course_id, job_id, lock=True)
    receipt = db.get(AuthoringAction, (job_id, body.request_id))
    # An absent refs field inherits the last turn. An explicit [] removes the
    # references. Preserve existing receipts for actions without newer fields.
    receipt_body = body.model_dump(exclude={"omit_rounds"} if not body.omit_rounds else set())
    if body.expected_plan_revision is None:
        receipt_body.pop("expected_plan_revision")
    if body.action == "revise" and "refs" not in body.model_fields_set:
        receipt_body.pop("refs")
    fingerprint = digest(receipt_body)
    if receipt:
        if receipt.digest != fingerprint:
            raise HTTPException(409, "请求编号已使用，请重新发起操作")
        return detail(db, job)
    if job.status == "cancelled" or (body.expected_revision is not None and body.expected_revision != job.revision):
        raise HTTPException(409, "任务已更新，请刷新后再试")
    if body.expected_plan_revision is not None and body.expected_plan_revision != job.settings.get("plan_revision", 1):
        raise HTTPException(409, "命题要求已在其他窗口修改，请重新读取任务后再试")
    items = items_for(db, job.id)
    by_id = {it.key: it for it in items}
    picked = []
    for selection in body.slots:
        it = by_id.get(selection.id)
        if not it or it.version != selection.version:
            raise HTTPException(409, "题目已更新，请重新查看后操作")
        picked.append(it)
    action = body.action
    plan_changed = body.context is not None and body.context != job.context
    _save_context(job, body.context)
    if action in _MODEL_ACTIONS:
        _assert_configured(db)
    if body.plan or action in _MODEL_ACTIONS or action == "approve":
        sources = Sources(db, user, course_id)
        if body.plan:
            plan_changed = _apply_plan(job, items, body.plan, sources) or plan_changed
    if plan_changed:
        job.settings = {**job.settings, "plan_revision": job.revision + 1}
    if action == "cancel" and not body.slots:
        job.status = "cancelled"
        job.pending_return = False
        picked = [it for it in items if it.status in ACTIVE or it.status == "pending"]
    if action == "stop":
        picked = [it for it in items if it.status in ACTIVE]
    inventory = review.Inventory(db, job, user) if action in {"approve", "edit"} else None
    for it in picked:
        if action == "save":
            continue
        if action in {"cancel", "stop"}:
            if it.status not in (*ACTIVE, "pending"):
                raise HTTPException(409, "只能取消未完成的题目")
            it.status = "review" if it.result.get("question") else "cancelled"
            restore(it)
            it.lease = it.expires = None
        elif action in _MODEL_ACTIONS:
            _queue(it, body, sources, _rules(job))
        elif it.status != "review":
            raise HTTPException(409, "请重新选择尚未入库的待审题")
        elif action == "approve":
            assert inventory is not None
            sources.validate(it)
            review.approve(db, course, user, it, inventory)
        else:
            _review(it, body, inventory)
        it.version += 1
    if action == "approve":
        course.revision += 1
    refresh(job, items)
    db.add(AuthoringAction(job_id=job.id, request_id=body.request_id, digest=fingerprint))
    db.flush()
    result = detail(db, job, items)
    db.commit()
    return result


def _template_row(t: AuthoringTemplate) -> dict:
    return {"id": t.id, "title": t.title, "text": t.text, "revision": t.revision}


def templates(db: Session, user: User, course: int, body: Template | None = None) -> dict:
    own_course(db, user, course, exclusive=body is not None)
    stmt = select(AuthoringTemplate).where(AuthoringTemplate.course_instance_id == course, AuthoringTemplate.teacher_id == user.id)
    if not body:
        return {"templates": [_template_row(t) for t in db.scalars(stmt.order_by(AuthoringTemplate.updated_at.desc()))]}
    digest(body.model_dump())
    if not body.text.strip():
        raise HTTPException(422, "模板内容不能为空")
    if db.scalar(stmt.where(AuthoringTemplate.title == body.title, AuthoringTemplate.id != (body.id or ""))):
        raise HTTPException(409, "已有同名模板，请更换名称")
    if body.id:
        row = db.scalar(stmt.where(AuthoringTemplate.id == body.id).with_for_update())
        if not row or body.revision != row.revision:
            raise HTTPException(409, "模板已更新或不存在，请重新选择")
        row.revision += 1
    else:
        row = AuthoringTemplate(course_instance_id=course, teacher_id=user.id)
        db.add(row)
    row.title = body.title
    row.text = body.text
    db.flush()
    result = _template_row(row)
    db.commit()
    return result
