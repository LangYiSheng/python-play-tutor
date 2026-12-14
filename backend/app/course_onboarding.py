"""Shared preparation status for the teacher dashboard and the legacy onboarding flow."""

from typing import Annotated, Any, TypedDict

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import require_teacher
from .course_content.analytics_scope import formal_students
from .course_content.review_catalog import draft_summary, visible
from .course_preparation import Preparation, View, chapter_summaries, load_preparation, studio_details
from .course_studio.models import CourseStudioJob
from .db import get_db
from .models import Membership, Question, User

router = APIRouter(prefix="/teacher/courses/{course_id}", tags=["courses"])
Db = Annotated[Session, Depends(get_db)]
Teacher = Annotated[User, Depends(require_teacher)]


class OnboardingClassroom(TypedDict):
    id: int
    name: str
    join_code: str
    student_count: int


class OnboardingSummary(TypedDict):
    classrooms: list[OnboardingClassroom]
    student_count: int
    chapter_count: int
    material_count: int
    ready_material_count: int
    narratable_material_count: int
    narration_accepted_pages: int
    narration_draft_pages: int
    audio_ready_pages: int
    knowledge_point_count: int
    ready_question_count: int
    draft_question_count: int
    published_practice_count: int
    published_assessment_count: int
    required_reading_count: int
    open_chapter_count: int
    scheduled_chapter_count: int


def _onboarding(db: Session, user: User, data: Preparation) -> OnboardingSummary:
    per_room: dict[int, int] = {}
    student_count = 0
    if data.rooms:
        enrolled = select(Membership.classroom_id, Membership.user_id).where(
            Membership.classroom_id.in_(data.releases),
            Membership.user_id.in_(formal_students()),
        ).cte("enrolled")
        # Students may attend several classes in the same course. Count them once at course level.
        total = select(func.count(func.distinct(enrolled.c.user_id))).scalar_subquery()
        members = select(enrolled.c.classroom_id, func.count(), total).group_by(enrolled.c.classroom_id)
        for room_id, count, unique in db.execute(members):
            per_room[room_id] = count
            student_count = unique
    statuses = select(Question.status, func.count()).where(*visible(Question, data.course_id, user)).group_by(Question.status)
    question_counts = dict(db.execute(statuses).all())
    activities = data.activities.values()
    decks = data.decks.values()
    return {
        "classrooms": [
            {"id": room.id, "name": room.name, "join_code": room.join_code, "student_count": per_room.get(room.id, 0)}
            for room in data.rooms
        ],
        "student_count": student_count,
        "chapter_count": len(data.chapters),
        "material_count": len(data.materials),
        "ready_material_count": sum(mat.status == "ready" for mat in data.materials.values()),
        "narratable_material_count": len(data.decks),
        "narration_accepted_pages": sum(deck.valid_accepted for deck in decks),
        "narration_draft_pages": sum(deck.valid_drafts for deck in decks),
        "audio_ready_pages": sum(deck.playable for deck in decks),
        "knowledge_point_count": sum(data.points.values()),
        "ready_question_count": question_counts.get("ready", 0),
        "draft_question_count": question_counts.get("draft", 0),
        "published_practice_count": sum(row["required"] + row["optional"] for row in activities),
        "published_assessment_count": sum(row["assessment"] for row in activities),
        "required_reading_count": sum(link.task_role == "required" for link in data.links),
        "open_chapter_count": len(data.open_chapters),
        "scheduled_chapter_count": len(data.scheduled_chapters - data.open_chapters),
    }


def _job_warnings(db: Session, course_id: int) -> dict[str, Any]:
    job = CourseStudioJob
    query = select(
        job.id, job.kind, job.status, job.progress["message"].as_string().label("message"),
        job.error, func.count().over().label("total"),
    ).where(
        job.course_instance_id == course_id, job.status.in_(("failed", "interrupted")),
        ~func.coalesce(job.progress["queue_dismissed"].as_boolean(), False),
        ~func.coalesce(job.progress["retried"].as_boolean(), False),
    ).order_by(job.created_at.desc(), job.id.desc()).limit(2)
    rows = db.execute(query).all()
    return {
        "failed_job_count": rows[0].total if rows else 0,
        "failed_jobs": [
            {"id": row.id, "kind": row.kind, "status": row.status, "message": row.message or "", "error": row.error or ""}
            for row in rows
        ],
    }


@router.get("/onboarding")
def course_onboarding(course_id: int, db: Db, user: Teacher) -> OnboardingSummary:
    return _onboarding(db, user, load_preparation(db, user, course_id, "onboarding"))


@router.get("/preparation-summary")
def preparation_summary(course_id: int, db: Db, user: Teacher, view: View = "overview") -> dict[str, Any]:
    data = load_preparation(db, user, course_id, view)
    result: dict[str, Any] = {"chapters": chapter_summaries(data), "releases_by_classroom": data.releases}
    if view == "chapters":
        result.update(studio_details(db, data))
    if view == "overview":
        result.update(
            onboarding=_onboarding(db, user, data),
            review_summary=draft_summary(db, course_id, user),
            draft_activity_count=sum(row["draft_practice"] + row["draft_assessment"] for row in data.activities.values()),
            **_job_warnings(db, course_id),
        )
    return result
