"""Pure validation helpers for Python coding question subtypes and fill-code skeletons."""

from __future__ import annotations

import ast
from collections.abc import Sequence
import io
import re
import tokenize
from dataclasses import dataclass
from typing import Any

CODING_TYPES = ("fill_code", "debug", "design")
CODING_USAGES = ("both", "assessment")
QUESTION_USAGES = ("both", "assessment")
LEGACY_GENERAL_USAGES = frozenset({"practice", "inserted_page"})
FORBIDDEN_PUBLIC_SOURCE_KEYS = frozenset({"reference_solution", "alt_solution", "hidden_cases", "answer"})


def normalize_question_usage(raw: Any) -> str:
    """Normalize static question usage into canonical 'both' or 'assessment' (mapping legacy practice/inserted_page to 'both')."""
    value = str(raw or "").strip()
    if not value or value in LEGACY_GENERAL_USAGES:
        return "both"
    return value


def normalize_question_source_usage(source: dict[str, Any]) -> dict[str, Any]:
    """Return a shallow copy of source with legacy 'practice'/'inserted_page' usage stripped to canonical general ('both')."""
    if not isinstance(source, dict) or "usage" not in source:
        return source
    raw = source.get("usage")
    if raw is None or (isinstance(raw, str) and raw.strip() in {"", "both", *LEGACY_GENERAL_USAGES}):
        cleaned = dict(source)
        cleaned.pop("usage", None)
        return cleaned
    return source

FILL_START_RE = re.compile(
    r"^[ \t\u3000]*#[ \t\u3000]*[=＝]{3,}[ \t\u3000]*填空区(?:[ \t\u3000]*([0-9]+))?[ \t\u3000]*开始[ \t\u3000]*[=＝]{3,}[ \t\u3000]*$"
)
FILL_END_RE = re.compile(
    r"^[ \t\u3000]*#[ \t\u3000]*[=＝]{3,}[ \t\u3000]*填空区(?:[ \t\u3000]*([0-9]+))?[ \t\u3000]*结束[ \t\u3000]*[=＝]{3,}[ \t\u3000]*$"
)


@dataclass(frozen=True)
class FillTemplate:
    slot_ids: tuple[str, ...]
    skeleton_segments: tuple[tuple[str, ...], ...]
    slots: tuple[tuple[str, ...], ...]
    marker_lines: tuple[int, ...] = ()


def _norm_lines(code: str) -> list[str]:
    clean = code.lstrip("\ufeff")
    return clean.replace("\r\n", "\n").replace("\r", "\n").split("\n")


def _normalize_skeleton_segment(lines: tuple[str, ...]) -> tuple[str, ...]:
    """Compare locked code lines while tolerating harmless blank lines and marker comment spacing."""
    out: list[str] = []
    for line in lines:
        if not line.strip():
            continue
        if FILL_START_RE.match(line):
            out.append("__FILL_START__")
            continue
        if FILL_END_RE.match(line):
            out.append("__FILL_END__")
            continue
        out.append(line.rstrip())
    return tuple(out)


def extract_fill_template(code: str) -> tuple[FillTemplate | None, str | None]:
    """Parse `# === 填空区 N 开始/结束 ===` blocks from Python source."""
    lines = _norm_lines(code)
    skeleton_segments: list[tuple[str, ...]] = []
    slots: list[tuple[str, ...]] = []
    slot_ids: list[str] = []
    seen_ids: set[str] = set()
    marker_lines: list[int] = []

    current_skeleton: list[str] = []
    current_slot: list[str] | None = None
    active_id: str | None = None

    for line_no, raw_line in enumerate(lines, start=1):
        m_start = FILL_START_RE.match(raw_line)
        m_end = FILL_END_RE.match(raw_line)
        if m_start:
            if current_slot is not None:
                return None, f"第 {line_no} 行出现嵌套的填空区开始标记"
            slot_id = m_start.group(1) or str(len(slot_ids) + 1)
            if slot_id in seen_ids:
                return None, f"第 {line_no} 行出现重复的填空区编号：{slot_id}"
            seen_ids.add(slot_id)
            marker_lines.append(line_no)
            current_skeleton.append(raw_line.rstrip())
            skeleton_segments.append(tuple(current_skeleton))
            current_skeleton = []
            current_slot = []
            active_id = slot_id
        elif m_end:
            if current_slot is None:
                return None, f"第 {line_no} 行出现未配对的填空区结束标记"
            end_id = m_end.group(1) or active_id
            if end_id != active_id:
                return None, f"第 {line_no} 行填空区编号不匹配（开始为 {active_id}，结束为 {end_id}）"
            marker_lines.append(line_no)
            slots.append(tuple(current_slot))
            slot_ids.append(active_id or str(len(slot_ids) + 1))
            current_slot = None
            active_id = None
            current_skeleton = [raw_line.rstrip()]
        elif current_slot is not None:
            current_slot.append(raw_line.rstrip())
        else:
            current_skeleton.append(raw_line.rstrip())

    if current_slot is not None:
        return None, f"填空区 {active_id} 缺少结束标记"
    if not slot_ids:
        return None, "程序填空题缺少 `# === 填空区 1 开始 ===` / `# === 填空区 1 结束 ===` 标记"
    skeleton_segments.append(tuple(current_skeleton))
    return FillTemplate(tuple(slot_ids), tuple(skeleton_segments), tuple(slots), tuple(marker_lines)), None


def _lexical_marker_state(code: str, marker_lines: tuple[int, ...]) -> tuple[set[int], dict[int, int], str | None]:
    """Tokenize Python code to verify markers remain real comments and delimiter depth matches across boundaries."""
    clean = code.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    marker_set = set(marker_lines)
    comment_lines: set[int] = set()
    depth_at_marker: dict[int, int] = {}
    depth = 0
    try:
        for tok in tokenize.generate_tokens(io.StringIO(clean).readline):
            if tok.type == tokenize.OP:
                if tok.string in "([{":
                    depth += 1
                elif tok.string in ")]}":
                    depth = max(0, depth - 1)
            elif tok.type == tokenize.COMMENT and tok.start[0] in marker_set:
                comment_lines.add(tok.start[0])
                depth_at_marker[tok.start[0]] = depth
    except (tokenize.TokenError, IndentationError) as exc:
        return comment_lines, depth_at_marker, f"代码存在未闭合的字符串、括号或缩进错误（{exc}）"
    return comment_lines, depth_at_marker, None


def validate_fill_submission(starter_code: str, submitted_code: str) -> list[str]:
    """Verify submitted code preserves every locked skeleton line and cannot bypass boundaries via strings/brackets."""
    tpl_starter, err = extract_fill_template(starter_code)
    if err or tpl_starter is None:
        return [f"初始模板无效：{err}"]
    tpl_sub, sub_err = extract_fill_template(submitted_code)
    if sub_err or tpl_sub is None:
        return [f"填空区标记被误删或改坏（{sub_err}）：请保留 `# === 填空区 N 开始/结束 ===` 两行注释，仅替换中间的占位代码"]
    if tpl_sub.slot_ids != tpl_starter.slot_ids:
        return [
            f"填空区数量或编号被修改（期望 {list(tpl_starter.slot_ids)}，实际 {list(tpl_sub.slot_ids)}）："
            "请勿删改 `# === 填空区 N 开始/结束 ===` 注释行"
        ]

    errors: list[str] = []
    for idx, (expected_seg, actual_seg) in enumerate(
        zip(tpl_starter.skeleton_segments, tpl_sub.skeleton_segments, strict=True)
    ):
        norm_exp = _normalize_skeleton_segment(expected_seg)
        norm_act = _normalize_skeleton_segment(actual_seg)
        if norm_exp != norm_act:
            errors.append(
                f"填空区外的锁定框架第 {idx + 1} 段被修改：请保持标记外的既有代码不变，只在 `# === 填空区 开始/结束 ===` 之间作答"
            )
    if errors:
        return errors

    # Lexical boundary guard: prevents bypassing locked skeleton via unclosed triple-quoted strings or brackets.
    sub_comments, sub_depths, lex_err = _lexical_marker_state(submitted_code, tpl_sub.marker_lines)
    if lex_err:
        return [lex_err]
    missing_markers = [line for line in tpl_sub.marker_lines if line not in sub_comments]
    if missing_markers:
        return ["填空区标记被未闭合的字符串或续行吞并，请勿跨填空区包裹锁定框架"]
    _, starter_depths, starter_lex_err = _lexical_marker_state(starter_code, tpl_starter.marker_lines)
    if not starter_lex_err:
        for exp_line, act_line in zip(tpl_starter.marker_lines, tpl_sub.marker_lines, strict=True):
            if sub_depths.get(act_line, 0) != starter_depths.get(exp_line, 0):
                return ["填空区内存在未闭合的括号跨过锁定框架，请检查圆括号、方括号或花括号配对"]
    return []


def extract_reference_solution(answer: Any) -> str:
    """Read private reference_solution stored inside QuestionSecret.answer, if any."""
    if isinstance(answer, dict):
        solution = answer.get("reference_solution")
        if isinstance(solution, str):
            return solution
    return ""


def question_coding_type(question: Any) -> str | None:
    source = getattr(question, "source", None)
    if not isinstance(source, dict):
        return None
    raw = source.get("coding_type")
    return raw if raw in CODING_TYPES else None


def check_fill_submission_for_question(question: Any, code: str | None) -> str | None:
    """Return an error message if a fill_code question's locked skeleton was altered."""
    if getattr(question, "kind", None) != "python":
        return None
    if question_coding_type(question) != "fill_code":
        return None
    starter_code = getattr(question, "starter_code", "") or ""
    if not starter_code.strip():
        return None
    tpl, _ = extract_fill_template(starter_code)
    if tpl is None:
        return None
    errors = validate_fill_submission(starter_code, code or "")
    return "；".join(errors) if errors else None


_FULLWIDTH_CODE_PUNCT = frozenset("（），：；“”‘’＝＋－＊／【】")


def _strip_line_comment(line: str) -> str:
    quote: str | None = None
    escaped = False
    for idx, ch in enumerate(line):
        if quote:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == quote:
                quote = None
            continue
        if ch in ("'", '"'):
            quote = ch
        elif ch == "#":
            return line[:idx]
    return line


def _syntax_has_fullwidth_punct(code: str, err_text: str) -> bool:
    if "invalid character" in err_text:
        return True
    lines = _norm_lines(code or "")
    try:
        ast.parse(code or "")
    except SyntaxError as exc:
        line_no = exc.lineno or 0
        candidates = []
        if 1 <= line_no <= len(lines):
            candidates.append(lines[line_no - 1])
        if 2 <= line_no <= len(lines):
            candidates.append(lines[line_no - 2])
        return any(ch in _FULLWIDTH_CODE_PUNCT for line in candidates for ch in _strip_line_comment(line))
    return False


def _first_public_error(public_samples: Sequence[dict[str, Any]]) -> str:
    for sample in public_samples:
        if not isinstance(sample, dict):
            continue
        for key in ("stderr", "compile_output"):
            text = str(sample.get(key) or "").strip()
            if text:
                return text
    return ""


def diagnose_coding_feedback(
    code: str,
    status: str,
    public_samples: Sequence[dict[str, Any]] = (),
    *,
    requires_stdin: bool = False,
) -> str:
    """Return a concise beginner-friendly Chinese hint using ONLY student code and public samples."""
    if status == "accepted":
        return ""

    if status in {"compile_error", "runtime_error"}:
        err_text = _first_public_error(public_samples)
        non_empty = [ln.strip() for ln in err_text.replace("\r\n", "\n").splitlines() if ln.strip()]
        last_line = non_empty[-1] if non_empty else ""

        if last_line.startswith(("IndentationError", "TabError")):
            return (
                "缩进错误（IndentationError）：Python 通过缩进划分代码块，请统一使用 4 个空格缩进，"
                "不要混用空格与 Tab，并检查 if/for/while/def 后的下一行是否正确缩进。"
            )
        if last_line.startswith("SyntaxError"):
            if _syntax_has_fullwidth_punct(code, err_text):
                return (
                    "语法错误（SyntaxError）：代码中疑似混入了中文全角符号（如 ：、（）、，、“” 等），"
                    "请切换到英文输入法重新输入标点。"
                )
            return "语法错误（SyntaxError）：请检查报错行及上一行是否缺少冒号（:）、引号或括号未成对闭合，或误用了中文符号。"
        if last_line.startswith("EOFError"):
            return (
                "输入读取次数过多（EOFError）：代码调用 input() 的次数超过了样例提供的行数；"
                "若同一行有多个数据，请用一次 input().split() 读取，不要连续多次调用 input()。"
            )
        if last_line.startswith("ValueError"):
            if "invalid literal for int()" in err_text or "could not convert string to float" in err_text:
                return (
                    "类型转换失败（ValueError）：传入 int()/float() 的文本不是单个合法数字；"
                    "若同一行包含多个空格分隔的数据，请先用 input().split() 拆分后再逐个转换。"
                )
            return "数值或解包错误（ValueError）：请检查类型转换格式，以及 split() 拆分后的变量个数是否与输入格式一致。"
        if last_line.startswith("NameError"):
            return "未定义名称（NameError）：使用了尚未赋值或拼写有误的变量名/函数名，请核对拼写与大小写是否一致。"
        if last_line.startswith("TypeError"):
            return (
                "类型不匹配（TypeError）：不同数据类型不能直接运算（例如 input() 返回的是字符串，"
                "参与数值计算前须先用 int() 或 float() 转换），或函数调用参数个数/类型有误。"
            )
        if last_line.startswith("ZeroDivisionError"):
            return "除零错误（ZeroDivisionError）：除法（/、//）或取余（%）的除数为 0，请补充边界判断避免除以 0。"
        if last_line.startswith("IndexError"):
            return "下标越界（IndexError）：访问列表或字符串的索引超出了有效范围（合法下标为 0 到 长度-1），请检查循环边界或空输入。"
        if last_line.startswith("KeyError"):
            return "字典键不存在（KeyError）：访问了字典中不存在的键，可先用 in 判断或改用 dict.get(key, 默认值)。"
        if last_line.startswith("AttributeError"):
            return "属性或方法不存在（AttributeError）：请检查当前对象的实际数据类型（如 str、list、int）以及方法名拼写。"
        if last_line.startswith("RecursionError"):
            return "递归层数过深（RecursionError）：请检查递归函数是否缺少终止条件，或参数未向终止条件收敛。"
        if last_line.startswith(("ModuleNotFoundError", "ImportError")):
            return "模块导入失败（ImportError）：当前练习环境仅支持 Python 标准库，请检查模块名拼写或改用内置语法实现。"
        if status == "compile_error":
            try:
                ast.parse(code or "")
            except IndentationError:
                return (
                    "缩进错误（IndentationError）：Python 通过缩进划分代码块，请统一使用 4 个空格缩进，"
                    "不要混用空格与 Tab，并检查 if/for/while/def 后的下一行是否正确缩进。"
                )
            except SyntaxError:
                if _syntax_has_fullwidth_punct(code, ""):
                    return (
                        "语法错误（SyntaxError）：代码中疑似混入了中文全角符号（如 ：、（）、，、“” 等），"
                        "请切换到英文输入法重新输入标点。"
                    )
                return "语法错误（SyntaxError）：请检查是否缺少冒号（:）、引号或括号未成对闭合，或误用了中文符号。"
            return "代码存在语法或缩进错误，请先核对英文标点、括号配对与缩进。"
        return ""

    if status == "wrong_answer":
        try:
            tree = ast.parse(code or "")
        except SyntaxError:
            return ""
        has_prompted_input = False
        uses_input = False
        uses_print = False
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "input":
                uses_input = True
                if node.args or node.keywords:
                    has_prompted_input = True
            elif isinstance(node, ast.Name):
                if node.id == "input":
                    uses_input = True
                elif node.id == "print":
                    uses_print = True
            elif isinstance(node, ast.Attribute):
                if node.attr == "stdin":
                    uses_input = True
                elif node.attr == "stdout":
                    uses_print = True
        if has_prompted_input:
            return "检测到 input(...) 中填写了提示文字：自动评测会把提示语一并输出到结果中导致判错，请改为无参 input()。"
        if not uses_print:
            return "代码未调用 print() 输出结果：自动评测只会比对 print() 打印到标准输出的内容，请用 print(...) 输出最终答案。"
        if requires_stdin and not uses_input:
            return "代码中未使用 input() 读取输入：本题数据由评测系统通过标准输入提供，请用无参 input() 读取数据，不要把示例数值写死在代码里。"
    return ""


def validate_coding_metadata(
    kind: str,
    status: str,
    starter_code: str,
    answer: Any,
    source: dict[str, Any],
) -> None:
    """Validate optional coding_type/usage/reference_solution rules without breaking legacy python questions."""
    leaked = FORBIDDEN_PUBLIC_SOURCE_KEYS.intersection(source.keys())
    if leaked:
        raise ValueError(f"题目公开来源字段不得包含私有键值：{', '.join(sorted(leaked))}")

    difficulty = source.get("difficulty")
    if difficulty is not None and (not isinstance(difficulty, str) or difficulty not in {"易", "中", "难"}):
        raise ValueError("题目难度必须为 易、中 或 难")

    explanation = source.get("explanation")
    if explanation is not None and (not isinstance(explanation, str) or len(explanation) > 2000):
        raise ValueError("答案解析必须为不超过 2000 字符的字符串")

    tags = source.get("tags")
    if tags is not None and (
        not isinstance(tags, list)
        or len(tags) > 20
        or any(not isinstance(tag, str) or not tag.strip() or len(tag) > 100 for tag in tags)
    ):
        raise ValueError("题目标签必须为最多 20 项的非空字符串列表")

    coding_type = source.get("coding_type")
    usage = source.get("usage")
    if coding_type is not None:
        if kind != "python":
            raise ValueError("只有编程题可以设置编程形式（coding_type）")
        if coding_type not in CODING_TYPES:
            raise ValueError("编程形式必须为 fill_code、debug 或 design")
    if usage is not None:
        if usage in LEGACY_GENERAL_USAGES:
            usage = "both"
        if usage not in QUESTION_USAGES:
            raise ValueError("教学用途必须为 both 或 assessment")
        if kind == "interactive" and usage == "assessment":
            raise ValueError("交互练习题仅可用于练习活动，不能设为测验专用")

    if kind != "python":
        return

    ref_code = extract_reference_solution(answer)
    if len(ref_code) > 20_000:
        raise ValueError("参考答案代码不能超过 20000 字符")

    if status != "ready":
        return

    if coding_type == "fill_code":
        _, err = extract_fill_template(starter_code)
        if err:
            raise ValueError(f"就绪程序填空题的初始代码无效：{err}")
        if ref_code.strip():
            skeleton_errors = validate_fill_submission(starter_code, ref_code)
            if skeleton_errors:
                raise ValueError("就绪程序填空题的参考答案与初始模板骨架不一致：" + "；".join(skeleton_errors))
    elif coding_type == "debug":
        if not starter_code.strip():
            raise ValueError("就绪程序改错题必须设置含错误的初始代码")
        if ref_code.strip() and starter_code.strip() == ref_code.strip():
            raise ValueError("就绪程序改错题的初始代码不能与参考答案完全相同")
