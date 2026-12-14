from sqlalchemy import event

from app.course_studio.models import CourseStudioJob
from app.models import CourseInstance, Question, QuestionSecret, User, now
from app.narration.models import NarrationRun
from conftest import make_material, make_question
from course_fixtures import create_test_class


def _draft(db, teacher, key):
    item = make_question(db, chapter_ids=[179], id=key, title=key, kind="fill", prompt="草稿", owner_id=teacher["id"])
    item.status = "draft"
    db.add(QuestionSecret(question_id=item.id, answer="Python", hidden_cases=[]))
    return item


def test_batch_approval_partial_failures_and_scope(client, db, classroom, teacher, student):
    cid = classroom["course_id"]
    headers = teacher["headers"]
    path = f"/api/teacher/courses/{cid}/questions"
    own = _draft(db, teacher, "mine")
    _draft(db, teacher, "shared").owner_id = None
    _draft(db, teacher, "foreign").owner_id = student["id"]
    _draft(db, teacher, "invalid").source = {"material_id": 999999}
    _draft(db, teacher, "stale").status = "disabled"
    _draft(db, teacher, "interactive").kind = "interactive"
    _draft(db, teacher, "wrong-answer").kind = "single_choice"
    db.commit()
    preview = client.get(path + "?reviewable=true&projection=approval&search=mine", headers=headers).json()
    assert preview["items"] == [{"id": own.id, "title": own.title, "status": "draft", "kind": "fill"}]
    ids = ["mine", "mine", "shared", "foreign", "invalid", "stale", "interactive", "wrong-answer", "absent"]
    body = {"question_ids": ids}
    endpoint = path + "/batch-approve"
    assert client.post(endpoint, json=body, headers=student["headers"]).status_code == 403
    before = db.get(CourseInstance, cid).revision
    response = client.post(endpoint, json=body, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["approved_ids"] == ["mine"]
    assert [error["id"] for error in response.json()["errors"]] == ids[2:]
    assert db.get(CourseInstance, cid).revision == before + 1
    assert db.get(Question, "mine").status == "ready"
    assert db.get(QuestionSecret, "mine").answer == "Python"
    assert db.get(Question, "stale").status == "disabled"
    assert client.post(endpoint, json=body, headers=headers).json()["approved_ids"] == []
    assert db.get(CourseInstance, cid).revision == before + 1
    assert client.post(endpoint, json={"question_ids": ["stale"], "expected_status": "disabled"},
                       headers=headers).json()["approved_ids"] == ["stale"]
    assert client.post(endpoint, json={"question_ids": ["mine"] * 101}, headers=headers).status_code == 422
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    assert client.post(endpoint, json={"question_ids": ["shared"]}, headers=headers).json()["approved_ids"] == ["shared"]


def test_batch_approval_constant_query_count(client, db, classroom, teacher):
    path = f"/api/teacher/courses/{classroom['course_id']}/questions/batch-approve"
    ids = [_draft(db, teacher, f"draft-{n}").id for n in range(101)]
    db.commit()
    counts = []
    statements = []

    def record(connection, cursor, statement, parameters, context, many):
        statements.append(statement)

    event.listen(db.get_bind(), "before_cursor_execute", record)
    try:
        for group in (ids[:1], ids[1:]):
            statements.clear()
            result = client.post(path, json={"question_ids": group}, headers=teacher["headers"])
            assert result.json() == {"approved_ids": group, "errors": []}
            counts.append(len(statements))
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", record)
    assert counts[1] <= counts[0] + 1


def test_inbox_matches_visible_jobs_and_keeps_details_opt_in(client, db, classroom, teacher, student):
    cid = classroom["course_id"]
    headers = teacher["headers"]
    _draft(db, teacher, "mine")
    material = make_material(db, title="课件", owner_id=teacher["id"], kind="presentation", chapter_ids=[179])
    failed = NarrationRun(material_id=material.id, kind="pipeline", started_at=now(), status="failed")
    db.add(failed)
    for i in range(24):
        db.add(CourseStudioJob(id=f"job-{i}", course_instance_id=cid, kind="exercises_generate",
                              scope_key=f"chapter:{i}", status="queued" if i < 21 else "failed",
                              progress={"retried": i == 22, "queue_dismissed": i == 23}))
    db.commit()
    path = f"/api/teacher/courses/{cid}/synthesis/inbox"
    assert client.get(path, headers=student["headers"]).status_code == 403
    assert client.get("/api/admin/synthesis/inbox", headers=headers).status_code == 403
    badge = client.get(path, headers=headers).json()
    assert set(badge) == {"active_count", "failed_keys", "review"}
    assert badge["active_count"] == 21
    assert set(badge["failed_keys"]) == {"studio:job-21", f"narration:{failed.id}"}
    assert badge["review"]["question_count"] == 1
    items = client.get(path + "?details=true", headers=headers).json()
    assert items["active_count"] == 21 and len(items["running"]) == 20
    assert len(items["history"]) == 4
    other = create_test_class(client, headers=headers, json={"name": "其他课程"}).json()["course_id"]
    other_base = f"/api/teacher/courses/{other}"
    empty = client.get(other_base + "/synthesis/inbox", headers=headers).json()
    assert empty["active_count"] == 0 and empty["failed_keys"] == [] and empty["review"]["question_count"] == 0
    response = client.post(other_base + "/questions/batch-approve", json={"question_ids": ["mine"]}, headers=headers)
    assert response.json()["approved_ids"] == []
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    global_summary = client.get("/api/admin/synthesis/inbox", headers=headers).json()
    assert global_summary["active_count"] == 21 and global_summary["review"] is None
