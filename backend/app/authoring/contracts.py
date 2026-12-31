"""External input is deliberately smaller than a generation prompt or stored item."""

import json
from collections import Counter
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StringConstraints, field_validator, model_validator

from ..question_types import ASSESSMENT_KINDS, CORE_OBJECTIVE_KINDS, QuestionKind

Key = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
MAX_ITEMS = 120
MAX_BASIC_BATCH = 4


def basic_budget(count: int) -> int:
    """One JSON envelope plus a bounded allowance for each objective question."""
    return 384 + 900 * count


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class PointRef(Strict):
    kind: Literal["point"]
    point_id: PositiveInt


class PageRef(Strict):
    kind: Literal["page", "quote"]
    material_id: PositiveInt
    page_no: PositiveInt
    quote: str = Field(default="", max_length=1500)
    revision: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_quote(self) -> Self:
        if (self.kind == "quote") != bool(self.quote.strip()):
            raise ValueError("摘引必须来自所选页的非空原文")
        return self


Refs = Annotated[list[Annotated[PageRef | PointRef, Field(discriminator="kind")]], Field(max_length=12)]


class Slot(Strict):
    id: Key
    chapter_id: PositiveInt
    point_id: PositiveInt | None
    kind: QuestionKind
    coding_type: Literal["fill_code", "debug", "design"] | None = None
    after_page_no: PositiveInt | None = None
    note: str = Field(default="", max_length=500)
    refs: Refs = Field(default_factory=list)

    @model_validator(mode="after")
    def type_matches(self) -> Self:
        if self.kind != "python" and self.coding_type is not None:
            raise ValueError("只有编程题可以指定编程题型")
        return self


class Plan(Strict):
    difficulty: Literal["easy", "medium", "hard", "balanced"]
    requirements: str = Field(max_length=1500)
    refs: Refs = Field(default_factory=list)
    slots: list[Slot] = Field(max_length=MAX_ITEMS)

    @field_validator("slots")
    @classmethod
    def unique(cls, slots: list[Slot]) -> list[Slot]:
        if len({slot.id for slot in slots}) != len(slots):
            raise ValueError("同一计划内的题号不能重复")
        return slots


def valid_context(value: dict | None) -> dict | None:
    if value is not None:
        try:
            encoded = json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        except (ValueError, RecursionError, UnicodeError) as exc:
            raise ValueError("无法保存此草稿") from exc
        if len(encoded) > 262144 or b"\\u0000" in encoded:
            raise ValueError("草稿内容过长或包含无效字符")
    return value


class CreateJob(Plan):
    request_id: Key
    title: Title
    origin: Literal["bank", "lesson", "objective", "programming", "assessment", "goals"]
    source: Literal["all_new", "bank_first"]
    material_id: PositiveInt | None = None
    context: dict[str, Any] = Field(default_factory=dict)
    generate_ids: list[Key] | None = Field(default=None, max_length=MAX_ITEMS)

    _context = field_validator("context")(valid_context)

    @model_validator(mode="after")
    def check_slots(self) -> Self:
        if not self.slots and self.generate_ids != []:
            raise ValueError("请先选择要生成的题目")
        if self.generate_ids is not None and (
            len(set(self.generate_ids)) != len(self.generate_ids) or not set(self.generate_ids).issubset({s.id for s in self.slots})
        ):
            raise ValueError("试出范围不在当前计划中")
        if self.origin != "bank" and len({s.chapter_id for s in self.slots}) > 1:
            raise ValueError("活动和随堂练习只能在同一章内出题")
        if self.origin == "lesson":
            if not self.material_id or any(not s.after_page_no or s.kind not in CORE_OBJECTIVE_KINDS for s in self.slots):
                raise ValueError("随堂练习须指定所在课件和插入页，只能出单选、多选、判断、填空")
            if max(Counter(s.after_page_no for s in self.slots).values(), default=0) > 5:
                raise ValueError("每个插入页最多安排五道随堂练习")
        elif self.material_id or any(s.after_page_no for s in self.slots):
            raise ValueError("只有随堂练习需要指定插入页")
        if self.origin == "assessment" and any(s.kind not in ASSESSMENT_KINDS for s in self.slots):
            raise ValueError("测验不能包含练习专用题型")
        if self.origin == "programming" and any(s.kind != "python" for s in self.slots):
            raise ValueError("编程练习只支持编程题")
        if self.origin in {"objective", "goals"} and any(s.kind == "python" for s in self.slots):
            raise ValueError("客观练习不能包含编程题")
        if self.origin == "goals" and any(not s.point_id for s in self.slots):
            raise ValueError("请先选择知识点")
        return self


class Selection(Strict):
    id: Key
    version: PositiveInt


class Edit(Strict):
    title: Title | None = None
    prompt: str | None = Field(default=None, min_length=1, max_length=30000)
    explanation: str | None = Field(default=None, max_length=2000)
    options: list[str] | None = Field(default=None, max_length=20)
    answer: str | bool | int | float | list[str] | None = None
    hints: list[str] | None = Field(default=None, max_length=10)


class Action(Strict):
    request_id: Key
    expected_revision: PositiveInt | None = None
    expected_plan_revision: PositiveInt | None = None
    action: Literal[
        "generate",
        "retry",
        "regenerate",
        "replace",
        "cancel",
        "stop",
        "check",
        "uncheck",
        "skip",
        "unskip",
        "keep",
        "revise",
        "ai_review",
        "accept",
        "discard",
        "edit",
        "approve",
        "save",
    ]
    slots: list[Selection] = Field(max_length=MAX_ITEMS)
    context: dict[str, Any] | None = None
    plan: Plan | None = None
    note: str = Field(default="", max_length=1500)
    refs: Refs = Field(default_factory=list)
    omit_rounds: list[PositiveInt] = Field(default_factory=list, max_length=6)
    edit: Edit | None = None
    _context = field_validator("context")(valid_context)

    @model_validator(mode="after")
    def check_selection(self) -> Self:
        if self.action == "stop" and self.slots:
            raise ValueError("停止生成适用于整个任务")
        if self.action not in {"save", "cancel", "stop"} and not self.slots:
            raise ValueError("请指定题目")
        if len({s.id for s in self.slots}) != len(self.slots):
            raise ValueError("同一题目不能重复操作")
        if self.action in {"revise", "replace", "edit", "accept", "discard", "ai_review"} and len(self.slots) != 1:
            raise ValueError("请逐题操作")
        if self.action == "replace" and len(self.note) > 500:
            raise ValueError("本题补充最多 500 字")
        if self.omit_rounds and self.action != "revise":
            raise ValueError("仅改题时可以移除历史要求")
        if self.action == "revise" and not self.note.strip() and not self.refs:
            raise ValueError("请填写改题要求")
        if self.action == "edit" and (not self.edit or not self.edit.model_dump(exclude_none=True)):
            raise ValueError("请填写修改内容")
        if self.plan and self.action not in {"generate", "retry", "save"}:
            raise ValueError("当前操作不能变更出题计划")
        return self


class Template(Strict):
    id: Key | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    text: str = Field(min_length=1, max_length=3000)
    revision: PositiveInt | None = None
