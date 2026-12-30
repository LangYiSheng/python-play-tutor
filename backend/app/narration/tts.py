"""Server-side speech synthesis for approved narration.

Only teacher-approved wording may be spoken, and the audio is invalidated as soon as the
wording changes — the voice must never say something the teacher did not review.

The request shape is selected by `REBORN_TTS_PROTOCOL`:

- `openai` (default): `POST /v1/audio/speech` with `{model, input, voice, response_format, speed}`.
- `deepseek`: `POST /v1/tools/tts` with `{text, voice_id, format, filter_markdown}`. DeepSeek
  has no speed control, only two voices (stella/tide) and returns wav (or raw pcm).
- `dashscope`: native SpeechSynthesizer. Qwen Audio 3.1 sends sound in the response,
  without needing a second connection to download a signed URL.

Weights for a self-hosted engine are fetched outside the image; nothing is baked in.
"""

import base64
import ipaddress
import json
import random
import socket
import time
from collections.abc import Iterator
from typing import cast
from urllib.parse import urljoin, urlsplit

import httpx
from sqlalchemy.orm import Session

from .contracts import SpeechSettings
from .client import transport_reason
from .defaults import environment_protocol

DEEPSEEK_FORMATS = {"wav", "pcm"}
DASHSCOPE_FORMATS = {"mp3", "wav", "pcm", "opus"}
DASHSCOPE_SAMPLE_RATE = 24000
DASHSCOPE_RESULT_HOST = "dashscope-result-bj.oss-cn-beijing.aliyuncs.com"
MAX_TTS_RETRIES = 3
TTS_RETRY_DELAYS = (0.8, 1.8, 3.2)
NO_RETRY_TRANSPORT = (httpx.LocalProtocolError, httpx.UnsupportedProtocol, httpx.InvalidURL)
MAX_AUDIO_DOWNLOAD_BYTES = 32 * 1024 * 1024
MAX_AUDIO_REDIRECTS = 3


def _sleep(seconds: float) -> None:
    if seconds > 0:
        time.sleep(seconds)


def _retry_delay(response: httpx.Response | None, attempt: int) -> float:
    base = TTS_RETRY_DELAYS[min(attempt, len(TTS_RETRY_DELAYS) - 1)]
    headers = getattr(response, "headers", None) if response is not None else None
    raw = (headers.get("retry-after") or "").strip() if headers else ""
    if raw:
        try:
            base = min(6.0, max(0.3, float(raw)))
        except ValueError:
            pass
    return base + random.uniform(0.05, 0.25)


class SpeechUnavailable(RuntimeError):
    """No TTS endpoint configured; the feature is unavailable rather than degraded."""


class SpeechFailed(RuntimeError):
    """The engine answered but the audio cannot be used."""


def settings(db: Session | None = None) -> SpeechSettings:
    from ..service_connections import configuration
    from ..model_catalog import speech_config
    return cast(SpeechSettings, speech_config(db, configuration("speech", db)))


def protocol(db: Session | None = None) -> str:
    return settings(db)["protocol"]


def unavailable_reason(db: Session | None = None) -> str | None:
    if not settings(db)["base_url"]:
        return "未配置语音合成服务，讲解音频不可用"
    return None


def endpoint(base_url: str, path: str) -> str:
    """Accept a service root, /v1 root or complete supported speech endpoint."""
    root = base_url.strip().rstrip("/")
    for suffix in ("/api/v1/services/audio/tts/SpeechSynthesizer", "/v1/tools/tts", "/v1/audio/speech", "/v1"):
        if root.endswith(suffix):
            root = root[:-len(suffix)]
            break
    return root + path


def supports_dashscope_instruction(model: str) -> bool:
    """Qwen-Audio-TTS 3.x and CosyVoice v3.5 accept natural-language `instruction` on cloned voices."""
    low = (model or "").strip().lower()
    return low.startswith(("qwen-audio-3.", "cosyvoice-v3.5"))


def _trim_weighted_instruction(text: str, max_weight: int = 100) -> str:
    """CosyVoice counts CJK chars as weight 2 and ASCII as 1, capped at 100."""
    out: list[str] = []
    weight = 0
    for ch in text:
        w = 2 if ord(ch) >= 0x2E80 else 1
        if weight + w > max_weight:
            break
        out.append(ch)
        weight += w
    return "".join(out).strip()


def _request(config: SpeechSettings, text: str) -> tuple[str, dict[str, object]]:
    """Path + body for the configured protocol; unsupported knobs are dropped, not ignored silently."""
    if config["format"] and config["format"] not in {"wav", "pcm"} and config.get("protocol", environment_protocol()) == "deepseek":
        raise SpeechFailed(f"DeepSeek 语音只支持 wav/pcm，当前配置为 {config['format']}")
    if config.get("protocol", environment_protocol()) == "deepseek":
        return "/v1/tools/tts", {
            "text": text,
            # Our prompts forbid Markdown; leaving the filter on would also mangle code
            # identifiers such as `PCA(n_components=0.95)` or `**kwargs`.
            "voice_id": config["voice"],
            "format": config["format"] if config["format"] in DEEPSEEK_FORMATS else "wav",
            "filter_markdown": False,
        }
    if config.get("protocol", environment_protocol()) == "dashscope":
        if config["format"] not in DASHSCOPE_FORMATS:
            raise SpeechFailed(f"阿里语音不支持 {config['format']}，请改用 mp3/wav/pcm/opus")
        if not 0.5 <= config["speed"] <= 2:
            raise SpeechFailed("阿里语音语速只支持 0.5–2")
        speech: dict[str, object] = {"text": text, "voice": config["voice"],
                                        "format": config["format"], "sample_rate": DASHSCOPE_SAMPLE_RATE}
        if config["speed"] != 1:
            speech["rate"] = config["speed"]
        raw_instruction = str(config.get("instruction") or "").strip()
        if raw_instruction and supports_dashscope_instruction(config["model"]):
            speech["instruction"] = (
                _trim_weighted_instruction(raw_instruction, 100)
                if config["model"].strip().lower().startswith("cosyvoice-v3.5")
                else raw_instruction[:200]
            )
        return "/api/v1/services/audio/tts/SpeechSynthesizer", {"model": config["model"], "input": speech}
    return "/v1/audio/speech", {
        "model": config["model"],
        "voice": config["voice"],
        "input": text,
        "response_format": config["format"],
        "speed": config["speed"],
    }


def _qwen_chunks(response: httpx.Response) -> Iterator[bytes]:
    """Limit the decoded wire body before buffering even a single event or JSON value."""
    size = 0
    for chunk in response.iter_bytes():
        size += len(chunk)
        if size > MAX_AUDIO_DOWNLOAD_BYTES * 2:
            raise SpeechFailed("语音合成返回的音频体积过大")
        yield chunk


def _qwen_audio(response: httpx.Response) -> bytes:
    """Each data event contains an independently encoded audio fragment or metadata."""
    audio = bytearray()
    stopped = False
    for line in httpx.Response(200, content=_qwen_chunks(response)).iter_lines():
        if line.startswith("event:") and line[6:].strip() == "error":
            raise SpeechFailed("百炼未能完成本页语音合成，请重试")
        if not line.startswith("data:"):
            continue
        raw = line[5:].strip()
        if raw == "[DONE]":
            break
        try:
            event = json.loads(raw)
            if not isinstance(event, dict) or event.get("code") or not isinstance(event.get("output"), dict):
                raise SpeechFailed("百炼未能完成本页语音合成，请重试")
            output = event["output"]
            fragment = output.get("audio", {})
            if not isinstance(fragment, dict) or not isinstance(fragment.get("data", ""), str):
                raise ValueError
            encoded = fragment.get("data", "")
            if encoded:
                if stopped:
                    raise SpeechFailed("语音合成返回了乱序音频，请重试")
                audio.extend(base64.b64decode(encoded, validate=True))
                if len(audio) > MAX_AUDIO_DOWNLOAD_BYTES:
                    raise SpeechFailed("语音合成返回的音频体积过大")
            reason = output.get("finish_reason")
            if reason == "stop":
                stopped = True
            elif reason not in (None, "", "null"):
                raise SpeechFailed("语音合成中途断开，音频不完整，请重试")
        except (ValueError, RecursionError) as exc:
            raise SpeechFailed("语音合成返回的音频数据无法解码") from exc
    if not stopped:
        raise SpeechFailed("语音合成中途断开，音频不完整，请重试")
    return bytes(audio)


def synthesize(text: str, *, settings_override: SpeechSettings | None = None) -> bytes:
    """Return audio bytes for one page; the caller decides where to store them."""
    config = settings_override or settings()
    base_url = (config["base_url"] or "").strip()
    if not base_url:
        raise SpeechUnavailable("未配置语音合成服务")
    path, body = _request(config, text)
    headers = {"Content-Type": "application/json"}
    dashscope = config.get("protocol", environment_protocol()) == "dashscope"
    streamed = dashscope and config["model"].strip().lower().startswith("qwen-audio-3.1-tts-")
    if streamed:
        headers["X-DashScope-SSE"] = "enable"
    api_key = (config["api_key"] or "").strip()
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    attempt = 0
    while True:
        direct_audio = None
        try:
            with httpx.Client(timeout=config["timeout"]) as client:
                url = endpoint(base_url, path)
                if streamed:
                    with client.stream("POST", url, headers=headers, json=body) as response:
                        if response.status_code == 200:
                            if response.headers.get("content-type", "").lower().startswith("text/event-stream"):
                                direct_audio = _qwen_audio(response)
                            else:
                                # Some compatible gateways ignore the SSE header and return JSON.
                                response = httpx.Response(200, content=b"".join(_qwen_chunks(response)))
                else:
                    response = client.post(url, headers=headers, json=body)
        except httpx.HTTPError as exc:
            if not isinstance(exc, NO_RETRY_TRANSPORT) and attempt < MAX_TTS_RETRIES:
                _sleep(_retry_delay(None, attempt))
                attempt += 1
                continue
            raise SpeechFailed(f"语音合成{transport_reason(exc)}") from exc
        if response.status_code in {401, 403}:
            raise SpeechFailed(f"语音合成服务鉴权失败（HTTP {response.status_code}）")
        if response.status_code == 400:
            raise SpeechFailed("语音合成服务拒绝了请求（HTTP 400），请核对参数及内容审核要求")
        if (response.status_code == 429 or response.status_code >= 500) and attempt < MAX_TTS_RETRIES:
            _sleep(_retry_delay(response, attempt))
            attempt += 1
            continue
        if response.status_code == 429:
            raise SpeechFailed("语音合成受到限流（HTTP 429），请稍后重试或降低并发")
        if response.status_code in {503, 504}:
            raise SpeechFailed(f"语音合成服务暂时无法完成请求（HTTP {response.status_code}），请检查服务是否繁忙")
        if response.status_code != 200:
            raise SpeechFailed(f"语音合成服务返回 {response.status_code}")
        break
    if direct_audio is not None:
        audio = direct_audio
    elif dashscope:
        audio = _dashscope_audio(config, response)
    else:
        audio = response.content
    if len(audio) < 512:
        raise SpeechFailed("语音合成返回的音频为空或过短")
    if config["format"] == "pcm":
        audio = _wrap_pcm(audio)
    if config["format"] == "wav":
        audio = _normalise_wav(audio)
    return audio


def _is_non_public_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def _validate_audio_download_url(url: str) -> str:
    """Validate DashScope-returned audio URLs against SSRF (HTTPS-only, no userinfo, no private/loopback hosts)."""
    raw = str(url or "").strip()
    if not raw:
        raise SpeechFailed("语音合成没有返回音频")
    try:
        parts = urlsplit(raw)
        scheme = parts.scheme.lower()
        host = (parts.hostname or "").lower()
        _ = parts.port
    except ValueError as exc:
        raise SpeechFailed("语音合成返回的音频地址格式无效") from exc
    # 百炼可能返回 HTTP 签名链接。仅匹配完整的北京结果域名，不接受额外端口或凭据。
    if scheme == "http" and parts.netloc.lower() == DASHSCOPE_RESULT_HOST:
        parts = parts._replace(scheme="https")
        raw = parts.geturl()
    if parts.scheme != "https" or not host or parts.username is not None or parts.password is not None:
        raise SpeechFailed("语音合成返回的音频地址不安全")
    if host == "localhost" or host.endswith(".localhost"):
        raise SpeechFailed("语音合成返回的音频地址不允许指向本机或内网")
    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        ip_obj = None
    if ip_obj is not None:
        if _is_non_public_ip(ip_obj):
            raise SpeechFailed("语音合成返回的音频地址不允许指向本机或内网")
        return raw
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return raw
    for info in infos:
        addr = info[4][0]
        try:
            resolved = ipaddress.ip_address(addr)
        except ValueError:
            continue
        if _is_non_public_ip(resolved):
            raise SpeechFailed("语音合成返回的音频地址解析为内网或回环地址，已拦截")
    return raw


def _dashscope_audio(config: SpeechSettings, response: httpx.Response) -> bytes:
    """阿里百炼非流式返回 JSON：优先 base64 数据，否则下载 24 小时有效的音频 URL。"""
    try:
        payload = response.json()
    except (ValueError, RecursionError) as exc:
        raise SpeechFailed("语音合成返回的不是有效 JSON") from exc
    output = payload.get("output") if isinstance(payload, dict) and not payload.get("code") else None
    audio_info = output.get("audio") if isinstance(output, dict) else None
    if not isinstance(audio_info, dict) or not isinstance(audio_info.get("data") or "", str):
        raise SpeechFailed("语音合成没有返回有效音频")
    data = (audio_info.get("data") or "").strip()
    if data:
        try:
            audio = base64.b64decode(data, validate=True)
        except (ValueError, TypeError) as exc:
            raise SpeechFailed("语音合成返回的音频数据无法解码") from exc
        if len(audio) > MAX_AUDIO_DOWNLOAD_BYTES:
            raise SpeechFailed("语音合成返回的音频体积过大")
    else:
        current_url = str(audio_info.get("url") or "").strip()
        audio = b""
        try:
            with httpx.Client(timeout=config["timeout"], follow_redirects=False) as client:
                for _hop in range(MAX_AUDIO_REDIRECTS + 1):
                    current_url = _validate_audio_download_url(current_url)
                    download = client.get(current_url)
                    if download.status_code in {301, 302, 303, 307, 308}:
                        headers = getattr(download, "headers", None) or {}
                        location = str(headers.get("location") or headers.get("Location") or "").strip()
                        if not location:
                            raise SpeechFailed(f"语音合成音频下载失败（{download.status_code}）")
                        current_url = urljoin(current_url, location)
                        continue
                    if download.status_code != 200:
                        raise SpeechFailed(f"语音合成音频下载失败（{download.status_code}）")
                    headers = getattr(download, "headers", None) or {}
                    declared = str(headers.get("content-length") or headers.get("Content-Length") or "").strip()
                    if declared.isdigit() and int(declared) > MAX_AUDIO_DOWNLOAD_BYTES:
                        raise SpeechFailed("语音合成返回的音频体积过大")
                    audio = download.content
                    if len(audio) > MAX_AUDIO_DOWNLOAD_BYTES:
                        raise SpeechFailed("语音合成返回的音频体积过大")
                    break
                else:
                    raise SpeechFailed("语音合成音频下载重定向次数过多")
        except httpx.HTTPError as exc:
            raise SpeechFailed(f"语音合成音频下载{transport_reason(exc)}") from exc
    if len(audio) < 512:
        raise SpeechFailed("语音合成返回的音频为空或过短")
    return audio


def _wrap_pcm(pcm: bytes) -> bytes:
    """DeepSeek's raw pcm is 24 kHz / 16-bit / mono; wrap it so browsers can play it."""
    channels, bits, rate = 1, 16, 24000
    block_align = channels * bits // 8
    header = b"RIFF" + (36 + len(pcm)).to_bytes(4, "little") + b"WAVEfmt "
    header += (16).to_bytes(4, "little") + (1).to_bytes(2, "little")
    header += channels.to_bytes(2, "little") + rate.to_bytes(4, "little")
    header += (rate * block_align).to_bytes(4, "little") + block_align.to_bytes(2, "little")
    header += bits.to_bytes(2, "little") + b"data" + len(pcm).to_bytes(4, "little")
    return header + pcm


def _normalise_wav(audio: bytes) -> bytes:
    """Fix up streamed wav headers and treat an early end as a failure.

    DeepSeek streams wav with `0xFFFFFFFF` size sentinels (the real length is unknown until
    it finishes), which also breaks later duration parsing. Rewriting the two sizes to the
    bytes actually received makes the stored file correct and the duration computable.
    """
    if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        raise SpeechFailed("语音合成返回的不是完整 wav")
    position = 12
    while position + 8 <= len(audio):
        chunk_id = audio[position:position + 4]
        size = int.from_bytes(audio[position + 4:position + 8], "little")
        if chunk_id == b"data":
            payload = len(audio) - (position + 8)
            if payload <= 0:
                raise SpeechFailed("语音合成返回的 wav 缺少音频数据")
            payload -= payload % 2  # 16-bit mono: a dangling byte means the stream was cut
            if size not in {0, 0xFFFFFFFF} and payload + 1 < size:
                raise SpeechFailed("语音合成中途断开，音频不完整，请重试")
            patched = bytearray(audio[:position + 8 + payload])
            patched[4:8] = (len(patched) - 8).to_bytes(4, "little")
            patched[position + 4:position + 8] = payload.to_bytes(4, "little")
            return bytes(patched)
        if size in {0, 0xFFFFFFFF}:
            break
        position += 8 + size + (size & 1)
    raise SpeechFailed("语音合成返回的 wav 缺少音频数据")
