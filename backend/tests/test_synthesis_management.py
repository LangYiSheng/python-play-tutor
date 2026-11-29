import json
from collections.abc import Callable, Collection
from concurrent.futures import Future, wait
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest

from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.course_studio.models import CourseStudioJob
from app.models import Chapter, Classroom, Material, User, now
from app.narration import management, repository, service, task_commands, tts
from app.narration.models import NarrationJob, NarrationRun
from app.narration.tts import endpoint
from test_narration import material_fixture, url


def overview(classroom):
    return f"/api/teacher/courses/{classroom['course_id']}/synthesis"


def test_overview_scope_types_and_interrupted_tasks(client, db, classroom, teacher, student):
    material = material_fixture(db, classroom, ["正文"])
    material.title = "正在处理"
    material_fixture(db, classroom, ["正文"], kind="video")
    db.add(NarrationRun(material_id=material.id, kind="audio", status="running", started_at=now() - timedelta(hours=1)))
    db.commit()
    response = client.get(overview(classroom) + "?query=正在", headers=teacher["headers"])
    assert response.status_code == 200, response.text
    item = response.json()["items"][0]
    assert item["status"] == "interrupted" and not item["retryable"] and not item["cancellable"]
    assert client.post(overview(classroom) + f"/runs/{item['id']}/cancel", headers=teacher["headers"]).status_code == 409
    assert db.get(NarrationRun, item["id"]).status == "running"
    assert client.get(overview(classroom), headers=student["headers"]).status_code == 403
    db.get(Classroom, classroom["id"]).course.teacher_id = student["id"]
    db.commit()
    assert client.get(overview(classroom), headers=teacher["headers"]).status_code == 403


def fail_page(client, db, classroom, teacher, monkeypatch):
    material = material_fixture(db, classroom, ["正文" * 150], kind="pdf")
    db.commit()

    def fail(*args, **kwargs):
        raise service.NarrationUnavailable("讲稿服务尚未配置")

    monkeypatch.setattr(service, "generate_page", fail)
    assert client.post(url(classroom, material, "/1/generate"), json={}, headers=teacher["headers"]).status_code == 409
    return material, repository.job_of(db, material.id).started_at.isoformat()


def test_explicit_retry_uses_saved_request_and_cannot_repeat(client, db, classroom, teacher, monkeypatch):
    material, started = fail_page(client, db, classroom, teacher, monkeypatch)
    calls = []

    def success(*args, **kwargs):
        calls.append(args[2])
        return {"page_no": 1, "status": "draft", "reused": False, "model": "test", "chars": 1, "image_used": False}

    monkeypatch.setattr(service, "generate_page", success)
    item = next(i for i in client.get(overview(classroom), headers=teacher["headers"]).json()["items"] if i["material_id"] == material.id)
    assert item["retryable"] and item["message"] == "讲稿服务尚未配置"
    assert not calls, "Opening management must never invoke a model"
    path = overview(classroom) + f"/{material.id}/retry"
    result = client.post(path, json={"expected_started_at": started}, headers=teacher["headers"])
    assert result.status_code == 200, result.text
    assert result.json()["status"] == "done" and calls == [1]
    assert client.post(path, json={"expected_started_at": started}, headers=teacher["headers"]).status_code == 409
    assert calls == [1]
    history = client.get(overview(classroom) + "?view=history", headers=teacher["headers"]).json()
    assert history["total"] == 2
    assert [row["status"] for row in history["items"]] == ["done", "failed"]
    assert history["items"][0]["id"] != history["items"][1]["id"]
    assert not history["items"][1]["retryable"]
    assert client.get(overview(classroom) + "?view=running", headers=teacher["headers"]).json()["total"] == 0


def test_live_progress_and_takeover_retain_previous_attempt(db, client, classroom, teacher):
    material = material_fixture(db, classroom, ["正文"])
    db.commit()
    user = db.get(User, teacher["id"])
    repository.acquire(db, material, "generate", user)
    repository.beat(db, material.id, done=2, total=4, message="正在生成第 3 页")
    db.commit()
    current = client.get(overview(classroom) + "?view=running", headers=teacher["headers"]).json()
    assert current["total"] == 1 and current["items"][0]["done"] == 2
    job = repository.job_of(db, material.id)
    job.heartbeat_at = now() - timedelta(hours=1)
    repository.sync_run(db, job)
    db.commit()
    stale = client.get(overview(classroom) + "?view=history", headers=teacher["headers"]).json()
    assert stale["items"][0]["status"] == "interrupted"
    assert stale["counts"]["interrupted"] == 1
    repository.acquire(db, material, "audio", user)
    repository.release(db, material.id, message="完成配音")
    records = client.get(overview(classroom) + "?view=history", headers=teacher["headers"]).json()
    assert records["total"] == 2
    assert [row["status"] for row in records["items"]] == ["done", "interrupted"]
    assert records["counts"]["interrupted"] == 0
    previous = records["items"][1]
    assert previous["superseded"] and not previous["retried"] and not previous["cancellable"]
    interrupted = client.get(overview(classroom), params={"status": "interrupted"}, headers=teacher["headers"]).json()
    assert interrupted["total"] == 0


def test_changed_source_blocks_retry_before_external_request(client, db, classroom, teacher, monkeypatch):
    material, started = fail_page(client, db, classroom, teacher, monkeypatch)
    material.content = {**material.content, "sha256": "new-upload"}
    db.commit()

    def unexpected(*args, **kwargs):
        pytest.fail("Changed material must not reach generation")

    monkeypatch.setattr(service, "generate_page", unexpected)
    response = client.post(overview(classroom) + f"/{material.id}/retry", json={"expected_started_at": started}, headers=teacher["headers"])
    assert response.status_code == 409, response.text
    assert repository.job_of(db, material.id).status == "failed"


@pytest.mark.parametrize("retry_succeeds", [True, False], ids=["success", "fails-again"])
def test_batch_retry_repeats_the_failed_window(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    run_jobs: Callable[[], None], monkeypatch: pytest.MonkeyPatch, retry_succeeds: bool,
) -> None:
    """窗口失败按窗重试：第一次两页一窗失败，重试再跑同一窗。"""
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    material = material_fixture(db, classroom, ["正文" * 150, "正文" * 150], kind="pdf")
    db.commit()
    attempts: list[list[int]] = []

    def chat(messages: list[dict[str, str]], *, settings: Any, model: str, **kwargs: Any) -> dict[str, Any]:
        user = messages[1]["content"]
        body = json.loads(user.split("本窗每页的整理稿：\n", 1)[1])
        pages = [page["page_no"] for page in body["pages"]]
        attempts.append(pages)
        if len(attempts) == 1 or not retry_succeeds:
            raise service.model_client.ModelFailed("模型返回空内容，请重试")
        return {"raw": {"pages": [{"page_no": no, "text": "讲稿正文。", "anchors": []} for no in pages]},
                "usage": {}, "model": model}

    monkeypatch.setattr(service.model_client, "chat", chat)
    response = client.post(url(classroom, material, "/generate"),
                           json={"first_page": 1, "last_page": 2}, headers=teacher["headers"])
    assert response.status_code == 202
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job is not None and job.started_at is not None
    assert job.status == "failed" and job.progress["retry_pages"] == [1, 2]
    base, headers = overview(classroom), teacher["headers"]
    before = client.get(base, params={"status": "failed"}, headers=headers).json()
    assert before["total"] == before["counts"]["failed"] == 1
    original, = before["items"]
    assert original["retryable"] and original["cancellable"]
    response = client.post(f"{base}/{material.id}/retry",
                           json={"expected_started_at": original["started_at"]}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["queued"] is True, "重试也要排队，由后台执行"

    running = client.get(base, params={"view": "running"}, headers=headers).json()
    assert running["total"] == running["counts"]["running"] == 1
    assert running["counts"]["failed"] == 0
    history = client.get(base, params={"view": "history"}, headers=headers).json()
    old, = history["items"]
    assert old["run_id"] == original["run_id"] and old["status"] == "failed"
    assert old["retried"] and old["superseded"]
    assert not old["cancellable"] and not old["retryable"] and old["retry_note"] == ""
    assert db.get(NarrationRun, old["run_id"]).progress["retried"] is True
    assert client.get(base, params={"status": "failed"}, headers=headers).json()["total"] == 0

    run_jobs()
    assert attempts == [[1, 2], [1, 2]]
    history = client.get(base, params={"view": "history"}, headers=headers).json()
    current, previous = history["items"]
    assert previous == old and current["run_id"] != old["run_id"]
    assert not current["retried"] and not current["superseded"]
    failures = client.get(base, params={"status": "failed"}, headers=headers).json()
    assert failures["total"] == failures["counts"]["failed"] == int(not retry_succeeds)
    assert history["counts"]["done"] == int(retry_succeeds)
    assert current["status"] == ("done" if retry_succeeds else "failed")
    assert failures["items"] == ([] if retry_succeeds else [current])


@pytest.fixture
def speech_material(client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
                    monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> tuple[Material, list[int], set[int]]:
    monkeypatch.setenv("REBORN_TTS_PROTOCOL", "openai")
    monkeypatch.setenv("REBORN_TTS_BASE_URL", "http://tts.local")
    monkeypatch.setenv("REBORN_TTS_FORMAT", "wav")
    monkeypatch.setenv("REBORN_TTS_TRANSCODE", "none")
    monkeypatch.setenv("REBORN_TTS_WORKERS", "3")
    monkeypatch.setenv("REBORN_TTS_VOICE", "default-test-voice")
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    material = material_fixture(db, classroom, ["课件正文"] * 3)
    db.commit()
    for page_no in range(1, 4):
        path = url(classroom, material, f"/{page_no}")
        assert client.put(path, json={"text": f"{page_no} 页讲稿。"}, headers=teacher["headers"]).status_code == 200
        assert client.post(path + "/accept", headers=teacher["headers"]).status_code == 200

    calls: list[int] = []
    failing: set[int] = set()

    def synthesize(text: str, **kwargs: Any) -> bytes:
        page_no = int(text.split()[0])
        calls.append(page_no)
        if page_no in failing:
            raise tts.SpeechFailed("语音合成请求未成功（HTTP 429）")
        return b"RIFF" + b"\x00" * 1200

    monkeypatch.setattr(tts, "synthesize", synthesize)
    return material, calls, failing


@pytest.mark.parametrize(("batch_body", "legacy_fields"), [
    pytest.param(None, None, id="stored-empty"),
    pytest.param({}, None, id="current-defaults"),
    pytest.param({"first_page": 1, "last_page": 3, "force": True, "regenerate_mismatch": True}, None, id="force"),
    pytest.param({"first_page": 1, "last_page": 3, "regenerate_mismatch": True}, None, id="voice-mismatch"),
    pytest.param({}, {"body": {"first_page": 1, "last_page": 3}}, id="legacy-range"),
    pytest.param({}, {"body": None}, id="null-body"),
    pytest.param({}, {}, id="missing-body"),
])
def test_audio_batch_retries_only_failed_pages(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    run_jobs: Callable[[], None], monkeypatch: pytest.MonkeyPatch, speech_material: tuple[Material, list[int], set[int]],
    batch_body: dict[str, Any] | None, legacy_fields: dict[str, Any] | None,
) -> None:
    material, calls, failing = speech_material
    headers = teacher["headers"]
    options = batch_body or {}
    if options.get("regenerate_mismatch"):
        for page_no in (2, 3):
            assert client.post(url(classroom, material, f"/{page_no}/audio"), headers=headers).status_code == 200
        if not options.get("force"):
            monkeypatch.setenv("REBORN_TTS_VOICE", "new-test-voice")

    # Collect the highest page first so the worker must sort out-of-order failures.
    def wait_for_last(
        futures: Collection[Future[Any]], *, return_when: str,
    ) -> tuple[set[Future[Any]], set[Future[Any]]]:
        done, _ = wait([list(futures)[-1]], return_when=return_when)
        return done, set(futures) - done

    monkeypatch.setattr(task_commands, "wait", wait_for_last)
    failing.update({2, 3})
    calls.clear()
    response = client.post(url(classroom, material, "/audio-batch"), json=batch_body, headers=headers)
    assert response.status_code == 202, response.text
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and sorted(calls) == [1, 2, 3]
    assert job.progress["retry_pages"] == [2, 3]
    assert [failure["page_no"] for failure in job.progress["failed"]] == [2, 3]
    key_one = repository.row(db, material.id, 1).audio_key
    assert key_one
    if legacy_fields is not None:
        request = {k: v for k, v in job.progress["request"].items() if k != "body"}
        job.progress = {**job.progress, "request": {**request, **legacy_fields}}
        db.commit()

    retry_url = f"{overview(classroom)}/{material.id}/retry"
    expected = {"expected_started_at": job.started_at.isoformat()}
    failing.remove(2)
    calls.clear()
    retry = client.post(retry_url, json=expected, headers=headers)
    assert retry.status_code == 200 and retry.json()["queued"], retry.text
    assert client.post(retry_url, json=expected, headers=headers).status_code == 409
    job = repository.job_of(db, material.id)
    request = job.progress["request"]
    assert request["only_pages"] == [2, 3]
    saved_options = options if legacy_fields is None else legacy_fields.get("body") or {}
    assert request["body"] == {"first_page": None, "last_page": None, "force": False,
                               "regenerate_mismatch": False, **saved_options}
    run_jobs()
    assert sorted(calls) == [2, 3]
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and job.progress["retry_pages"] == [3]
    key_two = repository.row(db, material.id, 2).audio_key
    assert key_two

    failing.clear()
    calls.clear()
    retry = client.post(retry_url, json={"expected_started_at": job.started_at.isoformat()}, headers=headers)
    assert retry.status_code == 200, retry.text
    assert repository.job_of(db, material.id).progress["request"]["only_pages"] == [3]
    run_jobs()
    assert calls == [3] and repository.job_of(db, material.id).status == "done"
    assert repository.row(db, material.id, 1).audio_key == key_one
    assert repository.row(db, material.id, 2).audio_key == key_two
    assert repository.row(db, material.id, 3).audio_key
    history = client.get(overview(classroom), headers=headers).json()["items"]
    assert [item["scope"] for item in history[:2]] == ["重试失败页 · 第 3 页", "重试失败页 · 第 2–3 页"]


@pytest.mark.parametrize("legacy", [False, True], ids=["forced-retry", "legacy-no-body"])
def test_audio_page_retry_restores_force(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    speech_material: tuple[Material, list[int], set[int]], legacy: bool,
) -> None:
    material, calls, failing = speech_material
    headers = teacher["headers"]
    path = url(classroom, material, "/1/audio")
    original = client.post(path, headers=headers)
    assert original.status_code == 200, original.text
    original_key = original.json()["key"]

    failing.add(1)
    failed = client.post(path, json={"force": True}, headers=headers)
    assert failed.status_code == 502 and calls == [1, 1]
    job = repository.job_of(db, material.id)
    assert job.progress["request"]["body"] == {"force": True}
    assert repository.row(db, material.id, 1).audio_key == original_key
    if legacy:
        job.progress = {**job.progress, "request": {"operation": "audio_page", "page_no": 1}}
        db.commit()

    failing.clear()
    retry = client.post(f"{overview(classroom)}/{material.id}/retry", headers=headers,
                        json={"expected_started_at": job.started_at.isoformat()})
    assert retry.status_code == 200 and retry.json()["status"] == "done", retry.text
    assert calls == ([1, 1] if legacy else [1, 1, 1])
    assert (repository.row(db, material.id, 1).audio_key == original_key) is legacy


@pytest.mark.parametrize(("only_pages", "scope"), [
    pytest.param(list(range(1, 8)), "重试失败页 · 第 1–6 页（共 7 页）", id="truncated"),
    pytest.param([3, 2, 3], "重试失败页 · 第 2–3 页", id="unsorted-legacy"),
    pytest.param([True], "第 1–8 页", id="bool-is-not-a-page"),
    pytest.param([0], "第 1–8 页", id="zero-is-not-a-page"),
    pytest.param([], "第 1–8 页", id="empty-uses-range"),
])
def test_history_formats_only_pages_scope(client: TestClient, db: Session, classroom: dict[str, Any],
                                          teacher: dict[str, Any], only_pages: list[int | bool], scope: str) -> None:
    material = material_fixture(db, classroom, ["课件正文"])
    run = NarrationRun(material_id=material.id, kind="audio", status="done", started_at=now(),
                       progress={"request": {"operation": "audio_batch", "only_pages": only_pages,
                                             "body": {"first_page": 1, "last_page": 8}}})
    db.add(run)
    db.commit()
    response = client.get(f"{overview(classroom)}/runs/{run.id}", headers=teacher["headers"])
    assert response.status_code == 200 and response.json()["scope"] == scope, response.text


@pytest.mark.parametrize(("saved_request", "saved_progress"), [
    pytest.param(["audio_batch"], {}, id="request-shape"),
    pytest.param({"operation": []}, {}, id="operation-shape"),
    pytest.param({"operation": "unknown"}, {}, id="unknown-operation"),
    pytest.param({"operation": "audio_batch", "body": []}, {"retry_pages": [1]}, id="body-shape"),
    pytest.param({"operation": "audio_batch", "body": {"force": "bad"}}, {"retry_pages": [1]}, id="body-validation"),
    pytest.param({"operation": "generate_page", "body": {}}, {}, id="missing-page"),
    pytest.param({"operation": "generate_range", "body": {"first_page": 2, "last_page": 1}},
                 {"retry_pages": [1]}, id="invalid-range"),
    pytest.param({"operation": "audio_page", "page_no": True}, {}, id="invalid-page"),
    pytest.param({"operation": "audio_batch", "only_pages": 1}, {"retry_pages": [1]}, id="invalid-only-pages"),
    pytest.param({"operation": "pipeline", "chain": ["unknown"]}, {}, id="unknown-stage"),
    pytest.param({"operation": "pipeline", "chain": ["script"]}, {"chain": []}, id="empty-progress-chain"),
    pytest.param({"operation": "pipeline", "chain": ["script"], "body": {"force": True}}, {}, id="pipeline-body"),
    pytest.param({"operation": "digest", "body": {"force": True}}, {}, id="unexpected-digest-body"),
])
def test_malformed_retry_returns_conflict_without_dispatch(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any], monkeypatch: pytest.MonkeyPatch,
    saved_request: dict[str, Any] | list[str], saved_progress: dict[str, Any],
) -> None:
    material = material_fixture(db, classroom, ["课件正文"])
    db.commit()
    job = repository.acquire(db, material, "audio", db.get(User, teacher["id"]))
    repository.release(db, material.id, status="failed", extra={"request": saved_request, **saved_progress})
    started_at = job.started_at

    def unexpected(**kwargs: Any) -> None:
        pytest.fail("损坏的历史参数不能派发任务")

    for name in ("synthesize_audio_batch", "synthesize_audio", "generate_narration", "generate_range", "pipeline_deck", "digest_deck"):
        monkeypatch.setattr(management, name, unexpected)
    response = client.post(f"{overview(classroom)}/{material.id}/retry", headers=teacher["headers"],
                           json={"expected_started_at": started_at.isoformat()})
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "任务参数不兼容或已损坏，请打开资料审校后重新发起"
    assert job.status == "failed" and job.started_at == started_at
    assert len(db.scalars(select(NarrationRun).where(NarrationRun.material_id == material.id)).all()) == 1


def test_retry_preserves_dispatch_errors(client: TestClient, db: Session, classroom: dict[str, Any],
                                         teacher: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    material, started = fail_page(client, db, classroom, teacher, monkeypatch)
    path = f"{overview(classroom)}/{material.id}/retry"

    def provider_failed(**kwargs: Any) -> None:
        raise HTTPException(502, "模型请求失败")

    monkeypatch.setattr(management, "generate_narration", provider_failed)
    response = client.post(path, json={"expected_started_at": started}, headers=teacher["headers"])
    assert response.status_code == 502 and response.json()["detail"] == "模型请求失败"

    def runtime_error(**kwargs: Any) -> None:
        raise TypeError("dispatch error")

    monkeypatch.setattr(management, "generate_narration", runtime_error)
    with pytest.raises(TypeError, match="dispatch error"):
        client.post(path, json={"expected_started_at": started}, headers=teacher["headers"])
    assert "narration_retry_expected" not in db.info and "narration_retry_pages" not in db.info


def test_legacy_failure_has_no_blind_retry(client, db, classroom, teacher):
    material = material_fixture(db, classroom, ["正文"])
    db.add(NarrationRun(material_id=material.id, kind="generate", status="failed", started_at=now()))
    db.commit()
    items = client.get(overview(classroom), headers=teacher["headers"]).json()["items"]
    assert not next(i for i in items if i["material_id"] == material.id)["retryable"]


@pytest.mark.parametrize("root", ["https://api.deepseek.com", "https://api.deepseek.com/v1", "https://api.deepseek.com/v1/tools/tts/"])
def test_speech_endpoint_accepts_root_or_complete_url(root):
    assert endpoint(root, "/v1/tools/tts") == "https://api.deepseek.com/v1/tools/tts"


def test_combined_feed_filters_and_persists_dismissed_attempts(client, db, classroom, teacher, student):
    course_id, headers = classroom["course_id"], teacher["headers"]
    material = material_fixture(db, classroom, ["正文"])
    old_run = NarrationRun(material_id=material.id, kind="generate", status="failed", started_at=now() - timedelta(hours=2), message="文本生成超时")
    job = CourseStudioJob(course_instance_id=course_id, kind="exercises_generate", status="failed",
                          scope_key="test", progress={"done": 0}, error="生成失败")
    db.add_all([old_run, job])
    db.commit()
    base = overview(classroom)
    studio = f"/api/teacher/courses/{course_id}/course-studio/jobs"
    page = client.get(base + "?view=history&status=failed&size=1", headers=headers).json()
    assert page["total"] == page["counts"]["failed"] == 2
    assert page["items"][0]["job"]["id"] == job.id
    assert client.get(base + "?query=智能出题", headers=headers).json()["total"] == 1
    assert client.get(base + "?size=1&page=2", headers=headers).json()["items"][0]["id"] == old_run.id
    assert client.post(f"{studio}/{job.id}/dismiss", headers=student["headers"]).status_code == 403
    other_id = client.post("/api/teacher/courses", json={"name": "另一课程"}, headers=headers).json()["id"]
    assert client.get(f"/api/teacher/courses/{other_id}/synthesis", headers=headers).json()["total"] == 0
    assert client.post(f"/api/teacher/courses/{other_id}/course-studio/jobs/{job.id}/dismiss", headers=headers).status_code == 404
    for resource in (f"{studio}/{job.id}", f"{base}/runs/{old_run.id}"):
        for action in ("cancel", "dismiss", "cancel"):
            assert client.post(f"{resource}/{action}", headers=headers).json()["status"] == "cancelled"
    cancelled = client.get(base + "?view=history&status=cancelled", headers=headers).json()
    assert cancelled["total"] == cancelled["counts"]["cancelled"] == 2
    assert cancelled["counts"]["failed"] == 0
    assert client.get(studio + "?workspace=true", headers=headers).json()["jobs"] == []
    studio_detail = client.get(f"{studio}/{job.id}", headers=headers).json()
    assert studio_detail["status"] == "cancelled" and studio_detail["error"] == "生成失败"
    run_detail = client.get(f"{base}/runs/{old_run.id}", headers=headers).json()
    assert run_detail["status"] == "cancelled" and run_detail["diagnostic"] == "文本生成超时"


def test_cancel_historical_interrupted_run_without_timestamp_targets_only_its_id(client, db, classroom, teacher):
    material = material_fixture(db, classroom, ["正文"])
    sibling, target = [NarrationRun(material_id=material.id, kind="generate", status="interrupted", message=reason)
                       for reason in ("第一批中断", "第二批中断")]
    db.add_all([sibling, target])
    db.commit()
    root = overview(classroom) + "/runs/"
    detail = client.get(root + str(target.id), headers=teacher["headers"]).json()
    assert detail["cancellable"] and not detail["started_at"]
    assert not detail["superseded"]
    assert client.post(root + str(target.id) + "/cancel", headers=teacher["headers"]).json()["status"] == "cancelled"
    assert db.get(NarrationRun, sibling.id).status == "interrupted"
    assert client.get(root + str(target.id), headers=teacher["headers"]).json()["diagnostic"] == "第二批中断"


@pytest.mark.parametrize("has_timestamp", [True, False], ids=["dated", "undated"])
def test_legacy_failed_run_is_superseded_by_the_current_job(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any], has_timestamp: bool,
) -> None:
    material = material_fixture(db, classroom, ["正文"])
    started = now()
    previous = NarrationRun(material_id=material.id, kind="generate", status="failed",
                            started_at=started - timedelta(hours=1) if has_timestamp else None,
                            message="旧讲稿生成失败")
    current = NarrationJob(material_id=material.id, kind="generate", status="done", started_at=started)
    db.add_all([previous, current])
    repository.sync_run(db, current)
    db.commit()
    base, headers = overview(classroom), teacher["headers"]
    history = client.get(base, params={"view": "history"}, headers=headers).json()
    old = next(row for row in history["items"] if row["run_id"] == previous.id)
    assert history["counts"]["failed"] == 0 and history["total"] == 2
    assert old["status"] == "failed" and old["superseded"] and not old["retried"]
    assert not old["cancellable"] and not old["retryable"] and old["retry_note"] == ""
    assert old["diagnostic"] == "旧讲稿生成失败"
    assert client.get(f"{base}/runs/{previous.id}", headers=headers).json() == old
    assert client.get(base, params={"status": "failed"}, headers=headers).json()["total"] == 0


def test_legacy_dismissed_jobs_appear_in_cancelled_history(client, db, classroom, teacher):
    headers = teacher["headers"]
    material = material_fixture(db, classroom, ["正文"])
    material_job = NarrationJob(material_id=material.id, kind="digest", status="failed", started_at=now(),
                                progress={"queue_dismissed": True, "retry_fingerprint": "legacy",
                                          "request": {"operation": "digest"}}, message="旧课件失败")
    studio_job = CourseStudioJob(course_instance_id=classroom["course_id"], kind="exercises_generate", scope_key="test",
                                 status="interrupted", progress={"queue_dismissed": True}, error="旧出题中断")
    db.add_all([material_job, studio_job])
    repository.sync_run(db, material_job)
    db.commit()
    base = overview(classroom)
    history = client.get(base + "?view=history&status=cancelled", headers=headers).json()
    assert history["counts"]["failed"] == history["counts"]["interrupted"] == 0
    assert history["total"] == history["counts"]["cancelled"] == 2
    run = next(row for row in history["items"] if row.get("source") != "studio")
    assert run["status"] == "cancelled" and run["diagnostic"] == "旧课件失败" and not run["retryable"]
    studio = next(row["job"] for row in history["items"] if row.get("source") == "studio")
    assert studio["status"] == "cancelled" and studio["error"] == "旧出题中断"
    state = client.get(url(classroom, material, "/job"), headers=headers).json()
    assert state["status"] == "cancelled" and not state["retryable"]
    assert client.post(f"{base}/{material.id}/retry", headers=headers,
                       json={"expected_started_at": run["started_at"]}).status_code == 409


def test_studio_retry_validates_current_scope_and_is_single_use(client, db, classroom, teacher, monkeypatch):
    from test_course_studio_services import _sample_material

    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    course_id, headers = classroom["course_id"], teacher["headers"]
    chapter = db.scalar(select(Chapter).where(Chapter.course_instance_id == course_id))
    _sample_material(db, course_id, chapter.id, teacher["id"])
    job = CourseStudioJob(course_instance_id=course_id, kind="exercises_generate", status="failed",
                          scope_key=f"chapter:{chapter.id}:exercises", payload={"chapter_id": chapter.id, "counts": {"single": 1}})
    db.add(job)
    db.commit()
    url = f"/api/teacher/courses/{course_id}/course-studio/jobs/{job.id}/retry"
    retry = client.post(url, headers=headers)
    assert retry.status_code == 202, retry.text
    assert retry.json()["status"] == "queued" and retry.json()["id"] != job.id
    assert client.post(url, headers=headers).status_code == 409
    feed = client.get(overview(classroom), params={"view": "history"}, headers=headers).json()
    assert feed["counts"]["running"] == 1 and feed["counts"]["failed"] == 0
    assert feed["total"] == 1
    assert client.get(overview(classroom), params={"status": "failed"}, headers=headers).json()["total"] == 0
    listed = client.get(overview(classroom).replace("/synthesis", "/course-studio/jobs?workspace=true"), headers=headers)
    assert [j["id"] for j in listed.json()["jobs"]] == [retry.json()["id"]]
    failed = next(row["job"] for row in feed["items"] if row["job"]["id"] == job.id)
    assert failed["status"] == "failed" and failed["retried"]
    assert client.post(url.replace("/retry", "/cancel"), headers=headers).json()["status"] == "cancelled"
    cancelled = client.get(overview(classroom), params={"status": "cancelled"}, headers=headers).json()
    assert cancelled["total"] == cancelled["counts"]["cancelled"] == 1
    assert client.get(url.replace(job.id + "/retry", retry.json()["id"]), headers=headers).json()["status"] == "queued"
