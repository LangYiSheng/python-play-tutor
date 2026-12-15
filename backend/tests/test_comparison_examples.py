"""Browser receipts for older, unversioned comparison drafts."""

from app.models import CourseInstance, Question, QuestionSecret


def _draft(client, path, headers, label, status="draft"):
    result = client.post(path, headers=headers, json={
        "id": label, "title": label, "kind": "code_compare", "prompt": "输入零，返回 None。",
        "chapter_ids": [179], "status": status,
        "structure": {"programs": {"A": "def solve(x): return None", "B": "def solve(x): return bool(x)"},
                      "input": {"type": "integer"}},
        "answer": {"program": "A", "example": {"input": 0}},
    })
    assert result.status_code == 201, result.text
    return result.json()["id"]


def test_check_existing_drafts_is_idempotent_scoped_and_never_publishes(client, db, teacher, classroom, student):
    headers = teacher["headers"]
    course_id = classroom["course_id"]
    path = f"/api/teacher/courses/{course_id}/questions"
    lookup = path + "/comparison-examples"
    save = lookup + "/verify"
    accepted = _draft(client, path, headers, "first")
    stale = _draft(client, path, headers, "edited")
    disabled = _draft(client, path, headers, "disabled", status="disabled")
    shared = _draft(client, path, headers, "shared")
    db.get(Question, shared).owner_id = None
    db.commit()
    selection = {"question_ids": [accepted, stale, disabled, shared, "absent", accepted]}
    assert client.post(lookup, json=selection, headers=student["headers"]).status_code == 403
    assert client.post(lookup, json={"question_ids": [accepted] * 101}, headers=headers).status_code == 422
    details = client.post(lookup, json=selection, headers=headers).json()
    assert not details["verified_ids"]
    assert {e["id"] for e in details["errors"]} == {shared, "absent"}
    assert [item["id"] for item in details["items"]] == [accepted, stale, disabled]
    assert all(item["answer"] == {"program": "A", "example": {"input": 0}} for item in details["items"])
    receipts = [{"id": item["id"], "fingerprint": item["fingerprint"], "A": None, "B": False} for item in details["items"]]
    assert client.post(save, headers=headers, json={"items": [receipts[0]] * 2}).status_code == 422
    assert client.post(save, headers=headers, json={"items": [{**receipts[0], "status": "ready"}]}).status_code == 422
    assert client.post(save, headers=student["headers"], json={"items": receipts}).status_code == 403
    assert client.put(f"{path}/{stale}", headers=headers, json={"answer": {"program": "B", "example": {"input": 1}}}).status_code == 200
    another = client.post("/api/teacher/courses", headers=headers, json={"name": "另一门课程"}).json()["id"]
    other_path = f"/api/teacher/courses/{another}/questions/comparison-examples"
    assert not client.post(other_path, json=selection, headers=headers).json()["items"]
    assert not client.post(other_path + "/verify", headers=headers, json={"items": receipts}).json()["verified_ids"]
    revision = db.get(CourseInstance, course_id).revision
    invalid = {**receipts[2], "B": None}
    body = {"items": [*receipts[:2], invalid, {**receipts[0], "id": shared}]}
    for _ in range(2):
        result = client.post(save, headers=headers, json=body).json()
        assert result["verified_ids"] == [accepted]
        assert {e["id"] for e in result["errors"]} == {stale, shared, disabled}
        assert db.get(CourseInstance, course_id).revision == revision + 1
    assert db.get(QuestionSecret, stale).answer == {"program": "B", "example": {"input": 1}}
    assert db.get(Question, accepted).status == "draft"
    assert db.get(QuestionSecret, accepted).answer == {"program": "A", "example": {"input": 0, "A": None, "B": False}}
    assert not client.post(save, headers=headers, json={"items": [{**receipts[0], "B": 0}]}).json()["verified_ids"]
    assert client.post(save, headers=headers, json={"items": [receipts[2]]}).json()["verified_ids"] == [disabled]
    assert db.get(Question, disabled).status == "disabled"
    again = client.post(lookup, json=selection, headers=headers).json()
    assert again["verified_ids"] == [accepted, disabled] and [q["id"] for q in again["items"]] == [stale]
    assert client.post(path + "/batch-approve", headers=headers, json={"question_ids": [accepted]}).json()["approved_ids"] == [accepted]
    assert not client.post(save, headers=headers, json={"items": [receipts[0]]}).json()["verified_ids"]
