"""Browser-only comparison admission, type-safe receipts, and teacher review."""

import pytest
from pydantic import ValidationError

from app.code_compare import (
    comparison_complete,
    comparison_matches_example,
    encode_output,
    grade_comparison,
    validate_comparison_input,
    validate_program,
)
from app.course_content.question_contracts import QuestionInput
from app.question_similarity import question_fingerprint


def definition():
    return {
        "id": "compare-zero", "title": "只判断非零", "kind": "code_compare", "prompt": "输入零时，应返回 None。",
        "chapter_ids": [179], "status": "draft",
        "structure": {"programs": {
            "A": "def solve(x):\n    if x:\n        return True\n    return None",
            "B": "def solve(x):\n    return bool(x)",
        }, "input": {"type": "integer"}},
        "answer": {"program": "A", "example": {"input": 0}},
    }


@pytest.mark.parametrize("source", [
    "x > 0",
    "def solve(x):\n    import math\n    return x",
    "def solve(x):\n    return solve(x)",
    "def solve(x):\n    return x.__class__",
    "def solve(x):\n    return open(x)",
    "def solve(x):\n    return x.replace",
    "def solve(x):\n    def inner(y): return y\n    return x",
    "def solve(x):\n    return 1\nprint(1)",
    "def solve(x=0): return x",
    "def solve(x, y): return x",
    "def solve(_x): return _x",
    "def solve(x): return globals()",
    "def solve(x): return dict(**x)",
    "def solve(x): return sorted(x, key=int)",
    "def solve(x): break\n",
    "def solve(x):\n    break\n    return x",
    "def solve(x):\n    return x\n" + "#" * 4000,
])
def test_function_admission_rejects_unsupported_python(source):
    with pytest.raises(ValueError):
        validate_program(source)


@pytest.mark.parametrize("source", [
    "def solve(xs):\n    return [n * n for n in xs if n % 2 == 0]",
    "def solve(pair):\n    a, b = pair\n    while b:\n        a, b = b, a % b\n    return abs(a)",
    "def solve(xs):\n    nums = []\n    for n in xs:\n        nums.append(n * 2)\n    return nums",
    "def solve(text):\n    return text.strip().lower()[::-1]",
    "def solve(x):\n    return not x < 0 if x % 2 == 0 else False",
    "def solve(x):\n    return 1 // 0",  # Static admission must not execute authored code.
])
def test_static_admission_does_not_execute_functions(source):
    validate_program(source)


@pytest.mark.parametrize(("spec", "value"), [
    ({"type": "string"}, "\x00"),
    ({"type": "string", "min_length": 1}, ""),
    ({"type": "string", "max_length": 101}, "好"),
    ({"type": "integer"}, True),
    ({"type": "integer"}, 0.0),
    ({"type": "integer", "min": True}, 1),
    ({"type": "integer", "max": 10001}, 1),
    ({"type": "integer", "max": -1}, 0),
    ({"type": "integer_list"}, [1] * 21),
    ({"type": "integer_list"}, [[1]]),
    ({"type": "integer_list"}, [False]),
    ({"type": "integer_pair"}, [0]),
    ({"type": "integer_pair", "max_length": 2}, [0, 1]),
    ({"type": "integer_pair", "min": 0}, [1, -1]),
])
def test_invalid_domain_or_receipt(spec, value):
    with pytest.raises(ValueError):
        validate_comparison_input(spec, value)


def test_input_and_result_contracts_are_json_type_safe():
    validate_comparison_input({"type": "string", "max_length": 2}, "中🍵")
    validate_comparison_input({"type": "string"}, "")
    validate_comparison_input({"type": "integer_list"}, [])
    validate_comparison_input({"type": "integer_pair"}, [-10000, 10000])
    assert encode_output((None, False, "茶", 10000)) == '[null,false,"茶",10000]'
    for invalid in (0.5, 2**53, float("inf"), {}, [[1]], [0] * 101, ["茶" * 800] * 2, "x" * 1001, "\x00"):
        with pytest.raises(ValueError):
            encode_output(invalid)
    raw = definition()
    expected = {"program": "A", "example": {"input": 0, "A": None, "B": False}}
    q = QuestionInput(**{**raw, "status": "ready", "answer": expected})
    attempt = {"program": "A", **expected["example"]}
    assert comparison_complete(q, attempt, None) and grade_comparison(attempt, expected)
    assert not comparison_matches_example({**attempt, "B": 0}, expected)
    equal = {**attempt, "input": 1, "A": [True], "B": [True]}
    assert comparison_complete(q, equal, None) and not grade_comparison(equal, expected)
    assert grade_comparison({**equal, "B": [1]}, expected)
    assert not comparison_complete(q, {**attempt, "A": [[None]]}, None)


def test_structured_examples_and_semantic_duplicates():
    raw = definition()
    QuestionInput(**raw)
    raw["status"] = "ready"
    with pytest.raises(ValidationError, match="验证示例"):
        QuestionInput(**raw)
    raw["answer"]["example"].update(A=True, B=True)
    with pytest.raises(ValidationError, match="示例不能区分"):
        QuestionInput(**raw)

    def key():
        return question_fingerprint("返回布尔值", "code_compare", structure=raw["structure"]).structure_key

    initial = key()
    programs = raw["structure"]["programs"]
    programs["A"], programs["B"] = programs["B"] + "  # 布尔值", programs["A"]
    raw["structure"]["input"].update(min=-10000, max=10000)
    assert key() == initial
    raw["structure"]["input"]["type"] = "integer_pair"
    assert key() != initial


def test_unverified_drafts_require_an_individual_example_before_approval(client, classroom, teacher):
    root = f"/api/teacher/courses/{classroom['course_id']}"
    path = root + "/questions"
    review = root + "/content-review"
    headers = teacher["headers"]
    raw = definition()
    created = client.post(path, headers=headers, json=raw)
    assert created.status_code == 201, created.text
    qid = created.json()["id"]

    def check_queue(verified):
        for suffix in ("", "&projection=approval"):
            page = client.get(path + "?reviewable=true" + suffix, headers=headers).json()
            row = next(item for item in page["items"] if item["id"] == qid)
            assert row["needs_example_run"] is not verified and "answer" not in row
        drafts = client.post(root + "/course-studio/activity-assembly/drafts", headers=headers,
                             json={"chapter_id": 179, "category": "objective_practice", "include_untagged": True})
        assert drafts.status_code == 200, drafts.text
        item = next(item for item in drafts.json()["items"] if item["id"] == qid)
        assert item["needs_example_run"] is not verified
        groups = client.get(review + "/groups", headers=headers).json()
        assert groups["items"][0]["eligible_count"] == int(verified)
        preview = client.get(review + "/groups/179/preview", headers=headers).json()
        assert preview["count"] == int(verified) and preview["excluded_count"] == int(not verified)
        return preview

    check_queue(False)
    detail = f"{path}/{qid}"
    assert client.put(detail, headers=headers, json={"status": "ready"}).status_code == 422
    once = client.post(path + "/batch-approve", headers=headers, json={"question_ids": [qid]}).json()
    assert not once["approved_ids"] and "浏览器" in once["errors"][0]["detail"]
    example = raw["answer"]
    example["example"].update(A=None, B=False)
    verified = client.put(detail, headers=headers, json={"answer": example})
    assert verified.status_code == 200, verified.text
    preview = check_queue(True)
    approved = client.post(review + "/groups/179/accept", headers=headers,
                           json={"token": preview["token"], "expected_count": 1})
    assert approved.status_code == 200, approved.text
    assert client.get(detail, headers=headers).json()["status"] == "ready"

    structure = raw["structure"]
    structure["input"]["max"] = 11
    assert client.put(detail, headers=headers, json={"structure": structure}).status_code == 422
    saved = client.put(detail, headers=headers, json={"structure": structure, "status": "draft"})
    assert saved.status_code == 200 and saved.json()["answer"] is None
    check_queue(False)
