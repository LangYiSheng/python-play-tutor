"""Student conversation API. The real graph runs against an isolated chat model."""

from types import SimpleNamespace

import langchain_openai
import pytest
from sqlalchemy.orm import sessionmaker

from app import assistant
from app.integration_models import AssistantSession
from app.narration import repository
from test_assistant import create_session
from test_assistant_redesign import Model


@pytest.fixture
def chat(client, db, student, classroom, monkeypatch):
    model = Model(use_tools=True)
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setenv("REBORN_AI_USER_DAILY_REQUESTS", "40")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    monkeypatch.setattr(repository, "visible", lambda db, material: [SimpleNamespace(page_no=42, text="从抽象开始，建立数学模型。")])
    headers = student["headers"]
    sid = create_session(client, student, classroom).json()["id"]
    base = "/api/assistant/sessions/" + sid

    def post(data, path="/messages"):
        return client.post(base + path, json=data, headers=headers)

    def send(message, **attrs):
        res = post(dict(message=message, state={"page_no": 42}, **attrs))
        assert "event: done" in res.text, res.text
        return client.get(base, headers=headers).json()

    return SimpleNamespace(
        base=base, post=post, send=send, headers=headers, sid=sid, model=model, target=dict(classroom_id=classroom["id"], material_id=186)
    )


def test_retry_in_middle_has_only_ancestors_and_preserves_both_paths(chat, db, client, teacher):
    first = chat.send("第一轮")
    assert first["messages"][1]["steps"] == [{"phase": "tool", "name": "read_material_page", "text": "查阅课件 · 第 42 页"}]
    ask = "第二轮"
    original = chat.send(ask)
    expected = [(x.type, x.content) for x in chat.model.inputs[-1]]
    key = original["messages"][-1]["answer_id"]
    later = chat.send("原版后续")
    retry = dict(message="重试", retry_of=key, expected_revision=3, client_request_id="retry")
    assert client.post(chat.base + "/messages", json=retry, headers=teacher["headers"]).status_code == 404
    retried = chat.send(**retry)
    assert [(x.type, x.content) for x in chat.model.inputs[-1]] == expected
    assert [m["content"] for m in retried["messages"][::2]] == ["第一轮", ask]
    new = retried["messages"][-1]
    assert new["versions"] == [{"id": key, "following": 1}, {"id": new["answer_id"], "following": 0}]
    calls = chat.model.calls
    assert chat.send(**retry) == retried
    assert chat.model.calls == calls
    chat.send("新版后续")
    assert "原版后续" not in str(chat.model.inputs[-1])
    switch = dict(current=new["answer_id"], selected=key, expected_revision=5)
    calls = chat.model.calls
    old = chat.post(switch, "/version").json()
    assert old["messages"][-2:] == later["messages"][-2:]
    assert chat.post(switch, "/version").status_code == 409
    newer = chat.post(dict(current=key, selected=new["answer_id"], expected_revision=6), "/version").json()
    assert newer["messages"][-2]["content"] == "新版后续"
    assert chat.model.calls == calls
    db.expire_all()
    runtime = db.get(AssistantSession, chat.sid).runtime
    assert "新版后续" in str(runtime["messages"]) and "原版后续" not in str(runtime["messages"])


def test_inline_sources_and_history_scope(chat, client):
    data = client.post("/api/assistant/mentions", json={**chat.target, "state": {"page_no": 42}}, headers=chat.headers)
    assert data.status_code == 200, data.text
    assert data.json()["quotes"][0]["quote"]["text"] == "从抽象开始，建立数学模型。"
    assert not chat.model.calls
    page = dict(type="page", material_id=186, page_no=42)
    quote = dict(type="quote", quote=data.json()["quotes"][0]["quote"])
    assert chat.post(dict(message="x", parts=[dict(page, material_id=100000)])).status_code == 422
    assert chat.post(dict(message="x", parts=[dict(quote, quote=dict(quote["quote"], text="伪造"))])).status_code == 422
    saved = chat.send("看这一页", parts=["看", page, "的", quote])
    question = chat.model.inputs[0][-1].content
    assert "看〔1·第 42 页〕的〔2·讲稿摘录〕" in question
    assert "本轮引用" in question and "从抽象开始" in question
    assert "学习状态" not in str(saved["messages"])
    key = saved["messages"][-1]["answer_id"]
    reply = dict(type="reply", answer_id=key, text="循环结束")
    assert chat.post(dict(message="x", parts=[dict(reply, text="不是原文")])).status_code == 422
    chat.send("解释", parts=[reply, "怎么理解？"])
    assert "本对话第 1 轮回答" in chat.model.inputs[-1][-1].content
    assert chat.post({"pinned": True}, "/pin").status_code == 200
    result = client.get("/api/assistant/sessions", params=dict(**chat.target, pinned=True, page_no=42, query="看"), headers=chat.headers).json()
    assert result["items"][0]["id"] == chat.sid and not result["more"]
    data = client.get(chat.base + "?start=1&limit=2", headers=chat.headers).json()
    assert data["start"] == 1 and data["total"] == 4 and len(data["messages"]) == 2

def test_multiple_passages_remain_one_user_turn_when_retrying(chat):
    def passage(start, text):
        return {"type": "quote", "page_no": 42, "quote": {
            "source": "transcript", "page_no": 42, "start_offset": start, "end_offset": start + len(text), "text": text,
        }}

    chat.send("先介绍一下这一页")
    parts = ["对比", passage(1, "抽象"), "和", passage(6, "建立数学模型")]
    saved = chat.send("对比两段", parts=parts)
    before = [(m.type, m.content) for m in chat.model.inputs[-1]]
    turns = [value for kind, value in before if kind == "human"]
    assert len(turns) == 2 and "本轮引用" not in turns[0]
    assert "对比〔1·讲稿摘录〕和〔2·讲稿摘录〕" in turns[1] and turns[1].count("本轮引用") == 1
    assert [part["quote"]["text"] for part in saved["messages"][-2]["parts"] if isinstance(part, dict)] == ["抽象", "建立数学模型"]
    key = saved["messages"][-1]["answer_id"]
    chat.send("继续下一页")
    chat.send("重试", retry_of=key, expected_revision=3)
    assert [(m.type, m.content) for m in chat.model.inputs[-1]] == before



def test_failed_retry_keeps_original_and_its_future(chat, client, monkeypatch):
    first = chat.send("第一轮")
    old = chat.send("第二轮")

    def fail(*args, **kwargs):
        raise ValueError("model failed")

    monkeypatch.setattr(assistant.AgentFactory, "create", fail)
    response = chat.post(dict(message="重试", retry_of=first["messages"][1]["answer_id"], expected_revision=2))
    assert "event: error" in response.text
    assert client.get(chat.base, headers=chat.headers).json()["messages"] == old["messages"]


def test_retry_before_and_after_compaction_uses_only_its_own_window(chat, monkeypatch):
    chat.model.use_tools = False
    chat.send("早期内容")
    second = chat.send("压缩之前")["messages"][-1]["answer_id"]
    original_input = [m.content for m in chat.model.inputs[-1]]
    chat.send("后续补充")
    config = assistant.configuration
    with monkeypatch.context() as patch:
        patch.setattr(assistant, "configuration", lambda *a, **kw: {**config(*a, **kw), "compression_threshold": 1})
        chat.send("触发压缩")
    tail = chat.send("压缩之后")
    compressed = [m.content for m in chat.model.inputs[-1]]
    assert "对话摘要" in str(compressed) and "早期内容" not in str(compressed)
    chat.send("重试", retry_of=tail["messages"][-1]["answer_id"], expected_revision=5)
    assert [m.content for m in chat.model.inputs[-1]] == compressed
    chat.send("重试", retry_of=second, expected_revision=6)
    assert [m.content for m in chat.model.inputs[-1]] == original_input


def test_only_public_status_and_allowlisted_tools_are_reported():
    from langchain_core.messages import AIMessage
    from app.assistant_threads import tool_steps

    message = AIMessage(
        content=[{"type": "reasoning", "text": "hidden"}, {"type": "text", "text": "我来查阅课件。"}],
        tool_calls=[{"name": "read_material_page", "args": {"page_no": 4, "other": "hidden"}, "id": "a"}],
    )
    seen = set()
    assert list(tool_steps([message], seen)) == [
        {"phase": "message", "text": "我来查阅课件。"},
        {"phase": "tool", "name": "read_material_page", "text": "查阅课件 · 第 4 页"},
    ]
    assert not list(tool_steps([message], seen))
