"""Teacher course content HTTP routes and authenticated dependencies."""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_teacher
from app.course_content.activities import ActivityInput, ActivityQuestionsInput, ActivityUpdate
from app.course_content.activities import ActivityOrderInput, reorder_activities
from app.course_content.activities import create_activity as _create_activity
from app.course_content.activities import delete_activity as _delete_activity
from app.course_content.activities import update_activity as _update_activity
from app.course_content.activities import update_activity_questions as _update_activity_questions
from app.course_content.catalog import teacher_courses as _teacher_courses
from app.course_content.catalog import point_detail, point_page, selected_point_labels
from app.course_content.comparison_examples import ExampleRuns, ExampleSelection, comparison_examples
from app.course_content.progress import progress as _progress
from app.course_content.progress import student_record as _student_record
from app.course_content.question_approval import approve_questions
from app.course_content.question_contracts import CasePreview, CodingBatchImportInput, QuestionApprovalInput, QuestionBatchUsageInput, QuestionInput, QuestionUpdate
from app.course_content.questions import batch_update_question_usage as _batch_update_question_usage
from app.course_content.questions import create_question as _create_question
from app.course_content.questions import delete_question as _delete_question
from app.course_content.questions import import_coding_questions as _import_coding_questions
from app.course_content.questions import list_questions as _list_questions
from app.course_content.questions import activity_question_previews, chapter_candidates, question_detail, question_distribution, question_page
from app.course_content.questions import update_question as _update_question
from app.course_content.releases import ReleaseInput
from app.course_content.releases import list_releases as _list_releases
from app.course_content.releases import release_chapter as _release_chapter
from app.db import get_db
from app.models import User

router = APIRouter(tags=["classrooms"])


@router.put("/teacher/classrooms/{classroom_id}/releases/{chapter_id}")
def release_chapter(
    classroom_id: int, chapter_id: int, body: ReleaseInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]
):
    return _release_chapter(classroom_id=classroom_id, chapter_id=chapter_id, body=body, db=db, user=user)


@router.get("/teacher/courses/{course_id}/catalog")
def teacher_courses(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
                    course_id: int | None = None, view: Literal["chapters", "activities", "full"] = "full") -> dict[str, Any]:
    return _teacher_courses(db=db, user=user, course_id=course_id, view=view)


@router.get("/teacher/courses/{course_id}/knowledge-points")
def list_points(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int,
                page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=100), search: str = "", chapter_id: int | None = None):
    return point_page(db, user, course_id, page, size, search, chapter_id)


@router.get("/teacher/courses/{course_id}/knowledge-point-labels")
def point_labels(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int,
                 ids: Annotated[list[int], Query(max_length=65)]):
    return selected_point_labels(db, user, course_id, ids)


@router.get("/teacher/courses/{course_id}/knowledge-points/{point_id}")
def get_point(point_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int):
    return point_detail(db, user, course_id, point_id)


@router.get("/teacher/classrooms/{classroom_id}/progress")
def progress(classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    return _progress(classroom_id=classroom_id, db=db, user=user)


@router.post("/teacher/courses/{course_id}/activities", status_code=201)
def create_activity(
    body: ActivityInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None
):
    return _create_activity(body=body, db=db, user=user, course_id=course_id)


@router.put("/teacher/courses/{course_id}/chapters/{chapter_id}/activities/order")
def order_chapter_activities(course_id: int, chapter_id: int, body: ActivityOrderInput,
                             db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, bool]:
    return reorder_activities(db, user, course_id, chapter_id, body)


@router.put("/teacher/courses/{course_id}/activities/{activity_id}")
def update_activity(
    activity_id: str,
    body: ActivityUpdate,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int | None = None,
):
    return _update_activity(activity_id=activity_id, body=body, db=db, user=user, course_id=course_id)


@router.delete("/teacher/courses/{course_id}/activities/{activity_id}")
def delete_activity(
    activity_id: str, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None
):
    return _delete_activity(activity_id=activity_id, db=db, user=user, course_id=course_id)


@router.put("/teacher/courses/{course_id}/activities/{activity_id}/questions")
def update_activity_questions(
    activity_id: str,
    body: ActivityQuestionsInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int | None = None,
):
    return _update_activity_questions(activity_id=activity_id, body=body, db=db, user=user, course_id=course_id)


@router.post("/teacher/courses/{course_id}/questions", status_code=201)
def create_question(
    body: QuestionInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None
):
    return _create_question(body=body, db=db, user=user, course_id=course_id)


@router.post("/teacher/courses/{course_id}/questions/import-coding", status_code=201)
def import_coding_questions(
    body: CodingBatchImportInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int,
):
    return _import_coding_questions(body=body, db=db, user=user, course_id=course_id)


@router.post("/teacher/courses/{course_id}/questions/batch-approve")
def batch_approve_questions(
    body: QuestionApprovalInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int,
) -> dict[str, Any]:
    return approve_questions(db, user, course_id, body)


@router.post("/teacher/courses/{course_id}/questions/verify-cases")
def verify_question_cases(
    course_id: int, body: CasePreview, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
) -> dict[str, Any]:
    from app.case_evidence import prepared_answer
    from app.teacher_scope import teacher_instance_id

    instance = teacher_instance_id(db, user, course_id)
    rows: list[dict[str, Any]] = []
    answer = prepared_answer(body.kind, body.structure, body.answer, instance, ready=True, force=True, rows=rows)
    return {"verified": True, "answer": answer, "rows": rows}


@router.post("/teacher/courses/{course_id}/questions/comparison-examples")
def pending_comparison_examples(
    course_id: int, body: ExampleSelection, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
) -> dict[str, Any]:
    return comparison_examples(db, user, course_id, body)


@router.post("/teacher/courses/{course_id}/questions/comparison-examples/verify")
def verify_comparison_examples(
    course_id: int, body: ExampleRuns, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
) -> dict[str, Any]:
    return comparison_examples(db, user, course_id, body)


@router.post("/teacher/courses/{course_id}/questions/batch-usage")
def batch_update_question_usage(
    body: QuestionBatchUsageInput,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int,
):
    return _batch_update_question_usage(body=body, db=db, user=user, course_id=course_id)


@router.get("/teacher/courses/{course_id}/question-distribution")
def bank_distribution(course_id: int, db: Annotated[Session, Depends(get_db)],
                      user: Annotated[User, Depends(require_teacher)]):
    return question_distribution(db, user, course_id)


@router.get("/teacher/courses/{course_id}/questions")
def list_questions(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None,
                   page: int | None = Query(None, ge=1), size: int = Query(10, ge=1, le=100), search: str = "",
                   kind: str | None = None, status: str | None = None, source: str | None = None,
                   difficulty: str | None = None, coding_type: Literal["fill_code", "debug", "design"] | None = None, usage: str | None = None,
                   usage_state: Literal["used", "unused"] | None = None,
                   knowledge_point_id: int | None = None, chapter_id: int | None = None, reviewable: bool = False,
                   projection: Literal["list", "approval"] = "list", bank: bool = False, grouped: bool = False):
    if (
        page is not None
        or kind is not None
        or knowledge_point_id is not None
        or chapter_id is not None
        or reviewable
        or difficulty is not None
        or coding_type is not None
        or usage is not None
        or usage_state is not None
        or bank
    ):
        return question_page(db, user, course_id, page or 1, size, search, kind, status, source,
                             knowledge_point_id, chapter_id, reviewable=reviewable,
                             difficulty=difficulty, coding_type=coding_type, usage=usage, usage_state=usage_state,
                             approval_only=projection == "approval" and reviewable, bank=bank, grouped=grouped)
    return _list_questions(db=db, user=user, course_id=course_id)


@router.get("/teacher/courses/{course_id}/questions/{question_id:path}")
def get_question(question_id: str, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
                 course_id: int, bank: bool = False):
    return question_detail(db, user, course_id, question_id, bank=bank)


@router.get("/teacher/courses/{course_id}/activities/{activity_id}/question-previews")
def preview_fixed_questions(
    course_id: int, activity_id: str, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
) -> list[dict[str, Any]]:
    return activity_question_previews(db, user, course_id, activity_id)


@router.get("/teacher/courses/{course_id}/chapters/{chapter_id}/question-candidates")
def list_candidates(chapter_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int):
    return chapter_candidates(db, user, course_id, chapter_id)


@router.put("/teacher/courses/{course_id}/questions/{question_id:path}")
def update_question(
    question_id: str,
    body: QuestionUpdate,
    db: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(require_teacher)],
    course_id: int | None = None,
):
    return _update_question(question_id=question_id, body=body, db=db, user=user, course_id=course_id)


@router.delete("/teacher/courses/{course_id}/questions/{question_id:path}")
def delete_question(
    question_id: str, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)], course_id: int | None = None
):
    return _delete_question(question_id=question_id, db=db, user=user, course_id=course_id)


@router.get("/teacher/classrooms/{classroom_id}/releases")
def list_releases(classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    return _list_releases(classroom_id=classroom_id, db=db, user=user)


@router.get("/teacher/classrooms/{classroom_id}/students/{student_id}")
def student_record(classroom_id: int, student_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]):
    return _student_record(classroom_id=classroom_id, student_id=student_id, db=db, user=user)
