"""Response contracts for assistant analytics views."""
from typing import Literal, TypedDict

from .analytics_contracts import ChapterItem, Page, RoomItem, RoomScopeName, Scene, SceneFilter

AssistantView = Literal["full", "overview", "pages", "questions", "students", "messages"]
TrendRange = Literal["7", "30", "all"]
TrendGranularity = Literal["day", "week"]
QuestionSourceFilter = Literal["inline", "practice"]
AssistantSort = Literal["questions", "students", "page", "recent", "sessions"]


class Message(TypedDict):
    id: str
    session_id: str
    created_at: str
    user_id: int
    student_id: str | None
    student_name: str
    classroom_id: int
    classroom_name: str
    scene: Scene
    material_id: int | None
    material_title: str | None
    page_no: int | None
    activity_id: str | None
    activity_title: str | None
    question_id: str | None
    question_title: str | None
    is_inline_exercise: bool
    content: str
    reply: str | None
    reply_status: str | None


class HotspotCounts(TypedDict):
    question_count: int
    student_count: int
    session_count: int


class PageHotspot(HotspotCounts):
    material_id: int
    material_title: str | None
    page_no: int
    chapter_title: str | None


class PageHotspotItem(PageHotspot):
    chapter_id: int | None
    last_asked_at: str


class QuestionHotspot(HotspotCounts):
    question_id: str
    question_title: str | None
    question_kind: str | None
    source: QuestionSourceFilter
    activity_title: str | None
    material_id: int | None
    page_no: int | None
    chapter_title: str | None


class QuestionHotspotItem(QuestionHotspot):
    chapter_id: int | None
    activity_id: str | None
    last_asked_at: str


class AskingStudent(TypedDict):
    user_id: int
    student_id: str | None
    name: str
    classroom_id: int
    classroom_name: str
    question_count: int
    session_count: int
    learning_count: int
    practice_count: int
    last_asked_at: str


class StudentItem(AskingStudent):
    inline_count: int


class MaterialAskSummary(TypedDict):
    material_id: int
    material_title: str
    chapter_id: int | None
    chapter_title: str | None
    question_count: int
    student_count: int
    page_count: int
    total_pages: int | None


class PageHistogramPoint(TypedDict):
    page_no: int
    question_count: int
    student_count: int


class ChapterAskSummary(TypedDict):
    chapter_id: int
    chapter_title: str
    chapter_order: int
    question_count: int
    student_count: int


class TrendPoint(TypedDict):
    start: str
    learning: int
    inline: int
    practice: int
    students: int


class TrendSeries(TypedDict):
    granularity: TrendGranularity
    items: list[TrendPoint]


class StudentBucket(TypedDict):
    key: str
    label: str
    count: int


class AssistantSummary(TypedDict):
    total_questions: int
    total_sessions: int
    asking_students: int
    enrolled_asking_students: int
    learning_questions: int
    practice_questions: int
    inline_exercise_questions: int
    roster_students: int
    recent_7d_questions: int
    page_hotspot_count: int
    question_hotspot_count: int


class AssistantBaseReport(TypedDict):
    course_id: int
    classroom_id: int | None
    scope: RoomScopeName
    scene: SceneFilter
    view: AssistantView
    classrooms: list[RoomItem]
    chapter_options: list[ChapterItem]
    summary: AssistantSummary


class AssistantReport(AssistantBaseReport, total=False):
    page_hotspots: list[PageHotspot]
    question_hotspots: list[QuestionHotspot]
    students: list[AskingStudent]
    messages: Page[Message]
    trend: TrendSeries
    chapters: list[ChapterAskSummary]
    materials: list[MaterialAskSummary]
    page_histogram: list[PageHistogramPoint] | None
    page_items: Page[PageHotspotItem]
    question_items: Page[QuestionHotspotItem]
    student_items: Page[StudentItem]
    buckets: list[StudentBucket]
