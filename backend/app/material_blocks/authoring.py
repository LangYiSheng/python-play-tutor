"""Generate ephemeral drafts, then validate and persist the teacher's reviewed questions."""

from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from app.course_content.question_contracts import QuestionInput
from app.course_studio import adapter, exercise_store
from app.course_studio.engine import exercises
from app.models import Chapter, MaterialChapter, Question, QuestionChapter, QuestionKnowledgePoint, QuestionSecret, User
from app.teacher_scope import scoped_key

from . import contracts as c
from .service import Catalog


def chapter_ids(cat: Catalog) -> list[int]:
    stmt = select(Chapter.id).join(MaterialChapter).where(MaterialChapter.material_id == cat.material.id, Chapter.course_instance_id == cat.course_id)
    if cat.viewer.role != "admin":
        stmt = stmt.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == cat.viewer.id))
    ids = list(cat.db.scalars(stmt.order_by(Chapter.order_index, Chapter.id)))
    if not ids:
        raise HTTPException(422, "请先将课件关联到课程章节")
    return ids


def generate(cat: Catalog, body: c.DraftRequest) -> c.Drafts:
    reason = adapter.authoring_unavailable_reason(cat.db)
    if reason:
        raise HTTPException(409, reason)
    point = cat.point(body.knowledge_point_id)
    chapters = chapter_ids(cat)
    if body.after_page_no is not None:
        cat.check_page(body.after_page_no)
    selected = set(body.page_nos or [])
    if point and not selected:
        seg_pages = {n for s in cat.segments if s.knowledge_point_id == point.id for n in s.pages}
        if not seg_pages:
            raise HTTPException(422, "该知识点在本课件中没有页码，请指定出题页码")
        capped = {n for n in seg_pages if body.after_page_no is None or n <= body.after_page_no}
        selected = capped or seg_pages
    for no in selected:
        cat.check_page(no)
    pages = [
        p
        for p in adapter.material_pages(cat.db, cat.material)
        if (not selected or p["page_no"] in selected) and p["page_no"] in cat.numbers and str(p.get("text") or "").strip()
    ]
    if not pages:
        raise HTTPException(422, "所选课件页没有可用于出题的文本")
    counts = (body.counts or c.Counts(single=2)).model_dump()
    llm = adapter.build_llm_client(cat.db)
    point_ids = [point.id] if point else []
    knowledge = {"sections": [{"points": [{"title": point.title, "pages": sorted(selected)}]}]} if point else None
    # All authorized inputs are in memory. Release the shared course lock during inference.
    cat.db.rollback()
    try:
        result = exercises.generate_exercises_from_pages(
            pages,
            llm,
            counts=counts,
            difficulty={"easy": "foundational", "balanced": "balanced", "hard": "challenging"}[body.difficulty],
            knowledge=knowledge,
            allow_short_answer=False,
            single_blank_only=True,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"随堂生题失败：{exc}") from exc
    used_pages = {p["page_no"] for p in pages}
    drafts = []
    raw_questions = result.get("questions") or []
    for raw in raw_questions:
        if not isinstance(raw, dict):
            continue
        kind = exercises.canonical_type(str(raw.get("type") or ""))
        if counts.get(kind, 0) <= 0:
            continue
        temp_id = str(uuid4())
        try:
            data = exercise_store.convert_generated_to_reborn(
                raw, stable_id=temp_id, chapter_id=chapters[0], knowledge_point_ids=point_ids, source={}
            )
            if not data:
                continue
            q = QuestionInput.model_validate({**data, "status": "ready"}, strict=True)
            no = int(raw.get("page") or raw.get("page_no") or 0)
            if no not in used_pages and len(used_pages) == 1:
                no = next(iter(used_pages))
            draft = c.Draft.model_validate(
                {
                    **q.model_dump(include={"title", "kind", "prompt", "options", "answer"}),
                    "temp_id": temp_id,
                    "page_no": no if no in used_pages else None,
                    "difficulty": str(raw.get("difficulty") or ""),
                    "explanation": str(raw.get("explanation") or ""),
                }
            )
        except (ValueError, TypeError):
            continue
        drafts.append(draft)
        counts[kind] -= 1
    if not drafts:
        details = "；".join(str(n) for n in result.get("notes", []) if n)
        raise HTTPException(502, details or "模型未生成符合题型与答案校验的客观题")
    return c.Drafts(drafts=drafts, skipped=len(raw_questions) - len(drafts))


def approve(cat: Catalog, user: User, body: c.Approve) -> c.Approval:
    point = cat.point(body.knowledge_point_id)
    chapters = chapter_ids(cat) if point or body.approved_questions else []
    if point and point.chapter_id not in chapters:
        raise HTTPException(422, "所选知识点不属于当前课件关联的章节")
    page = cat.page(body.inserted_page_id) if body.inserted_page_id is not None else None
    existing = list(dict.fromkeys(body.existing_question_ids))
    if not 1 <= len(existing) + len(body.approved_questions) <= 5:
        raise HTTPException(422, "每页随堂练习须选择 1 至 5 道不同题目")
    created = []
    for reviewed in body.approved_questions:
        if reviewed.page_no is not None:
            cat.check_page(reviewed.page_no)
        resolved_page_no = reviewed.page_no if reviewed.page_no is not None else body.after_page_no
        stable = f"ai-{uuid4().hex}"
        try:
            q = QuestionInput.model_validate(
                {
                    **reviewed.model_dump(exclude={"explanation", "difficulty", "page_no"}),
                    "id": stable,
                    "source_type": "ai_generated",
                    "status": "ready",
                    "chapter_ids": chapters,
                    "knowledge_point_ids": [point.id] if point else [],
                    "source": {
                        "material_id": cat.material.id,
                        "page_no": resolved_page_no,
                        "explanation": reviewed.explanation,
                        **({"difficulty": reviewed.difficulty} if reviewed.difficulty else {}),
                    },
                },
                strict=True,
            )
        except ValidationError as exc:
            raise HTTPException(422, exc.errors(include_input=False, include_context=False)) from exc
        row = Question(
            id=scoped_key(cat.course_id, "question", stable),
            stable_id=stable,
            course_instance_id=cat.course_id,
            owner_id=cat.owner_id,
            source_type=q.source_type,
            status=q.status,
            title=q.title,
            prompt=q.prompt,
            kind=q.kind,
            options=q.options,
            source=q.source,
        )
        cat.db.add(row)
        cat.db.flush()
        cat.db.add(QuestionSecret(question_id=row.id, answer=q.answer, hidden_cases=[]))
        cat.db.add_all(QuestionChapter(question_id=row.id, chapter_id=cid) for cid in chapters)
        if point:
            cat.db.add(QuestionKnowledgePoint(question_id=row.id, knowledge_point_id=point.id))
        created.append(row)
    data = c.CreatePage(
        **body.model_dump(include=set(c.PageFields.model_fields)),
        sort_order=page.sort_order if page else 0,
        config=c.ExerciseConfig(question_ids=existing + [q.id for q in created]),
    )
    saved = cat.save(data, user, page)
    return c.Approval(created_questions=list(cat.describe(created).values()), inserted_page=cat.items([saved])[0])
