import json
from contextlib import contextmanager

import httpx
import pytest
from fastapi import HTTPException

from app import model_catalog as registry
from app.authoring.models import AuthoringJob
from app.course_studio.adapter import authoring_settings
from app.course_studio.engine.llm import LLMClient
from app.integration_models import AssistantModelSettings
from app.models import CourseInstance, User
from app.narration import config, tts

ROOT = "/api/admin/model-catalog"
KEY = "private-sample-key"
CLOUD = "https://dashscope.aliyuncs.com"


@pytest.fixture
def headers(db, teacher, tmp_path, monkeypatch):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "catalog.key"))
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    return teacher["headers"]


def provider(name="独立连接"):
    return dict(expected_revision=0, base_url="https://provider.invalid/v1", api_key=KEY, name=name,
                models=[{"id": "writer", "efforts": ["low", "high"]}, {"id": "viewer", "vision": True}])


def test_access_control_and_validation(client, student, teacher):
    for who in [student, teacher]:
        for method, path, body in [("get", "", {}), ("put", "/provider", provider()),
                                   ("post", "/discover", {}), ("post", "/test", {}), ("put", "/bindings", {})]:
            response = client.request(method, ROOT + path, headers=who["headers"], json=body)
            assert response.status_code == 403


def test_encrypted_registration_assign_usage_and_cleanup(client, headers, db, monkeypatch):
    path = ROOT + "/provider"
    bad = client.put(path, headers=headers, json={**provider(), "base_url": "https://user:secret@provider.invalid"})
    assert bad.status_code == 422 and KEY not in bad.text
    response = client.put(path, headers=headers, json=provider())
    assert response.status_code == 200 and KEY not in response.text
    pid = response.json()["providers"][-1]["id"]
    row = db.get(AssistantModelSettings, registry.CATALOG_ID)
    assert KEY not in row.encrypted_key + json.dumps(row.configuration)
    assert client.put(path, headers=headers, json=provider()).status_code == 409
    other = {**provider("百炼"), "base_url": CLOUD, "protocol": "dashscope", "expected_revision": 1,
             "api_key": "tts-key", "models": [{"id": "writer"}, {"id": "speaker", "kind": "tts", "voice": "alice"},
                                               {"id": registry.ASR_MODEL, "kind": "asr"}]}
    saved = client.put(path, headers=headers, json=other).json()
    second = saved["providers"][-1]["id"]
    target = {"provider": pid, "model": "writer", "effort": "high"}
    bindings = {"authoring": target, "assistant": target, "knowledge": target, "work_review": target,
                "vision": {"provider": pid, "model": "viewer"},
                "revise": {"provider": second, "model": "writer"},
                "asr": {"provider": second, "model": registry.ASR_MODEL},
                "tts": {"provider": second, "model": "speaker"}}
    for task, item in [("asr", target), ("vision", target), ("unknown", target), ("revise", {**target, "effort": "max"})]:
        assert client.put(ROOT + "/bindings", headers=headers, json={
            "expected_revision": 2, "bindings": {task: item}}).status_code == 422
    assigned = client.put(ROOT + "/bindings", headers=headers, json={"expected_revision": 2, "bindings": bindings})
    assert assigned.status_code == 200 and "tts-key" not in assigned.text
    db.expire_all()
    assert registry.provider_names(db)[pid] == "独立连接"
    assert registry.provider_for(db, "plan") == pid
    assert registry.provider_for(db, "revise:basic") == second
    assert registry.asr_connection(db) == (CLOUD, registry.ASR_MODEL, "tts-key")
    assert tts.settings(db)["voice"] == "alice"
    assert registry.assistant_config(db, {})["reasoning_effort"] == "high"
    assert config.settings(db, "knowledge")["model"] == "writer"
    assert config.settings(db)["visual"]["api_key"] == KEY
    assert config.settings(db)["vision_model"] == "viewer"

    events = []
    class Observer:
        def set_route(self, task, provider_id):
            events.append((task, provider_id))

    def request(self, messages, **kwargs):
        events.append((self.base_url, self.api_key, kwargs["model"], kwargs["effort"]))
        return "{}", {}

    monkeypatch.setattr(LLMClient, "chat_text", request)
    llm = LLMClient(authoring_settings(db), on_request=Observer())
    for task in ("plan", "revise:basic", "solve", "blind_review", "basic"):
        llm.chat_json([], task=task)
        if task == "revise:basic":
            assert events[-2:] == [("revise", second), (CLOUD + "/compatible-mode/v1", "tts-key", "writer", "")]
        else:
            assert events[-2:] == [(task, pid), ("https://provider.invalid/v1", KEY, "writer", "high")]
    moderation = authoring_settings(db, group="moderation")
    assert moderation["routes"]["work_review"]["model"] == "writer"
    assert "work_blind" not in moderation["routes"]
    assert client.delete(path + "/" + pid + "?expected_revision=3", headers=headers).status_code == 409
    assert client.put(ROOT + "/bindings", headers=headers, json={"expected_revision": 3, "bindings": {}}).status_code == 200
    assert client.delete(path + "/" + pid + "?expected_revision=4", headers=headers).status_code == 200
    db.expire_all()
    assert registry.provider_for(db, "plan") == "legacy"
    assert pid not in registry.secrets_for(db.get(AssistantModelSettings, registry.CATALOG_ID))


def test_discovery_preserves_url_and_credential_boundary(client, headers, monkeypatch):
    pid = client.put(ROOT + "/provider", headers=headers, json=provider()).json()["providers"][-1]["id"]
    calls = []

    @contextmanager
    def stream(method, url, **kwargs):
        calls.append((method, url, kwargs))
        yield httpx.Response(200, json={"data": [
            {"id": "multimodal", "input_modalities": ["text", "image"], "context_length": 65536, "reasoning_efforts": ["high"]},
            {"id": "unknown"}, {"id": KEY},
        ]})

    monkeypatch.setattr(httpx, "stream", stream)
    request = {"id": pid, "base_url": "https://other.invalid"}
    assert client.post(ROOT + "/discover", headers=headers, json=request).status_code == 422
    assert not calls
    request["base_url"] = provider()["base_url"]
    result = client.post(ROOT + "/discover", headers=headers, json=request)
    assert result.status_code == 200 and KEY not in result.text
    known, unknown = result.json()["models"]
    assert known["vision"] and known["context"] == 65536 and known["efforts"] == ["high"]
    assert unknown["vision"] is unknown["context"] is unknown["efforts"] is None
    method, url, kwargs = calls[0]
    assert method == "GET" and url == request["base_url"] + "/models"
    assert kwargs["follow_redirects"] is False and kwargs["headers"]["Authorization"] == "Bearer " + KEY


def test_only_beijing_speech_credentials_can_be_reused(db, monkeypatch):
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_API_KEY", "beijing-key")
    for bad in ("https://dashscope.aliyuncs.com.evil.invalid", "https://ws.cn-beijing.maas.aliyuncs.com@unexpected.invalid",
                "https://asr.cn-shanghai.maas.aliyuncs.com", "http://dashscope.aliyuncs.com", CLOUD + "/part"):
        monkeypatch.setenv("REBORN_TTS_BASE_URL", bad)
        with pytest.raises(HTTPException) as raised:
            registry.asr_connection(db)
        assert raised.value.status_code == 503
    good = "https://ws-id.cn-beijing.maas.aliyuncs.com"
    monkeypatch.setenv("REBORN_TTS_BASE_URL", good)
    assert registry.asr_connection(db) == (good, registry.ASR_MODEL, "beijing-key")


def test_running_batches_block_only_conflicting_changes(client, db, teacher, headers):
    pid = client.put(ROOT + "/provider", headers=headers, json=provider()).json()["providers"][-1]["id"]
    target = {"provider": pid, "model": "writer", "effort": "high"}
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": {"authoring": target}}).status_code == 200
    course = CourseInstance(name="隔离验证课程", package_id="qa", package_version="1", teacher_id=teacher["id"])
    db.add(course)
    db.flush()
    job = AuthoringJob(course_instance_id=course.id, teacher_id=teacher["id"], request_id="pending",
                       digest="example", title="出题验证", origin="bank", status="running", settings={})
    db.add(job)
    db.commit()
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 2, "bindings": {}}).status_code == 409
    changed = {**provider(), "id": pid, "base_url": "https://second.invalid", "expected_revision": 2}
    assert client.put(ROOT + "/provider", headers=headers, json=changed).status_code == 409
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 2, "bindings": {"authoring": target, "assistant": target}}).status_code == 200
    job.status = "completed"
    db.commit()
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 3, "bindings": {}}).status_code == 200


def test_register_extra_models_on_existing_connection_without_retyping_key(client, db, headers, monkeypatch):
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", KEY)
    monkeypatch.setenv("REBORN_AUTHORING_AI_BASE_URL", "https://registered.invalid")
    body = {**provider(), "base_url": "https://registered.invalid", "api_key": "", "id": "legacy"}
    response = client.put(ROOT + "/provider", headers=headers, json=body)
    assert response.status_code == 200 and KEY not in response.text
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": {"revise": {"provider": "legacy", "model": "writer", "effort": "low"}}
    }).status_code == 200
    db.expire_all()
    cfg = authoring_settings(db)
    assert cfg["routes"]["revise"]["api_key"] == KEY
    assert cfg["routes"]["revise"]["model"] == "writer"
    assert cfg["routes"]["revise"]["effort"] == "low"
    assert cfg["model"] != "writer"


def test_edit_existing_provider_and_bind_selected_capabilities(client, db, headers, monkeypatch):
    monkeypatch.setenv("REBORN_AUTHORING_AI_DAILY_PAGES", "415")
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "original-secret")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "writer")
    monkeypatch.setenv("REBORN_AUTHORING_AI_VISION_MODEL", "writer")
    body = {**provider("教师专用"), "id": "legacy", "connection_revision": 0, "default_model": "writer"}
    response = client.put(ROOT + "/provider", headers=headers, json=body)
    assert response.status_code == 200 and KEY not in response.text and "original-secret" not in response.text
    current = next(p for p in response.json()["providers"] if p["id"] == "legacy")
    assert current["connection_revision"] == 1 and current["name"] == "教师专用"
    assert current["models"][0]["efforts"] == ["low", "high"]
    db.expire_all()
    assert KEY not in json.dumps(db.get(AssistantModelSettings, 2).configuration)
    assert registry.legacy_config(db, "legacy", include_key=True)["daily_pages"] == 415
    assert registry.provider_names(db)["legacy"] == "教师专用"
    assert client.put(ROOT + "/provider", headers=headers, json={**body, "expected_revision": 1}).status_code == 409
    bindings = {"plan": {"provider": "legacy", "model": "writer", "effort": "high"},
                "vision": {"provider": "legacy", "model": "viewer"}}
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": bindings}).status_code == 200
    db.expire_all()
    assert registry.Routes(db).resolve("plan")["api_key"] == KEY
    assert registry.Routes(db).resolve("plan")["effort"] == "high"
    next_save = {**body, "expected_revision": 2, "api_key": "", "connection_revision": 1}
    for edit in [{"clear_key": True}, {"models": body["models"][:1]}, {"base_url": "https://other.invalid"}]:
        assert client.put(ROOT + "/provider", headers=headers, json={**next_save, **edit}).status_code == 422
    db.expire_all()
    assert registry.Routes(db).resolve("plan")["api_key"] == KEY
    assert client.put(ROOT + "/provider", headers=headers, json=next_save).status_code == 200


def test_group_and_single_task_assignments_do_not_bind_unrelated_calls(client, headers, db, monkeypatch):
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "old-teacher")
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "original-key")
    saved = client.put(ROOT + "/provider", headers=headers, json=provider()).json()
    target = {"provider": saved["providers"][-1]["id"], "model": "writer", "effort": "low"}
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": {"authoring": target, "assistant": target},
    }).status_code == 200
    db.expire_all()
    student = registry.assistant_config(db, {"model": "old-student", "api_key": "original-student-key"})
    assert student["model"] == "writer" and student["api_key"] == KEY
    assert student["summary"]["model"] == "old-student" and student["summary"]["api_key"] == "original-student-key"
    teacher = authoring_settings(db)
    assert teacher["model"] == "writer" and teacher["api_key"] == KEY
    assert teacher["routes"]["knowledge"]["model"] == "old-teacher"
    assert teacher["routes"]["knowledge"]["api_key"] == "original-key"


def test_text_only_model_blocks_image_requests_and_filters_inherited_effort(client, headers, db, monkeypatch):
    from app.narration.client import ModelUnavailable, chat
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "writer")
    monkeypatch.setenv("REBORN_AUTHORING_AI_VISION_MODEL", "writer")
    body = {**provider(), "id": "legacy", "connection_revision": 0, "default_model": "writer"}
    body["models"][0]["vision"] = False
    response = client.put(ROOT + "/provider", headers=headers, json=body)
    assert response.status_code == 200
    assert not response.json()["defaults"]["vision"]["ready"]
    assert response.json()["defaults"]["authoring"]["effort"] == ""
    db.expire_all()
    settings = config.settings(db)
    assert settings["effort"] == ""
    with pytest.raises(ModelUnavailable, match="仅支持文字"):
        chat([{"role": "user", "content": [{"type": "image_url"}]}], settings=settings, model="writer")
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": {"vision": {"provider": "legacy", "model": "viewer"}},
    }).status_code == 200
    db.expire_all()
    assert not config.settings(db).get("visual_disabled")


def test_discovery_never_reuses_saved_key_on_a_different_endpoint(client, headers, monkeypatch):
    monkeypatch.setenv("REBORN_AI_API_KEY", KEY)
    monkeypatch.setenv("REBORN_AI_BASE_URL", "https://registered.invalid/v1")
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: pytest.fail("unexpected request"))
    for address, protocol in [("https://unrelated.invalid", "openai"), ("https://registered.invalid/v1", "deepseek")]:
        response = client.post(ROOT + "/discover", headers=headers,
                               json={"id": "student", "base_url": address, "protocol": protocol})
        assert response.status_code == 422 and KEY not in response.text


def test_existing_speech_voice_and_key_are_updated_together(client, db, headers, monkeypatch):
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    model = "qwen-audio-3.1-tts-flash"
    body = dict(expected_revision=0, connection_revision=0, name="配音", id="speech", api_key=KEY,
                protocol="dashscope", base_url=CLOUD, default_model=model,
                models=[{"id": model, "kind": "tts", "voice": "zh-voice"}])
    response = client.put(ROOT + "/provider", headers=headers, json=body)
    assert response.status_code == 200 and KEY not in response.text
    db.expire_all()
    assert registry.legacy_config(db, "speech", include_key=True)["voice"] == "zh-voice"
    assert registry.asr_connection(db) == (CLOUD, registry.ASR_MODEL, KEY)
    assert client.put(ROOT + "/provider", headers=headers, json={
        **body, "expected_revision": 1, "connection_revision": 1, "api_key": "", "clear_key": True,
    }).status_code == 200
    db.expire_all()
    assert not registry.legacy_config(db, "speech", include_key=True)["api_key"]


def _shared_settings(monkeypatch, key=KEY):
    for prefix in ("REBORN_AI", "REBORN_AUTHORING_AI"):
        monkeypatch.setenv(prefix + "_BASE_URL", "https://api.deepseek.com")
        monkeypatch.setenv(prefix + "_MODEL", "deepseek-flash")
        monkeypatch.setenv(prefix + "_API_KEY", key if prefix == "REBORN_AI" else KEY)
    monkeypatch.setenv("REBORN_AUTHORING_AI_VISION_MODEL", "deepseek-flash")


def test_shared_model_is_exposed_once_and_edits_are_atomic(client, headers, db, monkeypatch):
    _shared_settings(monkeypatch)
    page = client.get(ROOT, headers=headers)
    assert KEY not in page.text
    public = page.json()
    assert [p["id"] for p in public["providers"]] == ["student", "speech"]
    assert public["defaults"]["authoring"]["provider"] == public["defaults"]["student"]["provider"]
    primary = public["providers"][0]
    assert primary["peer_revision"] == 0
    old = {"provider": "legacy", "model": "deepseek-flash", "effort": ""}
    response = client.put(ROOT + "/bindings", headers=headers, json={"expected_revision": 0, "bindings": {"plan": old}})
    assert response.json()["bindings"]["plan"]["provider"] == "student"
    edit = dict(expected_revision=1, id="student", connection_revision=0, peer_revision=0,
                name="DeepSeek", base_url="https://api.deepseek.com", default_model="deepseek-flash",
                models=[{"id": "deepseek-flash", "vision": True, "efforts": ["high"]}, {"id": "other"}],
                api_key="new-sample-key")
    for changes, status in [({"peer_revision": 4}, 409), ({"models": [{"id": "other"}]}, 422),
                            ({"api_key": "", "base_url": "https://other.invalid"}, 422)]:
        result = client.put(ROOT + "/provider", headers=headers, json={**edit, **changes})
        assert result.status_code == status
        db.expire_all()
        for pid in ("student", "legacy"):
            assert registry.legacy_config(db, pid, include_key=True)["api_key"] == KEY
    changed = client.put(ROOT + "/provider", headers=headers, json=edit)
    assert changed.status_code == 200 and "new-sample-key" not in changed.text
    assert changed.json()["providers"][0]["peer_revision"] == 1
    assert [p["id"] for p in changed.json()["providers"]] == ["student", "speech"]
    assignments = {**changed.json()["bindings"], "summary": {"provider": "student", "model": "other"}}
    result = client.put(ROOT + "/bindings", headers=headers, json={"expected_revision": 2, "bindings": assignments})
    assert result.status_code == 200
    db.expire_all()
    assert registry.provider_for(db, "plan") == "legacy"
    assert registry.assistant_config(db, {})["summary"]["model"] == "other"
    for pid in ("student", "legacy"):
        assert registry.legacy_config(db, pid, include_key=True)["api_key"] == "new-sample-key"


def test_effort_only_recommendations_follow_the_model_without_changing_review(client, headers, db, monkeypatch):
    _shared_settings(monkeypatch)
    page = client.get(ROOT, headers=headers).json()
    assert {"none", "low"}.issubset(page["providers"][0]["models"][0]["efforts"])
    group = {"provider": "student", "model": "deepseek-flash", "effort": ""}
    expected = dict(plan="none", basic="none", code_order="low", code_compare="low", code_input="low", coding="low")
    bindings = {"authoring": group, **{task: {**group, "effort": effort, "follow_model": True}
                                      for task, effort in expected.items()}}
    resp = client.put(ROOT + "/bindings", headers=headers, json={"expected_revision": 0, "bindings": bindings})
    assert resp.status_code == 200 and resp.json()["bindings"] == bindings
    db.expire_all()
    client_config = authoring_settings(db)
    for task, level in expected.items():
        assert client_config["routes"][task]["effort"] == level
    for task in ("revise", "blind_review", "solve"):
        assert client_config["routes"][task]["effort"] == ""
    assert registry.catalog(db)["bindings"] == {"authoring": group}
    for task, level in [("student", "low"), ("coding", "minimal")]:
        change = {**bindings, task: {**group, "effort": level, "follow_model": True}}
        assert client.put(ROOT + "/bindings", headers=headers, json={
            "expected_revision": 1, "bindings": change,
        }).status_code == 422
    assert client.get(ROOT, headers=headers).json()["bindings"] == bindings
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision": 1, "bindings": {"authoring": group},
    }).status_code == 200
    db.expire_all()
    assert authoring_settings(db)["routes"]["plan"]["effort"] == ""


def test_same_model_with_different_keys_must_not_merge(client, headers, db, monkeypatch):
    _shared_settings(monkeypatch, key="another-key")
    page = client.get(ROOT, headers=headers)
    assert "another-key" not in page.text
    assert [p["id"] for p in page.json()["providers"]] == ["student", "legacy", "speech"]
    result = client.put(ROOT + "/provider", headers=headers, json={
        **provider(), "id": "student", "connection_revision": 0, "peer_revision": 0, "default_model": "writer",
    })
    assert result.status_code == 409
    assert registry.legacy_config(db, "student", include_key=True)["api_key"] == "another-key"


def test_provider_metadata_precedence_and_unknown_aliases():
    from app.model_management import reported
    standard = reported({"id": "gpt-6.3-astra"})
    assert standard.context == 1_050_000 and standard.vision
    assert standard.efforts == ["low", "medium", "high", "xhigh"]
    snapshot = reported({"id": "gpt-4o-mini-2024-07-18"})
    assert snapshot.context == 128000 and snapshot.vision
    latest = reported({"id": "chat-latest"})
    assert latest.context == 400000 and latest.vision and latest.efforts == []
    changed = reported({"id": "gpt-6.3-astra", "vision": False, "context_window": 512, "reasoning_efforts": []})
    assert changed.context == 512 and changed.vision is False and changed.efforts == []
    unknown = reported({"id": "our-gpt-6.3-astra"})
    assert unknown.vision is unknown.context is unknown.efforts is None
    deepseek = reported({"id": "deepseek-flash", "input_modalities": ["text"],
                         "effort": {"supported_levels": ["low", "high", "fake"]}})
    assert deepseek.vision is False and deepseek.efforts == ["low", "high"]


def test_individual_model_probe_only_accepts_registered_models(client, headers, monkeypatch):
    pid = client.put(ROOT + "/provider", headers=headers, json=provider()).json()["providers"][-1]["id"]
    calls = []

    def post(self, path, **kwargs):
        calls.append((path, kwargs))
        if len(calls) > 1:
            return httpx.Response(403, text=KEY)
        return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})

    monkeypatch.setattr(httpx.Client, "post", post)
    body = {"provider": pid, "model": "viewer", "expected_revision": 1}
    for updates in ({"model":"unregistered"}, {"provider":"missing"}, {"expected_revision":0},
                    {"base_url":"https://other.invalid"}, {"messages":[]}):
        assert client.request("POST", ROOT + "/test", headers=headers, json={**body,**updates}).status_code in (404,409,422)
    assert not calls
    passed = client.request("POST", ROOT + "/test", headers=headers, json=body)
    assert passed.status_code == 200 and passed.json()["elapsed_ms"] >= 0
    assert calls[0][1]["json"]["model"] == "viewer" and KEY not in passed.text
    failed = client.request("POST", ROOT + "/test", headers=headers, json=body)
    assert failed.status_code == 502 and "403" in failed.text and KEY not in failed.text


def test_anthropic_model_list_messages_and_cached_usage(client, headers, db, monkeypatch):
    from app.chat_parameters import ANTHROPIC_URL, model_payload, model_reply
    from app.assistant_settings import chat_model

    @contextmanager
    def stream(method, url, **kwargs):
        assert method == "GET" and url == ANTHROPIC_URL + "/models"
        assert kwargs["headers"]["x-api-key"] == KEY and "Authorization" not in kwargs["headers"]
        yield httpx.Response(200, json={"data": [{
            "id": "claude-sample", "max_input_tokens": 220000,
            "capabilities": {"image_input": {"supported": True}, "effort": {
                "supported": True, "high": {"supported": True}, "low": {"supported": False}}},
        }]})

    monkeypatch.setattr(httpx, "stream", stream)
    connection = {"base_url": ANTHROPIC_URL, "protocol": "anthropic", "api_key": KEY}
    response = client.post(ROOT + "/discover", headers=headers, json=connection)
    assert response.status_code == 200 and KEY not in response.text
    item = response.json()["models"][0]
    assert item["context"] == 220000 and item["vision"] and item["efforts"] == ["high"]
    catalog = client.put(ROOT + "/provider", headers=headers, json={
        **connection, "expected_revision":0, "name":"Anthropic", "models":[item],
    }).json()
    target = {"provider":catalog["providers"][-1]["id"],"model":item["id"],"effort":"high"}
    bindings = {"plan":target, "student":target, "vision":target}
    assert client.put(ROOT + "/bindings", headers=headers, json={
        "expected_revision":1, "bindings":bindings,
    }).status_code == 200
    db.expire_all()
    opts = registry.assistant_config(db, {})
    agent_model = chat_model(opts, 1024, 12)
    assert type(agent_model).__name__ == "ChatAnthropic" and agent_model.reasoning_effort == "high"
    assert agent_model.anthropic_api_url == "https://api.anthropic.com"
    ask = [{"role":"system", "content":"rules"}, {"role":"user", "content":"hello"}]
    image = {"type":"image_url","image_url":{"url":"data:image/png;base64,AQID"}}
    wire = model_payload(ANTHROPIC_URL, {"model":"test", "max_tokens":123, "messages":[{"role":"user","content":[image]}]})
    assert wire["messages"][0]["content"][0]["source"] == {"type":"base64","media_type":"image/png","data":"AQID"}
    reply = {"content":[{"type":"thinking","thinking":"private"},{"type":"text","text":'{"a":3}'}],
             "usage": {"input_tokens":17,"cache_read_input_tokens":10,"cache_creation_input_tokens":2,"output_tokens":6},
             "stop_reason":"end_turn"}
    converted = model_reply(ANTHROPIC_URL, httpx.Response(200,json=reply))
    assert "private" not in converted.text and converted.json()["usage"]["total_tokens"] == 35
    events = []

    def post(self, url, headers, json):
        assert url == "/messages" and headers["x-api-key"] == KEY
        events.append(json)
        return httpx.Response(200,json=reply)

    monkeypatch.setattr(httpx.Client, "post", post)
    LLMClient(authoring_settings(db)).chat_json(ask, task="plan", temperature=0.3)
    wire = events[0]
    assert wire["system"].startswith("rules") and wire["messages"] == ask[1:]
    assert wire["output_config"] == {"effort":"high"} and wire["model"] == item["id"]
    assert not {"temperature","response_format","reasoning_effort"}.intersection(wire)


def test_group_assistant_calls_native_anthropic_tools_without_openai_fields(monkeypatch):
    import socket

    import httpx2
    from app.assistant_settings import chat_model
    from app.chat_parameters import ANTHROPIC_URL

    model = chat_model({"api_key": KEY, "base_url": ANTHROPIC_URL, "model": "claude-sample",
                        "reasoning_effort": "high"}, 1024, 6)
    tool = {"name": "get_page", "description": "Get a page by number",
            "input_schema": {"type": "object", "properties": {"page": {"type": "integer"}}}}
    sent = []

    def intercept(request, **kwargs):
        sent.append(request)
        return httpx2.Response(200, request=request, json={
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-sample",
            "content": [{"type": "tool_use", "id": "call_1", "name": "get_page", "input": {"page": 3}}],
            "stop_reason": "tool_use", "stop_sequence": None,
            "usage": {"input_tokens": 50, "output_tokens": 8},
        })

    # Intercept on the SDK client itself before invoking. Its HTTP stack is distinct
    # from the httpx transport used by teacher services.
    monkeypatch.setattr(socket.socket, "connect", lambda *_: pytest.fail("unexpected network request"))
    monkeypatch.setattr(model._client._client, "send", intercept)
    result = model.bind_tools([tool]).invoke("第三页")
    assert len(sent) == 1 and str(sent[0].url) == ANTHROPIC_URL + "/messages"
    assert sent[0].headers["authorization"] == f"Bearer {KEY}"
    request = json.loads(sent[0].content)
    assert request["tools"][0]["name"] == "get_page"
    assert request["max_tokens"] == 1024 and request["output_config"]["effort"] == "high"
    assert "max_completion_tokens" not in request and "reasoning_effort" not in request
    assert result.tool_calls[0]["args"] == {"page": 3}


def test_openai_chat_alias_uses_compatible_wire_options():
    from app.chat_parameters import model_payload
    raw = {"model": "chat-latest", "temperature": 0.4, "max_tokens": 123}
    assert model_payload("https://api.openai.com/v1", raw) == {"model": "chat-latest", "max_completion_tokens": 123}
    assert raw["max_tokens"] == 123
