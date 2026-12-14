"""Verify enriched course insights breakdown and student submission question metadata."""
from fixture_rounds import recorded_round
from sqlalchemy import event
from app.integration_models import AssistantSession
from app.models import (
    Activity,
    ActivityQuestion,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    Material,
    MaterialChapter,
    MaterialParticipation,
    Question,
    QuestionChapter,
    Submission,
)


def test_course_insights_breakdown_and_student_record_titles(client, db, teacher, student, admin_account):
    headers = teacher["headers"]
    course = client.post("/api/teacher/courses", headers=headers, json={"name": "Python程序设计"}).json()
    cid = course["id"]
    room = client.post(f"/api/teacher/courses/{cid}/classrooms", headers=headers, json={"name": "软件一班"}).json()
    room_id = room["id"]

    assert client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": room["join_code"]}).status_code == 200
    chapter = Chapter(course_instance_id=cid, stable_id="ch-1", title="第一章 变量与表达式", order_index=1)
    db.add(chapter)
    db.flush()
    db.add(ChapterRelease(classroom_id=room_id, chapter_id=chapter.id, status="published"))

    material = Material(
        course_instance_id=cid,
        stable_id="mat-1",
        title="变量入门讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": "p1", "page_no": 1}, {"id": "p2", "page_no": 2}]},
    )
    db.add(material)
    db.flush()
    db.add(MaterialChapter(material_id=material.id, chapter_id=chapter.id, task_role="required", rule={"scope": "all"}))

    q1 = Question(
        id="q- analytics-1",
        course_instance_id=cid,
        stable_id="q1",
        title="合法标识符判断",
        kind="single_choice",
        status="ready",
        prompt="下列哪个是合法变量名？",
        options=["a_1", "1_a"],
    )
    db.add(q1)
    db.flush()
    db.add(QuestionChapter(question_id=q1.id, chapter_id=chapter.id))

    practice = Activity(
        id="act-prac-1",
        course_instance_id=cid,
        stable_id="prac-1",
        chapter_id=chapter.id,
        title="标识符巩固练习",
        kind="practice",
        content={"practice_kind": "objective", "required": True, "published": True},
    )
    exam = Activity(
        id="act-exam-1",
        course_instance_id=cid,
        stable_id="exam-1",
        chapter_id=chapter.id,
        title="第一章测验",
        kind="assessment",
        content={"published": True},
    )
    db.add_all([practice, exam])
    db.flush()
    db.add_all([
        ActivityQuestion(activity_id=practice.id, question_id=q1.id, order_index=0),
        ActivityQuestion(activity_id=exam.id, question_id=q1.id, order_index=0),
    ])

    uid = student["id"]
    from app.models import TaskStarBest
    db.add(TaskStarBest(user_id=uid, classroom_id=room_id, chapter_id=chapter.id,
                        task_key=f"reading:{chapter.id}:{material.id}", task_kind="reading", best_stars=3))
    db.add(
        MaterialParticipation(
            user_id=uid,
            classroom_id=room_id,
            chapter_id=chapter.id,
            material_id=material.id,
            evidence={"pages": ["p1", "p2"], "seconds": 60},
        )
    )
    sub_wrong = Submission(
        id="sub-wrong",
        user_id=uid,
        classroom_id=room_id,
        activity_id=practice.id,
        question_id=q1.id,
        idempotency_key="k1",
        mode="submit",
        status="wrong_answer",
        answer="1_a",
        feedback={},
    )
    sub_exam = Submission(
        id="sub-exam",
        user_id=uid,
        classroom_id=room_id,
        activity_id=exam.id,
        question_id=q1.id,
        idempotency_key="k2",
        mode="submit",
        status="accepted",
        answer="a_1",
        feedback={},
    )
    db.add_all([
        sub_wrong,
        sub_exam,
        recorded_round(db,
            user_id=uid,
            classroom_id=room_id,
            activity_id=practice.id,
            items=[{"knowledge_point_id": 1, "question_id": q1.id, "kind": "single_choice", "status": "wrong", "appended": True}],
        ),
        AssessmentAttempt(
            id="att-1",
            user_id=uid,
            classroom_id=room_id,
            activity_id=exam.id,
            state="submitted",
            question_ids=[q1.id],
            answers={q1.id: {"answer": "a_1"}},
            submission_ids={q1.id: sub_exam.id},
        ),
        AssistantSession(
            user_id=uid,
            classroom_id=room_id,
            material_id=material.id,
            messages=[{"role": "user", "content": "变量命名区分大小写吗？"}, {"role": "assistant", "content": "区分。"}],
        ),
    ])
    db.commit()

    statements = []

    def capture(_conn, _cursor, sql, *_):
        if "assistant_sessions.messages" in sql:
            statements.append(sql)

    event.listen(db.bind, "before_cursor_execute", capture)
    try:
        insights = client.get(f"/api/teacher/courses/{cid}/insights", headers=headers)
    finally:
        event.remove(db.bind, "before_cursor_execute", capture)
    assert insights.status_code == 200, insights.text
    assert len(statements) == 1 and "assistant_sessions.runtime" not in statements[0]
    payload = insights.json()
    assert payload["assistant"] == {"learning": {"messages": 2, "sessions": 1}, "practice": {"messages": 0, "sessions": 0}}
    assert payload["active_students"] == 1
    assert payload["assistant_students"] == 1
    assert payload["totals"]["chapters"] == 1
    assert payload["assessment_summary"]["average_score"] == 100.0
    chapter_row = payload["chapters"][0]
    assert chapter_row["threshold_stars"] == 4 and chapter_row["required_max_stars"] == 6
    assert chapter_row["average_stars"] == 3 and chapter_row["unlocked_boss_count"] == 0
    assert payload["chapters"][0]["stages"]["reading"]["completed"] == 1
    assert payload["chapters"][0]["stages"]["assessment"]["completed"] == 1
    assert payload["classrooms"][0]["name"] == "软件一班"
    assert payload["classrooms"][0]["average_score"] == 100.0
    assert payload["difficult_questions"][0]["title"] == "合法标识符判断"
    assert payload["difficult_questions"][0]["failed_attempts"] == 1
    assert payload["difficult_questions"][0]["appended_count"] == 1
    assert payload["assistant_hotspots"][0]["title"] == "变量入门讲义"
    assert payload["assistant_hotspots"][0]["messages"] == 2
    assert payload["assistant_hotspots"][0]["questions"] == 1
    assert payload["assistant_questions"] == {"learning": 1, "practice": 0, "total": 1}
    assert payload["classrooms"][0]["assistant_questions"] == 1
    assert payload["attention_students"]["total"] == 1
    assert payload["attention_students"]["below_threshold"] == 1
    assert payload["attention_students"]["not_started"] == 0
    assert payload["attention_students"]["items"][0]["user_id"] == uid
    assert payload["attention_students"]["items"][0]["reason"] == "below_threshold"
    assert payload["attention_students"]["items"][0]["required_completed"] == 2
    assert payload["attention_students"]["items"][0]["required_total"] == 3

    # The dashboard must count the graded exam and earned reading star only.
    overview = client.get("/api/admin/overview", headers=admin_account["headers"]).json()["items"][0]
    assert (overview["task_completed"], overview["task_total"]) == (2, 3)
    assert payload["attention_students"]["items"][0]["below_threshold_chapters"] == 1

    details = client.get(f"/api/teacher/classrooms/{room_id}/activity-report", headers=headers).json()
    assert details["open_chapters"] == 1 and details["total_chapters"] == 1
    prac_row = next(a for a in details["activities"] if a["id"] == practice.id)
    assert prac_row["in_progress"] == 1
    practice_result = prac_row["results"][str(uid)]
    assert practice_result["rounds_count"] == 1 and practice_result["first_round_accuracy"] is None
    assert practice_result["stars"] == 0 and prac_row["star_distribution"] == [1, 0, 0, 0]

    record = client.get(f"/api/teacher/classrooms/{room_id}/students/{uid}", headers=headers).json()
    assert record["submissions"][0]["question_title"] == "合法标识符判断"
    assert record["submissions"][0]["activity_title"] == "标识符巩固练习"

    release = db.get(ChapterRelease, (room_id, chapter.id))
    release.status = "paused"
    db.commit()
    paused = client.get(f"/api/teacher/classrooms/{room_id}/activity-report", headers=headers).json()
    chapter_row = paused["chapter_stars"][0]
    assert not chapter_row["opened"] and chapter_row["boss_count"] == 1
    assert chapter_row["threshold_stars"] == 4 and chapter_row["required_max_stars"] == 6
    result = paused["student_chapter_stars"][str(uid)][0]
    assert result["earned_stars"] == 3 and not result["boss_unlocked"]


def test_course_insights_attention_students_ranking_and_empty_when_on_track(client, db, teacher):
    from app.models import Membership, TaskStarBest, User

    headers = teacher["headers"]
    course = client.post("/api/teacher/courses", headers=headers, json={"name": "督学测试课"}).json()
    cid = course["id"]
    room = client.post(f"/api/teacher/courses/{cid}/classrooms", headers=headers, json={"name": "一班"}).json()
    room_id = room["id"]

    chapter = Chapter(course_instance_id=cid, stable_id="ch-att", title="第一章 入门", order_index=1)
    db.add(chapter)
    db.flush()
    db.add(ChapterRelease(classroom_id=room_id, chapter_id=chapter.id, status="published"))

    mat = Material(
        course_instance_id=cid,
        stable_id="mat-att",
        title="入门讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": "p1", "page_no": 1}]},
    )
    db.add(mat)
    db.flush()
    db.add(MaterialChapter(material_id=mat.id, chapter_id=chapter.id, task_role="required", rule={"scope": "all"}))

    exam = Activity(
        id="att-exam-1",
        course_instance_id=cid,
        stable_id="att-exam",
        chapter_id=chapter.id,
        title="第一章测验",
        kind="assessment",
        content={"published": True},
    )
    q1 = Question(
        id="att-q-1",
        course_instance_id=cid,
        stable_id="att-q1",
        title="入门题",
        kind="single_choice",
        status="ready",
        prompt="1+1=?",
        options=["2", "3"],
    )
    db.add_all([exam, q1])
    db.flush()
    db.add(ActivityQuestion(activity_id=exam.id, question_id=q1.id, order_index=0))

    s_idle = User(name="未开始生", student_id="2026101", role="student", password_hash="unused")
    s_below = User(name="未达门槛生", student_id="2026102", role="student", password_hash="unused")
    s_lag = User(name="缺测验生", student_id="2026103", role="student", password_hash="unused")
    s_ok = User(name="全通关生", student_id="2026104", role="student", password_hash="unused")
    db.add_all([s_idle, s_below, s_lag, s_ok])
    db.flush()
    for st in (s_idle, s_below, s_lag, s_ok):
        db.add(Membership(classroom_id=room_id, user_id=st.id))

    # s_below: active via material participation, 1 star (< threshold 2)
    db.add(MaterialParticipation(user_id=s_below.id, classroom_id=room_id, chapter_id=chapter.id, material_id=mat.id, evidence={"pages": ["p1"], "seconds": 10}))
    db.add(TaskStarBest(user_id=s_below.id, classroom_id=room_id, chapter_id=chapter.id, task_key=f"reading:{chapter.id}:{mat.id}", task_kind="reading", best_stars=1))

    # s_lag: active, 3 stars (>= threshold 2), but did not take exam
    db.add(MaterialParticipation(user_id=s_lag.id, classroom_id=room_id, chapter_id=chapter.id, material_id=mat.id, evidence={"pages": ["p1"], "seconds": 30}))
    db.add(TaskStarBest(user_id=s_lag.id, classroom_id=room_id, chapter_id=chapter.id, task_key=f"reading:{chapter.id}:{mat.id}", task_kind="reading", best_stars=3))

    # s_ok: active, 3 stars + graded exam
    db.add(MaterialParticipation(user_id=s_ok.id, classroom_id=room_id, chapter_id=chapter.id, material_id=mat.id, evidence={"pages": ["p1"], "seconds": 30}))
    db.add(TaskStarBest(user_id=s_ok.id, classroom_id=room_id, chapter_id=chapter.id, task_key=f"reading:{chapter.id}:{mat.id}", task_kind="reading", best_stars=3))
    sub_ok = Submission(id="att-sub-ok", user_id=s_ok.id, classroom_id=room_id, activity_id=exam.id, question_id=q1.id, idempotency_key="att-k-ok", mode="submit", status="accepted", answer="2", feedback={})
    db.add(sub_ok)
    db.flush()
    db.add(AssessmentAttempt(id="att-attempt-ok", user_id=s_ok.id, classroom_id=room_id, activity_id=exam.id, state="submitted", question_ids=[q1.id], answers={q1.id: {"answer": "2"}}, submission_ids={q1.id: sub_ok.id}))
    db.commit()

    payload = client.get(f"/api/teacher/courses/{cid}/insights", headers=headers).json()
    att = payload["attention_students"]
    assert (att["total"], att["not_started"], att["below_threshold"], att["lagging"]) == (3, 1, 1, 1)
    assert [(it["name"], it["reason"]) for it in att["items"]] == [
        ("未开始生", "not_started"),
        ("未达门槛生", "below_threshold"),
        ("缺测验生", "lagging"),
    ]
