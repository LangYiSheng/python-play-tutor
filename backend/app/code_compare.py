"""Finite integer-domain comparison. Interpret a small mathematical grammar, never run Python."""

from __future__ import annotations

import ast
from collections.abc import Callable
import operator
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Programs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    A: str = Field(max_length=240)
    B: str = Field(max_length=240)


class Comparison(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    programs: Programs
    min: int = Field(ge=-10000, le=10000)
    max: int = Field(ge=-10000, le=10000)

    @model_validator(mode="after")
    def check_range(self) -> Comparison:
        if not 0 <= self.max - self.min <= 200:
            raise ValueError("请设置连续的整数范围，最多 201 个输入值")
        return self


class CompareProbe(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    structure: Comparison
    reference: str = Field(min_length=1, max_length=240)
    input: int


_BINARY: dict[type[ast.operator], Callable[[int, int], int]] = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod,
}
_COMPARE: dict[type[ast.cmpop], Callable[[int, int], bool]] = {
    ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt, ast.LtE: operator.le,
    ast.Gt: operator.gt, ast.GtE: operator.ge,
}
_UNARY: dict[type[ast.unaryop], Callable[[int], int]] = {ast.USub: operator.neg, ast.UAdd: operator.pos, ast.Not: operator.not_}
_ALLOWED = (
    ast.IfExp, ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.And, ast.Or, ast.Compare,
    ast.Name, ast.Load, ast.Constant, *_BINARY, *_UNARY, *_COMPARE,
)


def _parse(text: str) -> ast.expr:
    if not text.strip() or len(text) > 240 or any(ch in text for ch in ("\n", "\r", "#")):
        raise ValueError("每个程序请填写一个单行表达式（最多 240 字符）")
    try:
        tree = ast.parse(text.strip(), mode="eval").body
    except (SyntaxError, ValueError, RecursionError, OverflowError) as exc:
        raise ValueError("请检查表达式的 Python 语法") from exc
    nodes = list(ast.walk(tree))
    if len(nodes) > 80:
        raise ValueError("表达式过于复杂，请减少运算步骤")
    for node in nodes:
        if not isinstance(node, _ALLOWED) or (isinstance(node, ast.Name) and node.id != "x"):
            raise ValueError("仅支持变量 x、整数、布尔值、基础整数运算、比较、逻辑和条件表达式")
        if isinstance(node, ast.Constant) and (not isinstance(node.value, int) or abs(node.value) > 10**9):
            raise ValueError("表达式常量只允许布尔值和绝对值不超过 10⁹ 的整数")
    return tree


def _value(node: ast.expr, x: int) -> int:
    if isinstance(node, ast.Name):
        return x
    if isinstance(node, ast.Constant) and isinstance(node.value, int):
        return node.value
    if isinstance(node, ast.IfExp):
        return _value(node.body if _value(node.test, x) else node.orelse, x)
    if isinstance(node, ast.UnaryOp):
        return _UNARY[type(node.op)](_value(node.operand, x))
    if isinstance(node, ast.BinOp):
        result = _BINARY[type(node.op)](_value(node.left, x), _value(node.right, x))
        if abs(result) > 10**12:
            raise ValueError("中间运算结果过大")
        return result
    if isinstance(node, ast.BoolOp):
        for part in node.values:
            value = _value(part, x)
            if bool(value) == isinstance(node.op, ast.Or):
                return value
        return value
    if isinstance(node, ast.Compare):
        previous = _value(node.left, x)
        for op, rhs in zip(node.ops, node.comparators, strict=True):
            current = _value(rhs, x)
            if not _COMPARE[type(op)](previous, current):
                return False
            previous = current
        return True
    raise ValueError("不支持的表达式")


def _same(left: int, right: int) -> bool:
    return type(left) is type(right) and left == right


def comparison_key(data: Comparison, reference: str, probe: int | None = None) -> tuple[dict[str, Any], dict[str, int]]:
    if probe is not None and not data.min <= probe <= data.max:
        raise ValueError("试答输入超出范围")
    ref, a, b = (_parse(text) for text in (reference, data.programs.A, data.programs.B))
    correct_a = correct_b = True
    witnesses = []
    preview = {}
    for x in range(data.min, data.max + 1):
        try:
            expected, left, right = (_value(expr, x) for expr in (ref, a, b))
        except ArithmeticError as exc:
            raise ValueError(f"x = {x} 时表达式存在除零等算术错误") from exc
        correct_a &= _same(expected, left)
        correct_b &= _same(expected, right)
        if not _same(left, right):
            witnesses.append({"input": x, "A": left, "B": right})
        if x == probe:
            preview = {"A": left, "B": right, "expected": expected}
    if not witnesses:
        raise ValueError("两段程序在给定范围内结果完全相同，请设置有效反例")
    if correct_a == correct_b:
        raise ValueError("没有程序在整个输入范围内符合标准表达式，请检查题目")
    return {"reference": reference, "program": "A" if correct_a else "B", "witnesses": witnesses}, preview


def validate_comparison(question: Any) -> None:
    data = Comparison.model_validate(question.structure)
    answer = question.answer
    if question.status != "ready" and answer is None:
        return
    if not isinstance(answer, dict) or set(answer) - {"reference", "program", "witnesses"}:
        raise ValueError("请提供代码辨析题的标准表达式")
    reference = answer.get("reference")
    if not isinstance(reference, str) or len(reference) > 240:
        raise ValueError("标准表达式最多 240 个字符")
    # The key is derived from the authored specification, never trusted from a client.
    try:
        question.answer, _ = comparison_key(data, reference)
    except ValueError:
        if question.status == "ready":
            raise
        question.answer = {"reference": reference}


def comparison_complete(question: Any, answer: Any, _code: str | None) -> bool:
    return (isinstance(answer, dict) and set(answer) == {"program", "input"} and answer["program"] in ("A", "B")
            and type(answer["input"]) is int and question.structure["min"] <= answer["input"] <= question.structure["max"])


def grade_comparison(answer: Any, expected: Any) -> bool:
    return (isinstance(answer, dict) and set(answer) == {"program", "input"} and answer["program"] == expected["program"]
            and type(answer["input"]) is int and any(item["input"] == answer["input"] for item in expected["witnesses"]))


def comparison_example(expected: dict[str, Any], attempt: object = None) -> str:
    witnesses = expected["witnesses"]
    n = attempt.get("input") if isinstance(attempt, dict) else None
    example = next((row for row in witnesses if row["input"] == n), witnesses[0])
    return f"程序 {expected['program']}。例如 x = {example['input']} 时，A 返回 {example['A']}，B 返回 {example['B']}。"
