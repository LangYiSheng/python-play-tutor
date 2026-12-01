"""Shared Chinese de-AI style guidelines and lossless crutch-phrase cleanup.

Distilled from `.agents/skills/humanizer-zh/SKILL.md` so lecture narration,
question explanations, and student-facing assistant replies share one unified
anti-AIGC voice without duplicating ad-hoc rules.
"""

from __future__ import annotations

import re

# High-frequency AI filler openers that models mechanically prepend to sentences
# (e.g. "值得注意的是，...", "需要特别提醒的是，..."). Stripping the prefix keeps
# the factual clause intact without altering meaning.
_SENTENCE_CRUTCH_RE = re.compile(
    r"(^|(?<=[。！？!?\n；;：:，,]))([ \t]*)"
    r"(?:(但是|不过)[ \t]*)?"
    r"(?:(?:另外|同时|此外)[，,\s]*)?"
    r"(?:"
    r"尤其值得注意的是|特别值得注意的是|值得注意的是"
    r"|需要特别提醒(?:大家|同学们|注意)?的是|需要提醒(?:大家|同学们)?的是"
    r"|需要特别注意的是|需要注意的是|需要特别指出的是|需要指出的是|需要强调的是"
    r"|这里(?:特别)?提醒(?:大家|同学们|注意)?(?:一个易错点|一点|一下)?"
    r"|(?:初学者)?(?:最)?容易踩的坑是"
    r"|特别值得一提的是|值得一提的是"
    r"|不难发现(?:的是)?|显而易见(?:的是)?"
    r"|总而言之|综上所述|由此可见|归根结底"
    r")[，,：:\s]+"
)

NARRATION_DE_AI_PROMPT = (
    "5. 去 AI 腔硬性红线（自然真人授课感）：\n"
    "   - 严禁使用填充拐杖词与机械提醒套话：绝不出现「值得注意的是」「需要特别提醒的是」「需要注意的是」「值得一提的是」「需要指出的是」「这里提醒大家」「这里提醒一点」「容易踩的坑是」「学习时要注意」「不难发现」「此外」「总而言之」「综上所述」「由此可见」，有内容直接说内容。\n"
    "   - 严禁历史拔高与生凑生活比方：讲计算工具、人物或技术背景时，只讲具体年代、结构、做法与解决的实际问题，绝不写「标志着……的关键时刻」「具有里程碑意义」「奠定了坚实基础」「见证了」「彰显了」「至关重要」「不可或缺」「深远影响」；概念本身直观清楚时绝不强行「打个比方」（不要硬凑绞肉机、小抽屉、硬件的细胞等牵强比喻）。\n"
    "   - 破除机械句式：禁用「这不仅仅是……更是/而是……」「不仅……而且……」否定式排比；不要强凑三词并列；禁用破折号「——」；段尾直接收在具体现象或结论上，绝不硬塞升华金句或伪造注意事项。\n"
    "   - 括号内化与节奏变化：原文括号解释自然化为「也就是」「即」「比如」；长短句自然交错，不要每句字数与句式雷同。"
)

ASSISTANT_DE_AI_PROMPT = (
    "- 自然真人表达（去 AI 腔）：省去「好问题！」「你说得完全正确！」「希望这对你有帮助」等客套寒暄，肯定学生时直接点出具体哪一步对；"
    "严禁输出「我先把课件第 X 页再核一遍原文」「我先查一下目录/检索一下」等内部调工具旁白，查证时静默调用工具、直接给出讲解；"
    "禁用「值得注意的是」「需要特别提醒的是」「至关重要」「此外」「总而言之」「这不仅仅是…而是…」及破折号「——」堆砌，长短句自然直白。"
)


def strip_ai_crutches(text: str) -> str:
    """Losslessly strip mechanical AI crutch openers while preserving all factual clauses."""
    if not text:
        return ""
    cleaned = _SENTENCE_CRUTCH_RE.sub(r"\1\2\3", text)
    return re.sub(r"[ \t]{2,}", " ", cleaned).strip()
