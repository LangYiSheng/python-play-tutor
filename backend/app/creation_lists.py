"""Author-only work lists, reward summaries and classroom statistics."""

from fastapi import APIRouter, HTTPException
from sqlalchemy import case, func, select, union_all

from app.classrooms.access import own_classroom
from app.course_content.access import authorize_classroom
from app.creation import (
    Actor, Db, Rating, Review, Teacher, Viewed, Work, alias, empty_draft, latest_reviews, teacher_snapshot,
)
from app.market.models import CurrencyLedger as Coin
from app.models import Membership, Submission, TownPreviewStudent, User, now

router = APIRouter(prefix="/creation")


def bounded(page, count, size):
    return max(1, min(page, (count + size - 1) // size))


def attempts(cid, scope):
    # Match the original rule: first formal submission, falling back to the first trial.
    previews = select(TownPreviewStudent.student_user_id)
    formal = (
        select(Work.id.label("wid"), Submission.user_id.label("learner"),
               (Submission.status == "accepted").label("correct"),
               func.row_number().over(partition_by=(Work.id, Submission.user_id),
                                      order_by=(Submission.created_at, Submission.id)).label("rank"))
        .join(Submission, Submission.question_id == Work.question)
        .where(Work.room == cid, *scope, Submission.classroom_id == cid,
               Submission.mode == "submit", Submission.status.in_(("accepted", "wrong_answer")),
               Submission.user_id.not_in(previews)).subquery()
    )
    trials = (
        select(Viewed.work, Viewed.learner, Viewed.first_correct)
        .join(Work, Work.id == Viewed.work)
        .where(Work.room == cid, *scope, Viewed.first_correct.is_not(None), Viewed.learner.not_in(previews),
               ~select(formal.c.wid).where(formal.c.wid == Viewed.work, formal.c.learner == Viewed.learner,
                                           formal.c.rank == 1).exists())
    )
    answers = union_all(
        select(formal.c.wid, formal.c.learner, formal.c.correct).where(formal.c.rank == 1), trials
    ).subquery()
    return (select(answers.c.wid, func.count().label("reach"),
                   func.count().filter(answers.c.correct).label("correct"))
            .group_by(answers.c.wid).subquery())


def income(cid, uid):
    return (Coin.classroom_id == cid, Coin.user_id == uid,
            Coin.source_type.in_(("recognition", "adoption", "featured")))


def coin_work(db):
    if db.get_bind().dialect.name == "sqlite":
        return func.substr(Coin.source_key, 1, func.instr(Coin.source_key + ":", ":") - 1)
    return func.split_part(Coin.source_key, ":", 1)


def author_stats(db, cid, uid, works):
    ids = [w.id for w in works]
    stats = {w.id: dict(featured=w.featured, likes=0, reasons={}, reward=0, reach=0, accuracy=None) for w in works}
    if not ids:
        return stats
    counts = attempts(cid, [Work.id.in_(ids)])
    for wid, reach, correct in db.execute(select(counts)):
        stats[wid].update(reach=reach, accuracy=round(100 * correct / reach))
    for wid, reason, count, likes in db.execute(
        select(Work.id, Rating.reason, func.count(), func.count().filter(Rating.vote == 1))
        .join(Rating, Rating.question == Work.question)
        .where(Work.id.in_(ids), Rating.room == cid, Rating.preview.is_(False))
        .group_by(Work.id, Rating.reason)
    ):
        stats[wid]["likes"] += likes
        if reason in ("解析清楚", "贴合课件", "题意不清", "答案有误", "难度不合适", "难度合适", "解析难懂"):
            stats[wid]["reasons"][reason] = count
    key = coin_work(db)
    for wid, total in db.execute(select(key, func.sum(Coin.amount)).where(
        *income(cid, uid), key.in_(ids)
    ).group_by(key)):
        stats[wid]["reward"] = total
    return stats


@router.get("/{cid}/works")
def works_page(cid: int, db: Db, user: Actor, category: str = "all", chapter: int | None = None,
               search: str = "", page: int = 1, order: str = "priority", wid: str = ""):
    authorize_classroom(db, user, cid)
    own = [Work.room == cid, Work.author == user.id, Work.state != "deleted",
           Work.expires.is_(None) | (Work.expires > now())]
    if wid:
        own.append(Work.id == wid)
    if chapter:
        own.append(Work.chapter == chapter)
    if search.strip():
        own.append(func.lower(Work.data["title"].as_string()).contains(search.strip().lower(), autoescape=True))
    returned = (Work.state == "draft") & select(Review.id).where(
        Review.work == Work.id, Review.result == "return"
    ).exists()
    state = case((returned, "returned"), else_=Work.state)
    counts = dict(db.execute(select(state, func.count()).where(*own).group_by(state)).all())
    counts["all"] = sum(n for key, n in counts.items() if key not in ("trash", "archived"))
    total = counts.get(category, 0)
    page = bounded(page, total, 12)
    if not wid:
        own.append(Work.state.not_in(("trash", "archived")) if category == "all" else state == category)
    priority = case((returned, 0), ((Work.state == "paused") & (Work.request == ""), 1),
                    (Work.state == "draft", 2), else_=3)
    sort = [] if order == "recent" else [priority]
    rows = list(db.scalars(select(Work).where(*own).order_by(
        *sort, Work.updated.desc().nulls_last(), Work.id
    ).offset((page - 1) * 12).limit(12)))
    ids = [w.id for w in rows]
    stats = author_stats(db, cid, user.id, rows)
    latest = latest_reviews(db, cid, Work.id.in_(ids))
    corrections = latest_reviews(db, cid, Work.id.in_(ids), Review.result == "return")
    pauses = latest_reviews(db, cid, Work.id.in_(ids), Review.result.in_(("auto_pause", "pause", "error")))
    items = []
    for w in rows:
        last, pause = latest.get(w.id), pauses.get(w.id)
        correction = corrections.get(w.id) if w.state == "draft" else None
        reason = ""
        if w.state == "paused":
            reason = "作品已暂停投放，等待教师说明。"
            if pause and pause.result == "auto_pause":
                reason = "已有 3 位同学点踩或报告问题，系统已暂停投放，等待教师复核。"
            elif pause:
                reason = "教师已确认题目有误，暂停投放。" if pause.result == "error" else "教师已暂停投放，等待复核。"
                message = (pause.findings or {}).get("author_message")
                if message:
                    reason += " " + message
            if last and last.result == "respond":
                reason = "教师已回复，作品仍暂停投放。"
        items.append(dict(
            id=w.id, data=w.data, state=w.state, updated=w.updated, published=bool(w.question),
            stats=stats[w.id], version=w.version, request=w.request, author_note=w.author_note,
            expires=w.expires, empty=empty_draft(w), returned=bool(correction),
            note=correction.note if correction else "", pause=reason,
            reply=last.note if last and last.result in ("decline_removal", "approve_removal", "respond", "bank_delete") else "",
        ))
    earned = db.scalar(select(func.sum(Coin.amount)).where(*income(cid, user.id))) or 0
    return dict(items=items, page=page, counts=counts, total=total, earned=earned)


@router.get("/{cid}/ledger")
def ledger(cid: int, db: Db, user: Actor, page: int = 1, search: str = "", kind: str = "",
           wid: str = "", since: str = "", until: str = ""):
    from datetime import date, datetime, time, timedelta, timezone

    authorize_classroom(db, user, cid)
    key = coin_work(db)
    title = Work.data["title"].as_string()
    scope = [*income(cid, user.id), Work.room == cid, Work.author == user.id]
    if kind:
        scope.append(Coin.source_type == kind)
    if search.strip():
        scope.append(func.lower(title).contains(search.strip().lower(), autoescape=True))
    if wid:
        scope.append(Work.id == wid)
    zone = timezone(timedelta(hours=8))
    try:
        if since:
            scope.append(Coin.created_at >= datetime.combine(date.fromisoformat(since), time.min, zone))
        if until:
            scope.append(Coin.created_at < datetime.combine(date.fromisoformat(until) + timedelta(days=1), time.min, zone))
    except (ValueError, OverflowError):
        raise HTTPException(422, "日期格式不正确") from None
    if wid:
        query = select(Coin.source_type.label("kind"), Coin.amount, Coin.created_at.label("time")).join(
            Work, Work.id == key
        ).where(*scope).order_by(Coin.created_at.desc(), Coin.id.desc())
    else:
        query = select(
            Work.id, title.label("title"), func.sum(Coin.amount).label("amount"),
            func.max(Coin.created_at).label("time"),
            *[func.sum(case((Coin.source_type == k, Coin.amount), else_=0)).label(k)
              for k in ("adoption", "recognition", "featured")],
        ).select_from(Coin).join(Work, Work.id == key).where(*scope).group_by(
            Work.id, title
        ).order_by(func.max(Coin.created_at).desc(), Work.id)
    grouped = query.order_by(None).subquery()
    total, amount = db.execute(select(func.count(), func.sum(grouped.c.amount))).one()
    page = bounded(page, total, 10)
    rows = db.execute(query.offset((page - 1) * 10).limit(10)).mappings().all()
    return dict(page=page, total=total, amount=amount or 0, items=rows)


@router.get("/{cid}/statistics")
def statistics(cid: int, db: Db, user: Teacher, page: int = 1, search: str = "", scope: str = "all",
               export: bool = False, student: str = ""):
    own_classroom(db, user, cid)
    submitted = [
        Work.room == cid, Work.state.not_in(("preview", "deleted", "trash")),
        (Work.state != "draft") | select(Review.id).where(Review.work == Work.id, Review.result == "return").exists(),
    ]
    reach = attempts(cid, submitted)
    votes = (
        select(Rating.question, func.count().label("samples"), func.count().filter(Rating.vote == 1).label("likes"),
               func.count().filter(Rating.report).label("reports"))
        .where(Rating.room == cid, Rating.preview.is_(False)).group_by(Rating.question).subquery()
    )
    errors = (select(Review.work).join(Work, Work.id == Review.work)
              .where(Work.room == cid, Review.result == "error").distinct().subquery())
    values = (
        select(Work.id, Work.author, Work.question, Work.featured, votes.c.samples, votes.c.likes,
               votes.c.reports, reach.c.reach, errors.c.work.label("error"))
        .outerjoin(votes, votes.c.question == Work.question)
        .outerjoin(reach, reach.c.wid == Work.id).outerjoin(errors, errors.c.work == Work.id)
        .where(*submitted).subquery()
    )
    metrics = {
        "投稿": func.count(values.c.id), "采纳": func.count(values.c.question),
        "触达": func.sum(values.c.reach), "评价样本": func.sum(values.c.samples),
        "认可": func.sum(values.c.likes), "精选": func.count().filter(values.c.featured),
        "报告": func.sum(values.c.reports), "确认错误": func.count(values.c.error),
    }
    query = (
        select(User.id, User.student_id, *[func.coalesce(col, 0).label(k) for k, col in metrics.items()])
        .join(Membership, Membership.user_id == User.id).outerjoin(values, values.c.author == User.id)
        .where(Membership.classroom_id == cid, User.id.not_in(select(TownPreviewStudent.student_user_id)),
               User.role == "student").group_by(User.id, User.student_id)
    )
    if student:
        uid = db.scalar(select(User.id).join(Membership, Membership.user_id == User.id).where(
            Membership.classroom_id == cid, User.student_id == student, User.role == "student",
            User.id.not_in(select(TownPreviewStudent.student_user_id))))
        if not uid:
            raise HTTPException(404, "学生不在本班")
        rows = db.execute(select(values).where(values.c.author == uid).order_by(values.c.id)
                          .offset(min(1_000_000, max(0, page - 1)) * 10).limit(10)).mappings().all()
        ids = [r["id"] for r in rows]
        corrections = latest_reviews(db, cid, Work.id.in_(ids), Review.result.in_(("return", "bank_delete")))
        titles = {w.id: teacher_snapshot(w, corrections.get(w.id)) or {}
                  for w in db.scalars(select(Work).where(Work.room == cid, Work.id.in_(ids)))}
        return dict(items=[dict(title=titles[r["id"]].get("title", "旧稿无标题"), accepted=bool(r["question"]),
                                likes=r["likes"] or 0, reach=r["reach"] or 0, featured=r["featured"]) for r in rows])
    # Only the student-level aggregates leave the database, including zero submissions.
    students = [dict(作者=alias(cid, row.id), 学号=row.student_id or "", **{k: row._mapping[k] for k in metrics})
                for row in db.execute(query.order_by(User.student_id))]
    term = search.strip().lower()
    matched = [r for r in students if (term in r["作者"].lower() or term in r["学号"])
               and (scope == "all" or bool(r["投稿"]) == (scope == "submitted"))]
    page = bounded(page, len(matched), 10)
    return dict(page=page, total=len(matched), enrolled=len(students),
                authors=sum(bool(r["投稿"]) for r in students),
                sums={k: sum(r[k] for r in matched) for k in metrics},
                items=matched if export else matched[(page-1)*10:page*10])
