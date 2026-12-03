"""Build multi-view assistant analytics (overview, pages, questions, students, messages, full)."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import cast
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import as_utc
from app.models import Material, Membership, now

from .analytics_contracts import RoomScopeName, SceneFilter
from .analytics_scope import Scope, course_scope, formal_students, paginate
from .assistant_analytics import EnrichedMessage, collect_messages
from .assistant_contracts import (
    AskingStudent,
    AssistantBaseReport,
    AssistantReport,
    AssistantSort,
    AssistantSummary,
    AssistantView,
    ChapterAskSummary,
    HotspotCounts,
    MaterialAskSummary,
    Message,
    PageHistogramPoint,
    PageHotspot,
    PageHotspotItem,
    QuestionHotspot,
    QuestionHotspotItem,
    QuestionSourceFilter,
    StudentBucket,
    StudentItem,
    TrendPoint,
    TrendRange,
    TrendSeries,
)

TZ_SHANGHAI = ZoneInfo("Asia/Shanghai")


def _shanghai_date(dt: datetime) -> date:
    return cast(datetime, as_utc(dt)).astimezone(TZ_SHANGHAI).date()


def _parse_iso_date(raw: str | None) -> date | None:
    if raw is None or not raw.strip():
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise HTTPException(422, "日期格式须为 YYYY-MM-DD") from exc


def _hotspot_counts(items: list[EnrichedMessage]) -> HotspotCounts:
    return {
        "question_count": len(items),
        "student_count": len({item.message["user_id"] for item in items}),
        "session_count": len({item.message["session_id"] for item in items}),
    }


def _material_total_pages(content: object) -> int | None:
    if not isinstance(content, dict):
        return None
    pages = content.get("pages")
    if isinstance(pages, list) and pages:
        nums = [
            p["page_no"]
            for p in pages
            if isinstance(p, dict) and type(p.get("page_no")) is int and p["page_no"] > 0
        ]
        return max(max(nums, default=0), len(pages))
    raw_count = content.get("page_count")
    if type(raw_count) is int and raw_count > 0:
        return raw_count
    return None


def _build_trend(items: list[EnrichedMessage], trend_range: TrendRange, today: date) -> TrendSeries:
    if trend_range == "all":
        if not items:
            return {"granularity": "day", "items": []}
        days = [_shanghai_date(item.created_at) for item in items]
        min_day = min(days)
        max_day = max(today, max(days))
        span = (max_day - min_day).days + 1
        use_week = span > 90
    else:
        window = 7 if trend_range == "7" else 30
        min_day = today - timedelta(days=window - 1)
        max_day = today
        use_week = False

    if use_week:
        start_bucket = min_day - timedelta(days=min_day.weekday())
        end_bucket = max_day - timedelta(days=max_day.weekday())
        step = timedelta(days=7)
    else:
        start_bucket = min_day
        end_bucket = max_day
        step = timedelta(days=1)

    buckets: dict[date, list[int]] = {}
    student_sets: dict[date, set[int]] = defaultdict(set)
    cursor = start_bucket
    while cursor <= end_bucket:
        buckets[cursor] = [0, 0, 0]
        cursor += step

    for item in items:
        d = _shanghai_date(item.created_at)
        key = d - timedelta(days=d.weekday()) if use_week else d
        counts = buckets.get(key)
        if counts is None:
            continue
        msg = item.message
        if msg["is_inline_exercise"]:
            counts[1] += 1
        elif msg["scene"] == "practice":
            counts[2] += 1
        else:
            counts[0] += 1
        student_sets[key].add(msg["user_id"])

    series: list[TrendPoint] = [
        {
            "start": bucket_date.isoformat(),
            "learning": counts[0],
            "inline": counts[1],
            "practice": counts[2],
            "students": len(student_sets[bucket_date]),
        }
        for bucket_date, counts in buckets.items()
    ]
    return {"granularity": "week" if use_week else "day", "items": series}


def _build_page_items(
    items: list[EnrichedMessage],
    scope: Scope,
) -> tuple[list[PageHotspot], list[PageHotspotItem]]:
    by_page: dict[tuple[int, int], list[EnrichedMessage]] = defaultdict(list)
    for item in items:
        mid, pno = item.message["material_id"], item.message["page_no"]
        if mid is not None and pno is not None:
            by_page[(mid, pno)].append(item)
    legacy: list[PageHotspot] = []
    detailed: list[PageHotspotItem] = []
    for (mid, anchor), group in by_page.items():
        first = group[0]
        base: PageHotspot = {
            **_hotspot_counts(group),
            "material_id": mid,
            "material_title": scope.materials[mid],
            "page_no": anchor,
            "chapter_title": first.chapter_title,
        }
        legacy.append(base)
        detailed.append({**base, "chapter_id": first.chapter_id, "last_asked_at": first.message["created_at"]})
    legacy.sort(key=lambda p: (-p["question_count"], p["material_id"], p["page_no"]))
    return legacy, detailed


def _build_question_items(
    items: list[EnrichedMessage],
    questions: dict[str, tuple[str, str]],
) -> tuple[list[QuestionHotspot], list[QuestionHotspotItem]]:
    by_question: dict[tuple[str, bool], list[EnrichedMessage]] = defaultdict(list)
    for item in items:
        qid = item.message["question_id"]
        if qid is not None:
            by_question[(qid, item.message["is_inline_exercise"])].append(item)
    legacy: list[QuestionHotspot] = []
    detailed: list[QuestionHotspotItem] = []
    for (qid, is_inline), group in by_question.items():
        best = max(
            group,
            key=lambda item: (item.message["material_id"] is not None, item.message["page_no"] is not None),
        )
        ch_id = best.chapter_id if best.chapter_id is not None else next(
            (item.chapter_id for item in group if item.chapter_id is not None), None
        )
        ch_title = best.chapter_title or next((item.chapter_title for item in group if item.chapter_title), None)
        act_id = best.message["activity_id"] or next(
            (item.message["activity_id"] for item in group if item.message["activity_id"]), None
        )
        act_title = best.message["activity_title"] or next(
            (item.message["activity_title"] for item in group if item.message["activity_title"]), None
        )
        source_val: QuestionSourceFilter = "inline" if is_inline else "practice"
        base: QuestionHotspot = {
            **_hotspot_counts(group),
            "question_id": qid,
            "question_title": questions[qid][0],
            "question_kind": questions[qid][1],
            "source": source_val,
            "activity_title": act_title,
            "material_id": best.message["material_id"],
            "page_no": best.message["page_no"],
            "chapter_title": ch_title,
        }
        legacy.append(base)
        detailed.append(
            {
                **base,
                "chapter_id": ch_id,
                "activity_id": act_id,
                "last_asked_at": group[0].message["created_at"],
            }
        )
    legacy.sort(key=lambda q: (-q["question_count"], q["question_id"], q["source"]))
    return legacy, detailed


def _build_students(items: list[EnrichedMessage]) -> tuple[list[AskingStudent], list[StudentItem]]:
    by_student: dict[int, list[EnrichedMessage]] = defaultdict(list)
    for item in items:
        by_student[item.message["user_id"]].append(item)
    legacy: list[AskingStudent] = []
    detailed: list[StudentItem] = []
    for uid, group in by_student.items():
        m = group[0].message
        learning = sum(i.message["scene"] == "learning" for i in group)
        inline_count = sum(i.message["is_inline_exercise"] for i in group)
        base: AskingStudent = {
            "user_id": uid,
            "student_id": m["student_id"],
            "name": m["student_name"],
            "classroom_id": m["classroom_id"],
            "classroom_name": m["classroom_name"],
            "question_count": len(group),
            "learning_count": learning,
            "practice_count": len(group) - learning,
            "session_count": len({i.message["session_id"] for i in group}),
            "last_asked_at": m["created_at"],
        }
        legacy.append(base)
        detailed.append({**base, "inline_count": inline_count})
    legacy.sort(key=lambda s: (-s["question_count"], s["user_id"]))
    return legacy, detailed


def _build_student_buckets(students: list[StudentItem]) -> list[StudentBucket]:
    counts = [0, 0, 0, 0, 0]
    for s in students:
        n = s["question_count"]
        if n <= 1:
            counts[0] += 1
        elif n <= 5:
            counts[1] += 1
        elif n <= 10:
            counts[2] += 1
        elif n <= 20:
            counts[3] += 1
        else:
            counts[4] += 1
    specs = (("1", "1 次"), ("2-5", "2–5 次"), ("6-10", "6–10 次"), ("11-20", "11–20 次"), ("20+", "20 次以上"))
    return [{"key": key, "label": label, "count": counts[i]} for i, (key, label) in enumerate(specs)]


def _filter_messages(
    items: list[EnrichedMessage],
    *,
    student_id: int | None,
    material_id: int | None,
    page_no: int | None,
    question_id: str | None,
    question_source: QuestionSourceFilter | None,
    date_from: date | None,
    date_to: date | None,
    term: str,
) -> list[Message]:
    result: list[Message] = []
    for item in items:
        m = item.message
        if student_id is not None and m["user_id"] != student_id:
            continue
        if material_id is not None and m["material_id"] != material_id:
            continue
        if page_no is not None and m["page_no"] != page_no:
            continue
        if question_id is not None and m["question_id"] != question_id:
            continue
        if question_source == "inline" and not m["is_inline_exercise"]:
            continue
        if question_source == "practice" and (m["is_inline_exercise"] or m["question_id"] is None):
            continue
        if date_from is not None or date_to is not None:
            msg_day = _shanghai_date(item.created_at)
            if date_from is not None and msg_day < date_from:
                continue
            if date_to is not None and msg_day > date_to:
                continue
        if term and not any(
            term in (v or "").casefold()
            for v in (
                m["content"],
                m["student_name"],
                m["student_id"],
                m["material_title"],
                m["question_title"],
                m["activity_title"],
            )
        ):
            continue
        result.append(m)
    return result


def assistant_details(
    db: Session,
    course_id: int,
    classroom_id: int | None,
    scene: SceneFilter,
    student_id: int | None,
    material_id: int | None,
    page_no: int | None,
    question_id: str | None,
    search: str,
    page: int,
    size: int,
    *,
    room_scope: RoomScopeName = "all",
    chapter_id: int | None = None,
    view: AssistantView = "full",
    trend: TrendRange = "30",
    sort: AssistantSort = "questions",
    question_source: QuestionSourceFilter | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> AssistantReport:
    start_date = _parse_iso_date(date_from)
    end_date = _parse_iso_date(date_to)
    if start_date and end_date and start_date > end_date:
        raise HTTPException(422, "起始日期不能晚于结束日期")
    scope = course_scope(db, course_id, classroom_id, room_scope)
    collected = collect_messages(db, course_id, scope, scene)
    all_messages = collected.messages
    today = _shanghai_date(now())
    recent_cutoff = today - timedelta(days=6)

    roster_user_ids: set[int] = (
        set(
            db.scalars(
                select(Membership.user_id)
                .where(
                    Membership.classroom_id.in_(scope.room_scope.id_subquery()),
                    Membership.user_id.in_(formal_students()),
                )
                .distinct()
            )
        )
        if scope.room_scope.ids
        else set()
    )
    roster_students = len(roster_user_ids)

    all_learning = sum(item.message["scene"] == "learning" for item in all_messages)
    asking_user_ids = {item.message["user_id"] for item in all_messages}
    all_page_keys = {
        (item.message["material_id"], item.message["page_no"])
        for item in all_messages
        if item.message["material_id"] is not None and item.message["page_no"] is not None
    }
    all_question_keys = {
        (item.message["question_id"], item.message["is_inline_exercise"])
        for item in all_messages
        if item.message["question_id"] is not None
    }
    summary: AssistantSummary = {
        "total_questions": len(all_messages),
        "total_sessions": len({item.message["session_id"] for item in all_messages}),
        "asking_students": len(asking_user_ids),
        "enrolled_asking_students": len(asking_user_ids & roster_user_ids),
        "learning_questions": all_learning,
        "practice_questions": len(all_messages) - all_learning,
        "inline_exercise_questions": sum(item.message["is_inline_exercise"] for item in all_messages),
        "roster_students": roster_students,
        "recent_7d_questions": sum(
            recent_cutoff <= _shanghai_date(item.created_at) <= today for item in all_messages
        ),
        "page_hotspot_count": len(all_page_keys),
        "question_hotspot_count": len(all_question_keys),
    }

    chapter_options = [
        ch for cid, ch in scope.chapters.items() if cid in (scope.current_chapters | collected.used_chapters)
    ]
    base: AssistantBaseReport = {
        "course_id": course_id,
        "classroom_id": classroom_id,
        "scope": scope.room_scope.scope,
        "scene": scene,
        "view": view,
        "classrooms": scope.classrooms,
        "chapter_options": chapter_options,
        "summary": summary,
    }

    scoped_messages = (
        [item for item in all_messages if item.chapter_id == chapter_id]
        if chapter_id is not None
        else all_messages
    )
    term = search.strip().casefold()

    if view == "overview":
        page_legacy, _ = _build_page_items(scoped_messages, scope)
        q_legacy, _ = _build_question_items(scoped_messages, collected.questions)
        by_chapter: dict[int, list[EnrichedMessage]] = defaultdict(list)
        for item in scoped_messages:
            if item.chapter_id is not None:
                by_chapter[item.chapter_id].append(item)
        chapters_summary: list[ChapterAskSummary] = [
            {
                "chapter_id": cid,
                "chapter_title": scope.chapters[cid]["title"],
                "chapter_order": scope.chapters[cid]["order_index"],
                "question_count": len(group),
                "student_count": len({item.message["user_id"] for item in group}),
            }
            for cid, group in by_chapter.items()
        ]
        chapters_summary.sort(key=lambda ch: (ch["chapter_order"], ch["chapter_id"]))
        return {
            **base,
            "trend": _build_trend(scoped_messages, trend, today),
            "chapters": chapters_summary,
            "page_hotspots": page_legacy[:5],
            "question_hotspots": q_legacy[:5],
        }

    if view == "pages":
        _, detailed_pages = _build_page_items(scoped_messages, scope)
        total_pages_by_mid: dict[int, int | None] = {}
        if detailed_pages:
            for mid, content in db.execute(
                select(Material.id, Material.content)
                .where(Material.course_instance_id == course_id)
                .execution_options(include_deleted=True)
            ):
                total_pages_by_mid[mid] = _material_total_pages(content)

        by_mat: dict[int, list[EnrichedMessage]] = defaultdict(list)
        for item in scoped_messages:
            mid = item.message["material_id"]
            if mid is not None and item.message["page_no"] is not None:
                by_mat[mid].append(item)
        materials_summary: list[MaterialAskSummary] = []
        for mid, group in by_mat.items():
            asked_pages = {item.message["page_no"] for item in group if item.message["page_no"] is not None}
            meta_pages = total_pages_by_mid.get(mid)
            max_asked = max(asked_pages) if asked_pages else None
            total_pages = max(meta_pages, max_asked) if (meta_pages and max_asked) else (meta_pages or max_asked)
            materials_summary.append(
                {
                    "material_id": mid,
                    "material_title": scope.materials[mid],
                    "chapter_id": group[0].chapter_id,
                    "chapter_title": group[0].chapter_title,
                    "question_count": len(group),
                    "student_count": len({item.message["user_id"] for item in group}),
                    "page_count": len(asked_pages),
                    "total_pages": total_pages,
                }
            )
        materials_summary.sort(key=lambda m: (-m["question_count"], m["material_id"]))

        histogram: list[PageHistogramPoint] | None = None
        if material_id is not None:
            histogram = sorted(
                (
                    {
                        "page_no": item["page_no"],
                        "question_count": item["question_count"],
                        "student_count": item["student_count"],
                    }
                    for item in detailed_pages
                    if item["material_id"] == material_id
                ),
                key=lambda pt: pt["page_no"],
            )

        filtered_pages = [
            item
            for item in detailed_pages
            if (material_id is None or item["material_id"] == material_id)
            and (page_no is None or item["page_no"] == page_no)
            and (
                not term
                or any(
                    term in (v or "").casefold()
                    for v in (item["material_title"], item["chapter_title"], f"第{item['page_no']}页")
                )
            )
        ]
        if sort == "students":
            filtered_pages.sort(key=lambda p: (-p["student_count"], -p["question_count"], p["material_id"], p["page_no"]))
        elif sort == "page":
            filtered_pages.sort(key=lambda p: (p["material_id"], p["page_no"]))
        elif sort == "recent":
            filtered_pages.sort(key=lambda p: (p["material_id"], p["page_no"]))
            filtered_pages.sort(key=lambda p: p["last_asked_at"], reverse=True)
        else:
            filtered_pages.sort(key=lambda p: (-p["question_count"], p["material_id"], p["page_no"]))

        return {
            **base,
            "materials": materials_summary,
            "page_histogram": histogram,
            "page_items": paginate(filtered_pages, page, size),
        }

    if view == "questions":
        _, detailed_questions = _build_question_items(scoped_messages, collected.questions)
        filtered_questions = [
            item
            for item in detailed_questions
            if (question_source is None or item["source"] == question_source)
            and (
                not term
                or any(
                    term in (v or "").casefold()
                    for v in (
                        item["question_id"],
                        item["question_title"],
                        item["activity_title"],
                        scope.materials.get(item["material_id"]) if item["material_id"] is not None else None,
                        item["chapter_title"],
                    )
                )
            )
        ]
        if sort == "students":
            filtered_questions.sort(
                key=lambda q: (-q["student_count"], -q["question_count"], q["question_id"], q["source"])
            )
        elif sort == "recent":
            filtered_questions.sort(key=lambda q: (q["question_id"], q["source"]))
            filtered_questions.sort(key=lambda q: q["last_asked_at"], reverse=True)
        else:
            filtered_questions.sort(key=lambda q: (-q["question_count"], q["question_id"], q["source"]))
        return {**base, "question_items": paginate(filtered_questions, page, size)}

    if view == "students":
        _, detailed_students = _build_students(scoped_messages)
        buckets = _build_student_buckets(detailed_students)
        filtered_students = [
            item
            for item in detailed_students
            if not term
            or any(
                term in (v or "").casefold()
                for v in (item["name"], item["student_id"], item["classroom_name"])
            )
        ]
        if sort == "recent":
            filtered_students.sort(key=lambda s: s["user_id"])
            filtered_students.sort(key=lambda s: s["last_asked_at"], reverse=True)
        elif sort == "sessions":
            filtered_students.sort(key=lambda s: (-s["session_count"], -s["question_count"], s["user_id"]))
        else:
            filtered_students.sort(key=lambda s: (-s["question_count"], s["user_id"]))
        return {
            **base,
            "buckets": buckets,
            "student_items": paginate(filtered_students, page, size),
        }

    filtered_msgs = _filter_messages(
        scoped_messages,
        student_id=student_id,
        material_id=material_id,
        page_no=page_no,
        question_id=question_id,
        question_source=question_source,
        date_from=start_date,
        date_to=end_date,
        term=term,
    )
    if view == "messages":
        return {**base, "messages": paginate(filtered_msgs, page, size)}

    page_legacy, _ = _build_page_items(scoped_messages, scope)
    q_legacy, _ = _build_question_items(scoped_messages, collected.questions)
    student_legacy, _ = _build_students(scoped_messages)
    return {
        **base,
        "students": student_legacy,
        "page_hotspots": page_legacy[:30],
        "question_hotspots": q_legacy[:30],
        "messages": paginate(filtered_msgs, page, size),
    }
