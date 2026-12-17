"""Authoring only. Check a v2 candidate in go-judge, never on the API host."""

from __future__ import annotations

from copy import deepcopy
import json
import os
from threading import BoundedSemaphore
from typing import Any

from .answer_values import same_json
from .authoring_runner import GoJudgeCodingRunner
from .case_contracts import check_question_size, order_source, program_source, reference_source, validate_cases
from .code_input import evaluate_input
from .code_compare import encode_output, validate_comparison_input, validate_module
from .config import ROOT


class CaseVerificationUnavailable(RuntimeError):
    """A failed verification service must never trigger model regeneration."""


# Do not occupy the normal submission queue. At most one remote authoring
# program at a time per process, irrespective of the number of AI workers.
_CAPACITY = BoundedSemaphore(1)
_POLICY = (ROOT / "shared" / "compare_policy.py").read_text(encoding="utf-8")
# This trusted driver is sent as main.py. Source and inputs travel as stdin
# data. Neither the expected outputs nor the teacher's choice reach the runner.
_DRIVER = _POLICY + '''
import sys

def _case_batch():
    source, runner, pair, inputs = json.load(sys.stdin)
    program = compile_module(source, runner)
    results = []
    for sample in inputs:
        try:
            payload = sample if runner == "stdio" else json.dumps(sample)
            text = run_module(program, payload, pair, runner)
            results.append({"actual": text if runner == "stdio" else json.loads(text)})
        except Exception as exc:
            line = None
            tb = exc.__traceback__
            while tb:
                if tb.tb_frame.f_code.co_filename == "<practice>":
                    line = tb.tb_lineno
                tb = tb.tb_next
            error = type(exc).__name__
            if isinstance(exc, ValueError) and str(exc) == UNORDERED_SET:
                error = "UnorderedSet"
            results.append({"error": error, "line": line})
    print(json.dumps(results, ensure_ascii=False, separators=(",", ":")))

_case_batch()
'''


def _run(source: str, runner: str, pair: bool, inputs: list[Any], label: str) -> list[dict[str, Any]]:
    url = os.getenv("REBORN_GO_JUDGE_URL", "").strip()
    if not url:
        raise CaseVerificationUnavailable("未配置隔离验题服务，无法验证多用例练习")
    remote = GoJudgeCodingRunner(url, os.getenv("REBORN_GO_JUDGE_AUTH_TOKEN", ""), output_limit=128 * 1024)
    payload = json.dumps([source, runner, pair, inputs], ensure_ascii=False)
    for _ in range(2):
        if not _CAPACITY.acquire(timeout=10):
            raise CaseVerificationUnavailable("隔离验题服务繁忙，请稍后重试")
        try:
            status, stdout, _, _ = remote.run(_DRIVER, payload)
        finally:
            _CAPACITY.release()
        if status in ("time_limit", "memory_limit"):
            reason = "运行超时" if status == "time_limit" else "超过内存限制"
            raise ValueError(f"{label}{reason}，请检查循环和容器规模")
        if status != "ok":
            continue
        try:
            results = json.loads(stdout)
            if not isinstance(results, list) or len(results) != len(inputs):
                continue
            for row in results:
                if not isinstance(row, dict):
                    raise ValueError
                if set(row) == {"error", "line"}:
                    if (not isinstance(row["error"], str) or not row["error"].isidentifier()
                            or len(row["error"]) > 64 or (row["line"] is not None and type(row["line"]) is not int)):
                        raise ValueError
                elif set(row) != {"actual"}:
                    raise ValueError
                elif runner == "stdio":
                    if not isinstance(row["actual"], str) or len(row["actual"]) > 1000 or "\0" in row["actual"]:
                        raise ValueError
                    row["actual"].encode("utf-8")
                else:
                    encode_output(row["actual"])
            return results
        except (ValueError, TypeError, RecursionError):
            continue
    raise CaseVerificationUnavailable("隔离验题服务暂不可用或结果不完整，未通过验题，请稍后重试")


def _preview(value: Any) -> str:
    text = json.dumps(value, ensure_ascii=False)
    return text if len(text) <= 100 else text[:100] + "…"


def _verify_input(structure: dict[str, Any], key: dict[str, Any], rows: list[dict[str, Any]] | None,
                  *, generated: bool) -> dict[str, Any]:
    goal = structure["goal"]
    source = program_source(structure, structure["code"])
    validate_module(source, "solve")
    inputs = [key["witness"]]
    result = {"witness": inputs[0]}
    if "control" in key:
        inputs.append(key["control"])
        result["control"] = key["control"]
    pair = structure["input"]["type"] == "integer_pair"
    references = []
    if goal["type"] == "bug":
        reference = reference_source(structure)
        validate_module(reference, "solve")
        references = _run(reference, "solve", pair, inputs, "标准程序")
    # For generated targets only, try copying the displayed value if it is legal.
    # This is a quality check in the same sandbox batch, never another answer field.
    probes = list(inputs)
    if generated and goal["type"] == "target":
        try:
            validate_comparison_input(structure["input"], goal["expected"])
        except ValueError:
            pass
        else:
            if same_json(inputs[0], goal["expected"]):
                raise ValueError("直接照抄目标即可通过，请增加推理步骤")
            probes.append(goal["expected"])
    outputs = _run(source, "solve", pair, probes, "题目程序")
    if len(probes) > len(inputs):
        copied = outputs.pop()
        if "actual" in copied and same_json(copied["actual"], goal["expected"]):
            raise ValueError("直接照抄目标即可通过，请增加推理步骤")
    for i, output in enumerate(outputs):
        observed = {"error_type": output["error"]} if "error" in output else {"actual": output["actual"]}
        if references:
            if "error" in references[i]:
                raise ValueError(f"标准程序在输入 {_preview(inputs[i])} 时发生 {references[i]['error']}")
            if "error" in output:
                raise ValueError(f"找错要求程序正常运行，输入 {_preview(inputs[i])} 时发生 {output['error']}")
            observed["reference"] = references[i]["actual"]
        hit, details = evaluate_input(goal, observed)
        is_control = i == 1
        if (is_control and (hit or "error" in output)) or (not is_control and not hit):
            label = "对照输入应正常运行且不命中目标" if i else "参考输入未达到目标"
            if references:
                label = "对照输入应使两边结果相同" if i else "参考输入应使两边结果不同"
            actual = str(output["error"]) if "error" in output else _preview(output["actual"])
            comparison = f"，标准 {_preview(observed['reference'])}" if references else ""
            raise ValueError(f"{label}，输入 {_preview(inputs[i])}，实际 {actual}{comparison}")
        result["control_observed" if i else "observed"] = observed
        if rows is not None:
            rows.append({"input": inputs[i], **observed, **details})
    check_question_size({**result, "verification": "0" * 64})
    return result


def verify_cases(
    kind: str, structure: dict[str, Any], answer: dict[str, Any], *, rows: list[dict[str, Any]] | None = None,
    generated: bool = False,
) -> dict[str, Any]:
    """Return only verified private data. Never derive expected values from the program."""
    validate_cases(kind, structure, answer)
    if kind == "code_input":
        return _verify_input(structure, answer, rows, generated=generated)
    result = deepcopy(answer)
    result.pop("verification", None)
    runner = structure["runner"]
    compare = kind == "code_compare"
    if compare:
        tests = [result["example"]]
        sources = {k: program_source(structure, code) for k, code in structure["programs"].items()}
    else:
        tests = structure["tests"]
        sources = {"actual": order_source(structure, answer["reference_order"])}
    for side, source in sources.items():
        try:
            validate_module(source, runner)
        except ValueError as exc:
            line = getattr(exc.__cause__, "lineno", None)
            where = f"第 {line} 行" if line else ""
            label = f"程序 {side}" if compare else "参考排列"
            raise ValueError(f"{label}{where}未通过语法检查，{exc}") from exc
    inputs = [case["input"] for case in tests]
    results = {
        side: _run(source, runner, structure["input"]["type"] == "integer_pair", inputs, f"程序 {side}" if compare else "参考排列")
        for side, source in sources.items()
    }
    errors: list[str] = []
    for i, case in enumerate(tests):
        label = "区分用例" if compare else f"公开用例 {i + 1}"
        observed: dict[str, Any] = {}
        for side, values in results.items():
            value = values[i]
            name = f"程序 {side}" if compare else "参考排列"
            if "error" in value:
                location = f"第 {value['line']} 行" if value["line"] else ""
                reason = "集合没有固定顺序，请先用 sorted 排序" if value["error"] == "UnorderedSet" else f"发生 {value['error']}"
                errors.append(f"{label} 输入 {_preview(case['input'])}，{name} {location}{reason}")
                continue
            actual = observed[side] = value["actual"]
            # A single counterexample has no public tests or model-predicted outputs.
            if compare:
                continue
            expected = case["expected"]
            matches = (actual.replace("\r\n", "\n").rstrip() == expected.replace("\r\n", "\n").rstrip()
                       if runner == "stdio" else same_json(actual, expected))
            if not matches:
                errors.append(f"{label} 输入 {_preview(case['input'])}，预期 {_preview(expected)}，{name} 实际 {_preview(actual)}")
        if rows is not None:
            rows.append(observed)
        if compare and len(observed) == 2:
            if same_json(observed["A"], observed["B"]):
                errors.append(f"区分用例 {_preview(case['input'])} 的结果相同，请提供有效反例")
            result["example"].update(observed)
    if errors:
        raise ValueError("；".join(errors))
    # Account for the two computed example outputs and the persisted signature.
    check_question_size({**result, "verification": "0" * 64})
    return result
