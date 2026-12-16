"""Student-facing projections and serialized, idempotent grading."""

from collections.abc import Sequence

from fastapi import HTTPException
from sqlalchemy import case, func, select, tuple_, update

from sqlalchemy.orm import Session

from app.auth import as_utc
from app.models import Material, MaterialChapter, Question, QuestionSecret, User
from app.question_types import grade_answer, question_type

from . import contracts as c
from .models import MaterialExerciseAttempt as Attempt, MaterialInsertedPage
from .service import Catalog


def student_catalog(db: Session, user: User, classroom_id: int, material_id: int, chapter_id: int) -> Catalog:
    from app.course_content.access import authorize_chapter, authorized_material_chapters
    room = authorize_chapter(db, user, classroom_id, chapter_id)
    material = db.get(Material, material_id)
    if material is None or db.get(MaterialChapter, (material_id, chapter_id)) is None:
        raise HTTPException(404, "当前章节未关联该资料")
    authorized_material_chapters(db, user, classroom_id, material, classroom=room, allowed_chapters={chapter_id})
    if material.kind not in {"pdf", "presentation"}:
        raise HTTPException(422, "仅课件支持随堂练习")
    if material.status != "ready":
        raise HTTPException(409, "当前资料不可用")
    return Catalog(db, material, user)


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


def student_pages(cat: Catalog, user: User, classroom_id: int, chapter_id: int, pages: Sequence[MaterialInsertedPage]) -> list[c.StudentPage]:
    if not pages:
        return []
    eligible = cat.questions(qid for p in pages for qid in p.config.get("question_ids", []))
    if not eligible:
        return []
    page_ids = [p.id for p in pages]
    agg_rows = list(
        cat.db.execute(
            select(
                Attempt.inserted_page_id,
                Attempt.question_id,
                func.count(Attempt.id).label("attempt_count"),
                func.max(case((Attempt.is_correct.is_(True), 1), else_=0)).label("ever_correct"),
                func.max(case((Attempt.is_correct.is_(False), 1), else_=0)).label("had_wrong"),
                func.min(Attempt.attempt_no).label("min_no"),
                func.max(Attempt.attempt_no).label("max_no"),
                func.max(
                    case(
                        (Attempt.is_first_attempt.is_(True), case((Attempt.is_correct.is_(True), 1), else_=0)),
                        else_=None,
                    )
                ).label("first_by_flag"),
                func.max(
                    case(
                        (Attempt.attempt_no == 1, case((Attempt.is_correct.is_(True), 1), else_=0)),
                        else_=None,
                    )
                ).label("first_correct_at_1"),
            )
            .where(
                Attempt.user_id == user.id,
                Attempt.classroom_id == classroom_id,
                Attempt.chapter_id == chapter_id,
                Attempt.material_id == cat.material.id,
                Attempt.inserted_page_id.in_(page_ids),
                Attempt.question_id.in_(list(eligible)),
            )
            .group_by(Attempt.inserted_page_id, Attempt.question_id)
        ).all()
    )
    stats_by_key: dict[tuple[int, str], tuple[int, bool, bool, int, int, bool | None]] = {}
    fallback_first_keys: list[tuple[int, str, int]] = []
    latest_keys: list[tuple[int, str, int]] = []
    for pid, qid, count, ever_ok, had_bad, min_no, max_no, first_by_flag, first_at_1 in agg_rows:
        if pid is None:
            continue
        raw_first = first_by_flag if first_by_flag is not None else first_at_1
        first_val = None if raw_first is None else bool(raw_first)
        stats_by_key[(pid, qid)] = (int(count), bool(ever_ok), bool(had_bad), int(min_no), int(max_no), first_val)
        latest_keys.append((pid, qid, int(max_no)))
        if first_val is None:
            fallback_first_keys.append((pid, qid, int(min_no)))

    tuple_chunk = 250
    for start in range(0, len(fallback_first_keys), tuple_chunk):
        f_chunk = fallback_first_keys[start : start + tuple_chunk]
        for pid, qid, is_ok in cat.db.execute(
            select(Attempt.inserted_page_id, Attempt.question_id, Attempt.is_correct)
            .where(
                Attempt.user_id == user.id,
                Attempt.classroom_id == classroom_id,
                Attempt.chapter_id == chapter_id,
                Attempt.material_id == cat.material.id,
                tuple_(Attempt.inserted_page_id, Attempt.question_id, Attempt.attempt_no).in_(f_chunk),
            )
            .order_by(Attempt.created_at.desc(), Attempt.id.desc())
        ):
            if pid is not None and (pid, qid) in stats_by_key:
                cnt, ev_ok, hd_bad, mn, mx, cur = stats_by_key[(pid, qid)]
                if cur is None:
                    stats_by_key[(pid, qid)] = (cnt, ev_ok, hd_bad, mn, mx, bool(is_ok))

    latest_by_key: dict[tuple[int, str], Attempt] = {}
    for start in range(0, len(latest_keys), tuple_chunk):
        l_chunk = latest_keys[start : start + tuple_chunk]
        for att in cat.db.scalars(
            select(Attempt)
            .where(
                Attempt.user_id == user.id,
                Attempt.classroom_id == classroom_id,
                Attempt.chapter_id == chapter_id,
                Attempt.material_id == cat.material.id,
                tuple_(Attempt.inserted_page_id, Attempt.question_id, Attempt.attempt_no).in_(l_chunk),
            )
            .order_by(Attempt.created_at, Attempt.id)
        ):
            if att.inserted_page_id is not None:
                latest_by_key[(att.inserted_page_id, att.question_id)] = att

    items = []
    for page in pages:
        questions = []
        for qid in page.config.get("question_ids", []):
            if qid not in eligible:
                continue
            stat = stats_by_key.get((page.id, qid))
            latest = latest_by_key.get((page.id, qid))
            questions.append(
                c.StudentQuestion(
                    **cat.public_question(eligible[qid]).model_dump(),
                    attempt_count=stat[0] if stat else 0,
                    latest_attempt=c.AttemptView.model_validate(latest) if latest is not None else None,
                    ever_correct=stat[1] if stat else False,
                    first_attempt_correct=stat[5] if stat else None,
                    had_wrong_attempt=stat[2] if stat else False,
                )
            )
        if questions:
            items.append(c.StudentPage(**cat.info(page).model_dump(), questions=questions, progress=progress(questions)))
    return items


def _single_page_progress(
    cat: Catalog,
    user_id: int,
    classroom_id: int,
    chapter_id: int,
    page: MaterialInsertedPage,
    current_qid: str | None = None,
    current_correct: bool = False,
) -> c.Progress:
    raw_qids = list(page.config.get("question_ids", []))
    other_candidates = [qid for qid in raw_qids if qid != current_qid]
    eligible_others = set(cat.questions(other_candidates)) if other_candidates else set()
    page_qids = [qid for qid in raw_qids if qid == current_qid or qid in eligible_others]
    latest_correct_by_qid: dict[str, bool] = {current_qid: current_correct} if current_qid is not None else {}
    if eligible_others:
        max_sub = (
            select(Attempt.question_id, func.max(Attempt.attempt_no).label("max_no"))
            .where(
                Attempt.user_id == user_id,
                Attempt.classroom_id == classroom_id,
                Attempt.chapter_id == chapter_id,
                Attempt.material_id == cat.material.id,
                Attempt.inserted_page_id == page.id,
                Attempt.question_id.in_(list(eligible_others)),
            )
            .group_by(Attempt.question_id)
            .subquery()
        )
        for qid, is_ok in cat.db.execute(
            select(Attempt.question_id, Attempt.is_correct)
            .join(
                max_sub,
                (Attempt.question_id == max_sub.c.question_id) & (Attempt.attempt_no == max_sub.c.max_no),
            )
            .where(
                Attempt.user_id == user_id,
                Attempt.classroom_id == classroom_id,
                Attempt.chapter_id == chapter_id,
                Attempt.material_id == cat.material.id,
                Attempt.inserted_page_id == page.id,
            )
            .order_by(Attempt.created_at, Attempt.id)
        ):
            latest_correct_by_qid[qid] = bool(is_ok)
    total = len(page_qids)
    answered = sum(1 for qid in page_qids if qid in latest_correct_by_qid)
    correct = sum(1 for qid in page_qids if latest_correct_by_qid.get(qid) is True)
    return c.Progress(
        total_questions=total,
        answered_questions=answered,
        correct_questions=correct,
        completed=bool(total) and answered == total,
        all_correct=bool(total) and correct == total,
        has_wrong=answered > correct,
    )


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


def reading_progress(cat: Catalog, user: User, body: c.Submit, *, record_progress: bool) -> dict:
    from app.chapter_tasks.stars import refresh_reading
    from app.models import Classroom, MaterialParticipation

    link = cat.db.get(MaterialChapter, (cat.material.id, body.chapter_id))
    participation = cat.db.get(MaterialParticipation, (user.id, body.classroom_id, body.chapter_id, cat.material.id))
    reading = refresh_reading(cat.db, user, cat.db.get(Classroom, body.classroom_id), link, cat.material,
                              participation.evidence if participation else {}, record_progress=record_progress)
    return {
        "reading_stars": reading["stars"], "chapter_stars_earned": reading["chapter_stars_earned"],
        "boss_unlocked": reading["boss_unlocked"], "reading_next_star_hint": reading["next_star_hint"],
        **{k: reading[k] for k in ("inline_exercise_total", "inline_exercise_answered", "inline_exercise_correct")},
    }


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
        if prior.chapter_id != body.chapter_id:
            raise HTTPException(409, "此幂等标识属于其他章节")
        # Receipts written before answer echoing still have the original answer on the attempt row.
        saved = (prior.receipt or {}).get("attempt", {})
        if (prior.material_id, saved.get("inserted_page_id", prior.inserted_page_id), prior.question_id, prior.answer) != (
            cat.material.id,
            page_id,
            body.question_id,
            body.answer,
        ):
            raise HTTPException(409, "此幂等标识已用于其他作答")
        page = cat.page(page_id) if prior.inserted_page_id is not None else None
        if page is not None:
            check_anchor(cat, page)
        attempt = {key: getattr(prior, key) for key in c.AttemptView.model_fields if key != "status"}
        attempt.update({"created_at": as_utc(prior.created_at), "status": "accepted" if prior.is_correct else "wrong_answer", **saved})
        receipt = {**(prior.receipt or {}), "attempt": attempt}
        if c.SubmitResult.model_fields.keys() - receipt.keys():
            if "page_progress" not in receipt:
                if page is None:
                    raise HTTPException(409, "历史作答缺少插页进度，无法恢复回执")
                receipt["page_progress"] = _single_page_progress(cat, user.id, body.classroom_id, body.chapter_id, page)
            if "review_page_no" not in receipt:
                question = cat.db.get(Question, prior.question_id)
                review = cat.question_page_no(question) if question is not None else None
                receipt["review_page_no"] = review if review is not None else (page.review_page_no if page else None)
            receipt.setdefault("knowledge_point_id", prior.knowledge_point_id)
            if "knowledge_point_title" not in receipt:
                point = cat.points.get(prior.knowledge_point_id) if prior.knowledge_point_id is not None else None
                receipt["knowledge_point_title"] = point.title if point else None
            receipt.update(reading_progress(cat, user, body, record_progress=False))
            result = c.SubmitResult.model_validate(receipt)
            prior.receipt = result.model_dump(mode="json")
            db.commit()
            return result
        return c.SubmitResult.model_validate(receipt)
    page, q = bound_question(cat, page_id, body.question_id)
    if not question_type(q.kind).complete(q, body.answer, None):
        raise HTTPException(422, "请完整填写本题作答")
    secret = db.get(QuestionSecret, q.id)
    if secret is None:
        raise HTTPException(422, "本题缺少判题依据")
    correct = grade_answer(body.answer, secret.answer, q.kind)
    feedback = {"status": "accepted" if correct else "wrong_answer", "detail": "回答正确" if correct else "可以回顾课件后再试一次"}
    if correct and (explanation := q.source.get("explanation")):
        feedback["explanation"] = str(explanation)
    previous = db.scalar(
        by_actor.where(Attempt.chapter_id == body.chapter_id, Attempt.inserted_page_id == page.id, Attempt.question_id == q.id)
        .order_by(Attempt.attempt_no.desc())
        .with_only_columns(Attempt.attempt_no)
        .limit(1)
    )
    number = (previous or 0) + 1
    new_attempt = Attempt(
        user_id=user.id,
        classroom_id=body.classroom_id,
        chapter_id=body.chapter_id,
        material_id=cat.material.id,
        inserted_page_id=page.id,
        after_page_no=page.after_page_no,
        knowledge_point_id=page.knowledge_point_id,
        question_id=q.id,
        question_revision=q.definition_revision,
        idempotency_key=body.idempotency_key,
        attempt_no=number,
        is_first_attempt=number == 1,
        answer=body.answer,
        is_correct=correct,
        feedback=feedback,
    )
    db.add(new_attempt)
    db.flush()
    page_prog = _single_page_progress(cat, user.id, body.classroom_id, body.chapter_id, page, q.id, correct)
    kp = cat.points.get(page.knowledge_point_id) if page.knowledge_point_id is not None else None
    q_review = cat.question_page_no(q)
    result = c.SubmitResult(
        **reading_progress(cat, user, body, record_progress=True),
        attempt=c.AttemptView.model_validate(new_attempt),
        review_page_no=q_review if q_review is not None else page.review_page_no,
        knowledge_point_id=page.knowledge_point_id,
        knowledge_point_title=kp.title if kp is not None else None,
        page_progress=page_prog,
    )
    new_attempt.receipt = result.model_dump(mode="json")
    db.commit()
    return result
