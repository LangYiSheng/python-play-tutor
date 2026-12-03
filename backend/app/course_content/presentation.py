"""Present public questions and current learner progress without private answer data."""

import math

from sqlalchemy import select

from app.course_content.learning import learning_questions
from app.course_content.resources import learning_materials, reading_progress
from app.models import (
    ActivityProgress,
    Classroom,
    Question,
    Submission,
)

_SCALAR_SOURCE_KEYS: frozenset[str] = frozenset(
    {
        "type",
        "kind",
        "coding_type",
        "difficulty",
        "usage",
        "material_id",
        "material_title",
        "page_no",
        "section",
        "chapter_id",
        "kc_code",
    }
)
_STR_LIST_SOURCE_KEYS: frozenset[str] = frozenset({"tags", "page_ids"})
_INT_LIST_SOURCE_KEYS: frozenset[str] = frozenset({"page_nos"})
PUBLIC_QUESTION_SOURCE_KEYS: frozenset[str] = (
    _SCALAR_SOURCE_KEYS | _STR_LIST_SOURCE_KEYS | _INT_LIST_SOURCE_KEYS
)


def _is_safe_scalar(val: object) -> bool:
    if val is None or isinstance(val, (str, bool)):
        return True
    if type(val) is int:
        return True
    if type(val) is float:
        return math.isfinite(val)
    return False


def _sanitize_public_source(raw: object) -> dict[str, object]:
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, object] = {}
    for key, val in raw.items():
        if key in _SCALAR_SOURCE_KEYS:
            if _is_safe_scalar(val):
                clean[key] = val
        elif key in _STR_LIST_SOURCE_KEYS:
            if isinstance(val, list):
                clean[key] = [item for item in val if isinstance(item, str)]
        elif key in _INT_LIST_SOURCE_KEYS:
            if isinstance(val, list):
                clean[key] = [item for item in val if type(item) is int]
    return clean


def public_question(question: Question, *, include_interactive: bool = True):
    return {
        "id": question.id,
        "title": question.title,
        "kind": question.kind,
        "prompt": question.prompt,
        "options": question.options,
        "samples": [{"input": sample.get("input", ""), "output": sample.get("expected_output", sample.get("output", ""))}
                    for sample in question.samples],
        "hints": question.hints,
        "starter_code": question.starter_code,
        **({"interactive": question.interactive} if include_interactive and question.kind == "interactive" else {}),
        "source": _sanitize_public_source(question.source),
    }


def progress_payload(db, user, classroom_id, activity):
    if activity.kind == "assessment":
        from app.assessments import assessment_progress_payload

        return assessment_progress_payload(db, user, classroom_id, activity)
    if activity.kind == "practice" and activity.content.get("practice_rules"):
        from app.practice_sessions import practice_progress

        return practice_progress(db, user, classroom_id, activity)
    if activity.kind == "practice":
        classroom = db.get(Classroom, classroom_id)
        questions = learning_questions(db, activity, classroom.teacher_id)
        accepted = set(
            db.scalars(
                select(Submission.question_id).where(
                    Submission.user_id == user.id,
                    Submission.classroom_id == classroom_id,
                    Submission.activity_id == activity.id,
                    Submission.mode == "submit",
                    Submission.status.in_(["accepted", "AC", "ac"]),
                )
            )
        )
        passed = [question.id for question in questions if question.id in accepted]
        return {"page_no": None, "visited_pages": [], "completed": bool(questions) and len(passed) == len(questions), "accepted_question_ids": passed}
    progress = db.get(ActivityProgress, (user.id, classroom_id, activity.id))
    return reading_progress(activity, progress, learning_materials(db, activity))
