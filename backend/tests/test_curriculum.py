from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.auth import hash_password, issue
from app.content_relations import (
    activity_questions,
    material_chapter_ids,
    material_in_chapter,
    question_chapter_ids,
    question_knowledge_point_ids,
    set_activity_questions,
    set_material_chapters,
    set_question_chapters,
    set_question_knowledge_points,
)
from app.models import Activity, ActivityQuestion, Chapter, KnowledgePoint, User
from conftest import make_material, make_question
from course_fixtures import create_test_class


def another_teacher(db):
    user = User(student_id="70497433634061", name="Other", role="teacher", password_hash=hash_password("curriculum-other-password"))
    db.add(user)
    db.commit()
    return {"id": user.id, "headers": {"Authorization": "Bearer " + issue(db, user)["access_token"]}}


def test_point_reference_check_respects_activity_course(client, db, teacher, classroom):
    headers = teacher["headers"]
    course_id = classroom["course_id"]
    chapter = db.scalar(select(Chapter).where(Chapter.course_instance_id == course_id))
    point = KnowledgePoint(title="待删除知识点", course_instance_id=course_id, chapter_id=chapter.id, owner_id=teacher["id"])
    db.add(point)
    db.flush()
    path = f"/api/teacher/courses/{course_id}/knowledge-points/{point.id}"
    other = client.post("/api/teacher/courses", json={"name": "独立课程"}, headers=headers).json()["id"]
    foreign = Chapter(course_instance_id=other, order_index=1, title="独立章节")
    db.add(foreign)
    db.flush()
    # A stale numeric reference in a different course cannot block this course's edit.
    for owner, target in ((course_id, chapter), (other, foreign)):
        db.add(Activity(id=f"check-{owner}", course_instance_id=owner, chapter_id=target.id, owner_id=teacher["id"],
                        title="关联检查", kind="practice", content={"knowledge_point_ids": [point.id]}))
    db.commit()
    assert client.delete(path, headers=headers).status_code == 409
    preview = client.post(f"/api/teacher/courses/{course_id}/content-deletions/preview", headers=headers,
                          json={"targets": [{"kind": "knowledge_point", "id": str(point.id)}]}).json()
    assert [item["id"] for item in preview["detach"] if item["kind"] == "activity"] == [f"check-{course_id}"]
    assert not preview["blockers"]


def test_teacher_owns_chapter_and_kc_crud_shared_is_readonly(client, db, teacher, student, classroom):
    headers = teacher["headers"]
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/chapters", json={"title": "No student author"}, headers=student["headers"]).status_code == 403
    chapter = client.post(f"/api/teacher/courses/{classroom['course_id']}/chapters", json={"title": "Teacher chapter"}, headers=headers)
    assert chapter.status_code == 201, chapter.text
    chapter = chapter.json()
    cid = chapter["id"]
    assert chapter["owner_id"] == teacher["id"] and chapter["order_index"] > 7
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/chapters/{cid}", json={"title": "Updated"}, headers=headers).json()["title"] == "Updated"
    point = client.post(
        f"/api/teacher/courses/{classroom['course_id']}/knowledge-points",
        json={"chapter_id": cid, "title": "A real authored point", "content": {"summary": "Teacher-authored curriculum metadata"}},
        headers=headers)
    assert point.status_code == 201, point.text
    point = point.json()
    kid = point["id"]
    assert point["owner_id"] == teacher["id"]
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/{kid}", json={"title": "Updated point"}, headers=headers).status_code == 200
    listing = client.get(f"/api/teacher/courses/{classroom['course_id']}/catalog", headers=headers).json()
    assert next(p for p in listing["knowledge_points"] if p["id"] == kid)["title"] == "Updated point"
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/chapters/179", json={"title": "Illegal overwrite"}, headers=headers).status_code == 403
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/1809", json={"title": "Illegal overwrite"}, headers=headers).status_code == 403
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/chapters/179", headers=headers).status_code == 403
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/chapters/{cid}", headers=headers).status_code == 409
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/{kid}", headers=headers).status_code == 409
    from test_activity_deletion import preview, confirm
    plan = preview(client, teacher, classroom, "chapter", cid)
    assert confirm(client, teacher, classroom, plan).status_code == 200


def test_private_chapter_cannot_be_seen_bound_or_published_by_another_teacher(client, db, teacher, student, classroom):
    other = another_teacher(db)
    other_class = create_test_class(client, json={"name": "Other class"}, headers=other["headers"]).json()
    assert client.get(f"/api/teacher/courses/{other_class['course_id']}", headers=other["headers"]).status_code == 200
    chapter = client.post(f"/api/teacher/courses/{classroom['course_id']}/chapters", json={"title": "PRIVATE_CHAPTER"}, headers=teacher["headers"]).json()
    cid = chapter["id"]
    point = client.post(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points", json={"chapter_id": cid, "title": "PRIVATE_POINT"}, headers=teacher["headers"]).json()
    for path, payload in ((f"/api/teacher/courses/{classroom['course_id']}/chapters/{cid}", {"title": "Steal"}), (f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/{point['id']}", {"title": "Steal"})):
        assert client.put(path, json=payload, headers=other["headers"], params={"classroom_id": classroom["id"]}).status_code == 403
    other_listing = client.get(f"/api/teacher/courses/{classroom['course_id']}/catalog", headers=other["headers"])
    assert "PRIVATE_CHAPTER" not in other_listing.text and "PRIVATE_POINT" not in other_listing.text
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points", json={"chapter_id": cid, "title": "Cannot bind"}, headers=other["headers"]).status_code == 403
    assert (
        client.put(f"/api/teacher/classrooms/{other_class['id']}/releases/{cid}", json={"status": "published"}, headers=other["headers"]).status_code
        == 404
    )
    bad_activity = {
        "id": "cross-chapter",
        "chapter_id": cid,
        "title": "Cross private chapter",
        "kind": "practice",
        "knowledge_point_ids": [point["id"]]}
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", json=bad_activity, headers=other["headers"]).status_code == 403
    assert (
        client.post(
            f"/api/teacher/courses/{classroom['course_id']}/materials/upload",
            data={"chapter_ids": "[" + str(cid) + "]", "title": "Cross private chapter"},
            files={"file": ("test.txt", b"test", "text/plain")},
            headers=other["headers"]).status_code
        == 403
    )
    # Private chapter is hidden from students until their own class owner publishes it.
    assert "PRIVATE_CHAPTER" not in client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).text
    authored = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=teacher["headers"],
                           json={"id": "private-q", "title": "Verify", "kind": "boolean", "prompt": "True?",
                                 "answer": True, "chapter_ids": [cid], "status": "ready"})
    assert authored.status_code == 201, authored.text
    own_activity = {**bad_activity, "id": "private-own", "question_ids": [authored.json()["id"]]}
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", json=own_activity, headers=teacher["headers"])
    assert created.status_code == 201
    activity_id = created.json()["id"]
    assert client.get(f"/api/activities/{activity_id}?classroom_id={classroom['id']}", headers=student["headers"]).status_code == 403
    assert (
        client.put(f"/api/teacher/classrooms/{classroom['id']}/releases/{cid}", json={"status": "published"}, headers=teacher["headers"]).status_code
        == 200
    )
    # This test isolates publication/ownership from sequential chapter prerequisites.
    for previous in (179, 180):
        assert client.put(f"/api/teacher/classrooms/{classroom['id']}/releases/{previous}",
                          json={"status": "paused"}, headers=teacher["headers"]).status_code == 200
    allowed = client.get(f"/api/activities/{activity_id}?classroom_id={classroom['id']}", headers=student["headers"])
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["knowledge_point_ids"] == [point["id"]]
    assert allowed.json()["knowledge_points"][0]["title"] == "PRIVATE_POINT"
    assert client.get(f"/api/activities/{activity_id}?classroom_id={other_class['id']}", headers=other["headers"]).status_code == 403


def test_activity_kc_binding_validates_owner_course_and_current_binding(client, db, teacher, student, classroom):
    other = another_teacher(db)
    own = client.post(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points", json={"chapter_id": 179, "title": "Own addition"}, headers=teacher["headers"]).json()
    foreign = KnowledgePoint(chapter_id=179, title="Other teacher retained point", owner_id=other["id"], content={})
    db.add(foreign)
    db.commit()
    payload = {
        "id": "point-bound",
        "chapter_id": 179,
        "title": "Bound",
        "kind": "practice",
        "question_ids": ["ch1-abstraction"],
        "knowledge_point_ids": [1809, own["id"]]}
    response = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", json=payload, headers=teacher["headers"])
    assert response.status_code == 201, response.text
    activity_id = response.json()["id"]
    assert db.get(Activity, activity_id).content["knowledge_point_ids"] == [1809, own["id"]]
    for ids in ([0], [-1], [True], ["1809"], [1809, 1809], None):
        bad = {**payload, "id": "bad-" + uuid4().hex, "knowledge_point_ids": ids}
        assert client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", json=bad, headers=teacher["headers"]).status_code == 422
    assert (
        client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}", json={"knowledge_point_ids": [foreign.id]}, headers=teacher["headers"]).status_code
        == 403
    )
    cross_chapter = client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}", json={"knowledge_point_ids": [1809, 1843]}, headers=teacher["headers"])
    assert cross_chapter.status_code == 200, cross_chapter.text
    activity = client.get(f"/api/activities/{activity_id}", headers=student["headers"], params={"classroom_id": classroom["id"]})
    assert activity.status_code == 200, activity.text
    assert activity.json()["knowledge_point_ids"] == [1809, 1843]
    assert {point["chapter_id"] for point in activity.json()["knowledge_points"]} == {179, 180}

    other_class = create_test_class(client, json={"name": "Independent point source"}, headers=teacher["headers"]).json()
    client.post(f"/api/teacher/courses/{other_class['course_id']}/empty", json={"confirmed": True, "name": "Other course"}, headers=teacher["headers"])
    other_scope = {"classroom_id": other_class["id"]}
    other_chapter = client.post(f"/api/teacher/courses/{other_scope['classroom_id']}/chapters", json={"title": "Other chapter"}, headers=teacher["headers"], params=other_scope).json()
    other_point = client.post(f"/api/teacher/courses/{other_scope['classroom_id']}/knowledge-points", json={"chapter_id": other_chapter["id"], "title": "Other course point"}, headers=teacher["headers"], params=other_scope).json()
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}", json={"knowledge_point_ids": [other_point["id"]]}, headers=teacher["headers"]).status_code == 422
    update = client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}", json={"knowledge_point_ids": [1809]}, headers=teacher["headers"])
    assert update.status_code == 200
    assert db.get(Activity, activity_id).content["knowledge_point_ids"] == [1809]
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/{own['id']}", headers=teacher["headers"]).status_code == 409


def test_admin_can_manage_selected_classroom_shared_curriculum(client, db, teacher, classroom):
    user = db.get(User, teacher["id"])
    user.role = "admin"
    db.commit()
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/chapters/179", json={"title": "Admin maintained shared"}, headers=teacher["headers"]).status_code == 200
    assert (
        client.put(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points/1809", json={"title": "Admin maintained shared point"}, headers=teacher["headers"]).status_code
        == 200
    )
    assert db.get(Chapter, 179).owner_id is None and db.get(KnowledgePoint, 1809).owner_id is None


def test_relations_reuse_order_validation_and_constraints(db, teacher, classroom):
    chapter_1, chapter_2 = db.get(Chapter, 179), db.get(Chapter, 180)
    assert chapter_1 is not None and chapter_2 is not None
    kp = KnowledgePoint(chapter_id=chapter_1.id, course_instance_id=chapter_1.course_instance_id,
                        title="Iteration", owner_id=teacher["id"], content={})
    db.add(kp)
    db.flush()
    material = make_material(db, chapter_ids=[chapter_1.id], title="Notes", kind="pdf", owner_id=teacher["id"],
                             content={"pages": [{"id": 41, "page_no": 1}]}, status="ready")
    for qid, title in (("rel-q1", "First"), ("rel-q2", "Second"), ("rel-q3", "Fallback")):
        make_question(db, id=qid, chapter_ids=[chapter_1.id], title=title, kind="boolean", prompt=f"{title}?",
                      owner_id=teacher["id"])
    for key, chapter in (("rel-practice", chapter_1), ("rel-review", chapter_2)):
        db.add(Activity(id=key, chapter_id=chapter.id, course_instance_id=chapter.course_instance_id,
                        title=key, kind="practice", owner_id=teacher["id"], content={"published": True}))
    db.flush()

    set_activity_questions(db, "rel-practice", ["rel-q2", "rel-q1"])
    set_material_chapters(db, material.id, [chapter_2.id, chapter_1.id])
    assert material_chapter_ids(db, material.id) == [chapter_1.id, chapter_2.id]
    assert material_in_chapter(db, material.id, chapter_2.id)
    set_question_chapters(db, "rel-q1", [chapter_1.id, chapter_2.id])
    set_question_knowledge_points(db, "rel-q1", [kp.id])
    set_activity_questions(db, db.get(Activity, "rel-review"), ["rel-q3", "rel-q1"])
    assert [row.id for row in activity_questions(db, "rel-review")] == ["rel-q3", "rel-q1"]
    assert [row.id for row in activity_questions(db, "rel-practice")] == ["rel-q2", "rel-q1"]
    assert question_chapter_ids(db, "rel-q1") == [chapter_1.id, chapter_2.id]
    assert question_knowledge_point_ids(db, "rel-q1") == [kp.id]
    set_activity_questions(db, "rel-review", ["rel-q1", "rel-q3"])
    assert [row.id for row in activity_questions(db, "rel-review")] == ["rel-q1", "rel-q3"]
    for operation in (
        lambda: set_material_chapters(db, material.id, [True]),
        lambda: set_question_chapters(db, "rel-q1", [chapter_1.id, chapter_1.id]),
        lambda: set_question_knowledge_points(db, "rel-q1", [999999]),
        lambda: set_activity_questions(db, "rel-review", ["missing"]),
    ):
        with pytest.raises(ValueError):
            operation()
    assert [row.id for row in activity_questions(db, "rel-review")] == ["rel-q1", "rel-q3"]
    db.commit()
    assert not db.execute(text("PRAGMA foreign_key_check")).all()
    with pytest.raises(IntegrityError):
        db.execute(text("UPDATE questions SET source_type='manual' WHERE id='rel-q1'"))
    db.rollback()
    with pytest.raises(IntegrityError):
        db.execute(text("UPDATE questions SET status='unknown' WHERE id='rel-q1'"))
    db.rollback()
    with pytest.raises(IntegrityError):
        db.add(ActivityQuestion(activity_id="rel-review", question_id="rel-q1", order_index=0))
        db.flush()
    db.rollback()
    assert len(list(db.scalars(select(ActivityQuestion).where(ActivityQuestion.question_id == "rel-q1")))) == 2
