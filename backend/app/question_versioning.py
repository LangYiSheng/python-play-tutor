"""Record immutable editions, once per successful authoring transaction.

Writers populate the statement, private answer and associations across several
flushes. Capture the complete definition at the outer transaction boundary,
including imports, approval, generation and hand edits. Read-only and student
transactions never fetch a question bank for this purpose.
"""

from collections import defaultdict
from itertools import batched, chain
from typing import Any

from sqlalchemy import event, select
from sqlalchemy.orm import Session, undefer

from .answer_values import same_json
from .question_format_v1 import snapshot_parts

_QUEUE = "pending_question_editions"


def track_definition(db: Session, question_id: str) -> None:
    """Bulk association deletes bypass ORM flush events."""
    db.info.setdefault(_QUEUE, set()).add(question_id)


def install(Question: Any, Secret: Any, ChapterLink: Any, PointLink: Any, Version: Any) -> None:
    @event.listens_for(Session, "before_flush")
    def track(db: Session, context: Any, instances: Any) -> None:
        for item in chain(db.new, db.dirty, db.deleted):
            if isinstance(item, Question):
                if item in db.new and not item.origin:
                    item.origin = "ai_generated" if item.source_type == "ai_generated" else "imported"
                track_definition(db, item.id)
            elif isinstance(item, (Secret, ChapterLink, PointLink)):
                track_definition(db, item.question_id)

    @event.listens_for(Version, "before_update")
    def immutable(mapper: Any, connection: Any, target: Any) -> None:
        raise ValueError("已保存的题目版本不能覆盖")

    @event.listens_for(Session, "after_transaction_end")
    def clear(db: Session, transaction: Any) -> None:
        if transaction.parent is None:
            db.info.pop(_QUEUE, None)

    @event.listens_for(Session, "before_commit")
    def capture(db: Session) -> None:
        if db.in_nested_transaction():
            return
        db.flush()
        ids = db.info.pop(_QUEUE, set())
        for chunk in batched(ids, 350):
            chapters: dict[str, list[int]] = defaultdict(list)
            points: dict[str, list[int]] = defaultdict(list)
            for qid, cid in db.execute(
                select(ChapterLink.question_id, ChapterLink.chapter_id).where(ChapterLink.question_id.in_(chunk)).order_by(ChapterLink.chapter_id)
            ):
                chapters[qid].append(cid)
            for qid, pid in db.execute(
                select(PointLink.question_id, PointLink.knowledge_point_id).where(PointLink.question_id.in_(chunk)).order_by(PointLink.knowledge_point_id)
            ):
                points[qid].append(pid)
            rows = db.execute(
                select(Question, Secret, Version)
                .outerjoin(Secret, Secret.question_id == Question.id)
                .outerjoin(Version, (Version.question_id == Question.id) & (Version.revision == Question.definition_revision))
                .options(undefer(Version.private_payload))
                .where(Question.id.in_(chunk), Question.kind != "retired")
            )
            for q, secret, current in rows:
                public, private = snapshot_parts(q, secret)
                if current is not None:
                    if (same_json(current.public_payload, public) and same_json(current.private_payload, private)
                            and current.chapter_ids == chapters[q.id] and current.knowledge_point_ids == points[q.id]):
                        continue
                    q.definition_revision += 1
                db.add(Version(
                    question_id=q.id, revision=q.definition_revision, public_payload=public, private_payload=private,
                    chapter_ids=chapters[q.id], knowledge_point_ids=points[q.id],
                ))
