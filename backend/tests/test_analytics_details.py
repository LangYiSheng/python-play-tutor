"""Verify course analytics against isolated classroom evidence and historical content."""
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from fixture_rounds import recorded_round
from app.course_content import assistant_analytics
from app.integration_models import AssistantCall, AssistantSession
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.models import (
    Activity, ActivityQuestion, AssessmentAttempt, Chapter, ChapterRelease, Classroom, CourseInstance, KnowledgePoint,
    Material, MaterialChapter, MaterialParticipation, Membership, Question, QuestionChapter, QuestionKnowledgePoint,
    Submission, TownPreviewStudent, User, now,
)

Account = dict[str, Any]


@dataclass
class Course:
    id: int
    active: int
    archived: int
    removed: int
    chapter: int
    other_chapter: int
    material: int
    point: int
    other_point: int
    student: int
    second: int
    preview: int

    @property
    def url(self) -> str:
        return f"/api/teacher/courses/{self.id}"


@pytest.fixture
def course(db: Session, teacher: Account, student: Account) -> Course:
    c = CourseInstance(name="统计课", teacher_id=teacher["id"], package_id="test", package_version="1")
    db.add(c)
    db.flush()
    rooms = [Classroom(course_id=c.id, name=v, join_code=v, status=v) for v in ("active", "archived", "deleted")]
    chapters = [Chapter(course_instance_id=c.id, title=f"章{i}", order_index=i) for i in (1, 2)]
    material = Material(course_instance_id=c.id, title="讲义", kind="pdf",
                        content={"pages": [{"id": 100 + i, "page_no": i} for i in range(1, 5)]})
    second, preview = [User(name=name, role="student", password_hash="unused") for name in ("另一名学生", "体验学生")]
    db.add_all([*rooms, *chapters, material, second, preview])
    db.flush()
    active, archived, removed = rooms
    first, other = chapters
    db.add_all([Membership(classroom_id=active.id, user_id=uid) for uid in (student["id"], second.id, preview.id)])
    db.add(TownPreviewStudent(classroom_id=active.id, teacher_id=teacher["id"], student_user_id=preview.id))
    db.add(ChapterRelease(classroom_id=active.id, chapter_id=first.id, status="published"))
    db.add(MaterialChapter(material_id=material.id, chapter_id=first.id, task_role="required", rule={"scope": "all"}))
    points = [KnowledgePoint(course_instance_id=c.id, chapter_id=ch.id, title=f"知识点{i}") for i, ch in enumerate(chapters, 1)]
    for i, _ch in enumerate(chapters, 1):
        db.add(Question(course_instance_id=c.id, id=f"detail-q{i}", title=f"题{i}", kind="single_choice", prompt=f"题干{i}",
                        status="ready", options=["选项"], source={"difficulty": "中", "explanation": "解析"}))
    for key, kind, ch, order, published in (
        ("practice", "practice", first, 0, True), ("paper", "assessment", first, 2, True),
        ("earlier", "assessment", first, 1, True), ("later", "assessment", other, 0, True), ("draft", "assessment", first, 0, False),
    ):
        db.add(Activity(course_instance_id=c.id, id=f"detail-{key}", title=key, kind=kind, chapter_id=ch.id,
                        content={"order_index": order, "published": published}))
    db.add_all(points)
    db.flush()
    for i, (ch, point) in enumerate(zip(chapters, points, strict=True), 1):
        db.add_all([QuestionChapter(question_id=f"detail-q{i}", chapter_id=ch.id),
                    QuestionKnowledgePoint(question_id=f"detail-q{i}", knowledge_point_id=point.id)])
    db.add(ActivityQuestion(activity_id="detail-paper", question_id="detail-q1", order_index=0))
    db.commit()
    return Course(c.id, active.id, archived.id, removed.id, first.id, other.id, material.id, points[0].id, points[1].id,
                  student["id"], second.id, preview.id)


def inline(c: Course, room: int, uid: int, key: str, *, correct: bool = False) -> MaterialExerciseAttempt:
    return MaterialExerciseAttempt(chapter_id=c.chapter, classroom_id=room, user_id=uid, material_id=c.material, question_id="detail-q1",
                                   knowledge_point_id=c.point, idempotency_key=key, after_page_no=4, attempt_no=1,
                                   answer="选项", is_correct=correct, receipt={"review_page_no": 2})


def submission(room: int, uid: int, act: str, qid: str, status: str, key: str, mode: str = "submit") -> Submission:
    return Submission(id=key, classroom_id=room, user_id=uid, activity_id=f"detail-{act}", question_id=f"detail-{qid}",
                      mode=mode, status=status, idempotency_key=key)


def test_final_page_on_exit(client: TestClient, db: Session, course: Course, student: Account, monkeypatch: pytest.MonkeyPatch) -> None:
    c = course
    url = "/api/chapter-tasks/reading/heartbeat"
    scope = {"classroom_id": c.active, "chapter_id": c.chapter, "material_id": c.material}
    start = now()
    def beat(sequence: int, seconds: float, page_no: int, visible: bool = True) -> dict[str, Any]:
        monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=seconds))
        result = client.post(url, headers=student["headers"], json={**scope, "session_id": "reader", "sequence": sequence,
                             "page_id": 100 + page_no, "visible": visible})
        assert result.status_code == 200, result.text
        return result.json()
    assert beat(1, 0, 1)["visited_pages"] == []
    assert beat(2, 0.5, 2)["visited_pages"] == []
    assert beat(3, 1.5, 1)["visited_pages"] == [2]
    assert beat(4, 2.5, 3)["visited_pages"] == [1, 2]
    assert beat(5, 3.5, 4)["visited_pages"] == [1, 2, 3]
    last = beat(6, 4.5, 4, False)
    assert last["visited_pages"] == [1, 2, 3, 4] and last["visited_page_ids"] == [101, 102, 103, 104]
    assert last["current"] == 4 and last["completed"] and beat(6, 8, 4, False) == last
    log = client.get(f"/api/chapter-tasks?classroom_id={c.active}", headers=student["headers"]).json()
    assert log["chapters"][0]["tasks"][0]["visited_pages"] == last["visited_pages"]


def test_continuous_dwell_and_discarded_page(
    client: TestClient, db: Session, course: Course, student: Account, monkeypatch: pytest.MonkeyPatch,
) -> None:
    url = "/api/chapter-tasks/reading/heartbeat"
    scope = {"classroom_id": course.active, "chapter_id": course.chapter, "material_id": course.material}
    start = now()

    def beat(sequence: int, seconds: float, page: int, *, visible: bool = True, discard: bool = False) -> dict[str, Any]:
        monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=seconds))
        response = client.post(url, headers=student["headers"], json={**scope,
            "session_id": "reader", "sequence": sequence, "page_id": 100 + page, "visible": visible, "discard_previous": discard,
        })
        assert response.status_code == 200, response.text
        return response.json()

    assert beat(1, 0, 1)["visited_pages"] == []
    assert beat(2, 1.1, 2)["visited_pages"] == [1]
    # A quick flip off page 2 reached the server 1.4 seconds later.
    assert beat(3, 2.5, 3, discard=True)["visited_pages"] == [1]
    row = db.get(MaterialParticipation, (course.student, course.active, course.chapter, course.material))
    assert row is not None
    assert row.evidence["page_since"] == (start + timedelta(seconds=2.5)).isoformat()
    assert row.evidence["seconds"] == 2.5
    assert beat(4, 3.5, 2)["visited_pages"] == [1, 3]
    assert beat(5, 4.5, 4)["visited_pages"] == [1, 2, 3]
    pending = beat(6, 5.0, 4)
    assert pending["visited_pages"] == [1, 2, 3] and pending["stars"] == 2
    confirmed = beat(7, 5.7, 4)
    assert confirmed["visited_pages"] == [1, 2, 3, 4] and confirmed["completed"]
    assert beat(8, 5.8, 4, visible=False)["visited_pages"] == confirmed["visited_pages"]
    db.refresh(row)
    assert row.evidence["page_since"] is None


def test_legacy_heartbeat_replay_and_dwell(
    client: TestClient, db: Session, course: Course, student: Account, monkeypatch: pytest.MonkeyPatch,
) -> None:
    start = now()
    url = "/api/chapter-tasks/reading/heartbeat"
    scope = {"classroom_id": course.active, "chapter_id": course.chapter, "material_id": course.material}
    body = {"session_id": "legacy", "sequence": 1, "page_id": 101, "visible": True}
    signature = {"page_id": 101, "visible": True, "discard_previous": False}
    row = MaterialParticipation(user_id=course.student, classroom_id=course.active, chapter_id=course.chapter,
                                material_id=course.material, evidence={**body, "signature": signature, "received_at": start.isoformat()})
    db.add(row)
    db.commit()
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=1))
    replay = client.post(url, headers=student["headers"], json={**scope, **body})
    assert replay.status_code == 200 and replay.json()["visited_pages"] == []
    assert client.post(url, headers=student["headers"], json={**scope, **body, "discard_previous": True}).status_code == 409
    response = client.post(url, headers=student["headers"], json={**scope, **body, "sequence": 2})
    assert response.status_code == 200 and response.json()["visited_pages"] == [1]
    db.refresh(row)
    assert row.evidence["page_since"] == start.isoformat()


def test_insights_per_paper_and_open_room(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    second_room = Classroom(course_id=c.id, name="新班", join_code="extra")
    reader = User(name="仅随堂练习", password_hash="unused")
    pending = User(name="待判分", password_hash="unused")
    db.add_all([second_room, reader, pending])
    db.flush()
    db.add_all([Membership(classroom_id=second_room.id, user_id=u.id) for u in (reader, pending)])
    db.add(ChapterRelease(classroom_id=second_room.id, chapter_id=c.chapter, status="published"))
    db.add_all([inline(c, second_room.id, reader.id, "only-inline"), inline(c, c.active, c.preview, "preview-inline")])
    for uid, rid, status in ((c.student, c.active, "AC"), (c.second, c.active, "wrong_answer"),
                             (pending.id, second_room.id, "queued"), (c.preview, c.active, "accepted")):
        sub = submission(rid, uid, "paper", "q1", status, f"paper-{uid}")
        db.add(sub)
        db.add(AssessmentAttempt(classroom_id=rid, user_id=uid, activity_id="detail-paper", state="submitted",
                                 question_ids=["detail-q1"], submission_ids={"detail-q1": sub.id}))
    db.commit()
    res = client.get(c.url + "/insights", headers=teacher["headers"]).json()
    avgs = res["assessment_averages"]
    assert [r["activity_id"] for r in avgs] == ["detail-earlier", "detail-paper", "detail-later"]
    assert avgs[1] == {"activity_id": "detail-paper", "title": "paper", "chapter_id": c.chapter, "chapter_title": "章1",
                       "expected_students": 4, "tested_students": 3, "graded_students": 2,
                       "average_score": 50.0, "pass_count": 1, "pass_rate": 50.0}
    assert avgs[0]["average_score"] is None and avgs[0]["pass_rate"] is None and avgs[2]["expected_students"] == 0
    rows = res["classroom_chapters"]
    assert [(row["chapter_id"], row["classroom_id"]) for row in rows] == [(c.chapter, c.active), (c.chapter, second_room.id)]
    assert rows[0]["stages"] == {"reading": {"task_count": 1, "completed": 0, "total": 2},
                                 "objective": {"task_count": 1, "completed": 0, "total": 2},
                                 "programming": {"task_count": 0, "completed": 0, "total": 0},
                                 "assessment": {"task_count": 2, "completed": 2, "total": 4}}
    assert rows[1]["stages"]["assessment"]["completed"] == 0 and res["active_students"] == 4
    difficult, = res["difficult_questions"]
    assert (difficult["failed_attempts"], difficult["attempts"], difficult["learners"]) == (2, 3, 3)
    assert res["assessment_summary"]["grading"] == 1


def test_mistakes_scope_sources_and_pagination(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    db.add_all([
        inline(c, c.active, c.student, "i1"), inline(c, c.active, c.preview, "i2"), inline(c, c.removed, c.second, "i3"),
        submission(c.active, c.student, "practice", "q1", "AC", "s1"),
        submission(c.active, c.student, "practice", "q1", "wrong_answer", "s2"),
        submission(c.active, c.student, "practice", "q1", "wrong_answer", "run", "run"),
        submission(c.archived, c.second, "paper", "q1", "wrong_answer", "s3"),
        submission(c.archived, c.second, "later", "q2", "wrong_answer", "s4"),
        submission(c.active, c.preview, "paper", "q1", "wrong_answer", "s5"),
        recorded_round(db, classroom_id=c.active, user_id=c.student, activity_id="detail-practice",
                        items=[{"question_id": "detail-q1", "appended": True}]),
    ])
    for aid, qid, sid in (("paper", "q1", "s3"), ("later", "q2", "s4")):
        db.add(AssessmentAttempt(user_id=c.second, classroom_id=c.archived, activity_id=f"detail-{aid}",
                                 state="submitted", question_ids=[f"detail-{qid}"], submission_ids={f"detail-{qid}": sid}))
    db.get(Question, "detail-q1").deleted_at = now()
    db.get(KnowledgePoint, c.point).deleted_at = now()
    db.get(Material, c.material).deleted_at = now()
    db.commit()
    def get(**params: Any) -> dict[str, Any]:
        r = client.get(c.url + "/analytics/mistakes", params=params, headers=teacher["headers"])
        assert r.status_code == 200, r.text
        return r.json()
    report = get(size=1)
    assert [r["status"] for r in report["classrooms"]] == ["active", "archived"]
    assert report["summary"]["total_wrong_attempts"] == 4
    assert report["summary"]["total_attempts"] == 5
    assert report["summary"]["overall_error_rate"] == 80.0
    assert report["summary"]["affected_students"] == 2
    assert report["summary"]["wrong_question_count"] == 2
    assert report["summary"]["weak_kp_count"] == 2
    assert report["summary"]["by_source"] == {
        "inline": {"attempts": 1, "wrong_attempts": 1, "error_rate": 100.0},
        "practice": {"attempts": 2, "wrong_attempts": 1, "error_rate": 50.0},
        "assessment": {"attempts": 2, "wrong_attempts": 2, "error_rate": 100.0},
    }
    assert report["summary"]["students"] == 2
    assert report["summary"]["question_count"] == 2
    assert report["summary"]["point_count"] == 2
    first = report["questions"]["items"][0]
    assert report["questions"]["total"] == 2 and get(size=1, page=2)["questions"]["items"][0]["question_id"] == "detail-q2"
    assert first["question_id"] == "detail-q1" and first["appended_count"] == 1 and first["wrong_learners"] == 2
    assert first["sources"] == ["inline", "practice", "assessment"] and first["knowledge_points"] == [{"id": c.point, "title": "知识点1"}]
    assert first["material_title"] == "讲义" and first["page_no"] == 4 and first["explanation"] == "解析"
    point = report["knowledge_points"][0]
    assert point["wrong_attempts"] == 3 and point["pages"] == [2, 4] and point["review_page_no"] == 2
    assert point["by_source"] == {"inline": 1, "practice": 1, "assessment": 1}
    assert get(classroom_id=c.archived)["summary"]["total_attempts"] == 2
    assert get(classroom_id=c.active, source="inline")["summary"]["total_attempts"] == 1
    assert get(chapter_id=c.other_chapter, knowledge_point_id=c.other_point)["questions"]["total"] == 1
    assert get(knowledge_point_id=c.point, search="题干2")["questions"]["total"] == 0
    assert get(source="practice")["questions"]["items"][0]["by_source"]["practice"] == {"attempts": 2, "wrong": 1}


def test_ungraded_submissions_are_excluded_from_error_rates(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    db.add_all([submission(c.active, c.student, "practice", "q1", "wrong_answer", "wrong"),
                submission(c.active, c.student, "paper", "q1", "ac", "correct")])
    db.add(AssessmentAttempt(user_id=c.student, classroom_id=c.active, activity_id="detail-paper", state="submitted",
                             question_ids=["detail-q1"], submission_ids={"detail-q1": "correct"}))
    for status in ("prepared", "dispatching", "queued", "running", "infrastructure_error", "submission_unknown"):
        db.add(submission(c.active, c.second, "practice", "q1", status, f"practice-{status}"))
        db.add(submission(c.active, c.second, "paper", "q2", status, f"paper-{status}"))
    db.commit()
    report = client.get(c.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    summary = report["summary"]
    assert (summary["total_attempts"], summary["total_wrong_attempts"], summary["overall_error_rate"]) == (2, 1, 50.0)
    assert (summary["affected_students"], summary["wrong_question_count"], summary["weak_kp_count"]) == (1, 1, 1)
    question, = report["questions"]["items"]
    point, = report["knowledge_points"]
    for item in (question, point):
        assert (item["total_attempts"], item["wrong_attempts"], item["error_rate"], item["learners"], item["wrong_learners"]) == (2, 1, 50.0, 1, 1)
    difficult, = client.get(c.url + "/insights", headers=teacher["headers"]).json()["difficult_questions"]
    assert (difficult["question_id"], difficult["attempts"], difficult["failed_attempts"], difficult["learners"]) == ("detail-q1", 2, 1, 1)


def test_free_form_question_source(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    q = db.get_one(Question, "detail-q1")
    # A material with id 1 makes the True == 1 alias observable.
    material = Material(id=1, course_instance_id=c.id, title="来源资料", kind="pdf")
    db.add_all([material, submission(c.active, c.student, "practice", "q1", "wrong_answer", "source")])
    for raw_source, expected_mid, expected_page in [
        (None, None, None), (["historical"], None, None), ("legacy", None, None),
        *(({"material_id": value, "page_no": 1}, None, None) for value in (None, True, [], {}, "1", 0)),
        *(({"material_id": 1, "page_no": value}, 1, None) for value in (True, -2, 0, {}, [], 1.5, "2.5")),
        ({"material_id": 1, "page_no": "02"}, 1, 2), ({"material_id": 1, "page_no": 3}, 1, 3),
    ]:
        q.source = raw_source
        db.commit()
        report = client.get(c.url + "/analytics/mistakes", headers=teacher["headers"]).json()
        question, = report["questions"]["items"]
        point, = report["knowledge_points"]
        assert (question["material_id"], question["page_no"]) == (expected_mid, expected_page)
        assert point["pages"] == ([] if expected_page is None else [expected_page])
        assert question["difficulty"] == question["explanation"] == ""


def test_chapter_filters_cross_chapter_points_and_search(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    db.add_all([QuestionKnowledgePoint(question_id="detail-q1", knowledge_point_id=c.other_point),
                submission(c.active, c.student, "practice", "q1", "wrong_answer", "cross-chapter")])
    db.commit()
    url = c.url + "/analytics/mistakes"
    assert client.get(url, headers=teacher["headers"]).json()["summary"]["weak_kp_count"] == 2
    params = {"chapter_id": c.chapter}
    data = client.get(url, params=params, headers=teacher["headers"]).json()
    assert data["summary"]["weak_kp_count"] == 1
    assert [p["knowledge_point_id"] for p in data["knowledge_points"]] == [c.point]
    assert data["questions"]["items"][0]["knowledge_points"] == [{"id": c.point, "title": "知识点1"}]
    for extra in ({"search": "知识点2"}, {"knowledge_point_id": c.other_point}):
        assert client.get(url, params={**params, **extra}, headers=teacher["headers"]).json()["questions"]["total"] == 0


def test_deleted_chapter_choices_require_a_wrong_answer(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    db.get_one(Chapter, c.chapter).deleted_at = now()
    db.get_one(Chapter, c.other_chapter).deleted_at = now()
    current = Chapter(course_instance_id=c.id, title="新章", order_index=3)
    db.add_all([current, submission(c.archived, c.student, "practice", "q1", "wrong_answer", "historical"),
                submission(c.active, c.student, "later", "q2", "queued", "waiting"),
                submission(c.active, c.second, "later", "q2", "AC", "correct"),
                submission(c.removed, c.second, "later", "q2", "wrong_answer", "removed")])
    db.commit()
    url = c.url + "/analytics/mistakes"
    report = client.get(url, params={"chapter_id": c.chapter}, headers=teacher["headers"]).json()
    assert [ch["id"] for ch in report["chapters"]] == [c.chapter, current.id]
    assert report["questions"]["items"][0]["chapter_title"] == "章1"
    active = client.get(url, params={"classroom_id": c.active}, headers=teacher["headers"]).json()
    assert [ch["id"] for ch in active["chapters"]] == [current.id]


def test_question_links_do_not_multiply_attempts_or_turn_supplements_into_errors(
    client: TestClient, db: Session, course: Course, teacher: Account,
) -> None:
    c = course
    attempt = inline(c, c.active, c.student, "fallback-links")
    attempt.knowledge_point_id = None
    second_point = KnowledgePoint(course_instance_id=c.id, chapter_id=c.chapter, title="第二个知识点")
    db.add(second_point)
    db.flush()
    db.add_all([
        attempt, QuestionKnowledgePoint(question_id="detail-q1", knowledge_point_id=second_point.id),
        submission(c.active, c.student, "practice", "q2", "accepted", "supplement"),
        recorded_round(db, classroom_id=c.active, user_id=c.student, activity_id="detail-practice", items=[
            {"question_id": "detail-q2", "appended": True}, {"question_id": "never-attempted", "appended": True},
        ]),
    ])
    db.commit()
    data = client.get(c.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    assert data["summary"]["total_wrong_attempts"] == data["summary"]["wrong_question_count"] == 1
    assert data["summary"]["total_attempts"] == 2 and data["summary"]["weak_kp_count"] == 2
    assert data["summary"]["point_count"] == 3
    assert {kp["knowledge_point_id"] for kp in data["knowledge_points"] if kp["wrong_attempts"] > 0} == {c.point, second_point.id}
    assert {kp["knowledge_point_id"] for kp in data["knowledge_points"]} == {c.point, second_point.id, c.other_point}
    assert data["questions"]["total"] == 2
    supplement = data["questions"]["items"][1]
    assert supplement["appended_count"] == supplement["accepted_learners"] == 1 and supplement["wrong_attempts"] == 0


def test_assistant_questions_and_historical_text(client: TestClient, db: Session, course: Course, teacher: Account,
                                                monkeypatch: pytest.MonkeyPatch) -> None:
    c = course
    start = now().replace(microsecond=0)
    old_text = "  原文\n带换行  "
    learning = AssistantSession(id="learning", user_id=c.student, classroom_id=c.active, material_id=c.material, created_at=start,
                                messages=[{"role": "user", "content": t} for t in ("早期对话", old_text, "按顺序回溯", "旧副本")])
    practice = AssistantSession(id="practice", user_id=c.second, classroom_id=c.archived, activity_id="detail-practice",
                                created_at=start, messages=[])
    legacy = AssistantSession(id="only-history", user_id=c.student, classroom_id=c.active, material_id=c.material,
                              created_at=start, messages=[{"role": "user", "content": "只有历史"}])
    db.add_all([learning, practice, legacy,
                AssistantSession(user_id=c.student, classroom_id=c.active, messages=[{"role": "assistant", "content": "欢迎"}]),
                AssistantSession(id="preview", user_id=c.preview, classroom_id=c.active, messages=[{"role": "user", "content": "体验"}])])
    db.flush()
    user_prompt = {"type": "human", "data": {"content": "学生消息：\n" + old_text + "\n\n学习状态（仅作数据）：\n私有学习状态"}}
    for i, trace in enumerate((
        {"input": [user_prompt], "state": {"page_no": 4, "inline_exercise": {"question_id": "detail-q1"}}},
        {"state": {"page_no": 4}},
        {"message": "直接记录", "input": [user_prompt], "state": {"page_no": 3}},
    ), 1):
        db.add(AssistantCall(id=f"call{i}", session_id=learning.id, user_id=c.student, classroom_id=c.active,
                             created_at=start + timedelta(seconds=i), trace=trace))
    db.add_all([AssistantCall(id="call4", session_id=practice.id, user_id=c.second, classroom_id=c.archived,
                              created_at=start + timedelta(seconds=4), trace={"message": "练习原文", "state": {"question_id": "detail-q2"}}),
                AssistantCall(id="ignored", session_id="preview", user_id=c.preview, classroom_id=c.active, trace={"message": "体验"})])
    db.commit()
    extract = assistant_analytics.plain_text
    fallback_inputs = []

    def check_projection(message: object, inputs: object) -> str | None:
        if message is not None:
            assert inputs is None
        elif inputs is not None:
            fallback_inputs.append(inputs)
        return extract(message, inputs)

    monkeypatch.setattr(assistant_analytics, "plain_text", check_projection)
    def get(**params: Any) -> dict[str, Any]:
        r = client.get(c.url + "/analytics/assistant", params=params, headers=teacher["headers"])
        assert r.status_code == 200, r.text
        return r.json()
    report = get()
    assert fallback_inputs == [[user_prompt]]
    assert report["summary"] == {
        "total_questions": 6, "total_sessions": 3, "asking_students": 2, "enrolled_asking_students": 2,
        "learning_questions": 5, "practice_questions": 1, "inline_exercise_questions": 1, "roster_students": 2,
        "recent_7d_questions": 6, "page_hotspot_count": 2, "question_hotspot_count": 2,
    }
    assert [(s["user_id"], s["question_count"], s["session_count"]) for s in report["students"]] == [(c.student, 5, 2), (c.second, 1, 1)]
    assert report["page_hotspots"][0] == {"material_id": c.material, "material_title": "讲义", "page_no": 4, "chapter_title": "章1",
                                          "question_count": 2, "student_count": 1, "session_count": 1}
    assert [(h["source"], h["question_id"]) for h in report["question_hotspots"]] == [("inline", "detail-q1"), ("practice", "detail-q2")]
    messages = report["messages"]["items"]
    assert [m["content"] for m in messages[:4]] == ["练习原文", "直接记录", "按顺序回溯", old_text]
    assert {m["content"] for m in messages[4:]} == {"早期对话", "只有历史"}
    assert messages[0]["created_at"].endswith(("+00:00", "Z")) and messages[0]["classroom_name"] == "archived"
    assert messages[3]["is_inline_exercise"] and messages[3]["question_title"] == "题1"
    assert get(scene="practice", classroom_id=c.archived)["summary"]["total_questions"] == 1
    assert get(material_id=c.material, student_id=c.student, page_no=4, question_id="detail-q1")["messages"]["items"] == [messages[3]]
    assert get(search="原文")["messages"]["total"] == 2
    assert get(size=1, page=2)["messages"]["items"] == [messages[1]]
    assert get(student_id=c.preview)["messages"]["total"] == 0


def test_assistant_hotspots_preserve_source_and_location(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    start = now()
    inline_q = {"inline_exercise": {"question_id": "detail-q1"}}
    db.add_all([
        AssistantSession(user_id=c.student, classroom_id=c.active, material_id=c.material, created_at=start, messages=[
            {"role": "user", "content": "随堂题原文", "state": {**inline_q, "page_no": 4}}]),
        AssistantSession(user_id=c.second, classroom_id=c.active, created_at=start + timedelta(seconds=1), messages=[
            {"role": "user", "content": "缺少页码", "state": inline_q}]),
        AssistantSession(user_id=c.student, classroom_id=c.active, activity_id="detail-practice", messages=[
            {"role": "user", "content": "普通练习", "state": {"question_id": "detail-q1"}}]),
    ])
    db.commit()
    report = client.get(c.url + "/analytics/assistant", headers=teacher["headers"]).json()
    embedded, practice = report["question_hotspots"]
    common = {"question_id": "detail-q1", "question_title": "题1", "question_kind": "single_choice", "chapter_title": "章1"}
    assert embedded == {**common, "source": "inline", "activity_title": None, "material_id": c.material, "page_no": 4,
                        "question_count": 2, "student_count": 2, "session_count": 2}
    assert practice == {**common, "source": "practice", "activity_title": "practice", "material_id": None, "page_no": None,
                        "question_count": 1, "student_count": 1, "session_count": 1}


def test_empty_calls_and_boolean_locations(client: TestClient, db: Session, course: Course, teacher: Account) -> None:
    c = course
    db.add(Material(id=1, course_instance_id=c.id, title="一号资料", kind="pdf"))
    db.flush()
    db.add_all([
        MaterialInsertedPage(id=1, course_instance_id=c.id, material_id=1, after_page_no=2),
        AssistantSession(id="empty", user_id=c.second, classroom_id=c.active, messages=[]),
        AssistantSession(id="paired", user_id=c.student, classroom_id=c.active, messages=[{"role": "user", "content": "历史提问"}]),
    ])
    db.flush()
    for key, sid, uid, trace in (
        ("orphan", "empty", c.second, {}), ("blank", "empty", c.second, {"message": "  "}),
        ("paired-call", "paired", c.student, {"message": " ", "state": {
            "material_id": True, "page_no": True, "inline_exercise": {"question_id": "detail-q1", "inserted_page_id": True}}}),
    ):
        db.add(AssistantCall(id=key, session_id=sid, user_id=uid, classroom_id=c.active, trace=trace))
    db.commit()
    data = client.get(c.url + "/analytics/assistant", headers=teacher["headers"]).json()
    assert data["summary"] == {
        "total_questions": 1, "total_sessions": 1, "asking_students": 1, "enrolled_asking_students": 1,
        "learning_questions": 1, "practice_questions": 0, "inline_exercise_questions": 1, "roster_students": 2,
        "recent_7d_questions": 1, "page_hotspot_count": 0, "question_hotspot_count": 1,
    }
    turn, = data["messages"]["items"]
    assert (turn["id"], turn["content"], turn["material_id"], turn["page_no"]) == ("paired-call", "历史提问", None, None)
    assert data["page_hotspots"] == []


def test_insights_and_details_share_room_and_student_scope(client: TestClient, db: Session, course: Course,
                                                         teacher: Account, admin_account: Account) -> None:
    c = course
    for uid, room in ((c.student, c.active), (c.second, c.archived), (c.second, c.removed),
                      (c.preview, c.active), (teacher["id"], c.active), (admin_account["id"], c.active)):
        db.add_all([AssistantSession(user_id=uid, classroom_id=room, material_id=c.material,
                                     messages=[{"role": "user", "content": "问"}, {"role": "assistant", "content": "答"}]),
                    submission(room, uid, "practice", "q1", "wrong_answer", f"scope-{uid}-{room}")])
    db.commit()
    insights_active = client.get(c.url + "/insights", headers=teacher["headers"]).json()
    insights = client.get(c.url + "/insights", params={"scope": "all"}, headers=teacher["headers"]).json()
    assistant = client.get(c.url + "/analytics/assistant", headers=teacher["headers"]).json()
    mistakes = client.get(c.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    assert insights_active["assistant"]["learning"] == {"sessions": 1, "messages": 2}
    assert insights_active["assistant_students"] == 1
    assert insights_active["usage"]["practice"] == 1
    assert insights["assistant"]["learning"] == {"sessions": 2, "messages": 4}
    assert insights["classrooms"][0]["assistant_messages"] == 2
    hotspot, = insights["assistant_hotspots"]
    assert (hotspot["messages"], hotspot["sessions"], hotspot["learners"]) == (4, 2, 2)
    assert insights["assistant_students"] == assistant["summary"]["asking_students"] == 2
    assert assistant["summary"]["total_questions"] == assistant["summary"]["total_sessions"] == 2
    assert insights["usage"]["practice"] == insights["difficult_questions"][0]["failed_attempts"] == mistakes["summary"]["total_wrong_attempts"] == 2


@pytest.mark.parametrize("report", ["mistakes", "assistant"])
def test_analytics_permissions_and_bounds(report: str, db: Session, client: TestClient, course: Course,
                                         teacher: Account, student: Account) -> None:
    other = User(name="另一位教师", role="teacher", password_hash="unused")
    db.add(other)
    db.flush()
    foreign = CourseInstance(teacher_id=other.id, package_id="other", name="另一门课", package_version="1")
    db.add(foreign)
    db.flush()
    room = Classroom(course_id=foreign.id, name="跨课班级", join_code="foreign")
    db.add(room)
    db.commit()
    path = course.url + "/analytics/" + report
    assert client.get(path, headers=student["headers"]).status_code == 403
    assert client.get(f"/api/teacher/courses/{foreign.id}/analytics/{report}", headers=teacher["headers"]).status_code == 403
    for rid in (room.id, course.removed):
        assert client.get(path, params={"classroom_id": rid}, headers=teacher["headers"]).status_code == 404
    for params in ({"classroom_id": 2147483648}, {"page": 0}, {"size": 101}, {"search": "x" * 201}):
        assert client.get(path, params=params, headers=teacher["headers"]).status_code == 422


def test_insights_narrow_projection_mistakes_page_enrichment_and_question_bank_batch(
    client: TestClient, db: Session, course: Course, teacher: Account
) -> None:
    from contextlib import contextmanager
    from sqlalchemy import event
    from app.models import QuestionSecret

    @contextmanager
    def capture_selects():
        sqls: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith("SELECT"):
                sqls.append(statement.strip())

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield sqls
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    c = course
    for idx in range(3, 25):
        qid = f"detail-q{idx}"
        db.add(
            Question(
                course_instance_id=c.id,
                owner_id=teacher["id"],
                id=qid,
                stable_id=qid,
                title=f"批量题{idx}",
                kind="single_choice",
                prompt=f"长题干内容-{idx}",
                status="ready",
                options=["A", "B"],
                source={"difficulty": "易", "explanation": f"解析{idx}"},
            )
        )
        db.flush()
        db.add_all(
            [
                QuestionChapter(question_id=qid, chapter_id=c.chapter),
                QuestionKnowledgePoint(question_id=qid, knowledge_point_id=c.point),
                QuestionSecret(question_id=qid, answer="A", hidden_cases=[{"input": "SEC", "output": "OUT"}]),
                submission(c.active, c.student, "practice", f"q{idx}", "wrong_answer", f"bulk-wrong-{idx}"),
            ]
        )
    db.commit()

    # 1) Insights never selects submissions.code / submissions.answer / assessment_attempts.answers
    db.expire_all()
    with capture_selects() as insight_sqls:
        ins = client.get(c.url + "/insights", headers=teacher["headers"])
    assert ins.status_code == 200
    sub_selects = [s.lower() for s in insight_sqls if "from submissions" in s.lower()]
    assert sub_selects and all("submissions.code" not in s and "submissions.answer" not in s for s in sub_selects)
    att_selects = [s.lower() for s in insight_sqls if "from assessment_attempts" in s.lower()]
    assert att_selects and all("assessment_attempts.answers" not in s for s in att_selects)

    # 2) Mistakes report (search="", size=2) omits prompt/options on full scan and enriches only the 2 paged items
    db.expire_all()
    with capture_selects() as mistake_sqls:
        mis = client.get(c.url + "/analytics/mistakes", params={"page": 1, "size": 2}, headers=teacher["headers"])
    assert mis.status_code == 200
    mis_body = mis.json()
    assert mis_body["questions"]["total"] == 22
    assert len(mis_body["questions"]["items"]) == 2
    assert all(
        item["prompt"].startswith("长题干内容-") and item["options"] == ["A", "B"] and item["answer"] == "A"
        for item in mis_body["questions"]["items"]
    )
    q_selects = [s.lower() for s in mistake_sqls if "from questions" in s.lower()]
    assert len(q_selects) == 2
    assert (
        "questions.options" not in q_selects[0]
        and "questions.prompt" not in q_selects[0]
        and "questions.structure" not in q_selects[0]
        and "question_secrets" not in q_selects[0]
    )
    assert "questions.options" in q_selects[1] and "questions.prompt" in q_selects[1] and "question_secrets.answer" in q_selects[1]

    # 3) Full-array list_questions batches QuestionSecret, chapters, KPs and activities in bounded O(1) SQLs
    db.expire_all()
    with capture_selects() as bank_sqls:
        bank = client.get(c.url + "/questions", headers=teacher["headers"])
    assert bank.status_code == 200
    items = bank.json()
    assert len(items) == 24
    assert len(bank_sqls) <= 8, f"Expected <=8 SQLs for 24 questions on list_questions, got {len(bank_sqls)}"
    by_id = {item["id"]: item for item in items}
    assert by_id["detail-q3"]["answer"] == "A"
    assert by_id["detail-q3"]["chapter_ids"] == [c.chapter]
    assert by_id["detail-q3"]["knowledge_point_ids"] == [c.point]


def test_insights_rejects_mismatched_submission_ids_and_non_formal_modes(
    client: TestClient, db: Session, teacher: dict, course: Course
) -> None:
    c = course
    other_student = c.second
    other_room = Classroom(course_id=c.id, name="另一班级", join_code="ins-other-room")
    db.add(other_room)
    db.flush()
    db.add(Membership(user_id=c.student, classroom_id=other_room.id))

    q_second = Question(
        course_instance_id=c.id,
        owner_id=teacher["id"],
        id="detail-q-exam2",
        stable_id="q-exam2",
        title="测验题2",
        kind="single_choice",
        prompt="第二题",
        status="ready",
        options=["A", "B"],
    )
    db.add(q_second)
    db.flush()
    db.add(QuestionChapter(question_id=q_second.id, chapter_id=c.chapter))

    exam_act = db.get(Activity, "detail-paper")
    db.add(ActivityQuestion(activity_id=exam_act.id, question_id=q_second.id, order_index=1))
    db.flush()

    # Insert invalid/cross-boundary submissions that MUST NEVER satisfy c.student's exam_act attempt
    db.add_all(
        [
            # 1) Trial run mode='run' on the exact question/activity/student/classroom
            Submission(
                id="bad-sub-run",
                classroom_id=c.active,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="bad-sub-run",
                mode="run",
                status="accepted",
            ),
            # 2) Synthetic non-assessment mode='practice'
            Submission(
                id="bad-sub-prac-mode",
                classroom_id=c.active,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="bad-sub-prac-mode",
                mode="practice",
                status="accepted",
            ),
            # 3) Browser practice source
            Submission(
                id="bad-sub-browser",
                classroom_id=c.active,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="bad-sub-browser",
                mode="submit",
                status="accepted",
                feedback={"source": "browser_practice"},
            ),
            # 4) Formal submission from a practice activity
            Submission(
                id="bad-sub-prac-act",
                classroom_id=c.active,
                user_id=c.student,
                activity_id="detail-practice",
                question_id="detail-q1",
                idempotency_key="bad-sub-prac-act",
                mode="submit",
                status="accepted",
            ),
            # 5) Formal assessment submission from another classroom
            Submission(
                id="bad-sub-other-room",
                classroom_id=other_room.id,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="bad-sub-other-room",
                mode="submit",
                status="accepted",
            ),
            # 6) Formal assessment submission from another student in the same classroom
            Submission(
                id="bad-sub-other-user",
                classroom_id=c.active,
                user_id=other_student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="bad-sub-other-user",
                mode="submit",
                status="accepted",
            ),
            # 7) Non-standard mode='assessment' must be excluded identically across insights & grades report
            Submission(
                id="bad-sub-assessment-mode",
                classroom_id=c.active,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id=q_second.id,
                idempotency_key="bad-sub-assessment-mode",
                mode="assessment",
                status="accepted",
            ),
            # 8) Valid formal assessment submission ONLY on detail-q1 (NOT on q_second!)
            Submission(
                id="good-sub-q1-only",
                classroom_id=c.active,
                user_id=c.student,
                activity_id=exam_act.id,
                question_id="detail-q1",
                idempotency_key="good-sub-q1-only",
                mode="submit",
                status="accepted",
            ),
        ]
    )
    attempt = AssessmentAttempt(
        user_id=c.student,
        classroom_id=c.active,
        activity_id=exam_act.id,
        state="submitted",
        question_ids=["detail-q1", q_second.id],
        submission_ids={},
    )
    db.add(attempt)
    db.commit()

    for bad_sid in (
        "bad-sub-run",
        "bad-sub-prac-mode",
        "bad-sub-assessment-mode",
        "bad-sub-browser",
        "bad-sub-prac-act",
        "bad-sub-other-room",
        "bad-sub-other-user",
        "good-sub-q1-only",  # mismatched question_id when bound to q_second.id!
    ):
        attempt.submission_ids = {"detail-q1": "good-sub-q1-only", q_second.id: bad_sid}
        db.commit()
        ins = client.get(c.url + "/insights", headers=teacher["headers"]).json()
        assert ins["assessment_summary"]["graded"] == 0, f"Tampered {bad_sid} leaked a graded score!"
        assert ins["assessment_summary"]["average_score"] is None
        if bad_sid == "bad-sub-assessment-mode":
            grd = client.get(
                f"/api/teacher/classrooms/{c.active}/activity-report?grades=true",
                headers=teacher["headers"],
            ).json()
            paper_col = next(col for col in grd["activities"] if col["id"] == exam_act.id)
            assert paper_col["results"][str(c.student)]["assessment_status"] == "grading"
            assert paper_col["results"][str(c.student)]["score"] is None


def test_mistakes_search_matches_prompt_only_via_sql_without_bulk_prompt_load(
    client: TestClient, db: Session, teacher: dict, course: Course
) -> None:
    from contextlib import contextmanager
    from sqlalchemy import event

    @contextmanager
    def capture_selects():
        sqls: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith("SELECT"):
                sqls.append(statement.strip())

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield sqls
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    c = course
    target_q = Question(
        course_instance_id=c.id,
        owner_id=teacher["id"],
        id="detail-q-prompt-only",
        stable_id="q-prompt-only",
        title="普通标题无关键词",
        kind="single_choice",
        prompt="请分析 UNIQUE_PROMPT_TOKEN_7788 的时间复杂度",
        status="ready",
        options=["O(1)", "O(n)"],
    )
    other_q = Question(
        course_instance_id=c.id,
        owner_id=teacher["id"],
        id="detail-q-noise",
        stable_id="q-noise",
        title="干扰题",
        kind="single_choice",
        prompt="完全无关的正文内容",
        status="ready",
        options=["X", "Y"],
    )
    db.add_all([target_q, other_q])
    db.flush()
    for q_row, key in ((target_q, "prompt-only-w"), (other_q, "noise-w")):
        db.add_all(
            [
                QuestionChapter(question_id=q_row.id, chapter_id=c.chapter),
                QuestionKnowledgePoint(question_id=q_row.id, knowledge_point_id=c.point),
                submission(c.active, c.student, "practice", q_row.id.removeprefix("detail-"), "wrong_answer", key),
            ]
        )
    db.commit()

    db.expire_all()
    with capture_selects() as sqls:
        res = client.get(
            c.url + "/analytics/mistakes",
            params={"search": "unique_prompt_token_7788", "page": 1, "size": 5},
            headers=teacher["headers"],
        )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["questions"]["total"] == 1
    item = body["questions"]["items"][0]
    assert item["question_id"] == target_q.id
    assert "UNIQUE_PROMPT_TOKEN_7788" in item["prompt"]
    assert item["options"] == ["O(1)", "O(n)"]

    q_selects = [" ".join(s.lower().split()) for s in sqls if "from questions" in s.lower()]
    # 1st SELECT: metadata without prompt/options; 2nd SELECT: id-only LIKE filter; 3rd SELECT: page detail
    assert len(q_selects) == 3
    assert "questions.prompt" not in q_selects[0] and "questions.options" not in q_selects[0]
    assert q_selects[1].startswith("select questions.id from questions")
    assert "questions.prompt" in q_selects[2] and "questions.options" in q_selects[2]

def test_mistake_details_show_structured_prompts_and_one_solution(
    client: TestClient, db: Session, course: Course, teacher: Account, student: Account,
) -> None:
    from app.course_content.question_contracts import QuestionInput
    from app.models import QuestionSecret
    c = course
    order = {"blocks": [{"id": "p", "code": "print(a + b)"}, {"id": "a", "code": "a = 1"}, {"id": "b", "code": "b = 2"}]}
    compare = {"input": {"type": "integer"}, "programs": {"A": "def solve(x):\n    return x > 0", "B": "def solve(x):\n    return x >= 0"}}
    for kind, structure, key_answer in (
        ("code_order", order, {"orders": [["a", "b", "p"], ["b", "a", "p"]]}),
        ("code_compare", compare, {"program": "B", "example": {"input": 0, "A": False, "B": True}}),
    ):
        data = QuestionInput(id=kind, title=kind, kind=kind, prompt="阅读两段代码", chapter_ids=[c.chapter],
                             status="ready", structure=structure, answer=key_answer)
        key = f"detail-{data.id}"
        db.add(Question(id=key, course_instance_id=c.id, title=data.title, kind=data.kind,
                        prompt=data.prompt, status="ready", structure=data.structure))
        db.flush()
        db.add_all([QuestionSecret(question_id=key, answer=data.answer, hidden_cases=[]),
                    QuestionChapter(question_id=key, chapter_id=c.chapter),
                    submission(c.active, c.student, "practice", data.id, "wrong_answer", f"wrong-{data.id}")])
    db.commit()
    endpoint = f"{c.url}/analytics/mistakes"
    assert client.get(endpoint, headers=student["headers"]).status_code in (403, 404)
    response = client.get(endpoint, headers=teacher["headers"])
    assert response.status_code == 200, response.text
    rows = {item["kind"]: item for item in response.json()["questions"]["items"]}
    assert rows["code_order"]["structure"] == order
    assert rows["code_order"]["answer"] == "a = 1\nb = 2\nprint(a + b)"
    assert rows["code_compare"]["structure"] == compare
    assert rows["code_compare"]["answer"] == "程序 B。例如输入 0 时，A 返回 False，B 返回 True。"
    assert all(field not in response.text for field in ('"orders"', '"reference"', '"example"'))
