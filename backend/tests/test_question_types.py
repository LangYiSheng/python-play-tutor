from typing import get_args

import pytest
from pydantic import ValidationError
from sqlalchemy import select, func

from app.assistant_context import TurnState
from app.content_relations import set_activity_questions
from app.course_content.question_contracts import QuestionInput
from app.models import Chapter, Submission
from app.question_types import QUESTION_TYPES, QuestionKind, grade_answer, question_type


@pytest.mark.parametrize("kind,answer,expected,result", [
    ("single_choice", "A", "A", True), ("single_choice", "a", "A", False),
    ("boolean", False, False, True), ("boolean", "true", True, False),
    ("fill", " PYTHON ", ["python", "py"], True), ("fill", ["python"], ["python"], False),
    ("fill", "（1， 2）", "(1, 2)", True),
    ("fill", "【1，2，3】", "[1, 2, 3]", True),
    ("fill", "ｌｅｎ（ｓ）", "len(s)", True),
    ("fill", "　def　", "def", True),
    ("fill", "`len`", "len", True),
    ("fill", "a+b", "a + b", True),
    ("fill", "range(1,10)", "range(1, 10)", True),
    ("fill", "'hello'", '"hello"', True),
    ("fill", "‘hello’", '"hello"', True),
    ("fill", "s.split(' ')", 's.split(" ")', True),
    ("fill", "s.split(' ')", "s.split('')", False),
    ("fill", "'a, b'", "'a,b'", False),
    ("fill", "notin", "not in", False),
    ("fill", "3", "3.0", False),
    ("fill", "'123'", "123", False),
    ("multiple_choice", ["B", "A"], ["A", "B"], True),
    ("multiple_choice", ["A"], ["A", "B"], False),
    ("multiple_choice", ["A", "B", "C"], ["A", "B"], False),
    ("multiple_choice", ["A", "A", "B"], ["A", "B"], False),
    ("multiple_choice", "A,B", ["A", "B"], False),
    ("multiple_choice", [], ["A", "B"], False),
    ("multiple_choice", [{"value": "A"}], ["A", "B"], False),
])
def test_answer_grading(kind, answer, expected, result):
    assert grade_answer(answer, {"value": expected}, kind) is result


def test_registry_is_exhaustive_and_rejects_unknown_execution():
    assert set(QUESTION_TYPES) == set(get_args(QuestionKind))
    with pytest.raises(ValueError, match="不支持"):
        question_type("future_kind")
    with pytest.raises(ValueError, match="评测"):
        grade_answer("print(1)", None, "python")
    assert TurnState(answer=["A", "B"]).answer == ["A", "B"]


def definition(**overrides):
    return dict(id="multi", title="选择类型", kind="multiple_choice", prompt="选出数字类型",
                chapter_ids=[179], status="ready", options=["int", "float", "str"], answer=["int", "float"], **overrides)


@pytest.mark.parametrize("change", [
    {"options": ["A", "A"]}, {"options": ["", "B"]}, {"options": [1, 2]},
    {"answer": ["int"]}, {"answer": ["int", "int"]}, {"answer": ["int", "unknown"]},
    {"answer": "int,float"}, {"answer": [True, False]},
])
def test_ready_definition_validation(change):
    with pytest.raises(ValidationError):
        QuestionInput(**{**definition(), **change})
    assert QuestionInput(**{**definition(), **change, "status": "draft"})


def create_multi(client, db, teacher, classroom, activity_id="ch1-assessment"):
    response = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions",
                           headers=teacher["headers"], json=definition())
    assert response.status_code == 201, response.text
    question_id = response.json()["id"]
    set_activity_questions(db, activity_id, [question_id])
    db.commit()
    return question_id


def test_multiple_choice_practice_private_idempotent_and_retryable(client, db, teacher, student, classroom):
    from fixture_rounds import open_standard, position
    question_id = create_multi(client, db, teacher, classroom, "ch1-practice")
    opened = open_standard(client, student["headers"], classroom["id"])
    public = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=student["headers"])
    assert public.status_code == 200, public.text
    question = public.json()["questions"][0]
    assert question["kind"] == "multiple_choice"
    assert "answer" not in question and "hidden_cases" not in question
    body = dict(classroom_id=classroom["id"], activity_id="ch1-practice", question_id=question_id,
                idempotency_key="multiple-wrong-0001", answer=["int"], **position(opened, question_id))
    assert client.post("/api/submissions", json=body, headers=student["headers"]).json()["status"] == "wrong_answer"
    body.update(position(open_standard(client, student["headers"], classroom["id"]), question_id))
    body.update(answer=["float", "int"], idempotency_key="multiple-correct-0001")
    first = client.post("/api/submissions", json=body, headers=student["headers"])
    retry = client.post("/api/submissions", json=body, headers=student["headers"])
    assert first.status_code == 201 and retry.status_code == 409
    assert first.json()["status"] == "accepted"
    assert db.scalar(select(func.count()).select_from(Submission)) == 2


def test_multiple_choice_assessment_restores_draft_and_locks(client, db, teacher, student, classroom):
    question_id = create_multi(client, db, teacher, classroom)
    url = "/api/activities/ch1-assessment/assessment"
    entries = [{"question_id": question_id, "answer": ["float", "int"]}]
    draft = client.put(url, headers=student["headers"], json={"classroom_id": classroom["id"], "revision": 0, "answers": entries})
    assert draft.status_code == 200, draft.text
    saved = client.get(url, params={"classroom_id": classroom["id"]}, headers=student["headers"]).json()
    assert saved["answers"][0]["answer"] == ["float", "int"]
    body = dict(classroom_id=classroom["id"], answers=entries, idempotency_key="multiple-paper-0001")
    for invalid in ([], ["int", "int"], ["int", "unknown"], "int,float"):
        rejected = client.post(url + "/submit", headers=student["headers"],
                               json={**body, "answers": [{"question_id": question_id, "answer": invalid}]})
        assert rejected.status_code == 422, rejected.text
    submitted = client.post(url + "/submit", headers=student["headers"], json=body)
    assert submitted.status_code == 201, submitted.text
    assert submitted.json()["locked"] and submitted.json()["score"] == 100
    changed = client.put(url, headers=student["headers"], json={"classroom_id": classroom["id"], "revision": saved["revision"], "answers": []})
    assert changed.status_code == 409


def test_update_question_expected_status_guard(client, db, teacher, classroom):
    chapter = db.scalar(select(Chapter.id).limit(1))
    base = f"/api/teacher/courses/{classroom['course_id']}/questions"
    created = client.post(
        base,
        headers=teacher["headers"],
        json={
            "id": "q-guard-draft",
            "title": "草稿防覆盖测试",
            "kind": "single_choice",
            "prompt": "1+1=?",
            "options": ["1", "2"],
            "answer": "2",
            "status": "draft",
            "chapter_ids": [chapter],
        },
    )
    assert created.status_code == 201, created.text
    qid = created.json()["id"]
    # Disable the question first (simulating another reviewer disabling it after preview).
    disabled = client.put(f"{base}/{qid}", headers=teacher["headers"], json={"status": "disabled"})
    assert disabled.status_code == 200 and disabled.json()["status"] == "disabled"
    # Approving with expected_status="draft" must fail with 409 and keep status="disabled".
    stale = client.put(
        f"{base}/{qid}",
        headers=teacher["headers"],
        json={"status": "ready", "expected_status": "draft"},
    )
    assert stale.status_code == 409
    assert client.get(f"{base}/{qid}", headers=teacher["headers"]).json()["status"] == "disabled"
    # Explicit transition with matching expected_status succeeds.
    reopen = client.put(
        f"{base}/{qid}",
        headers=teacher["headers"],
        json={"status": "draft", "expected_status": "disabled"},
    )
    assert reopen.status_code == 200 and reopen.json()["status"] == "draft"
    approved = client.put(
        f"{base}/{qid}",
        headers=teacher["headers"],
        json={"status": "ready", "expected_status": "draft"},
    )
    assert approved.status_code == 200 and approved.json()["status"] == "ready"


def test_idempotent_structured_answers_preserve_boolean_types_and_sequence_order():
    from app.answer_values import same_json
    assert same_json({"n": 0, "ids": ["x", "y"]}, {"ids": ["x", "y"], "n": 0.0})
    assert not same_json({"n": 0}, {"n": False})
    assert not same_json({"ids": ["x", "y"]}, {"ids": ["y", "x"]})


def test_practice_capabilities_do_not_expand_exam_or_inserted_page_pools():
    from app.arena_access import ARENA_KINDS
    from app.material_blocks.contracts import OBJECTIVE_KINDS as page_kinds
    from app.question_types import ASSESSMENT_KINDS, KIND_LABELS, OBJECTIVE_KINDS, PRACTICE_ONLY_KINDS
    assert set(OBJECTIVE_KINDS) == set(KIND_LABELS) == QUESTION_TYPES.keys() - {"python"}
    assert set(ARENA_KINDS) <= set(OBJECTIVE_KINDS)
    assert set(ASSESSMENT_KINDS) == page_kinds | {"python"}
    assert not PRACTICE_ONLY_KINDS.intersection(ASSESSMENT_KINDS)
