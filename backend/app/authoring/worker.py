"""Bounded authoring queue with durable per-question results, leases and accounting."""

from __future__ import annotations

import asyncio
import logging
import random
from copy import deepcopy
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, update

from ..case_verification import CaseVerificationUnavailable
from ..course_scope import lock_course_content
from ..course_studio import adapter
from ..course_studio.engine.llm import InvalidModelJSON, LLMClient, LLMFailed, LLMUnavailable
from ..db import SessionLocal
from ..models import now
from . import generation, review, service
from .blind_review import review_answers
from .dispatch import LEASE_SECONDS, claim, fail
from .evidence import Location, Sources
from .limits import BudgetExceeded, Defer, Factory, Limits, LostLease, Observer, Work, aware, owner
from .models import AuthoringCall as Call
from .models import AuthoringItem as Item
from .models import AuthoringJob as Job

log = logging.getLogger(__name__)
MAX_ATTEMPTS = 3


def _leased(items: list[Item], work: Work) -> list[Item]:
    at = now()
    return [
        it
        for it in items
        if it.status == "running" and it.lease == work.lease and it.key in work.keys and it.expires is not None and aware(it.expires) > at
    ]


def _load(factory: Factory, work: Work) -> tuple[list[dict], list[dict], dict[int, Location], str, list[str], dict]:
    with factory() as db:
        user = owner(db, work)
        job = service.get_job(db, user, work.course_id, work.job_id)
        batch = _leased(service.items_for(db, job.id), work)
        if len(batch) != len(work.keys):
            raise LostLease()
        sources = Sources(db, user, work.course_id)
        configuration = adapter.authoring_settings(db)
        if len(batch) == 1 and batch[0].operation == "ai_review":
            item = batch[0]
            sources.validate(item)
            review.require_reviewable(item.result)
            q = item.result["question"]
            fields = ("kind", "prompt", "options", "answer", "structure")
            return [{"id": item.key, "blind_check": {k: q.get(k) for k in fields}}], [], {}, "", [], configuration
        slots, pages, locations, requirements = sources.prepare(batch)
        if len(batch) == 1 and (resume := deepcopy(batch[0].result.get("_resume"))):
            # The original batch may have cited multiple materials. Restore its
            # real source to the page number used by this single-slot retry.
            number = next((n for n, loc in locations.items() if list(loc) == resume["location"]), None)
            if number is None:
                raise HTTPException(409, "关联课件已变化")
            if "draft" in resume:
                resume["draft"]["question"]["source"]["page_number"] = number
                slots[0]["_resume_draft"] = resume["draft"]
            else:
                resume["raw"]["page_number"] = number
                slots[0]["_resume_raw"] = resume["raw"]
        avoid = review.avoid_stems(db, job, user, batch)
        return slots, pages, locations, requirements, avoid, configuration


def _requeue(item: Item, due: datetime, *, deferred: bool = False) -> None:
    if deferred:
        item.attempts = max(0, item.attempts - 1)
    item.status = "queued"
    item.due = due
    item.version += 1
    item.lease = item.expires = None


def _retry(item: Item, reason: str, retryable: bool, *, resume: dict | None = None, until: datetime | None = None) -> None:
    if until is None and (not retryable or item.attempts >= MAX_ATTEMPTS):
        fail(item, reason)
        return
    result = {k: v for k, v in item.result.items() if k != "_resume"}
    if resume:
        result["_resume"] = resume
    if until is None:
        result["retry_reason"] = reason
    item.result = result
    _requeue(item, until or now() + timedelta(seconds=2**item.attempts + random.uniform(0, 1)), deferred=until is not None)


def _settle(
    factory: Factory,
    work: Work,
    outputs: dict | None = None,
    locations: dict | None = None,
    *,
    error: str = "",
    retryable: bool = False,
    until: datetime | None = None,
) -> None:
    with factory() as db:
        # Same course -> job order as the review route. Final duplicate checks are
        # serialised across concurrent batches, not based on a pre-request snapshot.
        lock_course_content(db, work.course_id, exclusive=True)
        job = db.scalar(select(Job).where(Job.id == work.job_id).with_for_update())
        if not job or job.status != "running":
            return
        items = service.items_for(db, job.id)
        selected = _leased(items, work)
        if not selected:
            return
        if outputs is not None:
            try:
                user = owner(db, work)
                sources = Sources(db, user, work.course_id)
                inventory = review.Inventory(db, job, user)
            except HTTPException:
                outputs = None
                error = "课程权限已变化，结果未保存"
        for item in selected:
            if until:
                _requeue(item, until, deferred=True)
                continue
            if outputs is None:
                _retry(item, error, retryable)
                continue
            out = outputs.get(item.key)
            if not out:
                _retry(item, "模型漏题，请重试", True)
                continue
            if out.get("error"):
                resume = out.get("_resume")
                if resume:
                    source = resume["draft"]["question"]["source"] if "draft" in resume else resume["raw"]
                    loc = (locations or {}).get(source.get("page_number"))
                    if not loc:
                        fail(item, "题目的依据页不在本题可用范围内。")
                        continue
                    resume = {**resume, "location": list(loc)}
                _retry(item, out["error"], out.get("retryable", False), resume=resume, until=out.get("until"))
                continue
            try:
                sources.validate(item)
            except HTTPException:
                fail(item, "引用资料或知识点已更新，请重新确认")
                continue
            if item.operation == "ai_review":
                audit = out.get("ai_review")
                if not audit:
                    fail(item, "AI 复审未返回结果，请稍后重试。")
                    continue
                service.restore(item)
                item.result = {**item.result, "ai_review": audit}
                if audit["status"] == "attention":
                    item.checked = False
                item.status = "review"
                item.version += 1
                item.expires = item.lease = None
                continue
            try:
                result = review.candidate(job, item, out, locations or {}, inventory)
            except HTTPException as exc:
                fail(item, "验题记录暂时无法保存，请检查服务存储后重试。" if exc.status_code == 503 else "题目未通过入库前检查，请重新生成。")
                continue
            except review.UnmetRequirement as exc:
                _retry(item, str(exc), True)
                continue
            except (ValueError, KeyError, TypeError, OverflowError, RecursionError) as exc:
                message = "生成的题目与已有题目重复，请换一种考法" if isinstance(exc, review.Duplicate) else "题目未通过资料或格式检查，请重新生成"
                _retry(item, message, True)
                continue
            if item.operation in {"revise", "replace"}:
                service.suggest(item, result)
            else:
                item.result = result
            inventory.add(result["question"], item.id, None, True)
            item.status = "review"
            item.version += 1
            item.lease = item.expires = None
        service.refresh(job, items)
        db.commit()


def execute(work: Work, factory: Factory = SessionLocal, limits: Limits | None = None) -> None:
    observer = Observer(factory, work, limits, LEASE_SECONDS)
    try:
        slots, pages, locations, requirements, avoid, config = _load(factory, work)
        llm = LLMClient(config, check_cancel=observer.check, on_request=observer)
        if len(slots) == 1 and "blind_check" in slots[0]:
            q = slots[0]["blind_check"]
            result = {slots[0]["id"]: {"question": q, "verification": "sandbox" if q["kind"] == "code_compare" else "manual"}}
            review_answers(result, llm, existing=True)
        elif len(slots) == 1 and "_resume_draft" in slots[0]:
            result = {slots[0]["id"]: slots[0]["_resume_draft"]}
            review_answers(result, llm)
        else:
            result = generation.generate_batch(slots, pages=pages, requirements=requirements, avoid=avoid, llm=llm)
    except LostLease:
        # A partial cancellation before dispatch must not strand the siblings.
        if not observer.sent:
            _settle(factory, work, until=now())
        else:
            _settle(factory, work, error="本次请求已中止，请重试")
    except Defer as exc:
        if observer.sent:
            _settle(factory, work, error="独立验题正在限流，请稍后重试")
        else:
            _settle(factory, work, until=exc.until)
    except BudgetExceeded as exc:
        _settle(factory, work, error=str(exc))
    except HTTPException:
        _settle(factory, work, error="访问权限或引用资料已变化，请核对出题范围")
    except CaseVerificationUnavailable:
        _settle(factory, work, error="隔离验题服务不可用，请稍后重试", retryable=observer.sent > 0)
    except LLMUnavailable:
        _settle(factory, work, error="模型凭据或配置不可用，请联系管理员")
    except LLMFailed as exc:
        code = observer.last_status
        transient = code in (None, 408, 429) or (code is not None and code >= 500)
        if code == 429:
            reason = "模型服务限流，请稍后重试"
        elif isinstance(exc, InvalidModelJSON) or code == 200:
            reason = "模型输出不完整，请重新生成"
            transient = True
        elif code is None:
            reason = "模型连接失败或超时，请检查服务"
        else:
            reason = f"模型请求失败（HTTP {code}），请检查配置或稍后重试"
        _settle(factory, work, error=reason, retryable=transient)
    except Exception as exc:
        log.error("Authoring job %s stopped during generation (%s)", work.job_id, type(exc).__name__)
        _settle(factory, work, error="本次生成未能完成，请检查命题设置后重试")
    else:
        _settle(factory, work, result, locations)


def renew(factory: Factory, work: Work) -> None:
    with factory() as db:
        at = now()
        until = at + timedelta(seconds=LEASE_SECONDS)
        db.execute(
            update(Item)
            .where(Item.job_id == work.job_id, Item.lease == work.lease, Item.status == "running", Item.expires > at)
            .values(expires=until)
        )
        # A cancelled request may still occupy a provider slot until HTTP returns.
        db.execute(
            update(Call)
            .where(Call.job_id == work.job_id, Call.lease == work.lease, Call.finished_at.is_(None), Call.expires > at)
            .values(expires=until)
        )
        db.commit()


async def _run(factory: Factory, limits: Limits | None, work: Work) -> None:
    task = asyncio.create_task(asyncio.to_thread(execute, work, factory, limits))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=LEASE_SECONDS / 3)
            if not task.done():
                await asyncio.to_thread(renew, factory, work)
        await task
    except Exception as exc:
        # Never log a provider response, teacher prompt or SQL bound parameters.
        log.error("Authoring lease %s interrupted (%s)", work.lease, type(exc).__name__)
    finally:
        if not task.done():
            task.cancel()


async def worker(factory: Factory = SessionLocal, limits: Limits | None = None) -> None:
    running: set[asyncio.Task[None]] = set()
    try:
        while True:
            running = {t for t in running if not t.done()}
            try:
                # The database controls admission across processes. Read the live
                # policy in claim and before each call, including follow-ups.
                while len(running) < (limits.parallel if limits else 32):
                    work = await asyncio.to_thread(claim, factory, limits)
                    if not work:
                        break
                    running.add(asyncio.create_task(_run(factory, limits, work)))
            except Exception as exc:
                log.error("Authoring queue unavailable (%s)", type(exc).__name__)
            if running:
                await asyncio.wait(running, timeout=0.6, return_when=asyncio.FIRST_COMPLETED)
            else:
                await asyncio.sleep(0.8)
    finally:
        for task in running:
            task.cancel()
        if running:
            await asyncio.gather(*running, return_exceptions=True)
