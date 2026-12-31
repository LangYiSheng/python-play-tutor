"""Deleting an activity can also retire its disposable questions, never its history."""
import pytest
from sqlalchemy import select

from app.material_blocks.models import MaterialInsertedPage
from app.models import (
    Activity, ActivityQuestion, AssessmentAttempt, Chapter, KnowledgePoint, LearningRecord,
    Material, Question, QuestionChapter, QuestionKnowledgePoint, Submission,
)
from test_activity_deletion import _goal_practice, confirm, preview
from test_curriculum import another_teacher


@pytest.fixture
def chapter(db, classroom, teacher):
    item = Chapter(id=9301, title="流程自动化", order_index=100, owner_id=teacher["id"])
    db.add(item)
    db.flush()
    db.add_all(KnowledgePoint(id=key, chapter_id=item.id, title=str(key), owner_id=teacher["id"])
               for key in (9301, 9302))
    db.flush()
    return item


def add_question(db, chapter, key, *, point=9301, **options):
    fields = {"kind": "boolean", "owner_id": chapter.owner_id, "status": "ready", **options}
    db.add(Question(id=key, title=key, prompt="判断", **fields))
    db.flush()
    db.add(QuestionChapter(question_id=key, chapter_id=chapter.id))
    if point:
        db.add(QuestionKnowledgePoint(question_id=key, knowledge_point_id=point))


def fixed(db, chapter, key, *questions, kind="practice", **content):
    db.add(Activity(id=key, title=key, chapter_id=chapter.id, owner_id=chapter.owner_id, kind=kind, content=content))
    db.flush()
    db.add_all(ActivityQuestion(activity_id=key, question_id=qid, order_index=i) for i, qid in enumerate(questions))


def cleanup(client, teacher, classroom, *keys):
    response = client.post(
        f"/api/teacher/courses/{classroom['course_id']}/content-deletions/preview", headers=teacher["headers"],
        json={"targets": [{"kind": "activity", "id": key} for key in keys], "include_related_questions": True},
    )
    assert response.status_code == 200, response.text
    return response.json()


def questions(plan, group):
    return {item["id"] for item in plan[group] if item["kind"] == "question"}


def test_exam_retirement_opt_in_preserves_attempt_grade_and_submission(client, db, teacher, student, classroom, chapter):
    add_question(db, chapter, "one-use", source={"usage": "assessment"})
    add_question(db, chapter, "shared")
    fixed(db, chapter, "quiz", "one-use", "shared", kind="assessment")
    fixed(db, chapter, "next", "shared", kind="assessment", published=False)
    fields = dict(user_id=student["id"], classroom_id=classroom["id"], activity_id="quiz")
    sheet = AssessmentAttempt(**fields, state="submitted", question_ids=["one-use", "shared"], answers={"one-use": True})
    sub = Submission(**fields, question_id="one-use", idempotency_key="answer", status="accepted")
    grade = LearningRecord(**fields, data={"score": 87})
    db.add_all([sheet, sub, grade])
    db.commit()
    initial = preview(client, teacher, classroom, "activity", "quiz")
    assert initial["related_question_count"] == 1
    assert initial["activity_question_cleanup"] == {"scope": "bound", "protected_count": 1, "pool_chapters": 0}
    assert questions(initial, "preserve") == {"one-use", "shared"} and not questions(initial, "remove")
    plan = cleanup(client, teacher, classroom, "quiz")
    assert questions(plan, "remove") == {"one-use"}
    assert questions(plan, "preserve") == {"shared"}
    assert not plan["recalculated_sheets"] and not plan["detach"]
    assert db.get(Question, "one-use").deleted_at is None
    result = confirm(client, teacher, classroom, plan)
    assert result.status_code == 200 and result.json()["removed"] == 2
    assert confirm(client, teacher, classroom, plan).json() == result.json()
    db.expire_all()
    assert not db.scalar(select(Question).filter_by(id="one-use"))
    assert db.get(ActivityQuestion, ("next", "shared"))
    assert sheet.state == "submitted" and sheet.question_ids == ["one-use", "shared"] and sheet.answers == {"one-use": True}
    assert grade.data == {"score": 87} and sub.status == "accepted"


@pytest.mark.parametrize("programming", [True, False])
def test_fixed_practice_deletes_only_its_bound_questions_on_request(client, db, teacher, classroom, chapter, programming):
    add_question(db, chapter, "unused")
    add_question(db, chapter, "bound", kind="python" if programming else "boolean")
    fixed(db, chapter, "fixed", "bound", practice_kind="programming" if programming else "objective")
    db.commit()
    plan = cleanup(client, teacher, classroom, "fixed")
    assert questions(plan, "remove") == {"bound"}
    assert confirm(client, teacher, classroom, plan).is_success
    assert set(db.scalars(select(Question.id).where(Question.id.in_(["bound", "unused"])))) == {"unused"}


def test_draw_cleanup_covers_all_chapter_points_and_protects_other_uses(client, db, teacher, classroom, chapter):
    _goal_practice(db, chapter, teacher["id"], "draw", [(9301, 1)])
    surviving = _goal_practice(db, chapter, teacher["id"], "draft", [(9302, 1)])
    surviving.content = {"published": False, "practice_rules": {"goals": [
        {"knowledge_point_id": 9302, "by_kind": {"boolean": 1}},
    ]}}
    for qid in ("eligible", "shared", "inline", "exam", "linked"):
        add_question(db, chapter, qid)
    add_question(db, chapter, "multi-tag")
    db.add(QuestionKnowledgePoint(question_id="multi-tag", knowledge_point_id=9302))
    add_question(db, chapter, "outside-goals", point=9302, kind="single_choice")
    add_question(db, chapter, "exclusive", source={"usage": "assessment"})
    add_question(db, chapter, "student", origin="student")
    add_question(db, chapter, "foreign", owner_id=another_teacher(db)["id"])
    add_question(db, chapter, "unassigned", point=None)
    add_question(db, chapter, "disabled", status="disabled")
    add_question(db, chapter, "staged", status="draft")
    add_question(db, chapter, "coding", kind="python")
    db.add(QuestionChapter(question_id="shared", chapter_id=179))
    db.add(Material(id=9301, title="讲义", owner_id=teacher["id"]))
    db.flush()
    db.add(MaterialInsertedPage(course_instance_id=classroom["course_id"], material_id=9301, after_page_no=1,
                                config={"question_ids": ["inline"]}))
    fixed(db, chapter, "bound", "linked")
    fixed(db, chapter, "test", "exam", kind="assessment")
    db.commit()
    before = set(db.scalars(select(Question.id)))
    initial = preview(client, teacher, classroom, "activity", "draw")
    assert not questions(initial, "remove") and initial["related_question_count"] == 2
    assert initial["activity_question_cleanup"] == {"scope": "chapter_pool", "pool_chapters": 1, "protected_count": 3}
    plan = cleanup(client, teacher, classroom, "draw")
    assert questions(plan, "remove") == {"eligible", "outside-goals"}
    assert questions(plan, "preserve") == {"multi-tag", "shared", "linked"}
    assert not plan["practice_adjustments"] and not plan["detach"]
    assert confirm(client, teacher, classroom, plan).is_success
    assert set(db.scalars(select(Question.id))) == before - {"eligible", "outside-goals"}
    assert db.get(ActivityQuestion, ("test", "exam")) and db.get(ActivityQuestion, ("bound", "linked"))


def test_deleted_activities_do_not_expand_implicit_targets_and_default_keeps_bank(client, db, teacher, classroom, chapter):
    add_question(db, chapter, "retained")
    fixed(db, chapter, "fixed", "retained")
    _goal_practice(db, chapter, teacher["id"], "draw", [(9301, 1)])
    db.commit()
    assert "activity_question_cleanup" not in preview(client, teacher, classroom, "question", "retained")
    assert "activity_question_cleanup" not in preview(client, teacher, classroom, "chapter", chapter.id)
    for key in ("fixed", "draw"):
        plan = preview(client, teacher, classroom, "activity", key)
        assert confirm(client, teacher, classroom, plan).is_success
        assert db.scalar(select(Question).filter_by(id="retained"))


def test_batch_deduplicates_and_rechecks_late_changes_without_revision_bump(client, db, teacher, classroom, chapter):
    add_question(db, chapter, "change")
    fixed(db, chapter, "one", "change")
    _goal_practice(db, chapter, teacher["id"], "draw", [(9301, 1)])
    db.commit()
    single = cleanup(client, teacher, classroom, "one")
    assert single["related_question_count"] == 0 and questions(single, "preserve") == {"change"}
    plan = cleanup(client, teacher, classroom, "one", "draw", "one")
    assert plan["related_question_count"] == 1 and len(plan["remove"]) == 3
    assert plan["activity_question_cleanup"]["scope"] == "mixed"
    fixed(db, chapter, "late-draft", "change", published=False)
    db.commit()
    assert confirm(client, teacher, classroom, plan).status_code == 409
    db.rollback()
    assert db.get(ActivityQuestion, ("one", "change")) and db.get(ActivityQuestion, ("late-draft", "change"))
    refreshed = cleanup(client, teacher, classroom, "one", "draw", "late-draft")
    assert confirm(client, teacher, classroom, refreshed).json()["removed"] == 4
