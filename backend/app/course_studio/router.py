"""HTTP routes for Course Studio teacher authoring workspace."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.materials.delivery import stream_storage_key
from ..auth import require_teacher
from ..material_blocks import batch_jobs
from ..db import get_db
from ..models import User, uid
from ..teacher_scope import teacher_instance_id
from . import (
    activity_assembly_service,
    activity_plan,
    exam_service,
    exercise_service,
    jobs,
    knowledge_service,
    paper_service,
    script_export_service,
    video_export_service,
)
from .contracts import (
    ActivityAssemblyCategory,
    ActivityAssemblyDraftsRequest,
    ActivityAssemblyDraftsResponse,
    ActivityAssemblyMode,
    ActivityAssemblyPreviewRequest,
    ActivityAssemblyPreviewResponse,
    ActivityDifficultyFilter,
    ActivityInventoryResponse,
    ActivityPlanRequest,
    ActivityPlanResponse,
    ActivityReplacementCandidatesRequest,
    ActivityReplacementCandidatesResponse,
    CodingExerciseGenerateRequest,
    CourseVideosResponse,
    ExamFillGapsRequest,
    ExamGapsRequest,
    ExamGenerateRequest,
    ExamPatchRequest,
    ExerciseGenerateRequest,
    ExerciseValidateResponse,
    JobDetail,
    JobListResponse,
    JobSnapshot,
    KnowledgeExtractRequest,
    KnowledgeOverviewResponse,
    PacingPreviewResponse,
    PaperCategory,
    PaperJobsRequest,
    PaperJobsResponse,
    PaperResponse,
    PaperRevision,
    PaperUpdate,
    QuestionAiEditRequest,
    QuestionAiEditResponse,
    VideoExportBatchRequest,
    VideoExportBatchResponse,
    VideoExportRequest,
    VideoExportTriggerResponse,
)

router = APIRouter(prefix="/teacher/courses/{course_id}/course-studio", tags=["course_studio"])
Db = Annotated[Session, Depends(get_db)]
Teacher = Annotated[User, Depends(require_teacher)]

jobs.register_handler(batch_jobs.KIND, batch_jobs.run)
knowledge_service.register()
exercise_service.register()
exam_service.register()
video_export_service.register()


@router.get("/materials/{material_id}/pacing", response_model=PacingPreviewResponse)
def preview_material_pacing(
    course_id: int,
    material_id: int,
    db: Db,
    user: Teacher,
    section_minutes: float = Query(10.0, gt=0, le=120),
    chapter_minutes: float = Query(90.0, gt=0, le=600),
) -> dict[str, Any]:
    return script_export_service.preview_material_pacing(
        db,
        user,
        course_id,
        material_id,
        section_minutes=section_minutes,
        chapter_minutes=chapter_minutes,
    )


@router.get("/materials/{material_id}/export")
def export_material(
    course_id: int,
    material_id: int,
    db: Db,
    user: Teacher,
    kind: Literal["source", "script"] = Query("script"),
    fmt: Literal["docx", "md"] = Query("docx"),
) -> Response:
    data, media_type, filename = script_export_service.export_material_text(
        db, user, course_id, material_id, kind=kind, fmt=fmt
    )
    return Response(
        content=data,
        media_type=media_type,
        headers=script_export_service.download_headers(filename),
    )


@router.get("/videos", response_model=CourseVideosResponse)
def list_course_videos(course_id: int, db: Db, user: Teacher) -> dict[str, Any]:
    return video_export_service.list_course_videos(db, user, course_id)


@router.post("/videos/export-batch", status_code=202, response_model=VideoExportBatchResponse)
def enqueue_batch_video_export(
    course_id: int,
    db: Db,
    user: Teacher,
    body: VideoExportBatchRequest | None = None,
) -> dict[str, Any]:
    req = body or VideoExportBatchRequest()
    return video_export_service.enqueue_batch_video_export(
        db,
        user,
        course_id,
        material_ids=req.material_ids,
        include_subtitles=req.include_subtitles,
        force=req.force,
    )


@router.post("/materials/{material_id}/video/export", status_code=202, response_model=VideoExportTriggerResponse)
def enqueue_material_video_export(
    course_id: int,
    material_id: int,
    db: Db,
    user: Teacher,
    body: VideoExportRequest | None = None,
) -> dict[str, Any]:
    req = body or VideoExportRequest()
    return video_export_service.enqueue_material_video_export(
        db,
        user,
        course_id,
        material_id,
        include_subtitles=req.include_subtitles,
        force=req.force,
    )


@router.get("/materials/{material_id}/video/file")
def stream_material_video_export(
    course_id: int,
    material_id: int,
    request: Request,
    db: Db,
    user: Teacher,
    download: bool = Query(False),
) -> StreamingResponse:
    try:
        storage_key, filename = video_export_service.resolve_video_export_file(db, user, course_id, material_id)
    finally:
        if db.in_transaction():
            db.commit()
    return stream_storage_key(
        storage_key,
        request,
        filename=filename,
        media_type="video/mp4",
        missing_detail="已合成的 MP4 视频文件缺失，请重新合成",
        disposition="attachment" if download else "inline",
    )


@router.get("/materials/{material_id}/video/subtitles")
def download_material_video_subtitles(
    course_id: int,
    material_id: int,
    db: Db,
    user: Teacher,
) -> Response:
    data, filename = video_export_service.export_video_subtitles_srt(db, user, course_id, material_id)
    return Response(
        content=data,
        media_type="application/x-subrip; charset=utf-8",
        headers=script_export_service.download_headers(filename),
    )


@router.get("/knowledge", response_model=KnowledgeOverviewResponse)
def list_knowledge(course_id: int, db: Db, user: Teacher) -> dict[str, Any]:
    return knowledge_service.list_knowledge(db, user, course_id)


@router.post("/chapters/{chapter_id}/knowledge/extract", status_code=202, response_model=JobSnapshot)
def extract_chapter_knowledge(
    course_id: int,
    chapter_id: int,
    db: Db,
    user: Teacher,
    body: KnowledgeExtractRequest | None = None,
) -> dict[str, Any]:
    job = knowledge_service.enqueue_extract_knowledge(
        db, user, course_id, chapter_id, material_ids=body.material_ids if body else None
    )
    return jobs.serialize_job(job)


@router.get("/knowledge/export")
def export_knowledge(
    course_id: int,
    db: Db,
    user: Teacher,
    fmt: Literal["xmind", "xlsx", "docx"] = Query("xmind"),
    chapter_id: int | None = Query(None, ge=1),
) -> Response:
    data, media_type, filename = knowledge_service.export_knowledge(
        db, user, course_id, fmt=fmt, chapter_id=chapter_id
    )
    return Response(
        content=data,
        media_type=media_type,
        headers=script_export_service.download_headers(filename),
    )


@router.post("/chapters/{chapter_id}/exercises/generate", status_code=202, response_model=JobSnapshot)
def generate_chapter_exercises(
    course_id: int,
    chapter_id: int,
    body: ExerciseGenerateRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    quotas = [q.model_dump() for q in body.point_quotas] if body.point_quotas else None
    job = exercise_service.enqueue_generate_exercises(
        db,
        user,
        course_id,
        chapter_id,
        material_id=body.material_id,
        counts=body.counts,
        point_quotas=quotas,
        difficulty=body.difficulty,
        usage=body.usage,
        paper_mode=body.paper_mode,
        paper_activity_id=body.paper_activity_id,
        paper_batch_id=body.paper_batch_id,
    )
    return jobs.serialize_job(job)


@router.post("/chapters/{chapter_id}/coding-exercises/generate", status_code=202, response_model=JobSnapshot)
def generate_chapter_coding_exercises(
    course_id: int,
    chapter_id: int,
    body: CodingExerciseGenerateRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    job = exercise_service.enqueue_generate_coding_exercises(
        db,
        user,
        course_id,
        chapter_id,
        material_id=body.material_id,
        counts=body.counts,
        difficulty=body.difficulty,
        usage=body.usage,
        knowledge_point_ids=body.knowledge_point_ids,
        slot_point_ids=body.slot_point_ids,
        allowed_syntax_note=body.allowed_syntax_note,
        enable_blind_solve=body.enable_blind_solve,
    )
    return jobs.serialize_job(job)


@router.get("/exercises/validate", response_model=ExerciseValidateResponse)
def validate_exercises(
    course_id: int,
    db: Db,
    user: Teacher,
    chapter_id: int | None = Query(None, ge=1),
    status: Literal["all", "ready", "draft"] = Query("all"),
) -> dict[str, Any]:
    return exercise_service.validate_exercises_export(
        db, user, course_id, chapter_id=chapter_id, status=status
    )


@router.get("/exercises/export")
def export_exercises(
    course_id: int,
    db: Db,
    user: Teacher,
    fmt: Literal["xuexitong_xlsx", "xuexitong_docx", "xuexitong_txt", "xlsx"] = Query("xuexitong_xlsx"),
    chapter_id: int | None = Query(None, ge=1),
    status: Literal["all", "ready", "draft"] = Query("all"),
) -> Response:
    data, media_type, filename = exercise_service.export_exercises(
        db, user, course_id, fmt=fmt, chapter_id=chapter_id, status=status
    )
    return Response(
        content=data,
        media_type=media_type,
        headers=script_export_service.download_headers(filename),
    )


@router.post("/questions/{question_id}/ai-edit", response_model=QuestionAiEditResponse)
def ai_edit_question(
    course_id: int,
    question_id: str,
    body: QuestionAiEditRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    return exercise_service.ai_edit_question(
        db,
        user,
        course_id,
        question_id,
        instruction=body.instruction,
        current=body.current.model_dump() if body.current is not None else None,
    )


@router.get("/assessment-counts")
def assessment_counts(course_id: int, db: Db, user: Teacher) -> dict[str, int]:
    return exam_service.assessment_counts(db, user, course_id)


@router.get("/exams")
def list_exams(course_id: int, db: Db, user: Teacher) -> dict[str, Any]:
    return {"exams": exam_service.list_exams(db, user, course_id)}


@router.post("/exams/gaps")
def check_exam_gaps(course_id: int, body: ExamGapsRequest, db: Db, user: Teacher) -> dict[str, Any]:
    return exam_service.check_exam_gaps(db, user, course_id, body)


@router.post("/exams/generate", status_code=201)
def create_exam(course_id: int, body: ExamGenerateRequest, db: Db, user: Teacher) -> dict[str, Any]:
    return exam_service.create_exam(db, user, course_id, body)


@router.post("/exams/fill-gaps", status_code=202, response_model=JobSnapshot)
def fill_exam_gaps(course_id: int, body: ExamFillGapsRequest, db: Db, user: Teacher) -> dict[str, Any]:
    job = exam_service.enqueue_fill_gaps(db, user, course_id, body)
    return jobs.serialize_job(job)


@router.get("/exams/{exam_id}")
def get_exam(course_id: int, exam_id: str, db: Db, user: Teacher) -> dict[str, Any]:
    return exam_service.get_exam(db, user, course_id, exam_id)


@router.patch("/exams/{exam_id}")
def patch_exam(
    course_id: int, exam_id: str, body: ExamPatchRequest, db: Db, user: Teacher
) -> dict[str, Any]:
    return exam_service.patch_exam(db, user, course_id, exam_id, body)


@router.delete("/exams/{exam_id}")
def delete_exam(course_id: int, exam_id: str, db: Db, user: Teacher) -> dict[str, bool]:
    return exam_service.delete_exam(db, user, course_id, exam_id)


@router.get("/exams/{exam_id}/candidates")
def exam_candidates(
    course_id: int,
    exam_id: str,
    db: Db,
    user: Teacher,
    variant: Literal["A", "B"] = Query("A"),
    uid: str = Query(..., min_length=1),
) -> dict[str, Any]:
    return {"candidates": exam_service.list_exam_candidates(db, user, course_id, exam_id, variant=variant, uid=uid)}


@router.get("/exams/{exam_id}/export")
def export_exam(
    course_id: int,
    exam_id: str,
    db: Db,
    user: Teacher,
    kind: Literal["student_docx", "teacher_docx", "blueprint_xlsx", "xuexitong_xlsx", "xuexitong_docx", "xuexitong_txt", "zip"] = Query("zip"),
    variant: Literal["A", "B"] = Query("A"),
) -> Response:
    data, media_type, filename = exam_service.export_exam(
        db, user, course_id, exam_id, kind=kind, variant=variant
    )
    return Response(
        content=data,
        media_type=media_type,
        headers=script_export_service.download_headers(filename),
    )


@router.get("/activity-assembly/inventory", response_model=ActivityInventoryResponse)
def get_activity_assembly_inventory(
    course_id: int,
    db: Db,
    user: Teacher,
    chapter_id: int = Query(..., ge=1),
    category: ActivityAssemblyCategory = Query(...),
    difficulty: ActivityDifficultyFilter = Query("all"),
    assessment_only: bool = Query(False),
) -> dict[str, Any]:
    return activity_assembly_service.get_inventory(
        db,
        user,
        course_id,
        chapter_id=chapter_id,
        category=category,
        difficulty=difficulty,
        assessment_only=assessment_only,
    )


@router.post("/activity-assembly/plan", response_model=ActivityPlanResponse)
def plan_activity(course_id: int, body: ActivityPlanRequest, db: Db, user: Teacher) -> ActivityPlanResponse:
    return activity_plan.plan_activity(db, user, course_id, body)


@router.post("/activity-assembly/preview", response_model=ActivityAssemblyPreviewResponse)
def preview_activity_assembly(
    course_id: int,
    body: ActivityAssemblyPreviewRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    return activity_assembly_service.preview_assembly(db, user, course_id, body)


@router.post("/activity-assembly/candidates", response_model=ActivityReplacementCandidatesResponse)
def list_activity_assembly_candidates(
    course_id: int,
    body: ActivityReplacementCandidatesRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    return activity_assembly_service.list_replacement_candidates(db, user, course_id, body)


@router.post("/activity-assembly/drafts", response_model=ActivityAssemblyDraftsResponse)
def list_activity_assembly_drafts(
    course_id: int,
    body: ActivityAssemblyDraftsRequest,
    db: Db,
    user: Teacher,
) -> dict[str, Any]:
    return activity_assembly_service.list_scoped_drafts(db, user, course_id, body)


def _paper_scope(
    course_id: int,
    db: Db,
    user: Teacher,
    request: Request,
    chapter_id: int = Query(..., ge=1),
    activity_id: str | None = Query(None, min_length=1, max_length=100),
    category: PaperCategory = "assessment",
    mode: ActivityAssemblyMode | None = None,
) -> paper_service.PaperScope:
    if category == "objective_practice" and mode is None and request.method != "GET":
        raise HTTPException(422, "请指定当前客观练习的组题模式")
    return paper_service.scope_for(db, user, course_id, chapter_id, activity_id, category, mode)


PaperScope = Annotated[paper_service.PaperScope, Depends(_paper_scope)]


@router.get("/activity-assembly/paper", response_model=PaperResponse, response_model_exclude_unset=True)
def get_activity_paper(scope: PaperScope, db: Db, user: Teacher) -> dict[str, Any]:
    return paper_service.read_paper(db, user, scope)


@router.put("/activity-assembly/paper", response_model=PaperRevision)
def put_activity_paper(scope: PaperScope, db: Db, body: PaperUpdate) -> dict[str, int]:
    return paper_service.save_paper(db, scope, body)


@router.post("/activity-assembly/paper/jobs", response_model=PaperJobsResponse)
def refresh_paper_jobs(scope: PaperScope, db: Db, user: Teacher, body: PaperJobsRequest) -> dict[str, Any]:
    return paper_service.refresh_jobs(db, user, scope, body.job_ids)


@router.get("/jobs", response_model=JobListResponse)
def list_course_studio_jobs(
    course_id: int,
    db: Db,
    user: Teacher,
    limit: int = Query(30, ge=1, le=100),
    workspace: bool = False,
) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id)
    rows = jobs.list_jobs(db, instance_id, limit=limit, workspace=workspace)
    return {"jobs": [jobs.serialize_job(row) for row in rows]}


@router.get("/jobs/{job_id}", response_model=JobDetail)
def get_studio_job(course_id: int, job_id: str, db: Db, user: Teacher) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id)
    job = jobs.get_job(db, instance_id, job_id)
    return {**jobs.serialize_job(job), "output_questions": jobs.output_questions(db, job, user)}


@router.post("/jobs/{job_id}/cancel", response_model=JobSnapshot)
def cancel_studio_job(course_id: int, job_id: str, db: Db, user: Teacher) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    job = jobs.request_cancel(db, instance_id, job_id)
    return jobs.serialize_job(job)


@router.post("/jobs/{job_id}/dismiss")
def dismiss_studio_job(course_id: int, job_id: str, db: Db, user: Teacher) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    job = jobs.request_cancel(db, instance_id, job_id, failed_only=True)
    return {"queue_dismissed": True, "status": job.status}



@router.post("/jobs/{job_id}/retry", status_code=202, response_model=JobSnapshot)
def retry_studio_job(course_id: int, job_id: str, db: Db, user: Teacher) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    job = jobs.get_job(db, instance_id, job_id)
    progress = job.progress or {}
    if job.status not in {"failed", "interrupted"} or progress.get("queue_dismissed") or progress.get("retried"):
        raise HTTPException(409, "该任务已处理，请刷新列表")
    payload = dict(job.payload or {})
    chapter_id = payload.pop("chapter_id", None)
    payload.pop("owner_filter_id", None)
    payload.pop("owner_id", None)
    if job.kind not in {"exam_fill_gaps", "video_export"} and not isinstance(chapter_id, int):
        raise HTTPException(409, "缺少原章节信息，请重新配置任务")
    # Enqueue commits this acknowledgment along with the new job after rechecking current inputs.
    job.progress = {**progress, "retried": True}
    try:
        if job.kind == batch_jobs.KIND:
            new_job = batch_jobs.retry(db, user, job)
        elif job.kind == "knowledge_extract":
            body = KnowledgeExtractRequest.model_validate(payload)
            new_job = knowledge_service.enqueue_extract_knowledge(db, user, course_id, chapter_id, material_ids=body.material_ids)
        elif job.kind == "exercises_generate":
            if payload.get("paper_batch_id"):
                payload["paper_batch_id"] = uid()
            config = ExerciseGenerateRequest.model_validate(payload)
            new_job = exercise_service.enqueue_generate_exercises(db, user, course_id, chapter_id, **config.model_dump())
        elif job.kind == "coding_exercises_generate":
            coding = CodingExerciseGenerateRequest.model_validate(payload)
            new_job = exercise_service.enqueue_generate_coding_exercises(db, user, course_id, chapter_id, **coding.model_dump())
        elif job.kind == "exam_fill_gaps":
            new_job = exam_service.enqueue_fill_gaps(db, user, course_id, ExamFillGapsRequest.model_validate(payload))
        elif job.kind == "video_export":
            mat_id = payload.get("material_id")
            if not isinstance(mat_id, int) or mat_id <= 0:
                raise HTTPException(409, "缺少原课件信息，请到课程视频页重新合成")
            res = video_export_service.enqueue_material_video_export(
                db,
                user,
                course_id,
                mat_id,
                include_subtitles=bool(payload.get("include_subtitles", True)),
                force=True,
            )
            if not isinstance(res.get("job"), dict):
                raise HTTPException(409, "视频已是最新，无需重试")
            return dict(res["job"])
        else:
            raise HTTPException(409, "此任务类型不支持重试")
    except ValidationError as exc:
        raise HTTPException(409, "原配置已失效，请重新配置任务") from exc
    return jobs.serialize_job(new_job)
