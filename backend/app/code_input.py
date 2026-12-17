"""Input construction: public specifications and typed observations, never arbitrary evaluation."""
import json
from typing import Any

from .answer_values import same_json
from .code_compare import validate_comparison_input

ERRORS = ("ZeroDivisionError", "IndexError", "KeyError", "TypeError")
OBSERVED_ERRORS = (*ERRORS, "ValueError", "NameError", "UnboundLocalError", "AttributeError",
                   "OverflowError", "StopIteration", "RecursionError")


def evaluate_input(goal: dict[str, Any], observation: dict[str, Any]) -> tuple[bool, dict[str, Any]]:
    if goal["type"] == "exception":
        return observation.get("error_type") == goal["error_type"], {}
    bug = goal["type"] == "bug"
    expected = observation["reference"] if bug else goal["expected"]
    passed = "actual" in observation and same_json(observation["actual"], expected) != bug
    return passed, {"input_expected": expected}


def validate_goal(goal: Any) -> None:
    if not isinstance(goal, dict):
        raise ValueError("请设置输入目标")
    if goal.get("type") == "target" and set(goal) == {"type", "expected"}:
        return
    if goal.get("type") == "exception" and set(goal) == {"type", "error_type"} and goal["error_type"] in ERRORS:
        return
    if goal.get("type") == "bug" and set(goal) == {"type", "reference"}:
        return
    raise ValueError("请检查目标结果、异常类型或错误发现题的标准程序")


def validate_probes(structure: dict[str, Any], key: dict[str, Any]) -> None:
    domain = structure["input"]
    validate_comparison_input(domain, key["witness"])
    if structure["goal"]["type"] == "target":
        if "control" in key or "control_observed" in key:
            raise ValueError("目标结果题只需参考输入")
        return
    if "control" not in key:
        raise ValueError("请再提供一个能正常得到正确结果的对照输入")
    validate_comparison_input(domain, key["control"])
    if same_json(key["control"], key["witness"]):
        raise ValueError("参考输入和对照输入不能相同")


def input_example(key: Any) -> str:
    if not isinstance(key, dict) or "witness" not in key:
        return ""
    return "例如输入 " + json.dumps(key["witness"], ensure_ascii=False)
