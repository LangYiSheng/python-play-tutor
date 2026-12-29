"""Teacher-only API. No endpoint publishes an activity or accepts model output."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import require_teacher
from ..db import get_db
from ..models import User
from ..teacher_scope import own_course
from . import service
from .contracts import Action, CreateJob, Template
from .evidence import visible_pages

router = APIRouter(prefix="/teacher/courses/{course_id}/authoring", tags=["authoring"])
Teacher = Annotated[User, Depends(require_teacher)]
Db = Annotated[Session, Depends(get_db)]


@router.get("/jobs")
def inbox(course_id: int, user: Teacher, db: Db) -> dict:
    return service.list_jobs(db, user, course_id)


@router.post("/jobs", status_code=202)
def start(course_id: int, body: CreateJob, user: Teacher, db: Db) -> dict:
    return service.create(db, user, course_id, body)


@router.get("/jobs/{job_id}")
def job(course_id: int, job_id: str, user: Teacher, db: Db) -> dict:
    own_course(db, user, course_id)
    return service.detail(db, service.get_job(db, user, course_id, job_id, lock=True))


@router.post("/jobs/{job_id}/actions")
def act(course_id: int, job_id: str, body: Action, user: Teacher, db: Db) -> dict:
    try:
        return service.act(db, user, course_id, job_id, body)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "题目或任务已变化，请刷新后再试") from exc


@router.get("/templates")
def templates(course_id: int, user: Teacher, db: Db) -> dict:
    return service.templates(db, user, course_id)


@router.post("/templates")
def save_template(course_id: int, body: Template, user: Teacher, db: Db) -> dict:
    return service.templates(db, user, course_id, body)


@router.get("/materials/{material_id}/pages")
def pages(course_id: int, material_id: int, user: Teacher, db: Db) -> dict:
    own_course(db, user, course_id)
    return {"pages": visible_pages(db, user, course_id, material_id)}
