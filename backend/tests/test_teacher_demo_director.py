from datetime import timedelta
from uuid import uuid4

import pytest

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import get_db
from app.integration_models import AssistantCall, AssistantSession
from app.main import create_app
from app.models import (
    Activity,
    ActivityQuestion,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    ChapterProgressState,
    Material,
    MaterialChapter,
    MaterialParticipation,
    PlayerPosition,
    Question,
    QuestionChapter,
    QuestionSecret,
    Submission,
    WorldFlag,
    now,
)


def _client(db, monkeypatch, *, dev_tools: bool = False):
    monkeypatch.setenv("REBORN_ENV", "development" if dev_tools else "production")
    monkeypatch.setenv("REBORN_DEV_TOOLS", "1" if dev_tools else "0")
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app)


def _launch_preview(client, classroom_id, teacher_headers):
    res = client.post(
        f"/api/teacher/classrooms/{classroom_id}/town-session",
        headers=teacher_headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    return body, {"Authorization": f"Bearer {body['access_token']}"}


@pytest.mark.parametrize("release_status", ["unpublished", "paused", "scheduled"])
def test_closed_chapter_is_status_only_even_with_demo_pass(db, classroom, teacher, monkeypatch, release_status):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    scope = {"classroom_id": cid}
    chapter = db.get(Chapter, 180)
    release = db.get(ChapterRelease, (cid, chapter.id))
    if release_status == "scheduled":
        release.opens_at = now() + timedelta(days=1)
    elif release_status == "paused":
        release.status = "paused"
    else:
        db.delete(release)
    activity = Activity(id="closed-practice", course_instance_id=chapter.course_instance_id, chapter_id=chapter.id,
                        title="未开放章的练习", kind="practice", content={"published": True})
    material = Material(course_instance_id=chapter.course_instance_id, title="未开放章的资料", kind="pdf",
                        status="ready", content={})
    db.add_all([activity, material])
    db.flush()
    db.add(MaterialChapter(chapter_id=chapter.id, material_id=material.id))
    db.commit()
    launched, headers = _launch_preview(client, cid, teacher["headers"])
    base = "/api/teacher-town/experience"
    for enabled in (False, True):
        response = client.post(base + "/demo-pass", headers=headers, json={**scope, "enabled": enabled})
        assert response.status_code == 200, response.text
        assert response.json()["demo_pass"] is enabled
        # A legacy indoor position and override must never grant access.
        uid = launched["user"]["id"]
        db.merge(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=chapter.id, map_key="library",
                                tile_x=4, tile_y=4, direction="up"))
        db.merge(WorldFlag(user_id=uid, classroom_id=cid, key=f"dev_stage_override:{chapter.id}"))
        db.commit()
        for path, payload in [
            (base + "/chapter", {"chapter_id": chapter.id}),
            (base + "/warp", {"chapter_id": chapter.id, "landmark": "library"}),
            (base + "/open", {"chapter_id": chapter.id, "kind": "material", "target": str(material.id)}),
            (base + "/open", {"kind": "activity", "target": activity.id}),
            (base + "/reset-activity", {"activity_id": activity.id}),
            ("/api/world/chapter-travel", {"mode": "map_teleport", "target_chapter_id": chapter.id}),
        ]:
            denied = client.post(path, headers=headers, json={**scope, **payload})
            assert denied.status_code == 403, (path, denied.text)
        heartbeat = client.post("/api/chapter-tasks/reading/heartbeat",
                                headers=headers, json={**scope, "chapter_id": chapter.id, "material_id": material.id, "page_id": 1, "session_id": "closed", "sequence": 1, "visible": True})
        assert heartbeat.status_code == 403, heartbeat.text
        for path in [f"/api/activities/{activity.id}", f"/api/materials/{material.id}"]:
            assert client.get(path, params=scope, headers=headers).status_code == 403
        overview = client.get(base, params=scope, headers=headers).json()
        row = next(item for item in overview["chapters"] if item["id"] == chapter.id)
        assert row["available"] is False and row["accessible"] is False
        assert all(chapter.id not in item["chapters"] for item in overview["materials"])
        assert material.id not in [item["id"] for item in overview["materials"]]
        assert activity.id not in [item["id"] for item in overview["activities"]]
        tasks = client.get("/api/chapter-tasks", params=scope, headers=headers).json()
        assert chapter.id not in [item["id"] for item in tasks["chapters"]]
        world = client.get("/api/world", params=scope, headers=headers).json()
        assert chapter.id not in [item["id"] for item in world["chapters"]]
        assert chapter.id not in world["unlocked_chapter_ids"]
        assert world["current_chapter_id"] == 179 and world["player"]["map_key"] == "town_hub"
        assert world["relocated"]


def test_preview_reset_and_checkpoint_restore_with_a_closed_chapter_position(db, classroom, teacher, monkeypatch):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    scope = {"classroom_id": cid}
    base = "/api/teacher-town/experience"
    launched, headers = _launch_preview(client, cid, teacher["headers"])
    assert client.post(base + "/demo-pass", headers=headers, json={**scope, "enabled": True}).status_code == 200
    db.get(ChapterRelease, (cid, 180)).status = "paused"
    db.merge(PlayerPosition(user_id=launched["user"]["id"], classroom_id=cid, chapter_id=180, map_key="library"))
    db.commit()
    saved = client.post(base + "/checkpoints", headers=headers, json={**scope, "name": "历史室内位置"})
    assert saved.status_code == 200, saved.text
    reset = client.post(base + "/reset-chapters", headers=headers, json={**scope, "chapter_ids": [179]})
    assert reset.status_code == 200, reset.text
    assert reset.json()["deleted"]["player_positions_reset"] == 1
    assert reset.json()["world"]["current_chapter_id"] == 179
    path = base + "/checkpoints/" + saved.json()["id"]
    preview = client.get(path + "/preview", headers=headers, params=scope)
    assert preview.status_code == 200, preview.text
    restore = client.post(path + "/restore", headers=headers, json={**scope, "expected": preview.json()["expected"]})
    assert restore.status_code == 409, restore.text
    position = db.get(PlayerPosition, (launched["user"]["id"], cid), populate_existing=True)
    assert position.chapter_id == 179 and position.map_key == "town_hub"
    db.get(ChapterRelease, (cid, 179)).status = "paused"
    db.commit()
    denied = client.post("/api/world/chapter-travel", headers=headers,
                         json={**scope, "mode": "map_teleport", "target_chapter_id": 180})
    assert denied.status_code == 403, denied.text
    world = client.get("/api/world", params=scope, headers=headers).json()
    assert world["current_chapter_id"] is None and world["chapters"] == [] and world["unlocked_chapter_ids"] == []


@pytest.mark.parametrize("draft_kind", ["practice", "assessment"])
def test_open_chapter_draft_preview_and_demo_pass_activity_locks(db, classroom, teacher, student, monkeypatch, draft_kind):
    client = _client(db, monkeypatch, dev_tools=True)
    cid = classroom["id"]
    scope = {"classroom_id": cid}
    course_id = classroom["course_id"]
    quiz = db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.kind == "assessment"))
    material = Material(course_instance_id=course_id, title="必读讲义", kind="pdf", status="ready",
                        content={"pages": [{"id": 1, "page_no": 1}]})
    db.add(material)
    db.flush()
    db.add(MaterialChapter(chapter_id=quiz.chapter_id, material_id=material.id, task_role="required"))
    chapter = db.get(Chapter, quiz.chapter_id)
    chapter.content = {**chapter.content, "boss_star_threshold": 2}
    draft = Activity(id="draft-demo-activity", course_instance_id=course_id, chapter_id=quiz.chapter_id,
                     title="演示草稿", kind=draft_kind,
                     content={"published": False, "required": True, "practice_kind": "objective"})
    db.add(draft)
    db.add(ActivityQuestion(activity_id=draft.id, question_id="ch1-computation", order_index=0))
    db.commit()
    _, headers = _launch_preview(client, cid, teacher["headers"])
    for base in ("/api/dev/experience", "/api/teacher-town/experience"):
        assert client.post(base + "/demo-pass", json={**scope, "enabled": True}, headers=student["headers"]).status_code == 403
    assert client.post("/api/teacher-town/experience/reset-activity", json={**scope, "activity_id": draft.id},
                       headers=student["headers"]).status_code == 403
    assert client.get(f"/api/activities/{draft.id}", params=scope, headers=student["headers"]).status_code == 403
    tasks = client.get("/api/chapter-tasks", params=scope, headers=headers).json()
    draft_task = next(t for ch in tasks["chapters"] for t in ch["tasks"] if t.get("activity_id") == draft.id)
    assert draft_task["draft_preview"] and not draft_task["required"] and not draft_task["locked"]
    assert bool(draft_task["lock_reason"]) == (draft_kind == "assessment")
    assert "demo_bypassed" not in draft_task
    for enabled in (False, True, False):
        response = client.post("/api/teacher-town/experience/demo-pass", headers=headers, json={**scope, "enabled": enabled})
        assert response.status_code == 200 and response.json()["world"]["demo_pass"] is enabled
        assert client.get(f"/api/activities/{draft.id}", params=scope, headers=headers).status_code == 200
        assert client.get(f"/api/activities/{quiz.id}", params=scope, headers=headers).status_code == (200 if enabled else 403)
    assert db.scalar(select(MaterialParticipation).where(MaterialParticipation.classroom_id == cid)) is None
    assert db.scalar(select(Submission).where(Submission.classroom_id == cid)) is None


def test_single_activity_reset_preserves_reading_and_other_activities(db, classroom, teacher, monkeypatch):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    ch1_quiz = db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.kind == "assessment"))
    assert ch1_quiz is not None

    launched, preview_headers = _launch_preview(client, cid, teacher["headers"])
    preview_uid = launched["user"]["id"]

    # Enable demo pass so we can access both practice and quiz
    assert client.post(
        "/api/teacher-town/experience/demo-pass",
        json={"classroom_id": cid, "enabled": True},
        headers=preview_headers,
    ).status_code == 200

    # Create reading participation + practice submission + locked quiz attempt
    material_id = db.scalar(select(MaterialChapter.material_id).where(MaterialChapter.chapter_id == ch1_quiz.chapter_id))
    db.add(MaterialParticipation(user_id=preview_uid, classroom_id=cid, chapter_id=ch1_quiz.chapter_id,
                                 material_id=material_id, evidence={"pages": [1]}))
    db.commit()
    from fixture_rounds import open_standard, position
    round_payload = open_standard(client, preview_headers, cid)
    sub_practice = client.post(
        "/api/submissions",
        headers=preview_headers,
        json={
            "classroom_id": cid,
            "activity_id": "ch1-practice",
            "question_id": "ch1-computation",
            "answer": True,
            **position(round_payload, "ch1-computation"),
            "idempotency_key": str(uuid4()),
        },
    )
    assert sub_practice.status_code == 201, sub_practice.text

    # Open assessment draft and insert a locked attempt row
    attempt = AssessmentAttempt(
        user_id=preview_uid,
        classroom_id=cid,
        activity_id=ch1_quiz.id,
        state="submitted",
        question_ids=["ch1-computation"],
        answers={"ch1-computation": {"answer": True}},
        submission_ids={},
    )
    db.add(attempt)
    db.merge(ChapterProgressState(user_id=preview_uid, classroom_id=cid, chapter_id=ch1_quiz.chapter_id,
                                 boss_unlocked_at=now(), chapter_cleared_at=now()))
    db.commit()

    # Reset ONLY the quiz activity
    reset_res = client.post(
        "/api/teacher-town/experience/reset-activity",
        json={"classroom_id": cid, "activity_id": ch1_quiz.id},
        headers=preview_headers,
    )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["cleared_scope"]["activity_ids"] == [ch1_quiz.id]
    assert reset_res.json()["world"] == client.get(f"/api/world?classroom_id={cid}", headers=preview_headers).json()

    # Quiz attempt is gone; reading, practice submission, and demo_pass flag remain intact!
    assert (
        db.scalar(
            select(AssessmentAttempt).where(
                AssessmentAttempt.user_id == preview_uid,
                AssessmentAttempt.classroom_id == cid,
                AssessmentAttempt.activity_id == ch1_quiz.id,
            )
        )
        is None
    )
    state = db.get(ChapterProgressState, (preview_uid, cid, ch1_quiz.chapter_id), populate_existing=True)
    assert state.boss_unlocked_at is not None and state.chapter_cleared_at is None
    assert db.get(MaterialParticipation, (preview_uid, cid, ch1_quiz.chapter_id, material_id)) is not None
    assert db.scalar(select(Submission).where(Submission.user_id == preview_uid, Submission.activity_id == "ch1-practice")) is not None
    assert (
        db.scalar(
            select(WorldFlag).where(
                WorldFlag.user_id == preview_uid,
                WorldFlag.classroom_id == cid,
                WorldFlag.key.like("dev_demo_pass:%"),
            )
        )
        is not None
    )


def test_reset_practice_clears_only_preview_round_and_recalculates_boss_lock(db, classroom, teacher, student, monkeypatch):
    from app.content_relations import set_activity_questions
    from app.models import PracticeRound, PracticeRoundItem, TaskStarBest
    from fixture_rounds import open_standard, position

    client = _client(db, monkeypatch)
    cid = classroom["id"]
    activity = db.get(Activity, "ch1-practice")
    activity.content = {**activity.content, "required": True}
    chapter = db.get(Chapter, activity.chapter_id)
    chapter.content = {**chapter.content, "boss_star_threshold": 2}
    set_activity_questions(db, activity, ["ch1-computation"])
    db.commit()
    launched, headers = _launch_preview(client, cid, teacher["headers"])
    preview_id = launched["user"]["id"]
    receipts = {}
    for uid, auth in [(student["id"], student["headers"]), (preview_id, headers)]:
        item = position(open_standard(client, auth, cid, activity.id), "ch1-computation")
        response = client.post("/api/submissions", headers=auth, json={
            **item, "classroom_id": cid, "activity_id": activity.id, "question_id": "ch1-computation",
            "answer": True, "idempotency_key": str(uuid4()),
        })
        assert response.status_code == 201 and response.json()["best_stars"] == 3, response.text
        receipts[uid] = {**item, "submission_id": response.json()["id"]}
        assert db.get(ChapterProgressState, (uid, cid, chapter.id)).boss_unlocked_at

    reset = client.post("/api/teacher-town/experience/reset-activity", headers=headers,
                        json={"classroom_id": cid, "activity_id": activity.id})
    assert reset.status_code == 200, reset.text
    tasks = client.get("/api/chapter-tasks", headers=headers, params={"classroom_id": cid}).json()
    state = next(ch for ch in tasks["chapters"] if ch["id"] == chapter.id)
    assert state["earned_stars"] == 0 and not state["boss_unlocked"]
    assert db.get(ChapterProgressState, (student["id"], cid, chapter.id)).boss_unlocked_at
    for uid, receipt in receipts.items():
        for model, key in [(PracticeRound, receipt["round_id"]), (PracticeRoundItem, receipt["round_item_id"]),
                           (Submission, receipt["submission_id"]), (TaskStarBest, (uid, cid, chapter.id, activity.id))]:
            assert (db.get(model, key, populate_existing=True) is None) == (uid == preview_id)


def test_preview_judge_and_ai_budget_isolation(db, classroom, teacher, student, monkeypatch):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    launched, _ = _launch_preview(client, cid, teacher["headers"])
    # Judge management excludes TownPreviewStudent submissions
    preview_uid = launched["user"]["id"]
    py_q = db.scalar(select(Question).where(Question.course_instance_id == course_id, Question.kind == "python"))
    if py_q is None:
        py_q = Question(
            id="judge-iso-py",
            course_instance_id=course_id,
            stable_id="judge-iso-py",
            status="ready",
            title="评测隔离题",
            kind="python",
            prompt="print(1)",
            options=[],
            samples=[{"input": "", "output": "1\n"}],
            starter_code="",
            source={},
        )
        db.add(py_q)
        db.flush()
    db.add(
        Submission(
            id=str(uuid4()),
            user_id=preview_uid,
            classroom_id=cid,
            activity_id="ch1-practice",
            question_id=py_q.id,
            idempotency_key=str(uuid4()),
            mode="submit",
            status="accepted",
            code="print(1)",
            feedback={"source": "judge"},
        )
    )
    db.commit()
    judge_list = client.get(
        "/api/teacher/judge/submissions",
        params={"classroom_id": cid},
        headers=teacher["headers"],
    )
    assert judge_list.status_code == 200, judge_list.text
    assert all(item["student_id"] != launched["user"]["student_id"] for item in judge_list.json()["items"])

    # Assistant classroom quota ignores TownPreviewStudent calls
    sess = AssistantSession(
        user_id=preview_uid,
        classroom_id=cid,
        activity_id="ch1-practice",
    )
    db.add(sess)
    db.flush()
    db.add(
        AssistantCall(
            user_id=preview_uid,
            classroom_id=cid,
            session_id=sess.id,
            status="complete",
            tokens=500,
            reserved_tokens=500,
            client_request_id=str(uuid4()),
        )
    )
    db.commit()
    from app.assistant import reserve_call
    from app.models import User

    monkeypatch.setenv("REBORN_AI_CLASS_DAILY_REQUESTS", "1")
    learner = db.get(User, student["id"])
    formal_session = AssistantSession(user_id=learner.id, classroom_id=cid, activity_id="ch1-practice")
    db.add(formal_session)
    db.flush()
    assert reserve_call(db, learner, formal_session, client_id=str(uuid4())).user_id == learner.id

    # Judge service queue_counts also excludes TownPreviewStudent submissions
    svc = client.get(
        "/api/teacher/judge/service",
        params={"classroom_id": cid},
        headers=teacher["headers"],
    )
    assert svc.status_code == 200, svc.text
    assert svc.json()["counts"].get("accepted", 0) == 0


def test_demo_pass_bound_to_teacher_login_session(db, classroom, teacher, monkeypatch):
    from app.auth import issue
    from app.models import User

    client = _client(db, monkeypatch)
    cid = classroom["id"]

    # Teacher login #1 launches town preview and turns demo_pass ON
    _, preview_headers_1 = _launch_preview(client, cid, teacher["headers"])
    on = client.post(
        "/api/teacher-town/experience/demo-pass",
        headers=preview_headers_1,
        json={"classroom_id": cid, "enabled": True},
    )
    assert on.status_code == 200 and on.json()["demo_pass"] is True

    # Reopening the town within the SAME teacher login preserves demo_pass=True
    _, preview_headers_1b = _launch_preview(client, cid, teacher["headers"])
    w1b = client.get(f"/api/world?classroom_id={cid}", headers=preview_headers_1b)
    assert w1b.status_code == 200 and w1b.json()["demo_pass"] is True

    # Logging out invalidates both the bound preview token and its pass.
    assert client.post("/api/auth/logout", headers=teacher["headers"]).status_code == 200
    assert client.get(f"/api/world?classroom_id={cid}", headers=preview_headers_1b).status_code == 401
    teacher_user = db.get(User, teacher["id"])
    new_teacher_token = issue(db, teacher_user)["access_token"]
    new_teacher_headers = {"Authorization": f"Bearer {new_teacher_token}"}

    _, preview_headers_2 = _launch_preview(client, cid, new_teacher_headers)
    w2 = client.get(f"/api/world?classroom_id={cid}", headers=preview_headers_2)
    assert w2.status_code == 200, w2.text
    assert w2.json()["demo_pass"] is False


def test_pending_amendment_survives_demo_travel(db, classroom, teacher, monkeypatch):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    launched, headers = _launch_preview(client, cid, teacher["headers"])
    uid = launched["user"]["id"]
    boss = db.scalar(select(Activity).where(Activity.chapter_id == 179, Activity.kind == "assessment"))
    db.add(AssessmentAttempt(user_id=uid, classroom_id=cid, activity_id=boss.id, state="reopened",
                             question_ids=["ch1-computation"], answers={}, submission_ids={}))
    db.merge(ChapterProgressState(user_id=uid, classroom_id=cid, chapter_id=179,
                                 boss_unlocked_at=now(), chapter_cleared_at=now()))
    db.commit()
    travel = {"classroom_id": cid, "mode": "map_teleport", "target_chapter_id": 180}
    assert client.post("/api/world/chapter-travel", headers=headers, json=travel).status_code == 409
    toggle = "/api/teacher-town/experience/demo-pass"
    assert client.post(toggle, headers=headers, json={"classroom_id": cid, "enabled": True}).status_code == 200
    traveled = client.post("/api/world/chapter-travel", headers=headers, json=travel)
    assert traveled.status_code == 200 and traveled.json()["current_chapter_id"] == 180
    world = client.get("/api/world", headers=headers, params={"classroom_id": cid}).json()
    assert world["pending_amendment"]["activity_ids"] == [boss.id] and world["current_chapter_id"] == 180
    off = client.post(toggle, headers=headers, json={"classroom_id": cid, "enabled": False})
    assert off.status_code == 200, off.text
    world = off.json()["world"]
    assert world["current_chapter_id"] == 179 and world["relocated_reason"] == "assessment_amended"
    assert world["pending_amendment"]["pending_question_count"] == 1


def test_demo_pass_off_from_locked_open_chapter_indoors_relocates_to_first_chapter(db, classroom, teacher, student, monkeypatch):
    client = _client(db, monkeypatch)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    ch1 = db.scalar(
        select(Chapter)
        .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None
    second = db.get(Chapter, 180)

    launched, preview_headers = _launch_preview(client, cid, teacher["headers"])
    preview_uid = launched["user"]["id"]

    shared = Material(title="两章共用", course_instance_id=course_id)
    later = Material(title="第二章专用", course_instance_id=course_id)
    db.add_all([shared, later])
    db.flush()
    for mat, chapter in ((shared, ch1), (shared, second), (later, second)):
        db.add(MaterialChapter(material_id=mat.id, chapter_id=chapter.id))
    db.commit()

    def library(headers):
        response = client.get("/api/library", params={"classroom_id": cid}, headers=headers)
        assert response.status_code == 200
        return {item["id"]: item for item in response.json()}

    def first_chapter_only(headers):
        materials = library(headers)
        assert later.id not in materials
        assert materials[shared.id]["chapter_ids"] == [ch1.id]
        assert materials[shared.id]["chapter_id"] == ch1.id
        assert arena_chapter_ids(headers) == [ch1.id]

    def arena_chapter_ids(headers):
        response = client.get("/api/training-arena/options", params={"classroom_id": cid}, headers=headers)
        assert response.status_code == 200, response.text
        return [chapter["id"] for chapter in response.json()["chapters"]]

    first_chapter_only(student["headers"])
    first_chapter_only(preview_headers)
    assert library(teacher["headers"])[later.id]["chapter_ids"] == [second.id]
    travel = {"classroom_id": cid, "mode": "map_teleport", "target_chapter_id": second.id}
    assert client.post("/api/world/chapter-travel", headers=preview_headers, json=travel).status_code == 422
    assert client.post(
        "/api/teacher-town/experience/demo-pass",
        headers=preview_headers,
        json={"classroom_id": cid, "enabled": True},
    ).status_code == 200
    assert library(preview_headers)[shared.id]["chapter_ids"] == [ch1.id, second.id]
    assert arena_chapter_ids(preview_headers) == [ch1.id, second.id]
    traveled = client.post(
        "/api/world/chapter-travel",
        headers=preview_headers,
        json=travel,
    )
    assert traveled.status_code == 200 and traveled.json()["current_chapter_id"] == second.id
    for chapter_id, landmark, mode, target in [
        (second.id, "crystal_pillar", "statue", ch1.id),
        (ch1.id, "east_gate", "next_chapter", second.id),
    ]:
        jumped = client.post("/api/teacher-town/experience/chapter", headers=preview_headers,
                             json={"classroom_id": cid, "chapter_id": chapter_id, "landmark": landmark})
        assert jumped.status_code == 200, jumped.text
        arrival = client.post("/api/world/chapter-travel", headers=preview_headers,
                              json={"classroom_id": cid, "mode": mode, "target_chapter_id": target})
        assert arrival.status_code == 200 and arrival.json()["current_chapter_id"] == target
    warped = client.post(
        "/api/teacher-town/experience/warp",
        headers=preview_headers,
        json={"classroom_id": cid, "landmark": "library"},
    )
    assert warped.status_code == 200 and warped.json()["player"]["map_key"] == "library"

    reset = client.post("/api/teacher-town/experience/reset-chapters", headers=preview_headers,
                        json={"classroom_id": cid, "chapter_ids": [ch1.id]})
    assert reset.status_code == 200, reset.text
    assert reset.json()["deleted"]["player_positions_reset"] == 0
    assert reset.json()["world"]["current_chapter_id"] == second.id
    assert reset.json()["world"]["player"] == warped.json()["world"]["player"]

    # Simulate a saved direct-travel flag; disabling the pass must clear it as well.
    db.add(WorldFlag(user_id=preview_uid, classroom_id=cid, key=f"dev_stage_override:{second.id}"))
    db.commit()
    # Turn demo_pass OFF -> must clear stage_override and return safely to open ch1 town_hub
    off = client.post(
        "/api/teacher-town/experience/demo-pass",
        headers=preview_headers,
        json={"classroom_id": cid, "enabled": False},
    )
    assert off.status_code == 200, off.text
    first_chapter_only(preview_headers)
    off_world = off.json()["world"]
    assert off_world["current_chapter_id"] == ch1.id
    assert off_world["player"]["map_key"] == "town_hub"
    assert db.scalar(
        select(WorldFlag).where(
            WorldFlag.user_id == preview_uid,
            WorldFlag.classroom_id == cid,
            WorldFlag.key.like("dev_stage_override:%"),
        )
    ) is None
    pos = db.get(PlayerPosition, (preview_uid, cid), populate_existing=True)
    assert pos is not None and pos.chapter_id == ch1.id and pos.map_key == "town_hub"
    db.add(WorldFlag(user_id=preview_uid, classroom_id=cid, key=f"dev_stage_override:{second.id}"))
    db.commit()
    assert library(preview_headers)[later.id]["chapter_id"] == second.id
    assert arena_chapter_ids(preview_headers) == [ch1.id, second.id]


def test_dev_overview_hides_unpublished_catalog_and_skips_definition_hash_without_checkpoints(
    db, classroom, teacher, student, monkeypatch
):
    import app.experience.navigation as nav_mod

    client = _client(db, monkeypatch, dev_tools=True)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    ch1 = db.scalar(
        select(Chapter)
        .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None

    unpub = Chapter(course_instance_id=course_id, order_index=99, title="秘密未发布章", stable_id="m3-unpub")
    db.add(unpub)
    db.flush()
    secret_mat = Material(
        course_instance_id=course_id,
        title="未发布章私有讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 9001, "page_no": 1, "title": "S1", "text": "secret"}]},
    )
    db.add(secret_mat)
    db.flush()
    db.add(MaterialChapter(material_id=secret_mat.id, chapter_id=unpub.id, order_index=0, task_role="optional"))
    draft_in_ch1 = Activity(
        id="m3-draft-ch1",
        course_instance_id=course_id,
        chapter_id=ch1.id,
        title="第一章草稿测验",
        kind="practice",
        content={"published": False, "required": False, "practice_kind": "objective"},
    )
    db.add(draft_in_ch1)
    db.commit()

    # An empty checkpoint list needs no course fingerprint.
    hash_calls = 0
    orig_hash = nav_mod.definition_hash

    def counted_hash(session, room_id):
        nonlocal hash_calls
        hash_calls += 1
        return orig_hash(session, room_id)

    monkeypatch.setattr(nav_mod, "definition_hash", counted_hash)

    # Normal dev student overview hides unpublished chapter, unpublished-only material, and draft activity
    dev_res = client.get("/api/dev/experience", params={"classroom_id": cid}, headers=student["headers"])
    assert dev_res.status_code == 200, dev_res.text
    assert hash_calls == 0
    dev_data = dev_res.json()
    assert all(ch["id"] != unpub.id for ch in dev_data["chapters"])
    assert all(m["id"] != secret_mat.id for m in dev_data["materials"])
    assert all(a["id"] != draft_in_ch1.id for a in dev_data["activities"])

    # Teacher preview sees the closed chapter status and the open chapter draft.
    _, preview_headers = _launch_preview(client, cid, teacher["headers"])
    prev_res = client.get("/api/teacher-town/experience", params={"classroom_id": cid}, headers=preview_headers)
    assert prev_res.status_code == 200, prev_res.text
    assert hash_calls == 0
    prev_data = prev_res.json()
    assert any(ch["id"] == unpub.id for ch in prev_data["chapters"])
    assert all(m["id"] != secret_mat.id for m in prev_data["materials"])
    assert any(a["id"] == draft_in_ch1.id for a in prev_data["activities"])


def test_teacher_preview_records_isolated_from_activity_editing_and_archiving(db, classroom, teacher, monkeypatch):
    from app.models import Classroom, KnowledgePoint, PracticeRound
    from fixture_rounds import recorded_round

    client = _client(db, monkeypatch)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    ch1 = db.scalar(
        select(Chapter)
        .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None

    q1, q2 = [
        Question(id=qid, stable_id=qid, course_instance_id=course_id, owner_id=teacher["id"],
                 title=qid, status="ready", kind="boolean", prompt="True?", options=[], samples=[], source={})
        for qid in ("edit-preview-a", "edit-preview-b")
    ]
    db.add_all([q1, q2])
    db.flush()
    db.add_all([
        QuestionSecret(question_id=q1.id, answer={"value": True}, hidden_cases=[]),
        QuestionSecret(question_id=q2.id, answer={"value": False}, hidden_cases=[]),
        QuestionChapter(question_id=q1.id, chapter_id=ch1.id),
        QuestionChapter(question_id=q2.id, chapter_id=ch1.id),
    ])
    teacher_quiz = Activity(
        id="m4-teacher-quiz",
        course_instance_id=course_id,
        chapter_id=ch1.id,
        owner_id=teacher["id"],
        title="教师自建测验",
        kind="assessment",
        content={"published": False, "required": True, "order_index": 20},
    )
    kp = KnowledgePoint(course_instance_id=course_id, chapter_id=ch1.id, title="M4 知识点", stable_id="m4-kp")
    db.add_all([teacher_quiz, kp])
    db.flush()
    kp_practice = Activity(
        id="m4-kp-practice",
        course_instance_id=course_id,
        chapter_id=ch1.id,
        owner_id=teacher["id"],
        title="知识点练习",
        kind="practice",
        content={
            "published": False,
            "required": False,
            "practice_kind": "objective",
            "knowledge_point_ids": [kp.id],
            "practice_rules": {"retry_interval": 1, "goals": [{"knowledge_point_id": kp.id, "total": 1, "by_kind": {}}]},
        },
    )
    db.add(kp_practice)
    db.add(ActivityQuestion(activity_id=teacher_quiz.id, question_id=q1.id, order_index=0))
    db.commit()

    launched, _ = _launch_preview(client, cid, teacher["headers"])
    preview_uid = launched["user"]["id"]

    # An archived preview attempt and a personal practice list both reference the new question set.
    archived_room = Classroom(name="已归档体验班", course_id=course_id, join_code="ARCHM401", status="archived")
    db.add(archived_room)
    db.flush()
    db.add_all([
        AssessmentAttempt(
            user_id=preview_uid,
            classroom_id=archived_room.id,
            activity_id=teacher_quiz.id,
            state="submitted",
            question_ids=[q1.id],
            answers={q1.id: {"answer": True}},
            submission_ids={},
        ),
        Submission(
            id=str(uuid4()),
            user_id=preview_uid,
            classroom_id=archived_room.id,
            activity_id=teacher_quiz.id,
            question_id=q1.id,
            idempotency_key=str(uuid4()),
            mode="submit",
            status="accepted",
            answer=True,
            feedback={},
        ),
    ])
    round_row = recorded_round(
        db, user_id=preview_uid, classroom_id=cid, activity_id=kp_practice.id,
        items=[{"question_id": q2.id, "knowledge_point_id": kp.id}],
    )
    round_id = round_row.id
    db.commit()

    preview_submission = db.scalar(select(Submission).where(Submission.activity_id == teacher_quiz.id))
    preview_submission.status = "running"
    db.commit()
    edit_path = f"/api/teacher/courses/{course_id}/activities/{teacher_quiz.id}/questions"
    assert client.put(edit_path, headers=teacher["headers"], json={"question_ids": [q2.id]}).status_code == 409
    preview_submission.status = "accepted"
    db.commit()
    edit_res = client.put(
        f"/api/teacher/courses/{course_id}/activities/{teacher_quiz.id}/questions",
        headers=teacher["headers"],
        json={"question_ids": [q2.id]},
    )
    assert edit_res.status_code == 200, edit_res.text
    assert edit_res.json()["question_ids"] == [q2.id]

    # The stale attempt is removed, while the overlapping preview round is retired with its history.
    assert db.scalar(select(AssessmentAttempt).where(AssessmentAttempt.activity_id == teacher_quiz.id)) is None
    assert db.get(PracticeRound, round_id, populate_existing=True).status == "abandoned"
