"""一键生成讲义流水线：整理原文 → 生成讲义 → 抽取知识点。"""
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.course_studio import adapter as studio_adapter
from app.models import KnowledgePoint, MaterialChapter
from app.narration import client as model_client
from app.narration import render as narration_render
from app.narration import repository, task_commands

from test_narration import material_fixture, url


@pytest.fixture(autouse=True)
def authoring_key(monkeypatch):
    monkeypatch.setenv("REBORN_AUTHORING_AI_API_KEY", "test-key")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("REBORN_AUTHORING_AI_VISION_MODEL", "qwen-vl-test")
    monkeypatch.setenv("REBORN_AUTHORING_AI_EFFORT", "none")
    monkeypatch.setenv("REBORN_AUTHORING_AI_MAX_TOKENS", "8000")


def fake_chat(monkeypatch, failing: dict[str, bool]):
    calls: dict[str, Any] = {"digest": 0, "calibrate": 0, "script": 0, "knowledge": 0, "script_calls": []}

    def chat(messages, *, settings, model, **kwargs):
        system = messages[0]["content"]
        if "整理一份课程幻灯片" in system:
            calls["digest_user"] = messages[1]["content"]
            calls["digest"] += 1
            if failing.get("digest"):
                raise model_client.ModelFailed("整理失败")
            pages = [{"page_no": 1, "title": "变量", "topic": "这一页讲变量", "tags": ["变量"], "text": "整理后的第一页：变量"},
                     {"page_no": 2, "title": "赋值", "topic": "这一页讲赋值", "tags": ["赋值"], "text": "整理后的第二页：赋值"}]
            return {"raw": {"pages": pages}, "text": "", "usage": {}, "model": model}
        if "校对一份课程幻灯片" in system:
            calls["calibrate"] += 1
            return {"raw": {"fixes": [{"page_no": 1, "text": "模型修正后的第一页", "reason": "错字"}],
                            "issues": [], "tag_map": {"变量": "赋值"}},
                    "text": "", "usage": {}, "model": model}
        if "合并一门课的知识标签" in system:
            return {"raw": {}, "text": "", "usage": {}, "model": model}
        if "课程知识图谱的编者" in system:
            calls["knowledge"] += 1
            calls["knowledge_user"] = messages[1]["content"]
            if failing.get("knowledge"):
                raise model_client.ModelFailed("抽取知识点失败")
            return {
                "raw": {
                    "sections": [
                        {
                            "section": "本章",
                            "points": [
                                {"title": "变量定义", "pages": [1], "brief": "介绍变量概念"},
                                {"title": "变量赋值", "pages": [2], "brief": "介绍赋值语句"},
                            ],
                        }
                    ]
                },
                "text": "",
                "usage": {},
                "model": model,
            }
        calls["script"] += 1
        calls["script_calls"].append({"model": model, "user": messages[1]["content"]})
        if failing.get("script"):
            raise model_client.ModelFailed("讲稿生成失败")
        pages = [{"page_no": 1, "text": "这一页讲变量。", "anchors": ["变量"]},
                 {"page_no": 2, "text": "这一页讲赋值。", "anchors": ["赋值"]}]
        return {"raw": {"pages": pages}, "text": "", "usage": {}, "model": model}

    monkeypatch.setattr(model_client, "chat", chat)
    return calls


def test_pipeline_runs_digest_before_script_and_knowledge(client, db, classroom, teacher, run_jobs, monkeypatch):
    calls = fake_chat(monkeypatch, {})
    material = material_fixture(db, classroom, ["这一页讲变量概念", "第二页讲变量赋值"])
    db.commit()

    response = client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"])
    assert response.status_code == 202, response.text
    assert response.json()["job"]["chain"] == ["digest", "script", "knowledge"]
    run_jobs()

    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert job.progress["chain"] == []
    assert repository.content_row(db, material.id, 1).text == "整理后的第一页：变量"
    assert "整理后的第一页" in str(calls["script_calls"][0]["user"])
    assert "整理后的第一页" in str(calls["knowledge_user"])
    row = repository.row(db, material.id, 1)
    assert row is not None and row.status == "draft" and row.text == "这一页讲变量。"
    assert (calls["digest"], calls["calibrate"], calls["script"], calls["knowledge"]) == (1, 0, 1, 1)

    kps = list(db.scalars(select(KnowledgePoint).where(KnowledgePoint.course_instance_id == material.course_instance_id)))
    titles = {kp.title for kp in kps}
    assert {"变量定义", "变量赋值"}.issubset(titles)
    by_title = {kp.title: kp for kp in kps}
    src = by_title["变量定义"].content["course_studio"]["sources"][0]
    assert src == {"material_stable_id": material.stable_id, "pages": [1]}


def test_digest_failure_stops_before_script_and_knowledge(client, db, classroom, teacher, run_jobs, monkeypatch):
    calls = fake_chat(monkeypatch, {"digest": True})
    material = material_fixture(db, classroom, ["仅有标题", "仅有标题"])
    db.commit()
    assert client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"]).status_code == 202
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and job.progress["failed_stage"] == "digest"
    assert calls["script"] == calls["knowledge"] == 0
    assert not repository.content_rows(db, material.id)


def test_pipeline_failure_stops_at_script_and_retry_resumes(client, db, classroom, teacher, run_jobs, monkeypatch):
    failing = {"script": True}
    calls = fake_chat(monkeypatch, failing)
    material = material_fixture(db, classroom, ["第一页变量原文", "第二页赋值原文"])
    db.commit()

    response = client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"])
    assert response.status_code == 202, response.text
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and job.progress["failed_stage"] == "script"
    assert job.progress["chain"] == ["script", "knowledge"]
    assert calls["digest"] == 1 and calls["calibrate"] == 0 and calls["knowledge"] == 0

    failing["script"] = False
    retry = client.post(f"/api/teacher/courses/{classroom['course_id']}/synthesis/{material.id}/retry",
                        json={"expected_started_at": job.started_at.isoformat()}, headers=teacher["headers"])
    assert retry.status_code == 200, retry.text
    assert repository.job_of(db, material.id).progress.get("queued") is True
    run_jobs()

    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert (calls["digest"], calls["calibrate"], calls["script"], calls["knowledge"]) == (1, 0, 2, 1)
    assert repository.row(db, material.id, 1).status == "draft"


def test_pipeline_skips_knowledge_when_material_has_no_chapter(client, db, classroom, teacher, run_jobs, monkeypatch):
    calls = fake_chat(monkeypatch, {})
    material = material_fixture(db, classroom, ["第一页变量原文", "第二页赋值原文"])
    db.execute(delete(MaterialChapter).where(MaterialChapter.material_id == material.id))
    db.commit()

    response = client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"])
    assert response.status_code == 202, response.text
    run_jobs()

    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert (calls["digest"], calls["calibrate"], calls["script"], calls["knowledge"]) == (1, 0, 1, 0)


def test_pipeline_knowledge_failure_retries_only_knowledge_stage(client, db, classroom, teacher, run_jobs, monkeypatch):
    failing = {"knowledge": True}
    calls = fake_chat(monkeypatch, failing)
    material = material_fixture(db, classroom, ["第一页变量原文", "第二页赋值原文"])
    db.commit()

    assert client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"]).status_code == 202
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and job.progress["failed_stage"] == "knowledge"
    assert job.progress["chain"] == ["knowledge"]

    failing["knowledge"] = False
    retry = client.post(f"/api/teacher/courses/{classroom['course_id']}/synthesis/{material.id}/retry",
                        json={"expected_started_at": job.started_at.isoformat()}, headers=teacher["headers"])
    assert retry.status_code == 200, retry.text
    run_jobs()

    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert (calls["digest"], calls["calibrate"], calls["script"], calls["knowledge"]) == (1, 0, 1, 2)


def test_pipeline_retry_after_queued_cancel_keeps_remaining_stages(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    run_jobs: Callable[[], None], monkeypatch: pytest.MonkeyPatch,
) -> None:
    failing = {"script": True}
    calls = fake_chat(monkeypatch, failing)
    material = material_fixture(db, classroom, ["第一页变量原文", "第二页赋值原文"])
    db.commit()
    headers = teacher["headers"]
    path = f"/api/teacher/courses/{classroom['course_id']}/synthesis/{material.id}"

    response = client.post(url(classroom, material, "/pipeline"), json={"style_preset": "concise"}, headers=headers)
    assert response.status_code == 202, response.text
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "failed" and job.progress["chain"] == ["script", "knowledge"]
    first_retry = client.post(path + "/retry", json={"expected_started_at": job.started_at.isoformat()}, headers=headers)
    assert first_retry.status_code == 200 and first_retry.json()["queued"], first_retry.text

    cancelled = client.post(path + "/cancel", json={"expected_started_at": first_retry.json()["started_at"]}, headers=headers)
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text
    job = repository.job_of(db, material.id)
    assert "chain" not in job.progress and job.progress["request"]["chain"] == ["script", "knowledge"]

    failing["script"] = False
    retry = client.post(path + "/retry", json={"expected_started_at": cancelled.json()["started_at"]}, headers=headers)
    assert retry.status_code == 200 and retry.json()["stages"] == ["script", "knowledge"], retry.text
    assert repository.job_of(db, material.id).progress["request"]["body"]["style_preset"] == "concise"
    run_jobs()
    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert (calls["digest"], calls["calibrate"], calls["script"], calls["knowledge"]) == (1, 0, 2, 1)


def test_pure_image_slide_uses_vision_model_and_feeds_downstream_adapter(
    client: TestClient, db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    run_jobs: Callable[[], None], monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = fake_chat(monkeypatch, {})
    material = material_fixture(db, classroom, ["", "第二页讲变量赋值与类型" * 12])
    material.content = {**material.content, "preview_key": "previews/demo.pdf"}
    db.commit()

    monkeypatch.setattr(narration_render, "render_page", lambda _mat, pno: b"\xff\xd8\xff\xe0fake-jpeg")

    response = client.post(url(classroom, material, "/pipeline"), headers=teacher["headers"])
    assert response.status_code == 202, response.text
    run_jobs()

    job = repository.job_of(db, material.id)
    assert job.status == "done", job.message
    assert calls["script"] == 1
    script_call = calls["script_calls"][0]
    assert script_call["model"] == "qwen-vl-test"
    assert isinstance(script_call["user"], list)
    assert any(part.get("type") == "image_url" for part in script_call["user"])

    row1 = repository.row(db, material.id, 1)
    assert row1 is not None and row1.image_used is True and row1.text == "这一页讲变量。"
    assert row1.anchors == ["变量"]

    assert any(p.get("type") == "image_url" for p in calls["digest_user"])
    assert repository.content_row(db, material.id, 1).image_state == "sent"
    studio_pages = studio_adapter.material_pages(db, material)
    assert [p["text"] for p in studio_pages] == ["整理后的第一页：变量", "整理后的第二页：赋值"]


def test_auto_enqueue_pipeline_runs_once_and_skips_when_already_covered_or_unconfigured(
    db: Session, classroom: dict[str, Any], teacher: dict[str, Any],
    run_jobs: Callable[[], None], monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = fake_chat(monkeypatch, {})
    material = material_fixture(db, classroom, ["第一页变量原文", "第二页赋值原文"])
    db.commit()

    assert task_commands.auto_enqueue_pipeline(db, material.id) is True
    job = repository.job_of(db, material.id)
    assert job is not None and job.kind == "pipeline"
    assert job.progress["request"]["chain"] == ["digest", "script", "knowledge"]

    # Idempotent while already queued/running.
    assert task_commands.auto_enqueue_pipeline(db, material.id) is False
    run_jobs()

    assert (calls["script"], calls["knowledge"]) == (1, 1)
    assert repository.row(db, material.id, 1) is not None
    # Skips once narrations already exist.
    assert task_commands.auto_enqueue_pipeline(db, material.id) is False

    # Skips cleanly when authoring AI key is unconfigured.
    monkeypatch.delenv("REBORN_AUTHORING_AI_API_KEY", raising=False)
    fresh = material_fixture(db, classroom, ["另一份课件"])
    db.commit()
    assert task_commands.auto_enqueue_pipeline(db, fresh.id) is False
