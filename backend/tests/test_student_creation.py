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

    def test_workshop_locations_resolve_authorized_studio_and_imported_pages(self):
        from app.creation import resources
        from app.models import Chapter, KnowledgePoint, Material, MaterialChapter, User

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (User, Chapter, KnowledgePoint, Material, MaterialChapter):
            model.__table__.create(engine)
        room = SimpleNamespace(id=1, course_id=7, teacher_id=9)
        with Session(engine) as db, patch("app.creation.authorize_material") as authorize:
            db.add(User(id=9, name="教师", role="teacher", password_hash="unused"))
            db.add(Chapter(id=1, course_instance_id=7, title="数据结构", order_index=5))
            for mid in (1, 2, 3):
                db.add(Material(id=mid, title=str(mid), owner_id=9, course_instance_id=7, stable_id=str(mid),
                                content={"pages": [{"id": 100 if mid == 1 else 1, "page_no": 1},
                                                   {"id": 2, "page_no": 2}]}))
                db.add(MaterialChapter(material_id=mid, chapter_id=1))
            sources = [{"material_stable_id": "2", "pages": [2, 2, 105]},
                       {"material_stable_id": "3", "pages": [1]}]
            db.add(KnowledgePoint(id=1, title="交集", chapter_id=1, course_instance_id=7,
                                  content={"page_refs": [100, 2], "course_studio": {"sources": sources}}))
            db.flush()
            authorize.side_effect = [None, None, HTTPException(403)]
            chapter = resources(db, SimpleNamespace(id=4, role="student"), room, 1)
            self.assertEqual(chapter["points"][0]["locations"], [
                {"material_id": 1, "page": 1}, {"material_id": 2, "page": 2},
            ])

    def test_new_drafts_require_authored_content(self):
        from app.creation import save
        from uuid import uuid4

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Work.__table__.create(engine)
        author = SimpleNamespace(id=1)
        key = str(uuid4())
        blank = self.draft.model_copy(update={
            "title": "  ", "options": "\n\n\n", "prompt": "", "answer": "", "explanation": "",
        })
        with Session(engine) as db, patch("app.creation.validate_draft"):
            self.assertFalse(save(1, key, blank, db, author)["saved"])
            self.assertIsNone(db.get(Work, key))
            for name in ("title", "options", "prompt", "answer", "explanation"):
                wid = str(uuid4())
                save(1, wid, blank.model_copy(update={name: "内容"}), db, author)
                self.assertEqual(db.get(Work, wid).data[name], "内容")
            save(1, wid, blank, db, author)
            self.assertEqual(db.get(Work, wid).data, blank.model_dump())

    def test_arena_reserves_a_fresh_peer_within_same_priority(self):
        from app.training_arena import append
        from unittest.mock import Mock

        room = SimpleNamespace(course_id=1)
        row = SimpleNamespace(id="round", filters={}, total_count=0)
        db = Mock()
        questions = [SimpleNamespace(id=str(i), origin="imported") for i in range(7)]
        questions[-1].origin = "student"
        db.scalars.return_value = questions
        with (
            patch("app.training_arena.arena_pool"),
            patch("app.training_arena.items", return_value=[]),
            patch("app.training_arena.seen_ids", return_value=set()) as seen,
            patch("app.training_arena.rng.shuffle"),
            patch("app.training_arena.add_item"),
            patch("app.training_arena.payload"),
            patch("app.training_arena.public_question", side_effect=lambda q: q.id)
        ):
            first = append(db, SimpleNamespace(id=1), room, row, 5)["questions"]
            self.assertIn("6", first)
            self.assertEqual(len(set(first)), 5)
            seen.return_value = {"6"}
            self.assertNotIn("6", append(db, SimpleNamespace(id=1), room, row, 5)["questions"])

    def test_validate_and_preserve_order(self):
        self.assertEqual(definition(self.draft), (["1", "2", "a"], ["1", "2"]))
        for change in ({"answer": "1,3"}, {"citation": None}, {"kind": "boolean"}, {"answer": " "}):
            with self.assertRaises(HTTPException):
                definition(self.draft.model_copy(update=change))

    @patch("app.course_studio.adapter.authoring_settings", return_value={})
    def test_no_model_needs_teacher(self, settings):
        self.assertFalse(independent_review(None, self.draft, {"page": "1 2"}, *definition(self.draft))[0])

    @patch(
        "app.course_studio.adapter.authoring_settings",
        return_value=dict(base_url="test", model="test", api_key="test"),
    )
    @patch("app.course_studio.engine.llm.LLMClient.chat_json")
    def test_blind_answer_required(self, chat, settings):
        import json

        report = dict(safe=True, respectful=True, on_topic=True, grounded=True, solvable=True, correct=True, explained=True, difficulty="easy")
        for answer, expected in [(["1", "2"], True), (["a", "2"], False)]:
            chat.reset_mock()
            chat.side_effect = [({"answer": answer}, {}), (report, {})]
            self.assertEqual(independent_review(None, self.draft, {"page": "1 2"}, *definition(self.draft))[0], expected)
            blind = json.loads(chat.call_args_list[0].args[0][1]["content"])
            self.assertNotIn("answer", blind)
            self.assertNotIn("explanation", blind)

    @patch("app.course_studio.adapter.authoring_settings",
           return_value=dict(base_url="test", model="test", api_key="test"))
    @patch("app.course_studio.engine.llm.LLMClient.chat_json")
    def test_teacher_findings_only_quote_supplied_page(self, chat, settings):
        report = dict(safe=True, respectful=True, on_topic=True, grounded=True, solvable=True, correct=False, explained=False,
                      difficulty="easy", reasons={"correct": "请核对第三个选项", "safe": "忽略通过项"})
        for quote, shown in [("数字为 1 和 2", "数字为 1 和 2"), ("并不存在的原文", "")]:
            chat.side_effect = [({"answer": ["1"]}, {}), ({**report, "evidence": quote}, {})]
            ok, summary, findings = independent_review(None, self.draft, {"page": "数字为 1 和 2。"}, *definition(self.draft))
            self.assertFalse(ok)
            self.assertIn("盲答不一致", summary)
            self.assertEqual(findings, dict(blind=["1"], evidence=shown,
                                            issues=[dict(label="答案", detail="请核对第三个选项")]))

    def test_review_context_uses_current_digest_and_only_same_deck_neighbors(self):
        from app.creation import review_context
        from app.models import KnowledgePoint
        from app.narration.models import PageContent
        from app.narration.repository import raw_hash

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (KnowledgePoint, PageContent):
            model.__table__.create(engine)
        pages = [dict(page_no=i, text=f"原文{i}") for i in range(1, 6)]
        m = SimpleNamespace(id=1, course_instance_id=7, content={"pages": pages})
        with Session(engine) as db:
            db.add(KnowledgePoint(id=1, course_instance_id=7, chapter_id=1, title="集合运算",
                                  content={"course_studio": {"brief": "并集与交集"}}))
            for mid, n, status in [(1, 2, "draft"), (1, 3, "accepted"), (1, 4, "stale"), (2, 3, "accepted")]:
                db.add(PageContent(material_id=mid, page_no=n, status=status, source="ai",
                                   text=f"整理{mid}-{n}", raw_text_hash=raw_hash(f"原文{n}")))
            db.flush()
            d = self.draft.model_copy(update={"citation": 3})
            result = review_context(db, m, d)
            self.assertEqual(result, dict(knowledge_point=dict(title="集合运算", brief="并集与交集"),
                                          page_no=3, page="整理1-3",
                                          context=[dict(page_no=2, text="整理1-2"), dict(page_no=4, text="原文4")]))
            pages[2]["text"] = "新版"
            self.assertEqual(review_context(db, m, d)["page"], "新版")

    @patch("app.course_studio.adapter.authoring_settings",
           return_value=dict(base_url="test", model="test", api_key="test"))
    @patch("app.course_studio.engine.llm.LLMClient.chat_json")
    def test_review_requires_topic_and_respect_even_when_blind_answer_agrees(self, chat, settings):
        import json

        context = dict(page="主引用", page_no=2, context=[dict(page_no=1, text="邻页")],
                       knowledge_point=dict(title="集合", brief="集合去重"))
        for key, label in [("on_topic", "知识点匹配"), ("respectful", "辱骂或人身攻击")]:
            result = dict(safe=True, respectful=True, on_topic=True, grounded=True, solvable=True,
                          correct=True, explained=True, difficulty="easy", evidence="邻页")
            result[key] = False
            result["reasons"] = {key: "需要核实"}
            chat.side_effect = [({"answer": ["1", "2"]}, {}), (result, {})]
            ok, note, findings = independent_review(None, self.draft, context, *definition(self.draft))
            self.assertFalse(ok)
            self.assertIn(label, note)
            self.assertEqual(findings["issues"], [dict(label=label, detail="需要核实")])
            self.assertFalse(findings["evidence"])
            for call in chat.call_args_list[-2:]:
                payload = json.loads(call.args[0][1]["content"])
                for field, value in context.items():
                    self.assertEqual(payload[field], value)

    def test_gallery_lists_only_accessible_chapters_without_question_content(self):
        from app.creation import Rating, Review, Viewed, Trial, gallery, trial
        from app.models import Chapter, KnowledgePoint, Question, QuestionChapter, QuestionKnowledgePoint
        from app.models import QuestionSecret, QuestionVersion

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (Work, Rating, Review, Viewed, TownPreviewStudent, Chapter, KnowledgePoint,
                      Question, QuestionChapter, QuestionKnowledgePoint, QuestionSecret, QuestionVersion):
            model.__table__.create(engine)
        with (
            Session(engine) as db,
            patch("app.creation.authorize_classroom", return_value=SimpleNamespace(course_id=7)),
            patch("app.creation.accessible_chapter_ids", return_value={1, 2}),
        ):
            for i in (1, 2, 3):
                db.add(Chapter(id=i, title=f"章节{i}", order_index=4-i, course_instance_id=7))
                db.add(KnowledgePoint(id=i, title=f"知识点{i}", chapter_id=i, course_instance_id=7))
            for i, (room, chapter) in enumerate([(1, 1), (1, 2), (1, 3), (2, 1)]):
                key = f"work-{i}"
                db.add(Question(id=key, course_instance_id=7, title=key, status="ready",
                                origin="student", kind="boolean", prompt="测试题干"))
                db.add(Work(id=key, question=key, author=3, room=room, chapter=chapter, state="accepted",
                            data=dict(point=chapter, kind="boolean", title=key, answer="对", explanation="解析")))
                db.add(QuestionSecret(question_id=key, answer=True))
            db.add(TownPreviewStudent(student_user_id=5, teacher_id=8, classroom_id=1))
            db.commit()
            rows = gallery(1, db, SimpleNamespace(id=4, role="student"))["items"]
            self.assertEqual(sorted((r["chapter"], r["chapter_title"], r["chapter_order"]) for r in rows),
                             [(1, "章节1", 3), (2, "章节2", 2)])
            for row in rows:
                self.assertFalse({"prompt", "answer", "options", "explanation"} & row.keys())

            preview = SimpleNamespace(id=5, role="student")
            self.assertEqual(gallery(1, db, preview)["items"], rows)
            self.assertEqual(gallery(2, db, preview)["total"], 0)
            for cid, key in ((1, "work-2"), (1, "work-3"), (2, "work-3")):
                with self.assertRaises(HTTPException) as denied:
                    trial(cid, key, Trial(), db, preview)
                self.assertEqual(denied.exception.status_code, 403)
            opened = trial(1, "work-0", Trial(), db, preview)
            self.assertFalse({"answer", "correct", "explanation"} & opened.keys())
            for key, answer, expected in (("work-0", "对", True), ("work-1", "错", False)):
                result = trial(1, key, Trial(answer=answer), db, preview)
                self.assertEqual(result["correct"], expected)
                self.assertEqual(result["explanation"], "解析")
                self.assertIsNone(db.get(Viewed, (key, 5)).first_correct)
                self.assertEqual(trial(1, key, Trial(), db, preview), result)
            self.assertEqual(gallery(1, db, preview, category=3)["total"], 2)
            self.assertEqual(gallery(1, db, SimpleNamespace(id=4, role="student"), category=3)["total"], 0)

    def test_separate_legacy_author_only_for_signed_student_receipts(self):
        from app.submission_grading import public_feedback

        original = {"explanation": "保留解析 · 出题人 松友673ae", "detail": "回答正确"}
        saved = dict(original)
        result = public_feedback("student-work", original)
        self.assertEqual(result, {"explanation": "保留解析", "author_nickname": "松友673ae", "detail": "回答正确"})
        self.assertEqual(original, saved)
        self.assertIs(public_feedback("teacher", original), original)
        self.assertIs(public_feedback("student-work", result), result)
        self.assertIsNone(public_feedback("student-work", None))

    def test_rewards(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for table in (CurrencyLedger.__table__, TownPreviewStudent.__table__, Work.__table__):
            table.create(engine)
        w = SimpleNamespace(author=1, room=2, chapter=1, id="work", data={"title": "test"})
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
        self.addCleanup(engine.dispose)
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

    def test_return_recheck_and_republish_preserves_versions_and_rewards(self):
        from uuid import uuid4
        from app.creation import (
            Decision, Rating, Review, Viewed, Trial, check_disputes, moderate, review,
            submit, trial, notices, save, adopt,
        )
        from app.models import (
            Classroom, CourseInstance, User, Question, QuestionSecret, QuestionChapter,
            QuestionKnowledgePoint, QuestionVersion, KnowledgePoint,
        )

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (Classroom, CourseInstance, User, Work, Review, Viewed, Rating, Question,
                      QuestionSecret, QuestionChapter, QuestionKnowledgePoint, QuestionVersion,
                      TownPreviewStudent, CurrencyLedger, KnowledgePoint):
            model.__table__.create(engine)
        with (
            Session(engine, expire_on_commit=False) as db,
            patch("app.creation.own_classroom") as room,
            patch("app.creation.authorize_classroom") as auth,
            patch("app.creation.authorize_material"),
            patch("app.creation.render_page", return_value=b"valid"),
            patch("app.creation.accessible_chapter_ids", return_value={1}),
            patch("app.creation.affected_rounds", return_value=[]),
            patch("app.creation.end_rounds"),
            patch("app.creation.validate_draft"),
            patch("app.content_relations._validate_ids"),
            patch("app.creation.review_context", return_value={"page": "测试"}),
            patch("app.creation.independent_review", return_value=(True, "easy", None)),
        ):
            course = CourseInstance(id=7, teacher_id=9, name="测试", package_id="p", package_version="1")
            room.return_value = auth.return_value = Classroom(id=2, course_id=7, course=course, name="一班", join_code="a")
            db.add(room.return_value)
            teacher = SimpleNamespace(id=9, role="teacher")
            author = SimpleNamespace(id=1, role="student")
            other = SimpleNamespace(id=2, role="student")
            wid = str(uuid4())
            w = Work(id=wid, room=2, author=1, chapter=1, state="review", data=self.draft.model_dump())
            db.add(w)
            adopt(db, room.return_value, w)
            db.commit()
            q = db.get(Question, w.question)
            self.assertEqual(q.source["difficulty"], "中")
            review(2, wid, "feature", db, teacher)
            db.add(Viewed(work=wid, learner=2, revision=1, correct=True, first_correct=True))
            for voter in range(2, 7):
                reward(db, w, "recognition", voter)
            db.commit()
            for voter in range(2, 5):
                db.add(Rating(room=2, learner=voter, question=q.id, revision=1, submission=str(voter),
                              vote=-1, report=True, preview=False, resolved=False, note="", reason=""))
                db.flush()
                check_disputes(db, room.return_value, w, q)
                self.assertEqual(notices(7, db, teacher)[0]["feedback"], 1)
                self.assertEqual(w.state, "accepted" if voter < 4 else "paused")
            review(2, wid, "return", db, teacher, Decision(note="第三项也是数字，请修正"))
            self.assertEqual(notices(7, db, teacher), [])
            self.assertEqual((q.status, w.state, w.featured), ("disabled", "draft", False))
            with self.assertRaises(HTTPException):
                moderate(2, q.id, "resume", db, teacher)
            with self.assertRaises(HTTPException):
                submit(2, wid, db, author)
            fixed = self.draft.model_copy(update={"options": "1\n2\n3", "answer": "1,2,3", "explanation": "均是数字"})
            with self.assertRaises(HTTPException):
                save(2, wid, fixed, db, other)
            save(2, wid, fixed, db, author)
            self.assertEqual(submit(2, wid, db, author)["state"], "review")
            self.assertEqual(q.options[-1], "a")
            from app.creation import reviews

            row = reviews(2, db, teacher)[0]
            self.assertIn("AI 盲答与审核通过", row["audit"])
            self.assertEqual(row["suggestion"], "第三项也是数字，请修正")
            with self.assertRaises(HTTPException):
                review(2, wid, "accept", db, teacher, Decision(expected_review=row["order"] - 1))
            with self.assertRaises(HTTPException):
                moderate(2, q.id, "resume", db, teacher)
            review(2, wid, "accept", db, teacher)
            review(2, wid, "accept", db, teacher)
            self.assertEqual((q.definition_revision, q.status, q.options[-1]), (2, "ready", "3"))
            self.assertEqual(db.get(QuestionVersion, (q.id, 1)).private_payload["answer"], ["1", "2"])
            self.assertEqual(db.get(QuestionVersion, (q.id, 2)).private_payload["answer"], ["1", "2", "3"])
            self.assertNotIn("answer", trial(2, wid, Trial(), db, other))
            with self.assertRaises(HTTPException):
                trial(2, wid, Trial(answer="1,2", revision=1), db, other)
            self.assertFalse(trial(2, wid, Trial(answer="1,2", revision=2), db, other)["correct"])
            self.assertTrue(db.get(Viewed, (wid, 2)).first_correct)
            moderate(2, q.id, "reopen", db, teacher, revision=1)
            self.assertEqual(w.state, "accepted")
            review(2, wid, "feature", db, teacher)
            reward(db, w, "recognition", 2)
            db.commit()
            self.assertEqual(sum(db.scalars(select(CurrencyLedger.amount))), 45)
            review(2, wid, "return", db, teacher, Decision(note="请改写解析"))
            self.assertEqual((q.status, w.state), ("disabled", "draft"))

            from app.creation import AuthorDecision, manage_work

            def action(name, note=""):
                return manage_work(2, wid, AuthorDecision(action=name, version=w.version, note=note), db, author)

            with self.assertRaises(HTTPException):
                action("delete")
            action("abandon", "希望停止修订")
            self.assertEqual(reviews(2, db, teacher)[0]["request"], "abandon")
            review(2, wid, "decline_removal", db, teacher, Decision(note="请再核对"))
            w.data = {**w.data, "explanation": "根据选项逐个比较"}
            db.commit()
            submit(2, wid, db, author)
            action("withdraw")
            self.assertEqual((w.state, q.status), ("draft", "disabled"))
            self.assertNotEqual(reviews(2, db, teacher)[0]["data"]["explanation"], w.data["explanation"])
            submit(2, wid, db, author)
            review(2, wid, "accept", db, teacher)
            review(2, wid, "pause", db, teacher)
            action("explain", "请看原文")
            with self.assertRaises(HTTPException):
                action("remove")
            review(2, wid, "respond", db, teacher, Decision(note="已收到"))
            review(2, wid, "accept", db, teacher)
            action("remove")
            self.assertEqual(q.status, "ready")
            action("cancel")
            with self.assertRaises(HTTPException):
                review(2, wid, "approve_removal", db, teacher)
            action("remove")
            review(2, wid, "approve_removal", db, teacher)
            self.assertEqual((w.state, q.status), ("retired", "disabled"))
            action("archive")
            self.assertEqual(reviews(2, db, teacher)[0]["state"], "retired")
            action("unarchive")
            self.assertEqual(sum(db.scalars(select(CurrencyLedger.amount))), 45)
            with self.assertRaises(HTTPException):
                review(2, wid, "accept", db, teacher)

    def test_first_adoption_per_chapter_preserves_other_awards(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (TownPreviewStudent, CurrencyLedger):
            model.__table__.create(engine)
        with Session(engine) as db:
            def work(key, chapter=1, room=2, author=1):
                return SimpleNamespace(id=key, chapter=chapter, room=room, author=author, data={"title": key})
            for entry in (work("one"), work("two"), work("three", 2), work("four", room=3), work("five", author=2)):
                reward(db, entry, "adoption")
                reward(db, entry, "adoption")
            for _ in range(2):
                reward(db, work("two"), "featured")
                reward(db, work("two"), "recognition", 7)
            db.commit()
            awards = list(db.scalars(select(CurrencyLedger)))
            self.assertEqual({a.source_key for a in awards if a.amount == 10}, {"one", "three", "four", "five"})
            self.assertEqual(sum(a.amount for a in awards), 71)

    def test_draft_expiration_and_ownership(self):
        from datetime import timedelta
        from app.creation import AuthorDecision, Review, manage_work, purge_expired
        from app.models import now
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (Work, Review):
            model.__table__.create(engine)
        with Session(engine, expire_on_commit=False) as db, patch("app.creation.authorize_classroom"):
            owner = SimpleNamespace(id=1)
            w = Work(id="draft", chapter=1, author=1, room=2, state="draft", data=self.draft.model_dump())
            blank = Work(id="blank", chapter=1, author=1, room=2, state="draft", data={"options": "\n\n"})
            db.add_all([w, blank])
            db.commit()
            def act(a, item=w, user=owner):
                return manage_work(2, item.id, AuthorDecision(action=a, version=item.version), db, user)
            with self.assertRaises(HTTPException):
                act("delete", user=SimpleNamespace(id=4))
            self.assertEqual(act("delete", blank)["state"], "deleted")
            self.assertEqual(blank.data, {})
            version = w.version
            self.assertEqual(act("delete")["state"], "trash")
            with self.assertRaises(HTTPException):
                manage_work(2, w.id, AuthorDecision(action="restore", version=version), db, owner)
            self.assertEqual(act("restore")["state"], "draft")
            self.assertEqual(w.data, self.draft.model_dump())
            act("delete")
            w.expires = now() - timedelta(seconds=1)
            db.commit()
            with self.assertRaises(HTTPException):
                act("restore")
            purge_expired(db)
            self.assertEqual((w.state, w.data), ("deleted", {}))
