"""Classroom/chapter student progress reset and modern dev stage-control tests."""

# ruff: noqa: F811

from sqlalchemy import select

from app.models import (
    Activity,
    ChapterProgressState,
    Chapter,
    ChapterRelease,
    Membership,
    PlayerPosition,
    Submission,
)
from test_dev_tools import dev_client  # noqa: F401
from conftest import make_student_account


def test_teacher_reset_student_progress_by_chapters_and_all(client, db, classroom, teacher, student):
    cid = classroom["id"]
    course_id = classroom["course_id"]
    headers = teacher["headers"]
    second = make_student_account(db, "20260088", "同学二")
    db.add(Membership(user_id=second["id"], classroom_id=cid))

    chapters = list(
        db.scalars(
            select(Chapter)
            .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    assert len(chapters) >= 2
    ch1, ch2 = chapters[0], chapters[1]
    for ch in (ch1, ch2):
        rel = db.get(ChapterRelease, (cid, ch.id))
        if not rel:
            db.add(ChapterRelease(classroom_id=cid, chapter_id=ch.id, status="published"))
        else:
            rel.status = "published"
    db.commit()

    # Fetch classroom chapter list endpoint
    ch_resp = client.get(f"/api/teacher/classrooms/{cid}/reset-chapters", headers=headers)
    assert ch_resp.status_code == 200, ch_resp.text
    assert [row["id"] for row in ch_resp.json()[:2]] == [ch1.id, ch2.id]
    assert client.get(f"/api/teacher/classrooms/{cid}/reset-chapters", headers=student["headers"]).status_code == 403

    act_ch1 = db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.chapter_id == ch1.id))
    act_ch2 = db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.chapter_id == ch2.id))
    if not act_ch2:
        act_ch2 = Activity(
            id="reset-test-ch2-act",
            stable_id="reset-test-ch2-act",
            course_instance_id=course_id,
            chapter_id=ch2.id,
            title="第二章测试练习",
            kind="practice",
            content={"published": True, "required": True},
        )
        db.add(act_ch2)
        db.commit()
    assert act_ch1 and act_ch2

    # Populate progress in BOTH chapters for student 1 and place student 1 in chapter 2
    db.add_all(
        [
            ChapterProgressState(user_id=student["id"], classroom_id=cid, chapter_id=ch1.id),
            ChapterProgressState(user_id=student["id"], classroom_id=cid, chapter_id=ch2.id),
            ChapterProgressState(user_id=second["id"], classroom_id=cid, chapter_id=ch1.id),
            PlayerPosition(user_id=student["id"], classroom_id=cid, chapter_id=ch2.id, map_key="library", tile_x=9, tile_y=11, direction="up"),
        ]
    )
    db.commit()

    # Reset ONLY chapter 1 for student 1 -> chapter 2 progress stays intact, student 2 stays intact, position reconciles back to chapter 1
    res = client.post(
        f"/api/teacher/classrooms/{cid}/students/batch",
        headers=headers,
        json={
            "student_ids": [student["student_id"]],
            "action": "reset-progress",
            "reset_scope": "chapters",
            "chapter_ids": [ch1.id],
        },
    )
    assert res.status_code == 200, res.text
    assert res.json()["affected"] == 1
    assert db.get(ChapterProgressState, (student["id"], cid, ch1.id)) is None
    assert db.get(ChapterProgressState, (student["id"], cid, ch2.id)) is not None
    assert db.get(ChapterProgressState, (second["id"], cid, ch1.id)) is not None
    pos = db.get(PlayerPosition, (student["id"], cid), populate_existing=True)
    assert pos is not None and pos.chapter_id == ch1.id and pos.map_key == "town_hub"

    # Empty chapter_ids with chapters scope -> 422
    assert (
        client.post(
            f"/api/teacher/classrooms/{cid}/students/batch",
            headers=headers,
            json={"student_ids": [student["student_id"]], "action": "reset-progress", "reset_scope": "chapters", "chapter_ids": []},
        ).status_code
        == 422
    )

    # Pending submission blocks reset with 409
    q_row = db.scalar(select(Activity).where(Activity.id == act_ch2.id))
    from app.models import Question

    any_q = db.scalar(select(Question).where(Question.course_instance_id == course_id))
    assert q_row and any_q
    pending = Submission(
        user_id=student["id"],
        classroom_id=cid,
        activity_id=act_ch2.id,
        question_id=any_q.id,
        idempotency_key="pending-reset-block",
        status="running",
    )
    db.add(pending)
    db.commit()
    assert (
        client.post(
            f"/api/teacher/classrooms/{cid}/students/batch",
            headers=headers,
            json={"student_ids": [student["student_id"], second["student_id"]], "action": "reset-progress", "reset_scope": "all"},
        ).status_code
        == 409
    )

    # Once submission completes, multi-student full reset clears both students' progress cleanly
    pending.status = "accepted"
    db.commit()
    res_all = client.post(
        f"/api/teacher/classrooms/{cid}/students/batch",
        headers=headers,
        json={"student_ids": [student["student_id"], second["student_id"]], "action": "reset-progress", "reset_scope": "all"},
    )
    assert res_all.status_code == 200, res_all.text
    assert res_all.json()["affected"] == 2
    assert db.get(ChapterProgressState, (student["id"], cid, ch2.id)) is None
    assert db.get(ChapterProgressState, (second["id"], cid, ch1.id)) is None
    assert db.get(PlayerPosition, (student["id"], cid)) is None


def test_dev_stage_jump_warp_and_chapter_reset(dev_client, db, classroom, student):
    cid = classroom["id"]
    course_id = classroom["course_id"]
    headers = student["headers"]
    chapters = list(
        db.scalars(
            select(Chapter)
            .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    assert len(chapters) >= 2
    ch1, ch2 = chapters[0], chapters[1]
    for ch in (ch1, ch2):
        rel = db.get(ChapterRelease, (cid, ch.id))
        if not rel:
            db.add(ChapterRelease(classroom_id=cid, chapter_id=ch.id, status="published"))
        else:
            rel.status = "published"
    db.commit()

    # Jump directly to chapter 2 bypassing sequential lock
    jump = dev_client.post(
        "/api/dev/experience/chapter",
        headers=headers,
        json={"classroom_id": cid, "chapter_id": ch2.id, "landmark": "south_gate"},
    )
    assert jump.status_code == 200, jump.text
    assert jump.json()["user_id"] == student["id"] and jump.json()["chapter_id"] == ch2.id

    world = dev_client.get(f"/api/world?classroom_id={cid}", headers=headers)
    assert world.status_code == 200
    assert world.json()["current_chapter_id"] == ch2.id

    # Warp to library inside chapter 2
    warp = dev_client.post(
        "/api/dev/experience/warp",
        headers=headers,
        json={"classroom_id": cid, "landmark": "library"},
    )
    assert warp.status_code == 200, warp.text
    assert warp.json()["player"]["map_key"] == "library"

    # Reset single chapter 1 via experience endpoint clears dev override and returns to chapter 1
    prefs = dev_client.patch("/api/student/preferences", headers=headers,
                             json={"tutorial_versions_upsert": {"world_welcome": 1}, "tutorials_muted": True})
    assert prefs.status_code == 200
    for invalid in ({}, {"chapter_ids": None}, {"chapter_ids": []}):
        response = dev_client.post("/api/dev/experience/reset-chapters", headers=headers, json={"classroom_id": cid, **invalid})
        assert response.status_code == 422
    assert dev_client.get(f"/api/world?classroom_id={cid}", headers=headers).json()["player"]["map_key"] == "library"
    reset = dev_client.post(
        "/api/dev/experience/reset-chapters",
        headers=headers,
        json={"classroom_id": cid, "chapter_ids": [ch1.id]},
    )
    assert reset.status_code == 200, reset.text
    scope = reset.json()["cleared_scope"]
    assert scope["chapter_ids"] == [ch1.id]
    assert set(scope["activity_ids"]) == set(db.scalars(select(Activity.id).where(Activity.chapter_id == ch1.id)))
    world_after = dev_client.get(f"/api/world?classroom_id={cid}", headers=headers)
    assert world_after.json()["current_chapter_id"] == ch1.id
    assert world_after.json()["player"]["map_key"] == "town_hub"
    assert dev_client.get("/api/student/preferences", headers=headers).json() == prefs.json()

def test_retired_activity_pending_judgment_and_legacy_position(dev_client, classroom, student, db):
    from app.models import now

    cid = classroom["id"]
    uid = student["id"]
    first = db.get(Activity, "ch1-practice")
    first.deleted_at = now()
    db.add(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=None,
                          map_key="library", tile_x=9, tile_y=11, direction="up"))
    pending = Submission(user_id=uid, classroom_id=cid, activity_id=first.id, question_id="ch1-abstraction",
                         idempotency_key="retired-activity-reset", status="queued")
    db.add(pending)
    db.commit()
    body = {"classroom_id": cid, "chapter_ids": [first.chapter_id]}
    path = "/api/dev/experience/reset-chapters"
    blocked = dev_client.post(path, headers=student["headers"], json=body)
    assert blocked.status_code == 409 and "判题" in blocked.json()["detail"]
    pending.status = "accepted"
    db.commit()
    reset = dev_client.post(path, headers=student["headers"], json=body)
    assert reset.status_code == 200, reset.text
    assert first.id in reset.json()["cleared_scope"]["activity_ids"]
    assert db.scalar(select(Submission.id).where(Submission.activity_id == first.id)) is None
    position = db.get(PlayerPosition, (uid, cid), populate_existing=True)
    assert position.chapter_id == first.chapter_id and position.map_key == "town_hub"


def test_later_activity_access_and_previous_gate_respect_override(dev_client, classroom, student, db):
    cid = classroom["id"]
    headers = student["headers"]
    third = Chapter(title="第三章验证", course_instance_id=classroom["course_id"], order_index=999)
    db.add(third)
    db.flush()
    db.add(ChapterRelease(classroom_id=cid, chapter_id=third.id, status="published"))
    later = Activity(id="later-gated-exam", kind="assessment", chapter_id=third.id, title="直接作答入口",
                     content={"published": True})
    db.add(later)
    db.commit()
    activity_url = f"/api/activities/{later.id}?classroom_id={cid}"
    blocked = dev_client.get(activity_url, headers=headers)
    assert blocked.status_code == 403 and "章节考试" in blocked.json()["detail"]
    jump = dev_client.post("/api/dev/experience/chapter", headers=headers,
                           json={"classroom_id": cid, "chapter_id": third.id})
    assert jump.status_code == 200
    assert dev_client.get(activity_url, headers=headers).status_code == 200
    move = dev_client.put("/api/world/position", headers=headers,
                          json={"classroom_id": cid, "map_key": "town_hub", "tile_x": 28, "tile_y": 42, "direction": "down"})
    assert move.status_code == 200, move.text
    previous = dev_client.post("/api/world/chapter-travel", headers=headers, json={"classroom_id": cid, "mode": "prev_chapter"})
    assert previous.status_code == 422 and "开发工具" in previous.json()["detail"]
    assert dev_client.get(f"/api/world?classroom_id={cid}", headers=headers).json()["current_chapter_id"] == third.id


def test_question_exposure_reset_scope_for_preview_and_real_students(client, db, classroom, teacher, student):
    from app.models import (
        KnowledgePoint,
        Question,
        QuestionChapter,
        QuestionExposure,
        QuestionKnowledgePoint,
        QuestionSecret,
    )

    cid = classroom["id"]
    course_id = classroom["course_id"]
    chapters = list(
        db.scalars(
            select(Chapter)
            .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    assert len(chapters) >= 2
    ch1, ch2 = chapters[0], chapters[1]
    for ch in (ch1, ch2):
        rel = db.get(ChapterRelease, (cid, ch.id))
        if not rel:
            db.add(ChapterRelease(classroom_id=cid, chapter_id=ch.id, status="published"))
        else:
            rel.status = "published"

    kp1 = KnowledgePoint(course_instance_id=course_id, chapter_id=ch1.id, title="重测知识点一")
    kp2 = KnowledgePoint(course_instance_id=course_id, chapter_id=ch2.id, title="重测知识点二")
    db.add_all([kp1, kp2])
    db.flush()

    q_ch1 = Question(id="exp-reset-q-ch1", course_instance_id=course_id, kind="boolean", title="第一章题", prompt="p", status="ready")
    q_shared = Question(id="exp-reset-q-shared", course_instance_id=course_id, kind="boolean", title="跨章共享题", prompt="p", status="ready")
    q_ch2 = Question(id="exp-reset-q-ch2", course_instance_id=course_id, kind="boolean", title="第二章题", prompt="p", status="ready")
    db.add_all([
        q_ch1,
        q_shared,
        q_ch2,
        QuestionSecret(question_id=q_ch1.id, answer=True),
        QuestionSecret(question_id=q_shared.id, answer=True),
        QuestionSecret(question_id=q_ch2.id, answer=True),
        QuestionChapter(question_id=q_ch1.id, chapter_id=ch1.id),
        QuestionChapter(question_id=q_shared.id, chapter_id=ch1.id),
        QuestionChapter(question_id=q_shared.id, chapter_id=ch2.id),
        QuestionChapter(question_id=q_ch2.id, chapter_id=ch2.id),
        QuestionKnowledgePoint(question_id=q_ch1.id, knowledge_point_id=kp1.id),
        QuestionKnowledgePoint(question_id=q_shared.id, knowledge_point_id=kp1.id),
        QuestionKnowledgePoint(question_id=q_ch2.id, knowledge_point_id=kp2.id),
    ])
    kp_act = Activity(
        id="exp-reset-kp-act",
        stable_id="exp-reset-kp-act",
        course_instance_id=course_id,
        chapter_id=ch1.id,
        title="第一章动态练习",
        kind="practice",
        content={
            "published": True,
            "required": True,
            "practice_rules": {"goals": [{"knowledge_point_id": kp1.id, "total": 1, "by_kind": {}}]},
        },
    )
    db.add(kp_act)
    db.commit()

    # Open teacher preview session for this classroom
    entered = client.post(f"/api/teacher/classrooms/{cid}/town-session", headers=teacher["headers"])
    assert entered.status_code == 200, entered.text
    preview_uid = entered.json()["user"]["id"]
    preview_headers = {"Authorization": f"Bearer {entered.json()['access_token']}"}

    def seed_exposures(uid: int):
        for qid in (q_ch1.id, q_shared.id, q_ch2.id):
            if not db.get(QuestionExposure, (uid, course_id, qid)):
                db.add(QuestionExposure(user_id=uid, course_instance_id=course_id, question_id=qid))
        db.commit()

    seed_exposures(preview_uid)
    seed_exposures(student["id"])

    # 1. Teacher preview chapter reset clears ch1 + cross-chapter shared exposures, preserves ch2 & real student exposures
    res_ch1 = client.post(
        "/api/teacher-town/experience/reset-chapters",
        headers=preview_headers,
        json={"classroom_id": cid, "chapter_ids": [ch1.id]},
    )
    assert res_ch1.status_code == 200, res_ch1.text
    assert res_ch1.json()["deleted"]["question_exposures"] == 2
    assert db.get(QuestionExposure, (preview_uid, course_id, q_ch1.id)) is None
    assert db.get(QuestionExposure, (preview_uid, course_id, q_shared.id)) is None
    assert db.get(QuestionExposure, (preview_uid, course_id, q_ch2.id)) is not None
    assert db.get(QuestionExposure, (student["id"], course_id, q_ch1.id)) is not None

    # 2. Teacher preview single-activity reset clears exposures for the activity's KP pool without touching ch2
    seed_exposures(preview_uid)
    res_act = client.post(
        "/api/teacher-town/experience/reset-activity",
        headers=preview_headers,
        json={"classroom_id": cid, "activity_id": kp_act.id},
    )
    assert res_act.status_code == 200, res_act.text
    assert res_act.json()["deleted"]["question_exposures"] == 2
    assert db.get(QuestionExposure, (preview_uid, course_id, q_ch1.id)) is None
    assert db.get(QuestionExposure, (preview_uid, course_id, q_shared.id)) is None
    assert db.get(QuestionExposure, (preview_uid, course_id, q_ch2.id)) is not None

    # 3. Teacher preview full classroom reset clears ALL preview exposures in this course, keeps real student intact
    seed_exposures(preview_uid)
    res_all = client.post(
        "/api/teacher-town/progress/reset",
        headers=preview_headers,
        json={"classroom_id": cid, "confirmed": True},
    )
    assert res_all.status_code == 200, res_all.text
    assert res_all.json()["deleted"]["question_exposures"] == 3
    for qid in (q_ch1.id, q_shared.id, q_ch2.id):
        assert db.get(QuestionExposure, (preview_uid, course_id, qid)) is None
        assert db.get(QuestionExposure, (student["id"], course_id, qid)) is not None

    # 4. Teacher admin batch reset on real student keeps real student's QuestionExposure intact
    batch_ch = client.post(
        f"/api/teacher/classrooms/{cid}/students/batch",
        headers=teacher["headers"],
        json={"student_ids": [student["student_id"]], "action": "reset-progress", "reset_scope": "chapters", "chapter_ids": [ch1.id]},
    )
    assert batch_ch.status_code == 200, batch_ch.text
    assert "question_exposures" not in batch_ch.json()["deleted"]
    assert db.get(QuestionExposure, (student["id"], course_id, q_ch1.id)) is not None

    batch_all = client.post(
        f"/api/teacher/classrooms/{cid}/students/batch",
        headers=teacher["headers"],
        json={"student_ids": [student["student_id"]], "action": "reset-progress", "reset_scope": "all"},
    )
    assert batch_all.status_code == 200, batch_all.text
    assert "question_exposures" not in batch_all.json()["deleted"]
    for qid in (q_ch1.id, q_shared.id, q_ch2.id):
        assert db.get(QuestionExposure, (student["id"], course_id, qid)) is not None
