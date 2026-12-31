"""Exact star calculations and transaction-local, monotone learner evidence."""

from fractions import Fraction
from datetime import datetime
from app.auth import as_utc
from app.models import ChapterRelease

from sqlalchemy import select

from app.assessment_grades import evaluate_assessment_summary
from app.chapter_tasks.rules import reading_next_star_hint, reading_ratio, reading_task
from app.models import Activity, ActivityQuestion, AssessmentAttempt, Chapter, ChapterProgressState, Material, MaterialChapter, Submission, TaskStarBest, now


def g(num, den):
    if den <= 0 or num < 0 or num > den:
        raise ValueError("invalid star ratio")
    if num == den:
        return 3
    return 2 if 3 * num >= 2 * den else int(3 * num >= den)


def objective_stars(correct: int, total: int) -> int:
    """Use exact fractions, including appended practice questions and repaired gaps."""
    if total <= 0 or not 0 <= correct <= total:
        raise ValueError("invalid objective practice ratio")
    return sum(correct * 10 >= threshold * total for threshold in (3, 6, 8))


def reading_stars(ratio, total, answered, correct):
    if not total:
        return g(ratio.numerator, ratio.denominator)
    if ratio < 1:
        return 0
    if answered < total:
        return 1
    return 3 if correct == total else 2


def coding_score(best):
    ratios = [Fraction(p, t) if t else Fraction(0) for p, t in best.values()]
    accepted = ratios.count(1)
    mean = sum(ratios, Fraction(0)) / len(ratios) if ratios else Fraction(0)
    stars = g(mean.numerator, mean.denominator)
    if len(ratios) > 1 and stars == 1 and not accepted:
        stars = 0
    return stars, {
        "passed_ratio": float(mean),
        "accepted_count": accepted,
        "total_count": len(best),
        "by_question": {qid: {"passed_count": p, "total_count": t, "accepted": bool(t and p == t)} for qid, (p, t) in best.items()},
    }


def coding_progress(db, user_id, classroom_id, activity, questions):
    best = {q.id: (0, len(q.samples)) for q in questions}
    for qid, feedback in db.execute(
        select(Submission.question_id, Submission.feedback).where(
            Submission.user_id == user_id,
            Submission.classroom_id == classroom_id,
            Submission.activity_id == activity.id,
            Submission.mode == "submit",
            Submission.question_id.in_(best),
        )
    ):
        if feedback.get("source") != "browser_practice":
            continue
        p, t = feedback.get("passed_count"), feedback.get("total_count")
        if type(t) is int and type(p) is int and t > 0 and 0 <= p <= t:
            prev, size = best[qid]
            if not size or p * size > prev * t:
                best[qid] = (p, t)
    return coding_score(best)


def save_best(db, user_id, classroom_id, chapter_id, key, kind, stars, accuracy=None, evidence=None):
    row = db.get(TaskStarBest, (user_id, classroom_id, chapter_id, key))
    if stars and (
        row is None or stars > row.best_stars or (stars == row.best_stars and accuracy is not None and accuracy > (row.best_accuracy or 0))
    ):
        previous = row.best_stars if row else 0
        if row is None:
            row = TaskStarBest(user_id=user_id, classroom_id=classroom_id, chapter_id=chapter_id, task_key=key, task_kind=kind)
            db.add(row)
        row.best_stars, row.best_accuracy, row.best_evidence_id = stars, accuracy, evidence
        db.flush()
        if stars > previous:
            from app.market.ledger import award_star_coins
            award_star_coins(db, user_id, classroom_id, chapter_id, key, previous, stars)
    return row.best_stars if row else 0


def chapter_definitions(db, chapter, teacher_id, *, include_drafts=False):
    return course_definitions(db, [chapter.id], chapter.course_instance_id, teacher_id, include_drafts=include_drafts)


def course_definitions(db, chapter_ids, course_id, teacher_id, *, include_drafts=False):
    links = db.execute(
        select(MaterialChapter, Material)
        .join(Material, Material.id == MaterialChapter.material_id)
        .where(
            MaterialChapter.chapter_id.in_(chapter_ids),
            Material.course_instance_id == course_id,
            Material.owner_id.is_(None) | (Material.owner_id == teacher_id),
            Material.deleted_at.is_(None),
            Material.kind.in_(("pdf", "presentation")),
            MaterialChapter.task_role != "reference",
        )
        .order_by(MaterialChapter.order_index, Material.id)
    ).all()
    acts = [
        a
        for a in db.scalars(
            select(Activity).where(
                Activity.chapter_id.in_(chapter_ids),
                Activity.course_instance_id == course_id,
                Activity.owner_id.is_(None) | (Activity.owner_id == teacher_id),
                Activity.deleted_at.is_(None),
                Activity.kind.in_(("practice", "assessment")),
            )
        )
        if include_drafts or a.content.get("published", True)
    ]
    acts.sort(key=lambda a: (a.kind == "assessment", not a.content.get("published", True), a.content.get("order_index", 0), a.id))
    return links, acts


def required_count(db, chapter, teacher_id):
    links, acts = chapter_definitions(db, chapter, teacher_id)
    return sum(link.task_role == "required" for link, _ in links) + sum(a.kind == "practice" and a.content.get("required", True) for a in acts)


def boss_result(db, user_id, classroom_id, activity):
    attempt = db.execute(select(AssessmentAttempt.state, AssessmentAttempt.question_ids, AssessmentAttempt.submission_ids)
                         .filter_by(user_id=user_id, classroom_id=classroom_id, activity_id=activity.id)).first()
    qids = attempt.question_ids if attempt and attempt.question_ids else list(db.scalars(
        select(ActivityQuestion.question_id).filter_by(activity_id=activity.id).order_by(ActivityQuestion.order_index)
    ))
    statuses = (
        dict(
            db.execute(
                select(Submission.question_id, Submission.status).where(
                    Submission.id.in_((attempt.submission_ids or {}).values()),
                    Submission.activity_id == activity.id,
                    Submission.user_id == user_id,
                    Submission.classroom_id == classroom_id,
                )
            ).all()
        )
        if attempt
        else {}
    )
    handed = bool(attempt and attempt.state == "submitted")
    summary = evaluate_assessment_summary(qids, statuses, locked=handed)
    reopened = bool(attempt and attempt.state == "reopened")
    return {**summary, "status": "reopened" if reopened else summary["status"], "handed_in": handed,
            "reopened": reopened, "pending_amendment_count": len(set(qids) - attempt.submission_ids.keys()) if reopened else 0}


def open_chapters(db, room, *, current_time: datetime | None = None):
    scope = (
        Chapter.course_instance_id == room.course_id,
        Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
        Chapter.deleted_at.is_(None),
    )
    if room.status == "preview":
        return list(db.scalars(select(Chapter).where(*scope).order_by(Chapter.order_index)))
    check_time = as_utc(current_time) if current_time is not None else now()
    rows = db.execute(
        select(Chapter, ChapterRelease.opens_at)
        .join(ChapterRelease, ChapterRelease.chapter_id == Chapter.id)
        .where(
            *scope,
            ChapterRelease.classroom_id == room.id,
            ChapterRelease.status == "published",
        )
        .order_by(Chapter.order_index)
    ).all()
    return [chapter for chapter, opens_at in rows if opens_at is None or as_utc(opens_at) <= check_time]


def chapter_metrics(db, user_id, room, chapter):
    links, acts = chapter_definitions(db, chapter, room.teacher_id)
    roles = {f"reading:{chapter.id}:{m.id}": link.task_role for link, m in links}
    roles.update({a.id: "required" if a.content.get("required", True) else "optional" for a in acts if a.kind == "practice"})
    bests = dict(
        db.execute(
            select(TaskStarBest.task_key, TaskStarBest.best_stars).where(
                TaskStarBest.user_id == user_id,
                TaskStarBest.classroom_id == room.id,
                TaskStarBest.chapter_id == chapter.id,
                TaskStarBest.task_key.in_(roles),
            )
        ).all()
    )
    required = list(roles.values()).count("required")
    override = (chapter.content or {}).get("boss_star_threshold")
    threshold = 2 * required if override is None else min(override, 3 * required)
    earned = sum(bests.values())
    bosses = {a.id: boss_result(db, user_id, room.id, a) for a in acts if a.kind == "assessment"}
    cleared = all(b["completed"] for b in bosses.values()) if bosses else earned >= threshold
    state = db.get(ChapterProgressState, (user_id, room.id, chapter.id))
    return (
        {
            "earned_stars": earned,
            "threshold_stars": threshold,
            "required_max_stars": 3 * required,
            "total_max_stars": 3 * len(roles),
            "required_count": required,
            "optional_count": len(roles) - required,
            "boss_unlocked": bool((state and state.boss_unlocked_at) or earned >= threshold),
            "chapter_cleared": bool((state and state.chapter_cleared_at) or cleared),
            "boss_completed": bool(bosses and all(b["completed"] for b in bosses.values())),
        },
        bests,
        bosses,
    )


def chapter_unlock_status(db, user_id, room, chapters):
    unlocked, blockers = [], {}
    blocker = None
    prior_ids = [c.id for c in chapters[:-1]]
    if not prior_ids:
        return [c.id for c in chapters], {}
    # A published Boss without a handed-in paper blocks progression regardless of stars.
    # Resolve this common case and permanent unlocks without loading lesson content.
    submitted = select(AssessmentAttempt.id).where(
        AssessmentAttempt.activity_id == Activity.id, AssessmentAttempt.user_id == user_id,
        AssessmentAttempt.classroom_id == room.id, AssessmentAttempt.state == "submitted",
    ).exists()
    pending_bosses = select(Activity.chapter_id, Activity.content).where(
        Activity.chapter_id.in_(prior_ids), Activity.course_instance_id == room.course_id,
        Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
        Activity.deleted_at.is_(None), Activity.kind == "assessment", ~submitted,
    ).subquery()
    rows = db.execute(
        select(Chapter.id, ChapterProgressState.chapter_cleared_at, pending_bosses.c.content)
        .outerjoin(ChapterProgressState, (ChapterProgressState.chapter_id == Chapter.id)
                   & (ChapterProgressState.user_id == user_id) & (ChapterProgressState.classroom_id == room.id))
        .outerjoin(pending_bosses, pending_bosses.c.chapter_id == Chapter.id)
        .where(Chapter.id.in_(prior_ids))
    )
    cleared, pending = set(), set()
    for cid, cleared_at, boss_content in rows:
        if cleared_at is not None:
            cleared.add(cid)
        if boss_content is not None and boss_content.get("published", True):
            pending.add(cid)
    for i, chapter in enumerate(chapters):
        if blocker is not None:
            blockers[chapter.id] = blocker
            continue
        unlocked.append(chapter.id)
        if i < len(chapters) - 1 and chapter.id not in cleared:
            if chapter.id in pending or not chapter_metrics(db, user_id, room, chapter)[0]["chapter_cleared"]:
                blocker = chapter
    return unlocked, blockers


def sync_chapter_progress_state(db, user_id, room, chapter, *, authorized=False):
    # Call only after authorization for the current chapter; preview/list reads stay side-effect free.
    metrics, _, _ = chapter_metrics(db, user_id, room, chapter)
    if not authorized:
        released = open_chapters(db, room)
        if chapter.id not in chapter_unlock_status(db, user_id, room, released)[0]:
            return metrics
    if metrics["boss_unlocked"] or metrics["chapter_cleared"]:
        state = db.get(ChapterProgressState, (user_id, room.id, chapter.id))
        if state is None:
            state = ChapterProgressState(user_id=user_id, classroom_id=room.id, chapter_id=chapter.id)
            db.add(state)
        if metrics["boss_unlocked"] and not state.boss_unlocked_at:
            state.boss_unlocked_at = now()
        if metrics["chapter_cleared"] and not state.chapter_cleared_at:
            state.chapter_cleared_at = now()
        db.flush()
    return metrics


def reading_quiz_slots(db, course_id, teacher_id, material_tasks):
    """Eligible question slots inside each material's assigned reading range."""
    slots = chapter_reading_quiz_slots(db, course_id, teacher_id, material_tasks)
    return {mid: group for (_, mid), group in slots.items()}


def chapter_reading_quiz_slots(db, course_id, teacher_id, material_tasks, *, inserted_pages=None):
    """Keep ranges separate when a deck is assigned to more than one chapter."""
    from app.material_blocks.models import MaterialInsertedPage
    from app.practice_rules import eligible_questions
    from app.models import Question, QuestionSecret

    page_numbers = {}
    for link, material in material_tasks:
        if material.kind not in {"pdf", "presentation"}:
            continue
        rule = link.rule or {}
        page_numbers.setdefault(material.id, {})[link.chapter_id] = {
            p["page_no"] for p in material.content.get("pages", []) if "page_no" in p
            and (rule.get("scope") != "range" or rule["start_page"] <= p["page_no"] <= rule["end_page"])
        }
    if not page_numbers:
        return {}
    if inserted_pages is None:
        inserted_pages = db.scalars(select(MaterialInsertedPage).filter_by(course_instance_id=course_id, block_type="exercise")
                                     .where(MaterialInsertedPage.material_id.in_(page_numbers)))
    slots = {(cid, mid): set() for mid, chapter_pages in page_numbers.items() for cid in chapter_pages}
    for page in inserted_pages:
        for cid, numbers in page_numbers.get(page.material_id, {}).items():
            if page.after_page_no in numbers:
                slots[cid, page.material_id].update((page.id, qid) for qid in page.config.get("question_ids", []))
    candidates = {qid for group in slots.values() for _, qid in group}
    if not candidates:
        return slots
    eligible = set(db.scalars(
        eligible_questions(course_id, allow_inserted_page_usage=True).with_only_columns(Question.id)
        .join(QuestionSecret, QuestionSecret.question_id == Question.id)
        .where(Question.id.in_(candidates), Question.owner_id.is_(None) | (Question.owner_id == teacher_id),
               Question.kind.in_(("fill", "boolean", "single_choice", "multiple_choice")))
    ))
    return {mid: {(pid, qid) for pid, qid in group if qid in eligible} for mid, group in slots.items()}


def reading_detail(db, user, room, link, material, evidence):
    from app.material_blocks.models import MaterialExerciseAttempt

    task = reading_task(link, material, evidence)
    slots = reading_quiz_slots(db, room.course_id, room.teacher_id, [(link, material)]).get(material.id, set())
    verdicts = {}
    if slots:
        for pid, qid, correct in db.execute(
            select(MaterialExerciseAttempt.inserted_page_id, MaterialExerciseAttempt.question_id, MaterialExerciseAttempt.is_correct)
            .filter_by(chapter_id=link.chapter_id, user_id=user.id, classroom_id=room.id, material_id=material.id)
            .order_by(MaterialExerciseAttempt.attempt_no, MaterialExerciseAttempt.created_at, MaterialExerciseAttempt.id)
        ):
            if (pid, qid) in slots:
                verdicts[pid, qid] = correct
    total, answered, correct = len(slots), len(verdicts), sum(verdicts.values())
    stars = (
        reading_stars(reading_ratio({**task, "seconds": evidence.get("seconds", 0)}), total, answered, correct) if material.status == "ready" else 0
    )
    return {
        **task,
        "stars": stars,
        "max_stars": 3,
        "completed": stars >= 1,
        "inline_exercise_total": total,
        "inline_exercise_answered": answered,
        "inline_exercise_correct": correct,
    }


def refresh_reading(db, user, room, link, material, evidence, *, record_progress=True):
    task = reading_detail(db, user, room, link, material, evidence)
    chapter = db.get(Chapter, link.chapter_id)
    if record_progress:
        stars = save_best(db, user.id, room.id, link.chapter_id, task["id"], "reading", task["stars"])
        metrics = sync_chapter_progress_state(db, user.id, room, chapter)
    else:
        metrics, bests, _ = chapter_metrics(db, user.id, room, chapter)
        stars = max(task["stars"], bests.get(task["id"], 0))
    return {
        **task,
        "stars": stars,
        "completed": stars >= 1,
        "next_star_hint": reading_next_star_hint(task, stars, material.status),
        "chapter_stars_earned": metrics["earned_stars"],
        "boss_unlocked": metrics["boss_unlocked"],
    }
