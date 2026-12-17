"""Course mistake analytics over formal submissions and inline exercise receipts."""
from collections import defaultdict
from dataclasses import dataclass, field
from types import SimpleNamespace

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Chapter, KnowledgePoint, Question, QuestionChapter, QuestionKnowledgePoint, QuestionSecret
from app.code_compare import comparison_example, has_comparison_example
from app.code_input import input_example
from app.code_order import order_example
from app.question_types import CORE_OBJECTIVE_KINDS, answer_value, boolean_key
from app.question_history import load_versions

from .analytics_contracts import (
    MistakeInclude,
    MistakesReport,
    MistakeSort,
    ObjectiveAnswer,
    Page,
    PointQuestionRef,
    RoomScopeName,
    Source,
    SourceFilter,
    WeakPoint,
    WrongQuestion,
)
from .analytics_scope import Scope, course_scope, paginate
from .mistake_metrics import PairMeasures, point_sort_key, question_sort_key, rate
from .mistake_pairs import (
    SOURCES,
    ContextRow,
    PairState,
    collect_appended,
    collect_contexts,
    merge_pair,
    positive_page,
)


def _teacher_objective_answer(kind: str, raw: object, structure: dict[str, object] | None) -> ObjectiveAnswer:
    """Return the standard answer for objective questions on teacher-only mistake details."""
    if kind == "code_input":
        return input_example(raw)
    if kind == "code_order" and structure and isinstance(raw, dict) and (raw.get("orders") or raw.get("reference_order")):
        return order_example(SimpleNamespace(structure=structure), raw)
    if kind == "code_compare" and isinstance(raw, dict) and has_comparison_example(raw):
        return comparison_example(raw)
    if kind not in CORE_OBJECTIVE_KINDS or raw is None:
        return None
    val = answer_value(raw)
    if kind == "boolean":
        val = boolean_key(val)
        return val if isinstance(val, bool) else None
    if kind == "single_choice":
        return val if isinstance(val, str) and val.strip() else None
    if kind == "multiple_choice":
        if isinstance(val, list):
            items = [item for item in val if isinstance(item, str) and item.strip()]
            return items or None
        return None
    if isinstance(val, str) and val.strip():
        return val
    if isinstance(val, list):
        items = [item for item in val if isinstance(item, str) and item.strip()]
        return items or None
    return None


@dataclass
class Locations:
    pages: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    reviews: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    inline_pages: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))

    def add(self, mid: int | None, page: int | None, source: Source, review: int | None) -> None:
        if mid is not None:
            pages = self.pages[mid]
            if page is not None:
                pages.add(page)
            if source == "inline" and page is not None:
                self.inline_pages[mid].add(page)
            if review is not None:
                self.reviews[mid].add(review)

    def material_id(self) -> int | None:
        return min(self.inline_pages or self.pages, default=None)


def _resolve_chapters(
    row: ContextRow,
    kids: set[int],
    points: dict[int, tuple[str, int, bool]],
    q_chapters: set[int],
    scope: Scope,
) -> set[int]:
    if row.chapter is not None:
        return {row.chapter}
    material_chapters = set(scope.material_chapters.get(row.material, [])) if row.material is not None else set()
    point_chapters = {points[k][1] for k in kids}
    return (
        (point_chapters & material_chapters)
        or (q_chapters & material_chapters)
        or material_chapters
        or point_chapters
        or q_chapters
    )


def _empty_report(
    course_id: int,
    classroom_id: int | None,
    scope: Scope,
    source: SourceFilter,
    page: int,
    size: int,
) -> MistakesReport:
    empty = PairMeasures()
    return {
        "course_id": course_id,
        "classroom_id": classroom_id,
        "scope": scope.room_scope.scope,
        "source": source,
        "classrooms": scope.classrooms,
        "chapters": [ch for cid, ch in scope.chapters.items() if cid in scope.current_chapters],
        "knowledge_points": [],
        "questions": {"total": 0, "page": page, "size": size, "items": []},
        "summary": {
            "total_attempts": 0,
            "total_wrong_attempts": 0,
            "overall_error_rate": 0.0,
            "affected_students": 0,
            "wrong_question_count": 0,
            "weak_kp_count": 0,
            "by_source": empty.by_source_summary(),
            "students": 0,
            "question_count": 0,
            "first_wrong_students": 0,
            "unresolved_students": 0,
            "point_count": 0,
            "unresolved_kp_count": 0,
            "unlinked_question_count": 0,
            "rates": empty.overall.to_rates(),
            "by_source_rates": empty.by_source_rates(),
        },
    }


def mistake_details(
    db: Session,
    course_id: int,
    classroom_id: int | None,
    source: SourceFilter,
    chapter_id: int | None,
    knowledge_point_id: int | None,
    search: str,
    page: int,
    size: int,
    *,
    room_scope: RoomScopeName = "all",
    include: MistakeInclude = "all",
    sort: MistakeSort = "unresolved",
) -> MistakesReport:
    scope = course_scope(db, course_id, classroom_id, room_scope)
    if not scope.room_scope.ids:
        return _empty_report(course_id, classroom_id, scope, source, page, size)

    contexts = collect_contexts(db, course_id, scope.room_scope, scope.materials, source)
    appended_rows = collect_appended(db, course_id, scope.room_scope) if source in ("all", "practice") else []

    raw_term = search.strip()
    term = raw_term.casefold()

    questions: dict[str, SimpleNamespace] = {}
    for qid, title, kind, q_source, deleted_at, revision in db.execute(
        select(Question.id, Question.title, Question.kind, Question.source, Question.deleted_at, Question.definition_revision)
        .where(Question.course_instance_id == course_id)
        .execution_options(include_deleted=True)
    ):
        questions[qid] = SimpleNamespace(
            id=qid,
            title=title,
            kind=kind,
            source=q_source if isinstance(q_source, dict) else {},
            retired=deleted_at is not None,
            revision=revision,
        )

    prompt_matched_qids: set[str] = set()
    if term and questions:
        prompt_matched_qids.update(
            db.scalars(
                select(Question.id)
                .where(
                    Question.course_instance_id == course_id,
                    Question.prompt.icontains(raw_term, autoescape=True),
                )
                .execution_options(include_deleted=True)
            )
        )

    points: dict[int, tuple[str, int, bool]] = {
        pid: (title, cid, deleted_at is not None)
        for pid, title, cid, deleted_at in db.execute(
            select(KnowledgePoint.id, KnowledgePoint.title, KnowledgePoint.chapter_id, KnowledgePoint.deleted_at)
            .where(KnowledgePoint.course_instance_id == course_id)
            .execution_options(include_deleted=True)
        )
        if cid in scope.chapters
    }

    links: dict[str, set[int]] = defaultdict(set)
    for qid, pid in db.execute(
        select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id)
        .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
        .where(KnowledgePoint.course_instance_id == course_id)
        .execution_options(include_deleted=True)
    ):
        if pid in points and qid in questions:
            links[qid].add(pid)

    q_chapters_map: dict[str, set[int]] = defaultdict(set)
    for qid, cid in db.execute(
        select(QuestionChapter.question_id, QuestionChapter.chapter_id)
        .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
        .where(Chapter.course_instance_id == course_id)
        .execution_options(include_deleted=True)
    ):
        if cid in scope.chapters and qid in questions:
            q_chapters_map[qid].add(cid)

    # Counts remain grouped by question identity. Show the latest edition with a
    # recorded mistake, never a replacement answer that no learner was graded on.
    wrong_editions: dict[str, int] = {}
    for context in contexts:
        if context.wrong_revision is not None and context.qid in questions:
            if chapter_id is None or context.chapter in (None, chapter_id):
                wrong_editions[context.qid] = max(context.wrong_revision, wrong_editions.get(context.qid, 0))
    changed = [(key, rev or 1) for key, rev in wrong_editions.items() if (rev or 1) != questions[key].revision]
    historical = load_versions(db, changed)
    for (key, rev), version in historical.items():
        old = version.public_payload
        # Pre-upgrade attempts had no versioned chapter, point or material links.
        # Keep their historical report attribution policy, never use a later key.
        legacy = not wrong_editions[key]
        questions[key] = SimpleNamespace(
            id=key, title=old["title"], kind=old["kind"], revision=rev, retired=questions[key].retired,
            source=questions[key].source if legacy else old["source"],
        )
        if not legacy:
            links[key] = set(version.knowledge_point_ids).intersection(points)
            q_chapters_map[key] = set(version.chapter_ids).intersection(scope.chapters)
        if term:
            prompt_matched_qids.discard(key)
            if term in old["prompt"].casefold():
                prompt_matched_qids.add(key)

    overall = PairMeasures()
    per_question: dict[str, PairMeasures] = defaultdict(PairMeasures)
    per_point: dict[int, PairMeasures] = defaultdict(PairMeasures)

    pairs: dict[tuple[int, str, int | None], PairState] = {}
    source_pairs: dict[tuple[int, str, int | None, Source], PairState] = {}
    pair_points: dict[tuple[int, str, int | None], set[int]] = defaultdict(set)
    source_pair_points: dict[tuple[int, str, int | None, Source], set[int]] = defaultdict(set)

    question_points: dict[str, set[int]] = defaultdict(set)
    question_chapters: dict[str, set[int]] = defaultdict(set)
    point_questions: dict[int, set[str]] = defaultdict(set)
    point_locations: dict[int, Locations] = defaultdict(Locations)
    question_locations: dict[str, Locations] = defaultdict(Locations)
    filter_chapters = scope.current_chapters.copy()

    for row in contexts:
        q = questions.get(row.qid)
        if q is None:
            continue
        kids = {row.point} if row.point is not None and row.point in points else set(links[q.id])
        chapter_ids = _resolve_chapters(row, kids, points, q_chapters_map[q.id], scope)
        if row.wrong:
            filter_chapters.update(chapter_ids)
        if chapter_id is not None:
            if chapter_id not in chapter_ids:
                continue
            kids = {k for k in kids if points[k][1] == chapter_id}

        raw_mid = row.material if row.material is not None else q.source.get("material_id")
        mid = raw_mid if type(raw_mid) is int and raw_mid in scope.materials else None
        anchor = row.anchor or positive_page(q.source.get("page_no"))

        overall.add_raw(row.source, row.user_id, row.attempts, row.wrong)
        per_question[q.id].add_raw(row.source, row.user_id, row.attempts, row.wrong)
        question_points[q.id].update(kids)
        question_chapters[q.id].update(chapter_ids)
        question_locations[q.id].add(mid, anchor, row.source, row.review)

        pair_key = (row.user_id, q.id, row.chapter)
        merge_pair(pairs, pair_key, row)
        pair_points[pair_key].update(kids)

        sp_key = (*pair_key, row.source)
        merge_pair(source_pairs, sp_key, row)
        source_pair_points[sp_key].update(kids)

        for kid in kids:
            per_point[kid].add_raw(row.source, row.user_id, row.attempts, row.wrong)
            point_questions[kid].add(q.id)
            point_locations[kid].add(mid, anchor, row.source, row.review)

    for _uid, qid, app_cid in appended_rows:
        q = questions.get(qid)
        if q is None:
            continue
        if chapter_id is not None and app_cid != chapter_id:
            continue
        overall.appended += 1
        per_question[qid].appended += 1
        if app_cid is not None and app_cid in scope.chapters:
            question_chapters[qid].add(app_cid)
        q_kids = set(links[qid])
        if chapter_id is not None:
            q_kids = {k for k in q_kids if points[k][1] == chapter_id}
        question_points[qid].update(q_kids)
        for kid in q_kids:
            per_point[kid].appended += 1

    for (uid, qid, pair_cid), state in pairs.items():
        overall.add_pair(uid, qid, state)
        per_question[qid].add_pair(uid, qid, state)
        for kid in pair_points[(uid, qid, pair_cid)]:
            per_point[kid].add_pair(uid, qid, state)

    for (uid, qid, pair_cid, src), state in source_pairs.items():
        overall.add_source_pair(src, state)
        per_question[qid].add_source_pair(src, state)
        for kid in source_pair_points[(uid, qid, pair_cid, src)]:
            per_point[kid].add_source_pair(src, state)

    all_question_items: list[WrongQuestion] = []
    question_by_id: dict[str, WrongQuestion] = {}
    for qid, measures in per_question.items():
        if not measures.overall.pairs or not (
            measures.wrong.total() or measures.overall.unresolved_pairs or measures.appended
        ):
            continue
        q = questions[qid]
        loc = question_locations[qid]
        mid = loc.material_id()
        question_cid = chapter_id or next((c for c in scope.chapters if c in question_chapters[qid]), None)
        item: WrongQuestion = {
            **measures.counts(),
            "question_id": qid,
            "question_revision": q.revision,
            "title": q.title,
            "kind": q.kind,
            "retired": q.retired,
            "prompt": "",
            "options": [],
            "structure": None,
            "answer": None,
            "difficulty": str(q.source.get("difficulty") or ""),
            "explanation": str(q.source.get("explanation") or ""),
            "chapter_id": question_cid,
            "chapter_title": scope.chapters[question_cid]["title"] if question_cid is not None else None,
            "knowledge_points": [{"id": k, "title": points[k][0]} for k in sorted(question_points[qid])],
            "material_id": mid,
            "material_title": scope.materials[mid] if mid is not None else None,
            "page_no": min(loc.inline_pages.get(mid) or loc.pages[mid], default=None) if mid is not None else None,
            "accepted_learners": len(measures.accepted_learners),
            "appended_count": measures.appended,
            "sources": [s for s in SOURCES if measures.attempts[s] or (s == "practice" and measures.appended)],
            "by_source": measures.by_source_counts(),
            "low_sample": measures.low_sample,
            "first_wrong_learners": len(measures.first_wrong_students),
            "unresolved_learners": len(measures.unresolved_students),
            "corrected_learners": len(measures.corrected_students),
            "rates": measures.overall.to_rates(),
            "by_source_rates": measures.by_source_rates(),
        }
        all_question_items.append(item)
        question_by_id[qid] = item

    wrong_question_count = sum(item["wrong_attempts"] > 0 for item in all_question_items)
    unlinked_question_count = sum(not item["knowledge_points"] for item in all_question_items)

    filtered_questions: list[WrongQuestion] = []
    for item in all_question_items:
        qid = item["question_id"]
        kp_ids = question_points[qid]
        if knowledge_point_id == 0:
            if kp_ids:
                continue
        elif knowledge_point_id is not None and knowledge_point_id not in kp_ids:
            continue
        if term and qid not in prompt_matched_qids:
            q = questions[qid]
            mid = item["material_id"]
            haystacks = (
                qid,
                q.title,
                *(points[k][0] for k in kp_ids),
                scope.materials.get(mid, "") if mid is not None else "",
            )
            if not any(term in value.casefold() for value in haystacks):
                continue
        filtered_questions.append(item)

    filtered_questions.sort(key=lambda item: question_sort_key(item, sort))
    paged_questions: Page[WrongQuestion]
    if include == "points":
        paged_questions = {"total": len(filtered_questions), "page": 1, "size": size, "items": []}
    else:
        paged_questions = paginate(filtered_questions, page, size)
        page_items = paged_questions["items"]
        if page_items:
            page_qids = [item["question_id"] for item in page_items]
            private_history = load_versions(db, [ref for ref in historical if ref[0] in page_qids], private=True)
            detail_map = {
                row.id: row for row in db.execute(
                    select(Question.id, Question.prompt, Question.options, Question.structure, QuestionSecret.answer)
                    .outerjoin(QuestionSecret, QuestionSecret.question_id == Question.id)
                    .where(Question.course_instance_id == course_id, Question.id.in_(page_qids))
                    .execution_options(include_deleted=True)
                )
            }
            for item in page_items:
                snapshot = private_history.get((item["question_id"], item["question_revision"]))
                if snapshot is not None:
                    old = snapshot.public_payload
                    item["prompt"], item["options"], item["structure"] = old["prompt"], old["options"], old["structure"]
                    item["answer"] = _teacher_objective_answer(item["kind"], snapshot.private_payload["answer"], item["structure"])
                    if wrong_editions[item["question_id"]]:
                        item["explanation"] = str(snapshot.private_payload.get("explanation") or "")
                    continue
                detail = detail_map.get(item["question_id"])
                if detail is None:
                    continue
                item["prompt"] = detail.prompt
                item["options"] = detail.options
                item["structure"] = detail.structure
                item["answer"] = _teacher_objective_answer(item["kind"], detail.answer, detail.structure)

    all_points: list[WeakPoint] = []
    weak_kp_count = 0
    unresolved_kp_count = 0
    for kid, measures in per_point.items():
        if not measures.overall.pairs:
            continue
        if measures.wrong.total() > 0:
            weak_kp_count += 1
        unresolved_learners = len(measures.unresolved_students)
        if unresolved_learners > 0:
            unresolved_kp_count += 1
        if include == "questions":
            continue
        title, point_chapter_id, retired = points[kid]
        chapter_info = scope.chapters[point_chapter_id]
        loc = point_locations[kid]
        mid = loc.material_id()
        pages = sorted(loc.pages[mid] | loc.reviews[mid]) if mid is not None else []
        related_wrong = [
            question_by_id[qid]
            for qid in point_questions[kid]
            if qid in question_by_id and question_by_id[qid]["wrong_attempts"] > 0
        ]
        related_wrong.sort(key=lambda q: question_sort_key(q, "unresolved"))
        top_questions: list[PointQuestionRef] = [
            {
                "question_id": q["question_id"],
                "title": q["title"],
                "kind": q["kind"],
                "learners": q["learners"],
                "unresolved_learners": q["unresolved_learners"],
                "first_pass_rate": q["rates"]["first_pass_rate"],
            }
            for q in related_wrong[:3]
        ]
        all_points.append(
            {
                **measures.counts(),
                "knowledge_point_id": kid,
                "knowledge_point_title": title,
                "chapter_id": point_chapter_id,
                "chapter_title": chapter_info["title"],
                "chapter_order": chapter_info["order_index"],
                "retired": retired,
                "low_sample": measures.low_sample,
                "material_id": mid,
                "material_title": scope.materials[mid] if mid is not None else None,
                "pages": pages,
                "review_page_no": min(loc.reviews[mid], default=pages[0] if pages else None) if mid is not None else None,
                "question_count": len(point_questions[kid]),
                "wrong_question_count": len(related_wrong),
                "first_wrong_learners": len(measures.first_wrong_students),
                "unresolved_learners": unresolved_learners,
                "mastered_learners": len(measures.students) - unresolved_learners,
                "by_source": {s: measures.wrong[s] for s in SOURCES},
                "rates": measures.overall.to_rates(),
                "by_source_rates": measures.by_source_rates(),
                "top_questions": top_questions,
            }
        )
    all_points.sort(key=point_sort_key)

    total_attempts = overall.attempts.total()
    total_wrong = overall.wrong.total()
    point_count = sum(1 for measures in per_point.values() if measures.overall.pairs > 0)
    return {
        "course_id": course_id,
        "classroom_id": classroom_id,
        "scope": scope.room_scope.scope,
        "source": source,
        "classrooms": scope.classrooms,
        "chapters": [ch for cid, ch in scope.chapters.items() if cid in filter_chapters],
        "knowledge_points": [] if include == "questions" else all_points,
        "questions": paged_questions,
        "summary": {
            "total_attempts": total_attempts,
            "total_wrong_attempts": total_wrong,
            "overall_error_rate": rate(total_wrong, total_attempts),
            "affected_students": len(overall.wrong_learners),
            "wrong_question_count": wrong_question_count,
            "weak_kp_count": weak_kp_count,
            "by_source": overall.by_source_summary(),
            "students": len(overall.students),
            "question_count": len(overall.questions),
            "first_wrong_students": len(overall.first_wrong_students),
            "unresolved_students": len(overall.unresolved_students),
            "point_count": point_count,
            "unresolved_kp_count": unresolved_kp_count,
            "unlinked_question_count": unlinked_question_count,
            "rates": overall.overall.to_rates(),
            "by_source_rates": overall.by_source_rates(),
        },
    }
