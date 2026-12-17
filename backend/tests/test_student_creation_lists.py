"""Bounded creation queries, privacy and aggregate regression cases."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session

from app.creation import Rating, Review, Viewed, Work, reward
from app.creation_inbox import inbox, record
from app.creation_lists import ledger, statistics, works_page
from app.market.models import CurrencyLedger
from app.models import (
    KnowledgePoint, Membership, Question, QuestionVersion, Submission, TownPreviewStudent, User,
)


class CreationListsTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (Work, Review, Rating, Viewed, CurrencyLedger, Membership, Submission, User,
                      TownPreviewStudent, Question, QuestionVersion, KnowledgePoint):
            model.__table__.create(engine)
        self.db = Session(engine, expire_on_commit=False)
        self.addCleanup(self.db.close)
        self.student = SimpleNamespace(id=1, role="student")
        self.teacher = SimpleNamespace(id=8, role="teacher")
        for name in ("creation_lists.authorize_classroom", "creation_lists.own_classroom",
                     "creation_inbox.own_classroom", "creation.own_classroom"):
            self.enterContext(patch("app." + name, return_value=SimpleNamespace(course_id=1)))
        for i in range(1, 14):
            self.db.add(User(id=i, name="测试学生", student_id=str(i), password_hash="test"))
            self.db.add(Membership(user_id=i, classroom_id=1))
        self.db.add(TownPreviewStudent(student_user_id=13, teacher_id=8, classroom_id=1))
        for i in range(33):
            self.db.add(Work(id=str(i), author=1, room=1, state="accepted", question="q"+str(i), chapter=1,
                             data={"title": "练习"+str(i), "kind": "boolean", "point": 1}))
        self.db.add(Work(id="other", room=2, author=1, state="accepted", chapter=1, data={"title": "他班"}))
        self.db.commit()
        self.queries = []
        event.listen(engine, "before_cursor_execute", lambda *a: self.queries.append(a[2]))

    def test_bounded_page_cost_and_first_answers(self):
        db = self.db
        db.add(Viewed(work="1", learner=2, first_correct=True))
        db.add(Viewed(work="1", learner=3, first_correct=True))
        for i, status in enumerate(("wrong_answer", "accepted")):
            db.add(Submission(id=str(i), classroom_id=1, question_id="q1", user_id=2,
                              idempotency_key=str(i), status=status, mode="submit"))
        db.add(Submission(classroom_id=1, question_id="q1", user_id=13, idempotency_key="x", status="accepted"))
        db.commit()
        self.queries.clear()
        page = works_page(1, db, self.student)
        self.assertEqual((len(page["items"]), page["total"]), (12, 33))
        self.assertLessEqual(len(self.queries), 10)
        self.assertEqual(len(works_page(1, db, self.student, page=99)["items"]), 9)
        detail = works_page(1, db, self.student, wid="1")["items"][0]["stats"]
        self.assertEqual((detail["reach"], detail["accuracy"]), (2, 50))
        self.assertFalse(works_page(1, db, self.student, wid="other")["items"])
        self.assertFalse(works_page(1, db, self.student, search="%")["items"])
        stats = statistics(1, db, self.teacher)
        self.assertEqual((stats["enrolled"], stats["authors"], stats["sums"]["触达"]), (12, 1, 2))
        self.assertEqual(len(stats["items"]), 10)
        self.assertEqual(len(statistics(1, db, self.teacher, export=True, scope="none")["items"]), 11)

    def test_receipts_never_identify_voters(self):
        db = self.db
        for i in (1, 10):
            work = db.get(Work, str(i))
            reward(db, work, "adoption")
            for voter in range(2, 13):
                reward(db, work, "recognition", voter)
        db.commit()
        summary = ledger(1, db, self.student)
        self.assertEqual((summary["amount"], summary["total"]), (32, 2))
        self.assertEqual(ledger(1, db, self.student, kind="recognition")["amount"], 22)
        details = ledger(1, db, self.student, wid="1")
        self.assertEqual((len(details["items"]), details["total"]), (10, 12))
        self.assertEqual(set(details["items"][0]), {"kind", "time", "amount"})
        self.assertFalse(ledger(1, db, SimpleNamespace(id=2), wid="1")["items"])

    def test_inbox_paging_and_history_snapshot(self):
        db = self.db
        w = db.get(Work, "1")
        db.add(Review(work=w.id, result="return", actor=8, note="请修改", snapshot=dict(w.data)))
        w.state = "draft"
        w.data = {**w.data, "title": "尚未提交的修改"}
        db.commit()
        self.assertEqual(inbox(1, db, self.teacher, tab="handled", search="尚未提交")["total"], 0)
        self.assertEqual(inbox(1, db, self.teacher, tab="handled", page=2)["total"], 33)
        w.state = "review"
        db.add(Review(work=w.id, result="review:test", actor=1, note="盲答不一致", snapshot=w.data))
        db.commit()
        current = inbox(1, db, self.teacher, search="盲答")["items"][0]
        self.assertEqual(current["category"], "revision")
        old = inbox(1, db, self.teacher, tab="handled", target="1")["items"][0]
        self.assertEqual(old["status"], "return")
        self.assertEqual(record(1, w.id, db, self.teacher, old["history"])["data"]["title"], "练习1")

    def test_paused_message_is_opt_in(self):
        from app.creation import Decision, public_reason

        w = self.db.get(Work, "1")
        w.state = "paused"
        for disclose in (False, True):
            body = Decision(note="请核对边界", share_reason=disclose)
            self.db.add(Review(work=w.id, actor=8, result="pause", note=body.note, findings=public_reason(body)))
            self.db.commit()
            result = works_page(1, self.db, self.student, wid="1")["items"][0]
            self.assertEqual(body.note in result["pause"], disclose)
