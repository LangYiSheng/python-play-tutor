"""Translate internal chat options at the provider boundary, after model routing."""

from __future__ import annotations

import re
from typing import Any

import httpx

ANTHROPIC_URL = "https://api.anthropic.com/v1"
_REASONING = re.compile(r"^(?:gpt-(?:5|6)(?:[.-]|$)|o[134](?:-|$))", re.IGNORECASE)


def chat_parameters(body: dict[str, Any]) -> dict[str, Any]:
    """Keep the original budget for metering; only change the outgoing payload."""
    model = str(body.get("model", "")).rsplit("/", 1)[-1].lower()
    if model != "chat-latest" and not _REASONING.match(model):
        return body
    wire = body.copy()
    if "max_tokens" in wire:
        wire["max_completion_tokens"] = wire.pop("max_tokens")
    wire.pop("temperature", None)
    wire.pop("top_p", None)
    required = "astra" in model or model.startswith(("gpt-6.1-sol", "gpt-6.2-sol"))
    if model.startswith("gpt-6") and (wire.get("reasoning_effort") in ("minimal", "max")
                                      or (required and wire.get("reasoning_effort") == "none")):
        # Older settings may have inherited an option unsupported by Chat Completions.
        wire.pop("reasoning_effort")
    return wire


def anthropic(base: str) -> bool:
    return base.rstrip("/") == ANTHROPIC_URL


def chat_path(base: str) -> str:
    return "/messages" if anthropic(base) else "/chat/completions"


def model_headers(base: str, key: str) -> dict[str, str]:
    if anthropic(base):
        return {"x-api-key": key, "anthropic-version": "2023-06-01"}
    return {"Authorization": f"Bearer {key}"}


def _content(content: Any) -> Any:
    if not isinstance(content, list):
        return content
    converted = []
    for part in content:
        if part.get("type") != "image_url":
            converted.append(part)
            continue
        image = part["image_url"]["url"]
        if image.startswith("data:") and ";base64," in image:
            media_type, data = image[5:].split(";base64,", 1)
            source = {"type": "base64", "media_type": media_type, "data": data}
        else:
            source = {"type": "url", "url": image}
        converted.append({"type": "image", "source": source})
    return converted


def model_payload(base: str, body: dict[str, Any]) -> dict[str, Any]:
    if not anthropic(base):
        return chat_parameters(body)
    system = []
    messages = []
    for message in body["messages"]:
        if message["role"] in ("system", "developer"):
            system.append(str(message["content"]))
        else:
            messages.append({"role": message["role"], "content": _content(message["content"])})
    if body.get("response_format", {}).get("type") == "json_object":
        system.append("只输出符合要求的 JSON 对象，不加 Markdown 代码围栏或其他文字。")
    payload = {"model": body["model"], "max_tokens": body["max_tokens"], "messages": messages}
    if system:
        payload["system"] = "\n\n".join(system)
    if (effort := body.get("reasoning_effort")) in ("low", "medium", "high", "xhigh", "max"):
        payload["output_config"] = {"effort": effort}
    return payload


def model_reply(base: str, response: httpx.Response) -> httpx.Response:
    """Pass through errors. Normalize only visible text and the provider's measured usage."""
    if not anthropic(base) or response.status_code != 200:
        return response
    try:
        raw = response.json()
    except (ValueError, RecursionError):
        return response
    if not isinstance(raw, dict) or not isinstance(raw.get("content"), list):
        return response
    text = "".join(item["text"] for item in raw["content"]
                   if isinstance(item, dict) and item.get("type") == "text" and isinstance(item.get("text"), str))
    status = str(raw.get("stop_reason") or "")
    reason = {"end_turn": "stop", "stop_sequence": "stop", "max_tokens": "length",
              "model_context_window_exceeded": "length", "refusal": "content_filter"}.get(status, status)
    reply: dict[str, Any] = {"model": raw.get("model"), "id": raw.get("id"),
                             "choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": reason}]}
    usage = raw.get("usage")
    if isinstance(usage, dict):
        tokens = (usage.get("input_tokens"), usage.get("cache_read_input_tokens", 0),
                  usage.get("cache_creation_input_tokens", 0), usage.get("output_tokens"))
        if all(type(n) is int and n >= 0 for n in tokens):
            prompt, hit, write, output = tokens
            incoming = prompt + hit + write
            reply["usage"] = {"prompt_tokens": incoming, "completion_tokens": output,
                              "total_tokens": incoming + output, "prompt_cache_hit_tokens": hit}
    return httpx.Response(200, json=reply)
