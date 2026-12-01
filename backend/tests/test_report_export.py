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

from app.auth import issue
from app.course_content.report_export import csv_bytes
from app.models import (
    Activity, ActivityQuestion, AssessmentAttempt, Chapter, ChapterRelease, Material, MaterialChapter,
    MaterialParticipation, Membership, PracticeSession, Question, Submission, User,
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
    db.add(MaterialChapter(material_id=material.id, chapter_id=chapter.id, required=True, rule={"scope": "all"}))
    question = Question(id="export-q", course_instance_id=course, stable_id="q", title="判断题",
                        kind="single_choice", prompt="选择合法变量名", status="ready", options=["a_1", "1_a"])
    db.add(question)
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
            db.add(MaterialParticipation(user_id=student.id, classroom_id=room, chapter_id=chapter.id, material_id=material.id,
                                         evidence={"pages": ["p1"] if i == 1 else ["p1", "p2"], "seconds": 32}))
        if i == 1:
            db.add(Submission(user_id=student.id, classroom_id=room, activity_id="p", question_id=question.id,
                              idempotency_key="export-p", mode="submit", status="accepted"))
            db.add(PracticeSession(user_id=student.id, classroom_id=room, activity_id="p",
                                   items=[{"question_id": question.id, "appended": True}]))
        if i == 2:
            db.add(PracticeSession(user_id=student.id, classroom_id=room, activity_id="p",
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
    assert summary["全部测验（个人均分）"] == (None, 5, 6, 83, 2, 50, 50, 100, 0, 1, 50, 1, 1, 1, 1)
    assert summary["测验一"] == ("第一章", 3, 3, 100, 2, 50, 50, 100, 0, 1, 50, 1, 0, 1, 0)
    assert summary["测验二"] == ("第一章", 2, 3, 67, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1)
    grades.close()

    details = load_workbook(io.BytesIO(download("details", "xlsx", "matrix", "任务点明细").content))
    assert details.sheetnames == ["学生任务矩阵", "任务点完成汇总"]
    matrix = details.worksheets[0]
    assert matrix.freeze_panes == "C2" and matrix["A2"].number_format == "@"
    table = list(matrix.values)
    row = dict(zip(table[0], table[1], strict=True))
    assert row["开放必做总数"] == 3 and row["开放必做已完成"] == 1 and row["开放必做完成率(%)"] == 33
    assert row["全部任务已完成"] == 2
    assert row["[资料阅读/必做] 第一章 · 讲义"] == "进行中（已读 1/2 页，耗时 32 秒）"
    assert row["[客观练习/选做] 第一章 · 练习"] == "已完成（补题+1）"
    assert "进行中（通过 0/1 题）" in table[2] and "已完成" in table[2]
    assert "100 分" in table[1] and "待判定" in table[1]
    assert "未开始" in table[3] and "评测异常" in table[3] and "未交" in table[3]
    summary_values = list(details.worksheets[1].values)
    assert next(r[1] for r in summary_values if r[0] == "开放必做整体完成率(%)") == 44
    assert next(r for r in summary_values if r[1] == "练习") == ("第一章", "练习", "客观练习", "选做", "已开放", 1, 1, 1, 33, None, 1)
    details.close()

    for kind, view, title in [("grades", "matrix", "学生成绩"), ("details", "matrix", "学生任务矩阵"), ("details", "summary", "任务点汇总")]:
        result = download(kind, "csv", view, title)
        assert result.content.startswith(b"\xef\xbb\xbf") and result.content.endswith(b"\r\n")
        assert b"\n" not in result.content.replace(b"\r\n", b"")
        rows = list(csv.reader(io.StringIO(result.content.decode("utf-8-sig"), newline="")))
        if view == "summary":
            assert rows[0][:3] == ["章节", "任务点名称", "类型"]
            assert next(r for r in rows if r[1] == "测验一")[5:] == ["2", "1", "0", "67", "50.0", "0"]
        else:
            assert rows[1][:3] == ["00000001", "'=甲,一", "在班"]
            if kind == "grades":
                assert rows[1][3:] == ["2", "2", "100.0", "100", "待判定"]
            else:
                assert "已完成（补题+1）" in rows[1]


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
