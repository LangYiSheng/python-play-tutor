"""Course instance constraints, PostgreSQL schema check, and course lock fencing."""
from concurrent.futures import ThreadPoolExecutor
import os
from time import monotonic, sleep
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.course_scope import instance_id, lock_course_content
from app.models import ChapterRelease, Classroom, Material, Membership, User
from course_fixtures import empty_course
from migration_helpers import migrate


def classes(db):
    teacher = User(student_id="885001", name="Teacher", role="teacher", password_hash="test-only")
    student = User(student_id="885002", name="Student", role="student", password_hash="test-only")
    db.add_all([teacher, student])
    db.flush()
    first = Classroom(name="Alpha", course=empty_course(teacher.id), join_code="clone-alpha")
    second = Classroom(name="Beta", course=empty_course(teacher.id), join_code="clone-beta")
    db.add_all([first, second])
    db.flush()
    for classroom in (first, second):
        db.add(Membership(user_id=student.id, classroom_id=classroom.id))
        db.add(ChapterRelease(classroom_id=classroom.id, chapter_id=179, status="published"))
    db.commit()
    return teacher, student, first, second


def test_course_instance_and_stable_id_uniqueness(db):
    _, _, alpha, _ = classes(db)
    db.add(Material(title="first", course_instance_id=alpha.course_id, stable_id="186"))
    db.commit()
    with pytest.raises(IntegrityError), db.begin_nested():
        alpha.course_id = None
        db.flush()
    with pytest.raises(IntegrityError), db.begin_nested():
        db.add(Material(title="duplicate", course_instance_id=alpha.course_id, stable_id="186"))
        db.flush()


@pytest.fixture
def pg_course_engine():
    configured = os.getenv("REBORN_TEST_DATABASE_URL")
    if not configured:
        pytest.skip("Requires an explicitly configured isolated Reborn PostgreSQL connection")
    url = make_url(configured)
    assert url.get_backend_name() == "postgresql" and "reborn" in url.database.lower()
    schema = "reborn_clone_" + uuid4().hex
    admin = create_engine(url)
    with admin.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    scoped = url.update_query_dict({"options": f"-csearch_path={schema}"})
    engine = create_engine(scoped)
    try:
        migrate(scoped.render_as_string(hide_password=False), "upgrade", "head")
        from fixture_seed import seed

        with Session(engine) as session:
            seed(session)
        yield engine
    finally:
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def test_postgres_fresh_head_matches_models(pg_course_engine):
    url = pg_course_engine.url.render_as_string(hide_password=False)
    migrate(url, "upgrade", "head")
    migrate(url, "check")


def test_postgres_active_course_read_fences_exclusive_content_lock(pg_course_engine):
    with Session(pg_course_engine, expire_on_commit=False) as db:
        _, _, alpha, _ = classes(db)
        class_id, course_id = alpha.id, alpha.course_id

    def activate():
        with Session(pg_course_engine) as db:
            lock_course_content(db, course_id, exclusive=True)
            db.commit()
            return course_id

    with Session(pg_course_engine) as reader, ThreadPoolExecutor(max_workers=1) as pool:
        assert instance_id(reader, class_id) == course_id
        future = pool.submit(activate)
        waiting = False
        deadline = monotonic() + 10
        try:
            while monotonic() < deadline:
                with pg_course_engine.connect() as inspector:
                    waiting = bool(
                        inspector.scalar(
                            text(
                                "SELECT count(*) FROM pg_locks WHERE locktype='advisory' "
                                "AND classid=41729 AND objid=:id AND NOT granted"
                            ),
                            {"id": course_id},
                        )
                    )
                if waiting:
                    break
                sleep(0.02)
            assert waiting and not future.done()
        finally:
            reader.rollback()
        assert future.result(timeout=30) == course_id
    with Session(pg_course_engine) as db:
        assert instance_id(db, class_id) == course_id
