"""Student-facing projections and serialized, idempotent grading."""

from collections import defaultdict
from collections.abc import Sequence

from fastapi import HTTPException
from sqlalchemy import select, update

from app.models import Question, QuestionSecret, User
from app.question_types import grade_answer, question_type

from . import contracts as c
from .models import MaterialExerciseAttempt as Attempt, MaterialInsertedPage
from .service import Catalog


def progress(questions: list[c.StudentQuestion]) -> c.Progress:
    answered = [q for q in questions if q.latest_attempt is not None]
    correct = sum(bool(q.latest_attempt and q.latest_attempt.is_correct) for q in answered)
    return c.Progress(
        total_questions=len(questions),
        answered_questions=len(answered),
        correct_questions=correct,
        completed=bool(questions) and len(answered) == len(questions),
        all_correct=bool(questions) and correct == len(questions),
        has_wrong=len(answered) > correct,
    )


def student_pages(cat: Catalog, user: User, classroom_id: int, pages: Sequence[MaterialInsertedPage]) -> list[c.StudentPage]:
    eligible = cat.questions(qid for p in pages for qid in p.config.get("question_ids", []))
    history: dict[tuple[int, str], list[Attempt]] = defaultdict(list)
    for attempt in cat.db.scalars(
        select(Attempt)
        .where(
            Attempt.user_id == user.id,
            Attempt.classroom_id == classroom_id,
            Attempt.material_id == cat.material.id,
            Attempt.inserted_page_id.in_([p.id for p in pages]),
        )
        .order_by(Attempt.attempt_no)
    ):
        if attempt.inserted_page_id is not None:
            history[attempt.inserted_page_id, attempt.question_id].append(attempt)
    items = []
    for page in pages:
        questions = []
        for qid in page.config.get("question_ids", []):
            if qid not in eligible:
                continue
            attempts = history[page.id, qid]
            questions.append(
                c.StudentQuestion(
                    **cat.public_question(eligible[qid]).model_dump(),
                    attempt_count=len(attempts),
                    latest_attempt=c.AttemptView.model_validate(attempts[-1]) if attempts else None,
                    ever_correct=any(a.is_correct for a in attempts),
                    first_attempt_correct=attempts[0].is_correct if attempts else None,
                    had_wrong_attempt=any(not a.is_correct for a in attempts),
                )
            )
        if questions:
            items.append(c.StudentPage(**cat.info(page).model_dump(), questions=questions, progress=progress(questions)))
    return items


def check_anchor(cat: Catalog, page: MaterialInsertedPage) -> None:
    if page.after_page_no not in cat.numbers:
        raise HTTPException(409, "随堂练习所在页已超出当前课件页码范围")


def bound_question(cat: Catalog, page_id: int, qid: str) -> tuple[MaterialInsertedPage, Question]:
    page = cat.page(page_id)
    check_anchor(cat, page)
    if page.block_type != "exercise" or qid not in page.config.get("question_ids", []):
        raise HTTPException(422, "题目不属于当前练习页")
    q = cat.questions([qid]).get(qid)
    if q is None:
        raise HTTPException(422, "本题已不可用")
    return page, q


def submit(cat: Catalog, user: User, page_id: int, body: c.Submit) -> c.SubmitResult:
    db = cat.db
    if user.role != "student":
        raise HTTPException(403, "只有学生可以提交随堂作答")
    if db.get_bind().dialect.name == "sqlite":
        # SQLite ignores FOR UPDATE. Acquire a writer reservation before inspecting attempts.
        db.execute(update(User).where(User.id == user.id).values(name=User.name))
    else:
        db.execute(select(User.id).where(User.id == user.id).with_for_update())
    by_actor = select(Attempt).where(Attempt.user_id == user.id, Attempt.classroom_id == body.classroom_id)
    prior = db.scalar(by_actor.where(Attempt.idempotency_key == body.idempotency_key))
    if prior is not None:
        # Receipts written before answer echoing still have the original answer on the attempt row.
        result = c.SubmitResult.model_validate({**prior.receipt, "attempt": {**prior.receipt["attempt"], "answer": prior.answer}})
        if (prior.material_id, result.attempt.inserted_page_id, prior.question_id, prior.answer) != (
            cat.material.id,
            page_id,
            body.question_id,
            body.answer,
        ):
            raise HTTPException(409, "此幂等标识已用于其他作答")
        if prior.inserted_page_id is not None:
            check_anchor(cat, cat.page(page_id))
        return result
    page, q = bound_question(cat, page_id, body.question_id)
    if not question_type(q.kind).complete(q, body.answer, None):
        raise HTTPException(422, "请完整填写本题作答")
    secret = db.get(QuestionSecret, q.id)
    if secret is None:
        raise HTTPException(422, "本题缺少判题依据")
    correct = grade_answer(body.answer, secret.answer, q.kind)
    feedback = {"status": "accepted" if correct else "wrong_answer", "detail": "回答正确" if correct else "可以回顾课件后再试一次"}
    if explanation := q.source.get("explanation"):
        feedback["explanation"] = str(explanation)
    previous = db.scalar(
        by_actor.where(Attempt.inserted_page_id == page.id, Attempt.question_id == q.id)
        .order_by(Attempt.attempt_no.desc())
        .with_only_columns(Attempt.attempt_no)
        .limit(1)
    )
    number = (previous or 0) + 1
    attempt = Attempt(
        user_id=user.id,
        classroom_id=body.classroom_id,
        material_id=cat.material.id,
        inserted_page_id=page.id,
        after_page_no=page.after_page_no,
        knowledge_point_id=page.knowledge_point_id,
        question_id=q.id,
        idempotency_key=body.idempotency_key,
        attempt_no=number,
        is_first_attempt=number == 1,
        answer=body.answer,
        is_correct=correct,
        feedback=feedback,
    )
    db.add(attempt)
    db.flush()
    view = student_pages(cat, user, body.classroom_id, [page])[0]
    q_review = cat.question_page_no(q)
    result = c.SubmitResult(
        attempt=c.AttemptView.model_validate(attempt),
        review_page_no=q_review if q_review is not None else page.review_page_no,
        knowledge_point_id=page.knowledge_point_id,
        knowledge_point_title=view.knowledge_point_title,
        page_progress=view.progress,
    )
    attempt.receipt = result.model_dump(mode="json")
    db.commit()
    return result
