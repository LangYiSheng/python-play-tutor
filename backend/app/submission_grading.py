"""Stage formal submissions and expose their public grading evidence."""

from collections.abc import Sequence
from typing import Any
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.code_compare import comparison_example
from app.code_order import order_example
from app.auth import as_utc
from app.integration_models import SubmissionPayload
from app.models import Activity, Question, QuestionSecret, Submission, User, uid
from app.interactive_practice import interactive_feedback, validate_receipt
from app.question_types import answer_value, grade_answer, question_type


def question_explanation(question: Any) -> str:
    """Return student-facing explanation stored in question.source, if any."""
    source = getattr(question, "source", None)
    if not isinstance(source, dict):
        return ""
    return str(source.get("explanation") or "").strip()


def format_objective_answer(question: Any, secret: Any, attempt: object = None) -> str:
    """Format an objective question's reference answer for locked post-hand-in review."""
    if not question or not secret:
        return ""
    if question.kind == "interactive" or question_type(question.kind).execution == "python":
        return ""
    raw = answer_value(secret.answer)
    if question.kind == "code_compare":
        return comparison_example(raw, attempt)
    if question.kind == "code_order":
        return order_example(question, raw)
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


def public_submission(row: Submission, *, extra_feedback: dict[str, Any] | None = None) -> dict[str, Any]:
    feedback = {**(row.feedback or {}), **extra_feedback} if extra_feedback else row.feedback
    return {
        "id": row.id,
        "activity_id": row.activity_id,
        "question_id": row.question_id,
        "round_id": row.round_id,
        "round_item_id": row.round_item_id,
        "practice_mode": row.practice_mode,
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
    answer: dict[str, Any] | list[Any] | str | bool | None,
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
    cases: list[dict[str, Any]] = []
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
        if not isinstance(answer, dict):
            raise HTTPException(422, "交互练习回执格式无效")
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
        secrets_by_qid = {secret.question_id: secret for secret in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(qids)))}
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
