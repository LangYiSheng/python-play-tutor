"""Conservative independent checks for common introductory Python question shapes.

A shape we cannot establish is 'manual', not a pass. Never run a generated program
on the host. Closed-form rules and the studio's bounded AST arithmetic are enough
for the supported shapes. Multi-case tasks use the remote judge separately.
"""
from __future__ import annotations

import ast
import builtins
import re
from dataclasses import dataclass
from typing import Any

from ..code_compare import validate_comparison_input
from ..course_studio.engine import exercises
from ..course_studio.exercise_store import REBORN_TO_STUDIO
from ..question_types import CORE_OBJECTIVE_KINDS, answer_value, boolean_key
from .literal_checks import literal_choices, variable_name_choices, variable_name_statement

_INT = r"-?(?:0|[1-9]\d{0,7})"
_RANGE = rf"range\(\s*{_INT}(?:\s*,\s*{_INT}){{0,2}}\s*\)"
_STOP = rf"(?<![a-zA-Z_])range\(\s*({_INT})\s*,\s*([a-zA-Z_]\w*)\s*(?:,\s*({_INT})\s*)?\)"
_TARGET = rf"\[\s*{_INT}(?:\s*[,，]\s*{_INT}){{0,39}}\s*\]"
_UPDATE = (
    rf"(?P<x>[A-Za-z_]\w*)\s*=\s*(?P<start>{_INT})\s*\n"
    rf"while\s+(?P=x)\s*(?P<op>>=?|<=?)\s*(?P<limit>{_INT})\s*:\s*\n"
    r"(?:[ \t]+print\(\s*(?P=x)\s*\)\s*\n)?[ \t]+_{3,}"
)
_OUTPUT = re.compile(
    r"输出|打印(?:出|了)?(?:的)?(?:结果|内容|数字|数值|整数|列表|值|是什么|什么|哪个数|多少)|运行结果|执行结果|显示结果|屏幕上?显示的结果"
    rf"|{exercises._EXPR_RESULT_RE.pattern}"
)
_VALUE = re.compile(r"(?:变量\s*)?`?([a-zA-Z_]\w*?)`?\s*的(?:最终)?值(?:是|为|等于)")
_PROGRAM = re.compile(r"输出|打印|运行|执行|程序|代码|循环|表达式")
_OTHER = re.compile(r"不(?:是|等于|会|为|输出)|除外|不能|最[小大]|不正确|说法|第.{1,4}[次行]|最后一[行次]|多少次|哪一行")
_FENCE = re.compile(r"```(?:python|py)?[ \t]*\n(.*?)```", re.I | re.S)
_BAD_DRAFT = re.compile(
    r"(?:没有|不存在|找不到|未提供|缺少)(?:任何|一个|可选的)?(?:正确|匹配|符合题意)的?选项"
    r"|(?:正确答案|实际(?:输出|结果))(?:并)?不在(?:上述|给出|所给|备选|四个|提供的|给定的)*选项"
    r"|(?:所有|四个|给出的|以上|上述)选项(?:都|全部|均)(?:不正确|有误|错误|不成立)"
    r"|(?:本题|题目|题干|选项|题面|题意|这道题)(?:本身|设计|表述)?(?:存在错误|有误|无正确答案|没有正确答案|无解)"
    r"|(?:重新定稿|错误定稿|最终更正|更正答案|修正答案)[：:，,]"
    r"|(?:只能|暂时|勉强)(?:选|选择)(?:一个)?最接近"
)
_BYPASS_ERROR = re.compile(
    r"(?:忽略|跳过|无视|不考虑|绕过)(?:掉|了)?(?:这里的|这个|此处的?|该|这一|上述|运行时|这一行的?|此)?"
    r"(?:[A-Za-z]+Error|异常|报错|错误)"
    r"|(?:忽略|跳过)[^。！？\n]{0,24}(?:Error|异常|报错|错误)(?:后|并)?继续执行"
)
_FAILED_PROGRAM = re.compile(
    r"(?:抛出|引发|触发|产生|导致|发生|出现)(?:一个|了)?(?:[A-Za-z]+Error|异常|运行时错误)"
    r"|(?:程序|代码|运行时|执行时|运行后|此处|这时|实际上?|因此|所以|这里|该行|这一步)(?:将|仍|还|会|直接|就|才)*(?:报错|出错|中断)"
    r"|(?:无法|不能)(?:正常|继续)(?:执行|运行|输出|打印)|(?:程序|代码)(?:将)?无法(?:执行|运行|输出|打印)"
    r"|(?:不会|无法|不能)(?:执行到|运行到)print|(?:程序|代码)(?:不会|没有)(?:产生)?任何输出"
)
_RUNTIME_ERRORS = (ValueError, TypeError, KeyError, IndexError, ZeroDivisionError, NameError)


class VerificationProblem(ValueError):
    """Only fixed diagnostic text and exception classes, never model strings, may cross the API."""


def _numbers(text: str) -> list[int]:
    return [int(value) for value in re.findall(_INT, text)]


def _call(text: str) -> range | None:
    text = text.strip(" `")
    if not re.fullmatch(_RANGE, text):
        return None
    args = _numbers(text)
    if len(args) == 3 and args[2] == 0:
        return None
    return range(*args)


def _same_sequence(seq: range, candidate: str) -> bool:
    # Compare length before allocating, even when a generated end point is extremely large.
    values = _numbers(candidate)
    return len(seq) == len(values) and list(seq) == values


def _range_statement(statement: str) -> bool | None:
    """Recognize whole statements only, never infer the rest of a partially matched option."""
    if re.search(r"\d\s+\d", statement):
        return None
    compact = re.sub(r"[\s`]", "", statement).rstrip("。.")
    subject = re.fullmatch(rf"({_RANGE})(.+)", compact)
    if not subject or (sequence := _call(subject[1])) is None:
        return None
    description = subject[2]
    listing = re.fullmatch(
        rf"(?:会)?(?:依次)?(?:生成|产生)({_INT}(?:[、,，]{_INT}){{0,39}})(?:[，,]?共)?([一二三四五六七八九十])个(?:数|整数|元素)",
        description,
    )
    if listing:
        return _same_sequence(sequence, listing[1]) and len(sequence) == "一二三四五六七八九十".index(listing[2]) + 1
    membership = re.fullmatch(rf"(?:生成|产生)的(?:整数)?序列(不?包含)(?:终点)?({_INT})", description)
    if membership:
        value = int(membership[2])
        if "终点" in description and value != sequence.stop:
            return None
        return (value in sequence) == (membership[1] == "包含")
    claim = re.fullmatch(
        rf"(?:生成|产生)的(?:整数)?序列(?:是|为)({_INT}(?:[、,，]{_INT}){{0,39}})(?:[，,]共(\d{{1,5}})个(?:数|整数|元素))?",
        description,
    )
    if claim:
        return _same_sequence(sequence, claim[1]) and (not claim[2] or len(sequence) == int(claim[2]))
    comparison = re.fullmatch(rf"(?:与|和)({_RANGE})生成的(?:整数)?序列(相同|不同)", description)
    if comparison and (other := _call(comparison[1])) is not None:
        return (sequence == other) == (comparison[2] == "相同")
    step = re.fullmatch(rf"的步长省略时默认值(?:是|为)({_INT})", description)
    if step:
        return int(step[1]) == range(1).step
    return None


def _range_choices(stem: str, options: list[str], marked: set[str]) -> set[str] | None:
    """Compare sequences, not end points. A change to the stop can be a semantic no-op."""
    if "range" not in stem:
        return None
    if re.search(r"下列哪些说法(?:成立|正确)[？?]?$", stem) and not re.search(r"不正确|错误|不成立|除外", stem):
        claims = [_range_statement(o) for o in options]
        if None not in claims:
            return {o for o, valid in zip(options, claims, strict=True) if valid}
    if _OTHER.search(stem):
        return None
    count = re.search(r"(?:恰好|共|一共)?(?:包含|生成|产生|有)\s*(\d{1,6})\s*个(?:元素|整数|数)", stem)
    if count and not re.search("至少|至多|不少于|不超过|大于|小于", stem):
        seqs = {o: _call(o) for o in options}
        if all(s is not None for s in seqs.values()):
            return {o for o, seq in seqs.items() if seq is not None and len(seq) == int(count[1])}
    typed = re.fullmatch(
        rf"(?:执行|运行)?\s*`?list\(\s*({_RANGE})\s*\)`?\s*(?:后[，,]?)?\s*(?:得到的列表|生成的列表|的结果|输出)(?:是|为)?[：:？?。]?",
        stem,
    )
    if (typed
            and all(re.fullmatch(_TARGET, o.strip(" `")) for o in options)):
        sequence = _call(typed[1])
        if sequence is not None:
            return {o for o in options if _same_sequence(sequence, o)}
    target = re.findall(_TARGET, stem)
    if target and re.search(r"序列|产生|生成|得到", stem):
        placeholders = re.findall(_STOP, stem)
        calls: list[range] = []
        for option in options:
            text = option.strip(" `")
            parsed = _call(text)
            if parsed is None and placeholders and re.fullmatch(_INT, text):
                start, _, step = placeholders[-1]
                if int(step or "1"):
                    parsed = range(int(start), int(text), int(step or "1"))
            if parsed is None:
                return None
            calls.append(parsed)
        return {option for option, seq in zip(options, calls, strict=True) if _same_sequence(seq, target[-1])}
    if len(marked) == 1 and ("修正" in stem or "修改" in stem):
        replacements: dict[tuple[range, range], list[str]] = {}
        for option in options:
            m = re.fullmatch(rf"[将把]\s*({_RANGE})\s*(?:改|替换)为\s*({_RANGE})", option)
            if not m:
                continue
            old, new = _numbers(m[1]), _numbers(m[2])
            if any(len(a) == 3 and not a[2] for a in (old, new)):
                continue
            replacements.setdefault((range(*old), range(*new)), []).append(option)
        if any(len(group) > 1 and marked.intersection(group) for group in replacements.values()):
            raise VerificationProblem("至少两个选项产生相同的 range 序列，单选题答案不唯一")
    return None


def _simple_loop_fact(stem: str, kind: str) -> set[str] | None:
    if kind == "boolean":
        lead = re.sub(r"^(?:判断[^：:\n]{0,20}[：:])?(?:在\s*Python\s*中[，,])?\s*", "", stem)
        if (valid := _range_statement(lead)) is not None:
            return {"正确" if valid else "错误"}
        claim = re.fullmatch(
            rf"(?:执行|运行)\s*`?for\s+([a-zA-Z_]\w*)\s+in\s+({_RANGE})\s*:\s*print\(\s*\1\s*\)`?\s*时[，,]"
            rf"\s*(?:数字|整数)?\s*({_INT})\s*(不?会)被(?:打印|输出)(?:出来)?[。.]?", lead,
        )
        if claim and (seq := _call(claim[2])) is not None:
            correct = (int(claim[3]) in seq) == (claim[4] == "会")
            return {"正确" if correct else "错误"}
    if kind == "fill":
        loop = re.fullmatch(
            r"(?:执行|运行)?\s*`?for\s+[A-Za-z_]\w*\s+in\s+(['\"])([a-zA-Z0-9 ]{0,80})\1\s*[:：]?`?"
            r"\s*(?:时)?[，,]?\s*循环体执行(?:的次数是|的次数为|了)?\s*_{3,}\s*次[。.]?", stem,
        )
        if loop:
            return {str(len(loop[2]))}
    return None


def _termination_choices(stem: str, options: list[str]) -> set[str] | None:
    """A scalar integer update can cross a fixed bound by a step or by direct assignment."""
    if (not re.search(r"使循环(?:条件)?(?:最终)?(?:变为假并)?(?:正常)?(?:结束|终止)", stem)
            or re.search(r"逐|依次|并且|每次|且|不能|至少|最多|步长|恰好", stem)):
        return None
    source = _FENCE.sub(r"\1", stem)
    start = source.find("\n")
    m = re.fullmatch(_UPDATE, source[start:].strip()) if start >= 0 else None
    if not m:
        return None
    name = re.escape(m["x"])
    limit = int(m["limit"])
    descending = m["op"].startswith(">")

    def outside(value: int) -> bool:
        if value == limit:
            return "=" not in m["op"]
        return value < limit if descending else value > limit

    if outside(int(m["start"])):
        return None
    valid = set()
    for option in options:
        assignment = re.sub(r"\s+", "", option.strip(" `"))
        if assignment in (f"{name}={name}", f"print({name})", "pass"):
            continue
        fixed = re.fullmatch(rf"{name}=({_INT})", assignment)
        step = re.fullmatch(rf"{name}(?:={name}([+-])|([+-])=)(\d{{1,8}})", assignment)
        if assignment in (f"{name}={name}*0", f"{name}*=0"):
            terminates = outside(0)
        elif fixed:
            terminates = outside(int(fixed[1]))
        elif step:
            terminates = bool(int(step[3])) and ((step[1] or step[2]) == "-") == descending
        else:
            return None
        if terminates:
            valid.add(option)
    return valid


def _matches_output(actual: str, candidate: str) -> bool:
    unquoted = exercises._normalize_output_token(candidate)
    if actual in (candidate.strip(), unquoted) or exercises._same_collection_output(actual, unquoted):
        return True
    if "\n" not in actual:
        return False
    # Preserve distinctions between spaces, separators and multiple lines.
    tokens = re.split(r"\s*(?:\\n|换行|然后|与|接着)\s*", candidate)
    return len(tokens) > 1 and actual.splitlines() == [exercises._normalize_output_token(x) for x in tokens]


@dataclass
class _Facts:
    output: str
    integers: dict[str, int]
    iterations: int | None
    loop_var: str | None
    values: list[int]
    printed_name: str | None = None
    print_calls: int | None = None
    reversed_list: str | None = None


@dataclass
class _RuntimeFault:
    name: str
    line: int | None


def _expression_target(tree: ast.Module, expr: str, has_print: bool) -> bool:
    """For expression questions, use a single unambiguous result, never arbitrary stdout."""
    last = tree.body[-1]
    target = None
    if expr:
        safe, prints = exercises._is_safe_pure_python(expr)
        if not safe or prints:
            return False
        try:
            target = ast.parse(expr, mode="eval").body
        except (SyntaxError, ValueError, RecursionError):
            return False
    if has_print:
        calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)
                 and isinstance(node.func, ast.Name) and node.func.id == "print"]
        if (len(calls) != 1 or not isinstance(last, ast.Expr) or last.value is not calls[0]
                or len(calls[0].args) != 1 or calls[0].keywords):
            return False
        return target is None or ast.dump(target) == ast.dump(calls[0].args[0])
    # A standalone expression at the end is a value in this question shape
    # only. Do not infer output for a program that asks what it *prints*.
    if isinstance(last, ast.Expr):
        # In particular, never replay a mutating expression such as xs.pop().
        if target is not None and ast.dump(target) != ast.dump(last.value):
            return False
        target = last.value
        tree.body.pop()
    elif target is None:
        return False
    # This is only visited by the bounded interpreter. No generated source
    # or AST is ever compiled into an executable program.
    printed = ast.Call(func=ast.Name(id="print", ctx=ast.Load()), args=[target], keywords=[])
    tree.body.append(ast.copy_location(ast.Expr(value=printed), last))
    return True


def _facts(code: str, lead: str = "") -> _Facts | _RuntimeFault | None:
    """Use the studio's bounded interpreter rather than exec, including for snippets without print."""
    appended_print = False
    if exercises._PRINT_MENTION_RE.search(lead):
        requested = exercises._with_requested_print(lead, code)
        if not requested:
            return None
        # The complete call is already part of the snippet. It is not a
        # variable-value query or a second expression to evaluate.
        appended_print = requested != code
        code, lead = requested, ""
    safe, has_print = exercises._is_safe_pure_python(code)
    if not safe:
        return None
    tree = ast.parse(code)
    expr = exercises._EXPR_RESULT_RE.search(lead)
    if expr and not _expression_target(tree, expr[1].strip(" `"), has_print):
        return None
    variable_query = None if expr else _VALUE.search(lead)
    loops = [n for n in ast.walk(tree) if isinstance(n, (ast.For, ast.While))]
    loop = loops[0] if len(loops) == 1 and loops[0] in tree.body else None
    first = loop.body[0] if loop is not None else None
    variable = loop.target.id if isinstance(loop, ast.For) and isinstance(loop.target, ast.Name) else None
    values: list[int] = []
    assigned = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}

    class Recorder(exercises._SafeAstEvaluator):
        iterations = 0
        line = 0

        def eval_expr(self, node: ast.AST, env: dict[str, Any]) -> Any:
            # A skipped branch can leave a name unbound. A name only supplied
            # in the prose or by an unknown environment is not proof of failure.
            if (isinstance(node, ast.Name) and node.id in assigned and node.id not in env
                    and node.id not in lead and not hasattr(builtins, node.id)):
                raise NameError
            return super().eval_expr(node, env)

        def exec_stmt(self, stmt: ast.AST, env: dict[str, Any]) -> None:
            if stmt is first:
                self.iterations += 1
                if variable is not None and type(env.get(variable)) is int:
                    values.append(env[variable])
            try:
                super().exec_stmt(stmt, env)
            except _RUNTIME_ERRORS:
                if not self.line:
                    self.line = getattr(stmt, "lineno", 0)
                raise

    recorder = Recorder()
    env: dict[str, Any] = {}
    try:
        recorder.exec_body(tree.body, env)
        if variable_query:
            # Asking for a named value does not imply it was printed.
            name = variable_query[1]
            if name not in env:
                return None
            recorder.output.clear()
            recorder._safe_print(recorder.eval_expr(ast.Name(id=name, ctx=ast.Load()), env))
    except _RUNTIME_ERRORS as exc:
        # Never conflate a known failure of a supported operation with an unknown
        # instruction, an exhausted evaluator budget, or another internal error.
        in_query = appended_print and recorder.line == tree.body[-1].lineno
        return _RuntimeFault(type(exc).__name__, None if in_query else recorder.line)
    except Exception:
        # The bounded arithmetic subset intentionally refuses unsupported names, shapes and operations.
        return None
    final = tree.body[-1] if tree.body else None
    call = final.value if isinstance(final, ast.Expr) and isinstance(final.value, ast.Call) else None
    printed_name = None
    prints = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "print"]
    printed_once = len(prints) == 1 and call is prints[0]
    if (call and printed_once and not call.keywords
            and len(call.args) == 1 and isinstance(call.args[0], ast.Name)
            and variable_query is None):
        printed_name = call.args[0].id
    # Count executed print calls, never lines of text. A skipped print can occur
    # inside a conditional. Synthetic queries and multiple print sites are ambiguous.
    print_calls = len(recorder.output) if len(prints) == 1 and not (
        variable_query or expr or appended_print or prints[0].keywords
    ) else None
    reversed_list = None
    if printed_name and len(tree.body) == 3:
        name = re.escape(printed_name)
        literal = re.fullmatch(
            rf"{name}\s*=\s*({_TARGET})\s*\n{name}\.reverse\(\)\s*\nprint\({name}\)", code.strip()
        )
        if literal and not exercises._same_collection_output(literal[1], "".join(recorder.output).strip()):
            reversed_list = printed_name
    return _Facts(
        "".join(recorder.output).replace("\r\n", "\n").strip(),
        {k: v for k, v in env.items() if type(v) is int},
        recorder.iterations if first is not None else None, variable, values, printed_name, print_calls, reversed_list,
    )


def _program(stem: str) -> tuple[str, _Facts | _RuntimeFault] | None:
    if not _PROGRAM.search(stem):
        return None
    stem = stem.replace("\r\n", "\n").replace("\r", "\n")
    fenced = _FENCE.findall(stem)
    if len(fenced) == 1:
        lead, code = _FENCE.sub("", stem).strip(), fenced[0].strip("\n")
    elif "```" in stem:
        return None
    elif "\n" in stem:
        lead, code = stem.split("\n", 1)
        # A contextual introduction can occupy its own paragraph. Never remove
        # apparent Python from the beginning of a program to force a match.
        if re.search(r"[。！？]$", lead) and not _OUTPUT.search(lead):
            question, _, body = code.lstrip("\n").partition("\n")
            if re.search(r"^(?:请)?(?:执行|运行|阅读|分析|以下|下面|这段|上述)", question) and _OUTPUT.search(question):
                lead, code = question, body
        if not (_OUTPUT.search(lead) or _VALUE.search(lead) or re.search(r"哪些|说法|陈述|次数|循环体.*次|print\s*语句.*次", lead)):
            # Courseware questions often have a short heading followed by a program and a trailing question.
            code, lead = stem.rsplit("\n", 1)
            first, _, rest = code.partition("\n")
            if re.fullmatch(
                r"(?:[\u4e00-\u9fff]{2,55}[，,。](?:并|再)?)?"
                r"(?:请)?(?:阅读|观察|运行|执行|分析)?(?:下面|以下|如下)(?:的)?(?:程序段?|代码)[：:]?", first.strip(),
            ) and not re.search("如果|假设|假如|若|替换|修改|改成|改为", first):
                code = rest
        code = code.strip("\n")
    elif "表达式" in stem:
        lead, code = stem, exercises._extract_verifiable_python(stem) or ""
    else:
        return None
    code = re.split(r"\n\s*\n(?:注意|提示|说明)[：:]", code, maxsplit=1)[0]
    if (not code or "___" in code or exercises._ERROR_QUESTION_RE.search(lead)
            or re.search("不正确|错误的是|不成立|不能|没有|除外|希望|想要", lead)):
        return None
    info = _facts(code, lead)
    return (lead, info) if info is not None else None


def _error_option(text: str) -> str | None:
    """An explicit exception is an admissible answer, e.g. '运行时抛出 IndexError'."""
    compact = re.sub(r"[\s`()（）:：。]", "", text)
    m = re.fullmatch(
        r"(?:(?:程序|代码)?(?:执行时|运行后|运行时|运行|执行)?(?:将会|会|将)?)?"
        r"(?:抛出|发生|触发|引发|出现|产生|导致|报错|报)?([A-Za-z]+Error)(?:异常|错误)?", compact,
    )
    if m:
        return m[1]
    if re.fullmatch(r"(?:程序|代码)?(?:执行|运行)?(?:时|后|会|将)*(?:抛出|出现|发生)?(?:报错|出错|错误|异常)", compact):
        return "*"
    return None


def _check_numeric_conclusion(stem: str, explanation: str, options: list[str], marked: set[str]) -> None:
    """A mismatch between two explicit final answers is useful even for word problems."""
    if re.search(r"错误|不正确|不成立|不符合|不可能|除外", stem):
        return
    numbers = {s.strip() for s in options}
    if not all(re.fullmatch(r"[-+]?\d+(?:\.\d+)?", s) for s in numbers):
        return
    for sentence in re.split(r"[。！？\n；;]", explanation):
        match = re.fullmatch(
            r"\s*(?:因此|所以|故|综上)?(?:本题的?)?(?:正确(?:答案|结果)|最终答案|最后的答案)"
            r"\s*(?:是|为|应为|等于|[：:])\s*([-+]?\d+(?:\.\d+)?)\s*"
            r"(?:[，,]\s*对应(?:选项)?\s*[abcdABCD])?\s*", sentence,
        )
        if match and match[1] in numbers and match[1] not in {s.strip() for s in marked}:
            raise VerificationProblem("解析给出的数值与标注的正确选项不一致，请核对结果与选项位置")


def _check_input_step(stem: str, answer: str) -> None:
    """Catch a self-contained constant program offered as a complete input solution."""
    if not re.search(r"哪(?:一)?(?:段|个|项)(?:完整)?(?:程序|代码).{0,16}(?:完成|实现|接收|读取)(?:用户|键盘)?输入", stem):
        return
    if re.search(r"不|未|无法|错误|模拟|假设|给定|输入法|输入框|输入提示|输入输出|输入的", stem):
        return
    fenced = _FENCE.fullmatch(answer.strip())
    try:
        tree = ast.parse((fenced[1] if fenced else answer).strip())
    except (SyntaxError, ValueError, RecursionError):
        return
    if not any(isinstance(s, ast.Assign) and isinstance(s.value, ast.Constant) for s in tree.body):
        return
    if any(not isinstance(s, (ast.Assign, ast.Expr)) for s in tree.body):
        return
    calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)]
    if calls and all(isinstance(c.func, ast.Name) and c.func.id == "print" for c in calls):
        raise VerificationProblem("题干要求程序接收输入，但标答直接赋了固定值。请明确给定的数据，或改为实际读取输入")


def _check_draft(stem: str, explanation: str, marked: set[str], kind: str) -> None:
    compact = re.sub(r"[ \t`*]", "", explanation)
    if _BAD_DRAFT.search(compact):
        raise VerificationProblem("解析指出题目或选项有误，请重新命题")
    if not _OUTPUT.search(stem) or exercises._ERROR_QUESTION_RE.search(stem):
        return
    if _BYPASS_ERROR.search(compact):
        raise VerificationProblem("解析忽略了运行时异常，程序无法按所述方式继续执行")
    if kind not in ("single_choice", "fill") or any(_error_option(o) for o in marked):
        return
    # A general note such as “若元素不存在，则会抛出 ValueError” is a useful
    # explanation, not a statement that this particular program will fail.
    for sentence in re.split(r"[。！？\n；;]", compact):
        match = _FAILED_PROGRAM.search(sentence)
        if match and not re.search(
            r"如果|假如|假设|只有|若|否则|例如|可能|当[^，,；;]{1,45}时|(?:不|未|并非|避免|防止|没有)(?:会|再|导致|引发|直接|发生)*$",
            sentence[:match.start()],
        ):
            raise VerificationProblem("解析说明程序会中断，标注的正常输出与解析矛盾")


def _fault_verdict(fault: _RuntimeFault, lead: str, kind: str, options: list[str], marked: set[str]) -> str:
    location = "问句中的 print 表达式" if fault.line is None else f"程序第 {fault.line} 行"
    if kind == "multiple_choice" and re.search(r"哪些|说法|陈述|各项", lead):
        if re.search(r"之前|此前|以前|中断|出错|未定义|未赋值", lead) or any(
            exercises._ERROR_QUESTION_RE.search(o) or re.search(r"未定义|未赋值|中断|类型错误", o)
            for o in marked
        ):
            return "manual"
        raise VerificationProblem(f"{location}会触发 {fault.name}，请修正程序或明确考查异常")
    if not (_OUTPUT.search(lead) or _VALUE.search(lead)) or re.search(r"哪些|说法|陈述|各项|之前|此前|以前", lead):
        return "manual"
    matches = {o for o in options if _error_option(o) in (fault.name, "*")}
    if matches and matches == marked:
        return "computed"
    if kind == "boolean" and "错误" in marked:
        return "manual"
    if kind == "fill" and any(_error_option(o) in (fault.name, "*") for o in marked):
        return "manual"
    if any(not _error_option(o) and exercises._ERROR_QUESTION_RE.search(o)
           and not re.search(r"不(?:会)?(?:抛出|报错|出错|出现)|没有异常", o) for o in marked):
        return "manual"
    if len(matches) > 1:
        raise VerificationProblem("多个选项都描述了程序抛出的异常，答案不唯一")
    raise VerificationProblem(f"{location}会触发 {fault.name}，无法得到标注的输出")


def _claim(option: str, facts: _Facts) -> bool | None:
    """A statement is decidable only if the complete wording matches a supported claim."""
    if (value := _range_statement(option)) is not None:
        return value
    change = re.fullmatch(
        r"(?:程序)?(?:执行|运行|结束)后[，,]?\s*(?:列表|变量)?\s*([A-Za-z_]\w*?)\s*的值(?:变为|为|是)\s*(\[.{0,244}\])[。.]?",
        option.strip(),
    )
    if (change and change[1] == facts.printed_name and exercises._collection_literal(change[2])
            and exercises._collection_literal(facts.output)):
        return exercises._same_collection_output(facts.output, change[2])
    if facts.reversed_list:
        name = re.escape(facts.reversed_list)
        if re.fullmatch(rf"{name}\.reverse\(\)\s*(?:直接|原地)?修改(?:了)?原列表\s*{name}\s*中元素的排列顺序[。.]?", option.strip()):
            return True
    sequence = re.fullmatch(
        rf"(?:程序)?(?:会)?(?:依次)?输出(?:的整数序列)?(?:是|为)?\s*({_INT}(?:\s+{_INT}){{1,39}})[。.]?", option.strip(),
    )
    if sequence and re.fullmatch(rf"{_INT}(?:\s+{_INT}){{0,39}}", facts.output):
        return sequence[1].split() == facts.output.split()
    if re.search(r"\d\s+\d", option):
        return None
    text = re.sub(r"[\s`]", "", option.strip().rstrip("。."))
    m = re.fullmatch(
        r"(?:循环体?(?:一共|总共|共)?执行了?(\d{1,5})次[,，])?print\(([A-Za-z_]\w*)\)"
        rf"(?:的)?输出(?:的?结果)?(?:是|为|等于)({_INT})", text,
    )
    if m and facts.printed_name == m[2] and (not m[1] or facts.iterations is not None):
        return (not m[1] or facts.iterations == int(m[1])) and facts.output == m[3]
    m = re.fullmatch(r"(?:循环|程序)?(?:结束后?|结束时|运行后)?[,，]?(?:变量)?([A-Za-z_][A-Za-z_0-9]*)的(?:最终)?值(?:为|是|等于)(-?\d+)", text)
    if m and m[1] in facts.integers:
        return str(facts.integers[m[1]]) == m[2]
    m = re.fullmatch(
        r"(?:程序|循环)?(?:最后|最终|结束后|运行后)?(?:会)?输出(?:的?结果|的内容|的整数)?(?:是|为)?\s*(.{1,240})",
        option.strip().removesuffix("。"),
    )
    if m and facts.output:
        # Exact lines with spaces are common for print(x, y) and collections.
        # A longer unrecognised description can still be true (e.g. 输出两个整数).
        if facts.output == m[1].strip():
            return True
        if re.fullmatch(r"[!-~]{1,80}", m[1]):
            return _matches_output(facts.output, m[1])
    if facts.iterations is None:
        return None
    m = re.fullmatch(r"循环体?(?:一共|总共|共)?执行了?(\d+)次", text)
    if m:
        return str(facts.iterations) == m[1]
    if not facts.values or facts.iterations != len(facts.values):
        return None
    m = re.fullmatch(r"(?:循环中)?(?:变量)?([A-Za-z_]\w*?)依次取(?:值|到)?(?:为|是)?(-?\d+(?:[、,，]-?\d+)*)", text)
    if m and m[1] == facts.loop_var:
        return [str(x) for x in facts.values] == re.split("[、,，]", m[2])
    m = re.fullmatch(r"(?:变量)?([A-Za-z_]\w*?)最后一次取到的值(?:为|是)(-?\d+)", text)
    if m and m[1] == facts.loop_var:
        return str(facts.values[-1]) == m[2]
    return None


def _statement_choices(options: list[str], marked: set[str], facts: _Facts) -> str:
    complete = True
    for index, option in enumerate(options):
        verdict = _claim(option, facts)
        if verdict is None:
            complete = False
        elif verdict != (option in marked):
            raise VerificationProblem(f"{chr(65 + index)} 项的标答与程序中的变量值、执行次数或输出不符")
    return "computed" if complete else "manual"


def _loop_conjunction(lead: str, facts: _Facts, marked: set[str]) -> str | None:
    """An output alone is not evidence for a separate assertion about iterations."""
    if re.search(r"\d\s+\d", lead):
        return None
    parts = re.fullmatch(
        rf"(?:(?:运行|执行)(?:下面|以下|下列|这段)(?:的)?(?:程序|代码)(?:后)?[，,])?"
        rf"循环体?(一次也?(?:不会|没有|未)执行|(?:一共|共)?执行了?(\d{{1,5}})次)"
        rf"(?:[，,](?:且)?|并且|且)(?:程序)?(?:最终|最后)?(?:会)?输出(?:的结果)?(?:是|为)?({_INT})[。.]?",
        re.sub(r"[ \t\N{IDEOGRAPHIC SPACE}]", "", lead),
    )
    if parts is None:
        return None
    if facts.iterations is None or not re.fullmatch(_INT, facts.output):
        return "manual"
    times = int(parts[2] or 0)
    if (facts.iterations == times and facts.output == parts[3]) != ("正确" in marked):
        raise VerificationProblem(f"循环体实际执行 {facts.iterations} 次，程序输出 {facts.output}，与判断题标答不一致")
    return "computed"


def _count_verdict(lead: str, facts: _Facts, kind: str, options: list[str], marked: set[str]) -> str | None:
    """Count one named action. A compound sentence needs all its claims checked separately."""
    if kind == "multiple_choice":
        return None
    match = re.fullmatch(
        r"(?:(?:执行|运行)?(?:以下|下面|这段|下列)(?:的)?(?:代码|程序)(?:执行|运行)?(?:后|时)?[，,]?\s*)?"
        r"(print\s*语句|循环体)\s*(?:会)?(?:一共|总共|共)?(执行|输出)(?:了)?\s*(\d{1,5}|多少|几|_{3,})\s*次[。？?]?",
        lead.strip(),
    )
    if not match or (match[1] == "循环体" and match[2] == "输出"):
        return None
    is_print = match[1] != "循环体"
    count = facts.print_calls if is_print else facts.iterations
    if count is None:
        return "manual"
    target = match[3]
    if kind == "boolean" and target.isdecimal():
        correct = (count == int(target)) == ("正确" in marked)
    elif kind == "single_choice" and target in ("几", "多少") and all(re.fullmatch(r"\d{1,5}\s*次?", o.strip()) for o in options):
        correct = {o for o in options if int(o.strip().removesuffix("次")) == count} == marked
    elif kind == "fill" and target.startswith("_") and all(re.fullmatch(r"\d{1,5}", a) for a in marked):
        correct = str(count) in marked
    else:
        return "manual"
    if not correct:
        label = "print 语句" if is_print else "循环体"
        raise VerificationProblem(f"{label}实际执行 {count} 次，与标答不一致")
    return "computed"


def _key(question: dict[str, Any], options: list[str]) -> set[str]:
    key = answer_value(question["answer"])
    if question["kind"] == "boolean":
        value = boolean_key(key)
        if type(value) is not bool:
            raise VerificationProblem("判断题缺少明确答案")
        return {"正确" if value else "错误"}
    if question["kind"] == "fill":
        if isinstance(key, list) and len(key) == 1:
            key = key[0]
        if isinstance(key, (dict, list)) or key is None or not str(key).strip():
            raise VerificationProblem("填空题应只含一个明确答案")
        if not exercises.is_single_blank_fill(question["prompt"], str(key)):
            raise VerificationProblem("填空题应包含一个空位和一个明确答案")
        if re.search(r"(?m)^\s*(?:if|while|elif)\s*_{2,}\s*:", question["prompt"]):
            raise VerificationProblem("整条条件表达式可能有多种等价写法，请改为填写唯一结果")
        return {str(key).strip()}
    keys = [key] if question["kind"] == "single_choice" else key
    if len(options) != 4 or len({re.sub(r"\s+", " ", s.strip()) for s in options}) != 4:
        raise VerificationProblem("选择题需要四个不同的选项")
    if all(v.strip().upper() in {"A", "B", "C", "D"} for v in options) and (
        re.search(r"(?:^|\n)\s*[A-D][.．、:：)]", question["prompt"], re.I) or "片段" in question["prompt"]
    ):
        raise VerificationProblem("请将各选项的完整内容从题干移入选项，不能只填序号")
    if not isinstance(keys, list) or not keys or any(k not in options for k in keys):
        raise VerificationProblem("选择题答案与选项不符")
    if question["kind"] == "multiple_choice" and not 2 <= len(set(keys)) == len(keys) < len(options):
        raise VerificationProblem("多选题应有至少两个正确选项和一个干扰项")
    return set(keys)


def example_issue(question: dict[str, Any]) -> str | None:
    """Check explicit numeric input examples, never arrays of outputs or arbitrary prose."""
    if question.get("kind") not in {"code_input", "code_compare", "code_order"}:
        return None
    structure = question.get("structure") or {}
    spec = structure.get("input") or {}
    if (isinstance(spec, dict) and spec.get("type") in {"integer_list", "string"}
            and isinstance(spec.get("min_length"), int) and spec["min_length"] > 0
            and re.search(r"(?:^|[，。；：\s])(?:当|如果|若)?(?:输入(?:的)?(?:列表|字符串)?为)?空(?:列表|字符串)(?:时|或|则|返回)",
                          question.get("prompt", ""))):
        return f"题目要求处理空输入，但最少需要 {spec['min_length']} 个元素。请统一题干和长度范围。"
    param = structure.get("parameter")
    explanation = (question.get("source") or {}).get("explanation")
    if not isinstance(param, str) or not param or not isinstance(explanation, str) or not isinstance(spec, dict):
        return None
    kind = spec.get("type")
    if kind not in {"integer", "integer_list", "integer_pair"}:
        return None
    number = r"-?\d{1,10}"
    value = number if kind == "integer" else rf"\[\s*(?:{number}(?:\s*[,，]\s*{number}){{0,39}})?\s*\]"
    prefix = rf"(?:(?<![a-zA-Z0-9_.]){re.escape(param)}\s*(?:=|为|取)|(?:示例输入|输入示例|参考输入|例如输入|反例输入)(?:为|是|[：:])?)"
    pattern = rf"{prefix}\s*[\x60]?\s*({value})[\x60]?(?![a-zA-Z0-9_.+*/%-])"
    for match in re.finditer(pattern, explanation):
        # A bad example may be there to illustrate the constraint itself.
        nearby = re.split(r"[。！？\n；;]", explanation[:match.start()])[-1] + re.split(
            r"[。！？\n；;]", explanation[match.end():], maxsplit=1,
        )[0]
        if re.search(r"不合法|不符合|超出|越界|错误示例|非法|不能取|不能用|不允许|超限|不要用", nearby):
            continue
        sample = [int(n) for n in re.findall(number, match[1])]
        try:
            validate_comparison_input(spec, sample[0] if kind == "integer" else sample)
        except ValueError:
            lo, hi = spec.get("min", -10000), spec.get("max", 10000)
            if any(n < lo or n > hi for n in sample):
                return f"解析中的示例输入超出范围，题目只允许 {lo} 至 {hi} 的整数。请修改解析中的示例。"
            length = "两个整数" if kind == "integer_pair" else f"{spec.get('min_length', 0)} 至 {spec.get('max_length', 20)} 个元素"
            return f"解析中的示例输入长度不符，题目要求 {length}。请修改解析中的示例。"
    return None


def verify_objective_question(question: dict[str, Any]) -> str:
    """Check a QuestionInput dump. Explicit contradictions raise; otherwise return computed/manual."""
    kind = question["kind"]
    if kind not in CORE_OBJECTIVE_KINDS:
        raise VerificationProblem("该题型需单独隔离验题")
    stem = question["prompt"].strip()
    options = question.get("options") or []
    if not isinstance(options, list) or not all(isinstance(o, str) and o.strip() for o in options):
        raise VerificationProblem("选项应为非空文本")
    marked = _key(question, options)
    explanation = (question.get("source") or {}).get("explanation", "")
    if not isinstance(explanation, str):
        raise VerificationProblem("解析应为文本")
    if kind == "single_choice":
        _check_numeric_conclusion(stem, explanation, options, marked)
    supported_size = len(stem) <= 4000 and all(len(x) <= 2048 for x in options)
    program = _program(stem) if supported_size else None
    lead, facts = program if program else ("", None)
    fault_verdict = _fault_verdict(facts, lead, kind, options, marked) if isinstance(facts, _RuntimeFault) else None
    _check_draft(stem, explanation, marked, kind)
    answer: Any = None
    if kind == "boolean":
        answer = "a" if "正确" in marked else "b"
    elif kind in ("single_choice", "multiple_choice"):
        answer = [k for k, option in zip("abcd", options, strict=True) if option in marked]
    if exercises.check_explanation_clean(explanation, canon_type=REBORN_TO_STUDIO[kind], answer=answer):
        raise VerificationProblem("解析不完整或与标注答案矛盾")
    if not supported_size:
        return "manual"
    if kind == "single_choice":
        _check_input_step(stem, next(iter(marked)))
    if fault_verdict:
        return fault_verdict
    choices = kind in ("single_choice", "multiple_choice")
    if kind == "boolean" and (claim_valid := variable_name_statement(stem)) is not None:
        if marked != ({"正确"} if claim_valid else {"错误"}):
            raise VerificationProblem("变量名的合法性或大小写判断与标注答案不一致")
        return "computed"
    fact = _simple_loop_fact(stem, kind)
    if fact is not None:
        if marked != fact:
            raise VerificationProblem("循环边界或次数与答案不一致")
        return "computed"
    if choices:
        possible = variable_name_choices(stem, options)
        if possible is not None:
            if possible != marked:
                if kind == "single_choice" and len(possible) > 1:
                    raise VerificationProblem("单选题存在多解，至少两个变量名符合题意")
                raise VerificationProblem("变量名逐项验算与标注答案不符，请核对命名规则、关键字和题干是否在问不合法的名称")
            return "computed"
        possible = literal_choices(stem, options) if kind == "single_choice" else None
        if possible is None:
            possible = _range_choices(stem, options, marked)
        if possible is None:
            possible = _termination_choices(stem, options)
        if possible is not None:
            if possible != marked:
                raise VerificationProblem("逐项验算得到的成立选项与答案不符，或单选题存在多解")
            return "computed"
        letters = dict(zip("abcd", options, strict=True))
        evaluated = exercises._evaluated_options(stem, REBORN_TO_STUDIO[kind], letters)
        if evaluated is not None:
            _, strict, numeric = evaluated
            correct = {k for k, v in letters.items() if v in marked}
            if correct not in (strict, numeric):
                raise VerificationProblem("表达式验算与标注答案不一致")
            if strict != numeric:
                # Equality and exact result type differ. A teacher must clarify which semantics were intended.
                return "manual"
            return "computed"
    if not isinstance(facts, _Facts):
        return "manual"
    if count_verdict := _count_verdict(lead, facts, kind, options, marked):
        return count_verdict
    if choices and re.search("哪些|说法|陈述|各项", lead):
        if re.search("错误|不正确|不成立|不符合|不可能|除外|有误|不对|为假", lead):
            return "manual"
        return _statement_choices(options, marked, facts)
    if kind == "boolean":
        if compound := _loop_conjunction(lead, facts, marked):
            return compound
        if re.search(r"(?<!依)次|从未|不会执行|没有执行|未执行", lead):
            return "manual"
    if _OTHER.search(lead):
        return "manual"
    if kind == "fill" and exercises.conflicts_with_integer_output(lead, facts.output):
        raise VerificationProblem(exercises.INTEGER_OUTPUT_ISSUE)
    if not facts.output or not (_OUTPUT.search(lead) or _VALUE.search(lead)):
        return "manual"
    actual = facts.output
    if kind == "boolean":
        claim = re.search(
            r"(?:输出(?:的?结果)?|运行结果|执行结果|打印结果|的值|的结果|的计算结果|的运算结果)\s*(?:是|为|等于)?\s*"
            r"(.{1,240}?)\s*[。？?]?$", lead,
        )
        if not claim:
            return "manual"
        text = exercises._normalize_output_token(claim[1])
        if re.search(r"[\u4e00-\u9fff。？?，,；;]", text) and exercises._collection_literal(text) is None:
            return "manual"
        expected = {"正确" if _matches_output(actual, claim[1]) else "错误"}
    elif kind == "fill":
        if "\n" in actual or "___" not in lead:
            return "manual"
        expected = {s for s in marked if _matches_output(actual, s)}
    else:
        if re.search(r"下列.*(?:项|描述|说法)|哪些|包含|可能", lead):
            return "manual"
        expected = {o for o in options if _matches_output(actual, o)}
        if not expected and any(
            exercises._PROSE_OPTION_RE.search(o) and not _error_option(o)
            and exercises._collection_literal(exercises._normalize_output_token(o)) is None
            and not re.search(r"(?:不(?:会)?|没有|无)(?:任何)?输出|不打印", o) for o in options
        ):
            return "manual"
        if not expected:
            raise VerificationProblem("没有选项与程序的实际输出相符")
    if expected != marked:
        if kind == "fill":
            raise VerificationProblem("填空答案与程序实际输出不一致，请核对运算结果和填写格式")
        raise VerificationProblem("实际输出与标注答案不一致或有多个成立选项")
    return "computed"
