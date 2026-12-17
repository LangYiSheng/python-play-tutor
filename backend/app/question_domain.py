"""Question definitions at the authoring, distribution and response boundaries.

The storage and v0 wire contracts still use option text. IDs are deterministic
within an edition and survive shuffling. Only the adapter looks up their text.
A body schema, a definition revision and the exam reissue counter are distinct.
"""

from collections.abc import Sequence
from dataclasses import asdict, dataclass
from hashlib import sha256
from typing import Any, Literal

from fastapi import HTTPException

from .case_contracts import is_v2
from .coding_questions import normalize_question_usage, question_coding_type, validate_coding_metadata
from .question_format_v1 import public_source
from .question_types import STRUCTURED_KINDS, QuestionKind, answer_value, boolean_key, question_type

SCHEMA = 1
CHOICE_KINDS = ("single_choice", "multiple_choice")
DIFFICULTIES = {"易": "easy", "中": "medium", "难": "hard"}
DIFFICULTY_LABELS = {code: label for label, code in DIFFICULTIES.items()}
Origin = Literal["manual", "ai_generated", "imported", "student"]


def _choices(options: Sequence[Any]) -> list[dict[str, str]]:
    choices: list[dict[str, str]] = []
    used: set[str] = set()
    for i, value in enumerate(options):
        text = str(value)
        key = "c_" + sha256(text.encode()).hexdigest()[:16]
        # Legacy drafts can have duplicate options. Never issue the same id twice.
        if key in used:
            key += f"_{i}"
        used.add(key)
        choices.append({"id": key, "text": text})
    return choices


def _samples(samples: Sequence[dict[str, str]]) -> list[dict[str, str]]:
    return [
        {"input": row.get("input", ""), "output": row.get("expected_output", row.get("output", ""))}
        for row in samples if isinstance(row, dict)
    ]


def _body(q: Any) -> dict[str, Any]:
    if q.kind in CHOICE_KINDS:
        return {"choices": _choices(q.options or [])}
    if q.kind == "fill":
        return {"blanks": [{"id": "b1"}], "normalization": "python_fill_v1"}
    if q.kind == "python":
        return {"runner": "stdio", "coding_type": question_coding_type(q), "starter_code": q.starter_code, "samples": _samples(q.samples or [])}
    if q.kind in STRUCTURED_KINDS:
        return q.structure or {}
    return {}


@dataclass(frozen=True)
class QuestionDefinition:
    schema_version: int
    revision: int
    content_revision: int
    kind: QuestionKind
    origin: Origin
    usage: str
    difficulty: str | None
    body: dict[str, Any]

    @classmethod
    def of(cls, q: Any) -> "QuestionDefinition":
        source = public_source(q.source)
        raw_origin = getattr(q, "origin", None) or getattr(q, "source_type", "imported")
        origin: Origin = "imported"
        if raw_origin == "manual":
            origin = "manual"
        elif raw_origin == "ai_generated":
            origin = "ai_generated"
        elif raw_origin == "student":
            origin = "student"
        usage = "practice" if q.kind in STRUCTURED_KINDS or origin == "student" else normalize_question_usage(source.get("usage"))
        difficulty = str(source.get("difficulty"))
        if origin == "student":
            difficulty = DIFFICULTY_LABELS.get(difficulty, difficulty)
        return cls(
            SCHEMA, getattr(q, "definition_revision", 1) or 1, getattr(q, "content_revision", 1) or 1,
            q.kind, origin, usage, DIFFICULTIES.get(difficulty), _body(q),
        )


def references(source: Any) -> list[dict[str, Any]]:
    if not isinstance(source, dict):
        return []
    material = source.get("material_id")
    pages = [source.get("page_no")]
    if isinstance(source.get("page_nos"), list):
        pages.extend(source["page_nos"])
    numbers = list(dict.fromkeys(n for n in pages if type(n) is int and n > 0))
    ids = source.get("page_ids")
    if material is None and not numbers and not ids:
        return []
    return [{"material_id": material, "page_nos": numbers, "page_ids": ids if isinstance(ids, list) else []}]


def canonical_answer(q: Any, raw: Any) -> Any:
    value = answer_value(raw)
    if q.kind in CHOICE_KINDS:
        choices = _choices(q.options or [])
        ids = {choice["text"]: choice["id"] for choice in choices}
        if q.kind == "single_choice":
            return {"choice_id": ids.get(str(value)) if value is not None else None}
        return {"choice_ids": [ids[str(item)] for item in value if str(item) in ids] if isinstance(value, list) else []}
    if q.kind == "boolean":
        return {"value": boolean_key(value)}
    if q.kind == "fill":
        accepted = value if isinstance(value, list) else ([] if value is None else [value])
        return {"blanks": [{"id": "b1", "accepted": accepted}]}
    return raw


def validate_definition(q: Any) -> None:
    """Shared by hand authoring, imports, generation and review through QuestionInput."""
    if q.kind in STRUCTURED_KINDS:
        if q.options or q.samples or q.hidden_cases or q.starter_code:
            raise ValueError("代码理解题请使用结构化题面，不使用选项或编程题用例")
        if q.source.get("usage") == "assessment":
            raise ValueError("代码理解题仅可用于客观练习，不能设为测验专用")
    elif q.structure is not None:
        raise ValueError("当前题型不支持结构化代码题面")
    if q.status == "ready" and not q.chapter_ids:
        raise ValueError("就绪题目必须关联章节")
    question_type(q.kind).validate_definition(q)
    validate_coding_metadata(q.kind, q.status, q.starter_code, q.answer, q.source)
    if q.kind == "single_choice" and q.status == "ready" and (
        any(not isinstance(option, str) or not option.strip() for option in q.options) or len(set(q.options)) != len(q.options)
    ):
        raise ValueError("单选题须使用非空且不重复的选项文本")


def _question_payload(question: Any, *, student: bool) -> dict[str, Any]:
    definition = asdict(QuestionDefinition.of(question))
    if student and question.kind == "code_compare":
        # Older records keep their original examples for authoring and history only.
        definition["body"].pop("tests", None)
    return {
        "id": question.id,
        "title": question.title,
        "kind": question.kind,
        "prompt": question.prompt,
        "options": question.options,
        "samples": _samples(question.samples or []),
        "hints": question.hints,
        "starter_code": question.starter_code,
        **({"structure": definition["body"]} if question.kind in STRUCTURED_KINDS else {}),
        **({"content_revision": definition["content_revision"]} if question.kind in STRUCTURED_KINDS and is_v2(question.structure) else {}),
        "source": public_source(question.source),
        "definition": definition,
    }


def public_question(question: Any) -> dict[str, Any]:
    return _question_payload(question, student=True)


def teacher_definition(q: Any, secret: Any, chapter_ids: list[int], knowledge_point_ids: list[int]) -> dict[str, Any]:
    payload = _question_payload(q, student=False)
    payload["definition"].update(
        chapter_ids=chapter_ids, knowledge_point_ids=knowledge_point_ids, references=references(q.source),
    )
    payload["answer_key"] = {
        "answer": canonical_answer(q, secret.answer) if secret is not None else None,
        "hidden_cases": secret.hidden_cases if secret is not None else [],
        "explanation": q.source.get("explanation") if isinstance(q.source, dict) else None,
        "release": "after_grading",
    }
    return payload


def is_envelope(value: Any) -> bool:
    return isinstance(value, dict) and "schema_version" in value


def decode_response(q: Any, value: Any) -> Any:
    """Decode an objective response against the issued version before grading or replay."""
    if not is_envelope(value):
        return value
    invalid = HTTPException(422, "作答格式或题型不匹配")
    if (set(value) != {"schema_version", "revision", "kind", "response"}
            or type(value["schema_version"]) is not int or value["schema_version"] != SCHEMA
            or type(value["revision"]) is not int or value["kind"] != q.kind):
        raise invalid
    if value["revision"] != q.definition_revision:
        raise HTTPException(409, "题目版本已变化，请重新载入题位")
    data = value["response"]
    if not isinstance(data, dict):
        raise invalid
    if q.kind in CHOICE_KINDS:
        options = {choice["id"]: choice["text"] for choice in _choices(q.options)}
        keys = data.get("choice_ids") if q.kind == "multiple_choice" else [data.get("choice_id")]
        if (set(data) != ({"choice_ids"} if q.kind == "multiple_choice" else {"choice_id"})
                or not isinstance(keys, list) or not keys or len(keys) > len(options)
                or any(not isinstance(k, str) or k not in options for k in keys) or len(set(keys)) != len(keys)):
            raise invalid
        return [options[k] for k in keys] if q.kind == "multiple_choice" else options[keys[0]]
    if q.kind == "boolean" and set(data) == {"value"} and type(data["value"]) is bool:
        return data["value"]
    if q.kind == "fill" and set(data) == {"blanks"}:
        blanks = data["blanks"]
        if isinstance(blanks, dict) and set(blanks) == {"b1"} and isinstance(blanks["b1"], str):
            return blanks["b1"]
    if q.kind in STRUCTURED_KINDS and not is_envelope(data):
        return data
    raise invalid


def grading_receipt(question_id: str, revision: int | None, status: str) -> dict[str, Any]:
    return {"schema_version": SCHEMA, "question_id": question_id, "revision": revision, "legacy": revision is None, "status": status}
