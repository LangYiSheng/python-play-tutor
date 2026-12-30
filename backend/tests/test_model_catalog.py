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
                                   ("post", "/discover", {}), ("put", "/bindings", {})]:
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
