"""Closed-form classroom exercises whose data is supplied in the prose, not the code.

Both the question and ALL choices must have the supported shape. No file is ever
opened and a partial match never constitutes evidence.
"""
from __future__ import annotations

import keyword
import re

_NAME = r"[a-zA-Z_]\w{0,24}"
_FILE = r"[a-zA-Z0-9_-]{1,48}\.[a-zA-Z]{1,6}"
_LITERAL = r"[A-Za-z0-9_]{1,80}"
_WRITE = re.compile(
    rf"[^。！？?\n]{{0,60}}?文件\s*`?(?P<file>{_FILE})`?\s*已存在[，,]\s*(?:原)?内容为[“\"‘'](?P<before>{_LITERAL})[”\"’']。"
    r"[\u4e00-\u9fff]{0,12}执行(?:以下|下列|如下)(?:的)?代码后[，,]\s*文件(?:的)?内容是(?:什么|哪(?:一)?项)[？?]\s*"
    rf"```(?:python|py)?[ \t]*\n(?P<handle>{_NAME})\s*=\s*open\(\s*(['\"])(?P=file)\4\s*,\s*(['\"])(?P<mode>[aw])\5\s*\)\s*(?:\n|;)\s*"
    rf"(?P=handle)\.write\(\s*(['\"])(?P<value>{_LITERAL})\7\s*\)\s*(?:\n|;)\s*(?P=handle)\.close\(\s*\)\s*\n```"
)
_WORD = r"[\w\u4e00-\u9fff]{1,24}"
_BAG = re.compile(
    r"[^。！？?\n]{0,80}(?:词袋模型|词频向量)[^。！？?\n]{0,48}[。；]\s*"
    r"[^。！？?\n]{0,60}?(?:词典|词汇表|词表)(?:的)?顺序为\s*\[(?P<terms>[^\]\n]{3,320})\][。:：]\s*"
    rf"(?P<label>标签|文本|句子|文档)\s*1[：:]\s*['\"“‘](?P<first>{_WORD}(?: +{_WORD}){{0,63}})['\"”’]\s*"
    rf"(?P=label)\s*2[：:]\s*['\"“‘](?P<second>{_WORD}(?: +{_WORD}){{0,63}})['\"”’]\s*"
    r"(?:下列|下面)哪一组(?:词频)?向量分别对应(?P=label)\s*1\s*(?:和|与)\s*(?P=label)\s*2[？?]"
)
_VECTOR = r"\[(\d{1,3}(?:\s*[,，]\s*\d{1,3}){0,15})\]"
_VARIABLE_NAMES = re.compile(
    r"(?:(?:在\s*Python\s*中|根据\s*Python\s*的?变量命名规则)[，,]\s*)?(?:下列|下面|以下)"
    r"(?:变量名中能够被正确使用的是哪一个|哪(?:一?个|些)变量名是合法的|"
    r"哪(?:一?个|些)(?:名字|名称|选项|标识符)?(?:在\s*Python\s*中)?(?P<negative>不)?"
    r"(?:能|可以)(?:作为|用作)\s*(?:Python\s*)?变量名(?:使用)?)"
    r"[？?]"
)
_VARIABLE_PAIR = re.compile(
    r"(?:在\s*Python\s*中[，,]\s*)?变量名\s*(?P<x>[A-Za-z_0-9]+)\s*(?:和|与)\s*(?P<y>[A-Za-z_0-9]+)\s*"
    r"(?:(?P<legal>都是合法的)|(?:表示|是)同一个变量名?"
    r"(?:[，,]给\s*(?P=x)\s*赋值会同时改变\s*(?P=y)\s*的值)?"
    r"|(?P<distinct>是两个不同的变量名?)(?:[，,]给\s*(?P=x)\s*赋值不会改变\s*(?P=y)\s*的值)?)[。.]?"
)


def _valid_name(name: str) -> bool:
    return name.isidentifier() and not keyword.iskeyword(name)


def variable_name_statement(stem: str) -> bool | None:
    match = _VARIABLE_PAIR.fullmatch(stem)
    if not match or "__debug__" in (match["x"], match["y"]):
        return None
    legal = _valid_name(match["x"]) and _valid_name(match["y"])
    if match["legal"]:
        return legal
    if not legal:
        return None
    if match["distinct"]:
        return match["x"] != match["y"]
    return match["x"] == match["y"]


def variable_name_choices(stem: str, options: list[str]) -> set[str] | None:
    """Only decide syntax questions with bare names, never naming conventions or code fragments."""
    match = _VARIABLE_NAMES.fullmatch(stem)
    if not match:
        return None
    negative = bool(match["negative"])
    result = set()
    for option in options:
        word = option.strip()
        if word.startswith("`") and word.endswith("`"):
            word = word[1:-1]
        if word == "__debug__" or not re.fullmatch(r"[A-Za-z_0-9]+(?:[ -][A-Za-z_0-9]+)*", word):
            return None
        if _valid_name(word) != negative:
            result.add(option)
    return result


def literal_choices(stem: str, options: list[str]) -> set[str] | None:
    if re.search("不正确|不符合|错误|假设|修改为|忽略|如果|反向|以外|归一|去重|二值|是否出现|权重|大小写|逆序|换行|空格结尾|重复执行|连续执行|执行两次|执行多次", stem):
        return None
    if (m := _WRITE.fullmatch(stem)) and all(re.fullmatch(_LITERAL, o) for o in options):
        expected = (m["before"] if m["mode"] == "a" else "") + m["value"]
        return {o for o in options if o == expected}
    if not (m := _BAG.fullmatch(stem)):
        return None
    terms = [word.strip() for word in re.split("[,，]", m["terms"])]
    if not 2 <= len(terms) <= 16 or any(not re.fullmatch(rf"['\"‘“]{_WORD}['\"’”]", word) for word in terms):
        return None
    words = [word[1:-1] for word in terms]
    docs = [m["first"].split(), m["second"].split()]
    if len(set(words)) != len(words) or any(word not in words for doc in docs for word in doc):
        return None
    expected_pair = [[doc.count(word) for word in words] for doc in docs]
    result = set()
    for option in options:
        pair = re.fullmatch(rf"{_VECTOR}\s*(?:和|与|，|,)\s*{_VECTOR}", option.strip())
        if not pair:
            return None
        if [[int(n) for n in re.split("[,，]", vec)] for vec in pair.groups()] == expected_pair:
            result.add(option)
    return result
