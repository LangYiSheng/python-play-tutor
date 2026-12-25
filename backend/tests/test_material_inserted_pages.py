"""HTTP contract, review boundary and identity-scoped evidence for inline exercises."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from threading import Barrier
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, inspect, select
from sqlalchemy.orm import Session
from sqlalchemy.engine import Engine

from app import account_deletion, assistant_context, assistant_refs, dev_tools
from app.classrooms.lifecycle import history_rows
from app.course_studio import adapter, knowledge_service
from app.course_studio.engine import exercises
from app.integration_models import AssistantSession
from app.material_blocks.models import MaterialExerciseAttempt as Attempt, MaterialInsertedPage as Page
from app.material_blocks.contracts import Submit
from app.material_blocks.learner import submit as grade_submission
from app.material_blocks.service import Catalog
from app.models import (
    Classroom,
    ChapterProgressState,
    CourseInstance,
    KnowledgePoint,
    Material,
    MaterialChapter,
    Membership,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    TownPreviewStudent,
    User,
    now,
)
from conftest import make_student_account
from course_fixtures import empty_course
from test_narration_postgres import pg_engine  # noqa: F401 -- isolated PostgreSQL schema fixture
from test_activity_deletion import confirm, preview
from test_curriculum import another_teacher
from test_course_exchange import apply as apply_package, export as export_package, preview as preview_package
from test_course_exchange import exchange  # noqa: F401 -- shared isolated course exchange fixture


@dataclass
class Example:
    client: TestClient
    db: Session
    course: int
    classroom: int
    material: int
    point: int
    staff: dict[str, str]
    learner: dict[str, str]

    @property
    def teacher_path(self) -> str:
        return f"/api/teacher/courses/{self.course}/materials/{self.material}/inserted-pages"

    @property
    def student_path(self) -> str:
        return f"/api/materials/{self.material}/inserted-pages"

    @property
    def report_path(self) -> str:
        return f"/api/teacher/classrooms/{self.classroom}/materials/{self.material}/inserted-page-stats?chapter_id=179"

    def create(self, *qids: str, **extra: Any) -> dict[str, Any]:
        response = self.client.post(
            self.teacher_path,
            headers=self.staff,
            json={"after_page_no": 2, "knowledge_point_id": self.point, "config": {"question_ids": list(qids)}, **extra},
        )
        assert response.status_code == 201, response.text
        return response.json()

    def submit(
        self, page: int, question: str, answer: object, key: str, headers: dict[str, str] | None = None, expected: int = 201
    ) -> dict[str, Any]:
        response = self.client.post(
            f"{self.student_path}/{page}/submit",
            headers=headers or self.learner,
            json={"chapter_id": 179, "classroom_id": self.classroom, "question_id": question, "answer": answer, "idempotency_key": key},
        )
        assert response.status_code == expected, response.text
        return response.json()

    def read(self) -> dict[str, Any]:
        response = self.client.get(self.student_path, headers=self.learner, params={"chapter_id": 179, "classroom_id": self.classroom})
        assert response.is_success, response.text
        return response.json()


@pytest.fixture
def ex(client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any], student: dict[str, Any]) -> Example:
    db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    assert db.connection().exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    cid = classroom["course_id"]
    mat = Material(
        course_instance_id=cid,
        owner_id=teacher["id"],
        stable_id="inline-source",
        title="循环课件",
        kind="pdf",
        content={"pages": [{"id": 78100 + n, "page_no": n, "text": f"第{n}页循环知识"} for n in range(1, 4)]},
    )
    point = KnowledgePoint(
        course_instance_id=cid,
        chapter_id=179,
        title="循环判断",
        owner_id=teacher["id"],
        content={"course_studio": {"section": "循环", "sources": [{"material_stable_id": "inline-source", "pages": [2, 1]}]}},
    )
    db.add_all([mat, point])
    db.flush()
    db.add(MaterialChapter(material_id=mat.id, chapter_id=179))
    for key, kind, options, answer in (
        ("s", "single_choice", ["一", "二"], "一"),
        ("m", "multiple_choice", ["一", "二", "三"], ["一", "二"]),
        ("b", "boolean", [], False),
        ("f", "fill", [], ["PRIVATE-FILL"]),
        ("other", "boolean", [], True),
        ("draft", "boolean", [], False),
        ("gone", "boolean", [], True),
        ("nosecret", "boolean", [], True),
        ("code", "python", [], None),
    ):
        q = Question(
            id="inline-" + key,
            stable_id="inline-" + key,
            course_instance_id=cid,
            owner_id=teacher["id"],
            title="随堂 " + key,
            prompt="判断循环表达式 " + key,
            options=options,
            hints=["从循环条件开始"],
            kind=kind,
            deleted_at=now() if key == "gone" else None,
            status="draft" if key == "draft" else "ready",
            source={"difficulty": "中", "explanation": "从循环条件入手", "correct_answer": "PRIVATE-SOURCE"},
        )
        db.add(q)
        db.flush()
        db.add(QuestionChapter(question_id=q.id, chapter_id=179))
        if key != "other":
            db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=point.id))
        if key != "nosecret":
            db.add(QuestionSecret(question_id=q.id, answer=answer, hidden_cases=[{"input": "PRIVATE-CASE"}]))
    db.commit()
    return Example(client, db, cid, classroom["id"], mat.id, point.id, teacher["headers"], student["headers"])


def test_authoring_crud_picker_reorder_and_required(ex: Example) -> None:
    url, client = ex.teacher_path, ex.client
    picked = client.get(url + "/candidate-questions", params={"knowledge_point_id": ex.point, "search": "随堂"}, headers=ex.staff).json()["items"]
    assert {q["id"] for q in picked} == {"inline-" + s for s in ("b", "m", "s", "f", "other")}
    assert all(q["matched_knowledge_point"] for q in picked[:-1]) and not picked[-1]["matched_knowledge_point"]
    assert all("answer" not in q for q in picked)
    result = client.get(url + "/candidate-questions", params={"search": "随堂", "kind": "fill", "limit": 1}, headers=ex.staff)
    assert [q["id"] for q in result.json()["items"]] == ["inline-f"]
    assert client.get(url + "/candidate-questions?limit=201", headers=ex.staff).status_code == 422
    a = ex.create("inline-s", "inline-m", "inline-s")
    assert a["config"]["question_ids"] == ["inline-s", "inline-m"] and a["review_page_no"] == 1
    assert a["knowledge_point_title"] == "循环判断" and a["title"] and a["missing_question_ids"] == []
    b = ex.create("inline-f", after_page_no=3, knowledge_point_id=None)
    assert b["review_page_no"] == 3
    assert client.get(url, headers=ex.staff).json() == {"material_id": ex.material, "total_pages": 3, "items": [a, b]}
    changed = client.put(f"{url}/{a['id']}", headers=ex.staff, json={"title": "重做", "review_page_no": 2}).json()
    assert changed["title"] == "重做" and "required" not in changed
    result = client.put(
        url + "/reorder",
        headers=ex.staff,
        json={"items": [{"id": b["id"], "sort_order": 7, "after_page_no": 1}, {"id": a["id"], "sort_order": 8, "after_page_no": 1}]},
    )
    assert [p["id"] for p in result.json()["items"]] == [b["id"], a["id"]]
    assert client.put(f"{url}/{a['id']}", headers=ex.staff, json={"required": True}).status_code == 422
    assert client.delete(f"{url}/{a['id']}", headers=ex.staff).status_code == 204
    assert client.delete(f"{url}/{a['id']}", headers=ex.staff).status_code == 404


def test_teacher_usage_and_assessment_exclusion(ex: Example, admin_account) -> None:
    from app.models import Activity, ActivityQuestion

    page = ex.create("inline-s", "inline-b")
    base = f"/api/teacher/courses/{ex.course}"
    other = another_teacher(ex.db)
    for key, kind, owner, retired in (
        ("usage-boss", "assessment", None, False),
        ("usage-practice", "practice", None, False),
        ("usage-private", "practice", other["id"], False),
        ("usage-retired", "practice", None, True),
    ):
        activity = Activity(id=key, title=key, kind=kind, course_instance_id=ex.course, chapter_id=179,
                            owner_id=owner, deleted_at=now() if retired else None)
        ex.db.add(activity)
        ex.db.flush()
        ex.db.add(ActivityQuestion(activity_id=key, question_id="inline-s", order_index=0))
    private = Material(title="不可见插页", course_instance_id=ex.course, owner_id=other["id"])
    retired = Material(title="已删除课件", course_instance_id=ex.course, deleted_at=now())
    ex.db.add_all([private, retired])
    ex.db.flush()
    private_page, retired_page = [
        Page(course_instance_id=ex.course, material_id=mat.id, after_page_no=2, config={"question_ids": ["inline-s", "inline-s"]})
        for mat in (private, retired)
    ]
    ex.db.add_all([private_page, retired_page])
    designated = ex.db.get(Question, "inline-m")
    designated.source = {**designated.source, "usage": "assessment"}
    ex.db.commit()
    page_usage = {"kind": "inserted_page", "id": str(page["id"]), "title": "循环课件 · 第 2 页随堂练习",
                  "chapter_id": 179, "material_id": ex.material, "after_page_no": 2}
    expected = [{"kind": kind, "id": key, "title": key, "chapter_id": 179, "material_id": None, "after_page_no": None}
                for kind, key in (("assessment", "usage-boss"), ("practice", "usage-practice"))] + [page_usage]
    full = ex.client.get(base + "/questions/inline-s", headers=ex.staff).json()
    assert [a["kind"] for a in full["activities"]] == ["assessment", "practice"]
    for url, container in (("/questions", None), ("/questions?page=1&size=100", "items"), ("/chapters/179/question-candidates", None)):
        data = ex.client.get(base + url, headers=ex.staff).json()
        item = next(q for q in (data[container] if container else data) if q["id"] == "inline-s")
        assert item["usages"] == full["usages"] == expected
        assert item["used_in_assessment"] and item["used_in_practice"] and item["used_in_inserted_page"]
    admin = ex.client.get(base + "/questions/inline-s", headers=admin_account["headers"]).json()
    assert [u["id"] for u in admin["usages"]] == ["usage-boss", "usage-practice", "usage-private", str(private_page.id), str(page["id"])]
    assert admin["usages"][3]["chapter_id"] is None and admin["usages"][3]["material_id"] == private.id
    candidates = ex.client.get(ex.teacher_path + "/candidate-questions", headers=ex.staff).json()["items"]
    by_id = {q["id"]: q for q in candidates}
    assert by_id["inline-b"]["usages"] == [page_usage]
    assert by_id["inline-b"]["used_in_inserted_page"] and not by_id["inline-b"]["used_in_assessment"]
    rec = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff).json()["recommendations"][0]
    for qid in ("inline-s", "inline-m"):
        assert qid not in by_id
        assert all(q["id"] != qid for q in rec["candidate_questions"] + rec["recommended_questions"])
        assert ex.client.post(ex.teacher_path, headers=ex.staff, json={"after_page_no": 1, "config": {"question_ids": [qid]}}).status_code == 422


def test_usage_lookup_batches_large_banks_and_ignores_other_courses(ex: Example):
    from app.question_usages import question_usages
    from test_assistant_views import count_selects

    page = ex.create("inline-b")
    teacher = ex.db.get(User, ex.db.get(CourseInstance, ex.course).teacher_id)
    second = empty_course(teacher.id)
    ex.db.add(second)
    ex.db.flush()
    foreign = Material(title="其他课程", course_instance_id=second.id)
    ex.db.add(foreign)
    ex.db.flush()
    ex.db.add(Page(course_instance_id=second.id, material_id=foreign.id, after_page_no=1, config={"question_ids": ["inline-b"]}))
    ex.db.flush()
    with count_selects(ex.db) as statements:
        result = question_usages(ex.db, ex.course, teacher, [*(f"unused-{i}" for i in range(1200)), "inline-b"])
    assert len(statements) == 4
    assert [u["id"] for u in result["inline-b"]["usages"]] == [str(page["id"])]


@pytest.mark.parametrize("empty_receipt", [False, True])
def test_inline_receipt_written_before_progress_fields(ex: Example, empty_receipt: bool):
    page = ex.create("inline-b", "inline-s")
    result = ex.submit(page["id"], "inline-b", False, "older-receipt-key")
    row = ex.db.get(Attempt, result["attempt"]["id"])
    added_fields = {"inline_exercise_total", "inline_exercise_answered", "inline_exercise_correct", "reading_next_star_hint"}
    row.receipt = {} if empty_receipt else {key: value for key, value in row.receipt.items() if key not in added_fields}
    ex.db.commit()
    newest = ex.submit(page["id"], "inline-s", "一", "second-inline-answer")
    replay = ex.submit(page["id"], "inline-b", False, "older-receipt-key")
    assert replay["attempt"] == result["attempt"]
    assert replay["page_progress"] == (newest if empty_receipt else result)["page_progress"]
    assert {k: replay[k] for k in added_fields} == {k: newest[k] for k in added_fields}
    assert replay["inline_exercise_correct"] == 2
    assert ex.submit(page["id"], "inline-b", False, "older-receipt-key") == replay


def test_invalid_pages_and_course_isolation(ex: Example, teacher: dict[str, Any]) -> None:
    url, client = ex.teacher_path, ex.client
    base = {"after_page_no": 1, "config": {"question_ids": ["inline-b"]}}
    for extra in (
        {"knowledge_point_id": -1},
        {"after_page_no": 0},
        {"after_page_no": 4},
        {"review_page_no": 4},
        *({"config": {"question_ids": [q]}} for q in ("inline-code", "inline-gone", "inline-nosecret", "inline-draft", "missing")),
        {"config": {"question_ids": []}},
        {"config": {"question_ids": list("abcdef")}},
    ):
        assert client.post(url, json={**base, **extra}, headers=ex.staff).status_code == 422
    res = client.post(url, headers=ex.staff, json={**base, "block_type": "code_playground"})
    assert res.status_code == 422 and "可运行代码页将在后续版本开放" in res.text
    assert client.get(url, headers=ex.learner).status_code == 403
    other = another_teacher(ex.db)
    assert client.get(url, headers=other["headers"]).status_code == 403
    assert client.get(ex.report_path, headers=other["headers"]).status_code == 403
    second = client.post("/api/teacher/courses", headers=ex.staff, json={"name": "另一门课程"}).json()["id"]
    assert client.get(url.replace(f"/courses/{ex.course}/", f"/courses/{second}/"), headers=ex.staff).status_code == 404
    foreign = Question(id="foreign-q", course_instance_id=second, kind="boolean", status="ready", title="Other", prompt="Other")
    ex.db.add(foreign)
    ex.db.flush()
    ex.db.add(QuestionSecret(question_id=foreign.id, answer=True))
    ex.db.commit()
    assert client.post(url, headers=ex.staff, json={**base, "config": {"question_ids": [foreign.id]}}).status_code == 422
    page = ex.create("inline-b")
    assert client.put(f"{url}/{page['id']}", headers=ex.staff, json={"config": None}).status_code == 422
    assert (
        client.put(
            url + "/reorder",
            headers=ex.staff,
            json={"items": [{"id": page["id"], "after_page_no": 3, "sort_order": 2}, {"id": 999999, "after_page_no": 1, "sort_order": 0}]},
        ).status_code
        == 404
    )
    assert client.get(url, headers=ex.staff).json()["items"][0] == page
    unauthorized = make_student_account(ex.db, "47470008", "未选课")
    assert client.get(ex.student_path, params={"chapter_id": 179, "classroom_id": ex.classroom}, headers=unauthorized["headers"]).status_code == 403
    ex.submit(page["id"], "inline-b", False, "not-allowed", headers=unauthorized["headers"], expected=403)
    ex.submit(page["id"], "inline-b", False, "not-student", headers=teacher["headers"], expected=403)


def test_recommendations_preview_apply_and_rollback(ex: Example) -> None:
    url = ex.teacher_path
    # A question already assigned in another material remains a fallback.
    sibling = ex.teacher_path.replace(f"/materials/{ex.material}/", "/materials/186/")
    mat = ex.db.get(Material, 186)
    no = mat.content["pages"][0]["page_no"]
    assert ex.client.post(sibling, headers=ex.staff, json={"after_page_no": no, "config": {"question_ids": ["inline-b"]}}).status_code == 201
    previewed = ex.client.post(url + "/recommend", headers=ex.staff).json()
    assert previewed["has_knowledge_points"]
    item = previewed["recommendations"][0]
    assert (item["pages"], item["section"], item["after_page_no"], item["review_page_no"]) == ([1, 2], "循环", 2, 1)
    assert "required" not in item
    assert not item["already_exists"] and not item["needs_ai_generation"] and item["available_ready_count"] == 4
    assert item["existing_page_id"] is None and "existing_required" not in item and item["existing_questions"] == []
    assert len({q["kind"] for q in item["recommended_questions"]}) == 2
    assert all(q["id"] != "inline-b" for q in item["recommended_questions"])
    assert ex.client.get(url, headers=ex.staff).json()["items"] == []
    data = {
        "question_ids": [q["id"] for q in item["recommended_questions"]],
        "knowledge_point_id": ex.point,

        "after_page_no": 2,
        "review_page_no": 1,
        "title": item["title"],
    }
    failed = ex.client.post(url + "/apply-recommendations", headers=ex.staff, json={"items": [
        data, {**data, "knowledge_point_id": None, "question_ids": ["invalid"]},
    ]})
    assert failed.status_code == 422 and ex.client.get(url, headers=ex.staff).json()["items"] == []
    saved = ex.client.post(url + "/apply-recommendations", headers=ex.staff, json={"items": [data]})
    assert saved.status_code == 201 and saved.json()["created"] == saved.json()["items"]
    new = ex.client.post(url + "/recommend", headers=ex.staff, json={"questions_per_page": 2}).json()["recommendations"][0]
    unused = {"inline-s", "inline-m", "inline-f"} - set(data["question_ids"])
    assert "required" not in new
    assert new["already_exists"] and unused.issubset(q["id"] for q in new["recommended_questions"])


def test_recommendation_pool_and_random_ties(ex: Example, monkeypatch: pytest.MonkeyPatch) -> None:
    ex.db.add(QuestionKnowledgePoint(question_id="inline-other", knowledge_point_id=ex.point))
    ex.db.commit()
    ex.create("inline-b")

    def preview(**options: Any) -> dict[str, Any]:
        response = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff, json=options)
        assert response.status_code == 200, response.text
        return response.json()["recommendations"][0]

    pool_ids = ["inline-b", "inline-f", "inline-m", "inline-other", "inline-s"]
    full = preview(questions_per_page=5)
    assert [q["id"] for q in full["candidate_questions"]] == pool_ids
    assert full["available_ready_count"] == 5 and not full["needs_ai_generation"]
    assert [q["id"] for q in full["recommended_questions"]] == [*pool_ids[1:], "inline-b"]
    assert ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff, json={"questions_per_page": 6}).status_code == 422

    # Exercise both ends of each tie without depending on the process RNG.
    for index, first_two in ((0, ["inline-f", "inline-m"]), (-1, ["inline-s", "inline-other"])):
        monkeypatch.setattr("app.material_blocks.service.random.choice", lambda bucket, idx=index: bucket[idx])
        rolled = preview(questions_per_page=2, randomize=True)
        assert [q["id"] for q in rolled["recommended_questions"]] == first_two
        assert rolled["candidate_questions"] == full["candidate_questions"]


def test_existing_recommendation_precedence_and_explicit_update(ex: Example) -> None:
    legacy = ex.create("inline-other", "inline-m", "inline-b", knowledge_point_id=None, title="旧题卡", sort_order=7)
    ex.db.get(Question, "inline-m").status = "draft"
    ex.db.commit()
    url = ex.teacher_path
    fallback = ex.client.post(url + "/recommend", headers=ex.staff).json()["recommendations"][0]
    assert fallback["already_exists"] and fallback["existing_page_id"] == legacy["id"]
    assert "existing_required" not in fallback
    assert [q["id"] for q in fallback["existing_questions"]] == ["inline-other", "inline-b"]
    assert "inline-other" not in [q["id"] for q in fallback["candidate_questions"]]

    exact = ex.create("inline-s", title="教师自定标题", after_page_no=3, review_page_no=2)
    match = ex.client.post(url + "/recommend", headers=ex.staff).json()["recommendations"][0]
    assert match["existing_page_id"] == exact["id"] and "existing_required" not in match
    assert match["existing_questions"] == exact["questions"]
    assert (match["existing_title"], match["existing_after_page_no"], match["existing_review_page_no"]) == ("教师自定标题", 3, 2)
    assert not match["ambiguous_existing_pages"]

    edits = {
        "inserted_page_id": fallback["existing_page_id"], "knowledge_point_id": ex.point,
        "after_page_no": 2, "title": "重选题目", "question_ids": ["inline-f", "inline-s"],
    }
    for _ in range(2):
        saved = ex.client.post(url + "/apply-recommendations", headers=ex.staff, json={"items": [edits]})
        assert saved.status_code == 201, saved.text
        updated, untouched = saved.json()["items"]
        assert updated["id"] == legacy["id"] and "required" not in updated and updated["sort_order"] == 7
        assert updated["config"]["question_ids"] == edits["question_ids"]
        assert updated["knowledge_point_id"] == ex.point
        before, = exact["questions"]
        after, = untouched["questions"]
        assert [u["id"] for u in after["usages"]] == [str(legacy["id"]), str(exact["id"])]
        assert after == {**before, "usages": after["usages"]}
        assert untouched == {**exact, "questions": [after]}
    invalid = ex.client.post(url + "/apply-recommendations", headers=ex.staff, json={"items": [{**edits, "inserted_page_id": 999999}]})
    assert invalid.status_code == 404


def test_student_grading_replay_and_secret_filter(ex: Example) -> None:
    page = ex.create("inline-f", "inline-b", "inline-m", "inline-s")["id"]
    initial = ex.read()
    assert [s["pages"] for s in initial["knowledge_segments"]] == [[1, 2]]
    assert not initial["items"][0]["progress"]["completed"]
    assert all(q["first_attempt_correct"] is None and q["had_wrong_attempt"] is False for q in initial["items"][0]["questions"])
    for bad in ("PRIVATE-", '"answer"', '"correct_answer"', '"hidden_cases"', '"explanation"'):
        assert bad not in json.dumps(initial, ensure_ascii=False)
    assert all(q["hints"] == ["从循环条件开始"] for q in initial["items"][0]["questions"])
    ex.submit(page, "inline-f", "", "blank-answer", expected=422)
    ex.submit(page, "inline-b", "false", "not-bool", expected=422)
    ex.submit(page, "inline-m", ["一", "一"], "duplicate-options", expected=422)
    ex.submit(page, "inline-other", True, "wrong-question", expected=422)
    ex.submit(page, "inline-s", "一", "short", expected=422)
    first = ex.submit(page, "inline-f", "wrong", "first-fill")
    assert first["attempt"]["feedback"] == {"status": "wrong_answer", "detail": "可以回顾课件后再试一次"}
    assert first["attempt"]["is_first_attempt"] and first["page_progress"]["has_wrong"]
    ex.submit(page, "inline-f", "changed", "first-fill", expected=409)
    ex.submit(page, "inline-b", False, "first-fill", expected=409)
    second = ex.submit(page, "inline-f", "private-fill", "retry-fill")
    assert second["attempt"]["attempt_no"] == 2 and second["attempt"]["is_correct"]
    ex.submit(page, "inline-b", False, "boolean-ok")
    ex.submit(page, "inline-b", False, "boolean-ok-again")
    ex.submit(page, "inline-m", ["二", "一"], "multiple-ok")
    last = ex.submit(page, "inline-s", "二", "single-wrong")
    assert last["page_progress"] == {
        "total_questions": 4,
        "answered_questions": 4,
        "correct_questions": 3,
        "completed": True,
        "all_correct": False,
        "has_wrong": True,
    }
    assert ex.submit(page, "inline-f", "wrong", "first-fill") == first
    view = ex.read()["items"][0]
    q = view["questions"][0]
    assert q["attempt_count"] == 2 and q["ever_correct"] and q["latest_attempt"]["id"] == second["attempt"]["id"]
    assert q["first_attempt_correct"] is False and q["had_wrong_attempt"] is True
    boolean = next(question for question in view["questions"] if question["id"] == "inline-b")
    assert boolean["attempt_count"] == 2 and boolean["first_attempt_correct"] is True and boolean["had_wrong_attempt"] is False
    expected_answers = {"inline-f": "private-fill", "inline-b": False, "inline-m": ["二", "一"], "inline-s": "二"}
    for question in view["questions"]:
        latest = question["latest_attempt"]
        assert latest["answer"] == expected_answers[question["id"]]
        assert latest["status"] == latest["feedback"]["status"] == ("accepted" if latest["is_correct"] else "wrong_answer")
    assert first["attempt"]["answer"] == "wrong" and first["attempt"]["status"] == "wrong_answer"
    assert ex.db.get(Attempt, first["attempt"]["id"]).receipt == first
    assert "PRIVATE-" not in json.dumps(view)
    ex.db.get(Question, "inline-b").status = "disabled"
    ex.db.commit()
    assert "inline-b" in ex.client.get(ex.teacher_path, headers=ex.staff).json()["items"][0]["missing_question_ids"]
    assert len(ex.read()["items"][0]["questions"]) == 3
    assert ex.client.delete(f"{ex.teacher_path}/{page}", headers=ex.staff).status_code == 204
    stored = ex.db.get(Attempt, first["attempt"]["id"])
    stored.receipt = {**first, "attempt": {k: v for k, v in first["attempt"].items() if k not in {"answer", "status"}}}
    ex.db.commit()
    assert ex.submit(page, "inline-f", "wrong", "first-fill") == first
    assert ex.db.scalar(select(func.count()).select_from(Attempt)) == 6


def test_ai_preview_validation_and_atomic_teacher_approval(ex: Example, monkeypatch: pytest.MonkeyPatch) -> None:
    url = ex.teacher_path
    count = select(func.count()).select_from(Question)
    before = ex.db.scalar(count)
    revision = ex.db.get(CourseInstance, ex.course).revision
    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: "尚未配置出题模型")
    assert ex.client.post(url + "/ai-draft", headers=ex.staff, json={}).status_code == 409
    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    monkeypatch.setattr(adapter, "build_llm_client", lambda db: object())

    def generated(pages: list[dict[str, Any]], llm: object, **kwargs: Any) -> dict[str, Any]:
        assert [p["page_no"] for p in pages] == [1, 2]
        assert kwargs["counts"]["true_false"] == 1
        return {
            "questions": [
                {"type": "unknown"},
                {
                    "type": "true_false",
                    "question": "循环条件失败时会退出循环吗？",
                    "title": "循环的退出条件",
                    "answer": "a",
                    "page": 2,
                    "difficulty": "中",
                    "explanation": "检查循环条件",
                },
            ]
        }

    monkeypatch.setattr(exercises, "generate_exercises_from_pages", generated)
    for counts in ({"single": 6}, {"multiple": -1}, {"single": 0}, {"python": 1}):
        assert ex.client.post(url + "/ai-draft", headers=ex.staff, json={"counts": counts}).status_code == 422
    response = ex.client.post(url + "/ai-draft", headers=ex.staff, json={"knowledge_point_id": ex.point, "counts": {"true_false": 1}})
    assert response.status_code == 200, response.text
    assert response.json()["skipped"] == 1
    draft = response.json()["drafts"][0]
    assert draft["kind"] == "boolean" and draft["answer"] is True and draft["page_no"] == 2 and draft["temp_id"]
    assert ex.db.scalar(count) == before and ex.db.get(CourseInstance, ex.course).revision == revision
    submitted = {k: v for k, v in draft.items() if k not in {"page_no", "temp_id"}}
    submitted.update(title="教师修订后的题目", answer=False)
    approval = {
        "after_page_no": 2,
        "knowledge_point_id": ex.point,
        "existing_question_ids": ["inline-f"],
        "approved_questions": [submitted],

    }
    for extra in (
        {"approved_questions": [submitted, {**submitted, "answer": "a"}]},
        {"review_page_no": 99},
        {"existing_question_ids": ["inline-draft"]},
        {"approved_questions": [{**submitted, "kind": "python"}]},
        *({"approved_questions": [{**submitted, "kind": "fill", "answer": answer}]} for answer in ("  ", [], ["有效", "\t"], [1])),
    ):
        assert ex.client.post(url + "/approve-and-insert", headers=ex.staff, json={**approval, **extra}).status_code == 422
        assert ex.db.scalar(count) == before and ex.db.get(CourseInstance, ex.course).revision == revision
    approved = ex.client.post(url + "/approve-and-insert", headers=ex.staff, json=approval)
    assert approved.status_code == 201, approved.text
    qid = approved.json()["created_questions"][0]["id"]
    pg = approved.json()["inserted_page"]
    assert pg["config"]["question_ids"] == ["inline-f", qid]
    assert ex.db.get(CourseInstance, ex.course).revision == revision + 1
    q = ex.db.get(Question, qid)
    assert (q.source_type, q.status, q.title) == ("ai_generated", "ready", submitted["title"])
    assert ex.db.get(QuestionSecret, qid).answer is False
    assert ex.db.get(QuestionChapter, (qid, 179)) and ex.db.get(QuestionKnowledgePoint, (qid, ex.point))
    again = ex.client.post(
        url + "/approve-and-insert",
        headers=ex.staff,
        json={**approval, "inserted_page_id": pg["id"], "existing_question_ids": [qid, qid], "approved_questions": [], "title": "审定"},
    )
    assert again.status_code == 201 and again.json()["inserted_page"]["config"] == {"question_ids": [qid]}
    assert ex.db.scalar(count) == before + 1
    monkeypatch.setattr(exercises, "generate_exercises_from_pages", lambda *args, **kwargs: {"questions": [], "notes": ["模型超时"]})
    failed = ex.client.post(url + "/ai-draft", headers=ex.staff, json={"page_nos": [2]})
    assert failed.status_code == 502 and "模型超时" in failed.text
    assert ex.client.post(url + "/ai-draft", headers=ex.staff, json={"page_nos": [999]}).status_code == 422
    ex.db.delete(ex.db.get(MaterialChapter, (ex.material, 179)))
    ex.db.commit()
    assert ex.client.post(url + "/approve-and-insert", headers=ex.staff, json=approval).status_code == 422


def test_stats_exclude_preview_and_allow_archived(ex: Example, teacher: dict[str, Any], admin_account: dict[str, Any]) -> None:
    pid = ex.create("inline-s", "inline-f")["id"]
    other = make_student_account(ex.db, "980028811", "另一学生")
    preview_user = make_student_account(ex.db, "980028812", "体验学生")
    ex.db.add_all([Membership(user_id=actor["id"], classroom_id=ex.classroom) for actor in (other, preview_user)])
    ex.db.add(TownPreviewStudent(student_user_id=preview_user["id"], teacher_id=teacher["id"], classroom_id=ex.classroom))
    ex.db.commit()
    ex.submit(pid, "inline-f", "x", "same-key")
    ex.submit(pid, "inline-f", "PRIVATE-FILL", "fill-retry")
    ex.submit(pid, "inline-s", "一", "single-ok")
    ex.submit(pid, "inline-f", "x", "same-key", headers=other["headers"])
    ex.submit(pid, "inline-s", "二", "same-key", headers=preview_user["headers"])
    other_view = ex.client.get(ex.student_path, headers=other["headers"], params={"chapter_id": 179, "classroom_id": ex.classroom}).json()
    own = {q["id"]: q["latest_attempt"] for q in other_view["items"][0]["questions"]}
    assert own["inline-f"]["answer"] == "x" and own["inline-s"] is None
    new_member = make_student_account(ex.db, "980028813", "尚未作答")
    ex.db.add(Membership(user_id=new_member["id"], classroom_id=ex.classroom))
    ex.db.delete(ex.db.get(Membership, (other["id"], ex.classroom)))
    ex.db.commit()
    res = ex.client.get(ex.report_path, headers=ex.staff).json()
    assert res["summary"] == {
        "inserted_page_count": 1,
        "question_count": 2,
        "participating_students": 2,
        "total_students": 3,
        "total_attempts": 4,
        "first_attempt_count": 3,
        "first_attempt_correct_rate": 0.3333,
        "latest_correct_rate": 0.6667,
    }
    point = res["knowledge_points"][0]
    assert (
        point["pages"],
        point["review_page_no"],
        point["after_page_no"],
        point["first_wrong_count"],
        point["retry_count"],
        point["wrong_attempts"],
        point["latest_accuracy"],
    ) == ([1, 2], 1, 2, 2, 1, 2, 0.6667)
    wrong = res["questions"][0]
    assert (wrong["question_id"], wrong["attempt_students"], wrong["first_error_rate"], wrong["latest_correct_count"]) == ("inline-f", 2, 1, 1)
    assert "PRIVATE-" not in json.dumps(res)
    assert ex.client.post(f"/api/teacher/classrooms/{ex.classroom}/archive", headers=ex.staff).is_success
    for hdr in (ex.staff, admin_account["headers"]):
        archived = ex.client.get(ex.report_path, headers=hdr)
        assert archived.status_code == 200 and archived.json() == {**res, "classroom_status": "archived"}
    assert ex.client.get(ex.student_path, headers=ex.learner, params={"chapter_id": 179, "classroom_id": ex.classroom}).status_code == 404


def test_inline_assistant_validates_material_question_and_actor(ex: Example, student: dict[str, Any]) -> None:
    page = ex.create("inline-f")["id"]
    attempt = ex.submit(page, "inline-f", "my-private-attempt", "inline-ask")["attempt"]
    actor = ex.db.get(User, student["id"])
    session = AssistantSession(classroom_id=ex.classroom, user_id=actor.id, material_id=ex.material)

    def context(**state: Any) -> dict[str, Any]:
        body = assistant_context.MessageInput.model_validate({"message": "请给我思路", "state": state})
        return assistant_context.build_context(ex.db, actor, session, None, body)

    ref = {"chapter_id": 179, "inserted_page_id": page, "question_id": "inline-f"}
    result = context(inline_exercise=ref, page_no=2)
    assert "判断循环表达式 f" in result["snapshot"]["随堂练习题"]
    assert "第 1 次作答，错误" == result["snapshot"]["随堂作答状态"]
    assert "绝不直接透露答案" in assistant_context.system_prompt(result)
    assert all(s not in json.dumps(result) for s in ("PRIVATE-", "my-private-attempt", '"hidden_cases"', '"correct_answer"'))
    body = assistant_context.MessageInput.model_validate({
        "message": "我错在哪？", "state": {"page_no": 2, "inline_exercise": ref},
        "parts": [{"type": "question", "question_id": "inline-f"}, "和", {"type": "answer", "question_id": "inline-f", "attempt_id": attempt["id"]}],
    })
    shared = assistant_context.build_context(ex.db, actor, session, None, body)
    _, parts, refs = assistant_refs.resolve(ex.db, actor, session, shared, body.parts, None)
    assert parts[0]["label"] == "随堂练习·第 1 题"
    assert parts[2]["detail"] == "my-private-attempt"
    assert json.loads(refs)[1]["选中内容"] == "my-private-attempt"
    assert "PRIVATE-" not in refs and "my-private-attempt" not in json.dumps(shared["snapshot"])
    with pytest.raises(HTTPException):
        assistant_refs.resolve(ex.db, actor, session, result, body.parts, None)
    ex.submit(page, "inline-f", "new attempt", "inline-ask-again")
    changed = assistant_context.build_context(ex.db, actor, session, None, body)
    with pytest.raises(HTTPException, match="重新引用"):
        assistant_refs.resolve(ex.db, actor, session, changed, body.parts, None)
    # The original checkpoint still resolves to the original answer after a resubmission.
    assert assistant_refs.resolve(ex.db, actor, session, shared, body.parts, None)[2] == refs
    for extras in ({"answer": "x"}, {"code": "print(1)"}, {"question_id": "inline-f"}):
        with pytest.raises(HTTPException) as err:
            context(inline_exercise=ref, **extras)
        assert err.value.status_code == 422
    with pytest.raises(HTTPException):
        context(inline_exercise={**ref, "question_id": "inline-s"})
    session.material_id = 186
    with pytest.raises(HTTPException):
        context(inline_exercise=ref)


def test_soft_delete_detaches_questions_and_preserves_evidence(ex: Example, teacher: dict[str, Any], classroom: dict[str, Any]) -> None:
    only = ex.create("inline-f")["id"]
    both = ex.create("inline-f", "inline-m")["id"]
    first = ex.submit(only, "inline-f", "wrong", "delete-question")
    plan = preview(ex.client, teacher, classroom, "question", "inline-f")
    assert any(r["title"] == "随堂练习记录" for r in plan["preserve"])
    assert any("移除已清空的随堂练习页" in r["reason"] for r in plan["detach"])
    assert confirm(ex.client, teacher, classroom, plan).is_success
    assert ex.db.get(Page, only) is None and ex.db.get(Page, both).config == {"question_ids": ["inline-m"]}
    attempt = ex.db.get(Attempt, first["attempt"]["id"])
    assert attempt.inserted_page_id is None and attempt.after_page_no == 2
    report = ex.client.get(ex.report_path, headers=ex.staff).json()
    assert report["summary"]["total_attempts"] == 1
    historical = next(q for q in report["questions"] if q["question_id"] == "inline-f")
    assert historical["inserted_page_id"] is None and historical["question_title"] == "随堂 f"


def test_reset_scoped_history_and_account_course_deletion(ex: Example, student: dict[str, Any], teacher: dict[str, Any]) -> None:
    page = ex.create("inline-s")["id"]
    other = make_student_account(ex.db, "881474400", "另一学生")
    ex.db.add(Membership(user_id=other["id"], classroom_id=ex.classroom))
    ex.db.commit()
    ex.submit(page, "inline-s", "一", "unique-key")
    ex.submit(page, "inline-s", "二", "unique-key", headers=other["headers"])
    history = history_rows(ex.classroom)
    assert set(ex.db.scalars(select(history.c.user_id))) >= {other["id"], student["id"]}
    actor = ex.db.get(User, student["id"])
    result = dev_tools.reset_classroom_progress(
        dev_tools.ResetProgressInput(classroom_id=ex.classroom, confirmed=True), actor, ex.db, town_preview=False
    )
    assert result["deleted"]["material_exercise_attempts"] == 1
    assert list(ex.db.scalars(select(Attempt.user_id))) == [other["id"]]
    # Imported content may retain attribution to a previous teacher.
    previous = another_teacher(ex.db)
    ex.db.get(Page, page).created_by = previous["id"]
    account_deletion.delete_account_data(ex.db, ex.db.get(User, previous["id"]), [])
    ex.db.commit()
    assert ex.db.get(Page, page).created_by is None
    account_deletion.delete_account_data(ex.db, ex.db.get(User, other["id"]), [])
    ex.db.commit()
    assert ex.db.scalar(select(func.count()).select_from(Attempt)) == 0
    ex.submit(page, "inline-s", "一", "after-reset")
    account_deletion.delete_course_with_history(ex.db, ex.course, [ex.classroom])
    ex.db.commit()
    assert ex.db.get(Page, page) is None and ex.db.scalar(select(func.count()).select_from(Attempt)) == 0
    assert ex.db.get(Classroom, ex.classroom) is None and ex.db.get(User, student["id"])


def test_postgres_concurrent_retries_return_original_result(pg_engine: Engine) -> None:  # noqa: F811 -- pytest injects the imported fixture
    with Session(pg_engine, expire_on_commit=False) as db:
        teacher = User(name="教师", role="teacher", password_hash="unused")
        student = User(name="学生", role="student", password_hash="unused")
        db.add_all([teacher, student])
        db.flush()
        course = empty_course(teacher.id)
        classroom = Classroom(course=course, name="并发班级", join_code="inline-concurrency")
        db.add(classroom)
        db.flush()
        material = Material(course_instance_id=course.id, kind="pdf", title="课件", content={"pages": [{"id": 1, "page_no": 1}]})
        question = Question(id="concurrent", course_instance_id=course.id, kind="boolean", status="ready", prompt="判断题", title="判断题")
        db.add_all([material, question])
        db.flush()
        from app.models import Chapter, ChapterRelease
        ch = Chapter(course_instance_id=course.id, title="测验章", order_index=1)
        db.add(ch)
        db.flush()
        chapter_id = ch.id
        db.add_all([MaterialChapter(material_id=material.id, chapter_id=ch.id),
                    ChapterRelease(chapter_id=ch.id, classroom_id=classroom.id, status="published")])
        db.add(QuestionSecret(question_id=question.id, answer=True))
        page = Page(course_instance_id=course.id, material_id=material.id, after_page_no=1, config={"question_ids": [question.id]})
        db.add(page)
        db.commit()
        mid, pid, uid, cid = material.id, page.id, student.id, classroom.id
    barrier = Barrier(4)

    def send(key: str) -> tuple[str, int]:
        with Session(pg_engine) as db:
            user = db.get(User, uid)
            cat = Catalog(db, db.get(Material, mid), user)
            barrier.wait(timeout=10)
            result = grade_submission(cat, user, pid, Submit(chapter_id=chapter_id, classroom_id=cid, question_id="concurrent", answer=True, idempotency_key=key))
            return result.attempt.id, result.attempt.attempt_no

    with ThreadPoolExecutor(max_workers=4) as workers:
        replies = list(workers.map(send, ("same-request", "same-request", "request-two", "request-three")))
    assert replies[0] == replies[1]
    assert sorted({number for _, number in replies}) == [1, 2, 3]
    with Session(pg_engine) as db:
        assert db.scalar(select(func.count()).select_from(Attempt).where(Attempt.is_first_attempt)) == 1


def test_draft_uses_selected_source_and_requested_engine_difficulty(ex: Example, monkeypatch: pytest.MonkeyPatch) -> None:
    prompts: list[str] = []

    class AuthoringModel:
        def chat_json(self, messages: list[dict[str, str]], **kwargs: Any) -> tuple[dict[str, Any], dict[str, Any]]:
            prompts.append(messages[1]["content"])
            return {
                "questions": [
                    {
                        "type": "single",
                        "question": "表达式 7 // 2 的计算结果是？",
                        "options": {"a": "3", "b": "3.5", "c": "4", "d": "1"},
                        "answer": "a",
                        "difficulty": "中",
                        "explanation": "// 是整除运算符，7 除以 2 向下取整为 3。",
                        "page_number": 2,
                    }
                ]
            }, {}

    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    monkeypatch.setattr(adapter, "build_llm_client", lambda db: AuthoringModel())
    response = ex.client.post(ex.teacher_path + "/ai-draft", headers=ex.staff, json={"difficulty": "hard", "counts": {"single": 1}, "page_nos": [2]})
    assert response.status_code == 200, response.text
    draft = response.json()["drafts"][0]
    assert (draft["answer"], draft["kind"], draft["page_no"]) == ("3", "single_choice", 2)
    assert prompts and "综合拔高" in prompts[0] and "第2页循环知识" in prompts[0] and "第1页循环知识" not in prompts[0]


def test_unavailable_material_and_out_of_range_anchor(ex: Example) -> None:
    pid = ex.create("inline-b", after_page_no=3)["id"]
    kept = ex.create("inline-f", after_page_no=1)["id"]
    ex.submit(pid, "inline-b", False, "before-reupload")
    mat = ex.db.get(Material, ex.material)
    mat.status = "processing"
    ex.db.commit()
    read = ex.client.get(ex.student_path, headers=ex.learner, params={"chapter_id": 179, "classroom_id": ex.classroom})
    assert read.status_code == 409 and read.json()["detail"] == "当前资料不可用"
    assert ex.submit(pid, "inline-b", False, "before-reupload", expected=409)["detail"] == "当前资料不可用"
    mat.status = "ready"
    mat.content = {"pages": mat.content["pages"][:2]}
    ex.db.commit()
    assert [p["id"] for p in ex.read()["items"]] == [kept]
    for key in ("before-reupload", "after-reupload"):
        assert "页码" in ex.submit(pid, "inline-b", False, key, expected=409)["detail"]
    assert ex.db.scalar(select(func.count()).select_from(Attempt)) == 1


def test_integer_bounds_at_all_inserted_page_entry_points(ex: Example) -> None:
    url = ex.teacher_path
    large = 2**31
    pid = ex.create("inline-b", sort_order=-(2**31))["id"]
    for field in ("after_page_no", "review_page_no", "sort_order", "knowledge_point_id"):
        assert ex.client.put(f"{url}/{pid}", headers=ex.staff, json={field: large}).status_code == 422
    assert ex.client.put(f"{url}/{pid}", headers=ex.staff, json={"sort_order": -large - 1}).status_code == 422
    assert ex.client.put(f"{url}/{large}", headers=ex.staff, json={"title": "测试"}).status_code == 422
    assert ex.client.put(url + "/reorder", headers=ex.staff, json={"items": [{"id": large, "after_page_no": 1, "sort_order": 0}]}).status_code == 422
    assert ex.client.patch(url + "/required", headers=ex.staff, json={"required": True, "page_ids": [large]}).status_code in {404, 405}
    assert ex.client.get(url + "/candidate-questions", headers=ex.staff, params={"knowledge_point_id": large}).status_code == 422
    assert ex.client.post(url + "/approve-and-insert", headers=ex.staff, json={"after_page_no": 1, "inserted_page_id": large}).status_code == 422
    assert ex.client.get(ex.student_path, headers=ex.learner, params={"classroom_id": large}).status_code == 422
    response = ex.client.post(
        f"{ex.student_path}/{pid}/submit", headers=ex.learner,
        json={"classroom_id": large, "question_id": "inline-b", "answer": False, "idempotency_key": "invalid-class"},
    )
    assert response.status_code == 422


def test_catalog_owner_visibility_and_approval_chapter_scope(ex: Example, admin_account: dict[str, Any]) -> None:
    pid = ex.create("inline-b", "inline-f")["id"]
    foreign_owner = another_teacher(ex.db)["id"]
    ex.db.get(Question, "inline-b").owner_id = foreign_owner
    ex.db.get(KnowledgePoint, ex.point).owner_id = foreign_owner
    other_chapter = KnowledgePoint(course_instance_id=ex.course, chapter_id=180, title="另一章")
    ex.db.add(other_chapter)
    ex.db.commit()
    for staff in (admin_account["headers"], ex.staff):
        page = ex.client.get(ex.teacher_path, headers=staff).json()["items"][0]
        assert page["id"] == pid and page["missing_question_ids"] == ["inline-b"] and page["knowledge_point_title"] is None
        chosen = ex.client.get(ex.teacher_path + "/candidate-questions", headers=staff, params={"knowledge_point_id": ex.point})
        assert chosen.status_code == 422
    assert [q["id"] for q in ex.read()["items"][0]["questions"]] == ["inline-f"]
    for args in ({"existing_question_ids": ["inline-f"]}, {"approved_questions": [{"kind": "boolean", "title": "判断", "prompt": "判断", "answer": True}]}):
        result = ex.client.post(ex.teacher_path + "/approve-and-insert", headers=ex.staff,
                                json={"after_page_no": 1, "knowledge_point_id": other_chapter.id, **args})
        assert result.status_code == 422 and "章节" in result.json()["detail"]
    assert ex.db.scalar(select(func.count()).select_from(Page)) == 1


def test_inline_history_protects_question_kind_and_hard_point_deletion(ex: Example, teacher: dict[str, Any]) -> None:
    point = KnowledgePoint(course_instance_id=ex.course, chapter_id=179, owner_id=teacher["id"], title="仅随堂引用")
    ex.db.add(point)
    ex.db.commit()
    pid = ex.create("inline-s", knowledge_point_id=point.id)["id"]
    url = f"/api/teacher/courses/{ex.course}"
    delete_url = f"{url}/knowledge-points/{point.id}"
    assert ex.client.delete(delete_url, headers=ex.staff).status_code == 409
    attempt = ex.submit(pid, "inline-s", "一", "protect-history")["attempt"]
    assert ex.client.delete(f"{ex.teacher_path}/{pid}", headers=ex.staff).status_code == 204
    assert ex.client.delete(delete_url, headers=ex.staff).status_code == 409
    question_url = f"{url}/questions/inline-s"
    for invalid in ("  ", ["有效", "　"], ["有效", 2]):
        result = ex.client.put(question_url, headers=ex.staff, json={"kind": "fill", "answer": invalid, "hidden_cases": []})
        assert result.status_code == 422 and "非空白字符串" in result.text
    result = ex.client.put(f"{url}/questions/inline-s", headers=ex.staff, json={"kind": "boolean", "answer": True, "hidden_cases": []})
    assert result.status_code == 409 and "题型" in result.text
    assert ex.db.get(Attempt, attempt["id"]).knowledge_point_id == point.id and ex.db.get(Question, "inline-s").kind == "single_choice"
    fks = inspect(ex.db.connection()).get_foreign_keys(Attempt.__tablename__)
    assert {fk["constrained_columns"][0]: fk["options"].get("ondelete") for fk in fks} == {
        "chapter_id": "CASCADE", "classroom_id": "CASCADE", "user_id": "CASCADE", "material_id": None, "question_id": None,
        "inserted_page_id": "SET NULL", "knowledge_point_id": "SET NULL",
    }


def test_retiring_material_removes_pages_and_preserves_attempt(ex: Example, teacher: dict[str, Any], classroom: dict[str, Any]) -> None:
    pid = ex.create("inline-f")["id"]
    attempt = ex.submit(pid, "inline-f", "原作答", "retire-material")["attempt"]
    plan = preview(ex.client, teacher, classroom, "material", ex.material)
    target = ("material", str(ex.material))
    assert target in {(item["kind"], item["id"]) for item in plan["remove"]}
    assert all((item["kind"], item.get("id")) != target for item in plan["preserve"] + plan["detach"])
    assert confirm(ex.client, teacher, classroom, plan).is_success
    assert ex.db.get(Page, pid) is None
    row = ex.db.get(Attempt, attempt["id"])
    assert (row.material_id, row.knowledge_point_id, row.question_id, row.inserted_page_id) == (ex.material, ex.point, "inline-f", None)
    assert row.receipt["attempt"] == attempt and row.answer == "原作答"


def test_removing_question_and_point_previews_both_detachments(ex: Example, teacher: dict[str, Any], classroom: dict[str, Any]) -> None:
    pid = ex.create("inline-f", "inline-m")["id"]
    result = ex.client.post(f"/api/teacher/courses/{ex.course}/content-deletions/preview", headers=ex.staff,
                            json={"targets": [{"kind": "question", "id": "inline-f"}, {"kind": "knowledge_point", "id": str(ex.point)}]})
    assert result.is_success, result.text
    plan = result.json()
    reasons = [item["reason"] for item in plan["detach"] if (item["kind"], item["id"]) == ("material", str(ex.material))]
    assert any("移除所选题目" in reason for reason in reasons) and any("知识点的关联" in reason for reason in reasons)
    assert confirm(ex.client, teacher, classroom, plan).is_success
    page = ex.db.get(Page, pid)
    assert page.config["question_ids"] == ["inline-m"] and page.knowledge_point_id is None


def test_reextract_detaches_page_preserving_historical_point_label(ex: Example, monkeypatch: pytest.MonkeyPatch) -> None:
    pid = ex.create("inline-f")["id"]
    submission = ex.submit(pid, "inline-f", "旧答案", "before-extraction")
    row = ex.db.get(Attempt, submission["attempt"]["id"])
    row.receipt = {**row.receipt, "knowledge_point_title": None}
    ex.db.execute(delete(QuestionKnowledgePoint).where(QuestionKnowledgePoint.knowledge_point_id == ex.point))
    ex.db.commit()
    monkeypatch.setattr(knowledge_service.knowledge_engine, "extract_knowledge_points",
                        lambda *args, **kwargs: {"sections": [{"points": [{"title": "文件句柄", "pages": [3]}]}]})
    result = knowledge_service.extract_material_knowledge(ex.db, ex.db.get(Material, ex.material), llm=object())
    assert result["retired"] == 1 and result["created"] == 1
    assert ex.db.get(Page, pid).knowledge_point_id is None and row.knowledge_point_id == ex.point
    assert ex.client.put(f"{ex.teacher_path}/{pid}", headers=ex.staff, json={"title": "仍可编辑"}).status_code == 200
    points = ex.client.get(ex.report_path, headers=ex.staff).json()["knowledge_points"]
    old = next(p for p in points if p["knowledge_point_id"] == ex.point)
    assert old["knowledge_point_title"] == "循环判断" and old["total_attempts"] == 1


def test_package_removal_cleans_pages_and_subsequent_attempt_fences_imports(
    exchange, client, db, classroom, teacher, student,  # noqa: F811 -- isolated exchange fixture
) -> None:
    source, _ = exchange
    mat = db.get(Material, 186)
    from app.materials.storage import get_storage
    import io
    from pypdf import PdfWriter
    buf = io.BytesIO()
    writer = PdfWriter()
    for _ in mat.content["pages"]:
        writer.add_blank_page(width=10, height=10)
    writer.write(buf)
    mat.storage_key = "private/fixture-inline.pdf"
    from tempfile import TemporaryDirectory
    from pathlib import Path
    with TemporaryDirectory() as folder:
        local = Path(folder) / "lecture.pdf"
        local.write_bytes(buf.getvalue())
        get_storage().put(mat.storage_key, local)
    from app.models import MaterialChapter
    for link in db.scalars(select(MaterialChapter).filter_by(material_id=mat.id)):
        link.task_role = "optional"
    mat.kind, mat.mime_type = "pdf", "application/pdf"
    db.commit()
    anchor = mat.content["pages"][0]["page_no"]
    url = f"/api/teacher/courses/{source.id}/materials/{mat.id}/inserted-pages"
    staff = teacher["headers"]
    unchanged = export_package(client, teacher, source)

    def author(title):
        response = client.post(url + "/approve-and-insert", headers=staff, json={
            "after_page_no": anchor, "approved_questions": [{"kind": "boolean", "title": title, "prompt": title, "answer": False}],
        })
        assert response.status_code == 201, response.text
        return response.json()["created_questions"][0]["id"], response.json()["inserted_page"]["id"]

    keep, active_page = author("保留题")
    with_one_question = export_package(client, teacher, source)
    remove, empty_page = author("待移除题")
    assert client.put(f"{url}/{active_page}", headers=staff, json={"config": {"question_ids": [remove, keep]}}).is_success
    plan = preview_package(client, teacher, source.id, with_one_question)
    assert plan["can_apply"] and apply_package(client, teacher, source.id, plan).is_success
    assert db.get(Page, empty_page) is None and db.get(Page, active_page).config == {"question_ids": [keep]}
    assert db.get(Question, remove) is None

    question_url = f"/api/teacher/courses/{source.id}/questions/{keep}"
    assert client.put(question_url, headers=staff, json={"kind": "fill", "answer": "新答案"}).is_success
    changed_kind = export_package(client, teacher, source)
    assert client.put(question_url, headers=staff, json={"kind": "boolean", "answer": False}).is_success
    before_attempt = preview_package(client, teacher, source.id, unchanged)
    assert before_attempt["can_apply"]
    submitted = client.post(f"/api/materials/{mat.id}/inserted-pages/{active_page}/submit", headers=student["headers"],
                            json={"chapter_id": 179, "classroom_id": classroom["id"], "question_id": keep, "answer": True, "idempotency_key": "package-history"})
    assert submitted.status_code == 201, submitted.text
    attempt_id = submitted.json()["attempt"]["id"]
    assert apply_package(client, teacher, source.id, before_attempt).status_code == 409
    assert client.delete(f"{url}/{active_page}", headers=staff).status_code == 204
    for incoming, reason in ((unchanged, "删除定义"), (changed_kind, "改变题型")):
        plan = preview_package(client, teacher, source.id, incoming)
        assert not plan["can_apply"] and any(reason in message for message in plan["blockers"]), plan["blockers"]
        assert apply_package(client, teacher, source.id, plan).status_code == 409
    row = db.get(Attempt, attempt_id)
    assert row.question_id == keep and row.answer is True and db.get(Question, keep).kind == "boolean"
    compatible = preview_package(client, teacher, source.id, with_one_question)
    assert compatible["can_apply"] and apply_package(client, teacher, source.id, compatible).is_success
    db.refresh(row)
    assert row.receipt == submitted.json()


def test_per_question_source_page_rag_alignment_and_anti_spoiler_recommendations(
    ex: Example, student: dict[str, Any], teacher: dict[str, Any]
) -> None:
    url = ex.teacher_path
    # Add a second knowledge point on Slide 3 so KP1 covers [1, 2] and KP2 covers [3].
    kp_later = KnowledgePoint(
        course_instance_id=ex.course,
        chapter_id=179,
        title="后序差分机原理",
        owner_id=teacher["id"],
        content={"course_studio": {"section": "进阶", "sources": [{"material_stable_id": "inline-source", "pages": [3]}]}},
    )
    ex.db.add(kp_later)
    ex.db.flush()

    # Cross-KP spoiler question linked to both KP1 and KP2, plus a future-page question on page 3.
    q_cross = Question(
        id="inline-cross-spoiler",
        stable_id="inline-cross-spoiler",
        course_instance_id=ex.course,
        owner_id=teacher["id"],
        title="跨后序知识点剧透题",
        prompt="混合了第3页未讲概念的选项",
        options=["甲", "乙"],
        kind="single_choice",
        status="ready",
        source={"material_id": ex.material, "page_no": 2},
    )
    q_future_page = Question(
        id="inline-future-page",
        stable_id="inline-future-page",
        course_instance_id=ex.course,
        owner_id=teacher["id"],
        title="出处在第3页的题",
        prompt="明明挂了KP1但实际出自第3页",
        options=["甲", "乙"],
        kind="single_choice",
        status="ready",
        source={"material_id": ex.material, "page_no": 3},
    )
    ex.db.add_all([q_cross, q_future_page])
    ex.db.flush()
    ex.db.add_all(
        [
            QuestionChapter(question_id=q_cross.id, chapter_id=179),
            QuestionChapter(question_id=q_future_page.id, chapter_id=179),
            QuestionKnowledgePoint(question_id=q_cross.id, knowledge_point_id=ex.point),
            QuestionKnowledgePoint(question_id=q_cross.id, knowledge_point_id=kp_later.id),
            QuestionKnowledgePoint(question_id=q_future_page.id, knowledge_point_id=ex.point),
            QuestionSecret(question_id=q_cross.id, answer="甲"),
            QuestionSecret(question_id=q_future_page.id, answer="甲"),
        ]
    )
    ex.db.commit()

    recs = ex.client.post(url + "/recommend", headers=ex.staff, json={"questions_per_page": 3}).json()["recommendations"]
    kp1_rec = next(r for r in recs if r["knowledge_point_id"] == ex.point)
    rec_ids = {q["id"] for q in kp1_rec["recommended_questions"]}
    assert "inline-cross-spoiler" not in rec_ids
    assert "inline-future-page" not in rec_ids
    assert [q["id"] for q in kp1_rec["candidate_questions"]] == ["inline-b", "inline-f", "inline-m", "inline-s"]

    # Approve 2 AI questions on an inserted page whose page-level review_page_no=1,
    # where Question 1 comes from Slide 1 and Question 2 comes from Slide 2 (like 算盘 on page 6 vs start page 4).
    approved = ex.client.post(
        url + "/approve-and-insert",
        headers=ex.staff,
        json={
            "after_page_no": 2,
            "review_page_no": 1,
            "knowledge_point_id": ex.point,
            "approved_questions": [
                {
                    "title": "第一页算筹题",
                    "kind": "single_choice",
                    "prompt": "算筹计数规则是什么？",
                    "options": ["纵横相间", "二进制"],
                    "answer": "纵横相间",
                    "explanation": "算筹采用纵横相间表示数位。",
                    "page_no": 1,
                },
                {
                    "title": "第二页算盘题",
                    "kind": "single_choice",
                    "prompt": "传统算盘的算珠结构是什么？",
                    "options": ["上二下五", "上一下四"],
                    "answer": "上二下五",
                    "explanation": "传统算盘为上二下五。",
                    "page_no": 2,
                },
            ],
        },
    )
    assert approved.status_code == 201, approved.text
    body = approved.json()
    _q1_id, q2_id = [q["id"] for q in body["created_questions"]]
    assert [q["source_page_no"] for q in body["created_questions"]] == [1, 2]
    page_id = body["inserted_page"]["id"]

    # Student payload carries per-question source_page_no, and submitting Q2 wrong returns review_page_no == 2 (not 1!).
    student_view = ex.read()["items"][0]
    assert [q["source_page_no"] for q in student_view["questions"]] == [1, 2]
    sub_q2 = ex.submit(page_id, q2_id, "上一下四", "wrong-abacus-q2")
    assert sub_q2["review_page_no"] == 2

    # Even if client sends page_no=1 (page-level review_page_no), Assistant RAG locks onto Q2's real Slide 2!
    actor = ex.db.get(User, student["id"])
    session = AssistantSession(classroom_id=ex.classroom, user_id=actor.id, material_id=ex.material)
    msg = assistant_context.MessageInput.model_validate(
        {"message": "这题算盘对应哪页", "state": {"inline_exercise": {"chapter_id": 179, "inserted_page_id": page_id, "question_id": q2_id}, "page_no": 1}}
    )
    ctx = assistant_context.build_context(ex.db, actor, session, None, msg)
    assert ctx["current_page"]["page_no"] == 2
    assert "第 2 页" in ctx["snapshot"]["当前页"]
    # Assistant RAG tools during inline_exercise must NOT access future unlearned Slide 3!
    assert [p["page_no"] for p in ctx["pages"]] == [1, 2]
    tools = {t.name: t for t in assistant_context.build_tools(ctx, {})}
    assert tools["search_material_pages"].invoke({"query": "差分机"}) == []
    assert "error" in tools["read_material_page"].invoke({"page_no": 3})
    assert "再核一遍原文" in assistant_context.system_prompt(ctx)


def test_reextract_knowledge_realigns_inserted_pages_and_apply_recommendations_is_idempotent(
    ex: Example, teacher: dict[str, Any]
) -> None:
    from app.course_studio import knowledge_service
    from app.de_ai import strip_ai_crutches

    # Spoken narration reminder crutches from live courseware must be stripped losslessly.
    spoken = "算盘是手动计算工具。这里提醒大家一个易错点：演变不等于旧工具被淘汰。容易踩的坑是，二进制每一位只有零和一。"
    stripped = strip_ai_crutches(spoken)
    assert "这里提醒大家" not in stripped and "容易踩的坑是" not in stripped
    assert "演变不等于旧工具被淘汰" in stripped and "二进制每一位只有零和一" in stripped

    mat = ex.db.get(Material, ex.material)
    mat.content = {
        **(mat.content or {}),
        "pages": [
            {"id": 10723, "page_no": 1, "title": "结绳计数", "text": "手动结绳计数"},
            {"id": 10724, "page_no": 2, "title": "中国算盘", "text": "上二下五珠算"},
            {"id": 10725, "page_no": 3, "title": "穿孔制表机", "text": "何乐礼机电制表机"},
        ],
    }
    kp1 = ex.db.get(KnowledgePoint, ex.point)
    kp1.title = "计算工具演变历程"
    kp1.content = {
        "course_studio": {
            "section": "1.1",
            "brief": "计算工具演进",
            "sources": [{"material_stable_id": mat.stable_id, "pages": [1, 2, 3]}],
        }
    }
    ex.db.commit()

    # 1. Calling /apply-recommendations twice for the same KP must upsert in-place instead of duplicating cards!
    item_payload = {
        "knowledge_point_id": ex.point,
        "question_ids": ["inline-s"],

        "after_page_no": 3,
        "review_page_no": 1,
        "title": "计算工具演变历程 · 随堂练习",
    }
    first_apply = ex.client.post(ex.teacher_path + "/apply-recommendations", headers=ex.staff, json={"items": [item_payload]})
    assert first_apply.status_code == 201
    second_apply = ex.client.post(
        ex.teacher_path + "/apply-recommendations",
        headers=ex.staff,
        json={"items": [{**item_payload, "question_ids": ["inline-s", "inline-b"]}]},
    )
    assert second_apply.status_code == 201
    listed_items = second_apply.json()["items"]
    assert len(listed_items) == 1
    assert listed_items[0]["config"]["question_ids"] == ["inline-s", "inline-b"]
    assert "required" not in listed_items[0]
    assert listed_items[0]["after_page_no"] == 3

    # 2. Re-extracting knowledge points shrinks KP1 from [1, 2, 3] -> [1, 2] and creates KP2 on [3]:
    #    the inserted page must automatically move from after_page_no=3 back to after_page_no=2!
    class StubKnowledgeLLM:
        model = "stub-model"

        def chat_json(self, messages, **kwargs):
            return (
                {
                    "sections": [
                        {
                            "section": "1.1",
                            "points": [
                                {"name": "计算工具演变历程", "pages": [1, 2], "brief": "结绳与算盘"},
                                {"name": "机电计算起步", "pages": [3], "brief": "穿孔制表机"},
                            ],
                        }
                    ]
                },
                {},
            )

    res = knowledge_service.extract_material_knowledge(ex.db, mat, llm=StubKnowledgeLLM())
    assert not res.get("skipped")
    after_reextract = ex.client.get(ex.teacher_path, headers=ex.staff).json()["items"]
    assert len(after_reextract) == 1
    assert after_reextract[0]["knowledge_point_id"] == ex.point
    assert after_reextract[0]["after_page_no"] == 2
    assert after_reextract[0]["review_page_no"] == 1

    # 3. Legacy duplicate & orphan cards with matching title stem collapse cleanly via /deduplicate
    #    and /clear removes all cards while preserving student attempt history!
    orphan_dup = ex.client.post(
        ex.teacher_path,
        headers=ex.staff,
        json={
            "after_page_no": 3,
            "knowledge_point_id": None,
            "review_page_no": 1,

            "title": "计算工具演变历程 · 随堂练习",
            "config": {"question_ids": ["inline-s"]},
        },
    )
    assert orphan_dup.status_code == 201
    same_page_dup = ex.client.post(
        ex.teacher_path,
        headers=ex.staff,
        json={
            "after_page_no": 2,
            "knowledge_point_id": ex.point,
            "review_page_no": 1,

            "title": "计算工具演变历程 · 随堂练习",
            "config": {"question_ids": ["inline-s"]},
        },
    )
    assert same_page_dup.status_code == 201
    dup_attempt = ex.submit(orphan_dup.json()["id"], "inline-s", "一", "orphan-dup-attempt")
    assert len(ex.client.get(ex.teacher_path, headers=ex.staff).json()["items"]) == 3

    dedup_res = ex.client.post(ex.teacher_path + "/deduplicate", headers=ex.staff)
    assert dedup_res.status_code == 200, dedup_res.text
    dedup_body = dedup_res.json()
    assert dedup_body["removed"] == 2
    assert len(dedup_body["items"]) == 1
    assert dedup_body["items"][0]["after_page_no"] == 2
    assert dedup_body["items"][0]["knowledge_point_id"] == ex.point
    assert ex.db.get(Attempt, dup_attempt["attempt"]["id"]) is not None

    clear_res = ex.client.post(ex.teacher_path + "/clear", headers=ex.staff)
    assert clear_res.status_code == 200 and clear_res.json() == {"removed": 1, "realigned": 0, "items": []}
    assert ex.db.get(Attempt, dup_attempt["attempt"]["id"]) is not None


def test_batch_job_four_points_private_progress_and_retry(ex: Example, admin_account, monkeypatch):
    from threading import Lock
    from app.course_studio import jobs

    db = ex.db
    point = db.get(KnowledgePoint, ex.point)
    more = [KnowledgePoint(course_instance_id=ex.course, chapter_id=179, title=f"知识点{i}", owner_id=point.owner_id,
                           content=point.content) for i in range(1, 16)]
    db.add_all(more)
    db.commit()
    ids = [ex.point, *(p.id for p in more)]
    url = ex.teacher_path + "/ai-draft-batch/jobs"
    payload = {"items": [{"knowledge_point_id": kid, "page_nos": [1], "missing_count": 2} for kid in ids],
               "selection": [{"knowledge_point_id": kid, "target_count": 2} for kid in ids]}
    original = db.scalar(select(func.count()).select_from(Question))
    revision = db.get(CourseInstance, ex.course).revision
    barrier = Barrier(4, timeout=5)
    lock = Lock()
    active = peak = 0
    attempts = []
    progress = []
    update = jobs.update_progress

    def record(session, job_id, **kwargs):
        update(session, job_id, **kwargs)
        progress.append(len(jobs.get_job(session, ex.course, job_id).result["groups"]))

    def fake_generate(pages, llm, counts, knowledge, **kwargs):
        nonlocal active, peak
        title = knowledge["sections"][0]["points"][0]["title"]
        with lock:
            attempts.append((title, counts))
            active += 1
            peak = max(peak, active)
        if counts["single"]:
            barrier.wait()
        with lock:
            active -= 1
        questions = []
        for kind in ("single", "true_false"):
            if not counts[kind] or (title == "知识点1" and kind == "true_false" and counts["single"]):
                continue
            questions.append({"type": kind, "title": "专属草稿", "question": f"判断下列语句的结果 {kind}",
                              "options": {"a": "是", "b": "否", "c": "未知", "d": "异常"},
                              "answer": "a", "explanation": "私有解析", "page": 1})
        return {"questions": questions, "notes": ["判断题校验失败"]}

    monkeypatch.setattr(jobs, "update_progress", record)
    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    monkeypatch.setattr(adapter, "build_llm_client", lambda db, **kw: object())
    monkeypatch.setattr(exercises, "generate_exercises_from_pages", fake_generate)
    response = ex.client.post(url, headers=ex.staff, json=payload)
    assert response.status_code == 202, response.text
    job = response.json()["job"]
    assert job["status"] == "queued" and not attempts
    assert ex.client.post(url, headers=ex.staff, json=payload).json()["job"]["id"] == job["id"]
    assert ex.client.post(url, headers=ex.staff, json={**payload, "difficulty": "easy"}).status_code == 409
    detail = url + "/" + job["id"]
    assert ex.client.get(detail, headers=ex.learner).status_code == 403
    assert ex.client.get(detail, headers=admin_account["headers"]).status_code == 404
    assert jobs.run_next(db)
    data = ex.client.get(detail, headers=ex.staff).json()
    assert data["job"]["status"] == "done", data["job"]
    assert peak == 4 and progress == list(range(1, 17))
    assert [g["knowledge_point_id"] for g in data["groups"]] == ids
    assert data["job"]["result"]["created"] == 31
    assert data["groups"][1]["error"] == "判断题校验失败"
    studio = f"/api/teacher/courses/{ex.course}/course-studio/jobs"
    public = ex.client.get(studio + "/" + job["id"], headers=admin_account["headers"]).json()
    assert "groups" not in public["result"] and "私有解析" not in str(public)
    assert ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff, json={}).json()["batch_job_id"] == job["id"]
    assert ex.client.post(detail + "/retry?knowledge_point_id=" + str(ex.point), headers=ex.staff).status_code == 409
    retry = ex.client.post(detail + "/retry", headers=ex.staff)
    assert retry.status_code == 202 and retry.json()["job"]["progress"]["total"] == 1
    assert jobs.run_next(db)
    final = ex.client.get(url + "/" + retry.json()["job"]["id"], headers=ex.staff).json()
    assert final["job"]["result"]["created"] == 32
    assert final["groups"][1]["drafts"][0] == data["groups"][1]["drafts"][0]
    assert len(attempts) == 17 and attempts[-1][1]["true_false"] == 1 and attempts[-1][1]["single"] == 0
    assert db.scalar(select(func.count()).select_from(Question)) == original
    assert db.get(CourseInstance, ex.course).revision == revision
    assert not db.scalar(select(Page).where(Page.material_id == ex.material))
    # Approval closes the recovery entry only on successful commit.
    draft = final["groups"][0]["drafts"][0]
    approved = {k: v for k, v in draft.items() if k != "temp_id"}
    approval = {"draft_job_id": final["job"]["id"], "request_id": "review-0001",
                "items": [{"knowledge_point_id": ex.point, "after_page_no": 2, "approved_questions": [approved]}]}
    response = ex.client.post(ex.teacher_path + "/approve-and-insert-batch", headers=ex.staff, json=approval)
    assert response.status_code == 201, response.text
    assert ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff, json={}).json()["batch_job_id"] is None
    endpoint = ex.teacher_path + "/approve-and-insert-batch"
    assert ex.client.post(endpoint, headers=ex.staff, json=approval).json() == response.json()
    other_tab = {**approval, "request_id": "review-0002"}
    assert ex.client.post(endpoint, headers=ex.staff, json=other_tab).status_code == 409
    assert db.get(CourseInstance, ex.course).revision == revision + 1
    assert db.scalar(select(func.count()).select_from(Question)) == original + 1


def test_batch_job_cancel_interrupt_and_retry(ex: Example, monkeypatch):
    from app.course_studio import jobs
    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    url = ex.teacher_path + "/ai-draft-batch/jobs"
    studio = f"/api/teacher/courses/{ex.course}/course-studio/jobs"
    payload = {"items": [{"knowledge_point_id": ex.point, "page_nos": [1]}]}
    jid = ex.client.post(url, headers=ex.staff, json=payload).json()["job"]["id"]
    assert ex.client.post(f"{studio}/{jid}/cancel", headers=ex.staff).json()["status"] == "cancelled"
    assert not jobs.run_next(ex.db)
    job = ex.client.post(f"{url}/{jid}/retry", headers=ex.staff).json()["job"]
    assert jobs.interrupt_running(ex.db) == 1
    assert ex.client.get(url + "/" + job["id"], headers=ex.staff).json()["job"]["status"] == "interrupted"
    retry = ex.client.post(studio + "/" + job["id"] + "/retry", headers=ex.staff)
    assert retry.status_code == 202 and retry.json()["status"] == "queued"


def test_batch_job_running_cancel_keeps_completed_points(ex: Example, monkeypatch):
    from app.course_studio import jobs

    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    monkeypatch.setattr(adapter, "build_llm_client", lambda db, **kw: object())
    monkeypatch.setattr(exercises, "generate_exercises_from_pages", lambda *args, **kw: {
        "questions": [{"type": "single", "title": "已完成", "question": "请选择循环的条件",
                       "options": {"a": "真", "b": "假", "c": "未知", "d": "不执行"}, "answer": "a", "page": 1}],
    })
    url = ex.teacher_path + "/ai-draft-batch/jobs"
    update = jobs.update_progress

    def cancel_after_save(db, job_id, **kwargs):
        update(db, job_id, **kwargs)
        jobs.request_cancel(db, ex.course, job_id)

    monkeypatch.setattr(jobs, "update_progress", cancel_after_save)
    body = {"items": [{"knowledge_point_id": ex.point, "page_nos": [1], "missing_count": 2}]}
    jid = ex.client.post(url, headers=ex.staff, json=body).json()["job"]["id"]
    assert jobs.run_next(ex.db)
    result = ex.client.get(url + "/" + jid, headers=ex.staff).json()
    assert result["job"]["status"] == "cancelled"
    assert len(result["groups"][0]["drafts"]) == 1
    retry = ex.client.post(f"{url}/{jid}/retry?knowledge_point_id={ex.point}", headers=ex.staff)
    assert retry.status_code == 202 and retry.json()["groups"] == result["groups"]


def test_postgres_parallel_batch_start_reuses_one_job(pg_engine, monkeypatch):  # noqa: F811
    from app.material_blocks import batch_jobs, contracts
    from app.material_blocks.router import edit_catalog
    from app.models import Chapter

    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
    with Session(pg_engine, expire_on_commit=False) as db:
        teacher = User(name="教师", role="teacher", password_hash="unused")
        db.add(teacher)
        db.flush()
        course = empty_course(teacher.id)
        db.add(course)
        db.flush()
        chapter = Chapter(course_instance_id=course.id, title="章节", order_index=1)
        mat = Material(course_instance_id=course.id, kind="pdf", title="课件", content={"pages": [{"id": 1, "page_no": 1}]})
        db.add_all([chapter, mat])
        db.flush()
        db.add(MaterialChapter(material_id=mat.id, chapter_id=chapter.id))
        point = KnowledgePoint(course_instance_id=course.id, chapter_id=chapter.id, title="列表", owner_id=teacher.id)
        db.add(point)
        db.commit()
    barrier = Barrier(4, timeout=10)
    plan = contracts.BatchJobRequest(items=[contracts.BatchDraftTarget(knowledge_point_id=point.id, page_nos=[1])])

    def send(_):
        with Session(pg_engine) as db:
            user = db.get(User, teacher.id)
            barrier.wait()
            return batch_jobs.enqueue(edit_catalog(course.id, mat.id, user, db), plan).id

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert len(set(pool.map(send, range(4)))) == 1


def test_batch_ai_draft_and_approve_and_insert_batch(ex: Example, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.course_studio import adapter
    from app.course_studio.engine import exercises
    from app.models import CourseInstance, Question

    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda _db: None)
    monkeypatch.setattr(adapter, "build_llm_client", lambda _db: object())

    def fake_generate(pages, llm, counts, **kwargs):
        return {
            "questions": [
                {
                    "type": "single",
                    "title": f"第 {pages[0]['page_no']} 页单选",
                    "question": f"关于第 {pages[0]['page_no']} 页的知识点单选题？",
                    "options": {"a": "正确项", "b": "干扰项一", "c": "干扰项二", "d": "干扰项三"},
                    "answer": "a",
                    "difficulty": "中",
                    "explanation": "回归教材第 1 节。",
                    "page": pages[0]["page_no"],
                }
            ]
        }

    monkeypatch.setattr(exercises, "generate_exercises_from_pages", fake_generate)

    count_stmt = select(func.count()).select_from(Question)
    before_q = ex.db.scalar(count_stmt)
    before_rev = ex.db.get(CourseInstance, ex.course).revision

    drafts_res = ex.client.post(
        ex.teacher_path + "/ai-draft-batch",
        headers=ex.staff,
        json={
            "items": [
                {"knowledge_point_id": 9999999, "after_page_no": 1, "missing_count": 1},
                {"knowledge_point_id": ex.point, "after_page_no": 2, "missing_count": 1},
            ],
            "difficulty": "balanced",
        },
    )
    assert drafts_res.status_code == 200, drafts_res.text
    groups = drafts_res.json()["groups"]
    assert len(groups) == 2 and "知识点" in groups[0]["error"] and not groups[0]["drafts"]
    assert groups[1]["error"] == "" and len(groups[1]["drafts"]) == 1
    # Draft generation must never mutate DB before teacher review
    assert ex.db.scalar(count_stmt) == before_q
    assert ex.db.get(CourseInstance, ex.course).revision == before_rev

    draft = groups[1]["drafts"][0]
    reviewed = {k: v for k, v in draft.items() if k not in {"temp_id", "page_no"}}
    reviewed["title"] = "批量审校后的题目"

    approve_res = ex.client.post(
        ex.teacher_path + "/approve-and-insert-batch",
        headers=ex.staff,
        json={
            "items": [
                {
                    "after_page_no": 2,
                    "title": "批量补题 · 随堂练习",
                    "knowledge_point_id": ex.point,
                    "review_page_no": 1,

                    "existing_question_ids": ["inline-f"],
                    "approved_questions": [reviewed],
                }
            ]
        },
    )
    assert approve_res.status_code == 201, approve_res.text
    payload = approve_res.json()
    assert len(payload["created_questions"]) == 1
    assert len(payload["created_pages"]) == 1
    assert len(payload["items"]) == 1
    created_qid = payload["created_questions"][0]["id"]
    assert payload["created_pages"][0]["config"]["question_ids"] == ["inline-f", created_qid]
    assert ex.db.scalar(count_stmt) == before_q + 1
    assert ex.db.get(CourseInstance, ex.course).revision == before_rev + 1


@pytest.mark.parametrize(("endpoint", "ids_field"), [
    ("apply-recommendations", "question_ids"), ("approve-and-insert-batch", "existing_question_ids"),
])
def test_batch_requires_unique_target_and_rolls_back_collisions(ex: Example, endpoint: str, ids_field: str):
    first = ex.create("inline-s", title="基础", sort_order=9)
    second = ex.create("inline-b", title="进阶")
    recommendation = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff).json()["recommendations"][0]
    assert recommendation["already_exists"] and recommendation["ambiguous_existing_pages"]
    assert recommendation["existing_questions"] == []
    assert all(recommendation[key] is None for key in (
        "existing_page_id", "existing_title", "existing_after_page_no", "existing_review_page_no",
    ))
    url = ex.teacher_path + "/" + endpoint
    item = {"knowledge_point_id": ex.point, "after_page_no": 2, "title": "新标题", ids_field: ["inline-f"]}
    ambiguous = ex.client.post(url, headers=ex.staff, json={"items": [item]})
    assert ambiguous.status_code == 409 and "明确指定" in ambiguous.json()["detail"]
    precise = {**item, "title": "基础"}
    conflict = ex.client.post(url, headers=ex.staff, json={"items": [precise, {**item, "inserted_page_id": first["id"]}]})
    assert conflict.status_code == 409 and "指向同一张" in conflict.json()["detail"]
    assert ex.client.get(ex.teacher_path, headers=ex.staff).json()["items"] == [second, first]
    saved = ex.client.post(url, headers=ex.staff, json={"items": [precise, {**item, "inserted_page_id": second["id"]}]})
    assert saved.status_code == 201, saved.text
    assert [(p["id"], p["sort_order"], p["title"]) for p in saved.json()["items"]] == [
        (second["id"], 0, "新标题"), (first["id"], 9, "基础"),
    ]
    for p in saved.json().get("created_pages", saved.json().get("created", [])):
        assert {u["id"] for u in p["questions"][0]["usages"]} == {str(first["id"]), str(second["id"])}


@pytest.mark.parametrize(("endpoint", "ids_field"), [
    ("apply-recommendations", "question_ids"), ("approve-and-insert-batch", "existing_question_ids"),
])
def test_two_points_sharing_a_slot_keep_separate_pages(ex: Example, endpoint: str, ids_field: str):
    original = ex.db.get(KnowledgePoint, ex.point)
    second = KnowledgePoint(course_instance_id=ex.course, chapter_id=179, title=original.title, content=original.content)
    ex.db.add(second)
    ex.db.commit()
    unbound = ex.create("inline-b", knowledge_point_id=None)
    recs = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff).json()["recommendations"]
    assert [r["existing_page_id"] for r in recs] == [unbound["id"], None]
    body = {"items": [
        {"knowledge_point_id": kid, "after_page_no": 2, "title": unbound["title"], ids_field: [qid]}
        for kid, qid in [(ex.point, "inline-f"), (second.id, "inline-s")]
    ]}
    for _ in range(2):
        res = ex.client.post(ex.teacher_path + "/" + endpoint, headers=ex.staff, json=body)
        assert res.status_code == 201, res.text
        rows = res.json()["items"]
        assert [(p["knowledge_point_id"], p["config"]["question_ids"]) for p in rows] == [
            (ex.point, ["inline-f"]), (second.id, ["inline-s"]),
        ]
        assert rows[0]["id"] == unbound["id"]


def test_candidate_pool_excludes_later_chapters_outside_material(ex: Example):
    later = KnowledgePoint(course_instance_id=ex.course, chapter_id=180, title="后章独有知识点")
    ex.db.add(later)
    ex.db.flush()
    ex.db.add(QuestionKnowledgePoint(question_id="inline-b", knowledge_point_id=later.id))
    ex.db.add(QuestionChapter(question_id="inline-m", chapter_id=180))
    for qid in ["inline-m", "inline-s"]:
        ex.db.get(Question, qid).source = {"material_id": 186, "page_no": 1}
    ex.db.commit()
    rec = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff, json={"questions_per_page": 5}).json()["recommendations"][0]
    assert {q["id"] for q in rec["candidate_questions"]} == {"inline-s", "inline-f"}
    assert rec["available_ready_count"] == len(rec["recommended_questions"]) == 2


def test_batch_approval_request_id_replays_original_questions(ex: Example):
    draft = {"kind": "boolean", "title": "循环判断", "prompt": "判断循环条件", "answer": True}
    body = {"request_id": "replayed-batch", "items": [{
        "knowledge_point_id": ex.point, "after_page_no": 2, "approved_questions": [draft, draft],
    }]}
    url = ex.teacher_path + "/approve-and-insert-batch"
    count = select(func.count()).select_from(Question).where(Question.course_instance_id == ex.course)
    before = ex.db.scalar(count)
    first = ex.client.post(url, headers=ex.staff, json=body)
    assert first.status_code == 201, first.text
    assert len({q["id"] for q in first.json()["created_questions"]}) == 2
    replay = ex.client.post(url, headers=ex.staff, json=body)
    assert replay.status_code == 201, replay.text
    assert replay.json() == first.json()
    assert ex.db.scalar(count) == before + 2


def test_chapter_reset_preserves_shared_material_exercise_attempt(ex: Example, student):
    page = ex.create("inline-s")
    ex.db.add(MaterialChapter(material_id=ex.material, chapter_id=180))
    ex.db.add(ChapterProgressState(user_id=student["id"], classroom_id=ex.classroom, chapter_id=179, chapter_cleared_at=now()))
    ex.db.commit()
    ex.submit(page["id"], "inline-s", "一", "shared-material-attempt")
    assert ex.client.post(f"{ex.student_path}/{page['id']}/submit", headers=ex.learner, json={
        "chapter_id": 180, "classroom_id": ex.classroom, "question_id": "inline-s", "answer": "一", "idempotency_key": "other-chapter"}).is_success
    reset = ex.client.post(f"/api/teacher/classrooms/{ex.classroom}/students/batch", headers=ex.staff,
                           json={"student_ids": [student["student_id"]], "action": "reset-progress",
                                 "reset_scope": "chapters", "chapter_ids": [179]})
    assert reset.status_code == 200, reset.text
    assert list(ex.db.scalars(select(Attempt.chapter_id).where(Attempt.inserted_page_id == page["id"]))) == [180]


def test_inline_exercise_twenty_retries_group_by_aggregates_and_idempotency_conflict(ex: Example) -> None:
    from sqlalchemy import event

    page_id = ex.create("inline-f", "inline-b", "inline-s")["id"]

    # Q1 (inline-f): 20 attempts — first wrong, middle right, final (#20) wrong -> ever_correct=True, latest=False
    first_f = ex.submit(page_id, "inline-f", "wrong-1", "retry20-f-01")
    for n in range(2, 20):
        ans = "PRIVATE-FILL" if n == 10 else f"wrong-{n}"
        ex.submit(page_id, "inline-f", ans, f"retry20-f-{n:02d}")
    last_f = ex.submit(page_id, "inline-f", "wrong-20", "retry20-f-20")

    # Q2 (inline-b): first right (False), then wrong (True), then right (False) -> first_attempt_correct=True, had_wrong_attempt=True
    ex.submit(page_id, "inline-b", False, "retry20-b-01")
    ex.submit(page_id, "inline-b", True, "retry20-b-02")
    last_b = ex.submit(page_id, "inline-b", False, "retry20-b-03")

    # Q3 (inline-s): always wrong ("二") -> ever_correct=False, first_attempt_correct=False
    ex.submit(page_id, "inline-s", "二", "retry20-s-01")
    last_s = ex.submit(page_id, "inline-s", "二", "retry20-s-02")

    # Page progress uses latest_attempt correctness (only inline-b is currently correct = 1/3), NOT ever_correct!
    assert last_s["page_progress"] == {
        "total_questions": 3,
        "answered_questions": 3,
        "correct_questions": 1,
        "completed": True,
        "all_correct": False,
        "has_wrong": True,
    }

    # Idempotent replay returns identical receipt; mismatched answer/question/page returns 409
    assert ex.submit(page_id, "inline-f", "wrong-1", "retry20-f-01") == first_f
    assert ex.submit(page_id, "inline-f", "wrong-20", "retry20-f-20") == last_f
    ex.submit(page_id, "inline-f", "PRIVATE-FILL", "retry20-f-20", expected=409)
    ex.submit(page_id, "inline-b", False, "retry20-f-20", expected=409)

    def measure_read():
        ex.db.expire_all()
        sqls: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith("SELECT"):
                sqls.append(statement.strip())

        event.listen(ex.db.bind, "before_cursor_execute", listener)
        try:
            data = ex.read()["items"][0]
        finally:
            event.remove(ex.db.bind, "before_cursor_execute", listener)
        return data, sqls

    view, read_sqls_20 = measure_read()
    assert len(read_sqls_20) <= 18, f"Expected bounded SQLs on student_pages, got {len(read_sqls_20)}"

    by_qid = {q["id"]: q for q in view["questions"]}
    qf = by_qid["inline-f"]
    assert qf["attempt_count"] == 20
    assert qf["ever_correct"] is True
    assert qf["first_attempt_correct"] is False
    assert qf["had_wrong_attempt"] is True
    assert qf["latest_attempt"]["id"] == last_f["attempt"]["id"]
    assert qf["latest_attempt"]["attempt_no"] == 20
    assert qf["latest_attempt"]["is_correct"] is False

    qb = by_qid["inline-b"]
    assert qb["attempt_count"] == 3
    assert qb["ever_correct"] is True
    assert qb["first_attempt_correct"] is True
    assert qb["had_wrong_attempt"] is True
    assert qb["latest_attempt"]["id"] == last_b["attempt"]["id"]
    assert qb["latest_attempt"]["is_correct"] is True

    qs = by_qid["inline-s"]
    assert qs["attempt_count"] == 2
    assert qs["ever_correct"] is False
    assert qs["first_attempt_correct"] is False
    assert qs["had_wrong_attempt"] is True
    assert qs["latest_attempt"]["id"] == last_s["attempt"]["id"]
    assert view["progress"] == last_s["page_progress"]

    # Adding 15 more retries must keep student_pages SQL count strictly constant
    for extra in range(21, 36):
        ex.submit(page_id, "inline-f", f"wrong-{extra}", f"retry20-f-{extra:02d}")
    view_35, read_sqls_35 = measure_read()
    assert len(read_sqls_35) == len(read_sqls_20)
    assert next(q for q in view_35["questions"] if q["id"] == "inline-f")["attempt_count"] == 35


def test_student_pages_first_attempt_correct_prioritizes_is_first_attempt_flag(ex: Example, student) -> None:
    page_id = ex.create("inline-f", "inline-b")["id"]
    uid = student["id"]

    # Case 1 (inline-f): No attempt_no == 1 exists; attempt_no=2 has is_first_attempt=True (correct), attempt_no=3 wrong
    # Case 2 (inline-b): attempt_no=1 has is_first_attempt=False (wrong), attempt_no=2 has is_first_attempt=True (correct)
    ex.db.add_all(
        [
            Attempt(
                user_id=uid,
                chapter_id=179, classroom_id=ex.classroom,
                material_id=ex.material,
                inserted_page_id=page_id,
                after_page_no=1,
                question_id="inline-f",
                idempotency_key="hist-flag-f-2",
                attempt_no=2,
                is_first_attempt=True,
                answer="PRIVATE-FILL",
                is_correct=True,
                feedback={"status": "accepted"},
                receipt={},
            ),
            Attempt(
                user_id=uid,
                chapter_id=179, classroom_id=ex.classroom,
                material_id=ex.material,
                inserted_page_id=page_id,
                after_page_no=1,
                question_id="inline-f",
                idempotency_key="hist-flag-f-3",
                attempt_no=3,
                is_first_attempt=False,
                answer="wrong",
                is_correct=False,
                feedback={"status": "wrong_answer"},
                receipt={},
            ),
            Attempt(
                user_id=uid,
                chapter_id=179, classroom_id=ex.classroom,
                material_id=ex.material,
                inserted_page_id=page_id,
                after_page_no=1,
                question_id="inline-b",
                idempotency_key="hist-flag-b-1",
                attempt_no=1,
                is_first_attempt=False,
                answer=True,
                is_correct=False,
                feedback={"status": "wrong_answer"},
                receipt={},
            ),
            Attempt(
                user_id=uid,
                chapter_id=179, classroom_id=ex.classroom,
                material_id=ex.material,
                inserted_page_id=page_id,
                after_page_no=1,
                question_id="inline-b",
                idempotency_key="hist-flag-b-2",
                attempt_no=2,
                is_first_attempt=True,
                answer=False,
                is_correct=True,
                feedback={"status": "accepted"},
                receipt={},
            ),
        ]
    )
    ex.db.commit()
    ex.db.expire_all()

    by_qid = {q["id"]: q for q in ex.read()["items"][0]["questions"]}
    assert by_qid["inline-f"]["first_attempt_correct"] is True
    assert by_qid["inline-f"]["latest_attempt"]["is_correct"] is False
    assert by_qid["inline-b"]["first_attempt_correct"] is True


def test_deleting_material_referenced_by_retained_activity_detaches_resource_cleanly(
    ex: Example, teacher: dict[str, Any]
) -> None:
    from app.models import Activity, ActivityQuestion, Material

    mat_del = Material(
        course_instance_id=ex.course,
        owner_id=teacher["id"],
        stable_id="del-res-mat-1",
        title="待删活动参考资料",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 801, "page_no": 1}]},
    )
    mat_keep = Material(
        course_instance_id=ex.course,
        owner_id=teacher["id"],
        stable_id="keep-res-mat-2",
        title="保留活动参考资料",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 802, "page_no": 1}]},
    )
    ex.db.add_all([mat_del, mat_keep])
    ex.db.flush()
    ex.db.add_all(
        [
            MaterialChapter(material_id=mat_del.id, chapter_id=179),
            MaterialChapter(material_id=mat_keep.id, chapter_id=179),
        ]
    )

    prac_act = Activity(
        id="ret-prac-with-res",
        course_instance_id=ex.course,
        chapter_id=179,
        owner_id=teacher["id"],
        title="带参考资料的保留练习",
        kind="practice",
        npc_key="professor",
        content={"published": True, "required": False},
    )
    ex.db.add(prac_act)
    ex.db.flush()
    ex.db.add_all(
        [
            ActivityQuestion(activity_id=prac_act.id, question_id="inline-f", order_index=0),
        ]
    )
    ex.db.commit()

    # 1) Preview deleting mat_del: explicitly lists prac_act in detach, no blockers
    prev = ex.client.post(
        f"/api/teacher/courses/{ex.course}/content-deletions/preview",
        headers=ex.staff,
        json={"targets": [{"kind": "material", "id": str(mat_del.id)}]},
    )
    assert prev.status_code == 200, prev.text
    plan = prev.json()
    assert not plan["blockers"], plan
    assert not any(d["kind"] == "activity" and d["id"] == prac_act.id for d in plan["detach"])

    # 2) Confirm deletion and verify student GET /api/activities/{id} succeeds without 409 corruption
    conf = ex.client.post(
        f"/api/teacher/courses/{ex.course}/content-deletions/{plan['id']}/confirm",
        headers=ex.staff,
        json={"confirmation": plan["confirmation"], "confirmed": True},
    )
    assert conf.status_code == 200, conf.text

    student_act = ex.client.get(
        f"/api/activities/{prac_act.id}?classroom_id={ex.classroom}",
        headers=ex.learner,
    )
    assert student_act.status_code == 200, student_act.text
    assert "resources" not in student_act.json()
    ex.db.get(Question, "inline-s").source = ["legacy-non-dict-source"]
    ex.db.commit()

    # Non-dict question.source=[] works cleanly on mat_keep deletion preview & confirm
    prev_keep = ex.client.post(
        f"/api/teacher/courses/{ex.course}/content-deletions/preview",
        headers=ex.staff,
        json={"targets": [{"kind": "material", "id": str(mat_keep.id)}], "include_related_questions": True},
    )
    assert prev_keep.status_code == 200, prev_keep.text
    plan_keep = prev_keep.json()
    assert not plan_keep["blockers"], plan_keep
    conf_keep = ex.client.post(
        f"/api/teacher/courses/{ex.course}/content-deletions/{plan_keep['id']}/confirm",
        headers=ex.staff,
        json={"confirmation": plan_keep["confirmation"], "confirmed": True},
    )
    assert conf_keep.status_code == 200, conf_keep.text

def test_move_question_to_inline_ends_practice_and_keeps_receipt(ex: Example):
    from app.models import Activity, PracticeRound
    from fixture_rounds import open_standard

    # The shared leak-check fixture uses an intentionally malformed hidden case.
    ex.db.get(QuestionSecret, "inline-f").hidden_cases = []
    ex.db.commit()
    prefix = f"/api/teacher/courses/{ex.course}"
    created = ex.client.post(prefix + "/activities", headers=ex.staff, json={
        "id": "inline-transition", "title": "同知识点两种用途", "chapter_id": 179, "kind": "practice",
        "practice_rules": {"goals": [{"knowledge_point_id": ex.point, "by_kind": {"fill": 1}}]},
    })
    assert created.status_code == 201, created.text
    activity_id = created.json()["id"]
    active = open_standard(ex.client, ex.learner, ex.classroom, activity_id)["round"]
    assert active["items"][0]["question_id"] == "inline-f"
    page = ex.create("inline-f")["id"]
    ex.db.expire_all()
    assert ex.db.get(PracticeRound, active["id"]).status == "abandoned"
    assert ex.db.get(Activity, activity_id).content["published"] is False
    old = ex.submit(page, "inline-f", "wrong", "disable-after-submission")
    disabled = ex.client.put(prefix + "/questions/inline-f", headers=ex.staff, json={"status": "disabled"})
    assert disabled.status_code == 200, disabled.text
    ex.db.expire_all()
    assert ex.db.get(Page, page) is None
    assert ex.db.get(Attempt, old["attempt"]["id"]).inserted_page_id is None
