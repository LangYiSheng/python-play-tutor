"""Concurrency, connection-release, SQL-budget and crash-safety tests for Track 2."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
import io
from pathlib import Path
import threading
import time
from typing import Any
import wave

from fastapi.testclient import TestClient
import httpx
from PIL import Image
from pypdf import PdfWriter
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.course_packages import service as pkg_service
from app.db import Base, get_db
from app.main import app
from app.materials.storage import LocalStorage, get_storage, storage_root
import app.materials.service as materials_service
import app.materials.batch_upload as materials_batch_upload
from app.models import CourseInstance, Material, User
from app.narration import audio, jobs, render, repository, task_commands, tts, voices
from app.narration.models import PageContent, PageNarration
import app.teacher_scope as teacher_scope
from conftest import bind_test_course, make_student_account
from fixture_seed import seed
from test_narration import material_fixture, url
from test_narration_generation import doc_material


def _make_pdf_bytes(page_count: int = 2) -> bytes:
    writer = PdfWriter()
    for _ in range(page_count):
        writer.add_blank_page(width=400, height=300)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _sample_wav(seconds: float = 0.6, rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x02\x00" * int(rate * seconds))
    return buf.getvalue()


@contextmanager
def _pooled_env(tmp_path: Path, *, pool_size: int = 2) -> Iterator[tuple[Any, sessionmaker[Session]]]:
    """Build a real QueuePool SQLite database to verify connection checkout release."""
    db_file = tmp_path / "pooled.sqlite3"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
        pool_size=pool_size,
        max_overflow=0,
        pool_timeout=2.0,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, autoflush=False, autocommit=False, expire_on_commit=False)
    with factory() as session:
        seed(session)

    def _override_db() -> Iterator[Session]:
        session = factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_db
    try:
        yield engine, factory
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _seed_pooled_classroom(factory: sessionmaker[Session]) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], int]:
    from app.auth import hash_password, issue

    with factory() as session:
        teacher_row = User(
            student_id="880001",
            name="池测教师",
            role="teacher",
            password_hash=hash_password("teacher-password-123"),
        )
        session.add(teacher_row)
        session.commit()
        teacher = {
            "id": teacher_row.id,
            "headers": {"Authorization": "Bearer " + issue(session, teacher_row)["access_token"]},
        }
        student = make_student_account(session, "880002", "池测学生")

    with closing(TestClient(app)) as tc:
        course = tc.post("/api/teacher/courses", json={"name": "并发池测课程"}, headers=teacher["headers"]).json()
        cls_res = tc.post(
            f"/api/teacher/courses/{course['id']}/classrooms",
            json={"name": "并发池测班"},
            headers=teacher["headers"],
        )
        assert cls_res.status_code == 201, cls_res.text
        classroom = cls_res.json()
        with factory() as session:
            instance = bind_test_course(session, classroom["id"])
            instance_id = instance.id
        assert tc.post("/api/classrooms/join", json={"join_code": classroom["join_code"]}, headers=student["headers"]).status_code == 200
        for ch_id in (179, 180):
            session_put = tc.put(
                f"/api/teacher/classrooms/{classroom['id']}/releases/{ch_id}",
                json={"status": "published"},
                headers=teacher["headers"],
            )
            assert session_put.status_code == 200
    return teacher, student, classroom, instance_id


def test_private_file_and_audio_streams_release_pool_before_transfer_and_support_ranges(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """INFRA-01 & INFRA-07: Streaming holds 0 DB connections, supports Range 200/206/416, and creates no .narration-stream copy."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    with _pooled_env(tmp_path, pool_size=2) as (engine, factory):
        teacher, student, classroom, instance_id = _seed_pooled_classroom(factory)
        storage = get_storage()

        raw_file = tmp_path / "lecture.pdf"
        pdf_payload = _make_pdf_bytes(1) + b"\n%" + (b"X" * 8192)
        raw_file.write_bytes(pdf_payload)
        storage.put("materials/pooled.pdf", raw_file)

        raw_audio = tmp_path / "page1.mp3"
        audio_payload = b"ID3" + bytes(range(256)) * 40
        raw_audio.write_bytes(audio_payload)
        audio_storage_key = audio.audio_key(999, 1, repository.text_hash("第一页标准讲稿。"), "mp3")
        storage.put(audio_storage_key, raw_audio)

        with factory() as session:
            mat = Material(
                course_instance_id=instance_id,
                stable_id="pooled-mat",
                title="流式课件",
                kind="pdf",
                status="ready",
                storage_key="materials/pooled.pdf",
                content={"library_available": True, "pages": [{"id": 1, "page_no": 1, "title": "P1", "text": "正文内容"}]},
            )
            session.add(mat)
            session.flush()
            from app.content_relations import set_material_chapters

            set_material_chapters(session, mat.id, [179])
            p_hash = repository.narration_hash(session, mat, 1)
            session.add(
                PageNarration(
                    material_id=mat.id,
                    page_no=1,
                    text="第一页标准讲稿。",
                    status="accepted",
                    page_hash=p_hash,
                    audio_key=audio_storage_key,
                    audio_text_hash=repository.text_hash("第一页标准讲稿。"),
                    audio_seconds=12,
                )
            )
            session.commit()
            mat_id = mat.id

        checked_out_during_chunks: list[int] = []
        orig_open_range = LocalStorage.open_range

        def spy_open_range(
            self: LocalStorage, key: str, resolve_range: Any
        ) -> tuple[int, int, int, bool, Iterator[bytes]]:
            size, start, end, partial, inner_iter = orig_open_range(self, key, resolve_range)

            def _wrapped() -> Iterator[bytes]:
                checked_out_during_chunks.append(engine.pool.checkedout())
                yield from inner_iter

            return size, start, end, partial, _wrapped()

        monkeypatch.setattr(LocalStorage, "open_range", spy_open_range)

        with closing(TestClient(app)) as tc:
            file_url = f"/api/materials/{mat_id}/file?classroom_id={classroom['id']}"
            r_full = tc.get(file_url, headers=student["headers"])
            assert r_full.status_code == 200
            assert r_full.content == pdf_payload
            assert r_full.headers["accept-ranges"] == "bytes"
            assert "private, no-store" in r_full.headers["cache-control"]
            assert r_full.headers["x-content-type-options"] == "nosniff"

            r_part = tc.get(file_url, headers={**student["headers"], "Range": "bytes=0-3"})
            assert r_part.status_code == 206
            assert r_part.content == b"%PDF"
            assert r_part.headers["content-range"] == f"bytes 0-3/{len(pdf_payload)}"

            r_416 = tc.get(file_url, headers={**student["headers"], "Range": f"bytes={len(pdf_payload) + 10}-"})
            assert r_416.status_code == 416
            assert r_416.headers["accept-ranges"] == "bytes"
            assert "private, no-store" in r_416.headers["cache-control"]
            assert r_416.headers["x-content-type-options"] == "nosniff"

            # Student & teacher narration audio Range + zero connection checkout + no .narration-stream directory
            for audio_url, hdrs in (
                (f"/api/materials/{mat_id}/narrations/1/audio?classroom_id={classroom['id']}", student["headers"]),
                (f"/api/teacher/courses/{classroom['course_id']}/materials/{mat_id}/narrations/1/audio/file", teacher["headers"]),
            ):
                a_full = tc.get(audio_url, headers=hdrs)
                assert a_full.status_code == 200
                assert a_full.content == audio_payload
                assert a_full.headers["accept-ranges"] == "bytes"
                assert "private, no-store" in a_full.headers["cache-control"]
                assert f"narration-{mat_id}-1.mp3" in a_full.headers["content-disposition"]

                a_part = tc.get(audio_url, headers={**hdrs, "Range": "bytes=0-2"})
                assert a_part.status_code == 206
                assert a_part.content == b"ID3"
                assert a_part.headers["content-range"] == f"bytes 0-2/{len(audio_payload)}"

                a_416 = tc.get(audio_url, headers={**hdrs, "Range": f"bytes={len(audio_payload) + 5}-"})
                assert a_416.status_code == 416
                assert a_416.headers["accept-ranges"] == "bytes"
                assert "private, no-store" in a_416.headers["cache-control"]
                assert a_416.headers["x-content-type-options"] == "nosniff"

        assert checked_out_during_chunks and all(count == 0 for count in checked_out_during_chunks)
        assert not (storage_root() / ".narration-stream").exists()


def test_concurrent_same_course_uploads_do_not_deadlock_and_clean_orphans_on_conflict(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """INFRA-03: Concurrent uploads to the same course never deadlock the event loop and delete orphan storage keys on DB failure."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    with _pooled_env(tmp_path, pool_size=4) as (_engine, factory):
        teacher, _student, classroom, _instance_id = _seed_pooled_classroom(factory)
        course_id = classroom["course_id"]

        # Simulate PostgreSQL transaction-level exclusive advisory lock on course_id
        course_mutex = threading.Lock()
        orig_own_course = teacher_scope.own_course

        def blocking_own_course(db: Session, user: User, cid: int, *, exclusive: bool = False) -> CourseInstance:
            if exclusive and not db.info.get("_sim_course_lock_held"):
                acquired = course_mutex.acquire(timeout=4.0)
                if not acquired:
                    raise RuntimeError("Simulated advisory lock deadlocked")
                db.info["_sim_course_lock_held"] = True

                def _release_lock(*_args: Any) -> None:
                    if db.info.pop("_sim_course_lock_held", False):
                        course_mutex.release()

                event.listen(db, "after_commit", _release_lock)
                event.listen(db, "after_soft_rollback", _release_lock)
            return orig_own_course(db, user, cid, exclusive=exclusive)

        monkeypatch.setattr(materials_service, "own_course", blocking_own_course)
        monkeypatch.setattr(materials_batch_upload, "own_course", blocking_own_course)

        pdf_bytes = _make_pdf_bytes(1)

        async def _run_concurrent_uploads() -> tuple[httpx.Response, httpx.Response, httpx.Response, httpx.Response]:
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                r1, r2 = await asyncio.wait_for(
                    asyncio.gather(
                        ac.post(
                            f"/api/teacher/courses/{course_id}/materials/upload",
                            headers=teacher["headers"],
                            data={"title": "第31章 并发单传A"},
                            files={"file": ("ch31.pdf", pdf_bytes, "application/pdf")},
                        ),
                        ac.post(
                            f"/api/teacher/courses/{course_id}/materials/upload",
                            headers=teacher["headers"],
                            data={"title": "第32章 并发单传B"},
                            files={"file": ("ch32.pdf", pdf_bytes, "application/pdf")},
                        ),
                    ),
                    timeout=5.0,
                )
                b1, b2 = await asyncio.wait_for(
                    asyncio.gather(
                        ac.post(
                            f"/api/teacher/courses/{course_id}/materials/upload-batch",
                            headers=teacher["headers"],
                            files=[("files", ("第33章 批量A.pdf", pdf_bytes, "application/pdf"))],
                        ),
                        ac.post(
                            f"/api/teacher/courses/{course_id}/materials/upload-batch",
                            headers=teacher["headers"],
                            files=[("files", ("第34章 批量B.pdf", pdf_bytes, "application/pdf"))],
                        ),
                    ),
                    timeout=5.0,
                )
                return r1, r2, b1, b2

        r1, r2, b1, b2 = asyncio.run(_run_concurrent_uploads())
        assert r1.status_code == 201 and r2.status_code == 201
        assert b1.status_code == 201 and b2.status_code == 201

        # Verify orphan storage cleanup when commit_content fails
        mat_dir = storage_root() / "materials"
        before_files = set(mat_dir.glob("*")) if mat_dir.exists() else set()
        from sqlalchemy.exc import IntegrityError

        def fail_commit(db: Session, instance_id: int | None) -> None:
            raise IntegrityError("update", {}, RuntimeError("conflict"))

        monkeypatch.setattr(materials_service, "commit_content", fail_commit)
        monkeypatch.setattr(materials_batch_upload, "commit_content", fail_commit)

        with closing(TestClient(app)) as tc:
            s_conflict = tc.post(
                f"/api/teacher/courses/{course_id}/materials/upload",
                headers=teacher["headers"],
                data={"title": "冲突单传"},
                files={"file": ("conflict.pdf", pdf_bytes, "application/pdf")},
            )
            assert s_conflict.status_code == 409
            b_conflict = tc.post(
                f"/api/teacher/courses/{course_id}/materials/upload-batch",
                headers=teacher["headers"],
                files=[("files", ("conflict-batch.pdf", pdf_bytes, "application/pdf"))],
            )
            assert b_conflict.status_code == 409

        after_files = set(mat_dir.glob("*")) if mat_dir.exists() else set()
        assert after_files == before_files


def test_voice_operations_do_not_block_event_loop_or_hold_db_and_clean_sample_on_write_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """INFRA-02: Enroll/refresh/delete/preview hold 0 DB connections during remote calls and keep /api/health responsive."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://dashscope.local")
    monkeypatch.setenv("REBORN_TTS_API_KEY", "test-dash-key")
    monkeypatch.setenv("REBORN_TTS_MODEL", "cosyvoice-v3-plus")
    monkeypatch.setenv("REBORN_TTS_VOICE", "longanhuan_v3.1")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")

    with _pooled_env(tmp_path, pool_size=2) as (engine, factory):
        teacher, _student, _classroom, _instance_id = _seed_pooled_classroom(factory)
        remote_entered = threading.Event()
        allow_remote_finish = threading.Event()
        pool_during_remote: list[tuple[str, int]] = []
        create_calls = 0

        def fake_create(config: Any, *, target_model: str, prefix: str, mime: str, audio_bytes: bytes) -> tuple[str, str]:
            nonlocal create_calls
            create_calls += 1
            pool_during_remote.append(("enroll", engine.pool.checkedout()))
            remote_entered.set()
            allow_remote_finish.wait(timeout=3.0)
            return f"voice-{create_calls}", "processing"

        def fake_query(config: Any, *, target_model: str, voice_id: str) -> tuple[str, str]:
            pool_during_remote.append(("refresh", engine.pool.checkedout()))
            return "ready", ""

        def fake_delete(config: Any, *, target_model: str, voice_id: str) -> None:
            pool_during_remote.append(("delete", engine.pool.checkedout()))

        def fake_synth(text: str, *, settings_override: Any = None) -> bytes:
            pool_during_remote.append(("preview", engine.pool.checkedout()))
            return b"ID3" + b"\x00" * 1024

        monkeypatch.setattr(voices, "_call_dashscope_create_voice", fake_create)
        monkeypatch.setattr(voices, "_call_dashscope_query_voice", fake_query)
        monkeypatch.setattr(voices, "_call_dashscope_delete_voice", fake_delete)
        monkeypatch.setattr(tts, "synthesize", fake_synth)

        wav_bytes = _sample_wav()

        async def _verify_non_blocking_enroll() -> dict[str, Any]:
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                enroll_task = asyncio.create_task(
                    ac.post(
                        "/api/teacher/voices/enroll",
                        headers=teacher["headers"],
                        data={"name": "异步复刻音色", "consent": "true"},
                        files={"file": ("sample.wav", wav_bytes, "audio/wav")},
                    )
                )
                await asyncio.to_thread(remote_entered.wait, 2.0)
                assert remote_entered.is_set()
                t0 = time.perf_counter()
                health = await ac.get("/api/health")
                elapsed = time.perf_counter() - t0
                assert health.status_code == 200
                assert elapsed < 0.5
                allow_remote_finish.set()
                resp = await enroll_task
                assert resp.status_code == 201, resp.text
                return resp.json()

        created_voice = asyncio.run(_verify_non_blocking_enroll())
        vid = created_voice["id"]

        with closing(TestClient(app)) as tc:
            ref = tc.post(f"/api/teacher/voices/{vid}/refresh", headers=teacher["headers"])
            assert ref.status_code == 200 and ref.json()["status"] == "ready"

            prev = tc.post(f"/api/teacher/voices/{vid}/preview", headers=teacher["headers"], json={"text": "试听无连接"})
            assert prev.status_code == 200 and prev.content.startswith(b"ID3")

            rem = tc.delete(f"/api/teacher/voices/{vid}", headers=teacher["headers"])
            assert rem.status_code == 204

        assert [op for op, _ in pool_during_remote] == ["enroll", "refresh", "preview", "delete"]
        assert all(checked == 0 for _, checked in pool_during_remote)

        # Simulate write-phase quota/commit failure: sample_key cleaned up & remote create NOT retried
        sample_dir = storage_root() / "voice-samples" / str(teacher["id"])
        before_samples = set(sample_dir.glob("*")) if sample_dir.exists() else set()
        calls_before = create_calls
        check_count = 0
        orig_quota = voices._check_teacher_voice_quota

        def fail_second_quota_check(db: Session, user_id: int) -> None:
            nonlocal check_count
            check_count += 1
            if check_count >= 2:
                raise ValueError("并发配额已满")
            orig_quota(db, user_id)

        monkeypatch.setattr(voices, "_check_teacher_voice_quota", fail_second_quota_check)
        with closing(TestClient(app)) as tc:
            failed = tc.post(
                "/api/teacher/voices/enroll",
                headers=teacher["headers"],
                data={"name": "并发超额音色", "consent": "true"},
                files={"file": ("sample.wav", wav_bytes, "audio/wav")},
            )
            assert failed.status_code == 422
        assert create_calls == calls_before + 1
        after_samples = set(sample_dir.glob("*")) if sample_dir.exists() else set()
        assert after_samples == before_samples


def test_fifty_page_narration_list_and_single_page_audio_sql_budget(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any], student: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """INFRA-06: 50-page narration list covers mixed review/digest/audio states in O(1) SQL and matches default-arg visible()."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    storage = get_storage()
    raw_mp3 = tmp_path / "sample.mp3"
    raw_mp3.write_bytes(b"ID3" + b"\x00" * 512)

    page_texts = [f"第{i}页原始讲义正文" for i in range(1, 51)]
    material = material_fixture(db, classroom, page_texts)
    db.flush()

    # Pages 1..48 & 50 have digested PageContent; page 49 is a legacy page WITHOUT PageContent row.
    for pno in range(1, 51):
        if pno == 49:
            continue
        c_row = PageContent(
            material_id=material.id,
            page_no=pno,
            raw_text_hash=repository.raw_hash(page_texts[pno - 1]),
            title=f"主题{pno}",
            topic=f"要点{pno}",
            tags=["Python"],
            text=f"第{pno}页整理稿正文",
            status="accepted",
            source="teacher",
            image_state="policy",
        )
        db.add(c_row)
    db.flush()

    contents_by_no = repository.content_map(db, material.id)
    for pno in range(1, 51):
        spoken_text = f"第{pno}页审校通过讲稿。"
        t_hash = repository.text_hash(spoken_text)
        a_key = audio.audio_key(material.id, pno, t_hash, "mp3")
        storage.put(a_key, raw_mp3)
        status = "accepted"
        recorded_hash = t_hash
        if pno == 47:
            status = "draft"
        elif pno == 48:
            status = "rejected"
        elif pno == 50:
            # Accepted text edited after audio was recorded -> audio_text_hash mismatch -> audio=False
            recorded_hash = repository.text_hash("旧版尚未重录的讲稿。")
        db.add(
            PageNarration(
                material_id=material.id,
                page_no=pno,
                text=spoken_text,
                target_seconds=60,
                status=status,
                source="teacher",
                page_hash=repository.narration_page_hash(material, pno, page_texts[pno - 1], contents_by_no.get(pno)),
                audio_key=a_key,
                audio_text_hash=recorded_hash,
                audio_seconds=15,
            )
        )
    # Orphan narration row for removed page 55 (missing from material.content["pages"]) -> synced to stale
    db.add(
        PageNarration(
            material_id=material.id,
            page_no=55,
            text="已删页残留讲稿。",
            target_seconds=60,
            status="accepted",
            source="teacher",
            page_hash="outdated-removed-page-hash",
            audio_key=None,
            audio_text_hash=None,
            audio_seconds=None,
        )
    )
    db.commit()

    statements: list[str] = []

    def _record_sql(_conn: Any, _cursor: Any, statement: str, _params: Any, _context: Any, _many: Any) -> None:
        statements.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", _record_sql)
    try:
        # 1. Preloaded batch path vs default-arg path (used by assistant_context.py):
        #    SQL metric = all statements executed against Session bind (<= 3 even when syncing stale page 55).
        statements.clear()
        p_map = repository.page_map(material)
        n_rows = repository.rows(db, material.id)
        c_map = repository.content_map(db, material.id)
        changed = repository.sync_staleness(db, material, pages=p_map, contents=c_map, items=n_rows)
        assert changed is True
        vis_batch = repository.visible(db, material, pages=p_map, contents=c_map, items=n_rows)
        assert len(statements) <= 3
        db.commit()

        # Verify default-argument repository.visible(db, material) (assistant_context path) is 100% equivalent in <= 2 SQLs
        statements.clear()
        vis_default = repository.visible(db, material)
        assert len(statements) <= 2
        assert [(r.page_no, r.text) for r in vis_default] == [(r.page_no, r.text) for r in vis_batch]
        expected_visible_pages = [*range(1, 47), 49, 50]
        assert [r.page_no for r in vis_batch] == expected_visible_pages
        db.commit()

        # 2. Student 50-page narration list HTTP endpoint:
        #    Metric A (narration tables: page_narrations + page_contents) <= 2 SQLs;
        #    Metric B (full HTTP request including student auth + chapter unlock scope) <= 30 constant O(1) SQLs (vs ~225 before).
        statements.clear()
        res = client.get(f"/api/materials/{material.id}/narrations?classroom_id={classroom['id']}", headers=student["headers"])
        assert res.status_code == 200
        s_pages = res.json()["pages"]
        assert [p["page_no"] for p in s_pages] == expected_visible_pages
        by_no = {p["page_no"]: p for p in s_pages}
        assert by_no[49]["audio"] is True  # Legacy page without PageContent still valid & playable
        assert by_no[50]["audio"] is False  # Audio hash mismatch reported as audio=False
        assert all(by_no[p]["audio"] is True for p in range(1, 47))
        narration_sql = [s for s in statements if "page_narrations" in s or "page_contents" in s]
        assert len(narration_sql) <= 2
        assert len(statements) <= 30

        # 3. Teacher 50-page narration list HTTP endpoint:
        #    narration-table SQL <= 2; full HTTP endpoint SQL (including teacher auth/scope) <= 8.
        statements.clear()
        t_res = client.get(url(classroom, material), headers=teacher["headers"])
        assert t_res.status_code == 200
        t_pages = {p["page_no"]: p for p in t_res.json()["pages"]}
        assert len(t_pages) == 50
        assert t_pages[47]["narration"]["status"] == "draft"
        assert t_pages[48]["narration"]["status"] == "rejected"
        assert t_pages[49]["digest"] is None and t_pages[49]["narration"]["status"] == "accepted"
        t_narration_sql = [s for s in statements if "page_narrations" in s or "page_contents" in s]
        assert len(t_narration_sql) <= 2
        assert len(statements) <= 8

        # 4. Single-page audio stream only queries target page (<= 2 narration queries) and 404s on hash-mismatched page 50
        statements.clear()
        s_audio = client.get(
            f"/api/materials/{material.id}/narrations/25/audio?classroom_id={classroom['id']}",
            headers=student["headers"],
        )
        assert s_audio.status_code == 200
        single_narration_sql = [s for s in statements if "page_narrations" in s or "page_contents" in s]
        assert len(single_narration_sql) <= 2

        mismatch_audio = client.get(
            f"/api/materials/{material.id}/narrations/50/audio?classroom_id={classroom['id']}",
            headers=student["headers"],
        )
        assert mismatch_audio.status_code == 404
    finally:
        event.remove(engine, "before_cursor_execute", _record_sql)


def test_page_image_singleflight_deduplicates_pdftoppm_and_avoids_local_pdf_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """INFRA-12: Concurrent misses on the same cold slide invoke pdftoppm once, copy PDF 0 times on LocalStorage, and hold 0 DB connections."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    render._PAGE_CACHE.clear()

    with _pooled_env(tmp_path, pool_size=2) as (engine, factory):
        teacher, student, classroom, instance_id = _seed_pooled_classroom(factory)
        pdf_file = tmp_path / "deck.pdf"
        pdf_file.write_bytes(_make_pdf_bytes(2))
        get_storage().put("materials/slides.pdf", pdf_file)

        with factory() as session:
            mat = Material(
                course_instance_id=instance_id,
                stable_id="sf-slides",
                title="并发渲染课件",
                kind="pdf",
                status="ready",
                storage_key="materials/slides.pdf",
                content={"library_available": True, "pages": [{"id": 1, "page_no": 1, "title": "P1", "text": "Slide"}]},
            )
            session.add(mat)
            session.flush()
            from app.content_relations import set_material_chapters

            set_material_chapters(session, mat.id, [179])
            session.commit()
            mat_id = mat.id

        copy_calls = 0
        orig_copy_to = LocalStorage.copy_to

        def spy_copy_to(self: LocalStorage, key: str, destination: Path) -> None:
            nonlocal copy_calls
            copy_calls += 1
            orig_copy_to(self, key, destination)

        monkeypatch.setattr(LocalStorage, "copy_to", spy_copy_to)
        monkeypatch.setattr(render.shutil, "which", lambda name: "/usr/bin/pdftoppm" if name == "pdftoppm" else None)

        render_calls = 0
        pool_during_render: list[int] = []

        def fake_subprocess_run(command: list[str], **_kwargs: Any) -> Any:
            nonlocal render_calls
            render_calls += 1
            time.sleep(0.15)
            pool_during_render.append(engine.pool.checkedout())
            prefix = Path(command[-1])
            out_png = prefix.parent / f"{prefix.name}-1.png"
            img = Image.new("RGB", (64, 36), (30, 90, 160))
            img.save(out_png, format="PNG")
            return None

        monkeypatch.setattr(render.subprocess, "run", fake_subprocess_run)

        def _fetch_student_image(_idx: int) -> tuple[int, bytes]:
            with closing(TestClient(app)) as tc:
                resp = tc.get(
                    f"/api/materials/{mat_id}/narrations/1/page-image?classroom_id={classroom['id']}",
                    headers=student["headers"],
                )
                return resp.status_code, resp.content

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(_fetch_student_image, range(6)))

        assert all(code == 200 and body[:3] == b"\xff\xd8\xff" for code, body in results)
        assert len({body for _, body in results}) == 1
        assert render_calls == 1
        assert copy_calls == 0
        assert pool_during_render == [0]

        # Also verify single-page PDF avoids LocalStorage.copy_to and releases DB before slicing
        with closing(TestClient(app)) as tc:
            pdf_res = tc.get(
                f"/api/teacher/courses/{classroom['course_id']}/materials/{mat_id}/narrations/2/page-pdf",
                headers=teacher["headers"],
            )
            assert pdf_res.status_code == 200
        assert copy_calls == 0


def test_single_page_short_transactions_and_deferred_old_audio_deletion_on_commit_failure(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any], student: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """INFRA-11 & INFRA-15: Generate/TTS/Knowledge release tx before remote calls; failed commit preserves previous audio."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_VOICE", "Meilin")
    monkeypatch.setenv("REBORN_TTS_MODEL", "zonos3-mini")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")

    tx_during_llm: list[bool] = []
    tx_during_tts: list[bool] = []
    synth_round = 0

    def fake_chat(messages: list[dict[str, Any]], *, settings: Any, model: str, **_kwargs: Any) -> dict[str, Any]:
        tx_during_llm.append(db.in_transaction())
        system = str(messages[0].get("content") or "")
        if "课程知识图谱的编者" in system:
            return {
                "raw": {"sections": [{"section": "本章", "points": [{"title": "短事务知识点", "pages": [1], "brief": "验证连接释放"}]}]},
                "text": "",
                "usage": {},
                "model": model,
            }
        return {
            "raw": {"pages": [{"page_no": 1, "text": "第一版审校通过音频讲稿。", "anchors": []}]},
            "text": "",
            "bridge_in": "",
            "anchors": [],
            "usage": {},
            "model": model,
        }

    def fake_synth(text: str, *, settings_override: Any = None) -> bytes:
        nonlocal synth_round
        synth_round += 1
        tx_during_tts.append(db.in_transaction())
        return b"ID3" + f"v{synth_round}-".encode("ascii") + b"\x00" * 1024

    monkeypatch.setattr("app.narration.client.chat", fake_chat)
    monkeypatch.setattr(tts, "synthesize", fake_synth)

    material = doc_material(db, classroom, "变量与循环基础正文" * 25)
    db.commit()

    # 1. Single-page generate releases DB transaction during LLM call
    gen = client.post(url(classroom, material, "/1/generate"), json=None, headers=teacher["headers"])
    assert gen.status_code == 200, gen.text
    assert tx_during_llm == [False]
    assert client.post(url(classroom, material, "/1/accept"), headers=teacher["headers"]).status_code == 200

    # 2. Knowledge extraction stage releases DB transaction during LLM call
    tx_during_llm.clear()
    repository.acquire(db, material, "pipeline", db.get(User, teacher["id"]))
    assert task_commands._extract_knowledge(db, material, extra=None) is True
    repository.release(db, material.id)
    assert tx_during_llm and all(in_tx is False for in_tx in tx_during_llm)

    # 3. Initial single-page audio synthesis succeeds and releases DB tx during TTS
    a1 = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert a1.status_code == 200, a1.text
    key_v1 = a1.json()["key"]
    assert tx_during_tts == [False]
    storage = get_storage()
    assert storage.size(key_v1) > 0

    # 4. Simulate DB commit failure right after commit_synthesized_page stages key_v2: key_v1 MUST remain intact!
    real_commit = db.commit
    fail_next_audio_commit = True

    def flaky_commit() -> None:
        nonlocal fail_next_audio_commit
        if fail_next_audio_commit and db.info.get(audio.PENDING_DELETES_KEY):
            fail_next_audio_commit = False
            raise RuntimeError("simulated commit failure after staging replacement audio")
        real_commit()

    monkeypatch.setattr(db, "commit", flaky_commit)
    with pytest.raises(RuntimeError, match="simulated commit failure"):
        client.post(url(classroom, material, "/1/audio"), json={"force": True}, headers=teacher["headers"])

    assert not db.info.get(audio.PENDING_DELETES_KEY)
    assert storage.size(key_v1) > 0
    student_audio = client.get(
        f"/api/materials/{material.id}/narrations/1/audio?classroom_id={classroom['id']}",
        headers=student["headers"],
    )
    assert student_audio.status_code == 200
    assert student_audio.content.startswith(b"ID3v1-")

    # 5. Next force=True synthesis commits cleanly -> key_v1 is now deleted, key_v2 is active
    monkeypatch.setattr(db, "commit", real_commit)
    a2 = client.post(url(classroom, material, "/1/audio"), json={"force": True}, headers=teacher["headers"])
    assert a2.status_code == 200, a2.text
    key_v2 = a2.json()["key"]
    assert key_v2 != key_v1
    with pytest.raises(FileNotFoundError):
        storage.size(key_v1)
    student_audio_v2 = client.get(
        f"/api/materials/{material.id}/narrations/1/audio?classroom_id={classroom['id']}",
        headers=student["headers"],
    )
    assert student_audio_v2.status_code == 200
    assert student_audio_v2.content.startswith(b"ID3v3-")


def test_narration_worker_skips_db_scan_when_slots_are_full(monkeypatch: pytest.MonkeyPatch) -> None:
    """INFRA-18: worker() does not poll _queued_ids while len(running) >= CONCURRENCY."""
    monkeypatch.setattr(jobs, "CONCURRENCY", 2)
    poll_calls = 0
    finish_first = asyncio.Event()
    finish_all = asyncio.Event()
    real_sleep = asyncio.sleep

    def fake_queued_ids() -> list[int]:
        nonlocal poll_calls
        poll_calls += 1
        return [101, 102, 103] if poll_calls == 1 else []

    monkeypatch.setattr(jobs, "_queued_ids", fake_queued_ids)

    ticks = 0

    async def fake_sleep(_delay: float) -> None:
        nonlocal ticks
        ticks += 1
        if ticks == 3:
            finish_first.set()
            await real_sleep(0)
            await real_sleep(0)
        elif ticks >= 4:
            finish_all.set()
            raise asyncio.CancelledError

    async def fake_to_thread(func: Any, *args: Any, **kwargs: Any) -> Any:
        if func is jobs._queued_ids:
            return func(*args, **kwargs)
        mid = args[0]
        if mid == 101:
            await finish_first.wait()
        else:
            await finish_all.wait()
        return None

    monkeypatch.setattr(jobs.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(jobs.asyncio, "to_thread", fake_to_thread)

    with pytest.raises(asyncio.CancelledError):
        asyncio.run(jobs.worker())

    # Tick 1 fills 2 slots (poll 1); Tick 2 & Tick 3 have 2 running slots so _queued_ids is skipped;
    # after finish_first sets on Tick 3, Tick 4 sees 1 running slot and polls once more (poll 2).
    assert poll_calls == 2


def test_course_package_preview_copies_and_validates_outside_exclusive_course_lock(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """INFRA-10: preview_available_course releases DB connection and avoids exclusive course lock during copy_directory & load_bundle."""
    from fixture_package import chapter_task_fixture

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(tmp_path / "exchange"))

    course_id = classroom["course_id"]
    instance = db.get(CourseInstance, course_id)
    assert instance is not None
    chapter_task_fixture(db, instance)
    db.commit()

    exp = client.get(f"/api/teacher/courses/{course_id}/export", headers=teacher["headers"])
    assert exp.status_code == 200, exp.text
    pkg_list = client.get(f"/api/teacher/courses/{course_id}/packages", headers=teacher["headers"]).json()["items"]
    pkg_key = pkg_list[0]["key"]

    events: list[tuple[str, bool]] = []
    orig_lock = pkg_service.lock_course_content
    orig_load = pkg_service.load_bundle

    def spy_lock(session: Session, cid: int, *, exclusive: bool = False) -> None:
        events.append(("lock_exclusive" if exclusive else "lock_shared", session.in_transaction()))
        orig_lock(session, cid, exclusive=exclusive)

    def spy_load(root: Path) -> dict[str, Any]:
        events.append(("load_bundle", db.in_transaction()))
        return orig_load(root)

    import app.course_packages.catalog as pkg_catalog

    orig_copy = pkg_catalog.copy_directory

    def spy_copy(source: Any, destination: Any, root: Any, limits: Any) -> str:
        events.append(("copy_directory", db.in_transaction()))
        return orig_copy(source, destination, root, limits)

    monkeypatch.setattr(pkg_service, "lock_course_content", spy_lock)
    monkeypatch.setattr(pkg_service, "load_bundle", spy_load)
    monkeypatch.setattr(pkg_catalog, "copy_directory", spy_copy)

    res = client.post(
        f"/api/teacher/courses/{course_id}/imports/available/preview",
        headers=teacher["headers"],
        json={"package_key": pkg_key},
    )
    assert res.status_code == 200, res.text
    names = [name for name, _ in events]
    assert names.index("copy_directory") < names.index("lock_exclusive")
    assert names.index("load_bundle") < names.index("lock_exclusive")
    assert dict(events)["copy_directory"] is False
    assert dict(events)["load_bundle"] is False


def test_single_upload_cancellation_while_waiting_for_course_lock_preserves_committed_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """P0 Item 1 (Single): Cancelling upload_material while _commit_single_upload waits on lock never deletes committed storage file."""
    from fastapi import UploadFile
    from sqlalchemy import select

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    with _pooled_env(tmp_path, pool_size=4) as (_engine, factory):
        teacher, _student, classroom, instance_id = _seed_pooled_classroom(factory)
        course_id = classroom["course_id"]

        commit_waiting = threading.Event()
        release_commit = threading.Event()
        commit_finished = threading.Event()
        orig_own_course = teacher_scope.own_course

        def gated_own_course(db: Session, user: User, cid: int, *, exclusive: bool = False) -> CourseInstance:
            if exclusive:
                commit_waiting.set()
                assert release_commit.wait(timeout=4.0)
            return orig_own_course(db, user, cid, exclusive=exclusive)

        orig_commit_single = materials_service._commit_single_upload

        def tracked_commit_single(*args: Any, **kwargs: Any) -> dict[str, object]:
            try:
                return orig_commit_single(*args, **kwargs)
            finally:
                commit_finished.set()

        monkeypatch.setattr(materials_service, "own_course", gated_own_course)
        monkeypatch.setattr(materials_service, "_commit_single_upload", tracked_commit_single)

        pdf_bytes = _make_pdf_bytes(1)

        async def _run_cancel_single() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                upload = UploadFile(filename="cancelled-single.pdf", file=io.BytesIO(pdf_bytes))
                task = asyncio.create_task(
                    materials_service.upload_material(
                        user=user_obj,
                        db=session,
                        course_id=course_id,
                        title="取消保护单传",
                        file=upload,
                    )
                )
                await asyncio.to_thread(commit_waiting.wait, 3.0)
                assert commit_waiting.is_set()
                task.cancel()
                await asyncio.sleep(0.05)
                # Coroutine must wait for worker thread before exiting or closing session
                assert not task.done()
                release_commit.set()
                with pytest.raises(asyncio.CancelledError):
                    await task
                assert commit_finished.is_set()

        asyncio.run(_run_cancel_single())

        with factory() as check_db:
            saved = check_db.scalar(
                select(Material).where(Material.course_instance_id == instance_id, Material.title == "取消保护单传")
            )
            assert saved is not None and saved.storage_key is not None
            assert get_storage().size(saved.storage_key) == len(pdf_bytes)


def test_batch_upload_cancellation_while_waiting_for_course_lock_preserves_committed_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """P0 Item 1 (Batch): Cancelling upload_materials_batch during _commit_batch_upload never deletes committed storage files."""
    from fastapi import UploadFile
    from sqlalchemy import select

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    with _pooled_env(tmp_path, pool_size=4) as (_engine, factory):
        teacher, _student, classroom, instance_id = _seed_pooled_classroom(factory)
        course_id = classroom["course_id"]

        commit_waiting = threading.Event()
        release_commit = threading.Event()
        commit_finished = threading.Event()
        orig_own_course = teacher_scope.own_course

        def gated_own_course(db: Session, user: User, cid: int, *, exclusive: bool = False) -> CourseInstance:
            if exclusive:
                commit_waiting.set()
                assert release_commit.wait(timeout=4.0)
            return orig_own_course(db, user, cid, exclusive=exclusive)

        orig_commit_batch = materials_batch_upload._commit_batch_upload

        def tracked_commit_batch(*args: Any, **kwargs: Any) -> Any:
            try:
                return orig_commit_batch(*args, **kwargs)
            finally:
                commit_finished.set()

        monkeypatch.setattr(materials_batch_upload, "own_course", gated_own_course)
        monkeypatch.setattr(materials_batch_upload, "_commit_batch_upload", tracked_commit_batch)

        pdf_bytes = _make_pdf_bytes(1)

        async def _run_cancel_batch() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                uploads = [
                    UploadFile(filename="第41章 批传取消A.pdf", file=io.BytesIO(pdf_bytes)),
                    UploadFile(filename="第42章 批传取消B.pdf", file=io.BytesIO(pdf_bytes)),
                ]
                task = asyncio.create_task(
                    materials_batch_upload.upload_materials_batch(
                        user=user_obj,
                        db=session,
                        course_id=course_id,
                        files=uploads,
                    )
                )
                await asyncio.to_thread(commit_waiting.wait, 3.0)
                assert commit_waiting.is_set()
                task.cancel()
                await asyncio.sleep(0.05)
                assert not task.done()
                release_commit.set()
                with pytest.raises(asyncio.CancelledError):
                    await task
                assert commit_finished.is_set()

        asyncio.run(_run_cancel_batch())

        with factory() as check_db:
            rows = list(
                check_db.scalars(
                    select(Material).where(
                        Material.course_instance_id == instance_id,
                        Material.title.in_(["第41章 批传取消A", "第42章 批传取消B"]),
                    )
                )
            )
            assert len(rows) == 2
            for row in rows:
                assert row.storage_key is not None
                assert get_storage().size(row.storage_key) == len(pdf_bytes)


def test_voice_enroll_cancellation_semaphore_remote_compensation_and_bind_quota(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Items 3 & 4: Enroll cancellation holds semaphore until worker exits; DB failure compensates remote voice; bind+enroll obey locked quota."""
    from fastapi import UploadFile
    from sqlalchemy import func, select
    from app.narration import voice_router
    from app.narration.models import TeacherVoice

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://dashscope.local")
    monkeypatch.setenv("REBORN_TTS_API_KEY", "test-dash-key")
    monkeypatch.setenv("REBORN_TTS_MODEL", "cosyvoice-v3-plus")
    monkeypatch.setenv("REBORN_TTS_VOICE", "longanhuan_v3.1")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")

    with _pooled_env(tmp_path, pool_size=4) as (_engine, factory):
        teacher, _student, _classroom, _instance_id = _seed_pooled_classroom(factory)
        wav_bytes = _sample_wav()
        deleted_remote_ids: list[str] = []
        created_seq = 0
        in_remote = threading.Event()
        release_remote = threading.Event()

        def fake_create(config: Any, *, target_model: str, prefix: str, mime: str, audio_bytes: bytes) -> tuple[str, str]:
            nonlocal created_seq
            created_seq += 1
            in_remote.set()
            release_remote.wait(timeout=3.0)
            return f"voice-comp-{created_seq}", "ready"

        def fake_delete(config: Any, *, target_model: str, voice_id: str) -> None:
            deleted_remote_ids.append(voice_id)

        monkeypatch.setattr(voices, "_call_dashscope_create_voice", fake_create)
        monkeypatch.setattr(voices, "_call_dashscope_delete_voice", fake_delete)

        # 1. Cancelling enroll_my_voice keeps _ENROLL_SEMAPHORE slot occupied until worker thread finishes
        sem = asyncio.BoundedSemaphore(1)
        monkeypatch.setattr(voice_router, "_ENROLL_SEMAPHORE", sem)

        async def _cancel_inflight_enroll() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                upload = UploadFile(filename="sample.wav", file=io.BytesIO(wav_bytes))
                task = asyncio.create_task(
                    voice_router.enroll_my_voice(
                        db=session,
                        user=user_obj,
                        name="取消信号量测试",
                        file=upload,
                        consent=True,
                    )
                )
                await asyncio.to_thread(in_remote.wait, 2.0)
                assert sem.locked()
                task.cancel()
                await asyncio.sleep(0.05)
                # Semaphore MUST still be locked while worker thread is still in remote call!
                assert sem.locked() and not task.done()
                release_remote.set()
                with pytest.raises(asyncio.CancelledError):
                    await task
                assert not sem.locked()

        asyncio.run(_cancel_inflight_enroll())

        # 2. Stale user object (expire_on_commit=False) disabled in another session during remote call:
        #    write phase detects disabled=True via populate_existing=True, deletes local sample & compensates remote voice!
        in_remote.clear()
        release_remote.clear()

        def disable_user_during_remote(
            config: Any, *, target_model: str, prefix: str, mime: str, audio_bytes: bytes
        ) -> tuple[str, str]:
            with factory() as other_db:
                u = other_db.get(User, teacher["id"])
                assert u is not None
                u.disabled = True
                other_db.commit()
            return "voice-disabled-compensate", "ready"

        monkeypatch.setattr(voices, "_call_dashscope_create_voice", disable_user_during_remote)
        sample_dir = storage_root() / "voice-samples" / str(teacher["id"])
        before_files = set(sample_dir.glob("*")) if sample_dir.exists() else set()
        with factory() as stale_session:
            cached_user = stale_session.get(User, teacher["id"])
            assert cached_user is not None and cached_user.disabled is False
            stale_session.commit()
            with pytest.raises(ValueError, match="不可用"):
                voices.enroll_voice(
                    stale_session,
                    cached_user,
                    name="停用补偿音色",
                    filename="sample.wav",
                    raw_bytes=wav_bytes,
                )
        after_files = set(sample_dir.glob("*")) if sample_dir.exists() else set()
        assert after_files == before_files
        assert "voice-disabled-compensate" in deleted_remote_ids

        # Re-enable teacher and fill voices to MAX_VOICES_PER_TEACHER - 1 (19 total)
        with factory() as setup_db:
            u = setup_db.get(User, teacher["id"])
            assert u is not None
            u.disabled = False
            existing_count = setup_db.scalar(select(func.count(TeacherVoice.id)).where(TeacherVoice.owner_id == u.id)) or 0
            for idx in range(existing_count, voices.MAX_VOICES_PER_TEACHER - 1):
                setup_db.add(
                    TeacherVoice(
                        owner_id=u.id,
                        name=f"预置音色{idx}",
                        provider="dashscope",
                        target_model="cosyvoice-v3-plus",
                        provider_voice_id=f"preset-{idx}",
                        status="ready",
                        is_default=False,
                    )
                )
            setup_db.commit()

        # 3. Concurrent bind_voice + enroll_voice at 19/20: strictly caps at 20 and compensates losing enroll if bind wins!
        remote_ready = threading.Event()
        allow_write = threading.Event()

        def concurrent_create(
            config: Any, *, target_model: str, prefix: str, mime: str, audio_bytes: bytes
        ) -> tuple[str, str]:
            remote_ready.set()
            allow_write.wait(timeout=3.0)
            return "voice-race-20", "ready"

        monkeypatch.setattr(voices, "_call_dashscope_create_voice", concurrent_create)

        outcomes: list[str] = []

        def _do_enroll() -> None:
            with factory() as s1:
                u1 = s1.get(User, teacher["id"])
                assert u1 is not None
                try:
                    voices.enroll_voice(s1, u1, name="竞态注册20", filename="s.wav", raw_bytes=wav_bytes)
                    outcomes.append("enroll_ok")
                except ValueError:
                    outcomes.append("enroll_quota")

        def _do_bind() -> None:
            assert remote_ready.wait(timeout=2.0)
            with factory() as s2:
                u2 = s2.get(User, teacher["id"])
                assert u2 is not None
                try:
                    voices.bind_voice(s2, u2, name="竞态绑定20", provider_voice_id="bound-20")
                    s2.commit()
                    outcomes.append("bind_ok")
                except ValueError:
                    s2.rollback()
                    outcomes.append("bind_quota")
                finally:
                    allow_write.set()

        t_enroll = threading.Thread(target=_do_enroll)
        t_bind = threading.Thread(target=_do_bind)
        t_enroll.start()
        t_bind.start()
        t_enroll.join(timeout=5.0)
        t_bind.join(timeout=5.0)

        assert sorted(outcomes) == ["bind_ok", "enroll_quota"]
        assert "voice-race-20" in deleted_remote_ids
        with factory() as verify_db:
            final_total = verify_db.scalar(
                select(func.count(TeacherVoice.id)).where(TeacherVoice.owner_id == teacher["id"])
            )
            assert final_total == voices.MAX_VOICES_PER_TEACHER


def test_preopened_audio_stream_survives_concurrent_replacement_and_savepoint_rollback_keeps_old_audio(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Items 5 & 6: Pre-opened stream finishes reading old audio after replacement delete; savepoint rollback keeps old audio and deletes orphan staged audio."""
    from starlette.requests import Request
    from app.materials.delivery import stream_storage_key

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_VOICE", "Meilin")
    monkeypatch.setenv("REBORN_TTS_MODEL", "zonos3-mini")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")

    monkeypatch.setattr(
        "app.narration.client.chat",
        lambda *_a, **_kw: {
            "raw": {"pages": [{"page_no": 1, "text": "稳定讲稿用于换音流测试。", "anchors": []}]},
            "text": "",
            "bridge_in": "",
            "anchors": [],
            "usage": {},
            "model": "deepseek-flash",
        },
    )

    version = 0

    def fake_synth(text: str, *, settings_override: Any = None) -> bytes:
        nonlocal version
        version += 1
        return f"ID3-STREAM-V{version}-".encode("ascii") + (bytes([version]) * 90000)

    monkeypatch.setattr(tts, "synthesize", fake_synth)

    material = doc_material(db, classroom, "流句柄并发替换正文" * 20)
    db.commit()
    assert client.post(url(classroom, material, "/1/generate"), json=None, headers=teacher["headers"]).status_code == 200
    assert client.post(url(classroom, material, "/1/accept"), headers=teacher["headers"]).status_code == 200

    r1 = client.post(url(classroom, material, "/1/audio"), headers=teacher["headers"])
    assert r1.status_code == 200
    key_v1 = r1.json()["key"]
    storage = get_storage()
    expected_v1_bytes = storage.path(key_v1).read_bytes()  # type: ignore[attr-defined]

    # 1. Open StreamingResponse BEFORE iterating chunks, then replace & delete key_v1 on disk!
    req = Request({"type": "http", "method": "GET", "path": "/", "headers": []})
    preopened_resp = stream_storage_key(key_v1, req, filename="narration-1.mp3", media_type="audio/mpeg")

    r2 = client.post(url(classroom, material, "/1/audio"), json={"force": True}, headers=teacher["headers"])
    assert r2.status_code == 200
    key_v2 = r2.json()["key"]
    assert key_v2 != key_v1
    with pytest.raises(FileNotFoundError):
        storage.size(key_v1)

    async def _consume_preopened() -> bytes:
        chunks = [chunk async for chunk in preopened_resp.body_iterator]
        return b"".join(chunks)

    assert asyncio.run(_consume_preopened()) == expected_v1_bytes

    # 2. Savepoint rollback test: staging key_sp inside rolled-back nested tx must NOT delete key_v2 on outer commit,
    #    and MUST delete unreferenced key_sp!
    digest = repository.text_hash("稳定讲稿用于换音流测试。")
    sp_staged = audio.stage_audio_bytes(material.id, 1, digest, b"ID3-SAVEPOINT", "mp3", voice="Meilin")
    assert storage.size(sp_staged) > 0

    repository.acquire(db, material, "audio", db.get(User, teacher["id"]))
    try:
        with db.begin_nested() as savepoint:
            rec = audio.commit_synthesized_page(
                db,
                material,
                1,
                digest,
                b"ID3-SAVEPOINT",
                "mp3",
                5,
                voice="Meilin",
                model="zonos3-mini",
                force=True,
                staged_key=sp_staged,
            )
            assert rec["key"] == sp_staged
            savepoint.rollback()
        db.commit()
        deleted = audio.flush_pending_deletes(db)
    finally:
        repository.release(db, material.id)

    assert sp_staged in deleted
    assert key_v2 not in deleted
    assert storage.size(key_v2) > 0
    with pytest.raises(FileNotFoundError):
        storage.size(sp_staged)


def test_batch_window_skips_teacher_concurrent_manual_draft_and_tts_stages_outside_tx(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Item 7: Multi-page window generation skips concurrently edited teacher page without failing window; TTS stages outside DB tx and cleans conflict orphans."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_VOICE", "Meilin")
    monkeypatch.setenv("REBORN_TTS_MODEL", "zonos3-mini")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")

    material = doc_material(db, classroom, "第一页原始内容" * 20, "第二页原始内容" * 20)
    db.commit()

    def concurrent_edit_during_window(messages: list[dict[str, Any]], *, settings: Any, model: str, **_kwargs: Any) -> dict[str, Any]:
        with Session(db.bind) as teacher_session:
            mat_in_teacher = teacher_session.get(Material, material.id)
            assert mat_in_teacher is not None
            repository.upsert(teacher_session, mat_in_teacher, 1, text="教师窗口期亲手保存的定稿。")
            teacher_session.commit()
        return {
            "raw": {
                "pages": [
                    {"page_no": 1, "text": "AI迟到的第一页草稿。", "anchors": []},
                    {"page_no": 2, "text": "AI正常的第二页草稿。", "anchors": []},
                ]
            },
            "text": "",
            "bridge_in": "",
            "anchors": [],
            "usage": {},
            "model": model,
        }

    monkeypatch.setattr("app.narration.client.chat", concurrent_edit_during_window)
    queued = client.post(url(classroom, material, "/generate"), json={"first_page": 1, "last_page": 2}, headers=teacher["headers"])
    assert queued.status_code == 202
    assert jobs.drain(db) == 1

    db.expire_all()
    p1 = repository.row(db, material.id, 1)
    p2 = repository.row(db, material.id, 2)
    assert p1 is not None and p1.text == "教师窗口期亲手保存的定稿。" and p1.edited_by_teacher is True
    assert p2 is not None and p2.text == "AI正常的第二页草稿。" and p2.source == "ai_generated"

    # Verify TTS storage.put runs with db.in_transaction() == False, and concurrent wording change cleans staged key!
    assert client.post(url(classroom, material, "/2/accept"), headers=teacher["headers"]).status_code == 200
    put_in_tx: list[bool] = []
    orig_put = LocalStorage.put

    def spy_put(self: LocalStorage, key: str, source: Path) -> None:
        if key.startswith(f"narrations/{material.id}/"):
            put_in_tx.append(db.in_transaction())
        orig_put(self, key, source)

    def synth_with_concurrent_text_edit(text: str, *, settings_override: Any = None) -> bytes:
        with Session(db.bind) as editor:
            mat_ed = editor.get(Material, material.id)
            assert mat_ed is not None
            repository.upsert(editor, mat_ed, 2, text="合成期间教师修改了第二页讲稿。")
            editor.commit()
        return b"ID3-CONFLICT" + b"\x00" * 512

    monkeypatch.setattr(LocalStorage, "put", spy_put)
    monkeypatch.setattr(tts, "synthesize", synth_with_concurrent_text_edit)

    conflict_audio = client.post(url(classroom, material, "/2/audio"), headers=teacher["headers"])
    assert conflict_audio.status_code == 409
    assert put_in_tx == [False]
    narr_dir = storage_root() / "narrations" / str(material.id)
    assert not narr_dir.exists() or list(narr_dir.glob("*")) == []


def test_course_package_preview_releases_tx_before_exchange_guard_and_reverifies_visibility_under_lock(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Item 8: preview_available_course commits auth tx before exchange_guard and rejects package reassigned before Phase 3 lock."""
    from sqlalchemy import select
    from app.auth import hash_password
    from app.course_exchange_models import CourseExport, CourseImportPreview
    import app.course_packages.catalog as pkg_catalog
    from fixture_package import chapter_task_fixture

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(tmp_path / "exchange"))

    other_teacher = User(
        student_id="889900",
        name="另一位导出教师",
        role="teacher",
        password_hash=hash_password("TeacherPass123!"),
    )
    db.add(other_teacher)
    course_id = classroom["course_id"]
    instance = db.get(CourseInstance, course_id)
    assert instance is not None
    chapter_task_fixture(db, instance)
    db.commit()
    other_teacher_id = other_teacher.id

    exp = client.get(f"/api/teacher/courses/{course_id}/export", headers=teacher["headers"])
    assert exp.status_code == 200
    exported_dir = exp.json()["directory"]
    pkg_key = client.get(f"/api/teacher/courses/{course_id}/packages", headers=teacher["headers"]).json()["items"][0]["key"]

    in_tx_at_guard: list[bool] = []
    orig_guard = pkg_service.exchange_guard

    @contextmanager
    def spy_guard(root: Path) -> Iterator[None]:
        in_tx_at_guard.append(db.in_transaction())
        with orig_guard(root):
            yield

    orig_copy = pkg_catalog.copy_directory

    def reassign_owner_during_copy(source: Any, destination: Any, root: Any, limits: Any) -> str:
        digest = orig_copy(source, destination, root, limits)
        with Session(db.bind) as other_db:
            rec = other_db.scalar(select(CourseExport).where(CourseExport.directory == exported_dir))
            assert rec is not None
            rec.exporter_id = other_teacher_id
            other_db.commit()
        return digest

    monkeypatch.setattr(pkg_service, "exchange_guard", spy_guard)
    monkeypatch.setattr(pkg_catalog, "copy_directory", reassign_owner_during_copy)

    denied = client.post(
        f"/api/teacher/courses/{course_id}/imports/available/preview",
        headers=teacher["headers"],
        json={"package_key": pkg_key},
    )
    assert denied.status_code == 404
    assert in_tx_at_guard == [False]
    db.expire_all()
    assert list(db.scalars(select(CourseImportPreview).where(CourseImportPreview.course_id == course_id))) == []


def test_referenced_audio_query_failure_never_deletes_active_or_staged_audio(
    db: Session, classroom: dict[str, Any], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """P0-1: When _referenced_audio_keys query raises, flush_pending_deletes & clear_pending_deletes delete 0 files."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    storage = get_storage()
    src = tmp_path / "audio.mp3"
    src.write_bytes(b"ID3-PROTECTED-AUDIO")
    old_key = "narrations/77/1-old.mp3"
    new_key = "narrations/77/1-new.mp3"
    storage.put(old_key, src)
    storage.put(new_key, src)

    delete_calls: list[str] = []
    orig_delete = LocalStorage.delete

    def spy_delete(self: LocalStorage, key: str) -> None:
        delete_calls.append(key)
        orig_delete(self, key)

    monkeypatch.setattr(LocalStorage, "delete", spy_delete)
    monkeypatch.setattr(db, "scalars", lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("db read broken")))

    db.info[repository.PENDING_DELETES_KEY] = [old_key]
    db.info[repository.STAGED_AUDIO_KEYS] = [new_key]
    assert audio.flush_pending_deletes(db) == []
    assert delete_calls == []
    assert storage.size(old_key) > 0 and storage.size(new_key) > 0
    assert db.info.get(repository.PENDING_DELETES_KEY) == [old_key]
    assert db.info.get(repository.STAGED_AUDIO_KEYS) == [new_key]

    assert audio.clear_pending_deletes(db) == []
    assert delete_calls == []
    assert storage.size(old_key) > 0 and storage.size(new_key) > 0
    assert repository.PENDING_DELETES_KEY not in db.info
    assert db.info.get(repository.STAGED_AUDIO_KEYS) == [new_key]


def test_upload_staging_cancel_cleans_owned_resources_and_uncertain_commit_preserves_files_and_spool_close_propagates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """P0-2 & P1-7: Staging cancellation cleans owned tempdirs/keys; uncertain commit deletes 0 files; spool close OSError propagates."""
    from fastapi import UploadFile
    from sqlalchemy import select

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    with _pooled_env(tmp_path, pool_size=4) as (_engine, factory):
        teacher, _student, classroom, instance_id = _seed_pooled_classroom(factory)
        course_id = classroom["course_id"]
        pdf_bytes = _make_pdf_bytes(1)

        # 1. Spool close OSError MUST propagate instead of being swallowed
        orig_open_spool = materials_service._open_spool_file

        class FailingCloseStream:
            def __init__(self, inner: Any) -> None:
                self._inner = inner

            def write(self, data: bytes) -> int:
                return self._inner.write(data)

            def flush(self) -> None:
                self._inner.flush()

            def close(self) -> None:
                self._inner.close()
                raise OSError("simulated ENOSPC on close")

        monkeypatch.setattr(materials_service, "_open_spool_file", lambda p: FailingCloseStream(orig_open_spool(p)))

        async def _run_close_error() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                up = UploadFile(filename="close-err.pdf", file=io.BytesIO(pdf_bytes))
                with pytest.raises(OSError, match="ENOSPC on close"):
                    await materials_service.upload_material(user=user_obj, db=session, course_id=course_id, title="关闭报错", file=up)

        asyncio.run(_run_close_error())
        monkeypatch.setattr(materials_service, "_open_spool_file", orig_open_spool)
        assert list(storage_root().glob("upload-*")) == []

        # 2. Cancelling coroutine while _validate_and_stage_single / _stage_batch_candidates runs cleans BOTH tempdir and staged key
        stage_entered = threading.Event()
        stage_release = threading.Event()
        orig_stage_single = materials_service._validate_and_stage_single

        def gated_stage_single(path: Path, suffix: str, owned_keys: list[str] | None = None) -> str:
            key = orig_stage_single(path, suffix, owned_keys)
            stage_entered.set()
            assert stage_release.wait(timeout=3.0)
            return key

        monkeypatch.setattr(materials_service, "_validate_and_stage_single", gated_stage_single)

        async def _cancel_during_single_stage() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                up = UploadFile(filename="cancel-stage.pdf", file=io.BytesIO(pdf_bytes))
                task = asyncio.create_task(
                    materials_service.upload_material(user=user_obj, db=session, course_id=course_id, title="暂存期取消", file=up)
                )
                await asyncio.to_thread(stage_entered.wait, 2.0)
                task.cancel()
                await asyncio.sleep(0.03)
                stage_release.set()
                with pytest.raises(asyncio.CancelledError):
                    await task

        asyncio.run(_cancel_during_single_stage())
        monkeypatch.setattr(materials_service, "_validate_and_stage_single", orig_stage_single)
        assert list(storage_root().glob("upload-*")) == []
        mat_dir = storage_root() / "materials"
        assert not mat_dir.exists() or list(mat_dir.glob("*")) == []

        # Batch staging cancellation also leaves 0 tempdirs and 0 orphan staged files
        batch_stage_entered = threading.Event()
        batch_stage_release = threading.Event()
        orig_stage_batch = materials_batch_upload._stage_batch_candidates

        def gated_stage_batch(candidates: Any, owned_keys: list[str] | None = None) -> Any:
            res = orig_stage_batch(candidates, owned_keys)
            batch_stage_entered.set()
            assert batch_stage_release.wait(timeout=3.0)
            return res

        monkeypatch.setattr(materials_batch_upload, "_stage_batch_candidates", gated_stage_batch)

        async def _cancel_during_batch_stage() -> None:
            with factory() as session:
                user_obj = session.get(User, teacher["id"])
                assert user_obj is not None
                ups = [UploadFile(filename="第51章 批暂存取消.pdf", file=io.BytesIO(pdf_bytes))]
                task = asyncio.create_task(
                    materials_batch_upload.upload_materials_batch(user=user_obj, db=session, course_id=course_id, files=ups)
                )
                await asyncio.to_thread(batch_stage_entered.wait, 2.0)
                task.cancel()
                await asyncio.sleep(0.03)
                batch_stage_release.set()
                with pytest.raises(asyncio.CancelledError):
                    await task

        asyncio.run(_cancel_during_batch_stage())
        monkeypatch.setattr(materials_batch_upload, "_stage_batch_candidates", orig_stage_batch)
        assert list(storage_root().glob("upload-batch-*")) == []
        assert not mat_dir.exists() or list(mat_dir.glob("*")) == []

        # 3. Uncertain commit outcome (commit_content actually commits in DB, then raises RuntimeError("ack lost")):
        #    MUST preserve committed files (0 deletions) for both single and batch upload!
        delete_calls: list[str] = []
        orig_delete = LocalStorage.delete

        def spy_delete(self: LocalStorage, key: str) -> None:
            delete_calls.append(key)
            orig_delete(self, key)

        monkeypatch.setattr(LocalStorage, "delete", spy_delete)
        real_commit_content = teacher_scope.commit_content

        def commit_then_lose_ack(db_sess: Session, inst_id: int | None) -> None:
            real_commit_content(db_sess, inst_id)
            raise RuntimeError("commit receipt lost after server commit")

        monkeypatch.setattr(materials_service, "commit_content", commit_then_lose_ack)
        monkeypatch.setattr(materials_batch_upload, "commit_content", commit_then_lose_ack)

        with closing(TestClient(app, raise_server_exceptions=True)) as tc:
            with pytest.raises(RuntimeError, match="commit receipt lost"):
                tc.post(
                    f"/api/teacher/courses/{course_id}/materials/upload",
                    headers=teacher["headers"],
                    data={"title": "回执丢失单传"},
                    files={"file": ("ack-single.pdf", pdf_bytes, "application/pdf")},
                )
            with pytest.raises(RuntimeError, match="commit receipt lost"):
                tc.post(
                    f"/api/teacher/courses/{course_id}/materials/upload-batch",
                    headers=teacher["headers"],
                    files=[("files", ("第52章 回执丢失批传.pdf", pdf_bytes, "application/pdf"))],
                )

        assert delete_calls == []
        with factory() as check_db:
            saved_rows = list(
                check_db.scalars(
                    select(Material).where(
                        Material.course_instance_id == instance_id,
                        Material.title.in_(["回执丢失单传", "第52章 回执丢失批传"]),
                    )
                )
            )
            assert len(saved_rows) == 2
            for row in saved_rows:
                assert row.storage_key is not None
                assert get_storage().size(row.storage_key) == len(pdf_bytes)

        # 4. Uncertain commit error even when immediate read would NOT see the row yet -> MUST STILL preserve files (0 deletions)!
        def raise_before_visibility(db_sess: Session, inst_id: int | None) -> None:
            raise RuntimeError("transport dropped mid-commit")

        monkeypatch.setattr(materials_service, "commit_content", raise_before_visibility)
        monkeypatch.setattr(materials_batch_upload, "commit_content", raise_before_visibility)
        with closing(TestClient(app, raise_server_exceptions=True)) as tc:
            with pytest.raises(RuntimeError, match="transport dropped mid-commit"):
                tc.post(
                    f"/api/teacher/courses/{course_id}/materials/upload",
                    headers=teacher["headers"],
                    data={"title": "提交可见性未知单传"},
                    files={"file": ("uncertain-single.pdf", pdf_bytes, "application/pdf")},
                )
            with pytest.raises(RuntimeError, match="transport dropped mid-commit"):
                tc.post(
                    f"/api/teacher/courses/{course_id}/materials/upload-batch",
                    headers=teacher["headers"],
                    files=[("files", ("第53章 提交可见性未知批传.pdf", pdf_bytes, "application/pdf"))],
                )
        assert delete_calls == []


def test_audio_batch_handed_off_slot_never_deleted_by_late_callback_and_conflict_deletes_outside_tx(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """P1-4: Late done_callback on an already handed-off/committed slot never deletes its key; single-page conflict deletes after rollback."""
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_VOICE", "Meilin")
    monkeypatch.setenv("REBORN_TTS_MODEL", "zonos3-mini")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "mp3")
    monkeypatch.setenv("REBORN_TTS_WORKERS", "2")

    material = doc_material(db, classroom, "第一页并发音频" * 15, "第二页并发音频" * 15)
    db.commit()
    for pno in (1, 2):
        monkeypatch.setattr(
            "app.narration.client.chat",
            lambda *_a, page_no=pno, **_kw: {
                "raw": {"pages": [{"page_no": page_no, "text": f"BATCH-SLOT-P{page_no}-定稿。", "anchors": []}]},
                "text": "",
                "bridge_in": "",
                "anchors": [],
                "usage": {},
                "model": "deepseek-flash",
            },
        )
        assert client.post(url(classroom, material, f"/{pno}/generate"), json=None, headers=teacher["headers"]).status_code == 200
        assert client.post(url(classroom, material, f"/{pno}/accept"), headers=teacher["headers"]).status_code == 200

    # 1. Single-page conflict deletes staged key ONLY AFTER db.rollback() (db.in_transaction() == False)
    in_tx_during_delete: list[bool] = []
    orig_delete = LocalStorage.delete

    def spy_delete(self: LocalStorage, key: str) -> None:
        in_tx_during_delete.append(db.in_transaction())
        orig_delete(self, key)

    monkeypatch.setattr(LocalStorage, "delete", spy_delete)
    staged_conflict = audio.stage_audio_bytes(
        material.id, 1, repository.text_hash("已过期旧摘要"), b"ID3-CONFLICT", "mp3", voice="Meilin"
    )
    with pytest.raises(ValueError):
        audio.commit_synthesized_page(
            db,
            material,
            1,
            repository.text_hash("已过期旧摘要"),
            b"ID3-CONFLICT",
            "mp3",
            4,
            voice="Meilin",
            model="zonos3-mini",
            staged_key=staged_conflict,
        )
    assert in_tx_during_delete == [False]
    with pytest.raises(FileNotFoundError):
        get_storage().size(staged_conflict)

    # 2. Batch TTS late callback race: capture done_callbacks, let page 1 commit & cancel batch before page 2 is popped,
    #    then fire BOTH callbacks late -> page 1's committed audio MUST survive while page 2's abandoned audio IS deleted!
    deferred_callbacks: list[tuple[Any, Any]] = []
    p1_done = threading.Event()
    p2_release = threading.Event()

    def controlled_synth(text: str, *, settings_override: Any = None) -> bytes:
        if "P2" in text:
            p2_release.wait(timeout=3.0)
        return b"ID3-" + text.encode("utf-8") + b"\x00" * 512

    monkeypatch.setattr(tts, "synthesize", controlled_synth)

    orig_try_reclaim = task_commands._try_reclaim_slot_audio

    def intercept_reclaim(slot: Any, fut: Any) -> None:
        if slot.page_no == 1 and not slot.abandoned:
            # Simulate worker thread stalling right before invoking page 1's done_callback
            deferred_callbacks.append((slot, fut))
            p1_done.set()
            return
        orig_try_reclaim(slot, fut)

    monkeypatch.setattr(task_commands, "_try_reclaim_slot_audio", intercept_reclaim)

    check_count = 0
    orig_check_cancel = repository.check_cancel

    def cancel_after_p1_commits(session: Session, mid: int) -> None:
        nonlocal check_count
        check_count += 1
        # First 2 checks are inside initial _fill_slots(p1, p2); 3rd check is right after p1 commits!
        if check_count >= 3:
            p2_release.set()
            raise repository.CancellationRequested
        orig_check_cancel(session, mid)

    monkeypatch.setattr(repository, "check_cancel", cancel_after_p1_commits)

    repository.acquire(db, material, "audio", db.get(User, teacher["id"]))
    with pytest.raises(repository.CancellationRequested):
        task_commands.run_audio_batch(db, material, {"body": {"first_page": 1, "last_page": 2}, "requested_by": teacher["id"]})
    repository.release(db, material.id, status="cancelled", message="测试取消")

    # Wait briefly for p2 worker thread to finish and run its abandoned callback, AND replay p1's late callback!
    time.sleep(0.1)
    assert deferred_callbacks
    for delayed_slot, delayed_fut in deferred_callbacks:
        orig_try_reclaim(delayed_slot, delayed_fut)

    db.expire_all()
    p1_row = repository.row(db, material.id, 1)
    p2_row = repository.row(db, material.id, 2)
    assert p1_row is not None and p1_row.audio_key is not None
    assert get_storage().size(p1_row.audio_key) > 0
    assert p2_row is not None and p2_row.audio_key is None
    narr_files = list((storage_root() / "narrations" / str(material.id)).glob("*"))
    assert len(narr_files) == 1


def test_all_course_package_guarded_entrypoints_release_auth_tx_before_exchange_guard_and_voice_uncertain_commit(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """P1-5 & P1-6: export/preview/apply/create_from_package all enter exchange_guard with in_transaction()==False; voice enroll checks storage first and preserves uncertain commit."""
    from uuid import uuid4
    from fixture_package import chapter_task_fixture
    from app.narration.models import TeacherVoice

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(tmp_path / "exchange"))

    course_id = classroom["course_id"]
    instance = db.get(CourseInstance, course_id)
    assert instance is not None
    chapter_task_fixture(db, instance)
    db.commit()

    guard_tx_states: list[bool] = []
    orig_guard = pkg_service.exchange_guard

    @contextmanager
    def spy_guard(root: Path) -> Iterator[None]:
        guard_tx_states.append(db.in_transaction())
        with orig_guard(root):
            yield

    monkeypatch.setattr(pkg_service, "exchange_guard", spy_guard)

    # 1. export_course
    exp = client.get(f"/api/teacher/courses/{course_id}/export", headers=teacher["headers"])
    assert exp.status_code == 200, exp.text
    pkg_key = client.get(f"/api/teacher/courses/{course_id}/packages", headers=teacher["headers"]).json()["items"][0]["key"]

    # 2. create_from_package (POST /api/teacher/course/packages/create-course)
    created = client.post(
        "/api/teacher/course/packages/create-course",
        headers=teacher["headers"],
        json={"package_key": pkg_key, "name": "从包建课无锁连接测试", "request_id": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    target_course_id = created.json()["id"]

    # 3. preview_available_course
    prev = client.post(
        f"/api/teacher/courses/{target_course_id}/imports/available/preview",
        headers=teacher["headers"],
        json={"package_key": pkg_key},
    )
    assert prev.status_code == 200, prev.text
    preview_data = prev.json()

    # 4. apply_course
    applied = client.post(
        f"/api/teacher/courses/{target_course_id}/imports/{preview_data['id']}/apply",
        headers=teacher["headers"],
        json={"expected_revision": preview_data["expected_revision"], "request_id": str(uuid4())},
    )
    assert applied.status_code == 200, applied.text

    assert len(guard_tx_states) == 4
    assert guard_tx_states == [False, False, False, False]

    # P1-6a: Invalid REBORN_STORAGE fails BEFORE _call_dashscope_create_voice is invoked
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "dashscope")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "https://dashscope.local")
    monkeypatch.setenv("REBORN_TTS_API_KEY", "test-dash-key")
    monkeypatch.setenv("REBORN_TTS_MODEL", "cosyvoice-v3-plus")
    monkeypatch.setenv("REBORN_TTS_VOICE", "longanhuan_v3.1")
    monkeypatch.setenv("REBORN_STORAGE", "invalid-mode")

    remote_create_calls = 0
    remote_delete_calls = 0

    def spy_create(config: Any, *, target_model: str, prefix: str, mime: str, audio_bytes: bytes) -> tuple[str, str]:
        nonlocal remote_create_calls
        remote_create_calls += 1
        return "voice-uncertain-commit", "ready"

    def spy_delete_voice(config: Any, *, target_model: str, voice_id: str) -> None:
        nonlocal remote_delete_calls
        remote_delete_calls += 1

    monkeypatch.setattr(voices, "_call_dashscope_create_voice", spy_create)
    monkeypatch.setattr(voices, "_call_dashscope_delete_voice", spy_delete_voice)

    teacher_obj = db.get(User, teacher["id"])
    assert teacher_obj is not None
    with pytest.raises(RuntimeError, match="REBORN_STORAGE"):
        voices.enroll_voice(db, teacher_obj, name="坏存储先失败", filename="s.wav", raw_bytes=_sample_wav())
    assert remote_create_calls == 0

    # P1-6b: Commit-outcome-unknown (real_commit succeeds, then db.commit raises RuntimeError("ack lost"))
    #        MUST preserve both local sample_key AND remote voice!
    monkeypatch.setenv("REBORN_STORAGE", "local")
    real_db_commit = db.commit
    fail_voice_commit = False

    def commit_ack_lost() -> None:
        nonlocal fail_voice_commit
        real_db_commit()
        if fail_voice_commit:
            fail_voice_commit = False
            raise RuntimeError("voice commit ack lost")

    # Arm fail_voice_commit only inside _lock_active_teacher so Phase 1 read commit succeeds normally
    orig_lock_teacher = voices._lock_active_teacher

    def arm_on_write_lock(sess: Session, uid: int) -> User:
        nonlocal fail_voice_commit
        fail_voice_commit = True
        return orig_lock_teacher(sess, uid)

    monkeypatch.setattr(db, "commit", commit_ack_lost)
    monkeypatch.setattr(voices, "_lock_active_teacher", arm_on_write_lock)

    with pytest.raises(RuntimeError, match="voice commit ack lost"):
        voices.enroll_voice(db, teacher_obj, name="提交未知保音色", filename="s.wav", raw_bytes=_sample_wav())

    monkeypatch.setattr(db, "commit", real_db_commit)
    assert remote_create_calls == 1
    assert remote_delete_calls == 0
    from sqlalchemy import select

    persisted_voice = db.scalar(select(TeacherVoice).where(TeacherVoice.provider_voice_id == "voice-uncertain-commit"))
    assert persisted_voice is not None and persisted_voice.sample_key is not None
    assert get_storage().size(persisted_voice.sample_key) > 0

    # P1-6c: Commit-outcome-unknown where immediate read would see NO row yet -> MUST STILL preserve sample & remote voice!
    def commit_dropped_before_visibility() -> None:
        nonlocal fail_voice_commit
        if fail_voice_commit:
            fail_voice_commit = False
            raise RuntimeError("voice commit transport dropped")
        real_db_commit()

    monkeypatch.setattr(db, "commit", commit_dropped_before_visibility)
    monkeypatch.setattr(voices, "_lock_active_teacher", arm_on_write_lock)
    with pytest.raises(RuntimeError, match="voice commit transport dropped"):
        voices.enroll_voice(db, teacher_obj, name="提交可见性未知保音色", filename="s.wav", raw_bytes=_sample_wav())
    monkeypatch.setattr(db, "commit", real_db_commit)
    assert remote_create_calls == 2
    assert remote_delete_calls == 0
