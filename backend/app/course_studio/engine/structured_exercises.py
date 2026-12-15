"""Validation for generated practice structures. Never run model output as Python."""

from __future__ import annotations

import ast
from collections.abc import Callable
from itertools import permutations
from secrets import SystemRandom
from typing import Any
from uuid import uuid4

from pydantic import ValidationError

from ...code_compare import Comparison, comparison_key

_CheckOutput = Callable[[str], tuple[bool, str]]


def _matches_output(code: str, expected: str, check: _CheckOutput, *, require_final_print: bool = False) -> bool:
    # Bound the permutation search to small integer programs with one final print.
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError, OverflowError, RecursionError):
        return False
    nodes = list(ast.walk(tree))
    calls = [node for node in nodes if isinstance(node, ast.Call)]
    if len(nodes) > 100 or len(calls) != 1:
        return False
    call = calls[0]
    if not (isinstance(call.func, ast.Name) and call.func.id == "print" and len(call.args) == 1 and not call.keywords):
        return False
    # A different ordering can accidentally produce the same output *before* its last step.
    if require_final_print and (not isinstance(tree.body[-1], ast.Expr) or tree.body[-1].value is not call):
        return False
    for node in nodes:
        if isinstance(node, ast.Constant) and (not isinstance(node.value, int) or abs(node.value) > 10**6):
            return False
        if not isinstance(node, (
            ast.Module, ast.Assign, ast.AugAssign, ast.If, ast.Expr, ast.Call, ast.IfExp,
            ast.Name, ast.Store, ast.Load, ast.Constant, ast.UnaryOp, ast.UAdd, ast.USub, ast.Not,
            ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod, ast.Compare, ast.Eq,
            ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.BoolOp, ast.And, ast.Or,
        )):
            return False
    return check(code) == (True, expected)


def _verified_order(raw: dict[str, Any], check: _CheckOutput) -> tuple[dict[str, Any], dict[str, Any]]:
    parts = raw.get("ordered_blocks")
    expected = raw.get("expected_output")
    if not isinstance(expected, str) or not 1 <= len(expected.strip()) <= 80:
        raise ValueError("请提供明确的预期输出")
    if not isinstance(parts, list) or not 3 <= len(parts) <= 5 or not all(
        isinstance(part, str) and part.strip() and len(part) <= 240 for part in parts
    ):
        raise ValueError("自动出题需要 3 到 5 个非空代码块，每块最多 240 字符")
    original = tuple(part.rstrip() for part in parts)
    if len(set(original)) != len(original) or not _matches_output(
        "\n".join(original), expected.strip(), check, require_final_print=True,
    ):
        raise ValueError("代码块重复、含不支持的语句或预期输出不匹配")
    if any(
        _matches_output("\n".join(order), expected.strip(), check)
        for order in permutations(original) if order != original
    ):
        raise ValueError("不止一种排列得到预期输出，请让步骤之间具有明确依赖")
    blocks = [{"id": uuid4().hex, "code": code} for code in original]
    ids = [block["id"] for block in blocks]
    SystemRandom().shuffle(blocks)
    if ids == [block["id"] for block in blocks]:
        blocks[0], blocks[1] = blocks[1], blocks[0]
    return {"blocks": blocks}, {"orders": [ids]}


def verified_structure(
    kind: str, raw: dict[str, Any], check: _CheckOutput,
) -> tuple[dict[str, Any], dict[str, Any]]:
    if raw.get("type") != kind:
        raise ValueError("题型与指定配额不符")
    if kind == "code_order":
        return _verified_order(raw, check)
    if kind != "code_compare":
        raise ValueError("不支持此题型")
    try:
        data = Comparison.model_validate(raw.get("structure"))
    except ValidationError as exc:
        raise ValueError("请提供两段单行表达式和有效的整数范围") from exc
    reference = raw.get("reference")
    if not isinstance(reference, str):
        raise ValueError("缺少标准表达式")
    answer, _ = comparison_key(data, reference)
    return data.model_dump(), answer
