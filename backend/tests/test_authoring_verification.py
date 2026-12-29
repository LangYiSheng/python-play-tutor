"""Regression shapes from the courseware trials. No model calls or execution of submitted code."""
import pytest

from app.authoring.verification import verify_objective_question as check
from app.course_studio.engine import exercises


def single(stem, options, index):
    return {"kind": "single_choice", "prompt": stem, "options": options, "answer": options[index]}


def test_excludes_stop_and_accepts_reverse_ranges():
    with pytest.raises(ValueError, match="多解"):
        check(single(
            "已知 range(2, 10, 3) 生成的整数序列是 [2, 5, 8]，若希望 range(2, end, 3) 生成的序列为 [2, 5, 8, 11]，则 end 的值应为？",
            ["11", "12", "13", "14"], 3,
        ))
    assert check(single("要让 range(8, end, -2) 依次产生 [8, 6, 4]，下列哪个 end 值满足要求？",
                        ["4", "3", "1", "0"], 1)) == "computed"
    with pytest.raises(ValueError, match="多解"):
        check(single(
            "下列哪个 range 调用生成的整数序列恰好是 [3, 7, 11]？",
            ["range(3,11,4)", "range(3,12,4)", "range(3,15,4)", "range(3,11,3)"], 1,
        ))
    with pytest.raises(ValueError, match="不唯一"):
        check(single(
            "下面程序用于计算1~10000的偶数之和，但运行结果比正确值少10000。要修正这个错误，应将代码中哪一处修改为哪一项？"
            "\nsum = 0\nfor i in range(2, 10000, 2):\n    sum = sum + i\nprint(sum)",
            [f"将 range(2, 10000, 2) 改为 range(2, {x}, 2)" for x in [10001, 9998, 10002, 10005]], 0,
        ))


def test_while_termination_counts_direct_assignment():
    stem = "下面的程序段中，横线处应填入哪条语句，才能使循环最终结束？\n\n```python\nn = 10\nwhile n > 0:\n    print(n)\n    ______\n```"
    options = ["n = n + 1", "n = n - 1", "n = 0", "n = n"]
    with pytest.raises(ValueError, match="多解"):
        check(single(stem, options, 1))
    assert check({**single(stem, options, 1), "kind": "multiple_choice", "answer": options[1:3]}) == "computed"
    options[2] = "n = 1"
    assert check(single(stem, options, 1)) == "computed"
    assert check(single(stem.replace("最终结束", "每次递减并最终结束"), options, 1)) == "manual"


def test_multiline_output_and_wrong_break_branch():
    stem = (
        "执行以下代码后，输出结果是（ ）。\nfor x in range(1, 5):\n    if x % 2 == 0:\n"
        "        print('found')\n        break\nelse:\n    print('none')\nprint('done')"
    )
    options = ["found", "none", "done", "found 与 done"]
    with pytest.raises(ValueError, match="实际输出"):
        check(single(stem, options, 2))
    assert check(single(stem, options, 3)) == "computed"
    options[2] = "found\ndone"
    with pytest.raises(ValueError, match="多个"):
        check(single(stem, options, 2))


def test_simple_boolean_and_fill_and_explicitly_manual():
    stem = "以下程序输出结果为 3。\nfor i in range(4):\n    pass\nprint(i)"
    question = {"kind": "boolean", "prompt": stem, "answer": True}
    assert check(question) == "computed"
    with pytest.raises(ValueError):
        check({**question, "answer": False})
    assert check({"kind": "fill", "prompt": stem.replace("3。", "____。"), "answer": ["3"]}) == "computed"
    assert check({**question, "prompt": "集合可以包含重复元素。", "answer": False}) == "manual"
    assert check({**question, "prompt": "执行后输出结果为 3。\nimport math\nprint(3)"}) == "manual"
    assert check({**question, "prompt": "接下来输出结果为 3。\nprint(3)\nprint(input())"}) == "manual"
    assert exercises._extract_verifiable_python("执行后输出结果为 3。\nprint(3)\nprint(input())") is None
    with pytest.raises(ValueError, match="表达式"):
        check(single("在Python中，下列表达式的值等于2的是（ ）。", ["2", "3", "1", "round(2.5)"], 0))


def test_boolean_uses_actual_sequence_and_all_explanation_verdicts():
    stem = '判断：执行下面的程序后，输出结果是 1 3 5 7 9。\n\nfor i in range(1, 10, 2):\n    print(i, end=" ")'
    q = {"kind": "boolean", "prompt": stem, "answer": True}
    assert check(q) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check({**q, "answer": False})
    with pytest.raises(ValueError, match="矛盾"):
        check({**q, "answer": False, "source": {"explanation": "该说法正确。题中判断为错误，故答案为错误。"}})
    claim = "判断下面说法是否正确：在 Python 中，range(3, 8) 生成的整数序列包含 8。"
    assert check({**q, "answer": False, "prompt": claim}) == "computed"
    with pytest.raises(ValueError, match="循环边界"):
        check({**q, "prompt": claim})


def test_statements_check_each_claim_even_when_another_claim_is_not_mechanical():
    stem = "阅读下面的代码，下列哪些说法成立？\ncount=0\nfor x in range(1,9,2):\n    count += 1\nprint(count)"
    options = ["循环体一共执行 4 次", "变量 x 依次取 1、3、5、7", "变量 x 最后一次取到的值是 9", "程序最后输出 4"]
    q = {"kind": "multiple_choice", "prompt": stem, "options": options, "answer": [*options[:2], options[3]]}
    assert check(q) == "computed"
    with pytest.raises(ValueError, match="变量值"):
        check({**q, "answer": options[:3]})
    options[2] = "循环不可使用 range 以外的迭代对象"
    assert check(q) == "manual"
    with pytest.raises(ValueError, match="变量值"):
        check({**q, "answer": options[:2]})


def test_range_claims_verify_whole_statement_and_inline_print():
    stem = "关于 range(2, 8, 2) 在 for 循环中的使用，下列哪些说法成立？"
    options = [
        "range(2, 8, 2) 生成的序列是 2、4、6，共 3 个数。", "range(2, 8, 2) 生成的序列包含终点 8。",
        "range(2, 8, 2) 与 range(2, 7, 2) 生成的序列相同。", "range(2, 8, 2) 的步长省略时默认值为 2。",
    ]
    q = {"kind": "multiple_choice", "prompt": stem, "options": options, "answer": options[::2]}
    assert check(q) == "computed"
    with pytest.raises(ValueError):
        check({**q, "answer": options[:2]})
    options[-1] += "调用会失败。"
    assert check(q) == "manual"
    inline = {"kind": "boolean", "prompt": "执行 for i in range(0, 5): print(i) 时，数字 5 会被打印出来。"}
    assert check({**inline, "answer": False}) == "computed"
    with pytest.raises(ValueError):
        check({**inline, "answer": True})


def test_computed_sum_must_appear_in_options_even_for_an_unusual_lead():
    stem = "阅读下面的程序，判断程序运行后输出的内容。\n\ns=0\nfor i in range(10,2,-3):\n    s=s+i\nprint(s)"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(stem, ["18", "24", "27", "0"], 0))


def test_edited_questions_cannot_bypass_answer_or_explanation_consistency():
    with pytest.raises(ValueError, match="空位"):
        check({"kind": "fill", "prompt": "变量 x 的值是多少？", "answer": ["3"]})
    with pytest.raises(ValueError, match="表达式"):
        check({"kind": "fill", "prompt": "补全条件：\nif ____:\n    print(x)", "answer": ["x > 1"]})
    q = single("哪个是奇数？", ["1", "2", "4", "6"], 0)
    with pytest.raises(ValueError, match="矛盾"):
        check({**q, "source": {"explanation": "正确答案为 B。所以正确答案为 A。"}})
    with pytest.raises(ValueError, match="多选"):
        check({**q, "kind": "multiple_choice", "answer": ["1", "1", "2"]})


def test_augmented_assignment_keeps_list_aliases():
    stem = "下面程序的输出是？\na = [1]\nb = a\na += [2]\nprint(b)"
    options = ["[1]", "[1, 2]", "[2]", "[]"]
    assert check(single(stem, options, 1)) == "computed"
    assert check(single(stem.replace("+= [2]", "+= (2,)"), options, 1)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(stem, options, 0))


def test_manual_edit_cannot_turn_a_deletion_error_into_an_output():
    stem = "执行以下程序后，输出结果是什么？\nls=[10,20,30,20,40]\ndel ls[1]\nls.pop(2)\nls.remove(20)\nprint(ls)"
    choices = ["[10, 30, 40]", "[10, 30]", "[]", "程序会抛出 ValueError"]
    with pytest.raises(ValueError, match=r"第 4 行.*ValueError"):
        check(single(stem, choices, 0))
    with pytest.raises(ValueError, match=r"第 4 行.*ValueError"):
        check(single("把列表视作一排桶。\n\n" + stem, choices, 0))
    assert check({**single(stem, choices, 3), "source": {"explanation": "列表中的 20 已全部删除，因此将抛出 ValueError。"}}) == "computed"
    with pytest.raises(ValueError, match="ValueError"):
        check(single(stem, [*choices[:3], "IndexError"], 3))
    with pytest.raises(ValueError, match="答案不唯一"):
        check(single(stem, ["程序报错", *choices[1:]], 3))
    with pytest.raises(ValueError, match="ValueError"):
        check({"kind": "fill", "prompt": stem.replace("是什么？", "为 ____。"), "answer": ["[10,30,40]"]})
    good = stem.replace("ls.remove(20)", "ls.remove(40)")
    assert check({**single(good, choices, 1), "source": {"explanation": "如果元素不存在，会抛出 ValueError。本题不会抛出异常。"}}) == "computed"
    with pytest.raises(ValueError, match="没有选项"):
        check(single(good, [choices[0], "[30,40]", *choices[2:]], 1))
    with pytest.raises(ValueError, match="没有选项"):
        check(single(good, [choices[0], "[30,40]", "该程序不会输出任何内容", choices[3]], 1))


@pytest.mark.parametrize(("code", "name"), [
    ("items = [1]\ndel items[1]\nprint(items)", "IndexError"),
    ("items = [1]\nitems[1] = 2\nprint(items)", "IndexError"),
    ("xs = []\nprint(xs.pop())", "IndexError"),
    ("xs = ['private']\nxs.remove('secret')\nprint(xs)", "ValueError"),
    ("mapping = {'a': 1}\ndel mapping['missing']\nprint(mapping)", "KeyError"),
    ("print(1 // 0)", "ZeroDivisionError"),
    ("print(1 + 'secret')", "TypeError"),
])
def test_failed_operations_are_distinct_from_unsupported_code(code, name):
    with pytest.raises(ValueError, match=name) as exc:
        check(single(f"程序运行后打印的数字是？\n```python\n{code}\n```", ["0", "1", "2", "3"], 0))
    assert "private" not in str(exc.value) and "secret" not in str(exc.value)


@pytest.mark.parametrize("message", [
    "运行时会抛出 ValueError，但按题目意图输出 3。",
    "程序无法继续执行，最后输出 3。",
    "如果忽略这个异常继续执行，结果就是 3。",
    "正确答案不在给出的选项中，只能选最接近的一项。",
    "实际没有正确的选项。",
    "题目设计有误。答案为 C。",
])
def test_draft_contradictions_rejected_even_for_a_program_outside_arithmetic_subset(message):
    question = single("以下程序的输出是？\nimport math\nprint(math.sqrt(9))", ["1", "2", "3", "4"], 2)
    assert check(question) == "manual"
    with pytest.raises(ValueError):
        check({**question, "source": {"explanation": message}})


def test_list_mutation_and_printed_numbers_use_bounded_arithmetic():
    program = "x = [1,2,3,4,5]\ndel x[1:3]\nx[-1] = 9\nx[0] += 1\nprint(x)"
    prompt = "执行下列语句后，程序打印的列表是？\n" + program
    assert check(single(prompt, ["[2,4,9]", "[1,4,9]", "[2, 9]", "[]"], 0)) == "computed"
    with pytest.raises(ValueError, match="多个"):
        check(single(prompt, ["[2,4,9]", "[2, 4, 9]", "[2, 9]", "[]"], 0))
    stem = "下面的程序打印的数字是什么？\n" + program.replace("print(x)", "print(sum(x))")
    assert check(single(stem, ["15", "16", "17", "18"], 0)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(stem, ["0", "16", "17", "18"], 0))
    assert check(single("这段程序打印的数字是什么？\nprint(int(input()))", ["1", "2", "3", "4"], 0)) == "manual"


@pytest.mark.parametrize("source", [
    "print('x'.zfill(3000))", "print(f'{1:3000d}')", "x = [1] * 200\nprint([x] * 200)",
    "x = []\nx.append(x)\nprint(x)", "print(__import__('os'))", "while True:\n    pass\nprint(1)",
    "print({'a', 'b'})", "print(1, end='', end=' ')", "print = 1\nprint(2)", "x=9876\nprint(x is 9876)",
    "def f(x):\n    return x\nprint(f(1, x=2))",
])
def test_unsupported_or_excessive_arithmetic_is_not_executed(source):
    assert exercises._run_pure_python(source) == (False, "")
