"""Exercise the comparison upgrade in throwaway databases, including real legacy receipts."""

from datetime import UTC, datetime
import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
import sqlalchemy as sa

from app import config
from app.course_content.question_contracts import QuestionInput

_OLD = "fa261215aa02"
_STAMP = datetime(2026, 12, 15, tzinfo=UTC)
_STRUCTURE = {"programs": {"A": " x > 0 ", "B": "x >= 0"}, "min": -2, "max": 2}
_ANSWER = {"reference": "not x < 0", "program": "B", "witnesses": [{"input": 0, "A": False, "B": True}]}


def _alembic():
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    return cfg


def _seed(engine):
    command.upgrade(_alembic(), _OLD)
    with engine.begin() as conn:
        meta = sa.MetaData()
        meta.reflect(conn, only=["users", "course_instances", "classrooms", "questions", "question_secrets", "submissions"])
        tables = meta.tables
        conn.execute(tables["users"].insert(), [
            {"id": 1, "name": "t", "password_hash": "test", "role": "teacher"},
            {"id": 2, "name": "s", "password_hash": "test", "role": "student"},
        ])
        conn.execute(tables["course_instances"].insert().values(
            id=1, teacher_id=1, package_id="test", name="test", package_version="1", created_at=_STAMP,
        ))
        conn.execute(tables["classrooms"].insert().values(id=1, course_id=1, name="room", join_code="room", status="active"))
        _put(conn, tables, "legacy", "ready", _ANSWER)
        conn.execute(tables["submissions"].insert().values(
            id="attempt", user_id=2, classroom_id=1, question_id="legacy", idempotency_key="old-submit",
            mode="submit", status="accepted", answer={"program": "B", "input": 0}, feedback={"correct": True},
            practice_receipt={"stars": 3}, created_at=_STAMP, updated_at=_STAMP,
        ))
    return tables


def _put(conn, tables, qid, status, answer, structure=_STRUCTURE, kind="code_compare"):
    conn.execute(tables["questions"].insert().values(
        id=qid, course_instance_id=1, title=qid, kind=kind, prompt="判断非负数", options=[], samples=[],
        source={}, structure=structure, status=status, content_revision=6,
    ))
    conn.execute(tables["question_secrets"].insert().values(question_id=qid, answer=answer, hidden_cases=[]))


def _verify_upgrade(engine):
    tables = _seed(engine)
    current = {"input": {"type": "integer"}, "programs": {"A": "def solve(x):\n    return x", "B": "def solve(x):\n    return x + 1"}}
    with engine.begin() as conn:
        _put(conn, tables, "unfinished", "draft", None)
        _put(conn, tables, "blank", "draft", {"reference": ""})
        _put(conn, tables, "solved", "draft", _ANSWER)
        _put(conn, tables, "off", "disabled", {
            "reference": "x", "program": "A",
            "witnesses": [{"input": 0, "A": 0, "B": False}, {"input": 1, "A": 1, "B": True}],
        }, {"min": 0, "max": 1, "programs": {"A": "x", "B": "x > 0"}})
        _put(conn, tables, "current", "draft", {"program": "A", "example": {"input": 3}}, current)
        _put(conn, tables, "unrelated", "ready", True, None, "boolean")
        submission = conn.execute(sa.select(tables["submissions"])).one()
    command.upgrade(_alembic(), "head")
    command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        qs = {r.id: r for r in conn.execute(sa.select(tables["questions"]))}
        answers = {r.question_id: r.answer for r in conn.execute(sa.select(tables["question_secrets"]))}
        assert conn.execute(sa.select(tables["submissions"])).one() == submission
        assert conn.scalar(sa.select(tables["course_instances"].c.revision)) == 2
        assert qs["legacy"].status == "ready" and qs["solved"].status == "draft" and qs["off"].status == "disabled"
        assert qs["legacy"].structure == {
            "input": {"type": "integer", "min": -2, "max": 2},
            "programs": {"A": "def solve(x):\n    return x > 0", "B": "def solve(x):\n    return x >= 0"},
        }
        assert answers["legacy"] == answers["solved"] == {"program": "B", "example": _ANSWER["witnesses"][0]}
        assert answers["off"] == {"program": "A", "example": {"input": 0, "A": 0, "B": False}}
        assert answers["off"]["example"]["B"] is False and type(answers["off"]["example"]["A"]) is int
        assert answers["unfinished"] is answers["blank"] is None
        assert qs["unfinished"].status == qs["blank"].status == "draft"
        assert qs["current"].structure == current and answers["current"] == {"program": "A", "example": {"input": 3}}
        assert qs["current"].content_revision == qs["unrelated"].content_revision == 6 and answers["unrelated"] is True
        for qid in ("legacy", "unfinished", "blank", "solved", "off"):
            row = qs[qid]
            assert row.content_revision == 7 and row.source == {}
            QuestionInput.model_validate({
                "id": row.id, "title": row.title, "kind": row.kind, "prompt": row.prompt, "chapter_ids": [1],
                "structure": row.structure, "answer": answers[qid], "status": row.status,
            })
    with pytest.raises(RuntimeError, match="恢复升级前备份"):
        command.downgrade(_alembic(), _OLD)


@pytest.fixture
def comparison_db(tmp_path, monkeypatch):
    url = "sqlite:///" + str(tmp_path / "comparisons.db")
    monkeypatch.setattr(config, "DATABASE_URL", url)
    engine = sa.create_engine(url)
    yield engine
    engine.dispose()


def test_migrate_expressions_and_keep_history(comparison_db):
    _verify_upgrade(comparison_db)


def test_unsafe_or_incomplete_legacy_questions_block_all_changes(comparison_db):
    tables = _seed(comparison_db)
    with comparison_db.begin() as conn:
        _put(conn, tables, "unverified", "ready", None)
        _put(conn, tables, "unfinished", "draft", {"reference": "private_draft"})
        _put(conn, tables, "unexpected", "draft", None, {**_STRUCTURE, "programs": {"A": "abs(x)", "B": "x"}})
        _put(conn, tables, "wrong_domain", "ready", {**_ANSWER, "witnesses": [{"input": 9, "A": False, "B": True}]})
        _put(conn, tables, "same_output", "ready", {**_ANSWER, "witnesses": [{"input": 0, "A": True, "B": True}]})
    with pytest.raises(RuntimeError, match="迁移已停止") as error:
        command.upgrade(_alembic(), "head")
    assert "private_draft" not in str(error.value)
    for qid in ("unverified", "unfinished", "unexpected", "wrong_domain", "same_output"):
        assert qid in str(error.value)
    with comparison_db.connect() as conn:
        assert conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == _OLD
        assert conn.scalar(sa.select(tables["course_instances"].c.revision)) == 1
        questions, secrets = tables["questions"], tables["question_secrets"]
        assert conn.scalar(sa.select(questions.c.structure).where(questions.c.id == "legacy")) == _STRUCTURE
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "legacy")) == _ANSWER
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "unfinished")) == {"reference": "private_draft"}


@pytest.mark.skipif(not os.getenv("REBORN_TEST_DATABASE_URL"), reason="Requires isolated PostgreSQL")
def test_postgres_comparisons_upgrade(monkeypatch):
    url = sa.engine.make_url(os.environ["REBORN_TEST_DATABASE_URL"])
    assert url.get_backend_name() == "postgresql" and "reborn" in url.database.lower()
    schema = "reborn_comparisons_" + uuid4().hex
    admin = sa.create_engine(url)
    with admin.begin() as conn:
        conn.execute(sa.schema.CreateSchema(schema))
    isolated = url.update_query_dict({"options": "-csearch_path=" + schema})
    engine = sa.create_engine(isolated)
    try:
        monkeypatch.setattr(config, "DATABASE_URL", isolated.render_as_string(hide_password=False))
        _verify_upgrade(engine)
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        admin.dispose()

def test_single_probe_migration_preserves_original_edition_and_grades(comparison_db):
    engine = comparison_db
    tables = _seed(engine)
    command.upgrade(_alembic(), "fa261215aa03")
    tests = [{"id": "a", "input": -1, "expected": False}, {"id": "b", "input": 1, "expected": True}]
    structure = {"version": 2, "runner": "solve", "input": {"type": "integer"},
                 "programs": {"A": "def solve(x): return x > 0", "B": "def solve(x): return x >= 0"}}
    key = {"program": "B", "example": {"input": 0, "A": False, "B": True}}
    previous = {**key, "example": {**key["example"], "expected": True}, "verification": "old",
                "checks": [{"input": 2, "expected": True}]}
    with engine.begin() as conn:
        _put(conn, tables, "cases", "ready", previous, {**structure, "tests": tests})
        _put(conn, tables, "incomplete", "draft", None, {**structure, "tests": tests})
        conn.execute(tables["submissions"].update().values(question_id="cases"))
    command.upgrade(_alembic(), "head")
    meta = sa.MetaData()
    meta.reflect(engine, only=["question_versions", "questions", "question_secrets"], resolve_fks=False)
    with engine.connect() as conn:
        versions = meta.tables["question_versions"]
        old, new = conn.execute(sa.select(versions).where(versions.c.question_id == "cases").order_by(versions.c.revision))
        assert old.private_payload["answer"] == previous and old.public_payload["structure"]["tests"] == tests
        assert new.public_payload["structure"] == structure and new.private_payload["answer"] == key
        questions = meta.tables["questions"]
        for row in conn.execute(sa.select(questions).where(questions.c.id.in_(["incomplete", "cases"]))):
            assert row.structure == structure and row.definition_revision == 2
        secrets = meta.tables["question_secrets"]
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "cases")) == key
        assert conn.scalar(sa.select(tables["submissions"].c.practice_receipt)) == {"stars": 3}

def test_migrate_input_programs_keeps_prior_editions(comparison_db):
    engine = comparison_db
    tables = _seed(engine)
    command.upgrade(_alembic(), "fa261215aa03")
    structure = {"version": 2, "runner": "solve", "input": {"type": "integer"}, "setup": "",
                 "parameter": "x", "code": "result = x > 60", "goal": {"type": "bug", "rule": "pass_mark"}}
    key = {"witness": 60, "control": 59, "observed": {"actual": False},
           "control_observed": {"actual": False}, "verification": "old"}
    with engine.begin() as conn:
        _put(conn, tables, "bug", "ready", key, structure, "code_input")
        exception = {**structure, "goal": {"type": "exception", "error_type": "ZeroDivisionError"},
                     "code": "result = 100 // x"}
        _put(conn, tables, "exception", "ready", {**key, "witness": 0, "observed": {"error_type": "ZeroDivisionError"}},
             exception, "code_input")
        _put(conn, tables, "target", "ready", key, {**structure, "goal": {"type": "target", "expected": False}}, "code_input")
    command.upgrade(_alembic(), "head")
    meta = sa.MetaData()
    meta.reflect(engine, only=["question_versions"], resolve_fks=False)
    versions = meta.tables["question_versions"]
    with engine.connect() as conn:
        old, new, current = conn.execute(sa.select(versions).where(versions.c.question_id == "bug").order_by(versions.c.revision))
        assert old.public_payload["structure"] == structure and old.private_payload["answer"] == key
        assert new.public_payload["structure"]["goal"] == {"type": "bug", "reference": "data = x\nresult = data >= 60"}
        assert new.private_payload["answer"]["observed"] == {"actual": False, "reference": True}
        assert new.private_payload["answer"]["control_observed"] == {"actual": False, "reference": False}
        assert "verification" not in new.private_payload["answer"]
        secrets = tables["question_secrets"]
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "exception")) == {
            "witness": 0, "observed": {"error_type": "ZeroDivisionError"}}
        assert current.public_payload == new.public_payload
        assert current.private_payload["answer"] == {"witness": 60, "observed": {"actual": False, "reference": True}}
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "bug")) == current.private_payload["answer"]
        assert conn.scalar(sa.select(secrets.c.answer).where(secrets.c.question_id == "target")) == {
            "witness": 60, "observed": {"actual": False}}

def test_program_design_migration_keeps_existing_subtypes_and_revisions(comparison_db):
    engine = comparison_db
    tables = _seed(engine)
    command.upgrade(_alembic(), "fa261215aa03")
    with engine.begin() as conn:
        for key in ("generic", "typed"):
            _put(conn, tables, key, "draft", None, None, "python")
        q = tables["questions"]
        conn.execute(q.update().where(q.c.id == "generic").values(source={"difficulty": "难"}))
        conn.execute(q.update().where(q.c.id == "typed").values(source={"coding_type": "debug"}))
    command.upgrade(_alembic(), "fa261217aa01")
    with engine.begin() as conn:
        chapters = sa.Table("chapters", sa.MetaData(), autoload_with=conn)
        papers = sa.Table("course_studio_papers", sa.MetaData(), autoload_with=conn)
        conn.execute(chapters.insert().values(
            id=1, stable_id="c", course_instance_id=1, course_id=43, title="章", order_index=1,
        ))
        for space, state in [
            ("fixed", {"fixedTarget": {"total": 10, "preset": "code", "by_kind": {}}}),
            ("goals", {"fillPreset": "single_tf", "fillRatios": {"single": 80, "true_false": 20}}),
            ("assessment", {"quotas": {"design": 2, "unspecified": 1}}),
        ]:
            conn.execute(papers.insert().values(
                course_instance_id=1, teacher_id=1, chapter_id=1, activity_key="", workspace=space,
                revision=1, paper={"state": state, "question_ids": ["generic"], "job_ids": []},
            ))
    command.upgrade(_alembic(), "head")
    versions = sa.Table("question_versions", sa.MetaData(), autoload_with=engine)
    with engine.connect() as conn:
        assert conn.scalar(sa.select(q.c.source).where(q.c.id == "generic")) == {"difficulty": "难", "coding_type": "design"}
        assert conn.scalar(sa.select(q.c.source).where(q.c.id == "typed")) == {"coding_type": "debug"}
        old, new = conn.execute(sa.select(versions).where(versions.c.question_id == "generic").order_by(versions.c.revision))
        assert "coding_type" not in old.public_payload["source"]
        assert new.private_payload["source"]["coding_type"] == new.public_payload["source"]["coding_type"] == "design"
        assert new.public_payload["content_revision"] == old.public_payload["content_revision"]

        drafts = {row.workspace: row.paper for row in conn.execute(sa.select(papers))}
        target = drafts["fixed"]["state"]["fixedTarget"]
        assert drafts["fixed"]["question_ids"] == ["generic"]
        assert target["total"] == 10 and target["preset"] == "custom"
        assert target["custom"]["code_order"] == target["custom"]["code_compare"] == 50
        assert drafts["goals"]["state"] == {"fillPreset": "custom", "fillRatios": {"single": 80, "true_false": 20}}
        assert drafts["assessment"]["state"]["quotas"] == {"design": 3}
