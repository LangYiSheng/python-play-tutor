"""OpenAI-compatible synchronous LLM client for authoring background tasks."""

from __future__ import annotations

import asyncio
from copy import copy
import json
import re
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any, Protocol

import httpx

from ...chat_parameters import chat_path, model_headers, model_payload, model_reply
from ...model_capabilities import deepseek_thinking
from .text_utils import extract_json_payload

_MAX_TRANSIENT_RETRIES = 2
_MAX_CONTENT_RETRIES = 2
_MAX_TOKEN_CEILING = 32000
_RETRY_DELAYS = (0.4, 1.2)
_NO_RETRY_TRANSPORT = (httpx.LocalProtocolError, httpx.UnsupportedProtocol, httpx.InvalidURL)


def _sleep(seconds: float) -> None:
    if seconds > 0:
        time.sleep(seconds)


def _retry_after(response: httpx.Response, default: float) -> float:
    headers = getattr(response, "headers", None)
    raw = (headers.get("retry-after") or "").strip() if headers else ""
    if raw:
        try:
            return min(5.0, max(0.2, float(raw)))
        except ValueError:
            pass
    return default


class LLMUnavailable(RuntimeError):
    """Credentials or endpoint are missing/unauthorized."""


class LLMFailed(RuntimeError):
    """Model request or output parsing failed without leaking secrets."""


class InvalidModelJSON(LLMFailed):
    """The provider returned a completion, but its text was not JSON."""


class ModelRejected(LLMFailed):
    """Safe error for a rejected request. Do not expose provider response text."""


class ModelTruncated(LLMFailed):
    """The provider stopped on its output budget. Never use an incomplete plan."""


class RequestObserver(Protocol):
    """Reserve and settle one physical request. Never pass credentials or message bodies."""

    def before(self, model: str, max_tokens: int, input_chars: int, /) -> None: ...
    def after(self, status_code: int | None, usage: dict[str, Any], elapsed: float, retry_after: float | None, /) -> None: ...


def _wait_seconds(response: httpx.Response) -> float | None:
    raw = (getattr(response, "headers", {}).get("retry-after") or "").strip()
    if not raw:
        return None
    try:
        if re.fullmatch(r"\d{1,12}(?:\.\d+)?", raw):
            return float(raw)
        when = parsedate_to_datetime(raw)
        if when.tzinfo is not None:
            return max(0.0, (when - datetime.now(UTC)).total_seconds())
    except (ValueError, OverflowError, TypeError, IndexError):
        pass
    return None


def _unique_fields(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("模型返回了重复字段")
    return obj


def _strip_json_fence(content: str) -> str:
    body = content.strip()
    if body.startswith("```"):
        body = re.sub(r"^```(?:json)?[ \t]*\r?\n", "", body, count=1, flags=re.I)
        body = body.removesuffix("```").strip()
    return body


def _complete_questions(content: str) -> str | None:
    """Recover fully closed objects only from a truncated top-level questions array."""
    content = _strip_json_fence(content)
    start = re.match(r'\s*\{\s*"questions"\s*:\s*\[\s*', content)
    if start is None:
        return None
    pos = start.end()
    decoder = json.JSONDecoder(object_pairs_hook=_unique_fields)
    items: list[dict[str, Any]] = []
    while pos < len(content):
        if not content.startswith("{", pos) or len(items) == 4:
            return None
        try:
            item, pos = decoder.raw_decode(content, pos)
        except json.JSONDecodeError:
            # An incomplete last object is never returned, repaired, or assigned by position.
            break
        except (ValueError, RecursionError):
            return None
        if not isinstance(item, dict):
            return None
        items.append(item)
        sep = re.match(r"\s*,\s*", content[pos:])
        if not sep:
            if not re.fullmatch(r"\s*(?:\]\s*\}?)?\s*", content[pos:]):
                return None
            break
        pos += sep.end()
    return json.dumps({"questions": items}, ensure_ascii=False) if items else None


_LENGTH_HINTS = (
    "context length",
    "maximum context",
    "input is too long",
    "too long",
    "reduce the length",
    "length limit",
    "maximum number of tokens",
)


def _has_length_error(response: httpx.Response) -> bool:
    try:
        payload = response.json()
    except ValueError:
        return False
    if not isinstance(payload, dict):
        return False
    error = payload.get("error")
    message = error.get("message") if isinstance(error, dict) else payload.get("message")
    lowered = str(message or "").strip()[:200].lower()
    return any(token in lowered for token in _LENGTH_HINTS)


def _transport_reason(exc: httpx.HTTPError) -> str:
    mapping: tuple[tuple[type[httpx.HTTPError], str], ...] = (
        (httpx.ConnectTimeout, "建立连接超时"),
        (httpx.ReadTimeout, "等待响应超时"),
        (httpx.WriteTimeout, "发送请求超时"),
        (httpx.PoolTimeout, "等待可用连接超时"),
        (httpx.TimeoutException, "请求超时"),
        (httpx.ProxyError, "代理连接失败"),
        (httpx.ConnectError, "无法建立网络连接"),
        (httpx.RemoteProtocolError, "远端响应协议异常"),
        (httpx.ReadError, "读取响应时连接中断"),
        (httpx.WriteError, "发送请求时连接中断"),
    )
    for kind, label in mapping:
        if isinstance(exc, kind):
            return label
    return "网络传输失败"


def _normalize_usage(data: dict[str, Any]) -> dict[str, Any]:
    raw = data.get("usage")
    if not isinstance(raw, dict):
        return {}
    details = raw.get("prompt_tokens_details")
    cached = details.get("cached_tokens") if isinstance(details, dict) else None
    hit = raw.get("prompt_cache_hit_tokens", cached)
    miss = raw.get("prompt_cache_miss_tokens")
    if hit is None and miss is None:
        return dict(raw)
    try:
        prompt_val = max(0, int(raw.get("prompt_tokens") or 0))
        hit_val = max(0, int(hit)) if hit is not None else max(0, prompt_val - int(miss or 0))
        miss_val = max(0, int(miss)) if miss is not None else max(0, prompt_val - hit_val)
    except (TypeError, ValueError, OverflowError):
        return dict(raw)
    return {**raw, "cache_hit_tokens": hit_val, "cache_miss_tokens": miss_val}


class LLMClient:
    """Stateless wrapper for a routed chat model."""

    def __init__(
        self,
        settings: Mapping[str, Any],
        *,
        check_cancel: Callable[[], None] | None = None,
        on_request: RequestObserver | None = None,
    ) -> None:
        self.base_url = str(settings.get("base_url") or "").rstrip("/")
        self.api_key = str(settings.get("api_key") or "")
        self.model = str(settings.get("model") or "")
        self.timeout = max(10, int(settings.get("timeout") or 120))
        self.max_tokens = max(128, int(settings.get("max_tokens") or 8000))
        self.effort = str(settings.get("effort") or "").strip()
        self.task_efforts = dict(settings.get("task_efforts") or {})
        self.routes = dict(settings.get("routes") or {})
        self.provider_id = str(settings.get("provider_id") or "legacy")
        self.check_cancel = check_cancel
        self.on_request = on_request

    async def _metered_post(self, body: dict[str, Any], headers: dict[str, str]) -> httpx.Response:
        # A provider may keep a connection alive with whitespace for minutes.
        # Bound the complete request, including time between all those reads,
        # and close the socket before returning the worker's model permit.
        try:
            async with asyncio.timeout(self.timeout):
                async with httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout) as client:
                    return await client.post(chat_path(self.base_url), headers=headers, json=body)
        except TimeoutError as exc:
            raise httpx.ReadTimeout("模型响应超时") from exc

    def _post(self, body: dict[str, Any]) -> httpx.Response:
        wire = model_payload(self.base_url, body)
        observer = self.on_request
        if observer is not None:
            observer.before(body["model"], body["max_tokens"], sum(len(m.get("content", "")) for m in body["messages"]))
        started = time.monotonic()
        response = None
        try:
            headers = model_headers(self.base_url, self.api_key)
            if observer is not None:
                # Metered jobs run in worker threads. The synchronous observer
                # and its database session stay entirely outside the event loop.
                response = asyncio.run(self._metered_post(wire, headers))
            else:
                with httpx.Client(base_url=self.base_url, timeout=self.timeout) as client:
                    response = client.post(chat_path(self.base_url), headers=headers, json=wire)
            response = model_reply(self.base_url, response)
            return response
        finally:
            if observer is not None:
                status = response.status_code if response is not None else None
                usage: dict[str, Any] = {}
                wait = None
                if response is not None:
                    wait = _wait_seconds(response)
                    try:
                        data = response.json()
                        if isinstance(data, dict):
                            counters = _normalize_usage(data)
                            for key in ("prompt_tokens", "completion_tokens", "total_tokens", "cache_hit_tokens", "cache_miss_tokens"):
                                amount = counters.get(key)
                                if type(amount) is int and 0 <= amount <= 2_147_483_647:
                                    usage[key] = amount
                    except (ValueError, RecursionError, OverflowError):
                        pass
                observer.after(status, usage, time.monotonic() - started, wait)

    def chat_text(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
        effort: str | None = None,
        temperature: float | None = None,
        json_mode: bool = False,
        allow_partial: bool = False,
    ) -> tuple[str, dict[str, Any]]:
        """Execute one chat completion request and return (content_text, usage_dict)."""
        if self.check_cancel is not None:
            self.check_cancel()
        if not self.base_url or not self.api_key:
            raise LLMUnavailable("未配置作者期模型凭据")
        target_model = (model or self.model).strip()
        if not target_model:
            raise LLMUnavailable("未配置作者期模型名称")

        chosen_effort = self.effort if effort is None else effort
        current_max_tokens = int(max_tokens or self.max_tokens)
        # Managed authoring calls are retried by the durable queue, per failed slot.
        transient_limit = 0 if self.on_request is not None else _MAX_TRANSIENT_RETRIES
        content_limit = 0 if self.on_request is not None else _MAX_CONTENT_RETRIES
        if self.on_request is not None:
            current_max_tokens = min(self.max_tokens, current_max_tokens)
        transient_attempts = 0
        content_attempts = 0

        while True:
            if self.check_cancel is not None:
                self.check_cancel()
            body: dict[str, Any] = {
                "model": target_model,
                "messages": messages,
                "max_tokens": current_max_tokens,
            }
            if chosen_effort:
                body["reasoning_effort"] = chosen_effort
            if temperature is not None:
                body["temperature"] = float(temperature)
            if json_mode:
                body["response_format"] = {"type": "json_object"}

            try:
                response = self._post(body)
            except httpx.HTTPError as exc:
                if not isinstance(exc, _NO_RETRY_TRANSPORT) and transient_attempts < transient_limit:
                    _sleep(_RETRY_DELAYS[transient_attempts])
                    transient_attempts += 1
                    continue
                raise LLMFailed(f"作者期模型{_transport_reason(exc)}") from exc

            if response.status_code in {401, 403}:
                raise LLMUnavailable(f"作者期模型鉴权失败（HTTP {response.status_code}）")
            if response.status_code != 200:
                has_length = _has_length_error(response)
                if (
                    not has_length
                    and (response.status_code == 429 or response.status_code >= 500)
                    and transient_attempts < transient_limit
                ):
                    _sleep(_retry_after(response, _RETRY_DELAYS[transient_attempts]))
                    transient_attempts += 1
                    continue
                if has_length:
                    reason = "输入超过上下文限制"
                elif response.status_code in (400, 404, 422):
                    raise ModelRejected(f"模型拒绝了请求（HTTP {response.status_code}），请检查功能用模中的模型和参数")
                elif response.status_code == 429:
                    reason = "请求受到限流"
                elif response.status_code >= 500:
                    reason = "服务端错误"
                else:
                    reason = "请求未成功"
                raise LLMFailed(f"作者期模型{reason}（HTTP {response.status_code}）")

            try:
                data = response.json()
            except (ValueError, RecursionError) as exc:
                if content_attempts < content_limit:
                    _sleep(_RETRY_DELAYS[content_attempts])
                    content_attempts += 1
                    continue
                raise LLMFailed("作者期模型响应无法解析为 JSON（HTTP 200）") from exc

            choices = data.get("choices") if isinstance(data, dict) else None
            if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
                if content_attempts < content_limit:
                    _sleep(_RETRY_DELAYS[content_attempts])
                    content_attempts += 1
                    continue
                raise LLMFailed("作者期模型响应缺少有效结果（HTTP 200）")
            choice = choices[0]
            message = choice.get("message")
            content = message.get("content") if isinstance(message, dict) else None
            if choice.get("finish_reason") == "length":
                partial = _complete_questions(content) if allow_partial and isinstance(content, str) else None
                if partial:
                    return partial, _normalize_usage(data)
                raise ModelTruncated("模型输出被截断，请重试或调高输出上限")
            if not isinstance(content, str) or not content.strip():
                if content_attempts < content_limit:
                    _sleep(_RETRY_DELAYS[content_attempts])
                    content_attempts += 1
                    if chosen_effort and chosen_effort != "none":
                        chosen_effort = "none"
                    current_max_tokens = min(max(128, current_max_tokens) * 2, _MAX_TOKEN_CEILING)
                    continue
                raise LLMFailed("模型返回空内容，请重试")
            return content.strip(), _normalize_usage(data if isinstance(data, dict) else {})

    def chat_json(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
        effort: str | None = None,
        task: str = "",
        temperature: float | None = None,
        allow_partial: bool = False,
    ) -> tuple[Any, dict[str, Any]]:
        """Execute a JSON-mode chat request and parse the returned payload."""
        task, _, fallback = task.partition(":")
        fallback = fallback or {"solve": "coding", "blind_review": "basic"}.get(task, task)
        client = self
        if route := self.routes.get(task):
            # A worker may share a client. Do not mutate its connection between requests.
            client = copy(self)
            client.base_url = route["base_url"]
            client.api_key = route["api_key"]
            client.provider_id = route["provider_id"]
            model, effort = route["model"], route["effort"]
        if callable(set_route := getattr(self.on_request, "set_route", None)):
            set_route(task, client.provider_id)
        level = effort if effort is not None else self.task_efforts.get(fallback, client.effort)
        # DeepSeek counts reasoning and JSON against a single completion limit.
        # Reserve room for both on the selected route, including edits and checks.
        # chat_text still applies the administrator's cap before reserving quota.
        if (self.on_request is not None and level != "none" and max_tokens
                and task in {"basic", "coding", "code_order", "code_compare", "code_input", "revise", "solve", "blind_review"}
                and deepseek_thinking(client.base_url, model or client.model)):
            minimum = 12288 if fallback == "coding" else 8192
            max_tokens = max(max_tokens, minimum)

        def request(budget: int | None, thinking: str | None) -> tuple[str, dict[str, Any]]:
            return client.chat_text(
                messages, model=model, max_tokens=budget, effort=thinking,
                temperature=temperature, json_mode=True, allow_partial=allow_partial,
            )

        try:
            text, usage = request(max_tokens, level)
        except ModelTruncated:
            if task != "plan" or getattr(self.on_request, "sent", 0) >= 2:
                raise
            # Interactive allocation has no queue retry. Re-enter the normal
            # metering path once with a larger budget and the same model.
            first = min(max_tokens or client.max_tokens, client.max_tokens)
            expanded = max(first, min(first * 2, client.max_tokens, _MAX_TOKEN_CEILING))
            retry_level = "none" if deepseek_thinking(client.base_url, model or client.model) else level
            if expanded == first and retry_level == level:
                raise
            text, usage = request(expanded, retry_level)
        if self.on_request is not None or allow_partial:
            try:
                return json.loads(_strip_json_fence(text), object_pairs_hook=_unique_fields), usage
            except (ValueError, RecursionError) as exc:
                partial = _complete_questions(text) if allow_partial else None
                if partial is not None:
                    return json.loads(partial), usage
                raise InvalidModelJSON("模型返回的 JSON 无效或字段重复，请重试") from exc
        try:
            return json.loads(text), usage
        except (ValueError, RecursionError):
            try:
                return extract_json_payload(text), usage
            except (ValueError, RecursionError) as exc:
                raise InvalidModelJSON("模型返回的不是有效 JSON，请重试") from exc
