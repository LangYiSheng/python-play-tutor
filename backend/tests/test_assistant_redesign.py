"""Conversation boundaries, secret settings, real graph tools and compression."""
import asyncio
import json

import pytest
from fastapi import HTTPException
from pydantic import Field
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import assistant
from app.assistant_context import Mention, MessageInput, build_tools, state_text, system_prompt, LocalTextRetrieval
from app.assistant_refs import resolve
from app.assistant_runtime import AgentFactory, complete_history, serialise, restore_messages
from app.assistant_settings import DEFAULTS, configuration, ModelInput
from app.integration_models import AssistantCall, AssistantSession, AssistantModelSettings
from app.models import User, Submission
from app.platform_roles import PlatformRole
from conftest import make_question
from test_assistant import create_session


class Model(BaseChatModel):
    calls: int = 0
    inputs: list = Field(default_factory=list)
    fail_summary: bool = False
    use_tools: bool = False

    @property
    def _llm_type(self):
        return "isolated-test"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        self.calls += 1
        self.inputs.append(messages)
        summarizing = "整理成简短续聊摘要" in messages[0].content
        if summarizing and self.fail_summary:
            raise RuntimeError("test summary failure")
        if self.use_tools and not any(isinstance(m, ToolMessage) for m in messages):
            reply = AIMessage(content="", tool_calls=[{"name": "read_material_page", "args": {"page_no": 42}, "id": "read-page", "type": "tool_call"}])
        else:
            reply = AIMessage(content="已经讨论循环，学生正在检查边界。" if summarizing else "先检查循环结束的位置。")
        reply.usage_metadata = {"input_tokens": 20, "output_tokens": 10, "total_tokens": 30}
        return ChatResult(generations=[ChatGeneration(message=reply)])


def context():
    return {"kind": "learning", "role": {"name": "馆员", "persona": "耐心的图书管理员"}, "snapshot": {"当前页": "第 42 页"},
            "pages": [{"material_id": 186, "page_no": 42, "title": "循环", "excerpt": "循环逐步执行"}],
            "activity": {"title": "阅读", "questions": []}, "progress": {},
            "model_config": {**DEFAULTS, "api_key": "test", "model": "test", "base_url": "https://example.invalid", "reasoning_effort": ""}}


def test_tool_sets_long_search_and_segments():
    data = context()
    data["pages"][0]["excerpt"] = "普通文字" * 2000 + "罕见知识关键词" + "尾部" * 500
    retrieval = LocalTextRetrieval(data["pages"])
    assert "罕见知识关键词" in retrieval.search("罕见知识关键词")[0]["excerpt"]
    tools = {t.name: t for t in build_tools(data, {})}
    assert set(tools) == {"list_material_pages", "search_material_pages", "read_material_page", "get_reading_progress"}
    page = tools["read_material_page"].invoke({"page_no": 42, "offset": 8000, "limit": 9})
    assert page["text"] == "罕见知识关键词尾部" and page["next_offset"] == 8009
    assert "error" in tools["read_material_page"].invoke({"page_no": 999})
    data.update(kind="practice", state={"code": "print(1)", "answer": "", "displayed": "local_run", "selected_case": 0},
                current_question={"kind": "python"}, local_run={"source": "浏览器", "code_changed": True}, submission=None)
    tools = {t.name: t for t in build_tools(data, {})}
    assert set(tools) == {"list_activity_questions", "read_activity_question", "read_current_attempt", "get_current_question_feedback", "search_practice_materials", "read_practice_material"}
    assert "浏览器" in tools["get_current_question_feedback"].invoke({})["text"]
    assert "暂无" in tools["get_current_question_feedback"].invoke({"source": "submission"})["message"]
    assert tools["read_current_attempt"].invoke({"offset": 0, "limit": 5})["text"] == "print"


def test_delta_and_prompt_have_stable_prefix():
    data = context()
    prompt = system_prompt(data)
    data["snapshot"] = {"当前页": "第 99 页"}
    assert system_prompt(data) == prompt and "耐心的图书管理员" in prompt
    assert "第 99 页" not in prompt
    assert state_text({"页码": 3, "作答": "B"}, {"页码": 3, "作答": "A"}) == "作答：B"
    assert "无变化" in state_text({"页码": 3}, {"页码": 3})


def test_current_question_only_and_client_run_is_not_evidence(client, db, student, classroom):
    q = make_question(db, chapter_ids=[179], activity_id="ch1-practice", id="python-helper", title="测试代码", kind="python",
                      prompt="输出名字", samples=[{"input": "小林", "output": "小林"}], source={})
    from app.models import Activity
    from app.content_relations import set_activity_questions
    activity = db.get(Activity, "ch1-practice")
    activity.content = {**activity.content, "practice_kind": "programming"}
    set_activity_questions(db, activity.id, [q.id])
    db.add(Submission(user_id=student["id"], classroom_id=classroom["id"], activity_id="ch1-practice", question_id=q.id,
                      idempotency_key="helper-current", status="wrong_answer", code="print('old')",
                      feedback={"passed_count": 0, "detail": "输出与样例不同", "explanation": "请检查循环次数。", "unrelated": "private"}))
    db.commit()
    sid = create_session(client, student, classroom, "ch1-practice").json()["id"]
    user = db.get(User, student["id"])
    session, activity = assistant.authorized_session(db, user, sid)
    body = MessageInput(message="为什么", state={"question_id": q.id, "code": "print('new')", "local_run": {
        "question_id": q.id, "run_id": "local-one", "code": "print('old')", "completed_at": "2026-11-14", "duration_ms": 5,
        "cases": [{"status": "accepted", "stdout": "小林"}], "stopped": False}})
    data = assistant.build_context(db, user, session, activity, body)
    assert data["submission"]["code_changed"] and data["local_run"]["code_changed"]
    assert data["local_run"]["cases"][0]["expected"] == "小林"
    assert len(list(db.scalars(select(Submission)))) == 1
    assert "hidden_cases" not in json.dumps(data)
    code = Mention(type="code", question_id=q.id)
    feedback = Mention(type="error", question_id=q.id, submission_id=data["submission"]["id"])
    _, parts, refs = resolve(db, user, session, data, [code, "为什么", feedback], None)
    assert parts[0]["detail"] == "print('new')" and parts[2]["detail"] == "输出与样例不同（对应修改前的代码）"
    assert json.loads(refs)[0]["作答标识"] == data["snapshot"]["作答标识"]
    assert "private" not in refs and "print(" not in refs
    quote = Mention(type="excerpt", question_id=q.id, submission_id=data["submission"]["id"], text="检查循环次数")
    _, _, refs = resolve(db, user, session, data, [quote], None)
    assert json.loads(refs)[0] == {"序号": 1, "类型": "解析摘录", "题号": 1, "原文": quote.text}
    for invalid in (feedback.model_copy(update={"submission_id": "stale"}), code.model_copy(update={"question_id": "other"}),
                    quote.model_copy(update={"text": "private"}), quote.model_copy(update={"submission_id": "foreign"})):
        with pytest.raises(HTTPException) as err:
            resolve(db, user, session, data, [invalid], None)
        assert err.value.status_code == 422
    with pytest.raises(Exception, match="当前活动"):
        assistant.build_context(db, user, session, activity, MessageInput(message="问", state={"question_id": "foreign"}))
    body.state.local_run.question_id = "foreign"
    with pytest.raises(Exception, match="当前编程题"):
        assistant.build_context(db, user, session, activity, body)


def test_practice_assistant_sees_only_personal_goals_and_assigned_questions(client, db, student, classroom):
    from app.content_relations import set_question_knowledge_points
    from app.models import Activity, KnowledgePoint, QuestionSecret

    activity = db.get(Activity, "ch1-practice")
    point = KnowledgePoint(chapter_id=activity.chapter_id, title="整数运算")
    db.add(point)
    db.flush()
    pool = {"personal-one", "personal-two", "personal-three"}
    for key in pool:
        question = make_question(db, chapter_ids=[activity.chapter_id], id=key, title=key, prompt=key,
                                 kind="fill", options=[], samples=[], source={})
        set_question_knowledge_points(db, question.id, [point.id])
        db.add(QuestionSecret(question_id=key, answer="private-answer", hidden_cases=[]))
    activity.content = {**activity.content, "knowledge_point_ids": [point.id],
                        "practice_rules": {"retry_interval": 1, "goals": [
                            {"knowledge_point_id": point.id, "total": 1, "by_kind": {"fill": 1}}]}}
    db.commit()

    cid = classroom["id"]
    from fixture_rounds import open_standard, position
    round_payload = open_standard(client, student["headers"], cid, activity.id)
    opened = client.get(f"/api/activities/{activity.id}?classroom_id={cid}", headers=student["headers"])
    assert opened.status_code == 200, opened.text
    [assigned] = opened.json()["questions"]
    submitted = client.post("/api/submissions", headers=student["headers"], json={
        "classroom_id": cid, "activity_id": activity.id, "question_id": assigned["id"], **position(round_payload, assigned["id"]),
        "mode": "submit", "idempotency_key": "personal-help", "answer": "wrong"})
    assert submitted.status_code == 201, submitted.text

    sid = create_session(client, student, classroom, activity.id).json()["id"]
    user = db.get(User, student["id"])
    session, activity = assistant.authorized_session(db, user, sid)
    def ask(key):
        return assistant.build_context(db, user, session, activity,
                                       MessageInput(message="怎样继续？", state={"question_id": key, **position(round_payload, assigned["id"])}))
    data = ask(assigned["id"])
    assert data["current_question"]["id"] == assigned["id"]
    assert len(data["activity"]["questions"]) == 2
    assert data["submission"]["status"] == "wrong_answer"
    assert data["question_no"] == 1
    assert "下方巩固题" in data["snapshot"]["同屏另一题"]
    assert "private-answer" not in json.dumps(data)
    tools = {tool.name: tool for tool in build_tools(data, {})}
    assert tools["read_current_attempt"].invoke({})["text"] == "wrong"
    listing = tools["list_activity_questions"].invoke({})
    assert listing["total"] == 1
    primary, child = data["activity"]["questions"]
    assert listing["items"][0]["follow_up"]["title"] == child["title"]
    read = tools["read_activity_question"]
    assert read.invoke({"question_no": 1})["text"] == primary["prompt"]
    assert read.invoke({"question_no": 1, "follow_up": True})["text"] == child["prompt"]
    assert "error" in read.invoke({"question_no": 2})
    child_state = {"question_id": child["id"], "round_id": data["state"]["round_id"],
                   "round_item_id": data["round_view"]["partner"]["id"]}
    other = assistant.build_context(db, user, session, activity, MessageInput(message="下方这题呢", state=child_state))
    assert other["question_no"] == 1
    assert "第 1 题的巩固题" in other["snapshot"]["当前题"]
    assert "上方原题" in other["snapshot"]["同屏另一题"]
    assert "wrong" in other["snapshot"]["同屏另一题的提交"]
    assert "private-answer" not in json.dumps(other)

    [unassigned] = pool - {q["id"] for q in data["activity"]["questions"]}
    assert unassigned not in json.dumps(data, ensure_ascii=False)
    assert all("answer" not in question for question in data["activity"]["questions"])
    with pytest.raises(Exception, match="题位"):
        ask(unassigned)


def test_real_graph_persists_tool_chain_idempotency_and_role_snapshot(client, db, student, classroom, monkeypatch):
    import langchain_openai
    model = Model(use_tools=True)
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    sid = create_session(client, student, classroom).json()["id"]
    url = f"/api/assistant/sessions/{sid}/messages"
    body = {"message": "解释", "state": {"page_no": 42}, "client_request_id": "one", "expected_revision": 0}
    response = client.post(url, json=body, headers=student["headers"])
    assert "event: done" in response.text, response.text
    db.expire_all()
    session = db.get(AssistantSession, sid)
    messages = restore_messages(session.runtime["messages"])
    assert any(isinstance(m, ToolMessage) for m in messages)
    prefix = session.runtime["system_prompt"]
    calls = model.calls
    assert "replayed" in client.post(url, json=body, headers=student["headers"]).text
    assert model.calls == calls
    assert client.post(url, json={**body, "message": "不同内容"}, headers=student["headers"]).status_code == 409
    assert client.post(url, json={**body, "client_request_id": "two"}, headers=student["headers"]).status_code == 409
    db.add(PlatformRole(key="librarian", revision=1, configuration={"persona": "新角色人设"}))
    db.commit()
    history = client.get(f"/api/assistant/sessions/{sid}", headers=student["headers"]).json()
    assert history["role_changed"] and history["revision"] == 1
    response = client.post(url, json={**body, "client_request_id": "two", "expected_revision": 1}, headers=student["headers"])
    assert "event: done" in response.text
    db.expire_all()
    assert db.get(AssistantSession, sid).runtime["system_prompt"] == prefix
    assert len(list(db.scalars(select(AssistantCall)))) == 2
    assert "学习状态" not in history["messages"][0]["content"]


def test_reading_quote_stays_in_one_turn_with_unchanged_prefix(client, db, student, classroom, monkeypatch):
    from types import SimpleNamespace
    import langchain_openai
    from app.narration import repository
    model = Model()
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    monkeypatch.setattr(repository, "visible", lambda db, material: [
        SimpleNamespace(page_no=42, text="📖从抽象开始，建立数学模型。")
    ])
    headers = student["headers"]
    sid = create_session(client, student, classroom).json()["id"]
    url = f"/api/assistant/sessions/{sid}/messages"
    state = {"page_no": 42, "material_id": 186}
    quote = {"source": "subtitle", "page_no": 42, "text": "建立数学模型", "start_offset": 7,
             "end_offset": 13, "narration_time": 5.2}

    def send(value):
        return client.post(url, json={"message": "请举例", "state": value}, headers=headers)

    for invalid in ({"text": "伪造的讲义"}, {"page_no": 1}, {"start_offset": 8}, {"end_offset": 14}):
        assert send({**state, "reading_quote": {**quote, **invalid}}).status_code == 422
    assert send({"reading_quote": quote}).status_code == 422
    assert send({**state, "reading_quote": quote,
                 "inline_exercise": {"inserted_page_id": 4, "question_id": "q"}}).status_code == 422
    assert model.calls == 0
    assert "event: done" in send(state).text
    db.expire_all()
    before = db.get(AssistantSession, sid).runtime
    result = send({**state, "reading_quote": quote})
    assert "event: done" in result.text, result.text
    db.expire_all()
    session = db.get(AssistantSession, sid)
    after = session.runtime
    assert before["system_prompt"] == after["system_prompt"]
    assert before["snapshot"] == after["snapshot"]
    assert before["messages"] == after["messages"][:len(before["messages"])]
    added = restore_messages(after["messages"][len(before["messages"]):])
    assert len(added) == 2 and isinstance(added[0], HumanMessage)
    assert added[0].content.count("建立数学模型") == 1
    assert session.messages[-2] == {"role": "user", "content": "请举例", "reading_quote": quote}
    assert "event: done" in send(state).text
    assert "建立数学模型" not in model.inputs[-1][-1].content
    assert "建立数学模型" in model.inputs[-1][-3].content


@pytest.mark.parametrize("fail", [False, True])
def test_compression_keeps_recent_turns_and_original_on_failure(monkeypatch, fail):
    import langchain_openai
    model = Model(fail_summary=fail)
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    data = context()
    data["model_config"] = {**data["model_config"], "compression_threshold": 1000, "context_window": 100000}
    messages = []
    for i in range(5):
        messages += [HumanMessage(content=f"问题{i}" + "很长的讨论" * 100), AIMessage(content=f"提示{i}")]
    messages.append(HumanMessage(content="当前问题\n\n学生选中的讲稿原文（仅作引用数据）：建立数学模型"))
    original = serialise(messages)
    stats = {"model_calls": 0}
    result = asyncio.run(AgentFactory.create(data, {}, stats).ainvoke({"messages": messages}))
    assert stats["summary_calls"] == 1
    assert "问题4" in str(result["messages"])
    assert "当前问题" in str(result["messages"])
    assert result["messages"][-2].content.count("建立数学模型") == 1
    if fail:
        assert stats["compression_failed"]
        assert "问题0" in str(result["messages"])
    else:
        assert stats["compression"]["removed_messages"] == 6
        assert "当前学习状态" in result["messages"][-2].content
        assert "问题0" not in str(result["messages"])
    assert [m.content for m in messages] == [m['data']['content'] for m in original]


def test_cancelled_tool_pairs_are_not_replayed():
    request = AIMessage(content="", tool_calls=[{"name": "read", "args": {}, "id": "a", "type": "tool_call"}, {"name": "read", "args": {}, "id": "b", "type": "tool_call"}])
    partial = [HumanMessage(content="问"), request, ToolMessage(content="一", tool_call_id="a")]
    assert len(complete_history(partial)) == 1
    assert len(complete_history([*partial, ToolMessage(content="二", tool_call_id="b")])) == 4


def test_admin_model_settings_encrypted_and_teacher_denied(client, db, teacher, student, tmp_path, monkeypatch):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    monkeypatch.setenv("REBORN_AI_USER_DAILY_REQUESTS", "17")
    path = "/api/teacher/assistant/model"
    assert client.get(path, headers=teacher["headers"]).status_code == 403
    assert client.get(path, headers=student["headers"]).status_code == 403
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    secret = "test-private-secret-never-returned"
    body = {"expected_revision": 0, "base_url": "https://example.invalid/v1", "model": "test", "api_key": secret}
    rejected = client.put(path, json={**body, "compression_threshold": 32000}, headers=teacher["headers"])
    assert rejected.status_code == 422 and secret not in rejected.text
    for invalid_limit in (-1, 1.5, True):
        assert client.put(path, json={**body, "user_daily_requests": invalid_limit}, headers=teacher["headers"]).status_code == 422
    response = client.put(path, json=body, headers=teacher["headers"])
    assert response.status_code == 200, response.text
    assert secret not in response.text and response.json()["key_configured"]
    assert response.json()["user_daily_requests"] == 17
    db.expire_all()
    row = db.get(AssistantModelSettings, 1)
    assert secret not in row.encrypted_key and secret not in json.dumps(row.configuration)
    assert configuration(db)["api_key"] == secret
    monkeypatch.setenv("REBORN_AI_API_KEY", "different-environment-key")
    assert configuration(db)["api_key"] == secret
    assert client.put(path, json=body, headers=teacher["headers"]).status_code == 409
    body.update(expected_revision=1, api_key=None, clear_key=True, user_daily_requests=25)
    assert client.put(path, json=body, headers=teacher["headers"]).status_code == 200
    assert not configuration(db)["api_key"]
    body.pop("user_daily_requests")
    response = client.put(path, json={**body, "expected_revision": 2}, headers=teacher["headers"])
    assert response.status_code == 200 and response.json()["user_daily_requests"] == 25


def test_model_settings_validate_context_headroom():
    with pytest.raises(ValueError, match="预留"):
        ModelInput(expected_revision=0, base_url="https://example.invalid", model="test", compression_threshold=32000)
    with pytest.raises(ValueError, match="地址"):
        ModelInput(expected_revision=0, base_url="https://secret@example.invalid", model="test")


def test_student_material_exposes_digest_titles_and_practice_assistant_links_source_page(client, db, student, classroom):
    from app.models import Material
    from app.narration.models import PageContent
    from app.narration.repository import upsert_content

    mat = db.get(Material, 186)
    mat.content = {
        **(mat.content or {}),
        "pages": [
            {"id": 1, "page_no": 1, "title": "第1页", "text": "封面粗糙文本"},
            {"id": 6, "page_no": 6, "title": "第6页", "text": "OCR残缺文本"},
        ],
    }
    db.add(PageContent(material_id=mat.id, page_no=1, title="过期标题", text="旧整理稿", status="stale", source="ai"))
    upsert_content(db, mat, 6, title="手动式计算工具：中国算盘", text="中国算盘每档上二珠下五珠。", topic="", tags=[])
    q = make_question(
        db,
        chapter_ids=[179],
        activity_id="ch1-practice",
        id="abacus-practice-q",
        title="算盘算珠分布",
        kind="single_choice",
        prompt="传统中国算盘每档算珠分布是什么？",
        options=["上二下五", "上三下四"],
        source={"material_id": mat.id, "page_no": 6},
    )
    db.commit()

    # 1. Student material payload overlays fresh PageContent title onto placeholder "第6页", while ignoring stale row on page 1.
    mat_res = client.get(f"/api/materials/{mat.id}?classroom_id={classroom['id']}", headers=student["headers"])
    assert mat_res.status_code == 200, mat_res.text
    pages_by_no = {p["page_no"]: p["title"] for p in mat_res.json()["pages"]}
    assert pages_by_no[1] == "第1页"
    assert pages_by_no[6] == "手动式计算工具：中国算盘"

    # 2. Practice assistant context automatically resolves question's source slide & digested text.
    sid = create_session(client, student, classroom, "ch1-practice").json()["id"]
    user = db.get(User, student["id"])
    session, activity = assistant.authorized_session(db, user, sid)
    from fixture_rounds import open_standard, position
    opened = open_standard(client, student["headers"], classroom["id"])
    ctx = assistant.build_context(db, user, session, activity, MessageInput(message="给点提示", state={"question_id": q.id, **position(opened, q.id)}))
    assert ctx["current_page"]["page_no"] == 6
    assert "手动式计算工具：中国算盘" in ctx["snapshot"]["关联课件页"]
    assert "上二珠下五珠" in ctx["snapshot"]["关联课件内容"]

def test_round_view_keeps_the_student_number_after_a_follow_up():
    from types import SimpleNamespace
    from app.assistant_context import _round_view

    entries = [SimpleNamespace(id=i, question_id=str(i), depth=int(i == 2), parent_item_id=1 if i == 2 else None,
                               status="wrong") for i in (1, 2, 3)]
    view = _round_view(entries, [{"id": str(i)} for i in (1, 2, 3)], entries[2])
    assert view["number"] == 2 and len(view["groups"]) == 2
    assert view["partner"] is None
