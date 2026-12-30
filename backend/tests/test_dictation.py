import base64
import io
import json
import wave

import httpx
import pytest
from sqlalchemy.orm import sessionmaker

from app import dictation


@pytest.fixture
def connect(monkeypatch, db, client):
    monkeypatch.setattr(dictation, "SessionLocal", sessionmaker(db.get_bind()))
    monkeypatch.setattr(dictation, "asr_connection", lambda db: ("https://dashscope.aliyuncs.com", dictation.ASR_MODEL, "secret"))
    return lambda: client.websocket_connect("/api/teacher/dictation", headers={"Origin": "http://testserver"})


def test_teacher_dictation_preserves_tail_and_replaces_partial(connect, teacher, monkeypatch):
    calls = []
    async def recognize(client, model, pcm):
        calls.append(len(pcm))
        return ["请改", "请改成单选。", "难度低一点。"][len(calls) - 1]

    monkeypatch.setattr(dictation, "recognize", recognize)
    token = teacher["headers"]["Authorization"].split()[1]
    with connect() as ws:
        ws.send_text(token)
        assert ws.receive_json()["type"] == "ready"
        with connect() as second:
            second.send_text(token)
            assert "录音" in second.receive_json()["message"]
        for _ in range(19):
            ws.send_bytes(b"\x30\x04" * 1600)
        assert ws.receive_json()["text"] == "请改"
        for _ in range(4):
            ws.send_bytes(bytes(3200))
        assert ws.receive_json()["text"] == "请改成单选。"
        ws.send_bytes(b"\x30\x04" * 1192)
        ws.send_text("stop")
        assert ws.receive_json()["text"] == "请改成单选。难度低一点。"
        assert ws.receive_json() == {"type": "done", "text": "请改成单选。难度低一点。"}
    assert calls == [18 * 3200, 23 * 3200, 2384]
    assert not dictation._active


def test_dictation_no_student_or_invalid_session(connect, student):
    for key in [student["headers"]["Authorization"].split()[1], "unknown"]:
        with connect() as ws:
            ws.send_text(key)
            assert ws.receive_json()["type"] == "error"


def test_dictation_no_speech_and_error_dont_leak_secrets(connect, teacher, monkeypatch):
    async def fail(*args):
        raise RuntimeError("secret")

    monkeypatch.setattr(dictation, "recognize", fail)
    for sample in [bytes(3200), b"\x30\x04" * 1600]:
        with connect() as ws:
            ws.send_text(teacher["headers"]["Authorization"].split()[1])
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(sample)
            ws.send_text("stop")
            result = ws.receive_json()
            if any(sample):
                assert result["type"] == "error" and "secret" not in result["message"]
            else:
                assert result == {"type": "done", "text": ""}


def test_noise_is_not_a_failed_recording(connect, teacher, monkeypatch):
    responses = [
        httpx.Response(400, json={"code": "CLIENT_ERROR", "message": "ASR_RESPONSE_HAVE_NO_WORDS"}),
        httpx.Response(200, json={"output": {"sentence": {"text": "改成基础题。"}}}),
        httpx.Response(400, json={"code": "CLIENT_ERROR", "message": "ASR_RESPONSE_HAVE_NO_WORDS"}),
    ]

    async def reply(*args, **kwargs):
        result = responses.pop(0)
        result.request = httpx.Request("POST", "https://example.org")
        return result

    monkeypatch.setattr(httpx.AsyncClient, "post", reply)
    with connect() as ws:
        ws.send_text(teacher["headers"]["Authorization"].split()[1])
        assert ws.receive_json()["type"] == "ready"
        for _ in range(3):
            for _ in range(4):
                ws.send_bytes(b"\x30\x04" * 1600)
            for _ in range(4):
                ws.send_bytes(bytes(3200))
        ws.send_text("stop")
        assert ws.receive_json() == {"type": "text", "text": "改成基础题。"}
        assert ws.receive_json() == {"type": "done", "text": "改成基础题。"}
    assert not responses


def test_long_phrase_is_finalized_without_cutting_a_word(connect, teacher, monkeypatch):
    calls = []
    segments = iter(["开发。", "发环境和", "编程", "开发环境和编程基础。", "再来一道。"])
    frames = [bytes((i, 4)) * 1600 for i in range(106)] + [bytes(3200)] * 4

    async def recording(socket):
        # Replay an utterance without waiting for real-time capture.
        for frame in frames:
            yield frame
        yield b"\x30\x04" * 130

    async def decode(client, model, pcm):
        calls.append(pcm)
        return next(segments)

    monkeypatch.setattr(dictation, "frames", recording)
    monkeypatch.setattr(dictation, "recognize", decode)
    with connect() as ws:
        ws.send_text(teacher["headers"]["Authorization"].split()[1])
        assert ws.receive_json()["type"] == "ready"
        for text in ("开发。", "开发。发环境和", "开发。发环境和编程", "开发环境和编程基础。"):
            assert ws.receive_json() == {"type": "text", "text": text}
        for kind in ("text", "done"):
            assert ws.receive_json() == {"type": kind, "text": "开发环境和编程基础。再来一道。"}
    # Provisional requests consume at most one extra copy of the recording.
    assert b"".join(calls[:3]) == b"".join(frames[:98])
    assert calls[3] == b"".join(frames)
    assert len(calls[4]) == 260


def test_lost_final_keeps_preview_without_sending_it(connect, teacher, monkeypatch):
    results = iter(["请补充", ""])

    async def decode(*args):
        return next(results)

    monkeypatch.setattr(dictation, "recognize", decode)
    with connect() as ws:
        ws.send_text(teacher["headers"]["Authorization"].split()[1])
        assert ws.receive_json()["type"] == "ready"
        for _ in range(19):
            ws.send_bytes(b"\x30\x04" * 1600)
        ws.send_text("stop")
        assert ws.receive_json()["text"] == "请补充"
        msg = ws.receive_json()
        assert msg["type"] == "error" and "核对" in msg["message"]


def test_bad_request_does_not_hide_as_silence(connect, teacher, monkeypatch):
    async def fail(*args, **kwargs):
        return httpx.Response(400, json={"code": "CLIENT_ERROR", "message": "private"},
                              request=httpx.Request("POST", "https://example.org"))

    monkeypatch.setattr(httpx.AsyncClient, "post", fail)
    with connect() as ws:
        ws.send_text(teacher["headers"]["Authorization"].split()[1])
        assert ws.receive_json()["type"] == "ready"
        ws.send_bytes(b"\x30\x04" * 1600)
        ws.send_text("stop")
        error = ws.receive_json()
        assert error["type"] == "error" and "百炼" in error["message"] and "private" not in error["message"]


def test_bailian_wav_format():
    import asyncio

    def reply(request):
        body = json.loads(request.content)
        audio = body["input"]["messages"][0]["content"][0]["input_audio"]["data"]
        with wave.open(io.BytesIO(base64.b64decode(audio.split(",")[1])), "rb") as wav:
            assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (16000, 1, 2)
        return httpx.Response(200, json={"output": {"sentence": {"text": "改写"}}})

    async def check():
        async with httpx.AsyncClient(transport=httpx.MockTransport(reply), base_url="https://example.org") as client:
            assert await dictation.recognize(client, dictation.ASR_MODEL, bytes(3200)) == "改写"
    asyncio.run(check())
