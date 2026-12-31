"""End-to-end authoring contracts. Models and the external judge are not called here."""

from __future__ import annotations

from datetime import timedelta
import json
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.orm import sessionmaker

from app.authoring import generation, worker
from app.authoring.dispatch import claim
from app.authoring.limits import AllocationObserver, BudgetExceeded, Defer, Limits, LostLease, Observer, ProviderCap, aware
from app.authoring.models import AuthoringCall, AuthoringItem, AuthoringJob
from app.course_content.question_contracts import QuestionInput
from app.course_studio import adapter
from app.course_studio.engine.llm import LLMFailed
from app.models import Chapter, CourseInstance, KnowledgePoint, Material, Question, QuestionSecret, User, now, uid
from app.narration import repository
from conftest import make_material


@pytest.fixture
def kit(client, db, teacher, monkeypatch):
    course = CourseInstance(name="Teacher Lab", package_id="qa", package_version="1", teacher_id=teacher["id"])
    db.add(course)
    db.flush()
    common = dict(course_instance_id=course.id, owner_id=teacher["id"])
    ch = Chapter(**common, stable_id="chapter-a", order_index=3, title="循环")
    ch2 = Chapter(**common, stable_id="chapter-b", order_index=4, title="其他章节")
    db.add_all((ch, ch2))
    db.flush()
    mat = make_material(
        db,
        **common,
        stable_id="material",
        title="练习.pptx",
        kind="pptx",
        chapter_ids=[ch.id, ch2.id],
        content={"pages": [{"page_no": 1, "text": "Python 中的 range 练习"}, {"page_no": 2, "text": "还没讲到的 while 练习"}]},
    )
    points = []
    for i, c in enumerate((ch, ch, ch2)):
        p = KnowledgePoint(
            **common,
            stable_id=f"pt-{i}",
            chapter_id=c.id,
            title=("range" if i != 1 else "while"),
            content={"course_studio": {"sources": [{"material_stable_id": "material", "pages": [i % 2 + 1]}]}},
        )
        points.append(p)
        db.add(p)
    db.commit()
    endpoints = f"/api/teacher/courses/{course.id}/authoring"
    factory = sessionmaker(db.get_bind(), expire_on_commit=False)
    cfg = dict(model="test-model", base_url="https://not-a-model.invalid", api_key="dummy")
    monkeypatch.setattr(adapter, "authoring_settings", lambda db: cfg)
    seen = []

    def fake(slots, *, llm, pages, requirements, avoid):
        llm.check_cancel()
        llm.on_request.before("test-model", 800, 200)
        llm.on_request.after(200, dict(prompt_tokens=200, cache_hit_tokens=150, completion_tokens=100), 0.25, None)
        seen.append((slots, pages, requirements, avoid))
        return {s["id"]: candidate(s, f"{len(seen)}-{s['id']}") for s in slots}

    monkeypatch.setattr(generation, "generate_batch", fake)

    def request(path, body=None, status=200, headers=None):
        db.expire_all()
        r = client.request("GET" if body is None else "POST", endpoints + path, json=body, headers=headers or teacher["headers"])
        db.rollback()
        assert r.status_code == status, r.text[:400]
        return r.json()

    def create(n=1, *, pts=None, **extra):
        plan = []
        for index in range(n):
            pt = points[pts[index] if pts else 0]
            plan.append(dict(id=str(index + 1), chapter_id=pt.chapter_id, point_id=pt.id, kind="single_choice"))
        return (
            dict(request_id=uid(), title="课程测试", origin="bank", source="all_new", difficulty="medium", requirements="只考循环", slots=plan)
            | extra
        )

    def action(job, name, ids=(), status=200, **extra):
        body = {
            "request_id": uid(),
            "action": name,
            "slots": [{"id": s["id"], "version": s["version"]} for s in job["slots"] if s["id"] in ids],
            **extra,
        }
        return request("/jobs/" + job["id"] + "/actions", body, status)

    def run(key):
        work = claim(factory)
        assert work
        worker.execute(work, factory)
        return request("/jobs/" + key)

    return SimpleNamespace(
        request=request,
        plan=create,
        act=action,
        run=run,
        teacher=teacher,
        course=course.id,
        factory=factory,
        mat=mat.id,
        points=points,
        seen=seen,
        fake=fake,
        config=cfg,
    )


def candidate(slot, name):
    q = QuestionInput(
        id=uid(),
        title="循环计数" + name,
        kind="single_choice",
        prompt=f"以下程序 {name} 会输出哪项结果？",
        options=["1", "2", "3", "4"],
        answer="2",
        source={"page_number": slot["evidence"][0], "explanation": "共两次"},
        chapter_ids=[slot["chapter_id"]],
        knowledge_point_ids=[slot["point_id"]] if slot.get("point_id") else [],
    ).model_dump()
    return dict(question=q, verification="manual", warnings=["请核对"])


def test_explicit_second_answer_is_scoped_and_disagreement_blocks_bulk_approval(kit, monkeypatch):
    job = kit.run(kit.request("/jobs", kit.plan(2), 202)["id"])
    original, sibling = job["slots"]
    assert not original["ai_review"]
    calls = []

    def disagree(llm, messages, **kwargs):
        calls.append(messages)
        return {"checks": [{"id": 1, "choices": [{"fact": "根据条件得出", "selected": i == 0} for i in range(4)]}]}, {}

    monkeypatch.setattr(worker.LLMClient, "chat_json", disagree)
    kit.act(job, "ai_review", ["1", "2"], 422)
    queued = kit.act(job, "ai_review", ["1"])
    assert queued["slots"][0]["reviewing"] and not calls
    result = kit.run(job["id"])
    assert len(calls) == 1 and "answer" not in calls[0][1]["content"]
    slot = result["slots"][0]
    assert slot["question"] == original["question"] and result["slots"][1] == sibling
    assert slot["ai_review"]["status"] == "attention" and "A、B" in slot["ai_review"]["reason"]
    kit.act(result, "approve", ["1", "2"], 409)
    checked = kit.act(result, "check", ["1"])
    assert kit.act(checked, "approve", ["1"])["approved"] == 1
    kit.act(result, "ai_review", ["1"], 409)
    assert len(calls) == 1


def test_ai_review_failure_restores_existing_draft_and_edit_invalidates_audit(kit, db, monkeypatch):
    job = kit.run(kit.request("/jobs", kit.plan(1), 202)["id"])
    original = job["slots"][0]
    monkeypatch.setattr(worker.LLMClient, "chat_json", lambda *a, **kw: ({"checks": []}, {}))
    kit.act(job, "ai_review", ["1"])
    for _ in range(2):
        assert kit.run(job["id"])["slots"][0]["retrying"]
        _ready(db)
    failure = kit.run(job["id"])
    slot = failure["slots"][0]
    assert not slot["ai_review"] and "完整判断" in slot["error"] and slot["question"] == original["question"]
    choices = [{"fact": "根据条件得出", "selected": i == 1} for i in range(4)]
    monkeypatch.setattr(worker.LLMClient, "chat_json", lambda *a, **kw: ({"checks": [{"id": 1, "choices": choices}]}, {}))
    kit.act(failure, "ai_review", ["1"])
    ok = kit.run(job["id"])
    assert ok["slots"][0]["ai_review"]["status"] == "matched"
    changed = kit.act(ok, "edit", ["1"], edit={"prompt": "这些选项里，哪个是最小的正偶数？"})
    assert not changed["slots"][0]["ai_review"]


def test_live_authoring_uses_frozen_rules_and_independent_editor_revision(kit):
    data = kit.plan(4, generate_ids=["1"])
    job = kit.request("/jobs", data, 202)
    first = claim(kit.factory)
    assert first and first.keys == ("1",)
    # Claiming a slot changes the progress revision while the teacher is typing.
    # Updating the future batch must neither block nor replace the running item.
    plan = dict(requirements="考查第二个表达式", difficulty="hard", slots=data["slots"], refs=[])
    plan["slots"][0]["note"] = "不要覆盖已经发出的题"
    plan["slots"][1]["note"] = "按执行顺序考查"
    saved = kit.act(job, "save", plan=plan, expected_plan_revision=job["plan_revision"])
    assert saved["status"] == "running" and not saved["slots"][0]["note"]
    assert saved["plan_revision"] > job["plan_revision"]
    assert saved["earlier_requirements"] == [
        {"requirements": data["requirements"], "difficulty": "medium", "refs": [], "slot_ids": ["1"]}
    ]
    kit.act(job, "save", plan=plan, expected_plan_revision=job["plan_revision"], status=409)
    queued = kit.act(saved, "generate", ["2"], plan=plan, expected_plan_revision=saved["plan_revision"])
    second = claim(kit.factory)
    assert second and second.keys == ("2",)
    worker.execute(second, kit.factory)
    partial = kit.request("/jobs/" + job["id"])
    assert [s["status"] for s in partial["slots"]] == ["running", "review", "pending", "pending"]
    assert partial["slots"][1]["note"] == "按执行顺序考查"
    assert kit.seen[0][2].startswith(plan["requirements"])
    assert kit.seen[0][0][0]["difficulty"] == "hard"
    # Give this candidate a distinct stem before the other near-identical
    # fixtures arrive. Manual edits must work while the first slot is running.
    edited = kit.act(partial, "edit", ["2"], edit={"prompt": "range(2, 6, 2) 中一共有几个整数？"})
    passed = kit.act(edited, "check", ["2"])
    assert passed["checked"] == 1
    # A late poll, auto-save or another worker finishing is not a conflicting plan edit.
    submitted = kit.act(queued, "generate", ["3", "4"], plan=plan, expected_plan_revision=queued["plan_revision"])
    assert submitted["checked"] == 1
    third = claim(kit.factory)
    assert third and third.keys == ("3", "4")
    worker.execute(first, kit.factory)
    assert kit.seen[1][2].startswith(data["requirements"])
    assert kit.seen[1][0][0]["difficulty"] == "medium"
    after = kit.request("/jobs/" + job["id"])
    approved = kit.act(after, "approve", ["2"])
    assert approved["approved"] == 1 and approved["status"] == "running"
    worker.execute(third, kit.factory)
    done = kit.request("/jobs/" + job["id"])
    assert done["review"] == 3 and done["approved"] == 1
    assert done["slots"][1]["question_id"] == approved["slots"][1]["question_id"]
    assert done["plan_revision"] == saved["plan_revision"]
    kit.act(done, "revise", ["1"], note="减小数字")
    revised = kit.run(job["id"])
    assert kit.seen[-1][2].startswith(data["requirements"])
    assert all("_submission" not in s for s in revised["slots"])


def test_single_submissions_can_be_stopped_and_replayed_independently(kit):
    data = kit.plan(3, generate_ids=["1"])
    job = kit.request("/jobs", data, 202)
    request_id = uid()
    second = kit.act(job, "generate", ["2"], request_id=request_id, expected_plan_revision=job["plan_revision"])
    assert kit.act(job, "generate", ["2"], request_id=request_id, expected_plan_revision=job["plan_revision"]) == second
    kit.act(job, "generate", ["2"], status=409)
    kit.act(second, "generate", ["3"])
    first = claim(kit.factory)
    other = claim(kit.factory)
    assert first and other and first.keys == ("1",) and other.keys == ("2",)
    running = kit.request("/jobs/" + job["id"])
    stopped = kit.act(running, "cancel", ["1"])
    assert stopped["status"] == "running"
    worker.execute(other, kit.factory)
    worker.execute(first, kit.factory)
    result = kit.run(job["id"])
    assert [s["status"] for s in result["slots"]] == ["cancelled", "review", "review"]
    assert len(kit.seen) == 2


def test_trial_continue_approve_with_receipts(kit, db):
    req = kit.request
    data = kit.plan(3, generate_ids=["1"])
    job = req("/jobs", data, 202)
    assert req("/jobs", data, 202)["id"] == job["id"]
    req("/jobs", {**data, "title": "复用但内容不同"}, 409)
    assert len(req("/jobs")["jobs"]) == 1 and not kit.seen
    assert [s["status"] for s in job["slots"]] == ["queued", "pending", "pending"]
    trial = kit.run(job["id"])
    assert trial["review"] == 1 and len(kit.seen) == 1
    assert trial["slots"][0]["question"]["source"]["page_no"] == 1
    assert trial["usage"] == {"requests": 1, "input": 200, "output": 100, "cached": 150}
    plan = dict(requirements="第二版", difficulty="easy", slots=data["slots"], refs=[dict(kind="page", material_id=kit.mat, page_no=2)])
    kit.act(trial, "generate", ["2", "3"], plan=plan)
    full = kit.run(job["id"])
    assert full["review"] == 3 and [s["id"] for s in kit.seen[1][0]] == ["2", "3"]
    assert full["slots"][0] == trial["slots"][0]
    assert "第二版" in kit.seen[1][2]
    assert not db.scalar(select(func.count()).select_from(Question).where(Question.course_instance_id == kit.course))
    checked = kit.act(full, "check", ["1"])
    kit.act(full, "approve", ["1"], 409)
    command = dict(request_id=uid(), action="approve", slots=[{"id": "1", "version": checked["slots"][0]["version"]}])
    url = "/jobs/" + job["id"] + "/actions"
    stored = req(url, command)
    assert req(url, command) == stored
    req(url, {**command, "action": "skip"}, 409)
    qid = stored["slots"][0]["question_id"]
    assert qid and stored["approved"] == 1 and stored["review"] == 2
    assert db.get(Question, qid).status == "ready"
    assert db.get(QuestionSecret, qid).answer == "2"
    assert len(kit.seen) == 2
    assert not claim(kit.factory)


def test_acl_evidence_and_no_inference_on_draft(kit, db, student, admin_account):
    req = kit.request
    req("/jobs", headers=student["headers"], status=403)
    req("/jobs", kit.plan(1, generate_ids=["missing"]), 422)
    url = f"/materials/{kit.mat}/pages"
    page = req(url)["pages"][0]
    ref = {"kind": "quote", "quote": "range", "material_id": kit.mat, "page_no": 1, "revision": page["revision"]}
    req("/jobs", kit.plan(refs=[{**ref, "quote": "伪造材料"}]), 422)
    req("/jobs", kit.plan(refs=[{**ref, "revision": "old"}]), 409)
    req("/jobs", kit.plan(refs=[{"kind": "point", "point_id": 99999999}]), 422)
    lesson = kit.plan(1, origin="lesson", material_id=kit.mat)
    lesson["slots"][0]["after_page_no"] = 1
    req("/jobs", {**lesson, "refs": [dict(kind="page", material_id=kit.mat, page_no=2)]}, 422)
    req("/jobs", {**lesson, "refs": [dict(kind="point", point_id=kit.points[1].id)]}, 422)
    bad = {**lesson, "slots": [{**lesson["slots"][0], "point_id": kit.points[1].id}]}
    req("/jobs", bad, 422)
    req("/jobs", {**lesson, "slots": [{**lesson["slots"][0], "id": str(n)} for n in range(6)]}, 422)
    req("/jobs", {**lesson, "slots": [{**lesson["slots"][0], "kind": "code_input"}]}, 422)
    req("/jobs", {**lesson, "slots": [{**lesson["slots"][0], "point_id": kit.points[2].id}]}, 422)
    job = req("/jobs", {**lesson, "generate_ids": [], "refs": [ref], "context": {"opaque": "NOT_PROMPT"}}, 202)
    assert job["status"] == "draft" and claim(kit.factory) is None
    assert req("/jobs", headers=admin_account["headers"])["jobs"] == []
    req("/jobs/" + job["id"], headers=admin_account["headers"], status=404)
    kit.act(job, "generate", ["1"])
    done = kit.run(job["id"])
    assert done["status"] == "review" and "NOT_PROMPT" not in str(kit.seen) and "还没讲到" not in str(kit.seen)
    material = db.get(Material, kit.mat)
    material.content = {"pages": [{"page_no": 1, "text": "章节已更换"}]}
    db.commit()
    kit.act(done, "approve", ["1"], 409)


def test_cross_chapter_constraints_and_storage(kit):
    req = kit.request
    data = kit.plan(2, pts=[0, 2])
    req("/jobs", {**data, "origin": "assessment"}, 422)
    job = req("/jobs", data, 202)
    assert kit.run(job["id"])["review"] == 1
    assert kit.run(job["id"])["review"] == 2
    assert len(kit.seen) == 2
    assert kit.seen[0][0][0]["point_id"] != kit.seen[1][0][0]["point_id"]
    assert kit.seen[0][0][0]["topic"] == kit.seen[1][0][0]["topic"]
    saved = req("/templates", dict(title="课程要求", text="@ 讲义"))
    req("/templates", dict(title="课程要求", text="重复"), 409)
    assert req("/templates", dict(**saved))["revision"] == 2
    req("/templates", saved, 409)
    assert len(req("/templates")["templates"]) == 1
    kit.config["api_key"] = ""
    req("/jobs", kit.plan(), 409)
    assert req("/jobs", kit.plan(generate_ids=[]), 202)["status"] == "draft"


def test_stop_ignore_late_completion_and_edit_suggestions(kit, monkeypatch):
    job = kit.request("/jobs", kit.plan(1), 202)

    def stop(*args, **kw):
        result = kit.fake(*args, **kw)
        kit.act(job, "stop")
        return result

    monkeypatch.setattr(generation, "generate_batch", stop)
    done = kit.run(job["id"])
    assert done["slots"][0]["status"] == "cancelled" and not done["slots"][0]["question"]
    assert done["usage"]["requests"] == 1
    monkeypatch.setattr(generation, "generate_batch", kit.fake)
    kit.act(done, "retry", ["1"])
    original = kit.run(job["id"])
    kit.act(original, "revise", ["1"], note="换一个场景")
    changed = kit.run(job["id"])
    row = changed["slots"][0]
    assert row["question"] == original["slots"][0]["question"] and row["suggestion"]
    assert "answer" not in kit.seen[-1][0][0]["question"]
    kit.act(changed, "approve", ["1"], 409)
    old = kit.act(changed, "discard", ["1"])
    assert old["slots"][0]["question"] == row["question"]
    kit.act(old, "revise", ["1"], note="换一种考法")
    changed = kit.run(job["id"])
    kept = kit.act(changed, "accept", ["1"])
    assert kept["slots"][0]["question"] == changed["slots"][0]["suggestion"]
    kit.act(kept, "edit", ["1"], 422, edit={"answer": "不存在的选项"})
    manual = kit.act(kept, "edit", ["1"], edit={"prompt": "当循环没有执行时，输出内容是什么？"})
    assert not manual["slots"][0]["checked"]
    kit.act(manual, "regenerate", ["1"])
    monkeypatch.setattr(generation, "generate_batch", lambda *a, **k: {"1": {"error": "缺少依据"}})
    failure = kit.run(job["id"])
    assert failure["review"] == 1 and failure["slots"][0]["question"] == manual["slots"][0]["question"]
    kit.act(failure, "cancel")
    assert not kit.request("/jobs")["jobs"]


def _ready(db):
    db.execute(update(AuthoringItem).where(AuthoringItem.status == "queued").values(due=now() - timedelta(seconds=1)))
    db.commit()


def test_item_fallback_only_retries_gaps_and_unknown_fault_sanitized(kit, db, monkeypatch):
    job = kit.request("/jobs", kit.plan(4), 202)

    def leak(*a, **kw):
        data = kit.fake(*a, **kw)
        data.pop("2")
        data["3"] = {"error": "不重试的题目", "retryable": False}
        return data

    monkeypatch.setattr(generation, "generate_batch", leak)
    partial = kit.run(job["id"])
    assert partial["review"] == 2 and partial["failed"] == 1
    _ready(db)
    monkeypatch.setattr(generation, "generate_batch", kit.fake)
    current = kit.run(job["id"])
    assert current["review"] == 3 and current["failed"] == 1
    retry = kit.seen[-1][0]
    assert len(retry) == 1 and retry[0]["id"] == "2" and "漏题" in retry[0]["note"]
    assert current["slots"][0] == partial["slots"][0]

    def outage(*a, **kw):
        raise LLMFailed("internal secrets should never be logged or displayed")

    kit.act(current, "retry", ["3"])
    monkeypatch.setattr(generation, "generate_batch", outage)
    for _ in range(2):
        assert kit.run(job["id"])["slots"][2]["retrying"]
        _ready(db)
    result = kit.run(job["id"])
    assert result["failed"] == 1 and not claim(kit.factory)
    assert "secrets" not in str(result)


def test_dispatch_splits_caps_and_two_teachers(kit, db, admin_account):
    a = kit.request("/jobs", kit.plan(48), 202)
    b = kit.request("/jobs", kit.plan(8), 202, headers=admin_account["headers"])
    claims = [claim(kit.factory) for _ in range(8)]
    assert [len(work.keys) for work in claims] == [4] * 8
    assert {claims[0].job_id, claims[1].job_id} == {a["id"], b["id"]}
    assert sorted(work.job_id for work in claims) == sorted([a["id"]] * 6 + [b["id"]] * 2)
    assert not claim(kit.factory)
    assert db.scalar(select(func.count(func.distinct(AuthoringItem.lease)))) == 8
    assert not kit.seen
    kit.act(a, "stop")
    # Stopped jobs never recover their old lease, and the other teacher retains both.
    assert not claim(kit.factory)
    for work in claims:
        if work.job_id == a["id"]:
            worker.execute(work, kit.factory)
    assert not kit.seen
    current = kit.request("/jobs/" + a["id"])
    assert all(i["status"] == "cancelled" for i in current["slots"])


def test_ten_permits_keep_planning_and_rewriting_available_during_generation(kit, db):
    assert Limits().parallel == 10
    job = kit.request("/jobs", kit.plan(48), 202)
    revision = db.get(CourseInstance, kit.course).revision
    db.rollback()
    guards = []
    for _ in range(8):
        work = claim(kit.factory)
        guard = Observer(kit.factory, work, None, 180)
        guard.set_route("basic", "shared")
        guard.before("m", 400, 100)
        guards.append(guard)
    assert not claim(kit.factory)
    # Even with spare global capacity, more bulk calls must wait. Hold the
    # eight generation calls while admitting an independent interactive batch.
    for action in ("revise", "replace"):
        task = kit.request("/jobs", kit.plan(1), 202)
        db.execute(update(AuthoringItem).where(AuthoringItem.job_id == task["id"]).values(operation=action))
        db.commit()
        work = claim(kit.factory)
        assert work.lane == "revise"
        guard = Observer(kit.factory, work, None, 180)
        guard.set_route("basic", "shared")
        if action == "replace":
            with pytest.raises(Defer):
                guard.before("m", 400, 100)
            break
        guard.before("m", 400, 100)
        guards.append(guard)
    plan = AllocationObserver(db, kit.teacher["id"], kit.course, revision, 120)
    plan.set_route("plan", "shared")
    plan.before("m", 400, 100)
    guards.append(plan)
    assert db.scalar(select(func.count()).select_from(AuthoringCall)) == 10
    db.rollback()
    extra = AllocationObserver(db, kit.teacher["id"], kit.course, revision, 120)
    with pytest.raises(Defer):
        extra.before("m", 400, 100)
    for guard in guards:
        guard.after(200, {}, 0.1, None)
    assert kit.request("/jobs/" + job["id"])["usage"]["requests"] == 8


def test_provider_limits_and_cooldowns_do_not_block_another_provider(kit):
    kit.request("/jobs", kit.plan(12), 202)
    limits = Limits(providers={"a": ProviderCap(parallel=1), "b": ProviderCap(rpm=1)})
    a, b, c = [Observer(kit.factory, claim(kit.factory), limits, 180) for _ in range(3)]
    a.set_route("basic", "a")
    b.set_route("basic", "a")
    c.set_route("blind_review", "b")
    a.before("m", 400, 100)
    with pytest.raises(Defer):
        b.before("m", 400, 100)
    a.after(429, {}, 0.1, 20)
    with pytest.raises(Defer):
        b.before("m", 400, 100)
    c.before("m", 400, 100)
    c.after(200, {}, 0.1, None)
    b.set_route("basic", "b")
    with pytest.raises(Defer):
        b.before("m", 400, 100)


def test_live_limits_and_usage_are_admin_only(kit, db, client, admin_account):
    path = "/api/teacher/authoring-limits"
    admin = admin_account["headers"]
    assert client.get(path, headers=kit.teacher["headers"]).status_code == 403
    job = kit.request("/jobs", kit.plan(10), 202)
    kit.run(job["id"])
    original = client.get(path, headers=admin).json()
    assert original["usage"][0]["tokens"] == 300 and original["usage"][0]["cached"] == 150
    assert original["waiting"] == {"generate": 6}
    assert original["usage"][0]["model"] == "test-model" and "dummy" not in str(original)
    assert original["usage"][0]["elapsed_ms"] == 250 and original["usage"][0]["timed"] == 1
    assert original["usage"][0]["reserved"] == original["usage"][0]["untracked"] == 0
    db.execute(update(AuthoringCall).values(
        lane="legacy", attempt=0, elapsed_ms=None, status_code=429, input_tokens=0, output_tokens=0,
        cache_hits=None, cooldown=now() + timedelta(seconds=60),
    ))
    db.commit()
    early = client.get(path, headers=admin).json()["usage"][0]
    assert early["lane"] == "legacy" and early["untracked"] == 1 and early["timed"] == 0
    assert early["cooldown"] and early["reserved"] == early["tokens"] > 0 and early["cached"] is None
    assert early["failed"] == 1
    body = {"revision": original["revision"], "limits": original["limits"] | {"generate": 1}}
    assert client.put(path, json=body, headers=kit.teacher["headers"]).status_code == 403
    assert client.put(path, json=body | {"limits": {"parallel": 0}}, headers=admin).status_code == 422
    assert client.put(path, json=body, headers=admin).status_code == 200
    assert client.put(path, json=body, headers=admin).status_code == 409
    assert claim(kit.factory) and not claim(kit.factory)


def test_deferred_review_resumes_only_the_private_unchecked_candidate(kit, db, monkeypatch):
    job = kit.request("/jobs", kit.plan(2), 202)

    def reviewed(slots, **kwargs):
        result = kit.fake(slots, **kwargs)
        result["2"] = {"error": "等待验题", "_resume": {"draft": result["2"]}, "until": now() + timedelta(minutes=1)}
        return result

    def blind(llm, messages, **kwargs):
        assert "answer" not in messages[1]["content"]
        assert kwargs["task"] == "blind_review"
        return {"checks": [{"id": 1, "choices": [{"fact": "根据条件", "selected": i == 1} for i in range(4)]}]}, {}

    monkeypatch.setattr(generation, "generate_batch", reviewed)
    monkeypatch.setattr(worker.LLMClient, "chat_json", blind)
    partial = kit.run(job["id"])
    assert partial["review"] == 1 and "_resume" not in str(partial)
    assert partial["slots"][1]["attempts"] == 0 and not partial["slots"][1]["question"]
    _ready(db)
    done = kit.run(job["id"])
    assert done["review"] == 2 and len(kit.seen) == 1
    assert done["slots"][0] == partial["slots"][0] and done["slots"][1]["ai_review"]["status"] == "matched"


def test_crash_recovery_without_rebilling_and_quota_deferral(kit, db):
    job = kit.request("/jobs", kit.plan(5), 202)
    first = claim(kit.factory)
    second = claim(kit.factory)
    assert not claim(kit.factory)
    permits = Limits(parallel=1, tpm=9000, rpm=1, teacher_day=1700)
    obs = Observer(kit.factory, first, permits, 180)
    other = Observer(kit.factory, second, permits, 180)
    obs.before("fake", 400, 100)
    with pytest.raises(Defer):
        other.before("fake", 400, 100)
    obs.after(429, {}, 0.33, 18)
    call = db.get(AuthoringCall, obs.call_id)
    assert aware(call.cooldown) >= now() + timedelta(seconds=15)
    assert call.reserved >= 500 and call.elapsed_ms == 330
    with pytest.raises(Defer):
        other.before("fake", 400, 100)
    db.execute(update(AuthoringCall).values(cooldown=None, created_at=now() - timedelta(seconds=90)))
    db.execute(update(AuthoringItem).values(expires=now() - timedelta(seconds=1)))
    db.commit()
    with pytest.raises(LostLease):
        obs.check()
    replacement = claim(kit.factory)
    assert replacement.keys == second.keys and replacement.lease != second.lease
    actual = kit.request("/jobs/" + job["id"])
    assert actual["failed"] == 4 and actual["usage"]["requests"] == 1
    new = Observer(kit.factory, replacement, permits, 180)
    with pytest.raises(BudgetExceeded):
        new.before("fake", 800, 100)
    new.before("fake", 300, 80)
    new.after(200, {"prompt_tokens": 123, "completion_tokens": 15, "cache_hit_tokens": 120}, 0.5, None)
    with pytest.raises(Defer):
        new.before("fake", 100, 50)
    assert db.scalar(select(func.count()).select_from(AuthoringCall)) == 2


def test_slide_original_and_all_authoring_references_use_current_digest(kit, db):
    mat = db.get(Material, kit.mat)
    mat.kind = "pdf"
    mat.storage_key = "deck.pdf"
    mat.content = {"sha256": "first", "pages": [{"page_no": 1, "text": "只解析出了标题"}]}
    repository.upsert(db, mat, 1, text="供学生听的口播", target_seconds=60)
    db.commit()
    url = f"/materials/{kit.mat}/pages"
    page = kit.request(url)["pages"][0]
    assert page["text"] == "只解析出了标题" and not page.get("needs_digest")
    before = kit.request("/jobs", kit.plan(), 202)
    kit.run(before["id"])
    assert kit.seen[-1][1] == [{"page_no": 1, "text": "只解析出了标题"}]
    quote = 'print(f"{name.upper()}")'
    body = "截图中的代码\n    " + quote
    repository.upsert_content(db, mat, 1, title="格式化", text=body, topic="", tags=[], image_state="sent")
    db.commit()
    page = kit.request(url)["pages"][0]
    assert page["text"] == body and not page.get("needs_digest")
    ref = dict(kind="quote", material_id=kit.mat, page_no=1, revision=page["revision"], quote=quote)
    kit.request("/jobs", kit.plan(refs=[{**ref, "quote": "只解析出了标题"}]), 422)
    job = kit.request("/jobs", kit.plan(refs=[ref]), 202)
    done = kit.run(job["id"])
    _, pages, requirements, _ = kit.seen[-1]
    assert pages == [{"page_no": 1, "text": body}] and quote in requirements
    assert "供学生听的口播" not in str(kit.seen)
    mat.content = {**mat.content, "sha256": "same_title_different_image"}
    db.commit()
    assert kit.request(url)["pages"][0]["text"] == "只解析出了标题"
    kit.act(done, "approve", ["1"], 409)


def test_slide_without_original_never_uses_narration_or_speaker_notes(kit, db):
    mat = db.get(Material, kit.mat)
    mat.kind = "presentation"
    mat.content = {"pages": [{"page_no": 1, "text": "", "speaker_notes": "私有讲者备注"}]}
    repository.upsert(db, mat, 1, text="讲稿不能替代原文", target_seconds=60)
    db.commit()
    page = kit.request(f"/materials/{kit.mat}/pages")["pages"][0]
    assert page["needs_digest"] and not page["text"]
    assert "补齐原文" in kit.request("/jobs", kit.plan(), 409)["detail"]
    assert not kit.seen


def test_stale_documents_and_unauthorized_teacher_stop_dispatch(kit, db):
    job = kit.request("/jobs", kit.plan(1), 202)
    db.get(Material, kit.mat).content = {"pages": [{"page_no": 1, "text": "来源内容改变"}]}
    db.commit()
    assert kit.run(job["id"])["failed"] == 1 and not kit.seen
    current = kit.request("/jobs/" + job["id"])
    kit.act(current, "retry", ["1"])
    teacher = db.get(User, kit.teacher["id"])
    teacher.disabled = True
    db.commit()
    work = claim(kit.factory)
    worker.execute(work, kit.factory)
    db.expire_all()
    assert db.get(AuthoringJob, job["id"]).status == "failed"
    assert not kit.seen


def test_programming_and_specialized_tasks_not_combined(kit):
    data = kit.plan(5)
    for i, kind in enumerate(["code_order", "code_compare", "code_input", "python", "python"]):
        data["slots"][i]["kind"] = kind
    kit.request("/jobs", {**data, "origin": "assessment"}, 422)
    job = kit.request("/jobs", data, 202)
    one = claim(kit.factory)
    two = claim(kit.factory)
    assert len(one.keys) == len(two.keys) == 1
    kit.act(job, "stop")
    generated = kit.request("/jobs/" + job["id"])
    assert all(not s["question"] for s in generated["slots"])


def test_small_model_budget_and_trial_plan_are_stable(kit, monkeypatch):
    from app.authoring import dispatch
    from app.authoring.contracts import basic_budget

    data = kit.plan(7)
    initial = kit.request("/jobs", data, 202)
    angles = [it["angle"] for it in initial["slots"]]
    assert len(set(angles[:5])) == 5
    assert kit.request("/jobs", data, 202)["slots"] == initial["slots"]

    def model(name, db, *, include_key):
        assert name == "authoring" and include_key is False
        return {"max_tokens": basic_budget(2)}

    monkeypatch.setattr(dispatch, "configuration", model)
    work = claim(kit.factory)
    assert work.keys == ("1", "2")
    worker.execute(work, kit.factory)
    assert kit.seen[0][0][0]["angle"] == angles[0]
    assert [i["status"] for i in kit.request("/jobs/" + initial["id"])["slots"]] == ["review"] * 2 + ["queued"] * 5


def test_avoid_list_prioritizes_related_visible_stems_without_answers(kit, db):
    from app.models import QuestionKnowledgePoint
    from conftest import make_question

    a, b, _ = kit.points
    for i in range(16):
        key = f"example-{i:02}"
        question = make_question(
            db, id=key, stable_id=key, course_instance_id=kit.course, chapter_ids=[a.chapter_id],
            kind="single_choice", title=key, prompt=f"题干{i}", options=["私有选项"],
            origin="student" if i == 15 else "imported",
        )
        db.add(QuestionKnowledgePoint(question_id=question.id, knowledge_point_id=a.id if i >= 14 else b.id))
    db.commit()
    kit.run(kit.request("/jobs", kit.plan(), 202)["id"])
    avoid = kit.seen[0][3]
    assert avoid[0] == "题干14" and len(avoid) == 10
    assert "题干15" not in avoid and "私有选项" not in str(avoid)


def test_teacher_can_review_recycled_distractors_without_treating_them_as_identical(kit, db):
    from app.authoring.review import Inventory
    from app.question_similarity import is_near_duplicate_question, is_repetitive_pair, question_fingerprint

    draft = kit.request("/jobs", kit.plan(generate_ids=[]), 202)
    inv = Inventory(db, db.get(AuthoringJob, draft["id"]), db.get(User, kit.teacher["id"]))
    first = dict(
        title="程序翻译", kind="single_choice",
        prompt="关于高级语言转换成机器语言的编译和解释，下列说法正确的是哪一项？",
        options=["编译方式便于维护源代码，并具有良好的跨平台可移植性", "解释方式产生的目标代码执行速度更快",
                 "编译方式的目标代码执行速度更快，且在相同操作系统上使用灵活", "解释方式必须先生成完整的目标代码，再统一执行"],
    )
    other = dict(
        first, prompt="关于编译和解释两种翻译方式，下列说法正确的是？",
        options=["解释方式会先完整生成目标代码，再执行目标代码。", first["options"][0] + "。",
                 "解释方式通常不预先完整生成目标代码，而是边翻译边执行。", "编译方式的目标代码执行速度通常比解释方式慢。"],
    )
    inv.add(first, 3, None, True)
    hit = inv.match(other, 4)
    assert hit and not hit["exact"] and hit["prompt"] == first["prompt"]
    a, b = [question_fingerprint(q["prompt"], q["kind"], options=q["options"]) for q in (first, other)]
    assert not is_near_duplicate_question(a, b)
    assert is_repetitive_pair(a, b) and is_repetitive_pair(b, a)
    assert not inv.match(dict(other, prompt=other["prompt"].replace("正确", "错误")), 4)
    assert not inv.match(dict(other, options=[other["options"][1], "字节码", "编辑器", "调试器"]), 4)


def test_new_question_rejects_exact_twins_but_preserves_operators(kit, db):
    from app.authoring.review import Inventory

    draft = kit.request("/jobs", kit.plan(generate_ids=[]), 202)
    inv = Inventory(db, db.get(AuthoringJob, draft["id"]), db.get(User, kit.teacher["id"]))
    question = dict(prompt="输出是什么？\nprint(range(10,2,-3))", title="追踪", options=["1", "2", "3", "4"], kind="single_choice")
    inv.add(question, 3, None, False)
    identical = inv.match({**question, "options": list(reversed(question["options"]))}, 4)
    assert identical["exact"] is True and identical["id"] is None and "print" not in identical["prompt"]
    assert inv.match({**question, "prompt": question["prompt"].replace("-3", "3")}, 4)["exact"] is False
    assert inv.match({**question, "options": ["-1", "2", "3", "4"]}, 4)["exact"] is False
    assert inv.match(question, 3) is None


def test_regenerate_without_change_restores_original_and_reports_both_failures(kit, db, monkeypatch):
    draft = kit.request("/jobs", kit.plan(), 202)
    generated = kit.run(draft["id"])
    original = generated["slots"][0]
    kit.act(generated, "regenerate", ["1"])

    def same(slots, **kwargs):
        return {"1": candidate(slots[0], "1-1")}

    monkeypatch.setattr(generation, "generate_batch", same)
    assert kit.run(draft["id"])["status"] == "queued"
    _ready(db)
    monkeypatch.setattr(generation, "generate_batch", lambda *a, **k: {"1": {"error": "本次无有效结果"}})
    final = kit.run(draft["id"])["slots"][0]
    assert final["status"] == "review" and final["question"] == original["question"]
    assert "重复" in final["error"] and "本次无有效结果" in final["error"]


def test_unmapped_lesson_slot_round_trip(kit):
    data = kit.plan(1, origin="lesson", material_id=kit.mat, generate_ids=[])
    slot = data["slots"][0]
    slot.update(point_id=None, after_page_no=1)
    draft = kit.request("/jobs", data, 202)
    assert draft["slots"][0]["point_id"] is None
    assert not kit.seen
    plan = dict(requirements="补充要求", difficulty="easy", slots=[slot])
    saved = kit.act(draft, "save", plan=plan, expected_revision=draft["revision"])
    assert saved["status"] == "draft" and saved["requirements"] == "补充要求"
    kit.act(draft, "save", status=409, plan=plan, expected_revision=draft["revision"])


def _material_pages(kit, db, assigned, size=100):
    mat = db.get(Material, kit.mat)
    mat.content = {"pages": [{"page_no": i, "text": f"page{i} " + "a" * size} for i in range(1, 105)]}
    kit.points[0].content = {"course_studio": {"sources": [{"material_stable_id": "material", "pages": assigned}]}}
    db.commit()


def test_point_pages_complete_without_future_or_gap_and_item_focus(kit, db):
    assigned = [2, 3, 8, 9, 13, 16, 19, 20, 27, 30, 35, 39, 40, 42, 44, 80, 100]
    _material_pages(kit, db, assigned)
    plan = kit.plan(origin="lesson", material_id=kit.mat)
    plan["slots"][0].update(after_page_no=44, refs=[dict(kind="page", material_id=kit.mat, page_no=27)])
    job = kit.request("/jobs", plan, 202)
    actual = job["slots"][0]["evidence_pages"]
    assert [p["page_no"] for p in actual] == assigned[:15]
    assert [p["page_no"] for p in actual if p.get("focus")] == [27]
    assert all(set(p.keys()) <= {"page_no", "material_id", "focus"} for p in actual)
    done = kit.run(job["id"])
    slots, pages, _, _ = kit.seen[0]
    assert [p["page_no"] for p in pages] == slots[0]["context_pages"] == assigned[:15]
    assert slots[0]["evidence"] == [27]
    q = done["slots"][0]["question"]
    assert q["source"]["page_no"] == 27 and q["source"]["material_id"] == kit.mat


def test_long_deck_keeps_actual_pages_and_full_explicit_reference(kit, db):
    from app.authoring.evidence import MAX_BATCH_CHARS

    assigned = list(range(90, 105))
    _material_pages(kit, db, assigned, 2000)
    plan = kit.plan(refs=[dict(kind="point", point_id=kit.points[0].id)])
    plan["slots"][0]["refs"] = [dict(kind="page", material_id=kit.mat, page_no=103)]
    job = kit.request("/jobs", plan, 202)
    included = job["slots"][0]["evidence_pages"]
    assert [p["page_no"] for p in included] == assigned
    assert [p["page_no"] for p in included if not p.get("excerpt")] == [103]
    kit.run(job["id"])
    slots, pages, rules, _ = kit.seen[0]
    assert "104" in rules and slots[0]["evidence"] == [103]
    assert len(pages) == 15 and sum(len(p["text"]) for p in pages) <= MAX_BATCH_CHARS
    assert all(len(p["text"]) > 100 for p in pages)


def test_bank_without_points_authorises_only_its_chapter(kit, db):
    _material_pages(kit, db, [1])
    data = kit.plan()
    data["slots"][0]["point_id"] = None
    kit.request("/jobs", {**data, "origin": "goals"}, 422)
    kit.request("/jobs", {**data, "slots": [{**data["slots"][0], "chapter_id": 999999999}]}, 422)
    task = kit.request("/jobs", data, 202)
    assert task["slots"][0]["point_id"] is None
    assert task["slots"][0]["topic"] == "循环"
    visible = [p["page_no"] for p in task["slots"][0]["evidence_pages"]]
    assert len(visible) == 8 and visible[0] <= 13 and visible[-1] >= 92
    job = kit.run(task["id"])
    assert job["slots"][0]["question"]["knowledge_point_ids"] == []
    assert kit.act(job, "approve", ["1"])["approved"] == 1


def test_open_v2_draft_shows_recomputed_badge_and_does_not_overwrite_history(kit, db):
    draft = kit.request("/jobs", kit.plan(), 202)
    job = kit.run(draft["id"])
    item = db.scalar(select(AuthoringItem).where(AuthoringItem.job_id == job["id"]))
    prompt = "执行以下代码后，表达式的结果是什么？\n\nphone1 = ['华为', '小米']\nphone2 = ['苹果']\nresult = phone1 + phone2\nprint(result)"
    options = ["['华为', '小米', '苹果']", "[['华为', '小米'], '苹果']", "['苹果']", "['华为', '小米']"]
    item.result = {
        "question": {**item.result["question"], "prompt": prompt, "options": options, "answer": options[0]},
        "validator": 2,
        "verification": "manual",
    }
    db.commit()
    current = kit.request("/jobs/" + job["id"])
    row = current["slots"][0]
    assert row["verification"] == "computed" and not row["blocked_reason"]
    db.refresh(item)
    assert item.result["verification"] == "manual" and item.result["validator"] == 2
    # The bulk approval rule still requires the teacher to resolve a past disagreement.
    dispute = {"status": "attention", "reason": "旧版复审与标答不一致"}
    item.result = {**item.result, "ai_review": dispute}
    db.commit()
    row = kit.request("/jobs/" + job["id"])["slots"][0]
    assert row["verification"] == "computed" and row["ai_review"] == dispute
    assert len(kit.seen) == 1


def test_open_legacy_draft_rechecks_fault_without_changing_original(kit, db):
    from app.authoring.evidence import Sources

    _material_pages(kit, db, list(range(1, 10)))
    draft = kit.request("/jobs", kit.plan(), 202)
    job = kit.run(draft["id"])
    item = db.scalar(select(AuthoringItem).where(AuthoringItem.job_id == job["id"]))
    src = Sources(db, db.get(User, kit.teacher["id"]), kit.course)
    item.evidence = src.freeze(item.plan, item.evidence["rules"], legacy=True)
    q = item.result["question"]
    initial = "运行以下程序后，输出结果是什么？\nls = [10, 20, 30, 20, 40]\ndel ls[1]\nls.pop(2)\nls.remove(20)\nprint(ls)"
    correct = "[10, 30, 40]"
    item.result = {
        "question": {**q, "prompt": initial, "answer": correct, "options": [correct, "[10, 20, 40]", "[10, 30, 20, 40]", "[10, 40]"]},
        "verification": "manual",
        "warnings": ["请核对本题的答案和解析"],
    }
    db.commit()
    current = kit.request("/jobs/" + job["id"])
    row = current["slots"][0]
    assert len(row["evidence_pages"]) == 5
    assert "ValueError" in row["blocked_reason"] and "4" in row["blocked_reason"]
    assert not row["verification"]
    assert not row["warnings"] and row["question"]["prompt"] == initial
    for action in ("check", "approve"):
        problem = kit.act(current, action, ["1"], 409)
        assert "ValueError" in problem["detail"]
    assert not kit.request("/jobs/" + job["id"])["approved"]
    fixed = kit.act(
        current,
        "edit",
        ["1"],
        edit={"prompt": initial.replace("ls.remove(20)\n", ""), "explanation": "先删除索引 1 处的 20，再弹出索引 2 处的 20，剩下 10、30 和 40。"},
    )
    assert not fixed["slots"][0]["blocked_reason"] and not fixed["slots"][0]["warnings"]
    assert kit.act(fixed, "approve", ["1"])["approved"] == 1
    assert len(kit.seen) == 1


def test_revision_thread_keeps_last_valid_draft_and_rechecks_each_round(kit, monkeypatch):
    job = kit.run(kit.request("/jobs", kit.plan(2), 202)["id"])
    job = kit.act(job, "check", ["1"])
    original, sibling = job["slots"]
    ref = {"kind": "page", "material_id": kit.mat, "page_no": 1, "quote": ""}
    kit.act(job, "revise", ["1"], note="[引用1] 结合校园。", refs=[ref])
    one = kit.run(job["id"])
    first = one["slots"][0]
    assert first["revision_round"] == 1 and first["revision_refs"] == [ref]
    assert first["suggestion_checks"]["verification"] == "manual"
    kit.act(one, "revise", ["1"], note="增加边界条件。")
    two = kit.run(job["id"])
    second = two["slots"][0]
    task = kit.seen[-1][0][0]
    assert task["question"]["prompt"] == first["suggestion"]["prompt"]
    assert "结合校园" in task["note"] and "answer" not in task["question"]
    assert second["previous_suggestion"] == first["suggestion"]
    assert second["revision_round"] == 2 and second["revision_refs"] == [ref]
    assert second["question"] == original["question"] and two["slots"][1] == sibling
    kit.act(one, "revise", ["1"], 409, note="过期操作")
    kit.act(two, "approve", ["1"], 409)
    pending = kit.act(two, "revise", ["1"], note="重新措辞。", omit_rounds=[1], refs=[])
    cancelled = kit.act(pending, "cancel", ["1"])
    assert cancelled["slots"][0]["suggestion"] == second["suggestion"]
    assert cancelled["slots"][0]["revision_history"] == second["revision_history"]
    with monkeypatch.context() as changes:
        changes.setattr(generation, "generate_batch", lambda *a, **k: {"1": {"error": "缺少依据"}})
        kit.act(cancelled, "revise", ["1"], note="失败稿。")
        failed = kit.run(job["id"])
        assert failed["slots"][0]["suggestion"] == second["suggestion"]
        assert failed["slots"][0]["revision_history"] == second["revision_history"]
        assert "缺少依据" in failed["slots"][0]["error"]
    kit.act(failed, "revise", ["1"], note="重新措辞。", omit_rounds=[1], refs=[])
    three = kit.run(job["id"])
    task = kit.seen[-1][0][0]
    assert "结合校园" not in task["note"] and "增加边界条件" in task["note"] and "失败稿" not in task["note"]
    assert task["question"]["prompt"] == second["suggestion"]["prompt"]
    assert three["slots"][0]["revision_round"] == 3
    assert three["slots"][0]["previous_suggestion"] == second["suggestion"]
    assert three["slots"][0]["revision_refs"] == [] and three["slots"][1] == sibling
    back = kit.act(three, "discard", ["1"])["slots"][0]
    assert back["question"] == original["question"] and back["checked"] and not back["suggestion"]
    assert "revision_history" not in back and not back["previous_suggestion"]


def test_ten_question_types_use_only_latest_public_draft_for_three_rounds(kit, db):
    """Exercise prompt assembly and rollback, with synthetic verified drafts."""
    from app.authoring import service
    from app.authoring.contracts import Action
    from app.authoring.evidence import Sources

    kinds = ("single_choice", "multiple_choice", "boolean", "fill", "code_order", "code_compare", "code_input")
    plan = kit.plan(10, generate_ids=[])
    for i, row in enumerate(plan["slots"]):
        row["kind"] = kinds[i] if i < len(kinds) else "python"
        if row["kind"] == "python":
            row["coding_type"] = ("fill_code", "debug", "design")[i - len(kinds)]
    job = kit.request("/jobs", plan, 202)
    sources = Sources(db, db.get(User, kit.teacher["id"]), kit.course)
    for item in service.items_for(db, job["id"]):
        secret = "never-send-answers"
        q = {
            "kind": item.plan["kind"], "title": "循环", "prompt": f"{item.key} · 0",
            "source": {"difficulty": "中", "explanation": secret},
            "structure": {"goal": {"reference": secret}}, "answer": {"reference_solution": secret},
            "hidden_cases": [secret], "samples": [{"input": "1", "output": "2"}],
        }
        item.result = {"question": q}
        item.status = "review"
        for n, note in enumerate(("更换场景，保留程序和答案。", "只补充解析。", "提高难度。"), 1):
            action = Action.model_validate({
                "request_id": uid(), "action": "revise", "slots": [{"id": item.key, "version": item.version}], "note": note,
            })
            service._queue(item, action, sources, item.evidence["rules"])
            slots, pages, _, requirements = sources.prepare([item])
            task = generation._task(slots[0], set(slots[0]["evidence"]))
            messages = generation._messages([task], {p["page_no"]: p["text"] for p in pages}, requirements, [])
            assert secret not in str(messages)
            assert task["original"]["prompt"] == f"{item.key} · {n-1}"
            if n == 3:
                assert "更换场景" in task["note"] and "只补充解析" in task["note"]
                assert task["difficulty"] == "难"
            service.suggest(item, {"question": {**q, "prompt": f"{item.key} · {n}"}})
            item.status = "review"
        assert item.result["previous"]["prompt"] == f"{item.key} · 2"
        service.restore(item)
        assert item.result == {"question": q}


def test_replace_is_an_explicit_preview_and_starts_a_new_conversation(kit):
    job = kit.run(kit.request("/jobs", kit.plan(2), 202)["id"])
    original = job["slots"][0]
    kit.act(job, "replace", ["1", "2"], 422)
    kit.act(job, "replace", ["1"], 422, note="a" * 501)
    kit.act(job, "revise", ["1"], note="原有建议。")
    first = kit.run(job["id"])
    pending = kit.act(first, "replace", ["1"], note="新题补充。")
    assert pending["slots"][0]["replacement"] and pending["slots"][0]["revising"]
    replacement = kit.run(job["id"])
    task = kit.seen[-1][0][0]
    assert task["replace"] and task["note"] == "新题补充。" and "question" not in task
    assert original["question"]["prompt"] not in kit.seen[-1][-1]
    assert "原有建议" not in json.dumps(task, ensure_ascii=False)
    row = replacement["slots"][0]
    assert row["has_held_draft"] and row["replacement"] and row["question"] == original["question"]
    assert row["suggestion"] and row["angle"] != original["angle"] and row["note"] == "新题补充。"
    assert row["point_id"] == original["point_id"] and row["suggestion_checks"]["verification"]
    kit.act(replacement, "approve", ["1"], 409)
    restored = kit.act(replacement, "discard", ["1"])
    assert restored["slots"][0]["suggestion"] == first["slots"][0]["suggestion"]
    assert restored["slots"][0]["revision_history"] == first["slots"][0]["revision_history"]
    kit.act(restored, "replace", ["1"], note="新题补充。")
    success = kit.run(job["id"])
    kept = kit.act(success, "accept", ["1"])
    assert kept["slots"][0]["question"] == success["slots"][0]["suggestion"]
    assert not kept["slots"][0]["replacement"] and not kept["slots"][0]["has_held_draft"]
    kit.act(kept, "revise", ["1"], note="从这题开始改。")
    another = kit.run(job["id"])
    assert another["slots"][0]["revision_round"] == 1
    assert "原有建议" not in kit.seen[-1][0][0]["note"] and "新题补充" in kit.seen[-1][0][0]["note"]


def test_revise_preserving_answer_retries_only_the_changed_question(kit, db, monkeypatch):
    from app.authoring.intent import preserve_answer

    for note in ("保留本题的正确答案", "不要改变原答案", "请保持正确答案不变", "换个场景，答案不变",
                 "保留题目中的代码、选项和正确答案，解析补充一个易错点"):
        assert preserve_answer(note)
    for note in ("保留考点", "不要保留答案", "不需要保持原答案", "保留答案格式", "可否保留答案？", "更改正确答案"):
        assert not preserve_answer(note)

    job = kit.request("/jobs", kit.plan(2), 202)
    initial = kit.run(job["id"])
    kit.act(initial, "revise", ["1"], note="保留本题的正确答案，改写题干。")

    def changed(slots, **kw):
        assert len(slots) == 1 and slots[0]["keep_answer"] and "answer" not in slots[0]["question"]
        response = kit.fake(slots, **kw)
        response["1"]["question"]["answer"] = "3"
        return response

    monkeypatch.setattr(generation, "generate_batch", changed)
    intermediate = kit.run(job["id"])
    assert intermediate["slots"][0]["status"] == "queued"
    assert intermediate["slots"][1] == initial["slots"][1]
    _ready(db)
    monkeypatch.setattr(generation, "generate_batch", kit.fake)
    final = kit.run(job["id"])
    assert "改变了原答案" in kit.seen[-1][0][0]["note"]
    assert final["slots"][0]["suggestion"]["answer"] == final["slots"][0]["question"]["answer"] == "2"


def test_named_analogy_must_appear_in_stem_and_only_missed_slot_retries(kit, db, monkeypatch):
    from app.authoring.intent import requested_examples

    assert requested_examples({"note": "主要考察这个 这道题应该可以用垃圾桶来做比喻"}) == ["垃圾桶"]
    assert requested_examples({"note": "不要用书架做比喻"}) == []
    assert requested_examples({"note": "以取号机为例"}) == ["取号机"]
    assert requested_examples({"note": "用一个垃圾桶来做比喻"}) == ["垃圾桶"]
    assert requested_examples({"note": "请用校园签到的场景出题"}) == ["校园签到"]
    assert requested_examples({"revision_note": "依据[引用1]，用图书馆的场景来改写题目，保留正确答案，解析补一句易错点。"}) == ["图书馆"]
    assert requested_examples({"note": "可以用图书馆的场景，或者用机房的场景"}) == []
    for style in ("用不同的场景", "用一个简单的例子", "使用生活化的场景", "用一个日常生活场景", "用代码展示这个案例",
                  "换成贴近学生生活的场景，保留原答案。"):
        assert requested_examples({"note": style}) == []
    assert requested_examples({"note": "在解析里用课桌打比喻"}) == []
    assert requested_examples({"note": "题干必须包含“图书馆”"}) == ["图书馆"]
    plan = kit.plan(2)
    plan["slots"][1].update(note="请用书架做比喻")
    job = kit.request("/jobs", plan, 202)
    first = kit.run(job["id"])
    assert [s["status"] for s in first["slots"]] == ["review", "queued"]

    def again(slots, **kw):
        response = kit.fake(slots, **kw)
        assert [s["id"] for s in slots] == ["2"] and "未采用本题指定的「书架」" in slots[0]["note"]
        assert slots[0]["example_terms"] == ["书架"]
        response["2"]["question"]["prompt"] = "书架有几个空位？"
        return response

    _ready(db)
    monkeypatch.setattr(generation, "generate_batch", again)
    assert kit.run(job["id"])["review"] == 2
