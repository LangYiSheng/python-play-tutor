"""Pure, closed contracts shared by teacher input, Lectio, packages and practice."""

from hashlib import sha256
import json
import keyword
import re
from typing import Any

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


def order_source(structure: dict[str, Any], order: list[str]) -> str:
    blocks = {block["id"]: block["code"] for block in structure["blocks"]}
    if (not isinstance(order, list) or len(order) != len(blocks)
            or not all(isinstance(key, str) for key in order) or set(order) != blocks.keys()):
        raise ValueError("每个代码块必须且只能使用一次")
    code = "\n".join(blocks[key] for key in order).replace("\r\n", "\n").replace("\r", "\n")
    if structure["layout"] == "body":
        code = f"def solve({structure['parameter']}):\n    " + code.replace("\n", "\n    ")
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
    if answer is not None:
        require_fields(answer, {"reference_order"}, ("verification",))
        order_source(structure, answer["reference_order"])


def output_pair_digest(row: dict[str, Any]) -> str:
    """Keep both verified results comparable without duplicating large outputs in the private key."""
    payload = json.dumps([row["A"], row["B"]], ensure_ascii=False, separators=(",", ":"))
    return sha256(payload.encode()).hexdigest()


def _comparison(structure: dict[str, Any], answer: dict[str, Any] | None, seen: set[str]) -> None:
    programs = structure["programs"]
    require_fields(programs, {"A", "B"})
    for source in programs.values():
        _text(source, 12000)
    if programs["A"].strip() == programs["B"].strip():
        raise ValueError("两个程序不能完全相同")
    if answer is None:
        return
    legacy = "tests" in structure
    extras = ("checks", "verification", "check_digests") if legacy else ("verification",)
    require_fields(answer, {"program", "example"}, extras)
    if answer["program"] not in ("A", "B"):
        raise ValueError("请选择正确的程序")
    example = answer["example"]
    fields = {"input", "expected"} if legacy else {"input"}
    require_fields(example, fields, ("A", "B"))
    if "A" in example or "B" in example:
        require_fields(example, fields | {"A", "B"})
        for side in ("A", "B"):
            check_output("solve", example[side])
    if not legacy:
        validate_comparison_input(structure["input"], example["input"])
        return
    _check_example(structure, example, seen)
    checks = answer.get("checks", [])
    if not isinstance(checks, list) or len(checks) > 5:
        raise ValueError("额外教师验例最多 5 条")
    if "check_digests" in answer:
        digests = answer["check_digests"]
        if (not isinstance(digests, list) or len(digests) != len(checks)
                or not all(isinstance(d, str) and re.fullmatch(r"[0-9a-f]{64}", d) for d in digests)):
            raise ValueError("附加验例结果无效，请重新验题")
    for row in checks:
        require_fields(row, {"input", "expected"})
        _check_example(structure, row, seen)


def validate_cases(kind: str, structure: dict[str, Any], answer: dict[str, Any] | None, *, draft: bool = False) -> None:
    if not is_v2(structure) or kind not in ("code_order", "code_compare"):
        raise ValueError("不支持的代码练习版本或题型")
    check_question_size(structure)
    check_question_size(answer)
    common = {"version", "runner", "input"}
    if kind == "code_order":
        require_fields(structure, common | {"layout", "blocks", "tests"}, ("parameter",))
    else:
        require_fields(structure, common | {"programs"}, ("tests",))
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
    if "tests" not in structure:
        _comparison(structure, answer, set())
        return
    _ids(structure["tests"], 2, 6, "公开用例")
    seen: set[str] = set()
    for i, row in enumerate(structure["tests"], 1):
        try:
            require_fields(row, {"id", "input", "expected"})
            _check_example(structure, row, seen)
        except ValueError as exc:
            raise ValueError(f"公开用例 {i}：{exc}") from exc
    if kind == "code_order":
        _order(structure, answer)
    else:
        _comparison(structure, answer, seen)
