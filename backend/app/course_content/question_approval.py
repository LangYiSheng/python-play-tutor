"""Validate and approve existing questions with one course lock and one commit."""

from collections import defaultdict
from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.case_contracts import is_v2
from app.case_evidence import prepared_answer
from app.course_content.question_contracts import QuestionApprovalInput, QuestionInput
from app.course_content.review_catalog import visible
from app.models import (
    ActivityQuestion,
    Chapter,
    KnowledgePoint,
    Material,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    User,
)
from app.question_usages import inserted_page_question_ids
from app.teacher_scope import commit_content, teacher_instance_id


def approve_questions(db: Session, user: User, course_id: int, body: QuestionApprovalInput) -> dict[str, Any]:
    instance = teacher_instance_id(db, user, course_id, exclusive=True)
    ids = list(dict.fromkeys(body.question_ids))
    editable = select(Question).where(
        Question.course_instance_id == instance, Question.deleted_at.is_(None), Question.id.in_(ids)
    )
    if user.role != "admin":
        editable = editable.where(Question.owner_id == user.id)
    rows = {q.id: q for q in db.scalars(editable.order_by(Question.id).with_for_update())}

    # Preserve all existing links. Refuse a stale, deleted or foreign reference instead
    # of silently dropping it while rebuilding a teacher-facing payload.
    chapters: dict[str, list[int]] = defaultdict(list)
    points: dict[str, list[int]] = defaultdict(list)
    invalid: set[str] = set()
    for qid, chapter_id in db.execute(
        select(QuestionChapter.question_id, Chapter.id)
        .outerjoin(Chapter, and_(Chapter.id == QuestionChapter.chapter_id, *visible(Chapter, instance, user)))
        .where(QuestionChapter.question_id.in_(rows))
    ):
        if chapter_id is None:
            invalid.add(qid)
        else:
            chapters[qid].append(chapter_id)
    for qid, pid, chapter_id in db.execute(
        select(QuestionKnowledgePoint.question_id, KnowledgePoint.id, KnowledgePoint.chapter_id)
        .outerjoin(KnowledgePoint, and_(KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id,
                                      *visible(KnowledgePoint, instance, user)))
        .where(QuestionKnowledgePoint.question_id.in_(rows))
    ):
        if pid is None or chapter_id not in chapters[qid]:
            invalid.add(qid)
        else:
            points[qid].append(pid)

    sources = {q.source.get("material_id") for q in rows.values() if type(q.source.get("material_id")) is int}
    pages = {
        mid: {page.get("page_no") for page in content.get("pages", []) if isinstance(page, dict) and type(page.get("page_no")) is int}
        for mid, content in db.execute(
            select(Material.id, Material.content)
            .where(*visible(Material, instance, user), Material.id.in_(sources)).with_for_update()
        )
    } if sources else {}
    secrets = {s.question_id: s for s in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(rows)))}
    # Fixed activities and inserts should never reference unavailable questions.
    # Leave inconsistent legacy rows to the full editor with its amendment checks.
    bound = set(db.scalars(select(ActivityQuestion.question_id).where(ActivityQuestion.question_id.in_(rows))))
    bound.update(inserted_page_question_ids(db, instance))
    approved: list[str] = []
    errors: list[dict[str, str]] = []
    for qid in ids:
        question = rows.get(qid)
        try:
            if question is None:
                raise ValueError("题目不可用或无权审核")
            if question.status != body.expected_status:
                raise ValueError("题目状态已变更，请刷新后重试")
            if qid in invalid or qid in bound:
                raise ValueError("请在编辑器核对章节、知识点和活动引用")
            source = question.source
            if "material_id" in source:
                mid = source["material_id"]
                if type(mid) is not int or mid not in pages:
                    raise ValueError("题目来源资料不可用")
                if "page_no" in source and (type(source["page_no"]) is not int or source["page_no"] not in pages[mid]):
                    raise ValueError("题目来源页必须属于所选资料")
            secret = secrets.get(qid)
            QuestionInput.model_validate({
                **{key: getattr(question, key) for key in QuestionInput.model_fields if hasattr(Question, key)},
                "chapter_ids": chapters[qid],
                "knowledge_point_ids": points[qid],
                "answer": secret.answer if secret else None,
                "hidden_cases": secret.hidden_cases if secret else [],
                "status": "ready",
            })
            if is_v2(question.structure) and secret:
                secret.answer = prepared_answer(question.kind, question.structure, secret.answer, instance, ready=True)
        except HTTPException as exc:
            errors.append({"id": qid, "detail": exc.detail})
        except ValidationError as exc:
            errors.append({"id": qid, "detail": "题目配置无效：" + exc.errors()[0]["msg"]})
        except ValueError as exc:
            errors.append({"id": qid, "detail": str(exc)})
        else:
            question.status = "ready"
            approved.append(qid)
    if approved:
        commit_content(db, instance)
    return {"approved_ids": approved, "errors": errors}
