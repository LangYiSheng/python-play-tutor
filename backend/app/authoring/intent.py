"""Recognise a narrow, testable subset of a teacher's own writing instructions.

Only the teacher's free text can add an anchor. Reference bodies, generated
answers and previous failures are never parsed as instructions.
"""

from __future__ import annotations

import re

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
    r"一个|一种|全新|新的?|其他|其它|典型|有趣|相关|合适|直观|恰当|包含|举个|这样|另一个|工作|学习|身边|中的?)+"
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
        if _SKIP.search(line) or "解析" in line or "选项" in line:
            continue
        for pattern in (_EXAMPLE, _REQUIRED):
            for match in pattern.finditer(line):
                word = _example_word(match[1]) if pattern is _EXAMPLE else match[1]
                if word:
                    found.append(word)
    return list(dict.fromkeys(found))[:3]
