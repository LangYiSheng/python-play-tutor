"""Validation for generated practice structures. Never run model output as Python."""

from __future__ import annotations

import ast
from collections.abc import Callable
from itertools import permutations
import json
from secrets import SystemRandom
from typing import Any
from uuid import uuid4

from pydantic import ValidationError

from ...answer_values import same_json
from ...code_compare import Comparison, encode_output, validate_comparison_input

_CheckOutput = Callable[[str], tuple[bool, str]]
_InferReturn = Callable[[ast.FunctionDef, Any], Any]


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


_REDUCERS = {"all", "any", "max", "min", "sum"}
_ITERATORS = {"enumerate", "reversed", "zip"}
_BUILTINS = {"abs", "bool", "chr", "divmod", "int", "len", "list", "ord", "range", "sorted", "str", "tuple"}
_METHODS = {
    "append", "count", "endswith", "find", "index", "isalnum", "isalpha", "isdigit", "islower", "isspace",
    "isupper", "lower", "lstrip", "rstrip", "split", "startswith", "strip", "upper",
}


def _example_function(source: str) -> ast.FunctionDef:
    """Further restrict shared browser syntax to the deterministic Lectio subset."""
    fn = ast.parse(source).body[0]
    if not isinstance(fn, ast.FunctionDef):
        raise ValueError("需要完整的 solve 函数")
    nodes = list(ast.walk(fn))
    iterables = {node.iter for node in nodes if isinstance(node, (ast.For, ast.comprehension))}
    statements = {node.value for node in nodes if isinstance(node, ast.Expr)}
    reductions = {
        node.args[0] for node in nodes if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        and node.func.id in _REDUCERS and len(node.args) == 1
    }
    for node in nodes:
        if isinstance(node, (ast.Dict, ast.DictComp, ast.Set, ast.SetComp, ast.Div, ast.Is, ast.IsNot, ast.keyword)):
            raise ValueError("自动验题请用整数运算、值比较、列表或元组，避免字典、集合、真除法、is 和关键字参数")
        if isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Store):
            raise ValueError("请用新列表或列表推导式代替下标赋值")
        if isinstance(node, ast.GeneratorExp) and node not in reductions:
            raise ValueError("生成器只能直接用于 sum、min、max、all 或 any")
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name):
                name = node.func.id
                if name in _ITERATORS and node not in iterables:
                    raise ValueError("enumerate、reversed 和 zip 仅可用于 for 迭代")
                if name not in _BUILTINS | _REDUCERS | _ITERATORS:
                    raise ValueError("请使用基础整数运算、序列和聚合函数")
            elif isinstance(node.func, ast.Attribute):
                method = node.func.attr
                if method not in _METHODS or (method == "append" and node not in statements):
                    raise ValueError("请使用简单的字符串或序列查询方法，append 须独立成行")
    return fn


def verified_comparison(raw: dict[str, Any], infer: _InferReturn) -> tuple[dict[str, Any], dict[str, Any]]:
    """Infer both results from syntax and the typed input, ignoring any model-supplied outputs."""
    try:
        data = Comparison.model_validate(raw.get("structure"))
    except ValidationError as exc:
        # Keep retry guidance specific without copying the model's original payload.
        issue = exc.errors(include_input=False)[0]
        field = ".".join(map(str, issue["loc"]))
        raise ValueError(f"请检查两个 solve 函数和输入范围（{field} {issue['msg']}）") from exc
    answer = raw.get("answer")
    if not isinstance(answer, dict) or answer.get("program") not in ("A", "B"):
        raise ValueError("请在 answer.program 指明符合题意的程序 A 或 B")
    example = answer.get("example")
    if not isinstance(example, dict) or "input" not in example:
        raise ValueError("请在 answer.example.input 提供一个能区分两个程序的示例输入")
    sample = example["input"]
    validate_comparison_input(data.input, sample)
    checked = {"input": sample}
    for name, source in data.programs.model_dump().items():
        # Each tree must see a fresh input, just like the two browser calls.
        argument = tuple(sample) if data.input["type"] == "integer_pair" else sample[:] if isinstance(sample, list) else sample
        try:
            value = infer(_example_function(source), argument)
            checked[name] = json.loads(encode_output(value))
        except ValueError as exc:
            raise ValueError(f"程序 {name} 的示例未通过检查，{exc}") from exc
    if same_json(checked["A"], checked["B"]):
        raise ValueError("两段程序在示例输入上的结果相同，请换一个能区分它们的输入")
    return data.model_dump(), {"program": answer["program"], "example": checked}


def normalize_structure(
    kind: str, raw: dict[str, Any], check: _CheckOutput, infer: _InferReturn,
) -> tuple[dict[str, Any], dict[str, Any]]:
    if raw.get("type") != kind:
        raise ValueError("题型与指定配额不符")
    if kind == "code_order":
        return _verified_order(raw, check)
    if kind == "code_compare":
        return verified_comparison(raw, infer)
    raise ValueError("不支持此题型")
