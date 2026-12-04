from uuid import uuid4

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
    MaterialChapter,
    MaterialParticipation,
    Question,
    QuestionChapter,
    QuestionSecret,
    Submission,
    WorldFlag,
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


def test_teacher_preview_demo_pass_unpublished_chapter_and_draft_activity(db, classroom, teacher, student, monkeypatch):
    client = _client(db, monkeypatch, dev_tools=True)
    cid = classroom["id"]
    course_id = classroom["course_id"]

    # Create an unpublished chapter and a draft activity inside it
    unpub_chapter = Chapter(
        course_instance_id=course_id,
        order_index=9,
        title="未发布演示章",
        stable_id="ch-unpub-demo",
    )
    db.add(unpub_chapter)
    db.flush()
    draft_act = Activity(
        id="draft-demo-practice",
        course_instance_id=course_id,
        chapter_id=unpub_chapter.id,
        title="草稿练习活动",
        kind="practice",
        content={"published": False, "required": True, "practice_kind": "objective"},
    )
    db.add(draft_act)
    db.add(QuestionChapter(question_id="ch1-computation", chapter_id=unpub_chapter.id))
    db.add(ActivityQuestion(activity_id=draft_act.id, question_id="ch1-computation", order_index=0))
    # Lock ch1-assessment behind required reading/practice by requiring chapter 1 material
    ch1_quiz = db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.kind == "assessment"))
    assert ch1_quiz is not None
    ch1_mat_link = db.scalar(select(MaterialChapter).where(MaterialChapter.chapter_id == ch1_quiz.chapter_id))
    assert ch1_mat_link is not None
    ch1_mat_link.required = True
    db.add(MaterialChapter(material_id=ch1_mat_link.material_id, chapter_id=unpub_chapter.id, required=True))
    db.commit()

    _, preview_headers = _launch_preview(client, cid, teacher["headers"])

    # Normal dev student cannot use teacher-only demo endpoints or jump to unpublished chapter
    assert client.post(
        "/api/dev/experience/demo-pass",
        json={"classroom_id": cid, "enabled": True},
        headers=student["headers"],
    ).status_code == 403
    assert client.post(
        "/api/teacher-town/experience/demo-pass",
        json={"classroom_id": cid, "enabled": True},
        headers=student["headers"],
    ).status_code == 403
    assert client.post(
        "/api/dev/experience/chapter",
        json={"classroom_id": cid, "chapter_id": unpub_chapter.id},
        headers=student["headers"],
    ).status_code == 403

    assert client.post(
        "/api/teacher-town/experience/reset-activity", headers=student["headers"],
        json={"classroom_id": cid, "activity_id": draft_act.id},
    ).status_code == 403

    # Teacher preview can jump directly into unpublished chapter even before demo pass
    jumped = client.post(
        "/api/teacher-town/experience/chapter",
        json={"classroom_id": cid, "chapter_id": unpub_chapter.id, "landmark": "crystal_pillar"},
        headers=preview_headers,
    )
    assert jumped.status_code == 200, jumped.text
    assert jumped.json()["chapter_id"] == unpub_chapter.id
    assert jumped.json()["world"]["current_chapter_id"] == unpub_chapter.id

    # Chapter tasks include draft activity marked as draft_preview with required=False
    tasks_res = client.get(f"/api/chapter-tasks?classroom_id={cid}", headers=preview_headers)
    assert tasks_res.status_code == 200, tasks_res.text
    unpub_task_chapter = next(ch for ch in tasks_res.json()["chapters"] if ch["id"] == unpub_chapter.id)
    draft_task = next(t for t in unpub_task_chapter["tasks"] if t.get("activity_id") == draft_act.id)
    assert draft_task["draft_preview"] is True
    assert draft_task["required"] is False
    assert draft_task["locked"] is False
    assert draft_task["lock_reason"] and "demo_bypassed" not in draft_task

    # Teacher preview can open draft activity; normal student gets 403
    assert client.get(f"/api/activities/{draft_act.id}?classroom_id={cid}", headers=preview_headers).status_code == 200
    assert client.get(f"/api/activities/{draft_act.id}?classroom_id={cid}", headers=student["headers"]).status_code == 403

    # Quiz in chapter 1 is locked before demo pass
    assert client.get(f"/api/activities/{ch1_quiz.id}?classroom_id={cid}", headers=preview_headers).status_code == 403

    # Enable demo pass: unlocks quiz and all course chapters WITHOUT writing any fake evidence
    enabled = client.post(
        "/api/teacher-town/experience/demo-pass",
        json={"classroom_id": cid, "enabled": True},
        headers=preview_headers,
    )
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["demo_pass"] is True
    assert enabled.json()["world"]["demo_pass"] is True
    assert unpub_chapter.id in enabled.json()["world"]["unlocked_chapter_ids"]

    quiz_res = client.get(f"/api/activities/{ch1_quiz.id}?classroom_id={cid}", headers=preview_headers)
    assert quiz_res.status_code == 200, quiz_res.text
    assert db.scalar(select(MaterialParticipation).where(MaterialParticipation.classroom_id == cid)) is None
    assert db.scalar(select(Submission).where(Submission.classroom_id == cid)) is None

    # Turn demo pass off -> real locks immediately return
    disabled = client.post(
        "/api/teacher-town/experience/demo-pass",
        json={"classroom_id": cid, "enabled": False},
        headers=preview_headers,
    )
    assert disabled.status_code == 200 and disabled.json()["demo_pass"] is False
    assert client.get(f"/api/activities/{ch1_quiz.id}?classroom_id={cid}", headers=preview_headers).status_code == 403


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
    db.add(MaterialParticipation(user_id=preview_uid, classroom_id=cid, chapter_id=ch1_quiz.chapter_id, material_id=1, evidence={"pages": [1]}))
    db.commit()
    sub_practice = client.post(
        "/api/submissions",
        headers=preview_headers,
        json={
            "classroom_id": cid,
            "activity_id": "ch1-practice",
            "question_id": "ch1-computation",
            "answer": True,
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
    assert db.get(MaterialParticipation, (preview_uid, cid, ch1_quiz.chapter_id, 1)) is not None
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


def test_demo_pass_off_from_unpublished_chapter_indoors_relocates_to_open_chapter(db, classroom, teacher, monkeypatch):
    from app.models import PlayerPosition

    client = _client(db, monkeypatch)
    cid = classroom["id"]
    course_id = classroom["course_id"]
    ch1 = db.scalar(
        select(Chapter)
        .where(Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None
    unpub_ch3 = Chapter(
        course_instance_id=course_id,
        order_index=30,
        title="未发布第三章",
        stable_id="m0-unpub-ch3",
    )
    db.add(unpub_ch3)
    db.commit()

    launched, preview_headers = _launch_preview(client, cid, teacher["headers"])
    preview_uid = launched["user"]["id"]

    # Enable demo_pass -> travel via chapter-travel to unpublished ch3 -> warp indoors into library
    assert client.post(
        "/api/teacher-town/experience/demo-pass",
        headers=preview_headers,
        json={"classroom_id": cid, "enabled": True},
    ).status_code == 200
    traveled = client.post(
        "/api/world/chapter-travel",
        headers=preview_headers,
        json={"classroom_id": cid, "mode": "map_teleport", "target_chapter_id": unpub_ch3.id},
    )
    assert traveled.status_code == 200 and traveled.json()["current_chapter_id"] == unpub_ch3.id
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
    assert reset.json()["world"]["current_chapter_id"] == unpub_ch3.id
    assert reset.json()["world"]["player"] == warped.json()["world"]["player"]

    # Turn demo_pass OFF -> must clear stage_override and return safely to open ch1 town_hub
    off = client.post(
        "/api/teacher-town/experience/demo-pass",
        headers=preview_headers,
        json={"classroom_id": cid, "enabled": False},
    )
    assert off.status_code == 200, off.text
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


def test_dev_overview_hides_unpublished_catalog_and_skips_definition_hash_without_checkpoints(
    db, classroom, teacher, student, monkeypatch
):
    from app.models import Material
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
    db.add(MaterialChapter(material_id=secret_mat.id, chapter_id=unpub.id, order_index=0, required=False))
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

    # Teacher preview still sees unpublished chapter, material, and draft activity
    _, preview_headers = _launch_preview(client, cid, teacher["headers"])
    prev_res = client.get("/api/teacher-town/experience", params={"classroom_id": cid}, headers=preview_headers)
    assert prev_res.status_code == 200, prev_res.text
    assert hash_calls == 0
    prev_data = prev_res.json()
    assert any(ch["id"] == unpub.id for ch in prev_data["chapters"])
    assert any(m["id"] == secret_mat.id for m in prev_data["materials"])
    assert any(a["id"] == draft_in_ch1.id for a in prev_data["activities"])


def test_teacher_preview_records_isolated_from_activity_editing_and_archiving(db, classroom, teacher, monkeypatch):
    from app.models import Classroom, KnowledgePoint, PracticeSession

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
        PracticeSession(
            user_id=preview_uid,
            classroom_id=cid,
            activity_id=kp_practice.id,
            items=[{"question_id": q2.id, "knowledge_point_id": kp.id, "kind": "boolean", "status": "unanswered", "appended": False}],
        ),
    ])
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

    # Stale preview AssessmentAttempt and overlapping preview PracticeSession were cleaned up automatically
    assert db.scalar(select(AssessmentAttempt).where(AssessmentAttempt.activity_id == teacher_quiz.id)) is None
    assert db.get(PracticeSession, (preview_uid, cid, kp_practice.id)) is None
