"""V2 authoring. Only synthetic program fixtures are used in local policy tests."""

from copy import deepcopy
import json
import runpy
from types import SimpleNamespace

import pytest

from app.answer_values import same_json
from app.case_verification import CaseVerificationUnavailable, verify_cases
from app.code_compare import validate_module, validate_program
from app.config import ROOT
from app.course_studio.engine import exercises, llm
from app.course_studio.engine.coding_exercises import GoJudgeCodingRunner
from app.course_studio.exercise_store import convert_generated_to_reborn

_STACK = """class Stack:
    def __init__(self):
        self.values = []
    def push(self, n):
        self.values.append(n)
    def top(self):
        return self.values[-1] if self.values else None

def helper(values):
    stack = Stack()
    for n in values:
        stack.push(n)
    return stack.top()

def solve(nums):
    return helper(nums)
"""


@pytest.fixture(scope="module")
def policy():
    return SimpleNamespace(**runpy.run_path(str(ROOT / "shared" / "compare_policy.py")))


@pytest.mark.parametrize(("source", "inputs", "expected", "pair"), [
    (_STACK, [[3, 4], [], [0]], [4, None, 0], False),
    ("def solve(x):\n    x.append(2)\n    return x", [[], [], [1]], [[2], [2], [1, 2]], False),
    ("def solve(x):\n    return x + (3,)", [[1, 2]], [[1, 2, 3]], True),
    ("def solve(x):\n    return sorted(set(x))", [[3, 1, 3]], [[1, 3]], False),
    ("def solve(x):\n    return {n:x.count(n) for n in x}.get(1, 0)", [[1, 2, 1], []], [2, 0], False),
    ("def solve(x):\n    return [n * 2 for n in x if n]", [[1, 0, 3]], [[2, 6]], False),
    ("def solve(x):\n    return any(4//n for n in x)", [[1, 0]], [True], False),
    ("def solve(x):\n    a=[]\n    b=a\n    a += [x]\n    return b", [1], [[1]], False),
    ("def solve(x):\n    return x.strip().upper()", [" hi"], ["HI"], False),
    ("def solve(x):\n    return x % 2 == 0", [1, 0], [False, True], False),
])
def test_shared_policy_compiles_once_but_rebuilds_state_for_each_case(policy, source, inputs, expected, pair):
    compiled = policy.compile_module(source)
    actual = [json.loads(policy.run_module(compiled, json.dumps(x), pair)) for x in inputs]
    assert same_json(actual, expected)


def test_stdio_streams_are_private_and_bounded_and_v1_policy_is_unchanged(policy):
    code = "n = int(input())\nprint(n * 2)"
    compiled = policy.compile_module(code, "stdio")
    assert policy.run_module(compiled, "7\n", False, "stdio") == "14\n"
    assert policy.run_module(compiled, "2\r\n", False, "stdio") == "4\n"
    reading = policy.compile_module("print(sum(map(int, input().split())))", "stdio")
    assert policy.run_module(reading, "1 2 -1", False, "stdio") == "2\n"
    with pytest.raises(EOFError):
        policy.run_module(compiled, "", False, "stdio")
    for source in ("print('x' * 1001)", "print(chr(0))"):
        with pytest.raises(ValueError):
            policy.run_module(policy.compile_module(source, "stdio"), "", False, "stdio")
    with pytest.raises(ValueError):
        validate_program(_STACK)
    with pytest.raises(ValueError):
        validate_module(code, "solve")
    with pytest.raises(ValueError) as bad:
        validate_module("def solve(x):\nreturn x", "solve")
    assert bad.value.__cause__.lineno == 2


@pytest.mark.parametrize("source", [
    "def solve(x): return x.__class__",
    "class X(object):\n    def get(self): return 0\n\ndef solve(x): return X().get()",
    "class X:\n    def __repr__(self): return 'x'\n\ndef solve(x): return X()",
    "def solve(x):\n    import sys\n    return x",
    "def solve(x): return open('file')",
    "def solve(x): return __build_class__",
    "def solve(x): return getattr(x, 'count')",
    "def solve(x=0): return x",
    "def solve(x): return globals()",
    "def solve(x): return x\nsolve(1)",
    "def solve(x):\n    def helper(x): return x\n    return helper(x)",
    "def solve(x): return x\n" + "#" * 12000,
])
def test_new_syntax_forbids_unsafe_features(source):
    with pytest.raises(ValueError):
        validate_module(source, "solve")


@pytest.mark.parametrize("expr", [
    "[1] * 1000000000", "'z' * 1000000000", "list(range(1000000000))", "[1] * 101", "[[1]]", "{1, 2}", "1 / 2",
    "123456789 * 123456789", "sum(i*j for i in range(500) for j in range(500))",
])
def test_v2_policy_limits_work_and_output(policy, expr):
    with pytest.raises(ValueError):
        policy.run_module(policy.compile_module(f"def solve(x): return {expr}"), "0")


@pytest.mark.parametrize("body", [
    "a = [1]\n    for i in range(15):\n        a.extend(a)\n    return len(a)",
    "return len(('x'*1000).join(['a']*100))",
    "return len(('x'*100).replace('x', 'y'*200))",
    "return len([list(range(1000)) for n in range(105)])",
])
def test_sequence_growth_is_bounded_even_for_short_return_values(policy, body):
    with pytest.raises(ValueError):
        policy.run_module(policy.compile_module("def solve(x):\n    " + body), "0")


@pytest.mark.parametrize("body", [
    "return list(set(x))", "return tuple(set(x))", "return str(set(x))",
    "s = set(x)\n    return ','.join(s)", "return set(x).pop()",
    "s = set(x)\n    for item in s:\n        return item",
    "return [item for item in {c for c in x}]", "return ''.join(c for c in set(x))",
    "return list(map(str, set(x)))", "return [i for i,c in enumerate(set(x))]",
    "return [v for i,v in zip(x,set(x))]", "return list(set(x).union({'a'}))",
    "a,b = set(x)\n    return a", "return str({'keys':set(x)})", "return f'{set(x)}'",
    "a = []\n    a[:] = set(x)\n    return a",
])
def test_unordered_set_observations_are_rejected_in_v2(policy, body):
    compiled = policy.compile_module("def solve(x):\n    " + body)
    with pytest.raises(ValueError, match="固定顺序"):
        policy.run_module(compiled, '"ba"')


def test_v2_allows_deterministic_set_operations_and_preserves_nonset_pop(policy):
    for source in ("print(set(input()))", "print([set(input())])", "print(f'{set(input())}')"):
        with pytest.raises(ValueError, match="固定顺序"):
            policy.run_module(policy.compile_module(source, "stdio"), "ba", False, "stdio")
    source = """def solve(x):
    s = set(x)
    s.add('e')
    s.update({'a', 'b'})
    s.discard('b')
    a = s.intersection({'a', 'd', 'e'})
    d = {'v': 4}
    return [len(s), 'a' in s, ''.join(sorted(a)), sorted(s.difference(a)).pop(), d.pop('v')]
"""
    assert json.loads(policy.run_module(policy.compile_module(source), '"bca"')) == [3, True, "ae", "c", 4]
    validate_program("def solve(x): return list(set(x))")


def _comparison():
    return {
        "version": 2, "runner": "solve", "input": {"type": "integer_list"},
        "programs": {"A": "def solve(x): return x[0] if x else None", "B": _STACK},
    }, {"program": "B", "example": {"input": [2, 5]}}


def _order():
    return {
        "version": 2, "runner": "stdio", "layout": "module", "input": {"type": "stdin"},
        "tests": [{"id": "x", "input": "3", "expected": "6"}, {"id": "y", "input": "-2", "expected": "-4"}],
        "blocks": [{"id": "b", "code": "print(x * 2)"}, {"id": "a", "code": "x = int(input())"}],
    }, {"reference_order": ["a", "b"]}


@pytest.fixture
def remote(monkeypatch):
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "https://judge.invalid")
    requests = []

    def run(self, code, stdin_text, **kwargs):
        source, runner, pair, inputs = json.loads(stdin_text)
        assert source not in code and "compile_module(source, runner)" in code
        assert self.base_url == "https://judge.invalid" and not pair
        requests.append((source, inputs))
        if runner == "stdio":
            assert source == "x = int(input())\nprint(x * 2)"
            values = [str(int(x) * 2) + " \r\n" for x in inputs]
        else:
            values = [x[-1 if source == _STACK else 0] if x else None for x in inputs]
        return "ok", json.dumps([{"actual": value} for value in values]), "", 10

    monkeypatch.setattr(GoJudgeCodingRunner, "run", run)
    return requests


def test_verified_answers_are_independent_of_model_claims_and_mismatches_are_located(remote):
    structure, answer = _comparison()
    answer["example"].update(A=123, B=456)
    rows = []
    result = verify_cases("code_compare", structure, answer, rows=rows)
    assert result["example"] == {"input": [2, 5], "A": 2, "B": 5}
    assert answer["example"]["A"] == 123
    assert rows == [{"A": 2, "B": 5}]
    assert len(remote) == 2 and remote[0][1] == remote[1][1] == [[2, 5]]
    with pytest.raises(ValueError, match="多余字段"):
        verify_cases("code_compare", {**structure, "tests": []}, answer)
    with pytest.raises(ValueError, match="多余字段"):
        verify_cases("code_compare", structure, {**answer, "checks": []})


def test_uncertified_batch_is_reverified_but_unchanged_batch_is_not(remote):
    structure, answer = _order()
    raw = {"type": "code_order", "question": "将输入的整数乘以二后输出。", "page_number": 1,
           "structure": structure, "answer": answer, "explanation": "先读整数，再将两倍的值输出。"}
    candidate, error = exercises.normalize_question(raw, "code_order", {1})
    assert candidate and not error
    params = {"stable_id": "draft", "chapter_id": 1, "knowledge_point_ids": [], "source": {}}
    assert convert_generated_to_reborn(candidate, **params)
    assert len(remote) == 1
    changed = deepcopy(candidate)
    changed["structure"]["tests"][0]["expected"] = "100"
    assert convert_generated_to_reborn(changed, **params) is None
    assert len(remote) == 2


def test_unavailable_service_retries_verification_only_and_never_falls_back(monkeypatch):
    calls = []
    structure, answer = _order()
    item = {"type": "code_order", "question": "将输入的整数乘以二后输出。", "page_number": 1,
            "structure": structure, "answer": answer, "explanation": "先读整数，再将两倍的值输出。"}

    def incomplete(*args):
        calls.append("sandbox")
        return "ok", "[{}]", "", 3

    def generate(*args, **kwargs):
        calls.append("model")
        return {"questions": [item]}, {}

    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "https://judge.invalid")
    monkeypatch.setattr(GoJudgeCodingRunner, "run", incomplete)
    with pytest.raises(CaseVerificationUnavailable):
        exercises._generate_kind(SimpleNamespace(chat_json=generate), None, "课程内容", "code_order", 1, {1}, [], "", single_blank_only=True)
    assert calls == ["model", "sandbox", "sandbox"]
    monkeypatch.delenv("REBORN_GO_JUDGE_URL")
    with pytest.raises(CaseVerificationUnavailable, match="未配置"):
        verify_cases("code_order", structure, answer)
    assert len(calls) == 3


def test_runtime_and_invalid_cases_do_not_turn_into_model_answers(monkeypatch):
    structure, answer = _order()
    monkeypatch.setenv("REBORN_GO_JUDGE_URL", "https://judge.invalid")
    response = [{"error": "ZeroDivisionError", "line": 2}, {"actual": "-5"}]
    monkeypatch.setattr(GoJudgeCodingRunner, "run", lambda *args: ("ok", json.dumps(response), "private detail", 3))
    with pytest.raises(ValueError, match=r"公开用例 1.*第 2 行.*ZeroDivisionError") as error:
        verify_cases("code_order", structure, answer)
    assert "private detail" not in str(error.value)
    assert "公开用例 2" in str(error.value) and "实际" in str(error.value)
    response[0]["error"] = "UnorderedSet"
    with pytest.raises(ValueError, match="sorted"):
        verify_cases("code_order", structure, answer)
    structure["tests"][1]["input"] = "3"
    with pytest.raises(ValueError, match="输入不能重复"):
        verify_cases("code_order", structure, answer)


def _comparison_candidate(structure, answer):
    return exercises.normalize_question({
        "type": "code_compare", "question": "返回整数列表最后一项，空列表返回 None。",
        "structure": structure, "answer": answer, "page_number": 1,
        "explanation": "非空列表的下标 -1 取最后一项。",
    }, "code_compare", {1})


def test_ai_comparison_only_verifies_one_private_example(remote):
    structure, answer = _comparison()
    candidate, reason = _comparison_candidate(structure, answer)
    assert candidate and not reason
    assert "tests" not in candidate["structure"]
    assert candidate["answer"] == {"program": "B", "example": {"input": [2, 5], "A": 2, "B": 5}}
    assert [inputs for _, inputs in remote] == [[[2, 5]], [[2, 5]]]


def test_ai_comparison_rejects_non_distinguishing_example_without_replacing_it(remote):
    structure, answer = _comparison()
    answer["example"] = {"input": [1]}
    candidate, reason = _comparison_candidate(structure, answer)
    assert not candidate and "结果相同" in reason
    assert len(remote) == 2


def test_structured_generation_does_not_retry_invalid_json_or_model_failure(remote, monkeypatch):
    calls = []
    client = llm.LLMClient({})

    def respond(self, messages, **kwargs):
        calls.append(messages)
        return "invalid completion", {}

    monkeypatch.setattr(llm.LLMClient, "chat_text", respond)
    pages = [{"page_no": 1, "text": "在整数列表中按顺序取出最后一个元素。列表可以为空，注意索引越界。"}]
    result = exercises.generate_exercises_from_pages(pages, client, counts={"code_compare": 1})
    assert not result["questions"] and not remote
    assert len(calls) == 1
    assert any("模型回复结构异常" in note for note in result["notes"])

    def fail(self, messages, **kwargs):
        calls.append(messages)
        raise llm.LLMFailed("服务暂不可用")

    calls.clear()
    monkeypatch.setattr(llm.LLMClient, "chat_text", fail)
    result = exercises.generate_exercises_from_pages(pages, client, counts={"code_compare": 1})
    assert not result["questions"] and len(calls) == 1


def test_beginner_generation_examples_use_result_and_reject_comprehensions(policy):
    from app.case_contracts import order_source, program_source
    from app.course_studio.engine.structured_exercises import normalize_structure

    for kind in ("code_order", "code_compare"):
        system, user = exercises._generation_messages(kind, "题型", "考点", "资料")
        assert "普通 for 循环" in user["content"]
        sample = json.loads(next(s for s in system["content"].splitlines() if s.startswith('{"structure":')))
        sample["type"] = kind
        structure, answer = normalize_structure(kind, sample)
        assert "setup" in structure

        def run(source, value):
            module = policy.compile_module(source)
            return json.loads(policy.run_module(module, json.dumps(value), False))

        if kind == "code_order":
            source = order_source(structure, answer["reference_order"])
            for row in structure["tests"]:
                assert run(source, row["input"]) == row["expected"]
            repeated = deepcopy(sample)
            repeated["ordered_blocks"][0] = repeated["ordered_blocks"][1] + "  # 重复"
            with pytest.raises(ValueError, match="代码块重复"):
                normalize_structure(kind, repeated)
            sample["ordered_blocks"][0] = "result = [n for n in nums]"
        else:
            outputs = {side: run(program_source(structure, code), answer["example"]["input"])
                       for side, code in structure["programs"].items()}
            assert outputs == {"A": 0, "B": 1}
            sample["structure"]["programs"]["B"] = "result = sum(n for n in nums)"
        with pytest.raises(ValueError, match="普通 for"):
            normalize_structure(kind, sample)
        for bad in (123, "return nums"):
            sample["structure"]["setup"] = bad
            with pytest.raises(ValueError):
                normalize_structure(kind, sample)

def test_generated_conditional_counts_are_split_without_revealing_depths(policy):
    from app.case_contracts import order_source, validate_cases
    from app.course_studio.engine.structured_exercises import normalize_structure

    system = exercises._generation_messages('code_order', '', '', '')[0]['content']
    item = json.loads(next(row for row in system.splitlines() if row.startswith('{"structure":') and 'can_indent' in row))
    item['type'] = 'code_order'
    structure, answer = normalize_structure('code_order', item)
    assert structure['can_indent'] and all(not b['code'][0].isspace() for b in structure['blocks'])
    assert [answer['reference_indents'][k] for k in answer['reference_order']] == [0, 1, 2, 1, 2, 0]
    assert [b['id'] for b in structure['blocks']] != answer['reference_order']
    module = policy.compile_module(order_source(structure, answer['reference_order'], answer['reference_indents']))
    for case in structure['tests']:
        assert json.loads(policy.run_module(module, json.dumps(case['input']))) == case['expected']
    for invalid in (False, 1, 'true'):
        with pytest.raises(ValueError):
            validate_cases('code_order', {**structure, 'can_indent': invalid}, answer)
    with pytest.raises(ValueError):
        validate_cases('code_order', structure, {**answer, 'reference_indents': dict.fromkeys(answer['reference_order'], 0)})
    item['ordered_blocks'][1] = '  if g in counts:'
    with pytest.raises(ValueError, match='4 个空格'):
        normalize_structure('code_order', item)


def test_order_generation_varies_sizes_and_preserves_suites():
    from app.case_contracts import ordered_statements
    from app.course_studio.engine.structured_exercises import normalize_structure

    assert "4、5、4、6、3" in exercises.build_blocks("code_order", 5)
    assert "5、6" in exercises.build_quota_blocks("code_order", [({"title": "列表", "pages": [1]}, 2)], difficulty="challenging")
    assert "目标数" not in exercises.build_blocks("code_compare", 2)
    system = exercises._generation_messages("code_order", "", "", "")[0]["content"]
    sample = json.loads(next(s for s in system.splitlines() if s.startswith('{"structure":')))
    sample["type"] = "code_order"
    parts = ["result.sort()\nresult.reverse()", "for n in nums:", "    if n < 0:\n        result.append(n)", "result.pop()"]
    structure, answer = normalize_structure("code_order", {**sample, "ordered_blocks": parts})
    assert len(structure["blocks"]) == 4
    locked, key = normalize_structure("code_order", {**sample, "ordered_blocks": ["queue = []", *parts]})
    assert locked["setup"] == "result = nums[:]\nqueue = []"
    assert ordered_statements(locked, key["reference_order"]) == "\n".join(parts)
    assert ordered_statements(structure, answer["reference_order"]) == "\n".join(parts)
    for candidate in [
        ["for n in nums:", "    result.append(n)"],
        ["counts = {}", "for n in nums:\n    counts[n] = 1", "best = None\nfor n in counts:\n    best = n", "result = best"],
        ["result.sort()", "result.append(result[1])", "result = result[-1]"],
    ]:
        with pytest.raises(ValueError, match=r"多个独立|三个实际|读回末项"):
            normalize_structure("code_order", {**sample, "ordered_blocks": candidate})

def test_structured_prompts_share_the_runtime_rules_only_for_special_tasks():
    from app.code_compare import COMPARE_BUILTINS, COMPARE_METHODS
    from app.course_studio.engine import prompts

    for kind in ("code_order", "code_compare", "code_input"):
        system = exercises._generation_messages(kind, "", "", "")[0]["content"]
        assert system.count(prompts.STRUCTURED_RULES) == 1
        assert "、".join(COMPARE_BUILTINS) in system
        assert "、".join(COMPARE_METHODS) in system
        assert all(word in system for word in ("eval", "浮点数", "推导式", "位运算", "try/raise"))
    assert prompts.STRUCTURED_RULES not in exercises._generation_messages("single", "", "", "")[0]["content"]
