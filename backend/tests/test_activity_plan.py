from types import SimpleNamespace
from typing import Any

from test_course_studio_activity_assembly import _assert_no_secret_leak, _seed_question, _setup_workspace
from test_curriculum import another_teacher

from app.course_studio import adapter, exercise_service
from app.course_studio.activity_plan import _CODES, _evidence, _materials, _validate_plan
from app.course_studio.contracts import ActivityPlanRequest


def test_planning_uses_the_routed_models_token_parameter_and_original_budget(monkeypatch):
    import httpx
    import pytest
    from app.course_studio.engine.llm import LLMClient, ModelRejected

    events = []
    bodies = []
    observer = SimpleNamespace(before=lambda *args: events.append(args), after=lambda *args: events.append(args))
    config = dict(base_url="https://example.invalid", api_key="test", model="deepseek-flash",
                  routes={"plan": dict(base_url="https://api.openai.com/v1", model="gpt-6.3-astra",
                                       provider_id="second", api_key="test", effort="low")})
    llm = LLMClient(config, on_request=observer)
    async def respond(self, body, headers):
        bodies.append(body)
        if len(bodies) == 3:
            return httpx.Response(400, json={"error": {"message": "private request details"}})
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})

    monkeypatch.setattr(LLMClient, "_metered_post", respond)
    for task in ("plan", "basic"):
        llm.chat_json([{"role":"user","content":"JSON"}], task=task, temperature=0.35, max_tokens=6000)
    assert events[0] == ("gpt-6.3-astra", 6000, 4) and events[1][0] == 200
    assert bodies[0]["max_completion_tokens"] == 6000 and bodies[0]["reasoning_effort"] == "low"
    assert "temperature" not in bodies[0] and "max_tokens" not in bodies[0]
    assert bodies[1]["max_tokens"] == 6000 and bodies[1]["temperature"] == 0.35
    with pytest.raises(ModelRejected, match="HTTP 400") as error:
        llm.chat_json([], task="plan")
    assert "private" not in str(error.value) and len(events) == 6


def test_truncated_plan_retries_once_within_the_metered_budget(monkeypatch):
    import httpx
    import pytest
    from app.course_studio.engine.llm import LLMClient, ModelTruncated

    bodies, events = [], []
    observer = SimpleNamespace(before=lambda *args: events.append(args), after=lambda *args: events.append(args))
    config = dict(base_url="https://example.invalid", api_key="test", model="test", max_tokens=8700,
                  routes={"plan": dict(base_url="https://api.deepseek.com", model="deepseek-flash",
                                       provider_id="second", api_key="test", effort="")})
    llm = LLMClient(config, on_request=observer)

    async def respond(self, body, headers):
        bodies.append(body)
        ok = len(bodies) == 2
        return httpx.Response(200, json={
            "usage": {"completion_tokens": 12 if ok else body["max_tokens"]},
            "choices": [{"finish_reason": "stop" if ok else "length",
                         "message": {"content": '{"full":true}' if ok else '{"full":false}'}}],
        })

    monkeypatch.setattr(LLMClient, "_metered_post", respond)
    assert llm.chat_json([], task="plan", max_tokens=6000)[0] == {"full": True}
    assert len(events) == 4 and [x[1] for x in events[::2]] == [6000, 8700]
    assert [x[1]["completion_tokens"] for x in events[1::2]] == [6000, 12]
    assert "reasoning_effort" not in bodies[0] and bodies[1]["reasoning_effort"] == "none"
    assert llm.routes["plan"]["effort"] == ""
    llm.routes["plan"]["base_url"] = "https://example.invalid"
    with pytest.raises(ModelTruncated):
        llm.chat_json([], task="plan", max_tokens=6000)
    assert len(bodies) == 4 and all("reasoning_effort" not in body for body in bodies[2:])
    with pytest.raises(ModelTruncated):
        llm.chat_json([], task="basic", max_tokens=6000)
    assert len(bodies) == 5
    observer.sent = 2
    with pytest.raises(ModelTruncated):
        llm.chat_json([], task="plan", max_tokens=6000)
    assert len(bodies) == 6


def test_managed_generation_budgets_only_add_thinking_room_on_the_matching_route(monkeypatch):
    import httpx
    from app.course_studio.engine.llm import LLMClient

    budgets = []
    observer = SimpleNamespace(before=lambda model, limit, size: budgets.append(limit), after=lambda *args: None)
    config = dict(base_url="https://api.deepseek.com", model="deepseek-flash", api_key="test",
                  max_tokens=10400, task_efforts={"basic": "none", "coding": "low"})
    llm = LLMClient(config, on_request=observer)

    async def respond(self, body, headers):
        assert body["max_tokens"] == budgets[-1]
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})

    monkeypatch.setattr(LLMClient, "_metered_post", respond)
    for task in ("basic", "coding", "revise:coding", "code_compare", "solve", "plan"):
        llm.chat_json([], task=task, max_tokens=4608)
    llm.routes["coding"] = dict(base_url="https://other.invalid", model="deepseek-flash", api_key="k",
                                provider_id="other", effort="high")
    llm.chat_json([], task="coding", max_tokens=4608)
    assert budgets == [4608, 10400, 10400, 8192, 10400, 4608, 4608]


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
        result = _validate_plan(raw, body, set(sections), {}, _CODES, sections, {i: ("列表", ["x=2"]) for i in sections})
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
        return [{"page_no": 4, "text": "课件变量赋值 x=2"}], {}

    monkeypatch.setattr(exercise_service, "collect_chapter_pages", pages)
    monkeypatch.setattr(exercise_service, "chapter_knowledge_catalog",
                        lambda *a, **kw: (None, {ws["kp1"]: [4], ws["kp2"]: [4]}))
    result = client.post(url, headers=headers, json=payload)
    assert result.status_code == 200, result.text
    assert len(requests) == 1 and "课件变量赋值" in requests[0] and "NOT_FOR_MODEL" not in requests[0]
    _assert_no_secret_leak(result.json(), requests[0] + result.text)
    assert result.json()["estimated_seconds"] == 225
    assert [row["reserve"] for row in result.json()["rows"]] == [4, 2]
    assert result.json()["rows"][0]["pool_by_kind"] == {"single_choice": 3, "code_compare": 3}
    assert result.json()["rows"][0]["draw"] == 2
    rows = [dict(id=ws["kp1"], kinds="SC"), dict(id=ws["kp2"], kinds="T")]
    payload["mode"] = "fixed"
    rows[0]["kinds"] = "IIIIII"
    fixed = client.post(url, headers=headers, json=payload).json()
    assert "输入构造" in requests[-1] and "必填 example" in requests[-1]
    assert fixed["trimmed"] == 2
    assert all(row["reserve"] == 0 for row in fixed["rows"])
    payload["category"] = "assessment"
    assert client.post(url, headers=headers, json=payload).status_code == 502
    rows[0]["kinds"] = "P"
    assert client.post(url, headers=headers, json=payload).json()["estimated_seconds"] == 210
    payload["category"] = "programming_practice"
    assert client.post(url, headers=headers, json=payload).status_code == 502
    assert "概念章优先只用单选" not in requests[-1] and "程序设计" in requests[-1]
    rows[1]["kinds"] = "D"
    assert client.post(url, headers=headers, json=payload).json()["estimated_seconds"] == 480
    for bad in [ws["kp_other_ch"], ws["kp1"], True]:
        before = len(requests)
        rows[1]["id"] = bad
        assert client.post(url, headers=headers, json=payload).status_code == 502
        assert len(requests) == before + 2

    first_request = len(requests)
    def correct(messages: Any, **kwargs: Any) -> Any:
        requests.append(str(messages))
        first = len(requests) == first_request + 1
        if not first:
            assert "知识点缺失" in messages[-1]["content"] and "PRIVATE" not in str(messages)
        return {"strategy": "PRIVATE", "rows": [
            dict(id=ws["kp1"], kinds="P"), dict(id=ws["kp_other_ch"] if first else ws["kp2"], kinds="D"),
        ]}, {}

    monkeypatch.setattr(adapter, "build_llm_client", lambda db: SimpleNamespace(chat_json=correct))
    corrected = client.post(url, headers=headers, json=payload)
    assert corrected.status_code == 200 and len(requests) == first_request + 2
    assert [row["knowledge_point_id"] for row in corrected.json()["rows"]] == [ws["kp1"], ws["kp2"]]

    # A wait is safe to retry. A daily budget stop must never start a retry loop.
    from datetime import timedelta

    from app.authoring.limits import BudgetExceeded, Defer
    from app.models import now

    def congested(*args: Any, **kwargs: Any) -> None:
        raise Defer(now() + timedelta(seconds=10))

    def exhausted(*args: Any, **kwargs: Any) -> None:
        raise BudgetExceeded("今日命题额度不足")

    monkeypatch.setattr(adapter, "build_llm_client", lambda db: SimpleNamespace(chat_json=congested))
    waiting = client.post(url, headers=headers, json=payload)
    assert waiting.status_code == 429 and "排队" in waiting.json()["detail"] and int(waiting.headers["Retry-After"]) > 0
    monkeypatch.setattr(adapter, "build_llm_client", lambda db: SimpleNamespace(chat_json=exhausted))
    blocked = client.post(url, headers=headers, json=payload)
    assert blocked.status_code == 429 and "额度" in blocked.json()["detail"] and "Retry-After" not in blocked.headers

def test_pool_plan_and_draw_keep_manual_constraints():
    import pytest
    from app.practice_rounds import draw_pool_round
    from app.practice_rules import PracticeRules

    body = ActivityPlanRequest(chapter_id=60, category="objective_practice", mode="goals", minutes=10)
    raw = {"strategy": "不同题型交替", "rows": [{"id": 1, "draw": 1, "pool": {"S": 1, "C": 2}}]}
    plan = _validate_plan(raw, body, {1}, {}, _CODES, {}, {1: ("表达式", ["x=2"])})
    assert plan.estimated_seconds == 115 and plan.rows[0].reserve == 2
    for invalid in ({"I": -1}, {"P": 2}, {}, {"S": 21}):
        raw["rows"][0]["pool"] = invalid
        with pytest.raises(ValueError):
            _validate_plan(raw, body, {1}, {}, {k: _CODES[k] for k in "SCI"}, {}, {1: ("表达式", ["x=2"])})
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

def test_practical_topics_stay_on_their_own_pages() -> None:
    points = [{"id": i, "title": title} for i, title in enumerate(["算法概念", "eval 函数", "列表", "历史"], 1)]
    pages = [{"page_no": 1, "text": "算法概念与流程"}, {"page_no": 2, "text": "ls = [1, 2]"}]
    evidence = _evidence(points, pages, {1: [1], 2: [2], 3: [2]})
    raw = {"strategy": "分配", "rows": [{"id": i, "kinds": "W", "example": "ls=[1,2]"} for i in evidence]}
    body = ActivityPlanRequest(chapter_id=1, category="assessment", mode="fixed", minutes=20)
    plan = _validate_plan(raw, body, set(evidence), {}, _CODES, {}, evidence)
    assert [r.slots for r in plan.rows] == [["single_choice"], ["single_choice"], ["design"], ["single_choice"]]
    body = body.model_copy(update={"category": "programming_practice"})
    for kinds in ("W", ""):
        raw = {"strategy": "无例题", "rows": [{"id": 1, "kinds": kinds}]}
        plan = _validate_plan(raw, body, {1}, {}, _CODES, {}, evidence)
        assert plan.rows == [] and plan.estimated_seconds == 0 and "客观练习" in plan.strategy


def test_single_kind_pool_keeps_reserve_even_after_trimming() -> None:
    body = ActivityPlanRequest(chapter_id=1, category="objective_practice", mode="goals", minutes=10)
    evidence = {1: ("定义", ["计算思维"])}
    for requested, actual in [(2, 2), (10, 6)]:
        raw = {"strategy": "概念", "rows": [{"id": 1, "draw": requested, "pool": {"I": 1}}]}
        plan = _validate_plan(raw, body, {1}, {}, _CODES, {}, evidence)
        assert plan.rows[0].draw == actual
        assert plan.rows[0].pool_by_kind == {"single_choice": actual * 3}
        assert plan.rows[0].reserve == actual * 2
        assert plan.estimated_seconds == actual * 45

def test_pool_factor_depends_on_each_point_and_follows_actual_draw() -> None:
    body = ActivityPlanRequest(chapter_id=1, category="objective_practice", mode="goals", minutes=20)
    evidence = {i: ("概念", []) for i in (1, 2, 3)}
    raw = {"strategy": "不同的练习需求", "rows": [
        {"id": 1, "factor": 3, "priority": 3, "draw": 1, "pool": {"S": 7, "M": 1}},
        {"id": 2, "factor": 4, "priority": 3, "draw": 2, "pool": {"S": 3, "T": 1}},
        {"id": 3, "factor": 5, "priority": 1, "draw": 1, "pool": {"T": 1}},
    ]}
    plan = _validate_plan(raw, body, set(evidence), {}, _CODES, {}, evidence)
    assert [row.pool_by_kind for row in plan.rows] == [
        {"single_choice": 2, "multiple_choice": 1},
        {"single_choice": 6, "boolean": 2},
        {"boolean": 5},
    ]
    assert [row.reserve for row in plan.rows] == [2, 6, 4]
    raw = {"strategy": "时长有限", "rows": [{"id": 1, "factor": 5, "draw": 4, "pool": {"C": 20}}]}
    plan = _validate_plan(raw, body.model_copy(update={"minutes": 10}), {1}, {}, _CODES, {}, {1: ("循环", ["x=2"])})
    assert plan.estimated_seconds == 600 and plan.rows[0].draw == 4
    raw["rows"].append({"id": 2, "factor": 3, "draw": 1, "pool": {"T": 3}})
    plan = _validate_plan(raw, body.model_copy(update={"minutes": 10}), {1, 2}, {}, _CODES, {},
                          {1: ("循环", ["x=2"]), 2: ("定义", [])})
    assert plan.rows[0].draw == 3 and plan.rows[0].pool_by_kind == {"code_compare": 15}
    assert plan.estimated_seconds == 480 and plan.trimmed == 1


def test_restricted_examples_do_not_force_structured_questions() -> None:
    body = ActivityPlanRequest(chapter_id=1, category="objective_practice", mode="fixed", minutes=20)
    for sample in ("r = 3.14 * x", "print(x)", "x = eval(s)", "m = a ** b", "x = n / 2",
                   "x = s.format(n)", "x = a | b", "x = random.choice(a)", "x = bin(n)"):
        raw = {"strategy": "考查概念", "rows": [{"id": 1, "kinds": "OCI", "example": sample}]}
        plan = _validate_plan(raw, body, {1}, {}, _CODES, {}, {1: ("运算", [sample])})
        assert plan.rows[0].slots == ["single_choice"] * 3, sample
    raw = {"strategy": "整数运算", "rows": [{"id": 1, "kinds": "I", "example": "n // 2"}]}
    assert _validate_plan(raw, body, {1}, {}, _CODES, {}, {1: ("计算", ["n//2"])}).rows[0].slots == ["code_input"]
    coding = body.model_copy(update={"category": "programming_practice"})
    raw = {"strategy": "计算圆面积", "rows": [{"id": 1, "kinds": "W", "example": "a = 3.14*r*r"}]}
    plan = _validate_plan(raw, coding, {1}, {}, _CODES, {}, {1: ("面积", ["a=3.14*r*r"])})
    assert plan.rows[0].slots == ["design"]


def test_verified_operation_can_share_a_page_with_unsupported_io() -> None:
    body = ActivityPlanRequest(chapter_id=1, category="objective_practice", mode="goals", minutes=20)
    page = {1: ("原地排序", ["nums.sort()print(nums)"])}
    for example, expected in (("nums.sort()", {"code_input": 3}), ("other.sort()", {"single_choice": 3}),
                              ("print(nums)", {"single_choice": 3})):
        row = {"id": 1, "draw": 1, "pool": {"I": 3}, "example": example}
        plan = _validate_plan({"strategy": "检查排序", "rows": [row]}, body, {1}, {}, _CODES, {}, page)
        assert plan.rows[0].pool_by_kind == expected
