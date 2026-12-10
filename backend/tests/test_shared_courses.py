"""Course authoring, parallel-class isolation and automatic upgrades."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import os
from threading import Barrier

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.auth import issue
from app.classrooms.contracts import JoinInput
from app.classrooms.service import join_classroom
from app.models import (Activity, MaterialParticipation, AssessmentAttempt, Classroom, CourseInstance, Membership,
                        Submission, User)
from migration_helpers import migrate


def test_two_classes_share_content_and_keep_evidence(client, db, teacher, classroom, student, admin_account, monkeypatch):
    headers = teacher["headers"]
    base = f"/api/teacher/courses/{classroom['course_id']}"
    afternoon = classroom["id"]
    evening = client.post(base + "/classrooms", headers=headers, json={"name": "晚班"}).json()
    assert evening["id"] != evening["course_id"]
    add = [User(student_id=str(80000000 + i), name=f"学生{i}", role="student", password_hash="unused") for i in range(199)]
    db.add_all(add)
    db.flush()
    db.add_all([Membership(user_id=s.id, classroom_id=afternoon if i < 99 else evening["id"]) for i, s in enumerate(add)])
    db.commit()
    late = {"Authorization": "Bearer " + issue(db, add[-1])["access_token"]}
    assert client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": evening["join_code"]}).status_code == 409
    assert client.post(f"/api/teacher/classrooms/{evening['id']}/students", headers=headers,
                       json={"students": [{"name": "学生", "student_id": student["student_id"]}]}).status_code == 422
    before = db.get(CourseInstance, evening["course_id"]).revision
    clock = datetime(2026, 11, 24, 14, tzinfo=timezone(timedelta(hours=8)))
    class TestClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.astimezone(tz)
    monkeypatch.setattr("app.course_content.access.datetime", TestClock)
    for cid, date in ((afternoon, clock), (evening["id"], clock + timedelta(hours=5))):
        assert client.put(f"/api/teacher/classrooms/{cid}/releases/179", headers=headers,
                          json={"status": "published", "opens_at": date.isoformat()}).status_code == 200
    assert db.get(CourseInstance, evening["course_id"]).revision == before
    assert client.get(f"/api/materials/186?classroom_id={afternoon}", headers=student["headers"]).status_code == 200
    assert client.get(f"/api/materials/186?classroom_id={evening['id']}", headers=late).status_code == 403
    db.add(MaterialParticipation(user_id=student["id"], classroom_id=afternoon, chapter_id=179, material_id=186, evidence={"pages": [1]}))
    paper = Activity(id="shared-exam", stable_id="exam", course_instance_id=evening["course_id"], chapter_id=179,
                     kind="assessment", title="测验", content={})
    db.add(paper)
    db.flush()
    from app.models import Question
    from app.content_relations import activity_questions, set_activity_questions
    practice = db.get(Activity, "ch1-practice")
    question = activity_questions(db, practice)[0]
    question.owner_id = teacher["id"]
    set_activity_questions(db, paper.id, [question.id])
    sub = Submission(user_id=student["id"], classroom_id=afternoon, activity_id=paper.id, question_id=question.id,
                     mode="submit", status="wrong_answer", idempotency_key="grade", feedback={})
    db.add(sub)
    db.flush()
    db.add(AssessmentAttempt(user_id=student["id"], classroom_id=afternoon, activity_id=paper.id, state="submitted",
                             question_ids=[question.id], submission_ids={question.id: sub.id}, answers={}))
    from app.integration_models import AssistantSession
    db.add_all([
        AssistantSession(user_id=student["id"], classroom_id=afternoon, material_id=186,
                         messages=[{"role": "user", "content": "问题"}, {"role": "assistant", "content": "回答"}]),
        AssistantSession(user_id=add[-1].id, classroom_id=evening["id"], activity_id=practice.id,
                         messages=[{"role": "user", "content": "一道练习题"}]),
        AssistantSession(user_id=add[0].id, classroom_id=afternoon, messages=[]),
        Submission(user_id=student["id"], classroom_id=afternoon, activity_id=practice.id, question_id=question.id,
                   mode="submit", status="accepted", idempotency_key="practice", feedback={}),
    ])
    db.commit()
    clock += timedelta(hours=5)
    changed = client.put(base + "/questions/" + question.id, headers=headers, json={"title": "两个班共享的新题目"})
    assert changed.status_code == 200, changed.text
    for cid, auth in ((afternoon, student["headers"]), (evening["id"], late)):
        content = client.get(f"/api/activities/{paper.id}?classroom_id={cid}", headers=auth)
        assert content.status_code == 200 and "两个班共享的新题目" in content.text
    graph = client.get(base + "/insights", headers=headers).json()
    assert graph["totals"]["students"] == 200 and graph["totals"]["classrooms"] == 2
    assert graph["usage"]["learning"] == graph["usage"]["assessment"] == 1
    assert graph["totals"]["questions"] == db.scalar(sa.select(sa.func.count(Question.id)).where(Question.course_instance_id == evening["course_id"]))
    assert graph["usage"]["practice"] == 1
    assert graph["assistant"] == {"learning": {"sessions": 1, "messages": 2}, "practice": {"sessions": 1, "messages": 1}}
    for cid in (afternoon, evening["id"]):
        details = client.get(f"/api/teacher/classrooms/{cid}/activity-report", headers=headers).json()
        practice_results = next(a for a in details["activities"] if a["id"] == practice.id)["results"]
        assert (str(student["id"]) in practice_results) == (cid == afternoon)
        data = client.get(f"/api/teacher/classrooms/{cid}/activity-report?grades=true", headers=headers).json()
        assert len(data["students"]) == 100
        results = next(a["results"] for a in data["activities"] if a["id"] == paper.id)
        if cid == afternoon:
            assert results[str(student["id"])]["score"] == 0
        else:
            assert results == {}
    removal = client.delete(f"/api/teacher/classrooms/{afternoon}/members/{student['id']}", headers=headers)
    assert removal.status_code == 200
    assert client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": evening["join_code"]}).status_code == 200
    history = client.get(f"/api/teacher/classrooms/{afternoon}/activity-report?grades=true", headers=headers).json()
    assert next(s for s in history["students"] if s["id"] == student["id"])["enrolled"] is False
    assert next(a for a in history["activities"] if a["id"] == paper.id)["results"][str(student["id"])]["score"] == 0
    # Preview identities and archives cannot inflate the formal roster.
    assert client.post(f"/api/teacher/classrooms/{evening['id']}/town-session", headers=headers).status_code == 200
    assert client.get(base + "/insights", headers=headers).json()["totals"]["students"] == 200
    assert client.post(f"/api/teacher/classrooms/{evening['id']}/archive", headers=headers).status_code == 200
    assert client.get(base + "/insights", headers=headers).json()["totals"]["students"] == 99
    assert client.post(base + "/transfer", headers=admin_account["headers"], json={"teacher_id": admin_account["id"]}).status_code == 200
    assert client.get(base + "/catalog", headers=headers).status_code == 403
    assert client.get(base + "/catalog", headers=student["headers"]).status_code == 403


@pytest.mark.parametrize("engine_kind", ["sqlite", "postgresql"])
def test_competing_enrollment_in_shared_course(tmp_path, engine_kind):
    if engine_kind == "postgresql":
        url = os.environ.get("REBORN_SHARED_COURSE_TEST_URL")
        if not url:
            pytest.skip("Requires a dedicated disposable PostgreSQL database")
    else:
        url = "sqlite:///" + (tmp_path / "shared.sqlite").as_posix()
    migrate(url, "upgrade", "head")
    engine = sa.create_engine(url)
    try:
        with Session(engine) as db:
            teacher = User(student_id="900001", name="t", role="teacher", password_hash="unused")
            student = User(student_id="900002", name="并发学生", role="student", password_hash="unused")
            db.add_all([teacher, student])
            db.flush()
            course = CourseInstance(teacher_id=teacher.id, package_id="shared-race", name="共享课程", package_version="1")
            db.add(course)
            db.flush()
            db.add_all([
                Classroom(name="午班", course_id=course.id, join_code="aaa1"),
                Classroom(name="晚班", course_id=course.id, join_code="aaa4"),
            ])
            db.commit()
            student_id = student.id
        barrier = Barrier(2)

        def join(code):
            from fastapi import HTTPException
            with Session(engine) as db:
                row = db.get(User, student_id)
                barrier.wait(timeout=10)
                try:
                    join_classroom(JoinInput(join_code=code), db, row)
                    return 200
                except HTTPException as exc:
                    return exc.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(join, ["aaa1", "aaa4"])) == [200, 409]
    finally:
        engine.dispose()
