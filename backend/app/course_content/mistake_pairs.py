"""Collect context-level evidence and merge into denoised (user, question) pairs."""
from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime
from typing import TypeVar, cast

from sqlalchemy import DateTime, Select, String, case, cast as sa_cast, func, literal, select
from sqlalchemy.orm import Session

from app.assessment_grades import ACCEPTED, GRADED
from app.auth import as_utc
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.models import Activity, AssessmentAttempt, Material, PracticeSession, Submission

from .analytics_contracts import Source, SourceFilter
from .analytics_scope import RoomScope, formal_students

SOURCES: tuple[Source, ...] = ("inline", "practice", "assessment")
SOURCE_RANK: dict[Source, int] = {"inline": 0, "practice": 1, "assessment": 2}
K = TypeVar("K")


def positive_page(value: object) -> int | None:
    if isinstance(value, str) and value.isdecimal():
        try:
            value = int(value)
        except ValueError:
            return None
    return value if type(value) is int and value > 0 else None


def parse_dt(value: datetime | str) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return cast(datetime, as_utc(value))


@dataclass(frozen=True)
class ContextRow:
    source: Source
    user_id: int
    qid: str
    ctx: tuple[int | str, ...]
    chapter: int | None
    point: int | None
    material: int | None
    anchor: int | None
    review: int | None
    attempts: int
    wrong: int
    first_at: datetime
    first_ok: bool
    last_at: datetime
    last_ok: bool
    first_seq: str = ""
    last_seq: str = ""


@dataclass
class PairState:
    first_key: tuple[datetime, int, str, tuple[int | str, ...]]
    first_ok: bool
    last_key: tuple[datetime, int, str, tuple[int | str, ...]]
    last_ok: bool
    attempts: int
    wrong: int
    retryable: bool
    ever_accepted: bool
    sources: set[Source] = field(default_factory=set)


def merge_pair(bucket: dict[K, PairState], key: K, row: ContextRow) -> PairState:
    rank = SOURCE_RANK[row.source]
    first_key = (row.first_at, rank, row.first_seq, row.ctx)
    last_key = (row.last_at, rank, row.last_seq, row.ctx)
    retryable = row.source in ("inline", "practice")
    ever_accepted = row.attempts > row.wrong
    existing = bucket.get(key)
    if existing is None:
        state = PairState(
            first_key=first_key,
            first_ok=row.first_ok,
            last_key=last_key,
            last_ok=row.last_ok,
            attempts=row.attempts,
            wrong=row.wrong,
            retryable=retryable,
            ever_accepted=ever_accepted,
            sources={row.source},
        )
        bucket[key] = state
        return state
    if first_key < existing.first_key:
        existing.first_key = first_key
        existing.first_ok = row.first_ok
    if last_key > existing.last_key:
        existing.last_key = last_key
        existing.last_ok = row.last_ok
    existing.attempts += row.attempts
    existing.wrong += row.wrong
    if retryable:
        existing.retryable = True
    if ever_accepted:
        existing.ever_accepted = True
    existing.sources.add(row.source)
    return existing


def _collect_inline(
    db: Session,
    course_id: int,
    room_subq: Select[int],
    material_ids: Collection[int] | None,
) -> list[ContextRow]:
    a = MaterialExerciseAttempt
    ok = case((a.is_correct.is_(True), 1), else_=0)
    receipt_page = a.receipt[("attempt", "inserted_page_id")].as_string()
    page_key = case(
        (a.inserted_page_id.is_not(None), literal("p:") + sa_cast(a.inserted_page_id, String)),
        (
            receipt_page.is_not(None) & (receipt_page != ""),
            literal("p:") + receipt_page,
        ),
        else_=literal("a:") + sa_cast(a.material_id, String) + literal(":") + sa_cast(a.after_page_no, String),
    ).label("page_key")
    part = (a.classroom_id, a.user_id, a.material_id, page_key, a.question_id)
    review_raw = a.receipt["review_page_no"].as_string()
    ranked = (
        select(
            a.classroom_id,
            a.user_id,
            a.material_id,
            a.after_page_no,
            page_key,
            a.question_id,
            a.id.label("attempt_id"),
            a.knowledge_point_id,
            a.created_at,
            ok.label("ok"),
            review_raw.label("receipt_review"),
            MaterialInsertedPage.review_page_no.label("page_review"),
            MaterialInsertedPage.after_page_no.label("page_after_page"),
            func.row_number()
            .over(partition_by=part, order_by=(a.attempt_no, a.created_at, a.id))
            .label("rn_first"),
            func.row_number()
            .over(partition_by=part, order_by=(a.attempt_no.desc(), a.created_at.desc(), a.id.desc()))
            .label("rn_last"),
        )
        .outerjoin(MaterialInsertedPage, MaterialInsertedPage.id == a.inserted_page_id)
        .where(
            a.classroom_id.in_(room_subq),
            a.material_id.in_(select(Material.id).where(Material.course_instance_id == course_id)),
            a.user_id.in_(formal_students()),
        )
        .subquery()
    )
    r = ranked.c
    stmt = (
        select(
            r.classroom_id,
            r.user_id,
            r.material_id,
            r.page_key,
            r.question_id,
            func.count().label("attempts"),
            func.sum(1 - r.ok).label("wrong"),
            func.max(case((r.rn_first == 1, r.created_at)), type_=DateTime(timezone=True)).label("first_at"),
            func.max(case((r.rn_last == 1, r.created_at)), type_=DateTime(timezone=True)).label("last_at"),
            func.max(case((r.rn_first == 1, r.ok))).label("first_ok"),
            func.max(case((r.rn_last == 1, r.ok))).label("last_ok"),
            func.max(case((r.rn_first == 1, r.attempt_id))).label("first_id"),
            func.max(case((r.rn_last == 1, r.attempt_id))).label("last_id"),
            func.max(case((r.rn_last == 1, r.after_page_no))).label("last_after_page"),
            func.max(case((r.rn_last == 1, r.page_after_page))).label("page_after_page"),
            func.coalesce(
                func.max(case((r.rn_last == 1, r.knowledge_point_id))),
                func.max(case((r.rn_first == 1, r.knowledge_point_id))),
            ).label("point"),
            func.coalesce(
                func.max(case((r.rn_last == 1, r.receipt_review))),
                func.max(case((r.rn_first == 1, r.receipt_review))),
            ).label("receipt_review"),
            func.coalesce(
                func.max(case((r.rn_last == 1, r.page_review))),
                func.max(case((r.rn_first == 1, r.page_review))),
            ).label("page_review"),
        )
        .group_by(r.classroom_id, r.user_id, r.material_id, r.page_key, r.question_id)
        .execution_options(include_deleted=True)
    )
    rows: list[ContextRow] = []
    for (
        room_id,
        uid,
        mid,
        pkey,
        qid,
        attempts,
        wrong,
        first_at,
        last_at,
        first_ok,
        last_ok,
        first_id,
        last_id,
        last_after_page,
        page_after_page,
        point,
        receipt_review,
        page_review,
    ) in db.execute(stmt):
        valid_mid = mid if (material_ids is None or mid in material_ids) else None
        rows.append(
            ContextRow(
                source="inline",
                user_id=int(uid),
                qid=str(qid),
                ctx=(int(room_id), int(mid), str(pkey)),
                chapter=None,
                point=int(point) if point is not None else None,
                material=valid_mid,
                anchor=positive_page(page_after_page) or positive_page(last_after_page),
                review=positive_page(receipt_review) or positive_page(page_review),
                attempts=int(attempts or 0),
                wrong=int(wrong or 0),
                first_at=parse_dt(first_at),
                first_ok=bool(first_ok),
                last_at=parse_dt(last_at),
                last_ok=bool(last_ok),
                first_seq=str(first_id or ""),
                last_seq=str(last_id or ""),
            )
        )
    return rows


def _collect_practice(
    db: Session,
    course_id: int,
    room_subq: Select[int],
) -> list[ContextRow]:
    s = Submission
    ok = case((s.status.in_(ACCEPTED), 1), else_=0)
    part = (s.classroom_id, s.user_id, s.activity_id, s.question_id)
    ranked = (
        select(
            *part,
            Activity.chapter_id.label("chapter_id"),
            s.created_at,
            ok.label("ok"),
            func.row_number().over(partition_by=part, order_by=(s.created_at, s.id)).label("rn_first"),
            func.row_number()
            .over(partition_by=part, order_by=(s.created_at.desc(), s.id.desc()))
            .label("rn_last"),
        )
        .join(Activity, Activity.id == s.activity_id)
        .where(
            s.mode == "submit",
            s.status.in_(GRADED),
            s.classroom_id.in_(room_subq),
            s.user_id.in_(formal_students()),
            Activity.course_instance_id == course_id,
            Activity.kind == "practice",
        )
        .subquery()
    )
    r = ranked.c
    stmt = (
        select(
            r.classroom_id,
            r.user_id,
            r.activity_id,
            r.question_id,
            func.max(r.chapter_id).label("chapter_id"),
            func.count().label("attempts"),
            func.sum(1 - r.ok).label("wrong"),
            func.max(case((r.rn_first == 1, r.created_at)), type_=DateTime(timezone=True)).label("first_at"),
            func.max(case((r.rn_last == 1, r.created_at)), type_=DateTime(timezone=True)).label("last_at"),
            func.max(case((r.rn_first == 1, r.ok))).label("first_ok"),
            func.max(case((r.rn_last == 1, r.ok))).label("last_ok"),
        )
        .group_by(r.classroom_id, r.user_id, r.activity_id, r.question_id)
        .execution_options(include_deleted=True)
    )
    rows: list[ContextRow] = []
    for room_id, uid, act_id, qid, cid, attempts, wrong, first_at, last_at, first_ok, last_ok in db.execute(stmt):
        rows.append(
            ContextRow(
                source="practice",
                user_id=int(uid),
                qid=str(qid),
                ctx=(int(room_id), str(act_id)),
                chapter=int(cid) if cid is not None else None,
                point=None,
                material=None,
                anchor=None,
                review=None,
                attempts=int(attempts or 0),
                wrong=int(wrong or 0),
                first_at=parse_dt(first_at),
                first_ok=bool(first_ok),
                last_at=parse_dt(last_at),
                last_ok=bool(last_ok),
            )
        )
    return rows


def _collect_assessment(
    db: Session,
    course_id: int,
    room_subq: Select[int],
) -> list[ContextRow]:
    students = formal_students()
    fb_source = func.coalesce(Submission.feedback["source"].as_string(), "")
    grouped: dict[tuple[int, int, str, str], list[tuple[str, str, datetime, int | None]]] = defaultdict(list)
    for sub_id, room_id, uid, act_id, cid, qid, status, created_at in db.execute(
        select(
            Submission.id,
            Submission.classroom_id,
            Submission.user_id,
            Submission.activity_id,
            Activity.chapter_id,
            Submission.question_id,
            Submission.status,
            Submission.created_at,
        )
        .join(Activity, Activity.id == Submission.activity_id)
        .where(
            Submission.mode == "submit",
            Submission.status.in_(GRADED),
            fb_source != "browser_practice",
            Activity.kind == "assessment",
            Activity.course_instance_id == course_id,
            Submission.classroom_id.in_(room_subq),
            Submission.user_id.in_(students),
        )
        .order_by(Submission.created_at, Submission.id)
        .execution_options(include_deleted=True)
    ):
        grouped[(int(room_id), int(uid), str(act_id), str(qid))].append(
            (str(sub_id), str(status), parse_dt(created_at), int(cid) if cid is not None else None)
        )

    papers: dict[tuple[int, int, str], tuple[str, dict[str, object]]] = {}
    for room_id, uid, act_id, state, sub_ids in db.execute(
        select(
            AssessmentAttempt.classroom_id,
            AssessmentAttempt.user_id,
            AssessmentAttempt.activity_id,
            AssessmentAttempt.state,
            AssessmentAttempt.submission_ids,
        )
        .join(Activity, Activity.id == AssessmentAttempt.activity_id)
        .where(
            Activity.course_instance_id == course_id,
            Activity.kind == "assessment",
            AssessmentAttempt.classroom_id.in_(room_subq),
            AssessmentAttempt.user_id.in_(students),
        )
        .execution_options(include_deleted=True)
    ):
        papers[(int(room_id), int(uid), str(act_id))] = (
            str(state),
            sub_ids if isinstance(sub_ids, dict) else {},
        )

    rows: list[ContextRow] = []
    for (room_id, uid, act_id, qid), entries in grouped.items():
        paper = papers.get((room_id, uid, act_id))
        official: tuple[str, str, datetime, int | None] | None
        if paper is not None:
            paper_state, sub_ids = paper
            if paper_state not in {"submitted", "legacy"}:
                continue
            raw_bound = sub_ids.get(qid)
            if isinstance(raw_bound, str) and raw_bound:
                official = next((entry for entry in entries if entry[0] == raw_bound), None)
                if official is None:
                    continue
            else:
                official = entries[-1]
        else:
            official = entries[-1]
        _, official_status, official_dt, official_cid = official
        ok = official_status in ACCEPTED
        wrong_count = sum(1 for _, st, _, _ in entries if st not in ACCEPTED)
        rows.append(
            ContextRow(
                source="assessment",
                user_id=uid,
                qid=qid,
                ctx=(room_id, act_id),
                chapter=official_cid,
                point=None,
                material=None,
                anchor=None,
                review=None,
                attempts=len(entries),
                wrong=wrong_count,
                first_at=official_dt,
                first_ok=ok,
                last_at=official_dt,
                last_ok=ok,
            )
        )
    return rows


def collect_contexts(
    db: Session,
    course_id: int,
    room_scope: RoomScope,
    material_ids: Collection[int] | None,
    source: SourceFilter,
) -> list[ContextRow]:
    if not room_scope.ids:
        return []
    room_subq = room_scope.id_subquery()
    rows: list[ContextRow] = []
    if source in ("all", "inline"):
        rows.extend(_collect_inline(db, course_id, room_subq, material_ids))
    if source in ("all", "practice"):
        rows.extend(_collect_practice(db, course_id, room_subq))
    if source in ("all", "assessment"):
        rows.extend(_collect_assessment(db, course_id, room_subq))
    return rows


def collect_appended(
    db: Session,
    course_id: int,
    room_scope: RoomScope,
) -> list[tuple[int, str, int | None]]:
    if not room_scope.ids:
        return []
    result: list[tuple[int, str, int | None]] = []
    for uid, cid, items in db.execute(
        select(PracticeSession.user_id, Activity.chapter_id, PracticeSession.items)
        .join(Activity, Activity.id == PracticeSession.activity_id)
        .where(
            PracticeSession.classroom_id.in_(room_scope.id_subquery()),
            PracticeSession.user_id.in_(formal_students()),
            Activity.course_instance_id == course_id,
            Activity.kind == "practice",
        )
        .execution_options(include_deleted=True)
    ):
        if not isinstance(items, list):
            continue
        chapter = int(cid) if cid is not None else None
        for item in items:
            if isinstance(item, dict) and item.get("appended") and item.get("question_id"):
                result.append((int(uid), str(item["question_id"]), chapter))
    return result
