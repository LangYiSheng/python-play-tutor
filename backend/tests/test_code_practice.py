"""Structured practice definitions, private grading and student projections."""

import pytest
from pydantic import ValidationError

from app.assistant_context import TurnState, question_text
from app.content_relations import set_activity_questions
from app.course_content.question_contracts import QuestionInput
from app.question_types import grade_answer, question_type
from fixture_rounds import open_standard, position


def order_question():
    return {
        "id": "order-sum", "title": "初始化与求和", "kind": "code_order", "prompt": "输出 a 和 b 的和",
        "chapter_ids": [179], "status": "ready",
        "structure": {"blocks": [{"id": "q", "code": "print(a + b)"}, {"id": "r", "code": "a = 1"}, {"id": "p", "code": "b = 2"}]},
        "answer": {"orders": [["r", "p", "q"], ["p", "r", "q"]]},
    }


def test_order_permutations_and_input_constraints():
    q = QuestionInput(**order_question())
    policy = question_type(q.kind)
    for ids in q.answer["orders"]:
        answer = {"order": ids}
        assert policy.complete(q, answer, None)
        assert grade_answer(answer, q.answer, q.kind)
        assert TurnState(answer=answer).answer == answer
    assert not grade_answer({"order": ["r", "q", "p"]}, q.answer, q.kind)
    for ids in ([], ["p", "r"], ["r", "q", "q"], ["p", "q", "fake"], ["q", "r", "p"], [["p"], "r", "q"]):
        assert not policy.complete(q, {"order": ids}, None)
    assert not policy.complete(q, {"order": ["r", "p", "q"], "correct": True}, None)


@pytest.mark.parametrize("patch", [
    {"answer": {"orders": [["q", "r", "p"]]}}, {"answer": {"orders": [["p", "r"]]}},
    {"source": {"usage": "assessment"}}, {"structure": {"blocks": [], "orders": []}}, {"options": ["A"]},
])
def test_order_rejects_ambiguous_or_unusable_definitions(patch):
    with pytest.raises(ValidationError):
        QuestionInput(**{**order_question(), **patch})


def open_question(client, db, teacher, student, classroom, definition):
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=teacher["headers"], json=definition)
    assert created.status_code == 201, created.text
    qid = created.json()["id"]
    set_activity_questions(db, "ch1-practice", [qid])
    db.commit()
    opened = open_standard(client, student["headers"], classroom["id"])
    public = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=student["headers"]).json()["questions"][0]
    assert public["structure"] == definition["structure"]
    assert not {"answer", "hidden_cases"} & set(public)
    assert "orders" not in question_text(public)
    return dict(classroom_id=classroom["id"], activity_id="ch1-practice", question_id=qid,
                idempotency_key="code-question-key-1", **position(opened, qid))


def test_order_practice_requires_complete_permutation_and_explains_one_solution(client, db, teacher, student, classroom):
    body = open_question(client, db, teacher, student, classroom, order_question())
    invalid = client.post("/api/submissions", headers=student["headers"], json={**body, "answer": {"order": ["r"]}})
    assert invalid.status_code == 422
    resp = client.post("/api/submissions", headers=student["headers"], json={**body, "answer": {"order": ["r", "q", "p"]}})
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == "wrong_answer"
    assert resp.json()["feedback"]["correct_answer"] == "a = 1\nb = 2\nprint(a + b)"
    assert "orders" not in resp.text


def compare_question():
    return {
        "id": "compare-even", "title": "非负的偶数", "kind": "code_compare", "prompt": "若 x 为非负偶数返回 True，否则返回 False",
        "chapter_ids": [179], "status": "ready",
        "structure": {"min": -3, "max": 5, "programs": {"A": "x >= 0 and x % 2 == 0", "B": "x > 0 and x % 2 == 0"}},
        "answer": {"reference": "x % 2 == 0 and x >= 0"},
    }


def test_comparison_derives_every_counterexample_and_checks_both_parts():
    raw = compare_question()
    raw["structure"]["programs"]["B"] = "x < 0"
    raw["answer"].update(program="B", witnesses=[])
    q = QuestionInput(**raw)
    policy = question_type(q.kind)
    assert q.answer["program"] == "A"
    for n in (-3, -2, -1, 0, 2, 4):
        assert policy.complete(q, {"program": "A", "input": n}, None)
        assert grade_answer({"program": "A", "input": n}, q.answer, q.kind)
    assert not grade_answer({"program": "A", "input": 3}, q.answer, q.kind)
    assert not grade_answer({"program": "B", "input": 0}, q.answer, q.kind)
    for n in (-4, 6, True, 0.0, "2", None):
        assert not policy.complete(q, {"program": "A", "input": n}, None)


@pytest.mark.parametrize("expr", ["x % 2 == 0 and x >= 0", "1 // x", "other", "abs(x)", "x.real", "x ** 999", "'x'", "(lambda: 1)()"])
def test_comparison_rejects_unsupported_and_identical_programs(expr):
    raw = compare_question()
    raw["structure"]["programs"]["B"] = expr
    with pytest.raises(ValidationError):
        QuestionInput(**raw)


def test_comparison_rejects_two_wrong_programs_and_unbounded_or_private_fields():
    raw = compare_question()
    with pytest.raises(ValidationError, match="没有程序"):
        QuestionInput(**{**raw, "answer": {"reference": "1"}})
    for patch in ({"min": -200}, {"max": 10001}, {"max": False}, {"reference": "x"}):
        with pytest.raises(ValidationError):
            QuestionInput(**{**raw, "structure": {**raw["structure"], **patch}})


def test_comparison_preview_is_teacher_only_and_zero_works_in_practice(client, db, teacher, student, classroom):
    raw = compare_question()
    url = f"/api/teacher/courses/{classroom['course_id']}/questions/preview-comparison"
    probe = {"structure": raw["structure"], "reference": raw["answer"]["reference"], "input": 0}
    assert client.post(url, json=probe, headers=student["headers"]).status_code == 403
    result = client.post(url, json=probe, headers=teacher["headers"])
    assert result.status_code == 200, result.text
    assert result.json() == {"A": True, "B": False, "expected": True, "count": 1, "is_witness": True, "program": "A"}
    body = open_question(client, db, teacher, student, classroom, raw)
    resp = client.post("/api/submissions", headers=student["headers"], json={**body, "answer": {"program": "A", "input": 0}})
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == "accepted"
    assert "x = 0" in resp.json()["feedback"]["correct_answer"]
    assert "witnesses" not in resp.text and "reference" not in resp.text

def test_structured_dedup_ignores_block_ids_order_and_program_labels_but_respects_code():
    from app.question_similarity import format_avoid_entry, is_near_duplicate_question, question_fingerprint

    def fingerprint(structure, kind="code_order"):
        return question_fingerprint("完成下面的代码任务", kind, structure=structure)

    blocks = order_question()["structure"]["blocks"]
    first = fingerprint({"blocks": blocks})
    reordered = [{"id": str(i), "code": block["code"]} for i, block in enumerate(reversed(blocks))]
    assert is_near_duplicate_question(first, fingerprint({"blocks": reordered}))
    reordered[0]["code"] = "b = 3"
    assert not is_near_duplicate_question(first, fingerprint({"blocks": reordered}))
    data = compare_question()["structure"]
    reference = fingerprint(data, "code_compare")
    assert is_near_duplicate_question(reference, fingerprint({
        **data, "programs": {"A": data["programs"]["B"], "B": data["programs"]["A"]},
    }, "code_compare"))
    assert not is_near_duplicate_question(reference, fingerprint({**data, "min": -99}, "code_compare"))
    assert "private" not in format_avoid_entry({"stem": "已出的题", "kind": "fill", "answer": ["private"]})


@pytest.mark.parametrize("parts", [
    ["a = 1", "a += 2", "print(a)"],
    ["a = 1", "b = 1", "print(a + b)"],
    ["a = input()", "a += 1", "print(a)"],
    ["a = 1", "while True:", "    print(2)"],
])
def test_order_generation_rejects_wrong_ambiguous_or_unverifiable_output(parts):
    from app.course_studio.engine.exercises import normalize_question

    result, reason = normalize_question({
        "type": "code_order", "question": "请完成此程序", "ordered_blocks": parts,
        "expected_output": "2", "page_number": 1, "explanation": "按顺序计算。",
    }, "code_order", {1})
    assert not result and reason

def test_assistant_rejects_retired_panel_state_and_nonfinite_json(client, student):
    with pytest.raises(ValidationError):
        TurnState.model_validate({"interactive_state": {"available": True, "value": {"step": 1}}})
    response = client.post("/api/assistant/sessions/invalid/messages", headers={**student["headers"], "Content-Type": "application/json"},
                           content='{"message":"help","state":{"interactive_state":{"available":true,"value":{"current":1e309}}}}')
    assert response.status_code == 422 and "current" not in response.text
