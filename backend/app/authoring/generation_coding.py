"""Generate public input constraints, then construct and evaluate private tests server side."""

from __future__ import annotations

import ast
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
{"type":"inline","count":2,"min":-10,"max":20} 表示一行固定 2 至 4 个整数，空格分隔。任务有 inline_count 时必须用 inline，count 与它一致，不能改成多行或任意长度列表；
{"type":"lines","count":2,"min":-10,"max":20} 表示固定 2 至 4 行，每行一个独立整数，不能附加大小关系；
{"type":"interval","min":-10,"max":20} 表示两行整数 start、end，满足 start <= end；
{"type":"counted","min":-10,"max":20,"max_length":12} 表示第一行整数 n，再输入 n 行，每行一个整数；
{"type":"list","min":0,"max":99,"max_length":10} 表示一行 1 至 max_length 个空格分隔的整数；
{"type":"word","max_length":20} 表示一行 1 至 max_length 个小写英文字母。
整数范围必须在 [-10000,10000] 内，max 至少比 min 大 9，max_length 在 4 至 50 间。范围两端均可取，
不可另设输入限制。所有合法输入都必须打印非空结果，不能让某个分支没有输出。所有输入都应参与运算，禁止恒定输出。
考查单分支 if 时先给结果变量赋默认值，再按条件更新它，最后统一 print，避免引入未学的 else。
可变行数必须使用 counted，不能使用 lines。样例行数和范围应符合上述约束。算法应能在整个范围快速完成。仅用所教语法。
提供恰好三个互异公开样例 samples，每项为 {"input":"...","expected_output":"..."}，注意换行和边界，
样例、初始程序和提示分别展示，prompt 只写题意和输入输出，不在其中重贴程序或样例，也不添加 Markdown 标题。
禁止提供隐藏用例。独立编写全新的参考程序，input() 不带提示，print 只输出所求结果，
不读写文件、不导入模块、不用 eval、exec 或随机数。不要向题面、提示或解析中写入答案程序。
程序改错时只改一个计算、条件或类型转换，保留读取方式、输入行数和输出格式。不能把一行整数改成逐行输入。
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


def requested_inline_count(note: str) -> int | None:
    """Only a concrete request for one line with a fixed arity is binding."""
    compact = re.sub(r"\s+", "", note)
    requests = re.finditer(
        r"(?:单行输入|同一行输入|(?<![第每前后])一行输入|输入一行[，,:：]?(?:包含|有)?|(?<![第每前后])一行给出)"
        r"(?:恰好|共)?([2-4二两三四])个(?:用空格分隔的|空格分隔的)?(?:小|正|非负)?整数",
        compact,
    )
    counts = [
        match[1] for match in requests
        if not re.search(r"(?:不|禁止|避免|取消|无需|别)[^，。；,;]{0,8}$", compact[:match.start()])
    ]
    return int(counts[-1].translate(str.maketrans("二两三四", "2234"))) if counts else None


def _integer(domain: dict[str, Any], name: str, low: int, high: int) -> int:
    value = domain.get(name)
    if type(value) is not int or not low <= value <= high:
        raise CodingCheckFailed("输入约束不支持生成有效用例")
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
        raise CodingCheckFailed("需有输入约束与三个互异的公开样例")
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
            raise CodingCheckFailed("样例与字符串约束不符")
        description = f"字符串长度为 1 至 {length}，仅含小写英文字母。"
        values = ["a", "z" * length, "abba", "abca"]
        for _ in range(10):
            values.append("".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(rng.randint(2, length))))
    elif mode in ("integer", "inline", "lines", "list", "interval", "counted"):
        lo = _integer(domain, "min", -10000, 10000)
        hi = _integer(domain, "max", lo + 9, 10000)
        description = _constraints(prompt, mode, lo, hi, length)
        count = _integer(domain, "count", 2, 4) if mode in ("lines", "inline") else 2 if mode == "interval" else 1
        if mode == "inline" and (
            re.search(r"(?:输入|读入)(?:共|有|分为)?\s*[2-4二两三四]\s*行|每行(?:输入)?(?:恰好)?一个整数", prompt)
            or requested_inline_count(prompt) not in (None, count)
        ):
            raise CodingCheckFailed("题面与单行整数的输入格式不一致")
        varied = mode in ("list", "counted")
        separator = " " if mode in ("list", "inline") else "\n"
        for sample in samples:
            parts = sample.split(separator)
            if mode == "counted":
                size = parts.pop(0)
                if size != str(len(parts)):
                    raise CodingCheckFailed("首行长度与实际输入个数不一致")
            if not (1 <= len(parts) <= length if varied else len(parts) == count):
                raise CodingCheckFailed("样例与输入长度约束不符")
            if not all(re.fullmatch(r"(?:0|-?[1-9][0-9]{0,4})", s) and lo <= int(s) <= hi for s in parts):
                raise CodingCheckFailed("样例与整数约束不符")
            if mode == "interval" and int(parts[0]) > int(parts[1]):
                raise CodingCheckFailed("样例的起点不能大于终点")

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
        raise CodingCheckFailed("不支持的输入约束")
    chosen = [x for x in dict.fromkeys(values) if x not in samples][:5]
    if len(chosen) != 5:
        raise CodingCheckFailed("无法构造足够多的互异用例")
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


def _deduplicate_starter(prompt: str, starter: str) -> str:
    """A starter is already displayed in its own editor. Preserve unrelated examples."""
    if not starter.strip():
        return prompt
    prompt = re.sub(
        r"```(?:python|py)?[ \t]*\n(.*?)```",
        lambda m: "" if m[1].strip() == starter.strip() else m[0], prompt, flags=re.S | re.I,
    )
    # A similar snippet could be a distinct example. Remove only exact copies.
    if "\n" in starter.strip():
        prompt = re.sub(r"(?m)^" + re.escape(starter.strip()) + r"[ \t]*$", "", prompt)
    prompt = re.sub(r"(?m)^(?:初始|原始|待改错的?)?(?:程序|代码)如下[：:][ \t]*\n(?=\n|$)", "", prompt)
    return re.sub(r"\n{3,}", "\n\n", prompt).strip()


def debug_input_problem(starter: str, solution: str) -> str | None:
    """Detect a switched input protocol without rejecting deliberate conversion or loop bugs."""
    def reads(code: str) -> tuple[int, bool] | None:
        if not code or len(code) > 20000:
            return None
        try:
            nodes = list(ast.walk(ast.parse(code)))
        except (ValueError, SyntaxError, RecursionError, OverflowError):
            return None
        calls = [n for n in nodes if isinstance(n, ast.Call)]
        count = sum(isinstance(n.func, ast.Name) and n.func.id == "input" for n in calls)
        split = any(isinstance(n.func, ast.Attribute) and n.func.attr == "split" for n in calls)
        return count, split

    before, after = reads(starter), reads(solution)
    if before and after and before[0] != after[0] and before[1] != after[1]:
        return "待改错程序和参考程序读取输入的方式不同，一段按行拆分，另一段分多次读取。请统一输入格式后再设置逻辑错误"
    return None


def _coding_problem(errors: list[str]) -> str:
    # Runner diagnostics can include private data. Never interpolate them in a teacher message.
    for detail in errors:
        for token, reason in (
            ("模板骨架", "填空区以外的代码与参考程序不一致，请重新生成填空框架"),
            ("填空题", "程序填空的可填写区域标记不完整，请重新生成填空框架"),
            ("改错题", "初始程序缺少能在公开样例中复现的错误，请换一个明确的逻辑错误"),
            ("未作修改", "初始程序无需修改就能通过全部用例，请重新生成"),
            ("禁止", "生成的程序使用了不支持的操作，请改用标准输入输出"),
            ("语法", "生成的程序含有语法错误，请重新生成"),
            ("运行失败", "参考程序未能在所有用例上正常结束，请检查输入格式和边界条件"),
            ("题干", "编程题缺少完整的题意或输入输出说明，请补充要求后重试"),
            ("解析", "编程题解析缺失或含有自相矛盾的内容，请重新生成"),
        ):
            if token in detail:
                return reason
    return "程序或样例不完整，无法验证输入输出，请重新生成"


def recheck_coding_question(
    original: dict[str, Any], prompt: str, *, explanation: str, source: dict[str, Any],
    llm: LLMClient, runner: coding.CodingRunner,
) -> tuple[dict[str, Any], list[str]]:
    """Reuse the teacher's program and every case locally, never in the rewrite request."""
    item = coding.normalize_coding_candidate(
        {**original, "prompt": prompt, "explanation": explanation, "reference_solution": original["answer"]["reference_solution"]},
        coding_type=source["coding_type"], difficulty=source["difficulty"], usage=source.get("usage", "both"),
    )
    expected = [s["expected_output"] for s in item["hidden_cases"]]
    result = _check_program(item, source, llm, runner)
    if any(not coding.same_output(s["expected_output"], e) for s, e in zip(item["hidden_cases"], expected, strict=True)):
        raise CodingCheckFailed("原程序复测结果有变化，已保留原题，请检查程序输出是否稳定")
    return result


def make_coding_question(
    raw: dict[str, Any], *, source: dict[str, Any], llm: LLMClient, runner: coding.CodingRunner,
) -> tuple[dict[str, Any], list[str]]:
    if not all(isinstance(raw.get(f), str) for f in ("title", "prompt", "reference_solution", "starter_code")):
        raise CodingCheckFailed("编程题字段缺失")
    if raw.get("hints") is not None and not (
        isinstance(raw["hints"], list) and all(isinstance(h, str) for h in raw["hints"])
    ):
        raise CodingCheckFailed("提示格式错误")
    public = raw.get("samples")
    if not isinstance(public, list) or any(
        not isinstance(row, dict) or not isinstance(row.get("input"), str)
        or not isinstance(row.get("expected_output", row.get("output")), str) for row in public
    ):
        raise CodingCheckFailed("公开样例格式有误")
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
    item["hidden_cases"] = [{"input": value, "expected_output": ""} for value in hidden]
    return _check_program(item, source, llm, runner)


def _check_program(
    item: dict[str, Any], source: dict[str, Any], llm: LLMClient, runner: coding.CodingRunner,
) -> tuple[dict[str, Any], list[str]]:
    checked = _BoundedRunner(runner)
    item["prompt"] = _deduplicate_starter(item["prompt"], item["starter_code"])
    ref = item["reference_solution"].strip()
    if item["coding_type"] == "debug" and (cause := debug_input_problem(item["starter_code"], ref)):
        raise CodingCheckFailed(cause)
    if ref and any(ref in s for s in (item["prompt"], item["title"], item["starter_code"], item["explanation"], *item["hints"])):
        raise CodingCheckFailed("参考程序不应出现在公开题面或解析中")
    expected = [s["expected_output"] for s in item["samples"]]
    valid, errors, warnings = coding.sync_and_verify_coding_item(item, runner=checked, check_cancel=llm.check_cancel)
    if not valid:
        raise CodingCheckFailed(_coding_problem(errors))
    if not item["explanation"]:
        raise CodingCheckFailed("未生成解题思路，请补充解析后重试")
    if any(not coding.same_output(s["expected_output"], e) for s, e in zip(item["samples"], expected, strict=True)):
        raise CodingCheckFailed("公开样例与隔离验算不一致")
    outputs = [s["expected_output"] for s in item["samples"] + item["hidden_cases"]]
    if any(not out.strip() for out in outputs):
        raise CodingCheckFailed("部分合法输入下程序没有输出，请让所有分支都打印结果")
    if any(len(out) > 10000 for out in outputs):
        raise CodingCheckFailed("部分用例输出过长，请缩小输入范围或精简输出内容")
    if len({out.strip() for out in outputs}) < 2:
        raise CodingCheckFailed("所有用例输出完全相同，无法排除常量答案")
    # Restrict even the local call to the small public projection the blind solver needs.
    projection = {k: item[k] for k in ("title", "prompt", "samples", "coding_type", "starter_code")}
    blind = coding._blind_solve(llm, projection, max_tokens=2048)
    agreed, issues = coding.verify_blind_solution(item, blind, runner=checked, check_cancel=llm.check_cancel)
    if not agreed:
        if any("框架" in issue for issue in issues):
            raise CodingCheckFailed("AI 复审时改动了填空区外的代码，无法确认只填写空位能否完成本题")
        if any("空代码" in issue for issue in issues):
            raise CodingCheckFailed("AI 复审未能提交可运行的程序，请重试")
        raise CodingCheckFailed("AI 独立编写的程序未通过全部用例，请检查题干的输入输出格式和边界条件")
    payload = {
        "title": item["title"], "kind": "python", "prompt": item["prompt"], "source_type": "ai_generated",
        "samples": [{"input": s["input"], "output": s["expected_output"]} for s in item["samples"]],
        "hints": item["hints"], "starter_code": item["starter_code"],
        "answer": {"reference_solution": item["reference_solution"]}, "hidden_cases": item["hidden_cases"],
        "source": {**source, "explanation": item["explanation"]},
    }
    notices = []
    if any("接近时限" in w for w in warnings):
        notices.append("部分用例的运行时间较长，请检查算法与数据范围。")
    if any("解析偏短" in w for w in warnings):
        notices.append("解析偏短，建议说明关键计算步骤。")
    return payload, notices
