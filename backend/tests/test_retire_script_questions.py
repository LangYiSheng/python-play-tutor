"""Replay script retirement only against private, disposable test databases."""

from datetime import UTC, datetime
import os
from pathlib import Path
from shutil import copyfile
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config

from app import config

_OLD = "fa261214aa02"
_STRUCTURE = "fa261215aa01"
_STAMP = datetime(2026, 12, 15, tzinfo=UTC)


def _alembic():
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    return cfg


@pytest.fixture(scope="module")
def old_database(tmp_path_factory):
    path = tmp_path_factory.mktemp("old_practice") / "previous.db"
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(config, "DATABASE_URL", "sqlite:///" + str(path))
        command.upgrade(_alembic(), _OLD)
    return path


@pytest.fixture
def practice_db(tmp_path, old_database, monkeypatch):
    url = "sqlite:///" + str(copyfile(old_database, tmp_path / "upgrade.db"))
    monkeypatch.setattr(config, "DATABASE_URL", url)
    engine = sa.create_engine(url)

    @sa.event.listens_for(engine, "connect")
    def foreign_keys(dbapi_connection, _):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    yield engine, _populate(engine)
    engine.dispose()


def _populate(engine):
    with engine.begin() as conn:
        meta = sa.MetaData()
        meta.reflect(conn)

        def put(table_name, **values):
            conn.execute(meta.tables[table_name].insert().values(**values))

        put("users", id=1, name="t", password_hash="test", role="teacher")
        put("users", id=2, name="s", password_hash="test", role="student")
        put("course_instances", id=1, teacher_id=1, package_id="test", name="test", package_version="1", created_at=_STAMP)
        put("classrooms", id=1, course_id=1, name="room", join_code="room", status="active")
        put("chapters", id=1, title="章", order_index=1, course_id=43, course_instance_id=1)
        for point in (1, 2):
            put("knowledge_points", id=point, course_instance_id=1, chapter_id=1, title=f"点{point}", content={})
        _question(conn, meta, "keep", "fill")
        put("activities", id="practice", chapter_id=1, title="练习", kind="practice", assistant_allowed=True,
            content={"practice_kind": "objective", "published": True}, course_instance_id=1, owner_id=1)
    return meta


def _question(conn, meta, qid, kind="interactive"):
    conn.execute(meta.tables["questions"].insert().values(
        id=qid, course_instance_id=1, title=qid, kind=kind, prompt="题", options=[], samples=[],
        source={}, status="ready", interactive={"html": "x", "js": "x"} if kind == "interactive" else None,
    ))
    conn.execute(meta.tables["question_secrets"].insert().values(question_id=qid, answer="A", hidden_cases=[]))
    conn.execute(meta.tables["question_chapters"].insert().values(question_id=qid, chapter_id=1))
    conn.execute(meta.tables["question_knowledge_points"].insert().values(question_id=qid, knowledge_point_id=1))


def _goals(conn, meta, *goals):
    conn.execute(meta.tables["activities"].update().values(content={
        "practice_kind": "objective", "published": True, "practice_rules": {"goals": list(goals)},
    }))


def _paper(conn, meta, ids, mode, state):
    conn.execute(meta.tables["course_studio_papers"].insert().values(
        course_instance_id=1, chapter_id=1, teacher_id=1, activity_key="", workspace=mode, revision=4,
        paper={"question_ids": ids, "state": state, "job_ids": []},
    ))


def _column_names(conn):
    return {c["name"] for c in sa.inspect(conn).get_columns("questions")}


def test_empty_and_repeat_upgrade_preserve_unrelated_records(practice_db):
    engine, meta = practice_db
    with engine.begin() as conn:
        conn.execute(meta.tables["question_exposures"].insert().values(
            user_id=2, course_instance_id=1, question_id="keep", first_seen_at=_STAMP,
        ))
    for _ in range(2):
        command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        assert "structure" in _column_names(conn) and "interactive" not in _column_names(conn)
        assert conn.exec_driver_sql("SELECT revision FROM course_instances").scalar_one() == 1
        assert conn.exec_driver_sql("SELECT question_id FROM question_exposures").scalar_one() == "keep"
        if conn.dialect.name == "sqlite":
            assert not conn.exec_driver_sql("PRAGMA foreign_key_check").all()
    command.downgrade(_alembic(), _STRUCTURE)
    with engine.connect() as conn:
        assert "interactive" in _column_names(conn)


def test_removes_only_unused_scripts_and_preserves_demand_and_work(practice_db):
    engine, meta = practice_db
    goal = {"knowledge_point_id": 1, "total": 0, "by_kind": {"interactive": 1, "fill": 1}}
    with engine.begin() as conn:
        _question(conn, meta, "unused")
        _question(conn, meta, "alternative", "boolean")
        _goals(conn, meta, goal)
        _paper(conn, meta, ["keep"], "fixed", {"title": "继续编辑", "quotas": {"interactive": 1, "fill": 1}})
        _paper(conn, meta, [], "goals", {"goalsMap": {"1": {**goal, "reserve": 2}}})
    command.upgrade(_alembic(), "head")
    command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        assert set(conn.exec_driver_sql("SELECT id FROM questions").scalars()) == {"keep", "alternative"}
        for name in ("question_secrets", "question_chapters", "question_knowledge_points"):
            assert set(conn.scalars(sa.select(meta.tables[name].c.question_id))) == {"keep", "alternative"}
        assert conn.exec_driver_sql("SELECT revision FROM course_instances").scalar_one() == 2
        content = conn.scalar(sa.select(meta.tables["activities"].c.content))
        assert content["practice_rules"]["goals"] == [{"knowledge_point_id": 1, "total": 2, "by_kind": {"fill": 1}}]
        papers = {r.workspace: r for r in conn.execute(sa.select(meta.tables["course_studio_papers"]))}
        assert papers["fixed"].revision == papers["goals"].revision == 5
        assert papers["fixed"].paper["question_ids"] == ["keep"]
        assert papers["fixed"].paper["state"] == {
            "title": "继续编辑", "quotas": {"fill": 1}, "fixedTarget": {"total": 2, "by_kind": {"fill": 1}},
        }
        assert papers["goals"].paper["state"]["goalsMap"]["1"] == {
            "knowledge_point_id": 1, "total": 2, "by_kind": {"fill": 1}, "reserve": 2,
        }
        if conn.dialect.name == "sqlite":
            assert not conn.exec_driver_sql("PRAGMA foreign_key_check").all()


def _round(conn, meta, rid, items, *, completed=False, arena=False):
    conn.execute(meta.tables["practice_rounds"].insert().values(
        id=rid, user_id=2, classroom_id=1, activity_id=None if arena else "practice", chapter_id=1,
        mode="arena" if arena else "standard", status="completed" if completed else "in_progress",
        total_count=len(items), correct_count=sum(status == "accepted" for _, status in items),
        started_at=_STAMP, completed_at=_STAMP if completed else None, stars_earned=3 if completed else 0,
        grants_stars=not arena, filters={"kinds": ["boolean", "interactive", "fill"], "chapter_ids": [1]} if arena else {},
    ))
    for index, (qid, status) in enumerate(items):
        conn.execute(meta.tables["practice_round_items"].insert().values(
            round_id=rid, position=index, slot_index=index, question_id=qid, status=status, created_at=_STAMP,
        ))


def _assert_retirement(engine, meta):
    t = meta.tables
    history = {"submitted", "answered", "inline"}
    with engine.begin() as conn:
        for qid in ("fixed", "seen", "pending", "draft", *sorted(history)):
            _question(conn, meta, qid)
        _question(conn, meta, "other", "boolean")
        conn.execute(t["activities"].insert().values(
            id="empty", chapter_id=1, title="旧练习", kind="practice", assistant_allowed=True,
            content={"practice_kind": "objective", "published": True}, course_instance_id=1, owner_id=1,
        ))
        for i, qid in enumerate(("fixed", "other", "submitted", "keep")):
            conn.execute(t["activity_questions"].insert().values(activity_id="practice", question_id=qid, order_index=i))
        conn.execute(t["activity_questions"].insert().values(activity_id="empty", question_id="fixed", order_index=0))
        _paper(conn, meta, ["other", "draft", "keep"], "fixed", {"title": "草稿", "fixedTarget": {"total": 3}})
        for qid in ("keep", "seen"):
            conn.execute(t["question_exposures"].insert().values(
                user_id=2, course_instance_id=1, question_id=qid, first_seen_at=_STAMP,
            ))
        conn.execute(t["submissions"].insert().values(
            id="submit", user_id=2, classroom_id=1, activity_id="practice", question_id="submitted", idempotency_key="old",
            mode="submit", status="wrong_answer", answer={"value": 3}, feedback={"correct": False}, practice_receipt={"stars": 1},
            created_at=_STAMP, updated_at=_STAMP,
        ))
        conn.execute(t["materials"].insert().values(
            id=1, title="材料", kind="text", content={}, status="ready", created_at=_STAMP, course_instance_id=1,
        ))
        conn.execute(t["material_exercise_attempts"].insert().values(
            id="attempt", user_id=2, classroom_id=1, chapter_id=1, material_id=1, after_page_no=1, question_id="inline",
            idempotency_key="first", attempt_no=1, answer="A", is_correct=True, feedback={}, receipt={"ok": True}, created_at=_STAMP,
        ))
        _round(conn, meta, "finished", [("answered", "accepted")], completed=True)
        conn.execute(t["task_star_bests"].insert().values(
            user_id=2, classroom_id=1, chapter_id=1, task_key="practice", task_kind="objective", best_stars=3,
            best_accuracy=100, best_evidence_id="finished", updated_at=_STAMP,
        ))
        _round(conn, meta, "active", [
            ("keep", "accepted"), ("pending", "unanswered"), ("fixed", "unanswered"), ("other", "unanswered"),
        ])
        _round(conn, meta, "arena", [("other", "unanswered")], arena=True)
        evidence = {name: conn.execute(sa.select(t[name])).one() for name in (
            "submissions", "material_exercise_attempts", "task_star_bests",
        )}
        rounds, items = t["practice_rounds"], t["practice_round_items"]
        finished = conn.execute(sa.select(rounds).where(rounds.c.id == "finished")).one()
        finished_item = conn.execute(sa.select(items).where(items.c.round_id == "finished")).one()
        active_ids = dict(conn.execute(sa.select(items.c.question_id, items.c.id).where(items.c.round_id == "active")).all())

    command.upgrade(_alembic(), "head")
    command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        assert "structure" in _column_names(conn) and "interactive" not in _column_names(conn)
        # Reflect the new question columns, as the previous table object still includes interactive.
        questions = sa.Table("questions", sa.MetaData(), autoload_with=conn, resolve_fks=False)
        rows = {row.id: row for row in conn.execute(sa.select(questions))}
        assert set(rows) == {"keep", "other", *history}
        for qid in history:
            q = rows[qid]
            assert q.kind == "retired" and q.status == "disabled" and q.deleted_at is not None
            assert q.title != qid and q.prompt != "题" and not q.structure
        for name in ("question_secrets", "question_chapters", "question_knowledge_points"):
            assert set(conn.scalars(sa.select(t[name].c.question_id))) == {"keep", "other"}
        assert conn.scalar(sa.select(t["question_exposures"].c.question_id)) == "keep"
        links = t["activity_questions"]
        assert conn.execute(sa.select(links.c.activity_id, links.c.question_id, links.c.order_index).order_by(links.c.order_index)).all() == [
            ("practice", "other", 0), ("practice", "keep", 1),
        ]
        activities = {r.id: r.content for r in conn.execute(sa.select(t["activities"]))}
        assert activities["practice"]["published"] is True and activities["empty"]["published"] is False
        draft = conn.execute(sa.select(t["course_studio_papers"])).one()
        assert draft.revision == 5 and draft.paper["question_ids"] == ["other", "keep"]
        assert draft.paper["state"] == {"title": "草稿", "fixedTarget": {"total": 3}}
        for name, before in evidence.items():
            assert conn.execute(sa.select(t[name])).one() == before
        by_id = {row.id: row for row in conn.execute(sa.select(rounds))}
        assert by_id["finished"] == finished
        assert conn.execute(sa.select(items).where(items.c.round_id == "finished")).one() == finished_item
        active = by_id["active"]
        assert (active.status, active.total_count, active.correct_count) == ("in_progress", 2, 1)
        kept = conn.execute(sa.select(items).where(items.c.round_id == "active").order_by(items.c.position))
        assert [(i.id, i.question_id, i.status, i.position, i.slot_index) for i in kept] == [
            (active_ids["keep"], "keep", "accepted", 0, 0), (active_ids["other"], "other", "unanswered", 1, 1),
        ]
        assert by_id["arena"].filters == {"kinds": ["boolean", "fill"], "chapter_ids": [1]}
        if conn.dialect.name == "sqlite":
            assert not conn.exec_driver_sql("PRAGMA foreign_key_check").all()


def test_retirement_repairs_practice_and_keeps_history(practice_db):
    _assert_retirement(*practice_db)


@pytest.mark.parametrize("answered", [False, True])
def test_abandon_without_awards_if_old_item_was_answered_or_no_pending_items_remain(practice_db, answered):
    engine, meta = practice_db
    rounds, items = meta.tables["practice_rounds"], meta.tables["practice_round_items"]
    with engine.begin() as conn:
        _question(conn, meta, "old")
        pairs = [("old", "wrong"), ("keep", "unanswered")] if answered else [("keep", "accepted"), ("old", "unanswered")]
        _round(conn, meta, "active", pairs)
        first = conn.execute(sa.select(items).where(items.c.position == 0)).one()
    command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        row = conn.execute(sa.select(rounds)).one()
        assert row.status == "abandoned" and row.stars_earned == 0
        assert not conn.execute(sa.select(meta.tables["task_star_bests"])).all()
        assert conn.execute(sa.select(items).where(items.c.id == first.id)).one() == first
        old = conn.exec_driver_sql("SELECT kind FROM questions WHERE id='old'").scalar_one_or_none()
        assert old == ("retired" if answered else None)
        if not answered:
            assert row.total_count == row.correct_count == 1
            assert conn.execute(sa.select(items)).one() == first
        assert not conn.exec_driver_sql("PRAGMA foreign_key_check").all()


@pytest.mark.parametrize(("case", "message"), [
    ("assessment", "测验|boss"),
    ("untyped", "活动 practice"),
    ("overlap", "活动 practice"),
    ("exam", "活动 practice"),
])
def test_conflict_blocks_all_cleanup_and_preserves_the_migration_head(practice_db, case, message):
    _assert_conflict(*practice_db, case, message)


def _assert_conflict(engine, meta, case, message):
    command.upgrade(_alembic(), _STRUCTURE)
    with engine.begin() as conn:
        _question(conn, meta, "unused")
        _question(conn, meta, "held")
        if case == "untyped":
            _goals(conn, meta, {"knowledge_point_id": 1, "total": 2})
        if case == "overlap":
            conn.execute(meta.tables["question_knowledge_points"].insert().values(question_id="keep", knowledge_point_id=2))
            _goals(conn, meta, {"knowledge_point_id": 1, "by_kind": {"interactive": 1}},
                   {"knowledge_point_id": 2, "by_kind": {"fill": 1}})
        if case in {"exam", "assessment"}:
            conn.execute(meta.tables["activities"].insert().values(
                id="boss", chapter_id=1, title="测验", kind="assessment", assistant_allowed=False, content={}, course_instance_id=1,
            ))
            conn.execute(meta.tables["activity_questions"].insert().values(
                activity_id="boss", question_id="keep" if case == "exam" else "held", order_index=0,
            ))
            if case == "exam":
                _goals(conn, meta, {"knowledge_point_id": 1, "by_kind": {"interactive": 1}})
    with pytest.raises(RuntimeError, match=message):
        command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == _STRUCTURE
        assert "interactive" in _column_names(conn)
        assert conn.exec_driver_sql("SELECT COUNT(*) FROM question_secrets").scalar_one() == 3
        assert conn.exec_driver_sql("SELECT COUNT(*) FROM questions").scalar_one() == 3
        assert conn.exec_driver_sql("SELECT revision FROM course_instances").scalar_one() == 1
        if case in {"exam", "overlap"}:
            assert "interactive" in conn.scalar(sa.select(meta.tables["activities"].c.content).where(
                meta.tables["activities"].c.id == "practice"))["practice_rules"]["goals"][0]["by_kind"]

def test_removes_zero_minimum_and_does_not_reduce_explicit_totals(practice_db):
    engine, meta = practice_db
    with engine.begin() as conn:
        _goals(conn, meta, {"knowledge_point_id": 1, "total": 1, "by_kind": {"interactive": 0}})
        _paper(conn, meta, ["keep"], "fixed", {
            "quotas": {"interactive": 0, "fill": 1}, "fixedTarget": {"total": 8, "by_kind": {"interactive": 2}},
        })
    command.upgrade(_alembic(), "head")
    with engine.connect() as conn:
        content = conn.scalar(sa.select(meta.tables["activities"].c.content))
        assert content["practice_rules"]["goals"] == [{"knowledge_point_id": 1, "total": 1, "by_kind": {}}]
        draft = conn.scalar(sa.select(meta.tables["course_studio_papers"].c.paper))
        assert draft["state"] == {"quotas": {"fill": 1}, "fixedTarget": {"total": 8, "by_kind": {}}}

@pytest.mark.skipif(not os.getenv("REBORN_TEST_DATABASE_URL"), reason="Requires isolated PostgreSQL")
def test_postgres_blocks_assessment_then_preserves_history(monkeypatch):
    url = sa.engine.make_url(os.environ["REBORN_TEST_DATABASE_URL"])
    assert url.get_backend_name() == "postgresql" and "reborn" in url.database.lower()
    schema = "reborn_retire_" + uuid4().hex
    admin = sa.create_engine(url)
    with admin.begin() as conn:
        conn.execute(sa.schema.CreateSchema(schema))
    isolated = url.update_query_dict({"options": "-csearch_path=" + schema})
    engine = sa.create_engine(isolated)
    try:
        monkeypatch.setattr(config, "DATABASE_URL", isolated.render_as_string(hide_password=False))
        command.upgrade(_alembic(), _OLD)
        meta = _populate(engine)
        _assert_conflict(engine, meta, "assessment", "测验|boss")
        # Repair only the disposable fixture and replay against the same database.
        with engine.begin() as conn:
            conn.execute(meta.tables["activity_questions"].delete())
        _assert_retirement(engine, meta)
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        admin.dispose()
