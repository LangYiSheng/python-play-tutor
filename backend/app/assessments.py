"""One authenticated answer sheet per classroom/activity, locked on hand-in."""
from hashlib import sha256
import json
from types import SimpleNamespace
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .assessment_grades import (
    ACCEPTED,
    GRADED_WRONG,
    assessment_answered,
    evaluate_assessment_summary,
    legacy_assessment_locked,
)
from .auth import current_user
from .coding_questions import check_fill_submission_for_question
from .db import get_db
from .models import AssessmentAttempt, Classroom, Question, QuestionSecret, Submission, User, now, uid
from .practice import (
    format_objective_answer,
    notify_judge_queue,
    public_submission,
    question_explanation,
    stage_submissions_batch,
)
from .practice_sessions import lock_learner
from .question_types import question_type

router = APIRouter(tags=["assessments"])
_UNSET = object()
_CHUNK_SIZE = 400


def _chunks(seq, size: int = _CHUNK_SIZE):
    items = list(seq)
    for start in range(0, len(items), size):
        yield items[start : start + size]


def assessment_questions(db, activity, classroom_id=None):
    from app.course_content.learning import learning_questions

    classroom = db.get(Classroom, classroom_id) if classroom_id is not None else None
    return learning_questions(db, activity, classroom.teacher_id if classroom else None)


def _attempt(db, user_id, classroom_id, activity_id):
    return db.scalar(
        select(AssessmentAttempt)
        .where(
            AssessmentAttempt.user_id == user_id,
            AssessmentAttempt.classroom_id == classroom_id,
            AssessmentAttempt.activity_id == activity_id,
        )
        .execution_options(populate_existing=True)
    )


def _latest_legacy(db, user_id, classroom_id, activity_id, question_ids):
    if not question_ids:
        return {}
    qset = set(question_ids)
    latest = {}
    for q_chunk in _chunks(qset):
        for row in db.scalars(
            select(Submission)
            .where(
                Submission.user_id == user_id,
                Submission.classroom_id == classroom_id,
                Submission.activity_id == activity_id,
                Submission.question_id.in_(q_chunk),
                Submission.mode == "submit",
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
            .execution_options(populate_existing=True)
        ):
            if (row.feedback or {}).get("source") == "browser_practice":
                continue
            if row.question_id not in latest:
                latest[row.question_id] = row
                if len(latest) == len(qset):
                    break
    return latest


def _latest_legacy_statuses(db, user_id, classroom_id, activity_id, question_ids) -> dict[str, str]:
    if not question_ids:
        return {}
    qset = set(question_ids)
    latest: dict[str, str] = {}
    fb_source = Submission.feedback["source"].as_string()
    for q_chunk in _chunks(qset):
        for qid, status, source in db.execute(
            select(Submission.question_id, Submission.status, fb_source)
            .where(
                Submission.user_id == user_id,
                Submission.classroom_id == classroom_id,
                Submission.activity_id == activity_id,
                Submission.question_id.in_(q_chunk),
                Submission.mode == "submit",
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ):
            if source == "browser_practice":
                continue
            if qid not in latest:
                latest[qid] = status
                if len(latest) == len(qset):
                    break
    return latest


def _answers_from_rows(rows):
    return {key: {"answer": row.answer, "code": row.code} for key, row in rows.items()}


def _batch_bound_submissions(db: Session, user_id: int, classroom_id: int, activity_id: str, sub_ids_map: dict) -> dict[str, Submission | None]:
    sids = [sid for sid in sub_ids_map.values() if sid]
    if not sids:
        return {key: None for key in sub_ids_map}
    by_qid_sid: dict[tuple[str, str], Submission] = {}
    for s_chunk in _chunks(sids):
        for row in db.scalars(
            select(Submission)
            .where(
                Submission.id.in_(s_chunk),
                Submission.user_id == user_id,
                Submission.classroom_id == classroom_id,
                Submission.activity_id == activity_id,
                Submission.mode == "submit",
            )
            .execution_options(populate_existing=True)
        ):
            if (row.feedback or {}).get("source") == "browser_practice":
                continue
            by_qid_sid[(row.question_id, row.id)] = row
    return {key: by_qid_sid.get((key, sid)) if sid else None for key, sid in sub_ids_map.items()}


def _batch_bound_statuses(db: Session, user_id: int, classroom_id: int, activity_id: str, sub_ids_map: dict) -> dict[str, str | None]:
    sids = [sid for sid in sub_ids_map.values() if sid]
    if not sids:
        return {key: None for key in sub_ids_map}
    by_qid_sid: dict[tuple[str, str], str] = {}
    fb_source = Submission.feedback["source"].as_string()
    for s_chunk in _chunks(sids):
        for sid, qid, status, source in db.execute(
            select(Submission.id, Submission.question_id, Submission.status, fb_source).where(
                Submission.id.in_(s_chunk),
                Submission.user_id == user_id,
                Submission.classroom_id == classroom_id,
                Submission.activity_id == activity_id,
                Submission.mode == "submit",
            )
        ):
            if source == "browser_practice":
                continue
            by_qid_sid[(qid, sid)] = status
    return {key: by_qid_sid.get((key, sid)) if sid else None for key, sid in sub_ids_map.items()}


def assessment_payload(db, user, classroom_id, activity, *, attempt=_UNSET, teacher_id=_UNSET):
    from app.course_content.learning import learning_questions

    if attempt is _UNSET:
        attempt = _attempt(db, user.id, classroom_id, activity.id)
    # A handed-in paper owns its question snapshot and grading evidence forever.
    # Later bank status or activity edits must not recalculate an existing grade.
    ids: list[str] = []
    legacy, rows = False, {}
    if attempt and attempt.state in {"submitted", "legacy"}:
        ids = list(attempt.question_ids)
        rows = _batch_bound_submissions(db, user.id, classroom_id, activity.id, attempt.submission_ids or {})
        locked, answers = True, attempt.answers
        legacy = attempt.state == "legacy"
    else:
        qs = (
            learning_questions(db, activity, teacher_id)
            if teacher_id is not _UNSET
            else assessment_questions(db, activity, classroom_id)
        )
        ids = [question.id for question in qs]
        rows = _latest_legacy(db, user.id, classroom_id, activity.id, ids)
        locked = legacy_assessment_locked(ids, {qid: row.status for qid, row in rows.items() if row is not None})
        legacy = locked
        answers = _answers_from_rows(rows) if locked else (attempt.answers if attempt else _answers_from_rows(rows))
    if not locked:
        summary = evaluate_assessment_summary(ids, {}, locked=False)
        results = []
    else:
        statuses_by_qid = {qid: row.status for qid in ids if (row := rows.get(qid)) is not None}
        summary = evaluate_assessment_summary(ids, statuses_by_qid, locked=True)
        missing_exp_ids: list[str] = []
        wrong_missing_ans_ids: list[str] = []
        for key in ids:
            row = rows.get(key)
            if row is None:
                continue
            fb = row.feedback or {}
            if "explanation" not in fb:
                missing_exp_ids.append(key)
            if row.status in GRADED_WRONG and "correct_answer" not in fb:
                wrong_missing_ans_ids.append(key)
        need_q_ids = list(dict.fromkeys([*missing_exp_ids, *wrong_missing_ans_ids]))
        q_map: dict[str, SimpleNamespace] = {}
        for q_chunk in _chunks(need_q_ids):
            for qid, q_kind, q_source in db.execute(
                select(Question.id, Question.kind, Question.source)
                .where(Question.id.in_(q_chunk))
                .execution_options(include_deleted=True)
            ):
                q_map[qid] = SimpleNamespace(id=qid, kind=q_kind, source=q_source)
        need_secret_ids = [
            qid
            for qid in wrong_missing_ans_ids
            if (q := q_map.get(qid)) is not None
            and q.kind != "interactive"
            and question_type(q.kind).execution != "python"
        ]
        secret_map: dict[str, SimpleNamespace] = {}
        for s_chunk in _chunks(need_secret_ids):
            for qid, sec_answer in db.execute(
                select(QuestionSecret.question_id, QuestionSecret.answer).where(
                    QuestionSecret.question_id.in_(s_chunk)
                )
            ):
                secret_map[qid] = SimpleNamespace(answer=sec_answer)
        results = []
        for key in ids:
            row = rows.get(key)
            if not row:
                continue
            extra: dict[str, str] = {}
            fb = row.feedback or {}
            if row.status == "wrong_answer" and str(fb.get("detail") or "").strip() in {"请结合课件重新思考", "请重新思考"}:
                extra["detail"] = "回答错误"
            q = q_map.get(key)
            if q is not None:
                if "explanation" not in fb:
                    exp = question_explanation(q)
                    if exp:
                        extra["explanation"] = exp
                if row.status in GRADED_WRONG and "correct_answer" not in fb:
                    correct_text = format_objective_answer(q, secret_map.get(key))
                    if correct_text:
                        extra["correct_answer"] = correct_text
            results.append(public_submission(row, extra_feedback=extra or None))
    return {
        "id": attempt.id if attempt else None,
        "status": summary["status"],
        "revision": attempt.revision if attempt else 0,
        "locked": summary["locked"],
        "legacy": legacy,
        "question_ids": ids,
        "answers": [{"question_id": key, **answers[key]} for key in ids if key in answers],
        "results": results,
        "correct_count": summary["correct_count"],
        "total": summary["total"],
        "score": summary["score"],
        "max_score": summary["max_score"],
        "completed": summary["completed"],
        "passed": summary["passed"],
    }


def _status_and_progress(db: Session, user: User, classroom_id: int, activity, *, attempt=_UNSET, teacher_id=_UNSET):
    from app.course_content.learning import learning_questions

    if attempt is _UNSET:
        attempt = _attempt(db, user.id, classroom_id, activity.id)
    if attempt and attempt.state in {"submitted", "legacy"}:
        ids = list(attempt.question_ids)
        statuses_by_qid = _batch_bound_statuses(db, user.id, classroom_id, activity.id, attempt.submission_ids or {})
        summary = evaluate_assessment_summary(ids, statuses_by_qid, locked=True)
        return attempt, ids, statuses_by_qid, summary
    qs = (
        learning_questions(db, activity, teacher_id)
        if teacher_id is not _UNSET
        else assessment_questions(db, activity, classroom_id)
    )
    ids = [question.id for question in qs]
    statuses_by_qid = _latest_legacy_statuses(db, user.id, classroom_id, activity.id, ids)
    locked = legacy_assessment_locked(ids, statuses_by_qid)
    summary = evaluate_assessment_summary(ids, statuses_by_qid, locked=locked)
    return attempt, ids, (statuses_by_qid if locked else {}), summary


def assessment_progress_payload(db: Session, user: User, classroom_id: int, activity, *, attempt=_UNSET, teacher_id=_UNSET) -> dict:
    _, ids, statuses_by_qid, summary = _status_and_progress(
        db, user, classroom_id, activity, attempt=attempt, teacher_id=teacher_id
    )
    accepted_ids = [qid for qid in ids if statuses_by_qid.get(qid) in ACCEPTED] if summary["locked"] else []
    return {
        "page_no": None,
        "visited_pages": [],
        "completed": summary["completed"],
        "accepted_question_ids": accepted_ids,
        "assessment_status": summary["status"],
        "locked": summary["locked"],
        "passed": summary["passed"],
        "correct_count": summary["correct_count"],
        "total": summary["total"],
        "score": summary["score"],
        "max_score": summary["max_score"],
    }


class AnswerInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: str = Field(min_length=1, max_length=100)
    answer: dict | list | StrictStr | StrictBool | None = None
    code: str | None = Field(default=None, max_length=20000)


class DraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    revision: int = Field(strict=True, ge=0)
    answers: list[AnswerInput] = Field(max_length=100)


class HandInInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    idempotency_key: str = Field(min_length=8, max_length=100)
    answers: list[AnswerInput] = Field(max_length=100)


def _authorize_context(db, user, classroom_id, activity_id, *, write=False, narrow_attempt=False):
    from app.course_content.access import authorize_activity_with_attempt

    activity, classroom, attempt = authorize_activity_with_attempt(
        db, user, classroom_id, activity_id, narrow_attempt=narrow_attempt
    )
    if activity.kind != "assessment":
        raise HTTPException(422, "此活动不是测验")
    if write:
        if user.role != "student":
            raise HTTPException(403, "教师预览不能写入学生试卷")
        lock_learner(db, user.id)
        attempt = _attempt(db, user.id, classroom_id, activity_id)
    return activity, classroom, attempt


def _authorize(db, user, classroom_id, activity_id, *, write=False):
    activity, _, _ = _authorize_context(db, user, classroom_id, activity_id, write=write)
    return activity


def _normalize(entries, questions, *, complete=False):
    mapping = {question.id: question for question in questions}
    answers = {}
    for item in entries:
        if item.question_id not in mapping or item.question_id in answers:
            raise HTTPException(422, "试卷题目不匹配或重复")
        question = mapping[item.question_id]
        if item.answer is not None and len(json.dumps(item.answer, ensure_ascii=False)) > 20000:
            raise HTTPException(422, "单题答案过长")
        if complete:
            valid = assessment_answered(question, item.answer, item.code)
            if not valid:
                raise HTTPException(422, "请先完成所有题目再提交试卷")
            fill_error = check_fill_submission_for_question(question, item.code)
            if fill_error:
                raise HTTPException(422, f"题目「{question.title}」未按填空区要求作答：{fill_error}")
        answers[item.question_id] = {"answer": item.answer, "code": item.code}
    if complete and (not mapping or set(answers) != set(mapping)):
        raise HTTPException(422, "请先完成所有题目再提交试卷")
    return answers


def _signature(answers):
    return json.dumps(answers, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


@router.get("/activities/{activity_id}/assessment/status")
def get_assessment_status(
    activity_id: str,
    classroom_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
):
    activity, classroom, attempt = _authorize_context(
        db, user, classroom_id, activity_id, narrow_attempt=True
    )
    attempt, _, _, summary = _status_and_progress(
        db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
    )
    return {
        "id": attempt.id if attempt else None,
        "status": summary["status"],
        "revision": attempt.revision if attempt else 0,
        "locked": summary["locked"],
        "completed": summary["completed"],
        "graded_count": summary["graded_count"],
        "total": summary["total"],
        "status_signature": summary["status_signature"],
    }


@router.get("/activities/{activity_id}/assessment")
def get_assessment(
    activity_id: str,
    classroom_id: int,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
):
    activity, classroom, attempt = _authorize_context(db, user, classroom_id, activity_id)
    payload = assessment_payload(
        db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
    )
    if (
        user.role == "student"
        and (attempt is None or attempt.state == "draft")
        and payload["legacy"]
        and payload["completed"]
    ):
        # Bind an existing complete historical sheet once; never recreate grades.
        # Other progress/world callers keep assessment_payload strictly read-only.
        lock_learner(db, user.id)
        attempt = _attempt(db, user.id, classroom_id, activity_id)
        payload = assessment_payload(
            db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
        )
        if payload["legacy"] and payload["completed"] and (not attempt or attempt.state == "draft"):
            rows = _latest_legacy(db, user.id, classroom_id, activity_id, payload["question_ids"])
            if not attempt:
                attempt = AssessmentAttempt(
                    user_id=user.id, classroom_id=classroom_id, activity_id=activity_id, revision=0
                )
                db.add(attempt)
            attempt.state, attempt.question_ids = "legacy", payload["question_ids"]
            attempt.answers = _answers_from_rows(rows)
            attempt.submission_ids = {key: row.id for key, row in rows.items()}
            attempt.idempotency_key = None
            attempt.revision += 1
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
            attempt = _attempt(db, user.id, classroom_id, activity_id)
            return assessment_payload(
                db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
            )
    return payload


@router.put("/activities/{activity_id}/assessment")
def save_assessment(
    activity_id: str,
    body: DraftInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
):
    from app.course_content.learning import learning_questions

    activity, classroom, attempt = _authorize_context(db, user, body.classroom_id, activity_id, write=True)
    if attempt and attempt.state in {"submitted", "legacy"}:
        raise HTTPException(409, "试卷已提交，不能修改答案")
    questions = learning_questions(db, activity, classroom.teacher_id)
    qids = [question.id for question in questions]
    legacy_statuses = _latest_legacy_statuses(db, user.id, body.classroom_id, activity.id, qids)
    if legacy_assessment_locked(qids, legacy_statuses):
        raise HTTPException(409, "试卷已提交，不能修改答案")
    current_revision = attempt.revision if attempt else 0
    if body.revision != current_revision:
        raise HTTPException(409, "试卷草稿已在其他页面更新，请重新读取")
    answers = _normalize(body.answers, questions)
    if not attempt:
        attempt = AssessmentAttempt(
            id=uid(), user_id=user.id, classroom_id=body.classroom_id, activity_id=activity_id, revision=0
        )
        db.add(attempt)
    attempt.question_ids, attempt.answers = qids, answers
    attempt.revision += 1
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "试卷草稿已在其他页面更新，请重新读取") from exc
    return assessment_payload(
        db, user, body.classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
    )


@router.post("/activities/{activity_id}/assessment/submit", status_code=201)
def submit_assessment(
    activity_id: str,
    body: HandInInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
):
    from app.course_content.learning import learning_questions

    activity, classroom, attempt = _authorize_context(db, user, body.classroom_id, activity_id, write=True)
    if attempt and attempt.state in {"submitted", "legacy"}:
        retried = {entry.question_id: {"answer": entry.answer, "code": entry.code} for entry in body.answers}
        if (
            len(retried) == len(body.answers)
            and attempt.idempotency_key == body.idempotency_key
            and _signature(attempt.answers) == _signature(retried)
        ):
            return assessment_payload(
                db, user, body.classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
            )
        raise HTTPException(409, "试卷已提交，不能再次交卷或修改答案")
    questions = learning_questions(db, activity, classroom.teacher_id)
    answers = _normalize(body.answers, questions, complete=True)
    qids = [question.id for question in questions]
    legacy_statuses = _latest_legacy_statuses(db, user.id, body.classroom_id, activity.id, qids)
    if legacy_assessment_locked(qids, legacy_statuses):
        raise HTTPException(409, "此测验已有正式记录，不能重复交卷")
    if not attempt:
        attempt = AssessmentAttempt(
            id=uid(), user_id=user.id, classroom_id=body.classroom_id, activity_id=activity_id, revision=0
        )
        db.add(attempt)
    attempt.state, attempt.answers = "submitted", answers
    attempt.question_ids = qids
    attempt.idempotency_key, attempt.submitted_at = body.idempotency_key, now()
    attempt.revision += 1
    try:
        secrets_by_qid = {}
        for q_chunk in _chunks(qids):
            for secret in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(q_chunk))):
                secrets_by_qid[secret.question_id] = secret
        items = [
            (
                question,
                answers[question.id]["answer"],
                answers[question.id]["code"],
                f"paper:{attempt.id}:{sha256(question.id.encode()).hexdigest()[:32]}",
            )
            for question in questions
        ]
        staged = stage_submissions_batch(
            db,
            user,
            body.classroom_id,
            activity,
            items,
            "submit",
            secrets_by_qid=secrets_by_qid,
        )
        attempt.submission_ids = {row.question_id: row.id for row in staged}
        has_prepared = any(row.status == "prepared" for row in staged)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        attempt = _attempt(db, user.id, body.classroom_id, activity_id)
        if (
            attempt
            and attempt.state == "submitted"
            and attempt.idempotency_key == body.idempotency_key
            and _signature(attempt.answers) == _signature(answers)
        ):
            return assessment_payload(
                db, user, body.classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
            )
        raise HTTPException(409, "试卷已经在另一请求中提交，请重新读取") from exc
    except Exception:
        db.rollback()
        raise
    if has_prepared:
        notify_judge_queue()
    return assessment_payload(
        db, user, body.classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
    )
