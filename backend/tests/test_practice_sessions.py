"""A learner's assigned queue, corrections, and completion all use the same receipts."""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

from sqlalchemy import select

from app.content_relations import set_question_knowledge_points
from app.models import Activity, KnowledgePoint, PracticeRound, PracticeRoundItem, QuestionSecret, User
from conftest import make_question


def create_practice(db, *, count=3, target=1):
    point = KnowledgePoint(title="专用练习知识点", chapter_id=179, content={})
    db.add(point)
    db.flush()
    rules = {"goals": [{"knowledge_point_id": point.id, "by_kind": {"fill": target}, "total": target}]}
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

    assert client.get(path, params=params, headers=teacher["headers"]).json()["questions"] == []
    assert db.scalar(select(PracticeRound)) is None
    opened = client.post(path + "/rounds", json={**params, "mode": "standard"}, headers=headers)
    assert opened.status_code == 200, opened.text
    row = opened.json()["round"]
    assert len(row["items"]) == 1
    first = row["items"][0]

    def submit(item, answer, key, **extra):
        return client.post("/api/submissions", headers=headers, json={
            **params, "activity_id": activity.id, "round_id": row["id"], "round_item_id": item["id"],
            "question_id": item["question_id"], "answer": answer, "idempotency_key": f"practice-{key}", **extra})

    foreign = next(f"kc-fill-{i}" for i in range(3) if f"kc-fill-{i}" != first["question_id"])
    assert submit(first, "对", "foreign", question_id=foreign).status_code == 422
    assert submit(first, "  ", "empty").status_code == 422
    receipt = submit(first, "错", "wrong-a")
    assert receipt.status_code == 201, receipt.text
    assert submit(first, "对", "repeat-a").status_code == 409
    extra = receipt.json()["appended_item"]
    assert extra["parent_item_id"] == first["id"]
    result = submit(extra, "错", "wrong-b").json()
    assert result["round_settled"] and "appended_item" not in result and result["stars_earned"] == 0
    finished = client.get(path, params=params, headers=headers).json()["latest_round"]
    assert finished["total_count"] == finished["answered_count"] == 2


def test_practice_session_migration_round_trip(tmp_path):
    path = tmp_path / "isolated-practice.db"
    env = {**os.environ, "REBORN_ENV": "development", "REBORN_DATABASE_URL": "sqlite:///" + path.as_posix()}
    backend = Path(__file__).resolve().parents[1]
    for command, target, expected in [("upgrade", "f6512e40a77d", True), ("downgrade", "e51b92fa60c3", False), ("upgrade", "head", False)]:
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

    from app.practice import NewRound, open_round
    from app.models import Submission
    from fastapi import HTTPException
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
        return open_round(activity_id, NewRound(classroom_id=cid, mode="standard"), session, user)["round"]

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            queues = list(pool.map(concurrently, [open_for_student, open_for_student]))
            assert len(queues[0]["items"]) == 1 and queues[0] == queues[1]
            item = queues[0]["items"][0]
            body = SubmissionInput(classroom_id=cid, activity_id=activity_id, question_id=item["question_id"], round_id=queues[0]["id"], round_item_id=item["id"],
                                   idempotency_key="concurrent-duplicate", answer="错")

            def submit_for_student(session, user):
                try:
                    return create_submission(body, user, session)["id"]
                except HTTPException as exc:
                    assert exc.status_code == 409
                    return None

            receipts = list(pool.map(concurrently, [submit_for_student, submit_for_student]))
            assert sum(value is not None for value in receipts) == 1
        with Session(engine) as session:
            assert session.scalar(select(func.count()).select_from(Submission)) == 1
            assert session.scalar(select(func.count()).select_from(PracticeRoundItem)) == 2
    finally:
        engine.dispose()


def test_goal_candidate_pool_pushdown_and_existing_session_readonly_open(client, db, student, classroom):
    from sqlalchemy import event
    from app.content_relations import set_activity_questions
    from app.practice_rules import candidate_pool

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

    pool_p1 = candidate_pool(db, activity)[p1.id]
    assert "push-p1-2" not in pool_p1
    pool_p1.pop("push-p1-0")
    assert pool_p1 == {"push-p1-1": "fill"}

    cid = classroom["id"]
    opened = client.post(f"/api/activities/{activity.id}/rounds", json={"classroom_id": cid, "mode": "standard"}, headers=student["headers"])
    assert opened.status_code == 200, opened.text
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


def test_practice_round_avoids_cross_kind_near_duplicate_twins(client, db, student, classroom):
    point = KnowledgePoint(title="变量命名防重知识点", chapter_id=179, content={})
    db.add(point)
    db.flush()
    rules = {
        "goals": [
            {"knowledge_point_id": point.id, "by_kind": {"single_choice": 1, "fill": 1}, "total": 2}
        ]
    }
    activity = Activity(
        id="kc-dedup-practice",
        kind="practice",
        chapter_id=179,
        title="防重动态练习",
        content={"practice_rules": rules, "knowledge_point_ids": [point.id], "published": True},
    )
    db.add(activity)
    make_question(
        db,
        id="dup-q3-single",
        title="变量命名规则与非法标识符",
        prompt="下列变量名中，符合 Python 变量命名规则的是哪一个？",
        kind="single_choice",
        options=["2var", "my var", "class", "_name"],
        chapter_ids=[179],
    )
    db.add(QuestionSecret(question_id="dup-q3-single", answer="_name", hidden_cases=[]))
    set_question_knowledge_points(db, "dup-q3-single", [point.id])

    make_question(
        db,
        id="dup-q7-fill-twin",
        title="变量命名规则合法性判断",
        prompt="在 Python 中，下列四个名称：2var、my var、_name、if，其中符合变量命名规则的是____。",
        kind="fill",
        chapter_ids=[179],
    )
    db.add(QuestionSecret(question_id="dup-q7-fill-twin", answer=["_name"], hidden_cases=[]))
    set_question_knowledge_points(db, "dup-q7-fill-twin", [point.id])

    make_question(
        db,
        id="dup-fill-distinct",
        title="列表长度内置函数",
        prompt="在 Python 中，用于获取列表元素个数的内置函数是 ____()。",
        kind="fill",
        chapter_ids=[179],
    )
    db.add(QuestionSecret(question_id="dup-fill-distinct", answer=["len"], hidden_cases=[]))
    set_question_knowledge_points(db, "dup-fill-distinct", [point.id])
    db.commit()

    opened = client.post(
        f"/api/activities/{activity.id}/rounds",
        json={"classroom_id": classroom["id"], "mode": "standard"},
        headers=student["headers"],
    )
    assert opened.status_code == 200, opened.text
    drawn_ids = {item["question_id"] for item in opened.json()["round"]["items"]}
    assert drawn_ids == {"dup-q3-single", "dup-fill-distinct"}
