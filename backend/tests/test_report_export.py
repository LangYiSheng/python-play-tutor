"""Round-trip the teacher's downloads against real class-scoped assessment and task evidence."""

import csv
import io
import re
from typing import Any
from urllib.parse import unquote

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from openpyxl import load_workbook
from sqlalchemy.orm import Session

from fixture_rounds import recorded_round
from app.auth import issue
from app.course_content.report_export import csv_bytes
from app.models import (
    Activity, ActivityQuestion, AssessmentAttempt, Chapter, ChapterRelease, Material, MaterialChapter,
    MaterialParticipation, Membership, Question, QuestionChapter, Submission, User,
)


@pytest.fixture
def report_room(client: TestClient, db: Session, teacher: dict[str, Any]) -> int:
    headers = teacher["headers"]
    course = client.post("/api/teacher/courses", headers=headers, json={"name": "程序设计"}).json()["id"]
    room = client.post(f"/api/teacher/courses/{course}/classrooms", headers=headers, json={"name": "导出/测试班"}).json()["id"]
    chapter = Chapter(course_instance_id=course, stable_id="export-ch", title="第一章", order_index=1)
    db.add(chapter)
    db.flush()
    db.add(ChapterRelease(classroom_id=room, chapter_id=chapter.id, status="published"))
    material = Material(course_instance_id=course, stable_id="doc", title="讲义", kind="pdf", status="ready",
                        content={"pages": [{"id": "p1", "page_no": 1}, {"id": "p2", "page_no": 2}]})
    db.add(material)
    db.flush()
    db.add(MaterialChapter(material_id=material.id, chapter_id=chapter.id, task_role="required", rule={"scope": "all"}))
    question = Question(id="export-q", course_instance_id=course, stable_id="q", title="判断题",
                        kind="single_choice", prompt="选择合法变量名", status="ready", options=["a_1", "1_a"])
    db.add(question)
    db.flush()
    db.add(QuestionChapter(question_id=question.id, chapter_id=chapter.id))
    for key, title in [("e1", "测验一"), ("e2", "测验二"), ("p", "练习")]:
        db.add(Activity(id=key, course_instance_id=course, chapter_id=chapter.id, stable_id=key, title=title,
                        kind="practice" if key == "p" else "assessment",
                        content={"practice_kind": "objective", "required": False} if key == "p" else {}))
        db.flush()
        db.add(ActivityQuestion(activity_id=key, question_id=question.id, order_index=0))

    for i, (name, e1, e2) in enumerate([("=甲,一", "accepted", "queued"), ("乙", "wrong_answer", "wrong_answer"),
                                       ("丙", "infrastructure_error", None), ("历史", "accepted", None)], 1):
        student = User(student_id=f"{i:08}", name=name, role="student", password_hash="unused")
        db.add(student)
        db.flush()
        if i < 4:
            db.add(Membership(user_id=student.id, classroom_id=room))
        for aid, status in [("e1", e1), ("e2", e2)]:
            if not status:
                continue
            sid = f"export-{aid}-{i}"
            db.add(Submission(id=sid, user_id=student.id, classroom_id=room, activity_id=aid, question_id=question.id,
                              idempotency_key=sid, mode="submit", status=status))
            db.add(AssessmentAttempt(user_id=student.id, classroom_id=room, activity_id=aid, state="submitted",
                                     question_ids=[question.id], submission_ids={question.id: sid}))
        if i in {1, 2}:
            from app.models import TaskStarBest
            db.add(TaskStarBest(classroom_id=room, user_id=student.id, chapter_id=chapter.id,
                                task_key=f"reading:{chapter.id}:{material.id}", task_kind="reading", best_stars=1 if i == 1 else 3))
            if i == 1:
                db.add(TaskStarBest(classroom_id=room, user_id=student.id, chapter_id=chapter.id,
                                    task_key="p", task_kind="objective", best_stars=3))
            db.add(MaterialParticipation(user_id=student.id, classroom_id=room, chapter_id=chapter.id, material_id=material.id,
                                         evidence={"pages": ["p1"] if i == 1 else ["p1", "p2"], "seconds": 32}))
        if i == 1:
            db.add(Submission(user_id=student.id, classroom_id=room, activity_id="p", question_id=question.id,
                              idempotency_key="export-p", mode="submit", status="accepted"))
            db.add(recorded_round(db, user_id=student.id, classroom_id=room, activity_id="p",
                                   items=[{"question_id": question.id, "appended": True}]))
        if i == 2:
            db.add(recorded_round(db, user_id=student.id, classroom_id=room, activity_id="p",
                                   items=[{"question_id": question.id, "appended": False}]))
    db.commit()
    return room


@pytest.mark.parametrize("archived", [False, True])
def test_downloads(client: TestClient, report_room: int, teacher: dict[str, Any], archived: bool) -> None:
    path = f"/api/teacher/classrooms/{report_room}"
    headers = teacher["headers"]
    if archived:
        assert client.post(path + "/archive", headers=headers).status_code == 200
    report = client.get(path + "/activity-report", headers=headers).json()
    assert (report["classroom_name"], report["course_name"], report["classroom_status"]) == (
        "导出/测试班", "程序设计", "archived" if archived else "active")

    def download(kind: str, fmt: str, view: str, title: str) -> Response:
        result = client.get(path + "/activity-report/export", params={"kind": kind, "fmt": fmt, "view": view}, headers=headers)
        assert result.status_code == 200, result.text[:240] if not result.is_success else ""
        disposition = result.headers["content-disposition"]
        assert disposition.startswith('attachment; filename="')
        name = unquote(disposition.split("filename*=UTF-8''")[1])
        assert re.fullmatch(rf"{title}-导出-测试班{'（已归档）' if archived else ''}-\d{{8}}\.{fmt}", name)
        return result

    grades = load_workbook(io.BytesIO(download("grades", "xlsx", "matrix", "学生成绩").content))
    assert grades.sheetnames == ["学生成绩单", "测验统计汇总"]
    sheet = grades.worksheets[0]
    assert sheet.freeze_panes == "C2" and sheet["A1"].font.bold
    assert (sheet["A2"].value, sheet["A2"].data_type, sheet["A2"].number_format) == ("00000001", "s", "@")
    assert (sheet["B2"].value, sheet["B2"].data_type) == ("=甲,一", "s")
    assert list(sheet.values)[1:] == [
        ("00000001", "=甲,一", "在班", 2, 2, 100, 100, "待判定"), ("00000002", "乙", "在班", 2, 2, 0, 0, 0),
        ("00000003", "丙", "在班", 1, 2, None, "评测异常", "未交"), ("00000004", "历史", "已离班", 1, 2, 100, 100, "未交"),
    ]
    summary = {row[0]: row[1:] for row in grades.worksheets[1].values}
    assert summary["班级状态"][0] == ("已归档" if archived else "在教")
    assert summary["全部测验（个人均分）"] == (None, 5, 6, 83, 2, 50, 50, 100, 0, 1, 50, 1, 1, 1, 1, 0)
    assert summary["测验一"] == ("第一章", 3, 3, 100, 2, 50, 50, 100, 0, 1, 50, 1, 0, 1, 0, 0)
    assert summary["测验二"] == ("第一章", 2, 3, 67, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0)
    grades.close()

    details = load_workbook(io.BytesIO(download("details", "xlsx", "matrix", "任务点明细").content))
    assert details.sheetnames == ["学生任务矩阵", "任务点完成汇总"]
    matrix = details.worksheets[0]
    assert matrix.freeze_panes == "C2" and matrix["A2"].number_format == "@"
    table = list(matrix.values)
    row = dict(zip(table[0], table[1], strict=True))
    assert row["开放必做总数"] == 3 and row["开放必做已完成"] == 2 and row["开放必做完成率(%)"] == 67
    assert row["全部任务已完成"] == 3
    assert row["[资料阅读/必做] 第一章 · 讲义"] == "1/3★"
    assert row["[客观练习/选做] 第一章 · 练习"] == "3/3★"
    assert "0/3★" in table[2] and "3/3★" in table[2]
    assert "100 分" in table[1] and "待判定" in table[1]
    assert "未开始" in table[3] and "评测异常" in table[3] and "未交" in table[3]
    summary_values = list(details.worksheets[1].values)
    assert next(r[1] for r in summary_values if r[0] == "开放必做整体完成率(%)") == 56
    assert next(r for r in summary_values if r[1] == "练习")[:14] == ("第一章", "练习", "客观练习", "选做", "已开放", 1, 1, 1, 33, None, 2, 0, 0, 1)
    details.close()

    for kind, view, title in [("grades", "matrix", "学生成绩"), ("details", "matrix", "学生任务矩阵"), ("details", "summary", "任务点汇总")]:
        result = download(kind, "csv", view, title)
        assert result.content.startswith(b"\xef\xbb\xbf") and result.content.endswith(b"\r\n")
        assert b"\n" not in result.content.replace(b"\r\n", b"")
        rows = list(csv.reader(io.StringIO(result.content.decode("utf-8-sig"), newline="")))
        if view == "summary":
            assert rows[0][:3] == ["章节", "任务点名称", "类型"]
            assert next(r for r in rows if r[1] == "测验一")[5:10] == ["2", "1", "0", "67", "50.0"]
        else:
            assert rows[1][:3] == ["00000001", "'=甲,一", "在班"]
            if kind == "grades":
                assert rows[1][3:] == ["2", "2", "100.0", "100", "待判定"]
            else:
                assert "3/3★" in rows[1]


def test_export_authorization_and_historical_population(client: TestClient, db: Session, report_room: int,
                                                        teacher: dict[str, Any], student: dict[str, Any]) -> None:
    other = User(student_id="90010000", name="其他教师", role="teacher", password_hash="unused")
    db.add(other)
    db.flush()
    other_headers = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    for membership in db.query(Membership).filter_by(classroom_id=report_room):
        db.delete(membership)
    db.commit()
    path = f"/api/teacher/classrooms/{report_room}"
    for archived in [False, True]:
        if archived:
            assert client.post(path + "/archive", headers=teacher["headers"]).status_code == 200
        for headers in [student["headers"], other_headers]:
            for kind in ["grades", "details"]:
                assert client.get(path + "/activity-report/export", params={"kind": kind}, headers=headers).status_code == 403
    data = client.get(path + "/activity-report/export", headers=teacher["headers"])
    assert data.status_code == 200
    book = load_workbook(io.BytesIO(data.content))
    by_label = {r[0]: r[1:] for r in book.worksheets[1].values}
    assert by_label["在班学生数"][0] == 0 and by_label["统计学生总数"][0] == 4
    assert by_label["全部测验（个人均分）"][1:7] == (6, 8, 75, 3, 66.7, 100)
    book.close()


def test_csv_escapes_text_preserving_numeric_cells() -> None:
    cells = csv_bytes([["=x", "+x", "-x", "@x", "\tx", "\rx", "甲,\n乙", -1, 0]])
    assert next(csv.reader(io.StringIO(cells.decode("utf-8-sig"), newline=""))) == [
        "'=x", "'+x", "'-x", "'@x", "'\tx", "'\rx", "甲,\n乙", "-1", "0"]


def test_grades_summary_csv_export(client: TestClient, db: Session, teacher: dict[str, Any], student: dict[str, Any],
                                   classroom: dict[str, Any]) -> None:
    res = client.get(
        f"/api/teacher/classrooms/{classroom['id']}/activity-report/export?kind=grades&fmt=csv&view=summary",
        headers=teacher["headers"],
    )
    assert res.status_code == 200, res.text
    rows = list(csv.reader(io.StringIO(res.content.decode("utf-8-sig"), newline="")))
    assert rows[0][0] == "统计范围"
    assert "测验统计汇总" in unquote(res.headers["content-disposition"])


def test_activity_and_grades_report_sql_count_constant_from_50_to_200_students(
    client: TestClient, db: Session, teacher: dict[str, Any]
) -> None:
    from contextlib import contextmanager
    from sqlalchemy import event
    from app.models import TownPreviewStudent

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

    headers = teacher["headers"]
    course = client.post("/api/teacher/courses", headers=headers, json={"name": "大班报表课程"}).json()["id"]
    room = client.post(f"/api/teacher/courses/{course}/classrooms", headers=headers, json={"name": "200人测试班"}).json()["id"]
    ch = Chapter(course_instance_id=course, stable_id="scale-rep-ch", title="第一章", order_index=1)
    db.add(ch)
    db.flush()
    db.add(ChapterRelease(classroom_id=room, chapter_id=ch.id, status="published"))
    mat = Material(
        course_instance_id=course,
        stable_id="scale-rep-doc",
        title="讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": "p1", "page_no": 1}, {"id": "p2", "page_no": 2}]},
    )
    db.add(mat)
    db.flush()
    db.add(MaterialChapter(material_id=mat.id, chapter_id=ch.id, task_role="required", rule={"scope": "all"}))
    q = Question(
        id="scale-rep-q",
        course_instance_id=course,
        stable_id="srq",
        title="题",
        kind="single_choice",
        prompt="选",
        status="ready",
        options=["A", "B"],
    )
    db.add(q)
    db.add_all(
        [
            Activity(id="sr-exam", course_instance_id=course, chapter_id=ch.id, stable_id="sre", title="测验", kind="assessment", content={}),
            Activity(id="sr-prac", course_instance_id=course, chapter_id=ch.id, stable_id="srp", title="练习", kind="practice", content={"practice_kind": "objective", "required": True}),
        ]
    )
    db.flush()
    db.add_all(
        [
            QuestionChapter(question_id=q.id, chapter_id=ch.id),
            ActivityQuestion(activity_id="sr-exam", question_id=q.id, order_index=0),
            ActivityQuestion(activity_id="sr-prac", question_id=q.id, order_index=0),
        ]
    )

    preview = User(student_id="999888777", name="体验生", role="student", password_hash="unused")
    departed = User(student_id="999000001", name="退班留痕生", role="student", password_hash="unused")
    db.add_all([preview, departed])
    db.flush()
    db.add(Membership(user_id=preview.id, classroom_id=room))
    db.add(TownPreviewStudent(classroom_id=room, teacher_id=teacher["id"], student_user_id=preview.id))
    db.add(
        Submission(
            id="sr-preview-exam",
            user_id=preview.id,
            classroom_id=room,
            activity_id="sr-exam",
            question_id=q.id,
            idempotency_key="sr-preview-exam",
            mode="submit",
            status="accepted",
        )
    )
    db.add(
        Submission(
            id="sr-departed-exam",
            user_id=departed.id,
            classroom_id=room,
            activity_id="sr-exam",
            question_id=q.id,
            idempotency_key="sr-departed-exam",
            mode="submit",
            status="accepted",
        )
    )
    db.add(
        AssessmentAttempt(
            user_id=departed.id,
            classroom_id=room,
            activity_id="sr-exam",
            state="submitted",
            question_ids=[q.id],
            submission_ids={q.id: "sr-departed-exam"},
        )
    )

    def add_batch(start: int, end: int) -> None:
        users = [
            User(student_id=f"20269{idx:05d}", name=f"成员{idx}", role="student", password_hash="unused")
            for idx in range(start, end)
        ]
        db.add_all(users)
        db.flush()
        items = []
        for idx, u in enumerate(users, start=start):
            items.append(Membership(user_id=u.id, classroom_id=room))
            items.append(
                MaterialParticipation(
                    user_id=u.id,
                    classroom_id=room,
                    chapter_id=ch.id,
                    material_id=mat.id,
                    evidence={"pages": ["p1", "p2"], "seconds": 20},
                )
            )
            esid = f"sr-e-{idx}"
            psid = f"sr-p-{idx}"
            items.extend(
                [
                    Submission(
                        id=esid,
                        user_id=u.id,
                        classroom_id=room,
                        activity_id="sr-exam",
                        question_id=q.id,
                        idempotency_key=esid,
                        mode="submit",
                        status="accepted" if idx % 3 else "wrong_answer",
                    ),
                    AssessmentAttempt(
                        user_id=u.id,
                        classroom_id=room,
                        activity_id="sr-exam",
                        state="submitted",
                        question_ids=[q.id],
                        submission_ids={q.id: esid},
                    ),
                    Submission(
                        id=psid,
                        user_id=u.id,
                        classroom_id=room,
                        activity_id="sr-prac",
                        question_id=q.id,
                        idempotency_key=psid,
                        mode="submit",
                        status="accepted",
                    ),
                    recorded_round(db,
                        user_id=u.id,
                        classroom_id=room,
                        activity_id="sr-prac",
                        items=[{"question_id": q.id, "appended": bool(idx % 2)}],
                    ),
                ]
            )
        db.add_all(items)
        db.commit()

    add_batch(0, 50)
    db.expire_all()
    with count_selects() as details_sql_50:
        det_50 = client.get(f"/api/teacher/classrooms/{room}/activity-report", headers=headers)
    db.expire_all()
    with count_selects() as grades_sql_50:
        grd_50 = client.get(f"/api/teacher/classrooms/{room}/activity-report?grades=true", headers=headers)
    assert det_50.status_code == 200 and grd_50.status_code == 200
    assert len(det_50.json()["students"]) == 50
    assert len(grd_50.json()["students"]) == 51  # 50 enrolled + 1 departed, preview excluded!
    assert all(s["id"] != preview.id for s in grd_50.json()["students"])

    add_batch(50, 200)
    db.expire_all()
    with count_selects() as details_sql_200:
        det_200 = client.get(f"/api/teacher/classrooms/{room}/activity-report", headers=headers)
    db.expire_all()
    with count_selects() as grades_sql_200:
        grd_200 = client.get(f"/api/teacher/classrooms/{room}/activity-report?grades=true", headers=headers)
    assert det_200.status_code == 200 and grd_200.status_code == 200
    assert len(det_200.json()["students"]) == 200
    assert len(grd_200.json()["students"]) == 201
    assert len(details_sql_200) == len(details_sql_50) <= 18
    assert len(grades_sql_200) == len(grades_sql_50) <= 14


def test_over_thousand_members_and_submissions_do_not_exceed_sqlite_bind_limit(
    client: TestClient, db: Session, teacher: dict[str, Any]
) -> None:
    headers = teacher["headers"]
    course = client.post("/api/teacher/courses", headers=headers, json={"name": "千人上限课"}).json()["id"]
    room = client.post(f"/api/teacher/courses/{course}/classrooms", headers=headers, json={"name": "千人班"}).json()["id"]
    ch = Chapter(course_instance_id=course, stable_id="k1k-ch", title="第一章", order_index=1)
    mat = Material(
        course_instance_id=course,
        stable_id="k1k-mat",
        title="讲义",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": "p1", "page_no": 1}]},
    )
    q = Question(
        id="k1k-q",
        course_instance_id=course,
        stable_id="k1kq",
        title="题",
        kind="single_choice",
        prompt="选",
        status="ready",
        options=["A", "B"],
    )
    db.add_all([ch, mat, q])
    db.flush()
    db.add_all(
        [
            ChapterRelease(classroom_id=room, chapter_id=ch.id, status="published"),
            MaterialChapter(material_id=mat.id, chapter_id=ch.id, task_role="required", rule={"scope": "all"}),
            QuestionChapter(question_id=q.id, chapter_id=ch.id),
            Activity(id="k1k-exam", course_instance_id=course, chapter_id=ch.id, stable_id="k1ke", title="测验", kind="assessment", content={}),
            Activity(id="k1k-prac", course_instance_id=course, chapter_id=ch.id, stable_id="k1kp", title="练习", kind="practice", content={"practice_kind": "objective", "required": True}),
        ]
    )
    db.flush()
    db.add_all(
        [
            ActivityQuestion(activity_id="k1k-exam", question_id=q.id, order_index=0),
            ActivityQuestion(activity_id="k1k-prac", question_id=q.id, order_index=0),
        ]
    )

    users = [
        User(student_id=f"3026{idx:06d}", name=f"千人班学生{idx}", role="student", password_hash="unused")
        for idx in range(1050)
    ]
    db.add_all(users)
    db.flush()

    rows: list[Any] = []
    for idx, u in enumerate(users):
        rows.append(Membership(user_id=u.id, classroom_id=room))
        rows.append(
            MaterialParticipation(
                user_id=u.id,
                classroom_id=room,
                chapter_id=ch.id,
                material_id=mat.id,
                evidence={"pages": ["p1"], "seconds": 12},
            )
        )
        esid = f"k1k-sub-{idx}"
        rows.append(
            Submission(
                id=esid,
                user_id=u.id,
                classroom_id=room,
                activity_id="k1k-exam",
                question_id=q.id,
                idempotency_key=esid,
                mode="submit",
                status="accepted" if idx % 2 == 0 else "wrong_answer",
            )
        )
        rows.append(
            AssessmentAttempt(
                user_id=u.id,
                classroom_id=room,
                activity_id="k1k-exam",
                state="submitted",
                question_ids=[q.id],
                submission_ids={q.id: esid},
            )
        )
    # Also attach >1,000 submissions on users[0] to exercise student_record / _batch_bound_statuses chunking
    extra_questions = [
        Question(
            id=f"k1k-extra-q-{i}",
            course_instance_id=course,
            stable_id=f"k1kxq{i}",
            title=f"题{i}",
            kind="boolean",
            prompt="p",
            status="ready",
        )
        for i in range(1050)
    ]
    db.add_all(extra_questions)
    db.flush()
    extra_sub_map: dict[str, str] = {}
    for i, eq in enumerate(extra_questions):
        xsid = f"k1k-u0-xsub-{i}"
        extra_sub_map[eq.id] = xsid
        rows.append(
            Submission(
                id=xsid,
                user_id=users[0].id,
                classroom_id=room,
                activity_id="k1k-prac",
                question_id=eq.id,
                idempotency_key=xsid,
                mode="submit",
                status="accepted",
            )
        )
    rows.append(
        Activity(id="k1k-big-exam", course_instance_id=course, chapter_id=ch.id, stable_id="k1kbe", title="超长快照卷", kind="assessment", content={})
    )
    db.add_all(rows)
    db.flush()
    db.add(
        AssessmentAttempt(
            user_id=users[0].id,
            classroom_id=room,
            activity_id="k1k-big-exam",
            state="submitted",
            question_ids=list(extra_sub_map),
            submission_ids=extra_sub_map,
        )
    )
    db.commit()

    det = client.get(f"/api/teacher/classrooms/{room}/activity-report", headers=headers)
    assert det.status_code == 200, det.text
    assert len(det.json()["students"]) == 1050

    grd = client.get(f"/api/teacher/classrooms/{room}/activity-report?grades=true", headers=headers)
    assert grd.status_code == 200, grd.text
    assert len(grd.json()["students"]) == 1050

    prog = client.get(f"/api/teacher/classrooms/{room}/progress", headers=headers)
    assert prog.status_code == 200, prog.text
    assert len(prog.json()["members"]) == 1050
    assert len(prog.json()["submissions"]) == 2100

    rec = client.get(f"/api/teacher/classrooms/{room}/students/{users[0].id}", headers=headers)
    assert rec.status_code == 200, rec.text
    assert len(rec.json()["submissions"]) == 1051

    # Student opening a handed-in 1,050-question paper chunks attempt.question_ids cleanly
    u0_headers = {"Authorization": "Bearer " + issue(db, users[0])["access_token"]}
    big_act = client.get(f"/api/activities/k1k-big-exam?classroom_id={room}", headers=u0_headers)
    assert big_act.status_code == 200, big_act.text
    assert len(big_act.json()["questions"]) == 1050
