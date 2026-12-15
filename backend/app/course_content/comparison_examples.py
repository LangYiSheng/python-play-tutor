"""Scoped, non-publishing browser checks for existing incomplete comparison drafts."""

from hashlib import sha256
import json
from types import SimpleNamespace
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.answer_values import same_json
from app.case_contracts import is_v2
from app.code_compare import has_comparison_example, validate_comparison
from app.models import Question, QuestionSecret, User
from app.teacher_scope import commit_content, teacher_instance_id

_ID = Annotated[str, Field(min_length=1, max_length=100)]


class ExampleSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_ids: list[_ID] = Field(min_length=1, max_length=100)


class ExampleRun(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: _ID
    fingerprint: str = Field(pattern="^[0-9a-f]{64}$")
    A: Any
    B: Any


class ExampleRuns(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[ExampleRun] = Field(min_length=1, max_length=100)

    @field_validator("items")
    @classmethod
    def unique(cls, items: list[ExampleRun]) -> list[ExampleRun]:
        if len({item.id for item in items}) != len(items):
            raise ValueError("同一道题仅可提交一份示例结果")
        return items


def _fingerprint(q: Question, sample: dict, revision: int) -> str:
    fields = (q.course_instance_id, q.owner_id, q.id, q.status, revision, q.title, q.prompt, q.structure, sample)
    return sha256(json.dumps(fields, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def comparison_examples(db: Session, user: User, course_id: int, body: ExampleSelection | ExampleRuns) -> dict[str, Any]:
    """Read or attach only A/B outputs, never change programs, prompts, answers or publication status."""
    runs = {r.id: r for r in body.items} if isinstance(body, ExampleRuns) else {}
    ids = list(dict.fromkeys(body.question_ids)) if isinstance(body, ExampleSelection) else list(runs)
    instance = teacher_instance_id(db, user, course_id, exclusive=bool(runs))
    statement = select(Question, QuestionSecret).join(QuestionSecret, QuestionSecret.question_id == Question.id).where(
        Question.id.in_(ids), Question.course_instance_id == instance, Question.deleted_at.is_(None),
        Question.status.in_(("draft", "disabled")),
    ).order_by(Question.id)
    if user.role != "admin":
        statement = statement.where(Question.owner_id == user.id)
    if runs:
        statement = statement.with_for_update()
    rows = {q.id: (q, secret) for q, secret in db.execute(statement.execution_options(populate_existing=True))}
    items, verified, errors = [], [], []
    changed = False
    for qid in ids:
        try:
            if qid not in rows:
                raise ValueError("题目已变更或无权验证，请刷新后重试")
            q, secret = rows[qid]
            if q.kind != "code_compare" or is_v2(q.structure):
                if runs:
                    raise ValueError("题型已变更，请刷新后重试")
                continue
            answer = secret.answer
            if not isinstance(answer, dict):
                raise ValueError("请先填写正确程序和示例输入")
            validate_comparison(SimpleNamespace(structure=q.structure, status=q.status, answer=answer))
            sample = {"program": answer["program"], "example": {"input": answer["example"]["input"]}}
            complete = has_comparison_example(answer)
            if not runs:
                if complete:
                    verified.append(qid)
                else:
                    items.append({
                        "id": qid, "title": q.title, "structure": q.structure, "answer": sample,
                        "fingerprint": _fingerprint(q, sample, q.content_revision),
                    })
                continue

            run = runs[qid]
            # A previous identical POST may already have advanced the revision by one.
            if run.fingerprint != _fingerprint(q, sample, q.content_revision - int(complete)):
                raise ValueError("题目已修改，请刷新后重新验证")
            checked = {"program": sample["program"], "example": {**sample["example"], "A": run.A, "B": run.B}}
            validate_comparison(SimpleNamespace(structure=q.structure, status="ready", answer=checked))
            if complete:
                if not same_json(answer, checked):
                    raise ValueError("示例已有不同结果，请刷新后核对")
            else:
                secret.answer = checked
                q.content_revision += 1
                changed = True
            verified.append(qid)
        except ValueError as exc:
            errors.append({"id": qid, "detail": str(exc)})
    if changed:
        commit_content(db, instance)
    response: dict[str, Any] = {"verified_ids": verified, "errors": errors}
    if not runs:
        response["items"] = items
    return response
