"""Private, recoverable chapter assessment assembly and teacher task isolation."""

from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, inspect, select, text
from test_course_studio_activity_assembly import _assert_no_secret_leak, _seed_question, _setup_workspace
from test_course_studio_services import _sample_material

from app import config
from app.content_relations import set_activity_questions
from app.course_studio import adapter
from app.course_studio.models import CourseStudioJob, CourseStudioPaper
from app.models import Activity, ActivityQuestion, Chapter, CourseInstance, Question, User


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
        with engine.begin() as conn:
            conn.execute(User.__table__.insert().values(id=3, role="teacher", student_id="1025", name="测试教师", password_hash="unused"))
            conn.execute(CourseInstance.__table__.insert().values(id=1, teacher_id=3, name="测试课程", package_id="sample", package_version="1"))
            conn.execute(Chapter.__table__.insert().values(id=2, course_instance_id=1, title="测试章节", order_index=1))
            conn.execute(text("INSERT INTO course_studio_papers (course_instance_id,chapter_id,teacher_id,activity_key,revision,paper) "
                              "VALUES (1,2,3,'',4,:paper)"), {"paper": '{"question_ids":["kept"]}'})
        command.upgrade(cfg, "fa261214aa02")
        with engine.begin() as conn:
            assert conn.execute(text("SELECT workspace, revision, paper FROM course_studio_papers")).one() == (
                "assessment", 4, '{"question_ids":["kept"]}',
            )
            conn.execute(text("INSERT INTO course_studio_papers (course_instance_id,chapter_id,teacher_id,activity_key,revision,workspace) "
                              "VALUES (1,2,3,'',1,'fixed'), (1,2,3,'',1,'goals')"))
        command.downgrade(cfg, "e9261214aa01")
        with engine.connect() as conn:
            assert conn.execute(text("SELECT revision, paper FROM course_studio_papers")).one() == (4, '{"question_ids":["kept"]}')
        command.downgrade(cfg, "d8261210aa01")
        assert set(inspect(engine).get_table_names()) == before
    finally:
        engine.dispose()


def test_practice_modes_isolate_selected_questions_and_settings(client, db, paper_workspace, teacher, admin_account):
    ws = paper_workspace
    url, headers = ws["url"], teacher["headers"]
    new = {"category": "objective_practice", "chapter_id": ws["ch1"]}
    existing = {**new, "activity_id": "practice"}
    fixed = {**existing, "mode": "fixed"}
    goals = {**existing, "mode": "goals"}
    db.get(Question, "used").source = {}
    db.get(Question, "old").source = {}
    _seed_question(db, instance_id=ws["course_id"], owner_id=teacher["id"], qid="draft", kind="fill",
                   chapter_ids=[ws["ch1"]], kp_ids=[ws["kp1"]], title="填空题", prompt="测试", status="draft")
    _seed_question(db, instance_id=ws["course_id"], owner_id=teacher["id"], qid="python", kind="python",
                   chapter_ids=[ws["ch1"]], title="程序", prompt="编程题", status="draft")
    db.add(Activity(id="programming", title="编程练习", chapter_id=ws["ch1"], course_instance_id=ws["course_id"],
                    kind="practice", owner_id=teacher["id"], content={"practice_kind": "programming"}))
    db.commit()
    assert client.get(url, headers=headers, params=new).json()["mode"] == "goals"
    assert client.get(url, headers=headers, params=existing).json()["mode"] == "fixed"
    assert client.get(url, headers=headers, params={**new, "activity_id": "programming"}).status_code == 404
    assert client.get(url, headers=headers, params={**new, "activity_id": "assessment"}).status_code == 404
    assert client.get(url, headers=headers, params={**ws["params"], "mode": "goals"}).status_code == 422
    paper = {"question_ids": ["draft", "used"], "state": {"required": False}, "job_ids": []}
    request = {"revision": 0, "paper": paper}
    assert client.put(url, headers=headers, params=existing, json=request).status_code == 422
    for qid in ("new", "old", "foreign", "python"):
        response = client.put(url, headers=headers, params=fixed, json={"revision": 0, "paper": {**paper, "question_ids": [qid]}})
        assert response.status_code == 422
    assert client.put(url, headers=headers, params=fixed, json=request).json() == {"revision": 1}
    state = {"goalsMap": {str(ws["kp1"]): {"total": 3}}, "round": {"pointCounts": {str(ws["kp1"]): 1}}}
    goal_paper = {**paper, "question_ids": ["draft"], "state": state}
    assert client.put(url, headers=headers, params=goals, json={"revision": 0, "paper": goal_paper}).json() == {"revision": 1}
    latest = client.get(url, headers=headers, params=existing).json()
    assert latest["mode"] == "goals" and latest["paper"] == goal_paper
    assert latest["questions"][0]["status"] == "draft"
    assert client.get(url, headers=admin_account["headers"], params=existing).json()["paper"] is None
    assert client.get(url, headers=headers, params=new).json()["paper"] is None
    assert client.get(url, headers=headers, params=fixed).json()["paper"] == paper
    # A later settings edit must not hide unfinished review work in the other mode.
    ready_only = {**paper, "question_ids": ["used"]}
    assert client.put(url, headers=headers, params=fixed, json={"revision": 1, "paper": ready_only}).json() == {"revision": 2}
    assert client.get(url, headers=headers, params=existing).json()["mode"] == "goals"
    assert client.put(url, headers=headers, params=goals, json={"revision": 1, "paper": None}).json() == {"revision": 2}
    assert client.put(url, headers=headers, params=fixed, json={"revision": 2, "paper": paper}).json() == {"revision": 3}
    db.get(Question, "draft").status = "ready"
    db.commit()
    current = client.get(url, headers=headers, params=existing).json()
    assert current["mode"] == "fixed" and [q["id"] for q in current["questions"]] == ["draft", "used"]
    assert current["questions"][0]["status"] == "ready"
    assert db.get(Activity, "practice").content == {"published": False}


def test_objective_batches_are_idempotent_and_scoped_to_activity_and_mode(client, db, teacher, paper_workspace, monkeypatch):
    ws = paper_workspace
    url, headers = ws["url"], teacher["headers"]
    chapter_id = ws["ch1"]
    _sample_material(db, ws["course_id"], chapter_id, teacher["id"])
    monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda _db: None)
    path = f"/api/teacher/courses/{ws['course_id']}/course-studio/chapters/{chapter_id}/exercises/generate"
    base = {"category": "objective_practice", "chapter_id": chapter_id}
    fixed = {**base, "mode": "fixed"}
    goals = {**base, "mode": "goals", "activity_id": "practice"}
    body = {"usage": "both", "point_quotas": [{"knowledge_point_id": ws["kp1"], "single": 1}],
            "paper_batch_id": "batch-001", "paper_mode": "goals", "paper_activity_id": "practice"}

    def submit(**changes):
        return client.post(path, headers=headers, json={**body, **changes})

    assert submit(usage="assessment").status_code == 422
    assert submit(paper_activity_id="assessment").status_code == 404
    assert submit(paper_mode=None).status_code == 422
    first = submit()
    assert first.status_code == 202, first.text
    first_id = first.json()["id"]
    assert submit().json()["id"] == first_id
    assert submit(paper_mode="fixed").status_code == 409
    second_id = submit(paper_batch_id="batch-002").json()["id"]
    fixed_id = submit(paper_batch_id="batch-003", paper_mode="fixed", paper_activity_id=None).json()["id"]
    assert len({first_id, second_id, fixed_id}) == 3
    assert client.post(url + "/jobs", headers=headers, params=fixed, json={"job_ids": [fixed_id]}).status_code == 200
    for params, jid in (
        (goals, "job"), (goals, fixed_id), (fixed, first_id), ({**base, "mode": "goals"}, first_id),
        ({**goals, "mode": "fixed"}, first_id), (ws["params"], first_id),
    ):
        response = client.post(url + "/jobs", headers=headers, params=params, json={"job_ids": [jid]})
        assert response.status_code == 404
    paper = {"question_ids": [], "job_ids": [first_id, second_id], "state": {"required": True}}
    assert client.put(url, headers=headers, params=goals, json={"revision": 0, "paper": paper}).status_code == 200
    first = db.get(CourseStudioJob, first_id)
    first.status = "failed"
    db.get(Question, "used").source = {}
    first.result = {"question_ids": ["used", "new"], "created": 2}
    db.commit()
    resumed = client.get(url, headers=headers, params={**base, "activity_id": "practice"}).json()
    assert resumed["paper"] == paper and resumed["mode"] == "goals"
    assert [job["status"] for job in resumed["jobs"]] == ["failed", "queued"]
    assert resumed["jobs"][0]["result"]["question_ids"] == ["used"]
    assert [q["id"] for q in resumed["questions"]] == ["used"]
    retry = client.post(f"/api/teacher/courses/{ws['course_id']}/course-studio/jobs/{first_id}/retry", headers=headers)
    assert retry.status_code == 202 and retry.json()["id"] != first_id
    assert client.post(url + "/jobs", headers=headers, params=goals, json={"job_ids": [retry.json()["id"]]}).status_code == 200

@pytest.mark.parametrize("mode", ["fixed", "goals"])
def test_comparison_drafts_survive_partial_fill_poll_and_resume(client, db, teacher, paper_workspace, mode):
    ws = paper_workspace
    chapter = ws["ch1"]
    params = {"chapter_id": chapter, "category": "objective_practice", "mode": mode}
    opts = {"headers": teacher["headers"], "params": params}
    ids = ["generated", "legacy"]
    for qid, values in zip(ids, [{"A": False, "B": True}, {}], strict=True):
        _seed_question(
            db, instance_id=ws["course_id"], owner_id=teacher["id"], qid=qid, title=qid, kind="code_compare",
            prompt="判断一个整数是否非负。", chapter_ids=[chapter], kp_ids=[ws["kp1"]], status="draft",
            structure={"programs": {"A": "def solve(n): return n > 0", "B": "def solve(n): return n >= 0"},
                       "input": {"type": "integer"}},
            answer={"program": "B", "example": {"input": 0, **values}},
        )
    job = db.get(CourseStudioJob, "job")
    job.payload = {"chapter_id": chapter, "paper_mode": mode, "usage": "both"}
    job.status = "done"
    job.result = {"question_ids": ids, "created": 2, "requested": 5, "notes": ["仍缺 3 道"]}
    db.commit()
    paper = {"question_ids": [], "job_ids": ["job"], "state": {"round": {"pending": True, "requested": 5}}}
    url = ws["url"]
    assert client.put(url, **opts, json={"revision": 0, "paper": paper}).status_code == 200
    poll = client.post(url + "/jobs", **opts, json={"job_ids": ["job"]})
    resume = client.get(url, **opts)
    for response in (poll, resume):
        assert response.status_code == 200, response.text
        data = response.json()
        _assert_no_secret_leak(data, response.text)
        assert {q["id"]: q["needs_example_run"] for q in data["questions"]} == {"generated": False, "legacy": True}
        assert all(q["status"] == "draft" for q in data["questions"])
        assert data["jobs"][0]["result"]["question_ids"] == ids
    assert resume.json()["paper"] == paper


@pytest.mark.parametrize("mode", ["fixed", "goals"])
def test_save_practice_draft_moves_only_own_workspace_and_jobs(client, db, paper_workspace, teacher, admin_account, mode):
    ws = paper_workspace
    course, chapter = ws["course_id"], ws["ch1"]
    params = {"chapter_id": chapter, "category": "objective_practice", "mode": mode}
    url, headers = ws["url"], teacher["headers"]
    for qid in ("used", "new"):
        db.get(Question, qid).source = {"usage": "both"}
    db.get(CourseStudioJob, "job").payload = {"chapter_id": chapter, "usage": "both", "paper_mode": mode}
    db.commit()
    paper = {"job_ids": ["job"], "question_ids": ["new"] if mode == "goals" else ["new", "used"],
             "state": {"title": "草稿", "round": {"pending": True, "requested": 2}}}
    assert client.put(url, params=params, headers=headers, json={"revision": 0, "paper": paper}).status_code == 200
    create = f"/api/teacher/courses/{course}/activities"
    body = {"id": "draft-a", "kind": "practice", "title": "草稿", "chapter_id": chapter, "published": False,
            "practice_paper_revision": 1}
    if mode == "goals":
        body["practice_rules"] = {"goals": [{"knowledge_point_id": ws["kp1"], "total": 1, "by_kind": {}}]}
    else:
        body["question_ids"] = ["used"]
    assert client.post(create, headers=admin_account["headers"], json=body).status_code == 409
    assert client.post(create, headers=headers, json={**body, "practice_paper_revision": 2}).status_code == 409
    res = client.post(create, headers=headers, json=body)
    assert res.status_code == 201, res.text
    aid = res.json()["id"]
    assert not db.get(Activity, aid).content["published"]
    assert list(db.scalars(select(ActivityQuestion.question_id).filter_by(activity_id=aid))) == body.get("question_ids", [])
    old = client.get(url, headers=headers, params=params).json()
    assert old["paper"] is None and old["revision"] == 2
    assert client.put(url, params=params, headers=headers, json={"revision": 1, "paper": {**paper, "job_ids": []}}).status_code == 409
    assert client.post(url + "/jobs", params=params, headers=headers, json={"job_ids": ["job"]}).status_code == 404
    restored = client.get(url, params={**params, "activity_id": aid}, headers=headers).json()
    assert restored["paper"] == paper
    assert restored["jobs"][0]["status"] == "running"
    assert client.get(url, params={**params, "activity_id": aid}, headers=admin_account["headers"]).json()["paper"] is None

    if mode == "fixed":
        publish = f"{create}/{aid}"
        assert client.put(publish, headers=headers, json={"published": True}).status_code == 409
        bound = {**params, "activity_id": aid}
        paper["state"]["round"]["pending"] = False
        assert client.put(url, params=bound, headers=headers, json={"revision": 1, "paper": paper}).status_code == 200
        assert client.put(publish, headers=headers, json={"published": True}).status_code == 409
        paper["question_ids"] = ["used"]
        assert client.put(url, params=bound, headers=headers, json={"revision": 2, "paper": paper}).status_code == 200
        assert client.put(publish, headers=headers, json={"published": True}).status_code == 200
