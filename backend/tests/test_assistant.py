import json
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker
from app import assistant
from app.integration_models import AssistantCall, AssistantModelSettings, AssistantSession
from app.models import Activity, Material
from datetime import UTC


def create_session(client, student, classroom, activity=None):
    target = {"activity_id": activity} if activity else {"material_id": 186}
    return client.post("/api/assistant/sessions", json={"classroom_id": classroom["id"], **target}, headers=student["headers"])


def test_world_reading_and_npc_do_not_call_models(client, student, classroom):
    before = client.get("/api/assistant/status", headers=student["headers"]).json()["model_calls"]
    assert client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).status_code == 200
    assert client.get(f"/api/materials/186?classroom_id={classroom['id']}", headers=student["headers"]).status_code == 200
    after = client.get("/api/assistant/status", headers=student["headers"]).json()["model_calls"]
    assert before == after == 0


def test_no_credentials_is_503_not_fake_success(client, student, classroom, monkeypatch):
    monkeypatch.delenv("REBORN_AI_API_KEY", raising=False)
    monkeypatch.delenv("REBORN_AI_MODEL", raising=False)
    sid = create_session(client, student, classroom).json()["id"]
    response = client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "解释计算思维"}, headers=student["headers"])
    assert response.status_code == 503
    assert not client.get("/api/assistant/status", headers=student["headers"]).json()["available"]


def test_sessions_enforce_user_activity_and_assessment_policy(client, db, student, teacher, classroom):
    sid = create_session(client, student, classroom).json()["id"]
    assert client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "read"}, headers=teacher["headers"]).status_code == 404
    db.add(AssistantModelSettings(id=1, configuration={"enabled": False}))
    db.commit()
    assert client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "read"}, headers=student["headers"]).status_code == 403
    assert create_session(client, student, classroom).status_code == 403


def test_retrieval_only_returns_real_scoped_pages():
    page = {"material_id": 186, "page_no": 42, "page_id": 10723, "title": "计算思维", "excerpt": "计算思维的本质是抽象和自动化"}
    retrieval = assistant.LocalTextRetrieval([page])
    assert retrieval.search("计算思维")[0]["page_id"] == 10723
    assert "error" in retrieval.excerpt(999, 42)
    assert "error" in retrieval.excerpt(186, 999)


def test_sse_records_current_material_session_and_daily_budget(client, db, student, classroom, admin_account, tmp_path, monkeypatch):
    from langchain_core.messages import AIMessageChunk

    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only-credential")
    monkeypatch.setenv("REBORN_AI_MODEL", "explicit-test-provider")
    monkeypatch.setenv("REBORN_AI_USER_DAILY_REQUESTS", "1")
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))

    class ExplicitFakeAgent:
        async def astream(self, request, **kwargs):
            assert "system_prompt" not in request
            yield (
                AIMessageChunk(
                    content="想想如何建立模型。", id="call-1", usage_metadata={"input_tokens": 20, "output_tokens": 8, "total_tokens": 28}
                ),
                {"langgraph_node": "model"},
            )

    def factory(context, references, stats):
        assert "hidden_cases" not in json.dumps(context)
        return ExplicitFakeAgent()

    monkeypatch.setattr(assistant.AgentFactory, "create", factory)
    sid = create_session(client, student, classroom).json()["id"]
    response = client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "解释此页", "page_no": 42}, headers=student["headers"])
    assert response.status_code == 200
    assert "event: token" in response.text and "event: references" in response.text and "event: done" in response.text
    assert '"page_id": 10723' in response.text
    db.expire_all()
    log = db.scalar(select(AssistantCall))
    assert log.status == "complete" and log.tokens == 28 and log.model_calls == 1
    assert (log.reported_tokens, log.input_tokens, log.output_tokens, log.measured_calls) == (28, 20, 8, 1)
    assert log.trace["message"] == "解释此页"
    session = db.get(AssistantSession, sid)
    assert session.user_id == student["id"] and session.classroom_id == classroom["id"] and session.material_id == 186
    messages = f"/api/assistant/sessions/{sid}/messages"
    assert client.post(messages, json={"message": "再问一次"}, headers=student["headers"]).status_code == 429

    model_path = "/api/teacher/assistant/model"
    headers = admin_account["headers"]
    configured = client.get(model_path, headers=headers).json()
    assert configured["user_daily_requests"] == 1
    settings = {"expected_revision": configured["revision"], "base_url": configured["base_url"], "model": configured["model"]}
    saved = client.put(model_path, json={**settings, "user_daily_requests": 2}, headers=headers)
    assert saved.status_code == 200 and saved.json()["user_daily_requests"] == 2
    assert client.post(messages, json={"message": "再问一次"}, headers=student["headers"]).status_code == 200
    assert client.post(messages, json={"message": "第三次提问"}, headers=student["headers"]).status_code == 429
    saved = client.put(model_path, json={**settings, "expected_revision": saved.json()["revision"], "user_daily_requests": 0}, headers=headers)
    assert saved.status_code == 200 and saved.json()["user_daily_requests"] == 0
    assert client.post(messages, json={"message": "关闭后提问"}, headers=student["headers"]).status_code == 429


def test_foreign_page_and_client_privilege_fields_rejected(client, student, classroom, monkeypatch):
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    sid = create_session(client, student, classroom).json()["id"]
    assert (
        client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "read", "page_no": 99999}, headers=student["headers"]).status_code
        == 422
    )
    assert (
        client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "read", "teacher": True}, headers=student["headers"]).status_code
        == 422
    )


def test_real_agent_factory_compiles_without_model_request(monkeypatch):
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-not-real")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-not-real")
    base = {
        "pages": [],
        "activity": {"id": "test", "questions": []},
        "role": {"name": "教务", "tone": "清晰"},
        "current_page": None,
        "progress": [],
        "submissions": [],
        "student_code": None,
    }
    assert "model" in assistant.AgentFactory.create(base, {}, {"model_calls": 0}).get_graph().nodes
    budgeted = {
        **base,
        "role": {"name": "老师", "tone": "清晰", "instructions": "分层提示"},
        "limits": {"tool_calls": 0, "model_calls": 1, "output_tokens": 64, "request_tokens": 2000, "timeout_seconds": 5},
    }
    assert "model" in assistant.AgentFactory.create(budgeted, {}, {"model_calls": 0}).get_graph().nodes


def test_runtime_roles_and_platform_budget(db):
    from app.course_assistant import activity_npc, default_npc, ensure_enabled, runtime_policy

    assert default_npc(db, 1).key == "librarian"
    for category, key in [("objective", "professor"), ("programming", "coach")]:
        assert activity_npc(db, 1, SimpleNamespace(kind="practice", content={"practice_kind": category})).key == key
    assert activity_npc(db, 2, SimpleNamespace(kind="assessment")).key == "mayor"
    ensure_enabled(db, 1)
    db.add(AssistantModelSettings(id=1, configuration={"enabled": False, "model_calls": 3}))
    db.flush()
    for room in (1, 2):
        with pytest.raises(HTTPException, match="平台暂未开放答疑"):
            ensure_enabled(db, room)
        assert runtime_policy(db, room)[1]["model_calls"] == 3


def test_material_session_authorization_and_revocation(client, db, student, teacher, classroom):
    def create_library(**fields):
        return client.post("/api/assistant/sessions", headers=student["headers"],
                           json={"classroom_id": classroom["id"], "material_id": 186, **fields})

    material = db.get(Material, 186)
    material.content = {**material.content, "library_available": True, "source": {"kind": "course_media_pack", "course_id": 43}}
    db.commit()
    activity_count = db.scalar(select(func.count()).select_from(Activity))
    assert create_library(activity_id="ch1-lesson").status_code == 422
    assert create_library(material_id=999999).status_code == 404
    response = create_library()
    assert response.status_code == 201
    sid = response.json()["id"]
    row = db.get(AssistantSession, sid)
    assert row.activity_id is None and row.material_id == 186
    assert db.scalar(select(func.count()).select_from(Activity)) == activity_count
    assert client.get(f"/api/assistant/sessions/{sid}", headers=teacher["headers"]).status_code == 404
    assert client.get("/api/assistant/status", headers=student["headers"]).json()["model_calls"] == 0
    client.put(f"/api/teacher/classrooms/{classroom['id']}/releases/179", headers=teacher["headers"], json={"status": "paused"})
    assert client.get(f"/api/assistant/sessions/{sid}", headers=student["headers"]).status_code == 403
    assert create_library().status_code == 403
    assert client.post(f"/api/assistant/sessions/{sid}/messages", headers=student["headers"], json={"message": "解释此页"}).status_code == 403


def test_library_context_and_stream_contract(client, db, student, classroom, monkeypatch):
    from langchain_core.messages import AIMessageChunk

    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only-no-network")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))

    class TestAgent:
        async def astream(self, request, **kwargs):
            yield AIMessageChunk(content="测试响应", id="library-test", usage_metadata={"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}), {"langgraph_node": "model"}

    def factory(context, references, stats):
        assert context["role"]["name"] == "图书管理员"
        assert context["activity"]["id"] is None
        assert context["activity"]["questions"] == [] and context["submission"] is None
        assert all(p["material_id"] == 186 for p in context["pages"])
        assert "hidden_cases" not in json.dumps(context)
        return TestAgent()

    monkeypatch.setattr(assistant.AgentFactory, "create", factory)
    sid = create_session(client, student, classroom).json()["id"]
    bad = client.post(f"/api/assistant/sessions/{sid}/messages", headers=student["headers"], json={"message": "解释", "page_no": 99999})
    assert bad.status_code == 422
    result = client.post(f"/api/assistant/sessions/{sid}/messages", headers=student["headers"], json={"message": "解释", "page_no": 42})
    assert result.status_code == 200 and "event: done" in result.text
    db.expire_all()
    assert db.scalar(select(AssistantCall)).model_calls == 1


def test_real_agent_runtime_tools_scope_and_pre_call_budget(monkeypatch):
    import asyncio
    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult
    import langchain_openai

    class ExplicitTestModel(BaseChatModel):
        calls: int = 0

        @property
        def _llm_type(self):
            return "test-only-no-network"

        def bind_tools(self, tools, **kwargs):
            assert len(tools) == 4
            assert {t.name for t in tools} == {
                "list_material_pages",
                "search_material_pages",
                "read_material_page",
                "get_reading_progress",
            }
            return self

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            self.calls += 1
            if self.calls == 1:
                response = AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "id": "forbidden-resource",
                            "name": "read_material_page",
                            "args": {"page_no": 999},
                            "type": "tool_call",
                        }
                    ],
                )
            else:
                feedback = next(x.content for x in messages if isinstance(x, ToolMessage))
                assert "error" in feedback
                response = AIMessage(content="没有获准的材料，无法确认。")
            return ChatResult(generations=[ChatGeneration(message=response)])

    model = ExplicitTestModel()
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    context = {
        "pages": [],
        "activity": {"id": "test", "questions": []},
        "role": {"name": "教务", "tone": "清晰"},
        "current_page": None,
        "progress": [],
        "submissions": [],
        "student_code": None,
    }
    references, stats = {}, {"model_calls": 0}
    agent = assistant.AgentFactory.create(context, references, stats)
    result = asyncio.run(agent.ainvoke({"messages": [{"role": "user", "content": "尝试读取其他资料"}]}))
    assert stats["model_calls"] == model.calls == 2
    assert references == {}
    assert "无法确认" in result["messages"][-1].content
    monkeypatch.setenv("REBORN_AI_REQUEST_TOKEN_RESERVATION", "1")
    model.calls = 0
    tiny = assistant.AgentFactory.create(context, {}, {"model_calls": 0})
    import pytest

    with pytest.raises(RuntimeError, match="预算"):
        asyncio.run(tiny.ainvoke({"messages": [{"role": "user", "content": "hi"}]}))
    assert model.calls == 0


def test_stream_timeout_is_persisted_without_automatic_retry(client, db, student, classroom, monkeypatch):
    import asyncio

    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setenv("REBORN_AI_TIMEOUT_SECONDS", "1")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))

    class ExplicitStalledTestAgent:
        async def astream(self, *args, **kwargs):
            await asyncio.sleep(30)
            yield None

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: ExplicitStalledTestAgent())
    sid = create_session(client, student, classroom).json()["id"]
    response = client.post(f"/api/assistant/sessions/{sid}/messages", json={"message": "wait"}, headers=student["headers"])
    assert "event: error" in response.text
    db.expire_all()
    log = db.scalar(select(AssistantCall))
    assert log.status == "timeout"
    history = client.get(f"/api/assistant/sessions/{sid}", headers=student["headers"]).json()["messages"]
    assert len(history) == 2 and history[0]["role"] == "user" and history[1]["status"] == "timeout"


def test_cancel_request_enforces_owner_and_cancels_active_task(client, db, student, teacher, classroom):
    import asyncio
    from app.models import User

    sid = create_session(client, student, classroom).json()["id"]
    row = AssistantCall(user_id=student["id"], classroom_id=classroom["id"], session_id=sid)
    db.add(row)
    db.commit()
    assert client.post(f"/api/assistant/requests/{row.id}/cancel", headers=teacher["headers"]).status_code == 404

    async def scenario():
        task = asyncio.create_task(asyncio.sleep(30))
        assistant._active_tasks[row.id] = task
        result = await asyncio.to_thread(assistant.cancel, row.id, db.get(User, student["id"]), db)
        assert result["ok"] is True
        try:
            with pytest.raises(asyncio.CancelledError):
                await task
        finally:
            assistant._active_tasks.pop(row.id, None)

    asyncio.run(scenario(), debug=True)


def test_stale_assistant_call_after_database_outage_does_not_lock_session_forever(client, db, student, classroom):
    from datetime import datetime, timedelta
    from app.models import User

    sid = create_session(client, student, classroom).json()["id"]
    session = db.get(AssistantSession, sid)
    interrupted = AssistantCall(
        user_id=student["id"],
        classroom_id=classroom["id"],
        session_id=sid,
        status="running",
        created_at=datetime.now(UTC) - timedelta(minutes=3),
    )
    db.add(interrupted)
    db.commit()
    fresh = assistant.reserve_call(db, db.get(User, student["id"]), session)
    db.expire_all()
    assert db.get(AssistantCall, interrupted.id).status == "interrupted"
    assert fresh.id != interrupted.id and fresh.status == "running"


def test_existing_session_reads_current_material_configuration(client, db, student, classroom):
    from app.models import User

    sid = create_session(client, student, classroom).json()["id"]
    current = db.get(Material, 186)
    current.title = "更新后的资料"
    current.content = {"pages": [{"id": 1, "page_no": 1, "title": "当前页", "text": "当前教学内容"}]}
    db.commit()
    session, activity = assistant.authorized_session(db, db.get(User, student["id"]), sid)
    context = assistant.build_context(db, db.get(User, student["id"]), session, activity,
                                      assistant.MessageInput(message="解释当前页", page_no=1))
    assert session.material_id == current.id
    assert context["current_page"]["material_id"] == current.id
    assert context["current_page"]["excerpt"] == "当前教学内容"
    assert "version" not in context["current_page"] and "version" not in context["activity"]


def test_optional_reasoning_effort_uses_chat_completions_without_network(monkeypatch):
    import httpx
    from langchain_openai import ChatOpenAI
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only-not-a-real-key")
    monkeypatch.setenv("REBORN_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_AI_BASE_URL", "https://api.deepseek.com")
    monkeypatch.delenv("REBORN_AI_REASONING_EFFORT", raising=False)
    assert "reasoning_effort" not in assistant.ai_config()
    monkeypatch.setenv("REBORN_AI_REASONING_EFFORT", "none")
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"id": "test", "model": "deepseek-flash", "choices": [
            {"index": 0, "message": {"role": "assistant", "content": "测试"}, "finish_reason": "stop"}
        ]})

    model = ChatOpenAI(**assistant.ai_config(512), max_retries=0,
                       http_client=httpx.Client(transport=httpx.MockTransport(respond)))
    payload = model._get_request_payload("测试配置，不发起网络请求")
    assert payload["model"] == "deepseek-flash"
    assert payload["reasoning_effort"] == "none"
    assert model._use_responses_api(payload) is False
    model.invoke("本地传输测试")
    assert requests[0]["max_tokens"] == 512
    assert "max_completion_tokens" not in requests[0]
    assert requests[0]["reasoning_effort"] == "none"
    monkeypatch.setenv("REBORN_AI_BASE_URL", "https://api.openai.com/v1")
    assert assistant.ai_config(512)["max_tokens"] == 512
