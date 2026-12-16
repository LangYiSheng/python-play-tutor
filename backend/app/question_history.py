"""Resolve authorized question references to immutable statement or grading data.

Callers select the learner's own course, activity and evidence first. Version
lookup is intentionally not a public endpoint. Student paths load no answer
column unless explicitly grading. An old NULL reference denotes the baseline
taken on upgrade, never the newest question.
"""

from collections.abc import Iterable, Mapping, Sequence
from itertools import batched
from types import SimpleNamespace
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session, undefer

from .models import Question, QuestionSecret, QuestionVersion

Reference = tuple[str, int | None]


def load_versions(db: Session, refs: Iterable[Reference], *, private: bool = False) -> dict[Reference, QuestionVersion]:
    keys = set(refs)
    by_version: dict[tuple[str, int], QuestionVersion] = {}
    for chunk in batched({(qid, revision or 1) for qid, revision in keys}, 350):
        query = select(QuestionVersion).where(tuple_(QuestionVersion.question_id, QuestionVersion.revision).in_(chunk))
        if private:
            query = query.options(undefer(QuestionVersion.private_payload))
        for version in db.scalars(query):
            by_version[(version.question_id, version.revision)] = version
    return {key: v for key in keys if (v := by_version.get((key[0], key[1] or 1))) is not None}


def statement(version: QuestionVersion) -> SimpleNamespace:
    return SimpleNamespace(**version.public_payload, definition_revision=version.revision)


def grading_pair(version: QuestionVersion) -> tuple[SimpleNamespace, SimpleNamespace | None]:
    q = statement(version)
    data = version.private_payload
    q.source = {**q.source, "explanation": data.get("explanation")}
    secret = SimpleNamespace(answer=data["answer"], hidden_cases=data["hidden_cases"]) if data["configured"] else None
    return q, secret


def require_version(db: Session, qid: str, revision: int | None, *, private: bool = False) -> QuestionVersion:
    version = load_versions(db, [(qid, revision)], private=private).get((qid, revision))
    if version is None:
        raise HTTPException(409, "该题位的出题版本已不可用，请联系教师")
    return version


def issued_questions(db: Session, refs: Sequence[Reference], permitted: Mapping[str, Question]) -> list[Any]:
    """Keep item order and duplicates (the arena can issue the same ID multiple times)."""
    visible = [(qid, rev) for qid, rev in refs if qid in permitted]
    changed = {ref for ref in visible if (ref[1] or 1) != permitted[ref[0]].definition_revision}
    versions = load_versions(db, changed)
    if changed - versions.keys():
        raise HTTPException(409, "该题位的出题版本已不可用，请联系教师")
    return [statement(versions[ref]) if ref in versions else permitted[ref[0]] for ref in visible]


def issued_grading_pair(db: Session, question: Question, revision: int | None) -> tuple[Any, Any]:
    if question.definition_revision == (revision or 1):
        return question, db.get(QuestionSecret, question.id)
    return grading_pair(require_version(db, question.id, revision, private=True))
