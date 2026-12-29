"""Generate public input constraints, then construct and evaluate private tests server side."""

from __future__ import annotations

import os
import re
from secrets import SystemRandom
from typing import Any

from ..authoring_runner import DEFAULT_TIMEOUT_SECONDS, GoJudgeCodingRunner
from ..case_verification import CaseVerificationUnavailable, _CAPACITY
from ..course_studio.engine import coding_exercises as coding
from ..course_studio.engine.llm import LLMClient


class CodingCheckFailed(ValueError):
    """Safe detail for a teacher. Do not include submitted code, outputs or runner exceptions."""


def coding_system(coding_type: str) -> str:
    return """你为初学 Python 的大学生设计一道编程题。只输出一个 JSON 对象 {"questions":[{...}]}。
唯一题目的字段为 slot_id（复制任务号）、title、prompt、difficulty（易/中/难）、page_number（整数）、
input_domain、samples、starter_code、reference_solution、hints（字符串数组）、explanation。
以任务知识点为核心，题面完整，不提课件、页码或未交代的变量。题面写明输入输出含义、行数、格式与边界行为。
从以下格式选择一个 input_domain，服务器据此补充数值范围。题干只说明输入含义、行数和顺序，不要重复数值范围。
禁止在题面使用与范围矛盾的限定词。若 n 是正整数，min 必须至少为 1，不能再讨论 n 小于 1 的输入。
若需要除数非零，应选 min 为正数的范围。题干、样例和代码必须遵守同一输入约定。
{"type":"integer","min":1,"max":100} 表示一行一个整数；
{"type":"lines","count":2,"min":-10,"max":20} 表示固定 2 至 4 行，每行一个独立整数，不能附加大小关系；
{"type":"interval","min":-10,"max":20} 表示两行整数 start、end，满足 start <= end；
{"type":"counted","min":-10,"max":20,"max_length":12} 表示第一行整数 n，再输入 n 行，每行一个整数；
{"type":"list","min":0,"max":99,"max_length":10} 表示一行 1 至 max_length 个空格分隔的整数；
{"type":"word","max_length":20} 表示一行 1 至 max_length 个小写英文字母。
整数范围必须在 [-10000,10000] 内，max 至少比 min 大 9，max_length 在 4 至 50 间。范围两端均可取，
不可另设输入限制，所有合法输入均应有唯一输出。所有输入都应参与运算，不可忽略输入或设计恒定输出。
可变行数必须使用 counted，不能使用 lines。样例行数和范围应符合上述约束。算法应能在整个范围快速完成。仅用所教语法。
提供恰好三个互异公开样例 samples，每项为 {"input":"...","expected_output":"..."}，注意换行和边界，
不要将样例写入题干。禁止提供隐藏用例。独立编写全新的参考程序，input() 不带提示，print 只输出所求结果，
不读写文件、不导入模块、不用 eval、exec 或随机数。不要向题面、提示或解析中写入答案程序。
""" + coding._type_specific_rules(coding_type)


def isolated_runner() -> GoJudgeCodingRunner:
    url = os.getenv("REBORN_GO_JUDGE_URL", "").strip()
    if not url:
        raise CaseVerificationUnavailable("未配置隔离验题服务，无法验证编程题。")
    return GoJudgeCodingRunner(url, os.getenv("REBORN_GO_JUDGE_AUTH_TOKEN", ""))


class _BoundedRunner:
    """Use the same process-wide authoring permit as the multi-case verifier."""

    def __init__(self, delegate: coding.CodingRunner) -> None:
        if isinstance(delegate, coding.LocalSubprocessCodingRunner):
            raise CaseVerificationUnavailable("编程题必须在隔离服务中验题。")
        self.delegate = delegate

    def run(
        self, code: str, stdin_text: str, *, timeout_s: float = DEFAULT_TIMEOUT_SECONDS,
    ) -> tuple[str, str, str, int]:
        if not _CAPACITY.acquire(timeout=10):
            raise CaseVerificationUnavailable("隔离验题服务繁忙，请稍后重试。")
        try:
            result = self.delegate.run(code, stdin_text, timeout_s=timeout_s)
        finally:
            _CAPACITY.release()
        if result[0] == "infrastructure_error":
            # In particular, a transport failure cannot count as a failed starter program.
            raise CaseVerificationUnavailable("隔离验题服务不可用，未完成验题。")
        return result


def _integer(domain: dict[str, Any], name: str, low: int, high: int) -> int:
    value = domain.get(name)
    if type(value) is not int or not low <= value <= high:
        raise ValueError("输入约束不支持生成有效用例")
    return value


def _constraints(prompt: str, mode: str, lo: int, hi: int, length: int) -> str:
    """Reject explicit domain contradictions and add only missing bounds to the input text."""
    declarations = "\n".join(re.findall(
        r"(?:给定|输入|读入|每行|第[一二三四1-4]行|保证|满足|且)\s*[^。\n，,；;]{0,64}", prompt,
    ))
    if mode == "counted":
        # n is always positive, but that says nothing about the values on subsequent lines.
        declarations = re.sub(r"(?:非负|正)整数\s*n(?![A-Za-z_])", "整数 n", declarations)
    if (
        (lo < 1 and re.search(r"(?<!非)正整数", declarations))
        or (lo < 0 and "非负整数" in declarations)
        or (hi >= 0 and re.search(r"(?<!非)负整数", declarations))
        or (lo <= 0 <= hi and re.search(r"非零整数|(?:不为|不能为|不等于|!=|≠)\s*0(?!\d)", declarations))
        or (lo >= 1 and mode == "integer" and re.search(r"(?:若|如果)\s*n\s*(?:小于\s*1|<\s*1|<=\s*0|≤\s*0)(?!\d)", prompt))
    ):
        raise CodingCheckFailed("题面与整数取值范围相矛盾")
    declared = re.findall(
        r"(?:取值范围|整数范围|数据范围)(?:为|是|在|[：:])?\s*[\[【]?\s*(-?\d{1,6})\s*(?:到|至|~|～|,|，)\s*(-?\d{1,6})",
        prompt,
    )
    length_declared = False
    for left, name, right in re.findall(
        r"(-?\d{1,6})\s*(?:<=|≤)\s*([a-zA-Z_]+)\s*(?:<=|≤)\s*(-?\d{1,6})", prompt,
    ):
        if mode == "counted" and name == "n":
            if (int(left), int(right)) != (1, length):
                raise CodingCheckFailed("首行给出的数量范围与输入约束不同")
            length_declared = True
        else:
            declared.append((left, right))
    if any((int(left), int(right)) != (lo, hi) for left, right in declared):
        raise CodingCheckFailed("题面与输入范围不一致")
    qualifiers = ""
    if mode == "list":
        qualifiers = f"列表含 1 至 {length} 个元素。"
    elif mode == "counted" and not length_declared:
        qualifiers = f"1 ≤ n ≤ {length}。"
    elif mode == "interval" and not re.search("<=|≤|不大于|不小于", prompt):
        qualifiers = "起点不大于终点。"
    subject = {"counted": "后续 n 个整数", "integer": "整数", "list": "每个元素"}.get(mode, "每个整数")
    return qualifiers + ("" if declared else f"{subject}的取值范围为 {lo} 至 {hi}，含两端。")


def _private_inputs(domain: dict[str, Any], samples: list[str], *, prompt: str = "") -> tuple[str, list[str]]:
    """Bounded domains only. Never trust or forward model-supplied private examples."""
    if not isinstance(domain, dict) or len(samples) != 3 or len(set(samples)) != 3:
        raise ValueError("需有输入约束与三个互异的公开样例")
    rng = SystemRandom()
    mode = domain.get("type")
    if mode == "lines" and domain.get("count") == 2:
        # Early models labelled both of these as two independent lines. Normalize only when
        # the stem explicitly states the relationship and all public examples validate it.
        if (re.search(r"第[一1]行[^\n。]{0,30}\bn\b", prompt, re.ASCII)
                and re.search(r"(?:接下来|随后|后面|之后|再输入|后)\s*(?:共)?\s*n\s*行", prompt)
                and all(len(s.splitlines()) > 2 for s in samples)):
            mode = "counted"
            domain = {"max_length": 20, **domain}
        elif re.search(r"(?:start\s*(?:<=|≤)\s*end|(?:保证|满足)\s*[al]\s*(?:<=|≤)\s*[br])", prompt, re.I):
            mode = "interval"
    if mode in ("word", "list", "counted"):
        length = _integer(domain, "max_length", 4, 50)
    else:
        length = 1
    if mode == "word":
        if not all(re.fullmatch(r"[a-z]+", s) and len(s) <= length for s in samples):
            raise ValueError("样例与字符串约束不符")
        description = f"字符串长度为 1 至 {length}，仅含小写英文字母。"
        values = ["a", "z" * length, "abba", "abca"]
        for _ in range(10):
            values.append("".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(rng.randint(2, length))))
    elif mode in ("integer", "lines", "list", "interval", "counted"):
        lo = _integer(domain, "min", -10000, 10000)
        hi = _integer(domain, "max", lo + 9, 10000)
        description = _constraints(prompt, mode, lo, hi, length)
        count = _integer(domain, "count", 2, 4) if mode == "lines" else 2 if mode == "interval" else 1
        varied = mode in ("list", "counted")
        separator = " " if mode == "list" else "\n"
        for sample in samples:
            parts = sample.split(separator)
            if mode == "counted":
                size = parts.pop(0)
                if size != str(len(parts)):
                    raise ValueError("首行长度与实际输入个数不一致")
            if not (1 <= len(parts) <= length if varied else len(parts) == count):
                raise ValueError("样例与输入长度约束不符")
            if not all(re.fullmatch(r"(?:0|-?[1-9][0-9]{0,4})", s) and lo <= int(s) <= hi for s in parts):
                raise ValueError("样例与整数约束不符")
            if mode == "interval" and int(parts[0]) > int(parts[1]):
                raise ValueError("样例的起点不能大于终点")

        def encode(numbers: list[int]) -> str:
            if mode == "interval":
                numbers = sorted(numbers)
            if mode == "counted":
                numbers = [len(numbers), *numbers]
            return separator.join(map(str, numbers))

        values = [encode([lo] * count), encode([hi] * max(count, length))]
        if lo <= 0 <= hi:
            values.append(encode([0] * count))
        if mode == "integer":
            values.extend(str(x) for x in rng.sample(range(lo, hi + 1), k=9))
        else:
            values.append(encode([lo if i % 2 else hi for i in range(max(count, length))]))
            for _ in range(12):
                n = rng.randint(2, length) if varied else count
                values.append(encode([rng.randint(lo, hi) for _ in range(n)]))
    else:
        raise ValueError("不支持的输入约束")
    chosen = [x for x in dict.fromkeys(values) if x not in samples][:5]
    if len(chosen) != 5:
        raise ValueError("无法构造足够多的互异用例")
    return description, chosen


def _remove_repeated_samples(prompt: str, samples: list[dict[str, str]]) -> str:
    """Remove a trailing sample block only when all three pairs match the public examples."""
    header = re.search(r"(?m)^【?(?:输入输出)?样例】?[：:]?\s*\n", prompt)
    if not header:
        return prompt
    repeated = re.findall(
        r"(?m)^输入[：:][ \t]*([^\n]+)\n输出[：:][ \t]*([^\n]+)$", prompt[header.end():],
    )
    if len(repeated) != len(samples):
        return prompt
    if re.sub(r"(?m)^输入[：:][^\n]*\n输出[：:][^\n]*$", "", prompt[header.end():]).strip():
        return prompt
    if any(
        x.strip() != case["input"].strip() or not coding.same_output(y.strip(), case["expected_output"])
        for (x, y), case in zip(repeated, samples, strict=True)
    ):
        raise CodingCheckFailed("题干中的示例与公开样例不一致")
    return prompt[:header.start()].rstrip()


def make_coding_question(
    raw: dict[str, Any], *, source: dict[str, Any], llm: LLMClient, runner: coding.CodingRunner,
) -> tuple[dict[str, Any], list[str]]:
    if not all(isinstance(raw.get(f), str) for f in ("title", "prompt", "reference_solution", "starter_code")):
        raise ValueError("编程题字段缺失")
    if raw.get("hints") is not None and not (
        isinstance(raw["hints"], list) and all(isinstance(h, str) for h in raw["hints"])
    ):
        raise ValueError("提示格式错误")
    public = raw.get("samples")
    if not isinstance(public, list) or any(
        not isinstance(row, dict) or not isinstance(row.get("input"), str)
        or not isinstance(row.get("expected_output", row.get("output")), str) for row in public
    ):
        raise ValueError("公开样例格式有误")
    checked = _BoundedRunner(runner)
    item = coding.normalize_coding_candidate(
        {**raw, "hidden_cases": []}, coding_type=source["coding_type"],
        difficulty=source["difficulty"], usage=source.get("usage", "both"),
    )
    item["prompt"] = _remove_repeated_samples(item["prompt"], item["samples"])
    description, hidden = _private_inputs(
        raw["input_domain"], [s["input"].rstrip("\n") for s in item["samples"]], prompt=item["prompt"],
    )
    # Keep the constraints with the existing input paragraph; don't append another format block.
    paragraph = re.search(r"(?ms)^(?:【输入格式】|输入(?:格式)?[：:]|输入共).*?(?=\n(?:\n|【?输出)|\Z)", item["prompt"])
    if paragraph and paragraph[0].endswith("。"):
        pos = paragraph.end()
        item["prompt"] = item["prompt"][:pos] + description + item["prompt"][pos:]
    elif description:
        item["prompt"] += "\n\n" + description
    ref = item["reference_solution"].strip()
    if ref and any(ref in s for s in (item["prompt"], item["title"], item["starter_code"], item["explanation"], *item["hints"])):
        raise CodingCheckFailed("参考程序不应出现在公开题面或解析中")
    item["hidden_cases"] = [{"input": value, "expected_output": ""} for value in hidden]
    expected = [s["expected_output"] for s in item["samples"]]
    valid, _, warnings = coding.sync_and_verify_coding_item(item, runner=checked, check_cancel=llm.check_cancel)
    if not valid or not item["explanation"]:
        raise CodingCheckFailed("未通过程序格式或隔离执行检查")
    if any(not coding.same_output(s["expected_output"], e) for s, e in zip(item["samples"], expected, strict=True)):
        raise CodingCheckFailed("公开样例与隔离验算不一致")
    outputs = [s["expected_output"] for s in item["samples"] + item["hidden_cases"]]
    if any(not out.strip() or len(out) > 10000 for out in outputs):
        raise ValueError("输出为空或超限")
    if len({out.strip() for out in outputs}) < 2:
        raise CodingCheckFailed("所有用例输出完全相同，无法排除常量答案")
    # Restrict even the local call to the small public projection the blind solver needs.
    projection = {k: item[k] for k in ("title", "prompt", "samples", "coding_type", "starter_code")}
    blind = coding._blind_solve(llm, projection, max_tokens=2048)
    agreed, _ = coding.verify_blind_solution(item, blind, runner=checked, check_cancel=llm.check_cancel)
    if not agreed:
        raise CodingCheckFailed("独立求解未通过全部测试")
    payload = {
        "title": item["title"], "kind": "python", "prompt": item["prompt"], "source_type": "ai_generated",
        "samples": [{"input": s["input"], "output": s["expected_output"]} for s in item["samples"]],
        "hints": item["hints"], "starter_code": item["starter_code"],
        "answer": {"reference_solution": item["reference_solution"]}, "hidden_cases": item["hidden_cases"],
        "source": {**source, "explanation": item["explanation"]},
    }
    return payload, ["部分用例的运行时间较长，请检查算法与数据范围。"] if warnings else []
