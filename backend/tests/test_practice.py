from fixture_rounds import open_standard, position
from conftest import stage_server_submission
import asyncio
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker
from app.integration_models import SubmissionPayload
from app.judge import JudgeResult, JudgeSubmissionUnknown
from app.models import Submission
from app import practice


def submit(client, student, classroom, **overrides):
    body = {
        "classroom_id": classroom["id"],
        "activity_id": "ch1-practice",
        "question_id": "ch1-abstraction",
        "idempotency_key": "concept-unique-0001",
        "answer": "抽象与自动化",
        "mode": "submit",
        **overrides}
    opened = open_standard(client, student["headers"], classroom["id"])
    if any(item["question_id"] == body["question_id"] for item in opened["round"]["items"]):
        body.update(position(opened, body["question_id"]))
    return client.post("/api/submissions", json=body, headers=student["headers"])


def test_concept_grades_are_persisted_once_and_locked(client, db, student, classroom):
    a = submit(client, student, classroom)
    b = submit(client, student, classroom)
    assert a.status_code == 201 and b.status_code == 409
    assert a.json()["status"] == "accepted"
    assert db.scalar(select(func.count()).select_from(Submission)) == 1
    assert submit(client, student, classroom, answer="计算机和网络").status_code == 409
    wrong = submit(client, student, classroom, answer="计算机和网络", idempotency_key="concept-unique-0002")
    assert wrong.status_code == 409


def test_objective_practice_reveals_explanation_and_locks_after_verdict(client, db, student, classroom):
    from app.models import Question

    q = db.get(Question, "ch1-abstraction")
    q.source = {**(q.source or {}), "explanation": "计算思维的两大核心本质是抽象与自动化。"}
    db.commit()

    wrong = submit(client, student, classroom, answer=next(value for value in q.options if value != "抽象与自动化"), idempotency_key="explain-wrong-0001")
    assert wrong.status_code == 201
    assert wrong.json()["status"] == "wrong_answer"
    assert wrong.json()["feedback"]["explanation"] == q.source["explanation"]

    ok = submit(client, student, classroom, answer="抽象与自动化", idempotency_key="explain-ok-0002")
    assert ok.status_code == 409


def test_cross_activity_and_other_user_submission_denied(client, student, teacher, classroom, branching_course):
    result = submit(client, student, classroom)
    assert submit(client, student, classroom, question_id="ch2-language", idempotency_key="wrong-activity-question").status_code == 404
    assert client.get(f"/api/submissions/{result.json()['id']}?classroom_id={classroom['id']}", headers=teacher["headers"]).status_code == 404


def test_boolean_requires_boolean_and_fill_handles_whitelist(client, student, classroom):
    assert submit(client, student, classroom, question_id="ch1-computation", answer="True").status_code == 422
    assert (
        submit(client, student, classroom, question_id="ch1-computation", answer=True, idempotency_key="concept-bool-0001").json()["status"]
        == "accepted"
    )
    assert (
        submit(client, student, classroom, question_id="ch1-model", answer=" 建模 ", idempotency_key="concept-fill-0001").json()["status"]
        == "accepted"
    )


def test_judge_dispatch_once_unknown_does_not_blindly_resend(client, db, student, classroom, monkeypatch, branching_course):
    monkeypatch.setattr(practice, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    result = stage_server_submission(db, student, classroom)
    sid = result["id"]
    assert result["status"] == "prepared"
    assert db.get(SubmissionPayload, sid).public_count == 3

    class Unknown:
        calls = 0

        async def execute(self, code, cases, public_count):
            self.calls += 1
            raise JudgeSubmissionUnknown("uncertain")

    adapter = Unknown()
    asyncio.run(practice.dispatch_one(sid, adapter))
    asyncio.run(practice.dispatch_one(sid, adapter))
    db.expire_all()
    assert adapter.calls == 1
    assert db.get(Submission, sid).status == "submission_unknown"


def test_worker_completes_without_browser(client, db, student, classroom, monkeypatch, branching_course):
    monkeypatch.setattr(practice, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    result = stage_server_submission(db, student, classroom)
    sid = result["id"]

    class FakeJudge:
        async def execute(self, code, cases, public_count):
            assert len(cases) > 3  # Formal grading includes hidden cases.
            assert public_count == 3
            return JudgeResult("accepted", {"samples": []})

    asyncio.run(practice.dispatch_one(sid, FakeJudge()))
    db.expire_all()
    row = db.get(Submission, sid)
    assert row.status == "accepted" and row.mode == "submit" and row.judge_token is None


def test_judge_worker_recovers_database_outage_without_replaying_dispatch(client, db, student, classroom, monkeypatch, caplog, branching_course):
    from sqlalchemy.exc import OperationalError

    response = stage_server_submission(db, student, classroom, code="print('x')")
    sid = response["id"]
    row = db.get(Submission, sid)
    row.status = "dispatching"
    db.commit()
    factory = sessionmaker(db.bind, expire_on_commit=False)
    attempts, delays = [], []

    def flaky_database():
        attempts.append(1)
        if len(attempts) == 1:
            raise OperationalError("connection", {}, RuntimeError("private-connection-value"))
        return factory()

    async def sleep(delay):
        delays.append(delay)

    async def stop_after_recovery():
        raise asyncio.CancelledError

    async def healthy_probe():
        return {"status": "healthy", "detail": "test-only healthy executor"}

    monkeypatch.setattr(practice, "SessionLocal", flaky_database)
    monkeypatch.setattr(practice.asyncio, "sleep", sleep)
    monkeypatch.setattr(practice, "reconcile_once", stop_after_recovery)
    monkeypatch.setattr(practice, "probe_service", healthy_probe)
    from app import judge_management
    monkeypatch.setattr(judge_management, "SessionLocal", factory)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(practice.judge_worker())
    db.expire_all()
    assert delays == [1] and len(attempts) == 2
    assert db.get(Submission, sid).status == "submission_unknown"
    assert "private-connection-value" not in caplog.text


@pytest.mark.parametrize("state", ["queued", "running"])
def test_retired_pending_jobs_require_reconciliation_without_erasing_tokens(client, db, student, classroom, monkeypatch, branching_course, state):
    monkeypatch.setattr(practice, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    response = stage_server_submission(db, student, classroom)
    sid = response["id"]
    row = db.get(Submission, sid)
    row.status, row.judge_token = state, '["historical-receipt"]'
    db.commit()
    practice._recover_dispatching()
    asyncio.run(practice.reconcile_once())
    db.expire_all()
    assert row.status == "submission_unknown"
    assert row.judge_token == '["historical-receipt"]'
