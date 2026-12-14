"""Counts on the course picker and assessment tabs must not fetch full papers."""

from sqlalchemy import event

from app.course_studio.models import CourseStudioExam
from app.models import Activity, ActivityQuestion, Chapter, CourseInstance, Material, Question
from app.narration.models import PageNarration


def test_lightweight_teacher_views(client, db, teacher, admin_account, student):
    headers = teacher["headers"]
    root = "/api/teacher/courses"
    cid = client.post(root, headers=headers, json={"name": "卡片测试"}).json()["id"]
    foreign = client.post(root, headers=admin_account["headers"], json={"name": "他人课程"}).json()["id"]
    chapter = Chapter(course_instance_id=cid, order_index=1, title="函数")
    deck = Material(course_instance_id=cid, title="课件", kind="pdf", status="ready", storage_key="private")
    db.add_all([chapter, deck])
    db.flush()
    db.add(PageNarration(material_id=deck.id, page_no=1, text="口播草稿", status="draft", page_hash="draft"))
    for label, owner, status in [
        ("shared", None, "ready"), ("other", admin_account["id"], "draft"), ("own", teacher["id"], "draft"),
    ]:
        db.add(Question(id=label, course_instance_id=cid, owner_id=owner, status=status, title=label, kind="boolean", prompt="题干"))
    db.add(CourseStudioExam(course_instance_id=cid, stable_id="exam", title="期末", variants={"A": {"questions": []}}))
    db.commit()

    statements = []

    def observe(conn, cursor, statement, *args):
        if statement.lstrip().upper().startswith(("SELECT", "WITH")):
            statements.append(statement)

    def read(path):
        statements.clear()
        engine = db.get_bind()
        event.listen(engine, "before_cursor_execute", observe)
        try:
            response = client.get(root + path, headers=headers)
        finally:
            event.remove(engine, "before_cursor_execute", observe)
        assert response.status_code == 200, response.text
        return response.json()

    cards = read("/card-stats")
    queries = len(statements)
    assert sum("allowed_courses" in sql for sql in statements) == 1
    assert cards[str(cid)] == {"chapters": 1, "questions": 1, "pending": 2}
    assert str(foreign) not in cards
    for i in range(14):
        db.add(CourseInstance(name=f"课程{i}", teacher_id=teacher["id"], package_id=f"pkg-{i}", package_version="1"))
    db.commit()
    assert len(read("/card-stats")) == len(cards) + 14
    assert len(statements) == queries
    assert client.get(root + "/card-stats", headers=student["headers"]).status_code == 403
    assert read(f"/{cid}/course-studio/assessment-counts") == {"question_count": 1, "exam_count": 1}
    assert all("variants" not in sql and "prompt" not in sql for sql in statements)
    assert client.get(f"{root}/{foreign}/course-studio/assessment-counts", headers=headers).status_code in {403, 404}
    assert set(read(f"/{cid}/catalog?view=activities")) == {"chapters", "activities"}
    assert all("knowledge_points" not in sql and "npcs" not in sql for sql in statements)
    assert set(read(f"/{cid}/catalog")) == {"chapters", "activities", "knowledge_points", "npcs"}

    activity = Activity(id="quiz", title="固定题单", chapter_id=chapter.id, course_instance_id=cid, kind="assessment")
    db.add(activity)
    for i in range(21):
        db.add(Question(id=f"fixed-{i}", course_instance_id=cid, owner_id=teacher["id"], status="ready",
                        kind="boolean", title=f"题 {i}", prompt="预览", source={"difficulty": "easy", "explanation": "私有解析"}))
    db.flush()
    db.add_all(ActivityQuestion(activity_id="quiz", question_id=f"fixed-{i}", order_index=20 - i) for i in range(21))
    db.add(ActivityQuestion(activity_id="quiz", question_id="other", order_index=21))
    db.commit()
    previews = read(f"/{cid}/activities/quiz/question-previews")
    assert [q["id"] for q in previews] == [f"fixed-{i}" for i in reversed(range(21))]
    assert set(previews[0]) == {"id", "title", "kind", "prompt_preview", "difficulty", "knowledge_point_ids"}
    assert "私有解析" not in str(previews)
    assert not any("question_secrets" in sql for sql in statements)
    assert client.get(f"{root}/{foreign}/activities/quiz/question-previews", headers=admin_account["headers"]).status_code == 404
