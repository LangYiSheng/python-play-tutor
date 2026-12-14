"""Private, recoverable chapter assessment assembly and teacher task isolation."""

from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, inspect, select
from test_course_studio_activity_assembly import _assert_no_secret_leak, _seed_question, _setup_workspace

from app import config
from app.content_relations import set_activity_questions
from app.course_studio.models import CourseStudioJob, CourseStudioPaper
from app.models import Activity, ActivityQuestion, CourseInstance, Question


@pytest.fixture
def paper_workspace(client, db, teacher):
    ws = _setup_workspace(client, db, teacher)
    course = ws["course_id"]
    chapter = ws["ch1"]
    owner = teacher["id"]
    for qid, status, cid in (("used", "ready", chapter), ("new", "draft", chapter),
                             ("old", "ready", chapter), ("foreign", "ready", ws["ch2"])):
        _seed_question(
            db, instance_id=course, owner_id=owner, qid=qid, title=qid, kind="boolean", prompt="题目",
            chapter_ids=[cid], kp_ids=[ws["kp1"]] if cid == chapter else [], status=status,
            source={"usage": "assessment", "difficulty": "易"},
        )
    assessment = Activity(
        id="assessment", title="已有测验", chapter_id=chapter, course_instance_id=course,
        kind="assessment", owner_id=owner, content={"published": True},
    )
    practice = Activity(
        id="practice", title="练习", chapter_id=chapter, course_instance_id=course,
        kind="practice", owner_id=owner, content={"published": False},
    )
    job = CourseStudioJob(
        id="job", course_instance_id=course, requested_by=owner, kind="exercises_generate",
        payload={"chapter_id": chapter, "usage": "assessment"}, scope_key=f"chapter:{chapter}:exercises",
        status="running", progress={"done": 0, "total": 2},
    )
    db.add_all([assessment, practice, job])
    db.flush()
    set_activity_questions(db, assessment, ["old"])
    set_activity_questions(db, practice, ["used"])
    db.commit()
    return {**ws, "url": ws["base_url"] + "/paper", "params": {"chapter_id": chapter, "activity_id": "assessment"},
            "paper": {"question_ids": ["old"], "job_ids": ["job"], "state": {"title": "新卷", "quotas": {"boolean": 3}}}}


def test_paper_resume_review_and_conflicts_do_not_change_live_assessment(client, db, teacher, paper_workspace):
    ws = paper_workspace
    url, params, paper = ws["url"], ws["params"], ws["paper"]
    opts = {"params": params, "headers": teacher["headers"]}
    before = db.get(CourseInstance, ws["course_id"]).revision
    assert client.get(url, **opts).json() == {"revision": 0, "paper": None, "jobs": [], "questions": []}
    assert db.scalar(select(CourseStudioPaper)) is None
    assert client.put(url, **opts, json={"revision": 0, "paper": paper}).json() == {"revision": 1}
    assert client.put(url, **opts, json={"revision": 0, "paper": None}).status_code == 409
    current = client.get(url, **opts).json()
    assert current["paper"] == paper
    assert current["jobs"][0]["status"] == "running"
    assert [item["id"] for item in current["questions"]] == ["old"]
    assert client.get(url, params={"chapter_id": ws["ch1"]}, headers=teacher["headers"]).json()["paper"] is None

    job = db.get(CourseStudioJob, "job")
    job.status = "failed"
    job.error = "有一道题未通过校验"
    job.result = {"requested": 2, "created": 1, "question_ids": ["new"]}
    db.commit()
    result = client.post(url + "/jobs", **opts, json={"job_ids": ["job"]})
    assert result.status_code == 200, result.text
    payload = result.json()
    _assert_no_secret_leak(payload, result.text)
    assert payload["jobs"][0]["error"] == job.error
    assert payload["jobs"][0]["result"]["question_ids"] == ["new"]
    assert [q["status"] for q in payload["questions"]] == ["draft"]
    assert payload["questions"][0]["can_approve"] is True
    assert payload["questions"][0]["knowledge_point_titles"] == ["变量赋值"]
    paper["question_ids"] = ["new", "old"]
    assert client.put(url, **opts, json={"revision": 1, "paper": paper}).json() == {"revision": 2}
    assert client.put(url, **opts, json={"revision": 1, "paper": None}).status_code == 409
    assert client.get(url, **opts).json()["paper"] == paper
    assert client.put(
        f"/api/teacher/courses/{ws['course_id']}/activities/assessment/questions",
        headers=teacher["headers"], json={"question_ids": ["new", "old"]},
    ).status_code == 422
    db.get(Question, "new").status = "ready"
    db.commit()
    restored = client.get(url, **opts).json()
    assert [(q["id"], q["status"]) for q in restored["questions"]] == [("new", "ready"), ("old", "ready")]
    db.get(Question, "new").status = "disabled"
    db.commit()
    restored = client.get(url, **opts).json()
    assert restored["paper"]["question_ids"] == ["old"]
    assert restored["jobs"][0]["result"]["question_ids"] == []
    assert client.put(url, **opts, json={"revision": 2, "paper": None}).json() == {"revision": 3}
    assert client.get(url, **opts).json() == {"revision": 3, "paper": None, "jobs": [], "questions": []}
    assert client.put(url, **opts, json={"revision": 2, "paper": paper}).status_code == 422
    assert db.get(CourseInstance, ws["course_id"]).revision == before
    assert list(db.scalars(select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id == "assessment"))) == ["old"]


def test_paper_scope_and_task_isolation(client, db, teacher, student, admin_account, paper_workspace):
    ws = paper_workspace
    url, params, paper = ws["url"], ws["params"], ws["paper"]
    opts = {"params": params, "headers": teacher["headers"]}
    assert client.get(url, params=params, headers=student["headers"]).status_code == 403
    assert client.get(url, params={**params, "chapter_id": ws["ch2"]}, headers=teacher["headers"]).status_code == 404
    assert client.get(url, params={**params, "activity_id": "practice"}, headers=teacher["headers"]).status_code == 404
    assert client.put(url, **opts, json={"revision": 0, "paper": paper}).json() == {"revision": 1}
    assert client.get(url, params=params, headers=admin_account["headers"]).json()["paper"] is None
    assert client.post(url + "/jobs", params=params, headers=admin_account["headers"], json={"job_ids": ["job"]}).status_code == 404
    assert client.post(url + "/jobs", params={"chapter_id": ws["ch2"]}, headers=teacher["headers"], json={"job_ids": ["job"]}).status_code == 404

    for change in ({"question_ids": ["used"]}, {"question_ids": ["foreign"]}, {"question_ids": ["new", "new"]},
                   {"question_ids": [str(i) for i in range(101)]}, {"state": {"title": "题" * 30000}}, {"activity_id": "practice"}):
        assert client.put(url, **opts, json={"revision": 1, "paper": {**paper, **change}}).status_code == 422
    job = db.get(CourseStudioJob, "job")
    job.payload = {"chapter_id": ws["ch1"], "usage": "both"}
    db.commit()
    assert client.put(url, **opts, json={"revision": 1, "paper": paper}).status_code == 404
    assert client.post(url + "/jobs", **opts, json={"job_ids": ["job"]}).status_code == 404
    assert client.get(url, **opts).json()["paper"]["job_ids"] == []


def test_paper_migration_is_additive(tmp_path: Path, monkeypatch) -> None:
    url = "sqlite:///" + str(tmp_path / "paper.db")
    monkeypatch.setattr(config, "DATABASE_URL", url)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "d8261210aa01")
    engine = create_engine(url)
    try:
        before = set(inspect(engine).get_table_names())
        command.upgrade(cfg, "e9261214aa01")
        assert set(inspect(engine).get_table_names()) == before | {"course_studio_papers"}
        assert {fk["options"]["ondelete"] for fk in inspect(engine).get_foreign_keys("course_studio_papers")} == {"CASCADE"}
        command.downgrade(cfg, "d8261210aa01")
        assert set(inspect(engine).get_table_names()) == before
    finally:
        engine.dispose()
