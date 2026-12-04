"""Practice endpoints and the durable, bounded go-judge queue."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Collection, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
import logging
import threading
import time
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, HTTPException
import httpx
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from .auth import as_utc, current_user
from .db import SessionLocal, get_db
from .integration_models import JudgeService, SubmissionDiagnostic, SubmissionPayload
from .judge import JudgeNotDispatched, JudgeSubmissionUnknown, JudgeUnavailable
from .judge_management import probe_service, save_health
from .go_judge import GoJudgeAdapter, create_judge_http_client
from .models import Activity, Classroom, Question, QuestionSecret, Submission, User, now, uid
from .browser_practice import BrowserCase, stage_browser_submission
from .practice_sessions import lock_learner, record_attempt, require_attempt
from .question_types import answer_value, grade_answer, question_type
from .interactive_practice import interactive_feedback, same_json, validate_receipt

router = APIRouter(tags=["practice"])
JUDGE_CONCURRENCY = 4
JUDGE_IDLE_MIN_SECONDS = 0.05
JUDGE_IDLE_MAX_SECONDS = 0.8
JUDGE_SLOT_REFILL_TIMEOUT = 0.25
JUDGE_HEALTH_INTERVAL_SECONDS = 5.0

_worker_http_client: ContextVar[httpx.AsyncClient | None] = ContextVar("_worker_http_client", default=None)
_worker_probe_hooks: ContextVar[tuple[Callable[[], Awaitable[bool]], Callable[[], float]] | None] = ContextVar(
    "_worker_probe_hooks",
    default=None,
)
_judge_wakeup_lock = threading.Lock()
_judge_wakeup_target: tuple[asyncio.AbstractEventLoop, asyncio.Event] | None = None
_judge_wakeup_pending = False
_static_pool_lock = threading.Lock()


@contextmanager
def _judge_db_session():
    bind = getattr(SessionLocal, "kw", {}).get("bind")
    if bind is not None and isinstance(getattr(bind, "pool", None), StaticPool):
        with _static_pool_lock:
            with SessionLocal() as db:
                yield db
        return
    with SessionLocal() as db:
        yield db


def notify_judge_queue() -> None:
    """Thread-safely signal the in-process judge worker that prepared items arrived."""
    global _judge_wakeup_pending
    with _judge_wakeup_lock:
        _judge_wakeup_pending = True
        target = _judge_wakeup_target
    if target is not None:
        loop, event = target
        if not loop.is_closed():
            try:
                loop.call_soon_threadsafe(event.set)
            except RuntimeError:
                pass


def _register_wakeup(loop: asyncio.AbstractEventLoop, event: asyncio.Event) -> None:
    global _judge_wakeup_target
    with _judge_wakeup_lock:
        _judge_wakeup_target = (loop, event)
        if _judge_wakeup_pending:
            event.set()


def _unregister_wakeup(event: asyncio.Event) -> None:
    global _judge_wakeup_target
    with _judge_wakeup_lock:
        if _judge_wakeup_target is not None and _judge_wakeup_target[1] is event:
            _judge_wakeup_target = None


def _consume_wakeup_flag() -> bool:
    global _judge_wakeup_pending
    with _judge_wakeup_lock:
        was_pending = _judge_wakeup_pending
        _judge_wakeup_pending = False
        if _judge_wakeup_target is not None:
            try:
                if asyncio.get_running_loop() is _judge_wakeup_target[0]:
                    _judge_wakeup_target[1].clear()
            except RuntimeError:
                pass
        return was_pending


def _has_pending_wakeup() -> bool:
    with _judge_wakeup_lock:
        return _judge_wakeup_pending


def _current_loop_wake_event() -> asyncio.Event | None:
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        return None
    with _judge_wakeup_lock:
        if _judge_wakeup_target is not None and _judge_wakeup_target[0] is current_loop:
            return _judge_wakeup_target[1]
    return None


class SubmissionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    activity_id: str = Field(max_length=100)
    question_id: str = Field(max_length=100)
    idempotency_key: str = Field(min_length=8, max_length=100)
    mode: Literal["submit"] = "submit"
    answer: dict | list | str | bool | None = None
    code: str | None = Field(default=None, max_length=20000)
    browser_cases: list[BrowserCase] | None = Field(default=None, min_length=1, max_length=20)


def question_explanation(question) -> str:
    """Return student-facing explanation stored in question.source, if any."""
    source = getattr(question, "source", None)
    if not isinstance(source, dict):
        return ""
    return str(source.get("explanation") or "").strip()


def format_objective_answer(question, secret) -> str:
    """Format an objective question's reference answer for locked post-hand-in review."""
    if not question or not secret:
        return ""
    if question.kind == "interactive" or question_type(question.kind).execution == "python":
        return ""
    raw = answer_value(secret.answer)
    if question.kind == "boolean":
        if raw is True:
            return "正确"
        if raw is False:
            return "错误"
        return ""
    if question.kind == "multiple_choice" and isinstance(raw, list):
        return "；".join(str(item).strip() for item in raw if str(item).strip())
    if question.kind == "fill":
        if isinstance(raw, list):
            items = [str(item).strip() for item in raw if str(item).strip()]
            return items[0] if items else ""
        return str(raw or "").strip()
    return str(raw or "").strip()


def public_submission(row: Submission, *, extra_feedback: dict | None = None) -> dict:
    feedback = {**(row.feedback or {}), **extra_feedback} if extra_feedback else row.feedback
    return {
        "id": row.id,
        "activity_id": row.activity_id,
        "question_id": row.question_id,
        "mode": row.mode,
        "status": row.status,
        "feedback": feedback,
        "created_at": as_utc(row.created_at).isoformat(),
    }


def stage_submission(
    db: Session,
    user: User,
    classroom_id: int,
    activity: Activity,
    question: Question,
    answer: dict | list | str | bool | None,
    code: str | None,
    key: str,
    mode: str,
    *,
    secrets_by_qid: dict[str, QuestionSecret] | None = None,
    defer_flush: bool = False,
) -> Submission:
    """Stage existing grading evidence inside the caller's atomic transaction."""
    secret = secrets_by_qid.get(question.id) if secrets_by_qid is not None else db.get(QuestionSecret, question.id)
    if not secret:
        raise HTTPException(503, "题目尚未配置评分规则")
    row = Submission(
        id=uid(),
        user_id=user.id,
        classroom_id=classroom_id,
        activity_id=activity.id,
        question_id=question.id,
        idempotency_key=key,
        mode=mode,
        answer=answer,
        code=code,
    )
    is_python = False
    cases: list = []
    public_count = 0
    if question.kind == "interactive":
        if activity.kind != "practice":
            raise HTTPException(409, "交互练习题只能用于练习活动")
        if code:
            raise HTTPException(422, "交互练习题不接收代码提交")
        try:
            validate_receipt(answer)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if secret.answer is None:
            raise HTTPException(503, "交互练习题尚未配置私有目标")
        row.status, detail = interactive_feedback(answer, secret.answer)
        row.feedback = {"source": "interactive_practice", "status": row.status, "detail": detail}
    elif question_type(question.kind).execution == "python":
        if not code or not code.strip():
            raise HTTPException(422, "请填写代码")
        cases = list(question.samples)
        public_count = len(cases)
        cases += list(secret.hidden_cases)
        if not cases or len(cases) > 20:
            raise HTTPException(503, "题目未配置有效且有界的测试用例")
        row.status, row.feedback = "prepared", {"detail": "已保存，等待判题"}
        is_python = True
    else:
        row.status = "accepted" if grade_answer(answer, secret.answer, question.kind) else "wrong_answer"
        wrong_detail = "回答错误" if activity.kind == "assessment" else "请结合课件重新思考"
        feedback = {"detail": "回答正确" if row.status == "accepted" else wrong_detail, "status": row.status}
        if row.status == "accepted" or activity.kind == "assessment":
            explanation = question_explanation(question)
            if explanation:
                feedback["explanation"] = explanation
            if activity.kind == "assessment" and row.status != "accepted":
                correct_text = format_objective_answer(question, secret)
                if correct_text:
                    feedback["correct_answer"] = correct_text
        row.feedback = feedback
    db.add(row)
    if not defer_flush:
        db.flush()
    if is_python:
        db.add(SubmissionPayload(submission=row, submission_id=row.id, cases=cases, public_count=public_count))
        if not defer_flush:
            db.flush()
    return row


def stage_submissions_batch(
    db: Session,
    user: User,
    classroom_id: int,
    activity: Activity,
    items: Sequence[tuple[Question, dict | list | str | bool | None, str | None, str]],
    mode: str = "submit",
    *,
    secrets_by_qid: dict[str, QuestionSecret] | None = None,
) -> list[Submission]:
    """Batch-stage multiple submissions with a single QuestionSecret prefetch and single flush."""
    if not items:
        return []
    if secrets_by_qid is None:
        qids = [question.id for question, _, _, _ in items]
        secrets_by_qid = {
            secret.question_id: secret
            for secret in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(qids)))
        }
    staged = [
        stage_submission(
            db,
            user,
            classroom_id,
            activity,
            question,
            answer,
            code,
            key,
            mode,
            secrets_by_qid=secrets_by_qid,
            defer_flush=True,
        )
        for question, answer, code, key in items
    ]
    db.flush()
    return staged


@router.post("/submissions", status_code=201)
def create_submission(body: SubmissionInput, user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    from app.course_content.access import authorize_activity
    from app.course_content.learning import learning_questions

    activity = authorize_activity(db, user, body.classroom_id, body.activity_id)
    if user.role != "student":
        raise HTTPException(403, "教师预览不能写入学生成绩")
    submitted_answer = [case.model_dump() for case in body.browser_cases] if body.browser_cases is not None else body.answer
    query = select(Submission).where(
        Submission.user_id == user.id, Submission.classroom_id == body.classroom_id, Submission.idempotency_key == body.idempotency_key
    )
    personal = activity.kind == "practice" and activity.content.get("practice_rules")
    if personal:
        lock_learner(db, user.id)
    existing = db.scalar(query)
    if existing:
        if not same_json(existing.answer, submitted_answer) or (existing.activity_id, existing.question_id, existing.mode, existing.code) != (
            body.activity_id,
            body.question_id,
            body.mode,
            body.code,
        ):
            raise HTTPException(409, "幂等键已用于不同提交")
        return public_submission(existing)
    if personal:
        session, question = require_attempt(db, user, body.classroom_id, activity, body.question_id)
        if not question_type(question.kind).complete(question, body.answer, body.code):
            raise HTTPException(422, "请先完成本题再正式提交")
    else:
        classroom = db.get(Classroom, body.classroom_id)
        question = next((item for item in learning_questions(db, activity, classroom.teacher_id) if item.id == body.question_id), None)
        if not question:
            raise HTTPException(404, "题目不属于当前活动")
        db.execute(select(User.id).where(User.id == user.id).with_for_update())
    if activity.kind == "assessment":
        raise HTTPException(409, "测验需要完成所有题目后统一提交试卷")
    try:
        if question_type(question.kind).execution == "python":
            row = stage_browser_submission(db, user, body.classroom_id, activity, question,
                                           body.code, body.idempotency_key, body.browser_cases)
        else:
            if body.browser_cases is not None:
                raise HTTPException(422, "非编程题不接受浏览器评测结果")
            row = stage_submission(db, user, body.classroom_id, activity, question, body.answer, body.code, body.idempotency_key, body.mode)
        if personal:
            record_attempt(db, session, activity, row)
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(query)
        if not existing:
            raise
        if not same_json(existing.answer, submitted_answer) or (existing.activity_id, existing.question_id, existing.mode, existing.code) != (
            body.activity_id,
            body.question_id,
            body.mode,
            body.code,
        ):
            raise HTTPException(409, "幂等键已用于不同提交")
        return public_submission(existing)
    return public_submission(row)


@router.get("/submissions/{submission_id}")
def get_submission(submission_id: str, classroom_id: int, user: Annotated[User, Depends(current_user)], db: Annotated[Session, Depends(get_db)]):
    from app.course_content.access import authorize_activity, authorize_classroom
    from .models import Activity

    row = db.get(Submission, submission_id)
    if not row or row.user_id != user.id or row.classroom_id != classroom_id:
        raise HTTPException(404, "提交不存在")
    authorize_classroom(db, user, classroom_id)
    activity = db.get(Activity, row.activity_id, execution_options={"include_deleted": True})
    if activity is None or activity.deleted_at is None:
        authorize_activity(db, user, classroom_id, row.activity_id)
    return public_submission(row)


def _valid_judge_case(case: object) -> bool:
    if not isinstance(case, dict):
        return False
    if "input" in case and not isinstance(case["input"], str):
        return False
    if "expected_output" in case and not isinstance(case["expected_output"], str):
        return False
    if "output" in case and not isinstance(case["output"], str):
        return False
    return ("expected_output" in case) or ("output" in case)


def _valid_judge_payload(code: object, cases: object, public_count: object) -> bool:
    if not isinstance(code, str) or not code.strip():
        return False
    if not isinstance(public_count, int) or isinstance(public_count, bool):
        return False
    if not isinstance(cases, list) or not 1 <= len(cases) <= 20:
        return False
    if not 0 <= public_count <= len(cases):
        return False
    return all(_valid_judge_case(case) for case in cases)


def _claim_submission(submission_id):
    with _judge_db_session() as db:
        control = db.get(JudgeService, 1, with_for_update=True)
        if control and (control.paused or control.health.get("status", "healthy") != "healthy"):
            db.commit()
            return None
        changed = db.execute(update(Submission).where(Submission.id == submission_id, Submission.status == "prepared").values(status="dispatching"))
        if not changed.rowcount:
            db.commit()
            return None
        diagnostic = db.get(SubmissionDiagnostic, submission_id)
        if diagnostic is None:
            diagnostic = SubmissionDiagnostic(submission_id=submission_id)
            db.add(diagnostic)
        else:
            diagnostic.started_at, diagnostic.finished_at, diagnostic.detail = now(), None, ""
        row = db.get(Submission, submission_id)
        payload = db.get(SubmissionPayload, submission_id)
        if (
            row is None
            or payload is None
            or not _valid_judge_payload(row.code, payload.cases, payload.public_count)
        ):
            detail = "提交载荷缺失或损坏，无法判题；请联系管理员"
            if row is not None:
                row.status = "infrastructure_error"
                row.feedback = {"status": "infrastructure_error", "detail": detail}
            diagnostic.cases = []
            diagnostic.finished_at, diagnostic.detail = now(), detail
            db.commit()
            return None
        claimed = (row.code, [dict(case) for case in payload.cases], payload.public_count)
        db.commit()
        return claimed


def _save_dispatch(submission_id, status, feedback, diagnostics=None):
    with _judge_db_session() as db:
        row = db.get(Submission, submission_id)
        if row is None:
            db.commit()
            return
        saved_feedback = dict(feedback or {})
        if status == "accepted" and "explanation" not in saved_feedback:
            q = db.get(Question, row.question_id)
            explanation = question_explanation(q) if q is not None else ""
            if explanation:
                saved_feedback["explanation"] = explanation
        row.status, row.feedback = status, saved_feedback
        diagnostic = db.get(SubmissionDiagnostic, submission_id)
        if diagnostic:
            diagnostic.cases = diagnostics or []
            diagnostic.finished_at, diagnostic.detail = now(), saved_feedback.get("detail", "")
        db.commit()


async def dispatch_one(
    submission_id: str,
    adapter: GoJudgeAdapter | None = None,
    *,
    client: httpx.AsyncClient | None = None,
):
    claimed = await asyncio.to_thread(_claim_submission, submission_id)
    if claimed is None:
        return False
    code, cases, public_count = claimed
    shared_client = client if client is not None else _worker_http_client.get()
    # Always instantiate a dedicated GoJudgeAdapter per submission so `diagnostics` never cross-contaminate.
    adapter = adapter if adapter is not None else GoJudgeAdapter(client=shared_client)
    try:
        result = await adapter.execute(code, cases, public_count)
        status, feedback = result.status, result.feedback
    except asyncio.CancelledError:
        raise
    except JudgeNotDispatched as exc:
        status, feedback = "prepared", {"detail": str(exc)}
        await asyncio.to_thread(save_health, {"status": "unavailable", "detail": "无法连接评测服务，提交保留在队列中"})
    except JudgeUnavailable as exc:
        status, feedback = "infrastructure_error", {"detail": str(exc)}
    except JudgeSubmissionUnknown as exc:
        status, feedback = "submission_unknown", {"detail": str(exc)}
    except Exception:
        logging.getLogger(__name__).warning("Unexpected error executing submission %s; marking submission_unknown", submission_id)
        status = "submission_unknown"
        feedback = {"detail": "判题执行出现未预期异常，需要管理员对账；不会自动重复提交"}
    await asyncio.to_thread(_save_dispatch, submission_id, status, feedback, getattr(adapter, "diagnostics", []))
    return True


def _pending_ids(limit: int = JUDGE_CONCURRENCY, exclude_ids: Collection[str] = ()) -> list[str]:
    if limit <= 0:
        return []
    with _judge_db_session() as db:
        control = db.get(JudgeService, 1)
        if control and (control.paused or control.health.get("status", "healthy") != "healthy"):
            db.commit()
            return []
        query = select(Submission.id).where(Submission.status == "prepared")
        if exclude_ids:
            query = query.where(Submission.id.not_in(tuple(exclude_ids)))
        prepared = list(db.scalars(query.order_by(Submission.created_at, Submission.id).limit(limit)))
        db.commit()
        return prepared


async def _drain_sliding_queue(http_client: httpx.AsyncClient) -> int:
    in_flight: dict[str, asyncio.Task] = {}
    dispatched = 0
    first_error: Exception | None = None
    hooks = _worker_probe_hooks.get()
    healthy = True
    try:
        while True:
            if hooks is not None and first_error is None:
                refresh_fn, _ = hooks
                healthy = await refresh_fn()
            free_slots = JUDGE_CONCURRENCY - len(in_flight)
            if free_slots > 0 and first_error is None and healthy:
                _consume_wakeup_flag()
                try:
                    candidates = await asyncio.to_thread(_pending_ids, free_slots, tuple(in_flight))
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    first_error = exc
                    candidates = []
                for sid in candidates:
                    if sid not in in_flight:
                        in_flight[sid] = asyncio.create_task(dispatch_one(sid, client=http_client))
                        dispatched += 1
            if not in_flight:
                break
            can_refill = len(in_flight) < JUDGE_CONCURRENCY and first_error is None and healthy
            wake_event = _current_loop_wake_event() if can_refill else None
            wait_set: set[asyncio.Task] = set(in_flight.values())
            wake_task: asyncio.Task | None = None
            if wake_event is not None:
                if _has_pending_wakeup():
                    continue
                wake_task = asyncio.create_task(wake_event.wait())
                wait_set.add(wake_task)
            wait_timeout: float | None = JUDGE_SLOT_REFILL_TIMEOUT if can_refill else None
            if hooks is not None and first_error is None:
                _, until_probe_fn = hooks
                probe_due_in = max(0.0, until_probe_fn())
                if not healthy and probe_due_in <= 0.0:
                    probe_due_in = 0.01
                wait_timeout = probe_due_in if wait_timeout is None else min(wait_timeout, probe_due_in)
            try:
                done, _ = await asyncio.wait(
                    wait_set,
                    timeout=wait_timeout,
                    return_when=asyncio.FIRST_COMPLETED,
                )
            finally:
                if wake_task is not None:
                    if wake_task.done() and wake_event is not None:
                        wake_event.clear()
                    else:
                        wake_task.cancel()
                        await asyncio.gather(wake_task, return_exceptions=True)
            for sid, task in list(in_flight.items()):
                if task in done:
                    in_flight.pop(sid, None)
                    try:
                        task.result()
                    except asyncio.CancelledError:
                        raise
                    except Exception as exc:
                        if first_error is None:
                            first_error = exc
    except asyncio.CancelledError:
        for task in in_flight.values():
            task.cancel()
        if in_flight:
            await asyncio.gather(*in_flight.values(), return_exceptions=True)
        in_flight.clear()
        raise
    finally:
        if in_flight:
            # Drain every in-flight request before recovery after a DB error so
            # recovering dispatching rows cannot race a still-running sandbox request.
            outcomes = await asyncio.gather(*in_flight.values(), return_exceptions=True)
            for outcome in outcomes:
                if isinstance(outcome, Exception) and first_error is None:
                    first_error = outcome
    if first_error is not None:
        raise first_error
    return dispatched


async def reconcile_once(client: httpx.AsyncClient | None = None) -> int:
    shared_client = client if client is not None else _worker_http_client.get()
    if shared_client is None:
        async with create_judge_http_client() as owned_client:
            return await _drain_sliding_queue(owned_client)
    return await _drain_sliding_queue(shared_client)


def _recover_dispatching():
    # Never replay a POST that could have reached an executor before a DB outage/crash.
    with _judge_db_session() as db:
        ids = list(db.scalars(select(Submission.id).where(Submission.status.in_(["dispatching", "queued", "running"]))))
        if ids:
            db.execute(update(SubmissionDiagnostic).where(SubmissionDiagnostic.submission_id.in_(ids))
                       .values(finished_at=now(), detail="服务中断，执行结果不确定；需要管理员对账，不自动重送"))
        db.execute(
            update(Submission)
            .where(Submission.status.in_(["dispatching", "queued", "running"]))
            .values(status="submission_unknown", feedback={"detail": "服务中断时送交状态不确定，需要管理员对账；不会自动重复提交"})
        )
        db.commit()


async def _sleep_with_wakeup(timeout: float, wake_event: asyncio.Event) -> bool:
    if _has_pending_wakeup() or wake_event.is_set():
        _consume_wakeup_flag()
        return True
    sleep_task = asyncio.create_task(asyncio.sleep(timeout))
    wake_task = asyncio.create_task(wake_event.wait())
    try:
        done, _ = await asyncio.wait({sleep_task, wake_task}, return_when=asyncio.FIRST_COMPLETED)
        woke = wake_task in done
        if woke:
            _consume_wakeup_flag()
        for task in done:
            exc = task.exception()
            if exc is not None:
                raise exc
        return woke
    finally:
        for task in (sleep_task, wake_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(sleep_task, wake_task, return_exceptions=True)


async def judge_worker():
    recovered, delay = False, 1
    last_probe, healthy = 0.0, False
    idle_delay = JUDGE_IDLE_MIN_SECONDS
    wake_event = asyncio.Event()
    _register_wakeup(asyncio.get_running_loop(), wake_event)

    async def refresh_health_if_due() -> bool:
        nonlocal healthy, last_probe
        if time.monotonic() - last_probe >= JUDGE_HEALTH_INTERVAL_SECONDS:
            health = await probe_service()
            await asyncio.to_thread(save_health, health, worker=True)
            healthy, last_probe = health["status"] == "healthy", time.monotonic()
        return healthy

    def seconds_until_probe() -> float:
        return max(0.0, JUDGE_HEALTH_INTERVAL_SECONDS - (time.monotonic() - last_probe))

    try:
        async with create_judge_http_client() as http_client:
            client_token = _worker_http_client.set(http_client)
            probe_token = _worker_probe_hooks.set((refresh_health_if_due, seconds_until_probe))
            try:
                while True:
                    try:
                        if not recovered:
                            await asyncio.to_thread(_recover_dispatching)
                            recovered = True
                        await refresh_health_if_due()
                        if healthy:
                            dispatched = await reconcile_once()
                            if dispatched:
                                idle_delay = JUDGE_IDLE_MIN_SECONDS
                                sleep_for = JUDGE_IDLE_MIN_SECONDS
                            else:
                                sleep_for = idle_delay
                                idle_delay = min(idle_delay * 2, JUDGE_IDLE_MAX_SECONDS)
                        else:
                            idle_delay = JUDGE_IDLE_MIN_SECONDS
                            sleep_for = 0.1
                        delay = 1
                    except SQLAlchemyError:
                        # Log no connection string, credentials, source code or hidden tests.
                        logging.getLogger(__name__).warning("Judge worker database unavailable; retrying in %ss", delay)
                        recovered = False
                        last_probe, healthy = 0.0, False
                        idle_delay = JUDGE_IDLE_MIN_SECONDS
                        await asyncio.sleep(delay)
                        delay = min(delay * 2, 30)
                        continue
                    if healthy:
                        if await _sleep_with_wakeup(sleep_for, wake_event):
                            idle_delay = JUDGE_IDLE_MIN_SECONDS
                    else:
                        await asyncio.sleep(sleep_for)
            finally:
                _worker_probe_hooks.reset(probe_token)
                _worker_http_client.reset(client_token)
    finally:
        _unregister_wakeup(wake_event)
