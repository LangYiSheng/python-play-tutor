"""Real course locks make repeated confirmations atomic on PostgreSQL."""
from course_fixtures import empty_course
import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from app.auth import issue
from app.db import Base, get_db
from app.main import create_app
from app.models import (
    Activity, Chapter, Classroom, CourseInstance, KnowledgePoint, Question,
    QuestionChapter, QuestionKnowledgePoint, User,
)
from app.deletion_models import ContentDeletionPreview


@pytest.mark.skipif(not os.getenv('REBORN_TEST_DATABASE_URL'), reason='Requires explicit isolated PostgreSQL')
@pytest.mark.parametrize("target", ["chapter", "activity", "bank"])
def test_postgres_simultaneous_confirmation_is_idempotent(target):
    url = make_url(os.environ['REBORN_TEST_DATABASE_URL'])
    assert url.get_backend_name() == 'postgresql' and 'reborn' in url.database.lower()
    admin = create_engine(url)
    schema = 'reborn_test_' + uuid4().hex
    with admin.begin() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(url, connect_args={'options': f'-csearch_path={schema}'})
    factory = sessionmaker(engine, expire_on_commit=False)
    application = create_app()
    def connection():
        with factory() as db:
            yield db
    application.dependency_overrides[get_db] = connection
    try:
        Base.metadata.create_all(engine)
        with factory() as db:
            teacher = User(student_id='991415001',name='删除并发测试',role='teacher',password_hash='unused')
            db.add(teacher)
            db.flush()
            classroom = Classroom(name='隔离测试',course=empty_course(teacher.id),join_code=uuid4().hex[:20])
            db.add(classroom)
            db.flush()
            instance = classroom.course
            instance.package_id = 'isolated'
            instance.name = '隔离课'
            instance.package_version = '1'
            db.add(instance)
            db.flush()
            chapter = Chapter(course_instance_id=instance.id,stable_id='chapter',title='并发章节',order_index=1,owner_id=teacher.id)
            db.add(chapter)
            db.flush()
            body = {"targets": [{"kind": "chapter", "id": str(chapter.id)}]}
            if target == "activity":
                fields = dict(course_instance_id=instance.id, owner_id=teacher.id)
                point = KnowledgePoint(**fields, chapter_id=chapter.id, stable_id="point", title="顺序结构")
                db.add_all([point, Question(**fields, id="q1", stable_id="q1", title="判断", kind="boolean",
                                            prompt="判断", status="ready")])
                db.flush()
                db.add_all([
                    QuestionChapter(question_id="q1", chapter_id=chapter.id),
                    QuestionKnowledgePoint(question_id="q1", knowledge_point_id=point.id),
                    Activity(**fields, id="draw", stable_id="draw", chapter_id=chapter.id, title="练习", kind="practice",
                             content={"practice_rules": {"goals": [{"knowledge_point_id": point.id, "total": 1}]}}),
                ])
                body = {"targets": [{"kind": "activity", "id": "draw"}], "include_related_questions": True}
            elif target == "bank":
                ids = [f"bank-{i}" for i in range(1001)]
                db.add_all(Question(course_instance_id=instance.id, owner_id=teacher.id, id=qid, stable_id=qid,
                                    title=qid, prompt="判断", kind="boolean", status="ready") for qid in ids)
                db.flush()
                db.add_all(QuestionChapter(question_id=qid, chapter_id=chapter.id) for qid in ids)
                body = {"targets": [{"kind": "question", "id": qid} for qid in ids[:1000]]}
            db.commit()
            instance_id, chapter_id, revision = instance.id, chapter.id, instance.revision
            headers = {'Authorization':'Bearer '+issue(db, teacher)['access_token']}
        client = TestClient(application)
        plan = client.post(f'/api/teacher/courses/{instance_id}/content-deletions/preview',headers=headers,json=body)
        assert plan.status_code == 200, plan.text
        plan = plan.json()
        assert not plan['blockers'], plan
        # Do not start application background workers against the non-test schema.
        def confirm_once(_):
            caller = TestClient(application)
            try:
                return caller.post(f"/api/teacher/courses/{instance_id}/content-deletions/{plan['id']}/confirm",headers=headers,
                                   json={'confirmation':plan['confirmation'],'confirmed':True})
            finally:
                caller.close()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(confirm_once, range(2)))
        assert [r.status_code for r in results] == [200,200], [r.text for r in results]
        assert results[0].json() == results[1].json()
        with factory() as db:
            assert db.get(CourseInstance,instance_id).revision == revision+1
            if target == "activity":
                assert results[0].json()["removed"] == 2
                assert db.get(Chapter, chapter_id) is not None
                assert db.get(Activity, "draw") is None
                assert db.get(Question, "q1") is None
            elif target == "bank":
                assert results[0].json()["removed"] == 1000
                assert list(db.scalars(select(Question.id))) == ["bank-1000"]
            else:
                assert db.scalar(select(Chapter).where(Chapter.id == chapter_id)) is None
            assert db.get(ContentDeletionPreview,plan['id']).result == results[0].json()
        client.close()
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()
