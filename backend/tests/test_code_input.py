"""Exercises use real policy execution on controlled fixtures, never on student submission."""
import json
import runpy
from types import SimpleNamespace

from fastapi import HTTPException
import pytest

from app import case_verification
from app.case_receipts import grade_cases
from app.case_verification import verify_cases
from app.config import ROOT
from app.course_content.question_contracts import QuestionInput
from app.course_studio.engine import exercises
from test_code_practice import open_question


@pytest.fixture
def sandbox(monkeypatch, tmp_path):
    policy = SimpleNamespace(**runpy.run_path(str(ROOT / "shared" / "compare_policy.py")))
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path))
    calls = []

    def run(source, runner, pair, inputs, label):
        calls.append(inputs)
        program = policy.compile_module(source, runner)
        results = []
        for sample in inputs:
            try:
                results.append({"actual": json.loads(policy.run_module(program, json.dumps(sample), pair))})
            except (IndexError, ZeroDivisionError) as error:
                results.append({"error": type(error).__name__, "line": 2})
        return results

    monkeypatch.setattr(case_verification, "_run", run)
    return calls


def problem(mode):
    spec = {"version": 2, "input": {"type": "integer_list"}, "runner": "solve", "parameter": "nums", "setup": ""}
    if mode == "target":
        spec.update(code="result = sum(nums)", goal={"type": mode, "expected": 6})
        answer = {"witness": [1, 2, 3]}
    elif mode == "exception":
        spec.update(code="result = nums[2]", goal={"type": mode, "error_type": "IndexError"})
        answer = {"witness": [1]}
    else:
        spec.update(code="result = 0\nfor x in nums:\n    if x > 0:\n        result += 1",
                    goal={"type": mode, "reference": "result = 0\nfor x in nums:\n    if x >= 0:\n        result += 1"})
        answer = {"witness": [0, 1]}
    return {"kind": "code_input", "id": "construction", "title": "输入数据", "prompt": "观察程序，尝试构造输入。",
            "chapter_ids": [179], "status": "ready", "structure": spec, "answer": answer}


@pytest.mark.parametrize(("mode", "value", "row"), [
    ("target", [6], {"actual": 6}), ("exception", [], {"error_type": "IndexError"}),
    ("bug", [0, 0], {"actual": 0, "reference": 2}),
])
def test_new_input_modes(client, db, classroom, student, teacher, sandbox, mode, value, row):
    data = problem(mode)
    body = open_question(client, db, teacher, student, classroom, data)
    assert len(sandbox) == (2 if mode == "bug" else 1)
    auth = student["headers"]
    view = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=auth)
    assert "witness" not in view.text and "control_observed" not in view.text and "verification" not in view.text
    if mode == "bug":
        from app.assistant_context import _practice_question
        from app.models import Question
        q = db.get(Question, body["question_id"])
        projected = _practice_question(q)
        assert "reference" not in projected["structure"]["goal"]
        assert "reference" not in projected["definition"]["body"]["goal"]
        assert q.structure["goal"]["reference"]
    answer = {"version": 2, "revision": 1, "input": value, "observation": row}

    def submit(**delta):
        return client.post("/api/submissions", headers=auth, json={**body, "answer": {**answer, **delta}})

    assert submit(revision=2).status_code == 409
    assert submit(input="import os").status_code == 422
    assert submit(observation={"error_type": "TimeoutError"}).status_code == 422
    assert submit(input=data["answer"]["witness"], observation={"actual": 1234}).status_code == 422
    result = submit()
    assert result.status_code == 201, result.text
    assert result.json()["stars_earned"] == 3
    assert submit().json() == result.json() and len(sandbox) == (2 if mode == "bug" else 1)


@pytest.mark.parametrize("mode", ["target", "exception", "bug"])
def test_generated_questions_use_one_call_and_verify(mode, sandbox):
    data = problem(mode)
    responses = []

    def chat_json(messages, **kwargs):
        responses.append(messages)
        assert "怎样想到这组输入" in messages[1]["content"]
        assert all(word in messages[0]["content"] for word in ("target", "exception", "bug", "reference"))
        raw = dict(type="code_input", question=data["prompt"], structure=data["structure"], answer=data["answer"],
                   page_number=1, explanation="根据给定的输入，仔细检查程序中的判断条件。")
        return {"questions": [raw]}, {}

    result = exercises.generate_exercises_from_pages(
        [{"page_no": 1, "text": "整数列表可以取出指定位置的数，也可以循环统计所有非负整数的个数。"}],
        SimpleNamespace(chat_json=chat_json), counts={"code_input": 1})
    assert len(result["questions"]) == len(responses) == 1 and len(sandbox) == (2 if mode == "bug" else 1), result
    assert "observed" in result["questions"][0]["answer"]


def test_only_witness_is_accepted(sandbox):
    data = problem("bug")
    with pytest.raises(ValueError):
        verify_cases("code_input", data["structure"], {"witness": [0], "control": [0, 1]})
    with pytest.raises(ValueError, match="参考"):
        verify_cases("code_input", data["structure"], {"witness": [2]})
    with pytest.raises(ValueError):
        QuestionInput(**{**data, "source": {"usage": "assessment"}})
    with pytest.raises(ValueError):
        QuestionInput(**{**data, "structure": {**data["structure"], "goal": {"type": "bug", "rule": "abs_value"}}})
    q = SimpleNamespace(kind="code_input", structure=data["structure"], content_revision=1)
    raw = dict(type=q.kind, structure=q.structure, page_number=1, answer=data["answer"],
               question="统计非负整数。请给一个能算错的输入；再给一个能算对的输入。", explanation="程序漏掉了零。")
    candidate, _ = exercises.normalize_question(raw, "code_input", {1})
    assert candidate and candidate["question"] == "统计非负整数。请给一个能算错的输入。"
    key = verify_cases(q.kind, q.structure, data["answer"])
    response = {"version": 2, "revision": 1, "input": [4]}
    with pytest.raises(HTTPException):
        grade_cases(q, {**response, "observation": {"actual": 1}}, key)
    for observed in ({"actual": 1, "reference": 1}, {"error_type": "IndexError", "reference": 1}):
        assert not grade_cases(q, {**response, "observation": observed}, key)[0]
    with pytest.raises(HTTPException):
        grade_cases(q, {**response, "observation": {"actual": 0, "error_type": "TypeError"}}, key)

def test_one_batch_mixes_goals_and_keeps_good_questions_when_one_fails(sandbox):
    calls = []
    candidates = []
    for mode, prompt in [
        ("target", "把列表里的数加起来，想一想怎样得到目标总数。"),
        ("exception", "程序想读取第三项，怎样让它找不到这一项？"),
        ("bug", "这个计数器有时会漏掉一部分非负数。"),
        ("target", "小组要凑齐六件物品，请给出各组的数量。"),
    ]:
        data = problem(mode)
        candidates.append(dict(type="code_input", question=prompt, structure=data["structure"], answer=data["answer"],
                               page_number=1, explanation="观察输入中的数字如何影响程序结果。"))
    candidates[-1]["answer"] = {"witness": [7]}

    def respond(messages, **kwargs):
        calls.append(messages)
        return {"questions": candidates}, {}

    result = exercises.generate_exercises_from_pages(
        [{"page_no": 1, "text": "列表的元素可以求和、用下标读取，也可以遍历统计非负数个数。"}],
        SimpleNamespace(chat_json=respond), counts={"code_input": 4})
    assert len(calls) == 1
    assert len(sandbox) == 5
    assert sorted(q["structure"]["goal"]["type"] for q in result["questions"]) == ["bug", "exception", "target"]

def test_generated_target_ignores_extra_control_and_checks_copy(sandbox):
    raw = problem("target")
    raw.update(type="code_input", page_number=1, question="先把整数翻倍再加一。", explanation="四的两倍加一得到九。")
    raw["structure"].update(input={"type": "integer"}, parameter="x", code="result = x * 2 + 1",
                            goal={"type": "target", "expected": 9})
    raw["answer"] = {"witness": 4, "control": 4}
    candidate, why = exercises.normalize_question(raw, "code_input", {1})
    assert candidate and "control" not in candidate["answer"], why
    assert sandbox == [[4, 9]]
    raw["structure"]["code"] = "result = 9 if x == 4 else x"
    candidate, why = exercises.normalize_question(raw, "code_input", {1})
    assert not candidate and "照抄" in why


def test_bug_oracle_has_fresh_input_and_must_run(sandbox):
    data = problem("bug")
    spec = data["structure"]
    spec.update(setup="nums.pop()", code="result = len(nums)")
    spec["goal"]["reference"] = "result = nums[0]"
    key = verify_cases("code_input", spec, {"witness": [0, 1]})
    assert key["observed"] == {"actual": 1, "reference": 0}
    assert set(key) == {"witness", "observed"}
    with pytest.raises(ValueError, match="标准程序"):
        verify_cases("code_input", spec, {"witness": []})
    with pytest.raises(ValueError, match="正常运行"):
        verify_cases("code_input", {**spec, "code": "result = nums[1]"}, {"witness": [1]})

def test_all_legacy_bug_rules_are_valid_programs():
    path = ROOT / "backend/alembic/versions/fa261217aa01_input_programs.py"
    frozen = runpy.run_path(str(path))
    policy = SimpleNamespace(**runpy.run_path(str(ROOT / "shared" / "compare_policy.py")))
    from app.case_contracts import reference_source

    for rule, (_, _, evaluate) in frozen["_RULES"].items():
        spec, _, _ = frozen["convert"]({"parameter": "x", "goal": {"type": "bug", "rule": rule}}, "", None)
        program = policy.compile_module(reference_source(spec), "solve")
        if rule in ("abs_value", "pass_mark", "is_even"):
            inputs = [-2, 0, 60]
        elif rule in ("palindrome", "reverse"):
            inputs = ["", "松果", "aba"]
        elif rule in ("larger", "distance"):
            inputs = [[-1, 5], [2, 2]]
        else:
            inputs = [[], [-3, 4, 0, 4]]
        for x in inputs:
            value = json.loads(policy.run_module(program, json.dumps(x), rule in ("larger", "distance")))
            assert value == evaluate(x), rule

@pytest.mark.parametrize("mode", ["target", "exception", "bug"])
def test_flat_input_quota_uses_normal_verification_and_keeps_page(mode, sandbox):
    data = problem(mode)
    structure = data["structure"]
    calls = []

    def respond(messages, **kwargs):
        calls.append(messages)
        assert all("control" not in m["content"] and "对照输入" not in m["content"] for m in messages)
        goal = {k: v for k, v in structure["goal"].items() if k != "type"}
        raw = dict(
            mode=mode, question=data["prompt"], page_number=12, knowledge_points=["整数列表"],
            parameter="nums", input=structure["input"], code=structure["code"],
            explanation="witness 中的元素依次参与计算，按顺序检查每个元素，就能得到该结果。", **goal, **data["answer"],
        )
        return {"questions": [raw]}, {}

    result = exercises.generate_exercises_from_pages(
        [{"page_no": 12, "text": "遍历整数列表" * 1200}],
        SimpleNamespace(chat_json=respond), counts={},
        point_quotas=[{"title": "整数列表", "pages": [12], "code_input": 1}],
    )
    assert len(calls) == 1
    assert calls[0][1]["content"].count("遍历整数列表") <= 600
    item, = result["questions"]
    assert item["explanation"].startswith("示例输入中")
    assert item["page"] == 12
    assert item["structure"] == structure
    assert set(item["answer"]) == {"observed", "witness"} and "witness" not in item
    assert all(inputs == [data["answer"]["witness"]] for inputs in sandbox)
    assert len(sandbox) == (2 if mode == "bug" else 1)


def test_flat_input_rejects_false_witness_without_regeneration(sandbox):
    calls = []

    def respond(messages, **kwargs):
        calls.append(messages)
        return {"questions": [dict(
            mode="bug", question="首项是否等于末项？找出判断错误的列表。", page_number=1,
            parameter="nums", input={"type": "integer_list", "min_length": 2},
            code="result = nums[0] == nums[1]", reference="result = nums[0] == nums[-1]",
            witness=[1, 2], explanation="两项的列表无法区分。",
        )]}, {}

    result = exercises.generate_exercises_from_pages(
        [{"page_no": 1, "text": "列表支持正负下标，可以比较首尾两个位置的值是否相等。"}],
        SimpleNamespace(chat_json=respond), counts={},
        point_quotas=[{"title": "列表下标", "pages": [1], "code_input": 1}],
    )
    assert len(calls) == 1 and not result["questions"]
    assert "两边结果不同" in str(result["notes"])

@pytest.mark.parametrize("mode", ["target", "exception", "bug"])
def test_verified_answer_one_row_and_wrong_input_rejected(mode, sandbox):
    data = problem(mode)
    rows = []
    answer = verify_cases("code_input", data["structure"], data["answer"], rows=rows)
    assert set(answer) == {"witness", "observed"}
    assert len(rows) == 1 and rows[0]["input"] == data["answer"]["witness"]
    with pytest.raises(ValueError):
        verify_cases("code_input", data["structure"], {"witness": [1, 2, 4]})
    with pytest.raises(ValueError):
        verify_cases("code_input", data["structure"], {})
