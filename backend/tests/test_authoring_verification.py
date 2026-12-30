"""Regression shapes from the courseware trials. No model calls or execution of submitted code."""
import pytest

from app.authoring.verification import example_issue, verify_objective_question as check
from app.course_studio.engine import exercises


def single(stem, options, index):
    return {"kind": "single_choice", "prompt": stem, "options": options, "answer": options[index]}


def test_complete_screen_output_ignores_comments_but_not_code():
    stem = "下面这段 Python 程序运行后，屏幕上显示的结果是什么？\n```python\nprint(3 + 4)  # print(3 * 4)\n```"
    opts = ["7", "12", "7 12", "程序报错"]
    assert check(single(stem, opts, 0)) == "computed"
    with pytest.raises(ValueError, match="输出"):
        check(single(stem, opts, 1))
    assert check(single(stem.replace("屏幕上", "最后一行在屏幕上"), opts, 0)) == "manual"


def test_variable_names_check_each_choice_and_respect_negative_questions():
    stem = "在 Python 中，下列变量名中能够被正确使用的是哪一个？"
    options = ["2score", "my_score", "my score", "for"]
    assert check(single(stem, options, 1)) == "computed"
    assert check(single("在 Python 中，下列哪个变量名是合法的？", options, 1)) == "computed"
    assert check(single("下列哪个名字在 Python 中不能用作变量名？", ["name", "_", "name2", "for"], 3)) == "computed"
    with pytest.raises(ValueError, match="逐项验算"):
        check(single(stem, options, 3))
    with pytest.raises(ValueError, match="单选题存在多解"):
        check(single(stem, [*options[:3], "_total"], 1))
    prompt = "根据 Python 的变量命名规则，下面哪些名字不能作为 Python 变量名使用？"
    row = {"kind": "multiple_choice", "prompt": prompt, "options": ["1total", "total_1", "total count", "`_total`"]}
    assert check({**row, "answer": ["1total", "total count"]}) == "computed"
    with pytest.raises(ValueError, match="逐项验算"):
        check({**row, "answer": ["total_1", "`_total`"]})
    assert check(single("下列哪个名字更符合 Python 命名规范？", options, 1)) == "manual"
    for unknown in ("__debug__", "student = 1", "中文", "全都可以"):
        assert check(single(stem, [*options[:3], unknown], 1)) == "manual"


@pytest.mark.parametrize(("stem", "value"), [
    ("在 Python 中，变量名 2score 和 score2 都是合法的。", False),
    ("在 Python 中，变量名 Score 和 score 表示同一个变量。", False),
    ("变量名 Score 和 score 是同一个变量名，给 Score 赋值会同时改变 score 的值。", False),
    ("在 Python 中，变量名 Total 和 total 是两个不同的变量，给 Total 赋值不会改变 total 的值。", True),
    ("变量名 _x 和 MyVar2 都是合法的。", True),
])
def test_variable_pair_statement_checks_both_names(stem, value):
    row = {"kind": "boolean", "prompt": stem}
    assert check({**row, "answer": value}) == "computed"
    with pytest.raises(ValueError, match="变量名"):
        check({**row, "answer": not value})
    assert check({**row, "prompt": "变量名 if 和 IF 表示同一个变量。", "answer": False}) == "manual"


def test_manual_integer_fill_checks_prompt_even_when_the_key_matches_the_extra_label():
    stem = '以下程序的输出是 ____ 。请只填写一个整数。\nscore = 87\nprint("成绩：", score)'
    with pytest.raises(ValueError, match="单个整数"):
        check({"kind": "fill", "prompt": stem, "answer": ["成绩： 87"]})
    with pytest.raises(ValueError, match="填空答案与程序实际输出不一致"):
        check({"kind": "fill", "prompt": stem.replace('"成绩：", ', ''), "answer": ["88"]})


def test_a_program_reading_input_cannot_just_hardcode_the_value():
    stem = "下列哪段程序能正确完成输入半径、计算并输出圆面积？"
    options = ["radius = 10\nprint(3.1415 * radius ** 2)", "radius = float(input())\nprint(3.1415 * radius ** 2)",
               "radius = 10\nprint(3.1415 * radius)", "radius = 10"]
    with pytest.raises(ValueError, match="标答直接赋了固定值"):
        check(single(stem, options, 0))
    check(single(stem, options, 1))
    check(single("半径为 10，以下哪段程序计算并输出圆面积？", options, 0))
    check(single("哪段程序不能完成输入半径的步骤？", options, 0))


def test_examples_in_explanations_obey_the_public_input_contract():
    inputs = {"type": "integer_list", "min": 0, "max": 9, "min_length": 1, "max_length": 6}
    data = {"parameter": "nums", "input": inputs}
    assert "空输入" in example_issue({"kind": "code_order", "structure": data, "prompt": "请统计，空列表时结果为 0。"})
    assert example_issue({"kind": "code_order", "structure": data, "prompt": "先创建空列表，再收集偶数。"}) is None

    def check_note(text):
        return example_issue({"kind": "code_input", "source": {"explanation": text}, "structure": data})

    assert "0 至 9" in check_note("例如 nums=[4,5,0,100]：先加 4、再加 5。")
    assert "0 至 9" in check_note("参考输入为 [4，5，0，-9]。")
    assert "长度" in check_note("例如 nums = []。")
    assert "长度" in check_note("反例输入：[1,1,1,1,1,1,1]。")
    for text in ("例如 nums = [9, 0]。", "程序输出 [100]。", "序列长度为 1。", "nums=[1,0,100] 不合法。",
                 "xnums=[100]。", "把第一个元素 nums[0] 改成 100", "例如 nums=[1,0,2]，剩余部分为 [100]。"):
        assert check_note(text) is None


@pytest.mark.parametrize(("code", "options"), [
    ("s = 0\nfor i in range(4, 1, -1):\n    s = s + i\nprint(s)",
     ["程序最后输出的结果是 10", "程序最后输出的结果是 9", "循环中 i 依次取 4、3、2、1", "循环中 i 依次取 4、3、2"]),
    ("for i in range(2, 10, 3):\n    print(i, end=' ')\nprint()\nprint(i)",
     ["程序会输出 2 5 8 10", "range(2, 10, 3) 依次产生 2、5、8 三个整数",
      "range(2, 10, 3) 依次产生 2、5、8、11 四个整数", "循环结束后，变量 i 的值是 8"]),
    ("for i in range(1, 10, 3):\n    print(i, end=' ')",
     ["循环体一共执行了 4 次", "程序输出的整数序列是 1 4 7", "程序输出的整数序列是 1 4 7 10", "循环体一共执行了 3 次"]),
    ("s = 0\nfor i in range(2, 11, 3):\n    s = s + i\nprint(s)",
     ["程序最后输出的整数是 20", "程序最后输出的整数是 15", "循环共执行 4 次", "循环共执行 3 次"]),
])
def test_multi_claims_from_real_loop_questions(code, options):
    question = {"kind": "multiple_choice", "prompt": f"阅读下面的程序，判断下列哪些说法成立？\n\n{code}",
                "options": options, "answer": [options[1], options[3]]}
    assert check(question) == "computed"
    with pytest.raises(ValueError):
        check({**question, "answer": [options[0], options[3]]})


def test_count_and_result_in_judgment_need_both_facts():
    code = "\nx = 5\nfor i in range(5, 5):\n    x = x + 1\nprint(x)"
    lead = "运行下面的程序，循环体一次也不会执行，最后输出 5。"
    q = {"kind": "boolean", "prompt": lead + code, "answer": True}
    assert check(q) == "computed"
    for claim in (lead.replace("输出 5", "输出 6"), lead.replace("一次也不会执行", "执行了 2 次")):
        with pytest.raises(ValueError, match="实际执行 0 次"):
            check({**q, "prompt": claim + code})
        assert check({**q, "prompt": claim + code, "answer": False}) == "computed"
    assert check({**q, "prompt": "执行程序，循环体至少执行两次且输出 5。" + code}) == "manual"
    assert check({**q, "prompt": lead.replace("输出 5", "输出 3 5") + code}) == "manual"


def test_negative_question_is_not_validated_as_affirmative():
    q = {"kind": "multiple_choice", "prompt": "下面哪些说法是错误的？\n\nfor i in range(3):\n    print(i)",
         "options": ["循环共执行 4 次", "循环共执行 3 次", "循环共执行 2 次", "循环中 i 依次取 0、1、2"],
         "answer": ["循环共执行 4 次", "循环共执行 2 次"]}
    assert check(q) == "manual"


def test_count_executions_not_lines_or_distinct_items():
    code = "\nnums = [3, 1, 4, 1]\nfor x in nums:\n    print(x)"
    stem = "下面程序执行后，print 语句会输出 5 次。"
    q = {"kind": "boolean", "prompt": stem + code, "answer": False}
    assert check(q) == "computed"
    with pytest.raises(ValueError, match="实际执行 4 次"):
        check({**q, "answer": True})
    skip = code.replace("print(x)", "if x == 1:\n        print('a\\nb')")
    assert check(single("以下程序，print 语句执行几次？" + skip, ["1", "2", "3", "4"], 1)) == "computed"
    with pytest.raises(ValueError, match="实际执行 2 次"):
        check(single("以下程序执行后，print 语句执行多少次？" + skip, ["1", "2", "3", "4"], 3))
    assert check({"kind": "fill", "prompt": "执行以下程序，循环体一共执行 ____ 次。" + skip, "answer": ["4"]}) == "computed"
    assert check({**q, "prompt": stem + code + "\nprint(3)"}) == "manual"
    assert check({**q, "prompt": "如果追加一个元素，" + stem + code}) == "manual"


def test_only_traced_printed_list_claims_are_verified():
    code = "\nnums = [1, 2, 3, 4]\nnums.reverse()\nprint(nums)"
    choices = ["nums.reverse() 直接修改原列表 nums 中元素的排列顺序",
               "程序运行后，nums 的值变为 [4, 3, 2, 1]", "程序运行后，nums 的值变为 [1, 3, 2, 4]", "程序运行后，nums 的值变为 [1,2,3,4]"]
    q = {"kind": "multiple_choice", "prompt": "阅读下面程序，判断下列哪些说法成立？" + code,
         "options": choices, "answer": choices[:2]}
    assert check(q) == "computed"
    with pytest.raises(ValueError, match="B 项"):
        check({**q, "answer": [choices[0], choices[2]]})
    assert check({**q, "prompt": q["prompt"] + "\nnums.clear()"}) == "manual"
    assert check({**q, "options": [*choices[:3], "程序运行后，nums 的值变为 [1] * 4"]}) == "manual"


def test_literal_file_mode_without_disk_io_and_frequency_vectors():
    stem = ('借阅记录文件 notes.txt 已存在，内容为“abc”。管理员依次执行以下代码后，文件内容是什么？\n'
            '```python\nf = open("notes.txt", "a")\nf.write("de")\nf.close()\n```')
    opts = ["abcde", "de", "abc", "deabc"]
    assert check(single(stem, opts, 0)) == "computed"
    assert check(single(stem.replace('"a"', '"w"'), opts, 1)) == "computed"
    assert check(single(stem.replace("f.close()", "f.seek(1)\nf.close()"), opts, 0)) == "manual"
    assert check(single(stem.replace("notes.txt", "other.txt", 1), opts, 1)) == "manual"
    with pytest.raises(ValueError, match="验算"):
        check(single(stem, opts, 1))
    problem = ("使用词袋模型转换成数字特征向量。将标签的分词结果分别统计成向量，词典顺序为['猫','狗','鱼','鸟']。\n"
               "标签1：'猫 狗 猫 鸟'\n标签2：'狗 鱼 鱼 猫'\n下列哪一组向量分别对应标签1和标签2？")
    options = [f"[2,1,0,1] 和 [1,1,{x},0]" for x in range(4)]
    assert check(single(problem, options, 2)) == "computed"
    assert check(single(problem.replace("词袋模型", "二值词袋模型"), options, 0)) == "manual"
    assert check(single(problem.replace("猫 狗", "猫 羊"), options, 0)) == "manual"
    with pytest.raises(ValueError, match="验算"):
        check(single(problem, options, 0))


def test_compound_range_claim_requires_both_conjuncts_and_a_real_final_print():
    stem = "阅读下面的 Python 程序，下列哪些说法成立？\n```python\ns = 0\nfor i in range(1, 10, 3):\n    s = s + i\nprint(s)\n```"
    options = ["range(1, 10, 3) 会产生 1、4、7、10 四个整数。", "range(1, 10, 3) 依次产生 1、4、7 三个整数。",
               "循环共执行 3 次，print(s) 输出的结果是 12。", "循环结束后 s 的值是 9。"]
    q = dict(kind="multiple_choice", options=options, answer=options[1:3], prompt=stem)
    assert check(q) == "computed"
    for opt in (options[2].replace("3", "4"), options[2].replace("12", "9")):
        with pytest.raises(ValueError, match="C 项"):
            check({**q, "options": [*options[:2], opt, options[3]], "answer": [options[1], opt]})
    assert check({**q, "prompt": stem.replace("print(s)", "print(s+1)")}) == "manual"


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


def test_unmarked_exact_line_with_spaces_is_rejected_even_with_other_undecidable_claims():
    options = ["程序输出 abab (1, 2, 1, 2) [3, 3]", "s + s 是 abab", "t + t 是四元组", "程序输出三个对象。"]
    stem = "执行以下程序后，下列哪些说法成立？\ns = 'ab'\nt = (1, 2)\na = [3]\nprint(s + s, t + t, a + a)"
    question = {"kind": "multiple_choice", "prompt": stem, "options": options, "answer": options[1:3]}
    with pytest.raises(ValueError, match="输出不符"):
        check(question)
    assert check({**question, "answer": options[:3]}) == "manual"
    assert check({**question, "options": ["程序输出至少三个对象", *options[1:]]}) == "manual"


def test_explicit_final_number_disagrees_with_choice_even_if_letter_is_consistent():
    q = single("已扣四次，最后一共有多少个结？", ["9", "12", "13", "16"], 2)
    detail = "共 12 个结。若把一头野猪记成四个结会得到 13。正确结果是12，对应选项c。"
    with pytest.raises(ValueError, match="解析给出的数值"):
        check({**q, "source": {"explanation": detail}})
    for text in ("如果每次多扣一个，正确结果是 12。", "正确答案为 13。", "选项 12 忽略了一次操作。"):
        assert check({**q, "source": {"explanation": text}}) == "manual"
    assert check({**q, "prompt": "下列哪项不可能？", "source": {"explanation": detail}}) == "manual"


@pytest.mark.parametrize(("call", "setup", "expected"), [
    ("print(result)", "xs = ['甲']\nys = ['乙']\nresult = xs + ys", "['甲', '乙']"),
    ("print(len(fruits), fruits.count('苹果'))", "fruits = ['苹果','香蕉','苹果','橙子']", "4 2"),
])
def test_natural_print_wording_and_multiple_arguments(call, setup, expected):
    body = f"{setup}\n{call}"
    stem = f"执行以下代码后，{call} 输出的结果是什么？\n\n{body}"
    opts = [expected, "1", "2", "3"]
    assert check(single(stem, opts, 0)) == "computed"
    assert exercises._extract_verifiable_python(stem) == body
    with pytest.raises(ValueError, match="实际输出"):
        check(single(stem, opts, 1))
    revised = f"手机店店员整理了两份库存清单，并执行以下代码：\n\n{body}\n\n执行后，{call} 输出的结果是什么？"
    assert check(single(revised, opts, 0)) == "computed"
    assert check(single(revised.replace("手机店店员", "假设手机店店员"), opts, 0)) == "manual"
    assert check(single(stem.replace(call, "print(0)", 1), opts, 0)) == "manual"


@pytest.mark.parametrize(("code", "failure"), [
    ("x = 3\ny = 5\nif x > y:\n    z = x + y\nprint(x, y, z)", "第 5 行.*NameError"),
    ("s = 'ab'\nt = 'cd'\nu = s + t\nv = s + s\nw = s + 1", "第 5 行.*TypeError"),
])
def test_multiple_choice_cannot_silently_assume_completion_after_an_exception(code, failure):
    options = ["前两行是赋值语句", "变量保持初值", "循环执行一次", "末行会报错"]
    stem = "执行以下程序后，下列哪些说法成立？\n" + code
    q = {"kind": "multiple_choice", "prompt": stem, "options": options, "answer": options[:2]}
    with pytest.raises(ValueError, match=failure):
        check(q)
    assert check({**q, "answer": [options[0], options[3]]}) == "manual"
    assert check({**q, "prompt": "以下程序异常之前，哪些说法成立？\n" + code}) == "manual"


def test_unknown_external_names_and_builtins_are_not_reported_as_unbound():
    for code in ("print(external)", "if False:\n    len = 1\nprint(len)", "if False:\n    x = 2\nprint(x)"):
        stem = "已知 x = 3，下面程序输出什么？\n" + code
        assert check(single(stem, ["0", "1", "2", "3"], 3)) == "manual"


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


_PHONES = "phone1 = ['华为', '小米']\nphone2 = ['苹果']\nresult = phone1 + phone2\nprint(result)"
_PHONE_OPTIONS = [
    "['华为', '小米', '苹果']", "[['华为', '小米'], '苹果']",
    "['华为', '小米', '苹果', '华为', '小米']", "['华为', '小米']",
]
_PHONE_LEAD = "执行以下代码后，表达式的结果是什么？"


@pytest.mark.parametrize("prompt", [
    _PHONE_LEAD + "\n\n" + _PHONES,
    _PHONE_LEAD + "\r\n\r\n" + _PHONES.replace("\n", "\r\n"),
    "执行以下代码后，表达式 `result` 的值是？\n\n```python\n" + _PHONES + "\n```",
    _PHONES + "\n\n执行以上代码后，表达式的计算结果是什么？",
    "以下代码的执行结果是（ ）。\n\n" + _PHONES,
    "执行以下代码后，表达式的运算结果是？\n" + _PHONES.replace("print(result)", "result"),
    "表达式 `['华为', '小米'] + ['苹果']` 的结果是什么？",
])
def test_phone_concatenation_is_computed_for_generation_and_manual_edits(prompt):
    assert check(single(prompt, _PHONE_OPTIONS, 0)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(prompt, _PHONE_OPTIONS, 1))
    with pytest.raises(ValueError, match="没有选项"):
        check(single(prompt, ["['第一个手机品牌']", *_PHONE_OPTIONS[1:]], 0))


def test_collection_text_comparison_preserves_string_contents_and_detects_multiple_keys():
    prompt = _PHONE_LEAD + "\n\n" + _PHONES
    display = "`［“华为”，‘小米’，\"苹果\"］`"
    choices = [display, *_PHONE_OPTIONS[1:]]
    assert check(single(prompt, choices, 0)) == "computed"
    assert exercises.verify_python_objective_question(prompt, "single", dict(zip("abcd", choices, strict=True)), "a") is None
    assert exercises.verify_python_objective_question(prompt, "single", dict(zip("abcd", choices, strict=True)), "b")
    with pytest.raises(ValueError, match="多个"):
        check(single(prompt, [display, *_PHONE_OPTIONS[:3]], 0))
    claim = prompt.replace("是什么？", "是 " + display + "。")
    assert check({"kind": "boolean", "prompt": claim, "answer": True}) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check({"kind": "boolean", "prompt": claim, "answer": False})
    assert check({"kind": "fill", "prompt": prompt.replace("是什么？", "是 ____。"), "answer": [display]}) == "computed"
    assert not exercises._same_collection_output("['甲，乙']", "['甲,乙']")
    assert not exercises._same_collection_output("['甲，乙']", "['甲'，'乙']")
    assert not exercises._same_collection_output("['甲  乙']", "['甲 乙']")
    assert not exercises._same_collection_output("['甲']", "['甲'] # 备注")
    assert not exercises._same_collection_output("['甲']", "['甲'] + []")
    assert not exercises._same_collection_output("['甲']", "['甲', some_call()]")
    assert not exercises._same_collection_output("[1]", "[True]")


@pytest.mark.parametrize(("program", "answer"), [
    ("fruits = ['苹果', '香蕉', '苹果', '橙子']\nprint(len(fruits) + fruits.count('苹果'))", "6"),
    ("xs = ['甲', '乙', '丙']\nprint(xs[-2:] * 2)", "['乙','丙','乙','丙']"),
    ("xs = [3, 1, 2]\nxs.sort()\nxs[1:2] = [8, 9]\nprint(xs[::-1])", "[3,9,8,1]"),
    ("xs = [1,2]\ny = xs[:]\ny.append(3)\nprint([xs, y])", "[[1,2],[1,2,3]]"),
    ("xs = ('甲', '乙', '甲')\nprint((xs.index('乙'), xs.count('甲')))", "（1，2）"),
    ("xs = ['甲','乙','丙']\nprint('、'.join(xs[::-1]))", "丙、乙、甲"),
    ("items = [1,2]\nitems.insert(0, items.pop())\nprint(items)", "[2,1]"),
    ("xs = ['甲','乙']\nprint(list(reversed(xs)))", "['乙','甲']"),
    ("xs = ['甲','乙']\nprint(list(enumerate(xs,1)))", "[(1,'甲'),(2,'乙')]"),
    ("xs = [1,2]\nprint(list(zip(xs,xs[::-1])))", "[(1,2),(2,1)]"),
    ("a = [1]\nrows = [a, [2]]\nrows.pop(0).append(rows.pop(0))\nprint(a)", "[1,[2]]"),
])
def test_common_sequence_outputs(program, answer):
    prompt = "执行以下代码后，输出结果是什么？\n\n" + program
    options = [answer, "0", "[]", "抛出异常"]
    assert check(single(prompt, options, 0)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(prompt, options, 1))


def test_expression_target_must_be_unambiguous_and_present():
    options = ["[1]", "[2]", "[1, 2]", "[]"]
    program = "\nx = [1]\ny = [2]\nprint(y)"
    assert check(single("执行以下代码后，变量 x 的值是？" + program, options, 0)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single("执行以下代码后，变量 x 的值是？" + program, options, 1))
    for heading in ["变量 z 的值是？", "表达式 x 的结果是什么？", "表达式 x + y 的值是？"]:
        assert check(single("执行以下代码后，" + heading + program, options, 1)) == "manual"
    for snippet in ["print([1])\nprint([2])", "import os\nprint([2])", "print(input())", "print([2])\nx=[3]",
                    "print([2] * 8000)", "x = [2]", "print([2], [1])", "print(reversed([2]))",
                    "print(zip([1],[2]))", "print(enumerate([2]))", "print(list({'甲','乙'}))",
                    "print(unknown([].pop()))"]:
        assert check(single(_PHONE_LEAD + "\n\n" + snippet, options, 1)) == "manual"
    pop = "以下表达式 xs.pop() 的结果是什么？\nxs = [1,2]\nxs.pop()"
    assert check(single(pop, ["1", "2", "3", "4"], 1)) == "computed"
    assert check(single("以下代码输出结果是什么？\nx = [1]\nx + [2]", options, 2)) == "manual"
    failed = _PHONE_LEAD + "\n\nxs = ['甲']\nprint(xs[1])"
    with pytest.raises(ValueError, match=r"第 2 行.*IndexError"):
        check(single(failed, _PHONE_OPTIONS, 0))
    assert check(single(failed, ["IndexError", *_PHONE_OPTIONS[1:]], 0)) == "computed"


_FRUITS = 'fruits = ["苹果", "香蕉", "苹果"]'
_FRUIT_PRINT = 'print(len(fruits) + fruits.count("苹果"))'
_FRUIT_QUERY = f"执行以下代码后，{_FRUIT_PRINT} 的输出是什么？"


@pytest.mark.parametrize("prompt", [
    _FRUIT_QUERY + "\n\n" + _FRUITS,
    _FRUIT_QUERY + "\n\n" + _FRUITS + "\nprint(len(fruits)+fruits.count('苹果'))",
    f"运行下面的程序后，`{_FRUIT_PRINT}`的输出结果为（ ）。\r\n\r\n```python\r\n{_FRUITS}\r\n```",
    f"{_FRUITS}\n\n{_FRUIT_PRINT} 的输出是什么？",
    f"执行以下代码后，{_FRUIT_PRINT} 的输出是多少？\nitems = ['苹果', '香蕉']\nfruits = items + ['苹果']",
])
def test_print_in_query_is_evaluated_after_the_setup(prompt):
    choices = ["4", "5", "3", "6"]
    assert check(single(prompt, choices, 1)) == "computed"
    with pytest.raises(ValueError, match="实际输出"):
        check(single(prompt, choices, 0))
    with pytest.raises(ValueError, match="没有选项"):
        check(single(prompt, ["4", "7", "3", "6"], 0))
    letters = dict(zip("abcd", choices, strict=True))
    assert exercises.verify_python_objective_question(prompt, "single", letters, "b") is None
    assert exercises.verify_python_objective_question(prompt, "single", letters, "a")


def test_print_in_query_does_not_repeat_mutation_or_invent_a_source_line():
    lead = "执行以下代码后，print(xs.pop()) 的输出是什么？"
    for body in ["xs = [1, 2]", "xs = [1, 2]\nprint(xs.pop())"]:
        assert check(single(lead + "\n\n" + body, ["1", "2", "3", "4"], 1)) == "computed"
    assert check({"kind": "fill", "prompt": lead.replace("是什么？", "是 ____。") + "\nxs = [1, 2]", "answer": ["2"]}) == "computed"
    choices = ["1", "2", "IndexError", "ValueError"]
    assert check(single(lead + "\nxs = []", choices, 2)) == "computed"
    with pytest.raises(ValueError, match="问句中的 print 表达式会触发 IndexError"):
        check(single(lead + "\nxs = []", choices, 0))
    with pytest.raises(ValueError, match="程序第 1 行会触发 IndexError"):
        check(single(lead + "\nxs = [][1]", choices, 0))


@pytest.mark.parametrize(("lead", "body"), [
    (_FRUIT_QUERY, _FRUITS + "\nprint(3)"),
    (_FRUIT_QUERY, _FRUITS + "\nprint(3)\n" + _FRUIT_PRINT),
    (_FRUIT_QUERY, _FRUITS + "\n" + _FRUIT_PRINT + "\nfruits = []"),
    (_FRUIT_QUERY, _FRUITS + "\nif True:\n    " + _FRUIT_PRINT),
    (_FRUIT_QUERY, "fruits = input()"),
    (_FRUIT_QUERY, "print = 3\n" + _FRUITS),
    (_FRUIT_QUERY, "import math\n" + _FRUITS),
    (_FRUIT_QUERY, "items = [1]"),
    ("执行以下代码后，print(len(fruits)) 和 print(3) 的输出是什么？", _FRUITS + "\nprint(3)"),
    ("执行以下代码后，print(len(fruits)) or (3) 的输出是什么？", _FRUITS),
    ("执行以下代码后，print(3); (3) 的输出是什么？", _FRUITS),
    ("执行以下代码后，print(input()) 的输出是什么？", _FRUITS + "\nprint(3)"),
    ("执行以下代码后，print(__import__('os')) 的输出是什么？", _FRUITS),
    ("如果替换了一个元素，print(len(fruits)) 的输出是什么？", _FRUITS + "\nprint(len(fruits))"),
])
def test_ambiguous_or_unsupported_print_query_cannot_fall_back_to_unrelated_output(lead, body):
    prompt = lead + "\n\n" + body
    choices = ["4", "5", "3", "6"]
    assert check(single(prompt, choices, 2)) == "manual"
    assert exercises.verify_python_objective_question(prompt, "single", dict(zip("abcd", choices, strict=True)), "b") is None


@pytest.mark.parametrize("source", [
    "print('x'.zfill(3000))", "print(f'{1:3000d}')", "x = [1] * 200\nprint([x] * 200)",
    "x = []\nx.append(x)\nprint(x)", "print(__import__('os'))", "while True:\n    pass\nprint(1)",
    "print({'a', 'b'})", "print(1, end='', end=' ')", "print = 1\nprint(2)", "x=9876\nprint(x is 9876)",
    "def f(x):\n    return x\nprint(f(1, x=2))",
])
def test_unsupported_or_excessive_arithmetic_is_not_executed(source):
    assert exercises._run_pure_python(source) == (False, "")
