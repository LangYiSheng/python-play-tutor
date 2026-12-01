"""Shared activity-report data used by the HTTP response and spreadsheet exports."""

from typing import NotRequired, TypedDict


class ReportStudent(TypedDict):
    id: int
    name: str
    student_id: str | None
    enrolled: bool


class ReadingResource(TypedDict):
    material_id: int
    read_count: int
    read_total: int
    seconds: int
    required_seconds: int
    video: bool


class TaskResult(TypedDict):
    completed: bool
    current: NotRequired[int]
    total: NotRequired[int]
    fraction: NotRequired[float]
    unit: NotRequired[str]
    resources: NotRequired[list[ReadingResource]]
    score: NotRequired[int | None]
    assessment_status: NotRequired[str]
    correct_count: NotRequired[int]
    submitted_at: NotRequired[str | None]
    accepted: NotRequired[int]
    assigned: NotRequired[int]
    appended: NotRequired[int]


class ReportActivity(TypedDict):
    id: str
    title: str
    chapter: str
    chapter_id: int
    chapter_order: int
    kind: str
    material_kind: NotRequired[str]
    required: bool
    material_titles: dict[int, str]
    opened: bool
    initial_total: NotRequired[int]
    results: dict[int, TaskResult]
    completed: int
    in_progress: int


class ClassroomReport(TypedDict):
    classroom_status: str
    classroom_name: str
    course_name: str
    total_chapters: int
    open_chapters: int
    activities: list[ReportActivity]
    students: list[ReportStudent]
