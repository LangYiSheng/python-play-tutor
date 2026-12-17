import json

import pytest

from app.integration_models import AssistantModelSettings
from app.models import User
from app.narration import config, tts
from app.service_settings import configuration
from test_narration import material_fixture, url


@pytest.mark.parametrize("service,body,env", [
    ("authoring", {"model": "writer", "vision_model": "vision", "effort": "none"}, "REBORN_AUTHORING_AI_API_KEY"),
    ("speech", {"protocol": "deepseek", "model": "", "voice": "stella", "format": "wav", "speed": 1}, "REBORN_TTS_API_KEY"),
])
def test_service_permissions_encryption_conflict_and_runtime(client, db, teacher, student, monkeypatch, tmp_path, service, body, env):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    monkeypatch.setenv(env, "environment-test-key")
    path = f"/api/teacher/services/{service}"
    assert client.get(path, headers=student["headers"]).status_code == 403
    assert client.get(path, headers=teacher["headers"]).status_code == 403
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    assert client.get(path, headers=teacher["headers"]).json()["source"] == "environment"
    body = {**body, "base_url": "https://example.invalid", "expected_revision": 0, "api_key": "private-test-key"}
    invalid = client.put(path, headers=teacher["headers"], json={**body, "timeout": -1})
    assert invalid.status_code == 422 and "private-test-key" not in invalid.text
    response = client.put(path, headers=teacher["headers"], json=body)
    assert response.status_code == 200, response.text
    assert "private-test-key" not in response.text
    assert response.json()["key_configured"] and response.json()["revision"] == 1
    row = db.get(AssistantModelSettings, 2 if service == "authoring" else 3)
    assert "private-test-key" not in row.encrypted_key + json.dumps(row.configuration)
    runtime = config.settings(db) if service == "authoring" else tts.settings(db)
    assert runtime["api_key"] == "private-test-key"
    if service == "speech":
        assert tts._request(runtime, "你好")[0] == "/v1/tools/tts"
    assert client.put(path, headers=teacher["headers"], json=body).status_code == 409
    body.update(expected_revision=1, api_key=None)
    assert client.put(path, headers=teacher["headers"], json=body).status_code == 200
    assert configuration(service, db)["api_key"] == "private-test-key"
    body.update(expected_revision=2, clear_key=True)
    assert client.put(path, headers=teacher["headers"], json=body).status_code == 200
    assert configuration(service, db)["api_key"] == ""
    assert db.get(AssistantModelSettings, 1) is None


@pytest.mark.parametrize("kind", ["video", "text", "document"])
def test_non_slide_material_refuses_narration(client, db, classroom, teacher, kind):
    material = material_fixture(db, classroom, ["正文"], kind=kind)
    db.commit()
    for method, suffix, body in [("get", "", None), ("post", "/1/generate", {}), ("post", "/audio-batch", {})]:
        response = client.request(method, url(classroom, material, suffix), headers=teacher["headers"], json=body)
        assert response.status_code == 422, response.text


def test_speech_protocol_validation(client, db, teacher):
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    response = client.put("/api/teacher/services/speech", headers=teacher["headers"], json={
        "expected_revision": 0, "base_url": "https://example.invalid", "protocol": "deepseek",
        "model": "", "voice": "stella", "format": "mp3", "api_key": "secret-must-not-leak",
    })
    assert response.status_code == 422 and "secret-must-not-leak" not in response.text


def test_dashscope_rejects_the_openai_compatible_base_url():
    from pydantic import ValidationError
    from app.service_settings import SpeechInput

    body = {"expected_revision": 1, "protocol": "dashscope", "model": "qwen-audio-3.1-tts-flash",
            "voice": "longanhuan_v3.1", "format": "mp3", "speed": 1,
            "base_url": "https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"}
    with pytest.raises(ValidationError, match="compatible-mode"):
        SpeechInput(**body)
    SpeechInput(**{**body, "base_url": "https://ws-test.cn-beijing.maas.aliyuncs.com"})


def test_speech_catalog_fetches_tts_models_and_falls_back(client, db, teacher, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    body = {"expected_revision": 0, "base_url": "https://tts.example.com/v1",
            "protocol": "openai", "model": "tts-1", "voice": "alloy",
            "format": "mp3", "speed": 1, "timeout": 30, "api_key": "test-key"}
    assert client.put("/api/teacher/services/speech", headers=teacher["headers"], json=body).status_code == 200

    class Response:
        status_code = 200

        def json(self):
            return {"data": [{"id": "qwen-audio-3.1-tts-flash"}, {"id": "text-embedding-v4"},
                             {"id": "cosyvoice-v3-plus"}]}

    class Client:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, headers=None):
            return Response()

    monkeypatch.setattr("app.narration.tts_catalog.httpx.Client", Client)
    data = client.get("/api/teacher/services/speech/catalog", headers=teacher["headers"]).json()
    ids = [item["id"] for item in data["models"]]
    assert ids[:2] == ["qwen-audio-3.1-tts-flash", "cosyvoice-v3-plus"]
    assert "qwen-audio-3.1-tts-plus" in ids, "实时列表之外仍保留内置 TTS 模型"
    assert data["model_source"] == "api"
    assert any(item["id"] == "longanhuan_v3.1" for item in data["voices"])

    class Failing(Client):
        def get(self, url, headers=None):
            raise __import__("httpx").ConnectError("offline")

    monkeypatch.setattr("app.narration.tts_catalog.httpx.Client", Failing)
    data = client.get("/api/teacher/services/speech/catalog", headers=teacher["headers"]).json()
    assert data["model_source"] == "builtin" and data["models"]


def test_speech_test_uses_the_saved_connection(client, db, teacher, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    body = {"expected_revision": 0, "base_url": "https://tts.example.com/v1",
            "protocol": "openai", "model": "tts-1", "voice": "alloy",
            "format": "mp3", "speed": 1, "timeout": 30, "api_key": "test-key"}
    assert client.put("/api/teacher/services/speech", headers=teacher["headers"], json=body).status_code == 200
    spoken = []
    monkeypatch.setattr("app.service_settings.tts.synthesize",
                        lambda text, **kwargs: spoken.append(text) or b"ID3" + b"\x00" * 600)
    result = client.post("/api/teacher/services/speech/test", headers=teacher["headers"])
    assert result.status_code == 200, result.text
    assert spoken and result.json()["bytes"] == 603

    def failed(text, **kwargs):
        raise __import__("app.narration.tts", fromlist=["SpeechFailed"]).SpeechFailed("鉴权失败")

    monkeypatch.setattr("app.service_settings.tts.synthesize", failed)
    assert client.post("/api/teacher/services/speech/test", headers=teacher["headers"]).status_code == 502


def test_speech_settings_trim_leading_and_trailing_whitespace(client, db, teacher, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "master.key"))
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    current = client.get("/api/teacher/services/speech", headers=teacher["headers"]).json()
    saved = client.put(
        "/api/teacher/services/speech",
        headers=teacher["headers"],
        json={
            "expected_revision": current["revision"],
            "protocol": "dashscope",
            "base_url": "  https://ws-demo.cn-beijing.maas.aliyuncs.com/  ",
            "model": "  qwen-audio-3.1-tts-flash  ",
            "voice": "  longanhuan_v3.1  ",
            "format": "mp3",
            "speed": 1,
            "timeout": 120,
            "api_key": "  sk-test-key  ",
            "clear_key": False,
        },
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["base_url"] == "https://ws-demo.cn-beijing.maas.aliyuncs.com"
    assert body["model"] == "qwen-audio-3.1-tts-flash"
    assert body["voice"] == "longanhuan_v3.1"
    assert configuration("speech", db)["api_key"] == "sk-test-key"

def test_task_efforts_round_trip_and_validation(client, db, teacher):
    db.get(User, teacher["id"]).role = "admin"
    db.commit()
    url = "/api/teacher/services/authoring"
    headers = teacher["headers"]
    assert client.get(url, headers=headers).json()["task_efforts"] == {}
    data = dict(expected_revision=0, base_url="", model="writer", vision_model="vision", effort="high")
    for invalid in ({"unknown": "low"}, {"plan": "bogus"}):
        assert client.put(url, json={**data, "task_efforts": invalid}, headers=headers).status_code == 422
    tasks = {"plan": "none", "coding": "low", "knowledge": "minimal", "code_compare": "medium"}
    assert client.put(url, json={**data, "task_efforts": tasks}, headers=headers).status_code == 200
    assert client.get(url, headers=headers).json()["task_efforts"] == tasks
    assert config.settings(db)["effort"] == "high"
    assert config.settings(db)["task_efforts"] == tasks
    assert client.put(url, json={**data, "expected_revision": 1, "task_efforts": {}}, headers=headers).json()["task_efforts"] == {}
