"""Reusable question input contracts and pure payload validation."""

import json
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt, field_validator, model_validator

from app.coding_questions import normalize_question_source_usage, validate_coding_metadata
from app.question_types import STRUCTURED_KINDS, QuestionKind, question_type
from app.interactive_practice import InteractiveContent


class QuestionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=200)
    kind: QuestionKind
    prompt: str = Field(min_length=1, max_length=30000)
    chapter_ids: list[int] = Field(default_factory=list, max_length=65)
    knowledge_point_ids: list[int] = Field(default_factory=list, max_length=65)
    source_type: Literal["ai_generated", "imported"] = "imported"
    status: Literal["draft", "ready", "disabled"] = "draft"
    options: list = Field(default_factory=list, max_length=20)
    samples: list = Field(default_factory=list, max_length=20)
    hints: list[str] = Field(default_factory=list, max_length=10)
    starter_code: str = Field(default="", max_length=20000)
    structure: dict | None = None
    interactive: InteractiveContent | None = None
    answer: dict | list | str | bool | StrictInt | StrictFloat | None = None
    hidden_cases: list = Field(default_factory=list, max_length=20)
    source: dict = Field(default_factory=dict)

    @field_validator("chapter_ids", "knowledge_point_ids", mode="before")
    @classmethod
    def valid_ids(cls, value):
        from app.curriculum import validate_id_list

        return validate_id_list(value)

    @field_validator("id", "title", "prompt")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("题目标识、标题与题干不能为空白")
        return value.strip()

    @field_validator("source")
    @classmethod
    def normalize_source_usage(cls, value: dict) -> dict:
        return normalize_question_source_usage(value)

    @field_validator("source", "options", "answer", "structure")
    @classmethod
    def bounded_json(cls, value):
        if value is not None and len(json.dumps(value, ensure_ascii=False)) > 30000:
            raise ValueError("题目选项、答案或来源超过30000字符")
        return value

    @field_validator("hints")
    @classmethod
    def validate_hints(cls, hints):
        if any(not hint.strip() or len(hint) > 2000 for hint in hints):
            raise ValueError("每条提示须为1至2000字符")
        return hints

    @field_validator("samples", "hidden_cases")
    @classmethod
    def validate_cases(cls, cases):
        for case in cases:
            if not isinstance(case, dict) or set(case) not in ({"input", "output"}, {"input", "expected_output"}):
                raise ValueError("用例必须包含 input 和 output 或 expected_output，不能附加其他字段")
            if any(not isinstance(value, str) or len(value) > 10000 for value in case.values()):
                raise ValueError("用例输入和输出必须为不超过10000字符的字符串")
        return cases

    @model_validator(mode="after")
    def validate_question_type(self):
        if self.kind in STRUCTURED_KINDS:
            if self.options or self.samples or self.hidden_cases or self.starter_code:
                raise ValueError("代码理解题请使用结构化题面，不使用选项或编程题用例")
            if self.source.get("usage") == "assessment":
                raise ValueError("代码理解题仅可用于客观练习，不能设为测验专用")
        elif self.structure is not None:
            raise ValueError("当前题型不支持结构化代码题面")
        if self.kind != "interactive" and self.interactive is not None:
            raise ValueError("只有交互练习题可以配置 HTML、CSS 和 JavaScript")
        if self.status == "ready" and not self.chapter_ids:
            raise ValueError("就绪题目必须关联章节")
        question_type(self.kind).validate_definition(self)
        validate_coding_metadata(self.kind, self.status, self.starter_code, self.answer, self.source)
        return self


class CodingBatchImportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[dict] = Field(min_length=1, max_length=100)
    default_chapter_id: int | None = Field(default=None, ge=1)
    skip_existing: bool = True


class QuestionBatchUsageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_ids: list[str] = Field(min_length=1, max_length=500)
    usage: Literal["both", "assessment"]


class QuestionApprovalInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_ids: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(min_length=1, max_length=100)
    expected_status: Literal["draft", "disabled"] = "draft"


class QuestionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = None
    kind: QuestionKind | None = None
    prompt: str | None = None
    chapter_ids: list[int] | None = None
    knowledge_point_ids: list[int] | None = None
    source_type: Literal["ai_generated", "imported"] | None = None
    status: Literal["draft", "ready", "disabled"] | None = None
    expected_status: Literal["draft", "ready", "disabled"] | None = None
    options: list | None = None
    samples: list | None = None
    hints: list[str] | None = None
    starter_code: str | None = None
    structure: dict | None = None
    interactive: InteractiveContent | None = None
    answer: dict | list | str | bool | StrictInt | StrictFloat | None = None
    hidden_cases: list | None = None
    source: dict | None = None
