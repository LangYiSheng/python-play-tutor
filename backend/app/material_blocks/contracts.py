"""Request validation and public projections for inserted exercises."""

from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import AliasChoices, AliasPath, BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator

from app.question_domain import grading_receipt
from app.question_types import CORE_OBJECTIVE_KINDS, CoreObjectiveKind as Kind
from app.question_usages import QuestionUsageFields

OBJECTIVE_KINDS = frozenset(CORE_OBJECTIVE_KINDS)
Answer = str | bool | list[str]
MAX_INTEGER = 2_147_483_647
PositiveInteger = Annotated[int, Field(ge=1, le=MAX_INTEGER)]
SortOrder = Annotated[int, Field(ge=-2_147_483_648, le=MAX_INTEGER)]


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ExerciseConfig(Request):
    question_ids: list[str]

    @field_validator("question_ids")
    @classmethod
    def distinct_questions(cls, values: list[str]) -> list[str]:
        ids = list(dict.fromkeys(values))
        if not 1 <= len(ids) <= 5:
            raise ValueError("每页随堂练习须选择 1 至 5 道不同题目")
        return ids


class PageFields(Request):
    after_page_no: PositiveInteger
    title: str = Field(default="", max_length=200)
    knowledge_point_id: PositiveInteger | None = None
    review_page_no: PositiveInteger | None = None


class CreatePage(PageFields):
    sort_order: SortOrder = 0
    block_type: str = "exercise"
    config: ExerciseConfig

    @field_validator("block_type")
    @classmethod
    def supported(cls, value: str) -> str:
        if value == "code_playground":
            raise ValueError("可运行代码页将在后续版本开放")
        if value != "exercise":
            raise ValueError("未知插页类型")
        return value


class UpdatePage(Request):
    after_page_no: PositiveInteger | None = None
    sort_order: SortOrder | None = None
    block_type: str | None = None
    title: str | None = Field(default=None, max_length=200)
    knowledge_point_id: PositiveInteger | None = None
    review_page_no: PositiveInteger | None = None
    config: ExerciseConfig | None = None


class Position(Request):
    id: PositiveInteger
    after_page_no: PositiveInteger
    sort_order: SortOrder


class Reorder(Request):
    items: list[Position]


class Recommend(Request):
    questions_per_page: int = Field(default=2, ge=1, le=5)
    randomize: bool = False


class PageSnapshot(PageFields):
    question_ids: list[str]


class RecommendedPage(PageFields):
    inserted_page_id: PositiveInteger | None = None
    question_ids: list[str]
    expected_page: PageSnapshot | Literal["empty"] | None = None


class Apply(Request):
    items: list[RecommendedPage] = Field(min_length=1)


class Counts(Request):
    single: int = Field(default=0, ge=0)
    multiple: int = Field(default=0, ge=0)
    true_false: int = Field(default=0, ge=0)
    fill_blank: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def total(self) -> Self:
        if not 1 <= sum(self.model_dump().values()) <= 5:
            raise ValueError("每次须生成 1 至 5 道题")
        return self


class DraftRequest(Request):
    knowledge_point_id: PositiveInteger | None = None
    page_nos: list[PositiveInteger] | None = Field(default=None, min_length=1)
    after_page_no: PositiveInteger | None = None
    counts: Counts | None = None
    difficulty: Literal["easy", "balanced", "hard"] = "balanced"


class BatchDraftTarget(Request):
    knowledge_point_id: PositiveInteger
    page_nos: list[PositiveInteger] | None = Field(default=None, min_length=1)
    after_page_no: PositiveInteger | None = None
    missing_count: int = Field(default=1, ge=1, le=5)
    counts: Counts | None = None


class BatchDraftRequest(Request):
    items: list[BatchDraftTarget] = Field(min_length=1, max_length=100)
    difficulty: Literal["easy", "balanced", "hard"] = "balanced"


class ReviewedQuestion(Request):
    title: str
    kind: Kind
    prompt: str
    options: list[str] = Field(default_factory=list)
    answer: Answer
    explanation: str = Field(default="", max_length=2000)
    difficulty: str = Field(default="", max_length=32)
    page_no: PositiveInteger | None = None


class Approve(PageFields):
    inserted_page_id: PositiveInteger | None = None
    existing_question_ids: list[str] = Field(default_factory=list)
    approved_questions: list[ReviewedQuestion] = Field(default_factory=list, max_length=5)


class BatchSelection(Request):
    knowledge_point_id: PositiveInteger
    target_count: int = Field(ge=1, le=5)
    bank_ids: list[str] = Field(default_factory=list, max_length=5)
    adopted: list[ReviewedQuestion] = Field(default_factory=list, max_length=5)
    inserted_page_id: PositiveInteger | None = None


class BatchJobRequest(BatchDraftRequest):
    selection: list[BatchSelection] = Field(default_factory=list, max_length=100)


class BatchApproveRequest(Request):
    draft_job_id: str | None = Field(default=None, max_length=36)
    items: list[Approve] = Field(min_length=1, max_length=100)
    request_id: str | None = Field(default=None, min_length=8, max_length=64)


class Submit(Request):
    chapter_id: PositiveInteger
    classroom_id: PositiveInteger
    question_id: str
    answer: Answer
    idempotency_key: str = Field(min_length=8, max_length=100)


class TeacherTrial(Request):
    question_id: str = Field(min_length=1)
    answer: Answer


class PublicQuestion(BaseModel):
    id: str
    title: str
    kind: Kind
    prompt: str
    options: list[str]
    hints: list[str]
    source_page_no: int | None = None
    definition: dict[str, Any] | None = None


class TeacherQuestion(PublicQuestion, QuestionUsageFields):
    status: str
    difficulty: str
    explanation: str
    knowledge_point_ids: list[int]


class Candidate(TeacherQuestion):
    matched_knowledge_point: bool


class Candidates(BaseModel):
    items: list[Candidate]


class PageInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    material_id: int
    after_page_no: int
    sort_order: int
    block_type: str
    title: str
    knowledge_point_id: int | None
    knowledge_point_title: str | None = None
    review_page_no: int | None


class InsertedPageItem(PageInfo):
    config: ExerciseConfig
    questions: list[TeacherQuestion]
    missing_question_ids: list[str]


class InsertedPages(BaseModel):
    material_id: int
    total_pages: int
    items: list[InsertedPageItem]


class CleanupResult(BaseModel):
    removed: int
    realigned: int = 0
    items: list[InsertedPageItem]


class Segment(BaseModel):
    knowledge_point_id: int
    title: str
    section: str
    pages: list[int]
    start_page: int
    end_page: int


class Recommendation(BaseModel):
    knowledge_point_id: int
    knowledge_point_title: str
    section: str
    pages: list[int]
    after_page_no: int
    review_page_no: int
    title: str
    already_exists: bool
    available_ready_count: int
    recommended_questions: list[TeacherQuestion]
    needs_ai_generation: bool
    existing_page_id: int | None = None
    existing_title: str | None = None
    existing_after_page_no: int | None = None
    existing_review_page_no: int | None = None
    ambiguous_existing_pages: bool = False
    existing_questions: list[TeacherQuestion] = Field(default_factory=list)
    candidate_questions: list[TeacherQuestion] = Field(default_factory=list)


class Recommendations(BaseModel):
    material_id: int
    has_knowledge_points: bool
    recommendations: list[Recommendation]
    batch_job_id: str | None = None


class Applied(BaseModel):
    created: list[InsertedPageItem]
    items: list[InsertedPageItem]


class Draft(ReviewedQuestion):
    temp_id: str
    page_no: int | None


class Drafts(BaseModel):
    drafts: list[Draft]
    skipped: int


class BatchDraftGroup(BaseModel):
    knowledge_point_id: int
    knowledge_point_title: str
    drafts: list[Draft] = Field(default_factory=list)
    skipped: int = 0
    error: str = ""


class BatchDrafts(BaseModel):
    groups: list[BatchDraftGroup]


class Approval(BaseModel):
    created_questions: list[TeacherQuestion]
    inserted_page: InsertedPageItem


class BatchApproval(BaseModel):
    created_questions: list[TeacherQuestion]
    created_pages: list[InsertedPageItem]
    items: list[InsertedPageItem]


class AttemptView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    question_id: str
    question_revision: int | None = None
    inserted_page_id: int | None
    attempt_no: int
    is_first_attempt: bool
    is_correct: bool
    answer: Answer
    status: Literal["accepted", "wrong_answer"] = Field(validation_alias=AliasChoices("status", AliasPath("feedback", "status")))
    feedback: dict[str, str]
    created_at: datetime

    @computed_field
    def grading(self) -> dict[str, Any]:
        return grading_receipt(self.question_id, self.question_revision, self.status)


class Progress(BaseModel):
    total_questions: int
    answered_questions: int
    correct_questions: int
    completed: bool
    all_correct: bool
    has_wrong: bool


class StudentQuestion(PublicQuestion):
    latest_attempt: AttemptView | None
    attempt_count: int
    ever_correct: bool
    first_attempt_correct: bool | None = None
    had_wrong_attempt: bool = False


class StudentPage(PageInfo):
    questions: list[StudentQuestion]
    progress: Progress


class StudentPages(BaseModel):
    material_id: int
    total_pages: int
    knowledge_segments: list[Segment]
    items: list[StudentPage]


class SubmitResult(BaseModel):
    inline_exercise_total: int
    inline_exercise_answered: int
    inline_exercise_correct: int
    reading_next_star_hint: str | None
    reading_stars: int
    chapter_stars_earned: int
    boss_unlocked: bool
    attempt: AttemptView
    review_page_no: int | None
    knowledge_point_id: int | None
    knowledge_point_title: str | None
    page_progress: Progress
