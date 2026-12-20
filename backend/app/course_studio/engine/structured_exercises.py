"""Normalize and verify AI exercise candidates before they can enter the draft bank."""

from __future__ import annotations

import ast
from copy import deepcopy
import hmac
from itertools import pairwise
import json
from secrets import SystemRandom, token_bytes
from typing import Any
from uuid import uuid4

from ...case_contracts import order_source, program_source, reference_source, validate_cases
from ...case_verification import verify_cases

# A short-lived, in-process handoff from generation to persistence. This is
# never stored with the question. Course-bound evidence is issued separately.
_BATCH_KEY = token_bytes(32)


def _digest(item: dict[str, Any]) -> str:
    content = (item["type"], item["structure"], item["answer"])
    message = json.dumps(content, separators=(",", ":"), sort_keys=True).encode()
    return hmac.digest(_BATCH_KEY, message, "sha256").hex()


def check_candidate(item: dict[str, Any]) -> None:
    if item["type"] == "code_input":
        item["answer"] = verify_cases(item["type"], item["structure"], item["answer"], generated=True)
    else:
        item["answer"] = verify_cases(item["type"], item["structure"], item["answer"])
    item["_case_digest"] = _digest(item)


def verified_answer(item: dict[str, Any]) -> dict[str, Any]:
    digest = item.get("_case_digest")
    structure, answer = item.get("structure"), item.get("answer")
    if not isinstance(structure, dict) or not isinstance(answer, dict):
        raise ValueError("多用例题缺少题面或参考答案")
    if isinstance(digest, str) and digest.isascii() and hmac.compare_digest(digest, _digest(item)):
        return answer
    # Callers that bypassed normalization, or mutated its output, must go
    # through the sandbox too. Missing or forged model flags never count.
    return verify_cases(item["type"], structure, answer)


def _statement_blocks(parts: list[str]) -> list[str]:
    """Recover top-level boundaries only. Keep the exact program, including suite indentation."""
    lines = "\n".join(parts).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    try:
        statements = ast.parse("\n".join(lines)).body
    except (SyntaxError, ValueError, RecursionError):
        return parts  # Normal validation reports the invalid block.
    starts = sorted({node.lineno - 1 for node in statements})
    if not starts:
        return parts
    starts[0] = 0
    chunks = ["\n".join(lines[a:b]) for a, b in zip(starts, [*starts[1:], len(lines)], strict=True)]
    return chunks if len(chunks) <= 6 else parts


def _initial_value(tree: ast.Module) -> bool:
    if len(tree.body) != 1 or not isinstance(step := tree.body[0], ast.Assign):
        return False
    if len(step.targets) != 1 or not isinstance(step.targets[0], ast.Name):
        return False
    value = step.value
    return (isinstance(value, ast.Constant)
            or (isinstance(value, (ast.List, ast.Tuple)) and not value.elts)
            or (isinstance(value, ast.Dict) and not value.keys))


def _order_steps(structure: dict[str, Any], parts: list[str]) -> list[str]:
    try:
        trees = [ast.parse(code) for code in parts]
    except (SyntaxError, RecursionError, ValueError) as exc:
        raise ValueError("每个代码块都应包含完整语句，最外层不要缩进") from exc
    if len({ast.dump(tree) for tree in trees}) != len(trees):
        raise ValueError("代码块重复，请换成有实际作用的不同操作，不要用相同操作凑数")
    for left, right in pairwise(trees):
        call = left.body[-1].value if left.body and isinstance(left.body[-1], ast.Expr) else None
        if (isinstance(call, ast.Call) and ast.unparse(call.func) == "result.append"
                and right.body and ast.unparse(right.body[0]) == "result = result[-1]"):
            raise ValueError("不要先把答案追加到列表再读回末项，请直接计算结果并设计需要判断先后的操作")
    # Moving only a contiguous prefix preserves execution order and the test contract.
    start = 0
    while start < len(trees) and _initial_value(trees[start]):
        start += 1
    operations = 0
    for tree in trees[start:]:
        if not tree.body:
            raise ValueError("不要用注释或空代码凑数")
        if _initial_value(tree):
            continue
        if len(tree.body) == 1 and isinstance(tree.body[0], ast.Assign):
            step = tree.body[0]
            if len(step.targets) == 1 and isinstance(step.targets[0], ast.Name) and step.targets[0].id == "result":
                if isinstance(step.value, ast.Name) or ast.unparse(step.value) in ("result[:]", "result.copy()"):
                    continue
        operations += 1
    if operations < 3:
        raise ValueError("至少需要三个实际操作。请把初始化放进 setup，不要把整段算法塞在一块后只用 result = 变量收尾")
    if start:
        setup = structure["setup"]
        if not isinstance(setup, str):
            raise ValueError("setup 必须是代码字符串")
        structure["setup"] = "\n".join(filter(None, [setup, *parts[:start]]))
    return parts[start:]


def _prepare_order(structure: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any]:
    parts = raw.get("ordered_blocks")
    if parts is None:
        # Also accept a full v2 object. Re-key even already labelled blocks so
        # that a predictable model-generated identifier cannot disclose order.
        answer = raw.get("answer")
        if not isinstance(answer, dict):
            raise ValueError("请提供 ordered_blocks 或参考排列")
        validate_cases("code_order", structure, answer)
        index = {b["id"]: b["code"] for b in structure["blocks"]}
        levels = answer.get("reference_indents", {})
        parts = ["    " * levels.get(k, 0) + index[k] for k in answer["reference_order"]]
    elif "blocks" in structure:
        raise ValueError("请仅提供 ordered_blocks，不要同时提供乱序代码块")
    if not isinstance(parts, list) or not 1 <= len(parts) <= 12 or not all(
        isinstance(part, str) and part.strip() and len(part) <= 2000 for part in parts
    ):
        raise ValueError("需要 2 至 12 个非空代码块，每块最多 2000 字符")
    depths = []
    if structure.get("can_indent") is True:
        if "setup" not in structure:
            raise ValueError("生成缩进题时须提供 setup，可为空字符串")
        lines = [line.rstrip() for part in parts for line in part.splitlines() if line.strip()]
        if not 4 <= len(lines) <= 8:
            raise ValueError("生成的缩进题需要 4 至 8 行代码，请将初始化移入 setup")
        parts = []
        for line in lines:
            text = line.lstrip()
            width = len(line) - len(text)
            if width not in (0, 4, 8) or line[:width] != ' ' * width:
                raise ValueError("请用 4 个空格表示一级缩进，最多两级")
            parts.append(text)
            depths.append(width // 4)
        if len(set(parts)) != len(parts):
            raise ValueError("缩进题不要使用重复的代码行")
    elif "setup" in structure:
        parts = _order_steps(structure, _statement_blocks(parts))
    elif len(parts) < 2:
        raise ValueError("需要多个独立的代码块，不要把所有操作写在同一段循环中")
    blocks = [{"id": uuid4().hex, "code": code} for code in parts]
    order = [b["id"] for b in blocks]
    SystemRandom().shuffle(blocks)
    if order == [b["id"] for b in blocks]:
        blocks[0], blocks[1] = blocks[1], blocks[0]
    structure["blocks"] = blocks
    if depths:
        return {"reference_order": order, "reference_indents": dict(zip(order, depths, strict=True))}
    return {"reference_order": order}


def _input_candidate(raw: dict[str, Any]) -> dict[str, Any]:
    """Map flat model output to the normal form before any validation."""
    if raw.get("type", "code_input") != "code_input" or "structure" in raw or "answer" in raw:
        raise ValueError("输入构造题的题型或字段层级不正确")
    goal: dict[str, Any] = {"type": raw["mode"]}
    for field in ("reference", "expected", "error_type"):
        if field in raw:
            goal[field] = raw[field]
    return {
        "type": "code_input",
        "structure": {
            "version": 2, "runner": "solve", "parameter": raw.get("parameter"), "setup": "",
            "input": raw.get("input"), "code": raw.get("code"), "goal": goal,
        },
        "answer": {"witness": raw["witness"]} if "witness" in raw else {},
    }


def normalize_structure(kind: str, raw: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    if kind == "code_input" and "mode" in raw:
        raw = _input_candidate(raw)
    if raw.get("type") != kind:
        raise ValueError("题型与指定配额不符")
    structure = deepcopy(raw.get("structure"))
    if not isinstance(structure, dict):
        raise ValueError("请提供 version 为 2 的 structure")
    tests = structure.get("tests")
    if isinstance(tests, list):
        for index, test in enumerate(tests, 1):
            if isinstance(test, dict):
                test.setdefault("id", f"t{index}")
    if kind == "code_order":
        answer = _prepare_order(structure, raw)
    elif kind == "code_input":
        proposal = raw.get("answer")
        if not isinstance(proposal, dict) or "witness" not in proposal:
            raise ValueError("请提供达成目标的参考输入")
        answer = {"witness": proposal["witness"]}
    elif kind == "code_compare":
        proposal = raw.get("answer")
        if (not isinstance(proposal, dict) or not isinstance(proposal.get("example"), dict)
                or "input" not in proposal["example"]):
            raise ValueError("请提供正确程序和一个参考反例输入")
        structure.pop("tests", None)
        answer = {"program": proposal.get("program"), "example": {"input": proposal["example"]["input"]}}
    else:
        raise ValueError("不支持此题型")
    validate_cases(kind, structure, answer)
    if kind == "code_order":
        sources = [order_source(structure, answer["reference_order"], answer.get("reference_indents"))]
    elif kind == "code_input":
        sources = [program_source(structure, structure["code"])]
        if structure["goal"]["type"] == "bug":
            sources.append(reference_source(structure))
    else:
        sources = [program_source(structure, code) for code in structure["programs"].values()]
    for source in sources:
        try:
            tree = ast.parse(source)
        except (SyntaxError, RecursionError, ValueError) as exc:
            raise ValueError("请检查程序的语法和缩进") from exc
        if any(isinstance(node, ast.comprehension) for node in ast.walk(tree)):
            raise ValueError("学生还没有学过推导式或生成器表达式，请改用普通 for 循环和 if 判断")
    return structure, answer
