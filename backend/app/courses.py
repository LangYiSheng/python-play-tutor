from math import isfinite
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.course_content.access import (
    accessible_chapter_ids,
    authorize_activity_with_attempt,
    authorize_classroom,
    authorized_material_chapters,
)
from app.course_content.learning import learning_questions
from app.course_content.presentation import progress_payload, public_question
from app.materials.presentation import material_payload

from .question_types import ASSESSMENT_KINDS
from .question_history import issued_questions
from .auth import current_user
from .characters import presentation
from .course_assistant import activity_npc, policy
from .db import get_db
from .models import (
    Chapter,
    KnowledgePoint,
    Material,
    MaterialChapter,
    Question,
    Submission,
    User,
)

router = APIRouter(tags=["courses"])


@router.get("/activities/{activity_id}")
def get_activity(
    activity_id: str, classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]
):
    activity, classroom, attempt = authorize_activity_with_attempt(
        db, user, classroom_id, activity_id, narrow_attempt=True
    )
    kp_ids = activity.content.get("knowledge_point_ids", [])
    points = []
    if kp_ids:
        kp_map = {}
        for start in range(0, len(kp_ids), 400):
            kp_chunk = kp_ids[start : start + 400]
            for kp in db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(kp_chunk))):
                kp_map[kp.id] = kp
        kp_chapter_list = list({kp.chapter_id for kp in kp_map.values()})
        ch_map = {}
        for start in range(0, len(kp_chapter_list), 400):
            ch_chunk = kp_chapter_list[start : start + 400]
            for ch in db.scalars(select(Chapter).where(Chapter.id.in_(ch_chunk))):
                ch_map[ch.id] = ch
        for point_id in kp_ids:
            point = kp_map.get(point_id)
            if not point or point.course_instance_id != activity.course_instance_id:
                raise HTTPException(409, "活动知识点关联无效")
            point_chapter = ch_map.get(point.chapter_id)
            if not point_chapter or point_chapter.course_instance_id != activity.course_instance_id:
                raise HTTPException(409, "活动知识点章节关联无效")
            if point_chapter.owner_id not in {None, classroom.teacher_id} and user.role != "admin":
                raise HTTPException(403, "知识点章节不属于当前班级发布范围")
            if point.owner_id not in {None, classroom.teacher_id} and user.role != "admin":
                raise HTTPException(403, "知识点不属于当前班级发布范围")
            points.append(
                {
                    "id": point.id,
                    "title": point.title,
                    "chapter_id": point.chapter_id,
                    "source": {"kc_code": point.content.get("kc_code"), "page_ids": point.content.get("page_refs", [])},
                }
            )

    from .assessments import assessment_progress_payload
    from .practice_rounds import activity_detail, assigned_questions, latest, best_stars, fixed_objectives
    from .chapter_tasks.stars import coding_progress

    extra = {}
    if activity.kind == "practice" and activity.content.get("practice_kind", "objective") == "objective":
        row = latest(db, user.id, classroom_id, activity.id)
        questions = assigned_questions(db, row, classroom.course_id) if row else []
        extra = activity_detail(db, user, classroom_id, activity, row, questions)
        if not row and extra["practice_mode"] == "fixed":
            questions = fixed_objectives(db, activity, classroom)
    elif activity.kind == "assessment" and user.role == "student" and attempt and attempt.state == "submitted":
        historical: dict[str, Question] = {}
        att_qids = list(attempt.question_ids or ())
        for start in range(0, len(att_qids), 400):
            q_chunk = att_qids[start : start + 400]
            for q in db.scalars(
                select(Question)
                .where(
                    Question.id.in_(q_chunk),
                    Question.course_instance_id == activity.course_instance_id,
                )
                .execution_options(include_deleted=True)
            ):
                historical[q.id] = q
        questions = [historical[key] for key in att_qids if key in historical and historical[key].kind in ASSESSMENT_KINDS]
    else:
        questions = learning_questions(db, activity, classroom.teacher_id)

    if activity.kind == "assessment":
        if user.role == "student" and attempt and attempt.state in {"submitted", "reopened"}:
            # Reopened sheets have a mix of frozen answers and newly issued questions.
            bound = attempt.submission_ids or {}
            issued = {
                qid: revision for sid, qid, revision in db.execute(
                    select(Submission.id, Submission.question_id, Submission.question_revision).where(
                        Submission.id.in_(bound.values()), Submission.user_id == user.id,
                        Submission.classroom_id == classroom_id, Submission.activity_id == activity.id,
                    )
                ) if sid == bound.get(qid)
            }
            refs = [(q.id, issued.get(q.id, q.definition_revision)) for q in questions]
            questions = issued_questions(db, refs, {q.id: q for q in questions})
        progress = assessment_progress_payload(
            db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
        )
    else:
        progress = progress_payload(db, user, classroom_id, activity)
        if activity.content.get("practice_kind") == "programming":
            _, coding = coding_progress(db, user.id, classroom_id, activity, questions)
            extra = {"practice_mode": "fixed", "best_stars": best_stars(db,user.id,classroom_id,activity), "coding_progress": coding}

    payload = {
        "id": activity.id,
        "chapter_id": activity.chapter_id,
        "title": activity.title,
        "kind": activity.kind,
        "npc_key": activity.npc_key,
        "role": presentation(db, classroom_id, activity_npc(db, classroom_id, activity)),
        "assistant_allowed": activity.kind != "assessment" and policy(db, classroom_id)["enabled"],
        "progress": progress,
        "knowledge_point_ids": kp_ids,
        "knowledge_points": points,
        **extra,
        "questions": [public_question(q) for q in questions],
    }
    return payload


@router.get("/activities/{activity_id}/progress")
def get_progress(
    activity_id: str, classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]
):
    activity, classroom, attempt = authorize_activity_with_attempt(
        db, user, classroom_id, activity_id, narrow_attempt=True
    )
    if activity.kind == "assessment":
        from .assessments import assessment_progress_payload

        progress = assessment_progress_payload(
            db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
        )
    else:
        progress = progress_payload(db, user, classroom_id, activity)
    return {**progress, "participation_only": activity.kind in {"lesson", "reading"}}


@router.get("/materials/{material_id}")
def get_material(
    material_id: int, classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]
):
    classroom = authorize_classroom(db, user, classroom_id)
    material = db.get(Material, material_id)
    if not material:
        raise HTTPException(404, "资料不存在")
    chapter_ids = authorized_material_chapters(db, user, classroom_id, material, classroom=classroom)
    return material_payload(db, material, chapter_ids=chapter_ids)


@router.get("/library")
def library(classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    classroom = authorize_classroom(db, user, classroom_id)
    allowed_chapters = accessible_chapter_ids(db, user, classroom)
    if not allowed_chapters:
        return []
    mat_stmt = select(
        Material.id,
        Material.title,
        Material.kind,
        Material.status,
        MaterialChapter.chapter_id,
        case((Material.kind == "video", Material.content), else_=None).label("video_content"),
    ).join(MaterialChapter, MaterialChapter.material_id == Material.id).where(
        Material.course_instance_id == classroom.course_id,
        Material.deleted_at.is_(None),
        MaterialChapter.chapter_id.in_(allowed_chapters),
    )
    if user.role != "admin":
        mat_stmt = mat_stmt.where(Material.owner_id.is_(None) | (Material.owner_id == classroom.teacher_id))
    results = {}
    for r in db.execute(mat_stmt.order_by(Material.id, MaterialChapter.chapter_id)):
        if r.id in results:
            results[r.id]["chapter_ids"].append(r.chapter_id)
            continue
        duration = (
            r.video_content.get("duration_seconds")
            if r.kind == "video" and isinstance(r.video_content, dict)
            else None
        )
        if (
            r.kind != "video"
            or type(duration) not in (int, float)
            or (type(duration) is float and not isfinite(duration))
            or duration <= 0
        ):
            duration = None
        results[r.id] = {
            "id": r.id,
            "title": r.title,
            "chapter_id": r.chapter_id,
            "chapter_ids": [r.chapter_id],
            "kind": r.kind,
            "status": r.status,
            "duration_seconds": duration,
        }
    return list(results.values())
