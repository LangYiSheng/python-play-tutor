# Test sources and hermetic env must be configured before application module constants are loaded.
# ruff: noqa: E402
import os

_PRESERVED_REBORN_ENV = frozenset({
    "REBORN_TEST_DATABASE_URL",
    "REBORN_LIVE_GO_JUDGE_URL",
    "REBORN_GO_JUDGE_AUTH_TOKEN",
    "REBORN_COURSE_ROOT",
})
for _env_key in [k for k in os.environ if k.startswith("REBORN_") and k not in _PRESERVED_REBORN_ENV]:
    os.environ.pop(_env_key, None)
os.environ.setdefault("REBORN_DATABASE_URL", "sqlite:///:memory:")

from course_fixtures import create_test_class
import pytest
from source_fixtures import configure_test_sources

configure_test_sources()

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.db import Base, get_db
from app.main import app
from app.models import User
from app.content_relations import (activity_questions, set_activity_questions, set_material_chapters, set_question_chapters)
from app.auth import hash_password, issue
from fixture_seed import seed
from app.world_config import load_world_config


def make_material(db, *, chapter_ids=None, **fields):
    """Author a test material through the same structured association as production."""
    from app.models import Material
    item = Material(**fields)
    db.add(item)
    db.flush()
    set_material_chapters(db, item.id, chapter_ids or [])
    return item


def make_question(db, *, chapter_ids, activity_id=None, **fields):
    from app.models import Question
    item = Question(status="ready", **fields)
    db.add(item)
    db.flush()
    set_question_chapters(db, item.id, chapter_ids)
    if activity_id:
        set_activity_questions(db, activity_id, [q.id for q in activity_questions(db, activity_id)] + [item.id])
    return item


def move_player(client, headers, classroom_id, map_key, tile_x, tile_y, direction="down"):
    """Use actual configured portals before a test moves within its destination map."""
    response = client.get(f"/api/world?classroom_id={classroom_id}", headers=headers)
    assert response.status_code == 200, response.text
    current = response.json()["player"]["map_key"]
    if current != map_key:
        portal = next(item for item in load_world_config()["portals"] if item["from"]["map_key"] == current and item["to"]["map_key"] == map_key)
        source = {key: portal["from"][key] for key in ("map_key", "tile_x", "tile_y")}
        response = client.put("/api/world/position", json={"classroom_id": classroom_id, **source, "direction": direction}, headers=headers)
        assert response.status_code == 200, response.text
        response = client.post("/api/world/transition", json={"classroom_id": classroom_id, "portal_id": portal["id"]}, headers=headers)
        assert response.status_code == 200, response.text
    response = client.put("/api/world/position", json={"classroom_id": classroom_id, "map_key": map_key, "tile_x": tile_x, "tile_y": tile_y,
                                                      "direction": direction}, headers=headers)
    assert response.status_code == 200, response.text
    return response


@pytest.fixture(scope="session")
def seeded_database():
    """Build immutable synthetic content once, never share a test's mutable state."""
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with sessionmaker(engine, expire_on_commit=False)() as session:
        seed(session)
    yield engine
    engine.dispose()


@pytest.fixture
def database_factory(seeded_database):
    engines = []

    def create_database():
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        engines.append(engine)
        source, target = seeded_database.raw_connection(), engine.raw_connection()
        try:
            source.driver_connection.backup(target.driver_connection)
        finally:
            source.close()
            target.close()
        return engine

    yield create_database
    for engine in engines:
        engine.dispose()


@pytest.fixture
def db(database_factory):
    with sessionmaker(database_factory(), expire_on_commit=False)() as session:
        @event.listens_for(session, "before_flush")
        def attach_test_content(session, flush_context, instances):
            """Synthetic unit-test authoring keeps stable fixture IDs in one course.

            Real import/migration tests never set this marker and retain sources.
            This does not change application authorization or HTTP request scope.
            """
            from fixture_instances import CONTENT_MODELS
            from app.models import Npc
            from uuid import uuid4
            key = session.info.get("fixture_course_instance_id")
            if key is None:
                return
            for row in session.new:
                if isinstance(row, CONTENT_MODELS) and row.course_instance_id is None:
                    row.course_instance_id = key
                    row.stable_id = row.stable_id or str(row.key if isinstance(row, Npc) else row.id or uuid4().hex)
        yield session


@pytest.fixture
def client(db):
    def override():
        yield db

    app.dependency_overrides[get_db] = override
    client = TestClient(app, raise_server_exceptions=True)
    yield client
    client.close()
    app.dependency_overrides.clear()


@pytest.fixture
def run_jobs(db):
    """Drive queued background work the way the lifecycle worker would.

    Tests use the request's own session, so no second connection to a throwaway database.
    """
    from app.narration import jobs

    def drive():
        jobs.drain(db)

    return drive


_STUDENT_PASSWORD_HASH = hash_password("student-password-123")
_ADMIN_PASSWORD_HASH = hash_password("staff-admin-password")
_TEACHER_PASSWORD_HASH = hash_password("teacher-password-123")


def make_student_account(db, student_id, name):
    row = User(student_id=student_id, name=name, role="student", password_hash=_STUDENT_PASSWORD_HASH)
    db.add(row)
    db.commit()
    token = issue(db, row)["access_token"]
    return {"id": row.id, "student_id": row.student_id, "headers": {"Authorization": "Bearer " + token}}


@pytest.fixture
def student(db):
    return make_student_account(db, "72953879102235", "学生")


@pytest.fixture
def admin_account(db):
    row = User(student_id="000001", name="管理员", role="admin", password_hash=_ADMIN_PASSWORD_HASH)
    db.add(row)
    db.flush()
    return {"id": row.id, "headers": {"Authorization": "Bearer " + issue(db, row)["access_token"]}}


@pytest.fixture
def teacher(db):
    row = User(student_id="1748881331821", name="教师", role="teacher", password_hash=_TEACHER_PASSWORD_HASH)
    db.add(row)
    db.commit()
    token = issue(db, row)["access_token"]
    return {"id": row.id, "student_id": row.student_id, "headers": {"Authorization": "Bearer " + token}}


@pytest.fixture
def classroom(client, db, teacher, student):
    course = client.post("/api/teacher/courses", json={"name": "测试课程"}, headers=teacher["headers"]).json()
    result = client.post(f"/api/teacher/courses/{course['id']}/classrooms", json={"name": "测试班级"}, headers=teacher["headers"])
    assert result.status_code == 201, result.text
    classroom = result.json()
    instance = bind_test_course(db, classroom["id"])
    db.info["fixture_course_instance_id"] = instance.id
    assert client.post("/api/classrooms/join", json={"join_code": classroom["join_code"]}, headers=student["headers"]).status_code == 200
    for chapter in (179, 180):
        assert (
            client.put(
                f"/api/teacher/classrooms/{classroom['id']}/releases/{chapter}",
                json={"status": "published"},
                headers=teacher["headers"],
            ).status_code
            == 200
        )
    return classroom


def bind_test_course(db, classroom_id):
    """Move explicitly synthetic fixture definitions into a test course namespace."""
    from fixture_instances import CONTENT_MODELS
    from app.models import Npc
    from fixture_instances import configure_fixture_world
    from app.course_instances import classroom_course
    instance = classroom_course(db, classroom_id)
    instance.package_id = "synthetic-test"
    db.add(instance)
    db.flush()
    for model in CONTENT_MODELS:
        for row in db.scalars(select(model).where(model.course_instance_id.is_(None))):
            row.course_instance_id = instance.id
            row.stable_id = str(row.key if isinstance(row, Npc) else row.id)
    configure_fixture_world(db, instance)
    db.commit()
    return instance


def copy_fixture_course(db, source_classroom_id, target_classroom_id):
    """Copy test definitions through the real mapper, deliberately excluding progress."""
    from copy import deepcopy
    from fixture_instances import CONTENT_MODELS, classroom_course
    from fixture_instances import _clone_rows, _relations
    from app.course_exchange_models import CoursePackageState
    from app.models import ChapterRelease, Classroom
    source = classroom_course(db, source_classroom_id)
    target_class = db.get(Classroom, target_classroom_id)
    source_class = db.get(Classroom, source_classroom_id)
    instance = target_class.course
    instance.package_id, instance.package_version, instance.name = source.package_id, source.package_version, source.name
    instance._teacher_id = target_class.teacher_id
    db.add(instance)
    db.flush()
    sources = {model: [row for row in db.scalars(select(model).where(model.course_instance_id == source.id))
                      if not hasattr(row, "owner_id") or row.owner_id in {None, source_class.teacher_id}]
               for model in CONTENT_MODELS}
    maps = _clone_rows(db, instance, sources)
    _relations(db, maps)
    for release in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id == source_classroom_id)):
        if release.chapter_id in maps["chapter"]:
            db.add(ChapterRelease(classroom_id=target_classroom_id, chapter_id=maps["chapter"][release.chapter_id], status=release.status,
                opens_at=release.opens_at))
    state = db.get(CoursePackageState, source.id)
    if state:
        db.add(CoursePackageState(course_instance_id=instance.id, configuration=deepcopy(state.configuration)))
    db.commit()
    return maps


@pytest.fixture
def legacy_classroom(client, db, teacher, student):
    """Unmigrated data is only for explicit source/migration tests, never live reads."""
    from app.models import ChapterRelease
    classroom = create_test_class(client, json={"name": "Legacy test"}, headers=teacher["headers"]).json()
    client.post("/api/classrooms/join", json={"join_code": classroom["join_code"]}, headers=student["headers"])
    db.add_all([ChapterRelease(classroom_id=classroom["id"], chapter_id=key, status="published") for key in (179, 180)])
    db.commit()
    return classroom


@pytest.fixture
def branching_course(db, teacher):
    """Test-only course for graph, scheduling and Judge contracts; never seeded."""
    import json
    import os
    from pathlib import Path
    from app.models import Activity, KnowledgePoint, QuestDefinition, Question, QuestionSecret, StoryDefinition
    from fixture_content import load_content
    from sqlalchemy import select

    spec = json.loads((Path(__file__).parent / "fixtures/branching_course.json").read_text(encoding="utf-8"))
    for source in spec["activities"]:
        fields = {key: source[key] for key in ("id", "chapter_id", "title", "kind", "npc_key", "assistant_allowed", "content")}
        ids = [point.id for point in db.scalars(select(KnowledgePoint).where(KnowledgePoint.chapter_id == source["chapter_id"]))
               if set(point.content.get("page_refs", [])) & set(source.get("knowledge_point_pages", []))]
        fields["content"] = {**{key: value for key, value in fields["content"].items() if key != "question_ids"}, "knowledge_point_ids": [1844] if source["id"] == "ch2-code" else ids}
        if source["kind"] == "practice":
            fields["content"].update(required=False, practice_kind="programming" if source["id"] == "ch2-code" else "objective")
        item = db.get(Activity, source["id"])
        if not item:
            item = Activity(**fields, owner_id=teacher["id"])
            db.add(item)
        else:
            for key, value in fields.items():
                setattr(item, key, value)
            item.owner_id = teacher["id"]
        db.flush()
    db.flush()
    question_specs = {q["id"]: q for q in load_content()["questions"]}
    problems = {"course-" + str(p["id"]): p for p in json.loads((Path(os.environ["REBORN_COURSE_ROOT"]) / "json/course_problem.json").read_text(encoding="utf-8"))}
    for activity in spec["activities"]:
        for key in activity["content"]["question_ids"]:
            if db.get(Question, key) is None:
                if key in question_specs:
                    source = question_specs[key]
                    question = make_question(db, id=key, chapter_ids=[activity["chapter_id"]],
                        title=source["title"], kind=source["kind"], prompt=source["prompt"],
                        options=source["options"], samples=source.get("samples", []), source=source.get("source", {}))
                    secret = QuestionSecret(question_id=question.id, answer=source["answer"], hidden_cases=source.get("hidden_cases", []))
                else:
                    source = problems[key]
                    question = make_question(db, id=key, chapter_ids=[activity["chapter_id"]], title=source["title"],
                        kind="python", prompt=source["statement_markdown"], options=[], samples=source["samples"], source={"reviewed": True})
                    secret = QuestionSecret(question_id=question.id, answer=None, hidden_cases=[
                        {"input": case["input"], "expected_output": case["expected_output"]}
                        for case in source["test_cases"] if not case.get("is_sample")])
                db.add(secret)
        set_activity_questions(db, activity["id"], activity["content"]["question_ids"])
    quest = spec["quest"]
    story_id = "test-branching-flow"
    entries, nodes = {}, []
    for goal in quest["nodes"]:
        if goal["type"] not in {"TALK_TO_NPC", "PLAY_DIALOGUE", "REPORT_BACK"}:
            continue
        if goal["type"] == "PLAY_DIALOGUE":
            goal["dialogue_id"] = f"story:{story_id}:{goal['id']}"
        entries.setdefault(goal["target"], []).append({"when": {"goal_ready": goal["id"]}, "node": goal["id"]})
        node = {"id": goal["id"], "type": "dialogue", "speaker_npc_id": goal["target"], "text": "测试检查点", "checkpoint": goal["id"]}
        if goal.get("choices"):
            node["choices"] = [{**choice, "next": "end"} for choice in goal["choices"]]
        else:
            node["next"] = "end"
        nodes.append(node)
    nodes.append({"id": "end", "type": "end"})
    db.add(StoryDefinition(id=story_id, chapter_id=quest["chapter_id"], quest_id=quest["id"], content={
        "schema_version": 1, "mode": "task", "priority": -10, "bindings": {}, "entries": entries, "nodes": nodes}))
    db.add(QuestDefinition(id=quest["id"], chapter_id=quest["chapter_id"], title=quest["title"],
                           owner_id=teacher["id"], definition=quest))
    db.commit()
    return quest
def read_activity(client, headers, classroom_id, activity_id):
    payload = client.get(f"/api/activities/{activity_id}?classroom_id={classroom_id}", headers=headers).json()
    for resource in payload["resources"]:
        if resource["required"] and resource["material"]["kind"] != "video":
            for page in resource["material"]["pages"]:
                response = client.post(f"/api/activities/{activity_id}/progress", headers=headers,
                    json={"classroom_id": classroom_id, "material_id": resource["material_id"], "page_no": page["page_no"]})
                assert response.status_code == 200, response.text


def stage_server_submission(db, student, classroom, *, key="server-judge-test", code="print(input())"):
    """Seed a historical/server queue job independently of the browser practice API."""
    from app.models import Activity, Question
    from app.practice import public_submission, stage_submission
    row = stage_submission(db, db.get(User, student["id"]), classroom["id"], db.get(Activity, "ch2-code"),
                           db.get(Question, "course-476"), None, code, key, "submit")
    db.commit()
    return public_submission(row)
