"""Scoped proof of a successful isolated run. Never trust a client status flag."""

from hashlib import sha256
import hmac
import json
import os
from pathlib import Path
import secrets
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select

from .answer_values import same_json
from .case_contracts import check_question_size, is_v2, validate_cases


def creation_enabled() -> bool:
    return os.getenv("REBORN_PRACTICE_CASES", "1").strip().lower() not in ("0", "false", "off")


def _key() -> bytes:
    path = Path(os.getenv("REBORN_STORAGE_ROOT", "storage")) / ".secrets" / "practice.key"
    try:
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            try:
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                pass
            else:
                with os.fdopen(fd, "wb") as stream:
                    stream.write(secrets.token_bytes(32))
        key = path.read_bytes()
        if len(key) == 32:
            return key
    except OSError:
        pass
    raise HTTPException(503, "验题密钥存储暂不可用，请检查存储目录后重试")


def without_proof(answer: Any) -> Any:
    if isinstance(answer, dict) and "verification" in answer:
        return {k: v for k, v in answer.items() if k != "verification"}
    return answer


def authored_answer(structure: Any, answer: Any) -> Any:
    """Only include author-editable content in revision and history comparisons."""
    if not is_v2(structure) or answer is None:
        return answer
    data = without_proof(answer)
    if "example" in data:
        data = {k: v for k, v in data.items() if k != "check_digests"}
        data = {**data, "example": {k: v for k, v in data["example"].items() if k not in ("A", "B")},
                "checks": data.get("checks", [])}
    return data


def _signature(kind: str, structure: dict[str, Any], answer: dict[str, Any], course_id: int) -> str:
    # Bump when the execution policy changes. Covers derived A/B results too.
    data = ["practice-cases-v2.1", course_id, kind, structure, without_proof(answer)]
    blob = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hmac.new(_key(), blob.encode(), sha256).hexdigest()


def mark_verified(kind: str, structure: dict[str, Any], answer: dict[str, Any], course_id: int) -> dict[str, Any]:
    signed = {**answer, "verification": _signature(kind, structure, answer, course_id)}
    check_question_size(signed)
    return signed


def prepared_answer(kind: str, structure: dict[str, Any], answer: dict[str, Any] | None, course_id: int, *,
                    ready: bool, force: bool = False, rows: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    from .case_verification import CaseVerificationUnavailable, verify_cases

    try:
        validate_cases(kind, structure, answer, draft=not ready)
        if answer is None:
            return None
        token = answer.get("verification")
        if not force and token and hmac.compare_digest(token.encode(), _signature(kind, structure, answer, course_id).encode()):
            return answer
        data: dict[str, Any] = authored_answer(structure, answer)
        if not ready:
            return data
        verified = verify_cases(kind, structure, data, rows=rows)
        return mark_verified(kind, structure, verified, course_id)
    except CaseVerificationUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def check_history(db: Any, question: Any, structure: dict[str, Any] | None, modified: bool) -> None:
    from .models import PracticeRoundItem, Submission

    if not modified or not (is_v2(structure) or is_v2(question.structure)):
        return
    for model in (PracticeRoundItem, Submission):
        if db.scalar(select(model.id).where(model.question_id == question.id).limit(1)) is not None:
            raise HTTPException(409, "题目已进入练习或已有作答，请另存为新题，保留原题与历史成绩")


def changed_content(question: Any, previous: Any, body: dict[str, Any], answer: Any, hidden_cases: list[dict[str, Any]]) -> bool:
    return (not previous or any(not same_json(getattr(question, k), body[k])
                                for k in ("kind", "prompt", "options", "samples", "starter_code", "structure"))
            or not same_json(authored_answer(question.structure, previous.answer), authored_answer(body["structure"], answer))
            or previous.hidden_cases != hidden_cases)
