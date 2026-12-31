"""Resolve teacher references and freeze the exact source boundaries of each item.

Only server-resolved content may become evidence. The UI snapshot is opaque to the
worker. A request's page numbers form a private namespace, mapped back before save.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..course_content.page_references import page_refs, source_pages
from ..course_studio import adapter
from ..course_studio.knowledge_service import resolved_point_sources
from ..models import Chapter, KnowledgePoint, Material, MaterialChapter, User

from .intent import (
    correct_choice_count, only_explanation, preserve_answer, preserve_program, requested_examples,
    requested_program, revision_difficulty, wants_target_input,
)
from .models import AuthoringItem

Location = tuple[int, int]
MAX_PAGE_CHARS = 4800
MAX_BATCH_CHARS = 18000
LEGACY_POLICY = "teacher-2026-12-v1"
POLICY_VERSION = "teacher-2026-12-v2"


def digest(value: Any) -> str:
    try:
        raw = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        if b"\\u0000" in raw:
            raise ValueError()
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise HTTPException(422, "命题内容包含不支持的字符或数值") from exc
    return hashlib.sha256(raw).hexdigest()


def visible_pages(db: Session, user: User, course: int, material_id: int) -> list[dict]:
    material = db.scalar(adapter.visible_query(Material, course, user).where(Material.id == material_id))
    if not material or material.status != "ready":
        raise HTTPException(404, "课件不存在、不可用或没有访问权限")
    return _pages(db, material)


def _pages(db: Session, material: Material) -> list[dict]:
    # Only numbered pages in the current source document are valid evidence.
    numbers = {p.get("page_no") for p in (material.content or {}).get("pages", []) if isinstance(p, dict) and type(p.get("page_no")) is int}
    return [
        {"material_id": material.id, "page_no": p["page_no"], "text": p["text"].strip(),
         "revision": digest([material.id, p["page_no"], p["text"]]),
         **({"needs_digest": True} if not p["text"].strip() and material.kind in {"pdf", "presentation"} else {})}
        for p in adapter.material_pages(db, material)
        if p["page_no"] in numbers
    ]


def page_lengths(items: list[AuthoringItem]) -> dict[Location, int]:
    """Dispatch and model input must account for shared pages the same way."""
    lengths: dict[Location, int] = {}
    for item in items:
        for m, n, _, length in item.evidence["pages"]:
            lengths[m, n] = max(lengths.get((m, n), 0), length)
    return lengths


def public_pages(evidence: dict) -> list[dict]:
    """Only locations are sent. Page text and assets still use authorised routes."""
    excerpts = {tuple(x) for x in evidence.get("excerpts", [])}
    focus = {tuple(x) for x in evidence.get("focus", [])}
    return [
        {
            "material_id": m,
            "page_no": n,
            **({"excerpt": True} if (m, n) in excerpts else {}),
            **({"focus": True} if (m, n) in focus else {}),
        }
        for m, n, _, _ in evidence["pages"]
    ]


def _allocate(selected: dict[Location, dict], budget: int, explicit: set[Location]) -> dict[Location, int]:
    """Keep every usable page represented, protecting named pages first.

    The ordinary case (full text fits) never clips a page. Short slides return
    unused space to longer pages. Quoted text is budgeted separately and exactly.
    """
    lengths = {x: len(p["text"]) for x, p in selected.items()}
    if sum(lengths.values()) <= budget:
        return lengths
    grants = {x: min(n, 100) for x, n in lengths.items()}
    left = budget - sum(grants.values())
    if left < 0:
        raise HTTPException(422, "取材页过多，无法保留每页正文。请缩小知识点范围或减少引用")
    for pinned in (True, False):
        ordered = sorted((x for x in lengths if (x in explicit) == pinned), key=lambda x: (lengths[x] - grants[x], x))
        for i, loc in enumerate(ordered):
            take = min(lengths[loc] - grants[loc], left // (len(ordered) - i))
            grants[loc] += take
            left -= take
    return grants


def _chapter_sample(pages: list[Location], key: str) -> list[Location]:
    """Draw one page from each part of an unmapped chapter, stable per slot."""
    if len(pages) <= 8:
        return pages
    seed = int(digest(key)[:8], 16)
    parts = [(i * len(pages) // 8, (i + 1) * len(pages) // 8) for i in range(8)]
    return [pages[start + seed % (stop - start)] for start, stop in parts]


class Sources:
    def __init__(self, db: Session, user: User, course: int):
        self.db = db
        self.user = user
        self.course = course
        self.chapters: dict[int, str] = dict(
            db.execute(adapter.visible_query(Chapter, course, user).with_only_columns(Chapter.id, Chapter.title)).all()
        )
        self.points: dict[int, KnowledgePoint] = {
            p.id: p for p in db.scalars(adapter.visible_query(KnowledgePoint, course, user)) if p.chapter_id in self.chapters
        }
        self.linked: dict[int, list[int]] = defaultdict(list)
        for cid, mid in db.execute(
            select(MaterialChapter.chapter_id, MaterialChapter.material_id)
            .where(MaterialChapter.chapter_id.in_(self.chapters))
            .order_by(MaterialChapter.order_index, MaterialChapter.material_id)
        ):
            self.linked[cid].append(mid)
        self.books: dict[int, Material] = {}
        self.documents: dict[int, dict[int, dict]] = {}
        self.associations: dict[int, list[Location]] = {}
        self.resolved_refs: dict[int, Location] | None = None

    def book(self, mid: int) -> Material:
        if mid not in self.books:
            obj = self.db.scalar(adapter.visible_query(Material, self.course, self.user).where(Material.id == mid, Material.status == "ready"))
            if obj is None:
                raise HTTPException(422, "引用的课件不可用，请重新选择")
            self.books[mid] = obj
        return self.books[mid]

    def pages(self, mid: int) -> dict[int, dict]:
        if mid not in self.documents:
            self.documents[mid] = {p["page_no"]: p for p in _pages(self.db, self.book(mid))}
        return self.documents[mid]

    def chapter_books(self, cid: int) -> dict[int, Material]:
        mids = self.linked[cid]
        if any(mid not in self.books for mid in mids):
            for m in self.db.scalars(
                adapter.visible_query(Material, self.course, self.user).where(Material.id.in_(mids), Material.status == "ready")
            ):
                self.books[m.id] = m
        return {mid: self.books[mid] for mid in mids if mid in self.books}

    def point(self, pid: int) -> KnowledgePoint:
        point = self.points.get(pid)
        if not point:
            raise HTTPException(422, "知识点不可用，请重新选择")
        return point

    def locations(self, pid: int) -> list[Location]:
        if pid not in self.associations:
            point = self.point(pid)
            books = self.chapter_books(point.chapter_id)
            if self.resolved_refs is None:
                refs = {ref for kp in self.points.values() for ref in page_refs((kp.content or {}).get("page_refs"))}
                self.resolved_refs = source_pages(self.db, self.course, self.user, refs)
            sources = resolved_point_sources(
                self.db,
                self.course,
                self.user,
                point,
                {m.stable_id: m for m in books.values() if m.stable_id},
                books,
                resolved_refs=self.resolved_refs,
            )
            self.associations[pid] = [(s["material_id"], no) for s in sources for no in s["pages"]]
        return self.associations[pid]

    def freeze(self, plan: dict, settings: dict, *, legacy: bool = False) -> dict:
        cid = plan["chapter_id"]
        if cid not in self.chapters:
            raise HTTPException(422, "章节不可用，请重新选择")
        point = self.point(plan["point_id"]) if plan.get("point_id") else None
        if point and point.chapter_id != cid:
            raise HTTPException(422, "知识点与题目所属章节不一致")
        mid = settings.get("material_id")
        end: int = plan.get("after_page_no") or 0
        if mid and (mid not in self.linked[cid] or end not in self.pages(mid)):
            raise HTTPException(422, "插入页不属于当前章节课件")

        def allowed(loc: Location) -> bool:
            return not mid or (mid == loc[0] and loc[1] <= end)

        def missing_digest(loc: Location) -> HTTPException:
            return HTTPException(409, f"《{self.book(loc[0]).title}》第 {loc[1]} 页没有可用原文，请在精编课件中补齐原文后再出题")

        missing: Location | None = None
        def usable(loc: Location) -> bool:
            nonlocal missing
            if not allowed(loc):
                return False
            page = self.pages(loc[0]).get(loc[1], {})
            if page.get("needs_digest") and missing is None:
                missing = loc
            return bool(page.get("text"))

        topic = point.title if point else (f"第 {end} 页" if end else self.chapters[cid])
        linked = self.locations(point.id) if point else []
        if mid and linked and not any(allowed(loc) for loc in linked):
            raise HTTPException(422, f"第 {end} 页前尚未讲到「{topic}」，请选择已讲授的知识点")
        candidates = [x for x in linked if usable(x)]
        if mid and usable((mid, end)):
            candidates.insert(0, (mid, end))
        if not candidates and not mid and not linked:
            # Some imported points have no explicit page map. Prefer pages mentioning
            # the topic, without ever searching outside its own chapter.
            terms = re.findall("[a-zA-Z_]{2,}|[一-龥]{2,}", topic.lower())
            ranked = []
            for material in self.chapter_books(cid):
                for no, p in self.pages(material).items():
                    if p.get("needs_digest") and missing is None:
                        missing = (material, no)
                    if p["text"]:
                        score = sum(term in p["text"].lower() for term in terms)
                        ranked.append((-score, (material, no)))
            candidates = [x for _, x in sorted(ranked)]
            if not legacy:
                if point and any(score for score, _ in ranked):
                    candidates = [x for score, x in sorted(ranked) if score][:8]
                else:
                    candidates = _chapter_sample(sorted(candidates), plan["id"])
        selected: dict[Location, dict] = {}
        refs: list[list[Any]] = []
        for group, raw in [("batch", settings.get("refs", [])), ("item", plan.get("refs", [])), ("revise", plan.get("revision_refs", []))]:
            for i, ref in enumerate(raw):
                if ref["kind"] == "point":
                    other = self.point(ref["point_id"])
                    pages = [x for x in self.locations(other.id) if usable(x)]
                    if mid and (other.chapter_id != cid or not pages):
                        raise HTTPException(422, "随堂引用只能使用当前课件已讲授的知识点")
                    if legacy:
                        pages = pages[:2]
                    refs.append([group, i + 1, "point", other.title, pages])
                    for loc in pages:
                        selected[loc] = self.pages(loc[0])[loc[1]]
                else:
                    loc = (ref["material_id"], ref["page_no"])
                    if not usable(loc):
                        if allowed(loc) and self.pages(loc[0]).get(loc[1], {}).get("needs_digest"):
                            raise missing_digest(loc)
                        raise HTTPException(422, "引用页无可用正文或超出当前已讲范围")
                    pg = self.pages(loc[0])[loc[1]]
                    if ref.get("revision") and ref["revision"] != pg["revision"]:
                        raise HTTPException(409, "引用的课件内容已变化，请重新引用")
                    quote = ref.get("quote", "").strip()
                    if quote and quote not in pg["text"]:
                        raise HTTPException(422, "所选原文与课件不符，请重新摘引")
                    refs.append([group, i + 1, ref["kind"], quote, [loc]])
                    selected[loc] = pg
        if legacy:
            # Already-open v1 drafts use their exact original input for conflict checks.
            for loc in candidates[:5]:
                if loc not in selected and sum(min(len(p["text"]), MAX_PAGE_CHARS) for p in selected.values()) < 8000:
                    selected[loc] = self.pages(loc[0])[loc[1]]
        else:
            if not point and not mid:
                candidates.extend(loc for loc in selected if loc[0] in self.linked[cid])
            for loc in candidates:
                selected[loc] = self.pages(loc[0])[loc[1]]
        if not selected:
            if missing:
                raise missing_digest(missing)
            raise HTTPException(422, f"「{topic}」没有可用课件正文，请选择有文字的课件页或补充引用")
        primary = list(dict.fromkeys(x for x in candidates if x in selected))
        if candidates and not primary:
            raise HTTPException(422, "引用资料过多，请为本题保留知识点对应的课件位置")
        # Store identifiers and hashes, never a copy of a chapter in every item.
        extra: dict[str, Any] = {}
        if legacy:
            sizes = {loc: min(MAX_PAGE_CHARS, len(p["text"])) for loc, p in selected.items()}
        else:
            explicit = {x for _, _, kind, _, locs in refs if kind != "point" for x in locs}
            sizes = _allocate(selected, MAX_BATCH_CHARS - sum(len(r[3]) for r in refs), explicit)
            extra["excerpts"] = [list(loc) for loc in sorted(selected) if sizes[loc] < len(selected[loc]["text"])]
            # A per-item page citation takes precedence over the generic angle.
            # References outside the current topic may inform framing, not replace its source.
            for group in ("revise", "item"):
                focus = sorted(
                    {loc for g, _, kind, _, locs in refs if group == g and kind != "point" for loc in locs if loc in (primary or selected)}
                )
                if focus:
                    extra["focus"] = [list(x) for x in focus]
                    break
        records: list[list[Any]] = [[m, n, p["revision"], sizes[m, n]] for (m, n), p in sorted(selected.items())]
        if sum(r[3] for r in records) + sum(len(r[3]) for r in refs) > MAX_BATCH_CHARS:
            raise HTTPException(422, "引用资料过长，请减少引用页或缩短摘引")
        return {
            "topic": topic,
            "pages": records,
            "rules": settings,
            "refs": [[g, i, k, q, [list(x) for x in locs]] for g, i, k, q, locs in refs],
            "primary": [list(x) for x in (primary or list(selected))],
            "policy": LEGACY_POLICY if legacy else POLICY_VERSION,
            **extra,
        }

    def validate(self, item: AuthoringItem) -> None:
        legacy = item.evidence.get("policy") == LEGACY_POLICY
        if self.freeze(item.plan, item.evidence["rules"], legacy=legacy) != item.evidence:
            raise HTTPException(409, "知识点或引用页已变化，请核对最新课件原文和引用后重新出题")

    def prepare(self, items: list[AuthoringItem]) -> tuple[list[dict], list[dict], dict[int, Location], str]:
        settings = items[0].evidence["rules"]
        for item in items:
            self.validate(item)
        lengths = page_lengths(items)
        positions = sorted(lengths)
        many = len({m for m, _ in positions}) > 1
        numbers = {(m, n): i if many else n for i, (m, n) in enumerate(positions, 1)}
        pages = [{"page_no": idx, "text": self.pages(m)[n]["text"][: lengths[m, n]]} for (m, n), idx in numbers.items()]
        slots = []
        rules = [settings["requirements"]]
        for item in items:
            plan = item.plan
            notes = [plan.get("note", "")]
            if item.operation == "revise" and plan.get("revision_history"):
                notes.append("正在连续改题，原题字段是最近一稿。以下是已经执行过的要求，仅保留兼容的约束，不要重复执行。冲突时以本次修改为准。")
                for turn in plan["revision_history"]:
                    notes.append(f"第{turn['round']}轮 {turn['note']}")
            if reason := item.result.get("retry_reason"):
                retry = "请基于原题重新修改" if item.operation == "revise" else "请换一道"
                notes.append(f"上一版未通过校验（{reason}）。{retry}，先求解再确定选项及解析，核对最终答案后只返回定稿。")
            if plan.get("revision_note"):
                notes.append("本次修改要求 " + plan["revision_note"])
            for group, i, _, quote, locations in item.evidence["refs"]:
                if group == "batch" and item != items[0]:
                    continue
                nums = [numbers[tuple(loc)] for loc in locations]
                label = "改题" if group == "revise" else ""
                (rules if group == "batch" else notes).append(f"{label}[引用{i}] 材料 {nums} {quote}")
            slot = {k: plan.get(k) for k in ("id", "chapter_id", "point_id", "kind", "coding_type", "angle")}
            examples = requested_examples(plan)
            if examples:
                slot["example_terms"] = examples
            if requested_program(plan):
                slot["require_snippet"] = True
            if plan["kind"] == "code_input" and wants_target_input(plan.get("revision_note", ""), plan.get("note", "")):
                slot["target_input"] = True
            if plan["kind"] == "multiple_choice":
                slot["correct_count"] = correct_choice_count(
                    plan.get("revision_note", ""), plan.get("note", ""), settings["requirements"],
                )
            slot.update(
                topic=item.evidence["topic"],
                difficulty=settings["difficulty"],
                note="\n".join(filter(None, notes)),
                evidence=[numbers[tuple(loc)] for loc in item.evidence.get("focus", item.evidence["primary"])],
                context_pages=[numbers[m, n] for m, n, _, _ in item.evidence["pages"]],
            )
            if item.operation == "replace":
                slot["replace"] = True
            if item.operation == "revise":
                base = item.result.get("suggestion") or item.result
                original = base["question"]
                note = plan.get("revision_note", "")
                previous = original.get("source", {}).get("difficulty", "")
                slot["difficulty"] = revision_difficulty(note, previous, settings["difficulty"])
                current = revision_difficulty("", previous, settings["difficulty"])
                if slot["difficulty"] != current:
                    slot["change_level"] = "down" if current == "hard" or slot["difficulty"] == "easy" else "up"
                slot["keep_answer"] = preserve_answer(note)
                if only_explanation(note):
                    slot["locked_question"] = original
                    slot["edit_scope"] = "explanation"
                elif (original["kind"] == "fill" and slot["keep_answer"]
                      and (examples or re.search(r"场景|情境|背景", note))):
                    # The original gap, program and expected value stay together.
                    slot["locked_question"] = original
                    slot["edit_scope"] = "scene"
                elif original["kind"] in {"code_order", "code_compare", "code_input", "python"} and preserve_program(note):
                    # Never serialize this record into a model message. It is used only
                    # when assembling and rechecking the new draft on the server.
                    slot["locked_question"] = original
                    slot["edit_scope"] = (
                        "scene" if examples or any(k in note for k in ("场景", "情境", "比喻", "背景"))
                        else "explanation" if "解析" in note and "题干" not in note else "wording"
                    )
                # If the first rewrite lost an object used in the choices, a
                # requested new setting can frame the intact problem instead.
                slot["frame_original"] = bool(slot["keep_answer"] and item.result.get("retry_reason") and examples)
                # Replace only an introduction added by this workflow. Never
                # guess whether a teacher's own opening sentence is removable.
                intro = base.get("scene_intro")
                if (slot.get("edit_scope") == "scene" and intro
                        and original["prompt"].startswith(intro + "\n\n")):
                    original = {**original, "prompt": original["prompt"][len(intro) + 2:]}
                    slot["locked_question"] = original
                slot["question"] = {key: original.get(key) for key in ("title", "prompt", "options", "samples", "starter_code", "structure")}
            slots.append(slot)
        return slots, pages, {v: k for k, v in numbers.items()}, "\n".join(filter(None, rules))
