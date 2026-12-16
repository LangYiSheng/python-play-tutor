"""Exercise the same bounded repair loop for ordering and comparison."""
import json
from types import SimpleNamespace

import pytest

from app.course_studio.engine.structured_generation import generate


@pytest.mark.parametrize("kind", ["code_order", "code_compare"])
def test_all_failures_are_repaired_by_id_and_only_deficit_is_replaced(kind):
    stats = {}
    groups = []

    def candidate(i, ok=False):
        return {
            "question": f"原题{i}", "type": kind, "explanation": "说明", "structure": {"setup": "ok" if ok else "bad"},
            "answer": {"verification": "private-token", "example": {"input": "private-data"}},
        }

    def model(messages, **kwargs):
        text = messages[-1]["content"]
        if text == "initial":
            return {"questions": [candidate(i, i == 1) for i in range(1, 8)]}, {}
        if text == "replacement":
            return {"questions": [candidate(8, True), candidate(9, True)]}, {}
        assert "private-" not in text
        hints = [json.loads(line) for line in text.splitlines() if line.startswith("{")]
        keys = [row["repair_id"] for row in hints]
        groups.append(keys)
        if len(groups) == 3:
            assert "再次失败" in text
            # A different task with an existing ID cannot be counted as a repair.
            return {"questions": [{"repair_id": "q5", **candidate(10, True)},
                                  {"repair_id": "q3", "structure": {"setup": "ok"}}]}, {}
        return {"questions": [
            {"repair_id": key, "structure": {"setup": "ok" if key not in ("q3", "q5") else "retry"}}
            for key in reversed(keys)
        ]}, {}

    def normalize(raw):
        state = raw["structure"]["setup"]
        if state == "ok":
            return raw, ""
        return None, "再次失败" if state == "retry" else "校验失败"

    questions, _, _ = generate(
        SimpleNamespace(chat_json=model), None, kind, 7, [{"content": "initial"}],
        normalize=normalize, accept=lambda rows: rows,
        replenish=lambda n: [{"content": "replacement" if n == 1 else "wrong"}],
        format_attempts=4, stats=stats,
    )
    assert groups == [["q2", "q3", "q4", "q5"], ["q6", "q7"], ["q5", "q3"]]
    assert {q["question"] for q in questions} == {f"原题{i}" for i in [1, 2, 3, 4, 6, 7, 8]}
    assert stats["calls"] == 5 and stats["first_pass"] == 1 and stats["repair_candidates"] == 6
    assert stats["repaired"] == 5 and stats["replaced"] == 1 and stats["accepted"] == 7
    assert [r["accepted"] for r in stats["rounds"]] == [1, 2, 2, 1, 1]
    assert "private" not in json.dumps(stats)


def test_cancel_between_responses_prevents_repair():
    class JobCancelled(Exception):
        pass

    calls = []

    def check():
        if len(calls) == 2:
            raise JobCancelled

    def model(*args, **kwargs):
        calls.append("model")
        return [{"question": "要修复的题目"}], {}

    def normalize(raw):
        calls.append("validate")
        return None, "错误"

    with pytest.raises(JobCancelled):
        generate(
            SimpleNamespace(chat_json=model, check_cancel=check), None, "code_order", 1, [],
            normalize=normalize, accept=list, replenish=lambda n: [], format_attempts=4, stats={},
        )
    assert calls == ["model", "validate"]

def test_malformed_group_does_not_interrupt_other_repairs():
    requests = []
    stats = {}

    def model(messages, **kwargs):
        requests.append(messages)
        if len(requests) == 1:
            return {"questions": [{"question": f"原题{i}"} for i in range(1, 6)]}, {}
        if len(requests) == 2:
            return {"malformed": []}, {}
        if len(requests) == 3:
            assert "格式不正确" not in messages[-1]["content"]
            return {"questions": [{"repair_id": "q5", "explanation": "修好"}]}, {}
        assert "格式不正确" in messages[-1]["content"]
        assert "原题5" not in messages[1]["content"]
        return {"questions": [{"repair_id": f"q{i}", "explanation": "修好"} for i in range(1, 5)]}, {}

    questions, _, _ = generate(
        SimpleNamespace(chat_json=model), None, "code_compare", 5, [],
        normalize=lambda q: (q, "") if q.get("explanation") else (None, "需要解析"),
        accept=list, replenish=lambda n: [], format_attempts=4, stats=stats,
    )
    assert len(questions) == stats["repaired"] == 5 and stats["calls"] == 4
    assert stats["rounds"][1]["invalid_json"] is True

def test_repair_cannot_flip_comparison_key_even_when_outputs_differ():
    stats = {}
    replies = iter([
        [{"question": "去重后保持顺序", "answer": {"program": "A"}}],
        [{"repair_id": "q1", "answer": {"program": "B"}, "explanation": "与题意矛盾"}],
        [{"repair_id": "q1", "answer": {"program": "A"}, "explanation": "保持顺序"}],
    ])
    questions, _, _ = generate(
        SimpleNamespace(chat_json=lambda *args, **kwargs: (next(replies), {})), None, "code_compare", 1, [],
        normalize=lambda q: (q, "") if q.get("explanation") else (None, "需修正"),
        accept=list, replenish=lambda n: [], format_attempts=4, stats=stats,
    )
    assert stats["rounds"][1]["rejected"] == {"answer_changed": 1}
    assert questions[0]["answer"]["program"] == "A" and stats["calls"] == 3

def test_order_retry_turns_explicit_steps_back_into_normal_blocks():
    stats = {}
    steps = ["x = nums[0]", "nums.sort()", "result = nums.index(x)", "result += 1"]
    candidate = {
        "question": "排序前第一个数，现在排第几？", "type": "code_order",
        "structure": {"setup": ""}, "ordered_blocks": ["result = sorted(nums).index(nums[0]) + 1"],
    }

    def model(messages, **kwargs):
        if not messages:
            return [candidate], {}
        prompt = messages[-1]["content"]
        if "step1" not in prompt:
            assert candidate["ordered_blocks"][0] in prompt
            return [{**candidate, "repair_id": "q1"}], {}
        assert candidate["ordered_blocks"][0] not in prompt
        return [{"repair_id": "q1", "step1": steps[0], "step2": steps[1], "step3": steps[2],
                 "extra_steps": [steps[3]], "explanation": "先记住原值。"}], {}

    questions, _, _ = generate(
        SimpleNamespace(chat_json=model), None, "code_order", 1, [],
        normalize=lambda q: (q, "") if q["ordered_blocks"] == steps else (None, "至少需要三个实际操作"),
        accept=list, replenish=lambda n: [], format_attempts=4, stats=stats,
    )
    assert stats["calls"] == 3 and stats["repaired"] == 1
    assert "step1" not in questions[0] and questions[0]["ordered_blocks"] == steps
