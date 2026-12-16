"""Response contracts for course analytics. Rates are percentages."""
from typing import Literal, TypedDict

MIN_SAMPLE = 5

RoomScopeName = Literal["active", "all"]
Source = Literal["inline", "practice", "assessment"]
SourceFilter = Literal["all", "inline", "practice", "assessment"]
Scene = Literal["learning", "practice"]
SceneFilter = Literal["all", "learning", "practice"]
MistakeInclude = Literal["all", "points", "questions"]
MistakeSort = Literal["unresolved", "first_pass", "correction", "wrong_submissions"]
ObjectiveAnswer = str | bool | list[str] | None


class Page[T](TypedDict):
    total: int
    page: int
    size: int
    items: list[T]


class RoomItem(TypedDict):
    id: int
    name: str
    status: str


class ScopeEcho(TypedDict):
    classroom_id: int | None
    scope: RoomScopeName
    room_count: int
    archived_only: bool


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


class PairRates(TypedDict):
    pairs: int
    first_pass_pairs: int
    mastered_pairs: int
    first_wrong_pairs: int
    correctable_first_wrong_pairs: int
    corrected_pairs: int
    unresolved_pairs: int
    first_pass_rate: float | None
    final_mastery_rate: float | None
    correction_rate: float | None


class MistakeSummary(TypedDict):
    total_wrong_attempts: int
    total_attempts: int
    overall_error_rate: float
    affected_students: int
    wrong_question_count: int
    weak_kp_count: int
    by_source: dict[Source, SourceRate]
    students: int
    question_count: int
    first_wrong_students: int
    unresolved_students: int
    point_count: int
    unresolved_kp_count: int
    unlinked_question_count: int
    rates: PairRates
    by_source_rates: dict[Source, PairRates]


class AttemptCounts(TypedDict):
    total_attempts: int
    wrong_attempts: int
    error_rate: float
    learners: int
    wrong_learners: int


class PointRef(TypedDict):
    id: int
    title: str


class PointQuestionRef(TypedDict):
    question_id: str
    title: str
    kind: str
    learners: int
    unresolved_learners: int
    first_pass_rate: float | None


class WeakPoint(AttemptCounts):
    knowledge_point_id: int
    knowledge_point_title: str
    chapter_id: int
    chapter_title: str
    chapter_order: int
    retired: bool
    low_sample: bool
    material_id: int | None
    material_title: str | None
    pages: list[int]
    review_page_no: int | None
    question_count: int
    wrong_question_count: int
    first_wrong_learners: int
    unresolved_learners: int
    mastered_learners: int
    by_source: dict[Source, int]
    rates: PairRates
    by_source_rates: dict[Source, PairRates]
    top_questions: list[PointQuestionRef]


class WrongQuestion(AttemptCounts):
    question_id: str
    question_revision: int
    title: str
    kind: str
    retired: bool
    prompt: str
    options: list[object]
    structure: dict[str, object] | None
    answer: ObjectiveAnswer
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
    low_sample: bool
    first_wrong_learners: int
    unresolved_learners: int
    corrected_learners: int
    rates: PairRates
    by_source_rates: dict[Source, PairRates]


class MistakesReport(TypedDict):
    course_id: int
    classroom_id: int | None
    scope: RoomScopeName
    source: SourceFilter
    classrooms: list[RoomItem]
    chapters: list[ChapterItem]
    summary: MistakeSummary
    knowledge_points: list[WeakPoint]
    questions: Page[WrongQuestion]
