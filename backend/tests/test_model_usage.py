from datetime import UTC, datetime

from app.assistant_limits import daily_caps
from app.assistant_settings import configuration
from app.authoring.limits import Limits
from app.authoring.models import AuthoringCall, AuthoringJob
from app.integration_models import AssistantCall, AssistantSession
from app.models import Classroom, TownPreviewStudent, uid
from conftest import make_student_account

BASE = "/api/teacher/authoring-limits"
PERIOD = {"start": "2026-01-01", "end": "2026-01-01"}
WHEN = datetime(2025, 12, 31, 16, 0, tzinfo=UTC)


def test_students_are_attributed_to_original_class_not_current_roster(client, db, teacher, classroom, student, admin_account):
    first = classroom["id"]
    other = Classroom(course_id=db.get(Classroom, first).course_id, name="实验班", join_code=uid()[:8])
    db.add(other)
    db.flush()
    second = other.id
    preview = make_student_account(db, "000088", "教师体验")
    db.add(TownPreviewStudent(student_user_id=preview["id"], classroom_id=first, teacher_id=teacher["id"]))

    def turn(user, scope, **extra):
        session = AssistantSession(user_id=user, classroom_id=scope)
        db.add(session)
        db.flush()
        db.add(AssistantCall(user_id=user, classroom_id=scope, session_id=session.id, status="complete", model_calls=1,
                             trace={"message": "private text"}, **extra))

    turn(student["id"], first, created_at=WHEN, tokens=120, reported_tokens=120, input_tokens=100, output_tokens=20, measured_calls=1)
    # There is deliberately no membership for the second class. This legacy
    # debit cannot be presented as model-reported usage.
    turn(student["id"], second, created_at=WHEN, tokens=1000)
    turn(student["id"], first, created_at=WHEN.replace(day=30), tokens=40000)
    turn(preview["id"], first, created_at=WHEN, tokens=5000)
    db.commit()

    def get(headers=admin_account["headers"], **params):
        return client.get(BASE + "/report", headers=headers, params={**PERIOD, "view": "classes", **params})

    for account in (teacher, student):
        assert get(account["headers"]).status_code == 403
    response = get(size=1)
    assert response.status_code == 200, response.text
    assert "private text" not in response.text and "教师体验" not in response.text
    result = response.json()
    assert result["total"] == 2 and result["rows"][0]["classroom_id"] == first
    assert result["summary"]["tokens"] == 120 and result["summary"]["budget"] == 1120
    assert result["summary"]["students"] == 1 and result["summary"]["classes"] == 2
    assert result["summary"]["missing"] == 1 and result["trend"][0]["date"] == "00"
    assert get(size=1, page=2).json()["rows"][0]["tokens"] is None
    single = get(view="students", classroom=second, search=student["student_id"]).json()
    assert single["total"] == 1 and single["rows"][0]["student_id"] == student["student_id"]
    assert single["summary"]["budget"] == 1000 and single["summary"]["tokens"] is None
    assert get(view="students", search="%").json()["total"] == 0
    assert get(end="2025-10-10").status_code == 422


def test_teacher_groups_and_aggregate_exclude_estimates(client, db, teacher, classroom, admin_account):
    job = AuthoringJob(teacher_id=teacher["id"], course_instance_id=db.get(Classroom, classroom["id"]).course_id,
                       request_id=uid(), digest="private", title="private", origin="bank", status="done", settings={})
    db.add(job)
    db.flush()
    for i, (lane, tokens) in enumerate([("plan", 24), ("revise", 40), ("plan", 0)]):
        db.add(AuthoringCall(job_id=job.id, lease=uid(), slot_keys=["99"], model="deepseek" if i != 1 else "qwen",
                             lane=lane, reserved=300, input_tokens=tokens, elapsed_ms=200 + 10 * i, attempt=i + 1,
                             status_code=200 if tokens else 429, created_at=WHEN, finished_at=WHEN, expires=WHEN))
    db.commit()

    def report(**params):
        response = client.get(BASE + "/report", params={**PERIOD, "view": "features", **params}, headers=admin_account["headers"])
        assert response.status_code == 200, response.text
        return response.json()

    result = report(end="2026-01-03")
    assert result["summary"]["requests"] == 3 and result["summary"]["retries"] == 2
    assert result["summary"]["failed"] == 1 and result["summary"]["avg_ms"] == 210
    assert result["summary"]["tokens"] == 64 and result["summary"]["budget"] == 364
    assert result["trend"][0]["date"] == "2026-01-01"
    assert [row["lane"] for row in result["rows"]] == ["revise", "plan"]
    result = report(view="models", lane="plan", search="DEEP", provider="legacy")
    assert result["total"] == 1 and result["rows"][0]["model"] == "deepseek"
    assert result["rows"][0]["input"] == 24


def test_budget_only_editor_keeps_credentials_and_checks_revision(client, db, admin_account, teacher, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_AI_API_KEY", "private-token")
    monkeypatch.setenv("REBORN_AI_MASTER_KEY_FILE", str(tmp_path / "assistant.key"))
    path = BASE + "/assistant"
    headers = admin_account["headers"]
    response = client.get(path, headers=headers)
    assert response.status_code == 200 and "private-token" not in response.text and "base_url" not in response.text
    body = response.json()
    body["daily"]["class_daily_tokens"] = 555000
    assert client.put(path, headers=teacher["headers"], json=body).status_code == 403
    assert client.put(path, headers=headers, json=body).status_code == 200
    assert daily_caps(db)["class_daily_tokens"] == 555000
    assert client.put(path, headers=headers, json=body).status_code == 409
    latest = client.get(path, headers=headers).json()
    latest["limits"]["user_daily_requests"] = 29
    saved = client.put(path, headers=headers, json=latest)
    assert saved.status_code == 200 and "private-token" not in saved.text
    assert configuration(db)["api_key"] == "private-token"
    assert configuration(db)["user_daily_requests"] == 29
    latest = saved.json()
    latest["limits"]["api_key"] = 1
    assert client.put(path, headers=headers, json=latest).status_code == 422
    assert (Limits().parallel, Limits().tpm, Limits().teacher_day, Limits().course_day) == (10, 2000000, 10000000, 30000000)
    monkeypatch.setenv("REBORN_AUTHORING_TPM", "81000")
    assert Limits.configured(db).tpm == 81000
