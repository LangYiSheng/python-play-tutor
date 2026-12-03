from course_fixtures import empty_course
from app.content_relations import set_activity_questions
from conftest import make_question
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app import practice
from app.auth import issue
from app.assessments import assessment_questions
from app.db import Base, get_db
from app.judge import JudgeSubmissionUnknown
from app.main import create_app
from app.models import Activity, AssessmentAttempt, ChapterRelease, Classroom, Membership, QuestionSecret, Submission, User
from fixture_seed import seed


def url(classroom, suffix=""):
    return f"/api/activities/ch1-assessment/assessment{suffix}"


def answers(db, *, correct=True):
    activity = db.get(Activity, "ch1-assessment")
    return [{"question_id": question.id,
             "answer": db.get(QuestionSecret, question.id).answer if correct else False if question.kind == "boolean" else question.options[-1]}
            for question in assessment_questions(db, activity)]


def hand_in(client, db, student, classroom, *, correct=True, key="paper-idempotency-1", entries=None):
    return client.post(url(classroom, "/submit"), headers=student["headers"], json={
        "classroom_id": classroom["id"], "idempotency_key": key, "answers": answers(db, correct=correct) if entries is None else entries})


def test_draft_persists_and_rejects_stale_pages_without_grading(client, db, student, teacher, classroom):
    initial = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"])
    assert initial.status_code == 200 and initial.json()["revision"] == 0 and initial.json()["id"] is None
    assert initial.json()["score"] is None and initial.json()["max_score"] == 100
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 0
    body = {"classroom_id": classroom["id"], "revision": 0, "answers": answers(db)[:1]}
    saved = client.put(url(classroom), json=body, headers=student["headers"])
    assert saved.status_code == 200 and saved.json()["revision"] == 1 and not saved.json()["locked"]
    assert saved.json()["results"] == [] and not saved.json()["completed"]
    assert client.put(url(classroom), json=body, headers=student["headers"]).status_code == 409
    db.expire_all()
    restored = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert restored["answers"] == [{**body["answers"][0], "code": None}]
    assert client.put(url(classroom), json=body, headers=teacher["headers"]).status_code == 403
    assert db.scalar(select(func.count()).select_from(Submission)) == 0


def test_one_hand_in_is_atomic_immutable_and_wrong_answers_still_finish_the_paper(client, db, student, classroom):
    response = hand_in(client, db, student, classroom, correct=False)
    assert response.status_code == 201, response.text
    paper = response.json()
    assert paper["locked"] and paper["completed"] and paper["status"] == "graded"
    assert not paper["passed"] and 0 <= paper["correct_count"] < paper["total"] == 3
    before = db.scalar(select(func.count()).select_from(Submission))
    repeated = hand_in(client, db, student, classroom, correct=False)
    assert repeated.json()["results"] == paper["results"] and repeated.json()["answers"] == paper["answers"]
    assert hand_in(client, db, student, classroom, key="paper-idempotency-new").status_code == 409
    assert client.put(url(classroom), headers=student["headers"], json={
        "classroom_id": classroom["id"], "revision": paper["revision"], "answers": answers(db)}).status_code == 409
    assert db.scalar(select(func.count()).select_from(Submission)) == before == 3
    progress = client.get(f"/api/activities/ch1-assessment/progress?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert progress["completed"] and not progress["passed"]
    # A submitted receipt remains readable even if the current configured set changes.
    activity = db.get(Activity, "ch1-assessment")
    set_activity_questions(db, activity, [paper["question_ids"][0]])
    db.commit()
    again = hand_in(client, db, student, classroom, entries=[{key: value for key, value in row.items() if key != "code"} for row in paper["answers"]])
    assert again.status_code == 201 and again.json()["question_ids"] == paper["question_ids"]


def test_locked_assessment_reveals_explanation_and_correct_answer_on_wrong_items(client, db, student, classroom):
    activity = db.get(Activity, "ch1-assessment")
    qs = assessment_questions(db, activity)
    for idx, q in enumerate(qs, start=1):
        q.source = {**(q.source or {}), "explanation": f"第 {idx} 题详细解析说明。"}
    db.commit()

    res = hand_in(client, db, student, classroom, correct=False, key="paper-explain-0001")
    assert res.status_code == 201, res.text
    paper = res.json()
    assert paper["locked"] is True
    assert len(paper["results"]) == len(qs)
    for item in paper["results"]:
        assert item["feedback"].get("explanation", "").endswith("详细解析说明。")
    wrong_items = [item for item in paper["results"] if item["status"] != "accepted"]
    assert wrong_items
    for item in wrong_items:
        assert item["feedback"].get("correct_answer")
        assert "重新思考" not in item["feedback"].get("detail", "")
        assert item["feedback"].get("detail") == "回答错误"

    # Legacy/historical submitted rows that stored the old practice detail must not expose "重新思考" on read.
    row = db.get(Submission, wrong_items[0]["id"])
    row.feedback = {**(row.feedback or {}), "detail": "请结合课件重新思考"}
    db.commit()
    reloaded = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"])
    assert reloaded.status_code == 200
    reloaded_wrong = next(item for item in reloaded.json()["results"] if item["id"] == wrong_items[0]["id"])
    assert reloaded_wrong["feedback"].get("detail") == "回答错误"


def test_hand_in_requires_every_current_question_and_rolls_back_if_any_grade_is_unavailable(client, db, student, classroom):
    entries = answers(db)
    for invalid in (entries[:1], [*entries, entries[0]], [{"question_id": "not-this-paper", "answer": True}],
                    [*entries[:1], {"question_id": entries[1]["question_id"], "answer": ""}, *entries[2:]]):
        assert hand_in(client, db, student, classroom, entries=invalid).status_code == 422
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 0
    # Lose a later grading secret: earlier staged submissions must not escape the transaction.
    db.delete(db.get(QuestionSecret, entries[-1]["question_id"]))
    db.commit()
    failed = hand_in(client, db, student, classroom, entries=entries)
    assert failed.status_code == 503
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 0
    assert db.scalar(select(func.count()).select_from(Submission)) == 0


def test_individual_assessment_submit_cannot_bypass_hand_in_and_legacy_receipt_is_read_only(client, db, student, classroom):
    question = assessment_questions(db, db.get(Activity, "ch1-assessment"))[0]
    body = {"classroom_id": classroom["id"], "activity_id": "ch1-assessment", "question_id": question.id,
            "idempotency_key": "legacy-receipt-123", "mode": "submit", "answer": db.get(QuestionSecret, question.id).answer}
    assert client.post("/api/submissions", headers=student["headers"], json=body).status_code == 409
    assert db.scalar(select(func.count()).select_from(Submission)) == 0
    row = Submission(user_id=student["id"], classroom_id=classroom["id"], activity_id="ch1-assessment", question_id=question.id,
                     idempotency_key=body["idempotency_key"], mode="submit", answer=body["answer"], status="accepted", feedback={})
    db.add(row)
    db.commit()
    assert client.post("/api/submissions", headers=student["headers"], json=body).json()["id"] == row.id
    assert client.post("/api/submissions", headers=student["headers"], json={**body, "answer": "different"}).status_code == 409
    paper = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert paper["status"] == "draft" and not paper["locked"] and len(paper["answers"]) == 1
    assert paper["results"] == []


def test_complete_legacy_result_uses_real_latest_records_without_creating_or_regrading(client, db, student, classroom):
    questions = assessment_questions(db, db.get(Activity, "ch1-assessment"))
    moment = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for index, question in enumerate(questions):
        db.add(Submission(user_id=student["id"], classroom_id=classroom["id"], activity_id="ch1-assessment", question_id=question.id,
            idempotency_key=f"historic-{index}", mode="submit", answer=db.get(QuestionSecret, question.id).answer,
            status="accepted", feedback={}, created_at=moment))
    db.add(Submission(user_id=student["id"], classroom_id=classroom["id"], activity_id="ch1-assessment", question_id=questions[0].id,
        idempotency_key="historic-last-wrong", mode="submit", answer="last-response", status="wrong_answer", feedback={}, created_at=moment + timedelta(seconds=1)))
    db.commit()
    before = db.scalar(select(func.count()).select_from(Submission))
    paper = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert paper["legacy"] and paper["locked"] and paper["completed"] and not paper["passed"]
    assert paper["correct_count"] == 2 and paper["total"] == 3
    assert paper["score"] == 66 and paper["max_score"] == 100
    assert paper["answers"][0]["answer"] == "last-response"
    assert hand_in(client, db, student, classroom).status_code == 409
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 1
    assert db.scalar(select(func.count()).select_from(Submission)) == before
    fixed_ids = paper["question_ids"]
    activity = db.get(Activity, "ch1-assessment")
    extra = make_question(db, id="test-added-after-legacy", activity_id=activity.id, chapter_ids=[179], title="Later question", kind="boolean",
                     prompt="Test only", options=[], samples=[])
    db.add(extra)
    set_activity_questions(db, activity, [*fixed_ids, extra.id])
    db.commit()
    again = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert again["locked"] and again["legacy"] and again["completed"]
    assert again["question_ids"] == fixed_ids and again["correct_count"] == 2 and again["total"] == 3
    assert again["score"] == 66 and again["max_score"] == 100
    assert db.scalar(select(func.count()).select_from(Submission)) == before


def test_python_whole_paper_uses_existing_judge_and_unknown_is_never_resubmitted(client, db, student, teacher, classroom, monkeypatch):
    activity = Activity(id="test-python-paper", chapter_id=179, title="Test Python paper", kind="assessment", npc_key="arena_guard",
                        assistant_allowed=False, owner_id=teacher["id"], content={"question_ids": ["test-python-paper-q"]})
    db.add(activity)
    db.flush()
    db.add(make_question(db, id="test-python-paper-q", activity_id=activity.id, chapter_ids=[179], title="Test", kind="python", prompt="Test fixture",
                    options=[], starter_code="# Enter your answer", samples=[{"input": "", "output": "public"}]))
    db.flush()
    db.add(QuestionSecret(question_id="test-python-paper-q", hidden_cases=[{"input": "secret-in", "output": "secret-out"}]))
    db.commit()
    run_body = {"classroom_id": classroom["id"], "activity_id": activity.id, "question_id": "test-python-paper-q",
                "idempotency_key": "old-public-run", "mode": "run", "code": "print('public')"}
    run = client.post("/api/submissions", headers=student["headers"], json=run_body)
    assert run.status_code == 422
    starter = {"question_id": "test-python-paper-q", "code": "# Enter your answer"}
    paper_url = f"/api/activities/{activity.id}/assessment"
    assert client.put(paper_url, headers=student["headers"], json={
        "classroom_id": classroom["id"], "revision": 0, "answers": [starter]}).status_code == 200
    from app.chapter_tasks.service import activity_task
    from app.models import User
    def task():
        return activity_task(db, db.get(User, student["id"]), db.get(Classroom, classroom["id"]), activity)
    assert task()["current"] == 0
    assert client.post(paper_url + "/submit", headers=student["headers"], json={
        "classroom_id": classroom["id"], "idempotency_key": "unedited-template", "answers": [starter]}).status_code == 422
    submitted = client.post(f"/api/activities/{activity.id}/assessment/submit", headers=student["headers"], json={
        "classroom_id": classroom["id"], "idempotency_key": "python-whole-paper", "answers": [{"question_id": "test-python-paper-q", "code": "print('public')"}]})
    assert submitted.status_code == 201 and submitted.json()["status"] == "grading" and submitted.json()["locked"]
    assert task()["grading_status"] == "grading" and task()["handed_in"]
    assert submitted.json()["score"] is None and submitted.json()["max_score"] == 100
    assert "secret-in" not in submitted.text and "secret-out" not in submitted.text
    sid = submitted.json()["results"][0]["id"]
    assert client.post("/api/submissions", headers=student["headers"], json={**run_body, "idempotency_key": "new-public-run"}).status_code == 422
    assert client.post("/api/submissions", headers=student["headers"], json=run_body).status_code == 422
    monkeypatch.setattr(practice, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))

    class Unknown:
        calls = 0

        async def execute(self, code, cases, public_count):
            self.calls += 1
            assert len(cases) == 2
            raise JudgeSubmissionUnknown("unknown-test-only")

    judge = Unknown()
    asyncio.run(practice.dispatch_one(sid, judge))
    asyncio.run(practice.dispatch_one(sid, judge))
    assert judge.calls == 1
    db.expire_all()
    paper = client.get(f"/api/activities/{activity.id}/assessment?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert task()["grading_status"] == "attention"
    assert paper["status"] == "attention" and not paper["completed"] and paper["locked"]
    assert paper["score"] is None and paper["max_score"] == 100


def test_paper_is_private_to_authenticated_student_and_joined_class(client, db, student, teacher, classroom):
    paper = hand_in(client, db, student, classroom).json()
    from conftest import make_student_account

    headers = make_student_account(db, "150856393061526", "Other")["headers"]
    assert client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=headers).status_code == 403
    client.post("/api/classrooms/join", json={"join_code": classroom["join_code"]}, headers=headers)
    other_paper = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=headers).json()
    assert other_paper["id"] is None and other_paper["answers"] == [] and other_paper["results"] == []
    assert other_paper["id"] != paper["id"]
    assert hand_in(client, db, teacher, classroom).status_code == 403


@pytest.mark.parametrize("correct_count,expected_score", [(0, 0), (1, 33), (2, 66), (3, 100)])
def test_assessment_score_is_integer_percentage_without_changing_stored_judgments(client, db, student, classroom, correct_count, expected_score):
    correct, incorrect = answers(db), answers(db, correct=False)
    response = hand_in(client, db, student, classroom, entries=[*correct[:correct_count], *incorrect[correct_count:]])
    assert response.status_code == 201
    paper = response.json()
    assert paper["correct_count"] == correct_count and paper["total"] == 3
    assert type(paper["score"]) is int and paper["score"] == expected_score and paper["max_score"] == 100
    before = [(row.id, row.status, row.answer, row.code, row.updated_at) for row in db.scalars(select(Submission).order_by(Submission.id))]
    progress = client.get(f"/api/activities/ch1-assessment/progress?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert progress["score"] == expected_score and progress["max_score"] == 100
    assert progress["completed"] and progress["passed"] is (correct_count == 3)
    after = [(row.id, row.status, row.answer, row.code, row.updated_at) for row in db.scalars(select(Submission).order_by(Submission.id))]
    assert after == before


@pytest.mark.skipif(not os.getenv("REBORN_TEST_DATABASE_URL"), reason="Requires explicit isolated PostgreSQL to validate row locks")
def test_postgres_concurrent_hand_ins_have_one_atomic_paper():
    url_value = make_url(os.environ["REBORN_TEST_DATABASE_URL"])
    assert url_value.get_backend_name() == "postgresql" and "reborn" in url_value.database.lower()
    admin = create_engine(url_value)
    schema = "reborn_exam_" + uuid4().hex
    with admin.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(url_value, connect_args={"options": f"-csearch_path={schema}"}, pool_size=4)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()
    client = TestClient(app)
    try:
        Base.metadata.create_all(engine)
        with factory() as session:
            seed(session)
            teacher = User(student_id="119583011949881", name="teacher", role="teacher", password_hash="unused")
            student = User(student_id="198477289005076", name="student", role="student", password_hash="unused")
            session.add_all([teacher, student])
            session.flush()
            classroom = Classroom(name="exam-test-only", course=empty_course(teacher.id), join_code=uuid4().hex[:20])
            session.add(classroom)
            session.flush()
            session.add_all([Membership(user_id=student.id, classroom_id=classroom.id),
                             ChapterRelease(classroom_id=classroom.id, chapter_id=179, status="published")])
            session.commit()
            from conftest import bind_test_course
            bind_test_course(session, classroom.id)
            token = issue(session, student)["access_token"]
            body = {"classroom_id": classroom.id, "idempotency_key": "concurrent-paper-123", "answers": answers(session)}

        def override():
            with factory() as session:
                yield session

        app.dependency_overrides[get_db] = override

        def submit():
            return client.post("/api/activities/ch1-assessment/assessment/submit", json=body,
                               headers={"Authorization": "Bearer " + token})

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: submit(), range(2)))
        assert [response.status_code for response in responses] == [201, 201]
        assert responses[0].json()["id"] == responses[1].json()["id"]
        assert responses[0].json()["results"] == responses[1].json()["results"]
        with factory() as session:
            assert session.scalar(select(func.count()).select_from(AssessmentAttempt)) == 1
            assert session.scalar(select(func.count()).select_from(Submission)) == 3
    finally:
        client.close()
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def test_thirty_question_mixed_assessment_sql_budget_fk_batch_and_readonly_status(
    client, db, student, teacher, classroom, monkeypatch
):
    from contextlib import contextmanager
    from sqlalchemy import event
    import app.assessments as assessments_mod
    from app.assessment_grades import status_signature
    from app.integration_models import SubmissionPayload

    db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    assert db.connection().exec_driver_sql("PRAGMA foreign_keys").scalar() == 1

    @contextmanager
    def capture_sql():
        statements: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            stmt = statement.strip()
            if stmt.upper().startswith(("SELECT", "INSERT", "UPDATE", "DELETE")):
                statements.append(stmt)

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield statements
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    activity = Activity(
        id="exam-30-mixed",
        chapter_id=179,
        title="30题混编测验",
        kind="assessment",
        npc_key="mayor_py",
        assistant_allowed=False,
        owner_id=teacher["id"],
        content={"published": True},
    )
    db.add(activity)
    db.flush()

    qids: list[str] = []
    entries: list[dict] = []
    for i in range(15):
        py_id = f"exam30-py-{i:02d}"
        obj_id = f"exam30-obj-{i:02d}"
        db.add(
            make_question(
                db,
                id=py_id,
                chapter_ids=[179],
                title=f"编程题{i}",
                kind="python",
                prompt="输出给定数字",
                options=[],
                starter_code="# starter",
                samples=[{"input": "1", "output": "1"}],
                source={"explanation": f"编程解析{i}"},
            )
        )
        db.add(
            make_question(
                db,
                id=obj_id,
                chapter_ids=[179],
                title=f"客观题{i}",
                kind="single_choice",
                prompt="选择答案",
                options=["A", "B"],
                samples=[],
                source={"explanation": f"客观解析{i}"},
            )
        )
        db.flush()
        db.add(
            QuestionSecret(
                question_id=py_id,
                hidden_cases=[{"input": f"PRIVATE-HIDDEN-{i}", "output": f"PRIVATE-OUT-{i}"}],
            )
        )
        db.add(QuestionSecret(question_id=obj_id, answer="A", hidden_cases=[]))
        qids.extend([py_id, obj_id])
        entries.append({"question_id": py_id, "code": f"print({i})"})
        entries.append({"question_id": obj_id, "answer": "A" if i % 2 == 0 else "B"})

    set_activity_questions(db, activity, qids)
    db.commit()

    cid = classroom["id"]
    status_url = f"/api/activities/{activity.id}/assessment/status?classroom_id={cid}"
    paper_url = f"/api/activities/{activity.id}/assessment?classroom_id={cid}"

    # Before hand-in: /assessment/status is pure read-only draft with empty signature
    pre_status = client.get(status_url, headers=student["headers"])
    assert pre_status.status_code == 200, pre_status.text
    assert pre_status.json() == {
        "id": None,
        "status": "draft",
        "revision": 0,
        "locked": False,
        "completed": False,
        "graded_count": 0,
        "total": 30,
        "status_signature": "",
    }
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 0

    wakeups: list[int] = []
    orig_notify = assessments_mod.notify_judge_queue
    monkeypatch.setattr(
        assessments_mod,
        "notify_judge_queue",
        lambda: (wakeups.append(1), orig_notify()),
    )

    submitted = client.post(
        f"/api/activities/{activity.id}/assessment/submit",
        headers=student["headers"],
        json={"classroom_id": cid, "idempotency_key": "batch-submit-30-mixed", "answers": entries},
    )
    assert submitted.status_code == 201, submitted.text
    assert len(wakeups) == 1
    paper_data = submitted.json()
    assert paper_data["locked"] is True and paper_data["status"] == "grading"
    assert paper_data["total"] == 30 and not paper_data["completed"]
    assert "PRIVATE-HIDDEN-" not in submitted.text and "PRIVATE-OUT-" not in submitted.text
    assert db.scalar(select(func.count()).select_from(SubmissionPayload)) == 15

    # Poll /assessment/status on cold session: <= 4 SQL statements, 0 touches of question_secrets
    db.expire_all()
    with capture_sql() as status_sqls:
        st_res = client.get(status_url, headers=student["headers"])
    assert st_res.status_code == 200, st_res.text
    assert len(status_sqls) <= 4, f"Expected <=4 SQLs on /assessment/status, got {len(status_sqls)}: {status_sqls}"
    assert all("question_secrets" not in s.lower() for s in status_sqls)

    st_body = st_res.json()
    expected_statuses = {
        qids[idx]: ("prepared" if idx % 2 == 0 else ("accepted" if (idx // 2) % 2 == 0 else "wrong_answer"))
        for idx in range(30)
    }
    assert st_body == {
        "id": paper_data["id"],
        "status": "grading",
        "revision": 1,
        "locked": True,
        "completed": False,
        "graded_count": 15,
        "total": 30,
        "status_signature": status_signature(qids, expected_statuses, locked=True),
    }

    # Poll full /assessment on cold session: <= 5 SQL statements, 0 touches of question_secrets
    db.expire_all()
    with capture_sql() as paper_sqls:
        full_res = client.get(paper_url, headers=student["headers"])
    assert full_res.status_code == 200, full_res.text
    assert len(paper_sqls) <= 5, f"Expected <=5 SQLs on /assessment, got {len(paper_sqls)}: {paper_sqls}"
    assert all("question_secrets" not in s.lower() for s in paper_sqls)
    assert "PRIVATE-HIDDEN-" not in full_res.text and "PRIVATE-OUT-" not in full_res.text


def test_assessment_status_never_binds_legacy_paper_and_bound_legacy_skips_for_update(
    client, db, student, classroom
):
    from datetime import datetime, timezone
    from sqlalchemy import event

    questions = assessment_questions(db, db.get(Activity, "ch1-assessment"))
    moment = datetime(2026, 2, 1, tzinfo=timezone.utc)
    for idx, q in enumerate(questions):
        db.add(
            Submission(
                user_id=student["id"],
                classroom_id=classroom["id"],
                activity_id="ch1-assessment",
                question_id=q.id,
                idempotency_key=f"ro-legacy-{idx}",
                mode="submit",
                answer=db.get(QuestionSecret, q.id).answer,
                status="accepted",
                feedback={},
                created_at=moment,
            )
        )
    db.commit()

    # /assessment/status must remain strictly read-only and never bind AssessmentAttempt
    status_res = client.get(
        url(classroom, "/status") + f"?classroom_id={classroom['id']}",
        headers=student["headers"],
    )
    assert status_res.status_code == 200
    st = status_res.json()
    assert st["id"] is None and st["locked"] is True and st["completed"] is True
    assert st["status"] == "graded" and st["graded_count"] == len(questions) == st["total"]
    assert len(st["status_signature"]) == 16
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 0

    # First full GET binds legacy attempt once; second full GET must not issue FOR UPDATE or write
    first_get = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"])
    assert first_get.status_code == 200 and first_get.json()["id"] is not None
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt)) == 1

    db.expire_all()
    executed: list[str] = []

    def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        executed.append(statement.strip())

    event.listen(db.bind, "before_cursor_execute", listener)
    try:
        second_get = client.get(url(classroom) + f"?classroom_id={classroom['id']}", headers=student["headers"])
    finally:
        event.remove(db.bind, "before_cursor_execute", listener)
    assert second_get.status_code == 200 and second_get.json()["id"] == first_get.json()["id"]
    assert all("for update" not in s.lower() for s in executed)
    assert all(not s.upper().startswith(("INSERT", "UPDATE", "DELETE")) for s in executed)


def test_public_activity_and_draft_assessment_never_leak_private_source_keys(
    client, db, student, classroom
):
    activity = db.get(Activity, "ch1-assessment")
    q_secret_src = make_question(
        db,
        id="p0-sec-src-q1",
        chapter_ids=[179],
        title="题源保密题",
        kind="python",
        prompt="补全代码",
        starter_code="# === BEGIN FILL ===\nx = 0\n# === END FILL ===\nprint(x)\n",
        samples=[{"input": "", "output": "1\n"}],
        source={
            "coding_type": "fill_code",
            "difficulty": "中",
            "page_no": 3,
            "tags": ["loop", {"correct_answer": "NESTED-TAG-SECRET-1001"}, 999],
            "page_ids": ["p-1", {"answer": "NESTED-PAGEID-SECRET-1002"}, 42],
            "page_nos": [3, True, {"secret": "NESTED-PAGENO-1003"}, "bad"],
            "section": {"correct_answer": "NESTED-SCALAR-DICT-1004"},
            "correct_answer": "SECRET-LEAK-ANSWER-991",
            "answer": "SECRET-RAW-ANS-992",
            "reference_code": "def secret_solution_993(): pass",
            "reference_solution": "x = 994",
            "hidden_cases": [{"input": "h1", "output": "PRIVATE-CASE-995"}],
            "explanation": "SECRET-EXPLANATION-996",
            "unlisted_private_note": "DO-NOT-LEAK-997",
        },
    )
    q_nondict_src = make_question(
        db,
        id="p0-nondict-src-q2",
        chapter_ids=[179],
        title="历史非字典题源",
        kind="single_choice",
        prompt="选择 A",
        options=["A", "B"],
    )
    q_nondict_src.source = ["legacy-list-source", "SECRET-LIST-998"]  # type: ignore[assignment]
    db.flush()
    db.add_all(
        [
            QuestionSecret(question_id=q_secret_src.id, answer={"reference_solution": "x = 1"}, hidden_cases=[]),
            QuestionSecret(question_id=q_nondict_src.id, answer="A", hidden_cases=[]),
        ]
    )
    set_activity_questions(db, activity, [q_secret_src.id, q_nondict_src.id])
    db.commit()

    cid = classroom["id"]
    headers = student["headers"]

    # Save a draft on the assessment before hand-in
    draft_res = client.put(
        f"/api/activities/{activity.id}/assessment",
        headers=headers,
        json={
            "classroom_id": cid,
            "revision": 0,
            "answers": [{"question_id": q_nondict_src.id, "answer": "B"}],
        },
    )
    assert draft_res.status_code == 200, draft_res.text

    act_res = client.get(f"/api/activities/{activity.id}?classroom_id={cid}", headers=headers)
    paper_res = client.get(f"/api/activities/{activity.id}/assessment?classroom_id={cid}", headers=headers)
    assert act_res.status_code == 200, act_res.text
    assert paper_res.status_code == 200, paper_res.text

    for raw_text in (act_res.text, paper_res.text, draft_res.text):
        for forbidden in (
            "SECRET-LEAK-ANSWER-991",
            "SECRET-RAW-ANS-992",
            "secret_solution_993",
            "x = 994",
            "PRIVATE-CASE-995",
            "SECRET-EXPLANATION-996",
            "DO-NOT-LEAK-997",
            "SECRET-LIST-998",
            "NESTED-TAG-SECRET-1001",
            "NESTED-PAGEID-SECRET-1002",
            "NESTED-PAGENO-1003",
            "NESTED-SCALAR-DICT-1004",
        ):
            assert forbidden not in raw_text, f"Leaked {forbidden} in student payload"

    q_by_id = {q["id"]: q for q in act_res.json()["questions"]}
    assert q_by_id[q_secret_src.id]["source"] == {
        "coding_type": "fill_code",
        "difficulty": "中",
        "page_no": 3,
        "tags": ["loop"],
        "page_ids": ["p-1"],
        "page_nos": [3],
    }
    assert q_by_id[q_nondict_src.id]["source"] == {}

    # Preserve post-hand-in wrong-answer feedback.correct_answer contract on objective questions
    sub_res = client.post(
        f"/api/activities/{activity.id}/assessment/submit",
        headers=headers,
        json={
            "classroom_id": cid,
            "idempotency_key": "p0-nested-handin-check",
            "answers": [
                {"question_id": q_secret_src.id, "code": "# === BEGIN FILL ===\nx = 1\n# === END FILL ===\nprint(x)\n"},
                {"question_id": q_nondict_src.id, "answer": "B"},
            ],
        },
    )
    assert sub_res.status_code == 201, sub_res.text
    res_by_qid = {r["question_id"]: r for r in sub_res.json()["results"]}
    assert res_by_qid[q_nondict_src.id]["feedback"]["correct_answer"] == "A"


def test_second_open_chapter_30_question_assessment_status_sql_budget_and_narrow_attempt(
    client, db, teacher, student, classroom
):
    from contextlib import contextmanager
    from sqlalchemy import event
    from app.assessment_grades import status_signature
    from app.models import ChapterRelease, MaterialChapter, MaterialParticipation

    @contextmanager
    def capture_sql():
        statements: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith(("SELECT", "INSERT", "UPDATE", "DELETE")):
                statements.append(statement.strip())

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield statements
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    cid = classroom["id"]
    course_id = classroom["course_id"]

    # Ensure both Chapter 179 (1st) and Chapter 180 (2nd) are published & open
    for ch_id in (179, 180):
        rel = db.get(ChapterRelease, (cid, ch_id))
        if rel is None:
            db.add(ChapterRelease(classroom_id=cid, chapter_id=ch_id, status="published"))
        else:
            rel.status = "published"
            rel.opens_at = None

    # Complete all required tasks in Chapter 179 so Chapter 180 is unlocked
    from app.models import Material

    for link in db.scalars(select(MaterialChapter).where(MaterialChapter.chapter_id == 179)):
        link.required = True
        link.rule = {"scope": "count", "count": 1}
        mat_row = db.get(Material, link.material_id)
        if mat_row and mat_row.course_instance_id == course_id:
            pages = [p["id"] for p in mat_row.content.get("pages", [])[:1]]
            mp = db.get(MaterialParticipation, (student["id"], cid, 179, mat_row.id))
            if mp is None:
                db.add(
                    MaterialParticipation(
                        user_id=student["id"],
                        classroom_id=cid,
                        chapter_id=179,
                        material_id=mat_row.id,
                        evidence={"pages": pages, "seconds": 30},
                    )
                )
            else:
                mp.evidence = {"pages": pages, "seconds": 30}

    for ch1_act in db.scalars(
        select(Activity).where(Activity.course_instance_id == course_id, Activity.chapter_id == 179)
    ):
        if ch1_act.kind == "practice":
            ch1_act.content = {**ch1_act.content, "required": False}
    db.commit()

    # Hand in Chapter 179 assessment first
    ch1_paper = hand_in(client, db, student, classroom)
    assert ch1_paper.status_code == 201, ch1_paper.text

    # Create a 30-question mixed paper in the 2nd open chapter (180)
    ch2_exam = Activity(
        id="ch2-30q-status-exam",
        chapter_id=180,
        course_instance_id=course_id,
        title="第二章30题测验",
        kind="assessment",
        owner_id=teacher["id"],
        npc_key="professor",
        content={"published": True},
    )
    db.add(ch2_exam)
    db.flush()

    qids: list[str] = []
    entries: list[dict] = []
    for i in range(15):
        py_id = f"ch2-b30-py-{i}"
        obj_id = f"ch2-b30-obj-{i}"
        make_question(
            db,
            id=py_id,
            chapter_ids=[180],
            title=f"二章编程{i}",
            kind="python",
            prompt="输出",
            starter_code="# write\n",
            samples=[{"input": "1", "output": "1"}],
        )
        make_question(
            db,
            id=obj_id,
            chapter_ids=[180],
            title=f"二章单选{i}",
            kind="single_choice",
            prompt="选择",
            options=["A", "B"],
        )
        db.flush()
        db.add_all(
            [
                QuestionSecret(question_id=py_id, hidden_cases=[{"input": "SECRET-CH2", "output": "OUT"}]),
                QuestionSecret(question_id=obj_id, answer="A", hidden_cases=[]),
            ]
        )
        qids.extend([py_id, obj_id])
        entries.append({"question_id": py_id, "code": f"print({i})\n" + ("# padding\n" * 20)})
        entries.append({"question_id": obj_id, "answer": "A"})

    set_activity_questions(db, ch2_exam, qids)
    db.commit()

    sub_res = client.post(
        f"/api/activities/{ch2_exam.id}/assessment/submit",
        headers=student["headers"],
        json={"classroom_id": cid, "idempotency_key": "ch2-30q-submit-key", "answers": entries},
    )
    assert sub_res.status_code == 201, sub_res.text

    status_url = f"/api/activities/{ch2_exam.id}/assessment/status?classroom_id={cid}"
    db.expire_all()
    with capture_sql() as sqls:
        st_res = client.get(status_url, headers=student["headers"])
    assert st_res.status_code == 200, st_res.text
    assert len(sqls) <= 7, f"Expected <=7 SQLs on 2nd-chapter /assessment/status, got {len(sqls)}: {sqls}"
    lowered = [s.lower() for s in sqls]
    assert all("question_secrets" not in s for s in lowered)
    assert all("assessment_attempts.answers" not in s for s in lowered)
    assert all("submissions.code" not in s for s in lowered)

    expected = {qids[idx]: ("prepared" if idx % 2 == 0 else "accepted") for idx in range(30)}
    assert st_res.json() == {
        "id": sub_res.json()["id"],
        "status": "grading",
        "revision": 1,
        "locked": True,
        "completed": False,
        "graded_count": 15,
        "total": 30,
        "status_signature": status_signature(qids, expected, locked=True),
    }

    # Verify prerequisite lock is still enforced if Chapter 179 becomes incomplete
    unmet_q = make_question(db, id="ch1-req-prac-q", chapter_ids=[179], title="必做补题", kind="boolean", prompt="?")
    unmet_prac = Activity(
        id="ch1-req-blocker",
        chapter_id=179,
        course_instance_id=course_id,
        title="第一章必做练习",
        kind="practice",
        owner_id=teacher["id"],
        content={"published": True, "required": True},
    )
    db.add(unmet_prac)
    db.flush()
    set_activity_questions(db, unmet_prac, [unmet_q.id])
    db.commit()
    db.expire_all()
    blocked_res = client.get(status_url, headers=student["headers"])
    assert blocked_res.status_code == 403
    assert "请先完成" in blocked_res.json()["detail"]


def test_assessment_status_in_no_attempt_and_draft_states_never_touches_answers_or_secrets(
    client, db, teacher, student, classroom
):
    from contextlib import contextmanager
    from sqlalchemy import event

    @contextmanager
    def capture_sql():
        statements: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith(("SELECT", "INSERT", "UPDATE", "DELETE")):
                statements.append(statement.strip())

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield statements
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    cid = classroom["id"]
    status_url = f"/api/activities/ch1-assessment/assessment/status?classroom_id={cid}"

    # 1) No-attempt state: 0 touches of assessment_attempts.answers or question_secrets
    db.expire_all()
    with capture_sql() as no_att_sqls:
        r_none = client.get(status_url, headers=student["headers"])
    assert r_none.status_code == 200, r_none.text
    assert r_none.json()["status"] == "draft" and r_none.json()["id"] is None
    for s in (stmt.lower() for stmt in no_att_sqls):
        assert "assessment_attempts.answers" not in s
        assert "question_secrets" not in s

    # 2) Draft state (with saved answers): still 0 touches of assessment_attempts.answers or question_secrets
    qs = assessment_questions(db, db.get(Activity, "ch1-assessment"))
    put_draft = client.put(
        "/api/activities/ch1-assessment/assessment",
        headers=student["headers"],
        json={
            "classroom_id": cid,
            "revision": 0,
            "answers": [{"question_id": qs[0].id, "answer": "A"}],
        },
    )
    assert put_draft.status_code == 200, put_draft.text

    db.expire_all()
    with capture_sql() as draft_sqls:
        r_draft = client.get(status_url, headers=student["headers"])
    assert r_draft.status_code == 200, r_draft.text
    assert r_draft.json()["status"] == "draft" and r_draft.json()["revision"] == 1
    for s in (stmt.lower() for stmt in draft_sqls):
        assert "assessment_attempts.answers" not in s
        assert "question_secrets" not in s

    # 3) Same-chapter required practice gate is still enforced in draft state
    req_q = make_question(db, id="draft-gate-prac-q", chapter_ids=[179], title="门禁练习题", kind="boolean", prompt="?")
    req_prac = Activity(
        id="draft-gate-prac",
        chapter_id=179,
        course_instance_id=classroom["course_id"],
        title="本章必做门禁练习",
        kind="practice",
        owner_id=teacher["id"],
        content={"published": True, "required": True},
    )
    db.add(req_prac)
    db.flush()
    set_activity_questions(db, req_prac, [req_q.id])
    db.commit()
    db.expire_all()
    with capture_sql() as gated_sqls:
        gated = client.get(status_url, headers=student["headers"])
    assert gated.status_code == 403
    assert "必做练习" in gated.json()["detail"]
    for s in (stmt.lower() for stmt in gated_sqls):
        assert "assessment_attempts.answers" not in s
        assert "question_secrets" not in s
