"""Compact teacher queue. Full statements and personal feedback are read only on selection."""

from fastapi import APIRouter, HTTPException
from sqlalchemy import case, cast, func, literal, or_, select, union_all
from sqlalchemy.orm import aliased

from app.classrooms.access import own_classroom
from app.creation import Db, Rating, Review, Teacher, Work, alias, reviews
from app.creation_lists import bounded
from app.models import KnowledgePoint, Question, QuestionVersion

router = APIRouter(prefix="/creation")
DECISIONS = ("accept", "return", "pause", "feature", "unfeature", "error", "approve_removal", "bank_delete",
             "decline_removal", "respond", "auto_pause")


def latest(condition):
    return (select(func.max(Review.id)).where(Review.work == Work.id, condition)
            .correlate(Work).scalar_subquery())


def work_rows(cid, course, term, history):
    last, sent, decision, returned = [aliased(Review) for _ in range(4)]
    pending = (Work.state == "review") | (Work.request != "")
    private = Work.state == "draft"
    previous = pending & decision.id.is_not(None) if history else literal(False)

    def field(name):
        return case((previous | (decision.result == "bank_delete"), decision.snapshot[name].as_string()),
                    (private, returned.snapshot[name].as_string()), else_=Work.data[name].as_string())

    status = case((previous, decision.result), (Work.request != "", Work.request),
                  (private, "returned"), (Work.state == "archived", "retired"), else_=Work.state)
    reason = case((previous, decision.note), (Work.request != "", Work.author_note),
                  (Work.state == "review", sent.note), else_=last.note)
    category = case((previous, "history"), (Work.request.in_(("remove", "abandon")), "remove"),
                    (Work.request == "explain", "explain"),
                    ((Work.state == "review") & returned.id.is_not(None), "revision"),
                    (Work.state == "review", "audit"), (Work.state == "paused", "paused"), else_="work")
    title = func.coalesce(field("title"), "历史投稿")
    query = (
        select(Work.id.label("id"), literal("reviews").label("type"), title.label("title"),
               status.label("status"), category.label("category"), Work.author.label("author"),
               KnowledgePoint.title.label("point"), reason.label("reason"),
               case((previous, decision.created), else_=last.created).label("time"),
               case((previous, decision.id), else_=0).label("history"),
               Work.question.label("question"), literal(0).label("version"),
               literal(0).label("samples"), literal(0).label("likes"), literal(0).label("dislikes"),
               literal(0).label("issues"), literal(0).label("reports"), literal("").label("origin"))
        .select_from(Work)
        .outerjoin(last, last.id == latest(literal(True)))
        .outerjoin(sent, sent.id == latest(Review.result.startswith("review:") | Review.result.startswith("accepted:")))
        .outerjoin(decision, decision.id == latest(Review.result.in_(DECISIONS)))
        .outerjoin(returned, returned.id == latest(Review.result == "return"))
        .outerjoin(KnowledgePoint, (KnowledgePoint.course_instance_id == course) &
                   (KnowledgePoint.id == cast(field("point"), KnowledgePoint.id.type)))
        .where(Work.room == cid, Work.state.not_in(("preview", "deleted", "trash")),
               ~private | returned.snapshot["title"].as_string().is_not(None),
               (~pending | decision.id.is_not(None)) if history else pending)
    )
    if term:
        query = query.where(or_(
            *(func.lower(x).contains(term, autoescape=True) for x in
              (title, field("prompt"), KnowledgePoint.title, Work.author_note, reason, sent.note)),
            select(Review.id).where(Review.work == Work.id,
                                    func.lower(Review.note).contains(term, autoescape=True)).exists(),
        ))
    return query


def feedback_rows(cid, course, term, history):
    issue = ~Rating.resolved & ((Rating.vote < 0) | Rating.report)
    version = func.coalesce(Rating.revision, 1)
    match = or_(*(func.lower(x).contains(term, autoescape=True) for x in (
        Rating.note, Rating.reason, Rating.report_note, Rating.report_reason, Rating.decision
    ))) if term else literal(True)
    groups = (select(
        Rating.question.label("qid"), version.label("version"), func.count().label("samples"),
        func.count().filter(Rating.vote == 1).label("likes"), func.count().filter(Rating.vote < 0).label("dislikes"),
        func.count().filter(issue).label("issues"), func.count().filter(Rating.report).label("reports"),
        func.max(Rating.updated).label("updated"), func.count().filter(match).label("matches"),
        func.max(case((issue, func.coalesce(func.nullif(Rating.report_reason, ""), Rating.reason)),
                      else_=None)).label("reason"),
        func.max(Rating.decision).label("decision")
    ).where(Rating.room == cid, Rating.preview.is_(False)).group_by(Rating.question, version).subquery())
    g = groups.c
    pending = (g.issues > 0) & Question.deleted_at.is_(None)
    title = func.coalesce(QuestionVersion.public_payload["title"].as_string(), Question.title)
    auto_paused = (Question.status == "disabled") & select(Work.id).where(
        Work.room == cid, Work.question == g.qid, Work.state == "paused",
        select(Review.result).where(Review.work == Work.id, Review.result.in_(("pause", "error", "auto_pause")))
        .order_by(Review.id.desc()).limit(1).scalar_subquery() == "auto_pause"
    ).exists()
    query = (
        select(g.qid, literal("feedback"), title,
               case((Question.deleted_at.is_not(None), "deleted"), (Question.status == "disabled", "paused"),
                    (pending, "pending"), ((g.likes == g.samples) & (g.reports == 0), "liked"), else_="resolved"),
               case((auto_paused, "auto_pause"), (Question.status == "disabled", "paused"), (g.reports > 0, "report"), else_="vote"),
               literal(None), literal(""), func.coalesce(g.reason, g.decision), g.updated, literal(0),
               g.qid, g.version, g.samples, g.likes, g.dislikes, g.issues, g.reports, Question.origin)
        .select_from(groups).join(Question, Question.id == g.qid)
        .outerjoin(QuestionVersion, (QuestionVersion.question_id == g.qid) & (QuestionVersion.revision == g.version))
        .where(Question.course_instance_id == course, ~pending if history else pending,
               (Question.origin != "student") | select(Work.id).where(
                   Work.room == cid, Work.question == g.qid).exists())
    )
    if term:
        query = query.where(or_(g.matches > 0, func.lower(title).contains(term, autoescape=True),
                                func.lower(QuestionVersion.public_payload["prompt"].as_string()).contains(
                                    term, autoescape=True)))
    return query


@router.get("/{cid}/inbox")
def inbox(cid: int, db: Db, user: Teacher, tab: str = "pending", scope: str = "all", category: str = "",
          search: str = "", order: str = "risk", page: int = 1, related: str = "", target: str = ""):
    room = own_classroom(db, user, cid)
    term = search.strip().lower()
    history = tab == "handled"
    authors = [a for a in db.scalars(select(Work.author).where(Work.room == cid).distinct())
               if term in alias(cid, a).lower()] if term else []

    def source(old, text):
        work = work_rows(cid, room.course_id, text, old)
        if text and authors:
            # Include nickname hits without losing any of the classroom or snapshot restrictions.
            work = union_all(work, work_rows(cid, room.course_id, "", old).where(Work.author.in_(authors))).subquery()
            work = select(work).distinct()
        return union_all(work, feedback_rows(cid, room.course_id, text, old)).subquery()

    def run(q):
        return db.execute(q.execution_options(include_deleted=True))

    base = source(history, "")
    other = source(not history, "")
    totals = dict(run(select(base.c.type, func.count()).group_by(base.c.type)).all())
    opposite = run(select(func.count()).select_from(other)).scalar_one()
    pool = source(history, term) if term else base
    if related:
        linked = source(not history, term) if term else other
        pool = union_all(select(pool), select(linked).where(linked.c.history == 0)).subquery()
    c = pool.c
    filters = []
    if scope in ("reviews", "feedback"):
        filters.append(c.type == scope)
    if category == "report":
        filters.append(c.reports > 0)
    elif category == "paused":
        filters.append(c.category.in_(("paused","auto_pause")))
    elif category:
        filters.append(c.category == category)
    if related:
        filters.append(c.question == related)
    if target:
        filters.append(c.id == target)
    total = (sum(totals.values()) if not term and not filters else
             run(select(func.count()).select_from(pool).where(*filters)).scalar_one())
    page = bounded(page, total, 20)
    risk = case((c.category.in_(("paused", "auto_pause")), 0), (c.issues > 0, 1),
                (c.category.in_(("revision", "remove", "explain")), 2), else_=3)
    sort = [risk, c.time.asc().nulls_last()] if order == "risk" else [
        c.time.asc().nulls_last() if order == "old" else c.time.desc().nulls_last()]
    rows = run(select(pool).where(*filters).order_by(*sort, c.id, c.version).limit(20).offset((page - 1) * 20))
    items = [dict(r, author=alias(cid, r.author) if r.author else "") for r in rows.mappings()]
    return dict(items=items, page=page, total=total, counts=totals, opposite=opposite)


@router.get("/{cid}/record/{wid}")
def record(cid: int, wid: str, db: Db, user: Teacher, history: int = 0):
    entries = reviews(cid, db, user, wid)
    if not entries:
        raise HTTPException(404, "投稿状态已变化，请刷新")
    entry = entries[0]
    if history:
        event = db.scalar(select(Review).where(Review.work == wid, Review.id == history, Review.result.in_(DECISIONS)))
        if not event:
            raise HTTPException(404, "处理记录不存在")
        data = event.snapshot
        if not data:
            data = db.scalar(select(Review.snapshot).where(
                Review.work == wid, Review.id <= history,
                Review.result.startswith("accepted:") | Review.result.startswith("review:") | (Review.result == "return")
            ).order_by(Review.id.desc()).limit(1))
        if not data:
            raise HTTPException(404, "旧记录没有保存题面，请查看当前投稿")
        entry.update(data=data, updated=event.created, note=event.note, audit="", findings=None, request="",
                     suggestion="", author_note="", featured=False, point="历史版本",
                     history=[r for r in entry["history"] if r["id"] <= history])
    return entry
