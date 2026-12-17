"""Code practice generation keeps valid drafts without automatic follow-up requests."""
from types import SimpleNamespace

import pytest

from app.course_studio.engine import exercises

PAGES = [{"page_no": 1, "text": "整数列表中可以有重复的值，按位置读取时请注意下标从零开始。"}]


@pytest.mark.parametrize("kind", ["code_order", "code_compare"])
@pytest.mark.parametrize("by_point", [False, True])
@pytest.mark.parametrize("reply", [{"questions": []}, {"invalid": True}, {"questions": [{"question": "不完整的题目"}]}])
def test_no_automatic_retry_for_short_or_invalid_response(kind, by_point, reply):
    calls = []

    def model(messages, **kwargs):
        calls.append(messages)
        return reply, {}

    quotas = [{"title": "列表", "pages": [1], kind: 2}] if by_point else None
    result = exercises.generate_exercises_from_pages(
        PAGES, SimpleNamespace(chat_json=model), counts={kind: 2}, point_quotas=quotas,
    )
    assert len(calls) == 1 and not result["questions"]
    assert any("本批仍缺 2 道" in note for note in result["notes"])
    stats, = result["generation_stats"]
    assert stats["calls"] == 1 and stats["accepted"] == 0


def test_cross_kind_collision_does_not_start_topup(monkeypatch):
    calls = []

    def model(messages, **kwargs):
        calls.append(messages)
        return {"questions": [{}]}, {}

    def normalize(raw, kind, pages, **kwargs):
        return {
            "type": kind, "page": 1, "question": "排序以后，列表中的第一个数是多少？",
            "knowledge_points": [], "options": {}, "answer": {},
        }, ""

    monkeypatch.setattr(exercises, "normalize_question", normalize)
    monkeypatch.setattr(exercises, "_is_duplicate_in_pool", lambda fp, kind, pool: bool(pool))
    result = exercises.generate_exercises_from_pages(
        PAGES, SimpleNamespace(chat_json=model), counts={"code_order": 1, "code_compare": 1},
    )
    assert len(calls) == 2 and len(result["questions"]) == 1
    assert any("与本次其他题型重复" in note for note in result["notes"])


def test_cancel_during_validation_stops_remaining_candidates():
    class JobCancelled(Exception):
        pass

    def check_cancel():
        raise JobCancelled

    def model(*args, **kwargs):
        return {"questions": [{"question": "待校验题目"}]}, {}

    with pytest.raises(JobCancelled):
        exercises.generate_exercises_from_pages(
            PAGES, SimpleNamespace(chat_json=model, check_cancel=check_cancel), counts={"code_order": 1},
        )

def test_expression_vs_missing_table():
    for stem in ("以下表达式正确的是", "下列表达式中能得到 5 的是", "写出以上表达式的值", "常见表达式有哪些"):
        assert not exercises.check_stem_self_contained(stem)
    for stem in ("根据下表完成计算", "请见上表", "如下表所示", "阅读以下表格"):
        assert exercises.check_stem_self_contained(stem)


def test_task_effort_and_concurrent_quota_calls(monkeypatch):
    import threading

    import httpx

    from app.course_studio.engine.llm import LLMClient

    expected = {"code_order": "minimal", "code_input": "low", "code_compare": "medium"}
    client = LLMClient(dict(base_url="https://example.invalid", api_key="test", model="test",
                            effort="high", task_efforts={**expected, "basic": "none"}))
    concurrent = threading.Barrier(3, timeout=5)
    calls = []
    owner = threading.get_ident()

    def post(self, url, *, json, **kwargs):
        calls.append(json["reasoning_effort"])
        if len(calls) <= 3:
            assert "difference" in json["messages"][0]["content"]
            concurrent.wait()
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"questions":[]}'}}]})

    monkeypatch.setattr(httpx.Client, "post", post)
    progress = []
    result = exercises.generate_by_point_quotas(
        PAGES, client, [{"title": "列表", "pages": [1], **dict.fromkeys(expected, 1)}],
        on_progress=lambda d, total, msg: progress.append((threading.get_ident(), d)),
    )
    assert not concurrent.broken
    assert progress == [(owner, n) for n in range(4)]
    assert sorted(calls) == sorted(expected.values())
    assert len(result["generation_stats"]) == 3
    client.chat_json([], task="basic")
    client.chat_json([], task="review")
    client.chat_json([], task="code_input", effort="none")
    assert calls[-3:] == ["none", "high", "none"]
