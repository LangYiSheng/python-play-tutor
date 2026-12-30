"""Course Studio dispatch must be exclusive even without row-level locks."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.course_studio import jobs
from app.course_studio.models import CourseStudioJob


def test_two_sqlite_workers_cannot_start_one_studio_job_twice(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'studio-claims.sqlite'}")
    CourseStudioJob.__table__.create(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    with sessions.begin() as db:
        pending = CourseStudioJob(course_instance_id=1, kind="test_export", scope_key="video_export:m:1")
        db.add(pending)

    calls = []
    barrier = Barrier(2, timeout=10)

    def handle(db, job):
        assert job.status == "running" and job.started_at is not None
        calls.append(job.id)
        return {"page_count": 2}

    monkeypatch.setitem(jobs._HANDLERS, "test_export", handle)

    def run(_):
        with sessions() as db:
            # Force both workers to observe the same queued row before either writes it.
            event.listen(db, "loaded_as_persistent", lambda *_: barrier.wait(), once=True)
            return jobs.run_next(db)

    try:
        with ThreadPoolExecutor(max_workers=2) as workers:
            assert sorted(workers.map(run, range(2))) == [False, True]
        assert calls == [pending.id]
        with sessions() as db:
            row = db.get(CourseStudioJob, pending.id)
            assert row.status == "done" and row.result == {"page_count": 2}
    finally:
        engine.dispose()
