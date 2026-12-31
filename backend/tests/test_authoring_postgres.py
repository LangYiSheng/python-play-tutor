"""Real contention with independent connections. No model or judge requests."""

from __future__ import annotations

import os
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.authoring import service, worker
from app.authoring.contracts import Action, CreateJob, Plan
from app.authoring.dispatch import claim
from app.authoring.limits import AllocationObserver, Defer, Limits, LostLease, Observer
from app.authoring.models import AuthoringCall, AuthoringItem, AuthoringJob
from app.course_content.question_contracts import QuestionInput
from app.course_studio import adapter
from app.db import Base
from app.models import Chapter, CourseInstance, KnowledgePoint, Question, QuestionSecret, User, uid
from conftest import make_material


@pytest.fixture
def postgres(monkeypatch):
    if not os.getenv("REBORN_TEST_DATABASE_URL"):
        pytest.skip("Requires an isolated Reborn PostgreSQL test database")
    url = make_url(os.environ["REBORN_TEST_DATABASE_URL"])
    assert url.get_backend_name() == "postgresql" and "reborn" in url.database.lower()
    schema = "reborn_authoring_test_" + uuid4().hex
    admin = create_engine(url)
    with admin.begin() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(url, connect_args={"options": f"-csearch_path={schema} -cstatement_timeout=15000"}, pool_size=12)
    try:
        Base.metadata.create_all(engine)
        monkeypatch.setattr(adapter, "authoring_unavailable_reason", lambda db: None)
        yield sessionmaker(engine, expire_on_commit=False)
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def _race(n, fn):
    start = Barrier(n, timeout=12)

    def run(i):
        start.wait()
        return fn(i)

    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(run, range(n)))


def _teacher(db, index):
    teacher = User(student_id=f"998100{index}", name="测试教师", role="teacher", password_hash="unused")
    db.add(teacher)
    db.flush()
    course = CourseInstance(name="测试", teacher_id=teacher.id, package_id="qa", package_version="1")
    db.add(course)
    db.flush()
    scope = dict(owner_id=teacher.id, course_instance_id=course.id)
    chapter = Chapter(**scope, stable_id="ch", title="循环", order_index=1)
    db.add(chapter)
    db.flush()
    mat = make_material(
        db,
        **scope,
        stable_id="m",
        title="循环.pdf",
        kind="pdf",
        chapter_ids=[chapter.id],
        content={"pages": [{"page_no": 1, "text": "for 循环与范围"}]},
    )
    point = KnowledgePoint(
        **scope,
        stable_id="k",
        chapter_id=chapter.id,
        title="for 循环",
        content={"course_studio": {"sources": [{"material_stable_id": "m", "pages": [1]}]}},
    )
    db.add(point)
    db.commit()
    plan = CreateJob.model_validate(
        dict(
            request_id=uid(),
            title="并发测试",
            origin="bank",
            source="all_new",
            difficulty="medium",
            requirements="",
            slots=[dict(id=str(i), chapter_id=chapter.id, point_id=point.id, kind="single_choice") for i in range(48)],
        )
    )
    return teacher.id, course.id, mat.id, plan


def test_burst_admits_eight_generation_and_two_interactive_calls(postgres):
    factory = postgres
    limits = Limits()
    with factory() as db:
        teacher, course, _, plan = _teacher(db, 1)
        user = db.get(User, teacher)
        service.create(db, user, course, plan)
        rewrite = plan.model_copy(update={"request_id": uid(), "slots": plan.slots[:1]})
        job = service.create(db, user, course, rewrite)
        service.items_for(db, job["id"])[0].operation = "revise"
        db.commit()
        revision = db.get(CourseInstance, course).revision
        planning = [AllocationObserver(db, teacher, course, revision, 120) for _ in range(3)]
        for observer in planning:
            observer.limits = limits
    claims = [w for w in _race(12, lambda i: claim(factory, limits)) if w]
    assert Counter(w.lane for w in claims) == {"generate": 8, "revise": 1}
    guards = [Observer(factory, w, limits, 180) for w in claims]
    _race(9, lambda i: guards[i].before("local", 300, 50))

    def competing_plans(i):
        try:
            planning[i].before("local", 300, 50)
        except Defer:
            return False
        return True

    assert sum(_race(3, competing_plans)) == 1
    with factory() as db:
        assert Counter(db.scalars(select(AuthoringCall.lane))) == {"generate": 8, "revise": 1, "plan": 1}
    for observer in [*guards, *planning]:
        if observer.sent:
            observer.after(200, {}, 0.1, None)


def test_incremental_generation_shares_one_job_without_blocking_review(postgres):
    with postgres() as db:
        teacher, course, material, original = _teacher(db, 0)
        data = original.model_copy(update={"generate_ids": [], "slots": original.slots[:41]})
        job = service.create(db, db.get(User, teacher), course, data)
    plan = Plan(slots=data.slots, requirements=data.requirements, difficulty=data.difficulty)

    def act(action, key, version, **extra):
        body = Action.model_validate(dict(action=action, slots=[dict(id=key, version=version)], request_id=uid(), **extra))
        with postgres() as db:
            return service.act(db, db.get(User, teacher), course, job["id"], body)

    def start(key):
        return act("generate", key, 1, plan=plan, expected_plan_revision=job["plan_revision"])

    # All requests reference the same saved plan. Each operation carries only
    # its own slot version, independent of the other workers' progress.
    submitted = _race(3, lambda i: start(("0", "8", "9")[i]))
    assert all(j["plan_revision"] == job["plan_revision"] for j in submitted)
    claims = _race(3, lambda _: claim(postgres, Limits()))
    assert {work.keys for work in claims} == {("0",), ("8",), ("9",)}
    work = {w.keys[0]: w for w in claims}
    candidate = QuestionInput(
        id=uid(), kind="single_choice", prompt="range(2, 6, 2) 会产生几个值？", title="范围判断",
        options=["1", "2", "3", "4"], answer="2", chapter_ids=[plan.slots[0].chapter_id],
        knowledge_point_ids=[plan.slots[0].point_id], source={"page_number": 1},
    ).model_dump()
    worker._settle(postgres, work["0"], {"0": {"question": candidate, "verification": "manual"}}, {1: (material, 1)})
    with postgres() as db:
        versions = {it.key: it.version for it in service.items_for(db, job["id"])}

    def review_first():
        checked = act("check", "0", versions["0"])
        act("approve", "0", checked["slots"][0]["version"])

    _race(3, lambda i: (review_first, lambda: act("cancel", "8", versions["8"]), lambda: start("10"))[i]())
    worker._settle(postgres, work["8"], error="late")
    with postgres() as db:
        rows = service.items_for(db, job["id"])
        assert [rows[i].status for i in (0, 8, 9, 10)] == ["approved", "cancelled", "running", "queued"]
        assert rows[9].lease == work["9"].lease
        assert sum(row.status == "pending" for row in rows) == 37
        assert db.scalar(select(func.count()).select_from(Question)) == 1


def test_idempotency_fair_claims_cancellation_and_review(postgres):
    factory = postgres
    with factory() as db:
        users = [_teacher(db, i) for i in range(3)]

    def submit(i):
        teacher, course, _, plan = users[i % 3]
        with factory() as db:
            return service.create(db, db.get(User, teacher), course, plan)["id"]

    jobs = _race(12, submit)
    assert sorted(Counter(jobs).values()) == [4, 4, 4]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AuthoringJob)) == 3
        assert db.scalar(select(func.count()).select_from(AuthoringItem)) == 144
    limits = Limits(parallel=4, generate=4, interactive_reserve=0)
    claims = [w for w in _race(12, lambda i: claim(factory, limits)) if w]
    assert len(claims) == 4 and len({w.lease for w in claims}) == 4
    assert sorted(Counter(w.teacher_id for w in claims).values()) == [1, 1, 2]
    assert len({(w.job_id, k) for w in claims for k in w.keys}) == 16
    observers = [Observer(factory, w, limits, 180) for w in claims]
    _race(4, lambda i: observers[i].before("local", 300, 50))
    # A cancelled request still occupies a real HTTP permit until it returns.
    stopped = claims[0]
    with factory() as db:
        teacher = db.get(User, stopped.teacher_id)
        service.act(db, teacher, stopped.course_id, stopped.job_id, Action(action="stop", request_id=uid(), slots=[]))
        observer = AllocationObserver(db, teacher.id, stopped.course_id, db.get(CourseInstance, stopped.course_id).revision, 120)
        observer.limits = limits
    with pytest.raises(Defer):
        observer.before("local", 300, 50)
    with pytest.raises(LostLease):
        observers[0].check()
    for obs in observers:
        obs.after(200, {"prompt_tokens": 20, "completion_tokens": 10}, 0.1, None)
    observer.before("local", 300, 50)
    observer.after(200, {}, 0.1, None)
    worker._settle(factory, stopped, error="late")
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(AuthoringCall)) == 5
        assert all(it.status == "cancelled" for it in service.items_for(db, stopped.job_id))
        assert observer.work.job_id not in {j["id"] for j in service.list_jobs(db, db.get(User, stopped.teacher_id), stopped.course_id)["jobs"]}
    target = next(w for w in claims if w.job_id != stopped.job_id)
    teacher, course, material, plan = next(u for u in users if u[0] == target.teacher_id)
    key = target.keys[0]
    question = QuestionInput(
        id=uid(),
        kind="single_choice",
        prompt="执行循环体多少次？",
        title="次数",
        options=["1", "2", "3", "4"],
        answer="2",
        chapter_ids=[plan.slots[0].chapter_id],
        knowledge_point_ids=[plan.slots[0].point_id],
        source={"page_number": 1},
    ).model_dump()
    worker._settle(factory, target, {key: {"question": question, "verification": "manual"}}, {1: (material, 1)})
    with factory() as db:
        item = db.scalar(select(AuthoringItem).where(AuthoringItem.job_id == target.job_id, AuthoringItem.key == key))
        assert item.status == "review"
        approval = Action.model_validate(dict(action="approve", request_id=uid(), slots=[dict(id=key, version=item.version)]))

    def approve(i):
        with factory() as db:
            return service.act(db, db.get(User, teacher), course, target.job_id, approval)["approved"]

    assert _race(8, approve) == [1] * 8
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Question)) == 1
        assert db.scalar(select(func.count()).select_from(QuestionSecret)) == 1
        with pytest.raises(HTTPException) as exc:
            service.act(db, db.get(User, teacher), course, target.job_id, approval.model_copy(update={"request_id": uid()}))
        assert exc.value.status_code == 409
