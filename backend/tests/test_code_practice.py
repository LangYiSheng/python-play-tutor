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


def test_order_rejects_invalid_control_flow_even_when_the_parser_accepts_it():
    definition = order_question()
    definition["structure"]["blocks"][0]["code"] = "return a + b"
    with pytest.raises(ValidationError, match="有效的 Python 语法"):
        QuestionInput(**definition)


def open_question(client, db, teacher, student, classroom, definition):
    created = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions", headers=teacher["headers"], json=definition)
    assert created.status_code == 201, created.text
    qid = created.json()["id"]
    set_activity_questions(db, "ch1-practice", [qid])
    db.commit()
    opened = open_standard(client, student["headers"], classroom["id"])
    public = client.get(f"/api/activities/ch1-practice?classroom_id={classroom['id']}", headers=student["headers"]).json()["questions"][0]
    expected = dict(definition["structure"])
    if definition["kind"] == "code_compare":
        expected.pop("tests", None)
    assert public["structure"] == expected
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
        "structure": {
            "input": {"type": "integer", "min": -3, "max": 5},
            "programs": {
                "A": "def solve(x):\n    return x >= 0 and x % 2 == 0",
                "B": "def solve(x):\n    return x > 0 and x % 2 == 0",
            },
        },
        "answer": {"program": "A", "example": {"input": 0, "A": True, "B": False}},
    }


def receipt(n=0, a=True, b=False, program="A"):
    return {"program": program, "input": n, "A": a, "B": b}


def test_comparison_accepts_other_inputs_and_checks_the_program_and_distinct_typed_outputs():
    q = QuestionInput(**compare_question())
    policy = question_type(q.kind)
    for answer in (receipt(), receipt(3, 1, True), receipt(-2, [0], [False]), receipt(5, "", None)):
        assert policy.complete(q, answer, None)
        assert grade_answer(answer, q.answer, q.kind)
    for answer in (receipt(3, False, False), receipt(program="B"), receipt(0, 1, 0)):
        assert not grade_answer(answer, q.answer, q.kind)
    for n in (-4, 6, True, 0.0, "2", None):
        assert not policy.complete(q, receipt(n), None)
    for value in (1.5, 2**53, [0] * 101, "y" * 1001, [[1]], {"value": True}):
        assert not policy.complete(q, receipt(2, value), None)


@pytest.mark.parametrize(("kind", "good", "bad"), [
    ("integer_list", [[], [1, -2], [0] * 20], [[True], [0] * 21, [1.2], "[]", [10001]]),
    ("integer_pair", [[0, 0], [1, -2]], [[], [0], [0, 1, 2], [True, 1]]),
    ("string", ["", "零", "a" * 100], [0, ["a"], "a" * 101, "\x00"]),
])
def test_comparison_input_types(kind, good, bad):
    raw = compare_question()
    raw["structure"]["input"] = {"type": kind}
    raw["answer"]["example"]["input"] = good[0]
    raw["structure"]["programs"] = {"A": "def solve(x):\n    return not any(x)", "B": "def solve(x):\n    return False"}
    q = QuestionInput(**raw)
    complete = question_type(q.kind).complete
    assert all(complete(q, receipt(n), None) for n in good)
    assert not any(complete(q, receipt(n), None) for n in bad)


@pytest.mark.parametrize("program", [
    "x >= 0", "def solve(x):\n    return x >= 0 and x % 2 == 0", "def solve(x):\n    return input()",
    "def solve(x):\n    import os\n    return x", "def solve(x):\n    return x.real", "def solve(x):\n    return other",
])
def test_comparison_rejects_unsupported_and_identical_programs(program):
    raw = compare_question()
    raw["structure"]["programs"]["B"] = program
    with pytest.raises(ValidationError):
        QuestionInput(**raw)


def test_comparison_requires_teacher_example_and_forbids_private_fields_in_public_input():
    raw = compare_question()
    for example in ({"input": 0}, {"input": 0, "A": 1, "B": 1}, {"input": 6, "A": 1, "B": 0}):
        with pytest.raises(ValidationError):
            QuestionInput(**{**raw, "answer": {"program": "A", "example": example}})
    for patch in ({"min": -10001}, {"max": 10001}, {"max": False}, {"reference": "x"}):
        with pytest.raises(ValidationError):
            QuestionInput(**{**raw, "structure": {**raw["structure"], "input": {"type": "integer", **patch}}})
    with pytest.raises(ValidationError):
        QuestionInput(**{**raw, "source": {"usage": "assessment"}})


def test_browser_comparison_only_records_complete_consistent_attempts(client, db, teacher, student, classroom):
    from app.integration_models import SubmissionPayload

    body = open_question(client, db, teacher, student, classroom, compare_question())

    def submit(answer):
        return client.post("/api/submissions", headers=student["headers"], json={**body, "answer": answer})

    for invalid in ({"program": "A", "input": 0}, receipt(a=1), receipt(a=False, b=True), {**receipt(), "correct": True}):
        assert submit(invalid).status_code == 422
    resp = submit(receipt())
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == "accepted"
    assert "输入 0" in resp.json()["feedback"]["correct_answer"]
    assert db.get(SubmissionPayload, resp.json()["id"]) is None
    assert "example" not in resp.text and "reference" not in resp.text


def test_equal_results_are_a_formal_incorrect_attempt(client, db, teacher, student, classroom):
    body = open_question(client, db, teacher, student, classroom, compare_question())
    response = client.post("/api/submissions", headers=student["headers"], json={**body, "answer": receipt(2, True, True)})
    assert response.status_code == 201 and response.json()["status"] == "wrong_answer"
    assert response.json()["round_settled"]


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
    assert not is_near_duplicate_question(reference, fingerprint({**data, "input": {**data["input"], "min": -99}}, "code_compare"))
    assert "private" not in format_avoid_entry({"stem": "已出的题", "kind": "fill", "answer": ["private"]})


@pytest.mark.parametrize("parts", [
    ["a = 1", "a += 2", "print(a)"],
    ["a = 1", "b = 1", "print(a + b)"],
    ["a = 2", "a += 0", "print(a)"],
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

def test_four_of_five_reaches_three_stars_only_once_and_replay_keeps_the_best(
    client, db, classroom, teacher, student,
):
    from sqlalchemy import select

    from app.market.models import CurrencyLedger
    from app.models import PracticeRound, TaskStarBest

    course = classroom["course_id"]
    activity = "ch1-practice"
    ctx = {"classroom_id": classroom["id"]}
    auth = student["headers"]
    definitions = [
        order_question(), compare_question(),
        {"id": "bool-first", "kind": "boolean", "answer": True},
        {"id": "bool-second", "kind": "boolean", "answer": True},
        {"id": "bool-third", "kind": "boolean", "answer": True},
    ]
    ids = []
    for definition in definitions:
        payload = {
            "chapter_ids": [179], "status": "ready", "title": definition["id"], "prompt": "端到端验收", **definition,
        }
        created = client.post(f"/api/teacher/courses/{course}/questions", json=payload, headers=teacher["headers"])
        assert created.status_code == 201, created.text
        ids.append(created.json()["id"])
    set_activity_questions(db, activity, ids)
    db.commit()

    def play(number, last):
        opened = open_standard(client, auth, ctx["classroom_id"])
        for index, (qid, answer) in enumerate(zip(ids, [{"order": ["r", "p", "q"]}, receipt(), True, True, last], strict=True)):
            body = {**ctx, "activity_id": activity, "question_id": qid, "answer": answer, **position(opened, qid),
                    "idempotency_key": f"code-practice-{number}-{index}"}
            response = client.post("/api/submissions", headers=auth, json=body)
            assert response.status_code == 201, response.text
            assert response.json()["round_settled"] == (index == 4)
        assert response.json()["stars_earned"] == response.json()["best_stars"] == 3
        assert client.post("/api/submissions", headers=auth, json=body).status_code == 409
        return db.get(PracticeRound, body["round_id"])

    first = play(1, False)
    assert (first.correct_count, first.total_count, first.stars_earned) == (4, 5, 3)
    key = (student["id"], classroom["id"], 179, activity)
    assert db.get(TaskStarBest, key).best_accuracy == 80
    assert client.get(f"/api/activities/{activity}", params=ctx, headers=auth).json()["best_stars"] == 3
    second = play(2, True)
    assert second.id != first.id and second.correct_count == 5
    assert db.get(TaskStarBest, key).best_accuracy == 100
    rewards = list(db.scalars(select(CurrencyLedger.source_key).where(
        CurrencyLedger.user_id == student["id"], CurrencyLedger.classroom_id == classroom["id"],
        CurrencyLedger.source_type == "star_gain", CurrencyLedger.source_key.like(f"star:179:{activity}:%"))))
    assert sorted(rewards) == [f"star:179:{activity}:{level}" for level in (1, 2, 3)]

@pytest.mark.parametrize(("factory", "answer", "status"), [
    (order_question, {"order": ["p", "r", "q"]}, "accepted"),
    (compare_question, receipt(program="B"), "wrong_answer"),
])
def test_arena_filters_code_practice_and_restores_only_the_learners_attempt(
    client, db, classroom, teacher, student, factory, answer, status,
):
    from sqlalchemy import select

    from app.models import TaskStarBest

    bank = f"/api/teacher/courses/{classroom['course_id']}/questions"
    definition = factory()
    saved = client.post(bank, headers=teacher["headers"], json=definition)
    assert saved.status_code == 201, saved.text
    qid = saved.json()["id"]
    change = client.post(f"{bank}/batch-usage", headers=teacher["headers"], json={
        "question_ids": [qid], "usage": "assessment",
    })
    assert change.status_code == 200, change.text
    assert not change.json()["updated"] and change.json()["errors"][0]["id"] == qid
    auth = student["headers"]
    ctx = {"classroom_id": classroom["id"]}
    url = "/api/training-arena/sessions"
    opened = client.post(url, headers=auth, json={**ctx, "kinds": [definition["kind"]]})
    assert opened.status_code == 200, opened.text
    assert [q["id"] for q in opened.json()["questions"]] == [qid]
    assert opened.json()["questions"][0]["structure"] == definition["structure"]
    row = opened.json()["session"]
    assert "submitted_answer" not in row["items"][0]
    assert not row["grants_stars"]
    submit = f"{url}/{row['id']}/submit"
    body = {**ctx, "round_item_id": row["items"][0]["id"], "idempotency_key": "arena-code-attempt", "answer": answer}
    assert client.post(submit, headers=auth, json={**body, "answer": {}}).status_code == 422
    result = client.post(submit, headers=auth, json=body)
    assert result.status_code == 200, result.text
    assert result.json()["status"] == status and not result.json()["grants_stars"]
    assert client.post(submit, headers=auth, json=body).status_code == 409
    restored = client.get("/api/training-arena/options", headers=auth, params=ctx)
    slot = restored.json()["active_session"]["items"][0]
    assert slot["submitted_answer"] == answer
    assert slot["feedback"]["correct_answer"]
    assert not db.scalar(select(TaskStarBest))
    for response in (opened, result, restored):
        assert all(private not in response.text for private in ('"orders"', '"witnesses"', '"reference"'))

def test_knowledge_quotas_consolidation_and_recovery_share_code_practice_grading(client, teacher, student, classroom):
    course = f"/api/teacher/courses/{classroom['course_id']}"
    staff, learner = teacher["headers"], student["headers"]
    ctx = {"classroom_id": classroom["id"]}
    point = client.post(f"{course}/knowledge-points", headers=staff, json={"chapter_id": 179, "title": "代码阅读"}).json()["id"]
    product = order_question()
    product["structure"]["blocks"][0]["code"] = "print(a * b)"
    product.update(id="product", title="求积", prompt="输出 a 和 b 的积")
    nonnegative = compare_question()
    nonnegative.update(id="nonnegative", title="判断非负", prompt="若整数 x 非负返回 True，否则返回 False")
    nonnegative["structure"]["programs"] = {"A": "def solve(x):\n    return x >= 0", "B": "def solve(x):\n    return x > 0"}
    for definition in (order_question(), product, compare_question(), nonnegative):
        response = client.post(f"{course}/questions", headers=staff, json={**definition, "knowledge_point_ids": [point]})
        assert response.status_code == 201, response.text
    goal = {"knowledge_point_id": point, "total": 2, "by_kind": {"code_order": 1, "code_compare": 1}}
    published = client.post(f"{course}/activities", headers=staff, json={
        "id": "code-knowledge", "chapter_id": 179, "title": "代码理解", "kind": "practice", "practice_kind": "objective",
        "practice_rules": {"goals": [goal]},
    })
    assert published.status_code == 201, published.text
    aid = published.json()["id"]
    url = f"/api/activities/{aid}"

    def start(mode):
        opened = client.post(f"{url}/rounds", headers=learner, json={**ctx, "mode": mode})
        assert opened.status_code == 200, opened.text
        assert all(field not in opened.text for field in ('"reference"', '"orders"', '"witnesses"'))
        data = opened.json()
        return data["round"], {q["id"]: q["kind"] for q in data["questions"]}

    def submit(row, slot, kind, *, wrong=False):
        answer = {"order": ["r", "q", "p"] if wrong else ["p", "r", "q"]} if kind == "code_order" else receipt()
        result = client.post("/api/submissions", headers=learner, json={
            **ctx, "activity_id": aid, "round_id": row["id"], "round_item_id": slot["id"],
            "question_id": slot["question_id"], "answer": answer, "idempotency_key": f"code-scope-{slot['id']}",
        })
        assert result.status_code == 201, result.text
        assert result.json()["status"] == ("wrong_answer" if wrong else "accepted")
        return result.json()

    standard, kinds = start("standard")
    assert sorted(kinds.values()) == ["code_compare", "code_order"]
    slots = {kinds[item["question_id"]]: item for item in standard["items"]}
    submit(standard, slots["code_compare"], "code_compare")
    wrong = submit(standard, slots["code_order"], "code_order", wrong=True)
    extra = wrong["appended_item"]
    assert not wrong["round_settled"] and extra["depth"] == 1
    assert extra["question_id"] not in kinds and extra["parent_item_id"] == slots["code_order"]["id"]
    settled = submit(standard, extra, wrong["appended_question"]["kind"])
    assert settled["round_settled"] and settled["stars_earned"] == 2
    detail = client.get(url, headers=learner, params=ctx).json()
    assert detail["can_weak_recovery"] and detail["repairable_count"] == 1
    assert detail["latest_round"]["total_count"] == 3
    recovery, new_kinds = start("weak_recovery")
    assert len(new_kinds) == 1 and not set(new_kinds).intersection({*kinds, extra["question_id"]})
    repaired = submit(recovery, recovery["items"][0], next(iter(new_kinds.values())))
    assert repaired["base_effective_correct"] == repaired["base_total_count"] == 3
    assert repaired["stars_earned"] == repaired["best_stars"] == 3
    assert client.post(f"{url}/rounds", headers=learner, json={**ctx, "mode": "weak_recovery"}).status_code == 409

def test_order_example_displays_only_authored_statements():
    from types import SimpleNamespace

    from app.code_order import order_example

    question = SimpleNamespace(structure={
        "version": 2, "layout": "body", "parameter": "nums", "setup": "result = []",
        "blocks": [{"id": "b", "code": "result.sort()"}, {"id": "a", "code": "for n in nums:\n    result.append(n)"}],
    })
    answer = {"reference_order": ["a", "b"]}
    assert order_example(question, answer) == "result = []\nfor n in nums:\n    result.append(n)\nresult.sort()"
    question.structure["setup"] = ""
    assert order_example(question, answer).startswith("for n in nums:")
    del question.structure["setup"]
    assert order_example(question, answer).startswith("def solve(nums):\n    for n in nums:")
