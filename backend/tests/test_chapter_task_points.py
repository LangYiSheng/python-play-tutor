"""The same published content controls task lists, reading evidence and stale submissions."""
from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.chapter_tasks.router import Heartbeat, update_evidence
from app.chapter_tasks.rules import reading_task, validate_rule
from app.models import Chapter, ChapterRelease, Classroom, CourseInstance, Material, MaterialParticipation, Membership, PlayerPosition, Question, QuestionChapter, QuestionSecret, now
from app.world_config import load_world_config


def test_chapter_tasks_reports_saved_position_or_default_spawn(client, db, classroom, student):
    url = f"/api/chapter-tasks?classroom_id={classroom['id']}"
    result = client.get(url, headers=student["headers"])
    assert result.status_code == 200, result.text
    assert result.json()["player_position"] == {**load_world_config()["default_spawn"], "chapter_id": None, "map_revision": 1}
    saved = {"map_key": "library", "tile_x": 8, "tile_y": 9, "direction": "left", "chapter_id": 179}
    db.add(PlayerPosition(user_id=student["id"], classroom_id=classroom["id"], **saved))
    db.commit()
    current = client.get(url, headers=student["headers"])
    assert current.json()["player_position"] == {**saved, "map_revision": None}
    assert current.json()["chapters"] == result.json()["chapters"]


def test_page_and_time_evidence(monkeypatch):
    material = SimpleNamespace(id=1, title="课件", kind="pdf", status="ready", content={"pages": [
        {"id": 33, "page_no": 1}, {"id": 19, "page_no": 2}, {"id": 47, "page_no": 3}]})
    rule = {"scope": "count", "count": 2, "minimum_seconds": 10}
    link = SimpleNamespace(chapter_id=1, required=True, rule=rule)
    validate_rule(rule, material)
    start = now()
    state = {}
    for seq, (offset, page, visible) in enumerate([(0, 33, True), (5, 33, False), (105, 19, True), (110, 19, False)], 1):
        monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=offset))
        beat = Heartbeat(sequence=seq, session_id="reader", page_id=page, visible=visible)
        state = update_evidence(state, beat, material)
        assert update_evidence(state, beat, material) == state
    task = reading_task(link, material, state)
    assert task["completed"] and task["read_count"] == 2 and task["seconds"] == 10
    assert list(zip(task["visited_pages"], task["visited_page_ids"], strict=True)) == [(1, 33), (2, 19)]
    link.rule = {"scope": "range", "start_page": 2, "end_page": 3}
    partial = reading_task(link, material, {**state, "pages": [19, 33, 999]})
    assert list(zip(partial["visited_pages"], partial["visited_page_ids"], strict=True)) == [(1, 33), (2, 19)]
    assert (partial["read_count"], partial["read_total"], partial["completed"]) == (1, 2, False)
    complete = reading_task(link, material, {**state, "pages": [19, 33, 47]})
    assert (complete["read_count"], complete["read_total"], complete["completed"]) == (2, 2, True)
    with pytest.raises(ValueError):
        validate_rule({"scope": "count", "count": 4}, material)


def test_chapter_changes_gate_saved_pages_and_existing_attempts(client, db, teacher, student, monkeypatch):
    course = CourseInstance(teacher_id=teacher["id"], name="教学测试", package_id="points", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="任务点测试", join_code="private-test")
    db.add(room)
    db.flush()
    db.add(Membership(user_id=student["id"], classroom_id=room.id))
    chapters = [Chapter(title=f"第{i}章", order_index=i, course_instance_id=course.id) for i in range(1, 6)]
    db.add_all(chapters)
    db.flush()
    db.add_all(ChapterRelease(classroom_id=room.id, chapter_id=c.id, status="published") for c in chapters)
    chapter = chapters[0]
    pdf = Material(title="必读", kind="pdf", course_instance_id=course.id, content={"pages": [{"id": 999, "page_no": 1}]})
    question = Question(id="task-objective", title="判断", kind="boolean", status="ready", prompt="判断", course_instance_id=course.id)
    exam_question = Question(id="task-exam", title="测验判断", kind="boolean", status="ready", prompt="测验判断", course_instance_id=course.id)
    python = Question(id="task-code", title="输出", kind="python", status="ready", prompt="输出 1",
                      samples=[{"input": "", "output": "1"}], course_instance_id=course.id)
    db.add_all([pdf, question, exam_question, python])
    db.flush()
    for item in (question, exam_question):
        db.add_all([QuestionChapter(question_id=item.id, chapter_id=chapter.id), QuestionSecret(question_id=item.id, answer=True)])
    db.add(QuestionChapter(question_id=python.id, chapter_id=chapter.id))
    db.commit()
    student_h, teacher_h = student["headers"], teacher["headers"]
    query = f"?classroom_id={room.id}"
    course_path = f"/api/teacher/courses/{course.id}"
    material_path = f"{course_path}/chapters/{chapter.id}/material-tasks/{pdf.id}"

    def publish(key, kind, required=True, coding=False):
        selected = exam_question if kind == "assessment" else python if coding else question
        result = client.post(f"{course_path}/activities", headers=teacher_h, json={
            "id": key, "title": key, "chapter_id": chapter.id, "kind": kind, "required": required,
            "practice_kind": "programming" if coding else "objective", "question_ids": [selected.id]})
        assert result.status_code == 201, result.text
        return result.json()["id"]

    def chapter_tasks():
        result = client.get("/api/chapter-tasks" + query, headers=student_h)
        assert result.status_code == 200, result.text
        assert len(result.json()["chapters"]) == 5
        return {t["id"]: t for t in result.json()["chapters"][0]["tasks"]}

    objective = publish("concepts", "practice")
    programming = publish("coding", "practice", coding=True)
    optional = publish("extra", "practice", False)
    exam = publish("paper", "assessment")
    exam2 = publish("second-paper", "assessment")
    exercise = {"classroom_id": room.id, "activity_id": objective, "question_id": question.id,
                "idempotency_key": "attempt-0001", "answer": True}
    assert not chapter_tasks()[objective]["locked"]
    assert client.put(material_path, headers=teacher_h, json={"required": True, "rule": {}}).status_code == 200
    assert client.post("/api/submissions", headers=student_h, json=exercise).status_code == 403
    assert client.get(f"/api/activities/{exam}/assessment" + query, headers=student_h).status_code == 403
    beat_url = f"/api/chapters/{chapter.id}/materials/{pdf.id}/participation" + query
    beat = {"page_id": 999, "session_id": "pdf", "visible": True, "sequence": 1}
    start = now()
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start)
    assert client.post(beat_url, headers=student_h, json=beat).status_code == 200
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=2))
    assert client.post(beat_url, headers=student_h, json={**beat, "visible": False, "sequence": 2}).json()["completed"]
    assert db.scalar(select(MaterialParticipation).where(MaterialParticipation.material_id == pdf.id))
    assert not chapter_tasks()[optional]["locked"]
    response = client.post("/api/submissions", headers=student_h, json=exercise)
    assert response.status_code == 201, response.text
    assert chapter_tasks()[exam]["locked"]
    coding = {"classroom_id": room.id, "activity_id": programming, "question_id": python.id, "code": "print(1)",
              "idempotency_key": "code-attempt-0001", "browser_cases": [{"input": "", "output": "1", "stdout": "1", "stderr": ""}]}
    result = client.post("/api/submissions", headers=student_h, json=coding)
    assert result.status_code == 201, result.text
    assert not chapter_tasks()[exam]["locked"] and not chapter_tasks()[exam2]["locked"]
    answers = [{"question_id": exam_question.id, "answer": False}]
    draft = {"classroom_id": room.id, "revision": 0, "answers": answers}
    paper_url = f"/api/activities/{exam}/assessment"
    assert client.put(paper_url, headers=student_h, json=draft).status_code == 200
    paper = {"classroom_id": room.id, "answers": answers, "idempotency_key": "exam-attempt-0001"}
    result = client.post(paper_url + "/submit", headers=student_h, json=paper)
    assert result.status_code == 201, result.text
    assert result.json()["completed"] and result.json()["score"] == 0
    second_paper_url = f"/api/activities/{exam2}/assessment"
    saved = client.put(second_paper_url, headers=student_h, json=draft)
    assert saved.status_code == 200
    supplement = Material(title="补充讲义", kind="pdf", course_instance_id=course.id,
                          content={"pages": [{"id": 891, "page_no": 1}]})
    db.add(supplement)
    db.commit()
    addition = f"{course_path}/chapters/{chapter.id}/material-tasks/{supplement.id}"
    assert client.put(addition, headers=teacher_h, json={"required": True}).status_code == 200
    states = chapter_tasks()
    assert states[objective]["completed"] and states[exam]["completed"] and states[exam2]["locked"] and states[optional]["locked"]
    assert client.get(paper_url + query, headers=student_h).json()["score"] == 0
    assert client.put(second_paper_url, headers=student_h, json=draft).status_code == 403
    resubmission = {**paper, "idempotency_key": "second-exam-attempt"}
    assert client.post(second_paper_url + "/submit", headers=student_h, json=resubmission).status_code == 403
    extra_path = f"/api/chapters/{chapter.id}/materials/{supplement.id}/participation" + query
    assert client.post(extra_path, headers=student_h, json={**beat, "page_id": 891}).status_code == 200
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=4))
    assert client.post(extra_path, headers=student_h, json={**beat, "page_id": 891, "sequence": 2, "visible": False}).json()["completed"]
    restored = client.get(second_paper_url + query, headers=student_h)
    assert restored.json()["revision"] == saved.json()["revision"]
    assert restored.json()["answers"] == saved.json()["answers"]
    assert client.post(second_paper_url + "/submit", headers=student_h, json=resubmission).json()["completed"]
    assert not chapter_tasks()[optional]["completed"]
    assert client.get("/api/chapter-tasks" + query, headers=student_h).json()["chapters"][0]["completed"]

    # A second chapter may use this same document with an independent rule and evidence.
    second = chapters[1]
    other_material_path = f"{course_path}/chapters/{second.id}/material-tasks/{pdf.id}"
    assert client.put(other_material_path, headers=teacher_h, json={"required": True}).status_code == 200
    second_state = client.get("/api/chapter-tasks" + query, headers=student_h).json()["chapters"][1]
    assert len(second_state["tasks"]) == 1 and not second_state["completed"]
    second_beat = f"/api/chapters/{second.id}/materials/{pdf.id}/participation" + query
    assert client.post(second_beat, headers=student_h, json=beat).status_code == 200
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=6))
    assert client.post(second_beat, headers=student_h, json={**beat, "visible": False, "sequence": 2}).json()["completed"]
    assert client.get("/api/chapter-tasks" + query, headers=student_h).json()["chapters"][1]["completed"]
    sibling = Classroom(course_id=course.id, name="另一个班", join_code="test-sibling")
    db.add(sibling)
    db.commit()
    assert client.get(f"/api/chapter-tasks?classroom_id={sibling.id}", headers=student_h).status_code == 403
    assert client.post(f"/api/chapters/{second.id}/materials/{pdf.id}/participation?classroom_id={sibling.id}",
                       headers=student_h, json=beat).status_code == 403


def test_material_order_is_atomic_and_local_to_chapter(client, db, teacher):
    course = CourseInstance(teacher_id=teacher["id"], name="排序测试", package_id="sort", package_version="1")
    db.add(course)
    db.flush()
    chapters = [Chapter(title=str(i), order_index=i, course_instance_id=course.id) for i in (1, 2)]
    materials = [Material(title=str(i), kind="pdf", course_instance_id=course.id,
                          content={"pages": [{"id": i, "page_no": 1}]}) for i in (1, 2, 3)]
    db.add_all(chapters + materials)
    db.commit()
    headers = teacher["headers"]
    paths = [f"/api/teacher/courses/{course.id}/chapters/{ch.id}/material-tasks" for ch in chapters]
    ids = [m.id for m in materials]
    for path in paths:
        for mid in ids:
            assert client.put(f"{path}/{mid}", headers=headers, json={"required": True, "rule": {"scope": "all"}}).is_success

    def reorder(previous, ordered):
        return client.put(paths[0] + "/order", headers=headers, json={"previous": previous, "ordered": ordered})

    reverse = ids[::-1]
    assert reorder(ids, reverse).is_success
    assert reorder(ids, reverse).is_success
    assert reorder(ids, ids).status_code == 409
    assert reorder(reverse, [ids[0]] * 3).status_code == 409
    for path, expected in zip(paths, [reverse, ids]):
        rows = client.get(path, headers=headers).json()["items"]
        assert [r["material_id"] for r in rows] == expected
        assert all(r["required"] and r["rule"] == {"scope": "all"} for r in rows)


def test_legacy_unattempted_assessment_unlocks_chapters_consistently_with_insights(
    client, db, teacher, student
):
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import func
    from app.models import Activity, ActivityQuestion, AssessmentAttempt, Submission

    course = CourseInstance(teacher_id=teacher["id"], name="历史完卷一致性", package_id="hot16", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="老生班级", join_code="hot16-join")
    db.add(room)
    db.flush()
    db.add(Membership(user_id=student["id"], classroom_id=room.id))
    ch1 = Chapter(title="第1章", order_index=1, course_instance_id=course.id)
    ch2 = Chapter(title="第2章", order_index=2, course_instance_id=course.id)
    db.add_all([ch1, ch2])
    db.flush()
    db.add_all(
        [
            ChapterRelease(classroom_id=room.id, chapter_id=ch1.id, status="published"),
            ChapterRelease(classroom_id=room.id, chapter_id=ch2.id, status="published"),
        ]
    )
    q1 = Question(id="hot16-q1", title="题1", kind="boolean", status="ready", prompt="判断1", course_instance_id=course.id)
    q2 = Question(id="hot16-q2", title="题2", kind="boolean", status="ready", prompt="判断2", course_instance_id=course.id)
    q_retired = Question(
        id="hot16-q-old",
        title="已删旧题",
        kind="boolean",
        status="ready",
        prompt="旧题",
        course_instance_id=course.id,
        deleted_at=now(),
    )
    exam = Activity(
        id="hot16-exam",
        title="第一章测验",
        kind="assessment",
        chapter_id=ch1.id,
        course_instance_id=course.id,
        owner_id=teacher["id"],
        content={"published": True},
    )
    db.add_all([q1, q2, q_retired, exam])
    db.flush()
    for q in (q1, q2, q_retired):
        db.add(QuestionChapter(question_id=q.id, chapter_id=ch1.id))
        db.add(QuestionSecret(question_id=q.id, answer=True))
    for idx, q in enumerate((q1, q2)):
        db.add(ActivityQuestion(activity_id=exam.id, question_id=q.id, order_index=idx))
    db.commit()

    student_h, teacher_h = student["headers"], teacher["headers"]
    moment = datetime(2026, 3, 1, tzinfo=timezone.utc)

    # 1) Browser practice source or partial graded submission does NOT lock/complete the exam
    db.add_all(
        [
            Submission(
                user_id=student["id"],
                classroom_id=room.id,
                activity_id=exam.id,
                question_id=q1.id,
                idempotency_key="hot16-browser-1",
                mode="submit",
                answer=True,
                status="accepted",
                feedback={"source": "browser_practice"},
                created_at=moment,
            ),
            Submission(
                user_id=student["id"],
                classroom_id=room.id,
                activity_id=exam.id,
                question_id=q2.id,
                idempotency_key="hot16-browser-2",
                mode="submit",
                answer=True,
                status="accepted",
                feedback={"source": "browser_practice"},
                created_at=moment,
            ),
            Submission(
                user_id=student["id"],
                classroom_id=room.id,
                activity_id=exam.id,
                question_id=q1.id,
                idempotency_key="hot16-formal-q1",
                mode="submit",
                answer=True,
                status="accepted",
                feedback={},
                created_at=moment + timedelta(seconds=1),
            ),
        ]
    )
    db.commit()

    tasks_partial = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    assert not tasks_partial["chapters"][0]["completed"]
    assert not tasks_partial["chapters"][0]["tasks"][0]["handed_in"]
    world_partial = client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()
    assert world_partial["unlocked_chapter_ids"] == [ch1.id]

    # 2) Pending formal submission marks handed_in + grading, still blocks ch2, matches insights
    pending_sub = Submission(
        user_id=student["id"],
        classroom_id=room.id,
        activity_id=exam.id,
        question_id=q2.id,
        idempotency_key="hot16-formal-q2",
        mode="submit",
        answer=False,
        status="prepared",
        feedback={},
        created_at=moment + timedelta(seconds=2),
    )
    db.add(pending_sub)
    db.commit()

    tasks_pending = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    exam_task_pending = tasks_pending["chapters"][0]["tasks"][0]
    assert exam_task_pending["handed_in"] is True
    assert exam_task_pending["grading_status"] == "grading"
    assert exam_task_pending["completed"] is False
    assert client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()["unlocked_chapter_ids"] == [ch1.id]
    insights_pending = client.get(f"/api/teacher/courses/{course.id}/insights", headers=teacher_h).json()
    assert insights_pending["assessment_summary"]["grading"] == 1
    assert insights_pending["assessment_summary"]["graded"] == 0

    # 3) Once graded, BEFORE opening /assessment (0 AssessmentAttempt rows!), chapter-tasks, world & insights all agree!
    pending_sub.status = "wrong_answer"
    db.commit()
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt).where(AssessmentAttempt.classroom_id == room.id)) == 0

    tasks_before_open = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    world_before_open = client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()
    insights_graded = client.get(f"/api/teacher/courses/{course.id}/insights", headers=teacher_h).json()

    assert db.scalar(select(func.count()).select_from(AssessmentAttempt).where(AssessmentAttempt.classroom_id == room.id)) == 0
    assert tasks_before_open["chapters"][0]["completed"] is True
    exam_task_before = tasks_before_open["chapters"][0]["tasks"][0]
    assert (exam_task_before["completed"], exam_task_before["handed_in"], exam_task_before["grading_status"]) == (
        True,
        True,
        "graded",
    )
    assert (exam_task_before["current"], exam_task_before["total"]) == (2, 2)
    assert world_before_open["unlocked_chapter_ids"] == [ch1.id, ch2.id]
    assert insights_graded["assessment_summary"]["graded"] == 1
    assert insights_graded["completion"]["required_completed"] == 1

    # 4) Opening /assessment binds the legacy attempt; chapter-tasks and world stay 100% identical!
    opened = client.get(f"/api/activities/{exam.id}/assessment?classroom_id={room.id}", headers=student_h)
    assert opened.status_code == 200 and opened.json()["legacy"] is True and opened.json()["score"] == 50
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt).where(AssessmentAttempt.classroom_id == room.id)) == 1

    tasks_after_open = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    world_after_open = client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()
    assert tasks_after_open["chapters"] == tasks_before_open["chapters"]
    assert world_after_open["unlocked_chapter_ids"] == world_before_open["unlocked_chapter_ids"]


def test_invalid_bound_question_never_shrinks_legacy_denominator_or_unlocks_next_chapter(
    client, db, teacher, student
):
    from app.models import Activity, ActivityQuestion, Submission

    course = CourseInstance(teacher_id=teacher["id"], name="无效绑定防缩分母", package_id="inv-bind", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="防误解锁班", join_code="inv-bind-join")
    db.add(room)
    db.flush()
    db.add(Membership(user_id=student["id"], classroom_id=room.id))
    ch1 = Chapter(title="第1章", order_index=1, course_instance_id=course.id)
    ch2 = Chapter(title="第2章", order_index=2, course_instance_id=course.id)
    db.add_all([ch1, ch2])
    db.flush()
    db.add_all(
        [
            ChapterRelease(classroom_id=room.id, chapter_id=ch1.id, status="published"),
            ChapterRelease(classroom_id=room.id, chapter_id=ch2.id, status="published"),
        ]
    )

    q_ready = Question(id="inv-q-ready", title="就绪题", kind="boolean", status="ready", prompt="1", course_instance_id=course.id)
    q_disabled = Question(id="inv-q-disabled", title="停用题", kind="boolean", status="disabled", prompt="2", course_instance_id=course.id)
    exam = Activity(
        id="inv-bind-exam",
        title="含停用题旧测验",
        kind="assessment",
        chapter_id=ch1.id,
        course_instance_id=course.id,
        owner_id=teacher["id"],
        content={"published": True},
    )
    db.add_all([q_ready, q_disabled, exam])
    db.flush()
    db.add_all(
        [
            QuestionChapter(question_id=q_ready.id, chapter_id=ch1.id),
            QuestionChapter(question_id=q_disabled.id, chapter_id=ch1.id),
            QuestionSecret(question_id=q_ready.id, answer=True),
            QuestionSecret(question_id=q_disabled.id, answer=True),
            ActivityQuestion(activity_id=exam.id, question_id=q_ready.id, order_index=0),
            ActivityQuestion(activity_id=exam.id, question_id=q_disabled.id, order_index=1),
            Submission(
                id="inv-legacy-sub-1",
                user_id=student["id"],
                classroom_id=room.id,
                activity_id=exam.id,
                question_id=q_ready.id,
                idempotency_key="inv-legacy-sub-1",
                mode="submit",
                answer=True,
                status="accepted",
            ),
        ]
    )
    db.commit()

    student_h, teacher_h = student["headers"], teacher["headers"]

    # 1) Status: q_disabled is disabled -> denominator stays 2, NOT completed, Chapter 2 stays locked!
    tasks = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    task = tasks["chapters"][0]["tasks"][0]
    assert task["total"] == 2
    assert task["completed"] is False and task["handed_in"] is False
    assert tasks["chapters"][0]["completed"] is False
    world = client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()
    assert world["unlocked_chapter_ids"] == [ch1.id]

    insights = client.get(f"/api/teacher/courses/{course.id}/insights", headers=teacher_h).json()
    assert insights["assessment_summary"]["graded"] == 0
    assert insights["completion"]["required_completed"] == 0

    # 2) Even if q_disabled becomes ready, if its QuestionChapter link is missing -> still invalid, denominator stays 2!
    q_disabled.status = "ready"
    db.query(QuestionChapter).filter_by(question_id=q_disabled.id, chapter_id=ch1.id).delete()
    db.commit()

    tasks_unlinked = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    assert tasks_unlinked["chapters"][0]["tasks"][0]["total"] == 2
    assert tasks_unlinked["chapters"][0]["tasks"][0]["completed"] is False
    assert client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()["unlocked_chapter_ids"] == [ch1.id]

    # 3) Restore QuestionChapter, then soft-delete q_disabled WITHOUT removing ActivityQuestion -> still total=2, NOT completed!
    db.add(QuestionChapter(question_id=q_disabled.id, chapter_id=ch1.id))
    q_disabled.deleted_at = now()
    db.commit()

    tasks_soft_del = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
    assert tasks_soft_del["chapters"][0]["tasks"][0]["total"] == 2
    assert tasks_soft_del["chapters"][0]["tasks"][0]["completed"] is False
    assert client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()["unlocked_chapter_ids"] == [ch1.id]
    assert client.get(f"/api/activities/{exam.id}/assessment?classroom_id={room.id}", headers=student_h).status_code == 409

    # 4) Dangling ActivityQuestion pointing to a missing Question row -> still total=2, NOT completed!
    from sqlalchemy import text
    db.execute(text("PRAGMA foreign_keys=OFF"))
    try:
        db.execute(
            text("UPDATE activity_questions SET question_id = 'missing-ghost-qid' WHERE activity_id = :aid AND question_id = :qid"),
            {"aid": exam.id, "qid": q_disabled.id},
        )
        db.commit()
        db.expire_all()
        tasks_missing = client.get(f"/api/chapter-tasks?classroom_id={room.id}", headers=student_h).json()
        assert tasks_missing["chapters"][0]["tasks"][0]["total"] == 2
        assert tasks_missing["chapters"][0]["tasks"][0]["completed"] is False
        assert client.get(f"/api/world?classroom_id={room.id}", headers=student_h).json()["unlocked_chapter_ids"] == [ch1.id]
    finally:
        db.execute(
            text("UPDATE activity_questions SET question_id = :qid WHERE activity_id = :aid AND question_id = 'missing-ghost-qid'"),
            {"aid": exam.id, "qid": q_disabled.id},
        )
        db.commit()
        db.execute(text("PRAGMA foreign_keys=ON"))


def test_participation_heartbeat_acquires_sqlite_learner_lock_and_rechecks_state_in_lock(
    client, db, teacher, student, classroom, monkeypatch
):
    from sqlalchemy import event
    import app.chapter_tasks.router as router_mod

    cid = classroom["id"]
    material = db.get(Material, 186)
    page = material.content["pages"][0]
    path = f"/api/chapters/179/materials/186/participation?classroom_id={cid}"

    # 1) Verify SQLite write reservation (`UPDATE users`) occurs BEFORE `SELECT ... FROM material_participations`
    executed: list[str] = []

    def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        sql = statement.strip()
        if sql.upper().startswith(("SELECT", "UPDATE", "INSERT")):
            executed.append(sql)

    event.listen(db.bind, "before_cursor_execute", listener)
    try:
        ok_res = client.post(
            path,
            headers=student["headers"],
            json={"page_id": page["id"], "sequence": 1, "session_id": "lock-order-sess", "visible": True},
        )
    finally:
        event.remove(db.bind, "before_cursor_execute", listener)
    assert ok_res.status_code == 200, ok_res.text
    lock_idx = next(i for i, s in enumerate(executed) if s.upper().startswith("UPDATE USERS"))
    mp_idx = next(i for i, s in enumerate(executed) if "material_participation" in s.lower())
    assert lock_idx < mp_idx, f"Expected UPDATE users before reading material_participation: {executed}"

    # 2) Simulate concurrent state change right as lock_learner acquires the lock -> in-lock recheck rejects!
    real_lock = router_mod.lock_learner

    def lock_and_pause_release(session, user_id):
        real_lock(session, user_id)
        rel = session.get(ChapterRelease, (cid, 179))
        rel.status = "paused"
        session.flush()

    monkeypatch.setattr(router_mod, "lock_learner", lock_and_pause_release)
    blocked = client.post(
        path,
        headers=student["headers"],
        json={"page_id": page["id"], "sequence": 2, "session_id": "lock-order-sess", "visible": False},
    )
    assert blocked.status_code == 403
    assert "尚未开放" in blocked.json()["detail"]
