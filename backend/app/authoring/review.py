"""Review candidates, check for races against the bank and insert approved versions only."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..case_contracts import is_v2
from ..case_evidence import mark_verified
from ..course_content.question_contracts import QuestionInput
from ..course_content.questions import stage_question
from ..course_studio import adapter
from ..models import CourseInstance, Question, QuestionChapter, QuestionKnowledgePoint, User, now
from ..question_similarity import QuestionFingerprint, is_repetitive_pair, question_fingerprint
from ..question_types import CORE_OBJECTIVE_KINDS, STRUCTURED_KINDS
from ..teacher_scope import scoped_key
from .contracts import Edit
from .evidence import digest
from .generation_coding import debug_input_problem
from .intent import preserve_answer, requested_examples, same_steps
from .models import AuthoringItem, AuthoringJob
from .verification import example_issue, verify_objective_question

_VALIDATOR = 10


class UnmetRequirement(ValueError):
    pass


class Duplicate(ValueError):
    pass


def avoid_stems(db: Session, job: AuthoringJob, user: User, items: list[AuthoringItem]) -> list[str]:
    # Avoid topics outside a lesson's cutoff. Never include answers or solutions.
    first = items[0]
    points = {item.plan["point_id"] for item in items if item.plan.get("point_id")}
    kinds = {item.plan["kind"] for item in items}
    relevant: list[str] = []
    other: list[str] = []
    if job.origin != "lesson":
        same_point = select(QuestionKnowledgePoint.question_id).where(
            QuestionKnowledgePoint.question_id == Question.id,
            QuestionKnowledgePoint.knowledge_point_id.in_(points),
        ).exists()
        bank = (
            adapter.visible_query(Question, job.course_instance_id, user)
            .join(QuestionChapter, QuestionChapter.question_id == Question.id)
            .where(QuestionChapter.chapter_id == first.plan["chapter_id"], Question.kind.in_(kinds))
            .with_only_columns(Question.prompt, same_point.label("same_point"))
            .order_by(same_point.desc(), Question.id)
            .limit(10)
        )
        for stem, related in db.execute(bank):
            (relevant if related else other).append(stem)
    results = db.scalars(
        select(AuthoringItem)
        .where(AuthoringItem.job_id == job.id, AuthoringItem.status.in_(("approved", "review", "running")))
        .order_by(AuthoringItem.ordinal)
    )
    own = {item.key for item in items if item.operation in {"revise", "replace"}}
    for row in results:
        if row.key in own or row.plan["chapter_id"] != first.plan["chapter_id"]:
            continue
        if (row.plan.get("after_page_no") or 0) > (first.plan.get("after_page_no") or 0):
            continue
        prompt = (row.result.get("question") or {}).get("prompt")
        if prompt:
            related = row.plan.get("point_id") in points and row.plan["kind"] in kinds
            (relevant if related else other).append(prompt)
    # A large batch should not push every relevant stem out of the model's
    # bounded avoid list. Approved questions can already occur in both lists.
    candidates = dict.fromkeys(str(s)[:150] for s in [*reversed(relevant), *reversed(other)] if s)
    return list(candidates)[:12]


def _fp(q: dict) -> QuestionFingerprint:
    return question_fingerprint(q["prompt"], q["kind"], title=q["title"], options=q["options"], structure=q.get("structure"))


def _identity(q: dict, fp: QuestionFingerprint) -> str:
    # The similarity key deliberately strips punctuation. A minus sign, quotes
    # and Python indentation must survive an *exact* match, though.
    if fp.structure_key:
        return digest([fp.kind, fp.structure_key])
    prompt = q["prompt"].replace("\r\n", "\n").strip()
    options = sorted(str(option).strip() for option in q["options"] or [])
    return digest([fp.kind, prompt, options])


class Inventory:
    """Use inside a course write transaction. Compare in-flight items, never return another teacher's private content."""

    def __init__(self, db: Session, job: AuthoringJob, user: User):
        self.rows: list[tuple[int | None, str | None, bool, str, QuestionFingerprint, str]] = []
        self.teacher = job.teacher_id
        visible = adapter.visible_query(Question, job.course_instance_id, user).with_only_columns(
            Question.id, Question.prompt, Question.title, Question.kind, Question.options, Question.structure
        )
        for q in db.execute(visible).mappings():
            self.add(dict(q), None, q["id"], True)
        pending = (
            select(AuthoringItem, AuthoringJob.teacher_id)
            .join(AuthoringJob)
            .where(
                AuthoringJob.course_instance_id == job.course_instance_id,
                AuthoringJob.status != "cancelled",
                AuthoringItem.status.in_(("review", "queued", "running")),
            )
        )
        for item, owner in db.execute(pending):
            if item.result.get("question"):
                self.add(item.result["question"], item.id, None, owner == self.teacher)

    def add(self, q: dict, item_id: int | None, qid: str | None, visible: bool) -> None:
        fp = _fp(q)
        self.rows.append((item_id, qid, visible, q["prompt"], fp, _identity(q, fp)))

    def match(self, q: dict, exclude: int) -> dict | None:
        candidate = _fp(q)
        key = _identity(q, candidate)
        found = None
        for item_id, qid, visible, prompt, fp, identity in self.rows:
            exact = key == identity
            if item_id == exclude or (not exact and not is_repetitive_pair(candidate, fp)):
                continue
            hit = {
                "prompt": prompt[:1600] if visible else "同一课程的另一份出题任务有相似题目",
                "id": qid if visible else None,
                "exact": exact,
                "signature": identity,
            }
            if exact:
                return hit
            if not found:
                found = hit
        return found


def candidate(job: AuthoringJob, item: AuthoringItem, out: dict, locations: dict, inventory: Inventory) -> dict:
    q = out["question"]
    source = dict(q["source"])
    number = source.pop("page_number", None)
    if number not in locations or list(locations[number]) not in item.evidence.get("focus", item.evidence["primary"]):
        raise ValueError("题目依据页不在出题范围内")
    for word in requested_examples(item.plan):
        if word.casefold() not in q["prompt"].casefold():
            raise UnmetRequirement(f"题干未采用本题指定的「{word}」，请围绕这一要求重新出题")
    mid, no = locations[number]
    source.update(material_id=mid, page_no=no)
    if job.origin == "assessment":
        source["usage"] = "assessment"
    if q["kind"] != item.plan["kind"]:
        raise ValueError("题型与计划不符")
    payload = {
        **q,
        "source": source,
        "chapter_ids": [item.plan["chapter_id"]],
        "source_type": "ai_generated",
        "knowledge_point_ids": [item.plan["point_id"]] if item.plan.get("point_id") else [],
    }
    verify = out["verification"]
    if q["kind"] not in CORE_OBJECTIVE_KINDS and verify != "sandbox":
        raise ValueError("题目未完成隔离验证")
    if q["kind"] in STRUCTURED_KINDS and is_v2(q["structure"]):
        payload["answer"] = mark_verified(q["kind"], q["structure"], q["answer"], job.course_instance_id)
    QuestionInput.model_validate({**payload, "status": "ready"}, strict=True)
    base = item.result.get("suggestion") or item.result
    previous = base.get("question")
    if (previous and item.operation == "revise" and q["kind"] == "python"
            and source.get("difficulty") != previous["source"].get("difficulty")
            and same_steps(previous["answer"]["reference_solution"], payload["answer"]["reference_solution"])):
        raise UnmetRequirement("程序仍按原有步骤求解，未体现难度调整。请明确需要减少或增加的计算条件")
    if previous and item.operation == "revise" and q["kind"] in CORE_OBJECTIVE_KINDS and preserve_answer(item.plan.get("revision_note", "")):
        before, after = previous["answer"], payload["answer"]
        if isinstance(before, list) and isinstance(after, list):
            before, after = sorted(before), sorted(after)
        if before != after:
            raise UnmetRequirement("修改改变了原答案，请保留原有条件、数值和各选项，只调整情境、措辞和解析")
    if previous and _identity(previous, _fp(previous)) == _identity(payload, _fp(payload)):
        if item.operation != "revise" or (
            previous.get("source", {}).get("explanation") == source.get("explanation") and previous.get("answer") == payload.get("answer")
        ):
            raise Duplicate("与原题相同，请换一种考法")
    hit = inventory.match(payload, item.id)
    if hit and hit["exact"]:
        raise Duplicate("题目已存在，请换一种考法")
    intro = out.get("scene_intro")
    if item.operation == "revise" and previous and previous["prompt"] == payload["prompt"]:
        intro = base.get("scene_intro")
    return {
        "question": payload, "validator": _VALIDATOR, "verification": verify, "duplicate": hit,
        "scene_intro": intro,
        "warnings": out.get("warnings", []), "ai_review": out.get("ai_review"),
    }


def edit_candidate(item: AuthoringItem, change: Edit, inventory: Inventory) -> dict:
    q = item.result["question"]
    if q["kind"] not in CORE_OBJECTIVE_KINDS:
        raise HTTPException(422, "请通过换题或 AI 改题重新执行隔离验题")
    fields = change.model_dump(exclude_none=True)
    source = dict(q["source"])
    if "explanation" in fields:
        source["explanation"] = fields.pop("explanation").strip()
    revised = {**q, **fields, "source": source}
    try:
        QuestionInput.model_validate({**revised, "status": "ready"}, strict=True)
        if q["kind"] in {"single_choice", "multiple_choice"}:
            options = revised["options"]
            if len(options) != 4 or len({v.strip() for v in options if v.strip()}) != 4:
                raise ValueError("请填写四个不重复的选项")
        elif revised.get("options") != q["options"]:
            raise ValueError("此题型不支持修改选项")
        verification = verify_objective_question(revised)
    except ValidationError as exc:
        raise HTTPException(422, "请核对题干、选项和答案格式") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    hit = inventory.match(revised, item.id)
    if hit and hit["exact"]:
        raise HTTPException(409, "该题已经存在，不能重复入库")
    return {
        "question": revised,
        "duplicate": hit,
        "verification": verification,
        "validator": _VALIDATOR,
        "warnings": [],
    }


def _verdict(data: dict) -> tuple[str | None, str | None]:
    """Evaluate drafts from an earlier verifier without changing their saved state."""
    q = data.get("question")
    if q and data.get("validator") != _VALIDATOR and (issue := example_issue(q)):
        return None, issue
    if q and q.get("kind") == "python" and q.get("source", {}).get("coding_type") == "debug" and data.get("validator") != _VALIDATOR:
        if cause := debug_input_problem(q.get("starter_code", ""), (q.get("answer") or {}).get("reference_solution", "")):
            return None, cause
    if not q or q.get("kind") not in CORE_OBJECTIVE_KINDS or data.get("validator") == _VALIDATOR:
        return data.get("verification"), None
    try:
        return verify_objective_question(q), None
    except ValueError as exc:
        return None, str(exc)


def require_valid(data: dict) -> None:
    _, reason = _verdict(data)
    if reason:
        raise HTTPException(409, f"{reason}。请修改或换一道题后再通过。")


def require_reviewable(data: dict) -> None:
    verdict, reason = _verdict(data)
    kind = (data.get("question") or {}).get("kind")
    if not reason and ((verdict == "manual" and kind in CORE_OBJECTIVE_KINDS) or (verdict == "sandbox" and kind == "code_compare")):
        return
    raise HTTPException(409, "可以对尚未验算的基础题或代码辨析题发起 AI 复审")


def approve(db: Session, course: CourseInstance, user: User, item: AuthoringItem, inventory: Inventory) -> None:
    data = item.result
    if item.skipped or data.get("suggestion") or data.get("duplicate"):
        raise HTTPException(409, "请先处理跳过、相似题或待确认的修改建议")
    if (data.get("ai_review") or {}).get("status") == "attention" and not item.checked:
        raise HTTPException(409, "AI 复审有疑问，请先单独核对并通过本题，或修改后重新审核。")
    require_valid(data)
    q = data["question"]
    match = inventory.match(q, item.id)
    if match and (match["exact"] or match["signature"] != data.get("kept")):
        raise HTTPException(409, "题库刚刚发生变化，有相同或相似题目，请换题后再入库")
    try:
        body = QuestionInput.model_validate({**q, "status": "ready", "source": {**q["source"], "created_at": now().isoformat()}}, strict=True)
    except ValidationError as exc:
        raise HTTPException(422, "题目未通过入库校验，请修改或重新生成") from exc
    key = scoped_key(course.id, "question", body.id)
    question = Question(id=key, stable_id=body.id, course_instance_id=course.id, owner_id=course.teacher_id, origin="ai_generated")
    stage_question(db, user, question, body)
    item.question_id = key
    item.status = "approved"
    item.checked = True


def _public_checks(result: dict, recheck: bool) -> dict:
    verification, reason = _verdict(result) if recheck else (result.get("verification"), None)
    # A manual verdict in older versions does not prove there was a second answer.
    # Even a newly computable draft must surface an unresolved previous
    # disagreement while it is still excluded from bulk approval.
    audit = result.get("ai_review") if not reason else None
    if verification == "computed" and audit and audit.get("status") != "attention":
        audit = None
    obsolete = {"请核对本题的答案和解析", "请人工核对"}
    if audit and audit.get("status") == "matched":
        obsolete.add("已验证两段程序的输出不同，请核对正确程序是否符合题意")
    return {
        "verification": verification,
        "blocked_reason": reason,
        "warnings": [w for w in result.get("warnings", []) if w.rstrip("。.！!") not in obsolete],
        "ai_review": audit,
    }


def public_result(result: dict[str, Any], *, recheck: bool = False) -> dict:
    def render(q: dict | None) -> dict | None:
        if not q:
            return None
        payload = {k: v for k, v in q.items() if k not in {"hidden_cases", "status", "source_type"}}
        if isinstance(payload.get("answer"), dict):
            payload["answer"] = {k: v for k, v in payload["answer"].items() if k != "verification"}
        return payload

    hit = result.get("duplicate")
    suggestion = result.get("suggestion")
    return {
        "question": render(result.get("question")),
        "suggestion": render((suggestion or {}).get("question")),
        "previous_suggestion": render(result.get("previous")),
        "suggestion_checks": _public_checks(suggestion, recheck) if suggestion else None,
        **_public_checks(result, recheck),
        "error": result.get("error", ""),
        "duplicate": {k: v for k, v in hit.items() if k != "signature"} if hit else None,
    }
