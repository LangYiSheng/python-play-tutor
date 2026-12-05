"""Chapter material tasks have separate requirements and foreground evidence."""
from datetime import datetime, timedelta, timezone

import pytest

from conftest import make_material


@pytest.fixture
def clock(monkeypatch):
    start = datetime(2026, 11, 15, tzinfo=timezone.utc)
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start)

    def advance(seconds):
        nonlocal start
        start += timedelta(seconds=seconds)
    return advance


@pytest.fixture
def mixed(client, db, teacher, classroom):
    for key, kind in ((9910, "pdf"), (9911, "video"), (9912, "pdf"), (9913, "video")):
        make_material(db, id=key, title=str(key), kind=kind, chapter_ids=[179], owner_id=teacher["id"],
            storage_key="video.mp4" if kind == "video" else None, status="ready",
            content={"duration_seconds": 60, "pages": [] if kind == "video" else [
                {"id": n * 10, "page_no": n, "title": str(n)} for n in (1, 2)]})
    db.commit()
    base = "/api/teacher/chapters/179/material-tasks"
    for key, role in ((9910, "required"), (9911, "reference"), (9912, "optional"), (9913, "reference")):
        response = client.put(f"{base}/{key}", headers=teacher["headers"], json={"task_role": role, "rule": {}})
        assert response.status_code == 200, response.text
    return base


def heartbeat(client, student, room, material, sequence, **fields):
    result = client.post("/api/chapter-tasks/reading/heartbeat", headers=student["headers"],
        json={"classroom_id": room["id"], "chapter_id": 179, "material_id": material, "session_id": f"reader-{material}", "sequence": sequence, "visible": True, **fields})
    assert result.status_code == 200, result.text
    return result.json()


def test_video_reference_is_excluded_from_teacher_task_report(client, teacher, student, classroom, mixed):
    record = client.get(f"/api/teacher/classrooms/{classroom['id']}/students/{student['id']}", headers=teacher["headers"]).json()
    chapter = next(c for c in record["chapters"] if c["id"] == 179)
    by_material = {t.get("material_id"): t for t in chapter["tasks"]}
    assert 9911 not in by_material and not by_material[9910]["completed"]
    assert by_material[9912]["task_role"] == "optional"
    assert record["participation"] == []


def test_requirement_rejects_out_of_range_and_unknown_material(client, db, teacher, classroom, mixed):
    for key, rule in ((9910, {"scope": "range", "start_page": 2, "end_page": 3}),
                      (9911, {"scope": "all"}), (9911, {"minimum_seconds": 61})):
        res = client.put(f"{mixed}/{key}", headers=teacher["headers"], json={"task_role": "required", "rule": rule})
        assert res.status_code == 422
    assert client.put(f"{mixed}/987654", headers=teacher["headers"], json={"task_role": "required"}).status_code == 404


def test_same_ids_in_distinct_materials_keep_independent_reading_credit(client, db, teacher, student, classroom, mixed, clock):
    def beat(material, seq, page, **extra):
        return heartbeat(client, student, classroom, material, seq, page_id=page, **extra)
    beat(9910, 1, 10)
    clock(2)
    beat(9910, 2, 20)
    clock(2)
    assert beat(9910, 3, 20, visible=False)["completed"]
    assert not beat(9912, 1, 10)["completed"]
    clock(2)
    result = beat(9912, 2, 10, visible=False)
    assert result["read_count"] == 1 and result["stars"] == 1
    change = client.put(f"{mixed}/9912", headers=teacher["headers"], json={
        "task_role": "required", "rule": {"scope": "range", "start_page": 1, "end_page": 1}})
    assert change.status_code == 200
    tasks = client.get(f"/api/chapter-tasks?classroom_id={classroom['id']}", headers=student["headers"]).json()["chapters"][0]["tasks"]
    assert next(t for t in tasks if t.get("material_id") == 9912)["completed"]


def test_video_heartbeat_produces_no_learning_evidence(client, db, student, classroom, mixed):
    from app.models import MaterialParticipation
    for mid in (9911, 9913):
        body = {"classroom_id": classroom["id"], "material_id": mid, "chapter_id": 179, "session_id": "video",
                "sequence": 1, "visible": True, "page_id": 1}
        response = client.post("/api/chapter-tasks/reading/heartbeat", headers=student["headers"], json=body)
        assert response.status_code == 409
        assert db.get(MaterialParticipation, (student["id"], classroom["id"], 179, mid)) is None


def test_foreign_private_material_is_not_a_student_task(client, db, teacher, student, classroom, mixed):
    from app.models import Material, MaterialParticipation, User
    other = User(student_id="86000009001", name="其他教师", role="teacher", password_hash="unused")
    db.add(other)
    db.flush()
    db.get(Material, 9910).owner_id = other.id
    db.commit()
    cid = classroom["id"]
    response = client.get(f"/api/chapter-tasks?classroom_id={cid}", headers=student["headers"])
    assert not any(t.get("material_id") == 9910 for c in response.json()["chapters"] for t in c["tasks"])
    beat = {"session_id": "foreign", "sequence": 1, "visible": True, "page_id": 10}
    assert client.post("/api/chapter-tasks/reading/heartbeat", json={**beat, "classroom_id": cid, "chapter_id": 179, "material_id": 9910}, headers=student["headers"]).status_code == 404
    assert not db.get(MaterialParticipation, (student["id"], cid, 179, 9910))
    assert client.put(mixed + "/9910", headers=teacher["headers"], json={"task_role": "required"}).status_code == 403
