"""Teacher records follow the same published chapter tasks that students see."""
from datetime import timedelta

from app.auth import issue
from app.models import Material, User, now


def test_reading_evidence_and_tasks_match_student_view(client, db, teacher, student, classroom, monkeypatch):
    cid = classroom["id"]
    headers = student["headers"]
    manage = teacher["headers"]
    material = db.get(Material, 186)
    material.kind = "presentation"
    db.commit()
    page = material.content["pages"][0]
    requirement = "/api/teacher/chapters/179/material-tasks/186"
    assert client.put(requirement, headers=manage, json={"task_role": "required", "rule": {"scope": "count", "count": 1}}).status_code == 200
    beat = {"classroom_id": cid, "chapter_id": 179, "material_id": 186, "page_id": page["id"], "sequence": 1, "session_id": "student-reading", "visible": True}
    path = "/api/chapter-tasks/reading/heartbeat"
    start = now()
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start)
    assert client.post(path, headers=headers, json=beat).status_code == 200
    monkeypatch.setattr("app.chapter_tasks.router.now", lambda: start + timedelta(seconds=5))
    end = client.post(path, headers=headers, json={**beat, "visible": False, "sequence": 2})
    assert end.json()["completed"]
    detail = f"/api/teacher/classrooms/{cid}/students/{student['id']}"
    individual = client.get(detail, headers=manage).json()
    assert individual["chapters"] == client.get(f"/api/chapter-tasks?classroom_id={cid}", headers=headers).json()["chapters"]
    first = next(c for c in individual["chapters"] if c["id"] == 179)
    assert next(t for t in first["tasks"] if t.get("material_id") == 186)["completed"]
    reading, = individual["participation"]
    assert (reading["title"], reading["chapter"], reading["read_pages"], reading["read_seconds"]) == (material.title, first["title"], 1, 5)
    overview = client.get(f"/api/teacher/classrooms/{cid}/progress", headers=manage).json()["members"]
    assert overview[0]["completed_tasks"] == sum(t["completed"] for c in individual["chapters"] for t in c["tasks"])
    release = f"/api/teacher/classrooms/{cid}/releases/179"
    assert client.put(release, headers=manage, json={"status": "paused"}).status_code == 200
    paused = client.get(detail, headers=manage).json()
    assert all(c["id"] != 179 for c in paused["chapters"])
    assert paused["participation"] == [reading]


def test_student_details_are_scoped_to_class_and_teacher(client, db, teacher, student, classroom):
    outsider = User(student_id="8000000100009", name="其他教师", role="teacher", password_hash="unused")
    db.add(outsider)
    db.commit()
    foreign = {"Authorization": "Bearer " + issue(db, outsider)["access_token"]}
    for headers in (student["headers"], foreign):
        for endpoint in ("progress", f"students/{student['id']}"):
            assert client.get(f"/api/teacher/classrooms/{classroom['id']}/{endpoint}", headers=headers).status_code == 403
    assert client.get(f"/api/teacher/classrooms/{classroom['id']}/students/{outsider.id}", headers=teacher["headers"]).status_code == 404


def test_classroom_progress_sql_count_is_constant_from_50_to_200_students(client, db, teacher):
    from contextlib import contextmanager
    from sqlalchemy import event
    from app.models import (
        Activity,
        ActivityQuestion,
        AssessmentAttempt,
        Chapter,
        ChapterRelease,
        Classroom,
        CourseInstance,
        Material,
        MaterialChapter,
        MaterialParticipation,
        Membership,
        Question,
        QuestionChapter,
        Submission,
        TownPreviewStudent,
    )

    @contextmanager
    def count_selects():
        sqls: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            if statement.lstrip().upper().startswith("SELECT"):
                sqls.append(statement.strip())

        event.listen(db.bind, "before_cursor_execute", listener)
        try:
            yield sqls
        finally:
            event.remove(db.bind, "before_cursor_execute", listener)

    course = CourseInstance(teacher_id=teacher["id"], name="百人班进度压测", package_id="scale-prog", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="规模班", join_code="scale-prog-join")
    db.add(room)
    db.flush()
    chapters = [Chapter(course_instance_id=course.id, title=f"第{i}章", order_index=i) for i in (1, 2, 3)]
    mat = Material(
        course_instance_id=course.id,
        title="讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 9101, "page_no": 1}]},
    )
    q_prac = Question(id="sp-q-prac", course_instance_id=course.id, title="练习题", kind="boolean", prompt="p", status="ready")
    q_exam = Question(id="sp-q-exam", course_instance_id=course.id, title="测验题", kind="boolean", prompt="e", status="ready")
    db.add_all([*chapters, mat, q_prac, q_exam])
    db.flush()
    for ch in chapters:
        db.add(ChapterRelease(classroom_id=room.id, chapter_id=ch.id, status="published"))
        db.add(MaterialChapter(material_id=mat.id, chapter_id=ch.id, task_role="required", rule={"scope": "all"}))
        db.add_all(
            [
                QuestionChapter(question_id=q_prac.id, chapter_id=ch.id),
                QuestionChapter(question_id=q_exam.id, chapter_id=ch.id),
            ]
        )
        p_id, e_id = f"sp-prac-{ch.id}", f"sp-exam-{ch.id}"
        db.add_all(
            [
                Activity(id=p_id, course_instance_id=course.id, chapter_id=ch.id, title="练习", kind="practice", content={"published": True, "required": True}),
                Activity(id=e_id, course_instance_id=course.id, chapter_id=ch.id, title="测验", kind="assessment", content={"published": True}),
            ]
        )
        db.flush()
        db.add_all(
            [
                ActivityQuestion(activity_id=p_id, question_id=q_prac.id, order_index=0),
                ActivityQuestion(activity_id=e_id, question_id=q_exam.id, order_index=0),
            ]
        )

    preview_user = User(student_id="999000999", name="体验学生", role="student", password_hash="unused")
    db.add(preview_user)
    db.flush()
    db.add(TownPreviewStudent(classroom_id=room.id, teacher_id=teacher["id"], student_user_id=preview_user.id))
    db.add(
        Submission(
            id="sp-preview-sub",
            user_id=preview_user.id,
            classroom_id=room.id,
            activity_id=f"sp-prac-{chapters[0].id}",
            question_id=q_prac.id,
            idempotency_key="sp-preview-sub",
            mode="submit",
            status="accepted",
        )
    )

    def seed_students(start_idx: int, end_idx: int) -> None:
        users = [
            User(student_id=f"20268{idx:05d}", name=f"学生{idx}", role="student", password_hash="unused")
            for idx in range(start_idx, end_idx)
        ]
        db.add_all(users)
        db.flush()
        ch0 = chapters[0]
        p_id, e_id = f"sp-prac-{ch0.id}", f"sp-exam-{ch0.id}"
        rows = []
        for idx, u in enumerate(users, start=start_idx):
            from app.models import TaskStarBest
            rows.extend(TaskStarBest(user_id=u.id, classroom_id=room.id, chapter_id=ch0.id, task_key=key,
                                     task_kind=kind, best_stars=3)
                        for key, kind in ((p_id, "objective"), (f"reading:{ch0.id}:{mat.id}", "reading")))
            rows.append(Membership(user_id=u.id, classroom_id=room.id))
            rows.append(
                MaterialParticipation(
                    user_id=u.id,
                    classroom_id=room.id,
                    chapter_id=ch0.id,
                    material_id=mat.id,
                    evidence={"pages": [9101], "seconds": 15},
                )
            )
            p_sid = f"sp-psub-{idx}"
            e_sid = f"sp-esub-{idx}"
            rows.append(
                Submission(
                    id=p_sid,
                    user_id=u.id,
                    classroom_id=room.id,
                    activity_id=p_id,
                    question_id=q_prac.id,
                    idempotency_key=p_sid,
                    mode="submit",
                    status="accepted",
                )
            )
            rows.append(
                Submission(
                    id=e_sid,
                    user_id=u.id,
                    classroom_id=room.id,
                    activity_id=e_id,
                    question_id=q_exam.id,
                    idempotency_key=e_sid,
                    mode="submit",
                    status="accepted" if idx % 2 == 0 else "wrong_answer",
                )
            )
            rows.append(
                AssessmentAttempt(
                    user_id=u.id,
                    classroom_id=room.id,
                    activity_id=e_id,
                    state="submitted",
                    question_ids=[q_exam.id],
                    submission_ids={q_exam.id: e_sid},
                )
            )
        db.add_all(rows)
        db.commit()

    seed_students(0, 50)
    db.expire_all()
    with count_selects() as sql_50:
        res_50 = client.get(f"/api/teacher/classrooms/{room.id}/progress", headers=teacher["headers"])
    assert res_50.status_code == 200
    body_50 = res_50.json()
    assert len(body_50["members"]) == 50
    assert len(body_50["submissions"]) == 100
    assert all(s["id"] != "sp-preview-sub" for s in body_50["submissions"])
    assert body_50["members"][0]["completed_chapters"] == 1
    assert body_50["members"][0]["completed_tasks"] == 3

    seed_students(50, 200)
    db.expire_all()
    with count_selects() as sql_200:
        res_200 = client.get(f"/api/teacher/classrooms/{room.id}/progress", headers=teacher["headers"])
    assert res_200.status_code == 200
    body_200 = res_200.json()
    assert len(body_200["members"]) == 200
    assert len(body_200["submissions"]) == 400
    assert len(sql_200) == len(sql_50) <= 15, f"SQL grew from {len(sql_50)} (50 students) to {len(sql_200)} (200 students)"


def test_dual_membership_preview_student_excluded_from_both_progress_and_reports(
    client, db, teacher
):
    from app.models import (
        Activity,
        ActivityQuestion,
        AssessmentAttempt,
        Chapter,
        ChapterRelease,
        Classroom,
        CourseInstance,
        Material,
        MaterialChapter,
        MaterialParticipation,
        Membership,
        Question,
        QuestionChapter,
        Submission,
        TownPreviewStudent,
    )

    course = CourseInstance(teacher_id=teacher["id"], name="体验生隔离课", package_id="prev-iso", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="体验生隔离班", join_code="prev-iso-join")
    db.add(room)
    db.flush()
    ch = Chapter(course_instance_id=course.id, title="第一章", order_index=1)
    mat = Material(
        course_instance_id=course.id,
        title="讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": "p1", "page_no": 1}]},
    )
    q = Question(id="prev-iso-q", course_instance_id=course.id, title="判断题", kind="boolean", prompt="p", status="ready")
    db.add_all([ch, mat, q])
    db.flush()
    exam = Activity(
        id="prev-iso-exam",
        course_instance_id=course.id,
        chapter_id=ch.id,
        title="测验",
        kind="assessment",
        content={"published": True},
    )
    db.add_all(
        [
            ChapterRelease(classroom_id=room.id, chapter_id=ch.id, status="published"),
            MaterialChapter(material_id=mat.id, chapter_id=ch.id, task_role="required", rule={"scope": "all"}),
            QuestionChapter(question_id=q.id, chapter_id=ch.id),
            exam,
        ]
    )
    db.flush()
    db.add(ActivityQuestion(activity_id=exam.id, question_id=q.id, order_index=0))

    real_student = User(student_id="2026000011", name="正式学生", role="student", password_hash="unused")
    dual_preview = User(student_id="9999000011", name="双重身份体验生", role="student", password_hash="unused")
    db.add_all([real_student, dual_preview])
    db.flush()
    # Dual identity: has BOTH Membership AND TownPreviewStudent
    db.add_all(
        [
            Membership(user_id=real_student.id, classroom_id=room.id),
            Membership(user_id=dual_preview.id, classroom_id=room.id),
            TownPreviewStudent(classroom_id=room.id, teacher_id=teacher["id"], student_user_id=dual_preview.id),
        ]
    )
    for tag, actor, st in (("real", real_student, "accepted"), ("prev", dual_preview, "wrong_answer")):
        sid = f"prev-iso-sub-{tag}"
        db.add_all(
            [
                MaterialParticipation(
                    user_id=actor.id,
                    classroom_id=room.id,
                    chapter_id=ch.id,
                    material_id=mat.id,
                    evidence={"pages": ["p1"], "seconds": 15},
                ),
                Submission(
                    id=sid,
                    user_id=actor.id,
                    classroom_id=room.id,
                    activity_id=exam.id,
                    question_id=q.id,
                    idempotency_key=sid,
                    mode="submit",
                    status=st,
                ),
                AssessmentAttempt(
                    user_id=actor.id,
                    classroom_id=room.id,
                    activity_id=exam.id,
                    state="submitted",
                    question_ids=[q.id],
                    submission_ids={q.id: sid},
                ),
            ]
        )
    db.commit()

    headers = teacher["headers"]
    prog = client.get(f"/api/teacher/classrooms/{room.id}/progress", headers=headers)
    assert prog.status_code == 200
    prog_body = prog.json()
    assert [m["id"] for m in prog_body["members"]] == [real_student.id]
    assert [s["user_id"] for s in prog_body["submissions"]] == [real_student.id]
    assert prog_body["error_distribution"] == {"accepted": 1}

    det_rep = client.get(f"/api/teacher/classrooms/{room.id}/activity-report", headers=headers).json()
    grd_rep = client.get(f"/api/teacher/classrooms/{room.id}/activity-report?grades=true", headers=headers).json()
    assert [s["id"] for s in det_rep["students"]] == [real_student.id]
    assert [s["id"] for s in grd_rep["students"]] == [real_student.id]
    for col in [*det_rep["activities"], *grd_rep["activities"]]:
        assert str(dual_preview.id) not in col["results"]

    assert client.get(f"/api/teacher/classrooms/{room.id}/students/{dual_preview.id}", headers=headers).status_code == 404
    assert client.get(f"/api/teacher/classrooms/{room.id}/students/{real_student.id}", headers=headers).status_code == 200


def test_student_assessments_matches_grades_report_for_legacy_and_draft_sheets_readonly(
    client, db, teacher
):
    from sqlalchemy import event, func, select
    from app.models import (
        Activity,
        ActivityQuestion,
        AssessmentAttempt,
        Chapter,
        ChapterRelease,
        Classroom,
        CourseInstance,
        Membership,
        Question,
        QuestionChapter,
        Submission,
    )

    course = CourseInstance(teacher_id=teacher["id"], name="成绩口径对齐", package_id="align-sa", package_version="1")
    db.add(course)
    db.flush()
    room = Classroom(course_id=course.id, name="对齐班", join_code="align-sa-join")
    db.add(room)
    db.flush()
    ch = Chapter(course_instance_id=course.id, title="第一章", order_index=1)
    q1 = Question(id="sa-q1", course_instance_id=course.id, title="题1", kind="boolean", prompt="p1", status="ready")
    q2 = Question(id="sa-q2", course_instance_id=course.id, title="题2", kind="boolean", prompt="p2", status="ready")
    db.add_all([ch, q1, q2])
    db.flush()
    db.add(ChapterRelease(classroom_id=room.id, chapter_id=ch.id, status="published"))
    db.add_all(
        [
            QuestionChapter(question_id=q1.id, chapter_id=ch.id),
            QuestionChapter(question_id=q2.id, chapter_id=ch.id),
        ]
    )

    exam_legacy = Activity(id="sa-exam-legacy", course_instance_id=course.id, chapter_id=ch.id, title="A旧完整卷", kind="assessment", content={"published": True})
    exam_draft_legacy = Activity(id="sa-exam-draft-leg", course_instance_id=course.id, chapter_id=ch.id, title="B草稿合并旧卷", kind="assessment", content={"published": True})
    exam_partial = Activity(id="sa-exam-partial", course_instance_id=course.id, chapter_id=ch.id, title="C旧半程卷", kind="assessment", content={"published": True})
    exam_empty_draft = Activity(id="sa-exam-empty-draft", course_instance_id=course.id, chapter_id=ch.id, title="D清空绑定草稿卷", kind="assessment", content={"published": True})
    db.add_all([exam_legacy, exam_draft_legacy, exam_partial, exam_empty_draft])
    db.flush()
    for ex in (exam_legacy, exam_draft_legacy, exam_partial):
        db.add_all(
            [
                ActivityQuestion(activity_id=ex.id, question_id=q1.id, order_index=0),
                ActivityQuestion(activity_id=ex.id, question_id=q2.id, order_index=1),
            ]
        )

    learner = User(student_id="2026000099", name="老记录学生", role="student", password_hash="unused")
    db.add(learner)
    db.flush()
    db.add(Membership(user_id=learner.id, classroom_id=room.id))

    # 1) exam_legacy: NO AssessmentAttempt, complete formal submissions (1 right, 1 wrong -> 50)
    # 2) exam_draft_legacy: AssessmentAttempt(state='draft') + complete formal submissions (2 right -> 100)
    # 3) exam_partial: NO AssessmentAttempt, only 1 of 2 submitted -> draft
    # 4) exam_empty_draft: Current ActivityQuestion binding is empty, old draft has question_ids -> total=0 on both!
    db.add_all(
        [
            AssessmentAttempt(
                id="sa-draft-att",
                user_id=learner.id,
                classroom_id=room.id,
                activity_id=exam_draft_legacy.id,
                state="draft",
                question_ids=[q1.id, q2.id],
                answers={q1.id: {"answer": True}},
            ),
            AssessmentAttempt(
                id="sa-empty-draft-att",
                user_id=learner.id,
                classroom_id=room.id,
                activity_id=exam_empty_draft.id,
                state="draft",
                question_ids=[q1.id, q2.id],
                answers={q1.id: {"answer": False}},
            ),
        ]
    )
    db.add_all(
        [
            Submission(id="sa-s1", user_id=learner.id, classroom_id=room.id, activity_id=exam_legacy.id, question_id=q1.id, idempotency_key="sa-s1", mode="submit", status="accepted"),
            Submission(id="sa-s2", user_id=learner.id, classroom_id=room.id, activity_id=exam_legacy.id, question_id=q2.id, idempotency_key="sa-s2", mode="submit", status="wrong_answer"),
            Submission(id="sa-s3", user_id=learner.id, classroom_id=room.id, activity_id=exam_draft_legacy.id, question_id=q1.id, idempotency_key="sa-s3", mode="submit", status="accepted"),
            Submission(id="sa-s4", user_id=learner.id, classroom_id=room.id, activity_id=exam_draft_legacy.id, question_id=q2.id, idempotency_key="sa-s4", mode="submit", status="accepted"),
            Submission(id="sa-s5", user_id=learner.id, classroom_id=room.id, activity_id=exam_partial.id, question_id=q1.id, idempotency_key="sa-s5", mode="submit", status="accepted"),
        ]
    )
    db.commit()

    writes: list[str] = []

    def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            writes.append(statement.strip())

    event.listen(db.bind, "before_cursor_execute", listener)
    try:
        rec = client.get(f"/api/teacher/classrooms/{room.id}/students/{learner.id}", headers=teacher["headers"])
    finally:
        event.remove(db.bind, "before_cursor_execute", listener)
    assert rec.status_code == 200, rec.text
    assert writes == []
    assert db.scalar(select(func.count()).select_from(AssessmentAttempt).where(AssessmentAttempt.classroom_id == room.id)) == 2

    by_aid = {item["activity_id"]: item for item in rec.json()["assessments"]}
    grades_report = client.get(
        f"/api/teacher/classrooms/{room.id}/activity-report?grades=true", headers=teacher["headers"]
    ).json()
    report_by_aid = {col["id"]: col["results"][str(learner.id)] for col in grades_report["activities"]}

    assert set(by_aid) == {exam_draft_legacy.id, exam_empty_draft.id}
    assert len(report_by_aid) == 4
    assert all(report_by_aid[aid]["score"] is None for aid in (exam_legacy.id, exam_partial.id))
    assert (by_aid[exam_draft_legacy.id]["status"], by_aid[exam_draft_legacy.id]["score"]) == ("draft", None)
    assert (by_aid[exam_empty_draft.id]["status"], by_aid[exam_empty_draft.id]["total"], by_aid[exam_empty_draft.id]["score"]) == ("draft", 0, None)

    for aid, item in by_aid.items():
        rep = report_by_aid[aid]
        assert item["status"] == rep["assessment_status"]
        assert item["score"] == rep["score"]
        assert item["correct_count"] == rep["correct_count"]
        assert item["total"] == rep["total"]
