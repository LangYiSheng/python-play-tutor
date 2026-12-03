"""Academic and pending outcomes shared by assessment sheets and chapter progress."""
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from hashlib import sha256
from typing import Any

from .question_types import question_type


def assessment_answered(question, answer, code):
    if question.kind == "python" and (code or "").strip() == (question.starter_code or "").strip():
        return False
    return question_type(question.kind).complete(question, answer, code)


ACCEPTED = {"accepted", "AC", "ac"}
GRADED = ACCEPTED | {"wrong_answer", "compile_error", "runtime_error", "time_limit", "memory_limit"}
PENDING = {"prepared", "dispatching", "queued", "running"}
GRADED_WRONG = GRADED - ACCEPTED


def grade_status(statuses, total):
    if total and len(statuses) == total and all(status in GRADED for status in statuses):
        return "graded"
    if any(status not in GRADED | PENDING for status in statuses):
        return "attention"
    return "grading"


def status_signature(
    question_ids: Sequence[str],
    statuses_by_qid: Mapping[str, str | None],
    *,
    locked: bool = True,
) -> str:
    if not locked:
        return ""
    joined = "\n".join(f"{qid}:{statuses_by_qid.get(qid) or 'missing'}" for qid in question_ids)
    return sha256(joined.encode("utf-8")).hexdigest()[:16]


def legacy_assessment_locked(
    question_ids: Sequence[str],
    statuses_by_qid: Mapping[str, str | None],
) -> bool:
    matched = [st for qid in question_ids if (st := statuses_by_qid.get(qid)) is not None]
    if not matched:
        return False
    pending = any(st not in GRADED for st in matched)
    return pending or len(matched) == len(question_ids)


def evaluate_assessment_summary(
    question_ids: Sequence[str],
    statuses_by_qid: Mapping[str, str | None],
    *,
    locked: bool = True,
) -> dict[str, Any]:
    total = len(question_ids)
    if not locked:
        return {
            "status": "draft",
            "locked": False,
            "completed": False,
            "passed": False,
            "correct_count": 0,
            "graded_count": 0,
            "total": total,
            "score": None,
            "max_score": 100,
            "status_signature": "",
        }
    present_statuses = [st for qid in question_ids if (st := statuses_by_qid.get(qid)) is not None]
    status = grade_status(present_statuses, total)
    graded_count = sum(1 for st in present_statuses if st in GRADED)
    correct_count = sum(1 for st in present_statuses if st in ACCEPTED)
    completed = status == "graded"
    score = (correct_count * 100 // total) if completed and total else None
    passed = completed and correct_count == total
    return {
        "status": status,
        "locked": True,
        "completed": completed,
        "passed": passed,
        "correct_count": correct_count,
        "graded_count": graded_count,
        "total": total,
        "score": score,
        "max_score": 100,
        "status_signature": status_signature(question_ids, statuses_by_qid, locked=True),
    }


def resolve_assessment_state(
    attempt_state: str | None,
    attempt_question_ids: Sequence[str] | None,
    attempt_submission_ids: Mapping[str, str] | None,
    fixed_question_ids: Sequence[str],
    submission_status_by_id: Mapping[str, str | None],
    legacy_status_by_qid: Mapping[str, str | None],
    *,
    binding_valid: bool = True,
    submission_status_by_qid_sid: Mapping[tuple[str, str], str | None] | None = None,
) -> tuple[list[str], dict[str, str | None], bool, bool]:
    """Resolve question order, per-question status map, locked flag, and legacy flag."""
    if attempt_state in {"submitted", "legacy"}:
        qids = list(attempt_question_ids or ())
        sub_map = attempt_submission_ids or {}
        if submission_status_by_qid_sid is not None:
            statuses = {qid: submission_status_by_qid_sid.get((qid, sid)) for qid, sid in sub_map.items()}
        else:
            statuses = {qid: submission_status_by_id.get(sid) for qid, sid in sub_map.items()}
        return qids, statuses, True, attempt_state == "legacy"
    qids = list(fixed_question_ids)
    if not binding_valid:
        return qids, {}, False, False
    statuses = {qid: st for qid in qids if (st := legacy_status_by_qid.get(qid)) is not None}
    locked = legacy_assessment_locked(qids, statuses)
    return qids, statuses, locked, locked


def practice_completed(
    practice_rules: Mapping[str, Any] | None,
    session_items: Sequence[Mapping[str, Any]] | None,
    accepted_qids: Iterable[str],
    fixed_qids: Sequence[str],
    *,
    binding_valid: bool = True,
) -> bool:
    """Evaluate completion for either rule-based personal queues or fixed question lists."""
    if practice_rules:
        items = session_items or ()
        if not items:
            return False
        passed = [item for item in items if item.get("status") == "accepted"]
        if len(passed) != len(items):
            return False
        counts = Counter((item.get("knowledge_point_id"), item.get("kind")) for item in passed)
        for goal in practice_rules.get("goals", ()):
            point = goal["knowledge_point_id"]
            by_kind = {kind: count for (pid, kind), count in counts.items() if pid == point}
            if sum(by_kind.values()) < goal["total"]:
                return False
            if any(by_kind.get(kind, 0) < minimum for kind, minimum in goal.get("by_kind", {}).items()):
                return False
        return True
    if not binding_valid:
        return False
    accepted = accepted_qids if isinstance(accepted_qids, (set, frozenset)) else set(accepted_qids)
    return bool(fixed_qids) and all(qid in accepted for qid in fixed_qids)
