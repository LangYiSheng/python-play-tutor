"""Run with python -m unittest discover -s tests -p test_student_creation.py."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.creation import Draft, Work, definition, independent_review, reward
from app.market.models import CurrencyLedger
from app.models import TownPreviewStudent


class WorkshopTests(unittest.TestCase):
    def setUp(self):
        self.draft = Draft(
            chapter=1,
            point=1,
            material=1,
            citation=1,
            page=2,
            title="测试",
            prompt="选择数字",
            options="1\n2\na",
            kind="multiple_choice",
            answer="1，2",
            explanation="数字为 1 和 2。",
        )

    def test_validate_and_preserve_order(self):
        self.assertEqual(definition(self.draft), (["1", "2", "a"], ["1", "2"]))
        for change in ({"answer": "1,3"}, {"citation": None}, {"kind": "boolean"}, {"answer": " "}):
            with self.assertRaises(HTTPException):
                definition(self.draft.model_copy(update=change))

    @patch("app.course_studio.adapter.authoring_settings", return_value={})
    def test_no_model_needs_teacher(self, settings):
        self.assertFalse(independent_review(None, self.draft, "1 2", *definition(self.draft))[0])

    @patch(
        "app.course_studio.adapter.authoring_settings",
        return_value=dict(base_url="test", model="test", api_key="test"),
    )
    @patch("app.course_studio.engine.llm.LLMClient.chat_json")
    def test_blind_answer_required(self, chat, settings):
        import json

        report = dict(safe=True, grounded=True, solvable=True, correct=True, explained=True, difficulty="easy")
        for answer, expected in [(["1", "2"], True), (["a", "2"], False)]:
            chat.reset_mock()
            chat.side_effect = [({"answer": answer}, {}), (report, {})]
            self.assertEqual(independent_review(None, self.draft, "1 2", *definition(self.draft))[0], expected)
            blind = json.loads(chat.call_args_list[0].args[0][1]["content"])
            self.assertNotIn("answer", blind)
            self.assertNotIn("explanation", blind)

    def test_rewards(self):
        engine = create_engine("sqlite://")
        for table in (CurrencyLedger.__table__, TownPreviewStudent.__table__, Work.__table__):
            table.create(engine)
        w = SimpleNamespace(author=1, room=2, id="work", data={"title": "test"})
        with Session(engine) as db:
            for _ in range(2):
                reward(db, w, "adoption")
                reward(db, w, "featured")
                for voter in range(2, 7):
                    reward(db, w, "recognition", voter)
                db.flush()
            self.assertEqual(sum(db.scalars(select(CurrencyLedger.amount))), 45)

    def test_return_keeps_unsubmitted_edits_private(self):
        from app.creation import Decision, Review, review, reviews
        from app.models import KnowledgePoint
        from fastapi import HTTPException

        engine = create_engine("sqlite://")
        for table in (Work.__table__, Review.__table__, KnowledgePoint.__table__):
            table.create(engine)
        with Session(engine) as db, patch("app.creation.own_classroom", return_value=SimpleNamespace(course_id=7)):
            teacher = SimpleNamespace(id=9)
            work = Work(id="w", room=2, author=3, chapter=1, state="review", data=self.draft.model_dump())
            db.add(work)
            db.commit()
            with self.assertRaises(HTTPException):
                review(2, "w", "return", db, teacher, Decision(note=" "))
            review(2, "w", "return", db, teacher, Decision(note="请写明判断条件"))
            work.data = {**work.data, "title": "未提交的新题"}
            db.commit()
            rows = reviews(2, db, teacher)
            self.assertEqual(rows[0]["state"], "returned")
            self.assertEqual(rows[0]["data"]["title"], self.draft.title)
            self.assertEqual(rows[0]["note"], "请写明判断条件")
            self.assertEqual(reviews(3, db, teacher), [])
