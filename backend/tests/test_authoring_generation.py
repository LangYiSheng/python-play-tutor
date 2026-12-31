import asyncio
import json

import httpx
import pytest

from app import case_verification
from app.authoring.generation import _has_filler, _invalid_content, _public_question, _unchanged_task, generate_batch
from app.authoring.generation_coding import _deduplicate_starter, _private_inputs, debug_input_problem, requested_inline_count
from app.authoring.intent import only_explanation, revision_difficulty, same_steps, wants_target_input
from app.course_studio.engine import exercises
from app.course_studio.engine.llm import LLMClient, LLMFailed, _complete_questions


class FakeLLM:
    check_cancel = None

    def __init__(self, *responses):
        self.responses = iter(responses)
        self.calls = []

    def chat_json(self, messages, **kwargs):
        self.calls.append((messages, kwargs))
        return next(self.responses), {}


def slot(kind="single_choice", uid="s1", **kwargs):
    return {"kind": kind, "id": uid, "point_id": 42, "chapter_id": 7, "topic": "循环", "difficulty": "medium", **kwargs}


def generate(slots, model, runner=None):
    return generate_batch(
        slots, llm=model, runner=runner, requirements="用签到场景。", avoid=["旧题标题"],
        pages=[{"page_no": 2, "text": "判断语句", "answer": "private"},
               {"page_no": 1, "text": "循环统计签到", "secret": "private"}],
    )


def raw(**changes):
    return {
        "type": "single", "slot_id": "s1", "page_number": 1, "question": "以下程序输出结果是？\nprint(2+1)",
        "options": {"a": "1", "b": "2", "c": "3", "d": "4"}, "answer": "c", "explanation": "2 加上 1 得到 3。",
        **changes,
    }


def ballot(*keys):
    return {"checks": [
        {"id": index, "choices": [{"fact": "独立核对", "selected": letter in key} for letter in "abcd"]}
        for index, key in enumerate(keys, 1)
    ]}


def test_single_replacement_uses_the_rewrite_route():
    model = FakeLLM({"questions": [raw()]})
    assert generate([slot(replace=True)], model)["s1"]["verification"] == "computed"
    assert model.calls[0][1]["task"] == "revise:basic"


def test_level_change_is_more_than_a_hint_scene_or_reshuffle():
    debug = {"kind": "python", "source": {"coding_type": "debug"}, "prompt": "改正程序", "starter_code": "print(1)"}
    assert _unchanged_task(_public_question(debug), {**debug, "prompt": "改正程序，只需改一处"})
    assert not _unchanged_task(_public_question(debug), {**debug, "starter_code": "print(1 + 1)"})
    blank = {**debug, "source": {"coding_type": "fill_code"}}
    assert not _unchanged_task(_public_question(blank), {**blank, "prompt": "填写代码来实现新的计算条件"})
    trace = {"kind": "boolean", "source": {}, "prompt": "结果为 5。\nx = 5\nprint(x)"}
    assert _unchanged_task(_public_question(trace), {**trace, "prompt": "校园记账。" + trace["prompt"]})
    assert not _unchanged_task(_public_question(trace), {**trace, "prompt": "结果为 5。\nx = 5\nx += 1\nprint(x)"})
    blocks = [{"code": "x = 5"}, {"code": "print(x)"}]
    order = {"kind": "code_order", "source": {}, "structure": {"blocks": blocks}}
    assert _unchanged_task(_public_question(order), {**order, "structure": {"blocks": blocks[::-1]}})


def test_follow_up_difficulty_changes_keep_the_input_goal_and_reject_renumbering():
    original = "构造让程序达到指定输出的输入。"
    assert wants_target_input("", original)
    assert wants_target_input("提高难度，增加边界条件的考查。", original)
    assert not wants_target_input("改为触发异常。", original)
    assert not wants_target_input("换成构造反例。", original)
    assert same_steps("if i%3==0:\n    count+=1", "# 统计偶数\nif i % 2 == 0:\n    count += 1")
    assert not same_steps("for i in range(8):\n    s+=i", "for i in range(8, 0, -1):\n    s+=i")
    assert not same_steps("print('2')", "print('3')")
    assert same_steps("print(", "print(")
    llm = FakeLLM({"questions": [raw(question="输出是什么？\nx = 2\nprint(x + 1)")]})
    result = generate([slot(change_level="down", difficulty="easy",
                            question={"prompt": "看以下程序的输出。\nx = 8\nprint(x + 1)"})], llm)
    assert "未体现难度" in result["s1"]["error"]
    assert "本次降低难度" in llm.calls[0][0][1]["content"]


def test_generated_order_must_not_contain_dummy_steps():
    for text in ("    result = result + 0", "s *= 1", "a = a", "x -= 0", "pass"):
        assert _has_filler([{"code": "for i in nums:"}, {"code": text}])
    for text in ("result = total", "s *= 10", "i += 1", "result = x + 0", "n = n + 0.3"):
        assert not _has_filler([{"code": text}])


def test_counterexample_errors_distinguish_the_problem_without_echoing_private_values():
    for error, hint in (
        ("两个程序不能完全相同", "程序 A 和 B 完全相同"),
        ("请提供正确程序和一个参考反例输入", "示例输入"),
        ("区分用例 private 的结果相同", "输出相同"),
        ("反例中的每个数都必须是指定范围内的整数", "超出"),
    ):
        text = _invalid_content("code_compare", error + " private")
        assert hint in text and "private" not in text


def test_quick_difficulty_actions_are_relative_to_the_accepted_version():
    assert revision_difficulty("降低难度，减少推理步骤。", "中", "balanced") == "easy"
    assert revision_difficulty("请提高难度，增加边界条件。", "易", "hard") == "medium"
    assert revision_difficulty("提高难度。", "难", "medium") == "hard"
    assert revision_difficulty("降低难度。", "易", "medium") == "easy"
    assert revision_difficulty("不要降低难度。", "难", "easy") == "hard"
    assert revision_difficulty("只补充解析。", "中", "balanced") == "medium"
    assert revision_difficulty("降低难度，提高难度。", "中", "balanced") == "medium"


def test_explanation_only_cannot_modify_original_or_copy_its_key():
    assert only_explanation("只补充解析中的关键推理步骤和常见易错点，保留原答案。")
    assert not only_explanation("不只补充解析，还要换个说法。")
    assert not only_explanation("换成图书馆场景，补充解析。")
    original = generate([slot()], FakeLLM({"questions": [raw()]}))["s1"]["question"]
    original["source"]["explanation"] = "private"
    response = raw(answer="b", question="这段内容不应覆盖题目", explanation="先将两个整数相加，再用 print 输出 3。")
    model = FakeLLM({"questions": [response]})
    out = generate([slot(question=original, locked_question=original, edit_scope="explanation", keep_answer=True)], model)["s1"]
    assert out["verification"] == "computed"
    for field in ("title", "prompt", "options", "answer"):
        assert out["question"][field] == original[field]
    assert out["question"]["source"]["explanation"] == response["explanation"]
    assert "private" not in json.dumps(model.calls)
    assert "answer" not in json.loads(model.calls[0][0][1]["content"])["tasks"][0]["original"]


def test_keep_fill_program_and_answer_in_scene_change():
    fill = raw(type="fill_blank", options={}, answer="125",
               question="以下程序的输出是 ____ 。\n\nn = 1\ns = 0\nwhile n < 10:\n    s = s + n\n    n = n + 2\nelse:\n    s = s + 100\nprint(s)",
               explanation="先后累加五个奇数再加上一百。")
    original = generate([slot("fill")], FakeLLM({"questions": [fill]}))["s1"]["question"]
    reply = {"slot_id": "s1", "page_number": 1, "text": "社区服务中心正在组织排队取号活动。", "explanation": "循环累加奇数得到 25，正常结束后再加 100。"}
    model = FakeLLM({"questions": [reply]})
    out = generate([slot("fill", question=original, locked_question=original, edit_scope="scene", keep_answer=True)], model)["s1"]
    assert out["verification"] == "computed"
    assert out["question"]["prompt"] == reply["text"] + "\n\n" + original["prompt"]
    assert out["scene_intro"] == reply["text"]
    assert out["question"]["answer"] == original["answer"] == ["125"]


def test_mixed_batch_binds_ids_pages_and_public_fields():
    model = FakeLLM({"questions": [
        raw(slot_id="s4", type="fill_blank", question="下列代码输出结果是 ____ 。\nprint(0)", answer=0, options={}),
        raw(slot_id="s2", type="true_false", question="循环会一直执行。", answer=False, options={}, page_number=2),
        raw(slot_id="s3", type="multiple", question="下列哪些是偶数？", answer=["b", "d"]),
        raw(answer="c", difficulty="难", knowledge_points=["伪造知识点"], status="ready", chapter_ids=[666]),
    ]}, {"checks": [{"id": 1, "fact": "有正常终止的循环", "judgment": False}, {**ballot("bd")["checks"][0], "id": 2}]})
    original = {"prompt": "原题", "answer": "private", "options": ["可见", {"answer": "private"}],
                "hidden_cases": ["private"], "structure": {"goal": {"reference": "private"}},
                "samples": [{"input": "1", "output": "2", "debug": "private"}], "source": {"explanation": "private"}}
    result = generate([
        slot(question=original, note="保留主题", evidence=[1], point_id=None),
        slot("boolean", "s2", evidence=[2]), slot("multiple_choice", "s3"), slot("fill", "s4"),
    ], model)
    assert len(model.calls) == 2
    assert json.loads(model.calls[1][0][1]["content"]) == [
        {"id": 1, "prompt": "循环会一直执行。", "kind": "boolean"},
        {"id": 2, "prompt": "下列哪些是偶数？", "options": ["1", "2", "3", "4"]},
    ]
    messages, settings = model.calls[0]
    assert settings["task"] == "basic" and settings["allow_partial"]
    user = messages[1]["content"]
    assert all(k in user for k in ["用签到场景", "保留主题", "旧题标题", "原题", "循环统计签到", "可见"])
    assert "private" not in user
    assert [result[k]["question"]["answer"] for k in result] == ["3", False, ["2", "4"], ["0"]]
    q = result["s1"]["question"]
    assert q["status"] == "draft" and q["chapter_ids"] == [7] and not q["knowledge_point_ids"]
    assert q["source"]["difficulty"] == "中" and q["source"]["page_number"] == 1
    assert result["s1"]["verification"] == "computed"
    assert result["s2"]["verification"] == "manual" and result["s2"]["warnings"] == []
    assert result["s2"]["ai_review"] == result["s3"]["ai_review"] == {"status": "matched"}
    assert "ai_review" not in result["s1"]
    assert result["s2"]["question"]["knowledge_point_ids"] == [42]


def test_isolates_bad_missing_and_duplicate_slots_without_reissuing():
    model = FakeLLM({"questions": [raw(), raw(slot_id="s3"), raw(slot_id="s3"), raw(slot_id="s4", page_number=1),
                                   raw(slot_id="unknown")]})
    result = generate([slot(), slot(uid="s2"), slot(uid="s3"), slot(uid="s4", evidence=[2])], model)
    assert list(result) == ["s1", "s2", "s3", "s4"] and "question" in result["s1"]
    tasks = json.loads(model.calls[0][0][1]["content"])["tasks"]
    assert tasks[3]["page_number"] == 2 and "page_number" not in tasks[0]
    assert all(result[k]["retryable"] for k in ["s2", "s3", "s4"])
    assert len(model.calls) == 1
    assert not generate([slot(evidence=[])], model)["s1"]["retryable"]
    for slots in ([slot()] * 2, [slot(), slot("python", "s2")], [slot(uid=str(i)) for i in range(5)]):
        with pytest.raises(ValueError):
            generate(slots, model)
    assert len(model.calls) == 1


def test_missing_citation_recovers_by_exact_excerpt_without_reissuing_a_sibling():
    missing = raw(slot_id="s2", explanation="2 加 1 等于 3。", secret="绝不能外传")
    del missing["page_number"]
    model = FakeLLM(
        {"questions": [missing, raw(page_number="74")]},
        {"citations": [{"slot_id": "s2", "page_number": 37, "quote": "条件组合与逻辑运算"}]},
    )
    result = generate_batch(
        [slot(evidence=[74]), slot(uid="s2", evidence=[32, 37], context_pages=[32, 37, 74])],
        pages=[{"page_no": 32, "text": "真值表"}, {"page_no": 37, "text": "条件组合与逻辑运算"},
               {"page_no": 74, "text": "循环退出的条件"}],
        llm=model, requirements="", avoid=[],
    )
    assert [r["question"]["source"]["page_number"] for r in result.values()] == [74, 37]
    assert len(model.calls) == 2
    messages, settings = model.calls[1]
    data = json.loads(messages[1]["content"])
    assert settings["task"] == "basic"
    assert [p["page_number"] for p in data["pages"]] == [32, 37]
    assert [t["slot_id"] for t in data["tasks"]] == ["s2"]
    assert set(data["tasks"][0]) == {"slot_id", "topic", "question", "evidence"}
    assert "绝不能外传" not in messages[1]["content"]


@pytest.mark.parametrize("citation", [
    {"slot_id": "s1", "page_number": 3, "quote": "超出允许范围的页码"},
    {"slot_id": "s1", "page_number": 1, "quote": "课件里没有这个片段"},
    {"slot_id": "s2", "page_number": 1, "quote": "仅第一张幻灯片有"},
    {"slot_id": "s1", "page_number": 1, "quote": "两页都有相同标题"},
    {"slot_id": "s1", "page_number": True, "quote": "仅第一张幻灯片有"},
])
def test_missing_page_cannot_be_patched_by_unverified_or_ambiguous_evidence(citation):
    model = FakeLLM({"questions": [raw(page_number=None)]}, {"citations": [citation]})
    result = generate_batch(
        [slot(evidence=[1, 2], context_pages=[1, 2, 3])], llm=model, requirements="", avoid=[],
        pages=[{"page_no": 1, "text": "两页都有相同标题\n仅第一张幻灯片有"},
               {"page_no": 2, "text": "两页都有相同标题"}, {"page_no": 3, "text": "超出允许范围的页码"}],
    )["s1"]
    assert result["retryable"] and "没有标明依据页" in result["error"] and "question" not in result


def test_only_one_page_can_be_bound_locally_but_explicit_out_of_scope_is_rejected():
    model = FakeLLM({"questions": [raw(page_number=None), raw(slot_id="s2", page_number=1)]})
    result = generate_batch(
        [slot(evidence=[32]), slot(uid="s2", evidence=[32])],
        pages=[{"page_no": 32, "text": "条件组合"}], llm=model, requirements="", avoid=[],
    )
    assert result["s1"]["question"]["source"]["page_number"] == 32
    assert "超出" in result["s2"]["error"] and len(model.calls) == 1


def test_repeated_definition_supports_explicitly_located_page_only():
    phrase = "AND：一个为假，整体为假"
    model = FakeLLM(
        {"questions": [raw(page_number=None), raw(slot_id="s2", page_number=None)]},
        {"citations": [{"slot_id": "s1", "page_number": 36, "quote": phrase},
                       {"slot_id": "s2", "page_number": 34, "quote": phrase}]},
    )
    result = generate_batch(
        [slot(evidence=[33, 34, 36]), slot(uid="s2", evidence=[33, 34, 36])], llm=model, requirements="", avoid=[],
        pages=[{"page_no": 33, "text": "真值表\n" + phrase}, {"page_no": 34, "text": "OR：一个为真，整体为真"},
               {"page_no": 36, "text": "多条件判断\n" + phrase}],
    )
    assert result["s1"]["question"]["source"]["page_number"] == 36
    assert "没有标明依据页" in result["s2"]["error"]
    assert len(model.calls) == 2


def test_failed_citation_request_does_not_discard_completed_questions():
    class FailingLookup(FakeLLM):
        def chat_json(self, messages, **kwargs):
            if self.calls:
                raise LLMFailed("untrusted provider details")
            return super().chat_json(messages, **kwargs)

    model = FailingLookup({"questions": [raw(page_number=None), raw(slot_id="s2")]})
    result = generate([slot(), slot(uid="s2")], model)
    assert result["s1"]["retryable"] and "暂时无法核对" in result["s1"]["error"]
    assert "untrusted" not in result["s1"]["error"] and result["s2"]["verification"] == "computed"


def test_revise_uses_locked_source_and_private_answer_is_never_in_the_prompt():
    model = FakeLLM({"questions": [raw()]})
    item = slot(evidence=[1], context_pages=[1, 2], keep_answer=True, question={"answer": "private", "prompt": "旧题"})
    generate([item], model)
    encoded = model.calls[0][0][1]["content"]
    task = json.loads(encoded)["tasks"][0]
    assert task["keep_answer"] and task["page_number"] == 1 and task["context_pages"] == [1, 2]
    assert "private" not in encoded


@pytest.mark.parametrize("options", [None, {}, [], ["1", "2", "3", "4"]])
def test_locked_rewrite_uses_only_public_choices_and_requires_independent_solution(options):
    item = slot(keep_answer=True, question={"prompt": "旧题", "answer": "private", "options": ["1", "2", "3", "4"]})
    model = FakeLLM({"questions": [raw(options=options)]})
    q = generate([item], model)["s1"]["question"]
    assert q["options"] == item["question"]["options"] and q["answer"] == "3"
    encoded = model.calls[0][0][1]["content"]
    task = json.loads(encoded)["tasks"][0]
    assert task["fixed_options"] == raw()["options"] and task["original"] == {"prompt": "旧题"}
    assert "private" not in encoded
    for invalid in [raw(options={}, answer="b"), raw(options=["2", "1", "3", "4"])]:
        assert "error" in generate([item], FakeLLM({"questions": [invalid]}))["s1"]


def test_locked_multiple_choice_cannot_override_the_original_options():
    item = slot("multiple_choice", keep_answer=True, question={"prompt": "旧题", "options": ["1", "2", "3", "4"]})
    answer = raw(type="multiple", options={}, answer=["b", "d"], question="下列哪些是偶数？", explanation="能被 2 整除。")
    result = generate([item], FakeLLM({"questions": [answer]}, ballot("bd")))["s1"]
    assert result["question"]["answer"] == ["2", "4"]
    item["keep_answer"] = False
    assert "error" in generate([item], FakeLLM({"questions": [answer]}))["s1"]


def test_locked_selection_binds_exact_text_including_pairs_without_guessing_a_letter():
    choices = ["[2,1] 和 [1,0]", "[2,1] 和 [1,1]", "[1,2] 和 [1,1]", "[2,0] 和 [1,1]"]
    item = slot(keep_answer=True, question={"prompt": "按顺序统计词频", "options": choices, "answer": "private"})
    row = raw(question="按猫和狗的顺序统计两组词频，猫猫狗与狗猫对应哪一项？",
              explanation="第一组猫2狗1，第二组猫1狗1。", selected_options=[choices[1]])
    del row["options"], row["answer"]
    model = FakeLLM({"questions": [row]}, ballot("b"))
    q = generate([item], model)["s1"]["question"]
    assert q["answer"] == choices[1] and q["options"] == choices
    assert "private" not in str(model.calls)
    assert "selected_options" in model.calls[0][0][0]["content"]
    for bad in [{"answer": "a"}, {"selected_options": ["b"]}, {"selected_options": choices[:2]},
                {"selected_options": ["[2,1]"]}, {"selected_options": [choices[1]] * 2}]:
        assert generate([item], FakeLLM({"questions": [row | bad]}))["s1"]["retryable"]
    multi = raw(type="multiple", question="哪些数是偶数？", explanation="能被2整除。", selected_options=["4", "2"])
    del multi["options"], multi["answer"]
    item = slot("multiple_choice", keep_answer=True, question={"prompt": "找偶数", "options": ["1", "2", "3", "4"]})
    assert generate([item], FakeLLM({"questions": [multi]}, ballot("bd")))["s1"]["question"]["answer"] == ["2", "4"]


@pytest.mark.parametrize(("stem", "option", "term"), [
    ("根据房屋面积预测成交价格，属于什么任务？", "回归，成交价格是连续的数值", "成交价格"),
    ("句子A：“猫追狗”", "句子A中“追”在中间", "猫追狗"),
    ("按钮 A 使用 pack()", "只有 A 会显示", "A"),
])
def test_locked_rewrite_keeps_terms_linking_the_stem_to_public_choices(stem, option, term):
    item = slot(keep_answer=True, question={"prompt": stem, "options": [option, "其他", "以上都对", "以上都错"]})
    model = FakeLLM({"questions": [raw(question="图书馆的借阅量是多少？", options={}, answer="a")]})
    result = generate([item], model)["s1"]
    assert term in json.loads(model.calls[0][0][1]["content"])["tasks"][0]["option_terms"]
    assert result["retryable"] and "遗漏" in result["error"]


def test_scenario_retry_combines_one_introduction_with_the_exact_original_problem():
    stem = "根据房屋面积预测房价，属于什么任务？"
    introduction = "图书馆的读书会上，大家讨论了这样一个案例："
    item = slot(keep_answer=True, frame_original=True, example_terms=["图书馆"], question={
        "prompt": stem, "options": ["回归", "分类", "聚类", "降维"], "answer": "private",
    })
    row = raw(introduction=introduction, explanation="房价是连续数值，预测其大小属于回归任务。", answer="a")
    del row["question"], row["options"]
    model = FakeLLM({"questions": [row]}, ballot("a"))
    question = generate([item], model)["s1"]["question"]
    assert question["prompt"] == introduction + stem
    assert json.loads(model.calls[0][0][1]["content"])["tasks"][0]["example_terms"] == ["图书馆"]
    assert question["answer"] == "回归" and question["options"] == item["question"]["options"]
    assert "private" not in model.calls[0][0][1]["content"]
    for invalid in ({"introduction": ""}, {"introduction": "另选一个问题？"}, {"question": "替换原题"}):
        assert "error" in generate([item], FakeLLM({"questions": [row | invalid]}))["s1"]


def test_explicit_short_program_cannot_be_satisfied_by_only_putting_code_in_options():
    from app.authoring.intent import requested_program

    assert requested_program({"note": "考查[引用1]，请使用短程序，要求恰好 2 个选项正确。"})
    assert requested_program({"note": "请给出一段 Python 代码"})
    for text in ("解析使用短程序解释", "可以使用短程序", "采用程序设计题", "不要提供代码", "使用程序阅读题"):
        assert not requested_program({"note": text})
    task = slot(require_snippet=True)
    no_code = raw(question="哪项是序列相加？", options=["1+2", "1-2", "[1]+[2]", "1/2"])
    model = FakeLLM({"questions": [no_code]})
    result = generate([task], model)["s1"]
    assert json.loads(model.calls[0][0][1]["content"])["tasks"][0]["require_snippet"]
    assert result["retryable"] and "缺少老师要求的程序" in result["error"]
    assert generate([task], FakeLLM({"questions": [raw()]}))["s1"]["verification"] == "computed"


def test_only_requested_number_of_correct_choices_is_enforced():
    from app.authoring.intent import correct_choice_count

    assert correct_choice_count("设计恰好两个说法成立的多选题。", "设置三个正确选项") == 2
    assert correct_choice_count("", "只设置 3 个正确答案") == 3
    assert correct_choice_count("将这道多选改成两项正确，另两项是错的。") == 2
    assert correct_choice_count("3 个正确选项") == 3
    for note in ("出两道多选题", "至少需要两个正确选项", "不要设置三个正确选项", "两三个都可以", "例如设计两个正确选项",
                 "两项正确率分别是 70% 和 80%"):
        assert correct_choice_count(note) is None
    row = raw(type="multiple", answer=["a", "b", "c"], question="下列哪些是小于 4 的数？", explanation="1、2、3 均小于 4。")
    for count in (None, 2, 3):
        item = slot("multiple_choice", correct_count=count)
        model = FakeLLM({"questions": [row]}, ballot("abc"))
        result = generate([item], model)["s1"]
        assert json.loads(model.calls[0][0][1]["content"])["tasks"][0].get("correct_count") == count
        if count == 2:
            assert result["retryable"] and "恰好 2 个" in result["error"]
        else:
            assert result["question"]["answer"] == ["1", "2", "3"]


def test_grouped_choice_generation_shuffles_before_independent_check(monkeypatch):
    monkeypatch.setattr("app.authoring.generation.random.shuffle", lambda options: options.reverse())
    item = slot("multiple_choice", correct_count=2)
    row = raw(type="multiple", answer=None, question="以下哪些是偶数？",
              options={"true": ["2", "4"], "false": ["1", "3"]}, explanation="2 和 4 可以被 2 整除。")
    model = FakeLLM({"questions": [row]}, ballot("cd"))
    result = generate([item], model)["s1"]
    assert "distractor_count" in model.calls[0][0][0]["content"]
    assert json.loads(model.calls[0][0][1]["content"])["tasks"][0]["distractor_count"] == 2
    assert result["question"]["options"] == ["3", "1", "4", "2"]
    assert set(result["question"]["answer"]) == {"2", "4"}
    assert json.loads(model.calls[1][0][-1]["content"]) == [
        {"id": 1, "prompt": row["question"], "options": ["3", "1", "4", "2"]},
    ]
    for aligned in ([], ["a", "b"], ["2", "4"]):
        checked = generate([item], FakeLLM({"questions": [row | {"answer": aligned}]}, ballot("cd")))
        assert set(checked["s1"]["question"]["answer"]) == {"2", "4"}
    mixed = FakeLLM({"questions": [row]}, ballot("cd"))
    assert "question" in generate([slot("multiple_choice")], mixed)["s1"]
    assert "distractor_count" not in mixed.calls[0][0][0]["content"]
    for invalid in (
        {"options": {"true": ["2", "4", "6"], "false": ["1"]}},
        {"options": {"true": ["2", "4"], "false": ["1", "2"]}},
        {"options": {"true": ["2", "4"], "false": [None, "3"]}},
        {"answer": ["a", "d"]},
    ):
        assert "error" in generate([item], FakeLLM({"questions": [row | invalid]}))["s1"]


def test_second_read_catches_unmarked_true_claims_without_receiving_the_key_or_retrying_siblings():
    wrong = raw(type="multiple", slot_id="twice", question="哪些说法成立？\ndef f(n):\n    return n * 2\nprint(f(3) + f(4))",
                options=["程序用 def 定义函数。", "程序输出 14。", "返回参数的两倍。", "函数未定义。"],
                answer=["a", "b"], explanation="函数计算两倍的值。")
    other = raw(type="multiple", slot_id="even", question="下列哪些是偶数？", answer=["b", "d"], explanation="2 和 4 是偶数。")
    checks = ballot("abc", "bd")
    checks["checks"].reverse()
    model = FakeLLM({"questions": [wrong, other, raw()]}, checks)
    result = generate([
        slot("multiple_choice", "twice", correct_count=2, note="教师补充"),
        slot("multiple_choice", "even"), slot(),
    ], model)
    assert len(model.calls) == 2 and result["s1"]["verification"] == "computed"
    sent = model.calls[-1][0][1]["content"]
    assert not any(token in sent for token in ("answer", "教师补充", "函数计算两倍的值", "even", "correct_count"))
    assert "独立复核" in result["twice"]["error"] and result["twice"]["retryable"]
    assert result["even"]["verification"] == "manual"


def test_single_and_multiple_share_blind_check_without_assuming_one_correct_selection():
    missing = raw(question="关于函数调用，哪项正确？", answer="a",
                  options=["random.randint(10) 会正常返回", "函数不能复用", "函数没有参数", "函数只能运行一次"])
    ambiguous = raw(slot_id="bow", question="将猫追狗和狗追猫分成单字，用词袋模型向量化。哪项成立？",
                    options=["相同，因为词频相同", "不同", "相同，因为忽略词序", "一定报错"], answer="a")
    # One public option is a substring of another. A single key must match in full.
    correct = raw(slot_id="valid", question="以下哪个词是一个汉字出现两次？",
                  options=["猫", "猫猫", "猫狗", "小狗"], answer="b", explanation="猫字出现两次。")
    other = raw(type="multiple", slot_id="even", question="下列哪些是偶数？", answer=["b", "d"], explanation="2 和 4 是偶数。")
    model = FakeLLM({"questions": [missing, ambiguous, correct, other]}, ballot("", "ac", "b", "bd"))
    result = generate([slot(), slot(uid="bow"), slot(uid="valid"), slot("multiple_choice", "even")], model)
    assert len(model.calls) == 2
    assert all(set(item) == {"id", "prompt", "options"} for item in json.loads(model.calls[1][0][1]["content"]))
    assert result["s1"]["retryable"] and "未找到" in result["s1"]["error"]
    assert result["bow"]["retryable"] and "多项" in result["bow"]["error"]
    assert result["valid"]["verification"] == result["even"]["verification"] == "manual"


def test_incomplete_choice_check_cannot_imply_acceptance_or_touch_other_types():
    from app.authoring.blind_review import review_answers
    from app.authoring.limits import BudgetExceeded, LostLease
    from app.course_studio.engine.llm import InvalidModelJSON

    verified = {"verification": "computed", "question": {"kind": "multiple_choice"}}
    other = {"verification": "sandbox", "question": {"kind": "python"}}
    review_answers({"a": verified, "b": other}, FakeLLM())
    multiple = {"verification": "manual", "question": {
        "kind": "multiple_choice", "options": ["1", "2", "3", "4"], "answer": ["2", "4"], "prompt": "哪些是偶数？",
    }}
    one = ballot("bd")["checks"][0]
    for checks in ([], [one, one], [one | {"id": True}], [one | {"choices": one["choices"][:3]}],
                   [one | {"choices": [{"fact": "不确定", "selected": None}] * 4}]):
        results = {"a": verified, "b": multiple}
        review_answers(results, FakeLLM({"checks": checks}))
        assert results["a"] == verified and results["b"]["retryable"] and "question" not in results["b"]

    class Limited:
        def __init__(self, err):
            self.err = err

        def chat_json(self, *args, **kwargs):
            raise self.err

    results = {"a": verified, "b": multiple}
    review_answers(results, Limited(BudgetExceeded("达到限额")))
    assert results == {"a": verified, "b": {"error": "达到限额", "retryable": False}}
    results = {"a": verified, "b": multiple, "c": other}
    review_answers(results, Limited(InvalidModelJSON("raw model response")))
    assert results["a"] is verified and results["c"] is other
    assert results["b"]["retryable"] and "raw model response" not in results["b"]["error"]
    with pytest.raises(LostLease):
        review_answers({"b": multiple}, Limited(LostLease()))


def test_stable_prefix_and_exclusion_of_malformed_siblings():
    responses = {"questions": [raw(), raw(slot_id="b", answer="b"), raw(slot_id="c", type="multiple"),
                               raw(slot_id="d", question="invalid\u0000text")]}
    model = FakeLLM(responses, {"questions": [raw()]})
    results = generate([slot(), slot(uid="b"), slot(uid="c"), slot(uid="d")], model)
    assert "question" in results["s1"] and all("error" in results[k] for k in "bcd")
    generate([slot(angle="另一个角度")], model)
    a, b = [x[0] for x in model.calls]
    assert a[0] == b[0]
    assert a[1]["content"].split('"tasks":')[0] == b[1]["content"].split('"tasks":')[0]


def test_real_trial_shapes_in_batch_do_not_swap_or_guess_answers():
    cases = [
        raw(type="fill_blank", question="执行下面的程序后，变量 n 的值是多少？请填写一个整数。\n\nn = 8\nn += 2",
            options={}, answer=["10"], explanation="从 8 开始再加 2。"),
        raw(type="fill_blank", slot_id="s2", question="执行程序后输出的结果是 ____。\nn=0\nwhile n < 5:\n    n+=2\nprint(n)",
            options={}, answer="4", explanation="最后一次循环得到 4。"),
        raw(type="fill_blank", slot_id="s3", question="在条件处补充适当的式子。\nif ____:\n    print(n)",
            options={}, answer="n>0", explanation="需要正数。"),
        raw(type="multiple", slot_id="s4", question="下面哪些片段成立？\nA. 1\nB. 2\nC. 3\nD. 4",
            options=dict(zip("abcd", "ABCD", strict=True)), answer=["a", "b"]),
    ]
    result = generate([slot("fill"), slot("fill", "s2"), slot("fill", "s3"), slot("multiple_choice", "s4")],
                      FakeLLM({"questions": cases}))
    assert result["s1"]["verification"] == "computed"
    assert "____" in result["s1"]["question"]["prompt"]
    assert all(result[k]["retryable"] for k in ["s2", "s3", "s4"])


@pytest.mark.parametrize(("code", "answer", "valid"), [
    ('print("成绩：", score)', "87", False),
    ('print("成绩：", score)', "成绩： 87", False),
    ("print(score)\nprint(score)", "87", False),
    ("print(score)", "87", True),
    ("print(-score)", "-87", True),
])
def test_integer_fill_retries_explain_extraneous_print_output(code, answer, valid):
    candidate = raw(
        type="fill_blank", options={}, answer=answer, explanation="变量 score 的值为 87。",
        question=f"以下程序的输出是 ____ 。请只填写一个整数。\n```python\nscore = 87\n{code}\n```",
    )
    model = FakeLLM({"questions": [candidate]})
    result = generate([slot("fill")], model)["s1"]
    task = json.loads(model.calls[0][0][1]["content"])["tasks"][0]
    assert "只能调用一次 print" in task["output_rule"]
    if valid:
        assert result["verification"] == "computed"
    else:
        assert result["retryable"]
        assert "单个整数" in result["error"]


def test_letter_answers_can_only_use_unambiguous_ordered_options():
    row = raw(type="multiple", question="下列哪些是偶数？", answer=["b", "d"], explanation="偶数能被 2 整除。")
    for options in (["1", "2", "3", "4"], ["A. 1", "B. 2", "C. 3", "D. 4"]):
        model = FakeLLM({"questions": [{**row, "options": options}]}, ballot("bd"))
        assert generate([slot("multiple_choice")], model)["s1"]["question"]["answer"] == ["2", "4"]
    for invalid in (["D. 1", "A. 2", "B. 3", "C. 4"], ["1", "2", "3"], ["1", {}, "3", "4"]):
        model = FakeLLM({"questions": [{**row, "options": invalid}]})
        assert generate([slot("multiple_choice")], model)["s1"]["retryable"]


def test_existing_question_revision_and_explanation_use_no_private_context():
    private = "DO_NOT_FORWARD"
    original = raw(type="fill_blank", page=1, question="请填写唯一值 ____。", options={}, answer=[private],
                   explanation=private, hidden_cases=[private], reference_solution=private)
    expected = raw()
    model = FakeLLM({"explanations": [
        {"no": 1, "proposed_answer": "C", "explanation": "相加即得到 3。"},
        {"no": 2, "proposed_answer": "B", "explanation": "该说明与私有答案不一致。"},
        {"no": 3, "proposed_answer": "3", "explanation": "模型自行猜测的答案。"},
        {"no": 4, "proposed_answer": "C", "explanation": "解析其一。"},
        {"no": 4, "proposed_answer": "C", "explanation": "解析其二。"},
        {"no": 5, "proposed_answer": "A", "explanation": "原题答案并非有效键。"},
    ]}, raw(type="fill_blank", question="请输入程序的输出 ____。\nprint(2+1)", options={}, answer="3"))
    review = exercises.generate_question_explanations([expected, expected, original, expected, raw(answer="abc")], model)
    assert review["explanations"] == {1: "相加即得到 3。"}
    assert set(review["flags"]) == {2, 3, 4, 5}
    revision = exercises.ai_edit_objective_question(original, "改成算术题", model)
    assert revision["answer"] == ["3"] and private not in str(model.calls)


def test_in_class_list_deletion_trial_rejects_fault_and_preserves_good_siblings():
    lead = (
        "把列表想成一排垃圾桶，每个桶里放着一个编号。del 相当于直接搬走指定位置的桶，"
        "pop 相当于从指定位置取出一个桶并拿到里面的编号，remove 相当于找到第一个装着指定编号的桶并搬走。"
        "执行以下程序后，输出结果是什么？"
    )
    program = "\nls = [10, 20, 30, 20, 40]\ndel ls[1]\nls.pop(2)\nls.remove(20)\nprint(ls)"
    failing = raw(question=lead + program, options={"a": "[10, 30, 40]", "b": "[10, 30]", "c": "[20]", "d": "[]"},
                  answer="a", explanation="remove(20) 会抛出 ValueError。若忽略异常继续执行，输出 [10, 30, 40]。")
    fixed = {**failing, "slot_id": "s2", "question": lead + program.replace("ls.pop(2)", "ls.pop(0)"),
             "options": {**failing["options"], "b": "[30,40]"}, "answer": "b",
             "explanation": "删除第二项后弹出首项，剩下的 20 可以正常删除。"}
    no_choice = {**fixed, "slot_id": "s3", "options": failing["options"]}
    unsupported = raw(slot_id="s4", question="下面程序输出什么？\nprint(input())",
                      explanation="实际上没有正确选项，只能选择最接近的结果。")
    model = FakeLLM({"questions": [failing, fixed, no_choice, unsupported]})
    result = generate([slot(uid=f"s{i}") for i in range(1, 5)], model)
    assert result["s2"]["verification"] == "computed"
    assert result["s2"]["question"]["answer"] == "[30,40]"
    assert "ValueError" in result["s1"]["error"] and "第 4 行" in result["s1"]["error"]
    assert "没有选项" in result["s3"]["error"]
    assert "解析" in result["s4"]["error"]
    assert all(result[key]["retryable"] for key in ["s1", "s3", "s4"])
    assert len(model.calls) == 1


@pytest.mark.parametrize("kind", ["code_order", "code_compare", "code_input"])
def test_structured_reuses_isolated_verifier(monkeypatch, kind):
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "http://judge.invalid")
    messages = exercises._generation_messages(kind, "", "", "")
    q = {
        "type": kind, "question": "给定整数列表，计算目标结果。", "page_number": 1, "explanation": "逐项计算符合条件的结果。",
    }
    if kind == "code_input":
        q.update(mode="target", parameter="n", input={"type": "integer", "min": 10, "max": 50},
                 code="result = n // 6 + n % 6", expected=7, witness=22)
    else:
        q.update(json.loads(next(s for s in messages[0]["content"].splitlines() if s.startswith('{"structure":'))))
    calls = []

    def judge(source, runner, pair, inputs, label):
        calls.append(label)
        if kind == "code_order":
            return [{"actual": t["expected"]} for t in q["structure"]["tests"]]
        return [{"actual": 7 if kind == "code_input" else int(label.endswith("B"))}]

    monkeypatch.setattr(case_verification, "_run", judge)
    checks = [{"checks": [{"id": 1, "fact": "检验边界输入", "program": q["answer"]["program"]}]}] if kind == "code_compare" else []
    model = FakeLLM({"questions": [q]}, *checks, {"questions": [{**q, "page_number": 99}]})
    result = generate([slot(kind)], model)["s1"]
    assert result["verification"] == "sandbox" and result["question"]["kind"] == kind
    assert len(calls) == (2 if kind == "code_compare" else 1)
    if kind == "code_compare":
        assert result["ai_review"] == {"status": "matched"}
        submitted = json.loads(model.calls[1][0][1]["content"])[0]
        assert submitted["programs"] == q["structure"]["programs"]
        assert not set(submitted).intersection({"answer", "tests", "explanation", "witness", "verification"})
    assert not generate([slot(kind)], model)["s1"]["retryable"]
    original = result["question"]
    original["answer"]["verification"] = "private"
    edit = {"page_number": 1, "text": "图书馆整理图书记录。", "explanation": "按照题目要求分步检查边界。"}
    model = FakeLLM({"questions": [edit]}, *checks)
    revised = generate([slot(kind, question=original, locked_question=original, edit_scope="scene")], model)["s1"]
    assert revised["question"]["prompt"].startswith(edit["text"])
    assert revised["question"]["structure"] == original["structure"]
    assert len(calls) == (4 if kind == "code_compare" else 2)
    assert "private" not in json.dumps(model.calls, ensure_ascii=False)
    task = json.loads(model.calls[0][0][1]["content"])["tasks"][0]["original"]
    assert task["structure"]["input"] == original["structure"]["input"]
    assert "answer" not in task and "verification" not in task["structure"]
    if kind == "code_input":
        model = FakeLLM({"questions": [{**edit, "explanation": "例如输入 100，结果大于 7。"}]})
        blocked = generate([slot(kind, question=original, locked_question=original, edit_scope="explanation")], model)["s1"]
        assert "只允许 10 至 50 的整数" in blocked["error"]
    if kind == "code_compare":
        other = "A" if q["answer"]["program"] == "B" else "B"
        wrong = FakeLLM({"questions": [q]}, {"checks": [{"id": 1, "fact": "复查边界", "program": other}]})
        assert "与标答不同" in generate([slot(kind)], wrong)["s1"]["error"]


def test_debug_distinguishes_protocol_change_from_a_deliberate_logic_bug():
    reference = "a = list(map(int, input().split()))\nprint(sum(a))"
    assert "读取输入" in debug_input_problem("n = int(input())\na = [int(input()) for i in range(n)]", reference)
    assert debug_input_problem("a = input().split()\nprint(sum(a))", reference) is None
    assert debug_input_problem("n=int(input())\nfor i in range(n-1): print(i)", "n=int(input())\nfor i in range(n): print(i)") is None
    starter = "n = int(input())\nprint(n + 1)"
    assert _deduplicate_starter(f"输出两倍。\n{starter}", starter) == "输出两倍。"
    assert _deduplicate_starter(f"输出两倍。\n代码如下：\n```python\n{starter}\n```", starter) == "输出两倍。"
    assert _deduplicate_starter("请修改。\nn = int(input())\nprint(n)", starter).endswith("print(n)")


def coding_raw(**changes):
    return {
        "slot_id": "s1", "title": "计算两倍", "prompt": "输入一个整数 n，输出 n 的两倍。只输出一行整数。", "page_number": 1,
        "input_domain": {"type": "integer", "min": -10, "max": 10},
        "reference_solution": "n = int(input())\nprint(n * 2)  # private",
        "starter_code": "", "explanation": "将输入的整数乘以二。", "hints": ["先读取整数。"],
        "samples": [{"input": str(n), "expected_output": str(n * 2)} for n in (1, 2, 3)],
        "hidden_cases": [{"input": "private", "expected_output": "private"}],
        **changes,
    }


class JudgeDouble:
    def __init__(self, *, fail=""):
        self.fail = fail
        self.calls = []

    def run(self, code, stdin_text, **kwargs):
        # Pure fixture arithmetic. Never execute code supplied by a model.
        self.calls.append((code, stdin_text))
        if self.fail == "network":
            return "infrastructure_error", "", "private", 0
        if self.fail == "blind" and "# blind" in code:
            return "ok", "private", "", 10
        if code.endswith("# starter") or "pass" in code:
            return "ok", "0", "", 1
        return "ok", str(int(stdin_text) * 2), "", 8


@pytest.mark.parametrize("coding_type", ["design", "debug", "fill_code"])
def test_coding_public_projection_and_distinct_hidden_inputs(coding_type):
    q = coding_raw()
    if coding_type == "debug":
        q["starter_code"] = "print(int(input()) + 2)  # starter"
    elif coding_type == "fill_code":
        template = "n = int(input())\n# === 填空区 1 开始 ===\n{}\n# === 填空区 1 结束 ==="
        q["starter_code"] = template.format("pass")
        q["reference_solution"] = template.format("print(n * 2)  # private")
    model = FakeLLM({"questions": [q]}, {"code": q["reference_solution"].replace("private", "blind")})
    judge = JudgeDouble()
    result = generate([slot("python", coding_type=coding_type)], model, judge)["s1"]
    assert result["verification"] == "sandbox"
    payload = result["question"]
    assert payload["source"]["coding_type"] == coding_type and payload["status"] == "draft"
    assert len(payload["hidden_cases"]) == 5
    inputs = {r["input"] for r in payload["samples"] + payload["hidden_cases"]}
    assert len(inputs) == 8 and "private" not in inputs
    assert {x for code, x in judge.calls if "# blind" in code} == inputs
    assert len(model.calls) == 2
    assert "private" not in json.dumps(model.calls, ensure_ascii=False)
    edit = {"page_number": 1, "text": "图书馆整理借书记录。", "explanation": "将借书数量乘以二即可得到结果。"}
    model = FakeLLM({"questions": [edit]}, {"code": q["reference_solution"].replace("private", "blind")})
    repeat = JudgeDouble()
    result = generate([slot("python", coding_type=coding_type, question=payload, locked_question=payload, edit_scope="scene")], model, repeat)["s1"]
    assert result["ai_review"]["status"] == "matched"
    assert result["question"]["prompt"] == edit["text"] + "\n\n" + payload["prompt"]
    for field in ("samples", "answer", "hidden_cases", "starter_code"):
        assert result["question"][field] == payload[field]
    assert "private" not in json.dumps(model.calls, ensure_ascii=False)
    assert {x for code, x in repeat.calls if "# blind" in code} == inputs


def test_failed_judge_does_not_pass_or_publish_logs(monkeypatch):
    monkeypatch.delenv("REBORN_GO_JUDGE_URL", raising=False)
    model = FakeLLM()
    for kind in ("python", "code_order"):
        with pytest.raises(case_verification.CaseVerificationUnavailable):
            generate([slot(kind)], model)
    assert not model.calls
    q = coding_raw()
    with pytest.raises(case_verification.CaseVerificationUnavailable):
        generate([slot("python")], FakeLLM(q), JudgeDouble(fail="network"))
    result = generate([slot("python")], FakeLLM(q, {"code": "print(1)  # blind"}), JudgeDouble(fail="blind"))
    assert "error" in result["s1"] and "private" not in str(result)
    q["samples"][1]["expected_output"] = "0"
    model = FakeLLM(q)
    assert "error" in generate([slot("python")], model, JudgeDouble())["s1"] and len(model.calls) == 1


@pytest.mark.parametrize(("domain", "samples"), [
    ({"type": "word", "max_length": 4}, ["a", "ab", "abc"]),
    ({"type": "list", "min": -1, "max": 8, "max_length": 4}, ["1", "2 3", "-1"]),
    ({"type": "lines", "count": 2, "min": 0, "max": 9}, ["1\n2", "3\n4", "4\n4"]),
    ({"type": "inline", "count": 2, "min": 0, "max": 9}, ["1 2", "3 4", "4 4"]),
])
def test_private_input_domains(domain, samples):
    _, hidden = _private_inputs(domain, samples)
    assert len(set(samples + hidden)) == 8
    with pytest.raises(ValueError):
        _private_inputs(domain, [*samples[:2], "!!!!"])


@pytest.mark.parametrize(("note", "count"), [
    ("单行输入两个小整数", 2),
    ("输入一行，包含 4 个非负整数", 4),
    ("第一行输入两个整数，下一行输入一个整数。", None),
    ("每一行输入两个整数", None),
    ("不要单行输入两个整数，请分两行输入。", None),
    ("不要单行输入两个整数，改成同一行输入三个整数。", 3),
])
def test_single_line_input_only_binds_explicit_requests(note, count):
    assert requested_inline_count(note) == count


def test_coding_one_line_request_rejects_different_input_domain():
    model = FakeLLM(coding_raw())
    result = generate([slot("python", note="单行输入两个小整数")], model, JudgeDouble())["s1"]
    assert "error" in result and len(model.calls) == 1
    assert "inline_count" in str(model.calls)


def test_inline_input_enforces_count_and_separator_in_prompt_and_samples():
    samples = ["1 2 3", "0 1 0", "0 0 1"]
    domain = {"type": "inline", "count": 3, "min": 0, "max": 9}
    _, hidden = _private_inputs(domain, samples, prompt="同一行输入三个整数，输出它们的和。")
    assert all(len(row.split(" ")) == 3 and "\n" not in row for row in hidden)
    for wrong in ["1\n2\n3", "1 2", "1 2 3 4", "2 3 10"]:
        with pytest.raises(ValueError):
            _private_inputs(domain, [*samples[:2], wrong])
    for prompt in ["输入三行，每行一个整数。", "一行输入两个整数。"]:
        with pytest.raises(ValueError, match="单行整数"):
            _private_inputs(domain, samples, prompt=prompt)


@pytest.mark.parametrize("mode", ["lines", "interval"])
def test_interval_respects_stated_order_for_public_and_private_inputs(mode):
    domain = {"type": mode, "count": 2, "min": -10, "max": 20}
    prompt = "输入两个整数 start 和 end，保证 start <= end。"
    samples = ["1\n10", "3\n3", "-5\n5"]
    description, hidden = _private_inputs(domain, samples, prompt=prompt)
    assert len(set(samples + hidden)) == 8 and "起点" not in description
    for case in hidden:
        start, end = map(int, case.splitlines())
        assert -10 <= start <= end <= 20
    with pytest.raises(ValueError, match="起点"):
        _private_inputs(domain, [*samples[:2], "4\n2"], prompt=prompt)


@pytest.mark.parametrize("mode", ["lines", "counted"])
def test_counted_requires_explicit_header_and_validates_actual_length(mode):
    domain = {"type": mode, "count": 2, "min": -10, "max": 20, "max_length": 12}
    prompt = "第一行是一个整数 n，表示接下来要读入的整数个数。接下来共 n 行，每行一个整数。"
    samples = ["3\n1\n2\n3", "2\n4\n5", "4\n1\n2\n3\n4"]
    _, hidden = _private_inputs(domain, samples, prompt=prompt)
    assert len(set(samples + hidden)) == 8
    for case in hidden:
        n, *nums = map(int, case.splitlines())
        assert n == len(nums) and 1 <= n <= 12 and all(-10 <= i <= 20 for i in nums)
    with pytest.raises(ValueError):
        _private_inputs(domain, [*samples[:2], "3\n1\n2"], prompt=prompt)


def test_domain_conflicts_are_rejected_and_matching_range_is_not_repeated():
    domain = {"type": "integer", "min": -5, "max": 100}
    samples = ["1", "2", "3"]
    for prompt in ["给定一个正整数 n。若 n 小于 1，则输出 -1。", "输入一个整数 b，且 b 不为 0。",
                   "输入一个非负整数。", "输入一个整数 n，取值范围为 0 到 20。", "输入整数 n，1 ≤ n ≤ 100。"]:
        with pytest.raises(ValueError):
            _private_inputs(domain, samples, prompt=prompt)
    for prompt in ["输入整数 n，-5 ≤ n ≤ 100。", "输入整数 n，数据范围为 -5 至 100。"]:
        description, _ = _private_inputs(domain, samples, prompt=prompt)
        assert not description
    counted = {**domain, "type": "counted", "max_length": 8}
    prompt = "第一行输入正整数 n（1 ≤ n ≤ 8），接下来 n 行每行一个整数。"
    sizes = ["1\n1", "1\n3", "2\n4\n2"]
    description, _ = _private_inputs(counted, sizes, prompt=prompt)
    assert "≤" not in description and "后续" in description
    with pytest.raises(ValueError, match="首行"):
        _private_inputs(counted, sizes, prompt=prompt.replace("≤ 8", "≤ 9"))


def test_repeated_public_sample_section_is_removed_only_on_exact_match():
    base = "给定一个整数，输出其两倍。\n输入格式：\n第一行为一个整数。\n输出格式：一个整数。"
    samples = "\n\n样例：\n输入：1\n输出：2\n\n输入：2\n输出：4\n\n输入：3\n输出：6"
    row = coding_raw(prompt=base + samples)
    slot_list = [slot("python")]
    good = FakeLLM(row, {"code": "print(2 * int(input()))"})
    prompt = generate(slot_list, good, JudgeDouble())["s1"]["question"]["prompt"]
    assert prompt.count("取值范围") == 1 and prompt.index("取值范围") < prompt.index("输出格式")
    assert "样例" not in prompt
    bad = FakeLLM(coding_raw(prompt=base + samples.replace("输出：6", "输出：8")))
    assert "示例" in generate(slot_list, bad, JudgeDouble())["s1"]["error"]


def test_constant_reference_is_not_validated_by_constant_samples():
    class ConstantJudge:
        def run(self, *args, **kwargs):
            return "ok", "1", "", 5

    model = FakeLLM(coding_raw(
        samples=[{"input": str(n), "expected_output": "1"} for n in (1, 2, 3)],
    ))
    result = generate([slot("python")], model, ConstantJudge())
    assert "error" in result["s1"] and len(model.calls) == 1


class Observer:
    def __init__(self):
        self.events = []

    def before(self, model, max_tokens, input_chars):
        self.events.append(("before", model, max_tokens, input_chars))

    def after(self, status, usage, elapsed, retry_after):
        self.events.append(("after", status, usage, retry_after))


def client(observer):
    return LLMClient({"model": "course", "api_key": "hidden", "base_url": "https://example.invalid", "max_tokens": 600},
                     on_request=observer)


def test_request_observer_accounts_for_partial_completion(monkeypatch):
    spy = Observer()
    content = '{"questions":[' + json.dumps(raw()) + ',{"slot_id":"s2","ques'
    usage = {"total_tokens": 17, "prompt_tokens": 13, "completion_tokens": 4,
             "prompt_tokens_details": {"cached_tokens": 8}, "secret": "private"}

    async def send(self, url, *, headers, json):
        assert json["max_tokens"] == 600
        return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": content}}],
                                         "usage": usage})

    monkeypatch.setattr(httpx.AsyncClient, "post", send)
    results = generate([slot(), slot(uid="s2")], client(spy))
    assert "question" in results["s1"] and results["s2"]["retryable"]
    assert len(spy.events) == 2 and spy.events[0][:3] == ("before", "course", 600)
    assert spy.events[0][-1] > 100
    counters = spy.events[-1][2]
    assert counters["cache_hit_tokens"] == 8 and counters["cache_miss_tokens"] == 5
    assert counters["total_tokens"] == 17 and "secret" not in counters


@pytest.mark.parametrize("content", [
    'Some explanation {"questions":[{"slot_id":"s1"}',
    '{"more":{"questions":[{"slot_id":"s1"}',
    '{"questions":[{"slot_id":"s1","slot_id":"s2"}',
    '{"questions":[{"slot_id":"s1"},{"slot_id":"s2","slot_id":"s3"}',
    '{"questions":[{"slot_id":"s1"}{"slot_id":"s2"}',
    '{"questions":[{"slot_id":"s1"}], "questions":[',
    '{"questions":[{"slot_id":"s1"}]} more text',
    '{"questions":[{},{},{},{},{}',
])
def test_partial_response_only_recovers_unambiguous_top_level_array(content):
    assert _complete_questions(content) is None


@pytest.mark.parametrize("status", [None, 429, 503, 200])
def test_request_observer_settles_once_without_invisible_retries(monkeypatch, status):
    spy = Observer()

    async def send(self, *args, **kwargs):
        if status is None:
            raise httpx.ReadTimeout("private")
        return httpx.Response(status, headers={"Retry-After": "2.5"}, json={"usage": {"prompt_tokens": 3}})

    monkeypatch.setattr(httpx.AsyncClient, "post", send)
    with pytest.raises(LLMFailed) as caught:
        client(spy).chat_json([])
    assert "private" not in str(caught.value) and len(spy.events) == 2
    assert spy.events[1] == ("after", status, {"prompt_tokens": 3} if status else {}, 2.5 if status else None)


def test_metered_request_times_out_even_when_connection_is_kept_alive(monkeypatch):
    spy = Observer()
    model = client(spy)
    model.timeout = 0.05
    closed = []

    async def trickle(self, *args, **kwargs):
        try:
            while True:
                await asyncio.sleep(0.005)
        finally:
            closed.append(True)

    monkeypatch.setattr(httpx.AsyncClient, "post", trickle)
    with pytest.raises(LLMFailed, match="等待响应超时"):
        model.chat_json([])
    assert closed == [True]
    assert len(spy.events) == 2 and spy.events[-1] == ("after", None, {}, None)


@pytest.mark.parametrize("stage", ["before", "after"])
def test_observer_can_interrupt(monkeypatch, stage):
    spy = Observer()
    posts = []

    def interrupt(*args):
        raise RuntimeError("cancelled")

    async def send(self, *args, **kwargs):
        posts.append(1)
        return httpx.Response(200, json={})

    monkeypatch.setattr(spy, stage, interrupt)
    monkeypatch.setattr(httpx.AsyncClient, "post", send)
    with pytest.raises(RuntimeError, match="cancelled"):
        generate([slot()], client(spy))
    assert posts == ([] if stage == "before" else [1])

def test_cited_slide_and_context_are_distinct_and_share_a_prompt_prefix():
    pages = [
        {"page_no": 28, "text": "按值删除首个匹配项"},
        {"page_no": 26, "text": "按索引删除元素"},
        {"page_no": 27, "text": "使用 pop(i) 删除元素并返回其值"},
    ]
    prompt = "垃圾桶里依次放入三张编号纸条。执行下列代码后，输出结果是什么？\nitems = [10, 20, 30]\npicked = items.pop(1)\nprint(picked)"
    good = raw(
        question=prompt, page_number=27, answer="b",
        options={"a": "10", "b": "20", "c": "30", "d": "1"},
        explanation="索引从零开始，pop(1) 移除并返回编号 20，列表剩下 10 和 30。",
    )
    model = FakeLLM({"questions": [good]}, {"questions": [{**good, "page_number": 26}]})
    item = slot(topic="列表删除元素", evidence=[27], context_pages=[26, 27, 28])
    def attempt(note):
        return generate_batch([dict(item, note=note)], llm=model, pages=pages, requirements="用实例", avoid=[])["s1"]

    assert attempt("用垃圾桶做比喻")["verification"] == "computed"
    assert "依据页" in attempt("换个场景")["error"]
    first, second = [m for m, _ in model.calls]
    assert first[0] == second[0]
    assert first[1]["content"].split('"tasks"')[0] == second[1]["content"].split('"tasks"')[0]
    data = json.loads(first[1]["content"])
    assert [p["page_number"] for p in data["pages"]] == [26, 27, 28]
    task = data["tasks"][0]
    assert task["evidence"] == [27] and task["context_pages"] == [26, 27, 28]
    assert "垃圾桶" in task["note"]
