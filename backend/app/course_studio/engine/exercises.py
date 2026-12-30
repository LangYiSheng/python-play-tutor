"""Pure in-memory exercise generation, single-blank enforcement, and Xuexitong export."""

from __future__ import annotations

import ast
import concurrent.futures as futures
import json
import math
import re
import time
import uuid
from collections.abc import Callable, Iterator, Sequence
from typing import Any, NamedTuple

from ...case_verification import CaseVerificationUnavailable
from ...de_ai import strip_ai_crutches
from ...question_types import STRUCTURED_KINDS
from ...question_similarity import (
    CROSS_KIND_DUP_RATIO as CROSS_KIND_DUP_RATIO,
    SAME_KIND_DUP_RATIO as SAME_KIND_DUP_RATIO,
    QuestionFingerprint as QuestionFingerprint,
    canonical_type as canonical_type,
    format_avoid_entry as _format_avoid_entry,
    is_near_duplicate_question as is_near_duplicate_question,
    is_near_duplicate_stem as is_near_duplicate_stem,
    is_pseudo_choice_fill as is_pseudo_choice_fill,
    question_fingerprint as question_fingerprint,
    stem_key as stem_key,
)
from . import knowledge as knowledge_mod
from . import llm as llm_mod
from . import pacing
from . import prompts
from .structured_exercises import check_candidate, normalize_structure
from .ooxml import build_docx_zip, build_xlsx, xml_escape
from .text_utils import extract_json_payload, format_page_ranges, squeeze_text

CORE_TYPES = ("single", "multiple", "true_false", "fill_blank")
TYPE_ORDER = (*CORE_TYPES, "short_answer")  # Paper sections and exports.
OBJECTIVE_TYPES = (*CORE_TYPES, *STRUCTURED_KINDS)
TYPE_LABELS: dict[str, str] = {
    "single": "单选题",
    "multiple": "多选题",
    "true_false": "判断题",
    "fill_blank": "填空题",
    "code_order": "代码排序题",
    "code_compare": "代码辨析题",
    "code_input": "输入构造题",
    "short_answer": "简答题",
}

_BLANK_MARKER_RE = re.compile(r"_{2,}|(?<![A-Za-z0-9_])[（(]\s*[)）]|【\s*】")
MAX_PER_TYPE = 30
MAX_PER_POINT_TYPE = 20
INPUT_QUOTA_CONTEXT_CHARS = 3000
QUOTA_BATCH_MAX_POINTS = 6
QUOTA_BATCH_MAX_QUESTIONS = 18
QUOTA_MAX_WORKERS = 4
MAX_KIND_ATTEMPTS = 4
MAX_QUOTA_ATTEMPTS = 4
MAX_CONTEXT_CHARS = 24000
MAX_LINKED_POINTS = 3
AVOID_PROMPT_LIMIT = 60

_PAGE_WORDS = re.compile(
    r"第\s*[0-9一二三四五六七八九十百]+\s*页|(?:讲义|课件|幻灯片)\s*[0-9一二三四五六七八九十百]+|本页|上一页|下一页|该页"
)
_VISUAL_REF_RE = re.compile(
    r"如图所示|如下图所示|如上图所示|见下图|见上图|见图|下图|上图|图中所示|根据图示|看图|此图|该图"
    r"|如表所示|[见上下]表(?!达)|以下表格|上述表格|右侧图|左侧图"
)
_SNIPPET_REF_RE = re.compile(
    r"(?:执行|运行|阅读|分析|观察|根据|按照|给定|已知|对于)\s*(?:如下|以下|下面|上述|上面|这段|该段|某段)?(?:的)?(?:Python\s*)?(?:代码|程序|语句|指令序列|指令|代码段|代码片段|函数代码|算法步骤|伪代码)"
    r"|(?:如下|以下|下面|上述|上面)(?:的)?(?:Python\s*)?(?:代码段|代码片段|指令序列|程序片段|伪代码)"
)
_CONCRETE_SNIPPET_RE = re.compile(
    r"`[^`]{2,}`"
    r"|==|!=|<=|>=|\+=|-=|\*=|/=|->|→"
    r"|[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S"
    r"|[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)"
    r"|\[[^\]\n]{1,}\]"
    r"|\{[^\}\n]{1,}\}"
    r"|\b(?:def|for|while|if|elif|else|return|import|class|try|except|lambda|print|input|range|len|MOV|ADD|SUB|LOAD|STORE|PUSH|POP|JMP|CMP)\b"
    r"|①.*②"
)
_TRIVIAL_EXPLANATION_RE = re.compile(r"^(?:选?\s*[A-Da-d]+|正确|错误|对|错|略|无|如题(?:所述)?)[。.!！]?$")
_MONOLOGUE_EXPLANATION_RE = re.compile(
    r"我(?:选择|改|设置|仔细看|决定|重新|可以自由|来重新|将(?:题目|选项|答案))"
    r"|让我(?:重新|仔细|再)"
    r"|等等[，,：:。？?!！]"
    r"|重新计算|重新设计|算了[，,。！!]"
    r"|题目(?:有误|设计有误|无效)|需要(?:修正|修改)|说明题目"
    r"|选项中(?:没有|未提供)|选项未提供"
    r"|为了(?:有错误题|符合已写|符合选项|生成有效)"
    r"|改题目为|修改选项|保留原题|所以最终题目"
    r"|设置\s*answer|答案应为|实际上[，,]?正确答案应为"
    r"|改为\s*[a-dA-D](?:[^a-zA-Z0-9_]|$)"
    r"|答案\s*[a-dA-D]\s*[。，,；;]?\s*解析[：:]"
    r"|(?:但|而)材料(?:写|中|给)|材料中(?:例子|写)"
    r"|为什么[？?]\s*因为|但实际输出是[^。！？?\n]{0,20}[？?]"
)
_EXPLANATION_MD_BOLD_RE = re.compile(r"(?<![A-Za-z0-9_])\*\*(?!\s)([^*\n]{1,60}?)(?<!\s)\*\*(?![A-Za-z0-9_])")
_EXPLANATION_MD_HEADING_RE = re.compile(r"(?m)^[ \t]*#{1,4}[ \t]+")
_EXPLANATION_MD_FENCE_RE = re.compile(r"(?m)^[ \t]*`{3,}[A-Za-z0-9_-]*[ \t]*\n?")
_EXPLANATION_INLINE_CODE_RE = re.compile(r"`([^`\n]{1,80})`")
_CONCLUDE_TRUE_RE = re.compile(
    r"(?:因此|所以|故|综上)\s*(?:该说法|原说法|原题|本题|说法|表述|判断|结论|输出[^\s，。]{0,12})?(?<!不)(?<!非)(?<!未)正确$"
)
_CONCLUDE_FALSE_RE = re.compile(
    r"(?:因此|所以|故|综上)\s*(?:该说法|原说法|原题|本题|说法|表述|判断|结论|题目)?(?:是|为)?(?<!无)(?<!不)(?<!没有)(?<!非)错误$"
)
_BOOLEAN_VERDICT = re.compile(
    r"(?:^|[，,；;。！？!\n]|因此|所以|故|可见)\s*"
    r"(?:(?:该|此|原|题中|题干中?|上述)(?:说法|表述|判断|论断|断言|命题|结论)|本题(?:答案)?|答案)"
    r"\s*(?:是|为)?\s*(正确|错误|不正确|不成立|成立|对|错|真|假)(?:的)?(?=[，,；;。！？!\n]|$)"
)
_CONCLUDE_CHOICE_RE = re.compile(
    r"(?:(?:因此|所以|故|综上)[^。！？!\n]{0,14}?(?:应?选|正确(?:选项|答案)?(?:为|是)|答案(?:为|是))"
    r"|(?:正确(?:选项|答案)|本题答案|答案)(?:为|是|应?选))"
    r"\s*(?<![A-Za-z0-9_])([A-Da-d](?:(?:\s*[、,，和与及/]\s*|\s*)[A-Da-d])*)(?![A-Za-z0-9_])"
    r"|(?:因此|所以|故|综上)\s*(?:选项\s*)?(?<![A-Za-z0-9_])([A-Da-d](?:(?:\s*[、,，和与及/]\s*|\s*)[A-Da-d])*)(?![A-Za-z0-9_])\s*(?:正确|符合|成立|满足)"
)
_OPTION_EXPR_TARGET_RE = re.compile(
    r"(?:下列|以下|下面|如下|哪(?:些|个))[^。！？?\n]{0,16}(?:表达式|计算式|运算|函数调用)"
    r"[^。！？?\n]{0,14}?(?:的计算结果|的运算结果|的返回值|的输出结果|的运行结果|的结果|的值|返回值|结果|值)"
    r"\s*(不)?(?:等于|为|是)\s*"
    r"(`[^`\n]{1,40}`|'[^'\n]{0,40}'|\"[^\"\n]{0,40}\"|\[[^\]\n]{0,40}\]|\([^)\n]{0,40}\)|\{[^}\n]{0,40}\}|[^\s，,。？?\n（(]+?)"
    r"(?=(?:的有|的是|有|是|的|[\s，,。？?\n（(]|$))"
)
_TYPE_QUESTION_RE = re.compile(r"类型|整型|浮点型|字符串类型|布尔型|数据类型")
_FORBIDDEN_EVAL_CALLS = frozenset(
    {
        "input", "open", "eval", "exec", "compile", "__import__", "breakpoint",
        "help", "dir", "globals", "locals", "vars", "getattr", "setattr", "delattr",
        "id", "hash", "memoryview",
    }
)
_ERROR_QUESTION_RE = re.compile(r"报错|异常|错误类型|语法错误|无法运行|出错|抛出|Error|Exception")
_EXPR_RESULT_RE = re.compile(r"表达式[ \t]*([^。\n？?]{0,180}?)[ \t]*的(?:计算结果|运算结果|结果|值|返回值|输出)")
_PRINT_MENTION_RE = re.compile(r"(?<![a-zA-Z0-9_])print[ \t]*[(（]")
_PRINT_QUERY_RE = re.compile(
    r"(?:(?:请)?(?:执行|运行)(?:(?:以下|下列|下方|下面|上述|以上|如下|这段)(?:的)?(?:Python\s*)?"
    r"(?:代码|程序|语句))?(?:之)?后[，,：:]?\s*)?"
    r"(?:请问\s*)?(?:(?:表达式|语句)\s*)?(?P<tick>`?)(?P<call>print[ \t]*\([^\n]{1,500}\))(?P=tick)"
    r"\s*(?:的)?输出(?:的?(?:结果|内容))?\s*(?:是|为|等于)?\s*(?:什么|多少|哪一项|[（(]\s*[）)]|_{3,})?\s*[。？?：:]?"
)
_OUTPUT_QUESTION_RE = re.compile(
    r"输出的?结果|运行结果|执行结果|打印结果|显示结果|输出(?:为|是)|的值(?:为|是|等于)|计算结果(?:为|是|等于)"
    rf"|{_EXPR_RESULT_RE.pattern}"
)
_INTEGER_OUTPUT_RE = re.compile(
    r"(?:程序|代码)的?输出(?:的?结果)?\s*[是为：:]?\s*_{2,}\s*[。.]?\s*请?[只仅]填写一个整数"
)
INTEGER_OUTPUT_ISSUE = "题干只允许填一个整数，但程序输出并非单个整数。请用一次 print 输出一个整数，去掉多余参数、文字和单位。"
_TRUE_FALSE_CLAIM_RE = re.compile(
    r"(?:输出结果|运行结果|打印结果|显示结果|的值|的结果)\s*(?<!不)(?:是|为|等于)\s*([^\s，,。？?\n]+(?:\s+[^\s，,。？?\n]+){0,3}?)\s*[。？?]?$"
)
_INLINE_ASSIGN_RE = re.compile(
    r"(?:已知|设|若|当)?(?:整数|浮点数|字符串|列表|变量|元组|字典|集合)?\s*([A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:'[^']*'|\"[^\"]*\"|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|-?\d+(?:\.\d+)?|True|False|None))"
)
_PROSE_OPTION_RE = re.compile(r"[\u4e00-\u9fff]{5,}")
_TEMPLATE_LITERAL_RE = re.compile(
    r"`[^`]*`|'[^']*'|\"[^\"]*\"|<[^>]+>|\b-?\d+(?:\.\d+)?\b|[A-Za-z_][A-Za-z0-9_]*\([^)]*\)"
)
_GENERIC_TITLE_RE = re.compile(
    r"^(?:在\s*Python\s*中[，,]?\s*)?(?:执行|运行|阅读|分析)(?:以下|下面|如下)(?:的)?(?:Python\s*)?(?:代码|程序|语句)"
)
DIFFICULTY_PROFILES: dict[str, str] = {
    "balanced": (
        "难度定位：均衡进阶。以中等难度为主（约 20% 易、55% 中、25% 难）；避免只出照抄定义原文的送分题，"
        "同时避免扎堆出同一种‘执行以下代码后输出是…’的模板题，应在概念辨析、报错诊断、写法对比、场景应用、边界条件与代码追踪间均匀分布。"
    ),
    "foundational": (
        "难度定位：基础巩固。以易/中为主（约 50% 易、40% 中、10% 难），在核心概念、语法规则、场景用法、常见报错与简单短代码间均衡命题，确保题意清晰多样。"
    ),
    "challenging": (
        "难度定位：综合拔高。以中/难为主（约 10% 易、45% 中、45% 难），在边界陷阱、可变对象/作用域辨析、异常原因定位、等价写法对比与多步代码追踪间多样化命题。"
    ),
}
_EXPLANATION_META_RE = re.compile(
    r"(?:根据|按照|依据|结合|如|由)?"
    r"(?:【?\s*(?:讲义|课件|幻灯片|教材)\s*第?\s*\d+\s*[页】]?\s*(?:内容)?(?:指出|提到|所述|可知|说明|显示|介绍|记载|写到|中指出|中提到)"
    r"|(?:讲义|课件|幻灯片)\s*(?:内容)?(?:指出|提到|所述|可知|说明|显示|中指出|中提到)"
    r"|(?:根据|如)(?:讲义|课件|幻灯片)(?:第?\s*\d+\s*页?)?(?:内容)?"
    r"|第\s*[0-9一二三四五六七八九十百]+\s*页(?:讲义|课件|幻灯片)?(?:内容)?(?:指出|提到|所述|可知|说明|显示))[，,：:\s]*"
)
_JUDGE_OPTIONS = {"a": "正确", "b": "错误"}
_TRUE_WORDS = {"正确", "对", "true", "t", "√", "是"}
_FALSE_WORDS = {"错误", "错", "false", "f", "×", "否"}

EXPORT_COLUMNS = ("题型", "题干", "选项A", "选项B", "选项C", "选项D", "正确答案", "答案解析", "知识点", "页码")
_EXPORT_WIDTHS = (10, 60, 24, 24, 24, 24, 10, 50, 24, 10)
XUEXITONG_COLUMNS = (
    "目录", "题目类型", "自定义题型", "大题题干", "小题题型", "小题题干",
    "正确答案", "答案解析", "难易度", "知识点", "标签", "选项数",
    "选项A", "选项B", "选项C", "选项D", "选项E", "选项F", "选项G", "选项H",
)
XUEXITONG_WIDTHS = (24, 10, 12, 56, 10, 14, 12, 48, 8, 24, 16, 8, 22, 22, 22, 22, 16, 16, 16, 16)
_DIFFICULTY_MAP = {"易": "易", "容易": "易", "简单": "易", "中": "中", "中等": "中", "一般": "中", "难": "难", "困难": "难", "较难": "难"}


def _is_duplicate_in_pool(
    candidate: str | QuestionFingerprint,
    kind: str,
    pool: Sequence[tuple[str, str] | QuestionFingerprint],
) -> bool:
    cand_fp = candidate if isinstance(candidate, QuestionFingerprint) else question_fingerprint(candidate, kind)
    for existing in pool:
        ex_fp = existing if isinstance(existing, QuestionFingerprint) else question_fingerprint(existing[0], existing[1])
        if is_near_duplicate_question(cand_fp, ex_fp):
            return True
    return False


def _select_avoid_stems(
    entries: Sequence[dict[str, Any]],
    *,
    kind: str,
    batch_points: Sequence[str] = (),
    limit: int = AVOID_PROMPT_LIMIT,
) -> list[str]:
    """Prioritize current-batch KPs, same kind, and newest stems for the prompt avoid list."""
    canon = canonical_type(kind)
    target_keys = {stem_key(p) for p in batch_points if stem_key(p)}
    buckets: tuple[list[tuple[str, str]], list[tuple[str, str]], list[tuple[str, str]], list[tuple[str, str]]] = ([], [], [], [])
    for entry in reversed(entries):
        stem = str(entry.get("stem") or "").strip()
        if not stem:
            continue
        formatted = _format_avoid_entry(entry)
        e_kind = canonical_type(str(entry.get("kind") or ""))
        e_points = {stem_key(str(p)) for p in (entry.get("points") or []) if stem_key(str(p))}
        hit_kp = bool(target_keys and (e_points & target_keys))
        hit_kind = bool(canon and e_kind == canon)
        if hit_kp and hit_kind:
            buckets[0].append((stem, formatted))
        elif hit_kp:
            buckets[1].append((stem, formatted))
        elif hit_kind:
            buckets[2].append((stem, formatted))
        else:
            buckets[3].append((stem, formatted))
    out: list[str] = []
    seen_keys: set[str] = set()
    for bucket in buckets:
        for stem, formatted in bucket:
            k = stem_key(stem)
            if not k or k in seen_keys:
                continue
            seen_keys.add(k)
            out.append(formatted)
            if len(out) >= limit:
                return out
    return out


def clean_explanation(text: Any) -> str:
    """Remove internal slide/page references and stray Markdown syntax from student-facing explanations."""
    raw = str(text or "").replace("\r\n", "\n").strip()
    if not raw:
        return ""
    cleaned = _EXPLANATION_META_RE.sub("", raw)
    cleaned = _EXPLANATION_MD_FENCE_RE.sub("", cleaned)
    cleaned = _EXPLANATION_MD_HEADING_RE.sub("", cleaned)
    cleaned = _EXPLANATION_MD_BOLD_RE.sub(r"\1", cleaned)
    cleaned = _EXPLANATION_INLINE_CODE_RE.sub(r"\1", cleaned)
    cleaned = strip_ai_crutches(cleaned)
    cleaned = re.sub(r"^[，,。；;：:\s]+", "", cleaned)
    cleaned = re.sub(r"([，,；;。！？!?])[，,；;：:]+", r"\1", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _stem_has_concrete_snippet(stem: str) -> bool:
    """Return True if a stem that references code/instructions actually embeds them."""
    if _CONCRETE_SNIPPET_RE.search(stem):
        return True
    lines = [line.strip() for line in stem.splitlines() if line.strip()]
    if len(lines) >= 2:
        return True
    if re.search(r"(?:1|①)\s*[.、:：)].*(?:2|②)\s*[.、:：)]", stem):
        return True
    return False


def check_stem_self_contained(stem: str) -> str | None:
    """Detect stems that depend on missing diagrams, tables, code, or instruction sequences."""
    text = (stem or "").strip()
    if not text:
        return "题干为空"
    if _VISUAL_REF_RE.search(text):
        return "题干引用了未附带的图表"
    if _SNIPPET_REF_RE.search(text) and not _stem_has_concrete_snippet(text):
        return "题干引用了代码或指令序列但未给出完整内容"
    return None


def check_explanation_clean(
    explanation: str,
    *,
    canon_type: str = "",
    answer: Any = None,
) -> str | None:
    """Reject explanations that leak LLM scratchpad self-talk or contradict the marked answer."""
    text = (explanation or "").strip()
    if not text:
        return None
    if _TRIVIAL_EXPLANATION_RE.match(text):
        return "答案解析过于简略"
    if _MONOLOGUE_EXPLANATION_RE.search(text):
        return "答案解析包含模型草稿或改题自言自语"
    if len(re.findall(r"[？?]", text)) >= 3:
        return "答案解析包含过多反问自辩，不像面向学生的正式解析"
    if canon_type == "true_false" and answer in {"a", "b"}:
        main_body = re.split(r"\n+\s*(?:易错提醒|常见误区|注意(?:事项)?)[：:]", text, maxsplit=1)[0].strip() or text
        parts = [seg.strip() for seg in re.split(r"[。！？!?\n]+", main_body) if seg.strip()]
        # A later sentence can merely re-state a wrong key. Check every explicit verdict.
        verdicts = {v in {"正确", "成立", "对", "真"} for v in _BOOLEAN_VERDICT.findall(main_body)}
        for part in parts:
            if _CONCLUDE_TRUE_RE.search(part):
                verdicts.add(True)
            if _CONCLUDE_FALSE_RE.search(part):
                verdicts.add(False)
        if (answer == "b") in verdicts:
            return "判断题答案与解析结论自相矛盾"
    if canon_type in {"single", "multiple"}:
        expected_letters = set(_letters(answer))
        if expected_letters:
            main_body = re.split(r"\n+\s*(?:易错提醒|常见误区|注意(?:事项)?)[：:]", text, maxsplit=1)[0].strip() or text
            matches = list(_CONCLUDE_CHOICE_RE.finditer(main_body))
            for match in matches:
                concluded_letters = set(_letters(match.group(1) or match.group(2) or ""))
                # "因此 A 正确" may describe one option in a multiple-choice explanation.
                # A conclusive "答案为 ..." still has to name the full set.
                partial = canon_type == "multiple" and match.group(2) and concluded_letters <= expected_letters
                if concluded_letters and not partial and concluded_letters != expected_letters:
                    return "选择题答案与解析结论中的选项字母自相矛盾"
    return None


_SAFE_AST_NODES = (
    ast.Module,
    ast.Assign,
    ast.AugAssign,
    ast.Delete,
    ast.Expr,
    ast.If,
    ast.For,
    ast.While,
    ast.Break,
    ast.Continue,
    ast.Pass,
    ast.FunctionDef,
    ast.Return,
    ast.arguments,
    ast.arg,
    ast.Constant,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.Del,
    ast.BinOp,
    ast.UnaryOp,
    ast.BoolOp,
    ast.Compare,
    ast.IfExp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Pow,
    ast.BitAnd,
    ast.BitOr,
    ast.BitXor,
    ast.LShift,
    ast.RShift,
    ast.UAdd,
    ast.USub,
    ast.Not,
    ast.Invert,
    ast.And,
    ast.Or,
    ast.Eq,
    ast.NotEq,
    ast.Lt,
    ast.LtE,
    ast.Gt,
    ast.GtE,
    ast.In,
    ast.NotIn,
    ast.Is,
    ast.IsNot,
    ast.List,
    ast.Tuple,
    ast.Set,
    ast.Dict,
    ast.Subscript,
    ast.Slice,
    ast.Call,
    ast.keyword,
    ast.Attribute,
    ast.JoinedStr,
    ast.FormattedValue,
    ast.ListComp,
    ast.SetComp,
    ast.DictComp,
    ast.comprehension,
)
_SAFE_BUILTIN_NAMES = frozenset(
    {
        "print",
        "abs",
        "all",
        "any",
        "bin",
        "bool",
        "chr",
        "dict",
        "divmod",
        "enumerate",
        "float",
        "frozenset",
        "hex",
        "int",
        "len",
        "list",
        "max",
        "min",
        "oct",
        "ord",
        "pow",
        "range",
        "reversed",
        "round",
        "set",
        "sorted",
        "str",
        "sum",
        "tuple",
        "zip",
    }
)
_SAFE_STR_METHODS = frozenset(
    {
        "lower",
        "upper",
        "title",
        "capitalize",
        "swapcase",
        "strip",
        "lstrip",
        "rstrip",
        "split",
        "rsplit",
        "splitlines",
        "join",
        "replace",
        "find",
        "rfind",
        "index",
        "rindex",
        "count",
        "startswith",
        "endswith",
        "isdigit",
        "isalpha",
        "isalnum",
        "isspace",
        "islower",
        "isupper",
        "zfill",
        "center",
        "ljust",
        "rjust",
    }
)
_SAFE_LIST_METHODS = frozenset(
    {
        "append",
        "extend",
        "insert",
        "pop",
        "remove",
        "reverse",
        "sort",
        "clear",
        "copy",
        "count",
        "index",
    }
)
_SAFE_DICT_METHODS = frozenset(
    {"get", "keys", "values", "items", "pop", "update", "setdefault", "clear", "copy"}
)
_SAFE_SET_METHODS = frozenset(
    {
        "add",
        "remove",
        "discard",
        "pop",
        "clear",
        "copy",
        "union",
        "intersection",
        "difference",
        "symmetric_difference",
        "issubset",
        "issuperset",
    }
)
_SAFE_TUPLE_METHODS = frozenset({"count", "index"})
_ALL_SAFE_METHODS = (
    _SAFE_STR_METHODS | _SAFE_LIST_METHODS | _SAFE_DICT_METHODS | _SAFE_SET_METHODS | _SAFE_TUPLE_METHODS
)

_MAX_AST_NODES = 250
_MAX_EVAL_STEPS = 2000
_MAX_EVAL_DEPTH = 16
_MAX_EVAL_CONTAINER = 2048
_MAX_EVAL_OUTPUT = 1024
_MAX_EVAL_INT_BITS = 4096


class _EvalAbort(Exception):
    pass


class _EvalBreak(Exception):
    pass


class _EvalContinue(Exception):
    pass


class _EvalReturn(Exception):
    def __init__(self, value: Any) -> None:
        super().__init__()
        self.value = value


def _is_safe_pure_python(code: str) -> tuple[bool, bool]:
    """Strict AST node & symbol whitelist validation: forbid imports, dunder attrs, dangerous builtins, dynamic calls."""
    if not code or len(code) > 4000:
        return False, False
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError, RecursionError):
        return False, False
    if not tree.body:
        return False, False
    has_print = False
    nodes = list(ast.walk(tree))
    if len(nodes) > _MAX_AST_NODES:
        return False, False
    # Iterators are consumed in place. A bare iterator has no deterministic
    # displayed value and must not be mistaken for the list of its elements.
    consumed = {n.iter for n in nodes if isinstance(n, (ast.For, ast.comprehension))}
    consumers = {"list", "tuple", "dict", "sorted", "sum", "all", "any"}
    consumed.update(
        n.args[0] for n in nodes if isinstance(n, ast.Call) and len(n.args) == 1
        and isinstance(n.func, ast.Name) and n.func.id in consumers
    )
    for node in nodes:
        if not isinstance(node, _SAFE_AST_NODES):
            return False, False
        if isinstance(node, ast.Name) and (node.id.startswith("__") or node.id in _FORBIDDEN_EVAL_CALLS):
            return False, False
        if isinstance(node, ast.Attribute) and (node.attr.startswith("_") or node.attr not in _ALL_SAFE_METHODS):
            return False, False
        if isinstance(node, ast.FunctionDef) and (
            node.decorator_list or node.name.startswith("_") or node.name in consumers or node.name == "print"
        ):
            return False, False
        if isinstance(node, ast.Call):
            fn = node.func
            if isinstance(fn, ast.Name):
                if fn.id in _FORBIDDEN_EVAL_CALLS or fn.id.startswith("__"):
                    return False, False
                if fn.id in {"enumerate", "reversed", "zip"} and node not in consumed:
                    return False, False
                if fn.id == "print":
                    has_print = True
            elif isinstance(fn, ast.Attribute):
                if fn.attr.startswith("_") or fn.attr not in _ALL_SAFE_METHODS:
                    return False, False
            else:
                return False, False
    return True, has_print


def _with_requested_print(lead: str, code: str) -> str | None:
    """Bind a print named in the question to a setup block, or match its single final print."""
    if not _PRINT_MENTION_RE.search(lead):
        return code
    query = _PRINT_QUERY_RE.fullmatch(lead.strip())
    if not query or len(_PRINT_MENTION_RE.findall(lead)) != 1 or not _is_safe_pure_python(code)[0]:
        return None
    # Parse the two parts separately. No other statement or expression may
    # enter through the question text. The caller still checks the entire
    # assembled snippet against the bounded interpreter's allowlist and budget.
    try:
        target = ast.parse(query["call"], mode="eval").body
        body = ast.parse(code)
    except (ValueError, SyntaxError, RecursionError):
        return None
    if (not isinstance(target, ast.Call) or not isinstance(target.func, ast.Name) or target.func.id != "print"
            or not 1 <= len(target.args) <= 8 or target.keywords or not body.body):
        return None
    calls = [n for n in ast.walk(body) if isinstance(n, ast.Call)
             and isinstance(n.func, ast.Name) and n.func.id == "print"]
    if not calls:
        if not all(isinstance(stmt, ast.Assign) for stmt in body.body):
            return None
        return code + "\n" + query["call"]
    last = body.body[-1]
    if (len(calls) == 1 and isinstance(last, ast.Expr) and last.value is calls[0]
            and ast.dump(calls[0]) == ast.dump(target)):
        return code  # Do not repeat a mutating expression such as print(xs.pop()).
    return None


def _extract_verifiable_python(stem: str) -> str | None:
    """Extract a self-contained pure Python snippet or expression evaluation script from a stem."""
    if not stem or len(stem) > 5000 or _ERROR_QUESTION_RE.search(stem) or "random" in stem.lower():
        return None
    if not _OUTPUT_QUESTION_RE.search(stem):
        return None

    # A named variable or expression can differ from the value printed by a
    # program. Defer those to the authoring verifier, which can inspect both.
    if "\n" in stem and re.search(r"(?:[A-Za-z_]\w*`?\s*的(?:最终)?值|表达式\s*[^的\s])", stem):
        return None

    # 1. Explicit fenced python block
    fenced = re.search(r"```(?:python|py)?\s*\n(.*?)```", stem, re.S | re.I)
    if fenced:
        lead = stem[:fenced.start()] + stem[fenced.end():]
        candidate = _with_requested_print(lead, fenced.group(1).strip("\r\n"))
        if not candidate:
            return None
        safe, has_print = _is_safe_pure_python(candidate)
        if safe and has_print and stem.count("```") == 2:
            return candidate
        return None

    # 2. Evaluate a complete block, never a convenient prefix/suffix of an unsupported program.
    lines = [line.rstrip() for line in stem.splitlines()]
    if len(lines) >= 2:
        if _OUTPUT_QUESTION_RE.search(lines[0]):
            lead = lines.pop(0)
        elif _OUTPUT_QUESTION_RE.search(lines[-1]):
            lead = lines.pop()
        else:
            return None
        script = _with_requested_print(lead, "\n".join(lines).strip("\n"))
        if not script:
            return None
        safe, has_print = _is_safe_pure_python(script)
        if safe and has_print:
            return script
        return None

    # 3. Single-line expression evaluation like "已知整数 x = 2025，表达式 x // 100 % 10 的值为 0。"
    expr_m = _EXPR_RESULT_RE.search(stem)
    if expr_m:
        expr = expr_m.group(1).strip(" `")
        if expr:
            try:
                ast.parse(expr, mode="eval")
            except (SyntaxError, ValueError, RecursionError):
                return None
            prefix = stem[: expr_m.start()]
            assigns = [m.group(1).strip() for m in _INLINE_ASSIGN_RE.finditer(prefix)]
            script = "\n".join([*assigns, f"print(({expr}))"])
            safe, has_print = _is_safe_pure_python(script)
            if safe and has_print:
                return script
    return None


class _SafeAstEvaluator:
    """In-memory restricted Python evaluator: no subprocesses, no OS access, strict step/memory/depth bounds."""

    def __init__(self) -> None:
        self.steps = 0
        self.depth = 0
        self.output: list[str] = []
        self.output_len = 0
        self.functions: dict[str, ast.FunctionDef] = {}

    def _tick(self) -> None:
        self.steps += 1
        if self.steps > _MAX_EVAL_STEPS:
            raise _EvalAbort("steps")

    def _check_val(self, val: Any) -> Any:
        if isinstance(val, int) and not isinstance(val, bool):
            if val.bit_length() > _MAX_EVAL_INT_BITS:
                raise _EvalAbort("int_overflow")
        elif isinstance(val, (str, bytes)):
            if len(val) > _MAX_EVAL_CONTAINER:
                raise _EvalAbort("str_too_long")
        elif isinstance(val, (list, tuple, set, frozenset, dict)):
            # Count repeated references too. A tiny outer list can represent a
            # huge nested value when later rendered, hashed or compared.
            self._container_cost(val, 0, _MAX_EVAL_CONTAINER * 4)
        return val

    def _container_cost(self, val: Any, depth: int, remaining: int) -> int:
        if depth > _MAX_EVAL_DEPTH or remaining <= 0:
            raise _EvalAbort("container_budget")
        remaining -= 1
        if isinstance(val, (list, tuple, set, frozenset, dict)):
            if len(val) > _MAX_EVAL_CONTAINER:
                raise _EvalAbort("container_too_large")
            for child in val:
                remaining = self._container_cost(child, depth + 1, remaining)
            if isinstance(val, dict):
                for child in val.values():
                    remaining = self._container_cost(child, depth + 1, remaining)
        elif isinstance(val, str):
            remaining -= len(val)
        if remaining < 0:
            raise _EvalAbort("container_budget")
        return remaining

    def _safe_range(self, *args: Any) -> range:
        if not 1 <= len(args) <= 3 or not all(isinstance(a, int) and not isinstance(a, bool) for a in args):
            raise _EvalAbort("bad_range")
        r = range(*args)
        if len(r) > _MAX_EVAL_CONTAINER:
            raise _EvalAbort("range_too_large")
        return r

    def _safe_pow(self, a: Any, b: Any, mod: Any = None) -> Any:
        if isinstance(b, (int, float)) and abs(b) > 512:
            raise _EvalAbort("pow_exp")
        if isinstance(a, int) and isinstance(b, int) and b >= 0 and mod is None:
            if a.bit_length() * b > _MAX_EVAL_INT_BITS:
                raise _EvalAbort("pow_bits")
        res = pow(a, b) if mod is None else pow(a, b, mod)
        return self._check_val(res)

    def _safe_print(self, *args: Any, sep: str = " ", end: str = "\n") -> None:
        if not isinstance(sep, str) or not isinstance(end, str):
            raise _EvalAbort("bad_print")
        if any(isinstance(x, (set, frozenset)) and len(x) > 1 for x in args):
            raise _EvalAbort("unordered_output")
        piece = sep.join(str(a) for a in args) + end
        self.output_len += len(piece)
        if self.output_len > _MAX_EVAL_OUTPUT:
            raise _EvalAbort("output_limit")
        self.output.append(piece)

    def _call_builtin(self, name: str, args: list[Any], kwargs: dict[str, Any]) -> Any:
        if name == "print":
            if set(kwargs) - {"sep", "end"}:
                raise _EvalAbort("print_kw")
            self._safe_print(*args, **kwargs)
            return None
        if name == "range":
            if kwargs:
                raise _EvalAbort("range_kw")
            return self._safe_range(*args)
        if name == "pow":
            if kwargs:
                raise _EvalAbort("pow_kw")
            return self._safe_pow(*args)
        if name == "sorted":
            if set(kwargs) - {"reverse"}:
                raise _EvalAbort("sorted_kw")
            if len(args) != 1:
                raise _EvalAbort("sorted_args")
            return self._check_val(sorted(args[0], reverse=kwargs.get("reverse", False)))
        if kwargs:
            raise _EvalAbort("builtin_kw")
        if name in {"list", "tuple", "str", "zip", "enumerate"} and any(
            isinstance(arg, (set, frozenset)) and len(arg) > 1 for arg in args
        ):
            raise _EvalAbort("unordered_sequence")
        builtin_map: dict[str, Any] = {
            "abs": abs,
            "all": all,
            "any": any,
            "bin": bin,
            "bool": bool,
            "chr": chr,
            "dict": dict,
            "divmod": divmod,
            "enumerate": enumerate,
            "float": float,
            "frozenset": frozenset,
            "hex": hex,
            "int": int,
            "len": len,
            "list": list,
            "max": max,
            "min": min,
            "oct": oct,
            "ord": ord,
            "reversed": reversed,
            "round": round,
            "set": set,
            "str": str,
            "sum": sum,
            "tuple": tuple,
            "zip": zip,
        }
        fn = builtin_map.get(name)
        if fn is None:
            raise _EvalAbort(f"disallowed_builtin:{name}")
        return self._check_val(fn(*args))

    def _call_method(self, receiver: Any, method: str, args: list[Any], kwargs: dict[str, Any]) -> Any:
        if isinstance(receiver, str) and method in _SAFE_STR_METHODS:
            if kwargs:
                raise _EvalAbort("str_kw")
            if method in {"zfill", "center", "ljust", "rjust"} and args and args[0] > _MAX_EVAL_CONTAINER:
                raise _EvalAbort("str_width")
            if method == "join" and len(args) == 1:
                if isinstance(args[0], (set, frozenset)) and len(args[0]) > 1:
                    raise _EvalAbort("unordered_sequence")
                items = list(args[0])
                if len(items) > _MAX_EVAL_CONTAINER:
                    raise _EvalAbort("join_limit")
                args = [items]
            return self._check_val(getattr(str, method)(receiver, *args))
        if isinstance(receiver, list) and method in _SAFE_LIST_METHODS:
            if method == "sort":
                if set(kwargs) - {"reverse"} or args:
                    raise _EvalAbort("sort_kw")
                receiver.sort(reverse=kwargs.get("reverse", False))
                return None
            if kwargs:
                raise _EvalAbort("list_kw")
            res = getattr(list, method)(receiver, *args)
            self._check_val(receiver)
            return self._check_val(res)
        if isinstance(receiver, dict) and method in _SAFE_DICT_METHODS:
            if kwargs:
                raise _EvalAbort("dict_kw")
            res = getattr(dict, method)(receiver, *args)
            self._check_val(receiver)
            return self._check_val(res)
        if isinstance(receiver, set) and method in _SAFE_SET_METHODS:
            if kwargs:
                raise _EvalAbort("set_kw")
            res = getattr(set, method)(receiver, *args)
            self._check_val(receiver)
            return self._check_val(res)
        if isinstance(receiver, tuple) and method in _SAFE_TUPLE_METHODS:
            if kwargs:
                raise _EvalAbort("tuple_kw")
            return self._check_val(getattr(tuple, method)(receiver, *args))
        raise _EvalAbort(f"disallowed_method:{type(receiver).__name__}.{method}")

    def _assign_target(self, target: ast.AST, value: Any, env: dict[str, Any]) -> None:
        if isinstance(target, ast.Name):
            if target.id.startswith("__") or target.id in _FORBIDDEN_EVAL_CALLS:
                raise _EvalAbort("bad_target")
            env[target.id] = self._check_val(value)
            return
        if isinstance(target, (ast.Tuple, ast.List)):
            seq = list(value)
            if len(seq) != len(target.elts):
                raise _EvalAbort("unpack_mismatch")
            for sub_t, sub_v in zip(target.elts, seq, strict=True):
                self._assign_target(sub_t, sub_v, env)
            return
        if isinstance(target, ast.Subscript):
            container = self.eval_expr(target.value, env)
            key = self.eval_slice(target.slice, env)
            if isinstance(container, (list, dict)):
                container[key] = self._check_val(value)
                self._check_val(container)
                return
        raise _EvalAbort("unsupported_target")

    def _apply_binop(self, op: ast.operator, left: Any, right: Any) -> Any:
        if isinstance(op, ast.Add):
            if isinstance(left, (str, list, tuple)) and isinstance(right, (str, list, tuple)):
                if len(left) + len(right) > _MAX_EVAL_CONTAINER:
                    raise _EvalAbort("concat_limit")
            return self._check_val(left + right)
        if isinstance(op, ast.Sub):
            return self._check_val(left - right)
        if isinstance(op, ast.Mult):
            if isinstance(left, (str, list, tuple)) and isinstance(right, int):
                if len(left) * max(0, right) > _MAX_EVAL_CONTAINER:
                    raise _EvalAbort("repeat_limit")
            elif isinstance(right, (str, list, tuple)) and isinstance(left, int):
                if len(right) * max(0, left) > _MAX_EVAL_CONTAINER:
                    raise _EvalAbort("repeat_limit")
            return self._check_val(left * right)
        if isinstance(op, ast.Div):
            return self._check_val(left / right)
        if isinstance(op, ast.FloorDiv):
            return self._check_val(left // right)
        if isinstance(op, ast.Mod):
            if isinstance(left, str):
                raise _EvalAbort("str_mod_disallowed")
            return self._check_val(left % right)
        if isinstance(op, ast.Pow):
            return self._safe_pow(left, right)
        if isinstance(op, ast.BitAnd):
            return self._check_val(left & right)
        if isinstance(op, ast.BitOr):
            return self._check_val(left | right)
        if isinstance(op, ast.BitXor):
            return self._check_val(left ^ right)
        if isinstance(op, ast.LShift):
            if isinstance(right, int) and (right < 0 or right > 512):
                raise _EvalAbort("lshift_limit")
            return self._check_val(left << right)
        if isinstance(op, ast.RShift):
            return self._check_val(left >> right)
        raise _EvalAbort("unsupported_binop")

    def _augmented(self, op: ast.operator, current: Any, rhs: Any) -> Any:
        # A list may have multiple names. Rebinding a copy here gives a false
        # answer for aliasing questions, e.g. b = a; a += [1]; print(b).
        if isinstance(current, list) and isinstance(op, ast.Add):
            # list += iterable accepts e.g. tuples, unlike list + tuple.
            current.extend(rhs)
            return self._check_val(current)
        result = self._apply_binop(op, current, rhs)
        if isinstance(current, list) and isinstance(result, list):
            current[:] = result
            return self._check_val(current)
        if isinstance(current, (set, dict)):
            raise _EvalAbort("unsupported_mutation")
        return result

    def eval_slice(self, node: ast.AST, env: dict[str, Any]) -> Any:
        if isinstance(node, ast.Slice):
            lower = None if node.lower is None else self.eval_expr(node.lower, env)
            upper = None if node.upper is None else self.eval_expr(node.upper, env)
            step = None if node.step is None else self.eval_expr(node.step, env)
            return slice(lower, upper, step)
        return self.eval_expr(node, env)

    def _iter_comp(self, gens: list[ast.comprehension], idx: int, env: dict[str, Any]) -> Iterator[dict[str, Any]]:
        if idx >= len(gens):
            yield env
            return
        gen = gens[idx]
        if gen.is_async:
            raise _EvalAbort("async_comp")
        iterable = self.eval_expr(gen.iter, env)
        count = 0
        for item in iterable:
            self._tick()
            count += 1
            if count > _MAX_EVAL_CONTAINER:
                raise _EvalAbort("comp_limit")
            child = dict(env)
            self._assign_target(gen.target, item, child)
            if all(bool(self.eval_expr(cond, child)) for cond in gen.ifs):
                yield from self._iter_comp(gens, idx + 1, child)

    def eval_expr(self, node: ast.AST, env: dict[str, Any]) -> Any:
        self._tick()
        if isinstance(node, ast.Constant):
            if isinstance(node.value, (int, float, str, bool, type(None))):
                return self._check_val(node.value)
            raise _EvalAbort("const_type")
        if isinstance(node, ast.Name):
            if node.id in env:
                return self._check_val(env[node.id])
            raise _EvalAbort(f"undef:{node.id}")
        if isinstance(node, ast.List):
            return self._check_val([self.eval_expr(e, env) for e in node.elts])
        if isinstance(node, ast.Tuple):
            return self._check_val(tuple(self.eval_expr(e, env) for e in node.elts))
        if isinstance(node, ast.Set):
            return self._check_val({self.eval_expr(e, env) for e in node.elts})
        if isinstance(node, ast.Dict):
            dict_out: dict[Any, Any] = {}
            for k, v in zip(node.keys, node.values, strict=True):
                if k is None:
                    raise _EvalAbort("dict_unpack")
                dict_out[self.eval_expr(k, env)] = self.eval_expr(v, env)
            return self._check_val(dict_out)
        if isinstance(node, ast.UnaryOp):
            operand = self.eval_expr(node.operand, env)
            if isinstance(node.op, ast.UAdd):
                return self._check_val(+operand)
            if isinstance(node.op, ast.USub):
                return self._check_val(-operand)
            if isinstance(node.op, ast.Not):
                return not operand
            if isinstance(node.op, ast.Invert):
                return self._check_val(~operand)
            raise _EvalAbort("unary")
        if isinstance(node, ast.BinOp):
            left = self.eval_expr(node.left, env)
            right = self.eval_expr(node.right, env)
            return self._apply_binop(node.op, left, right)
        if isinstance(node, ast.BoolOp):
            if isinstance(node.op, ast.And):
                val: Any = True
                for v in node.values:
                    val = self.eval_expr(v, env)
                    if not val:
                        return val
                return val
            if isinstance(node.op, ast.Or):
                val = False
                for v in node.values:
                    val = self.eval_expr(v, env)
                    if val:
                        return val
                return val
            raise _EvalAbort("boolop")
        if isinstance(node, ast.Compare):
            left = self.eval_expr(node.left, env)
            for op, comp in zip(node.ops, node.comparators, strict=True):
                right = self.eval_expr(comp, env)
                if isinstance(op, ast.Eq):
                    ok = left == right
                elif isinstance(op, ast.NotEq):
                    ok = left != right
                elif isinstance(op, ast.Lt):
                    ok = left < right
                elif isinstance(op, ast.LtE):
                    ok = left <= right
                elif isinstance(op, ast.Gt):
                    ok = left > right
                elif isinstance(op, ast.GtE):
                    ok = left >= right
                elif isinstance(op, ast.In):
                    ok = left in right
                elif isinstance(op, ast.NotIn):
                    ok = left not in right
                elif isinstance(op, (ast.Is, ast.IsNot)):
                    if left is not None and right is not None and type(left) is not bool and type(right) is not bool:
                        raise _EvalAbort("implementation_dependent_identity")
                    ok = (left is right) == isinstance(op, ast.Is)
                else:
                    raise _EvalAbort("cmp")
                if not ok:
                    return False
                left = right
            return True
        if isinstance(node, ast.IfExp):
            return self.eval_expr(node.body if self.eval_expr(node.test, env) else node.orelse, env)
        if isinstance(node, ast.Subscript):
            container = self.eval_expr(node.value, env)
            if not isinstance(container, (str, list, tuple, dict, range)):
                raise _EvalAbort("subscript_type")
            key = self.eval_slice(node.slice, env)
            return self._check_val(container[key])
        if isinstance(node, ast.JoinedStr):
            parts = [str(self.eval_expr(v, env)) for v in node.values]
            return self._check_val("".join(parts))
        if isinstance(node, ast.FormattedValue):
            val = self.eval_expr(node.value, env)
            if not isinstance(val, (int, float, str, bool, type(None), list, tuple, dict, set)):
                raise _EvalAbort("fmt_type")
            if node.conversion == 114:
                val = repr(val)
            elif node.conversion == 115:
                val = str(val)
            elif node.conversion == 97:
                val = ascii(val)
            if node.format_spec is not None:
                spec = str(self.eval_expr(node.format_spec, env))
                if (len(spec) > 24 or not re.fullmatch(r"[<>^=+-]?[0-9,#_.]*[bcdeEfFgGnosxX%]?", spec)
                        or any(int(n) > _MAX_EVAL_CONTAINER for n in re.findall(r"\d+", spec))):
                    raise _EvalAbort("fmt_spec")
                return self._check_val(format(val, spec))
            return self._check_val(str(val))
        if isinstance(node, ast.ListComp):
            return self._check_val([self.eval_expr(node.elt, sub) for sub in self._iter_comp(node.generators, 0, env)])
        if isinstance(node, ast.SetComp):
            return self._check_val({self.eval_expr(node.elt, sub) for sub in self._iter_comp(node.generators, 0, env)})
        if isinstance(node, ast.DictComp):
            return self._check_val(
                {
                    self.eval_expr(node.key, sub): self.eval_expr(node.value, sub)
                    for sub in self._iter_comp(node.generators, 0, env)
                }
            )
        if isinstance(node, ast.Call):
            fn = node.func
            # Look up the receiver before arguments can mutate a sequence, e.g.
            # rows.pop(0).append(rows.pop(0)).
            receiver = self.eval_expr(fn.value, env) if isinstance(fn, ast.Attribute) else None
            if isinstance(fn, ast.Name) and (
                fn.id in env or (fn.id not in self.functions and fn.id not in _SAFE_BUILTIN_NAMES)
            ):
                raise _EvalAbort("unresolved_callable")
            args = [self.eval_expr(a, env) for a in node.args]
            kwargs: dict[str, Any] = {}
            for kw in node.keywords:
                if kw.arg is None or kw.arg in kwargs:
                    raise _EvalAbort("kw_unpack")
                kwargs[kw.arg] = self.eval_expr(kw.value, env)
            if isinstance(fn, ast.Name):
                if fn.id in self.functions:
                    return self._call_user_fn(self.functions[fn.id], args, kwargs, env)
                return self._call_builtin(fn.id, args, kwargs)
            if isinstance(fn, ast.Attribute):
                return self._call_method(receiver, fn.attr, args, kwargs)
            raise _EvalAbort("dynamic_call")
        raise _EvalAbort(f"unsupported_expr:{type(node).__name__}")

    def _call_user_fn(
        self,
        fn_def: ast.FunctionDef,
        args: list[Any],
        kwargs: dict[str, Any],
        parent_env: dict[str, Any],
    ) -> Any:
        self.depth += 1
        if self.depth > _MAX_EVAL_DEPTH:
            raise _EvalAbort("recursion_depth")
        try:
            a = fn_def.args
            if a.posonlyargs or a.kwonlyargs or a.vararg or a.kwarg:
                raise _EvalAbort("complex_sig")
            if any(not isinstance(value, ast.Constant) for value in a.defaults):
                raise _EvalAbort("nonconstant_default")
            param_names = [p.arg for p in a.args]
            defaults = [self.eval_expr(d, parent_env) for d in a.defaults]
            local_env: dict[str, Any] = {}
            offset = len(param_names) - len(defaults)
            for idx, val in enumerate(defaults):
                local_env[param_names[offset + idx]] = val
            if len(args) > len(param_names):
                raise _EvalAbort("too_many_args")
            for idx, val in enumerate(args):
                local_env[param_names[idx]] = val
            for k, v in kwargs.items():
                if k not in param_names or k in param_names[:len(args)]:
                    raise _EvalAbort("bad_kwarg")
                local_env[k] = v
            if any(p not in local_env for p in param_names):
                raise _EvalAbort("missing_arg")
            try:
                self.exec_body(fn_def.body, local_env)
            except _EvalReturn as ret:
                return ret.value
            return None
        finally:
            self.depth -= 1

    def exec_stmt(self, stmt: ast.AST, env: dict[str, Any]) -> None:
        self._tick()
        if isinstance(stmt, ast.Pass):
            return
        if isinstance(stmt, ast.Expr):
            self.eval_expr(stmt.value, env)
            return
        if isinstance(stmt, ast.Assign):
            val = self.eval_expr(stmt.value, env)
            for tgt in stmt.targets:
                self._assign_target(tgt, val, env)
            return
        if isinstance(stmt, ast.Delete):
            # Only mutate plain containers produced by the bounded interpreter.
            for target in stmt.targets:
                if not isinstance(target, ast.Subscript):
                    raise _EvalAbort("unsupported_delete_target")
                container = self.eval_expr(target.value, env)
                if not isinstance(container, (list, dict)):
                    raise _EvalAbort("unsupported_delete_container")
                key = self.eval_slice(target.slice, env)
                del container[key]
            return
        if isinstance(stmt, ast.AugAssign):
            if isinstance(stmt.target, ast.Name):
                cur = self.eval_expr(ast.Name(id=stmt.target.id, ctx=ast.Load()), env)
                rhs = self.eval_expr(stmt.value, env)
                env[stmt.target.id] = self._augmented(stmt.op, cur, rhs)
                return
            if isinstance(stmt.target, ast.Subscript):
                container = self.eval_expr(stmt.target.value, env)
                key = self.eval_slice(stmt.target.slice, env)
                rhs = self.eval_expr(stmt.value, env)
                if isinstance(container, (list, dict)):
                    container[key] = self._augmented(stmt.op, container[key], rhs)
                    self._check_val(container)
                    return
            raise _EvalAbort("augassign")
        if isinstance(stmt, ast.If):
            branch = stmt.body if self.eval_expr(stmt.test, env) else stmt.orelse
            self.exec_body(branch, env)
            return
        if isinstance(stmt, ast.For):
            iterable = self.eval_expr(stmt.iter, env)
            broke = False
            for item in iterable:
                self._tick()
                self._assign_target(stmt.target, item, env)
                try:
                    self.exec_body(stmt.body, env)
                except _EvalContinue:
                    continue
                except _EvalBreak:
                    broke = True
                    break
            if not broke and stmt.orelse:
                self.exec_body(stmt.orelse, env)
            return
        if isinstance(stmt, ast.While):
            broke = False
            while self.eval_expr(stmt.test, env):
                self._tick()
                try:
                    self.exec_body(stmt.body, env)
                except _EvalContinue:
                    continue
                except _EvalBreak:
                    broke = True
                    break
            if not broke and stmt.orelse:
                self.exec_body(stmt.orelse, env)
            return
        if isinstance(stmt, ast.Break):
            raise _EvalBreak()
        if isinstance(stmt, ast.Continue):
            raise _EvalContinue()
        if isinstance(stmt, ast.FunctionDef):
            if self.depth > 0:
                raise _EvalAbort("nested_fn")
            self.functions[stmt.name] = stmt
            return
        if isinstance(stmt, ast.Return):
            val = None if stmt.value is None else self.eval_expr(stmt.value, env)
            raise _EvalReturn(val)
        raise _EvalAbort(f"unsupported_stmt:{type(stmt).__name__}")

    def exec_body(self, body: list[ast.stmt], env: dict[str, Any]) -> None:
        for stmt in body:
            self.exec_stmt(stmt, env)


def _run_pure_python(code: str) -> tuple[bool, str]:
    """Run AST-verified pure teaching Python in memory; never spawns subprocesses or accesses OS."""
    safe, has_print = _is_safe_pure_python(code)
    if not safe or not has_print:
        return False, ""
    try:
        tree = ast.parse(code)
        evaluator = _SafeAstEvaluator()
        evaluator.exec_body(tree.body, {})
    except Exception:
        return False, ""
    return True, "".join(evaluator.output).replace("\r\n", "\n").strip()


def _eval_pure_python_expr(expr: str, setup_assigns: Sequence[str] = ()) -> tuple[bool, Any]:
    """Evaluate a single pure Python expression in _SafeAstEvaluator and return its typed value."""
    cleaned = (expr or "").strip()
    if len(cleaned) >= 2 and cleaned[0] == "`" and cleaned[-1] == "`":
        cleaned = cleaned[1:-1].strip()
    if not cleaned or len(cleaned) > 4000:
        return False, None
    try:
        expr_tree = ast.parse(cleaned, mode="eval")
    except (SyntaxError, ValueError, RecursionError):
        return False, None
    script = "\n".join([*setup_assigns, cleaned])
    safe, has_print = _is_safe_pure_python(script)
    if not safe or has_print:
        return False, None
    try:
        evaluator = _SafeAstEvaluator()
        env: dict[str, Any] = {}
        if setup_assigns:
            setup_tree = ast.parse("\n".join(setup_assigns))
            evaluator.exec_body(setup_tree.body, env)
        val = evaluator.eval_expr(expr_tree.body, env)
    except Exception:
        return False, None
    return True, val


def _extract_option_expr_target(stem: str) -> tuple[Any, bool, int] | None:
    """Extract (target_value, negated, match_start) from stems like '下列表达式的值等于2的有（ ）'."""
    if not stem or _ERROR_QUESTION_RE.search(stem) or "random" in stem.lower() or _TYPE_QUESTION_RE.search(stem):
        return None
    m = _OPTION_EXPR_TARGET_RE.search(stem)
    if not m:
        return None
    negated = bool(m.group(1))
    raw_target = (m.group(2) or "").strip()
    if len(raw_target) >= 2 and raw_target[0] == "`" and raw_target[-1] == "`":
        raw_target = raw_target[1:-1].strip()
    if raw_target == "真":
        raw_target = "True"
    elif raw_target == "假":
        raw_target = "False"
    try:
        target_val = ast.literal_eval(raw_target)
    except (ValueError, SyntaxError, RecursionError):
        return None
    if not isinstance(target_val, (int, float, str, bool, type(None), list, tuple, dict, set)):
        return None
    return target_val, negated, m.start()


def _strict_val_equal(val: Any, target: Any) -> bool:
    return type(val) is type(target) and val == target


def _numeric_val_equal(val: Any, target: Any) -> bool:
    if _strict_val_equal(val, target):
        return True
    if (
        isinstance(val, (int, float))
        and not isinstance(val, bool)
        and isinstance(target, (int, float))
        and not isinstance(target, bool)
    ):
        return val == target
    return False


def _evaluated_options(
    stem: str,
    canon_type: str,
    options: dict[str, str],
) -> tuple[dict[str, Any], set[str], set[str]] | None:
    """Resolve every expression. An unsupported operand makes the result inconclusive."""
    if canon_type not in {"single", "multiple"} or not options:
        return None
    parsed = _extract_option_expr_target(stem)
    if parsed is None:
        return None
    target_val, negated, match_start = parsed
    assigns = [m.group(1).strip() for m in _INLINE_ASSIGN_RE.finditer(stem[:match_start])]

    present = [(k, str(options[k]).strip()) for k in "abcdefgh" if str(options.get(k) or "").strip()]
    if len(present) < 2:
        return None
    evals: dict[str, Any] = {}
    for k, expr in present:
        ok, val = _eval_pure_python_expr(expr, assigns)
        if not ok:
            return None
        evals[k] = val

    strict_matches = {k for k, v in evals.items() if _strict_val_equal(v, target_val)}
    numeric_matches = {k for k, v in evals.items() if _numeric_val_equal(v, target_val)}
    if negated:
        all_keys = set(evals)
        strict_matches = all_keys - strict_matches
        numeric_matches = all_keys - numeric_matches
    return evals, strict_matches, numeric_matches


def _verify_python_option_expressions(
    stem: str,
    canon_type: str,
    options: dict[str, str],
    answer: Any,
) -> str | None:
    """Verify single/multiple questions where every option is a pure Python expression matched against a target value."""
    evaluated = _evaluated_options(stem, canon_type, options)
    if evaluated is None:
        return None
    evals, strict_matches, numeric_matches = evaluated
    marked = set(_letters(answer))
    if marked != strict_matches and marked != numeric_matches:
        detail = "，".join(f"{k.upper()}={evals[k]!r}" for k in sorted(evals))
        expected_str = "".join(k.upper() for k in sorted(strict_matches)) or "无"
        marked_str = "".join(k.upper() for k in sorted(marked)) or "无"
        return f"各选项表达式实际求值结果为 {detail}，应选 {expected_str}，与标注答案 {marked_str} 不一致"
    return None


def _normalize_output_token(text: str) -> str:
    s = (text or "").strip()
    if len(s) >= 2 and s[0] + s[-1] in {"''", '""', "``", "“”", "‘’"}:
        s = s[1:-1]
    return s.strip()


_COLLECTION_PUNCTUATION = str.maketrans("，［］【】（）", ",[][]()")
_COLLECTION_TOKEN = re.compile(
    r"""'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|“[^“”\n]*”|‘[^‘’\n]*’|['"“”‘’#，［］【】（）]"""
)


def _collection_token(match: re.Match[str]) -> str:
    token = match[0]
    if len(token) > 1:
        # Commas, brackets and spaces inside string values are significant.
        return repr(token[1:-1]) if token[0] in "“‘" else token
    if token in "'\"“”‘’#":
        raise ValueError("incomplete literal or comment")
    return token.translate(_COLLECTION_PUNCTUATION)


def _collection_literal(value: str) -> str | None:
    """Canonical list/tuple shape for answer text. Never evaluate option expressions."""
    if not value or value[0] not in "[(［【（" or len(value) > _MAX_EVAL_CONTAINER:
        return None
    try:
        tree = ast.parse(_COLLECTION_TOKEN.sub(_collection_token, value), mode="eval").body
        if not isinstance(tree, (ast.List, ast.Tuple)):
            return None
        literal_nodes = (ast.List, ast.Tuple, ast.Load, ast.UnaryOp, ast.USub, ast.Constant)
        if any(not isinstance(node, literal_nodes) for node in ast.walk(tree)):
            return None
        return ast.dump(tree)
    except (ValueError, SyntaxError, RecursionError):
        return None


def _same_collection_output(a: str, b: str) -> bool:
    """Accept alternate spacing/quotes in list and tuple answers without evaluating option text."""
    actual = _collection_literal(a)
    return actual is not None and actual == _collection_literal(b)


def _outputs_equivalent(actual: str, candidate: str) -> bool:
    a = _normalize_output_token(actual)
    b = _normalize_output_token(candidate)
    if a == b or _same_collection_output(a, b):
        return True
    try:
        if float(a) == float(b) and ("." in a) == ("." in b):
            return True
    except ValueError:
        pass
    return False


def is_generic_code_lead(line: str) -> bool:
    """Return True if a stem's first line is a generic code-output boilerplate lead-in."""
    return bool(_GENERIC_TITLE_RE.match((line or "").strip()))


def opening_template_key(stem: str) -> str:
    """Normalize line 1 into a structural opening skeleton to detect repetitive templates."""
    first = next((line.strip() for line in (stem or "").splitlines() if line.strip()), "")
    if not first:
        return ""
    skeleton = _TEMPLATE_LITERAL_RE.sub("", first)
    key = squeeze_text(skeleton)
    return key if len(key) >= 8 else ""


def prune_monotonous_questions(
    questions: Sequence[dict[str, Any]],
    *,
    target_count: int,
    template_counts: dict[str, int] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Split batch into template-diverse questions and excess monotonous clones."""
    if target_count < 4:
        return list(questions), []
    cap = max(2, math.ceil(target_count / 3))
    counts = dict(template_counts or {})
    kept: list[dict[str, Any]] = []
    overflow: list[dict[str, Any]] = []
    for q in questions:
        tpl = opening_template_key(str(q.get("question") or ""))
        if tpl and counts.get(tpl, 0) >= cap:
            overflow.append(q)
            continue
        if tpl:
            counts[tpl] = counts.get(tpl, 0) + 1
        kept.append(q)
    return kept, overflow


def conflicts_with_integer_output(stem: str, output: str) -> bool:
    return bool(_INTEGER_OUTPUT_RE.search(stem)) and not re.fullmatch(r"-?[0-9]+", output)


def verify_python_objective_question(
    stem: str,
    canon_type: str,
    options: dict[str, str],
    answer: Any,
) -> str | None:
    """Verify pure Python code/expression objective questions (stem snippets and option expressions)."""
    if canon_type not in {"single", "multiple", "true_false", "fill_blank"}:
        return None
    if canon_type in {"single", "multiple"}:
        opt_issue = _verify_python_option_expressions(stem, canon_type, options, answer)
        if opt_issue:
            return opt_issue
        if canon_type == "multiple":
            return None
    code = _extract_verifiable_python(stem)
    if not code:
        return None
    ok, actual = _run_pure_python(code)
    if ok and canon_type == "fill_blank" and conflicts_with_integer_output(stem, actual):
        return INTEGER_OUTPUT_ISSUE
    if not ok or not actual or "\n" in actual:
        return None

    if canon_type == "single":
        marked = str(options.get(str(answer or "").strip().lower(), "")).strip()
        if not marked or _PROSE_OPTION_RE.search(marked):
            return None
        if _outputs_equivalent(actual, marked):
            return None
        # Only reject when options are concrete output values (not prose) and marked answer disagrees.
        if all(not _PROSE_OPTION_RE.search(v) for v in options.values()):
            if not any(_outputs_equivalent(actual, v) for v in options.values()):
                return f"代码实际运行结果为 {actual!r}，没有选项与程序的实际输出相符"
            return f"代码实际运行结果为 {actual!r}，与标注答案 {marked!r} 不一致"
        return None

    if canon_type == "true_false":
        lead = stem.splitlines()[0].strip()
        if re.search(r"不是|不为|不等于|不会输出|不能输出", lead):
            return None
        m = _TRUE_FALSE_CLAIM_RE.search(lead)
        if not m:
            return None
        claimed = m.group(1).strip()
        if not claimed or _PROSE_OPTION_RE.search(claimed):
            return None
        is_actually_true = _outputs_equivalent(actual, claimed)
        expected_letter = "a" if is_actually_true else "b"
        if str(answer) != expected_letter:
            return f"代码实际运行结果为 {actual!r}，与判断题标注答案不一致"
        return None

    if canon_type == "fill_blank":
        ans_items = answer if isinstance(answer, list) else [answer]
        if ans_items and all(not _PROSE_OPTION_RE.search(str(a)) for a in ans_items):
            if not any(_outputs_equivalent(actual, str(a)) for a in ans_items):
                return f"代码实际运行结果为 {actual!r}，与填空题标注答案不一致"
    return None


def is_single_blank_fill(stem: str, answer: Any, *, allow_synonym_list: bool = False) -> bool:
    """Verify a fill-in-the-blank question has exactly ONE blank and a valid single-blank answer."""
    markers = _BLANK_MARKER_RE.findall(stem or "")
    if len(markers) != 1:
        return False
    if isinstance(answer, (list, tuple)):
        items = [str(x).strip() for x in answer if str(x).strip()]
        if not items:
            return False
        if not allow_synonym_list and len(items) > 1:
            return False
        return all(len([s for s in re.split(r"[;；\n]+", item) if s.strip()]) == 1 for item in items)
    text = str(answer or "").strip()
    if not text:
        return False
    parts = [s.strip() for s in re.split(r"[;；\n]+", text) if s.strip()]
    return len(parts) == 1


def filter_content_pages(pages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Skip obvious cover/toc/ending slides when sufficient content pages exist."""
    non_empty = [p for p in pages if str(p.get("text") or "").strip()]
    if len(non_empty) <= 2:
        return non_empty
    total_pages = max((int(p.get("page_no") or p.get("index") or 0) for p in non_empty), default=len(non_empty))
    filtered = [
        p
        for p in non_empty
        if pacing.classify_slide(
            int(p.get("page_no") or p.get("index") or 0),
            total_pages,
            str(p.get("raw_text") or p.get("text") or ""),
            str(p.get("text") or ""),
        )
        not in pacing.NON_CONTENT_KINDS
    ]
    return filtered if len(filtered) >= 2 else non_empty


def build_context(pages: Sequence[dict[str, Any]], max_chars: int = MAX_CONTEXT_CHARS, *, skip_filter: bool = False) -> str:
    """Format page list into bounded context blocks."""
    usable = [p for p in pages if str(p.get("text") or "").strip()] if skip_filter else filter_content_pages(pages)
    texts = [(int(p.get("page_no") or p.get("index") or 0), str(p.get("text") or "").strip()) for p in usable]
    texts = [(idx, t) for idx, t in texts if idx > 0 and t]
    total = sum(len(t) for _, t in texts)
    ratio = 1.0 if total <= max_chars else max_chars / total
    parts: list[str] = []
    for index, text in texts:
        if ratio < 1.0:
            text = text[: max(80, int(len(text) * ratio))]
        parts.append(f"【材料 {index}】（page_number = {index}）\n{text}")
    return "\n\n".join(parts)


def _order_plan(difficulty: str, count: int) -> str:
    targets = {
        "foundational": (3, 4, 4, 3, 5),
        "balanced": (4, 5, 4, 6, 3),
        "challenging": (5, 6, 5, 4, 6),
    }
    cycle = targets.get(difficulty, targets["balanced"])
    sizes = "、".join(str(cycle[i % len(cycle)]) for i in range(min(count, len(cycle))))
    return f"按出题顺序，可移动代码块的目标数为 {sizes}，超过这组数量时循环使用。固定的 setup 不算一块。"


def _stem_requirements(kind: str) -> list[str]:
    if kind in STRUCTURED_KINDS:
        return ["题干给出完整任务，代码只放入指定结构字段。不同题目要体现不同问题和典型错误。"]
    return [
        "提问方式必须多样化：同一批题目应在概念辨析、报错诊断、写法对比、场景选型、边界特例与代码追踪间轮换，严禁多道题重复使用“在Python中，执行以下代码后，输出结果是……”同一模板（此类代码输出题最多占本批三分之一）。",
        "题干必须 100% 自包含：若考查代码执行、指令序列或计算过程，必须把完整代码/指令序列直接写进题干，严禁出现未附内容的“上述指令/以下代码/如图”等引用。",
    ]


def _question_requirements(canon: str, count: int, difficulty: str, *, by_point: bool) -> list[str]:
    scope = [] if by_point else ["题目要分散在不同的知识点上，不要集中在同一页。"]
    prompt_kind = {"true_false": "judge", "fill_blank": "blank", "short_answer": "short"}.get(canon, canon)
    lines = [
        f'题型：{TYPE_LABELS[canon]}（type 填 "{prompt_kind}"），共 {count} 道。',
        *scope,
        "page_number 填题目依据的那一块材料的编号（只填数字）。",
        DIFFICULTY_PROFILES.get(difficulty, DIFFICULTY_PROFILES["balanced"]),
        *_stem_requirements(canon),
    ]
    if canon == "code_order":
        lines.append(_order_plan(difficulty, count))
    elif canon == "multiple":
        lines.append("多选题只能有 a、b、c、d 四个选项。至少两个正确项，answer 数组只能引用这四项。")
    elif canon == "true_false":
        lines.append('判断题的 options 固定为 {"a": "正确", "b": "错误"}，正确与错误的题各占一半左右。')
    elif canon == "fill_blank":
        lines.append("填空题每题只允许有且仅有 1 个空位（用 ____ 标出），严禁多空；严禁在题干中列举 3~4 个候选项再问「其中符合/正确/错误的是____」的伪选择型填空；options 填 {}，answer 填单个唯一简短标准答案字符串；若考函数/方法名或输出值有格式歧义，必须在题干写明格式（如“仅填函数名，不带括号”或直接写 ____()）。")
    elif canon == "short_answer":
        rubric = "，explanation 写评分标准或考点提示" if not by_point else ""
        lines.append(f"简答题的 options 填 {{}}，answer 写分点清晰的参考答案（含采分要点，不少于 25 字）{rubric}。")
    return lines


def _with_avoidance(lines: list[str], avoid: Sequence[str]) -> str:
    if avoid:
        lines.append("下面这些题（含选项或代码片段）已经有了，严禁出重复题、只改措辞/换一两个干扰项的同构题，或把单选题改写成填空/判断题的跨题型重复题：")
        lines.extend(f"- {q}" for q in avoid[:AVOID_PROMPT_LIMIT])
    return "\n".join(lines)


def build_blocks(kind: str, count: int, avoid: Sequence[str] = (), *, difficulty: str = "balanced") -> str:
    lines = _question_requirements(canonical_type(kind), count, difficulty, by_point=False)
    return _with_avoidance(lines, avoid)


def build_quota_blocks(
    kind: str,
    batch_items: Sequence[tuple[dict[str, Any], int]],
    avoid: Sequence[str] = (),
    *,
    difficulty: str = "balanced",
) -> str:
    canon = canonical_type(kind)
    batch_total = sum(int(n) for _, n in batch_items)
    label = TYPE_LABELS[canon]
    lines = _question_requirements(canon, batch_total, difficulty, by_point=True)
    lines.append("请严格按照以下每个知识点的指定题量命题（knowledge_points 数组必须包含对应知识点原名，page_number 填本题真实依据的具体材料编号）：")
    for kp, n in batch_items:
        kp_pgs = sorted(int(p) for p in (kp.get("pages") or []) if int(p) > 0)
        pages_str = "、".join(str(p) for p in kp_pgs)
        ceil_note = f"，且本题题干与全部选项严禁超前引用第 {max(kp_pgs)} 页之后的未学内容" if kp_pgs else ""
        lines.append(f"- 知识点「{kp['title']}」（对应页码：{pages_str}{ceil_note}）：必须出 {n} 道{label}")
    lines.append(f"本批合计共 {batch_total} 道{label}，各知识点题量必须严格对齐。")
    return _with_avoidance(lines, avoid)


def _letters(raw: Any) -> list[str]:
    items = [str(x) for x in raw] if isinstance(raw, (list, tuple)) else re.findall(r"[A-Ha-h]", str(raw or ""))
    out: list[str] = []
    for item in items:
        letter = item.strip().lower()[:1]
        if letter in "abcdefgh" and letter and letter not in out:
            out.append(letter)
    return sorted(out)


def normalize_question(
    raw: Any,
    kind: str,
    valid_pages: set[int],
    *,
    single_blank_only: bool = True,
) -> tuple[dict[str, Any] | None, str]:
    """Validate and normalize one model-generated question."""
    if not isinstance(raw, dict):
        return None, "不是对象"
    canon = canonical_type(kind)
    stem = str(raw.get("question") or "").strip()
    if len(stem) < 4:
        return None, "题干为空"
    if _PAGE_WORDS.search(stem):
        return None, "题干提到了页码"
    stem_issue = None if canon in STRUCTURED_KINDS else check_stem_self_contained(stem)
    if stem_issue:
        return None, stem_issue

    raw_options = raw.get("options")
    options_raw: dict[str, Any] = raw_options if isinstance(raw_options, dict) else {}
    options = {str(k).strip().lower()[:1]: str(v).strip() for k, v in options_raw.items() if str(v).strip()}
    answer: Any

    structure = None
    if canon in STRUCTURED_KINDS:
        try:
            structure, answer = normalize_structure(canon, raw)
            if canon == "code_input" and structure["goal"]["type"] == "bug":
                stem = re.sub(r"[；，。]再给(?:出)?一[个组]能算对的输入[。！]?$", "。", stem)
        except ValueError as exc:
            return None, str(exc)
        options = {}
    elif canon == "true_false":
        answer_raw = raw.get("answer")
        word = str(answer_raw[0] if isinstance(answer_raw, list) and answer_raw else answer_raw or "").strip().lower()
        if word in _TRUE_WORDS:
            answer = "a"
        elif word in _FALSE_WORDS:
            answer = "b"
        elif word[:1] in ("a", "b"):
            text = options.get(word[:1], _JUDGE_OPTIONS[word[:1]])
            answer = "b" if text in _FALSE_WORDS else "a"
        else:
            return None, "判断题答案看不懂"
        options = dict(_JUDGE_OPTIONS)
    elif canon == "fill_blank":
        if not _BLANK_MARKER_RE.search(stem):
            return None, "填空题题干缺少空位"
        answer_raw = raw.get("answer")
        if single_blank_only:
            if not is_single_blank_fill(stem, answer_raw):
                return None, "填空题必须仅含单个空位且为单个标准答案"
            if isinstance(answer_raw, (list, tuple)):
                answer = [str(answer_raw[0]).strip()]
            else:
                answer = [str(answer_raw).strip()]
        else:
            if isinstance(answer_raw, (list, tuple)):
                blanks = [str(x).strip() for x in answer_raw if str(x).strip()]
            else:
                blanks = [s.strip() for s in re.split(r"[;；\n]+", str(answer_raw or "")) if s.strip()]
            if not blanks:
                return None, "填空题答案为空"
            answer = blanks[:8]
        if is_pseudo_choice_fill(stem, answer):
            return None, "填空题不得伪装成单选题（禁止在题干中列举多个候选项再选填其一）"
        options = {}
    elif canon == "short_answer":
        answer_raw = raw.get("answer")
        ans_text = (
            "\n".join(str(x).strip() for x in answer_raw if str(x).strip())
            if isinstance(answer_raw, (list, tuple))
            else str(answer_raw or "").strip()
        )
        if len(ans_text) < 8:
            return None, "简答题参考答案过短"
        answer = ans_text
        options = {}
    else:
        if len(options_raw) != 4 or set(options) != set("abcd"):
            return None, "选项不是四个"
        options = {k: options[k] for k in "abcd"}
        if len({re.sub(r"\s+", " ", v).strip().lower() for v in options.values()}) != 4:
            return None, "选项有重复"
        choice = raw.get("answer")
        letters = _letters(choice)
        tokens = choice if isinstance(choice, list) else re.findall(r"[A-Za-z]", str(choice))
        if any(str(token).strip().lower() not in options for token in tokens):
            return None, "答案引用了不存在的选项"
        if canon == "single":
            if len(letters) != 1:
                return None, "单选题答案不是一个"
            answer = letters[0]
        else:
            if len(letters) < 2:
                return None, "多选题答案少于两个"
            answer = letters

    match = re.search(r"\d+", str(raw.get("page_number") or ""))
    page = int(match.group()) if match else 0
    if page not in valid_pages:
        page = 0

    if structure is not None and not page:
        return None, "缺少有效的依据页码"
    points = raw.get("knowledge_points")
    if isinstance(points, str):
        points = re.split(r"[、,，;；]", points)
    if not isinstance(points, (list, tuple)) and points is not None:
        return None, "知识点必须是数组"
    norm_points = [str(p).strip() for p in (points or []) if str(p).strip()][:6]

    explanation = clean_explanation(raw.get("explanation"))
    if canon == "code_input":
        # The field names describe verification roles, not Python variables.
        explanation = re.sub(r"(?<![\w.])witness\s*中", "示例输入中", explanation)
    if structure is not None and not explanation:
        return None, "缺少代码解析"
    exp_issue = check_explanation_clean(explanation, canon_type=canon, answer=answer)
    if exp_issue:
        return None, exp_issue
    py_issue = None if structure is not None else verify_python_objective_question(stem, canon, options, answer)
    if py_issue:
        return None, py_issue
    raw_diff = str(raw.get("difficulty") or "").strip()
    norm_diff = _DIFFICULTY_MAP.get(raw_diff, raw_diff if raw_diff in ("易", "中", "难") else "")
    raw_title = str(raw.get("title") or "").strip()
    clean_title = (
        raw_title[:80]
        if 4 <= len(raw_title) <= 80 and not _PAGE_WORDS.search(raw_title) and not is_generic_code_lead(raw_title)
        else ""
    )

    out_item: dict[str, Any] = {
        "type": canon,
        "question": stem,
        "options": options,
        "answer": answer,
        "explanation": explanation,
        "difficulty": norm_diff,
        "knowledge_points": norm_points,
        "page": page,
    }
    if structure is not None:
        out_item["structure"] = structure
        try:
            check_candidate(out_item)
        except ValueError as exc:
            return None, str(exc)
    if clean_title:
        out_item["title"] = clean_title
    return out_item, ""


def parse_questions(
    text: str | Any,
    kind: str,
    valid_pages: set[int],
    *,
    single_blank_only: bool = True,
    remaining: int | None = None,
    check_cancel: Callable[[], None] | None = None,
) -> tuple[list[dict[str, Any]], str, list[str]]:
    """Parse model JSON payload into validated question dicts."""
    data = extract_json_payload(text) if isinstance(text, str) else text
    if isinstance(data, list):
        data = {"questions": data}
    if not isinstance(data, dict) or not isinstance(data.get("questions"), list):
        raise ValueError("JSON 里没有 questions 列表")
    good: list[dict[str, Any]] = []
    rejected: list[str] = []
    candidates = data["questions"]
    if kind in STRUCTURED_KINDS and remaining is not None:
        # Do not let an oversized reply multiply the sandbox budget.
        candidates = candidates[:remaining]
    for raw in candidates:
        if kind in STRUCTURED_KINDS and check_cancel is not None:
            check_cancel()
        q, reason = normalize_question(raw, kind, valid_pages, single_blank_only=single_blank_only)
        if q:
            good.append(q)
        else:
            rejected.append(reason)
    return good, str(data.get("summary") or "").strip(), rejected


def point_catalog(knowledge: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Flatten sections/points structure into [{section, title, pages}, ...]."""
    if not knowledge or knowledge.get("source") == "auto":
        return []
    out: list[dict[str, Any]] = []
    for s in knowledge.get("sections") or []:
        head = " ".join(x for x in (s.get("number"), s.get("title")) if x) or knowledge_mod.WHOLE_CHAPTER
        for p in s.get("points") or []:
            title = str(p.get("title") or "").strip()
            if title:
                out.append({"section": head, "title": title, "pages": list(p.get("pages") or [])})
    return out


def build_point_list(catalog: Sequence[dict[str, Any]]) -> str:
    """Format point catalog lines for exercise prompts."""
    lines: list[str] = []
    current = None
    for p in catalog:
        if p["section"] != current:
            current = p["section"]
            lines.append(f"- {current}")
        pg = format_page_ranges(p.get("pages") or [], sep="、", dash="–")
        pages = f"（第 {pg} 页）" if pg else ""
        lines.append(f"  - {p['title']}{pages}")
    return "\n".join(lines)


def knowledge_block(catalog: Sequence[dict[str, Any]]) -> str:
    """Render knowledge-point restriction prompt block."""
    if not catalog:
        return ""
    return prompts.EXERCISE_KNOWLEDGE_BLOCK.format(points=build_point_list(catalog)).rstrip("\n") + "\n"


def pick_points(names: Any, catalog: Sequence[dict[str, Any]], limit: int = MAX_LINKED_POINTS) -> list[str]:
    """Keep only point names matching catalog titles."""
    if isinstance(names, str):
        names = re.split(r"[、,，;；]", names)
    by_key: dict[str, str] = {}
    for p in catalog:
        by_key.setdefault(stem_key(p["title"]), p["title"])
    out: list[str] = []
    for name in names if isinstance(names, (list, tuple)) else []:
        title = by_key.get(stem_key(str(name)))
        if title and title not in out:
            out.append(title)
    return out[:limit]


def link_by_pages(page: int, catalog: Sequence[dict[str, Any]], limit: int = MAX_LINKED_POINTS) -> list[str]:
    """Fallback point matching by source page number."""
    if not page:
        return []
    hits = sorted((len(p["pages"]), i) for i, p in enumerate(catalog) if page in p["pages"])
    seen: list[str] = []
    for _, i in hits:
        title = catalog[i]["title"]
        if title not in seen:
            seen.append(title)
        if len(seen) >= limit:
            break
    return seen


def resolve_points(names: Any, page: int, catalog: Sequence[dict[str, Any]], limit: int = MAX_LINKED_POINTS) -> list[dict[str, Any]]:
    """Resolve question point names against catalog points."""
    if isinstance(names, str):
        names = re.split(r"[、,，;；]", names)
    names_list = [str(n) for n in names] if isinstance(names, (list, tuple)) else []
    keyed = [(stem_key(p["title"]), p) for p in catalog]
    out: list[dict[str, Any]] = []
    for name in names_list:
        key = stem_key(name)
        if not key:
            continue
        hit = next((p for k, p in keyed if k == key), None)
        if hit is not None and all(hit is not p for p in out):
            out.append(hit)
    if not out:
        by_title = {p["title"]: p for p in catalog}
        out = [by_title[t] for t in link_by_pages(page, catalog, limit) if t in by_title]
    return [{"section": p["section"], "title": p["title"], "pages": list(p["pages"])} for p in out[:limit]]


def with_graph_points(questions: Sequence[dict[str, Any]], catalog: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Attach resolved graph_points to each question dict."""
    if not catalog:
        return list(questions)
    out: list[dict[str, Any]] = []
    for q in questions:
        try:
            page = int(q.get("page") or 0)
        except (TypeError, ValueError):
            page = 0
        out.append({**q, "graph_points": resolve_points(q.get("knowledge_points") or [], page, catalog)})
    return out


def _question_fp(q: dict[str, Any], kind: str) -> QuestionFingerprint:
    return question_fingerprint(
        str(q.get("question") or ""),
        kind,
        title=str(q.get("title") or ""),
        options=q.get("options"),
        answer=q.get("answer"),
        structure=q.get("structure"),
    )


def _generation_task(kind: str) -> str:
    return kind if kind in STRUCTURED_KINDS else "basic"


def _generation_messages(kind: str, blocks: str, knowledge: str, notes: str) -> list[dict[str, Any]]:
    if kind in STRUCTURED_KINDS:
        if kind == "code_input":
            system = prompts.PROMPT_INPUT_SYSTEM.format()
        else:
            system = prompts.PROMPT_COMPARE_SYSTEM.format() if kind == "code_compare" else prompts.PROMPT_STRUCTURE_SYSTEM.format()
        system += "\n" + prompts.STRUCTURED_RULES
        template = prompts.PROMPT_INPUT_USER if kind == "code_input" else prompts.PROMPT_STRUCTURE_USER
    else:
        system = prompts.PROMPT_EXERCISE_SYSTEM
        template = prompts.PROMPT_EXERCISE_USER
    user = template.format(blocks=blocks, knowledge=knowledge, notes=notes)
    if kind == "code_order":
        user += (
            "\n先设计 ordered_blocks，再写题干、用例。依据材料选择排序方式。"
            "涉及循环和分支归属时，适量用缩进排序，合适的一批中约三分之一，可上下浮动；单题按考点选，不凑比例。"
            "优先让学生判断 for 内的 if/else 和循环结束后的结果处理。设置 structure.can_indent=true 并保留行首空格。"
            "纯顺序处理不加缩进任务。普通排序每题至少 3 条不同的、有用的顶层操作，一整段循环或分支只算 1 条。"
            "把空容器放在 setup。普通排序可选："
            "统计次数→挑出重复的数→按大小排序→取前两名；取出队首→放到队尾→截取指定队员；"
            "保留原值→排序→定位原值→计算名次；切片→反转→在指定位置插入元素。"
            "要能手算，选小整数，两个测试都要满足取值和长度限制。只输出单个值或一维结果。"
        )
    elif kind == "code_compare":
        user += (
            "\n检查区分输入的长度和每个数是否在规定范围内。用该输入核对题意与正确程序的字母。"
            "选定正确程序前，先用题干手算一遍，确认正确侧在最短合法输入、首项命中和重复值时也符合要求。"
            "例如找最大值的位置时，要检查最大值恰好在开头的情况。每侧最终都要定义 result。"
            "最后核对解析、程序与答案字母一致，仍只提交一组区分输入。"
        )
    elif kind == "code_input":
        user += (
            "\n找错时检查差异是否传到了 result。例如覆盖字典的值不会改变键的个数，应比较受影响的值。"
            "两边结果相同就换任务。目标题先选合法输入，逐步计算，再将同一个结果写入题干、expected 和解析。"
        )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def _avoidance_hint(
    kind: str, collected: Sequence[dict[str, Any]], rejected_dup_stems: Sequence[str],
) -> str:
    hint_lines: list[str] = [
        _format_avoid_entry(
            {
                "stem": q["question"],
                "kind": kind,
                "title": q.get("title"),
                "options": q.get("options"),
                "answer": q.get("answer"),
                "structure": q.get("structure"),
            }
        )
        for q in collected[-20:]
    ]
    for dup_s in rejected_dup_stems[-10:]:
        if dup_s and dup_s not in hint_lines:
            hint_lines.append(dup_s)
    return (
        "\n以下题目已采用或被判定与现有题库重复，严禁再次出类似题：\n" + "\n".join(f"- {h}" for h in hint_lines)
        if hint_lines
        else ""
    )


def _retry_guidance() -> str:
    return (
        "务必改用概念辨析、报错诊断、写法对比、场景应用或边界条件等不同角度，"
        "禁止再重复“在Python中，执行以下代码后，输出结果是……”句式，同时确保代码/指令完整、不引用图表页码，"
        "且先在 reasoning 验算无误后再输出正式解析。"
    )


def _format_retry(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Preserve any previous shortfall, existing-question hints and per-point counts.
    reminder = "上一次回复格式不正确。请仅输出包含 questions 数组的 JSON。"
    return messages if messages[-1]["content"] == reminder else [*messages, {"role": "user", "content": reminder}]


def _batch_stats(kind: str, requested: int, accepted: int, started: float) -> dict[str, Any]:
    return {
        "kind": kind, "requested": requested, "accepted": accepted, "calls": 1,
        "elapsed_ms": round((time.monotonic() - started) * 1000),
    }


def _shortfall_note(kind: str, count: int, reasons: list[str], *, batch: int | None = None) -> str:
    label = TYPE_LABELS[kind] + (f"第 {batch} 批" if batch else "")
    action = "本批仍缺" if kind in STRUCTURED_KINDS else "自动续补后仍缺"
    detail = "、".join(dict.fromkeys(reasons))[:1000]
    return f"{label}：{action} {count} 道" + (f"（{detail}）" if detail else "")


def _generate_kind(
    llm: llm_mod.LLMClient,
    model: str | None,
    context: str,
    kind: str,
    count: int,
    valid_pages: set[int],
    avoid: Sequence[str],
    knowledge_str: str,
    *,
    single_blank_only: bool,
    difficulty: str = "balanced",
    existing_pool: Sequence[QuestionFingerprint] = (),
    max_attempts: int = MAX_KIND_ATTEMPTS,
    generation_stats: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], str, str]:
    messages = _generation_messages(
        kind, build_blocks(kind, count, avoid, difficulty=difficulty), knowledge_str, context,
    )
    started = time.monotonic()
    last = ""
    collected: list[dict[str, Any]] = []
    monotonous_overflow: list[dict[str, Any]] = []
    pool_fps: list[QuestionFingerprint] = list(existing_pool)
    template_counts: dict[str, int] = {}
    all_rejected: list[str] = []
    rejected_dup_stems: list[str] = []
    summary = ""
    total_attempts = 1 if kind in STRUCTURED_KINDS else max(1, int(max_attempts))
    for attempt in range(total_attempts):
        try:
            raw_data, _usage = llm.chat_json(messages, model=model, task=_generation_task(kind), temperature=0.5)
            questions, kind_summary, rejected = parse_questions(
                raw_data, kind, valid_pages, single_blank_only=single_blank_only,
                remaining=count - len(collected),
                check_cancel=getattr(llm, "check_cancel", None),
            )
        except (llm_mod.LLMUnavailable, CaseVerificationUnavailable):
            raise
        except (ValueError, llm_mod.InvalidModelJSON) as exc:
            last = f"{TYPE_LABELS[kind]}：模型回复结构异常（{exc}）"
            if attempt + 1 < total_attempts:
                messages = _format_retry(messages)
            continue
        except Exception as exc:
            if type(exc).__name__ == "JobCancelled":
                raise
            if collected:
                break
            last = f"{TYPE_LABELS[kind]}：{exc}"
            break
        summary = summary or kind_summary
        fresh_questions: list[dict[str, Any]] = []
        fresh_fps: list[QuestionFingerprint] = []
        round_dup_count = 0
        for q in questions:
            q_fp = _question_fp(q, kind)
            if not q_fp.stem_key or _is_duplicate_in_pool(q_fp, kind, pool_fps) or _is_duplicate_in_pool(q_fp, kind, fresh_fps):
                round_dup_count += 1
                stem_preview = str(q.get("question") or "").strip().splitlines()[0][:60]
                if stem_preview and stem_preview not in rejected_dup_stems:
                    rejected_dup_stems.append(stem_preview)
                continue
            fresh_questions.append(q)
            fresh_fps.append(q_fp)
        if round_dup_count:
            rejected.extend(["与已有题目或同批题目重复"] * round_dup_count)
        kept_questions, overflow = prune_monotonous_questions(
            fresh_questions,
            target_count=count,
            template_counts=template_counts,
        )
        if overflow:
            monotonous_overflow.extend(overflow)
            rejected.extend(["题干句式雷同（同一提问模板过多）"] * len(overflow))
        all_rejected.extend(rejected)
        added_this_round = 0
        for q in kept_questions:
            if len(collected) >= count:
                break
            q_fp = _question_fp(q, kind)
            if not q_fp.stem_key or _is_duplicate_in_pool(q_fp, kind, pool_fps):
                continue
            pool_fps.append(q_fp)
            tpl = opening_template_key(q["question"])
            if tpl:
                template_counts[tpl] = template_counts.get(tpl, 0) + 1
            collected.append(q)
            added_this_round += 1
        need = count - len(collected)
        if need <= 0:
            break
        if attempt >= 1 and added_this_round == 0:
            break
        if attempt + 1 < total_attempts:
            reasons = "、".join(sorted(set(rejected))) if rejected else f"返回数量不足（还缺 {need} 道）"
            existing_hint = _avoidance_hint(kind, collected, rejected_dup_stems)
            request = f"请严格补充生成 {need} 道全新、互不重复的{TYPE_LABELS[kind]}。"
            messages = [
                *messages[:2],
                {
                    "role": "user",
                    "content": (
                        f"上一轮有题目未通过质检或查重（原因：{reasons}），目前还缺少 {need} 道新的{TYPE_LABELS[kind]}。"
                        f"{request}"
                        f"{_retry_guidance()}仅输出 JSON。{existing_hint}"
                    ),
                }
            ]
    if len(collected) < count and monotonous_overflow:
        for q in monotonous_overflow:
            if len(collected) >= count:
                break
            q_fp = _question_fp(q, kind)
            if q_fp.stem_key and not _is_duplicate_in_pool(q_fp, kind, pool_fps):
                pool_fps.append(q_fp)
                collected.append(q)
    if kind in STRUCTURED_KINDS:
        if generation_stats is not None:
            generation_stats.append(_batch_stats(kind, count, len(collected), started))
        if last:
            all_rejected.append(last)
    elif last and not collected:
        return [], "", last
    shortfall = count - len(collected)
    note = _shortfall_note(kind, shortfall, all_rejected) if shortfall > 0 else ""
    return collected[:count], summary, note


def generate_exercises_from_pages(
    pages: Sequence[dict[str, Any]],
    llm: llm_mod.LLMClient,
    *,
    counts: dict[str, int] | None = None,
    point_quotas: Sequence[dict[str, Any]] | None = None,
    existing_stems: Sequence[str] = (),
    existing_items: Sequence[dict[str, Any]] = (),
    knowledge: dict[str, Any] | None = None,
    difficulty: str = "balanced",
    allow_short_answer: bool = False,
    single_blank_only: bool = True,
    model: str | None = None,
    on_progress: Any = None,
    on_batch: Any = None,
) -> dict[str, Any]:
    """Generate exercises purely in-memory either by chapter type counts or per-point quotas."""
    if point_quotas:
        return generate_by_point_quotas(
            pages,
            llm,
            point_quotas,
            existing_stems=existing_stems,
            existing_items=existing_items,
            knowledge=knowledge,
            difficulty=difficulty,
            allow_short_answer=allow_short_answer,
            single_blank_only=single_blank_only,
            model=model,
            on_progress=on_progress,
            on_batch=on_batch,
        )

    allowed = (*OBJECTIVE_TYPES, "short_answer") if allow_short_answer else OBJECTIVE_TYPES
    raw_counts = counts or {}
    wanted: list[tuple[str, int]] = []
    for k, v in raw_counts.items():
        ck = canonical_type(k)
        if ck in allowed:
            n = max(0, min(MAX_PER_TYPE, int(v or 0)))
            if n > 0:
                wanted.append((ck, n))
    if not wanted:
        return {"questions": [], "summary": "", "notes": ["没有有效的题型题量"], "requested": 0}
    requested_total = sum(n for _, n in wanted)

    catalog = point_catalog(knowledge)
    k_block = knowledge_block(catalog)
    usable_pages = filter_content_pages(pages)
    context = build_context(usable_pages, skip_filter=True)
    valid_pages = {int(p.get("page_no") or p.get("index") or 0) for p in usable_pages if int(p.get("page_no") or p.get("index") or 0) > 0}
    if not context:
        return {"questions": [], "summary": "", "notes": ["没有可用的材料文本"], "requested": requested_total}

    avoid_entries: list[dict[str, Any]] = [
        {
            "stem": str(it.get("stem") or "").strip(),
            "kind": canonical_type(str(it.get("kind") or "")),
            "title": str(it.get("title") or "").strip(),
            "options": it.get("options"),
            "answer": it.get("answer"),
            "structure": it.get("structure"),
            "points": list(it.get("points") or []),
        }
        for it in existing_items
        if isinstance(it, dict) and str(it.get("stem") or "").strip()
    ]
    existing_entry_keys = {stem_key(e["stem"]) for e in avoid_entries if stem_key(e["stem"])}
    for s in existing_stems:
        text = str(s or "").strip()
        k_s = stem_key(text)
        if text and k_s and k_s not in existing_entry_keys:
            avoid_entries.append({"stem": text, "kind": "", "title": "", "options": None, "answer": None, "points": []})
            existing_entry_keys.add(k_s)

    seen_pool: list[QuestionFingerprint] = [
        question_fingerprint(e["stem"], e["kind"], title=e["title"], options=e["options"], answer=e["answer"], structure=e.get("structure"))
        for e in avoid_entries
    ]
    initial_pool_snapshot = tuple(seen_pool)
    out: list[dict[str, Any]] = []
    notes: list[str] = []
    summary = ""
    generation_stats: list[dict[str, Any]] = []
    now_str = time.strftime("%Y-%m-%d %H:%M:%S")
    completed_kinds = 0
    total_kinds = len(wanted)
    accepted_by_kind: dict[str, int] = {k: 0 for k, _ in wanted}
    cross_dropped_by_kind: dict[str, int] = {k: 0 for k, _ in wanted}

    def _accept_kind_questions(k: str, questions: Sequence[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
        batch_out: list[dict[str, Any]] = []
        dropped = 0
        for q in questions:
            q_fp = _question_fp(q, k)
            if _is_duplicate_in_pool(q_fp, k, seen_pool):
                dropped += 1
                continue
            seen_pool.append(q_fp)
            if catalog:
                kept = pick_points(q["knowledge_points"], catalog)
                q["knowledge_points"] = kept or link_by_pages(q["page"], catalog)
            avoid_entries.append(
                {
                    "stem": q["question"],
                    "kind": k,
                    "title": str(q.get("title") or ""),
                    "options": q.get("options"),
                    "answer": q.get("answer"),
                    "structure": q.get("structure"),
                    "points": list(q.get("knowledge_points") or []),
                }
            )
            item = {"id": uuid.uuid4().hex[:10], **q, "reviewed": False, "created_at": now_str}
            out.append(item)
            batch_out.append(item)
            accepted_by_kind[k] = accepted_by_kind.get(k, 0) + 1
        return batch_out, dropped

    # A short first page can contain an explicitly linked lesson, even if the
    # slide heuristic took it for a cover. Keep this override local to input tasks.
    input_context, input_pages = context, valid_pages
    if any(k == "code_input" for k, _ in wanted) and 1 not in valid_pages:
        linked = any(1 in point["pages"] for point in catalog)
        first = next((p for p in pages if (p.get("page_no") or p.get("index")) == 1), None)
        if linked and first and len(str(first.get("text") or "").strip()) >= 30:
            input_context = build_context([first, *usable_pages], skip_filter=True)
            input_pages = valid_pages | {1}
    with futures.ThreadPoolExecutor(max_workers=len(wanted)) as pool:
        task_map = {
            pool.submit(
                _generate_kind,
                llm,
                model,
                input_context if k == "code_input" else context,
                k,
                n,
                input_pages if k == "code_input" else valid_pages,
                _select_avoid_stems(avoid_entries, kind=k),
                k_block,
                single_blank_only=single_blank_only,
                difficulty=difficulty,
                existing_pool=initial_pool_snapshot,
                generation_stats=generation_stats,
            ): k
            for k, n in wanted
        }
        for fut in futures.as_completed(task_map):
            k = task_map[fut]
            questions, kind_summary, note = fut.result()
            completed_kinds += 1
            summary = summary or kind_summary
            if note:
                notes.append(note)
            batch_out, cross_dropped = _accept_kind_questions(k, questions)
            cross_dropped_by_kind[k] = cross_dropped_by_kind.get(k, 0) + cross_dropped
            if cross_dropped and k in STRUCTURED_KINDS:
                notes.append(_shortfall_note(k, cross_dropped, ["与本次其他题型重复"]))
            if batch_out and callable(on_batch):
                on_batch(batch_out)
            if callable(on_progress):
                on_progress(completed_kinds, total_kinds, f"正在生成{TYPE_LABELS[k]}（{completed_kinds}/{total_kinds} 题型）…")

    # Targeted sequential replenishment when parallel kinds overlapped across types.
    for k, target_n in wanted:
        shortfall = target_n - accepted_by_kind.get(k, 0)
        if k in STRUCTURED_KINDS or shortfall <= 0 or cross_dropped_by_kind.get(k, 0) <= 0:
            continue
        if callable(on_progress):
            on_progress(
                completed_kinds,
                total_kinds,
                f"正在为{TYPE_LABELS[k]}补充跨题型去重后的 {shortfall} 道新题…",
            )
        topup_qs, topup_summary, topup_note = _generate_kind(
            llm,
            model,
            context,
            k,
            shortfall,
            valid_pages,
            _select_avoid_stems(avoid_entries, kind=k),
            k_block,
            single_blank_only=single_blank_only,
            difficulty=difficulty,
            existing_pool=tuple(seen_pool),
            max_attempts=2,
        )
        summary = summary or topup_summary
        if topup_note:
            notes.append(topup_note)
        topup_out, _ = _accept_kind_questions(k, topup_qs)
        if topup_out and callable(on_batch):
            on_batch(topup_out)

    for k, target_n in wanted:
        got = accepted_by_kind.get(k, 0)
        if got < target_n:
            notes.append(f"{TYPE_LABELS[k]}：请求 {target_n} 道，实际生成 {got} 道（其余因查重或质检未通过已过滤）")
    return {"questions": out, "summary": summary, "notes": notes, "requested": requested_total,
            **({"generation_stats": generation_stats} if generation_stats else {})}


class _QuotaCall(NamedTuple):
    batch_index: int
    messages: list[dict[str, Any]]
    pages: set[int]
    response: futures.Future[Any]
    started: float


def generate_by_point_quotas(
    pages: Sequence[dict[str, Any]],
    llm: llm_mod.LLMClient,
    quotas: Sequence[dict[str, Any]],
    *,
    existing_stems: Sequence[str] = (),
    existing_items: Sequence[dict[str, Any]] = (),
    knowledge: dict[str, Any] | None = None,
    difficulty: str = "balanced",
    allow_short_answer: bool = False,
    single_blank_only: bool = True,
    model: str | None = None,
    on_progress: Any = None,
    on_batch: Any = None,
) -> dict[str, Any]:
    """Generate exercises by per-knowledge-point quotas in resilient batches."""
    allowed = (*OBJECTIVE_TYPES, "short_answer") if allow_short_answer else OBJECTIVE_TYPES
    catalog = point_catalog(knowledge)
    by_page = {
        int(p.get("page_no") or p.get("index") or idx): p
        for idx, p in enumerate(pages, 1)
        if str(p.get("text") or "").strip()
    }
    if not by_page:
        return {"questions": [], "summary": "", "notes": ["没有可用的材料文本"], "requested": 0}

    # Group non-zero quota items by question type, then pack into batches respecting limits.
    batches: list[tuple[str, list[tuple[dict[str, Any], int]]]] = []
    for k in allowed:
        pending: list[tuple[dict[str, Any], int]] = []
        for raw in quotas:
            if not isinstance(raw, dict):
                continue
            title = str(raw.get("title") or "").strip()
            cnt = max(0, min(MAX_PER_POINT_TYPE, int(raw.get(k) or 0)))
            if not title or cnt <= 0:
                continue
            kp_pages = [int(v) for v in (raw.get("pages") or []) if int(v) in by_page]
            pending.append(({"title": title, "section": str(raw.get("section") or ""), "pages": kp_pages}, cnt))
        cur_batch: list[tuple[dict[str, Any], int]] = []
        cur_total = 0
        for item in pending:
            _, cnt = item
            if cur_batch and (
                len(cur_batch) >= QUOTA_BATCH_MAX_POINTS or cur_total + cnt > QUOTA_BATCH_MAX_QUESTIONS
            ):
                batches.append((k, cur_batch))
                cur_batch, cur_total = [], 0
            cur_batch.append(item)
            cur_total += cnt
        if cur_batch:
            batches.append((k, cur_batch))
    requested_total = sum(cnt for _, b in batches for _, cnt in b)

    avoid_entries: list[dict[str, Any]] = [
        {
            "stem": str(it.get("stem") or "").strip(),
            "kind": canonical_type(str(it.get("kind") or "")),
            "title": str(it.get("title") or "").strip(),
            "options": it.get("options"),
            "answer": it.get("answer"),
            "structure": it.get("structure"),
            "points": list(it.get("points") or []),
        }
        for it in existing_items
        if isinstance(it, dict) and str(it.get("stem") or "").strip()
    ]
    existing_entry_keys = {stem_key(e["stem"]) for e in avoid_entries if stem_key(e["stem"])}
    for s in existing_stems:
        text = str(s or "").strip()
        k_s = stem_key(text)
        if text and k_s and k_s not in existing_entry_keys:
            avoid_entries.append({"stem": text, "kind": "", "title": "", "options": None, "answer": None, "points": []})
            existing_entry_keys.add(k_s)
    seen_pool: list[QuestionFingerprint] = [
        question_fingerprint(e["stem"], e["kind"], title=e["title"], options=e["options"], answer=e["answer"], structure=e.get("structure"))
        for e in avoid_entries
    ]
    out: list[dict[str, Any]] = []
    notes: list[str] = []
    summary = ""
    generation_stats: list[dict[str, Any]] = []
    now_str = time.strftime("%Y-%m-%d %H:%M:%S")
    total_batches = len(batches)

    def prepare(b_idx: int) -> tuple[list[dict[str, Any]], set[int]]:
        k, batch = batches[b_idx]
        batch_page_nums = sorted({p for kp, _ in batch for p in (kp.get("pages") or []) if p in by_page})
        target_pages = [by_page[n] for n in batch_page_nums] if batch_page_nums else [by_page[n] for n in sorted(by_page)]
        # Input construction benefits from the linked pages without long sample
        # programs crowding out the task and the small executable examples.
        limit = INPUT_QUOTA_CONTEXT_CHARS if k == "code_input" else MAX_CONTEXT_CHARS
        context = build_context(target_pages, max_chars=limit, skip_filter=True)
        valid_pages = {int(p.get("page_no") or p.get("index") or 0) for p in target_pages}
        normalized_batch = [
            ({"title": kp["title"], "pages": kp["pages"] or sorted(valid_pages)}, cnt)
            for kp, cnt in batch
        ]
        k_block = knowledge_block(catalog or [kp for kp, _ in batch])
        batch_avoid = _select_avoid_stems(
            avoid_entries,
            kind=k,
            batch_points=[kp["title"] for kp, _ in batch],
        )
        messages = _generation_messages(
            k, build_quota_blocks(k, normalized_batch, batch_avoid, difficulty=difficulty), k_block, context,
        )

        return messages, valid_pages

    def request(kind: str, messages: list[dict[str, Any]]) -> Any:
        data, _ = llm.chat_json(messages, model=model, task=_generation_task(kind), temperature=0.5)
        return data

    def consume(b_idx: int, messages: list[dict[str, Any]], valid_pages: set[int],
                first: futures.Future[Any], started: float) -> None:
        nonlocal summary
        k, batch = batches[b_idx]
        batch_need = sum(cnt for _, cnt in batch)
        title_by_key = {squeeze_text(kp["title"]): kp["title"] for kp, _ in batch}
        rem_quota = {kp["title"]: cnt for kp, cnt in batch}
        pages_by_title = {kp["title"]: set(kp["pages"]) for kp, _ in batch}
        max_page_by_title = {title: max(numbers, default=0) for title, numbers in pages_by_title.items()}
        fallback_order = sorted(rem_quota, key=lambda t: (len(pages_by_title[t]) or 999999))
        batch_out: list[dict[str, Any]] = []
        batch_overflow: list[dict[str, Any]] = []
        batch_template_counts: dict[str, int] = {}
        all_rejected: list[str] = []
        rejected_dup_stems: list[str] = []
        last_err = ""

        def _fits_kp_ceiling(
            title_candidate: str,
            page_val: int,
            _max_page_by_title: dict[str, int] = max_page_by_title,
        ) -> bool:
            ceil = _max_page_by_title.get(title_candidate, 0)
            return not ceil or not page_val or page_val <= ceil

        def _commit_question(
            q: dict[str, Any],
            matched_title: str,
            q_page: int,
            *,
            track_template: bool = True,
            _k: str = k,
            _rem_quota: dict[str, int] = rem_quota,
            _batch_template_counts: dict[str, int] = batch_template_counts,
            _title_by_key: dict[str, str] = title_by_key,
            _batch_out: list[dict[str, Any]] = batch_out,
            _fits: Any = _fits_kp_ceiling,
        ) -> None:
            q_fp = _question_fp(q, _k)
            seen_pool.append(q_fp)
            _rem_quota[matched_title] -= 1
            if track_template:
                tpl = opening_template_key(q["question"])
                if tpl:
                    _batch_template_counts[tpl] = _batch_template_counts.get(tpl, 0) + 1
            secondary: list[str] = []
            for pt in q["knowledge_points"]:
                canonical = _title_by_key.get(squeeze_text(pt))
                if canonical == matched_title or pt == matched_title:
                    continue
                if canonical is not None and not _fits(canonical, q_page):
                    continue
                secondary.append(pt)
            q["knowledge_points"] = [matched_title, *secondary][:MAX_LINKED_POINTS]
            avoid_entries.append(
                {
                    "stem": q["question"],
                    "kind": _k,
                    "title": str(q.get("title") or ""),
                    "options": q.get("options"),
                    "answer": q.get("answer"),
                    "structure": q.get("structure"),
                    "points": list(q["knowledge_points"]),
                }
            )
            item = {"id": uuid.uuid4().hex[:10], **q, "reviewed": False, "created_at": now_str}
            out.append(item)
            _batch_out.append(item)

        def _assign_candidates(
            candidates: Sequence[dict[str, Any]],
            *,
            track_template: bool = True,
            _k: str = k,
            _title_by_key: dict[str, str] = title_by_key,
            _rem_quota: dict[str, int] = rem_quota,
            _fallback_order: list[str] = fallback_order,
            _pages_by_title: dict[str, set[int]] = pages_by_title,
            _fits: Any = _fits_kp_ceiling,
            _commit: Any = _commit_question,
        ) -> tuple[int, int]:
            added = 0
            unassigned = 0
            deferred: list[dict[str, Any]] = []
            # Pass 1: satisfy explicit KP matches first so untagged/overflow items never steal their slots.
            for q in candidates:
                q_fp = _question_fp(q, _k)
                if _is_duplicate_in_pool(q_fp, _k, seen_pool):
                    continue
                q_page = int(q.get("page") or 0)
                explicit_titles = (_title_by_key.get(squeeze_text(pt)) for pt in q["knowledge_points"])
                matched_title = next(
                    (t for t in explicit_titles if t and _rem_quota[t] > 0 and _fits(t, q_page)),
                    None,
                )
                if matched_title is not None:
                    _commit(q, matched_title, q_page, track_template=track_template)
                    added += 1
                else:
                    deferred.append(q)
            # Pass 2: assign remaining items strictly within a KP's own pages, preferring narrower page sets.
            for q in deferred:
                q_fp = _question_fp(q, _k)
                if _is_duplicate_in_pool(q_fp, _k, seen_pool):
                    continue
                q_page = int(q.get("page") or 0)
                matched_title = next(
                    (
                        t
                        for t in _fallback_order
                        if _rem_quota[t] > 0 and (not q_page or not _pages_by_title[t] or q_page in _pages_by_title[t])
                    ),
                    None,
                )
                if matched_title is None:
                    unassigned += 1
                    continue
                _commit(q, matched_title, q_page, track_template=track_template)
                added += 1
            return added, unassigned

        total_attempts = 1 if k in STRUCTURED_KINDS else MAX_QUOTA_ATTEMPTS
        for attempt in range(total_attempts):
            try:
                raw_data = first.result() if attempt == 0 else request(k, messages)
                batch_qs, batch_sum, rejected = parse_questions(
                    raw_data, k, valid_pages, single_blank_only=single_blank_only,
                    remaining=sum(rem_quota.values()),
                    check_cancel=getattr(llm, "check_cancel", None),
                )
                summary = summary or batch_sum
                last_err = ""
                fresh_qs: list[dict[str, Any]] = []
                fresh_fps: list[QuestionFingerprint] = []
                round_dup_count = 0
                for q in batch_qs:
                    q_fp = _question_fp(q, k)
                    if (
                        not q_fp.stem_key
                        or _is_duplicate_in_pool(q_fp, k, seen_pool)
                        or _is_duplicate_in_pool(q_fp, k, fresh_fps)
                    ):
                        round_dup_count += 1
                        stem_preview = str(q.get("question") or "").strip().splitlines()[0][:60]
                        if stem_preview and stem_preview not in rejected_dup_stems:
                            rejected_dup_stems.append(stem_preview)
                        continue
                    fresh_qs.append(q)
                    fresh_fps.append(q_fp)
                if round_dup_count:
                    rejected.extend(["与已有题目或同批题目重复"] * round_dup_count)
                kept_qs, overflow = prune_monotonous_questions(
                    fresh_qs,
                    target_count=batch_need,
                    template_counts=batch_template_counts,
                )
                if overflow:
                    batch_overflow.extend(overflow)
                    rejected.extend(["题干句式雷同（同一提问模板过多）"] * len(overflow))
                added_this_round, unassigned_count = _assign_candidates(kept_qs, track_template=True)
                if unassigned_count and sum(rem_quota.values()) > 0:
                    rejected.append("知识点配额分配不均或页码超出知识点范围")
                all_rejected.extend(rejected)

                remain_total = sum(rem_quota.values())
                if remain_total <= 0:
                    break
                if attempt >= 1 and added_this_round == 0:
                    break
                if attempt + 1 < total_attempts:
                    reasons = "、".join(sorted(set(rejected))) if rejected else f"返回数量不足（还缺 {remain_total} 道）"
                    missing_lines: list[str] = []
                    for kp, _orig_cnt in batch:
                        rem = rem_quota[kp["title"]]
                        if rem <= 0:
                            continue
                        kp_pgs = sorted(int(p) for p in (kp.get("pages") or valid_pages) if int(p) > 0)
                        pages_str = "、".join(str(p) for p in kp_pgs)
                        ceil_note = f"，且严禁超前引用第 {max(kp_pgs)} 页之后的未学内容" if kp_pgs else ""
                        missing_lines.append(f"- 知识点「{kp['title']}」（对应页码：{pages_str}{ceil_note}）：还需补充 {rem} 道{TYPE_LABELS[k]}")
                    existing_hint = _avoidance_hint(k, batch_out, rejected_dup_stems)
                    missing_block = "\n".join(missing_lines)
                    messages = [
                        *messages[:2],
                        {
                            "role": "user",
                            "content": (
                                f"上一轮有题目未通过质检或查重（原因：{reasons}），目前还缺少 {remain_total} 道合格的{TYPE_LABELS[k]}。"
                                f"请严格仅为以下尚有缺口的知识点补充对应数量的题目：\n{missing_block}\n"
                                "请生成全新、互不重复的题目。"
                                f"{_retry_guidance()}仅输出 JSON。{existing_hint}"
                            ),
                        }
                    ]
            except (llm_mod.LLMUnavailable, CaseVerificationUnavailable):
                raise
            except Exception as exc:
                if type(exc).__name__ == "JobCancelled":
                    raise
                last_err = str(exc)
                if attempt + 1 < total_attempts:
                    if isinstance(exc, (ValueError, llm_mod.InvalidModelJSON)):
                        messages = _format_retry(messages)
                    continue

        if sum(rem_quota.values()) > 0 and batch_overflow:
            _assign_candidates(batch_overflow, track_template=False)

        if k in STRUCTURED_KINDS:
            generation_stats.append({"batch": b_idx + 1, **_batch_stats(k, batch_need, len(batch_out), started)})
            if last_err:
                all_rejected.append(last_err)
        elif last_err and not batch_out:
            notes.append(f"{TYPE_LABELS[k]}第 {b_idx + 1} 批生成失败：{last_err}")
            return
        shortfall = sum(rem_quota.values())
        if shortfall > 0:
            notes.append(_shortfall_note(k, shortfall, all_rejected, batch=b_idx + 1))
        if batch_out and callable(on_batch):
            on_batch(batch_out)

    # Only the model call runs on a worker. Keep validation, deduplication and
    # ORM callbacks on the owner thread. Each kind sees its own prior batches.
    queue = list(range(total_batches))
    if queue and callable(on_progress):
        on_progress(0, total_batches, f"正在按知识点配额生成题目（共 {total_batches} 批）…")
    pending_calls: dict[str, _QuotaCall] = {}
    with futures.ThreadPoolExecutor(max_workers=QUOTA_MAX_WORKERS) as pool:
        try:
            while queue or pending_calls:
                for idx in queue.copy():
                    if len(pending_calls) >= QUOTA_MAX_WORKERS:
                        break
                    kind = batches[idx][0]
                    if kind in pending_calls:
                        continue
                    messages, valid_pages = prepare(idx)
                    started = time.monotonic()
                    pending_calls[kind] = _QuotaCall(idx, messages, valid_pages, pool.submit(request, kind, messages), started)
                    queue.remove(idx)
                ready, _ = futures.wait(
                    [call.response for call in pending_calls.values()], return_when=futures.FIRST_COMPLETED,
                )
                kind = next(name for name, call in pending_calls.items() if call.response in ready)
                consume(*pending_calls.pop(kind))
                done = total_batches - len(queue) - len(pending_calls)
                if callable(on_progress):
                    on_progress(done, total_batches, f"已处理{TYPE_LABELS[kind]}（{done}/{total_batches} 批）")
        finally:
            for call in pending_calls.values():
                call.response.cancel()
    return {"questions": out, "summary": summary, "notes": notes, "requested": requested_total,
            **({"generation_stats": generation_stats} if generation_stats else {})}


def _sorted_questions(questions: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    order = {k: i for i, k in enumerate(TYPE_ORDER)}
    return sorted(questions, key=lambda q: (order.get(canonical_type(str(q.get("type") or "")), 9), int(q.get("page") or 0)))


def _point_titles(question: dict[str, Any]) -> list[str]:
    if question.get("graph_points"):
        return [str(p["title"]) for p in question["graph_points"]]
    return [str(p) for p in (question.get("knowledge_points") or [])]


def _blank_answers(question: dict[str, Any]) -> list[str]:
    answer = question.get("answer")
    if isinstance(answer, (list, tuple)):
        return [str(x).strip() for x in answer if str(x).strip()][:8]
    raw = str(answer or "").strip()
    return [s.strip() for s in re.split(r"[；;\r\n]+", raw) if s.strip()][:8] if raw else []


def _short_answer(question: dict[str, Any]) -> str:
    answer = question.get("answer")
    if isinstance(answer, (list, tuple)):
        return "\n".join(str(x).strip() for x in answer if str(x).strip())
    return str(answer or "").strip()


def answer_text(question: dict[str, Any]) -> str:
    """Human-readable answer formatting."""
    qtype = canonical_type(str(question.get("type") or ""))
    answer = question.get("answer")
    if qtype == "true_false":
        val = str(answer[0] if isinstance(answer, (list, tuple)) and answer else answer or "").strip().lower()
        if val in ("a", "true") or val in _TRUE_WORDS or answer is True:
            return "正确"
        if val in ("b", "false") or val in _FALSE_WORDS or answer is False:
            return "错误"
        return ""
    if qtype == "fill_blank":
        return "；".join(_blank_answers(question))
    if qtype == "short_answer":
        return _short_answer(question)
    if isinstance(answer, list):
        return "".join(str(a).upper() for a in answer)
    return str(answer or "").upper()


def xuexitong_answer(question: dict[str, Any]) -> str:
    """Format answer cell for Xuexitong 20-column Excel import."""
    qtype = canonical_type(str(question.get("type") or ""))
    answer = question.get("answer")
    if qtype == "true_false":
        if answer is True:
            return "A"
        if answer is False:
            return "B"
        val = str(answer[0] if isinstance(answer, (list, tuple)) and answer else answer or "").strip().lower()
        if val == "a" or val in _TRUE_WORDS:
            return "A"
        if val == "b" or val in _FALSE_WORDS:
            return "B"
        return ""
    if qtype == "multiple":
        return "".join(a.upper() for a in _letters(answer))
    if qtype == "fill_blank":
        return ""
    if qtype == "short_answer":
        return "A" if _short_answer(question) else ""
    letters = _letters(answer)
    return letters[0].upper() if letters else ""


def _xuexitong_difficulty(raw: Any) -> str:
    diff = str(raw or "").strip()
    return _DIFFICULTY_MAP.get(diff, diff if diff in ("易", "中", "难") else "")


def export_xuexitong_rows(
    questions: Sequence[dict[str, Any]],
    catalog_name: str = "",
    *,
    preserve_order: bool = False,
) -> list[list[str]]:
    """Convert questions into Xuexitong 20-column rows."""
    parts = [p.strip() for p in re.split(r"[/\\]+", str(catalog_name or "").strip()) if p.strip()]
    catalog = "/" + "/".join(parts) if parts else ""
    rows: list[list[str]] = [list(XUEXITONG_COLUMNS)]
    ordered = list(questions) if preserve_order else _sorted_questions(questions)
    for q in ordered:
        qtype = canonical_type(str(q.get("type") or ""))
        opt_cells = [""] * 8
        if qtype == "fill_blank":
            blanks = _blank_answers(q)
            for idx, val in enumerate(blanks[:8]):
                opt_cells[idx] = val
            opt_count = str(len(blanks)) if blanks else ""
        elif qtype == "short_answer":
            ref = _short_answer(q)
            if ref:
                opt_cells[0] = ref
                opt_count = "1"
            else:
                opt_count = ""
        elif qtype == "true_false":
            opt_cells[0], opt_cells[1], opt_count = "正确", "错误", "2"
        else:
            raw_opts_cell = q.get("options")
            opts_map: dict[str, Any] = raw_opts_cell if isinstance(raw_opts_cell, dict) else {}
            for idx, k in enumerate("abcdefgh"):
                opt_cells[idx] = str(opts_map.get(k) or "").strip()
            count = sum(1 for v in opt_cells if v)
            opt_count = str(count) if count else ""
        raw_tags = q.get("tags")
        tags_str = (
            "；".join(str(t).strip() for t in raw_tags if str(t).strip())
            if isinstance(raw_tags, (list, tuple))
            else str(raw_tags or "").strip()
        )
        rows.append(
            [
                catalog,
                TYPE_LABELS.get(qtype, ""),
                "",
                str(q.get("question") or ""),
                "",
                "",
                xuexitong_answer(q),
                str(q.get("explanation") or ""),
                _xuexitong_difficulty(q.get("difficulty")),
                "；".join(_point_titles(q)),
                tags_str,
                opt_count,
                *opt_cells,
            ]
        )
    return rows


def export_xuexitong_xlsx(
    questions: Sequence[dict[str, Any]],
    catalog_name: str = "",
    *,
    preserve_order: bool = False,
) -> bytes:
    """Export questions in Xuexitong 20-column .xlsx format."""
    return build_xlsx(
        export_xuexitong_rows(questions, catalog_name=catalog_name, preserve_order=preserve_order),
        sheet_name="课程题库",
        widths=XUEXITONG_WIDTHS,
        header_fill="D9EAD3",
    )


def export_exercises_xlsx(questions: Sequence[dict[str, Any]]) -> bytes:
    """Export questions in standard 10-column readable .xlsx format."""
    rows: list[list[str]] = [list(EXPORT_COLUMNS)]
    for q in _sorted_questions(questions):
        qtype = canonical_type(str(q.get("type") or ""))
        options = q.get("options") or {}
        judge = qtype == "true_false"
        no_opts = qtype in ("fill_blank", "short_answer")
        rows.append(
            [
                TYPE_LABELS.get(qtype, ""),
                str(q.get("question") or ""),
                *["" if no_opts or (judge and k in "cd") else str(options.get(k) or "") for k in "abcd"],
                answer_text(q),
                str(q.get("explanation") or ""),
                "；".join(_point_titles(q)),
                str(q.get("page") or ""),
            ]
        )
    return build_xlsx(rows, sheet_name="习题", widths=_EXPORT_WIDTHS, header_fill="D9EAD3")


def _fold_blank_lines(text: str) -> str:
    """Collapse blank lines inside stem/answer/explanation so Xuexitong smart import does not split one question."""
    return re.sub(r"\r?\n(?:\s*\r?\n)+", "\n", text).strip()


def _safe_smart_import_text(text: str) -> str:
    """Avoid phrasing that triggers Xuexitong smart-import field-split regexes ('答：', '要点：', etc.)."""
    s = _fold_blank_lines(text)
    s = s.replace("请回答：", "请说明：").replace("请回答:", "请说明:")
    s = s.replace("常见漏答：", "常见遗漏：").replace("常见漏答:", "常见遗漏:")
    s = s.replace("评分要点：", "评分标准：").replace("评分要点:", "评分标准:")
    s = re.sub(r"(?<=[\u4e00-\u9fff])答([：:])", r"说明\1", s)
    s = re.sub(r"要点([：:])", r"标准\1", s)
    return s


def _score_tag(raw: Any) -> str:
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return ""
    if val <= 0:
        return ""
    text = str(int(val)) if val == int(val) else f"{val:g}"
    return f"（{text}分）"


def export_xuexitong_txt(
    questions: Sequence[dict[str, Any]],
    *,
    preserve_order: bool = False,
    include_score: bool = False,
) -> str:
    """Export questions in Xuexitong smart-import TXT format (with difficulty, explanation, and KPs)."""
    ordered = list(questions) if preserve_order else _sorted_questions(questions)
    blocks: list[str] = []
    for idx, q in enumerate(ordered, 1):
        qtype = canonical_type(str(q.get("type") or ""))
        stem = _safe_smart_import_text(str(q.get("question") or ""))
        exp = _safe_smart_import_text(str(q.get("explanation") or ""))
        score = _score_tag(q.get("score")) if include_score else ""
        if qtype == "true_false":
            ans_word = "对" if xuexitong_answer(q) == "A" else "错"
            head = f"{idx}.【判断题】{stem}{score}" if score else f"{idx}.【判断题】{stem}（{ans_word}）"
            lines = [head, f"答案：{ans_word}"]
        elif qtype == "fill_blank":
            lines = [f"{idx}.【填空题】{stem}{score}", f"答案：{'；'.join(_blank_answers(q))}"]
        elif qtype == "short_answer":
            lines = [f"{idx}.【简答题】{stem}{score}", f"答案：{_safe_smart_import_text(_short_answer(q))}"]
        else:
            label = TYPE_LABELS.get(qtype, "单选题")
            raw_opts_txt = q.get("options")
            options_txt: dict[str, Any] = raw_opts_txt if isinstance(raw_opts_txt, dict) else {}
            lines = [f"{idx}.【{label}】{stem}{score}"]
            for k in "abcdefgh":
                val = _safe_smart_import_text(str(options_txt.get(k) or ""))
                if val:
                    lines.append(f"{k.upper()}. {val}")
            ans_letters = "".join(a.upper() for a in _letters(q.get("answer")))
            lines.append(f"答案：{ans_letters}")
        if exp:
            lines.append(f"解析：{exp}")
        diff = _xuexitong_difficulty(q.get("difficulty"))
        if diff:
            lines.append(f"难易程度：{diff}")
        pts = [p.strip() for p in _point_titles(q) if p.strip()]
        if pts:
            lines.append(f"知识点：{'；'.join(pts)}")
        blocks.append("\n".join(lines))
    return ("\n\n".join(blocks) + "\n") if blocks else ""


def export_xuexitong_docx(
    questions: Sequence[dict[str, Any]],
    *,
    preserve_order: bool = False,
    include_score: bool = False,
) -> bytes:
    """Export questions as Xuexitong Word smart-import .docx (one paragraph per line, blank lines between items)."""
    txt = export_xuexitong_txt(questions, preserve_order=preserve_order, include_score=include_score)
    paras: list[str] = []
    for line in txt.rstrip("\n").split("\n"):
        escaped = xml_escape(line)
        if escaped:
            paras.append(f'<w:p><w:r><w:t xml:space="preserve">{escaped}</w:t></w:r></w:p>')
        else:
            paras.append("<w:p/>")
    return build_docx_zip(paras)


def validate_xuexitong_export(questions: Sequence[dict[str, Any]], *, preserve_order: bool = False) -> dict[str, Any]:
    """Deterministic pre-export check before downloading Xuexitong packages."""
    ordered = list(questions) if preserve_order else _sorted_questions(questions)
    errors: list[str] = []
    warnings: list[str] = []
    for idx, q in enumerate(ordered, 1):
        qtype = canonical_type(str(q.get("type") or ""))
        stem = str(q.get("question") or "").strip()
        if qtype not in TYPE_ORDER:
            errors.append(f"第 {idx} 题题型不支持（{qtype}）")
            continue
        if len(stem) < 4:
            errors.append(f"第 {idx} 题题干过短")
        else:
            stem_issue = check_stem_self_contained(stem)
            if stem_issue:
                warnings.append(f"第 {idx} 题可能不完整：{stem_issue}")
        if qtype in ("single", "multiple"):
            raw_opts_val = q.get("options")
            options_val: dict[str, Any] = raw_opts_val if isinstance(raw_opts_val, dict) else {}
            present = [k for k in "abcdefgh" if str(options_val.get(k) or "").strip()]
            expected = list("abcdefgh"[: len(present)])
            if len(present) < 2 or present != expected:
                errors.append(f"第 {idx} 题缺少有效选项（仅有 {','.join(k.upper() for k in present) or '无'}）")
            letters = _letters(q.get("answer"))
            if qtype == "single" and len(letters) != 1:
                errors.append(f"第 {idx} 题单选题答案不合法")
            if qtype == "multiple" and len(letters) < 2:
                errors.append(f"第 {idx} 题多选题答案少于两个")
            if not set(letters) <= set(present):
                errors.append(f"第 {idx} 题答案超出已有选项范围")
        elif qtype == "true_false":
            if xuexitong_answer(q) not in ("A", "B"):
                errors.append(f"第 {idx} 题判断题答案必须为正确或错误")
        elif qtype == "fill_blank":
            if not _BLANK_MARKER_RE.search(stem):
                warnings.append(f"第 {idx} 题填空题题干建议包含下划线空位 ____")
            if not _blank_answers(q):
                errors.append(f"第 {idx} 题填空题答案为空")
        elif qtype == "short_answer":
            ans = _short_answer(q)
            if not ans:
                errors.append(f"第 {idx} 题简答题参考答案为空")
            elif len(ans) < 20:
                warnings.append(f"第 {idx} 题简答题参考答案偏短（{len(ans)} 字，建议至少 20 字）")
        if qtype != "short_answer":
            exp_text = str(q.get("explanation") or "").strip()
            if not exp_text:
                warnings.append(f"第 {idx} 题缺少答案解析")
            else:
                ans_norm = xuexitong_answer(q).lower() if qtype == "true_false" else q.get("answer")
                exp_issue = check_explanation_clean(exp_text, canon_type=qtype, answer=ans_norm)
                if exp_issue == "答案解析过于简略" or (exp_issue is None and len(exp_text) < 12):
                    warnings.append(f"第 {idx} 题答案解析偏简略（仅 {len(exp_text)} 字）")
                elif exp_issue:
                    warnings.append(f"第 {idx} 题解析异常：{exp_issue}")
            raw_opts_py = q.get("options")
            opts_dict: dict[str, str] = (
                {str(k): str(v) for k, v in raw_opts_py.items()} if isinstance(raw_opts_py, dict) else {}
            )
            ans_for_py = xuexitong_answer(q).lower() if qtype == "true_false" else q.get("answer")
            py_issue = verify_python_objective_question(stem, qtype, opts_dict, ans_for_py)
            if py_issue:
                warnings.append(f"第 {idx} 题答案疑有误：{py_issue}")

    txt = export_xuexitong_txt(ordered, preserve_order=True)
    blocks = [b.strip() for b in txt.split("\n\n") if b.strip()]
    nums: list[int] = []
    for b in blocks:
        m = re.match(r"^(\d+)\.【(单选题|多选题|判断题|填空题|简答题)】", b)
        if not m:
            errors.append(f"导出文本格式异常：{b[:40]}")
            continue
        nums.append(int(m.group(1)))
        if not re.search(r"^答案：.+$", b, re.M):
            errors.append(f"导出文本第 {m.group(1)} 题缺少「答案：」行")
    if nums != list(range(1, len(ordered) + 1)):
        errors.append("导出文本题号不连续")
    return {"ok": not errors, "total": len(ordered), "errors": errors, "warnings": warnings}


def _format_question_for_explanation(no: int, q: dict[str, Any]) -> str:
    """Only project public fields. Compare the proposed answer locally afterwards."""
    raw_kind = str(q.get("type") or q.get("kind") or "").strip().lower()
    canon = canonical_type(raw_kind)
    label = TYPE_LABELS.get(canon, "编程题" if raw_kind in {"python", "fill_code", "debug", "design"} else raw_kind or "试题")
    coding_sub = str(q.get("coding_type") or "").strip()
    if coding_sub:
        label = f"{label}（{coding_sub}）"
    lines = [f"【第 {no} 题 · {label}】"]
    title = str(q.get("title") or "").strip()
    if title:
        lines.append(f"标题：{title}")
    stem = str(q.get("question") or q.get("prompt") or "").strip()
    lines.append(f"题干：\n{stem}")
    options = q.get("options")
    if isinstance(options, dict) and options:
        opt_lines = [f"{k.upper()}. {options[k]}" for k in "abcdefgh" if isinstance(options.get(k), str)]
        if opt_lines:
            lines.append("选项：\n" + "\n".join(opt_lines))
    elif isinstance(options, list) and options:
        opt_lines = [f"{chr(65 + i)}. {v}" for i, v in enumerate(options[:8]) if isinstance(v, str)]
        if opt_lines:
            lines.append("选项：\n" + "\n".join(opt_lines))
    kps = [p.strip() for p in (q.get("knowledge_points") or []) if isinstance(p, str) and p.strip()]
    if kps:
        lines.append("关联知识点：" + "、".join(kps[:3]))
    return "\n".join(lines)


def _agrees_with_private_key(canon: str, question: dict[str, Any], proposed: Any) -> bool:
    if not isinstance(proposed, str) or not proposed.strip():
        return False
    if canon == "fill_blank":
        return _blank_answers(question) == [proposed.strip()]
    if canon in {"single", "multiple"}:
        raw = question.get("answer")
        keys = list(raw) if isinstance(raw, (list, tuple, str)) else []
        if not keys or not all(isinstance(k, str) and re.fullmatch("[a-hA-H]", k) for k in keys):
            return False
        letters = _letters(keys)
        if len(letters) != len(keys) or (len(letters) == 1) != (canon == "single"):
            return False
        options = question.get("options")
        if isinstance(options, list):
            options = dict(zip("abcdefgh", options, strict=False))
        if not isinstance(options, dict) or not all(k in options and isinstance(options[k], str) for k in letters):
            return False
    if canon in {"single", "multiple", "true_false"}:
        answer = xuexitong_answer({**question, "type": canon})
        return bool(answer) and proposed.strip().upper() == answer
    return False


def generate_question_explanations(
    questions: Sequence[dict[str, Any]],
    llm: llm_mod.LLMClient,
    *,
    pages: Sequence[dict[str, Any]] = (),
    model: str | None = None,
) -> dict[str, Any]:
    """Generate or rewrite clean student-facing explanations for already-verified questions."""
    flags: dict[int, str] = {
        idx: "此题无法独立核对答案，请教师检查原解析。"
        for idx, q in enumerate(questions, start=1)
        if canonical_type(str(q.get("type") or q.get("kind") or "")) not in CORE_TYPES
    }
    if len(flags) == len(questions):
        return {"explanations": {}, "flags": flags, "rejected": []}
    formatted = "\n\n".join(
        _format_question_for_explanation(idx, q) for idx, q in enumerate(questions, start=1) if idx not in flags
    )
    notes = build_context(pages, max_chars=8000) if pages else "（请仅依据题干和选项求解）"
    user_prompt = prompts.PROMPT_EXERCISE_EXPLANATION_USER.format(questions=formatted, notes=notes)
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": prompts.PROMPT_EXERCISE_EXPLANATION_SYSTEM},
        {"role": "user", "content": user_prompt},
    ]
    raw_data, _usage = llm.chat_json(
        messages,
        model=model,
        task="review",
        temperature=0.2,
    )
    data = extract_json_payload(raw_data) if isinstance(raw_data, str) else raw_data
    items = data.get("explanations") if isinstance(data, dict) else (data if isinstance(data, list) else None)
    if not isinstance(items, list):
        raise ValueError("解析生成结果缺少 explanations 数组")

    explanations: dict[int, str] = {}
    rejected: list[str] = []
    for entry in items:
        if not isinstance(entry, dict):
            continue
        no = entry.get("no")
        if type(no) is not int or not 1 <= no <= len(questions) or no in flags:
            continue
        if no in explanations:
            explanations.pop(no)
            flags[no] = "同一题号返回多份解析，请教师核对。"
            continue
        flag = str(entry.get("flag") or "ok").strip().lower()
        if flag != "ok":
            reason = str(entry.get("flag_reason") or "题干与标准答案存在矛盾").strip()[:200]
            flags[no] = reason
            continue
        q = questions[no - 1]
        canon = canonical_type(str(q.get("type") or q.get("kind") or ""))
        if not _agrees_with_private_key(canon, q, entry.get("proposed_answer")):
            flags[no] = "独立求解与原答案未能核对一致，请教师检查。"
            continue
        ans = q.get("answer")
        if canon == "true_false":
            x_ans = xuexitong_answer({**q, "type": canon}).lower()
            ans = x_ans if x_ans in {"a", "b"} else ans
        cleaned = clean_explanation(entry.get("explanation"))
        if not cleaned:
            rejected.append(f"第 {no} 题解析为空")
            continue
        issue = check_explanation_clean(cleaned, canon_type=canon, answer=ans)
        if issue:
            rejected.append(f"第 {no} 题：{issue}")
            continue
        explanations[no] = cleaned[:2000]
    return {"explanations": explanations, "flags": flags, "rejected": rejected}


def ai_edit_objective_question(
    current: dict[str, Any],
    instruction: str,
    llm: llm_mod.LLMClient,
    *,
    page_text: str = "",
    valid_pages: set[int] | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Revise one existing objective question per teacher's natural-language instruction (in-memory only)."""
    clean_inst = str(instruction or "").strip()
    if not clean_inst:
        raise ValueError("请输入修改要求")
    canon = canonical_type(str(current.get("type") or ""))
    if canon not in CORE_TYPES:
        raise ValueError("目前仅支持对单选、多选、判断、填空题进行 AI 修改")

    kind_label = TYPE_LABELS[canon]
    fmt_hint = {
        "single": '{"question":"题干","options":{"a":"...","b":"...","c":"...","d":"..."},"answer":"a","difficulty":"易|中|难","explanation":"解析"}',
        "multiple": '{"question":"题干","options":{"a":"...","b":"...","c":"...","d":"..."},"answer":["a","c"],"difficulty":"易|中|难","explanation":"解析"}',
        "true_false": '{"question":"陈述句题干","answer":"a","difficulty":"易|中|难","explanation":"解析"}（a=正确，b=错误）',
        "fill_blank": '{"question":"含且仅含一个 ____ 空位的题干","answer":["标准答案"],"difficulty":"易|中|难","explanation":"解析"}',
    }[canon]
    fill_rule = (
        "\n填空题必须仅含 1 个 ____ 空位且为单个简短标准答案，严禁在题干中列举多个候选项伪装成选择题。"
        if canon == "fill_blank"
        else ""
    )
    system_msg = (
        f"你是高校课程命题专家，请严格按教师要求修改下面这道已有习题，保持题型不变（{kind_label}），"
        "确保事实准确、题干自洽且不出现「第X页/讲义/PPT」等字样；若涉及 Python 代码执行，务必先核验准确输出再给答案与解析。"
        f"{fill_rule}\n"
        f"只输出一个合法 JSON 对象，不要输出任何额外说明或 Markdown 代码块，格式：{fmt_hint}"
    )
    payload_preview: dict[str, Any] = {
        "type": canon,
        "question": str(current.get("question") or "").strip(),
        "options": {
            k: v for k, v in current["options"].items() if k in ("a", "b", "c", "d") and isinstance(v, str)
        } if isinstance(current.get("options"), dict) else {},
        "difficulty": _xuexitong_difficulty(current.get("difficulty")) or "中",
        "knowledge_points": [p for p in (current.get("knowledge_points") or []) if isinstance(p, str)],
    }
    user_parts = [
        f"【当前原题（{kind_label}）】\n{json.dumps(payload_preview, ensure_ascii=False)}",
        f"【教师修改要求】\n{clean_inst}",
    ]
    if page_text.strip():
        user_parts.append(f"【对应课件讲稿参考】\n{page_text.strip()[:2000]}")
    messages = [
        {"role": "system", "content": system_msg},
        {"role": "user", "content": "\n\n".join(user_parts)},
    ]

    raw_data, _usage = llm.chat_json(messages, model=model, task="review", temperature=0.4)
    parsed = extract_json_payload(raw_data) if isinstance(raw_data, str) else raw_data
    if isinstance(parsed, dict) and "question" not in parsed and isinstance(parsed.get("questions"), list) and parsed["questions"]:
        parsed = parsed["questions"][0]
    pages_pool = set(valid_pages or ())
    cur_page = int(current.get("page") or 0)
    if cur_page > 0:
        pages_pool.add(cur_page)
    if isinstance(parsed, dict):
        parsed.setdefault("page_number", cur_page or (min(pages_pool) if pages_pool else 1))
        parsed.setdefault("knowledge_points", payload_preview["knowledge_points"])
        parsed.setdefault("difficulty", payload_preview["difficulty"])

    normalized, reason = normalize_question(parsed, canon, pages_pool or {1}, single_blank_only=True)
    if normalized is None:
        raise ValueError(f"AI 改写结果未通过格式校验：{reason}")
    if not normalized.get("difficulty"):
        normalized["difficulty"] = payload_preview["difficulty"]
    return normalized
