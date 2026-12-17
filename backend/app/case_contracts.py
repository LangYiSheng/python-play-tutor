"""Pure, closed contracts shared by teacher input, Lectio, packages and practice."""

import ast
import json
import keyword
import re
from typing import Any

from .code_input import OBSERVED_ERRORS, validate_goal, validate_probes
from .code_compare import encode_output, validate_comparison_input, validate_domain

_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")


def check_question_size(value: Any) -> None:
    if value is not None and len(json.dumps(value, ensure_ascii=False)) > 30000:
        raise ValueError("题目选项、题面、答案或来源超过30000字符")


def is_v2(value: Any) -> bool:
    return isinstance(value, dict) and type(value.get("version")) is int and value["version"] == 2


def require_fields(value: Any, keys: set[str], optional: tuple[str, ...] = ()) -> None:
    if not isinstance(value, dict) or not keys <= value.keys() or value.keys() - keys - set(optional):
        raise ValueError("字段不完整或包含多余字段")


def _text(value: Any, limit: int, *, empty: bool = False) -> None:
    if not isinstance(value, str) or "\x00" in value or len(value) > limit or (not empty and not value.strip()):
        raise ValueError(f"须为不超过 {limit} 字的文本")
    value.encode("utf-8")


def check_output(runner: str, value: object) -> None:
    if runner == "stdio":
        _text(value, 1000, empty=True)
    elif isinstance(value, tuple):
        raise ValueError("请用数组表示元组")
    else:
        encode_output(value)


def _check_example(structure: dict[str, Any], row: dict[str, Any], seen: set[str]) -> None:
    value = row["input"]
    if structure["runner"] == "stdio":
        _text(value, 1000, empty=True)
        value = value.replace("\r\n", "\n").replace("\r", "\n")
    else:
        validate_comparison_input(structure["input"], value)
    check_output(structure["runner"], row["expected"])
    key = json.dumps(value, ensure_ascii=False)
    if key in seen:
        raise ValueError("用例输入不能重复")
    seen.add(key)


def _ids(rows: Any, low: int, high: int, label: str) -> None:
    if not isinstance(rows, list) or not low <= len(rows) <= high:
        raise ValueError(f"{label}需要 {low} 至 {high} 项")
    seen = set()
    for row in rows:
        key = row.get("id") if isinstance(row, dict) else None
        if not isinstance(key, str) or not _ID.fullmatch(key) or key in seen:
            raise ValueError(f"{label}标识无效或重复")
        seen.add(key)


def program_source(structure: dict[str, Any], code: str) -> str:
    """Use the same isolated solve call for visible statements and full modules."""
    if "setup" in structure:
        code = "\n".join(filter(None, [structure["setup"], code, "return result"]))
    elif structure.get("layout") != "body":
        return code
    body = code.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\n    ")
    source = f"def solve({structure['parameter']}):\n    {body}"
    if len(source) > 12000:
        raise ValueError("拼接后的程序最多 12000 字")
    return source


def reference_source(structure: dict[str, Any]) -> str:
    """The oracle starts from the original input, independent of visible setup."""
    return program_source({**structure, "setup": ""}, structure["goal"]["reference"])


def _check_statements(structure: dict[str, Any]) -> None:
    name = structure.get("parameter")
    if (not isinstance(name, str) or not name.isascii() or not name.isidentifier() or keyword.iskeyword(name)
            or name.startswith("_") or len(name) > 40 or name in ("solve", "result")):
        raise ValueError("请指定有效的输入变量名，不能用 result 或 solve")
    _text(structure["setup"], 2000, empty=True)
    if "code" in structure:
        parts = [structure["code"]]
        if structure["goal"]["type"] == "bug":
            parts.append(structure["goal"]["reference"])
    elif "blocks" in structure:
        parts = [row["code"] for row in structure["blocks"]]
    else:
        parts = list(structure["programs"].values())
    for part in [structure["setup"], *parts]:
        try:
            tree = ast.parse(part)
        except (SyntaxError, RecursionError, ValueError) as exc:
            raise ValueError("已给代码和每块代码都要能单独解析，请检查缩进和语法") from exc
        if any(isinstance(node, (ast.Return, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
               for node in ast.walk(tree)):
            raise ValueError("基础代码请直接把结果存入 result，不要写函数定义、类或 return")


def ordered_statements(structure: dict[str, Any], order: list[str]) -> str:
    blocks = {block["id"]: block["code"] for block in structure["blocks"]}
    if (not isinstance(order, list) or len(order) != len(blocks)
            or not all(isinstance(key, str) for key in order) or set(order) != blocks.keys()):
        raise ValueError("每个代码块必须且只能使用一次")
    return "\n".join(blocks[key] for key in order).replace("\r\n", "\n").replace("\r", "\n")


def order_source(structure: dict[str, Any], order: list[str]) -> str:
    code = program_source(structure, ordered_statements(structure, order))
    if len(code) > 12000:
        raise ValueError("拼接后的程序最多 12000 字")
    return code


def _order(structure: dict[str, Any], answer: dict[str, Any] | None) -> None:
    if structure["layout"] == "body" and structure["runner"] == "solve":
        name = structure.get("parameter")
        if (not isinstance(name, str) or not name.isascii() or not name.isidentifier() or keyword.iskeyword(name)
                or name.startswith("_") or len(name) > 40 or name == "solve"):
            raise ValueError("请指定有效的函数参数名")
    elif structure["layout"] != "module" or "parameter" in structure:
        raise ValueError("完整模块不需要参数名，标准输入输出只能使用完整模块")
    _ids(structure["blocks"], 2, 12, "代码块")
    for block in structure["blocks"]:
        require_fields(block, {"id", "code"})
        _text(block["code"], 2000)
    if "setup" in structure:
        _check_statements(structure)
    if answer is not None:
        require_fields(answer, {"reference_order"}, ("verification",))
        order_source(structure, answer["reference_order"])


def _comparison(structure: dict[str, Any], answer: dict[str, Any] | None) -> None:
    programs = structure["programs"]
    require_fields(programs, {"A", "B"})
    for source in programs.values():
        _text(source, 12000)
    if programs["A"].strip() == programs["B"].strip():
        raise ValueError("两个程序不能完全相同")
    if answer is None:
        return
    require_fields(answer, {"program", "example"}, ("verification",))
    if answer["program"] not in ("A", "B"):
        raise ValueError("请选择正确的程序")
    example = answer["example"]
    require_fields(example, {"input"}, ("A", "B"))
    if "A" in example or "B" in example:
        require_fields(example, {"input", "A", "B"})
        for side in ("A", "B"):
            check_output("solve", example[side])
    validate_comparison_input(structure["input"], example["input"])


def check_observation(value: Any, *, bug: bool) -> None:
    if bug:
        if not isinstance(value, dict) or "reference" not in value:
            raise ValueError("缺少标准程序运行结果")
        check_output("solve", value["reference"])
        value = {k: v for k, v in value.items() if k != "reference"}
    if isinstance(value, dict) and set(value) == {"actual"}:
        check_output("solve", value["actual"])
    elif not (isinstance(value, dict) and set(value) == {"error_type"} and value["error_type"] in OBSERVED_ERRORS):
        raise ValueError("缺少有效的输入运行结果")


def validate_cases(kind: str, structure: dict[str, Any], answer: dict[str, Any] | None, *, draft: bool = False) -> None:
    if not is_v2(structure) or kind not in ("code_order", "code_compare", "code_input"):
        raise ValueError("不支持的代码练习版本或题型")
    check_question_size(structure)
    check_question_size(answer)
    common = {"version", "runner", "input"}
    if kind == "code_input":
        require_fields(structure, common | {"parameter", "setup", "code", "goal"})
    elif kind == "code_order":
        require_fields(structure, common | {"layout", "blocks", "tests"}, ("parameter", "setup"))
        if "setup" in structure and structure["layout"] != "body":
            raise ValueError("只有函数体布局可使用已给代码")
    else:
        require_fields(structure, common | {"programs"} | ({"parameter", "setup"} if "setup" in structure else set()))
    if answer is None and not draft:
        raise ValueError("请提供参考答案")
    if answer is not None:
        if not isinstance(answer, dict):
            raise ValueError("参考答案格式无效")
        if "verification" in answer:
            _text(answer["verification"], 512)
    spec = structure["input"]
    if structure["runner"] == "solve" and isinstance(spec, dict):
        validate_domain(spec)
    elif not (kind == "code_order" and structure["runner"] == "stdio" and spec == {"type": "stdin"}):
        raise ValueError("运行方式与输入类型不匹配")
    if kind == "code_input":
        _text(structure["code"], 9000)
        validate_goal(structure["goal"])
        bug = structure["goal"]["type"] == "bug"
        if bug:
            _text(structure["goal"]["reference"], 9000)
            reference_source(structure)
        _check_statements(structure)
        program_source(structure, structure["code"])
        if structure["goal"]["type"] == "target":
            check_output("solve", structure["goal"]["expected"])
        if answer is not None:
            require_fields(answer, {"witness"}, ("control", "verification", "observed", "control_observed"))
            validate_probes(structure, answer)
            for field in ("observed", "control_observed"):
                if field in answer:
                    check_observation(answer[field], bug=bug)
        return
    if kind == "code_compare":
        _comparison(structure, answer)
        if "setup" in structure:
            _check_statements(structure)
        return
    _ids(structure["tests"], 2, 6, "公开用例")
    seen: set[str] = set()
    for i, row in enumerate(structure["tests"], 1):
        try:
            require_fields(row, {"id", "input", "expected"})
            _check_example(structure, row, seen)
        except ValueError as exc:
            raise ValueError(f"公开用例 {i}：{exc}") from exc
    _order(structure, answer)
