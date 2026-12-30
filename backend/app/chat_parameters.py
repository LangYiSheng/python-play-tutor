"""Translate internal chat options at the provider boundary, after model routing."""

from __future__ import annotations

import re
from typing import Any

_REASONING = re.compile(r"^(?:gpt-(?:5|6)(?:[.-]|$)|o[134](?:-|$))", re.IGNORECASE)


def chat_parameters(body: dict[str, Any]) -> dict[str, Any]:
    """Keep the original budget for metering; only change the outgoing payload."""
    model = str(body.get("model", "")).rsplit("/", 1)[-1].lower()
    if not _REASONING.match(model):
        return body
    wire = body.copy()
    if "max_tokens" in wire:
        wire["max_completion_tokens"] = wire.pop("max_tokens")
    wire.pop("temperature", None)
    wire.pop("top_p", None)
    if model.startswith("gpt-6") and wire.get("reasoning_effort") in ("none", "minimal", "max"):
        # Older settings may have inherited an option unsupported by Chat Completions.
        wire.pop("reasoning_effort")
    return wire
