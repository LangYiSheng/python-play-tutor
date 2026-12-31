"""Teacher review and student reading endpoints for page narration.

Mounting is deliberately additive: `app.main` only includes this router, and the
package keeps its own model, prompts and (later) authoring client.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.materials.delivery import stream_storage_key
from ..auth import current_user, require_teacher
from ..db import get_db
from ..models import Material, User, now
from ..teacher_scope import require_scope, teacher_instance_id
from . import audio, calibrate, jobs, task_commands, voices
from .access import teacher_material, require_narratable, require_page
from .request_contracts import (
    AudioBatchInput,
    DigestInput,
    GenerateInput,
    MaterialVoiceInput,
    NarrationInput,
    PageAudioInput,
    PageGenerateInput,
    PipelineInput,
    RangeInput,
)
from . import render, repository, service
from . import tts
from .contracts import AppliedCalibration, AudioRecord, GeneratedPage, Quota

router = APIRouter(prefix="/teacher/courses/{course_id}/materials/{material_id}/narrations", tags=["narration"])
student_router = APIRouter(prefix="/materials/{material_id}/narrations", tags=["narration"])
















@router.post("/{page_no}/generate")
def generate_narration(page_no: int, course_id: int, material_id: int,
                       db: Annotated[Session, Depends(get_db)],
                       user: Annotated[User, Depends(require_teacher)],
                       body: PageGenerateInput | None = None) -> GeneratedPage:
    """One explicit authoring request = at most one model call. Never runs on page turns."""
    return task_commands.generate_narration(page_no=page_no, course_id=course_id, material_id=material_id, db=db, user=user, body=body)


@router.post("/generate", status_code=202)
def generate_range(course_id: int, material_id: int, body: GenerateInput,
                   db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    """Queue the batch; the worker generates page by page, so leaving the page is safe."""
    job = task_commands.generate_range(course_id=course_id, material_id=material_id, body=body, db=db, user=user)
    return {"job": jobs.state(material_id, job)}


@router.post("/pipeline", status_code=202)
def pipeline_deck(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                  user: Annotated[User, Depends(require_teacher)],
                  body: PipelineInput | None = None) -> dict[str, Any]:
    """一键梳理：整理原文 → 生成讲义 → 抽取知识点。"""
    job = task_commands.pipeline_deck(course_id=course_id, material_id=material_id, db=db, user=user, body=body)
    return {"job": jobs.state(material_id, job)}


@router.post("/digest", status_code=202)
def digest_deck(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                user: Annotated[User, Depends(require_teacher)], missing_only: bool = False) -> dict[str, Any]:
    """Queue the whole-deck digest;整理稿写入 page_contents，可以关页面。"""
    job = task_commands.digest_deck(course_id=course_id, material_id=material_id, db=db, user=user, missing_only=missing_only)
    return {"job": jobs.state(material_id, job)}


@router.get("/job")
def read_job(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
             user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    """前端轮询它来置灰按钮：同一份资料同时只允许一个生成/校准/音频任务。"""
    material = teacher_material(db, user, course_id, material_id)
    job = repository.job_of(db, material.id)
    cancel_requested = bool(
        job and repository.job_running(job) and repository.is_cancel_requested(db, material.id, job.started_at)
    )
    return jobs.state(material.id, job, cancel_requested=cancel_requested)


@router.get("/quota")
def read_quota(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
               user: Annotated[User, Depends(require_teacher)]) -> Quota:
    instance_id = teacher_instance_id(db, user, course_id)
    teacher_material(db, user, course_id, material_id)
    return service.quota(db, instance_id)


@router.post("/calibrate", status_code=202)
def calibrate_deck(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                   user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    """Queue the whole-deck walk; poll `/job` and `/calibrate?partial=1` for progress.

    The cursor lives in the run's report row, so an interrupted run resumes where it stopped.
    """
    job = task_commands.calibrate_deck(course_id=course_id, material_id=material_id, db=db, user=user)
    return {"job": jobs.state(material_id, job)}


@router.get("/calibrate")
def read_calibration(course_id: int, material_id: int,
                     db: Annotated[Session, Depends(get_db)],
                     user: Annotated[User, Depends(require_teacher)],
                     partial: bool = False) -> dict[str, Any]:
    """The newest finished report by default; `partial=1` also shows a run still in progress."""
    instance_id = teacher_instance_id(db, user, course_id)
    material = require_scope(db.get(Material, material_id), instance_id)
    require_narratable(material)
    entry = calibrate.latest_any(db, material.id) if partial else calibrate.latest_complete(db, material.id)
    if entry is None:
        if partial:
            return {"report": None}
        raise HTTPException(404, "还没有校准报告")
    return {"id": entry.id, "applied_at": entry.applied_at.isoformat() if entry.applied_at else None,
            "applied_pages": entry.applied_pages, **(entry.report or {})}


@router.post("/calibrate/apply")
def apply_calibration(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                      user: Annotated[User, Depends(require_teacher)]) -> AppliedCalibration:
    """Apply the report: corrected digest text and the course-level tag dictionary."""
    instance_id = teacher_instance_id(db, user, course_id)
    material = require_scope(db.get(Material, material_id), instance_id)
    require_narratable(material)
    entry = calibrate.latest_any(db, material.id)
    if entry is None:
        raise HTTPException(404, "还没有校准报告")
    if not (entry.report or {}).get("complete", True):
        raise HTTPException(409, "校准尚未完成，不能应用")

    with repository.task(db, material, "calibrate", user):
        applied = calibrate.apply_report(db, material, entry)
        db.commit()
        return applied


@router.get("")
def list_narrations(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                    user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = teacher_material(db, user, course_id, material_id)
    pages = repository.page_map(material)
    items = repository.rows(db, material.id)
    contents = repository.content_map(db, material.id)
    repository.sync_content_staleness(db, material, contents=contents)
    repository.sync_staleness(db, material, pages=pages, contents=contents, items=items)
    by_page = {item.page_no: item for item in items}
    payload = {
        "material_id": material.id,
        "title": material.title,
        "coverage": repository.coverage(pages, items),
        "pages": [
            repository.snapshot(material, by_page.get(page_no), pages[page_no], contents.get(page_no))
            for page_no in sorted(pages)
        ],
    }
    db.commit()
    return payload


@router.put("/voice")
def update_material_voice(course_id: int, material_id: int, body: MaterialVoiceInput,
                          db: Annotated[Session, Depends(get_db)],
                          user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    """Select which voice (auto / system / custom cloned voice) and reading style synthesize this material."""
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    fields = body.model_fields_set
    try:
        voices.set_material_voice(
            db,
            material,
            user,
            mode=body.mode,
            teacher_voice_id=body.teacher_voice_id,
            update_instruction="speech_instruction" in fields,
            speech_instruction=body.speech_instruction,
            update_speed="speech_speed" in fields,
            speech_speed=body.speech_speed,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return read_audio_status(course_id=course_id, material_id=material_id, db=db, user=user)


@router.put("/{page_no}")
def author_narration(page_no: int, course_id: int, material_id: int, body: NarrationInput,
                     db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    require_page(material, page_no)
    repository.sync_staleness(db, material)
    try:
        item = repository.upsert(db, material, page_no, text=body.text, target_seconds=body.target_seconds)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return {"page_no": page_no, "status": item.status, "text": item.text}


@router.put("/{page_no}/content")
def author_content(page_no: int, course_id: int, material_id: int, body: DigestInput,
                   db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    """老师手工改整理稿的标题/主题/标签/正文；尚未整理时也允许手工录入。"""
    from .models import PageContent

    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    require_page(material, page_no)
    row = repository.content_row(db, material.id, page_no)
    if row is None:
        if body.text is None or not body.text.strip():
            raise HTTPException(404, "这页还没有整理稿，请先梳理文本或填写整理稿正文")
        raw = repository.page_text(material, page_no) or ""
        row = PageContent(
            material_id=material.id,
            page_no=page_no,
            raw_text_hash=repository.content_source_hash(material, raw),
            title=(body.title or "").strip()[:80],
            topic=(body.topic or "").strip()[:200],
            tags=repository.clean_tags(body.tags) if body.tags is not None else [],
            text=body.text.strip(),
            status="accepted",
            source="teacher",
            image_state="policy",
        )
        db.add(row)
    else:
        if body.title is not None:
            row.title = body.title.strip()[:80]
        if body.topic is not None:
            row.topic = body.topic.strip()[:200]
        if body.tags is not None:
            row.tags = repository.clean_tags(body.tags)
        if body.text is not None:
            cleaned = body.text.strip()
            if not cleaned:
                raise HTTPException(422, "整理稿正文不能为空")
            row.text = cleaned
            row.raw_text_hash = repository.content_source_hash(material, repository.page_text(material, page_no) or "")
            if row.status == "stale":
                row.status = "accepted"
        row.source = "teacher"
        row.updated_at = now()
    db.flush()
    repository.sync_staleness(db, material)
    db.commit()
    return {"page_no": page_no, "title": row.title, "topic": row.topic, "tags": row.tags,
            "text": row.text, "source": row.source}


@router.post("/{page_no}/accept")
def accept_narration(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                     user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    repository.sync_staleness(db, material)
    try:
        item = repository.decide(db, material, page_no, "accepted", user)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    db.commit()
    return {"page_no": page_no, "status": item.status,
            "reviewed_at": item.reviewed_at.isoformat() if item.reviewed_at else None}


@router.post("/accept-batch")
def accept_batch(course_id: int, material_id: int,
                 db: Annotated[Session, Depends(get_db)],
                 user: Annotated[User, Depends(require_teacher)],
                 body: RangeInput | None = None) -> dict[str, Any]:
    """Accept every reviewable draft in the range: reviewers read the deck, not one page at a time."""
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    repository.sync_staleness(db, material)
    first = body.first_page if body and body.first_page else 1
    last = body.last_page if body and body.last_page else 10**9
    accepted: list[int] = []
    skipped: list[dict[str, Any]] = []
    for item in repository.rows(db, material.id):
        if item.page_no < first or item.page_no > last:
            continue
        if item.status != "draft":
            skipped.append({"page_no": item.page_no, "reason": item.status})
            continue
        if not item.text.strip():
            skipped.append({"page_no": item.page_no, "reason": "empty"})
            continue
        repository.decide(db, material, item.page_no, "accepted", user)
        accepted.append(item.page_no)
    db.commit()
    return {"accepted": accepted, "count": len(accepted), "skipped": skipped[:50]}


@router.post("/{page_no}/reject")
def reject_narration(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                     user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    repository.sync_staleness(db, material)
    try:
        item = repository.decide(db, material, page_no, "rejected", user)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    db.commit()
    return {"page_no": page_no, "status": item.status}


@router.delete("/{page_no}")
def delete_narration(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                     user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = teacher_material(db, user, course_id, material_id, exclusive=True)
    if not repository.remove(db, material, page_no):
        raise HTTPException(404, "本页还没有讲解草稿")
    db.commit()
    return {"page_no": page_no, "removed": True}


@router.post("/{page_no}/audio")
def synthesize_audio(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                     user: Annotated[User, Depends(require_teacher)],
                     body: PageAudioInput | None = None) -> AudioRecord:
    """Speak one approved page. Draft wording is refused, not spoken."""
    return task_commands.synthesize_audio(
        page_no=page_no,
        course_id=course_id,
        material_id=material_id,
        db=db,
        user=user,
        force=bool(body.force) if body else False,
    )


@router.get("/{page_no}/page-image")
def read_page_image(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                    user: Annotated[User, Depends(require_teacher)]) -> Response:
    """The same rendered page the model saw, so review can compare wording against the slide."""
    material = teacher_material(db, user, course_id, material_id)
    descriptor = render.source_descriptor(material)
    db.commit()
    try:
        image = render.render_page(descriptor, page_no)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    if image is None:
        raise HTTPException(404, "本页没有可预览的页面图像")
    return Response(content=image, media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store"})


@router.get("/{page_no}/page-pdf")
def read_page_pdf(page_no: int, course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                  user: Annotated[User, Depends(require_teacher)]) -> Response:
    """Single-page PDF slice fallback so browser rendering stays locked to the exact page number."""
    material = teacher_material(db, user, course_id, material_id)
    descriptor = render.source_descriptor(material)
    db.commit()
    pdf_bytes = render.render_page_pdf(descriptor, page_no)
    if pdf_bytes is None:
        raise HTTPException(404, "本页没有可预览的 PDF 页面")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'inline; filename="page-{page_no}.pdf"',
        },
    )


@router.post("/audio-batch", status_code=202)
def synthesize_audio_batch(course_id: int, material_id: int,
                           db: Annotated[Session, Depends(get_db)],
                           user: Annotated[User, Depends(require_teacher)],
                           body: AudioBatchInput | None = None) -> dict[str, Any]:
    """Queue audio for every accepted page in the range; one failure keeps the rest."""
    job = task_commands.synthesize_audio_batch(course_id=course_id, material_id=material_id, db=db, user=user, body=body)
    return {"job": jobs.state(material_id, job)}


@router.get("/{page_no}/audio/file")
def stream_teacher_audio(
    page_no: int,
    course_id: int,
    material_id: int,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
) -> StreamingResponse:
    """Let the teacher hear exactly what the student will hear."""
    instance_id = teacher_instance_id(db, user, course_id)
    material = require_scope(db.get(Material, material_id), instance_id)
    require_narratable(material)
    descriptor = audio.audio_stream_descriptor(db, material, page_no)
    db.commit()
    if descriptor is None:
        raise HTTPException(404, "本页还没有可播放的讲解音频")
    key, filename, mime = descriptor
    return stream_storage_key(
        key,
        request,
        filename=filename,
        media_type=mime,
        missing_detail="本页还没有可播放的讲解音频",
    )


@router.get("/audio")
def read_audio_status(course_id: int, material_id: int, db: Annotated[Session, Depends(get_db)],
                      user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    instance_id = teacher_instance_id(db, user, course_id)
    material = require_scope(db.get(Material, material_id), instance_id)
    require_narratable(material)
    pages = repository.page_map(material)
    rows = repository.rows(db, material.id)
    contents = repository.content_map(db, material.id) if rows else {}
    repository.sync_staleness(db, material, pages=pages, contents=contents, items=rows)
    engine, voice_meta = voices.resolve_material_speech(db, material, user_id=user.id)
    available = tts.unavailable_reason(db) is None
    pages_payload: list[dict[str, Any]] = []
    mismatched_count = 0
    for item in rows:
        ready = audio.item_current_audio(material, item, pages, contents) is not None
        mismatch = ready and not audio.voice_matches(item, engine["voice"], voice_meta["system_voice"])
        if mismatch and item.status == "accepted":
            mismatched_count += 1
        pages_payload.append({
            "page_no": item.page_no,
            "status": item.status,
            "ready": ready,
            "seconds": item.audio_seconds,
            "audio_voice": item.audio_voice,
            "voice_mismatch": mismatch,
        })
    db.commit()
    return {
        "available": available,
        "voice": engine["voice"],
        "voice_name": voice_meta["voice_name"],
        "voice_source": voice_meta["voice_source"],
        "voice_mode": voice_meta["voice_mode"],
        "selected_voice_id": voice_meta["selected_voice_id"],
        "system_voice": voice_meta["system_voice"],
        "speech_instruction": voice_meta["speech_instruction"],
        "effective_instruction": voice_meta["effective_instruction"],
        "speech_speed": voice_meta["speech_speed"],
        "effective_speed": voice_meta["effective_speed"],
        "instruction_supported": voice_meta["instruction_supported"],
        "instruction_presets": voice_meta["instruction_presets"],
        "mismatched_count": mismatched_count,
        # DeepSeek 没有模型概念，显示固定默认值会误导教师，直接回协议名。
        "model": engine["model"] if engine["protocol"] in {"openai", "dashscope"} and engine["model"] else engine["protocol"],
        "pages": pages_payload,
    }


@student_router.get("")
def read_narrations(material_id: int, classroom_id: int, db: Annotated[Session, Depends(get_db)],
                    user: Annotated[User, Depends(current_user)]) -> dict[str, Any]:
    """Students only ever receive teacher-approved wording."""

    from app.course_content.access import authorize_material

    material = authorize_material(db, user, classroom_id, material_id)
    pages = repository.page_map(material)
    items = repository.rows(db, material.id)
    contents = repository.content_map(db, material.id) if items else {}
    repository.sync_staleness(db, material, pages=pages, contents=contents, items=items)
    visible_items = repository.visible(db, material, pages=pages, contents=contents, items=items)
    material_id_val = material.id
    pages_payload = [
        {
            "page_no": item.page_no,
            "text": item.text,
            "target_seconds": item.target_seconds,
            "audio": audio.item_current_audio(material, item, pages, contents) is not None,
            "audio_seconds": item.audio_seconds,
        }
        for item in visible_items
    ]
    db.commit()
    return {
        "material_id": material_id_val,
        "pages": pages_payload,
    }


@student_router.get("/{page_no}/page-image")
def read_student_page_image(page_no: int, material_id: int, classroom_id: int,
                            db: Annotated[Session, Depends(get_db)],
                            user: Annotated[User, Depends(current_user)]) -> Response:
    """Student 播放讲解时的大页面：与审校用同一份渲染，鉴权与讲解列表一致。"""

    from app.course_content.access import authorize_material

    material = authorize_material(db, user, classroom_id, material_id)
    descriptor = render.source_descriptor(material)
    db.commit()
    try:
        image = render.render_page(descriptor, page_no)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    if image is None:
        raise HTTPException(404, "本页没有可预览的页面图像")
    return Response(content=image, media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store"})


@student_router.get("/{page_no}/audio")
def stream_narration_audio(
    page_no: int,
    material_id: int,
    classroom_id: int,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(current_user)],
) -> StreamingResponse:
    """Stream one approved page's audio; stale recordings are unavailable, not guessed."""
    from app.course_content.access import authorize_material

    material = authorize_material(db, user, classroom_id, material_id)
    descriptor = audio.audio_stream_descriptor(db, material, page_no)
    db.commit()
    if descriptor is None:
        raise HTTPException(404, "本页还没有可播放的讲解音频")
    key, filename, mime = descriptor
    return stream_storage_key(
        key,
        request,
        filename=filename,
        media_type=mime,
        missing_detail="本页还没有可播放的讲解音频",
    )
