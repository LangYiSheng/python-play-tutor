"""Recognise a narrow, testable subset of a teacher's own writing instructions.

Only the teacher's free text can add an anchor. Reference bodies, generated
answers and previous failures are never parsed as instructions.
"""

from __future__ import annotations

import io
import re
import tokenize

# Treat a concrete named example as requested, not every noun in a paragraph.
# Avoid trying to infer implicit pedagogical goals or "A or B" alternatives.
_EXAMPLE = re.compile(
    r"(?:采用|使用|用|拿|(?<!可)以|换成|换做)\s*[「“‘《\"']?([\w·-]{2,16}?)[」”’》\"']?\s*"
    r"(?:来)?(?:作(?:为)?|做|打|当作|为)?(?:比喻|类比|例子|场景|情境|背景|案例|为例)"
)
_REQUIRED = re.compile(r"(?:必须|务必|一定要)(?:在题干中?)?(?:包含|出现|写出|使用)[「“‘《\"']([\w·-]{1,20})[」”’》\"']")
_SKIP = re.compile(r"不(?:要|能|用|必|允许|应该|可|需)|避免|禁止|别用|取消|去掉|例如|比如|或者|也行|也可|任选|也可以不用|或|[?？]")
_GENERIC = re.compile(
    r"(?:这个|上面|以上|下面|类似|日常|生活|生活化|实际|真实|具体|不同|简单|生动|常见|容易理解|贴切|"
    r"贴近|学生生活|校园生活|一个|一种|全新|新的?|其他|其它|典型|有趣|相关|合适|直观|恰当|包含|举个|这样|另一个|工作|学习|身边|中的?)+"
)


def _example_word(value: str) -> str | None:
    # “用一个垃圾桶做比喻” names an object. “用一个简单的例子” only
    # describes a style. Never force the model to copy a vague modifier.
    word = re.sub(r"^(?:一个个|一[个种只把组排堆座件]|几个)", "", value).removesuffix("的")
    if len(word) < 2 or _GENERIC.fullmatch(word) or re.search(r"的|这个|上述|相关|讲解|展示|说明|结合|举出|适合", word):
        return None
    return word


def requested_examples(plan: dict) -> list[str]:
    """Only enforce an explicit, positive instruction on this particular slot."""
    text = plan.get("revision_note") or plan.get("note") or ""
    found: list[str] = []
    for line in re.split(r"[。！!\n；;]", text):
        if _SKIP.search(line):
            continue
        for clause in re.split("[，,]", line):
            if "解析" in clause or "选项" in clause:
                continue
            for pattern in (_EXAMPLE, _REQUIRED):
                for match in pattern.finditer(clause):
                    word = _example_word(match[1]) if pattern is _EXAMPLE else match[1]
                    if word:
                        found.append(word)
    return list(dict.fromkeys(found))[:3]


def requested_program(plan: dict) -> bool:
    """Only enforce an explicit request for a snippet in the question itself."""
    text = plan.get("revision_note") or plan.get("note") or ""
    for clause in re.split(r"[。！!\n；;，,]", text):
        if _SKIP.search(clause) or re.search(r"解析|选项|答案|无需|可选|可以|讲解", clause):
            continue
        if re.search(
            r"(?:给出|附上|提供|使用|包含|写出|保留)(?:一小?段|简短的?|短小的?|完整的?|原有的?|原)?"
            r"\s*(?:Python\s*)?(?:短程序|小程序|代码片段|程序片段|代码|程序)(?!设计|的?概念|语言|员|风格|量|分析|阅读|题)",
            clause, re.I,
        ):
            return True
    return False


def correct_choice_count(*notes: str) -> int | None:
    """An explicit number of correct options, never a count of questions or a source quotation."""
    for note in notes:
        counts: set[int] = set()
        for clause in re.split(r"[。！!\n；;，,]", note):
            if re.search(r"至少|至多|不超过|不多于|不少于|最多|不必|不用|不要|避免|不得|示例|例如|比如|或|[?？]", clause):
                continue
            for count in re.findall(
                r"(?:^|恰好|正好|仅有|只有|只设(?:置)?|有且仅有|设置|设计|需要|应有|要求|改成|改为)\s*([两二三23])\s*"
                r"(?:[个条项]?\s*(?:说法|选项|陈述)(?:是|为)?(?:正确|成立)|[个条项]?\s*正确(?:答案|选项|的选项)"
                r"|项(?:是|为)?正确(?!率))",
                clause,
            ):
                counts.add(3 if count in ("三", "3") else 2)
        if counts:
            return counts.pop() if len(counts) == 1 else None
    return None


def preserve_answer(note: str) -> bool:
    """Only lock a draft for a teacher's explicit request, never from source text."""
    for clause in re.split(r"[。！!\n；;，,]", note):
        if re.search(r"(?:无需|不必|不用|不要|不需|可以不|别|不再|不应|是否|[?？])\s*(?:要|再)?(?:保留|保持|沿用)|[?？]", clause):
            continue
        if re.search(
            r"(?:保留|保持|沿用|不要改(?:变|动)?|不改变|不修改)(?:这道题|本题|原题|原来|题目|原)?(?:中的|的)?"
            r"(?:(?:代码|程序|选项|题干|数值|条件)(?:、|和|与|及)){0,5}(?:正确|参考)?答案(?!的|中|里|格式|位置|顺序|解析)"
            r"|(?:正确|参考)?答案(?:保持)?不(?:变|动|改)",
            clause,
        ):
            return True
    return False


def only_explanation(note: str) -> bool:
    """A narrow opt-in. Do not infer this from '换个场景，补充解析'."""
    return bool(re.search(
        r"(?:^|[，,。；;\s])(?:请)?(?:只|仅)(?:修改?|调整|改写|补充|优化|润色|完善|更新|重写)(?:本题的?|这道题的?)?(?:答案)?解析",
        note,
    )) and not re.search(r"(?:改为|改成|换成|更换|改写题干|修改选项|换个|提高难度|降低难度|[?？])", note)


def revision_difficulty(note: str, previous: str, fallback: str) -> str:
    """Keep the accepted item's level, even if its batch had a mixed difficulty."""
    levels = ("easy", "medium", "hard")
    current = {"易": "easy", "中": "medium", "难": "hard"}.get(previous, fallback)
    changes = set()
    for clause in re.split(r"[。！!\n；;，,]", note):
        if re.fullmatch(r"\s*(?:请|帮我|请帮我)?(?:把这道题|将本题|适当|稍微)?\s*(?:提高|增加|提升)(?:本题的?)?难度\s*", clause):
            changes.add(1)
        elif re.fullmatch(r"\s*(?:请|帮我|请帮我)?(?:把这道题|将本题|适当|稍微)?\s*(?:降低|减小)(?:本题的?)?难度\s*", clause):
            changes.add(-1)
    if len(changes) != 1:
        return current
    index = levels.index(current) if current in levels else 1
    return levels[min(2, max(0, index + changes.pop()))]


def preserve_program(note: str) -> bool:
    """Keep runnable materials server-side when the edit is explicitly about the wording."""
    if preserve_answer(note):
        return True
    for clause in re.split(r"[。！!\n；;，,]", note):
        if re.search(r"(?:无需|不必|不用|不要|不需|可以不|别|不再|不应|是否)\s*(?:要|再)?(?:保留|保持|沿用)|[?？]", clause):
            continue
        if re.search(
            r"(?:只|仅)(?:修改?|调整|改写|补充|优化|润色)(?:题干|情境|语境|场景|表述|解析|措辞)"
            r"|(?:保留|保持|沿用|不要改(?:动|变)?|不改(?:动|变)?)(?:这道题|本题|原题|原来|原有|原)?(?:中的|的)?"
            r"(?:初始|原始|两段|所有|全部)?(?:计算规则|规则|代码|程序|输入|输出|样例|算法|测试用例)"
            r"|(?:规则|代码|程序|样例|算法|测试用例)(?:保持)?不(?:变|动|改)", clause,
        ):
            return True
    return False


def same_steps(original: str, revised: str) -> bool:
    """Compare Python tokens locally. Ignore comments and renumbered constants, never run code."""
    def steps(source: str) -> list[str]:
        return [
            "0" if token.type == tokenize.NUMBER else token.string
            for token in tokenize.generate_tokens(io.StringIO(source.strip()).readline)
            if token.type not in {tokenize.COMMENT, tokenize.NL}
        ]

    try:
        return steps(original) == steps(revised)
    except (SyntaxError, tokenize.TokenError):
        return original.strip() == revised.strip()


def wants_target_input(note: str, original: str = "") -> bool:
    """Only pin the input goal when the teacher actually specified the desired output."""
    def requested(text: str) -> bool:
        return any(
            not _SKIP.search(part) and bool(re.search(r"(?:目标|给定|指定|预期|特定)(?:的)?(?:输出|结果)", part))
            for part in re.split(r"[。！!\n；;，,]", text)
        )

    if requested(note):
        return True
    # A follow-up about wording or difficulty does not cancel the original goal.
    return requested(original) and not re.search(r"反例|找错|触发异常|取消|不再|不要.*(?:目标|输出)", note)
