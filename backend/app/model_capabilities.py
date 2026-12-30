"""Defaults for known model IDs. Discovery metadata and local choices take precedence."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

EFFORTS = ("none", "minimal", "low", "medium", "high", "xhigh", "max")

# https://developers.openai.com/api/docs/models
# https://developers.openai.com/api/docs/guides/reasoning
# Only advertise options the Chat Completions endpoint can actually send.
_NORMAL = ["low", "medium", "high"]
_EXTENDED = ["none", *_NORMAL, "xhigh"]
_SPECS = [
    (("gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-astra"),
     1_050_000, True, [*_NORMAL, "xhigh"]),
    (("gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6", "gpt-5.6-sol", "gpt-5.6-luna",
      "gpt-5.6-terra", "gpt-5.5", "gpt-5.4"), 1_050_000, True, _EXTENDED),
    (("gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.2"), 400_000, True, _EXTENDED),
    (("gpt-5.1",), 400_000, True, ["none", *_NORMAL]),
    (("gpt-5", "gpt-5-mini", "gpt-5-nano"), 400_000, True, ["minimal", *_NORMAL]),
    (("gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano"), 1_047_576, True, []),
    (("gpt-4o", "gpt-4o-mini"), 128_000, True, []),
    # https://developers.openai.com/api/docs/models/chat-latest (rolling alias)
    (("chat-latest",), 400_000, True, []),
    (("o3", "o4-mini"), 200_000, True, _NORMAL),
    # https://api-docs.deepseek.com/api/list-models
    (("deepseek-flash",), 1_048_576, True, ["none", "low", "high", "max"]),
    (("deepseek-v4-pro",), 1_048_576, False, ["none", "low", "high", "max"]),
]
RECOMMENDATIONS: dict[str, dict[str, Any]] = {
    name: {"context": context, "vision": image, "efforts": levels}
    for names, context, image, levels in _SPECS for name in names
}


def _supported(value: Any) -> bool | None:
    if isinstance(value, dict):
        value = value.get("supported")
    return value if type(value) is bool else None


def deepseek_thinking(base: str, name: str) -> bool:
    return name in ("deepseek-flash", "deepseek-v4-pro") and urlsplit(base).hostname == "api.deepseek.com"


def available_efforts(base: str, model: dict[str, Any]) -> list[str] | None:
    """DeepSeek's supported_levels only lists levels with thinking enabled."""
    levels: list[str] | None = model.get("efforts")
    name = model["id"]
    if model.get("kind") == "chat" and deepseek_thinking(base, name):
        if levels is None:
            return list(RECOMMENDATIONS[name]["efforts"])
        return list(dict.fromkeys(["none", *levels]))
    return levels


def _obj(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def capabilities(info: dict[str, Any]) -> dict[str, Any]:
    """Merge each field independently. An explicit false or empty list is authoritative."""
    model = re.sub(r"-\d{4}-\d{2}-\d{2}$", "", info["id"])
    hint = RECOMMENDATIONS.get(model, {})
    details = _obj(info.get("capabilities"))
    architecture = _obj(info.get("architecture"))
    modalities = info.get("input_modalities", architecture.get("input_modalities"))
    image = _supported(details.get("image_input", details.get("vision", info.get("vision"))))
    if isinstance(modalities, list) and modalities and all(isinstance(m, str) for m in modalities):
        image = "image" in modalities
    context = next((v for v in (info.get("context_length"), info.get("context_window"),
                                info.get("max_input_tokens"), details.get("context_window"))
                    if type(v) is int and 1 <= v <= 100_000_000), hint.get("context"))
    efforts = info.get("reasoning_efforts", details.get("reasoning_efforts"))
    if efforts is None:
        efforts = _obj(info.get("effort")).get("supported_levels")
    if efforts is None and isinstance(details.get("effort"), dict):
        supported = details["effort"]
        if _supported(supported) is False:
            efforts = []
        elif any(level in supported for level in EFFORTS):
            efforts = [level for level in EFFORTS if _supported(supported.get(level))]
    return {"context": context, "vision": image if image is not None else hint.get("vision"),
            "efforts": [e for e in EFFORTS if e in efforts] if isinstance(efforts, list) else hint.get("efforts")}
