"""Resolve material-scoped content and edit inserted pages under the course lock."""

from collections import defaultdict
from collections.abc import Iterable, Set as AbstractSet
from functools import cached_property
from itertools import batched
import random
import re
from typing import Any, cast

from fastapi import HTTPException
from sqlalchemy import Select, func, select, update
from sqlalchemy.orm import Session

from app.course_content.presentation import public_question
from app.course_studio.knowledge_service import resolved_point_sources
from app.models import (
    Activity,
    ActivityQuestion,
    Chapter,
    CourseInstance,
    KnowledgePoint,
    Material,
    PracticeRound,
    PracticeRoundItem,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    TownPreviewStudent,
    User,
)
from app.practice_rules import allocate_initial, candidate_pool
from app.progress_reset import delete_rows
from app.question_usages import question_usages
from app.narration.repository import page_map

from . import contracts as c
from .models import MaterialExerciseAttempt, MaterialInsertedPage

_EXERCISE_TITLE_SUFFIX_RE = re.compile(r"\s*[·•\-—]?\s*随堂(?:练习|检验|测验)?$")


def _title_stem(title: str) -> str:
    return _EXERCISE_TITLE_SUFFIX_RE.sub("", (title or "").strip()).strip()


def validate[T: c.Request](model: type[T], data: dict[str, object]) -> T:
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
        self.actor = viewer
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
        from app.course_content.page_references import page_refs, source_pages

        mat = self.material
        by_stable = {mat.stable_id: mat} if mat.stable_id else {}
        # Imported page IDs can collide across materials. Resolve this course's matching IDs once.
        local_refs = page_refs([p.get("id") for p in page_map(mat).values()])
        resolved_refs = source_pages(self.db, self.course_id, self.viewer, local_refs)
        sections = []
        for point in self.points.values():
            sources = resolved_point_sources(self.db, self.course_id, self.viewer, point, by_stable, {mat.id: mat}, resolved_refs=resolved_refs)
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

    def question_query(self) -> Select[Any]:
        from app.practice_rules import eligible_questions

        stmt = eligible_questions(self.course_id, allow_inserted_page_usage=True).join(QuestionSecret).where(Question.kind.in_(c.OBJECTIVE_KINDS))
        return cast(Select[Any], stmt.where(Question.owner_id.is_(None) | (Question.owner_id == self.owner_id)))

    def selectable_question_query(self, *, keep_ids: Iterable[str] = ()) -> Select[Any]:
        """Questions eligible for new/edited inline exercise selection (excludes practice-only and practice-bound)."""
        stmt = self.question_query()
        keep = set(keep_ids)
        practice_bound = (
            select(ActivityQuestion.question_id)
            .join(Activity, Activity.id == ActivityQuestion.activity_id)
            .where(
                Activity.course_instance_id == self.course_id,
                Activity.kind == "practice",
                Activity.deleted_at.is_(None),
            )
        )
        usage = Question.source["usage"].as_string()
        if keep:
            stmt = stmt.where(
                Question.id.in_(sorted(keep))
                | ((usage.is_(None) | (usage != "practice")) & Question.id.not_in(practice_bound))
            )
        else:
            stmt = stmt.where(
                (usage.is_(None) | (usage != "practice")),
                Question.id.not_in(practice_bound),
            )
        return stmt

    def questions(self, ids: Iterable[str]) -> dict[str, Question]:
        stmt = self.question_query()
        return {q.id: q for chunk in batched(set(ids), 500) for q in self.db.scalars(stmt.where(Question.id.in_(chunk)))}

    def selectable_questions(self, ids: Iterable[str], *, keep_ids: Iterable[str] = ()) -> dict[str, Question]:
        stmt = self.selectable_question_query(keep_ids=keep_ids)
        return {q.id: q for chunk in batched(set(ids), 500) for q in self.db.scalars(stmt.where(Question.id.in_(chunk)))}

    def question_point_ids(self, question_ids: Iterable[str]) -> dict[str, list[int]]:
        links: dict[str, list[int]] = defaultdict(list)
        stmt = select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id).order_by(QuestionKnowledgePoint.knowledge_point_id)
        for chunk in batched(question_ids, 500):
            for qid, kid in self.db.execute(stmt.where(QuestionKnowledgePoint.question_id.in_(chunk))):
                links[qid].append(kid)
        return links

    def describe(self, questions: Iterable[Question], links: dict[str, list[int]] | None = None) -> dict[str, c.TeacherQuestion]:
        rows = list(questions)
        usage = question_usages(self.db, self.course_id, self.actor, (q.id for q in rows))
        if links is None:
            links = self.question_point_ids([q.id for q in rows])
        return {
            q.id: c.TeacherQuestion(
                **self.public_question(q).model_dump(),
                **usage[q.id],
                status=q.status,
                difficulty=str(q.source.get("difficulty") or ""),
                explanation=str(q.source.get("explanation") or ""),
                knowledge_point_ids=[kid for kid in links.get(q.id, []) if kid in self.points],
            )
            for q in rows
        }

    def candidates(self, point_id: int | None, kind: str | None, search: str, limit: int) -> c.Candidates:
        self.point(point_id)
        stmt = self.selectable_question_query()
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

    def page_title(self, data: c.PageFields) -> str:
        point = self.point(data.knowledge_point_id)
        return data.title.strip() or (f"{point.title} · 随堂练习" if point else f"第 {data.after_page_no} 页随堂练习")

    def resolve_batch_target(self, item: c.RecommendedPage | c.Approve, saved_ids: set[int]) -> MaterialInsertedPage | None:
        target: MaterialInsertedPage | None = None
        if item.inserted_page_id is not None:
            target = self.page(item.inserted_page_id)
            if target.block_type != "exercise":
                raise HTTPException(422, "所选插页不是随堂练习")
        else:
            p = MaterialInsertedPage
            pages = select(p).where(p.course_instance_id == self.course_id, p.material_id == self.material.id, p.block_type == "exercise")
            title = self.page_title(item)
            bound = list(self.db.scalars(pages.where(p.knowledge_point_id == item.knowledge_point_id))) if item.knowledge_point_id is not None else []
            if len(bound) == 1:
                target = bound[0]
            else:
                candidates = bound or self.db.scalars(pages.where(p.knowledge_point_id.is_(None), p.after_page_no == item.after_page_no))
                exact = [page for page in candidates if page.after_page_no == item.after_page_no and page.title.strip() == title]
                if len(exact) > 1 or (bound and not exact):
                    raise HTTPException(409, "存在多张随堂练习页，请明确指定要更新的插页")
                target = exact[0] if exact else None
        if target is not None and target.id in saved_ids:
            raise HTTPException(409, "批量保存中存在多个条目指向同一张随堂练习页，请检查后重试")
        return target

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
        keep_ids = set(page.config.get("question_ids", ())) if page is not None and isinstance(page.config, dict) else set()
        if set(ids) != self.selectable_questions(ids, keep_ids=keep_ids).keys():
            raise HTTPException(422, "请选择本课程有判题依据且未用于练习或测验的可用客观题")
        added = set(ids) - keep_ids
        stale_preview_rounds: list[str] = []
        if added:
            active_rounds = select(PracticeRound.id).where(
                PracticeRound.mode != "arena",
                PracticeRound.status == "in_progress",
                PracticeRound.id.in_(select(PracticeRoundItem.round_id).where(PracticeRoundItem.question_id.in_(added))),
            )
            preview_users = select(TownPreviewStudent.student_user_id)
            if self.db.scalar(active_rounds.where(~PracticeRound.user_id.in_(preview_users)).limit(1)):
                raise HTTPException(409, "题目已进入学生练习题单，不能选入随堂练习")
            stale_preview_rounds = list(self.db.scalars(active_rounds.where(PracticeRound.user_id.in_(preview_users))))
        with self.db.begin_nested():
            if stale_preview_rounds:
                delete_rows(self.db, PracticeRound, PracticeRound.id.in_(stale_preview_rounds))
            if page is None:
                page = MaterialInsertedPage(course_instance_id=self.course_id, material_id=self.material.id, created_by=user.id)
                self.db.add(page)
            page.after_page_no = data.after_page_no
            page.sort_order = data.sort_order
            page.block_type = data.block_type
            page.title = self.page_title(data)
            page.knowledge_point_id = data.knowledge_point_id
            page.review_page_no = review
            page.config = {"question_ids": ids}
            self.db.flush()
            if added:
                chapters = select(QuestionChapter.chapter_id).where(QuestionChapter.question_id.in_(added))
                points = set(self.db.scalars(select(QuestionKnowledgePoint.knowledge_point_id).where(QuestionKnowledgePoint.question_id.in_(added))))
                practices = list(
                    self.db.scalars(
                        select(Activity).where(
                            Activity.course_instance_id == self.course_id,
                            Activity.chapter_id.in_(chapters),
                            Activity.kind == "practice",
                            Activity.deleted_at.is_(None),
                        )
                    )
                )
                for practice in practices:
                    rules = (practice.content or {}).get("practice_rules")
                    if rules is None or (practice.content or {}).get("published", True) is False:
                        continue
                    goal_kp_ids = [goal["knowledge_point_id"] for goal in rules.get("goals", [])]
                    if points.isdisjoint(goal_kp_ids):
                        continue
                    point_titles = (
                        {
                            pt.id: pt.title
                            for pt in self.db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(goal_kp_ids)))
                        }
                        if goal_kp_ids
                        else {}
                    )
                    try:
                        allocate_initial(rules, candidate_pool(self.db, practice), shuffle=False, point_titles=point_titles)
                    except ValueError as exc:
                        raise HTTPException(
                            409,
                            f"选入随堂练习会导致已发布知识点练习「{practice.title}」题量不足：{exc}",
                        ) from exc
        return page

    def recommendations(self, size: int, *, randomize: bool = False) -> c.Recommendations:
        pages = [p for p in self.pages() if p.block_type == "exercise"]
        point_ids = {s.knowledge_point_id for s in self.segments}
        kp_pages: dict[int, list[MaterialInsertedPage]] = defaultdict(list)
        unassigned: dict[int, list[MaterialInsertedPage]] = defaultdict(list)
        for page in pages:
            if page.knowledge_point_id is None:
                unassigned[page.after_page_no].append(page)
            else:
                kp_pages[page.knowledge_point_id].append(page)
        bound_ids = {qid for p in pages for qid in p.config.get("question_ids", [])}
        wanted = set(bound_ids)
        for chunk in batched(point_ids, 500):
            wanted.update(self.db.scalars(select(QuestionKnowledgePoint.question_id).where(QuestionKnowledgePoint.knowledge_point_id.in_(chunk))))
        rows = sorted(self.selectable_questions(wanted, keep_ids=bound_ids).values(), key=lambda q: q.id)
        selectable_ids = set(self.selectable_questions(wanted).keys())
        links = self.question_point_ids([q.id for q in rows])
        eligible = self.describe(rows, links)
        used = {qid for qid, question in eligible.items() if question.used_in_inserted_page}
        point_order = dict(self.db.execute(
            select(KnowledgePoint.id, Chapter.order_index).join(Chapter, Chapter.id == KnowledgePoint.chapter_id)
            .where(KnowledgePoint.course_instance_id == self.course_id, Chapter.course_instance_id == self.course_id)
        ).all())
        foreign_source_ids = [q.id for q in rows if q.source.get("material_id") not in (None, self.material.id)]
        source_chapters = (select(QuestionChapter.question_id, func.max(Chapter.order_index))
                           .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
                           .where(Chapter.course_instance_id == self.course_id).group_by(QuestionChapter.question_id))
        latest_source_chapter: dict[str, int] = {}
        for id_chunk in batched(foreign_source_ids, 500):
            latest_source_chapter.update(self.db.execute(source_chapters.where(QuestionChapter.question_id.in_(id_chunk))).all())
        by_point: dict[int, list[c.TeacherQuestion]] = defaultdict(list)
        for q in eligible.values():
            if q.id not in selectable_ids:
                continue
            for kid in q.knowledge_point_ids:
                by_point[kid].append(q)
        seg_start_by_kp = {s.knowledge_point_id: s.start_page for s in self.segments}
        result = []
        for s in self.segments:
            matches = kp_pages[s.knowledge_point_id]
            ambiguous = len(matches) > 1
            existing = matches[0] if len(matches) == 1 else None
            if not matches and len(unassigned[s.end_page]) == 1:
                existing = unassigned[s.end_page].pop()
            current_order = point_order.get(s.knowledge_point_id)
            full_pool = [
                q
                for q in by_point[s.knowledge_point_id]
                if (q.source_page_no is None or q.source_page_no <= s.end_page)
                and (current_order is None or (
                    latest_source_chapter.get(q.id, current_order) <= current_order
                    and all(point_order.get(kid, current_order) <= current_order for kid in links[q.id])
                ))
                and not any(
                    other_kid != s.knowledge_point_id and seg_start_by_kp.get(other_kid, 0) > s.end_page
                    for other_kid in q.knowledge_point_ids
                )
            ]
            available = len(full_pool)
            pool = list(full_pool)
            selected: list[c.TeacherQuestion] = []
            while pool and len(selected) < size:
                kinds = {q.kind for q in selected}
                q = min(pool, key=lambda item: (item.id in used, item.kind in kinds, item.id))
                if randomize:
                    bucket = [
                        item for item in pool
                        if (item.id in used) == (q.id in used) and (item.kind in kinds) == (q.kind in kinds)
                    ]
                    q = random.choice(bucket)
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
                    already_exists=existing is not None or ambiguous,
                    ambiguous_existing_pages=ambiguous,
                    existing_page_id=existing.id if existing else None,
                    existing_title=existing.title if existing else None,
                    existing_after_page_no=existing.after_page_no if existing else None,
                    existing_review_page_no=existing.review_page_no if existing else None,
                    existing_questions=[
                        eligible[qid] for qid in existing.config.get("question_ids", []) if qid in eligible
                    ] if existing else [],
                    candidate_questions=full_pool,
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

            def _rank(
                item: MaterialInsertedPage,
                segment: c.Segment | None = seg,
            ) -> tuple[bool, bool, int, int]:
                qids = [
                    qid
                    for qid in item.config.get("question_ids", [])
                    if qid in live_q
                    and (
                        segment is None
                        or (q_no := self.question_page_no(live_q[qid])) is None
                        or q_no <= segment.end_page
                    )
                ]
                return (
                    segment is not None and item.knowledge_point_id == segment.knowledge_point_id,
                    segment is not None and item.after_page_no == segment.end_page,
                    len(qids),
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
