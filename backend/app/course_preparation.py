"""Batch the shared course preparation facts for the dashboard, studio and classroom schedule."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session, load_only

from .auth import as_utc
from .chapter_tasks.service import material_item
from .chapter_tasks.stars import chapter_reading_quiz_slots
from .course_content.review_catalog import visible
from .course_studio.video_export_service import deck_video_item, load_video_state
from .material_blocks.models import MaterialInsertedPage
from .models import Activity, Chapter, ChapterRelease, Classroom, KnowledgePoint, Material, MaterialChapter, User, now
from .narration import repository
from .narration.models import PageContent, PageNarration
from .teacher_scope import own_course

View = Literal["overview", "chapters", "teaching"]
DECK_KINDS = frozenset({"pdf", "presentation"})


@dataclass
class Deck:
    material: Material
    total: int
    accepted: int = 0
    valid_accepted: int = 0
    valid_drafts: int = 0
    playable: int = 0
    inserted: int = 0
    audio: list[dict[str, Any]] = field(default_factory=list)
    chapter_ids: list[int] = field(default_factory=list)


@dataclass
class Preparation:
    course_id: int
    owner_id: int
    rooms: list[Classroom]
    chapters: list[Chapter]
    materials: dict[int, Material]
    decks: dict[int, Deck] = field(default_factory=dict)
    links: list[MaterialChapter] = field(default_factory=list)
    inserted_pages: list[MaterialInsertedPage] = field(default_factory=list)
    points: dict[int, int] = field(default_factory=dict)
    activities: dict[int, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    releases: dict[int, list[dict[str, Any]]] = field(default_factory=dict)
    open_chapters: set[int] = field(default_factory=set)
    scheduled_chapters: set[int] = field(default_factory=set)


def _load_deck_stats(db: Session, data: Preparation, *, video_details: bool, onboarding: bool) -> None:
    pages = {}
    for mid, mat in data.materials.items():
        if mat.kind in DECK_KINDS and (mat.status == "ready" or video_details):
            pages[mid] = repository.page_map(mat)
            data.decks[mid] = Deck(mat, len(pages[mid]))
    if not pages:
        return
    # Read only fields needed for approval and source/audio freshness. A changed digest
    # invalidates audio even if the narration still has the same text and status.
    rows = (
        select(PageNarration, PageContent)
        .outerjoin(PageContent, (PageNarration.material_id == PageContent.material_id) & (PageNarration.page_no == PageContent.page_no))
        .where(PageNarration.material_id.in_(pages), PageNarration.status.in_(("accepted", "draft") if onboarding else ("accepted",)))
        .options(
            load_only(PageNarration.material_id, PageNarration.page_no, PageNarration.text, PageNarration.page_hash,
                      PageNarration.status, PageNarration.audio_key, PageNarration.audio_text_hash, PageNarration.audio_seconds),
            load_only(PageContent.text, PageContent.title, PageContent.tags,
                      PageContent.status, PageContent.source, PageContent.raw_text_hash),
        )
        .order_by(PageNarration.material_id, PageNarration.page_no)
    )
    for item, digest in db.execute(rows):
        page = pages[item.material_id].get(item.page_no)
        if page is None:
            continue
        deck = data.decks[item.material_id]
        # The studio's script check counts accepted pages. The onboarding checklist
        # additionally verifies that the source has not changed since approval.
        deck.accepted += int(item.status == "accepted")
        if not onboarding and not item.audio_key:
            continue
        expected = repository.narration_page_hash(deck.material, item.page_no, str(page.get("text") or ""), digest)
        if item.page_hash != expected:
            continue
        if item.status == "draft":
            deck.valid_drafts += int(bool(item.text.strip()))
            continue
        deck.valid_accepted += int(bool(item.text.strip()))
        if item.audio_key and item.audio_text_hash == repository.text_hash(item.text):
            deck.playable += 1
            if video_details:
                deck.audio.append({
                    "page_no": item.page_no, "audio_key": item.audio_key, "audio_text_hash": item.audio_text_hash,
                    "audio_seconds": max(1, int(item.audio_seconds or 0) or round(len(item.text or "") / 4.2)),
                })


def _load_insertions(db: Session, data: Preparation, *, tasks: bool) -> None:
    if not data.decks:
        return
    pages = select(MaterialInsertedPage).where(
        MaterialInsertedPage.course_instance_id == data.course_id,
        MaterialInsertedPage.material_id.in_(data.decks),
        MaterialInsertedPage.block_type == "exercise",
    )
    if tasks:
        data.inserted_pages = list(db.scalars(pages.options(load_only(
            MaterialInsertedPage.id, MaterialInsertedPage.material_id, MaterialInsertedPage.after_page_no, MaterialInsertedPage.config,
        ))))
        for page in data.inserted_pages:
            data.decks[page.material_id].inserted += 1
    else:
        counts = pages.with_only_columns(MaterialInsertedPage.material_id, func.count()).group_by(MaterialInsertedPage.material_id)
        for mid, count in db.execute(counts):
            data.decks[mid].inserted = count


def _load_releases(db: Session, data: Preparation, chapter_ids: list[int]) -> None:
    data.releases = {room.id: [] for room in data.rooms}
    if not data.rooms or not chapter_ids:
        return
    current = now()
    query = select(ChapterRelease).where(
        ChapterRelease.classroom_id.in_(data.releases), ChapterRelease.chapter_id.in_(chapter_ids),
    ).order_by(ChapterRelease.classroom_id, ChapterRelease.chapter_id)
    for release in db.scalars(query):
        opens_at = as_utc(release.opens_at) if release.opens_at else None
        data.releases[release.classroom_id].append({
            "chapter_id": release.chapter_id, "status": release.status, "opens_at": opens_at.isoformat() if opens_at else None,
        })
        if release.status == "published":
            target = data.open_chapters if opens_at is None or opens_at <= current else data.scheduled_chapters
            target.add(release.chapter_id)


def load_preparation(db: Session, user: User, course_id: int, view: View | Literal["onboarding"]) -> Preparation:
    course = own_course(db, user, course_id)
    rooms = list(db.scalars(select(Classroom).where(Classroom.course_id == course_id, Classroom.status == "active").order_by(Classroom.id)))
    chapters = list(db.scalars(
        select(Chapter).where(*visible(Chapter, course_id, user))
        .options(load_only(Chapter.id, Chapter.title, Chapter.order_index, Chapter.content, Chapter.owner_id))
        .order_by(Chapter.order_index, Chapter.id)
    ))
    materials = {
        mat.id: mat for mat in db.scalars(
            select(Material).where(*visible(Material, course_id, user))
            .options(load_only(Material.id, Material.title, Material.kind, Material.status, Material.content, Material.owner_id, Material.storage_key))
            .order_by(Material.id)
        )
    }
    data = Preparation(course_id, course.teacher_id, rooms, chapters, materials)
    chapter_ids = [ch.id for ch in chapters]
    if chapter_ids and materials:
        data.links = list(db.scalars(
            select(MaterialChapter).where(MaterialChapter.chapter_id.in_(chapter_ids), MaterialChapter.material_id.in_(materials))
            .order_by(MaterialChapter.order_index, MaterialChapter.material_id, MaterialChapter.chapter_id)
        ))
    _load_deck_stats(db, data, video_details=view == "chapters", onboarding=view in {"overview", "onboarding"})
    if view != "onboarding":
        _load_insertions(db, data, tasks=view == "chapters")
    _load_releases(db, data, chapter_ids)
    if not chapter_ids:
        return data
    points = select(KnowledgePoint.chapter_id, func.count(KnowledgePoint.id)).where(
        *visible(KnowledgePoint, course_id, user), KnowledgePoint.chapter_id.in_(chapter_ids),
    ).group_by(KnowledgePoint.chapter_id)
    data.points = dict(db.execute(points).all())
    activities = select(
        Activity.chapter_id, Activity.kind, Activity.content["published"].as_boolean(), Activity.content["required"].as_boolean(),
    ).where(*visible(Activity, course_id, user), Activity.chapter_id.in_(chapter_ids), Activity.kind.in_(("practice", "assessment")))
    for cid, kind, published, required in db.execute(activities):
        counts = data.activities[cid]
        if published is False:
            counts[f"draft_{kind}"] += 1
        elif kind == "assessment":
            counts["assessment"] += 1
        else:
            counts["optional" if required is False else "required"] += 1
    return data


def _chapter_summary(
    data: Preparation, chapter: Chapter, links: list[MaterialChapter],
) -> dict[str, Any]:
    tasks = [link for link in links if data.materials[link.material_id].kind in DECK_KINDS]
    materials = [data.materials[task.material_id] for task in tasks]
    ready = [data.decks[mat.id] for mat in materials if mat.status == "ready"]
    activity = data.activities[chapter.id]
    todos = []

    def add(label: str, deck: Deck | None = None, *, requires_deck: bool = False) -> None:
        todos.append({
            "label": label, "material_id": deck.material.id if deck else None,
            "material_title": deck.material.title if deck else None, "requires_deck": requires_deck,
        })

    if not materials:
        add("缺课件")
    elif any(m.status in {"failed", "missing"} for m in materials):
        add("课件异常")
    elif any(m.status in {"queued", "processing"} for m in materials):
        add("课件转换中")
    deck_ready = not todos
    for deck in ready:
        if not deck.total or deck.accepted < deck.total:
            add("未梳理讲稿" if not deck.accepted else "讲稿待审", deck)
        if not deck.total or deck.playable < deck.total:
            add("配音未完", deck)
    if not ready:
        add("未梳理讲稿", requires_deck=not materials)
        add("配音未完", requires_deck=not materials)
    inserted = any(deck.total and deck.inserted for deck in ready)
    if not inserted:
        add("未配随堂测", ready[0] if ready else None, requires_deck=not materials)
    has_practice = activity["required"] + activity["optional"] > 0
    if not has_practice:
        add("练习未发布" if activity["draft_practice"] else "缺练习")
    if not activity["assessment"]:
        add("测验未发布" if activity["draft_assessment"] else "缺测验")
    checks = {
        "deck": deck_ready,
        "script": bool(ready) and all(d.total and d.accepted == d.total for d in ready),
        "audio": bool(ready) and all(d.total and d.playable == d.total for d in ready),
        "inserted": inserted,
        "practice": has_practice,
        "assessment": bool(activity["assessment"]),
    }
    done = sum(checks.values())
    return {
        "id": chapter.id, "title": chapter.title, "order_index": chapter.order_index,
        "boss_star_threshold": (chapter.content or {}).get("boss_star_threshold"),
        "required_material_count": sum(t.task_role == "required" for t in tasks),
        "optional_material_count": sum(t.task_role == "optional" for t in tasks),
        "required_practice_count": activity["required"], "optional_practice_count": activity["optional"],
        "assessment_count": activity["assessment"], "knowledge_point_count": data.points.get(chapter.id, 0),
        "percent": round(100 * done / len(checks)), "done_count": done, "checks": checks,
        "todo_count": len(todos), "todo_items": todos,
    }


def chapter_summaries(data: Preparation) -> list[dict[str, Any]]:
    by_chapter: dict[int, list[MaterialChapter]] = defaultdict(list)
    for link in data.links:
        by_chapter[link.chapter_id].append(link)
    return [_chapter_summary(data, chapter, by_chapter[chapter.id]) for chapter in data.chapters]


def studio_details(db: Session, data: Preparation) -> dict[str, Any]:
    permitted = {ch.id for ch in data.chapters if ch.owner_id in {None, data.owner_id}}
    tasks: dict[int, list[dict[str, Any]]] = {cid: [] for cid in permitted}
    assignments = []
    for link in data.links:
        mat = data.materials[link.material_id]
        if mat.id in data.decks:
            data.decks[mat.id].chapter_ids.append(link.chapter_id)
        if link.chapter_id in permitted and mat.owner_id in {None, data.owner_id}:
            assignments.append((link, mat))
    slots = chapter_reading_quiz_slots(db, data.course_id, data.owner_id, assignments, inserted_pages=data.inserted_pages)
    for link, mat in assignments:
        tasks[link.chapter_id].append({
            **material_item(link, mat), "inline_question_count": len(slots.get((link.chapter_id, mat.id), ())),
        })
    exports, jobs = load_video_state(db, data.course_id, list(data.decks), compact=True)
    videos = [
        deck_video_item(
            data.course_id, deck.material, deck.chapter_ids, playable=deck.audio, total_pages=deck.total,
            accepted_count=deck.accepted, inserted_count=deck.inserted, export=exports.get(mid), active_job=jobs.get(mid), compact=True,
        )
        for mid, deck in data.decks.items()
    ]
    return {"videos": videos, "material_tasks_by_chapter": tasks}
