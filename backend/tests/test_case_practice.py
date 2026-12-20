"""Contract and transaction tests for browser-only, multiple-case practice."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import func, select

from app import case_verification
from app.case_evidence import prepared_answer
from app.case_receipts import grade_cases
from app.code_order import order_example
from app.course_content.question_contracts import QuestionInput
from app.models import Question, QuestionSecret, Submission
from test_code_practice import open_question


def definition(compare=False):
    shared = {"version": 2, "runner": "solve", "input": {"type": "integer"}}
    if compare:
        structure = {**shared, "programs": {"A": "def solve(x): return x > 1", "B": "def solve(x): return x >= 0"}}
        answer = {"program": "B", "example": {"input": 1}}
    else:
        tests = [{"id": str(x), "input": x, "expected": x + 1} for x in (0, -1, 5)]
        structure = {**shared, "layout": "body", "parameter": "x", "tests": tests, "blocks": [
            {"id": "p", "code": "a = x"}, {"id": "q", "code": "b = 1"}, {"id": "r", "code": "return a + b"},
        ]}
        answer = {"reference_order": ["q", "p", "r"]}
    return {"id": "v2", "title": "边界", "kind": "code_compare" if compare else "code_order",
            "prompt": "判断非负" if compare else "加一", "chapter_ids": [179], "status": "ready",
            "structure": structure, "answer": answer}


def receipt(compare=False):
    if compare:
        return {"version": 2, "revision": 1, "program": "B", "probe": {"input": 0, "A": False, "B": True}}
    tests = definition()["structure"]["tests"]
    return {"version": 2, "revision": 1, "order": ["p", "q", "r"],
            "results": [{"id": t["id"], "status": "ok", "actual": t["expected"]} for t in tests]}


@pytest.fixture
def runs(monkeypatch, tmp_path):
    """Stub only the isolated transport. Keep real validation and comparison."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path))
    calls = []

    def run(source, runner, pair, inputs, label):
        calls.append((label, inputs))
        if "return a + b" in source:
            return [{"actual": x + 1} for x in inputs]
        return [{"actual": x > 1 if "x > 1" in source else x >= 0} for x in inputs]

    monkeypatch.setattr(case_verification, "_run", run)
    return calls


@pytest.mark.parametrize("compare", [True, False])
def test_strict_v2(compare):
    q = definition(compare)
    QuestionInput(**q)
    QuestionInput(**{**q, "status": "draft", "answer": None})
    rows = definition()["structure"]["tests"]
    for patch in [{"version": 2.0}, {"version": True}, {"version": 3}, {"reference_order": ["p"]},
                  {"tests": rows[:1]}, {"tests": rows * 4}, {"tests": [rows[0], rows[0]]},
                  {"tests": [*rows, {**rows[0], "id": "dup"}]}, {"tests": [*rows, {**rows[0], "input": 5}]},
                  {"tests": [{**rows[0], "input": True}, rows[1]]}, {"tests": [{**rows[0], "expected": [[1]]}, rows[1]]}]:
        with pytest.raises(ValidationError):
            QuestionInput(**{**q, "structure": {**q["structure"], **patch}})
    with pytest.raises(ValidationError):
        QuestionInput(**{**q, "answer": {**q["answer"], "approved": True}})


@pytest.mark.parametrize("compare", [True, False])
def test_practice_receipts_are_complete_private_and_replayable(client, db, classroom, student, teacher, runs, compare):
    value = definition(compare)
    body = open_question(client, db, teacher, student, classroom, value)
    assert len(runs) == (2 if compare else 1)
    auth = student["headers"]
    student_view = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=auth)
    assert student_view.json()["questions"][0]["content_revision"] == 1
    assert all(k not in student_view.text for k in ["-777", "verification", "reference_order", '"example"'])
    correct = receipt(compare)

    def submit(answer, **delta):
        return client.post("/api/submissions", headers=auth, json={**body, "answer": answer, **delta})

    for patch in ({"revision": True}, {"passed": True}):
        assert submit({**correct, **patch}).status_code == 422
    assert submit(correct, code="").status_code == 422
    assert submit({**correct, "revision": 2}).status_code == 409
    if compare:
        assert runs == [("程序 A", [1]), ("程序 B", [1])]
        assert "tests" not in student_view.json()["questions"][0]["structure"]
        for probe in ({"input": 1, "A": True, "B": True}, {"input": -1, "A": 0},
                      {"input": 20000, "A": True, "B": True}):
            assert submit({**correct, "probe": probe}).status_code == 422
        assert submit({**correct, "results": []}).status_code == 422
    else:
        results = correct["results"]
        for rows in (results[:-1], results[::-1], [*results[:-1], results[0]], [*results, results[0]],
                     [{**results[0], "passed": True}, *results[1:]]):
            assert submit({**correct, "results": rows}).status_code == 422
        assert submit({**correct, "order": ["q", "p", "p"]}).status_code == 422
        assert submit({**correct, "compile_error": "bad"}).status_code == 422
    bank = f"/api/teacher/courses/{classroom['course_id']}/questions/{body['question_id']}"
    result = submit(correct)
    assert result.status_code == 201, result.text
    record = result.json()
    assert record["stars_earned"] == 3
    if compare:
        assert record["feedback"]["probe_valid"] and record["feedback"]["program_correct"]
        assert "cases" not in record["feedback"]
    else:
        assert record["feedback"]["passed_count"] == len(correct["results"])
    assert all(k not in result.text for k in ["-777", "verification", "reference_order", '"checks"'])
    assert submit(correct).json() == record
    assert client.get(f"/api/submissions/{record['id']}?classroom_id={classroom['id']}", headers=auth).json() == record
    assert submit(correct, idempotency_key="different-key").status_code == 409
    assert db.scalar(select(func.count(Submission.id)).where(Submission.question_id == body["question_id"])) == 1
    assert len(runs) == (2 if compare else 1)
    edited = client.put(bank, headers=teacher["headers"], json={"prompt": "改题意"})
    assert edited.status_code == 200, edited.text
    assert edited.json()["content_revision"] == 2
    assert client.get(f"/api/submissions/{record['id']}?classroom_id={classroom['id']}", headers=auth).json() == record


def test_indent_submission_round_trip(client, db, classroom, student, teacher, runs, monkeypatch):
    q = definition()
    structure = q['structure']
    structure.update(can_indent=True, setup='result = 0', blocks=[
        {'id': 'r', 'code': 'result += 1'}, {'id': 'p', 'code': 'if x >= -1:'}, {'id': 'q', 'code': 'result = x'},
    ])
    q['answer'] = {'reference_order': ['p', 'q', 'r'], 'reference_indents': {'p': 0, 'q': 1, 'r': 0}}

    def check(source, runner, pair, inputs, label):
        assert '    if x >= -1:\n        result = x\n    result += 1' in source
        return [{'actual': x + 1} for x in inputs]

    monkeypatch.setattr(case_verification, '_run', check)
    body = open_question(client, db, teacher, student, classroom, q)
    auth = student['headers']
    view = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=auth)
    assert view.json()['questions'][0]['structure'] == structure
    assert 'reference_indents' not in view.text and 'reference_order' not in view.text

    def submit(data):
        return client.post('/api/submissions', headers=auth, json={**body, 'answer': data})

    assert submit(receipt()).status_code == 422
    levels = {'p': 0, 'q': 1, 'r': 1}
    for invalid in [None, {}, {**levels, 'r': True}, {**levels, 'r': 3}, {**levels, 'z': 0}, [0, 1, 1]]:
        assert submit({**receipt(), 'indents': invalid}).status_code == 422
    # The last statement can also be inside the if for these tests.
    alternative = {**receipt(), 'indents': levels}
    response = submit(alternative)
    assert response.status_code == 201, response.text
    assert response.json()['feedback']['passed_count'] == 3
    assert submit(alternative).json() == response.json()
    assert order_example(SimpleNamespace(structure=structure), q['answer']) == (
        'result = 0\nif x >= -1:\n    result = x\nresult += 1')


def test_multi_order_grade_partial_wrong_errors_types_and_text():
    q = SimpleNamespace(**definition(), content_revision=1)
    answer = receipt()
    passed, feedback = grade_cases(q, answer, q.answer)
    assert passed and feedback["order_numbers"] == [1, 2, 3]
    answer["results"][1]["actual"] = False
    passed, feedback = grade_cases(q, answer, q.answer)
    assert not passed and feedback["passed_count"] == 2
    answer["results"][0] = {"id": "0", "status": "runtime_error", "error_type": "NameError"}
    passed, feedback = grade_cases(q, answer, q.answer)
    assert not passed and feedback["cases"][0]["status"] == "runtime_error"
    del answer["results"]
    passed, feedback = grade_cases(q, {**answer, "compile_error": "SyntaxError"}, q.answer)
    assert not passed and feedback["passed_count"] == 0
    q.structure.update(runner="stdio", layout="module", input={"type": "stdin"})
    q.structure.pop("parameter")
    for row in q.structure["tests"]:
        row.update(input=str(row["input"]), expected=str(row["expected"]))
    answer["results"] = [{"id": row["id"], "status": "ok", "actual": row["expected"] + "\r\n"} for row in q.structure["tests"]]
    assert grade_cases(q, answer, q.answer)[0]


@pytest.mark.parametrize("program,probe,choice,valid", [
    ("B", (-1, False, False), True, False), ("A", (0, 0, False), False, True),
    ("A", (0, None, None), False, False), ("B", (0, 0, False), True, True),
])
def test_diagnosis(program, probe, choice, valid):
    q = SimpleNamespace(**definition(True), content_revision=1)
    q.answer["example"].update(A=False, B=True)
    answer = {**receipt(True), "program": program, "probe": dict(zip(("input", "A", "B"), probe, strict=True))}
    correct, feedback = grade_cases(q, answer, q.answer)
    assert (correct, feedback["program_correct"], feedback["probe_valid"]) == (choice and valid, choice, valid)


def test_scoped_proof_batch_approval_and_failed_rows(client, db, teacher, student, classroom, runs):
    base = f"/api/teacher/courses/{classroom['course_id']}/questions"
    headers = teacher["headers"]
    value = {**definition(True), "status": "draft"}
    request = {k: value[k] for k in ("kind", "structure", "answer")}
    assert client.post(base + "/verify-cases", headers=student["headers"], json=request).status_code == 403
    preview = client.post(base + "/verify-cases", headers=headers, json=request)
    assert preview.status_code == 200, preview.text
    checked = preview.json()
    assert checked["rows"][0] == {"A": False, "B": True} and checked["answer"]["verification"]
    assert len(runs) == 2
    saved = client.post(base, headers=headers, json={**value, "answer": checked["answer"]}).json()
    tampered = deepcopy(checked["answer"])
    tampered["example"].update(input=-1, A=True, B=False)
    for other in [tampered, {**tampered, "verification": "false"}]:
        with pytest.raises(HTTPException) as exc:
            prepared_answer(value["kind"], value["structure"], other, classroom["course_id"], ready=True)
        assert exc.value.status_code == 422
    bad = client.post(base, headers=headers, json={**value, "id": "bad", "answer": tampered}).json()
    assert "verification" not in bad["answer"] and "A" not in bad["answer"]["example"]
    draft = client.post(base, headers=headers, json={**value, "id": "other"}).json()
    runs.clear()
    result = client.post(base + "/batch-approve", headers=headers,
                         json={"question_ids": [saved["id"], bad["id"], draft["id"]]})
    assert result.json()["approved_ids"] == [saved["id"], draft["id"]], result.text
    assert len(result.json()["errors"]) == 1 and len(runs) == 4
    assert db.get(Question, bad["id"]).status == "draft"
    key = db.get(QuestionSecret, draft["id"]).answer
    assert key["verification"] == saved["answer"]["verification"]
    other_course = prepared_answer(value["kind"], value["structure"], key, classroom["course_id"] + 1, ready=True)
    assert other_course["verification"] != key["verification"] and len(runs) == 6


def test_gate_and_unavailable_judge_never_publish(client, teacher, classroom, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path))
    path = f"/api/teacher/courses/{classroom['course_id']}/questions"
    headers = teacher["headers"]
    monkeypatch.setenv("REBORN_PRACTICE_CASES", "0")
    assert client.post(path, headers=headers, json=definition()).status_code == 409
    monkeypatch.setenv("REBORN_PRACTICE_CASES", "1")
    monkeypatch.delenv("REBORN_GO_JUDGE_URL", raising=False)
    assert client.post(path, headers=headers, json=definition()).status_code == 503
    assert client.post(path, headers=headers, json={**definition(), "status": "draft"}).status_code == 201

def test_arena_replay_and_restored_feedback(client, db, classroom, student, teacher, runs):
    path = f"/api/teacher/courses/{classroom['course_id']}/questions"
    qid = client.post(path, headers=teacher["headers"], json=definition(True)).json()["id"]
    auth, cid = student["headers"], classroom["id"]
    url = "/api/training-arena/sessions"
    opened = client.post(url, headers=auth, json={"classroom_id": cid, "kinds": ["code_compare"]}).json()
    assert opened["questions"][0]["id"] == qid
    session = opened["session"]
    answer = receipt(True)
    answer["probe"] = {"input": -1, "A": False, "B": False}
    submit = f"{url}/{session['id']}/submit"
    body = {"classroom_id": cid, "answer": answer, "idempotency_key": "arena-structured", "round_item_id": session["items"][0]["id"]}
    result = client.post(submit, headers=auth, json=body)
    assert result.status_code == 200, result.text
    record = result.json()
    assert record["status"] == "wrong_answer" and not record["grants_stars"]
    assert client.post(submit, headers=auth, json=body).json() == record
    assert client.get(f"/api/submissions/{record['id']}?classroom_id={cid}", headers=auth).json() == record
    assert client.post(submit, headers=auth, json={**body, "answer": receipt(True)}).status_code == 409
    restored = client.get("/api/training-arena/options", headers=auth, params={"classroom_id": cid}).json()
    item = restored["active_session"]["items"][0]
    assert item["submitted_answer"] == answer and item["feedback"]["program_correct"]
    assert not item["feedback"]["probe_valid"] and "cases" not in item["feedback"]
    assert len(runs) == 2
    db.get(Question, qid).status = "disabled"
    db.commit()
    hidden = client.get(f"/api/submissions/{record['id']}?classroom_id={cid}", headers=auth).json()
    assert not {"cases", "correct_answer"} & hidden["feedback"].keys()

def test_verified_answers_remain_portable_after_generated_outputs(monkeypatch):
    q = definition(True)
    secret = q["answer"]
    large = ["a" * 1000] * 4

    def run(source, runner, pair, inputs, label):
        outputs = [large if "x >= 0" in source else ["b" * 1000] * 4]
        return [{"actual": val} for val in outputs]

    monkeypatch.setattr(case_verification, "_run", run)
    QuestionInput(**q)
    verified = case_verification.verify_cases(q["kind"], q["structure"], secret)
    QuestionInput(**{**q, "answer": verified})
    # A single valid pair fits. Still reject an oversized result from a faulty runner.
    large *= 8
    with pytest.raises(ValueError, match="30000"):
        case_verification.verify_cases(q["kind"], q["structure"], secret)

def test_chapter_approval_skips_incomplete_cases_and_verifies_filled_drafts(client, db, classroom, teacher, runs):
    base = f"/api/teacher/courses/{classroom['course_id']}"
    headers = teacher["headers"]
    ids = {}
    for name, compare, empty in [("sort", False, True), ("compare", True, True), ("done", True, False)]:
        item = {**definition(compare), "status": "draft", "id": name}
        if empty:
            item["answer"] = None
        response = client.post(base + "/questions", headers=headers, json=item)
        assert response.status_code == 201, response.text
        ids[name] = response.json()["id"]
    url = base + "/content-review/groups/179"
    preview = client.get(url + "/preview", headers=headers).json()
    assert preview["excluded_count"] == 2 and preview["question_count"] == 1
    assert not runs
    result = client.post(url + "/accept", headers=headers, json={"token": preview["token"], "expected_count": preview["count"]})
    assert result.status_code == 200, result.text
    assert len(runs) == 2
    assert db.get(Question, ids["done"]).status == "ready"
    assert db.get(Question, ids["sort"]).status == db.get(Question, ids["compare"]).status == "draft"
