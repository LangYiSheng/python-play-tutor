"""Focused concurrency, queue, auth, index, and config tests for Wave 1 Track 1."""

from __future__ import annotations

from contextlib import closing
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from threading import Barrier
import time

from fastapi.testclient import TestClient
import httpx
from langchain_core.messages import AIMessageChunk
import pytest
from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool, StaticPool

from app import assistant, auth, config, main as app_main, platform_roles, practice, student_accounts
from app.platform_roles import PlatformRole
from app.classrooms import service as classroom_service
from app.classrooms.contracts import JoinInput
from app.db import Base, build_engine, get_db
from app.go_judge import create_judge_http_client
from app.integration_models import AssistantCall, AssistantSession, JudgeService, SubmissionDiagnostic, SubmissionPayload
from app.models import Activity, ChapterRelease, Classroom, Membership, Question, QuestionSecret, Submission, User
from conftest import bind_test_course, make_question, stage_server_submission
from course_fixtures import empty_course
from fixture_seed import seed
from migration_helpers import migrate, sqlite_engine
from datetime import UTC


def test_alembic_high_concurrency_indexes_and_check(tmp_path):
    db_file = tmp_path / "indexes.sqlite3"
    url = "sqlite:///" + db_file.as_posix()
    migrate(url, "upgrade", "head")
    migrate(url, "upgrade", "head")
    migrate(url, "check")

    engine = sqlite_engine(db_file)
    try:
        inspector = inspect(engine)
        expected = {
            "submissions": {"ix_submissions_prepared_queue", "ix_submissions_classroom_mode_created"},
            "assistant_calls": {"ix_assistant_calls_user_created", "ix_assistant_calls_classroom_created"},
            "memberships": {"ix_memberships_classroom_user"},
            "material_participation": {"ix_material_participation_classroom_user"},
        }
        for table_name, index_names in expected.items():
            actual = {idx["name"] for idx in inspector.get_indexes(table_name)}
            assert index_names.issubset(actual), (table_name, actual)

        with engine.connect() as conn:
            ddl = conn.execute(
                text("SELECT sql FROM sqlite_master WHERE type='index' AND name='ix_submissions_prepared_queue'")
            ).scalar_one()
            assert "status = 'prepared'" in ddl

        attribution = {"provider_id", "lane", "attempt"}
        assert attribution <= {column["name"] for column in inspector.get_columns("authoring_calls")}
        migrate(url, "downgrade", "ab261229ae01")
        assert not attribution.intersection(column["name"] for column in inspect(engine).get_columns("authoring_calls"))
        # fa261217aa03 now stops a deep downgrade before the older chapter reset.
        assert "已移除对照输入，回退请恢复升级前备份" in migrate(url, "downgrade", "fa261202aa01", check=False).stderr
        migrate(url, "upgrade", "head")
        assert attribution <= {column["name"] for column in inspect(engine).get_columns("authoring_calls")}
        migrate(url, "check")
    finally:
        engine.dispose()


def test_db_pool_env_and_sqlite_static_pool_compatibility(tmp_path, monkeypatch):
    monkeypatch.setenv("REBORN_DB_POOL_SIZE", "7")
    monkeypatch.setenv("REBORN_DB_MAX_OVERFLOW", "14")
    monkeypatch.setenv("REBORN_DB_POOL_TIMEOUT", "19")
    assert config.db_pool_settings() == {"pool_size": 7, "max_overflow": 14, "pool_timeout": 19}

    file_engine = build_engine("sqlite:///" + (tmp_path / "pooled.sqlite3").as_posix())
    try:
        assert isinstance(file_engine.pool, QueuePool)
        assert file_engine.pool.size() == 7
        assert file_engine.pool._max_overflow == 14
        assert file_engine.pool._timeout == 19
    finally:
        file_engine.dispose()

    mem_engine = build_engine("sqlite://")
    try:
        assert isinstance(mem_engine.pool, StaticPool)
        with mem_engine.connect() as conn:
            assert conn.execute(text("PRAGMA foreign_keys")).scalar_one() == 1
    finally:
        mem_engine.dispose()

    for mem_url in (
        "sqlite+pysqlite:///:memory:",
        "sqlite:///:memory:",
        "sqlite:///file::memory:?cache=shared&uri=true",
        "sqlite+pysqlite:///file::memory:?uri=true",
        "sqlite:///file:track1mem?mode=memory&cache=shared&uri=true",
    ):
        variant_engine = build_engine(mem_url)
        try:
            assert isinstance(variant_engine.pool, StaticPool), mem_url
        finally:
            variant_engine.dispose()

    from sqlalchemy.engine import make_url
    from app.db import _is_sqlite_memory_url

    for non_mem_url in (
        "sqlite:///" + (tmp_path / "ordinary.sqlite3").as_posix() + "?mode=memory",
        "sqlite:///" + (tmp_path / "ordinary2.sqlite3").as_posix() + "?mode=memory&uri=false",
        "sqlite:///file::memory:",
        "sqlite:///file::memory:archive?mode=ro&uri=true",
        "sqlite:///file:" + (tmp_path / "uri_disk.sqlite3").as_posix() + "?mode=rwc&uri=true",
        "postgresql+psycopg://user:pass@localhost:5432/pythontopia",
    ):
        assert _is_sqlite_memory_url(make_url(non_mem_url)) is False, non_mem_url


def test_process_role_validation_and_lifespan_isolation(monkeypatch):
    monkeypatch.delenv("REBORN_PROCESS_ROLE", raising=False)
    assert config.process_role() == "all"
    for valid in ("all", "api", "worker"):
        monkeypatch.setenv("REBORN_PROCESS_ROLE", valid)
        assert config.process_role() == valid
    for invalid in ("", "invalid", "scheduler"):
        monkeypatch.setenv("REBORN_PROCESS_ROLE", invalid)
        with pytest.raises(ValueError, match="REBORN_PROCESS_ROLE"):
            config.process_role()

    calls: list[str] = []

    async def fake_worker(name: str):
        calls.append(f"start:{name}")
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            calls.append(f"stop:{name}")
            raise

    import app.bootstrap as bootstrap
    import app.materials.jobs as materials_jobs
    import app.narration.jobs as narration_jobs
    import app.narration.repository as narration_repository
    import app.course_studio as course_studio

    monkeypatch.setattr(bootstrap, "initialize_admin", lambda: calls.append("init_admin"))
    monkeypatch.setattr(
        assistant,
        "recover_interrupted_calls",
        lambda *, stale_only=False: calls.append(f"recover_assistant:{stale_only}"),
    )
    monkeypatch.setattr(narration_repository, "interrupt_running", lambda: calls.append("recover_narration"))
    monkeypatch.setattr(course_studio, "interrupt_running", lambda: calls.append("recover_studio"))
    monkeypatch.setattr(practice, "judge_worker", lambda: fake_worker("judge"))
    monkeypatch.setattr(materials_jobs, "material_worker", lambda: fake_worker("materials"))
    monkeypatch.setattr(app_main, "cleanup_worker", lambda: fake_worker("cleanup"))
    monkeypatch.setattr(narration_jobs, "worker", lambda: fake_worker("narration"))
    monkeypatch.setattr(course_studio, "worker", lambda: fake_worker("studio"))

    async def run_lifespan(role: str):
        monkeypatch.setenv("REBORN_PROCESS_ROLE", role)
        async with app_main.lifespan(app_main.app):
            await asyncio.sleep(0)

    calls.clear()
    asyncio.run(run_lifespan("api"))
    assert calls == ["init_admin"]

    calls.clear()
    asyncio.run(run_lifespan("worker"))
    assert "init_admin" not in calls
    assert calls[:3] == ["recover_assistant:True", "recover_narration", "recover_studio"]
    assert {c for c in calls if c.startswith("start:")} == {
        "start:judge",
        "start:materials",
        "start:cleanup",
        "start:narration",
        "start:studio",
    }
    assert {c for c in calls if c.startswith("stop:")} == {
        "stop:judge",
        "stop:materials",
        "stop:cleanup",
        "stop:narration",
        "stop:studio",
    }


def test_assistant_cross_instance_cancel_and_idempotent_settlement(client, db, student, classroom, monkeypatch):
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "CANCEL_POLL_INTERVAL", 0.03)
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    sid = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]

    # 1. Silent upstream stream is woken by low-frequency cross-instance cancel poller without emitting tokens.
    class SilentCrossInstanceAgent:
        async def astream(self, *args, **kwargs):
            yield (
                AIMessageChunk(
                    content="第一段回复",
                    id="chunk-1",
                    usage_metadata={"input_tokens": 5, "output_tokens": 3, "total_tokens": 8},
                ),
                {"langgraph_node": "model"},
            )
            # Simulate cancel() arriving on another API replica while upstream LLM is silent for 10s.
            call_row = db.scalar(select(AssistantCall).where(AssistantCall.session_id == sid))
            saved_task = assistant._active_tasks.pop(call_row.id, None)
            try:
                cancel_res = assistant.cancel(call_row.id, db.get(User, student["id"]), db)
                assert cancel_res == {"ok": True, "status": "cancel_requested"}
            finally:
                if saved_task is not None:
                    assistant._active_tasks[call_row.id] = saved_task
            await asyncio.sleep(10)
            yield (
                AIMessageChunk(
                    content="不应发送的第二段",
                    id="chunk-2",
                    usage_metadata={"input_tokens": 5, "output_tokens": 5, "total_tokens": 10},
                ),
                {"langgraph_node": "model"},
            )

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: SilentCrossInstanceAgent())
    started = time.perf_counter()
    response = client.post(
        f"/api/assistant/sessions/{sid}/messages",
        json={"message": "测试跨实例取消", "page_no": 42, "client_request_id": "cross-cancel-1"},
        headers=student["headers"],
    )
    assert time.perf_counter() - started < 2.0
    assert response.status_code == 200
    assert "第一段回复" in response.text
    assert "不应发送的第二段" not in response.text
    assert "event: done" not in response.text

    db.expire_all()
    call_row = db.scalar(select(AssistantCall).where(AssistantCall.session_id == sid))
    assert call_row.status == "cancelled"
    session_row = db.get(AssistantSession, sid)
    assert len(session_row.messages) == 2
    assert session_row.messages[-1]["status"] == "cancelled"

    # Idempotent _settle_assistant_call must not append duplicate assistant messages on repeat invocation.
    repeated_status, repeated_tokens = assistant._settle_assistant_call(
        call_row.id,
        sid,
        student["id"],
        "complete",
        999,
        time.monotonic(),
        {"model_calls": 5},
        [],
        [],
        None,
        0,
        "重复写入测试",
        [],
    )
    assert repeated_status == "cancelled"
    assert repeated_tokens == call_row.tokens
    db.expire_all()
    assert db.get(AssistantCall, call_row.id).status == "cancelled"
    assert len(db.get(AssistantSession, sid).messages) == 2

    # Replay commits before streaming and returns error event for cancelled original call.
    replay = client.post(
        f"/api/assistant/sessions/{sid}/messages",
        json={"message": "测试跨实例取消", "page_no": 42, "client_request_id": "cross-cancel-1"},
        headers=student["headers"],
    )
    assert replay.status_code == 200
    assert '"replayed": true' in replay.text
    assert "event: error" in replay.text

    # 2. Sub-poll-interval race: even if stream finishes before poller fires, committed cancel_requested
    # takes precedence over complete/timeout and never emits done/complete.
    monkeypatch.setattr(assistant, "CANCEL_POLL_INTERVAL", 60.0)

    class SubSecondFinishAfterCancelAgent:
        async def astream(self, *args, **kwargs):
            call_2 = db.scalar(
                select(AssistantCall).where(AssistantCall.client_request_id == "cross-cancel-subsec")
            )
            saved_task = assistant._active_tasks.pop(call_2.id, None)
            try:
                assistant.cancel(call_2.id, db.get(User, student["id"]), db)
            finally:
                if saved_task is not None:
                    assistant._active_tasks[call_2.id] = saved_task
            yield (
                AIMessageChunk(
                    content="已完成生成但已被取消",
                    id="chunk-fast",
                    usage_metadata={"input_tokens": 2, "output_tokens": 2, "total_tokens": 4},
                ),
                {"langgraph_node": "model"},
            )

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: SubSecondFinishAfterCancelAgent())
    fast_res = client.post(
        f"/api/assistant/sessions/{sid}/messages",
        json={"message": "亚秒取消竞态", "page_no": 42, "client_request_id": "cross-cancel-subsec"},
        headers=student["headers"],
    )
    assert fast_res.status_code == 200
    assert "event: done" not in fast_res.text
    db.expire_all()
    call_2 = db.scalar(select(AssistantCall).where(AssistantCall.client_request_id == "cross-cancel-subsec"))
    assert call_2.status == "cancelled"
    assert db.get(AssistantSession, sid).messages[-1]["status"] == "cancelled"


def test_assistant_generator_exit_settles_without_hanging(client, db, student, classroom, monkeypatch):
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    sid = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]

    class SlowMultiChunkAgent:
        async def astream(self, *args, **kwargs):
            yield (
                AIMessageChunk(
                    content="首段",
                    id="gen-exit-1",
                    usage_metadata={"input_tokens": 4, "output_tokens": 2, "total_tokens": 6},
                ),
                {"langgraph_node": "model"},
            )
            await asyncio.sleep(10)

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: SlowMultiChunkAgent())

    class DisconnectedRequest:
        async def is_disconnected(self) -> bool:
            return False

    streaming = assistant.message(
        sid,
        assistant.MessageInput(message="中途关闭SSE", page_no=42, client_request_id="gen-exit-req"),
        DisconnectedRequest(),
        db.get(User, student["id"]),
        db,
    )

    async def consume_first_two_and_close():
        iterator = streaming.body_iterator
        first = await anext(iterator)
        second = await anext(iterator)
        assert "event: meta" in first
        assert "首段" in second
        await iterator.aclose()
        for _ in range(40):
            with factory() as check_db:
                row = check_db.scalar(select(AssistantCall).where(AssistantCall.client_request_id == "gen-exit-req"))
                if row and row.status != "running":
                    return row.status
            await asyncio.sleep(0.02)
        return "running"

    settled_status = asyncio.run(consume_first_two_and_close())
    assert settled_status == "cancelled"


def test_assistant_scalar_budget_aggregates_without_loading_call_entities(client, db, student, classroom, monkeypatch):
    monkeypatch.setenv("REBORN_AI_USER_DAILY_TOKENS", "100")
    sid1 = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]
    sid2 = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]

    # Seed one completed call (tokens=30, reserved=90 -> counts 30) and one cancel_requested call on sid1 (tokens=10, reserved=50 -> counts 50).
    db.add_all(
        [
            AssistantCall(
                user_id=student["id"],
                classroom_id=classroom["id"],
                session_id=sid1,
                status="complete",
                tokens=30,
                reserved_tokens=90,
                trace={"large": "x" * 2048},
            ),
            AssistantCall(
                user_id=student["id"],
                classroom_id=classroom["id"],
                session_id=sid1,
                status="cancel_requested",
                tokens=10,
                reserved_tokens=50,
                trace={"large": "y" * 2048},
            ),
        ]
    )
    db.commit()
    db.expire_all()

    user = db.get(User, student["id"])
    target_session = db.get(AssistantSession, sid2)
    executed_sql: list[str] = []

    def capture_sql(conn, cursor, statement, parameters, context, executemany):
        executed_sql.append(statement)

    event.listen(db.bind, "before_cursor_execute", capture_sql)
    try:
        reserved = assistant.reserve_call(db, user, target_session, minimum=15, maximum=500)
        db.commit()
    finally:
        event.remove(db.bind, "before_cursor_execute", capture_sql)

    # 100 - (30 + 50) = 20 remaining tokens, computed via SQL COUNT + SUM(CASE ...) without selecting trace column.
    assert reserved.reserved_tokens == 20
    budget_queries = [s for s in executed_sql if "assistant_calls" in s.lower() and "count(" in s.lower()]
    assert len(budget_queries) == 2
    assert all("trace" not in s.lower() for s in budget_queries)


def test_judge_sliding_slots_do_not_wait_for_slow_submission_and_isolate_diagnostics(
    client, db, student, classroom, branching_course, monkeypatch
):
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(practice, "SessionLocal", factory)
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "http://judge")

    with factory() as setup_db:
        setup_db.add(JudgeService(id=1, paused=False, health={"status": "healthy"}, events=[]))
        q = setup_db.get(Question, "course-476")
        q.samples = [{"input": "pub", "output": "ok"}]
        secret = setup_db.get(QuestionSecret, q.id)
        secret.hidden_cases = [{"input": "priv", "output": "ok"}]
        setup_db.commit()

    ids: list[str] = []
    for idx in range(6):
        code = "SLOW" if idx == 0 else f"FAST-{idx}"
        staged = stage_server_submission(db, student, classroom, key=f"sliding-{idx}", code=code)
        ids.append(staged["id"])

    in_flight = 0
    max_in_flight = 0
    completion_order: list[str] = []

    class AsyncMockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            nonlocal in_flight, max_in_flight
            body = json.loads(request.content)
            code = body["cmd"][0]["copyIn"]["main.py"]["content"]
            case_in = body["cmd"][0]["files"][0]["content"]
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            try:
                if code == "SLOW":
                    await asyncio.sleep(0.12)
                else:
                    await asyncio.sleep(0.01)
                if case_in == "priv":
                    completion_order.append(code)
                return httpx.Response(
                    200,
                    json=[{"status": "Accepted", "exitStatus": 0, "files": {"stdout": "ok\n" if case_in == "pub" else f"diag-{code}", "stderr": ""}}],
                )
            finally:
                in_flight -= 1

    async def run_sliding():
        async with create_judge_http_client(transport=AsyncMockTransport()) as shared_client:
            return await practice.reconcile_once(client=shared_client)

    dispatched = asyncio.run(run_sliding())
    assert dispatched == 6
    assert max_in_flight == 4
    # Fast items #4 and #5 must refill freed slots and finish BEFORE the slow #0 submission finishes.
    assert completion_order[-1] == "SLOW"
    assert set(completion_order[:5]) == {f"FAST-{i}" for i in range(1, 6)}

    db.expire_all()
    for idx, sid in enumerate(ids):
        code = "SLOW" if idx == 0 else f"FAST-{idx}"
        diag = db.get(SubmissionDiagnostic, sid)
        assert diag is not None and len(diag.cases) == 2
        assert diag.cases[1]["stdout"] == f"diag-{code}"


def test_notify_judge_queue_and_batch_staging_contract(db, student, classroom, branching_course):
    # Safe no-op when no event loop is running.
    practice.notify_judge_queue()
    practice._consume_wakeup_flag()

    async def wake_from_worker_thread():
        wake_event = asyncio.Event()
        practice._register_wakeup(asyncio.get_running_loop(), wake_event)
        try:
            started = time.perf_counter()

            async def trigger_soon():
                await asyncio.sleep(0.02)
                await asyncio.to_thread(practice.notify_judge_queue)

            trigger_task = asyncio.create_task(trigger_soon())
            woke = await practice._sleep_with_wakeup(5.0, wake_event)
            await trigger_task
            assert woke is True
            assert time.perf_counter() - started < 1.0
        finally:
            practice._unregister_wakeup(wake_event)

    asyncio.run(wake_from_worker_thread())

    activity = db.get(Activity, "ch2-code")
    q_py = db.get(Question, "course-476")
    q_obj = make_question(
        db,
        chapter_ids=[activity.chapter_id],
        id="batch-obj-q",
        title="客观题",
        kind="single_choice",
        prompt="选A",
        options=["A", "B"],
        samples=[],
        source={"explanation": "选A解析"},
    )
    db.add(QuestionSecret(question_id=q_obj.id, answer="A", hidden_cases=[]))
    db.commit()

    secrets_by_qid = {
        s.question_id: s
        for s in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_([q_py.id, q_obj.id])))
    }
    user = db.get(User, student["id"])
    db.expunge(secrets_by_qid[q_py.id])
    db.expunge(secrets_by_qid[q_obj.id])

    sql_statements: list[str] = []

    def track_sql(conn, cursor, statement, parameters, context, executemany):
        sql_statements.append(statement)

    event.listen(db.bind, "before_cursor_execute", track_sql)
    try:
        r1 = practice.stage_submission(
            db,
            user,
            classroom["id"],
            activity,
            q_py,
            None,
            "print(1)",
            "defer-py-1",
            "submit",
            secrets_by_qid=secrets_by_qid,
            defer_flush=True,
        )
        r2 = practice.stage_submission(
            db,
            user,
            classroom["id"],
            activity,
            q_obj,
            "A",
            None,
            "defer-obj-1",
            "submit",
            secrets_by_qid=secrets_by_qid,
            defer_flush=True,
        )
        assert r1.id and r2.id
        # Zero SQL issued before explicit flush, and zero question_secrets SELECTs at all.
        assert sql_statements == []
        db.flush()
        assert not any("question_secrets" in stmt.lower() for stmt in sql_statements)
        db.commit()
    finally:
        event.remove(db.bind, "before_cursor_execute", track_sql)

    assert db.get(SubmissionPayload, r1.id) is not None
    assert db.get(Submission, r2.id).status == "accepted"


def test_login_and_roster_scrypt_run_outside_locks_and_guard_stale_password(tmp_path, monkeypatch):
    db_file = tmp_path / "auth_race.sqlite3"
    engine = create_engine("sqlite:///" + db_file.as_posix(), connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    original_overrides = dict(app_main.app.dependency_overrides)

    def override_db():
        with factory() as session:
            yield session

    app_main.app.dependency_overrides[get_db] = override_db
    try:
        with factory() as setup_db:
            seed(setup_db)
            teacher = User(student_id="90000001", name="任课教师", role="teacher", password_hash=auth.hash_password("teacher-pass-123"))
            student = User(student_id="20269901", name="并发学生", role="student", password_hash=auth.hash_password("old-password-123"))
            setup_db.add_all([teacher, student])
            setup_db.flush()
            room = Classroom(name="一班", course=empty_course(teacher.id), join_code="join-race-1")
            setup_db.add(room)
            setup_db.flush()
            setup_db.add(Membership(user_id=student.id, classroom_id=room.id))
            setup_db.add(ChapterRelease(classroom_id=room.id, chapter_id=179, status="published"))
            setup_db.commit()
            bind_test_course(setup_db, room.id)
            teacher_token = auth.issue(setup_db, teacher)["access_token"]
            classroom_id = room.id
            student_uid = student.id

        # 1. If password is reset while verify_password runs outside lock, login must reject stale password.
        real_verify = auth.verify_password

        def racing_verify(password: str, encoded: str) -> bool:
            ok = real_verify(password, encoded)
            with factory() as writer:
                row = writer.get(User, student_uid)
                row.password_hash = auth.hash_password("reset-mid-login-456")
                writer.commit()
            return ok

        monkeypatch.setattr(auth, "verify_password", racing_verify)
        with closing(TestClient(app_main.app)) as local_client:
            res = local_client.post("/api/auth/login", json={"student_id": "20269901", "password": "old-password-123"})
            assert res.status_code == 401
        monkeypatch.setattr(auth, "verify_password", real_verify)

        # 2. current_user executes a single SELECT for normal sessions.
        with factory() as session_db:
            fresh_student = session_db.get(User, student_uid)
            student_token = auth.issue(session_db, fresh_student)["access_token"]
        select_count = 0

        def count_selects(conn, cursor, statement, parameters, context, executemany):
            nonlocal select_count
            if statement.lstrip().upper().startswith("SELECT"):
                select_count += 1

        event.listen(engine, "before_cursor_execute", count_selects)
        try:
            with closing(TestClient(app_main.app)) as local_client:
                me_res = local_client.get("/api/auth/me", headers={"Authorization": f"Bearer {student_token}"})
                assert me_res.status_code == 200
                # 1 SELECT for session+user join, 1 SELECT for TownPreviewStudent in /me endpoint.
                assert select_count == 2
        finally:
            event.remove(engine, "before_cursor_execute", count_selects)

        # 3. Bulk create 50 students hashes outside transaction (another writer can commit during hash_password)
        # and rolls back entire batch on mid-flight conflict.
        real_hash = student_accounts.hash_password
        hash_calls = 0

        defhash_check_unlocked = []

        def unlocked_hash(password: str) -> str:
            nonlocal hash_calls
            hash_calls += 1
            if hash_calls == 1:
                # Prove no SQLite write lock is held while scrypt hashes run.
                with factory() as probe_db:
                    probe_db.execute(text("UPDATE course_instances SET revision = revision"))
                    probe_db.commit()
                    defhash_check_unlocked.append(True)
            return real_hash(password)

        monkeypatch.setattr(student_accounts, "hash_password", unlocked_hash)
        batch_50 = [{"student_id": f"20261{i:03d}", "name": f"学生{i}"} for i in range(50)]
        with closing(TestClient(app_main.app)) as local_client:
            created_res = local_client.post(
                f"/api/teacher/classrooms/{classroom_id}/students",
                headers={"Authorization": f"Bearer {teacher_token}"},
                json={"students": batch_50},
            )
            assert created_res.status_code == 201
            assert created_res.json() == {"created": 50, "bound": 0, "existing": 0}
            assert defhash_check_unlocked == [True]

            reset_res = local_client.post(
                f"/api/teacher/classrooms/{classroom_id}/students/batch",
                headers={"Authorization": f"Bearer {teacher_token}"},
                json={"student_ids": [row["student_id"] for row in batch_50[:10]], "action": "reset-password"},
            )
            assert reset_res.status_code == 200
            assert reset_res.json() == {"affected": 10}
    finally:
        app_main.app.dependency_overrides = original_overrides
        engine.dispose()


def test_join_classroom_uses_shared_course_lock_and_enforces_single_active_class(tmp_path, monkeypatch):
    # 1. Verify join_classroom acquires shared course lock (exclusive=False), never exclusive=True.
    lock_modes: list[bool] = []
    real_lock_course = classroom_service.lock_course

    def spy_lock_course(db, cid, *, exclusive=False):
        lock_modes.append(exclusive)
        return real_lock_course(db, cid, exclusive=exclusive)

    monkeypatch.setattr(classroom_service, "lock_course", spy_lock_course)

    db_file = tmp_path / "join_concurrency.sqlite3"
    engine = create_engine("sqlite:///" + db_file.as_posix(), connect_args={"check_same_thread": False, "timeout": 10})
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    original_overrides = dict(app_main.app.dependency_overrides)

    def override_db():
        with factory() as session:
            yield session

    app_main.app.dependency_overrides[get_db] = override_db
    try:
        with factory() as setup_db:
            teacher = User(student_id="91000001", name="教师", role="teacher", password_hash="unused")
            student = User(student_id="20268801", name="新生", role="student", password_hash="unused")
            setup_db.add_all([teacher, student])
            setup_db.flush()
            course = empty_course(teacher.id)
            setup_db.add(course)
            setup_db.flush()
            c1 = Classroom(name="一班", course_id=course.id, join_code="CODE-CLASS-1")
            c2 = Classroom(name="二班", course_id=course.id, join_code="CODE-CLASS-2")
            setup_db.add_all([c1, c2])
            setup_db.commit()
            headers = {"Authorization": "Bearer " + auth.issue(setup_db, student)["access_token"]}
            student_id = student.id
            c1_id = c1.id

        # Same-class concurrent join is idempotent (200 + 200).
        barrier_same = Barrier(2)

        def join_code(code: str, bar: Barrier) -> int:
            bar.wait()
            with closing(TestClient(app_main.app)) as c:
                return c.post("/api/classrooms/join", json={"join_code": code}, headers=headers).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            same_statuses = list(pool.map(lambda _: join_code("CODE-CLASS-1", barrier_same), range(2)))
        assert same_statuses == [200, 200]
        assert lock_modes and all(mode is False for mode in lock_modes)

        # Reset membership and race joining Class 1 vs Class 2 simultaneously -> one 200, one 409.
        with factory() as cleanup_db:
            cleanup_db.delete(cleanup_db.get(Membership, (student_id, c1_id)))
            cleanup_db.commit()

        barrier_cross = Barrier(2)
        with ThreadPoolExecutor(max_workers=2) as pool:
            cross_statuses = sorted(
                pool.map(lambda code: join_code(code, barrier_cross), ["CODE-CLASS-1", "CODE-CLASS-2"])
            )
        assert cross_statuses == [200, 409]
        with factory() as check_db:
            enrolled = list(check_db.scalars(select(Membership.classroom_id).where(Membership.user_id == student_id)))
            assert len(enrolled) == 1
    finally:
        app_main.app.dependency_overrides = original_overrides
        engine.dispose()


def test_join_classroom_integrity_error_recovery_is_idempotent(db, student, classroom, monkeypatch):
    # Simulate concurrent duplicate INSERT hitting IntegrityError on commit -> recovers idempotently.
    existing = db.get(Membership, (student["id"], classroom["id"]))
    if existing:
        db.delete(existing)
        db.commit()

    user = db.get(User, student["id"])
    real_commit = db.commit
    triggered = False

    def race_commit():
        nonlocal triggered
        if not triggered and any(isinstance(obj, Membership) for obj in db.new):
            triggered = True
            db.rollback()
            # Another concurrent request inserted the same membership first.
            db.add(Membership(user_id=student["id"], classroom_id=classroom["id"]))
            real_commit()
            from sqlalchemy.exc import IntegrityError

            raise IntegrityError("INSERT INTO memberships", {}, Exception("duplicate key"))
        return real_commit()

    monkeypatch.setattr(db, "commit", race_commit)
    payload = classroom_service.join_classroom(JoinInput(join_code=classroom["join_code"]), db, user)
    assert triggered is True
    assert payload["id"] == classroom["id"]


def _nginx_location_block(conf: str, header: str) -> str:
    start = conf.index(header) + len(header)
    brace_start = conf.index("{", start)
    depth = 0
    for idx in range(brace_start, len(conf)):
        if conf[idx] == "{":
            depth += 1
        elif conf[idx] == "}":
            depth -= 1
            if depth == 0:
                return conf[brace_start + 1 : idx]
    raise AssertionError(f"Unclosed block for {header}")


def test_nginx_static_asset_immutable_cache_preserves_api_streaming_and_unhashed_maps():
    conf = (Path(__file__).resolve().parents[2] / "deploy" / "nginx.conf").read_text(encoding="utf-8")
    assert "location /api/" in conf
    api_block = _nginx_location_block(conf, "location /api/")
    assert "proxy_buffering off;" in api_block
    upload_batch_block = _nginx_location_block(conf, "location ~ ^/api/teacher/courses/[0-9]+/materials/upload-batch$")
    assert "proxy_buffering off;" in upload_batch_block
    assert "proxy_request_buffering off;" in upload_batch_block

    for unhashed in ("location = /index.html", "location = /teacher/index.html"):
        block = _nginx_location_block(conf, unhashed)
        assert 'Cache-Control "no-cache"' in block
        assert "immutable" not in block

    for location_header, var_name in (
        ("location ^~ /assets/maps/", "$map_asset_cache_control"),
        ("location ^~ /assets/pixel/", "$pixel_asset_cache_control"),
    ):
        map_block = _nginx_location_block(conf, f"map $arg_v {var_name}")
        assert '"" "no-cache";' in map_block
        assert 'default "public, max-age=31536000, immutable";' in map_block
        block = _nginx_location_block(conf, location_header)
        assert "gzip_static on;" in block
        assert f"add_header Cache-Control {var_name} always;" in block
        assert "immutable" not in block

    for hashed in ("location ^~ /python-runtime/", "location /teacher/assets/", "location /assets/", "location ~ ^/assets/.*\\.mjs$"):
        block = _nginx_location_block(conf, hashed)
        assert "gzip_static on;" in block
        assert 'Cache-Control "public, max-age=31536000, immutable"' in block


def test_platform_role_resolves_legacy_builtin_png_portrait_to_live_webp_and_preserves_custom(db):
    live_characters = json.loads(
        (Path(__file__).resolve().parents[2] / "shared" / "world" / "characters.json").read_text(encoding="utf-8")
    )
    expected_professor = next(item for item in live_characters if item["id"] == "builtin:portrait:professor")
    assert expected_professor["url"].endswith(".webp")

    db.merge(
        PlatformRole(
            key="professor",
            revision=3,
            configuration={
                "name": "老教授",
                "persona": "循循善诱",
                "portrait": {
                    "id": "builtin:portrait:professor",
                    "kind": "portrait",
                    "name": "教授",
                    "url": "/assets/pixel/portraits/galgame/professor.png",
                },
                "sprite": {
                    "id": "builtin:sprite:chara_24",
                    "kind": "sprite",
                    "name": "像素角色 24",
                    "url": "/assets/pixel/sprites/super-retro-world/characters/chara_24.png",
                    "frame_width": 16,
                    "frame_height": 20,
                },
            },
        )
    )
    custom_portrait = {
        "kind": "portrait",
        "id": "custom",
        "name": "自定义图片",
        "url": "/api/teaching-roles/librarian/image/portrait?v=2",
    }
    db.merge(
        PlatformRole(
            key="librarian",
            revision=2,
            configuration={
                "name": "图书管理员",
                "persona": "护书馆长",
                "portrait": custom_portrait,
            },
        )
    )
    db.commit()

    prof = platform_roles.role(db, "professor")
    assert prof.name == "老教授"
    assert prof.revision == 3
    assert prof.portrait == expected_professor
    assert prof.portrait["url"].endswith(".webp")
    assert prof.presentation()["portrait"] == expected_professor["url"]

    built_prof = platform_roles._build_role("professor", db.get(PlatformRole, "professor"))
    assert built_prof.portrait == expected_professor

    lib = platform_roles.role(db, "librarian")
    assert lib.portrait == custom_portrait
    assert lib.presentation()["portrait"] == "/api/teaching-roles/librarian/image/portrait?v=2"

    all_roles = {item.key: item for item in platform_roles.roles(db)}
    assert all_roles["professor"].portrait == expected_professor
    assert all_roles["librarian"].portrait == custom_portrait

    # Unknown retired builtin id falls back to the stored descriptor without raising.
    retired_row = PlatformRole(
        key="coach",
        revision=1,
        configuration={
            "portrait": {
                "id": "builtin:portrait:retired_legacy",
                "kind": "portrait",
                "name": "旧立绘",
                "url": "/assets/pixel/portraits/galgame/retired_legacy.png",
            }
        },
    )
    built_coach = platform_roles._build_role("coach", retired_row)
    assert built_coach.portrait["url"] == "/assets/pixel/portraits/galgame/retired_legacy.png"


def test_foreign_keys_on_python_staging_batch_and_rollback(tmp_path):
    """P0-1: With PRAGMA foreign_keys=ON, Submission parent rows always insert before SubmissionPayload."""
    from sqlalchemy.exc import IntegrityError
    from fastapi import HTTPException

    db_file = tmp_path / "fk_strict.sqlite3"
    engine = build_engine("sqlite:///" + db_file.as_posix())
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    try:
        with factory() as session:
            assert session.execute(text("PRAGMA foreign_keys")).scalar_one() == 1
            teacher = User(student_id="92000001", name="T", role="teacher", password_hash="unused")
            learner = User(student_id="20267701", name="S", role="student", password_hash="unused")
            session.add_all([teacher, learner])
            session.flush()
            course = empty_course(teacher.id)
            session.add(course)
            session.flush()
            room = Classroom(name="FK班", course_id=course.id, join_code="FK-ROOM-1")
            session.add(room)
            session.flush()
            from app.models import Chapter

            ch = Chapter(course_instance_id=course.id, stable_id="ch-fk", title="FK章", order_index=1)
            session.add(ch)
            session.flush()
            act = Activity(
                id="fk-assessment",
                course_instance_id=course.id,
                stable_id="fk-assessment",
                chapter_id=ch.id,
                title="FK测验",
                kind="assessment",
                content={"published": True},
            )
            q1 = Question(
                id="fk-py-1",
                course_instance_id=course.id,
                stable_id="fk-py-1",
                status="ready",
                title="编程题1",
                kind="python",
                prompt="p1",
                samples=[{"input": "1", "output": "2"}],
            )
            q2 = Question(
                id="fk-py-2",
                course_instance_id=course.id,
                stable_id="fk-py-2",
                status="ready",
                title="编程题2",
                kind="python",
                prompt="p2",
                samples=[{"input": "2", "output": "3"}],
            )
            session.add_all([act, q1, q2])
            session.flush()
            session.add_all(
                [
                    QuestionSecret(question_id=q1.id, answer=None, hidden_cases=[{"input": "9", "output": "10"}]),
                    QuestionSecret(question_id=q2.id, answer=None, hidden_cases=[{"input": "8", "output": "9"}]),
                ]
            )
            session.commit()

            insert_tables: list[str] = []

            def record_inserts(conn, cursor, statement, parameters, context, executemany):
                upper = statement.lstrip().upper()
                if upper.startswith("INSERT INTO "):
                    table = statement.lstrip().split()[2].strip('"')
                    insert_tables.append(table)

            event.listen(engine, "before_cursor_execute", record_inserts)
            try:
                # 1. Default stage_submission (defer_flush=False)
                insert_tables.clear()
                s1 = practice.stage_submission(session, learner, room.id, act, q1, None, "print(int(input())+1)", "fk-default-1", "submit")
                session.commit()
                assert insert_tables == ["submissions", "submission_payloads"]
                assert session.get(SubmissionPayload, s1.id) is not None

                # 2. defer_flush=True + single caller flush
                insert_tables.clear()
                secrets_map = {
                    sec.question_id: sec
                    for sec in session.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_([q1.id, q2.id])))
                }
                d1 = practice.stage_submission(
                    session, learner, room.id, act, q1, None, "print(1)", "fk-defer-1", "submit", secrets_by_qid=secrets_map, defer_flush=True
                )
                d2 = practice.stage_submission(
                    session, learner, room.id, act, q2, None, "print(2)", "fk-defer-2", "submit", secrets_by_qid=secrets_map, defer_flush=True
                )
                session.flush()
                session.commit()
                assert insert_tables.index("submissions") < insert_tables.index("submission_payloads")
                assert session.get(SubmissionPayload, d1.id) is not None
                assert session.get(SubmissionPayload, d2.id) is not None

                # 3. stage_submissions_batch
                insert_tables.clear()
                batched = practice.stage_submissions_batch(
                    session,
                    learner,
                    room.id,
                    act,
                    [(q1, None, "print(3)", "fk-batch-1"), (q2, None, "print(4)", "fk-batch-2")],
                    secrets_by_qid=secrets_map,
                )
                session.commit()
                assert len(batched) == 2
                assert insert_tables.index("submissions") < insert_tables.index("submission_payloads")

                # 4. Duplicate idempotency_key conflict rolls back entire batch cleanly with zero orphan payloads
                before_sub_count = len(list(session.scalars(select(Submission.id))))
                before_pay_count = len(list(session.scalars(select(SubmissionPayload.submission_id))))
                with pytest.raises(IntegrityError):
                    practice.stage_submissions_batch(
                        session,
                        learner,
                        room.id,
                        act,
                        [
                            (q1, None, "print(5)", "fk-batch-conflict-new"),
                            (q2, None, "print(6)", "fk-batch-1"),  # collides with committed key!
                        ],
                        secrets_by_qid=secrets_map,
                    )
                session.rollback()
                assert len(list(session.scalars(select(Submission.id)))) == before_sub_count
                assert len(list(session.scalars(select(SubmissionPayload.submission_id)))) == before_pay_count

                # 5. Validation error on 2nd item in batch rolls back 1st item on rollback
                with pytest.raises(HTTPException) as exc_info:
                    practice.stage_submissions_batch(
                        session,
                        learner,
                        room.id,
                        act,
                        [
                            (q1, None, "print(7)", "fk-batch-val-1"),
                            (q2, None, "   ", "fk-batch-val-2"),
                        ],
                        secrets_by_qid=secrets_map,
                    )
                assert exc_info.value.status_code == 422
                session.rollback()
                assert len(list(session.scalars(select(Submission.id)))) == before_sub_count
            finally:
                event.remove(engine, "before_cursor_execute", record_inserts)
    finally:
        engine.dispose()


def test_worker_restart_preserves_live_api_stream_and_authoritative_interrupted_status(
    client, db, student, teacher, classroom, monkeypatch
):
    """P0-2 & P1-3/4/5: Worker restart only reclaims stale orphans; already-interrupted call never emits done/complete."""
    from datetime import datetime, timedelta

    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "CANCEL_POLL_INTERVAL", 60.0)
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    other_session = AssistantSession(
        user_id=teacher["id"],
        classroom_id=classroom["id"],
        material_id=186,
        runtime={},
    )
    db.add(other_session)
    db.flush()
    stale_orphan = AssistantCall(
        user_id=teacher["id"],
        classroom_id=classroom["id"],
        session_id=other_session.id,
        status="running",
        reserved_tokens=77,
        created_at=datetime.now(UTC) - timedelta(minutes=10),
    )
    db.add(stale_orphan)
    db.commit()

    sid_live = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]

    # Case 1: Worker restarts mid-stream (`recover_interrupted_calls(stale_only=True)`).
    # Stale orphan is marked interrupted, while active API stream survives and completes normally!
    class WorkerRestartMidStreamAgent:
        async def astream(self, *args, **kwargs):
            for idx in range(5):
                if idx == 2:
                    reclaimed = assistant.recover_interrupted_calls(stale_only=True)
                    assert reclaimed == 1
                yield (
                    AIMessageChunk(
                        content=f"段{idx}",
                        id=f"live-{idx}",
                        usage_metadata={"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
                    ),
                    {"langgraph_node": "model"},
                )

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: WorkerRestartMidStreamAgent())
    assistant_selects_during_tokens: list[str] = []

    def watch_selects(conn, cursor, statement, parameters, context, executemany):
        if "SELECT assistant_calls.status" in statement:
            assistant_selects_during_tokens.append(statement)

    event.listen(db.bind, "before_cursor_execute", watch_selects)
    try:
        live_res = client.post(
            f"/api/assistant/sessions/{sid_live}/messages",
            json={"message": "worker重启不中断活跃流", "page_no": 42, "client_request_id": "worker-restart-live"},
            headers=student["headers"],
        )
    finally:
        event.remove(db.bind, "before_cursor_execute", watch_selects)

    assert live_res.status_code == 200
    assert "event: done" in live_res.text
    # Only the single pre-flight cancel check ran, NOT per-token DB queries!
    assert len(assistant_selects_during_tokens) == 1
    db.expire_all()
    assert db.get(AssistantCall, stale_orphan.id).status == "interrupted"
    live_call = db.scalar(select(AssistantCall).where(AssistantCall.client_request_id == "worker-restart-live"))
    assert live_call.status == "complete"

    # Case 2: If DB row was authoritatively marked interrupted before settlement, stream emits error (never done/complete).
    class ForceInterruptedAgent:
        async def astream(self, *args, **kwargs):
            yield (
                AIMessageChunk(
                    content="部分内容",
                    id="intr-1",
                    usage_metadata={"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
                ),
                {"langgraph_node": "model"},
            )
            assistant.recover_interrupted_calls(stale_only=False)

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: ForceInterruptedAgent())
    intr_res = client.post(
        f"/api/assistant/sessions/{sid_live}/messages",
        json={"message": "已被标记中断", "page_no": 42, "client_request_id": "already-interrupted"},
        headers=student["headers"],
    )
    assert intr_res.status_code == 200
    assert "event: done" not in intr_res.text
    assert "event: error" in intr_res.text
    assert '"interrupted"' in intr_res.text


def test_settlement_single_future_retry_and_shutdown_drain(client, db, student, classroom, monkeypatch):
    """P1-4 & P1-5: Single settlement Future per call_id, bounded SQLAlchemyError retry, and shutdown drain."""
    from sqlalchemy.exc import OperationalError

    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    sid = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]
    call = AssistantCall(user_id=student["id"], classroom_id=classroom["id"], session_id=sid, status="running")
    db.add(call)
    db.commit()

    real_settle = assistant._settle_assistant_call
    attempts = 0
    gate = Barrier(2)

    def flaky_slow_settle(*args):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            gate.wait(timeout=2.0)
            raise OperationalError("UPDATE assistant_calls", {}, Exception("transient lock"))
        return real_settle(*args)

    monkeypatch.setattr(assistant, "_settle_assistant_call", flaky_slow_settle)

    def make_args():
        return (call.id, sid, student["id"], "cancelled", 12, time.monotonic(), {"model_calls": 1}, [], [], None, 0, "半截回复", [])

    fut1 = assistant._ensure_settlement_future(call.id, make_args)
    fut2 = assistant._ensure_settlement_future(call.id, make_args)
    assert fut1 is fut2
    gate.wait(timeout=2.0)

    asyncio.run(assistant.drain_pending_settlements(timeout=3.0))
    assert fut1.done()
    assert fut1.result() == ("cancelled", 12)
    assert attempts == 2
    db.expire_all()
    assert db.get(AssistantCall, call.id).status == "cancelled"


def test_judge_cross_process_refill_probe_cadence_bad_data_and_cancel(
    client, db, student, classroom, branching_course, monkeypatch
):
    """P1-6 & P1-7: Empty-slot bounded refill without notify, 5s probe cadence, bad payload isolation, CancelledError."""
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(practice, "SessionLocal", factory)
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "http://judge")
    monkeypatch.setattr(practice, "JUDGE_SLOT_REFILL_TIMEOUT", 0.05)

    with factory() as setup_db:
        setup_db.add(JudgeService(id=1, paused=False, health={"status": "healthy"}, events=[]))
        q = setup_db.get(Question, "course-476")
        q.samples = [{"input": "1", "output": "2"}]
        secret = setup_db.get(QuestionSecret, q.id)
        secret.hidden_cases = []
        # Bad row with NO SubmissionPayload (payload is None) must be isolated as infrastructure_error!
        bad_row = Submission(
            id="corrupted-no-payload",
            user_id=student["id"],
            classroom_id=classroom["id"],
            activity_id="ch2-code",
            question_id=q.id,
            idempotency_key="bad-no-payload",
            mode="submit",
            status="prepared",
            code="print(2)",
        )
        setup_db.add(bad_row)
        setup_db.commit()

    slow_id = stage_server_submission(db, student, classroom, key="cross-proc-slow", code="SLOW")["id"]
    completed: list[str] = []

    class CrossProcTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            code = body["cmd"][0]["copyIn"]["main.py"]["content"]
            if code == "SLOW":
                await asyncio.sleep(0.25)
            else:
                await asyncio.sleep(0.01)
            completed.append(code)
            return httpx.Response(200, json=[{"status": "Accepted", "exitStatus": 0, "files": {"stdout": "2\n", "stderr": ""}}])

    probe_count = 0

    async def fake_refresh_probe() -> bool:
        nonlocal probe_count
        probe_count += 1
        return True

    async def scenario_cross_process_and_bad_data():
        late_id_holder: list[str] = []

        async def insert_late_without_notify():
            await asyncio.sleep(0.04)
            # Insert directly without calling notify_judge_queue(), simulating another API process!
            late = stage_server_submission(db, student, classroom, key="cross-proc-late", code="LATE-FAST")
            late_id_holder.append(late["id"])

        inserter = asyncio.create_task(insert_late_without_notify())
        token = practice._worker_probe_hooks.set((fake_refresh_probe, lambda: 0.06))
        try:
            async with create_judge_http_client(transport=CrossProcTransport()) as shared_client:
                await practice.reconcile_once(client=shared_client)
        finally:
            practice._worker_probe_hooks.reset(token)
        await inserter
        return late_id_holder[0]

    late_id = asyncio.run(scenario_cross_process_and_bad_data())
    # LATE-FAST arrived cross-process without notify and STILL finished before SLOW!
    assert completed == ["LATE-FAST", "SLOW"]
    # Periodic health probe ran multiple times during continuous drain without starving!
    assert probe_count >= 2
    db.expire_all()
    assert db.get(Submission, "corrupted-no-payload").status == "infrastructure_error"
    assert db.get(Submission, slow_id).status == "accepted"
    assert db.get(Submission, late_id).status == "accepted"

    # Cancellation during slow execution cancels in-flight task promptly instead of hanging!
    cancel_slow_id = stage_server_submission(db, student, classroom, key="cancel-slow-sub", code="VERY-SLOW")["id"]

    class VerySlowTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            await asyncio.sleep(10)
            return httpx.Response(200, json=[])

    async def scenario_cancel():
        async with create_judge_http_client(transport=VerySlowTransport()) as shared_client:
            drain_task = asyncio.create_task(practice.reconcile_once(client=shared_client))
            await asyncio.sleep(0.05)
            started = time.perf_counter()
            drain_task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await drain_task
            assert time.perf_counter() - started < 1.0

    asyncio.run(scenario_cancel())
    db.expire_all()
    assert db.get(Submission, cancel_slow_id).status == "dispatching"


def test_roster_50_conflict_atomic_rollback_no_in_lock_scrypt_and_bind_recheck(tmp_path, monkeypatch):
    """P1-8: 50-student conflict rolls back all 50; missing prehash or mutated bind user rejects with 409 and 0 in-lock scrypt."""
    db_file = tmp_path / "roster_race.sqlite3"
    engine = build_engine("sqlite:///" + db_file.as_posix())
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    original_overrides = dict(app_main.app.dependency_overrides)

    def override_db():
        with factory() as session:
            yield session

    app_main.app.dependency_overrides[get_db] = override_db
    try:
        with factory() as setup_db:
            teacher = User(student_id="93000001", name="教师", role="teacher", password_hash=auth.hash_password("teacher-pass-123"))
            existing_bind = User(student_id="20265099", name="待绑定生", role="student", password_hash=auth.hash_password("bind-pass-123"))
            setup_db.add_all([teacher, existing_bind])
            setup_db.flush()
            course = empty_course(teacher.id)
            setup_db.add(course)
            setup_db.flush()
            c1 = Classroom(name="一班", course_id=course.id, join_code="ROSTER-C1")
            c2 = Classroom(name="二班", course_id=course.id, join_code="ROSTER-C2")
            setup_db.add_all([c1, c2])
            setup_db.commit()
            headers = {"Authorization": "Bearer " + auth.issue(setup_db, teacher)["access_token"]}
            c1_id = c1.id
            bind_uid = existing_bind.id

        # 1. 49 new students + 1 bind student whose role turns into 'teacher' during Phase 2 hashing -> 422/409 & 0 created!
        real_hash = student_accounts.hash_password
        phase2_mutated = False

        def mutate_bind_during_hash(password: str) -> str:
            nonlocal phase2_mutated
            res = real_hash(password)
            if not phase2_mutated:
                phase2_mutated = True
                with factory() as writer:
                    u = writer.get(User, bind_uid)
                    u.disabled = True
                    writer.commit()
            return res

        monkeypatch.setattr(student_accounts, "hash_password", mutate_bind_during_hash)
        students_50 = [{"student_id": f"20265{i:03d}", "name": f"新生{i}"} for i in range(49)] + [
            {"student_id": "20265099", "name": "待绑定生"}
        ]
        with closing(TestClient(app_main.app)) as local_client:
            res = local_client.post(f"/api/teacher/classrooms/{c1_id}/students", headers=headers, json={"students": students_50})
            assert res.status_code in {409, 422}
        with factory() as check_db:
            assert list(check_db.scalars(select(Membership.user_id).where(Membership.classroom_id == c1_id))) == []
            assert check_db.scalar(select(User).where(User.student_id == "20265000")) is None

        # 2. Re-enable bind user, then simulate bind user disappearing during Phase 2 so Phase 3 sees 'create' without prehash.
        # Must NEVER call hash_password inside lock -> returns 409!
        with factory() as fix_db:
            u = fix_db.get(User, bind_uid)
            u.disabled = False
            fix_db.commit()

        in_lock_hash_calls = 0
        real_own_classroom = student_accounts.own_classroom
        in_exclusive_lock = False

        def track_exclusive_own(db, user, cid, *, exclusive=False, statuses=("active",)):
            nonlocal in_exclusive_lock
            if exclusive:
                # Delete existing_bind right before Phase 3 inspects so it becomes 'create' without a prehashed entry!
                with factory() as deleter:
                    target = deleter.get(User, bind_uid)
                    if target is not None:
                        deleter.delete(target)
                        deleter.commit()
                in_exclusive_lock = True
            return real_own_classroom(db, user, cid, exclusive=exclusive, statuses=statuses)

        def forbid_in_lock_hash(password: str) -> str:
            nonlocal in_lock_hash_calls
            if in_exclusive_lock:
                in_lock_hash_calls += 1
            return real_hash(password)

        monkeypatch.setattr(student_accounts, "own_classroom", track_exclusive_own)
        monkeypatch.setattr(student_accounts, "hash_password", forbid_in_lock_hash)
        try:
            with closing(TestClient(app_main.app)) as local_client:
                res2 = local_client.post(
                    f"/api/teacher/classrooms/{c1_id}/students",
                    headers=headers,
                    json={"students": [{"student_id": "20265001", "name": "新生1"}, {"student_id": "20265099", "name": "待绑定生"}]},
                )
                assert res2.status_code == 409
                assert in_lock_hash_calls == 0
        finally:
            in_exclusive_lock = False
            monkeypatch.setattr(student_accounts, "own_classroom", real_own_classroom)
            monkeypatch.setattr(student_accounts, "hash_password", real_hash)

        with factory() as check_db:
            assert check_db.scalar(select(User).where(User.student_id == "20265001")) is None
    finally:
        app_main.app.dependency_overrides = original_overrides
        engine.dispose()


def test_change_password_and_concurrent_logout_mutex(tmp_path, monkeypatch):
    """P1-9: If logout revokes current AuthSession before change_password commits, change_password fails 401 without issuing token."""
    db_file = tmp_path / "pwd_logout_race.sqlite3"
    engine = build_engine("sqlite:///" + db_file.as_posix())
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    original_overrides = dict(app_main.app.dependency_overrides)

    def override_db():
        with factory() as session:
            yield session

    app_main.app.dependency_overrides[get_db] = override_db
    try:
        old_pwd = "initial-password-123"
        with factory() as setup_db:
            user = User(student_id="20266601", name="改密学生", role="student", password_hash=auth.hash_password(old_pwd))
            setup_db.add(user)
            setup_db.commit()
            token = auth.issue(setup_db, user)["access_token"]
            uid = user.id

        headers = {"Authorization": f"Bearer {token}"}
        real_hash = auth.hash_password
        logged_out_mid_hash = False

        def logout_during_new_hash(password: str) -> str:
            nonlocal logged_out_mid_hash
            digest = real_hash(password)
            if not logged_out_mid_hash:
                logged_out_mid_hash = True
                with closing(TestClient(app_main.app)) as logout_client:
                    out_res = logout_client.post("/api/auth/logout", headers=headers)
                    assert out_res.status_code == 200
            return digest

        monkeypatch.setattr(auth, "hash_password", logout_during_new_hash)
        with closing(TestClient(app_main.app)) as local_client:
            pwd_res = local_client.post(
                "/api/auth/password",
                headers=headers,
                json={"current_password": old_pwd, "new_password": "brand-new-password-456"},
            )
            assert pwd_res.status_code == 401
        monkeypatch.setattr(auth, "hash_password", real_hash)

        with factory() as check_db:
            from app.models import AuthSession

            assert list(check_db.scalars(select(AuthSession).where(AuthSession.user_id == uid))) == []
            assert auth.verify_password(old_pwd, check_db.get(User, uid).password_hash)
    finally:
        app_main.app.dependency_overrides = original_overrides
        engine.dispose()


def test_join_classroom_integrity_error_revalidates_disabled_user_and_rotated_code(db, student, classroom, monkeypatch):
    """P2-13: IntegrityError retry re-checks disabled status and join_code under lock."""
    from fastapi import HTTPException
    from sqlalchemy.exc import IntegrityError

    existing = db.get(Membership, (student["id"], classroom["id"]))
    if existing:
        db.delete(existing)
        db.commit()

    user = db.get(User, student["id"])
    real_commit = db.commit
    triggered = False

    def race_disable_user():
        nonlocal triggered
        if not triggered and any(isinstance(obj, Membership) for obj in db.new):
            triggered = True
            db.rollback()
            target_user = db.get(User, student["id"])
            target_user.disabled = True
            db.add(Membership(user_id=student["id"], classroom_id=classroom["id"]))
            real_commit()
            raise IntegrityError("INSERT INTO memberships", {}, Exception("duplicate key"))
        return real_commit()

    monkeypatch.setattr(db, "commit", race_disable_user)
    with pytest.raises(HTTPException) as exc_info:
        classroom_service.join_classroom(JoinInput(join_code=classroom["join_code"]), db, user)
    assert exc_info.value.status_code == 401


def test_assistant_deadline_persisted_survives_timeout_shrink_and_unifies_sse_terminal(
    client, db, student, teacher, classroom, monkeypatch
):
    """P0-2: trace['deadline_at'] protects active calls when timeout_seconds shrinks; SSE emits single authoritative terminal status."""
    from datetime import datetime, timedelta

    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setenv("REBORN_AI_TIMEOUT_SECONDS", "180")
    monkeypatch.setenv("REBORN_AI_USER_DAILY_TOKENS", "500000")
    monkeypatch.setattr(assistant, "CANCEL_POLL_INTERVAL", 60.0)
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    sid_long = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]
    sid_second = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]

    # Reserve a call under timeout_seconds=180, then backdate created_at by 60s while keeping its persisted deadline_at (+150s from now).
    student_user = db.get(User, student["id"])
    long_call = assistant.reserve_call(db, student_user, db.get(AssistantSession, sid_long), client_id="long-deadline-req")
    assert "deadline_at" in long_call.trace
    now_utc = datetime.now(UTC)
    long_call.created_at = now_utc - timedelta(seconds=60)
    long_call.trace = {**long_call.trace, "deadline_at": (now_utc + timedelta(seconds=150)).isoformat()}

    # Also seed a legacy call (no deadline_at) on teacher session aged 60s so shrinking timeout to 10s reclaims ONLY the legacy call.
    teacher_session = AssistantSession(user_id=teacher["id"], classroom_id=classroom["id"], material_id=186, runtime={})
    db.add(teacher_session)
    db.flush()
    legacy_call = AssistantCall(
        user_id=teacher["id"],
        classroom_id=classroom["id"],
        session_id=teacher_session.id,
        status="running",
        created_at=now_utc - timedelta(seconds=60),
        trace={},
    )
    db.add(legacy_call)
    db.commit()

    # Shrink runtime timeout_seconds from 180 -> 10 (60s > 10s + 30s, but long_call.deadline_at is still in the future!).
    monkeypatch.setenv("REBORN_AI_TIMEOUT_SECONDS", "10")
    reclaimed = assistant.recover_interrupted_calls(stale_only=True)
    assert reclaimed == 1
    db.expire_all()
    assert db.get(AssistantCall, long_call.id).status == "running"
    assert db.get(AssistantCall, legacy_call.id).status == "interrupted"

    # reserve_call on another session of the SAME student also honors trace["deadline_at"] and does NOT interrupt long_call.
    second_call = assistant.reserve_call(db, db.get(User, student["id"]), db.get(AssistantSession, sid_second))
    db.commit()
    db.expire_all()
    assert db.get(AssistantCall, long_call.id).status == "running"
    db.get(AssistantCall, long_call.id).status = "cancelled"
    db.get(AssistantCall, second_call.id).status = "cancelled"
    db.commit()

    # Unified SSE terminal event checks:
    # 1. Model exception AFTER call was already marked 'interrupted' emits ONE error event with status='interrupted' (never status-less error).
    class InterruptedThenBoomAgent:
        async def astream(self, *args, **kwargs):
            assistant.recover_interrupted_calls(stale_only=False)
            raise RuntimeError("upstream model failure after interrupt")
            yield  # pragma: no cover

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: InterruptedThenBoomAgent())
    res_intr = client.post(
        f"/api/assistant/sessions/{sid_long}/messages",
        json={"message": "中断后抛错", "page_no": 42, "client_request_id": "unified-intr-boom"},
        headers=student["headers"],
    )
    assert res_intr.status_code == 200
    assert res_intr.text.count("event: error") == 1
    assert "event: done" not in res_intr.text
    assert '"status": "interrupted"' in res_intr.text
    db.expire_all()
    placed = db.scalar(select(AssistantCall).where(AssistantCall.client_request_id == "unified-intr-boom"))
    assert "deadline_at" in (placed.trace or {})

    # 2. Normal model exception emits ONE error event with status='failed'.
    class BoomAgent:
        async def astream(self, *args, **kwargs):
            raise RuntimeError("model unavailable")
            yield  # pragma: no cover

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: BoomAgent())
    res_fail = client.post(
        f"/api/assistant/sessions/{sid_long}/messages",
        json={"message": "普通模型异常", "page_no": 42, "client_request_id": "unified-fail"},
        headers=student["headers"],
    )
    assert res_fail.status_code == 200
    assert res_fail.text.count("event: error") == 1
    assert "event: done" not in res_fail.text
    assert '"status": "failed"' in res_fail.text

    # 3. Settlement retries exhausted after model completion emits indeterminate 'settlement_pending' (never fake 'done' or 'failed').
    from types import SimpleNamespace
    from sqlalchemy.exc import SQLAlchemyError

    class OkAgent:
        async def astream(self, *args, **kwargs):
            yield ("messages", (SimpleNamespace(content="回答内容", usage_metadata={"total_tokens": 5}), {"langgraph_node": "model"}))

    def always_fail_settle(*args, **kwargs):
        raise SQLAlchemyError("simulated persistent DB write failure")

    monkeypatch.setattr(assistant.AgentFactory, "create", lambda *args: OkAgent())
    monkeypatch.setattr(assistant, "_settle_assistant_call", always_fail_settle)
    monkeypatch.setattr(assistant, "SETTLE_RETRY_BACKOFF_SECONDS", 0.001)
    res_settle_fail = client.post(
        f"/api/assistant/sessions/{sid_long}/messages",
        json={"message": "结算写库持续失败", "page_no": 42, "client_request_id": "unified-settle-exhausted"},
        headers=student["headers"],
    )
    assert res_settle_fail.status_code == 200
    assert res_settle_fail.text.count("event: error") == 1
    assert "event: done" not in res_settle_fail.text
    assert '"status": "settlement_pending"' in res_settle_fail.text
    assert '"status": "failed"' not in res_settle_fail.text


def test_drain_pending_settlements_loops_waves_and_warns_on_timeout(client, db, student, classroom, monkeypatch, caplog):
    """P1-5: drain_pending_settlements loops until _pending_settlements empties and logs unfinished request_ids on hard timeout."""
    import logging
    import threading

    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(assistant, "SessionLocal", factory)

    sid = client.post(
        "/api/assistant/sessions",
        json={"classroom_id": classroom["id"], "material_id": 186},
        headers=student["headers"],
    ).json()["id"]
    c1 = AssistantCall(user_id=student["id"], classroom_id=classroom["id"], session_id=sid, status="running")
    c2 = AssistantCall(user_id=student["id"], classroom_id=classroom["id"], session_id=sid, status="running")
    c_stuck = AssistantCall(
        id="stuck-settle-req-99",
        user_id=student["id"],
        classroom_id=classroom["id"],
        session_id=sid,
        status="running",
    )
    db.add_all([c1, c2, c_stuck])
    db.commit()

    real_settle = assistant._settle_assistant_call
    wave2_holder: list = []

    def chained_settle(*args):
        req_id = args[0]
        if req_id == c1.id:
            time.sleep(0.03)
            # Enqueue wave-2 settlement while drain_pending_settlements is already awaiting wave-1!
            fut2 = assistant._ensure_settlement_future(
                c2.id,
                lambda: (c2.id, sid, student["id"], "cancelled", 4, time.monotonic(), {"model_calls": 0}, [], [], None, 0, "w2", []),
            )
            wave2_holder.append(fut2)
        elif req_id == c2.id:
            time.sleep(0.04)
        return real_settle(*args)

    monkeypatch.setattr(assistant, "_settle_assistant_call", chained_settle)
    fut1 = assistant._ensure_settlement_future(
        c1.id,
        lambda: (c1.id, sid, student["id"], "cancelled", 3, time.monotonic(), {"model_calls": 0}, [], [], None, 0, "w1", []),
    )
    asyncio.run(assistant.drain_pending_settlements(timeout=3.0))
    assert fut1.done()
    assert len(wave2_holder) == 1 and wave2_holder[0].done()
    assert assistant._pending_settlements == {}

    # Hard timeout logs warning with remaining request_id list instead of swallowing silently.
    unblock = threading.Event()

    def blocked_settle(*args):
        unblock.wait(timeout=3.0)
        return real_settle(*args)

    monkeypatch.setattr(assistant, "_settle_assistant_call", blocked_settle)
    try:
        assistant._ensure_settlement_future(
            c_stuck.id,
            lambda: (c_stuck.id, sid, student["id"], "cancelled", 1, time.monotonic(), {"model_calls": 0}, [], [], None, 0, "s", []),
        )
        with caplog.at_level(logging.WARNING, logger=assistant.__name__):
            asyncio.run(assistant.drain_pending_settlements(timeout=0.05))
        assert "stuck-settle-req-99" in caplog.text
    finally:
        unblock.set()
        asyncio.run(assistant.drain_pending_settlements(timeout=3.0))


def test_judge_unhealthy_probe_keeps_reprobing_and_strict_bad_cases_zero_posts(
    client, db, student, classroom, branching_course, monkeypatch
):
    """P1-6 & P1-7: Unhealthy probe pauses claims without disabling 5s re-probe recovery; [None] and [{}] settle as infrastructure_error with 0 POSTs."""
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(practice, "SessionLocal", factory)
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "http://judge")
    monkeypatch.setattr(practice, "JUDGE_SLOT_REFILL_TIMEOUT", 0.04)

    with factory() as setup_db:
        setup_db.add(JudgeService(id=1, paused=False, health={"status": "healthy"}, events=[]))
        q = setup_db.get(Question, "course-476")
        q.samples = [{"input": "1", "output": "2"}]
        secret = setup_db.get(QuestionSecret, q.id)
        secret.hidden_cases = []
        setup_db.commit()

    # Part A (P1-7): [None] and [{}] bad case payloads must settle as infrastructure_error with ZERO HTTP POSTs.
    assert practice._valid_judge_payload("print(2)", [{"input": "1", "output": "2"}], True) is False
    assert practice._valid_judge_payload("print(2)", [{"input": 123, "output": "2"}], 1) is False
    bad_none_id = stage_server_submission(db, student, classroom, key="bad-cases-none", code="print(2)")["id"]
    bad_empty_dict_id = stage_server_submission(db, student, classroom, key="bad-cases-empty-dict", code="print(2)")["id"]
    bad_oob_pub_id = stage_server_submission(db, student, classroom, key="bad-cases-oob-pub", code="print(2)")["id"]
    with factory() as corrupt_db:
        corrupt_db.get(SubmissionPayload, bad_none_id).cases = [None]
        corrupt_db.get(SubmissionPayload, bad_empty_dict_id).cases = [{}]
        p_oob = corrupt_db.get(SubmissionPayload, bad_oob_pub_id)
        p_oob.cases = [{"input": "1", "output": "2"}]
        p_oob.public_count = 5
        corrupt_db.commit()

    bad_post_count = 0

    class CountingTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            nonlocal bad_post_count
            bad_post_count += 1
            return httpx.Response(200, json=[{"status": "Accepted", "exitStatus": 0, "files": {"stdout": "", "stderr": ""}}])

    async def run_bad_payloads():
        async with create_judge_http_client(transport=CountingTransport()) as shared_client:
            await practice.reconcile_once(client=shared_client)

    asyncio.run(run_bad_payloads())
    assert bad_post_count == 0
    db.expire_all()
    assert db.get(Submission, bad_none_id).status == "infrastructure_error"
    assert db.get(Submission, bad_empty_dict_id).status == "infrastructure_error"
    assert db.get(Submission, bad_oob_pub_id).status == "infrastructure_error"

    # Part B (P1-6): Probe goes unhealthy while SLOW is in-flight, then recovers on subsequent periodic probe -> resumes claiming BEFORE SLOW finishes!
    slow_id = stage_server_submission(db, student, classroom, key="reprobe-slow", code="SLOW-INFLIGHT")["id"]
    finish_order: list[str] = []
    probe_seq = 0
    recovered_id_holder: list[str] = []

    class ReprobeTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            code = body["cmd"][0]["copyIn"]["main.py"]["content"]
            if code == "SLOW-INFLIGHT":
                await asyncio.sleep(0.28)
            else:
                await asyncio.sleep(0.01)
            finish_order.append(code)
            return httpx.Response(200, json=[{"status": "Accepted", "exitStatus": 0, "files": {"stdout": "2\n", "stderr": ""}}])

    async def scripted_probe() -> bool:
        nonlocal probe_seq
        probe_seq += 1
        if probe_seq == 1:
            return True
        if probe_seq == 2:
            # Sandbox goes unhealthy! Stage a fast submission while unhealthy; it must wait until probe_seq >= 3 recovers.
            if not recovered_id_holder:
                staged = stage_server_submission(db, student, classroom, key="reprobe-fast-after-heal", code="FAST-AFTER-HEAL")
                recovered_id_holder.append(staged["id"])
            return False
        return True

    async def run_reprobe_recovery():
        token = practice._worker_probe_hooks.set((scripted_probe, lambda: 0.04))
        try:
            async with create_judge_http_client(transport=ReprobeTransport()) as shared_client:
                await practice.reconcile_once(client=shared_client)
        finally:
            practice._worker_probe_hooks.reset(token)

    asyncio.run(run_reprobe_recovery())
    assert probe_seq >= 3
    # FAST-AFTER-HEAL was claimed as soon as probe #3 recovered and completed BEFORE SLOW-INFLIGHT!
    assert finish_order == ["FAST-AFTER-HEAL", "SLOW-INFLIGHT"]
    db.expire_all()
    assert db.get(Submission, slow_id).status == "accepted"
    assert db.get(Submission, recovered_id_holder[0]).status == "accepted"


def test_roster_short_legacy_student_disappearing_after_preview_returns_409_not_422(tmp_path, monkeypatch):
    """P1-8: If a legacy <8-digit student existed during Phase 1 preview and vanished before Phase 3 lock, return 409 (not 422)."""
    db_file = tmp_path / "short_sid_race.sqlite3"
    engine = build_engine("sqlite:///" + db_file.as_posix())
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    original_overrides = dict(app_main.app.dependency_overrides)

    def override_db():
        with factory() as session:
            yield session

    app_main.app.dependency_overrides[get_db] = override_db
    try:
        with factory() as setup_db:
            teacher = User(student_id="94000001", name="教师", role="teacher", password_hash=auth.hash_password("teacher-pass-123"))
            legacy_short = User(student_id="0012", name="短学号老生", role="student", password_hash=auth.hash_password("legacy-pass-123"))
            setup_db.add_all([teacher, legacy_short])
            setup_db.flush()
            course = empty_course(teacher.id)
            setup_db.add(course)
            setup_db.flush()
            room = Classroom(name="一班", course_id=course.id, join_code="SHORT-SID-1")
            setup_db.add(room)
            setup_db.commit()
            headers = {"Authorization": "Bearer " + auth.issue(setup_db, teacher)["access_token"]}
            room_id = room.id
            short_uid = legacy_short.id

        real_hash = student_accounts.hash_password
        deleted_mid_phase2 = False

        def delete_short_during_phase2(password: str) -> str:
            nonlocal deleted_mid_phase2
            digest = real_hash(password)
            if not deleted_mid_phase2:
                deleted_mid_phase2 = True
                with factory() as deleter:
                    target = deleter.get(User, short_uid)
                    if target is not None:
                        deleter.delete(target)
                        deleter.commit()
            return digest

        monkeypatch.setattr(student_accounts, "hash_password", delete_short_during_phase2)
        with closing(TestClient(app_main.app)) as local_client:
            res = local_client.post(
                f"/api/teacher/classrooms/{room_id}/students",
                headers=headers,
                json={
                    "students": [
                        {"student_id": "20265888", "name": "正常新生"},
                        {"student_id": "0012", "name": "短学号老生"},
                    ]
                },
            )
            assert res.status_code == 409, res.text
        monkeypatch.setattr(student_accounts, "hash_password", real_hash)

        with factory() as check_db:
            assert check_db.scalar(select(User).where(User.student_id == "20265888")) is None
            assert list(check_db.scalars(select(Membership.user_id).where(Membership.classroom_id == room_id))) == []
    finally:
        app_main.app.dependency_overrides = original_overrides
        engine.dispose()
