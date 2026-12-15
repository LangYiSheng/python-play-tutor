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
