"""Short-lived, teacher-initiated dictation. PCM and transcript stay in memory."""
import asyncio
import base64
import contextlib
import io
import json
import logging
import uuid
import wave
from collections.abc import AsyncIterator
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.security import HTTPAuthorizationCredentials
from websockets.asyncio.client import connect

from .auth import require_teacher, session_user
from .db import SessionLocal
from .model_catalog import ASR_MODEL, asr_connection

router = APIRouter()
RATE = 16_000
SECOND = RATE * 2
_active: set[int] = set()
logger = logging.getLogger(__name__)


def connection(token: str) -> tuple[int, tuple[str, str, str]]:
    with SessionLocal() as db:
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        teacher = require_teacher(session_user("/api/teacher/dictation", credentials, db))
        return teacher.id, asr_connection(db)


async def frames(socket: WebSocket) -> AsyncIterator[bytes]:
    total = 0
    start = asyncio.get_running_loop().time()
    while True:
        try:
            msg = await asyncio.wait_for(socket.receive(), 12)
        except TimeoutError as exc:
            raise HTTPException(408, "没有收到麦克风音频，请检查输入设备后重新录音。") from exc
        if msg["type"] == "websocket.disconnect":
            raise WebSocketDisconnect()
        if msg.get("text") == "stop":
            return
        data = msg.get("bytes")
        if not data or len(data) > SECOND // 5 or len(data) % 2:
            raise HTTPException(400, "录音格式不正确，请刷新页面后重试。")
        total += len(data)
        if total > SECOND * min(121, asyncio.get_running_loop().time() - start + 3):
            raise HTTPException(400, "录音超出限制，请分段输入。")
        yield data


def audio_uri(pcm: bytes) -> str:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        wav.writeframes(pcm)
    return "data:audio/wav;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


async def recognize(client: httpx.AsyncClient, model: str, pcm: bytes) -> str:
    audio = {"type": "input_audio", "input_audio": {"data": audio_uri(pcm)}}
    response = await client.post("/api/v1/services/aigc/multimodal-generation/generation", json={
        "model": model, "input": {"messages": [{"role": "user", "content": [audio]}]},
        "parameters": {"format": "wav", "sample_rate": str(RATE)},
    })
    if response.status_code == 400:
        # Bailian also returns HTTP 400 for a perfectly valid WAV containing
        # only room noise, an initial click or the tail of a previous phrase.
        try:
            error = response.json()
        except ValueError:
            error = None
        if (isinstance(error, dict) and error.get("code") == "CLIENT_ERROR"
                and error.get("message") == "ASR_RESPONSE_HAVE_NO_WORDS"):
            return ""
    if response.status_code in (401, 403):
        raise HTTPException(503, "百炼拒绝了识别请求，请检查语音识别授权。")
    if response.status_code == 429:
        raise HTTPException(429, "语音识别已限流，请稍后再试。")
    response.raise_for_status()
    try:
        output = response.json()["output"]
        if output.get("sentences"):
            return "".join(entry["text"] for entry in output["sentences"])
        text = (output.get("sentence") or {}).get("text") or output.get("text") or ""
        if isinstance(text, str):
            return text
    except (AttributeError, ValueError, KeyError, TypeError):
        pass
    raise HTTPException(502, "百炼返回的转写结果格式异常，请核对已识别的文字。")


async def utterances(source: AsyncIterator[bytes]) -> AsyncIterator[tuple[bytes, bool]]:
    # Keep a short lead-in for initial consonants. Prefer pauses over cutting words.
    buf = bytearray()
    quiet = 0
    speaking = False
    previewed = 0
    async for data in source:
        samples = memoryview(data).cast("h")
        audible = sum(x * x for x in samples) > 120 * 120 * len(samples)
        buf.extend(data)
        speaking |= audible
        quiet = 0 if audible else quiet + len(data)
        if not speaking:
            del buf[:-SECOND // 5]
        elif quiet >= SECOND * 0.4 and len(buf) >= SECOND * 0.8:
            yield bytes(buf), True
            buf.clear()
            quiet = 0
            speaking = False
            previewed = 0
        elif audible and len(buf) - previewed >= SECOND * (4 if previewed else 1.8):
            # A time boundary can bisect a syllable. Only previews use these
            # non-overlapping slices. Recognize the intact phrase once on pause
            # or stop. frames() bounds the total audio held and sent.
            yield bytes(buf[previewed:]), False
            previewed = len(buf)
    if speaking:
        yield bytes(buf), True


async def short(socket: WebSocket, url: str, model: str, key: str) -> str:
    text = ""
    preview = ""
    incomplete = False
    async with httpx.AsyncClient(base_url=url, timeout=12, trust_env=False, headers={
        "Authorization": "Bearer " + key, "X-DashScope-SSE": "disable",
    }) as client:
        await socket.send_json({"type": "ready"})
        async for pcm, final in utterances(frames(socket)):
            try:
                segment = await recognize(client, model, pcm)
            except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                # A preview is optional. The whole phrase is still buffered.
                if final or (isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code < 500):
                    raise
                continue
            if not final:
                if segment.strip():
                    preview += segment
                    await socket.send_json({"type": "text", "text": text + preview})
                continue
            if segment.strip():
                text += segment
                await socket.send_json({"type": "text", "text": text})
            elif preview:
                # A previous preview contained words. Keep them, but never
                # automatically send a provisional result as a complete prompt.
                text += preview
                incomplete = True
            preview = ""
    if incomplete:
        raise HTTPException(422, "有一段语音只识别到部分内容，已保留文字，请核对后再发送。")
    return text


class DirectConnect(connect):
    def process_redirect(self, exc: Exception) -> Exception:
        return exc  # Never forward the vendor credential to another host.


async def live(socket: WebSocket, url: str, model: str, key: str) -> str:
    header = {"task_id": uuid.uuid4().hex, "streaming": "duplex"}
    async with DirectConnect("wss://" + urlsplit(url).netloc + "/api-ws/v1/inference",
                             additional_headers={"Authorization": "Bearer " + key},
                             proxy=None, open_timeout=8, close_timeout=2, max_size=262144) as upstream:
        await upstream.send(json.dumps({
            "header": {**header, "action": "run-task"},
            "payload": {"task_group": "audio", "task": "asr", "function": "recognition", "model": model,
                        "parameters": {"sample_rate": RATE, "format": "pcm"}, "input": {}},
        }))
        if json.loads(await asyncio.wait_for(upstream.recv(), 10))["header"]["event"] != "task-started":
            raise HTTPException(503, "百炼未能启动实时识别，请检查模型授权和地域。")
        await socket.send_json({"type": "ready"})

        async def upload() -> None:
            async for data in frames(socket):
                await upstream.send(data)
            await upstream.send(json.dumps({"header": {**header, "action": "finish-task"}, "payload": {"input": {}}}))

        async def receive() -> str:
            parts: dict[int, str] = {}
            async for data in upstream:
                msg = json.loads(data)
                event = msg["header"]["event"]
                if event == "task-finished":
                    return "".join(parts.values())
                if event == "task-failed":
                    if msg["header"].get("error_code") == "AccessDenied":
                        raise HTTPException(503, "百炼密钥未获此实时型号的权限。请管理员检查授权或改用短语音识别。")
                    break
                if event == "result-generated":
                    sentence = msg["payload"]["output"].get("sentence") or {}
                    if not sentence.get("heartbeat") and sentence.get("text"):
                        parts[sentence.get("sentence_id", 1)] = sentence["text"]
                        await socket.send_json({"type": "text", "text": "".join(parts.values())})
            raise ValueError("incomplete dictation")

        sender, reader = asyncio.create_task(upload()), asyncio.create_task(receive())
        try:
            done, _ = await asyncio.wait([sender, reader], return_when=asyncio.FIRST_COMPLETED)
            if sender not in done:
                await reader
                raise ValueError("upstream ended early")
            await sender
            return await asyncio.wait_for(reader, 12)
        finally:
            sender.cancel()
            reader.cancel()
            await asyncio.gather(sender, reader, return_exceptions=True)


@router.websocket("/teacher/dictation")
async def dictate(socket: WebSocket) -> None:
    origin = socket.headers.get("origin")
    if origin not in {"https://" + socket.headers["host"], "http://" + socket.headers["host"]}:
        await socket.close(code=1008)
        return
    await socket.accept()
    try:
        token = await asyncio.wait_for(socket.receive_text(), 6)
        if not token or len(token) > 512:
            raise HTTPException(401, "请重新登录。")
        teacher, config = await asyncio.to_thread(connection, token)
        if teacher in _active or len(_active) >= 10:
            raise HTTPException(429, "已有录音进行中或转写繁忙，请稍后再试。")
        _active.add(teacher)
        try:
            async with asyncio.timeout(138):
                transcribe = short if config[1] == ASR_MODEL else live
                text = await transcribe(socket, *config)
                await socket.send_json({"type": "done", "text": text})
        finally:
            _active.discard(teacher)
    except WebSocketDisconnect:
        return
    except Exception as exc:
        if isinstance(exc, HTTPException):
            detail = exc.detail
        else:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            logger.warning("dictation failed: exception=%s status=%s", type(exc).__name__, status)
            if isinstance(exc, (TimeoutError, httpx.TimeoutException)):
                detail = "语音识别超时，已保留识别到的文字，请分段重试。"
            elif status in (400, 404, 422):
                detail = "百炼未接受录音，请管理员检查语音识别模型和地域。"
            elif isinstance(exc, httpx.TransportError):
                detail = "暂时无法连接语音识别服务，请稍后再试。"
            else:
                detail = "语音服务中断，已保留识别到的文字，请稍后重试。"
        with contextlib.suppress(WebSocketDisconnect, RuntimeError):
            await socket.send_json({"type": "error", "message": detail})
    finally:
        with contextlib.suppress(WebSocketDisconnect, RuntimeError):
            await socket.close()
