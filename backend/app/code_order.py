"""Static contracts for arranging labelled blocks. Never execute submitted code."""

from __future__ import annotations

import re
from typing import Any

BLOCK_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")
MAX_BLOCKS = 12
MAX_ORDERS = 12


def is_permutation(ids: list[str], value: object) -> bool:
    return (
        isinstance(value, list)
        and len(value) == len(ids)
        and all(isinstance(item, str) for item in value)
        and set(value) == set(ids)
    )


def validate_order(question: Any) -> None:
    data = question.structure
    if not isinstance(data, dict) or set(data) != {"blocks"}:
        raise ValueError("代码排序题须提供代码块列表")
    blocks = data["blocks"]
    if not isinstance(blocks, list) or not 2 <= len(blocks) <= MAX_BLOCKS:
        raise ValueError("代码排序题需要 2 到 12 个代码块")
    code: dict[str, str] = {}
    for block in blocks:
        if not isinstance(block, dict) or set(block) != {"id", "code"}:
            raise ValueError("每个代码块只能包含标识和代码")
        key, text = block["id"], block["code"]
        if not isinstance(key, str) or not BLOCK_ID.fullmatch(key) or key in code:
            raise ValueError("代码块标识无效或重复")
        if not isinstance(text, str) or len(text) > 2000 or "\x00" in text:
            raise ValueError("每个代码块最多 2000 个字符，不能包含空字符")
        if question.status == "ready" and (not text.strip() or text.rstrip() in code.values()):
            raise ValueError("代码块不能为空或完全相同，请将重复语句与上下文合并")
        code[key] = text.rstrip()
    if question.status != "ready" and question.answer is None:
        return
    key_data = question.answer
    if not isinstance(key_data, dict) or set(key_data) != {"orders"}:
        raise ValueError("请设置代码排序题的正确顺序")
    orders = key_data["orders"]
    if not isinstance(orders, list) or not 1 <= len(orders) <= MAX_ORDERS:
        raise ValueError("请设置 1 到 12 组合法排列")
    ids = list(code)
    for i, order in enumerate(orders):
        if not is_permutation(ids, order) or order in orders[:i]:
            raise ValueError("每种排列须各用一次所有代码块，不能重复")
        if question.status != "ready":
            continue
        if order == ids:
            raise ValueError("初始顺序不能与正确排列相同，请重新打乱")
        try:
            # Static compilation also rejects e.g. a return outside a function. Never execute it.
            compile("\n".join(code[k] for k in order), "<code_order>", "exec", dont_inherit=True)
        except (ValueError, SyntaxError, RecursionError, OverflowError) as exc:
            raise ValueError(f"第 {i + 1} 组正确排列不是有效的 Python 语法，请检查缩进") from exc


def order_complete(question: Any, answer: Any, _code: str | None) -> bool:
    if not isinstance(answer, dict) or set(answer) != {"order"}:
        return False
    ids = [block["id"] for block in question.structure["blocks"]]
    return answer["order"] != ids and is_permutation(ids, answer["order"])


def grade_order(answer: Any, expected: Any) -> bool:
    return isinstance(answer, dict) and set(answer) == {"order"} and answer["order"] in expected["orders"]


def order_example(question: Any, expected: Any) -> str:
    from .case_contracts import is_v2, order_source, ordered_statements

    if is_v2(question.structure):
        if "setup" in question.structure:
            body = ordered_statements(question.structure, expected["reference_order"], expected.get("reference_indents"))
            return "\n".join(filter(None, [question.structure["setup"], body]))
        return order_source(question.structure, expected["reference_order"], expected.get("reference_indents"))
    blocks = {block["id"]: block["code"] for block in question.structure["blocks"]}
    return "\n".join(blocks[key] for key in expected["orders"][0])
