"""Stage formal submissions and expose their public grading evidence."""

import re
from collections.abc import Sequence
from typing import Any
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.case_contracts import is_v2
from app.case_receipts import grade_cases
from app.code_compare import comparison_complete, comparison_example, comparison_matches_example
from app.code_input import input_example
from app.code_order import order_example
from app.auth import as_utc
from app.integration_models import SubmissionPayload
from app.models import Activity, Question, QuestionSecret, Submission, User, uid
from app.question_domain import grading_receipt
from app.question_types import answer_value, boolean_key, grade_answer, question_type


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
    if question_type(question.kind).execution == "python":
        return ""
    raw = answer_value(secret.answer)
    if question.kind == "code_input":
        return input_example(raw)
    if question.kind == "code_compare":
        return comparison_example(raw, attempt)
    if question.kind == "code_order":
        return order_example(question, raw)
    if question.kind == "boolean":
        raw = boolean_key(raw)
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


def public_feedback(question_id: str, feedback: dict[str, Any] | None) -> dict[str, Any] | None:
    """Separate legacy workshop signatures when reading an immutable receipt."""
    if not feedback or "author_nickname" in feedback or not question_id.startswith("student-"):
        return feedback
    explanation = feedback.get("explanation")
    if isinstance(explanation, str):
        text, marker, name = explanation.rpartition(" · 出题人 ")
        if marker and re.fullmatch(r"松友[0-9a-f]{5}", name):
            return {**feedback, "explanation": text, "author_nickname": name}
    return feedback


def public_submission(row: Submission, *, extra_feedback: dict[str, Any] | None = None) -> dict[str, Any]:
    feedback = {**(row.feedback or {}), **extra_feedback} if extra_feedback else row.feedback
    return {
        "id": row.id,
        "activity_id": row.activity_id,
        "question_id": row.question_id,
        "question_revision": row.question_revision,
        "grading": grading_receipt(row.question_id, row.question_revision, row.status),
        "round_id": row.round_id,
        "round_item_id": row.round_item_id,
        "practice_mode": row.practice_mode,
        "mode": row.mode,
        "status": row.status,
        "feedback": public_feedback(row.question_id, feedback),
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
    multiple = question.kind in ("code_compare", "code_order", "code_input") and is_v2(question.structure)
    if multiple:
        if activity.kind != "practice" or mode != "submit" or code is not None:
            raise HTTPException(422, "多用例题仅可在练习中提交运行结果")
    elif question.kind == "code_compare":
        if activity.kind != "practice" or mode != "submit" or code or not comparison_complete(question, answer, None):
            raise HTTPException(422, "代码辨析题仅支持在练习中运行对比并提交")
        if not isinstance(answer, dict) or not comparison_matches_example(answer, answer_value(secret.answer)):
            raise HTTPException(422, "运行结果与题目示例不符，请刷新或联系教师")
    row = Submission(
        id=uid(),
        user_id=user.id,
        classroom_id=classroom_id,
        activity_id=activity.id,
        question_id=question.id,
        question_revision=question.definition_revision,
        idempotency_key=key,
        mode=mode,
        answer=answer,
        code=code,
    )
    is_python = False
    cases: list[dict[str, Any]] = []
    public_count = 0
    if question_type(question.kind).execution == "python":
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
        if multiple:
            if not isinstance(secret.answer, dict):
                raise HTTPException(503, "多用例题缺少参考答案")
            accepted, details = grade_cases(question, answer, secret.answer)
        else:
            accepted, details = grade_answer(answer, secret.answer, question.kind), {}
        row.status = "accepted" if accepted else "wrong_answer"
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
        row.feedback = {**feedback, **details}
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
