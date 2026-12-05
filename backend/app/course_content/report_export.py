"""Build downloadable teacher reports from the same class-scoped data as the dashboard."""

import csv
import io
import re
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from itertools import chain
from math import floor
from statistics import median
from typing import Literal
from unicodedata import east_asian_width
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import Response
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from .report_contracts import ClassroomReport, ReportActivity, ReportStudent, TaskResult

ExportKind = Literal["grades", "details"]
ExportFormat = Literal["xlsx", "csv"]
ExportView = Literal["matrix", "summary"]
CellValue = str | int | float | None
TableRow = list[CellValue]
TASK_LABELS = {"reading": "资料阅读", "objective": "客观练习", "programming": "编程练习",
               "practice": "课程练习", "assessment": "单元测验"}
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
GRADE_HEADERS = ["统计范围", "所属章节", "已交数", "应交数", "参考率(%)", "已判数", "平均分", "中位数", "最高分", "最低分",
                 "及格人数(≥60)", "及格率(%)", "优秀人数(≥90)", "待判定", "评测异常", "未交", "待补答"]
DETAIL_HEADERS = ["章节", "任务点名称", "类型", "要求", "开放状态", "已完成人数", "进行中人数", "未开始人数",
                  "完成率(%)", "已判均分", "0 星人数", "1 星人数", "2 星人数", "3 星人数", "章节门槛", "未达门槛人数", "跳过主线人数", "待补答人数"]


def percent(count: int, total: int) -> int:
    return floor(count / total * 100 + 0.5) if total else 0


def tenth(value: float) -> float:
    # Match Math.round(value * 10) / 10 in the teacher dashboard.
    return floor(value * 10 + 0.5) / 10


def average(scores: Sequence[float]) -> float | None:
    return tenth(sum(scores) / len(scores)) if scores else None


def grade_cell(result: TaskResult | None) -> int | str:
    if result:
        score = result.get("score")
        if score is not None:
            return score
        if result.get("assessment_status") == "reopened":
            return "待补答"
        if result.get("assessment_status") == "grading":
            return "待判定"
        if result.get("assessment_status") == "attention":
            return "评测异常"
    return "未交"


def student_cells(student: ReportStudent) -> TableRow:
    return [student["student_id"], student["name"], "在班" if student["enrolled"] else "已离班"]


def grade_matrix(report: ClassroomReport) -> Iterator[TableRow]:
    exams = report["activities"]
    yield ["学号", "姓名", "在班状态", "已交测验", "应交测验", "已判平均分", *(f"{a['chapter']} · {a['title']}" for a in exams)]
    for student in report["students"]:
        grades = [grade_cell(a["results"].get(student["id"])) for a in exams]
        scores = [g for g in grades if isinstance(g, int)]
        yield [*student_cells(student), len(exams) - grades.count("未交"), len(exams), average(scores), *grades]


@dataclass
class GradeStatistics:
    scores: list[float] = field(default_factory=list)
    expected: int = 0
    submitted: int = 0
    pending: int = 0
    attention: int = 0
    reopened: int = 0
    missing: int = 0

    def row(self, scope: str, chapter: str) -> TableRow:
        scores = self.scores
        passed = sum(s >= 60 for s in scores)
        return [scope, chapter, self.submitted, self.expected, percent(self.submitted, self.expected) if self.expected else None,
                len(scores), average(scores), tenth(median(scores)) if scores else None, max(scores, default=None), min(scores, default=None),
                passed, percent(passed, len(scores)) if scores else None, sum(s >= 90 for s in scores), self.pending, self.attention, self.missing, self.reopened]


def grade_summary(report: ClassroomReport) -> Iterator[TableRow]:
    population = [s for s in report["students"] if s["enrolled"]] or report["students"]
    exams = report["activities"]
    overall = GradeStatistics(expected=len(population) * len(exams))
    per_exam = [GradeStatistics(expected=len(population)) for _ in exams]
    for student in population:
        scores: list[int] = []
        for exam, stats in zip(exams, per_exam, strict=True):
            grade = grade_cell(exam["results"].get(student["id"]))
            if grade == "未交":
                stats.missing += 1
                continue
            stats.submitted += 1
            if isinstance(grade, int):
                stats.scores.append(grade)
                scores.append(grade)
            elif grade == "待补答":
                stats.reopened += 1
            elif grade == "待判定":
                stats.pending += 1
            elif grade == "评测异常":
                stats.attention += 1
        personal_mean = average(scores)
        if personal_mean is not None:
            overall.scores.append(personal_mean)
        elif exams:
            # In the all-exam distribution, this bin counts students without a graded mean.
            overall.missing += 1
    overall.submitted = sum(s.submitted for s in per_exam)
    overall.reopened = sum(s.reopened for s in per_exam)
    overall.pending = sum(s.pending for s in per_exam)
    overall.attention = sum(s.attention for s in per_exam)
    yield list(GRADE_HEADERS)
    yield overall.row("全部测验（个人均分）", "")
    for exam, stats in zip(exams, per_exam, strict=True):
        yield stats.row(exam["title"], exam["chapter"])


def task_status(activity: ReportActivity, result: TaskResult | None) -> str:
    if activity["kind"] == "assessment":
        grade = grade_cell(result)
        return f"{grade} 分" if isinstance(grade, int) else grade
    if not result:
        return "未开始"
    if "stars" in result:
        accuracy = result.get("first_round_accuracy")
        return f"{result['stars']}/3★" + (f"（首轮正确率 {accuracy:.0%}）" if accuracy is not None else "")
    if result["completed"]:
        appended = result.get("appended", 0)
        return f"已完成（补题+{appended}）" if appended else "已完成"
    if activity["kind"] == "reading":
        resource = result["resources"][0]
        return f"进行中（已读 {resource['read_count']}/{resource['read_total']} 页，耗时 {resource['seconds']} 秒）"
    return f"进行中（通过 {result['accepted']}/{result['assigned']} 题）"


def task_kind(activity: ReportActivity) -> str:
    return TASK_LABELS.get(activity["kind"], activity["kind"])


def requirement(activity: ReportActivity) -> str:
    return "必做" if activity["required"] else "选做"


def details_matrix(report: ClassroomReport) -> Iterator[TableRow]:
    tasks = report["activities"]
    required = [a for a in tasks if a["opened"] and a["required"]]
    yield ["学号", "姓名", "在班状态", "开放必做已完成", "开放必做总数", "开放必做完成率(%)", "全部任务已完成",
           *(f"[{task_kind(a)}/{requirement(a)}] {a['chapter']} · {a['title']}" for a in tasks)]
    for student in report["students"]:
        uid = student["id"]
        done = [a for a in tasks if uid in a["results"] and a["results"][uid]["completed"]]
        required_done = sum(a["required"] and a["opened"] for a in done)
        yield [*student_cells(student), required_done, len(required), percent(required_done, len(required)), len(done),
               *(task_status(a, a["results"].get(uid)) for a in tasks)]


def details_summary(report: ClassroomReport) -> Iterator[TableRow]:
    yield list(DETAIL_HEADERS)
    count = len(report["students"])
    chapters = {row["chapter_id"]: row for row in report["chapter_stars"]}
    for a in report["activities"]:
        results = a["results"].values()
        scores = [s for r in results if (s := r.get("score")) is not None]
        chapter = chapters[a["chapter_id"]]
        yield [a["chapter"], a["title"], task_kind(a), requirement(a), "已开放" if a["opened"] else "尚未开放",
               a["completed"], a["in_progress"], count - a["completed"] - a["in_progress"], percent(a["completed"], count),
               average(scores), *a.get("star_distribution", [None] * 4), chapter["threshold_stars"],
               chapter["below_threshold_count"], chapter["skipped_required_count"], sum(r.get("reopened", False) for r in results)]


def overview(report: ClassroomReport, kind: ExportKind, timestamp: datetime) -> list[TableRow]:
    enrolled = sum(s["enrolled"] for s in report["students"])
    rows: list[TableRow] = [["课程名称", report["course_name"]], ["班级名称", report["classroom_name"]],
                            ["班级状态", "已归档" if report["classroom_status"] == "archived" else "在教"],
                            ["导出时间", timestamp.strftime("%Y-%m-%d %H:%M:%S 北京时间")]]
    if kind == "grades":
        rows.extend([["在班学生数", enrolled], ["统计学生总数", enrolled or len(report["students"])]])
    else:
        required = [a for a in report["activities"] if a["opened"] and a["required"]]
        rows.extend([["在籍学生数", enrolled], ["章节开放数/总章数", f"{report['open_chapters']}/{report['total_chapters']}"],
                     ["开放必做整体完成率(%)", percent(sum(a["completed"] for a in required), len(required) * enrolled)]])
    return rows


def write_sheet(sheet: Worksheet, rows: Iterable[TableRow], header_row: int, student_sheet: bool) -> None:
    widths: dict[int, int] = {}
    bold = Font(bold=True)
    fill = PatternFill("solid", fgColor="E2EAF4")
    for i, row in enumerate(rows, 1):
        for j, value in enumerate(row, 1):
            if isinstance(value, str):
                value = ILLEGAL_CHARACTERS_RE.sub("", value)
            cell = sheet.cell(i, j, value)
            if isinstance(value, str):
                cell.data_type = "s"
            if student_sheet and i > header_row and j == 1:
                cell.number_format = "@"
            if i == header_row:
                cell.font, cell.fill = bold, fill
            width = sum(2 if east_asian_width(c) in {"F", "W"} else 1 for c in str(value or ""))
            widths[j] = max(widths.get(j, 10), min(64, width + 3))
    for j, width in widths.items():
        sheet.column_dimensions[get_column_letter(j)].width = width
    sheet.freeze_panes = "C2" if student_sheet else f"A{header_row + 1}"


def csv_bytes(rows: Iterable[TableRow]) -> bytes:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n")
    for row in rows:
        writer.writerow("'" + v if isinstance(v, str) and v.startswith(("=", "+", "-", "@", "\t", "\r")) else v for v in row)
    return buffer.getvalue().encode("utf-8-sig")


def export_report(report: ClassroomReport, kind: ExportKind, fmt: ExportFormat, view: ExportView) -> Response:
    timestamp = datetime.now(ZoneInfo("Asia/Shanghai"))
    grades = kind == "grades"
    matrix = grade_matrix(report) if grades else details_matrix(report)
    summary = grade_summary(report) if grades else details_summary(report)
    title = "学生成绩" if grades else "任务点明细"
    if fmt == "csv":
        if grades:
            title = "学生成绩" if view == "matrix" else "测验统计汇总"
        else:
            title = "学生任务矩阵" if view == "matrix" else "任务点汇总"
        payload = csv_bytes(summary if view == "summary" else matrix)
        mime = "text/csv; charset=utf-8"
    else:
        book = Workbook()
        try:
            sheet = book.active
            assert sheet is not None
            sheet.title = "学生成绩单" if grades else "学生任务矩阵"
            write_sheet(sheet, matrix, 1, True)
            sheet = book.create_sheet("测验统计汇总" if grades else "任务点完成汇总")
            info = overview(report, kind, timestamp)
            write_sheet(sheet, chain(info, [[]], summary), len(info) + 2, False)
            buffer = io.BytesIO()
            book.save(buffer)
            payload = buffer.getvalue()
        finally:
            book.close()
        mime = XLSX_TYPE
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', "-", report["classroom_name"]).strip(" .")[:48] or "班级"
    suffix = "（已归档）" if report["classroom_status"] == "archived" else ""
    filename = f"{title}-{safe_name}{suffix}-{timestamp:%Y%m%d}.{fmt}"
    disposition = f"attachment; filename=\"{kind}-{timestamp:%Y%m%d}.{fmt}\"; filename*=UTF-8''{quote(filename, safe='')}"
    return Response(content=payload, media_type=mime, headers={"Content-Disposition": disposition})
