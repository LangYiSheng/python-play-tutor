"""Contracts for browser-only counterexample practice. Never run authored code here."""

from __future__ import annotations

from collections.abc import Callable
from importlib.util import module_from_spec, spec_from_file_location
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .answer_values import same_json
from .config import ROOT


def _load_policy() -> tuple[Callable[[str], None], Callable[[object], str], Callable[[str, str], None], tuple[str, ...], tuple[str, ...]]:
    # The same trusted source is bundled into the browser worker. The repository's
    # shared/ directory is outside the backend package and its Python search path.
    spec = spec_from_file_location("compare_policy", ROOT / "shared/compare_policy.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("缺少代码辨析题校验规则")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.validate_program, module.encode_output, module.validate_module, module.COMPARE_METHODS, module.COMPARE_BUILTINS


validate_program, encode_output, validate_module, COMPARE_METHODS, COMPARE_BUILTINS = _load_policy()
_OUTPUT_KEYS = {"A", "B"}
_RECEIPT_KEYS = {"program", "input", *_OUTPUT_KEYS}
_INPUT_TYPES = ("integer", "string", "integer_list", "integer_pair")


def validate_domain(spec: dict[str, Any]) -> None:
    kind = spec.get("type")
    if kind not in _INPUT_TYPES:
        raise ValueError("输入类型须为整数、字符串、整数列表或整数对")
    allowed = {"type"}
    if kind != "string":
        allowed.update(("min", "max"))
        lo, hi = spec.get("min", -10000), spec.get("max", 10000)
        if type(lo) is not int or type(hi) is not int or not -10000 <= lo <= hi <= 10000:
            raise ValueError("整数范围应在 −10000 至 10000 内，下限不能大于上限")
    if kind in ("string", "integer_list"):
        allowed.update(("min_length", "max_length"))
        limit = 100 if kind == "string" else 20
        lo, hi = spec.get("min_length", 0), spec.get("max_length", limit)
        if type(lo) is not int or type(hi) is not int or not 0 <= lo <= hi <= limit:
            raise ValueError(f"长度范围须在 0 至 {limit} 内，下限不能大于上限")
    if set(spec) - allowed:
        raise ValueError("输入类型与范围设置不匹配")


def validate_comparison_input(spec: dict[str, Any], value: object) -> None:
    """Validate the JSON value, including zero and empty inputs, with no type coercion."""
    validate_domain(spec)
    kind = spec["type"]
    if kind == "string":
        if not isinstance(value, str) or not spec.get("min_length", 0) <= len(value) <= spec.get("max_length", 100):
            raise ValueError("请输入长度符合要求的字符串")
        if "\x00" in value:
            raise ValueError("字符串不能包含空字符")
        value.encode("utf-8")
        return
    if kind == "integer":
        values = [value]
    elif not isinstance(value, list):
        raise ValueError("请输入整数列表或整数对")
    else:
        if kind == "integer_pair" and len(value) != 2:
            raise ValueError("整数对需要两个整数")
        if kind == "integer_list" and not spec.get("min_length", 0) <= len(value) <= spec.get("max_length", 20):
            raise ValueError("请输入长度符合要求的整数列表")
        values = value
    if any(type(v) is not int or not spec.get("min", -10000) <= v <= spec.get("max", 10000) for v in values):
        raise ValueError("反例中的每个数都必须是指定范围内的整数")


class Programs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    A: str = Field(min_length=1, max_length=4000)
    B: str = Field(min_length=1, max_length=4000)

    @model_validator(mode="after")
    def check_functions(self) -> Programs:
        for label, source in (("A", self.A), ("B", self.B)):
            try:
                validate_program(source)
            except ValueError as exc:
                raise ValueError(f"程序 {label}：{exc}") from exc
        if self.A.strip() == self.B.strip():
            raise ValueError("两个程序不能完全相同")
        return self


class Comparison(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    programs: Programs
    input: dict[str, Any]

    @model_validator(mode="after")
    def check_input(self) -> Comparison:
        validate_domain(self.input)
        return self


def _validate_outputs(record: dict[str, Any]) -> None:
    for key in ("A", "B"):
        if isinstance(record[key], tuple):
            raise ValueError("请使用 JSON 数组表示元组")
        encode_output(record[key])


def has_comparison_example(answer: object) -> bool:
    if not isinstance(answer, dict) or answer.get("program") not in ("A", "B"):
        return False
    example = answer.get("example")
    return isinstance(example, dict) and {"input", "A", "B"} <= example.keys()


def validate_comparison(question: Any) -> None:
    """Drafts can hold a suggested example. Ready questions require its browser results."""
    data = Comparison.model_validate(question.structure)
    answer = question.answer
    if question.status != "ready" and answer is None:
        return
    if not isinstance(answer, dict) or set(answer) != {"program", "example"} or answer["program"] not in ("A", "B"):
        raise ValueError("请选择正确程序并填写示例反例")
    example = answer["example"]
    if not isinstance(example, dict) or set(example) not in ({"input"}, {"input", *_OUTPUT_KEYS}):
        raise ValueError("示例需包含输入，验证结果须同时包含程序 A 和 B 的返回值")
    validate_comparison_input(data.input, example["input"])
    if "A" not in example:
        if question.status == "ready":
            raise ValueError("请先打开编辑器，在浏览器运行并验证示例反例")
        return
    _validate_outputs(example)
    if same_json(example["A"], example["B"]):
        raise ValueError("示例不能区分两个程序，请换一个反例重新运行")


def comparison_complete(question: Any, answer: Any, _code: str | None) -> bool:
    if not isinstance(answer, dict) or set(answer) != _RECEIPT_KEYS or answer["program"] not in ("A", "B"):
        return False
    try:
        validate_comparison_input(question.structure["input"], answer["input"])
        _validate_outputs(answer)
    except (KeyError, ValueError, TypeError):
        return False
    return True


def comparison_matches_example(answer: dict[str, Any], expected: dict[str, Any]) -> bool:
    """Reject inconsistent results when the attempt happens to repeat the teacher's input."""
    example = expected["example"]
    return not same_json(answer["input"], example["input"]) or all(
        same_json(answer[key], example[key]) for key in _OUTPUT_KEYS
    )


def grade_comparison(answer: Any, expected: Any) -> bool:
    return (isinstance(answer, dict) and set(answer) == _RECEIPT_KEYS
            and answer["program"] == expected["program"] and comparison_matches_example(answer, expected)
            and not same_json(answer["A"], answer["B"]))


def comparison_example(expected: dict[str, Any], attempt: object = None) -> str:
    """Provide one readable example without exposing the full private answer object."""
    example = expected["example"]
    return f"程序 {expected['program']}。例如输入 {example['input']!r} 时，A 返回 {example['A']!r}，B 返回 {example['B']!r}。"
