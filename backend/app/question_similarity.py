"""Pure-stdlib question fingerprinting, pseudo-choice fill detection, and cross-kind near-duplicate matching.

Kept as a leaf module with zero application imports so both Course Studio authoring and student practice
runtime can share identical similarity semantics without creating import cycles.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from difflib import SequenceMatcher
import re
from typing import Any

_TYPE_ALIASES: dict[str, str] = {
    "single": "single",
    "single_choice": "single",
    "multiple": "multiple",
    "multiple_choice": "multiple",
    "true_false": "true_false",
    "judge": "true_false",
    "boolean": "true_false",
    "fill_blank": "fill_blank",
    "blank": "fill_blank",
    "fill": "fill_blank",
    "short_answer": "short_answer",
    "short": "short_answer",
}

_SQUEEZE_RE = re.compile(r"[\s，,。.；;：:、！!？?（）()《》“”\"'‘’\-—·]+")
_BLANK_MARKER_RE = re.compile(r"_{2,}|(?<![A-Za-z0-9_])[（(]\s*[)）]|【\s*】")

SAME_KIND_DUP_RATIO = 0.84
CROSS_KIND_DUP_RATIO = 0.90
SAME_KIND_BIGRAM_RATIO = 0.62
CROSS_KIND_BIGRAM_RATIO = 0.78
_DEDUP_MIN_LEN = 10
_CROSS_KIND_MIN_LEN = 14
_STEM_BOILERPLATE_RE = re.compile(
    r"下列关于|以下关于|关于|说法正确的是|说法错误的是|描述正确的是|描述错误的是|"
    r"叙述正确的是|叙述错误的是|正确的是|错误的是|下列哪项|以下哪项|哪一项|"
    r"下列说法中|以下说法中|下列说法|以下说法|叙述中|属于|的是"
)
_DEDUP_PARTICLES_RE = re.compile(r"[的和与及在中对将把被了]")

_CODE_TOKEN_RE = re.compile(
    r"//|\*\*|==|!=|<=|>=|\+=|-=|\*=|/=|\d+[a-zA-Z_][a-zA-Z0-9_]*|\d+(?:\.\d+)?|[+\-*/%<>=#]|[a-zA-Z_][a-zA-Z0-9_]*"
)
_GENERIC_EN_TOKENS = frozenset({"python", "true", "false", "a", "b", "c", "d"})
_NEGATION_RE = re.compile(r"不包括|不属于|不正确|错误的是|不是|不能|不可以|不会|无需|不符合|不合法|不具有")
_GENERIC_ANSWER_VALUES = frozenset(
    {"", "a", "b", "c", "d", "0", "1", "2", "true", "false", "none", "正确", "错误", "对", "错", "是", "否"}
)
_CN_BOILERPLATE_RE = re.compile(
    r"在\s*Python\s*中|Python\s*中|下列|以下|下面|如下|哪一个|哪个|哪项|哪一项|其中|里面|当中|的是|说法中|表述中|四个|三个|五个|几个|若干个|选项中|选项|名称|请问|关于"
)
_CN_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")

_PSEUDO_CHOICE_LEAD_RE = re.compile(
    r"(?:下列|以下|下面|如下)(?:这)?(?:[三四五六3456]个|几个|若干个|一组)?(?:选项|名称|变量名?|标识符|语句|表达式|代码|写法|数据类型|函数|关键字|保留字|对象|说法|值|字符|符号|元素|项目)?"
    r"|(?:这|给定|给出)(?:[三四五六3456]个|几个)(?:选项|名称|变量名?|标识符|语句|表达式|代码|写法|数据类型|函数|关键字|保留字|对象|说法|值|字符|符号|元素|项目)"
)
_PSEUDO_CHOICE_EXPLICIT_COUNT_RE = re.compile(r"(?:下列|以下|下面|如下|这|给定|给出)[三四五六3456]个")
_PSEUDO_CHOICE_PICK_RE = re.compile(
    r"(?:其中|里面|当中|中|里).*?(?:唯一)?(?:符合|合法|正确|错误|非法|不合法|不符合|属于|不属于|有效|无效|能作为|不能作为|可以作为|不可以作为|是合法|不是合法|为合法|不为合法).*?(?:的是|为|是)\s*_{2,}"
    r"|(?:其中|里面|当中)(?:哪一个|哪个|符合|合法|正确|错误|非法|不合法|不符合|属于|不属于).*?_{2,}"
)
_INLINE_ENUM_SEGMENT_RE = re.compile(r"[^。！？?\n；;：:]{3,160}")
_CODE_LITERAL_BRACKETS_RE = re.compile(r"\[[^\]\n]*\]|\([^)\n]*\)|\{[^}\n]*\}")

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
_OUTPUT_QUESTION_RE = re.compile(r"输出结果|运行结果|打印结果|显示结果|输出(?:为|是)|的值(?:为|是|等于)|计算结果(?:为|是|等于)")


def _squeeze(text: str) -> str:
    return _SQUEEZE_RE.sub("", text or "").lower()


def canonical_type(kind: str) -> str:
    """Map alias question types to canonical internal type keys."""
    return _TYPE_ALIASES.get(str(kind or "").strip().lower(), str(kind or "").strip().lower())


def stem_key(stem: str) -> str:
    """Normalized deduplication key for question stems."""
    return _squeeze(stem)


def _code_signature(stem: str) -> frozenset[str]:
    stripped = _BLANK_MARKER_RE.sub(" ", stem or "")
    tokens = {
        tok.lower()
        for tok in _CODE_TOKEN_RE.findall(stripped)
        if tok.lower() not in _GENERIC_EN_TOKENS
    }
    return frozenset(tokens)


def _has_negation(stem: str) -> bool:
    return bool(_NEGATION_RE.search(stem or ""))


def _dedup_text(stem: str) -> str:
    return _squeeze(_BLANK_MARKER_RE.sub("", stem or ""))


def _dedup_bigrams(text: str) -> frozenset[str]:
    """Order-insensitive CJK 2-grams + ASCII tokens after stripping boilerplate and particles."""
    stripped = _DEDUP_PARTICLES_RE.sub("", _STEM_BOILERPLATE_RE.sub("", _dedup_text(text)))
    grams: set[str] = set()
    for tok in re.findall(r"[a-z0-9_]{2,}", stripped):
        grams.add(tok)
    cjk = "".join(re.findall(r"[\u4e00-\u9fff]", stripped))
    for i in range(max(0, len(cjk) - 1)):
        grams.add(cjk[i : i + 2])
    return frozenset(grams)


def _norm_candidate_item(text: str) -> str:
    cleaned = str(text or "").strip().strip("`\"'“”‘’()（）[]【】")
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lower()
    return cleaned


def _extract_inline_candidate_items(stem: str) -> list[str]:
    """Extract inline enumerated candidate items (e.g. '2var、my var、_name、if') outside code brackets."""
    sanitized = _CODE_LITERAL_BRACKETS_RE.sub(" ", stem or "")
    best: list[str] = []
    for seg in _INLINE_ENUM_SEGMENT_RE.findall(sanitized):
        if "、" in seg:
            raw_parts = seg.split("、")
        elif seg.count(",") >= 2 or seg.count("，") >= 2:
            raw_parts = re.split(r"[,，]", seg)
        else:
            continue
        items: list[str] = []
        for idx, part in enumerate(raw_parts):
            chunk = part.strip()
            if idx == 0:
                chunk = re.sub(
                    r"^.*?(?:如|为|有|是|名称|变量名?|标识符|选项|语句|表达式|代码|写法|函数|关键字|保留字|值|元素)\s*",
                    "",
                    chunk,
                )
            if idx == len(raw_parts) - 1:
                chunk = re.sub(r"(?:[,，\s]*(?:中|里|之中|当中|其中|这).*)$", "", chunk)
            norm = _norm_candidate_item(chunk)
            if 1 <= len(norm) <= 32:
                items.append(norm)
        unique_items = list(dict.fromkeys(items))
        if len(unique_items) >= 3 and len(unique_items) > len(best):
            best = unique_items
    return best


def is_pseudo_choice_fill(stem: str, answer: Any) -> bool:
    """Reject fill-in-the-blank questions that disguise a 3-4 option MCQ inside the stem."""
    text = (stem or "").strip()
    if not text or not _PSEUDO_CHOICE_LEAD_RE.search(text) or not _PSEUDO_CHOICE_PICK_RE.search(text):
        return False
    listed = _extract_inline_candidate_items(text)
    if len(listed) < 3:
        return False
    ans_list = answer if isinstance(answer, (list, tuple)) else [answer]
    norm_answers = {_norm_candidate_item(str(a)) for a in ans_list if _norm_candidate_item(str(a))}
    if norm_answers and (norm_answers & set(listed)):
        return True
    return bool(_PSEUDO_CHOICE_EXPLICIT_COUNT_RE.search(text))


def _cn_bigrams(text: str) -> frozenset[str]:
    stripped = _BLANK_MARKER_RE.sub(" ", text or "")
    stripped = _CN_BOILERPLATE_RE.sub(" ", stripped)
    grams: set[str] = set()
    for run in _CN_RUN_RE.findall(stripped):
        if len(run) >= 2:
            for i in range(len(run) - 1):
                grams.add(run[i : i + 2])
    return frozenset(grams)


def _bigram_overlap(a: frozenset[str], b: frozenset[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def _bigram_jaccard(a: frozenset[str], b: frozenset[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _normalize_option_values(options: Any) -> list[str]:
    if isinstance(options, dict):
        return [str(v).strip() for v in options.values() if str(v).strip()]
    if isinstance(options, (list, tuple)):
        return [str(v).strip() for v in options if str(v).strip()]
    return []


def _resolve_answer_key(kind: str, options: Any, answer: Any) -> str:
    canon = canonical_type(kind)
    if canon == "true_false" or isinstance(answer, bool):
        return ""
    if canon == "single":
        if isinstance(options, dict):
            raw = str(answer or "").strip().lower()
            if raw in options:
                return _norm_candidate_item(str(options[raw]))
        if isinstance(answer, (list, tuple)) and answer:
            return _norm_candidate_item(str(answer[0]))
        return _norm_candidate_item(str(answer or ""))
    if canon == "multiple":
        vals: list[str] = []
        raw_list = list(answer) if isinstance(answer, (list, tuple)) else [answer]
        for item in raw_list:
            key = str(item or "").strip().lower()
            if isinstance(options, dict) and key in options:
                norm = _norm_candidate_item(str(options[key]))
            else:
                norm = _norm_candidate_item(str(item or ""))
            if norm:
                vals.append(norm)
        return "|".join(sorted(set(vals)))
    if canon == "fill_blank":
        if isinstance(answer, (list, tuple)):
            first = next((str(x).strip() for x in answer if str(x).strip()), "")
            return _norm_candidate_item(first)
        return _norm_candidate_item(str(answer or ""))
    return ""


def _is_generic_answer(answer_key: str) -> bool:
    if not answer_key:
        return True
    if answer_key in _GENERIC_ANSWER_VALUES:
        return True
    return len(answer_key) == 1 and answer_key.isdigit()


def _has_concrete_code_block(stem: str) -> bool:
    """Return True when stem tests executing/evaluating concrete code rather than pure rule/identifier picking."""
    if "\n" in (stem or "") and _CONCRETE_SNIPPET_RE.search(stem or ""):
        return True
    if _OUTPUT_QUESTION_RE.search(stem or "") and _CODE_TOKEN_RE.search(stem or ""):
        return True
    return bool(
        re.search(r"==|!=|<=|>=|\+=|-=|\*=|/=|[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S|[A-Za-z_][A-Za-z0-9_]*\([^)]*\)", stem or "")
    )


@dataclass(frozen=True)
class QuestionFingerprint:
    stem: str
    kind: str
    title: str
    stem_key: str
    has_negation: bool
    stem_code_tokens: frozenset[str]
    stem_core_tokens: frozenset[str]
    all_code_tokens: frozenset[str]
    cn_bigrams: frozenset[str]
    stem_cn_bigrams: frozenset[str]
    answer_key: str
    answer_tokens: frozenset[str]
    option_items: frozenset[str]
    has_code_block: bool
    structure_key: tuple[str, ...] = ()


def _program_key(source: str) -> str:
    """Ignore comments and formatting, preserving whitespace in string literals."""
    if len(source) <= 4000:
        try:
            return ast.dump(ast.parse(source))
        except (SyntaxError, ValueError, OverflowError, RecursionError):
            pass
    return source.strip()


def _structure_key(kind: str, structure: Any) -> tuple[str, ...]:
    """Ignore random block IDs, presentation order, and program labels."""
    if not isinstance(structure, dict):
        return ()
    context = (_program_key(str(structure["setup"])),) if "setup" in structure else ()
    if kind == "code_order" and isinstance(structure.get("blocks"), list):
        codes = sorted(str(row.get("code", "")).rstrip() for row in structure["blocks"] if isinstance(row, dict))
        return (*context, *codes)
    if kind == "code_input" and isinstance(structure.get("code"), str):
        return (*context, _program_key(structure["code"]), str(structure.get("goal")))
    if kind == "code_compare" and isinstance(structure.get("programs"), dict) and isinstance(structure.get("input"), dict):
        spec = structure["input"]
        domain = [str(spec.get("type"))]
        if domain[0] != "string":
            domain.extend((str(spec.get("min", -10000)), str(spec.get("max", 10000))))
        if domain[0] in ("string", "integer_list"):
            limit = 100 if domain[0] == "string" else 20
            domain.extend((str(spec.get("min_length", 0)), str(spec.get("max_length", limit))))
        programs = sorted(_program_key(str(source)) for source in structure["programs"].values())
        return (*domain, *context, *programs)
    return ()


def question_fingerprint(
    stem: str,
    kind: str = "",
    *,
    title: str = "",
    options: Any = None,
    answer: Any = None,
    structure: Any = None,
) -> QuestionFingerprint:
    """Build a compact content fingerprint combining stem, title, options, and resolved answer."""
    clean_stem = str(stem or "").strip()
    clean_title = str(title or "").strip()
    canon = canonical_type(kind)
    opt_vals = _normalize_option_values(options)
    stem_tokens = _code_signature(clean_stem)
    opt_tokens: set[str] = set()
    for val in opt_vals:
        opt_tokens.update(_code_signature(val))
    ans_key = _resolve_answer_key(canon, options, answer)
    ans_tokens = _code_signature(ans_key) if ans_key else frozenset()
    all_tokens = frozenset(stem_tokens | opt_tokens | ans_tokens)

    if opt_vals and canon in {"single", "multiple"}:
        cand_items = frozenset(_norm_candidate_item(v) for v in opt_vals if _norm_candidate_item(v))
        stem_core = stem_tokens
    else:
        inline_items = _extract_inline_candidate_items(clean_stem)
        cand_items = frozenset(inline_items)
        inline_tokens: set[str] = set()
        for item in inline_items:
            inline_tokens.update(_code_signature(item))
        stem_core = frozenset(stem_tokens - inline_tokens)

    stem_cn = _cn_bigrams(clean_stem)
    full_cn = _cn_bigrams(f"{clean_title} {clean_stem}") if clean_title else stem_cn
    return QuestionFingerprint(
        stem=clean_stem,
        kind=canon,
        title=clean_title,
        stem_key=stem_key(clean_stem),
        has_negation=_has_negation(clean_stem),
        stem_code_tokens=stem_tokens,
        stem_core_tokens=stem_core,
        all_code_tokens=all_tokens,
        cn_bigrams=full_cn,
        stem_cn_bigrams=stem_cn,
        answer_key=ans_key,
        answer_tokens=ans_tokens,
        option_items=cand_items,
        has_code_block=_has_concrete_code_block(clean_stem),
        structure_key=_structure_key(canon, structure),
    )


def _has_stem_core_conflict(fp1: QuestionFingerprint, fp2: QuestionFingerprint, *, same_kind: bool) -> bool:
    if fp1.stem_core_tokens == fp2.stem_core_tokens:
        return False
    if same_kind:
        return True
    # Cross-kind: allow tokens to migrate between one question's stem and the other's resolved answer.
    return bool(
        (fp1.stem_core_tokens - fp2.stem_core_tokens - fp2.answer_tokens)
        or (fp2.stem_core_tokens - fp1.stem_core_tokens - fp1.answer_tokens)
    )


def is_near_duplicate_stem(
    candidate_stem: str,
    existing_stem: str,
    *,
    same_kind: bool = True,
    candidate_answer: str = "",
    existing_answer: str = "",
) -> bool:
    """Detect exact or near-duplicate stems (sequence, 2-gram, and stem+answer) while guarding code and polarity."""
    k1 = stem_key(candidate_stem)
    k2 = stem_key(existing_stem)
    if not k1 or not k2:
        return False
    if k1 == k2:
        return True

    d1 = _dedup_text(candidate_stem)
    d2 = _dedup_text(existing_stem)
    if not d1 or not d2:
        return False
    if d1 == d2:
        return True

    min_len = _DEDUP_MIN_LEN if same_kind else _CROSS_KIND_MIN_LEN
    if min(len(d1), len(d2)) < min_len:
        return False

    if _has_negation(candidate_stem) != _has_negation(existing_stem):
        return False

    sig1, sig2 = _code_signature(candidate_stem), _code_signature(existing_stem)
    if (sig1 or sig2) and sig1 != sig2:
        return False

    if not same_kind and candidate_answer and existing_answer:
        ca, ea = _norm_candidate_item(candidate_answer), _norm_candidate_item(existing_answer)
        if ca != ea and _bigram_jaccard(_dedup_bigrams(candidate_answer), _dedup_bigrams(existing_answer)) < 0.5:
            return False

    threshold = SAME_KIND_DUP_RATIO if same_kind else CROSS_KIND_DUP_RATIO
    max_len = max(len(d1), len(d2))
    if min(len(d1), len(d2)) / max_len >= threshold and SequenceMatcher(None, d1, d2).ratio() >= threshold:
        return True

    g1, g2 = _dedup_bigrams(candidate_stem), _dedup_bigrams(existing_stem)
    bg_thresh = SAME_KIND_BIGRAM_RATIO if same_kind else CROSS_KIND_BIGRAM_RATIO
    stem_jac = _bigram_jaccard(g1, g2)
    if min(len(g1), len(g2)) >= 6 and stem_jac >= bg_thresh:
        return True

    if same_kind and candidate_answer and existing_answer and stem_jac >= 0.45:
        ag1 = _dedup_bigrams(candidate_stem + " " + candidate_answer)
        ag2 = _dedup_bigrams(existing_stem + " " + existing_answer)
        if min(len(ag1), len(ag2)) >= 6 and _bigram_jaccard(ag1, ag2) >= 0.76:
            return True

    return False


def is_near_duplicate_question(fp1: QuestionFingerprint, fp2: QuestionFingerprint) -> bool:
    """Detect same-kind and cross-kind near-duplicates using stem, title, options, and answer."""
    if fp1.structure_key or fp2.structure_key:
        return fp1.kind == fp2.kind and fp1.structure_key == fp2.structure_key
    if not fp1.stem_key or not fp2.stem_key:
        return False
    if fp1.stem_key == fp2.stem_key:
        return True

    # Never collapse opposite-polarity questions (e.g., "符合规则的是" vs "不符合规则的是").
    if fp1.has_negation != fp2.has_negation:
        return False

    same_kind = bool(fp1.kind and fp2.kind and fp1.kind == fp2.kind) or not fp1.kind or not fp2.kind
    ans1 = "" if _is_generic_answer(fp1.answer_key) else fp1.answer_key
    ans2 = "" if _is_generic_answer(fp2.answer_key) else fp2.answer_key
    if is_near_duplicate_stem(
        fp1.stem,
        fp2.stem,
        same_kind=same_kind,
        candidate_answer=ans1,
        existing_answer=ans2,
    ):
        return True

    same_specific_answer = bool(
        fp1.answer_key and fp1.answer_key == fp2.answer_key and not _is_generic_answer(fp1.answer_key)
    )
    core_conflict = _has_stem_core_conflict(fp1, fp2, same_kind=same_kind)

    # Rule 2: Candidate/option set overlap (catches MCQ vs pseudo-fill and 1-distractor-swapped MCQs).
    if len(fp1.option_items) >= 3 and len(fp2.option_items) >= 3:
        shared_opts = fp1.option_items & fp2.option_items
        min_opts = min(len(fp1.option_items), len(fp2.option_items))
        if same_specific_answer and len(shared_opts) >= 3 and not (fp1.has_code_block and fp2.has_code_block):
            return True
        if not core_conflict and (
            len(shared_opts) >= 3
            or (same_specific_answer and len(shared_opts) >= 2 and (len(shared_opts) / min_opts) >= 0.5)
        ):
            if same_specific_answer or _bigram_overlap(fp1.cn_bigrams, fp2.cn_bigrams) >= 0.35:
                return True

    # Rule 3: Combined stem+options code/identifier token overlap (for non-code-execution rule/selection items).
    if not (fp1.has_code_block and fp2.has_code_block) and (not core_conflict or same_specific_answer):
        t1, t2 = fp1.all_code_tokens, fp2.all_code_tokens
        if len(t1) >= 3 and len(t2) >= 3:
            inter = t1 & t2
            if len(inter) >= 3:
                ov = len(inter) / min(len(t1), len(t2))
                jac = len(inter) / len(t1 | t2)
                if ov >= 0.70 and jac >= 0.50:
                    if same_specific_answer or _bigram_overlap(fp1.cn_bigrams, fp2.cn_bigrams) >= 0.45:
                        return True

    # Rule 4: Same specific resolved answer + high Chinese concept overlap (e.g. MCQ vs fill-blank on same fact).
    if same_specific_answer and not core_conflict:
        if len(fp1.stem_cn_bigrams) >= 4 and len(fp2.stem_cn_bigrams) >= 4:
            stem_ov = _bigram_overlap(fp1.stem_cn_bigrams, fp2.stem_cn_bigrams)
            stem_jac = _bigram_jaccard(fp1.stem_cn_bigrams, fp2.stem_cn_bigrams)
            full_ov = _bigram_overlap(fp1.cn_bigrams, fp2.cn_bigrams)
            if (stem_ov >= 0.65 and stem_jac >= 0.42) or (stem_ov >= 0.55 and full_ov >= 0.60):
                return True

    # Rule 5: Nearly identical non-code rule-selection prompt (even with fresh example identifiers).
    if not core_conflict and not fp1.has_code_block and not fp2.has_code_block:
        if len(fp1.stem_cn_bigrams) >= 5 and len(fp2.stem_cn_bigrams) >= 5:
            stem_jac = _bigram_jaccard(fp1.stem_cn_bigrams, fp2.stem_cn_bigrams)
            full_ov = _bigram_overlap(fp1.cn_bigrams, fp2.cn_bigrams)
            if stem_jac >= 0.72 and full_ov >= 0.65:
                return True

    return False


def is_repetitive_pair(a: QuestionFingerprint, b: QuestionFingerprint) -> bool:
    """Soft warning for review and draws, never grounds for discarding a question."""
    if is_near_duplicate_question(a, b):
        return True
    # A conceptual multiple-choice pair can repeat a misconception verbatim
    # while asking for *different* correct answers. Keep the hard duplicate
    # rules unchanged for authors, imports and learner submissions.
    if (a.kind != b.kind or a.kind not in {"single", "multiple"}
            or a.has_code_block or b.has_code_block or a.has_negation != b.has_negation
            or a.all_code_tokens != b.all_code_tokens
            or min(len(a.option_items), len(b.option_items)) < 3
            or _bigram_overlap(a.stem_cn_bigrams, b.stem_cn_bigrams) < 0.5
            or len(_dedup_bigrams(a.stem) & _dedup_bigrams(b.stem)) < 2):
        return False
    left = {_cn_bigrams(o) for o in a.option_items}
    right = {_cn_bigrams(o) for o in b.option_items}
    # Require both a repeated long option (ignoring punctuation) and
    # substantial reuse in the remaining options. A shared topic alone,
    # a long repeated distractor or short generic choices are insufficient.
    common = {text for text in left & right if len(text) >= 8}
    if not common:
        return False
    return len(common) >= 2 or any(
        len(x & y) >= 8 and _bigram_overlap(x, y) >= 0.6 and _bigram_jaccard(x, y) >= 0.4
        for x in left - common for y in right - common
    )


def format_avoid_entry(entry: dict[str, Any]) -> str:
    """Include only public question content in model-facing avoid lists."""
    stem = str(entry.get("stem") or "").strip()
    if not stem:
        return ""
    e_kind = canonical_type(str(entry.get("kind") or ""))
    opt_vals = _normalize_option_values(entry.get("options"))
    extras: list[str] = []
    code = _structure_key(e_kind, entry.get("structure"))
    if code:
        extras.append("代码片段：" + " / ".join(code)[:180])
    if opt_vals and e_kind in {"single", "multiple"}:
        preview = " / ".join(v[:20] for v in opt_vals[:4])
        if len(preview) <= 64:
            extras.append(f"选项：{preview}")
    if extras:
        return f"{stem}（{'；'.join(extras)}）"
    return stem
