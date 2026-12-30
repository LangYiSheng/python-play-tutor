"""TTS 协议适配：DeepSeek 的 /v1/tools/tts 与 OpenAI 的 /v1/audio/speech 请求形状不同。"""
import base64
from contextlib import contextmanager
import io
import json
import wave

import pytest

from app.narration import tts


class Gateway:
    """A compatible endpoint may still send one JSON result, even with SSE requested."""

    @contextmanager
    def stream(self, method, url, **kwargs):
        assert method == "POST" and kwargs["headers"]["X-DashScope-SSE"] == "enable"
        result = self.post(url, **kwargs)
        yield tts.httpx.Response(result.status_code, json=result.json())


def _event(data=b"", reason="null", **kwargs):
    audio = {"data": base64.b64encode(data).decode("ascii"), **kwargs}
    return "event:result\ndata:" + json.dumps({"output": {"audio": audio, "finish_reason": reason}}) + "\n\n"


def test_qwen_consumes_audio_events_without_fetching_the_result_link(monkeypatch):
    expected = wav_bytes(0.3)
    heard = []

    def send(request):
        assert request.method == "POST"
        assert request.headers["X-DashScope-SSE"] == "enable"
        heard.append(request.url.host)
        if len(heard) == 1:
            return tts.httpx.Response(429)
        data = _event() + _event(expected[:202]) + _event(expected[202:]) + _event(reason="stop", url="http://localhost")
        return tts.httpx.Response(200, headers={"Content-Type": "text/event-stream;charset=utf-8"}, text=data)

    original = tts.httpx.Client
    monkeypatch.setattr(tts.httpx, "Client", lambda **kw: original(transport=tts.httpx.MockTransport(send), **kw))
    monkeypatch.setattr(tts, "_sleep", lambda _: None)
    config = dict(protocol="dashscope", base_url="https://voice.invalid", format="wav", api_key="k",
                  model="qwen-audio-3.1-tts-flash", voice="longanhuan_v3.1", speed=1, timeout=30)
    assert tts.synthesize("请讲解切片。", settings_override=config) == expected
    assert heard == ["voice.invalid", "voice.invalid"]


@pytest.mark.parametrize("tail", [
    "", "data: [DONE]\n", "data: bad json\n", "event:error\ndata: private\n", 'data: {"code":"Invalid"}\n',
    'data: {"output":{"audio":{"data":"#"}}}\n', _event(reason="length"), _event(reason="stop") + _event(b"x"),
])
def test_qwen_rejects_partial_and_invalid_audio_events(tail):
    response = tts.httpx.Response(200, text=_event(wav_bytes(0.1)) + tail)
    with pytest.raises(tts.SpeechFailed) as error:
        tts._qwen_audio(response)
    assert "private" not in str(error.value)


def test_qwen_limits_the_combined_audio_size(monkeypatch):
    monkeypatch.setattr(tts, "MAX_AUDIO_DOWNLOAD_BYTES", 3000)
    response = tts.httpx.Response(200, text=_event(b"x" * 2000) + _event(b"y" * 1001, "stop"))
    with pytest.raises(tts.SpeechFailed, match="体积过大"):
        tts._qwen_audio(response)


@pytest.mark.parametrize("content_type", ["text/event-stream", "application/json"])
def test_qwen_limits_an_unterminated_record_before_reading_all_chunks(monkeypatch, content_type):
    def chunks():
        yield b"data:" + b" " * 4096
        yield b" " * 4096
        pytest.fail("read past the body limit")

    def send(request):
        return tts.httpx.Response(200, headers={"Content-Type": content_type}, content=chunks())

    original = tts.httpx.Client
    monkeypatch.setattr(tts.httpx, "Client", lambda **kw: original(transport=tts.httpx.MockTransport(send), **kw))
    monkeypatch.setattr(tts, "MAX_AUDIO_DOWNLOAD_BYTES", 4000)
    config = dict(protocol="dashscope", base_url="https://voice.invalid", format="mp3", api_key="k",
                  model="qwen-audio-3.1-tts-flash", voice="longanhuan_v3.1", speed=1, timeout=30)
    with pytest.raises(tts.SpeechFailed, match="体积过大"):
        tts.synthesize("请讲解切片。", settings_override=config)


@pytest.mark.parametrize("payload", [
    [], {"output": "text"}, {"output": {"audio": "bad"}}, {"output": {"audio": {"data": 123}}},
    {"output": {"audio": {"data": base64.b64encode(b"a" * 600).decode() + "$"}}},
])
def test_malformed_dashscope_json_does_not_get_accepted_as_audio(payload):
    with pytest.raises(tts.SpeechFailed):
        tts._dashscope_audio({}, tts.httpx.Response(200, json=payload))


def wav_bytes(seconds: float = 1.0, rate: int = 24000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x00" * int(rate * seconds))
    return buffer.getvalue()


@pytest.fixture
def captured(monkeypatch):
    calls: list[tuple[str, dict]] = []

    class FakeResponse:
        status_code = 200
        content = wav_bytes(1.0)

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            calls.append((url, json))
            return FakeResponse()

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    return calls


def test_deepseek_protocol_sends_its_own_fields(monkeypatch, captured):
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_API_KEY", "k")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")

    audio = tts.synthesize("这一页讲变量。")

    url, body = captured[0]
    assert url.endswith("/v1/tools/tts")
    assert body == {"text": "这一页讲变量。", "voice_id": "stella", "format": "wav", "filter_markdown": False}
    assert audio[:4] == b"RIFF"


def test_deepseek_rejects_a_container_it_cannot_produce(monkeypatch, captured):
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")
    with pytest.raises(tts.SpeechFailed, match="只支持 wav/pcm"):
        tts.synthesize("x")


def test_deepseek_pcm_is_wrapped_into_wav(monkeypatch):
    payload = b"\x01\x02" * 1200  # 1200 帧 @24kHz = 50ms

    class FakeResponse:
        status_code = 200
        content = payload

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            return FakeResponse()

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "pcm")

    audio = tts.synthesize("一段话")
    assert audio[:4] == b"RIFF" and audio[8:12] == b"WAVE"
    with wave.open(io.BytesIO(audio)) as handle:
        assert handle.getframerate() == 24000
        assert handle.getnchannels() == 1
        assert handle.getnframes() == 1200


def test_truncated_wav_is_a_failure(monkeypatch):
    full = wav_bytes(1.0)

    class FakeResponse:
        status_code = 200
        content = full[: len(full) // 2]

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            return FakeResponse()

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")
    with pytest.raises(tts.SpeechFailed, match="中途断开"):
        tts.synthesize("这一页讲变量。")


def test_openai_protocol_unchanged(monkeypatch, captured):
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "openai")
    monkeypatch.delenv("REBORN_TTS_FORMAT", raising=False)

    tts.synthesize("这一页讲变量。")

    url, body = captured[0]
    assert url.endswith("/v1/audio/speech")
    assert body["input"] == "这一页讲变量。"
    assert body["response_format"] == "mp3"
    assert body["voice"] == "Meilin"


def test_status_codes_map_to_readable_errors(monkeypatch):
    def respond(status: int):
        class FakeResponse:
            content = b"{}"
            status_code = status

        class FakeClient:
            def __init__(self, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def post(self, url, headers=None, json=None):
                return FakeResponse()

        return FakeClient

    monkeypatch.setattr(tts, "_sleep", lambda _s: None)
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")
    for status, fragment in ((400, "内容审核"), (429, "并发"), (503, "繁忙"), (504, "繁忙")):
        monkeypatch.setattr(tts.httpx, "Client", respond(status))
        with pytest.raises(tts.SpeechFailed, match=fragment):
            tts.synthesize("这一页讲变量。")


def test_tts_retries_429_and_recovers(monkeypatch):
    payload = wav_bytes(1.0)
    statuses = [429, 503, 200]
    attempts = 0

    class FakeResponse:
        def __init__(self, code: int):
            self.status_code = code
            self.headers = {}
            self.content = payload if code == 200 else b"{}"

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            nonlocal attempts
            attempts += 1
            return FakeResponse(statuses.pop(0))

    monkeypatch.setattr(tts, "_sleep", lambda _s: None)
    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://api.deepseek.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "deepseek")

    audio = tts.synthesize("这一页讲变量。")
    assert attempts == 3
    assert audio[:4] == b"RIFF"


@pytest.fixture
def public_dns(monkeypatch):
    # 模拟下载不应依赖宿主机代理对 .example 域名的解析结果。
    monkeypatch.setattr(tts.socket, "getaddrinfo", lambda *args, **kwargs: [(0, 0, 0, "", ("1.1.1.1", 0))])


@pytest.mark.parametrize("delivery", ["https", "signed_http", "redirect"])
def test_dashscope_posts_native_body_and_downloads_the_audio(monkeypatch, public_dns, delivery):
    posts: list[tuple[str, dict]] = []
    downloads: list[str] = []
    payload = wav_bytes(1.0)
    https_url = "https://oss.example/audio.wav"
    signed_url = "http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a%2Fb.wav?Expires=123&Signature=a%2Bb%3D"

    class FakeResponse:
        def __init__(self, json_body=None, content=b""):
            self.status_code = 200
            self.content = content
            self._json = json_body

        def json(self):
            return self._json

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            posts.append((url, json))
            link = signed_url if delivery == "signed_http" else https_url
            return FakeResponse({"output": {"audio": {"data": "", "url": link}}})

        def get(self, url):
            downloads.append(url)
            if delivery == "redirect" and len(downloads) == 1:
                return tts.httpx.Response(302, headers={"Location": signed_url})
            return FakeResponse(content=payload)

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://workspace.cn-beijing.maas.aliyuncs.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_MODEL", "qwen-audio-3.0-tts-flash")
    monkeypatch.setenv("REBORN_TTS_VOICE", "longanhuan_v3.6")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "wav")

    audio = tts.synthesize("这一页讲变量。")

    url, body = posts[0]
    assert url == "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer"
    assert body == {"model": "qwen-audio-3.0-tts-flash",
                    "input": {"text": "这一页讲变量。", "voice": "longanhuan_v3.6",
                              "format": "wav", "sample_rate": 24000}}
    expected = [https_url] if delivery != "signed_http" else []
    if delivery != "https":
        expected.append(signed_url.replace("http://", "https://"))
    assert downloads == expected
    assert audio[:4] == b"RIFF"


def test_dashscope_rejects_a_format_or_speed_it_cannot_use(monkeypatch):
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://workspace.cn-beijing.maas.aliyuncs.com")
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "flac")
    with pytest.raises(tts.SpeechFailed, match="mp3/wav/pcm/opus"):
        tts.synthesize("x")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")
    monkeypatch.setenv("REBORN_TTS_SPEED", "3")
    with pytest.raises(tts.SpeechFailed, match=r"0\.5–2"):
        tts.synthesize("x")


def test_endpoint_accepts_a_full_dashscope_url():
    root = "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer"
    assert tts.endpoint(root, "/api/v1/services/audio/tts/SpeechSynthesizer") == root
    assert tts.endpoint("  https://workspace.cn-beijing.maas.aliyuncs.com  ", "/api/v1/services/audio/tts/SpeechSynthesizer") == root
    for base in ("https://api.deepseek.com", "https://api.deepseek.com/v1", "https://api.deepseek.com/v1/tools/tts/"):
        assert tts.endpoint(base, "/v1/tools/tts") == "https://api.deepseek.com/v1/tools/tts"


def test_dashscope_instruction_respects_model_support_and_cosyvoice_weight(monkeypatch, public_dns):
    posts: list[dict] = []
    payload = wav_bytes(1.0)

    class FakeResponse:
        def __init__(self, json_body=None, content=b""):
            self.status_code = 200
            self.content = content
            self._json = json_body

        def json(self):
            return self._json

    class FakeClient(Gateway):
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            posts.append(json)
            return FakeResponse({"output": {"audio": {"data": "", "url": "https://oss.example/a.wav"}}})

        def get(self, url):
            return FakeResponse(content=payload)

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    base = {
        "protocol": "dashscope",
        "base_url": "https://workspace.cn-beijing.maas.aliyuncs.com",
        "api_key": "k",
        "voice": "custom-v1",
        "format": "wav",
        "speed": 1.05,
        "timeout": 30,
    }

    # qwen-audio-3.1-tts-flash supports instruction + rate
    tts.synthesize(
        "这一页讲列表推导式。",
        settings_override={**base, "model": "qwen-audio-3.1-tts-flash", "instruction": "请用自然连贯的大学课堂语气朗读。"},
    )
    assert posts[-1]["input"]["instruction"] == "请用自然连贯的大学课堂语气朗读。"
    assert posts[-1]["input"]["rate"] == 1.05

    # cosyvoice-v3.5-plus trims instruction to 100 weighted chars (50 CJK chars)
    long_cjk = "流畅" * 35  # 70 CJK chars => weight 140
    tts.synthesize(
        "这一页讲函数。",
        settings_override={**base, "model": "cosyvoice-v3.5-plus", "instruction": long_cjk},
    )
    assert len(posts[-1]["input"]["instruction"]) == 50

    # cosyvoice-v2 does not support instruction -> omitted cleanly
    tts.synthesize(
        "这一页讲循环。",
        settings_override={**base, "model": "cosyvoice-v2", "instruction": "请自然朗读"},
    )
    assert "instruction" not in posts[-1]["input"]

    # blank instruction -> omitted even on supported model
    tts.synthesize(
        "这一页讲异常。",
        settings_override={**base, "model": "qwen-audio-3.1-tts-flash", "instruction": "   "},
    )
    assert "instruction" not in posts[-1]["input"]


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://oss.example/audio.wav",
        "http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com.example/audio.wav",
        "http://another-bucket.oss-cn-beijing.aliyuncs.com/audio.wav",
        "http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com:8000/audio.wav",
        "http://user@dashscope-result-bj.oss-cn-beijing.aliyuncs.com/audio.wav",
        "https://127.0.0.1/audio.wav",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/audio.wav",
        "https://localhost/audio.wav",
        "https://user:pass@oss.example/audio.wav",
        "file:///etc/passwd",
    ],
)
def test_dashscope_audio_download_blocks_ssrf_urls(monkeypatch, bad_url):
    get_called = False

    class FakeResponse:
        status_code = 200
        content = b""

        def json(self):
            return {"output": {"audio": {"data": "", "url": bad_url}}}

    class FakeClient(Gateway):
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            return FakeResponse()

        def get(self, url):
            nonlocal get_called
            get_called = True
            return FakeResponse()

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    base = {
        "protocol": "dashscope",
        "base_url": "https://workspace.cn-beijing.maas.aliyuncs.com",
        "api_key": "k",
        "model": "qwen-audio-3.1-tts-flash",
        "voice": "longshu_v3.1",
        "format": "wav",
        "speed": 1.0,
        "timeout": 30,
    }
    with pytest.raises(tts.SpeechFailed, match=r"不安全|本机或内网"):
        tts.synthesize("测试 SSRF 拦截", settings_override=base)
    assert get_called is False


def test_dashscope_result_upgrade_still_checks_dns(monkeypatch):
    monkeypatch.setattr(tts.socket, "getaddrinfo", lambda *args, **kwargs: [(0, 0, 0, "", ("10.0.0.1", 0))])
    with pytest.raises(tts.SpeechFailed, match="解析为内网"):
        tts._validate_audio_download_url("http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/audio.wav")


def test_dashscope_audio_download_blocks_unsafe_redirect(monkeypatch, public_dns):
    class FakeResponse:
        def __init__(self, status_code=200, json_body=None, headers=None):
            self.status_code = status_code
            self.headers = headers or {}
            self.content = b""
            self._json = json_body

        def json(self):
            return self._json

    class FakeClient(Gateway):
        def __init__(self, **kwargs):
            assert kwargs.get("follow_redirects") is False or kwargs == {"timeout": 30}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            return FakeResponse(200, {"output": {"audio": {"data": "", "url": "https://oss.example/a.wav"}}})

        def get(self, url):
            return FakeResponse(302, headers={"Location": "http://127.0.0.1:8080/internal"})

    monkeypatch.setattr(tts.httpx, "Client", FakeClient)
    base = {
        "protocol": "dashscope",
        "base_url": "https://workspace.cn-beijing.maas.aliyuncs.com",
        "api_key": "k",
        "model": "qwen-audio-3.1-tts-flash",
        "voice": "longshu_v3.1",
        "format": "wav",
        "speed": 1.0,
        "timeout": 30,
    }
    with pytest.raises(tts.SpeechFailed, match=r"不安全|本机或内网"):
        tts.synthesize("测试重定向拦截", settings_override=base)
