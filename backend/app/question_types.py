"""Question policies shared by authoring, package validation and assessment.

Register each kind here. Policies are pure; authentication, transactions and
Python execution remain in the submission services. Never default unknown kinds
to equality grading.
"""

from collections.abc import Callable
from dataclasses import dataclass
import re
from typing import Any, Literal, get_args
from .case_contracts import is_v2, validate_cases
from .code_compare import comparison_complete, grade_comparison, validate_comparison
from .code_order import grade_order, order_complete, validate_order

# Literal groups also drive request validation. Practice-only types must never
# enter courseware inserts, exams or paper exports via a general usage flag.
CoreObjectiveKind = Literal["single_choice", "multiple_choice", "boolean", "fill"]
StructuredKind = Literal["code_order", "code_compare", "code_input"]
STRUCTURED_KINDS: tuple[str, ...] = get_args(StructuredKind)
ArenaKind = Literal[CoreObjectiveKind, StructuredKind]
ObjectivePracticeKind = ArenaKind
QuestionKind = Literal[ObjectivePracticeKind, "python"]

CORE_OBJECTIVE_KINDS: tuple[str, ...] = get_args(CoreObjectiveKind)
ASSESSMENT_KINDS = (*CORE_OBJECTIVE_KINDS, "python")
OBJECTIVE_KINDS: tuple[str, ...] = get_args(ObjectivePracticeKind)
OBJECTIVE_PRACTICE_KINDS = frozenset(OBJECTIVE_KINDS)
PRACTICE_ONLY_KINDS = OBJECTIVE_PRACTICE_KINDS.difference(CORE_OBJECTIVE_KINDS)
KIND_LABELS = {"single_choice": "单选", "multiple_choice": "多选", "boolean": "判断", "fill": "填空", "code_order": "代码排序", "code_compare": "代码辨析", "code_input": "输入构造"}


def answer_value(value: Any) -> Any:
    return value["value"] if isinstance(value, dict) and "value" in value else value


def boolean_key(raw: Any) -> Any:
    """Only the private reference can use legacy A/B letters, never student input."""
    if isinstance(raw, str) and raw.strip().lower() in ("a", "b"):
        return raw.strip().lower() == "a"
    return raw


def _choice_definition(question: Any) -> None:
    if question.status == "ready" and (not question.options or answer_value(question.answer) not in question.options):
        raise ValueError("单选答案必须属于选项")


def _multiple_selection(value: Any, options: Any) -> bool:
    return (isinstance(value, list) and bool(value) and all(isinstance(item, str) for item in value)
            and len(set(value)) == len(value) and all(item in options for item in value))


def _multiple_definition(question: Any) -> None:
    if question.status != "ready":
        return
    options = question.options
    if (len(options) < 2 or any(not isinstance(item, str) or not item.strip() for item in options)
            or len(set(options)) != len(options)):
        raise ValueError("多选题须有至少两个非空且不重复的选项")
    expected = answer_value(question.answer)
    if not _multiple_selection(expected, options) or len(expected) < 2:
        raise ValueError("多选题须设置至少两个不重复且属于选项的正确答案")


def _boolean_definition(question: Any) -> None:
    if question.status == "ready" and not isinstance(answer_value(question.answer), bool):
        raise ValueError("判断题答案必须是布尔值")


def _fill_definition(question: Any) -> None:
    expected = answer_value(question.answer)
    if question.status != "ready":
        return
    values = expected if isinstance(expected, list) else [expected]
    if not values or not all(isinstance(value, str) and value.strip() for value in values):
        raise ValueError("填空题的每个答案都必须是非空白字符串")


def _python_definition(question: Any) -> None:
    if len(question.samples) + len(question.hidden_cases) > 20:
        raise ValueError("编程题公开样例与隐藏用例合计不能超过20个")
    if question.status == "ready" and not question.hidden_cases:
        raise ValueError("就绪编程题必须设置私有用例")


def _equal(answer: Any, expected: Any) -> bool:
    return bool(type(answer) is type(expected) and answer == expected)


_FILL_EXTRA_TRANSLATION = str.maketrans({
    "\u3000": " ",
    "\u00a0": " ",
    "\u200b": "",
    "\ufeff": "",
    "‘": "'",
    "’": "'",
    "“": '"',
    "”": '"',
    "【": "[",
    "】": "]",
})
_FILL_OP_SPACE_RE = re.compile(r"\s*([=+\-*/%,:()\[\]{}<>!])\s*")


def _to_halfwidth_fill_chars(text: str) -> str:
    return "".join(
        chr(ord(ch) - 0xFEE0) if 0xFF01 <= ord(ch) <= 0xFF5E else ch
        for ch in text.translate(_FILL_EXTRA_TRANSLATION)
    )


def normalize_fill_answer(text: str) -> str:
    """Normalize harmless IME full-width symbols, quote styles, and operator spacing in fill answers."""
    s = _to_halfwidth_fill_chars(text).strip()
    if len(s) >= 2 and s[0] == "`" and s[-1] == "`" and "`" not in s[1:-1]:
        s = s[1:-1].strip()
    s = s.casefold()

    out: list[str] = []
    buf: list[str] = []
    i, n = 0, len(s)

    def flush_code() -> None:
        if not buf:
            return
        chunk = re.sub(r"\s+", " ", "".join(buf))
        chunk = _FILL_OP_SPACE_RE.sub(r"\1", chunk)
        out.append(chunk)
        buf.clear()

    while i < n:
        ch = s[i]
        if ch in ("'", '"'):
            j = i + 1
            escaped = False
            found = -1
            while j < n:
                c = s[j]
                if escaped:
                    escaped = False
                elif c == "\\":
                    escaped = True
                elif c == ch:
                    found = j
                    break
                j += 1
            if found != -1:
                flush_code()
                out.append(f'"{s[i + 1 : found]}"')
                i = found + 1
                continue
        buf.append(ch)
        i += 1
    flush_code()
    return "".join(out).strip()


def _fill_grade(answer: Any, expected: Any) -> bool:
    if not isinstance(answer, str):
        return False
    accepted = expected if isinstance(expected, list) else [expected]
    norm_answer = normalize_fill_answer(answer)
    return norm_answer in {normalize_fill_answer(str(item)) for item in accepted}


def _multiple_grade(answer: Any, expected: Any) -> bool:
    return (isinstance(expected, list) and _multiple_selection(expected, expected)
            and _multiple_selection(answer, expected) and set(answer) == set(expected))


@dataclass(frozen=True)
class QuestionType:
    validate_definition: Callable[[Any], None]
    complete: Callable[[Any, Any, str | None], bool]
    grade: Callable[[Any, Any], bool] | None
    execution: Literal["answer", "python"] = "answer"


def _structured(legacy: QuestionType | None = None) -> QuestionType:
    def validate(q: Any) -> None:
        if isinstance(q.structure, dict) and "version" in q.structure:
            validate_cases(q.kind, q.structure, q.answer, draft=q.status != "ready")
        else:
            if not legacy:
                raise ValueError("输入构造题需要版本 2 的题面")
            legacy.validate_definition(q)

    def complete(q: Any, answer: Any, code: str | None) -> bool:
        if is_v2(q.structure):
            # The detailed receipt is checked once with the private key at submission.
            return code is None and is_v2(answer)
        return legacy is not None and legacy.complete(q, answer, code)

    return QuestionType(validate, complete, legacy.grade if legacy else None)


QUESTION_TYPES: dict[QuestionKind, QuestionType] = {
    "single_choice": QuestionType(_choice_definition,
        lambda q, a, c: a is not None and (not q.options or a in q.options), _equal),
    "multiple_choice": QuestionType(_multiple_definition,
        lambda q, a, c: _multiple_selection(a, q.options), _multiple_grade),
    "boolean": QuestionType(_boolean_definition,
        lambda q, a, c: type(a) is bool, lambda a, e: type(a) is bool and type(e) is bool and a is e),
    "fill": QuestionType(_fill_definition,
        lambda q, a, c: isinstance(a, str) and bool(a.strip()), _fill_grade),
    "code_input": _structured(),
    "code_order": _structured(QuestionType(validate_order, order_complete, grade_order)),
    "code_compare": _structured(QuestionType(validate_comparison, comparison_complete, grade_comparison)),
    "python": QuestionType(_python_definition,
        lambda q, a, c: isinstance(c, str) and bool(c.strip()), None, "python"),
}


def question_type(kind: str) -> QuestionType:
    if kind not in QUESTION_TYPES:
        raise ValueError(f"不支持的题型：{kind}")
    return QUESTION_TYPES[kind]


def grade_answer(answer: Any, expected: Any, kind: str) -> bool:
    policy = question_type(kind)
    if policy.grade is None:
        raise ValueError("此题型须通过代码评测服务判定")
    key = answer_value(expected)
    return policy.grade(answer, boolean_key(key) if kind == "boolean" else key)
