"""Narration audio: approval gate, reuse, invalidation, container format, transcoding and streaming.

The speech engine is a seam: no test talks to a real TTS service.
"""
import io
import subprocess
import wave

import pytest

from app.narration import audio, tts

from test_narration import url
from test_narration_generation import doc_material


def wav_bytes(seconds: float = 2.0, rate: int = 24000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x00" * int(rate * seconds))
    return buffer.getvalue()


@pytest.fixture(autouse=True)
def engine(monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_VOICE", "Meilin")
    monkeypatch.setenv("REBORN_TTS_MODEL", "zonos3-mini")
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    spoken = []

    def fake_synthesize(text, *, settings_override=None):
        spoken.append(text)
        return b"ID3" + b"\x00" * 2048

    monkeypatch.setattr(tts, "synthesize", fake_synthesize)
    return spoken


@pytest.fixture
def wav_engine(engine, monkeypatch):
    monkeypatch.setenv("REBORN_TTS_FORMAT", "wav")
    monkeypatch.setattr(tts, "synthesize", lambda text, **kwargs: wav_bytes(2.0))
    monkeypatch.setattr("app.narration.service.model_client.chat", lambda *a, **k: {
        "raw": {}, "text": "这一页讲变量。", "bridge_in": "", "anchors": [], "usage": {}, "model": "x"})


def approved_page(client, classroom, teacher, material, page_no=1):
    assert client.post(url(classroom, material, f"/{page_no}/generate"), json=None, headers=teacher["headers"]).status_code == 200
    assert client.post(url(classroom, material, f"/{page_no}/accept"), headers=teacher["headers"]).status_code == 200


def test_draft_wording_is_never_spoken(client, db, classroom, teacher, monkeypatch, engine):
    monkeypatch.setattr("app.narration.service.model_client.chat", lambda *a, **k: {
        "raw": {}, "text": "这一页讲变量。", "bridge_in": "", "anchors": [], "usage": {}, "model": "deepseek-flash"})
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    assert client.post(url(classroom, material, "/1/generate"), json=None, headers=teacher["headers"]).status_code == 200
    refused = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert refused.status_code == 409
    assert "已接受" in refused.json()["detail"]
    assert engine == []


def test_approved_page_is_synthesized_once_and_reused(client, db, classroom, teacher, monkeypatch, engine):
    monkeypatch.setattr("app.narration.service.model_client.chat", lambda *a, **k: {
        "raw": {}, "text": "这一页讲变量。", "bridge_in": "", "anchors": [], "usage": {}, "model": "deepseek-flash"})
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    first = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert first.status_code == 200, first.text
    assert first.json()["reused"] is False and first.json()["key"].startswith("narrations/")
    assert first.json()["seconds"] == max(1, round(len("这一页讲变量。") / 4.2))

    second = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert second.json()["reused"] is True
    assert len(engine) == 1, "同一措辞不该重复合成"

    status = client.get(url(classroom, material, "/audio"), headers=teacher["headers"]).json()
    assert status["available"] is True and status["voice"] == "Meilin"
    assert status["pages"][0]["ready"] is True


def test_changing_approved_wording_invalidates_the_recording(client, db, classroom, teacher, monkeypatch, engine):
    monkeypatch.setattr("app.narration.service.model_client.chat", lambda *a, **k: {
        "raw": {}, "text": "这一页讲变量。", "bridge_in": "", "anchors": [], "usage": {}, "model": "deepseek-flash"})
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)
    assert client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"]).status_code == 200

    assert client.put(url(classroom, material, "/1"), json={"text": "换成新的说法。"}, headers=teacher["headers"]).status_code == 200
    status = client.get(url(classroom, material, "/audio"), headers=teacher["headers"]).json()
    assert status["pages"][0]["ready"] is False, "文本改了，旧音频必须失效"

    again = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert again.status_code == 200, again.text
    assert again.json()["key"] != status["pages"][0].get("key")
    assert len(engine) == 2


def test_missing_engine_makes_audio_unavailable(client, db, classroom, teacher, monkeypatch):
    monkeypatch.delenv("REBORN_TTS_BASE_URL", raising=False)
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    refused = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert refused.status_code == 409
    assert "未配置语音合成服务" in refused.json()["detail"]
    status = client.get(url(classroom, material, "/audio"), headers=teacher["headers"]).json()
    assert status["available"] is False


def test_students_stream_only_approved_audio(client, db, classroom, teacher, student, monkeypatch, engine):
    monkeypatch.setattr("app.narration.service.model_client.chat", lambda *a, **k: {
        "raw": {}, "text": "这一页讲变量。", "bridge_in": "", "anchors": [], "usage": {}, "model": "deepseek-flash"})
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    student_url = f"/api/materials/{material.id}/narrations/1/audio?classroom_id={classroom['id']}"
    assert client.get(student_url, headers=student["headers"]).status_code == 404

    approved_page(client, classroom, teacher, material)
    assert client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"]).status_code == 200
    streamed = client.get(student_url, headers=student["headers"])
    assert streamed.status_code == 200
    assert streamed.headers["content-type"] == "audio/mpeg"
    assert streamed.content.startswith(b"ID3")


def test_wav_format_drives_key_suffix_content_type_and_duration(client, db, classroom, teacher, student, wav_engine, monkeypatch):
    # Verify the untranscoded container contract on hosts with or without lame/ffmpeg.
    monkeypatch.setenv("REBORN_TTS_TRANSCODE", "off")
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    made = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert made.status_code == 200, made.text
    assert made.json()["key"].endswith(".wav")
    # 2 秒的 wav 不该再按字符数估成 1 秒。
    assert made.json()["seconds"] == 2

    teacher_stream = client.get(url(classroom, material, "/1/audio/file"), headers=teacher["headers"])
    assert teacher_stream.status_code == 200
    assert teacher_stream.headers["content-type"] == "audio/wav"
    assert teacher_stream.headers["cache-control"] == "private, no-store"
    assert teacher_stream.content[:4] == b"RIFF"

    student_stream = client.get(f"/api/materials/{material.id}/narrations/1/audio?classroom_id={classroom['id']}",
                               headers=student["headers"])
    assert student_stream.status_code == 200
    assert student_stream.headers["content-type"] == "audio/wav"
    assert student_stream.headers["cache-control"] == "private, no-store"
    assert "narration-" in student_stream.headers["content-disposition"]
    assert student_stream.headers["content-disposition"].endswith('.wav"') or ".wav" in student_stream.headers["content-disposition"]


def test_unknown_format_falls_back_to_mp3(monkeypatch):
    monkeypatch.setenv("REBORN_TTS_FORMAT", "speex")
    assert audio.audio_key(1, 2, "a" * 40).endswith(".mp3")
    assert audio.media_type("narrations/1/2-abc.mp3") == "audio/mpeg"


def test_wav_header_without_byte_rate_falls_back_to_estimate():
    assert audio._duration_seconds("一" * 42, b"RIFFxxxxWAVE") == 10
    assert audio._duration_seconds("一" * 42, None) == 10


def test_streamed_mp3_uses_final_decoded_duration(monkeypatch):
    monkeypatch.setattr(audio.shutil, "which", lambda name: "ffmpeg")
    monkeypatch.setattr(tts, "synthesize", lambda *a, **kw: b"mp3 frames")

    def decode(command, **kwargs):
        assert command[command.index("-protocol_whitelist") + 1] == "pipe"
        assert command[command.index("-i") + 1] == "pipe:0"
        assert kwargs["input"] == b"mp3 frames" and kwargs["timeout"] > 0
        return subprocess.CompletedProcess(
            command, 0, stdout=b"out_time_us=10500\nprogress=continue\nout_time_us=3912100\nprogress=end\n"
        )

    monkeypatch.setattr(audio.subprocess, "run", decode)
    assert audio.synthesize_audio_bytes("一" * 42, {"format": "mp3"}) == (b"mp3 frames", "mp3", 4)


@pytest.mark.parametrize("output", [None, b"out_time_us=3000000\nprogress=continue", b"out_time_us=N/A\nprogress=end"])
def test_unavailable_mp3_duration_preserves_estimate(monkeypatch, output):
    def decode(command, **kwargs):
        if output is None:
            raise subprocess.TimeoutExpired(command, 12)
        return subprocess.CompletedProcess(command, 0, stdout=output)

    monkeypatch.setattr(audio.shutil, "which", lambda name: "ffmpeg")
    monkeypatch.setattr(audio.subprocess, "run", decode)
    assert audio._duration_seconds("一" * 42, b"frames", "mp3") == 10
    monkeypatch.setattr(audio.shutil, "which", lambda name: None)
    assert audio._duration_seconds("一" * 42, b"frames", "mp3") == 10


def test_wav_is_transcoded_to_mp3_when_ffmpeg_exists(client, db, classroom, teacher, student, wav_engine, monkeypatch):
    captured = {}

    def fake_mp3(data: bytes) -> bytes:
        captured["source_bytes"] = len(data)
        return b"ID3\x04" + b"\x00" * 3000

    monkeypatch.setattr(audio, "_to_mp3", fake_mp3)
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    made = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert made.status_code == 200, made.text
    assert made.json()["key"].endswith(".mp3")
    assert made.json()["seconds"] == 2, "时长要在转码前从 wav 头取，转成 mp3 后就没有头了"
    assert captured["source_bytes"] > 1000

    streamed = client.get(f"/api/materials/{material.id}/narrations/1/audio?classroom_id={classroom['id']}",
                          headers=student["headers"])
    assert streamed.status_code == 200
    assert streamed.headers["content-type"] == "audio/mpeg"
    assert streamed.content.startswith(b"ID3")


def test_without_ffmpeg_the_original_container_is_kept(client, db, classroom, teacher, wav_engine, monkeypatch):
    monkeypatch.setattr(audio.shutil, "which", lambda name: None)
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    made = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert made.status_code == 200, made.text
    assert made.json()["key"].endswith(".wav"), "没有 ffmpeg 时不能假装发了 mp3"
    assert made.json()["seconds"] == 2


def test_transcode_can_be_switched_off(client, db, classroom, teacher, wav_engine, monkeypatch):
    monkeypatch.setenv("REBORN_TTS_TRANSCODE", "off")
    called = []
    monkeypatch.setattr(audio, "_to_mp3", lambda data: called.append(1) or b"ID3")
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    made = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert made.json()["key"].endswith(".wav")
    assert called == []


def test_failed_transcode_falls_back_instead_of_losing_the_recording(client, db, classroom, teacher, wav_engine, monkeypatch):
    def boom(_data: bytes) -> bytes | None:
        return None

    monkeypatch.setattr(audio, "_to_mp3", boom)
    material = doc_material(db, classroom, "一" * 300)
    db.commit()
    approved_page(client, classroom, teacher, material)

    made = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert made.status_code == 200
    assert made.json()["key"].endswith(".wav"), "转码失败要保留原音频，而不是让整页失败"
