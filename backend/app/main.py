import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

import app.materials.jobs as materials_jobs
from app import (
    admin_workbench,
    assessments,
    assistant,
    auth,
    classroom_courses,
    course_onboarding,
    platform_roles,
    courses,
    curriculum,
    dev_tools,
    practice,
    training_arena,
    student_accounts,
    student_preferences,
)
from app.classrooms import router as classrooms
from app.course_content import router as course_content
from app.course_content import knowledge_graph, review as content_review
from app.course_packages import router as course_exchange
from app.course_packages.cleanup import cleanup_worker
from app.materials import router as storage
from app.chapter_tasks import router as chapter_tasks
from app.teaching.world import router as world
from app.market import router as market

from . import assistant_settings, content_deletions, judge_management, course_studio, narration, service_settings
from .config import CORS_ORIGINS, dev_tools_enabled, process_role
from .db import SessionLocal
from .narration import jobs as narration_jobs
from .narration import management as synthesis_management
from .narration import repository as narration_repository
from .narration import voice_router as narration_voices

APP_VERSION = "0.2.1"


@asynccontextmanager
async def lifespan(app):
    from .authoring.worker import worker as authoring_worker
    from .bootstrap import initialize_admin
    from .creation import trash_worker

    role = process_role()
    if role in {"all", "api"}:
        initialize_admin()
    tasks: list[asyncio.Task] = []
    if role in {"all", "worker"}:
        assistant.recover_interrupted_calls(stale_only=(role == "worker"))
        # 重启不可能还留着活着的讲解任务（单 worker 进程），直接标中断，省掉 5 分钟空等。
        narration_repository.interrupt_running()
        course_studio.interrupt_running()
        tasks = [
            asyncio.create_task(practice.judge_worker()),
            asyncio.create_task(materials_jobs.material_worker()),
            asyncio.create_task(cleanup_worker()),
            asyncio.create_task(trash_worker()),
            # 整册生成/校准/音频在后台线程里跑，老师关掉页面也不中止。
            asyncio.create_task(narration_jobs.worker()),
            asyncio.create_task(course_studio.worker()),
            asyncio.create_task(authoring_worker()),
        ]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        await assistant.drain_pending_settlements()


def health():
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok", "service": "pythontopia-reborn", "version": APP_VERSION}


def create_app() -> FastAPI:
    app = FastAPI(title="游戏化Python教学智能体", version=APP_VERSION, lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        if (request.url.path in {"/api/teacher/assistant/model", "/api/student/preferences"} or request.url.path.startswith("/api/teacher/services/")
                or "/authoring/" in request.url.path
                or request.url.path.startswith(("/api/admin/", "/api/auth/", "/api/assistant/sessions/"))):
            # Avoid reflecting credentials, learner input, or a rejected non-JSON numeric value.
            return JSONResponse(status_code=422, content={"detail": [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]})
        return await request_validation_exception_handler(request, exc)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Range"],
    )
    for module in (
        admin_workbench,
        auth,
        courses,
        classrooms,
        course_content,
        content_review,
        world,
        market,
        chapter_tasks,
        practice,
        training_arena,
        assistant,
        storage,
        platform_roles,
        curriculum,
        assessments,
        student_accounts,
        student_preferences,
        classroom_courses,
        course_onboarding,
        course_exchange,
    ):
        app.include_router(module.router, prefix="/api")
    app.include_router(student_accounts.template_router, prefix="/api")
    app.include_router(knowledge_graph.router, prefix="/api/teacher/courses/{course_id}")
    # Narration authoring is additive and isolated; see app/narration.
    from app.course_content.reports import router as report_router
    app.include_router(report_router, prefix="/api")
    app.include_router(narration.router, prefix="/api")
    app.include_router(narration_voices.router, prefix="/api")
    from .course_studio.router import router as course_studio_router
    from .authoring.router import router as authoring_router
    from .authoring.traffic import router as authoring_traffic_router
    from .material_blocks.router import router as material_blocks_router

    app.include_router(material_blocks_router, prefix="/api")
    app.include_router(course_studio_router, prefix="/api")
    app.include_router(authoring_router, prefix="/api")
    from .dictation import router as dictation_router
    app.include_router(dictation_router, prefix="/api")
    app.include_router(synthesis_management.router, prefix="/api")
    app.include_router(synthesis_management.global_router, prefix="/api")
    app.include_router(course_exchange.shared_router, prefix="/api")
    app.include_router(narration.student_router, prefix="/api")
    app.include_router(dev_tools.preview_router, prefix="/api")
    from app.experience.router import router as experience_router

    app.include_router(experience_router, prefix="/api/teacher-town")
    from app import creation, creation_lists, creation_inbox
    app.include_router(creation.router, prefix="/api")
    app.include_router(creation_lists.router, prefix="/api")
    app.include_router(creation_inbox.router, prefix="/api")
    app.include_router(judge_management.router, prefix="/api")
    app.include_router(content_deletions.router, prefix="/api")
    from . import model_management
    app.include_router(model_management.router, prefix="/api")
    app.include_router(assistant_settings.router, prefix="/api")
    app.include_router(service_settings.router, prefix="/api")
    app.include_router(authoring_traffic_router, prefix="/api")
    if dev_tools_enabled():
        app.include_router(dev_tools.router, prefix="/api")
        app.include_router(experience_router, prefix="/api/dev")
    app.add_api_route("/api/health", health, methods=["GET"])
    return app


app = create_app()
