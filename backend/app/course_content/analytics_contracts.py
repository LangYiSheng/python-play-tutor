"""Response contracts for course analytics. Rates are percentages."""
from typing import Generic, Literal, TypeVar, TypedDict

Source = Literal["inline", "practice", "assessment"]
SourceFilter = Literal["all", "inline", "practice", "assessment"]
Scene = Literal["learning", "practice"]
SceneFilter = Literal["all", "learning", "practice"]
T = TypeVar("T")


class Page(TypedDict, Generic[T]):
    total: int
    page: int
    size: int
    items: list[T]


class RoomItem(TypedDict):
    id: int
    name: str
    status: str


class ChapterItem(TypedDict):
    id: int
    title: str
    order_index: int


class SourceCounts(TypedDict):
    attempts: int
    wrong: int


class SourceRate(TypedDict):
    attempts: int
    wrong_attempts: int
    error_rate: float


class MistakeSummary(TypedDict):
    total_wrong_attempts: int
    total_attempts: int
    overall_error_rate: float
    affected_students: int
    wrong_question_count: int
    weak_kp_count: int
    by_source: dict[Source, SourceRate]


class AttemptCounts(TypedDict):
    total_attempts: int
    wrong_attempts: int
    error_rate: float
    learners: int
    wrong_learners: int


class PointRef(TypedDict):
    id: int
    title: str


class WeakPoint(AttemptCounts):
    knowledge_point_id: int
    knowledge_point_title: str
    chapter_id: int
    chapter_title: str
    material_id: int | None
    material_title: str | None
    pages: list[int]
    review_page_no: int | None
    question_count: int
    by_source: dict[Source, int]


class WrongQuestion(AttemptCounts):
    question_id: str
    title: str
    kind: str
    prompt: str
    options: list[object]
    difficulty: str
    explanation: str
    chapter_id: int | None
    chapter_title: str | None
    knowledge_points: list[PointRef]
    material_id: int | None
    material_title: str | None
    page_no: int | None
    accepted_learners: int
    appended_count: int
    sources: list[Source]
    by_source: dict[Source, SourceCounts]


class MistakesReport(TypedDict):
    course_id: int
    classroom_id: int | None
    source: SourceFilter
    classrooms: list[RoomItem]
    chapters: list[ChapterItem]
    summary: MistakeSummary
    knowledge_points: list[WeakPoint]
    questions: Page[WrongQuestion]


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


class HotspotCounts(TypedDict):
    question_count: int
    student_count: int
    session_count: int


class PageHotspot(HotspotCounts):
    material_id: int
    material_title: str | None
    page_no: int
    chapter_title: str | None


class QuestionHotspot(HotspotCounts):
    question_id: str
    question_title: str | None
    question_kind: str | None
    source: Literal["inline", "practice"]
    activity_title: str | None
    material_id: int | None
    page_no: int | None
    chapter_title: str | None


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


class AssistantSummary(TypedDict):
    total_questions: int
    total_sessions: int
    asking_students: int
    learning_questions: int
    practice_questions: int
    inline_exercise_questions: int


class AssistantReport(TypedDict):
    course_id: int
    classroom_id: int | None
    scene: SceneFilter
    classrooms: list[RoomItem]
    summary: AssistantSummary
    page_hotspots: list[PageHotspot]
    question_hotspots: list[QuestionHotspot]
    students: list[AskingStudent]
    messages: Page[Message]
