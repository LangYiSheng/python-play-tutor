"""Resolve material-scoped content and edit inserted pages under the course lock."""

from collections import defaultdict
from functools import cached_property
import re
from typing import AbstractSet, Iterable, TypeVar

from fastapi import HTTPException
from sqlalchemy import Select, select, update
from sqlalchemy.orm import Session

from app.course_content.presentation import public_question
from app.course_studio.knowledge_service import _resolved_point_sources
from app.models import CourseInstance, KnowledgePoint, Material, Question, QuestionKnowledgePoint, QuestionSecret, User
from app.narration.repository import page_map

from . import contracts as c
from .models import MaterialExerciseAttempt, MaterialInsertedPage

T = TypeVar("T", bound=c.Request)


_EXERCISE_TITLE_SUFFIX_RE = re.compile(r"\s*[·•\-—]?\s*随堂(?:练习|检验|测验)?$")


def _title_stem(title: str) -> str:
    return _EXERCISE_TITLE_SUFFIX_RE.sub("", (title or "").strip()).strip()


def validate(model: type[T], data: dict[str, object]) -> T:
    from pydantic import ValidationError

    try:
        return model.model_validate(data)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_input=False, include_context=False)) from exc


def public(q: Question) -> c.PublicQuestion:
    # Whitelist objective fields. Old imported source metadata can contain arbitrary JSON.
    return c.PublicQuestion.model_validate(public_question(q, include_interactive=False))


class Catalog:
    def __init__(self, db: Session, material: Material, viewer: User) -> None:
        self.db = db
        self.material = material
        if material.course_instance_id is None:
            raise HTTPException(404, "资料未关联课程")
        self.course_id = material.course_instance_id
        course = db.get(CourseInstance, self.course_id)
        if course is None:
            raise HTTPException(404, "课程不存在")
        self.owner_id = course.teacher_id
        if viewer.id != self.owner_id:
            teacher = db.get(User, course.teacher_id)
            if teacher is None:
                raise HTTPException(404, "课程负责人不存在")
            viewer = teacher
        self.viewer = viewer
        self.numbers = set(page_map(material))

    def check_page(self, page_no: int) -> None:
        if page_no not in self.numbers:
            raise HTTPException(422, "页码不属于本课件")

    @cached_property
    def _page_no_by_ref(self) -> dict[int, int]:
        out: dict[int, int] = {}
        for no, page in page_map(self.material).items():
            ref = page.get("id")
            if type(ref) is int and ref > 0:
                out[ref] = no
        return out

    def question_page_no(self, q: Question) -> int | None:
        src = q.source if isinstance(q.source, dict) else {}
        mid = src.get("material_id")
        pno = src.get("page_no")
        if type(pno) is int and pno in self.numbers and (mid is None or mid == self.material.id):
            return pno
        if mid is None and isinstance(src.get("page_ids"), list):
            for ref in src["page_ids"]:
                if type(ref) is int and ref in self._page_no_by_ref:
                    return self._page_no_by_ref[ref]
        return None

    def public_question(self, q: Question) -> c.PublicQuestion:
        return c.PublicQuestion.model_validate(
            {**public_question(q, include_interactive=False), "source_page_no": self.question_page_no(q)}
        )

    @cached_property
    def points(self) -> dict[int, KnowledgePoint]:
        stmt = select(KnowledgePoint).where(
            KnowledgePoint.course_instance_id == self.course_id,
            KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == self.owner_id),
        )
        return {point.id: point for point in self.db.scalars(stmt)}

    def point(self, point_id: int | None) -> KnowledgePoint | None:
        if point_id is None:
            return None
        if point_id not in self.points:
            raise HTTPException(422, "知识点不属于当前课程")
        return self.points[point_id]

    @cached_property
    def segments(self) -> list[c.Segment]:
        from app.course_content.knowledge_graph import page_refs, source_pages

        mat = self.material
        by_stable = {mat.stable_id: mat} if mat.stable_id else {}
        # Imported page IDs can collide across materials. Resolve this course's matching IDs once.
        local_refs = page_refs([p.get("id") for p in page_map(mat).values()])
        resolved_refs = source_pages(self.db, self.course_id, self.viewer, local_refs)
        sections = []
        for point in self.points.values():
            sources = _resolved_point_sources(self.db, self.course_id, self.viewer, point, by_stable, {mat.id: mat}, resolved_refs=resolved_refs)
            pages = sorted({no for src in sources for no in src["pages"] if no in self.numbers})
            if pages:
                meta = (point.content or {}).get("course_studio") or {}
                sections.append(
                    c.Segment(
                        knowledge_point_id=point.id,
                        title=point.title,
                        section=str(meta.get("section") or "") if isinstance(meta, dict) else "",
                        pages=pages,
                        start_page=pages[0],
                        end_page=pages[-1],
                    )
                )
        return sorted(sections, key=lambda s: (s.start_page, s.knowledge_point_id))

    def question_query(self) -> Select[Question]:
        stmt = (
            select(Question)
            .join(QuestionSecret)
            .where(
                Question.course_instance_id == self.course_id,
                Question.status == "ready",
                Question.kind.in_(c.OBJECTIVE_KINDS),
                Question.deleted_at.is_(None),
            )
        )
        return stmt.where(Question.owner_id.is_(None) | (Question.owner_id == self.owner_id))

    def questions(self, ids: Iterable[str]) -> dict[str, Question]:
        return {q.id: q for q in self.db.scalars(self.question_query().where(Question.id.in_(set(ids))))}

    def describe(self, questions: Iterable[Question]) -> dict[str, c.TeacherQuestion]:
        rows = list(questions)
        links: dict[str, list[int]] = defaultdict(list)
        for qid, kid in self.db.execute(
            select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id)
            .where(QuestionKnowledgePoint.question_id.in_([q.id for q in rows]))
            .order_by(QuestionKnowledgePoint.knowledge_point_id)
        ):
            if kid in self.points:
                links[qid].append(kid)
        return {
            q.id: c.TeacherQuestion(
                **self.public_question(q).model_dump(),
                status=q.status,
                difficulty=str(q.source.get("difficulty") or ""),
                explanation=str(q.source.get("explanation") or ""),
                knowledge_point_ids=links[q.id],
            )
            for q in rows
        }

    def candidates(self, point_id: int | None, kind: str | None, search: str, limit: int) -> c.Candidates:
        self.point(point_id)
        stmt = self.question_query()
        if kind:
            stmt = stmt.where(Question.kind == kind)
        if term := search.strip():
            stmt = stmt.where(Question.title.icontains(term, autoescape=True) | Question.prompt.icontains(term, autoescape=True))
        if point_id is not None:
            matched = (
                select(QuestionKnowledgePoint.question_id)
                .where(QuestionKnowledgePoint.question_id == Question.id, QuestionKnowledgePoint.knowledge_point_id == point_id)
                .exists()
            )
            stmt = stmt.order_by(matched.desc())
        questions = self.describe(self.db.scalars(stmt.order_by(Question.id).limit(limit)))
        return c.Candidates(
            items=[c.Candidate(**q.model_dump(), matched_knowledge_point=point_id in q.knowledge_point_ids) for q in questions.values()]
        )

    def pages(self) -> list[MaterialInsertedPage]:
        p = MaterialInsertedPage
        return list(
            self.db.scalars(
                select(p)
                .where(p.course_instance_id == self.course_id, p.material_id == self.material.id)
                .order_by(p.after_page_no, p.sort_order, p.id)
            )
        )

    def page(self, page_id: int) -> MaterialInsertedPage:
        page = self.db.scalar(
            select(MaterialInsertedPage).where(
                MaterialInsertedPage.id == page_id,
                MaterialInsertedPage.course_instance_id == self.course_id,
                MaterialInsertedPage.material_id == self.material.id,
            )
        )
        if page is None:
            raise HTTPException(404, "本课件中没有该插页")
        return page

    def info(self, page: MaterialInsertedPage) -> c.PageInfo:
        info = c.PageInfo.model_validate(page)
        point = self.points.get(page.knowledge_point_id) if page.knowledge_point_id is not None else None
        info.knowledge_point_title = point.title if point else None
        return info

    def items(self, pages: list[MaterialInsertedPage]) -> list[c.InsertedPageItem]:
        questions = self.describe(self.questions(q for p in pages for q in p.config.get("question_ids", [])).values())
        items = []
        for p in pages:
            ids = p.config.get("question_ids", [])
            items.append(
                c.InsertedPageItem(
                    **self.info(p).model_dump(),
                    config=c.ExerciseConfig.model_validate(p.config),
                    questions=[questions[i] for i in ids if i in questions],
                    missing_question_ids=[i for i in ids if i not in questions],
                )
            )
        return items

    def listing(self) -> c.InsertedPages:
        return c.InsertedPages(material_id=self.material.id, total_pages=len(self.numbers), items=self.items(self.pages()))

    def save(self, data: c.CreatePage, user: User, page: MaterialInsertedPage | None = None) -> MaterialInsertedPage:
        self.check_page(data.after_page_no)
        point = self.point(data.knowledge_point_id)
        review = data.review_page_no
        if review is None:
            review = (
                next((s.start_page for s in self.segments if s.knowledge_point_id == data.knowledge_point_id), data.after_page_no)
                if point
                else data.after_page_no
            )
        self.check_page(review)
        ids = data.config.question_ids
        if set(ids) != self.questions(ids).keys():
            raise HTTPException(422, "请选择本课程有判题依据的可用客观题")
        if page is None:
            page = MaterialInsertedPage(course_instance_id=self.course_id, material_id=self.material.id, created_by=user.id)
            self.db.add(page)
        page.after_page_no = data.after_page_no
        page.sort_order = data.sort_order
        page.block_type = data.block_type
        page.title = data.title.strip() or (f"{point.title} · 随堂练习" if point else f"第 {data.after_page_no} 页随堂练习")
        page.knowledge_point_id = data.knowledge_point_id
        page.review_page_no = review
        page.required = data.required
        page.config = {"question_ids": ids}
        self.db.flush()
        return page

    def recommendations(self, size: int, required: bool) -> c.Recommendations:
        pages = [p for p in self.pages() if p.block_type == "exercise"]
        configs = self.db.scalars(
            select(MaterialInsertedPage.config)
            .join(Material)
            .where(
                MaterialInsertedPage.course_instance_id == self.course_id,
                MaterialInsertedPage.block_type == "exercise",
                Material.course_instance_id == self.course_id,
                Material.deleted_at.is_(None),
            )
        )
        used = {qid for config in configs for qid in config.get("question_ids", [])}
        point_ids = [s.knowledge_point_id for s in self.segments]
        linked = select(QuestionKnowledgePoint.question_id).where(QuestionKnowledgePoint.knowledge_point_id.in_(point_ids))
        eligible = self.describe(self.db.scalars(self.question_query().where(Question.id.in_(linked)).order_by(Question.id)))
        by_point: dict[int, list[c.TeacherQuestion]] = defaultdict(list)
        for q in eligible.values():
            for kid in q.knowledge_point_ids:
                by_point[kid].append(q)
        seg_start_by_kp = {s.knowledge_point_id: s.start_page for s in self.segments}
        result = []
        for s in self.segments:
            pool = [
                q
                for q in by_point[s.knowledge_point_id]
                if (q.source_page_no is None or q.source_page_no <= s.end_page)
                and not any(
                    other_kid != s.knowledge_point_id and seg_start_by_kp.get(other_kid, 0) > s.end_page
                    for other_kid in q.knowledge_point_ids
                )
            ]
            available = len(pool)
            selected: list[c.TeacherQuestion] = []
            while pool and len(selected) < size:
                kinds = {q.kind for q in selected}
                q = min(pool, key=lambda item: (item.id in used, item.kind in kinds, item.id))
                selected.append(q)
                pool.remove(q)
            used.update(q.id for q in selected)
            result.append(
                c.Recommendation(
                    knowledge_point_id=s.knowledge_point_id,
                    knowledge_point_title=s.title,
                    section=s.section,
                    pages=s.pages,
                    after_page_no=s.end_page,
                    review_page_no=s.start_page,
                    title=f"{s.title} · 随堂练习",
                    required=required,
                    already_exists=any(p.knowledge_point_id == s.knowledge_point_id or p.after_page_no == s.end_page for p in pages),
                    available_ready_count=available,
                    recommended_questions=selected,
                    needs_ai_generation=available < size,
                )
            )
        return c.Recommendations(material_id=self.material.id, has_knowledge_points=bool(self.segments), recommendations=result)

    def deduplicate(self) -> c.CleanupResult:
        pages = [p for p in self.pages() if p.block_type == "exercise"]
        if not pages:
            return c.CleanupResult(removed=0, realigned=0, items=self.listing().items)
        seg_by_kp = {s.knowledge_point_id: s for s in self.segments}
        seg_by_stem = {s.title.strip(): s for s in self.segments if s.title.strip()}
        live_q = self.questions({qid for p in pages for qid in p.config.get("question_ids", [])})
        groups: dict[tuple[object, ...], list[MaterialInsertedPage]] = defaultdict(list)
        for p in pages:
            seg = seg_by_kp.get(p.knowledge_point_id) if p.knowledge_point_id is not None else None
            if seg is None and p.knowledge_point_id is None:
                seg = seg_by_stem.get(_title_stem(p.title))
            key: tuple[object, ...] = (
                ("kp", seg.knowledge_point_id)
                if seg is not None
                else ("slot", p.after_page_no, _title_stem(p.title) or p.title.strip())
            )
            groups[key].append(p)

        removed = 0
        realigned = 0
        for key, group_pages in groups.items():
            seg = seg_by_kp.get(int(key[1])) if key[0] == "kp" and isinstance(key[1], int) else None

            def _rank(item: MaterialInsertedPage) -> tuple[bool, bool, int, bool, int]:
                qids = [
                    qid
                    for qid in item.config.get("question_ids", [])
                    if qid in live_q
                    and (
                        seg is None
                        or (q_no := self.question_page_no(live_q[qid])) is None
                        or q_no <= seg.end_page
                    )
                ]
                return (
                    seg is not None and item.knowledge_point_id == seg.knowledge_point_id,
                    seg is not None and item.after_page_no == seg.end_page,
                    len(qids),
                    bool(item.required),
                    item.id,
                )

            keeper = max(group_pages, key=_rank)
            aligned_this = False
            if seg is not None:
                stem_matches = _title_stem(keeper.title) == seg.title.strip()
                if keeper.knowledge_point_id != seg.knowledge_point_id:
                    keeper.knowledge_point_id = seg.knowledge_point_id
                    aligned_this = True
                if keeper.after_page_no != seg.end_page and (keeper.after_page_no not in seg.pages or stem_matches):
                    keeper.after_page_no = seg.end_page
                    aligned_this = True
                if keeper.review_page_no != seg.start_page and (
                    keeper.review_page_no is None or keeper.review_page_no not in seg.pages or stem_matches
                ):
                    keeper.review_page_no = seg.start_page
                    aligned_this = True
            if any(dup.required for dup in group_pages) and not keeper.required:
                keeper.required = True
            if aligned_this:
                realigned += 1
            for dup in group_pages:
                if dup.id != keeper.id:
                    remove_page(self.db, dup)
                    removed += 1
        self.db.flush()
        return c.CleanupResult(removed=removed, realigned=realigned, items=self.listing().items)

    def clear_all(self) -> c.CleanupResult:
        pages = self.pages()
        for p in pages:
            remove_page(self.db, p)
        self.db.flush()
        return c.CleanupResult(removed=len(pages), realigned=0, items=[])


def remove_page(db: Session, page: MaterialInsertedPage) -> None:
    db.execute(update(MaterialExerciseAttempt).where(MaterialExerciseAttempt.inserted_page_id == page.id).values(inserted_page_id=None))
    db.delete(page)


def detach_questions(db: Session, page: MaterialInsertedPage, removed_ids: AbstractSet[str]) -> None:
    ids = page.config.get("question_ids", [])
    if page.block_type != "exercise" or removed_ids.isdisjoint(ids):
        return
    remaining = [qid for qid in ids if qid not in removed_ids]
    if remaining:
        page.config = {**page.config, "question_ids": remaining}
    else:
        remove_page(db, page)
