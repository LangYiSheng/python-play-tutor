"""Frozen storage codec for question_versions v1, also used by fa261216aa01."""

from copy import deepcopy
import math
from typing import Any


_SCALAR_SOURCE_KEYS: frozenset[str] = frozenset(
    {
        "type",
        "kind",
        "coding_type",
        "difficulty",
        "usage",
        "material_id",
        "material_title",
        "page_no",
        "section",
        "chapter_id",
        "kc_code",
    }
)
_STR_LIST_SOURCE_KEYS: frozenset[str] = frozenset({"tags", "page_ids"})
_INT_LIST_SOURCE_KEYS: frozenset[str] = frozenset({"page_nos"})
PUBLIC_QUESTION_SOURCE_KEYS: frozenset[str] = _SCALAR_SOURCE_KEYS | _STR_LIST_SOURCE_KEYS | _INT_LIST_SOURCE_KEYS


def _is_safe_scalar(val: object) -> bool:
    if val is None or isinstance(val, (str, bool)):
        return True
    if type(val) is int:
        return True
    if type(val) is float:
        return math.isfinite(val)
    return False


def public_source(raw: object) -> dict[str, object]:
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, object] = {}
    for key, val in raw.items():
        if key in _SCALAR_SOURCE_KEYS:
            if _is_safe_scalar(val):
                clean[key] = val
        elif key in _STR_LIST_SOURCE_KEYS:
            if isinstance(val, list):
                clean[key] = [item for item in val if isinstance(item, str)]
        elif key in _INT_LIST_SOURCE_KEYS:
            if isinstance(val, list):
                clean[key] = [item for item in val if type(item) is int]
    return clean


def snapshot_parts(q: Any, secret: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """Keep the original wire values, including distinctions between false, null and zero."""
    public = {field: getattr(q, field) for field in (
        "id", "title", "kind", "prompt", "options", "samples", "hints", "starter_code",
        "structure", "content_revision", "origin",
    )}
    public["source"] = public_source(q.source)
    private = {
        "source": q.source,
        "explanation": q.source.get("explanation") if isinstance(q.source, dict) else None,
        "configured": secret is not None,
        "answer": secret.answer if secret is not None else None,
        "hidden_cases": secret.hidden_cases if secret is not None else [],
    }
    return deepcopy(public), deepcopy(private)
