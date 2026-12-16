from app.models import QuestionVersion
from test_activity_deletion import authored, confirm, preview  # noqa: F401


def test_chapter_removal_preserves_original_question_links_and_records_new_edition(client, db, teacher, classroom, authored):  # noqa: F811
    chapter, _, point, questions, _ = authored
    question = questions[0]
    revision = question.definition_revision
    plan = preview(client, teacher, classroom, "chapter", chapter.id)
    assert confirm(client, teacher, classroom, plan).is_success
    db.refresh(question)
    assert question.definition_revision == revision + 1
    previous = db.get(QuestionVersion, (question.id, revision))
    current = db.get(QuestionVersion, (question.id, revision + 1))
    assert previous.chapter_ids == [179, chapter.id] and previous.knowledge_point_ids == [point.id]
    assert current.chapter_ids == [179] and not current.knowledge_point_ids
