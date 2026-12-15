"""Pre-draft Lectio checks and browser receipts for older comparisons."""

import pytest

from app.answer_values import same_json
from app.course_studio.engine.exercises import normalize_question
from app.models import CourseInstance, Question, QuestionSecret


def _generate(a, b, kind, sample):
    return normalize_question({
        "type": "code_compare", "question": "请给出能区分两个程序的输入。", "page_number": 1,
        "structure": {"programs": {"A": f"def solve(x):\n    {a}", "B": f"def solve(x):\n    {b}"}, "input": {"type": kind}},
        "answer": {"program": "A", "example": {"input": sample, "A": "unchecked", "B": "made up"}},
        "explanation": "两个程序对边界值采用了不同的判断。",
    }, "code_compare", {1})


@pytest.mark.parametrize(("a", "b", "kind", "sample", "left", "right"), [
    ("s = 0\n    while x:\n        s += x\n        x -= 1\n    return s", "return x", "integer", 4, 10, 4),
    ("return x.strip().lower()", "return x[::-1]", "string", " Ab", "ab", "bA "),
    ("a,b = x\n    return b,a", "return x + (0,)", "integer_pair", [1, 3], [3, 1], [1, 3, 0]),
    ("return [a for a in x if a >= 0]", "return [a for a in x if a > 0]", "integer_list", [0, 2, -1], [0, 2], [2]),
    ("x.append(2)\n    return x", "return x", "integer_list", [], [2], []),
    ("s = 0\n    for i,n in enumerate(x):\n        s += i*n\n    return s", "return sum(x)", "integer_list", [9, 5], 5, 14),
    ("return sum(a*b for a,b in zip(x,x))", "return sum(x)", "integer_list", [3, 4], 25, 7),
    ("return any(4//n for n in x)", "return 1", "integer_list", [1, 0], True, 1),
    ("return None", "return False", "integer", 0, None, False),
])
def test_ai_examples_are_isolated_and_type_sensitive(a, b, kind, sample, left, right):
    before = sample[:] if isinstance(sample, list) else sample
    result, error = _generate(a, b, kind, sample)
    assert result and not error, error
    assert same_json(result["answer"], {"program": "A", "example": {"input": before, "A": left, "B": right}})
    assert sample == before


@pytest.mark.parametrize("a", [
    "return x + 0", "return x // 0", "return x[0]", "return 4 / 2", "return x is None",
    "return {x}", "return [[x]]", "return [1] * 101", "return [1] * 1000000000", "return 'z' * 1000000000",
    "return list(range(1000000000))", "return 1000000000 * 1000000000", "return ('x'*1200)+('y'*1200)",
    "while True:\n        pass\n    return x", "return (x for x in range(4))", "return zip('x', 'y')",
    "a = []\n    b = a\n    a += [x]\n    return b", "return max([1], default=3)",
    "import os\n    return x", "return x.__class__", "return solve(x)",
])
def test_unverifiable_or_equal_examples_are_rejected_despite_claimed_outputs(a):
    result, error = _generate(a, "return x", "integer", 0)
    assert result is None and error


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
