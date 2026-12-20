"""Grade complete browser evidence against the published revision. No code execution."""

import json
import re
from typing import Any

from fastapi import HTTPException

from .answer_values import same_json
from .case_contracts import check_observation, check_output, is_v2, order_source, require_fields
from .code_input import evaluate_input
from .code_compare import validate_comparison_input


def _error(value: object) -> None:
    if not isinstance(value, str) or not re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,79}", value):
        raise ValueError("无效的程序错误类型")


def _ordered_results(answer: dict[str, Any], tests: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = answer["results"]
    if (not isinstance(rows, list) or len(rows) != len(tests)
            or any(not isinstance(row, dict) or row.get("id") != test["id"]
                   for row, test in zip(rows, tests, strict=True))):
        raise ValueError("须按题面顺序提交所有公开用例的结果")
    return rows


def _order(structure: dict[str, Any], answer: dict[str, Any]) -> list[dict[str, Any]]:
    base = {"version", "revision", "order"}
    if structure.get("can_indent"):
        base.add("indents")
        if "indents" not in answer:
            raise ValueError("缺少缩进信息，请刷新后重新作答")
    failed = "compile_error" in answer
    require_fields(answer, base | ({"compile_error"} if failed else {"results"}))
    order_source(structure, answer["order"], answer.get("indents"))
    tests = structure["tests"]
    if failed:
        _error(answer["compile_error"])
        return [{**test, "status": "compile_error", "error_type": answer["compile_error"]} for test in tests]
    cases = []
    for row, test in zip(_ordered_results(answer, tests), tests, strict=True):
        if row.get("status") == "runtime_error":
            require_fields(row, {"id", "status", "error_type"})
            _error(row["error_type"])
            cases.append({**test, **row})
        else:
            require_fields(row, {"id", "status", "actual"})
            if row["status"] != "ok":
                raise ValueError("请等待全部用例运行完成")
            actual, expected = row["actual"], test["expected"]
            check_output(structure["runner"], actual)
            if structure["runner"] == "stdio":
                passed = actual.replace("\r\n", "\n").rstrip() == expected.replace("\r\n", "\n").rstrip()
            else:
                passed = same_json(actual, expected)
            cases.append({**test, "actual": actual, "status": "accepted" if passed else "wrong_answer"})
    return cases


def _comparison(structure: dict[str, Any], answer: dict[str, Any], key: dict[str, Any]) -> dict[str, bool]:
    require_fields(answer, {"version", "revision", "program", "probe"})
    if answer["program"] not in ("A", "B"):
        raise ValueError("请选择程序 A 或 B")
    probe = answer["probe"]
    require_fields(probe, {"input", "A", "B"})
    validate_comparison_input(structure["input"], probe["input"])
    for side in ("A", "B"):
        check_output("solve", probe[side])
    example = key["example"]
    if same_json(probe["input"], example["input"]) and any(not same_json(probe[k], example[k]) for k in ("A", "B")):
        raise ValueError("程序结果与已验证的题目不一致，请刷新或联系教师")
    return {"program_correct": answer["program"] == key["program"], "probe_valid": not same_json(probe["A"], probe["B"])}


def grade_cases(question: Any, answer: Any, key: dict[str, Any]) -> tuple[bool, dict[str, Any]]:
    if not is_v2(answer) or type(answer.get("revision")) is not int:
        raise HTTPException(422, "须提供多用例运行结果与题目修订号")
    if answer["revision"] != question.content_revision:
        raise HTTPException(409, "题目已更新，请刷新后重新运行")
    try:
        if len(json.dumps(answer, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()) > 65536:
            raise ValueError("运行结果超过 64 KiB")
        if question.kind == "code_input":
            require_fields(answer, {"version", "revision", "input", "observation"})
            value, observed = answer["input"], answer["observation"]
            validate_comparison_input(question.structure["input"], value)
            check_observation(observed, bug=question.structure["goal"]["type"] == "bug")
            if same_json(key["witness"], value) and not same_json(key.get("observed"), observed):
                raise ValueError("运行结果与已验证的题目不一致，请刷新后重试")
            return evaluate_input(question.structure["goal"], observed)
        if question.kind == "code_compare":
            flags = _comparison(question.structure, answer, key)
            return all(flags.values()), flags
        cases = _order(question.structure, answer)
    except (ValueError, TypeError, RecursionError) as exc:
        raise HTTPException(422, str(exc)) from exc
    passed = sum(case["status"] == "accepted" for case in cases)
    numbers = {block["id"]: i for i, block in enumerate(question.structure["blocks"], 1)}
    return passed == len(cases), {
        "runner": question.structure["runner"], "order_numbers": [numbers[key] for key in answer["order"]],
        "cases": cases, "passed_count": passed, "total_count": len(cases),
    }
