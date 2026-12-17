from types import SimpleNamespace
from typing import Any

from test_course_studio_activity_assembly import _assert_no_secret_leak, _seed_question, _setup_workspace
from test_curriculum import another_teacher

from app.course_studio import adapter, exercise_service
from app.course_studio.activity_plan import _CODES, _materials, _validate_plan
from app.course_studio.contracts import ActivityPlanRequest


def test_budget_uses_the_whole_chapter_and_prefers_practical_tasks() -> None:
    body = ActivityPlanRequest(chapter_id=60, category="objective_practice", mode="fixed", minutes=10)
    sections = {i: "序列" if i < 7 else "集合" if i < 11 else "字典" for i in range(16)}
    kinds = ["ST", "SFT", "SMF", "SMF", "SCT", "SFO", "ST", "ST",
             "SMF", "SFT", "SFT", "ST", "SMF", "SFT", "SFO", "SCO"]
    for last in ("SCO", "SCI"):
        kinds[-1] = last
        raw = {"strategy": "跨小节配题", "rows": [
            {"id": i, "kinds": ks} for i, ks in enumerate(kinds)
        ]}
        result = _validate_plan(raw, body, set(sections), {}, _CODES, sections)
        selected = [r for r in result.rows if r.slots]
        slots = [slot for row in selected for slot in row.slots]
        assert {sections[r.knowledge_point_id] for r in selected} == set(sections.values())
        assert {"code_order", "code_compare"}.issubset(slots)
        assert ("code_input" in slots) == ("I" in last)
        assert result.estimated_seconds <= 600 and len(slots) + result.trimmed == 44
        assert [r.knowledge_point_id for r in selected] == sorted(r.knowledge_point_id for r in selected)


def test_slides_share_the_context_budget() -> None:
    pages = [{"page_no": i, "text": "短页"} for i in range(1, 104)]
    pages.append({"page_no": 104, "text": "例" * 1000 + "最后一句"})
    assert _materials(pages).endswith("最后一句")
    pages[0]["text"] = "长" * 30000
    assert _materials(pages).endswith("最后一句")
    assert _materials(pages).count("长") < 24000


def test_plan_boundaries_and_budgets(client: Any, db: Any, teacher: Any, monkeypatch: Any) -> None:
    ws = _setup_workspace(client, db, teacher)
    url = ws["base_url"] + "/plan"
    _seed_question(db, instance_id=ws["course_id"], owner_id=teacher["id"], qid="plan1", title="私有题",
                   kind="single_choice", prompt="NOT_FOR_MODEL", chapter_ids=[ws["ch1"]], kp_ids=[ws["kp1"]])
    db.commit()
    payload = dict(category="objective_practice", chapter_id=ws["ch1"], mode="goals", minutes=10)
    headers = teacher["headers"]
    requests = []
    rows = [dict(id=ws["kp1"], draw=2, pool={"S": 2, "C": 2}), dict(id=ws["kp2"], draw=1, pool={"T": 2})]

    def chat(messages: Any, **kwargs: Any) -> Any:
        assert kwargs["task"] == "plan"
        requests.append(str(messages))
        return {"strategy": "读懂赋值和循环", "rows": rows}, {}

    monkeypatch.setattr(adapter, "build_llm_client", lambda db: SimpleNamespace(chat_json=chat))
    assert client.post(url, headers=another_teacher(db)["headers"], json=payload).status_code in (403, 404)
    assert client.post(url, headers=headers, json=payload).status_code == 409
    assert client.post(url, headers=headers, json={**payload, "category": "assessment"}).status_code == 422
    assert not requests

    def pages(db: Any, course: int, chapter: int, *, owner_filter_id: int) -> Any:
        assert (course, chapter, owner_filter_id) == (ws["course_id"], ws["ch1"], teacher["id"])
        return [{"page_no": 4, "text": "课件变量赋值"}], {}

    monkeypatch.setattr(exercise_service, "collect_chapter_pages", pages)
    result = client.post(url, headers=headers, json=payload)
    assert result.status_code == 200, result.text
    assert len(requests) == 1 and "课件变量赋值" in requests[0] and "NOT_FOR_MODEL" not in requests[0]
    _assert_no_secret_leak(result.json(), requests[0] + result.text)
    assert result.json()["estimated_seconds"] == 225
    assert [row["reserve"] for row in result.json()["rows"]] == [2, 1]
    assert result.json()["rows"][0]["pool_by_kind"] == {"single_choice": 2, "code_compare": 2}
    assert result.json()["rows"][0]["draw"] == 2
    rows = [dict(id=ws["kp1"], kinds="SC"), dict(id=ws["kp2"], kinds="T")]
    payload["mode"] = "fixed"
    rows[0]["kinds"] = "IIIIII"
    fixed = client.post(url, headers=headers, json=payload).json()
    assert fixed["trimmed"] == 2
    assert all(row["reserve"] == 0 for row in fixed["rows"])
    payload["category"] = "assessment"
    assert client.post(url, headers=headers, json=payload).status_code == 502
    rows[0]["kinds"] = "P"
    assert client.post(url, headers=headers, json=payload).json()["estimated_seconds"] == 210
    payload["category"] = "programming_practice"
    assert client.post(url, headers=headers, json=payload).status_code == 502
    rows[1]["kinds"] = "D"
    assert client.post(url, headers=headers, json=payload).json()["estimated_seconds"] == 480
    for bad in [ws["kp_other_ch"], ws["kp1"], True]:
        rows[1]["id"] = bad
        assert client.post(url, headers=headers, json=payload).status_code == 502
    assert len(requests) == 9

def test_pool_plan_and_draw_keep_manual_constraints():
    import pytest
    from app.practice_rounds import draw_pool_round
    from app.practice_rules import PracticeRules

    body = ActivityPlanRequest(chapter_id=60, category="objective_practice", mode="goals", minutes=10)
    raw = {"strategy": "不同题型交替", "rows": [{"id": 1, "draw": 1, "pool": {"S": 1, "C": 2}}]}
    plan = _validate_plan(raw, body, {1}, {}, _CODES, {})
    assert plan.estimated_seconds == 115 and plan.rows[0].reserve == 2
    for invalid in ({"I": -1}, {"P": 2}, {}, {"S": 21}):
        raw["rows"][0]["pool"] = invalid
        with pytest.raises(ValueError):
            _validate_plan(raw, body, {1}, {}, {k: _CODES[k] for k in "SCI"}, {})
    rules = PracticeRules.model_validate({"target_seconds": 210, "goals": [
        {"knowledge_point_id": 1, "total": 2, "pool_by_kind": {"single_choice": 2, "code_compare": 1},
         "by_kind": {"single_choice": 1}},
        {"knowledge_point_id": 2, "total": 1, "pool_by_kind": {"boolean": 1}},
    ]}).model_dump()
    pool = {1: {"shared": "single_choice", "s": "single_choice", "c": "code_compare"},
            2: {"shared": "single_choice", "t": "boolean"}}
    seconds = {"shared": 45, "s": 45, "c": 150, "t": 30}
    result = draw_pool_round(rules, pool, seconds, {"shared"}, set())
    assert set(result[1]) == {"s", "c"} and result[2] == ["t"]
    del pool[2]["t"]
    result = draw_pool_round(rules, pool, seconds, set(), set())
    assert result[2] == ["shared"] and set(result[1]) == {"s", "c"}

def test_pool_inventory_shortages_do_not_become_round_minima(client, db, teacher):
    ws = _setup_workspace(client, db, teacher)
    kp = ws["kp1"]
    _seed_question(db, instance_id=ws["course_id"], owner_id=teacher["id"], qid="pool-ready", title="单选",
                   kind="single_choice", prompt="变量如何赋值", chapter_ids=[ws["ch1"]], kp_ids=[kp])
    db.commit()
    goal = {"knowledge_point_id": kp, "total": 1, "pool_by_kind": {"single_choice": 1, "code_input": 2}}
    response = client.post(ws["base_url"] + "/preview", headers=teacher["headers"], json={
        "chapter_id": ws["ch1"], "category": "objective_practice", "mode": "goals", "goals": [goal],
    })
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["goal_rows"][0]["by_kind"] == {}
    assert data["goal_rows"][0]["target_pool_total"] == 3
    assert data["feasible_goals"][0]["total"] == 1
    assert data["ai_point_quotas"][0]["code_input"] == 2
    assert data["total_shortage"] == 2
