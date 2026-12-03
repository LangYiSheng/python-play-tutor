from collections import defaultdict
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
from app.course_content.resources import learning_materials, resource_payload
from app.materials.presentation import material_payload

from .auth import current_user
from .characters import presentation
from .course_assistant import activity_npc, policy
from .db import get_db
from .models import (
    Chapter,
    KnowledgePoint,
    Material,
    MaterialChapter,
    PracticeSession,
    Question,
    User,
)

router = APIRouter(tags=["courses"])


@router.get("/activities/{activity_id}")
def get_activity(
    activity_id: str, classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]
):
    activity, classroom, attempt = authorize_activity_with_attempt(
        db, user, classroom_id, activity_id, load_resources=True, narrow_attempt=True
    )
    materials = learning_materials(db, activity) if activity.resources else {}
    mat_chapter_ids: dict[int, list[int]] = defaultdict(list)
    if materials:
        for material in materials.values():
            if material.deleted_at is not None or material.course_instance_id != classroom.course_id:
                raise HTTPException(403, "内容不属于当前班级课程")
            if material.owner_id not in {None, classroom.teacher_id} and user.role != "admin":
                raise HTTPException(403, "无权访问其他班级教师资料")
        allowed_chapters = accessible_chapter_ids(db, user, classroom)
        if allowed_chapters:
            for mid, cid in db.execute(
                select(MaterialChapter.material_id, MaterialChapter.chapter_id)
                .where(MaterialChapter.material_id.in_(list(materials)))
                .order_by(MaterialChapter.chapter_id)
            ):
                if cid in allowed_chapters:
                    mat_chapter_ids[mid].append(cid)
        for material in materials.values():
            if not mat_chapter_ids.get(material.id):
                raise HTTPException(403, "资料未关联当前班级可访问的已发布章节或活动")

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
    from .practice_sessions import assigned_questions, open_session

    personal = bool(activity.kind == "practice" and activity.content.get("practice_rules") and user.role == "student")
    created_session = False
    if personal:
        existing_session = db.get(PracticeSession, (user.id, classroom_id, activity.id), populate_existing=True)
        if existing_session is None:
            open_session(db, user, classroom_id, activity)
            created_session = True
        questions = assigned_questions(db, user, classroom_id, activity)
    elif activity.kind == "assessment" and user.role == "student" and attempt and attempt.state in {"submitted", "legacy"}:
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
        questions = [historical[key] for key in att_qids if key in historical and historical[key].kind != "interactive"]
    else:
        questions = learning_questions(db, activity, classroom.teacher_id)

    if activity.kind == "assessment":
        progress = assessment_progress_payload(
            db, user, classroom_id, activity, attempt=attempt, teacher_id=classroom.teacher_id
        )
    else:
        progress = progress_payload(db, user, classroom_id, activity)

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
        "resources": [
            {
                **resource_payload(row),
                "material": material_payload(
                    db,
                    materials[row.material_id],
                    chapter_ids=mat_chapter_ids[row.material_id],
                ),
            }
            for row in activity.resources
        ],
        "questions": [public_question(q) for q in questions],
    }
    if created_session:
        db.commit()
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
        case((Material.kind == "video", Material.content), else_=None).label("video_content"),
    ).where(
        Material.course_instance_id == classroom.course_id,
        Material.deleted_at.is_(None),
    )
    if user.role != "admin":
        mat_stmt = mat_stmt.where(Material.owner_id.is_(None) | (Material.owner_id == classroom.teacher_id))
    mat_rows = list(db.execute(mat_stmt.order_by(Material.id)).all())
    if not mat_rows:
        return []
    mat_ids = [r.id for r in mat_rows]
    chapters_by_mid: dict[int, list[int]] = defaultdict(list)
    for mid, cid in db.execute(
        select(MaterialChapter.material_id, MaterialChapter.chapter_id)
        .where(MaterialChapter.material_id.in_(mat_ids), MaterialChapter.chapter_id.in_(allowed_chapters))
        .order_by(MaterialChapter.chapter_id)
    ):
        chapters_by_mid[mid].append(cid)
    results = []
    for r in mat_rows:
        cids = chapters_by_mid.get(r.id)
        if not cids:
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
        results.append(
            {
                "id": r.id,
                "title": r.title,
                "chapter_id": cids[0],
                "chapter_ids": cids,
                "kind": r.kind,
                "status": r.status,
                "duration_seconds": duration,
            }
        )
    return results
