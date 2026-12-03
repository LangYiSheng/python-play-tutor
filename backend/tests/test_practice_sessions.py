"""A learner's assigned queue, corrections, and completion all use the same receipts."""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

from sqlalchemy import select

from app.content_relations import set_question_knowledge_points
from app.models import Activity, KnowledgePoint, PracticeSession, QuestionSecret, User
from conftest import make_question


def create_practice(db, *, count=3, target=1):
    point = KnowledgePoint(title="专用练习知识点", chapter_id=179, content={})
    db.add(point)
    db.flush()
    rules = {"retry_interval": 99, "goals": [{"knowledge_point_id": point.id, "by_kind": {"fill": target}, "total": target}]}
    activity = Activity(id="kc-practice", kind="practice", chapter_id=179, title="练习",
                        content={"practice_rules": rules, "knowledge_point_ids": [point.id], "published": True})
    db.add(activity)
    for index in range(count):
        qid = f"kc-fill-{index}"
        make_question(db, id=qid, title=qid, prompt="填空", kind="fill", chapter_ids=[179])
        set_question_knowledge_points(db, qid, [point.id])
        db.add(QuestionSecret(question_id=qid, answer="对", hidden_cases=[]))
    db.commit()
    return activity


def test_assigned_only_retry_once_and_complete_every_added_question(client, db, student, classroom, teacher):
    activity = create_practice(db)
    cid = classroom["id"]
    path = f"/api/activities/{activity.id}"
    params = {"classroom_id": cid}
    headers = student["headers"]

    def open_activity():
        response = client.get(path, params=params, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def submit(qid, answer, key):
        return client.post("/api/submissions", headers=headers, json={**params, "activity_id": activity.id,
                           "question_id": qid, "answer": answer, "idempotency_key": f"practice-{key}"})

    assert not client.get(path + "/progress", params=params, headers=headers).json()["practice"]["items"]
    assert client.get(path, params=params, headers=teacher["headers"]).json()["questions"] == []
    assert db.scalar(select(PracticeSession)) is None

    first = open_activity()
    assert len(first["questions"]) == 1
    a = first["questions"][0]["id"]
    other = next(f"kc-fill-{i}" for i in range(3) if f"kc-fill-{i}" != a)
    assert submit(other, "对", "foreign").status_code == 404
    assert submit(a, "  ", "empty").status_code == 422
    assert open_activity()["questions"] == first["questions"]

    receipt = submit(a, "错", "wrong-a")
    assert receipt.status_code == 201, receipt.text
    assert submit(a, "错", "wrong-a").json() == receipt.json()
    assert submit(a, "对", "wrong-a").status_code == 409
    after_first = open_activity()
    a_item, b_item = after_first["progress"]["practice"]["items"]
    b = b_item["question_id"]
    assert a_item["status"] == "wrong" and b_item["appended"]
    assert submit(a, "错", "repeat-a").status_code == 201
    assert len(open_activity()["questions"]) == 2
    assert submit(a, "对", "right-a").status_code == 201
    assert not open_activity()["progress"]["completed"]
    assert submit(b, "错", "wrong-b").status_code == 201
    after_repeat = open_activity()["progress"]
    assert len(after_repeat["practice"]["items"]) == 3
    c = after_repeat["practice"]["items"][2]["question_id"]
    assert submit(c, "对", "right-c").status_code == 201
    assert submit(c, "对", "repeat-c").status_code == 409

    partial = open_activity()["progress"]
    assert partial["practice"]["goals"][0]["accepted"] == 2 and not partial["completed"]
    def task():
        chapters = client.get(f"/api/chapter-tasks?classroom_id={cid}", headers=student["headers"]).json()["chapters"]
        return next(t for chapter in chapters for t in chapter["tasks"] if t["id"] == activity.id)

    assert not task()["completed"]
    assert submit(b, "对", "right-b").status_code == 201
    final = open_activity()["progress"]
    assert final["completed"] and set(final["accepted_question_ids"]) == {a, b, c}
    assert task()["completed"]


def test_practice_session_migration_round_trip(tmp_path):
    path = tmp_path / "isolated-practice.db"
    env = {**os.environ, "REBORN_ENV": "development", "REBORN_DATABASE_URL": "sqlite:///" + path.as_posix()}
    backend = Path(__file__).resolve().parents[1]
    for command, target, expected in [("upgrade", "f6512e40a77d", True), ("downgrade", "e51b92fa60c3", False), ("upgrade", "head", True)]:
        result = subprocess.run([sys.executable, "-m", "alembic", command, target], env=env, cwd=backend,
                                capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stderr
        with sqlite3.connect(path) as db:
            exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='practice_sessions'").fetchone()
            assert bool(exists) == expected
            assert db.execute("PRAGMA foreign_key_check").fetchall() == []

def test_concurrent_open_and_retried_submission_share_one_draw(db, student, classroom, tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from sqlalchemy import create_engine, func
    from sqlalchemy.orm import Session

    from app.courses import get_activity
    from app.models import Submission
    from app.practice import SubmissionInput, create_submission

    activity_id = create_practice(db).id
    cid, uid = classroom["id"], student["id"]
    engine = create_engine("sqlite:///" + (tmp_path / "concurrent.db").as_posix())
    source, copy = db.get_bind().raw_connection(), engine.raw_connection()
    try:
        source.driver_connection.backup(copy.driver_connection)
    finally:
        source.close()
        copy.close()
    gate = Barrier(2, timeout=10)

    def concurrently(action):
        with Session(engine) as session:
            user = session.get(User, uid)
            gate.wait()
            return action(session, user)

    def open_for_student(session, user):
        page = get_activity(activity_id, cid, session, user)
        return [q["id"] for q in page["questions"]]

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            queues = list(pool.map(concurrently, [open_for_student, open_for_student]))
            assert len(queues[0]) == 1 and queues[0] == queues[1]
            body = SubmissionInput(classroom_id=cid, activity_id=activity_id, question_id=queues[0][0],
                                   idempotency_key="concurrent-duplicate", answer="错")

            def submit_for_student(session, user):
                return create_submission(body, user, session)["id"]

            receipts = list(pool.map(concurrently, [submit_for_student, submit_for_student]))
            assert receipts[0] == receipts[1]
        with Session(engine) as session:
            assert session.scalar(select(func.count()).select_from(Submission)) == 1
            assert len(session.get(PracticeSession, (uid, cid, activity_id)).items) == 2
    finally:
        engine.dispose()


def test_goal_candidate_pool_pushdown_and_existing_session_readonly_open(client, db, student, classroom):
    from sqlalchemy import event
    from app.content_relations import set_activity_questions
    from app.practice_rules import goal_candidate_pool

    p1 = KnowledgePoint(title="目标知识点A", chapter_id=179, content={})
    p2 = KnowledgePoint(title="无关知识点B", chapter_id=179, content={})
    db.add_all([p1, p2])
    db.flush()
    rules = {
        "goals": [
            {"knowledge_point_id": p1.id, "by_kind": {"fill": 1}, "total": 1},
            {"knowledge_point_id": p2.id, "by_kind": {"fill": 1}, "total": 1},
        ]
    }
    activity = Activity(
        id="kc-pushdown-practice",
        kind="practice",
        chapter_id=179,
        title="单目标补题练习",
        content={"practice_rules": rules, "knowledge_point_ids": [p1.id, p2.id], "published": True},
    )
    exam = Activity(id="kc-pushdown-exam", kind="assessment", chapter_id=179, title="同章测验", content={"published": True})
    db.add_all([activity, exam])
    db.flush()

    for idx in range(3):
        qid = f"push-p1-{idx}"
        make_question(db, id=qid, title=qid, prompt="填空", kind="fill", chapter_ids=[179])
        set_question_knowledge_points(db, qid, [p1.id])
        db.add(QuestionSecret(question_id=qid, answer="ok", hidden_cases=[]))
    for idx in range(2):
        qid = f"push-p2-{idx}"
        make_question(db, id=qid, title=qid, prompt="填空", kind="fill", chapter_ids=[179])
        set_question_knowledge_points(db, qid, [p2.id])
        db.add(QuestionSecret(question_id=qid, answer="ok", hidden_cases=[]))
    set_activity_questions(db, exam, ["push-p1-2"])
    db.commit()

    pool_p1 = goal_candidate_pool(db, activity, p1.id, exclude_question_ids={"push-p1-0"})
    assert pool_p1 == {"push-p1-1": "fill"}

    cid = classroom["id"]
    first_open = client.get(f"/api/activities/{activity.id}", params={"classroom_id": cid}, headers=student["headers"])
    assert first_open.status_code == 200 and len(first_open.json()["questions"]) == 2

    # Subsequent GET when PracticeSession already exists must be lock-free read-only (no UPDATE/INSERT)
    db.expire_all()
    statements: list[str] = []

    def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        statements.append(statement.strip())

    event.listen(db.bind, "before_cursor_execute", listener)
    try:
        second_open = client.get(f"/api/activities/{activity.id}", params={"classroom_id": cid}, headers=student["headers"])
    finally:
        event.remove(db.bind, "before_cursor_execute", listener)
    assert second_open.status_code == 200
    assert second_open.json()["questions"] == first_open.json()["questions"]
    assert all(not s.upper().startswith(("INSERT", "UPDATE", "DELETE")) for s in statements)
    assert all("for update" not in s.lower() for s in statements)
