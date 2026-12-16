"""Authoring only. Check a v2 candidate in go-judge, never on the API host."""

from __future__ import annotations

from copy import deepcopy
import json
import os
from threading import BoundedSemaphore
from typing import Any

from .answer_values import same_json
from .authoring_runner import GoJudgeCodingRunner
from .case_contracts import check_question_size, order_source, output_pair_digest, validate_cases
from .code_compare import encode_output, validate_module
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


def verify_cases(
    kind: str, structure: dict[str, Any], answer: dict[str, Any], *, rows: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Return only verified private data. Never derive expected values from the program."""
    validate_cases(kind, structure, answer)
    result = deepcopy(answer)
    result.pop("verification", None)
    runner = structure["runner"]
    public = structure.get("tests", [])
    tests = list(public)
    labels = [f"公开用例 {i}" for i in range(1, len(public) + 1)]
    compare = kind == "code_compare"
    if compare:
        result.pop("check_digests", None)
        sources = structure["programs"]
        checks = result.get("checks", [])
        tests.extend([result["example"], *checks])
        labels.extend(["区分用例", *(f"教师验例 {i}" for i in range(1, len(checks) + 1))])
    else:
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
        label = labels[i]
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
            if compare and not public:
                continue
            expected = case["expected"]
            matches = (actual.replace("\r\n", "\n").rstrip() == expected.replace("\r\n", "\n").rstrip()
                       if runner == "stdio" else same_json(actual, expected))
            if not matches and (not compare or i < len(public) or side == result["program"]):
                errors.append(f"{label} 输入 {_preview(case['input'])}，预期 {_preview(expected)}，{name} 实际 {_preview(actual)}")
        if rows is not None:
            rows.append(observed)
        if compare and i == len(public) and len(observed) == 2:
            if same_json(observed["A"], observed["B"]):
                errors.append(f"区分用例 {_preview(case['input'])} 的结果相同，请提供有效反例")
            result["example"].update(observed)
        if compare and i > len(public) and len(observed) == 2:
            result.setdefault("check_digests", []).append(output_pair_digest(observed))
    if errors:
        raise ValueError(errors[0])
    # Account for the two computed example outputs and the persisted signature.
    check_question_size({**result, "verification": "0" * 64})
    return result
