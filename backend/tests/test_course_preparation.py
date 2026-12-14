"""Teacher preparation summaries share the same six checks across all three views."""

from datetime import timedelta

from sqlalchemy import event

from app.auth import issue
from app.course_studio.models import CourseStudioJob, MaterialVideoExport
from app.material_blocks.models import MaterialInsertedPage
from app.models import (
    Activity, Chapter, ChapterRelease, Classroom, KnowledgePoint, Material, MaterialChapter, Membership,
    Question, QuestionSecret, User, now,
)
from app.narration import repository
from app.narration.models import PageContent, PageNarration


def _add_chapter(db, cid, index):
    chapter = Chapter(course_instance_id=cid, order_index=index, title=f"第{index}章", content={"boss_star_threshold": 4})
    room = Classroom(course_id=cid, name=f"第{index}班", join_code=f"prep{index}")
    mat = Material(
        title=f"课件{index}", course_instance_id=cid, kind="pdf", status="ready", storage_key=f"private-{index}.pdf",
        content={"pages": [{"page_no": 1, "text": "课件正文"}, {"page_no": 2, "text": "第二页"}]},
    )
    db.add_all([chapter, room, mat])
    db.flush()
    db.add(ChapterRelease(classroom_id=room.id, chapter_id=chapter.id, status="published"))
    db.add(KnowledgePoint(course_instance_id=cid, chapter_id=chapter.id, title="知识点"))
    db.add(MaterialChapter(chapter_id=chapter.id, material_id=mat.id, task_role="required"))
    for kind in ("practice", "assessment"):
        db.add(Activity(course_instance_id=cid, chapter_id=chapter.id, id=f"act-{index}-{kind}", title=kind, kind=kind,
                        content={"published": True, "required": False}))
    for page in (1, 2):
        digest = PageContent(material_id=mat.id, page_no=page, title="标题", text="已校准", tags=["测试"])
        db.add(digest)
        db.add(PageNarration(
            material_id=mat.id, page_no=page, text="口播正文", status="accepted",
            page_hash=repository.narration_page_hash(mat, page, None, digest),
            audio_key="private-audio", audio_text_hash=repository.text_hash("口播正文"),
        ))
    qid = f"inline-{index}"
    db.add(Question(id=qid, course_instance_id=cid, title="选择题", kind="boolean", prompt="题干", status="ready"))
    db.flush()
    db.add(QuestionSecret(question_id=qid, answer="私有答案"))
    db.add(MaterialInsertedPage(course_instance_id=cid, material_id=mat.id, after_page_no=1, config={"question_ids": [qid]}))
    db.add(MaterialVideoExport(course_instance_id=cid, material_id=mat.id, storage_key="private-video", chapters_meta=[{"text": "视频全文"}]))
    db.commit()
    return chapter, room, mat


def test_all_views_share_checks_but_do_not_return_private_content(client, db, teacher, student, admin_account):
    headers = teacher["headers"]
    cid = client.post("/api/teacher/courses", headers=headers, json={"name": "统一备课"}).json()["id"]
    root = f"/api/teacher/courses/{cid}"
    url = root + "/preparation-summary"
    empty = client.get(url, headers=headers).json()
    assert empty["chapters"] == [] and empty["releases_by_classroom"] == {}
    chapter, room, mat = _add_chapter(db, cid, 1)
    other = User(student_id="0198880700", role="teacher", name="其他教师", password_hash="unused")
    scheduled = Classroom(course_id=cid, name="定时班", join_code="scheduled")
    no_release = Classroom(course_id=cid, name="新班", join_code="empty")
    archived = Classroom(course_id=cid, name="归档班", join_code="old", status="archived")
    second = Chapter(course_instance_id=cid, order_index=2, title="共享课件")
    db.add_all([other, scheduled, no_release, archived, second])
    db.flush()
    access = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    db.add(Chapter(course_instance_id=cid, order_index=3, title="其他教师私有", owner_id=other.id))
    db.add(MaterialChapter(chapter_id=second.id, material_id=mat.id, task_role="optional",
                           rule={"scope": "range", "start_page": 2, "end_page": 2}))
    db.add(Activity(course_instance_id=cid, chapter_id=second.id, id="draft-assess", kind="assessment", title="草稿", content={"published": False}))
    for rid in (room.id, scheduled.id):
        db.add(Membership(user_id=student["id"], classroom_id=rid))
    for ch in (chapter, second):
        db.add(ChapterRelease(classroom_id=scheduled.id, chapter_id=ch.id, opens_at=now() + timedelta(days=1)))
    db.add(ChapterRelease(classroom_id=room.id, chapter_id=second.id, status="paused"))
    for idx, flags in enumerate(({}, {}, {}, {"retried": True}, {"queue_dismissed": True})):
        db.add(CourseStudioJob(
            id=f"job-{idx}", course_instance_id=cid, kind="exercises_generate", scope_key=f"chapter:{chapter.id}:exercises",
            status="failed", progress={**flags, "message": "出题失败"}, payload={"private": "内部请求"},
        ))
    db.commit()
    for view in ("overview", "chapters", "teaching"):
        assert client.get(url, headers=student["headers"], params={"view": view}).status_code == 403
        assert client.get(url, headers=access, params={"view": view}).status_code == 403
    assert client.get(url, headers=admin_account["headers"]).status_code == 200
    assert client.get(url, headers=headers, params={"view": "unsupported"}).status_code == 422
    db.expire_all()
    overview, studio, teaching = [
        client.get(url, headers=headers, params={"view": view}).json()
        for view in ("overview", "chapters", "teaching")
    ]
    for data in (overview, studio, teaching):
        assert all(secret not in str(data) for secret in ("私有答案", "内部请求", "其他教师私有", "课件正文", "口播正文", "视频全文", "private-"))
        assert data["chapters"] == overview["chapters"]
        assert data["releases_by_classroom"] == overview["releases_by_classroom"]
    first, last = overview["chapters"]
    assert first["percent"] == 100 and first["done_count"] == 6 and first["todo_count"] == 0
    assert first["required_material_count"] == first["optional_practice_count"] == first["assessment_count"] == 1
    assert first["boss_star_threshold"] == 4 and first["knowledge_point_count"] == 1
    assert last["percent"] == 67 and last["optional_material_count"] == 1
    assert [todo["label"] for todo in last["todo_items"]] == ["缺练习", "测验未发布"]
    assert overview["onboarding"] == client.get(root + "/onboarding", headers=headers).json()
    assert overview["onboarding"]["student_count"] == 1
    assert overview["onboarding"]["open_chapter_count"] == overview["onboarding"]["scheduled_chapter_count"] == 1
    assert overview["failed_job_count"] == 3 and len(overview["failed_jobs"]) == 2
    assert overview["draft_activity_count"] == 1
    assert overview["review_summary"] == client.get(root + "/content-review/summary", headers=headers).json()
    assert str(archived.id) not in overview["releases_by_classroom"]
    assert overview["releases_by_classroom"][str(no_release.id)] == []
    assert overview["releases_by_classroom"][str(room.id)][1]["status"] == "paused"
    assert "videos" not in overview and "onboarding" not in studio and "material_tasks_by_chapter" not in teaching
    assert studio["videos"][0]["export"]["stale"] and studio["videos"][0]["export"]["chapters"] == []
    for ch, count in ((chapter, 1), (second, 0)):
        tasks = studio["material_tasks_by_chapter"][str(ch.id)]
        assert tasks == client.get(f"{root}/chapters/{ch.id}/material-tasks", headers=headers).json()["items"]
        assert tasks[0]["inline_question_count"] == count


def test_preparation_todos_include_each_missing_deck_and_check_audio_freshness(client, db, teacher):
    headers = teacher["headers"]
    cid = client.post("/api/teacher/courses", headers=headers, json={"name": "备课待办"}).json()["id"]
    url = f"/api/teacher/courses/{cid}/preparation-summary"
    ch, _, deck = _add_chapter(db, cid, 1)
    _, _, second = _add_chapter(db, cid, 2)
    db.add(MaterialChapter(chapter_id=ch.id, material_id=second.id, task_role="optional"))
    db.add(Chapter(course_instance_id=cid, order_index=3, title="空章"))
    deck.content = {**deck.content, "sha256": "changed"}
    second.content = {"pages": [{"page_no": 3, "text": "无讲稿"}]}
    db.commit()
    data = client.get(url, headers=headers).json()
    first, _, empty = data["chapters"]
    assert first["percent"] == 67 and first["todo_count"] == 3
    assert [todo["label"] for todo in first["todo_items"]] == ["配音未完", "未梳理讲稿", "配音未完"]
    assert empty["percent"] == 0 and empty["todo_count"] == 6
    assert sum(todo["requires_deck"] for todo in empty["todo_items"]) == 3
    assert data["onboarding"]["narration_accepted_pages"] == data["onboarding"]["audio_ready_pages"] == 0


def test_preparation_queries_do_not_scale_with_classroom_chapter_or_deck_count(client, db, teacher):
    headers = teacher["headers"]
    cid = client.post("/api/teacher/courses", headers=headers, json={"name": "批量备课"}).json()["id"]
    url = f"/api/teacher/courses/{cid}/preparation-summary"

    def counts():
        result = {}
        for view in ("overview", "chapters", "teaching"):
            db.expire_all()
            statements = []

            def capture(_conn, _cursor, statement, *_, collected=statements):
                collected.append(statement)

            event.listen(db.bind, "before_cursor_execute", capture)
            try:
                response = client.get(url, headers=headers, params={"view": view})
                assert response.status_code == 200, response.text
            finally:
                event.remove(db.bind, "before_cursor_execute", capture)
            assert all("chapters_meta" not in sql and "map_compiled" not in sql for sql in statements)
            assert len(statements) <= 18
            result[view] = len(statements)
        return result

    _add_chapter(db, cid, 1)
    small = counts()
    for index in range(2, 12):
        _add_chapter(db, cid, index)
    assert counts() == small


def test_material_catalog_batches_chapter_links_and_keeps_private_content_out(client, db, teacher, admin_account):
    headers = teacher["headers"]
    cid = client.post("/api/teacher/courses", headers=headers, json={"name": "课件目录"}).json()["id"]
    url = f"/api/teacher/courses/{cid}/materials"
    ch, _, mat = _add_chapter(db, cid, 1)
    private = Chapter(course_instance_id=cid, order_index=2, title="私有章", owner_id=admin_account["id"])
    removed = Chapter(course_instance_id=cid, order_index=3, title="已移除", deleted_at=now())
    db.add_all([private, removed])
    db.flush()
    db.add_all([MaterialChapter(material_id=mat.id, chapter_id=chapter.id) for chapter in (private, removed)])
    db.add(Material(course_instance_id=cid, title="私有", kind="text", owner_id=admin_account["id"]))
    db.add(Material(course_instance_id=cid, title="已删除", kind="text", deleted_at=now()))
    db.commit()

    def catalog():
        db.expire_all()
        sql = []

        def capture(_conn, _cursor, statement, *_):
            sql.append(statement)

        event.listen(db.bind, "before_cursor_execute", capture)
        try:
            result = client.get(url, headers=headers)
            assert result.status_code == 200, result.text
        finally:
            event.remove(db.bind, "before_cursor_execute", capture)
        assert all("materials.storage_key" not in stmt for stmt in sql)
        return result.json(), len(sql)

    first, count = catalog()
    assert first == [{"id": mat.id, "chapter_ids": [ch.id], "kind": "pdf", "title": mat.title,
                      "status": "ready", "error": None, "owner_id": None, "pages": 2}]
    assert client.get(url, headers=admin_account["headers"]).json()[0]["chapter_ids"] == [ch.id, private.id]
    db.add_all([Material(course_instance_id=cid, title=f"文字{i}", kind="text", content={"text": "未公开正文"}) for i in range(20)])
    db.commit()
    items, expanded_count = catalog()
    assert len(items) == 21 and count == expanded_count
    assert all(item["pages"] == 0 and item["chapter_ids"] == [] for item in items[1:])
    page = client.get(url, headers=headers, params={"page": 1, "kind": "unassigned", "size": 4}).json()
    assert page["total"] == 20 and len(page["items"]) == 4
    assert all("pages" not in item and item["chapter_ids"] == [] for item in page["items"])
