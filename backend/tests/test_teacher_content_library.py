"""Independent content authoring, reuse, ownership, and reference protection."""

import app.materials.jobs as materials_jobs

from sqlalchemy import select

from app.auth import hash_password, issue
from app.content_relations import activity_questions
from app.models import Activity, Material, Question, User


def question_body(key="bank-boolean", **changes):
    return {"id": key, "title": "Bank question", "kind": "boolean", "prompt": "Python is a language.",
            "answer": True, "chapter_ids": [179, 180], "source_type": "ai_generated", "status": "ready", **changes}


def test_chapter_activity_order_is_atomic_idempotent_and_scoped(client, teacher, student, classroom):
    root = f"/api/teacher/courses/{classroom['course_id']}"
    path = root + "/chapters/179/activities/order"
    headers = teacher["headers"]

    def order():
        rows = client.get(root + "/catalog", headers=headers).json()["activities"]
        return [a["id"] for a in sorted(rows, key=lambda a: a["order_index"])
                if a["chapter_id"] == 179 and a["kind"] in ("practice", "assessment")]

    previous = order()
    for key in ("order-a", "order-b"):
        response = client.post(root + "/activities", headers=headers, json={
            "id": key, "kind": "practice", "chapter_id": 179, "title": key, "published": False})
        assert response.status_code == 201
        previous.append(response.json()["id"])
    assert previous == order()
    desired = previous[::-1]
    body = {"previous": previous, "ordered": desired}
    assert client.put(path, headers=student["headers"], json=body).status_code == 403
    assert client.put(path, headers=headers, json=body).status_code == 200
    assert client.put(path, headers=headers, json=body).status_code == 200
    for invalid in ([*desired[:-1], desired[0]], [*desired[:-1], "other-chapter"]):
        assert client.put(path, headers=headers, json={"previous": desired, "ordered": invalid}).status_code == 409
    assert client.put(path, headers=headers, json={"previous": previous, "ordered": previous}).status_code == 409
    assert order() == desired


def test_bank_question_can_be_unclassified_draft_then_reused_without_activity_coupling(client, db, teacher, classroom):
    headers = teacher["headers"]
    draft = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body(status="draft", chapter_ids=[], answer=None))
    assert draft.status_code == 201, draft.text
    assert draft.json()["chapter_ids"] == [] and draft.json()["activities"] == []
    assert draft.json()["source_type"] == "ai_generated" and draft.json()["status"] == "draft"
    question_id = draft.json()["id"]
    question_path = f"/api/teacher/courses/{classroom['course_id']}/questions/{question_id}"
    ready = client.put(question_path, headers=headers, json={"chapter_ids": [179, 180], "answer": True, "status": "ready"}, params={"classroom_id": classroom["id"]})
    assert ready.status_code == 200, ready.text
    activities = []
    for key, chapter in (("bank-practice", 179), ("bank-assessment", 180)):
        created = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", headers=headers, json={
            "id": key, "chapter_id": chapter, "title": key, "kind": "practice", "published": False})
        assert created.status_code == 201, created.text
        key = created.json()["id"]
        activities.append(key)
        selected = client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{key}/questions", headers=headers, json={"question_ids": [question_id]})
        assert selected.status_code == 200, selected.text
        assert selected.json()["question_ids"] == [question_id]
        assert [q.id for q in activity_questions(db, key)] == [question_id]
        assert "question_ids" not in db.get(Activity, key).content
    assert db.get(Question, question_id).owner_id == teacher["id"]
    courses = client.get(f"/api/teacher/courses/{classroom['course_id']}/catalog", headers=headers).json()
    assert next(a for a in courses["activities"] if a["id"] == activities[0])["question_ids"] == [question_id]
    params = {"classroom_id": classroom["id"]}
    assert client.put(question_path, headers=headers, json={"chapter_ids": [179]}, params=params).status_code == 200
    assert [q.id for q in activity_questions(db, activities[0])] == [question_id]
    assert activity_questions(db, activities[1]) == []
    assert client.put(question_path, headers=headers, json={"status": "disabled"}, params=params).status_code == 200
    assert activity_questions(db, activities[0]) == []
    assert client.delete(question_path, headers=headers, params={"classroom_id": classroom["id"]}).status_code == 409
    listing = client.get(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers).json()
    saved = next(q for q in listing if q["id"] == question_id)
    assert saved["answer"] is True and not saved["activities"] and saved["status"] == "disabled"


def test_question_selection_rejects_invalid_status_chapter_duplicates_and_owner(client, db, teacher, classroom):
    headers = teacher["headers"]
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", headers=headers, json={"id": "bank-target", "chapter_id": 179,
        "title": "Target", "kind": "assessment", "published": False})
    assert created.status_code == 201
    activity_id = created.json()["id"]
    question_ids = {}
    for key, changes in (("draft", {"status": "draft"}), ("other-chapter", {"chapter_ids": [180]}), ("valid", {})):
        result = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body(key, **changes))
        assert result.status_code == 201
        question_ids[key] = result.json()["id"]
    target = f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}/questions"
    for ids in ([question_ids["draft"]], [question_ids["other-chapter"]], [question_ids["valid"]] * 2, ["missing"]):
        assert client.put(target, headers=headers, json={"question_ids": ids}, params={"classroom_id": classroom["id"]}).status_code == 422
        assert activity_questions(db, activity_id) == []
    other = User(student_id="2938456729103", name="Other", role="teacher", password_hash=hash_password("other-password-123"))
    db.add(other)
    db.commit()
    other_headers = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=other_headers, json=question_body("private")).status_code == 403
    from conftest import make_question
    make_question(db, id="private", title="Retained private", chapter_ids=[179], owner_id=other.id, kind="boolean", prompt="Private")
    db.commit()
    assert client.put(target, headers=headers, json={"question_ids": ["private"]}, params={"classroom_id": classroom["id"]}).status_code == 403
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/questions/private", headers=headers, json={"title": "stolen"}).status_code == 403
    assert "private" not in [q["id"] for q in client.get(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers).json()]
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body("bad-source", source_type="manual")).status_code == 422
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body("no-chapter", chapter_ids=[])).status_code == 422


def test_material_upload_without_chapter_then_multichapter_metadata_and_teacher_preview(client, db, teacher, student, classroom, tmp_path, monkeypatch):
    from sqlalchemy.orm import sessionmaker

    headers = teacher["headers"]
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path))
    monkeypatch.setattr(materials_jobs, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    upload = client.post(f"/api/teacher/courses/{classroom['course_id']}/materials/upload", headers=headers, data={"title": "Unclassified"},
                         files={"file": ("library.txt", b"Current learning material", "text/plain")})
    assert upload.status_code == 201, upload.text
    key = upload.json()["id"]
    assert next(m for m in client.get(f"/api/teacher/courses/{classroom['course_id']}/materials", headers=headers).json() if m["id"] == key)["chapter_ids"] == []
    materials_jobs.process_material(key)
    db.expire_all()
    detail = client.get(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}", headers=headers)
    assert detail.status_code == 200 and detail.json()["chapter_ids"] == []
    assert client.get(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}/file", headers=headers).content == b"Current learning material"
    assert client.get(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}/file", headers=student["headers"]).status_code == 403
    updated = client.put(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}", headers=headers, json={"title": "Shared chapters", "chapter_ids": [179, 180]})
    assert updated.status_code == 200 and updated.json()["chapter_ids"] == [179, 180]
    requirements = f"/api/teacher/courses/{classroom['course_id']}/chapters/180/material-tasks"
    assert client.put(f"/api/teacher/chapters/180/material-tasks/{key}", headers=headers, json={"task_role": "reference", "rule": {}}).status_code == 200
    assert next(row for row in client.get(requirements, headers=headers).json()["items"] if row["material_id"] == key)["task_role"] == "reference"
    changed = client.put(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}", headers=headers, json={"chapter_ids": [179]})
    assert changed.status_code == 200 and changed.json()["chapter_ids"] == [179]
    assert key not in {row["material_id"] for row in client.get(requirements, headers=headers).json()["items"]}
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/materials/{key}", headers=headers).status_code == 409
    bad = client.post(f"/api/teacher/courses/{classroom['course_id']}/materials/upload", headers=headers, data={"title": "wrong type", "material_id": key},
                      files={"file": ("library.pdf", b"%PDF-1.4", "application/pdf")})
    assert bad.status_code == 422
    extra = client.post(f"/api/teacher/courses/{classroom['course_id']}/materials/upload", headers=headers, data={"title": "Disposable", "chapter_ids": "[179,180]"},
                        files={"file": ("delete.txt", b"temporary", "text/plain")})
    disposable = extra.json()["id"]
    from test_activity_deletion import preview, confirm
    db.get(Material, disposable).status = "ready"
    db.commit()
    plan = preview(client, teacher, classroom, "material", disposable)
    assert confirm(client, teacher, classroom, plan).status_code == 200
    assert db.scalar(select(Material).where(Material.id == disposable)) is None


def test_assessment_selection_matches_hundred_answer_limit_atomically(client, db, teacher, student, classroom):
    from app.models import QuestionChapter, QuestionSecret

    headers = teacher["headers"]
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", headers=headers, json={"id": "bounded-paper", "chapter_id": 179,
        "title": "Bounded paper", "kind": "assessment", "published": False})
    assert created.status_code == 201
    activity_id = created.json()["id"]
    ids = [f"bounded-question-{index}" for index in range(101)]
    db.add_all(Question(id=key, title=key, kind="boolean", prompt="Test only", owner_id=teacher["id"], status="ready") for key in ids)
    db.flush()
    db.add_all(QuestionChapter(question_id=key, chapter_id=179) for key in ids)
    db.add_all(QuestionSecret(question_id=key, answer=True, hidden_cases=[]) for key in ids)
    db.commit()
    path = f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}/questions"
    accepted = client.put(path, headers=headers, json={"question_ids": ids[:100]}, params={"classroom_id": classroom["id"]})
    assert accepted.status_code == 200 and accepted.json()["question_ids"] == ids[:100]
    rejected = client.put(path, headers=headers, json={"question_ids": ids}, params={"classroom_id": classroom["id"]})
    assert rejected.status_code == 422
    assert [q.id for q in activity_questions(db, activity_id)] == ids[:100]
    published = client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}", headers=headers, json={"published": True})
    assert published.status_code == 200, published.text
    practice = db.get(Activity, "ch1-practice")
    practice.content = {**practice.content, "required": False}
    db.commit()
    saved = client.put(f"/api/activities/{activity_id}/assessment", headers=student["headers"], json={
        "classroom_id": classroom["id"], "revision": 0, "answers": [{"question_id": key, "answer": True} for key in ids[:100]]})
    assert saved.status_code == 200 and len(saved.json()["answers"]) == 100


def test_shared_library_payload_hides_other_teacher_activity_and_chapter_metadata(client, db, teacher, classroom):
    from app.content_relations import set_activity_questions, set_material_chapters, set_question_chapters
    from app.models import Chapter

    other = User(student_id="5463728193017", name="Other", role="teacher", password_hash=hash_password("other-password-123"))
    db.add(other)
    db.flush()
    chapter = Chapter(title="PRIVATE_CHAPTER", owner_id=other.id, course_id=43, order_index=8)
    db.add(chapter)
    db.flush()
    question = activity_questions(db, "ch1-practice")[0]
    set_material_chapters(db, 186, [179, chapter.id])
    set_question_chapters(db, question.id, [179, chapter.id])
    activity = Activity(id='private-reference', chapter_id=179, title='PRIVATE_ACTIVITY_TITLE', kind='practice', owner_id=other.id, content={'published': True})
    db.add(activity)
    db.flush()
    set_activity_questions(db, activity, [question.id])
    db.commit()
    materials = client.get(f"/api/teacher/courses/{classroom['course_id']}/materials", headers=teacher["headers"])
    questions = client.get(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=teacher["headers"])
    assert "PRIVATE_ACTIVITY_TITLE" not in materials.text and "PRIVATE_ACTIVITY_TITLE" not in questions.text
    assert next(m for m in materials.json() if m["id"] == 186)["chapter_ids"] == [179]
    assert next(q for q in questions.json() if q["id"] == question.id)["chapter_ids"] == [179]
    scope = {"classroom_id": classroom["id"]}
    page = client.get(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=teacher["headers"], params={**scope, "page": 1, "search": question.title})
    assert next(q for q in page.json()["items"] if q["id"] == question.id)["chapter_ids"] == [179]
    private_pool = client.get(f"/api/teacher/courses/{scope['classroom_id']}/chapters/{chapter.id}/question-candidates", headers=teacher["headers"], params=scope)
    assert private_pool.json() == []
    assert client.get(f"/api/teacher/courses/{classroom['course_id']}/materials/186", headers=teacher["headers"]).json()["chapter_ids"] == [179]


def test_optional_source_evidence_is_authorized_and_blocks_resource_deletion(client, db, teacher, student, classroom):
    from conftest import make_material
    from app.integration_models import AssistantSession

    material = make_material(db, title="Question source", chapter_ids=[179], owner_id=teacher["id"], kind="text", status="ready",
                             content={"pages": [{"id": 1, "page_no": 1, "text": "Source content"}]})
    db.commit()
    headers = teacher["headers"]
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body("sourced-question", status="draft", chapter_ids=[],
        source={"material_id": material.id, "page_no": 1, "evidence": "Source content"}))
    assert created.status_code == 201, created.text
    assert created.json()["source"]["material_id"] == material.id
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/materials/{material.id}", headers=headers).status_code == 409
    assert client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body("wrong-source-page",
        source={"material_id": material.id, "page_no": 2})).status_code == 422
    from test_activity_deletion import preview, confirm
    plan = preview(client, teacher, classroom, "question", created.json()["id"])
    assert confirm(client, teacher, classroom, plan).status_code == 200
    db.add(AssistantSession(user_id=student["id"], classroom_id=classroom["id"], activity_id=None, material_id=material.id, messages=[]))
    db.commit()
    assert client.delete(f"/api/teacher/courses/{classroom['course_id']}/materials/{material.id}", headers=headers).status_code == 409


def test_admin_cannot_assign_dependencies_unavailable_to_activity_owner(client, db, teacher, classroom):
    from conftest import make_material

    headers = teacher["headers"]
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=headers, json=question_body("teacher-private-q"))
    assert created.status_code == 201
    question_id = created.json()["id"]
    own_material = make_material(db, title="Private material", chapter_ids=[179], owner_id=teacher["id"], kind="text", status="ready",
                                 content={"pages": [{"id": 1, "page_no": 1, "text": "Private"}]})
    admin = User(student_id="2398417968024", name="Admin", role="admin", password_hash=hash_password("admin-password-123"))
    db.add(admin)
    db.flush()
    admin_question = Question(id="admin-private-q", owner_id=admin.id, status="ready", title="Admin private", kind="boolean", prompt="Test only")
    db.add(admin_question)
    db.flush()
    from app.content_relations import set_question_chapters
    set_question_chapters(db, admin_question.id, [179])
    admin_material = make_material(db, title="Admin material", chapter_ids=[], owner_id=admin.id, kind="text", status="ready",
                                   content={"pages": [{"id": 2, "page_no": 1, "text": "Admin private"}]})
    db.commit()
    admin_headers = {"Authorization": "Bearer " + issue(db, admin)["access_token"]}
    before_shared = [q.id for q in activity_questions(db, "ch1-practice")]
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/ch1-practice/questions", headers=admin_headers, json={"question_ids": [question_id]}).status_code == 403
    assert [q.id for q in activity_questions(db, "ch1-practice")] == before_shared
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/activities", headers=headers, json={"id": "teacher-owner-activity", "chapter_id": 179,
        "title": "Teacher owned", "kind": "practice", "published": False})
    assert created.status_code == 201
    activity_id = created.json()["id"]
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}/questions", headers=admin_headers,
        json={"question_ids": [question_id]}).status_code == 200
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/activities/{activity_id}/questions", headers=admin_headers,
        json={"question_ids": ["admin-private-q"]}).status_code == 403
    assert [q.id for q in activity_questions(db, activity_id)] == [question_id]
    material_tasks = f"/api/teacher/courses/{classroom['course_id']}/chapters/179/material-tasks"
    permitted = client.put(f"/api/teacher/chapters/179/material-tasks/{own_material.id}", headers=admin_headers, json={"task_role": "reference"})
    assert permitted.status_code == 200, permitted.text
    denied = client.put(f"/api/teacher/chapters/179/material-tasks/{admin_material.id}", headers=admin_headers, json={"task_role": "reference"})
    assert denied.status_code in {403, 404}
    rows = client.get(material_tasks, headers=headers).json()["items"]
    assert own_material.id in {row["material_id"] for row in rows}
    assert admin_material.id not in {row["material_id"] for row in rows}
