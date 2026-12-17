"""Strict Pydantic v2 request/response schemas for Course Studio HTTP APIs."""

from __future__ import annotations

import json
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator

from app.question_usages import QuestionUsageFields

from ..coding_questions import CODING_TYPES, normalize_question_usage
from ..practice_rules import PracticeGoal
from ..question_types import STRUCTURED_KINDS
from .engine import coding_exercises as coding_exercises_engine
from .engine import exercises as exercises_engine

_ALLOWED_OBJECTIVE_ALIASES = frozenset(
    {"single", "single_choice", "multiple", "multiple_choice", "true_false", "boolean", "judge", "fill_blank", "fill", "blank", *STRUCTURED_KINDS}
)


class JobProgress(BaseModel):
    model_config = ConfigDict(extra="forbid")

    done: int = 0
    total: int = 0
    message: str = ""


class JobSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    course_instance_id: int
    kind: str
    scope_key: str
    status: str
    progress: JobProgress
    result: dict[str, Any] | None = None
    error: str = ""
    cancel_requested: bool = False
    retried: bool = False
    started_at: str | None = None
    finished_at: str | None = None
    created_at: str
    updated_at: str


class JobOutputQuestion(BaseModel):
    id: str
    title: str


class JobDetail(JobSnapshot):
    output_questions: list[JobOutputQuestion]


class JobListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    jobs: list[JobSnapshot]


class PacingSectionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    section: str
    target_minutes: float
    pages: list[int]
    chars: int
    budget: int
    seconds: float


class PacingPageItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    page: int
    section: str
    kind: str
    chars: int
    budget: int
    pauses: int
    seconds: float
    over: bool
    severe: bool
    under: bool


class PacingPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: int
    summary: str
    total_chars: int
    total_seconds: float
    formatted_time: str
    section_minutes: float
    chapter_minutes: float
    sections: list[PacingSectionItem]
    pages: list[PacingPageItem]


class KnowledgeExtractRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_ids: list[int] | None = Field(default=None, max_length=50)

    @field_validator("material_ids")
    @classmethod
    def check_material_ids(cls, value: list[int] | None) -> list[int] | None:
        if value is not None and any(type(item) is not int or item < 1 for item in value):
            raise ValueError("资料 ID 必须为正整数")
        return list(dict.fromkeys(value)) if value is not None else None


class KnowledgeSourceItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: int
    material_title: str
    pages: list[int]


class KnowledgePointSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    stable_id: str
    chapter_id: int
    title: str
    section: str = ""
    brief: str = ""
    question_count: int = 0
    sources: list[KnowledgeSourceItem] = Field(default_factory=list)


class ChapterMaterialSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    stable_id: str
    title: str
    kind: str
    pages: int


class ChapterKnowledgeSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    stable_id: str
    title: str
    order_index: int
    materials: list[ChapterMaterialSummary]
    points: list[KnowledgePointSummary]


class KnowledgeOverviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapters: list[ChapterKnowledgeSummary]


class PointQuotaInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    knowledge_point_id: int = Field(ge=1, strict=True)
    single: int = Field(default=0, ge=0, le=20)
    multiple: int = Field(default=0, ge=0, le=20)
    true_false: int = Field(default=0, ge=0, le=20)
    fill_blank: int = Field(default=0, ge=0, le=20)
    code_order: int = Field(default=0, ge=0, le=20)
    code_compare: int = Field(default=0, ge=0, le=20)
    code_input: int = Field(default=0, ge=0, le=20)


ExerciseDifficulty = Literal["balanced", "foundational", "challenging"]
ActivityAssemblyMode = Literal["fixed", "goals"]
PaperCategory = Literal["assessment", "objective_practice"]


class ExerciseGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: int | None = Field(default=None, ge=1)
    counts: dict[str, int] | None = None
    point_quotas: list[PointQuotaInput] | None = Field(default=None, max_length=60)
    difficulty: ExerciseDifficulty = "balanced"
    usage: Literal["both", "assessment"] = "both"
    paper_mode: ActivityAssemblyMode | None = None
    paper_activity_id: str | None = Field(default=None, min_length=1, max_length=100)
    paper_batch_id: str | None = Field(default=None, min_length=8, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")

    @field_validator("usage", mode="before")
    @classmethod
    def check_usage(cls, value: Any) -> Any:
        if value is None:
            return "both"
        if isinstance(value, str):
            return normalize_question_usage(value)
        return value

    @field_validator("counts")
    @classmethod
    def check_counts(cls, value: dict[str, int] | None) -> dict[str, int] | None:
        if value is None:
            return None
        cleaned: dict[str, int] = {}
        for key, raw in value.items():
            norm = str(key or "").strip().lower()
            canon = exercises_engine.canonical_type(norm)
            if norm not in _ALLOWED_OBJECTIVE_ALIASES or canon not in exercises_engine.OBJECTIVE_TYPES:
                raise ValueError("AI 智能出题仅支持单选、多选、判断、单空填空、代码排序和代码辨析题，不支持简答题")
            if raw < 0 or raw > 30:
                raise ValueError("单题型生成数量需在 0 到 30 之间")
            if raw > 0:
                cleaned[canon] = cleaned.get(canon, 0) + int(raw)
                if cleaned[canon] > exercises_engine.MAX_PER_TYPE:
                    raise ValueError("同一题型累计生成数量不能超过 30 道")
        return cleaned

    @model_validator(mode="after")
    def require_target(self) -> ExerciseGenerateRequest:
        if self.paper_mode is None and (self.paper_activity_id is not None or self.paper_batch_id is not None):
            raise ValueError("绑定练习补题任务时须指定练习模式")
        if self.paper_mode is not None and self.usage != "both":
            raise ValueError("客观练习不能生成测验专用题")
        if self.usage == "assessment" and any(
            (self.counts or {}).get(kind) or any(getattr(q, kind) for q in self.point_quotas or [])
            for kind in STRUCTURED_KINDS
        ):
            raise ValueError("代码排序题和代码辨析题仅可用于客观练习")
        has_counts = bool(self.counts and sum(self.counts.values()) > 0)
        has_quotas = bool(
            self.point_quotas
            and any(getattr(q, kind) for q in self.point_quotas for kind in exercises_engine.OBJECTIVE_TYPES)
        )
        if not has_counts and not has_quotas:
            raise ValueError("请至少设置一种客观题题量或知识点配额")
        return self


class ExerciseValidateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool
    total: int
    skipped_non_objective: int = 0
    errors: list[str]
    warnings: list[str]


class QuestionAiEditCurrent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(default="", max_length=30000)
    options: list[str] | None = Field(default=None, max_length=8)
    answer: Any = None
    explanation: str = Field(default="", max_length=2000)
    difficulty: str = Field(default="", max_length=16)


class QuestionAiEditRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instruction: str = Field(min_length=1, max_length=600)
    current: QuestionAiEditCurrent | None = None

    @field_validator("instruction")
    @classmethod
    def strip_instruction(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("请输入修改要求")
        return cleaned


class QuestionAiEditResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str
    title: str = ""
    options: list[str]
    answer: Any
    explanation: str
    difficulty: str


StrictPositiveInt = Annotated[int, Field(strict=True, ge=1)]
CodingDifficulty = Literal["balanced", "易", "中", "难"]
CodingUsage = Literal["both", "assessment"]


class CodingExerciseGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: int | None = Field(default=None, ge=1)
    counts: dict[str, int]
    difficulty: CodingDifficulty = "balanced"
    usage: CodingUsage = "both"
    knowledge_point_ids: list[int] | None = Field(default=None, max_length=20)
    slot_point_ids: dict[str, list[StrictPositiveInt | None]] = Field(default_factory=dict)
    allowed_syntax_note: str = Field(default="", max_length=400)
    enable_blind_solve: bool = True

    @field_validator("usage", mode="before")
    @classmethod
    def check_coding_usage(cls, value: Any) -> Any:
        if value is None:
            return "both"
        if isinstance(value, str):
            return normalize_question_usage(value)
        return value

    @field_validator("counts")
    @classmethod
    def check_coding_counts(cls, value: dict[str, int]) -> dict[str, int]:
        cleaned: dict[str, int] = {}
        for key, raw in value.items():
            norm = str(key or "").strip().lower()
            if norm not in CODING_TYPES:
                raise ValueError("编程题形式仅支持 fill_code（程序填空）、debug（程序改错）和 design（程序设计）")
            if type(raw) is not int or raw < 0 or raw > coding_exercises_engine.MAX_PER_CODING_TYPE:
                raise ValueError(f"单种编程形式生成数量需在 0 到 {coding_exercises_engine.MAX_PER_CODING_TYPE} 之间")
            if raw > 0:
                cleaned[norm] = cleaned.get(norm, 0) + raw
        total = sum(cleaned.values())
        if total <= 0:
            raise ValueError("请至少设置一种编程题形式的生成数量")
        if total > coding_exercises_engine.MAX_TOTAL_CODING_PER_JOB:
            raise ValueError(f"单次 AI 编程出题最多生成 {coding_exercises_engine.MAX_TOTAL_CODING_PER_JOB} 道，请分批生成")
        return cleaned

    @field_validator("knowledge_point_ids")
    @classmethod
    def check_kp_ids(cls, value: list[int] | None) -> list[int] | None:
        if value is not None and any(type(item) is not int or item < 1 for item in value):
            raise ValueError("知识点 ID 必须为正整数")
        return list(dict.fromkeys(value)) if value is not None else None

    @model_validator(mode="after")
    def check_slot_points(self) -> CodingExerciseGenerateRequest:
        focus = set(self.knowledge_point_ids or [])
        for kind, ids in self.slot_point_ids.items():
            if self.counts.get(kind) != len(ids):
                raise ValueError("各编程题型的知识点列表长度须与该题型题数一致")
            if any(kid is not None and kid not in focus for kid in ids):
                raise ValueError("题位绑定的知识点须在本次所选知识点内")
        return self


ExamSectionType = Literal[
    "single", "multiple", "true_false", "fill_blank",
    "single_choice", "multiple_choice", "boolean", "fill",
]


class ExamSectionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: ExamSectionType
    count: int = Field(ge=1, le=200)
    scoreEach: float = Field(gt=0, le=100)


class ExamGapsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_ids: list[int] = Field(min_length=1, max_length=100)
    sections: list[ExamSectionInput] = Field(min_length=1, max_length=10)
    ab_mode: bool = False
    max_overlap_rate: float = Field(default=0.0, ge=0.0, le=0.5)
    include_unreviewed: bool = False

    @field_validator("chapter_ids")
    @classmethod
    def unique_chapters(cls, value: list[int]) -> list[int]:
        if any(type(cid) is not int or cid < 1 for cid in value):
            raise ValueError("章节 ID 必须为正整数")
        return list(dict.fromkeys(value))


class ExamGenerateRequest(ExamGapsRequest):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=80)
    subtitle: str = Field(default="", max_length=80)
    exam_mode: str = Field(default="闭卷", max_length=20)
    duration_minutes: int = Field(default=90, ge=15, le=300)
    total_score: float = Field(default=100, gt=0, le=500)
    chapter_weights: dict[int, float] | None = None


class ExamFillGapsRequest(ExamGapsRequest):
    model_config = ConfigDict(extra="forbid")

    multiplier: int = Field(default=1, ge=1, le=3)


class ExamPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=80)
    subtitle: str | None = Field(default=None, max_length=80)
    examMode: str | None = Field(default=None, max_length=20)
    durationMinutes: int | None = Field(default=None, ge=15, le=300)
    action: Literal["replace", "move", "score", "remove", "add"] | None = None
    variant: Literal["A", "B"] = "A"
    uid: str | None = None
    candidateId: str | None = None
    candidateChapter: str | None = None
    direction: Literal["up", "down"] | None = None
    score: float | None = Field(default=None, gt=0, le=100)


ActivityAssemblyCategory = Literal["assessment", "objective_practice", "programming_practice"]
ActivityDifficultyFilter = Literal["all", "易", "中", "难"]
StrictQuotaCount = Annotated[int, Field(strict=True, ge=0, le=500)]


class ActivityInventoryPointItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    title: str
    section: str = ""
    ready_total: int
    draft_total: int
    ready_by_slot: dict[str, int]
    draft_by_slot: dict[str, int]


class ActivityInventoryExistingItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    kind: Literal["practice", "assessment"]
    practice_kind: Literal["objective", "programming"] | None = None
    required: bool
    published: bool
    mode: ActivityAssemblyMode
    question_count: int
    goal_count: int


class ActivityInventoryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: int
    chapter_title: str
    category: ActivityAssemblyCategory
    difficulty: ActivityDifficultyFilter
    total_ready: int
    total_draft: int
    untagged_ready: int
    untagged_draft: int
    excluded_conflict_count: int = 0
    ready_by_slot: dict[str, int]
    draft_by_slot: dict[str, int]
    untagged_ready_by_slot: dict[str, int]
    untagged_draft_by_slot: dict[str, int]
    points: list[ActivityInventoryPointItem]
    existing_activities: list[ActivityInventoryExistingItem]
    seconds_by_slot: dict[str, tuple[int, int, int]]


class ActivityPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: StrictPositiveInt
    category: ActivityAssemblyCategory
    mode: ActivityAssemblyMode
    minutes: Literal[10, 20, 30]
    difficulty: Literal["易", "中", "难"] = "中"
    assessment_only: bool = True

    @model_validator(mode="after")
    def check_mode(self) -> ActivityPlanRequest:
        if self.mode == "goals" and self.category != "objective_practice":
            raise ValueError("仅客观练习支持按知识点抽题")
        return self


class ActivityPlanRow(BaseModel):
    knowledge_point_id: int
    slots: list[str]
    draw: int = 0
    pool_by_kind: dict[str, int] = Field(default_factory=dict)
    reserve: int
    pages: list[int]


class ActivityPlanResponse(BaseModel):
    strategy: str
    rows: list[ActivityPlanRow]
    estimated_seconds: int
    trimmed: int


class ActivityAssemblyGoalInput(PracticeGoal):
    model_config = ConfigDict(extra="forbid")

    reserve: StrictQuotaCount = 0


class ActivityAssemblyPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: StrictPositiveInt
    category: ActivityAssemblyCategory
    mode: ActivityAssemblyMode = "fixed"
    difficulty: ActivityDifficultyFilter = "all"
    knowledge_point_ids: list[StrictPositiveInt] = Field(default_factory=list, max_length=65)
    include_untagged: bool = False
    quotas: dict[str, StrictQuotaCount] = Field(default_factory=dict)
    goals: list[ActivityAssemblyGoalInput] = Field(default_factory=list, max_length=65)
    exclude_question_ids: list[str] = Field(default_factory=list, max_length=500)
    keep_question_ids: list[str] = Field(default_factory=list, max_length=500)
    seed: Annotated[int, Field(strict=True)] | None = None
    assessment_only: bool = False

    @model_validator(mode="after")
    def coding_uses_fixed_questions(self) -> ActivityAssemblyPreviewRequest:
        if self.category == "programming_practice" and self.mode != "fixed":
            raise ValueError("编程练习仅支持固定题单")
        return self

    @field_validator("knowledge_point_ids")
    @classmethod
    def check_knowledge_point_ids(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))

    @field_validator("quotas")
    @classmethod
    def check_quotas(cls, value: dict[str, int]) -> dict[str, int]:
        cleaned: dict[str, int] = {}
        for key, raw in value.items():
            norm = str(key or "").strip()
            if not norm:
                raise ValueError("题型配额键名不能为空")
            cleaned[norm] = raw
        return cleaned

    @field_validator("exclude_question_ids", "keep_question_ids")
    @classmethod
    def check_exclude_question_ids(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in value:
            if not isinstance(item, str) or not item.strip() or len(item) > 100:
                raise ValueError("排除题目 ID 格式无效")
            cleaned.append(item.strip())
        return list(dict.fromkeys(cleaned))


class ActivityKnowledgeCoverage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    covered: int
    total: int


class ActivityPreviewSlotRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slot: str
    label: str
    requested: int
    available_ready: int
    available_draft: int
    picked: int
    shortage: int
    ai_supported: bool


class ActivityPreviewGoalRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    knowledge_point_id: int
    title: str
    required_total: int
    reserve: int = 0
    target_pool_total: int = 0
    by_kind: dict[str, int]
    available_ready: int
    available_draft: int
    shortage: int
    by_kind_shortages: dict[str, int]
    ready_by_kind: dict[str, int]
    draft_by_kind: dict[str, int]


class ActivityPreviewQuestion(QuestionUsageFields):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    kind: str
    slot: str
    coding_type: str
    difficulty: str
    usage: str
    has_samples: bool
    prompt_preview: str
    knowledge_point_ids: list[int]
    knowledge_point_titles: list[str]
    can_approve: bool = True


class ActivityAssemblyPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool
    mode: ActivityAssemblyMode
    category: ActivityAssemblyCategory
    chapter_id: int
    total_requested: int
    total_picked: int
    total_shortage: int
    total_draft_available: int
    global_error: str
    knowledge_coverage: ActivityKnowledgeCoverage
    slot_rows: list[ActivityPreviewSlotRow]
    goal_rows: list[ActivityPreviewGoalRow]
    feasible_goals: list[PracticeGoal] = Field(default_factory=list)
    questions: list[ActivityPreviewQuestion]
    invalid_keep_question_ids: list[str] = Field(default_factory=list)
    ai_objective_counts: dict[str, int]
    ai_point_quotas: list[PointQuotaInput]
    ai_coding_counts: dict[str, int]
    ai_knowledge_point_ids: list[int]


class ActivityReplacementCandidatesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: StrictPositiveInt
    category: ActivityAssemblyCategory
    slot: str = Field(min_length=1, max_length=32)
    knowledge_point_ids: list[StrictPositiveInt] = Field(default_factory=list, max_length=65)
    include_untagged: bool = False
    difficulty: ActivityDifficultyFilter = "all"
    exclude_question_ids: list[str] = Field(default_factory=list, max_length=500)
    prefer_knowledge_point_ids: list[StrictPositiveInt] = Field(default_factory=list, max_length=65)
    assessment_only: bool = False

    @field_validator("knowledge_point_ids", "prefer_knowledge_point_ids")
    @classmethod
    def check_kp_id_lists(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))

    @field_validator("exclude_question_ids")
    @classmethod
    def check_exclude_ids(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in value:
            if not isinstance(item, str) or not item.strip() or len(item) > 100:
                raise ValueError("排除题目 ID 格式无效")
            cleaned.append(item.strip())
        return list(dict.fromkeys(cleaned))


class ActivityReplacementCandidatesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidates: list[ActivityPreviewQuestion]


class ActivityAssemblyDraftsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: StrictPositiveInt
    category: ActivityAssemblyCategory
    knowledge_point_ids: list[StrictPositiveInt] = Field(default_factory=list, max_length=65)
    include_untagged: bool = False
    difficulty: ActivityDifficultyFilter = "all"
    assessment_only: bool = False

    @field_validator("knowledge_point_ids")
    @classmethod
    def check_knowledge_point_ids(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))


class ActivityDraftQuestion(ActivityPreviewQuestion):
    needs_example_run: bool = False


class ActivityAssemblyDraftsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chapter_id: int
    category: ActivityAssemblyCategory
    total: int
    items: list[ActivityDraftQuestion]


class PaperJobsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_ids: list[Annotated[str, Field(min_length=1, max_length=36)]] = Field(max_length=100)

    @field_validator("job_ids")
    @classmethod
    def unique_jobs(cls, ids: list[str]) -> list[str]:
        if len(set(ids)) != len(ids):
            raise ValueError("补题任务不能重复")
        return ids


class PaperWorkspace(PaperJobsRequest):
    question_ids: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(max_length=500)
    state: dict[str, JsonValue] = Field(default_factory=dict)

    @field_validator("question_ids")
    @classmethod
    def unique_questions(cls, ids: list[str]) -> list[str]:
        if len(set(ids)) != len(ids):
            raise ValueError("试卷题目不能重复")
        return ids

    @field_validator("state")
    @classmethod
    def bounded_state(cls, state: dict[str, JsonValue]) -> dict[str, JsonValue]:
        encoded = json.dumps(state, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(encoded.encode()) > 65536:
            raise ValueError("试卷编辑设置不能超过 64 KiB")
        return state


class PaperRevision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(strict=True, ge=0)


class PaperUpdate(PaperRevision):
    paper: PaperWorkspace | None


class PaperQuestion(ActivityDraftQuestion):
    status: Literal["draft", "ready"]


class PaperJobsResponse(BaseModel):
    jobs: list[JobSnapshot]
    questions: list[PaperQuestion]


class PaperResponse(PaperUpdate, PaperJobsResponse):
    mode: ActivityAssemblyMode | None = None


class VideoExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    include_subtitles: bool = True
    force: bool = False


class VideoExportBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_ids: list[StrictPositiveInt] | None = Field(default=None, max_length=200)
    include_subtitles: bool = True
    force: bool = False

    @field_validator("material_ids")
    @classmethod
    def check_material_ids(cls, value: list[int] | None) -> list[int] | None:
        if value is None:
            return None
        return list(dict.fromkeys(value))


class VideoChapterMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    page_no: int
    title: str = ""
    start_sec: float = 0.0
    end_sec: float = 0.0
    text: str = ""


class VideoExportInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ready: bool
    stale: bool
    include_subtitles: bool
    page_count: int
    total_pages: int
    duration_seconds: int
    size_bytes: int
    chapters: list[VideoChapterMeta]
    updated_at: str | None = None
    stream_url: str
    download_url: str
    subtitles_url: str


class CourseVideoChapter(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    title: str
    order_index: int


class CourseVideoItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material_id: int
    title: str
    kind: str
    source_type: Literal["narrated_deck", "uploaded_video"]
    status: str
    chapter_ids: list[int]
    total_pages: int
    playable_pages: int
    accepted_pages: int
    inserted_exercise_count: int = 0
    estimated_seconds: int
    size_bytes: int
    export: VideoExportInfo | None = None
    active_job: JobSnapshot | None = None
    media_url: str | None = None


class CourseVideosResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ffmpeg_available: bool
    chapters: list[CourseVideoChapter]
    items: list[CourseVideoItem]


class VideoExportTriggerResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    already_current: bool
    job: JobSnapshot | None = None
    export: VideoExportInfo | None = None


class VideoExportBatchResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enqueued: list[JobSnapshot]
    skipped_ready: int
    skipped_running: int
    skipped_unready: int
