"""Public question statements and allowlisted source fields."""

import math

from app.case_contracts import is_v2
from app.models import Question
from app.question_types import STRUCTURED_KINDS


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


def _sanitize_public_source(raw: object) -> dict[str, object]:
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


def public_question(question: Question):
    return {
        "id": question.id,
        "title": question.title,
        "kind": question.kind,
        "prompt": question.prompt,
        "options": question.options,
        "samples": [
            {"input": sample.get("input", ""), "output": sample.get("expected_output", sample.get("output", ""))} for sample in question.samples
        ],
        "hints": question.hints,
        "starter_code": question.starter_code,
        **({"structure": question.structure} if question.kind in STRUCTURED_KINDS else {}),
        **({"content_revision": question.content_revision} if question.kind in STRUCTURED_KINDS and is_v2(question.structure) else {}),
        "source": _sanitize_public_source(question.source),
    }
