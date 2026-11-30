"""Tests for Course Studio Activity Assembly (inventory, balanced preview, and replacement candidates)."""

from __future__ import annotations

import json
from typing import Any

from course_fixtures import create_test_class
from sqlalchemy import select

from app.auth import hash_password, issue
from app.content_relations import set_activity_questions, set_question_chapters, set_question_knowledge_points
from app.course_studio.contracts import CodingExerciseGenerateRequest, ExerciseGenerateRequest
from app.models import (
    Activity,
    Chapter,
    KnowledgePoint,
    Question,
    QuestionSecret,
    User,
    now,
)

FORBIDDEN_SECRET_KEYS = {"answer", "hidden_cases", "reference_solution", "secret"}


def _seed_question(
    db: Any,
    *,
    instance_id: int,
    owner_id: int | None,
    qid: str,
    title: str,
    kind: str,
    prompt: str,
    chapter_ids: list[int],
    kp_ids: list[int] | None = None,
    status: str = "ready",
    options: list[str] | None = None,
    samples: list[dict[str, str]] | None = None,
    starter_code: str = "",
    interactive: dict[str, str] | None = None,
    source: dict[str, Any] | None = None,
    answer: Any = None,
    hidden_cases: list[dict[str, str]] | None = None,
    deleted: bool = False,
) -> Question:
    q = Question(
        id=qid,
        stable_id=qid,
        course_instance_id=instance_id,
        owner_id=owner_id,
        status=status,
        source_type="imported",
        title=title,
        kind=kind,
        prompt=prompt,
        options=options or [],
        samples=samples or [],
        starter_code=starter_code,
        interactive=interactive,
        source=source or {},
        deleted_at=now() if deleted else None,
    )
    db.add(q)
    db.flush()
    db.add(
        QuestionSecret(
            question_id=q.id,
            answer=answer if answer is not None else "CANARY_SECRET_ANSWER",
            hidden_cases=hidden_cases if hidden_cases is not None else [{"input": "CANARY_HIDDEN_INPUT", "expected_output": "1"}],
        )
    )
    set_question_chapters(db, q.id, chapter_ids)
    set_question_knowledge_points(db, q.id, kp_ids or [])
    return q


def _setup_workspace(client: Any, db: Any, teacher: dict[str, Any]) -> dict[str, Any]:
    headers = teacher["headers"]
    classroom = create_test_class(client, headers=headers, json={"name": "活动组卷测试班"}).json()
    course_id = int(classroom["course_id"])
    ch1 = client.post(f"/api/teacher/courses/{course_id}/chapters", headers=headers, json={"title": "第一章 变量"}).json()
    ch2 = client.post(f"/api/teacher/courses/{course_id}/chapters", headers=headers, json={"title": "第二章 函数"}).json()

    kp1 = KnowledgePoint(
        course_instance_id=course_id,
        stable_id="kp-var-1",
        owner_id=teacher["id"],
        chapter_id=ch1["id"],
        title="变量赋值",
        content={"course_studio": {"section": "1.1"}},
    )
    kp2 = KnowledgePoint(
        course_instance_id=course_id,
        stable_id="kp-loop-2",
        owner_id=teacher["id"],
        chapter_id=ch1["id"],
        title="循环控制",
        content={"course_studio": {"section": "1.2"}},
    )
    kp_other_ch = KnowledgePoint(
        course_instance_id=course_id,
        stable_id="kp-fn-3",
        owner_id=teacher["id"],
        chapter_id=ch2["id"],
        title="函数定义",
        content={"course_studio": {"section": "2.1"}},
    )
    db.add_all([kp1, kp2, kp_other_ch])
    db.commit()

    return {
        "classroom_id": classroom["id"],
        "course_id": course_id,
        "ch1": ch1["id"],
        "ch2": ch2["id"],
        "kp1": kp1.id,
        "kp2": kp2.id,
        "kp_other_ch": kp_other_ch.id,
        "base_url": f"/api/teacher/courses/{course_id}/course-studio/activity-assembly",
    }


def _assert_no_secret_leak(payload: dict[str, Any], raw_text: str) -> None:
    assert "CANARY_SECRET_ANSWER" not in raw_text
    assert "CANARY_HIDDEN_INPUT" not in raw_text
    assert "CANARY_REF_CODE" not in raw_text

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            assert not (FORBIDDEN_SECRET_KEYS & set(node.keys()))
            for val in node.values():
                walk(val)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(payload)


def test_inventory_eligibility_difficulty_and_existing_activities(client: Any, db: Any, teacher: dict[str, Any]) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1, kp2 = ws["course_id"], ws["ch1"], ws["kp1"], ws["kp2"]
    owner = teacher["id"]

    # 1) single_choice ready linked to BOTH kp1 and kp2 (distinct count=1, counted in both KPs)
    q_sc_shared = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-sc-shared",
        title="共享单选",
        kind="single_choice",
        prompt="Python 赋值运算符是什么？",
        chapter_ids=[ch1],
        kp_ids=[kp1, kp2],
        options=["=", "==", ":=", "<-"],
        source={"difficulty": "易", "usage": "both"},
        answer="=",
    )
    # 2) single_choice ready untagged + usage=assessment (eligible for assessment, NOT objective_practice)
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-sc-exam-only",
        title="测验专用单选",
        kind="single_choice",
        prompt="测验专用题干内容",
        chapter_ids=[ch1],
        kp_ids=[],
        options=["A", "B"],
        source={"difficulty": "难", "usage": "assessment"},
        answer="A",
    )
    # 3) single_choice draft on kp1
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-sc-draft",
        title="草稿单选",
        kind="single_choice",
        prompt="草稿题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        status="draft",
        options=["A", "B"],
        source={"difficulty": "易"},
        answer="A",
    )
    # 4) disabled & soft-deleted questions must be ignored everywhere
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-disabled",
        title="已停用单选",
        kind="single_choice",
        prompt="停用题",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        status="disabled",
        options=["A", "B"],
        answer="A",
    )
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-deleted",
        title="已删除单选",
        kind="single_choice",
        prompt="删除题",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        status="ready",
        options=["A", "B"],
        answer="A",
        deleted=True,
    )
    # 5) interactive ready on kp2 (eligible ONLY for objective_practice)
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-interactive",
        title="交互练习",
        kind="interactive",
        prompt="拖拽完成变量赋值",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        interactive={"html": "<div/>", "js": "console.log(1)"},
        source={"difficulty": "中"},
        answer={"ok": True},
    )
    # 6) python fill_code ready WITH samples (eligible for assessment AND programming_practice)
    q_py_fill = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-py-fill",
        title="程序填空题",
        kind="python",
        prompt="补全求和程序",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        samples=[{"input": "3", "output": "6"}],
        source={"coding_type": "fill_code", "difficulty": "易", "usage": "both"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    # 7) python debug ready WITHOUT samples (eligible for assessment ONLY, NOT programming_practice)
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-py-nosamples",
        title="无样例改错题",
        kind="python",
        prompt="修改边界条件",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        samples=[],
        source={"coding_type": "debug", "difficulty": "中", "usage": "both"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    # 8) python design ready WITH samples + usage=assessment (eligible for assessment ONLY)
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-py-exam",
        title="测验专用编程题",
        kind="python",
        prompt="设计质数判断",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        samples=[{"input": "7", "output": "True"}],
        source={"coding_type": "design", "difficulty": "难", "usage": "assessment"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    # 9) python unspecified coding_type ready WITH samples untagged
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-py-unspec",
        title="未分类编程题",
        kind="python",
        prompt="输出 Hello",
        chapter_ids=[ch1],
        kp_ids=[],
        samples=[{"input": "", "output": "Hello"}],
        source={"difficulty": "易", "usage": "practice"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    # 10) python fill_code draft WITH samples on kp2
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-py-draft",
        title="草稿编程题",
        kind="python",
        prompt="草稿编程题干",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        status="draft",
        samples=[{"input": "1", "output": "1"}],
        source={"coding_type": "fill_code", "difficulty": "易"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )

    # Existing activities in ch1
    act_fixed = Activity(
        id=f"c{cid}-act-fixed",
        stable_id="act-fixed",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=owner,
        title="基础练习",
        kind="practice",
        content={"practice_kind": "objective", "required": False, "published": True, "order_index": 1},
    )
    act_goals = Activity(
        id=f"c{cid}-act-goals",
        stable_id="act-goals",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=owner,
        title="目标编程练习",
        kind="practice",
        content={
            "practice_kind": "programming",
            "required": True,
            "published": False,
            "order_index": 2,
            "practice_rules": {"goals": [{"knowledge_point_id": kp1, "total": 1, "by_kind": {"python": 1}}]},
        },
    )
    act_exam = Activity(
        id=f"c{cid}-act-exam",
        stable_id="act-exam",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=owner,
        title="第一章测验",
        kind="assessment",
        content={"required": True, "published": True, "order_index": 3},
    )
    db.add_all([act_fixed, act_goals, act_exam])
    db.flush()
    set_activity_questions(db, act_fixed, [q_sc_shared.id])
    set_activity_questions(db, act_exam, [f"c{cid}-q-sc-exam-only", q_py_fill.id])
    db.commit()

    # Check assessment inventory
    res_assess = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment"},
        headers=teacher["headers"],
    )
    assert res_assess.status_code == 200, res_assess.text
    inv_a = res_assess.json()
    _assert_no_secret_leak(inv_a, res_assess.text)
    assert inv_a["chapter_id"] == ch1
    assert inv_a["chapter_title"] == "第一章 变量"
    # Ready eligible for assessment: sc_exam_only, py_fill, py_nosamples, py_exam = 4
    # (excludes interactive, draft, disabled, deleted, py_unspec[usage=practice], and sc_shared[occupied by act_fixed])
    assert inv_a["total_ready"] == 4
    assert inv_a["excluded_conflict_count"] == 1
    assert inv_a["total_draft"] == 2
    assert inv_a["untagged_ready"] == 1
    assert inv_a["untagged_draft"] == 0
    assert inv_a["ready_by_slot"] == {
        "single_choice": 1,
        "multiple_choice": 0,
        "boolean": 0,
        "fill": 0,
        "python": 3,
        "fill_code": 1,
        "debug": 1,
        "design": 1,
        "unspecified": 0,
    }
    assert inv_a["draft_by_slot"]["single_choice"] == 1
    assert inv_a["draft_by_slot"]["python"] == 1
    assert inv_a["draft_by_slot"]["fill_code"] == 1
    assert inv_a["untagged_ready_by_slot"]["single_choice"] == 1
    assert inv_a["untagged_ready_by_slot"]["python"] == 0
    assert inv_a["untagged_ready_by_slot"]["unspecified"] == 0

    pts = {p["id"]: p for p in inv_a["points"]}
    assert pts[kp1]["section"] == "1.1"
    assert pts[kp1]["ready_total"] == 2  # py_fill + py_nosamples (sc_shared occupied by practice)
    assert pts[kp1]["draft_total"] == 1  # sc_draft
    assert pts[kp2]["section"] == "1.2"
    assert pts[kp2]["ready_total"] == 1  # py_exam (interactive & sc_shared excluded)
    assert pts[kp2]["draft_total"] == 1  # py_draft

    # Existing activities
    existing = inv_a["existing_activities"]
    assert [(a["title"], a["kind"], a["practice_kind"], a["mode"], a["question_count"], a["goal_count"], a["required"], a["published"]) for a in existing] == [
        ("基础练习", "practice", "objective", "fixed", 1, 0, False, True),
        ("目标编程练习", "practice", "programming", "goals", 0, 1, True, False),
        ("第一章测验", "assessment", None, "fixed", 2, 0, True, True),
    ]

    # Check objective_practice inventory
    res_obj = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "objective_practice"},
        headers=teacher["headers"],
    )
    assert res_obj.status_code == 200, res_obj.text
    inv_o = res_obj.json()
    assert inv_o["total_ready"] == 2  # sc_shared + interactive (sc_exam_only excluded by usage=assessment, not conflict)
    assert inv_o["excluded_conflict_count"] == 0
    assert inv_o["total_draft"] == 1  # sc_draft
    assert inv_o["untagged_ready"] == 0
    assert inv_o["ready_by_slot"] == {
        "single_choice": 1,
        "multiple_choice": 0,
        "boolean": 0,
        "fill": 0,
        "interactive": 1,
    }

    # Check programming_practice inventory
    res_prog = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "programming_practice"},
        headers=teacher["headers"],
    )
    assert res_prog.status_code == 200, res_prog.text
    inv_p = res_prog.json()
    assert inv_p["total_ready"] == 1  # py_unspec (py_fill excluded by act_exam conflict; py_nosamples & py_exam ineligible)
    assert inv_p["excluded_conflict_count"] == 1
    assert inv_p["total_draft"] == 1  # py_draft
    assert inv_p["ready_by_slot"] == {
        "python": 1,
        "fill_code": 0,
        "debug": 0,
        "design": 0,
        "unspecified": 1,
    }

    # Check difficulty filter
    res_easy = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment", "difficulty": "易"},
        headers=teacher["headers"],
    )
    assert res_easy.status_code == 200, res_easy.text
    inv_easy = res_easy.json()
    assert inv_easy["total_ready"] == 1  # py_fill (sc_shared occupied by practice; py_unspec usage=practice)
    assert inv_easy["excluded_conflict_count"] == 1
    assert inv_easy["total_draft"] == 2  # sc_draft + py_draft


def test_fixed_preview_sampling_dedup_reroll_ai_hints_and_reborn_parity(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1, kp2 = ws["course_id"], ws["ch1"], ws["kp1"], ws["kp2"]
    owner = teacher["id"]

    # Seed balanced pool across kp1 and kp2 + duplicate stems + untagged + coding subtypes
    q_kp1_a = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-sc-1a", title="单选1A", kind="single_choice",
        prompt="以下哪个关键字用于定义函数？", chapter_ids=[ch1], kp_ids=[kp1], options=["def", "fn"], answer="def",
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-sc-1b", title="单选1B重复题干", kind="single_choice",
        prompt="以下哪个关键字用于定义函数？", chapter_ids=[ch1], kp_ids=[kp1], options=["def", "func"], answer="def",
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-sc-2a", title="单选2A", kind="single_choice",
        prompt="range(3) 的最大值是多少？", chapter_ids=[ch1], kp_ids=[kp2], options=["2", "3"], answer="2",
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-sc-2b", title="单选2B", kind="single_choice",
        prompt="break 语句的作用是什么？", chapter_ids=[ch1], kp_ids=[kp2], options=["终止循环", "跳过本次"], answer="终止循环",
        source={"difficulty": "中"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-bool-2", title="判断2", kind="boolean",
        prompt="while 循环可以搭配 else 使用。", chapter_ids=[ch1], kp_ids=[kp2], answer=True,
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-untagged", title="未关联单选", kind="single_choice",
        prompt="Python 注释使用哪个符号？", chapter_ids=[ch1], kp_ids=[], options=["#", "//"], answer="#",
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-py-fill-1", title="填空编程1", kind="python",
        prompt="计算平方", chapter_ids=[ch1], kp_ids=[kp1], samples=[{"input": "2", "output": "4"}],
        source={"coding_type": "fill_code", "difficulty": "易"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-py-unspec-1", title="未分类编程1", kind="python",
        prompt="原样输出", chapter_ids=[ch1], kp_ids=[kp2], samples=[{"input": "hi", "output": "hi"}],
        source={"difficulty": "易"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    db.commit()

    # 1) Balanced preview across kp1 & kp2 with deterministic seed & stem deduplication
    req = {
        "chapter_id": ch1,
        "category": "assessment",
        "mode": "fixed",
        "knowledge_point_ids": [kp1, kp2],
        "include_untagged": False,
        "quotas": {"single_choice": 2, "boolean": 1, "fill_code": 1},
        "seed": 42,
    }
    res1 = client.post(f"{ws['base_url']}/preview", json=req, headers=teacher["headers"])
    assert res1.status_code == 200, res1.text
    p1 = res1.json()
    _assert_no_secret_leak(p1, res1.text)
    assert p1["ok"] is True
    assert p1["total_requested"] == 4
    assert p1["total_picked"] == 4
    assert p1["total_shortage"] == 0
    assert p1["knowledge_coverage"] == {"covered": 2, "total": 2}
    assert p1["ai_objective_counts"] == {}
    assert p1["ai_coding_counts"] == {}
    assert p1["ai_knowledge_point_ids"] == []
    # Determinism check
    res1_repeat = client.post(f"{ws['base_url']}/preview", json=req, headers=teacher["headers"])
    assert [q["id"] for q in res1_repeat.json()["questions"]] == [q["id"] for q in p1["questions"]]
    # Stem dedup: should NOT pick both sc-1a and sc-1b when unique stems are available
    picked_sc_ids = {q["id"] for q in p1["questions"] if q["slot"] == "single_choice"}
    assert not ({f"c{cid}-sc-1a", f"c{cid}-sc-1b"}.issubset(picked_sc_ids))
    # Untagged question must not be picked when include_untagged=False
    assert f"c{cid}-untagged" not in {q["id"] for q in p1["questions"]}

    # 2) Re-roll with exclude_question_ids prefers fresh questions, falls back when necessary
    res_reroll = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "include_untagged": True,
            "quotas": {"single_choice": 2},
            "exclude_question_ids": [q_kp1_a.id, f"c{cid}-sc-2a"],
            "seed": 7,
        },
        headers=teacher["headers"],
    )
    assert res_reroll.status_code == 200, res_reroll.text
    reroll_ids = {q["id"] for q in res_reroll.json()["questions"]}
    assert len(reroll_ids) == 2
    assert not ({q_kp1_a.id, f"c{cid}-sc-2a"} & reroll_ids)  # 3 fresh single_choice questions exist!

    # Fallback when excluding almost everything
    res_fallback = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 2},
            "exclude_question_ids": [q_kp1_a.id, f"c{cid}-sc-1b"],
            "seed": 7,
        },
        headers=teacher["headers"],
    )
    assert res_fallback.status_code == 200, res_fallback.text
    assert res_fallback.json()["ok"] is True
    assert res_fallback.json()["total_picked"] == 2

    # 3) Real Reborn parity: create assessment & programming_practice activities with previewed question_ids
    act_url = f"/api/teacher/courses/{cid}/activities"
    create_assess = client.post(
        act_url,
        json={
            "id": "assembled-exam-1",
            "chapter_id": ch1,
            "title": "活动组卷测验",
            "kind": "assessment",
            "knowledge_point_ids": [kp1, kp2],
            "question_ids": [q["id"] for q in p1["questions"]],
            "published": True,
        },
        headers=teacher["headers"],
    )
    assert create_assess.status_code == 201, create_assess.text

    # After assembled-exam-1 uses py-fill-1, programming_practice excludes it and picks remaining py-unspec-1
    res_prog_prev = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "quotas": {"python": 1},
            "seed": 11,
        },
        headers=teacher["headers"],
    )
    assert res_prog_prev.status_code == 200, res_prog_prev.text
    prog_prev = res_prog_prev.json()
    assert prog_prev["ok"] is True
    assert [q["id"] for q in prog_prev["questions"]] == [f"c{cid}-py-unspec-1"]
    assert all(q["slot"] == "python" for q in prog_prev["questions"])
    create_prog = client.post(
        act_url,
        json={
            "id": "assembled-prog-1",
            "chapter_id": ch1,
            "title": "活动组卷编程练习",
            "kind": "practice",
            "practice_kind": "programming",
            "knowledge_point_ids": [kp1, kp2],
            "question_ids": [q["id"] for q in prog_prev["questions"]],
            "published": True,
        },
        headers=teacher["headers"],
    )
    assert create_prog.status_code == 201, create_prog.text

    # 4) Shortages & AI gap-fill hints (objective + interactive non-AI + coding scaling)
    # Note: assembled-exam-1 occupied 1 single_choice on kp1, leaving 1 ready single_choice on kp1.
    res_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 5, "fill": 2, "interactive": 2},
        },
        headers=teacher["headers"],
    )
    assert res_short.status_code == 200, res_short.text
    short_data = res_short.json()
    assert short_data["ok"] is False
    assert short_data["total_shortage"] == 8  # 4 single_choice + 2 fill + 2 interactive
    rows_by_slot = {row["slot"]: row for row in short_data["slot_rows"]}
    assert rows_by_slot["interactive"]["ai_supported"] is False
    assert rows_by_slot["single_choice"]["ai_supported"] is True
    assert short_data["ai_objective_counts"] == {"single": 4, "fill_blank": 2}
    assert short_data["ai_knowledge_point_ids"] == [kp1]
    # Validate AI hints directly against ExerciseGenerateRequest contract
    ExerciseGenerateRequest.model_validate({"counts": short_data["ai_objective_counts"]})

    # Generic python shortage -> distributed across fill_code/debug/design capped at 12
    res_py_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "quotas": {"python": 20},
        },
        headers=teacher["headers"],
    )
    assert res_py_short.status_code == 200, res_py_short.text
    py_short = res_py_short.json()
    assert py_short["ok"] is False
    assert sum(py_short["ai_coding_counts"].values()) == 12
    assert all(1 <= v <= 10 for v in py_short["ai_coding_counts"].values())
    CodingExerciseGenerateRequest.model_validate(
        {"counts": py_short["ai_coding_counts"], "knowledge_point_ids": py_short["ai_knowledge_point_ids"]}
    )

    # Subtype coding shortage scaling (8+8+8=24 -> capped to sum<=12) + unspecified ai_supported=False
    res_sub_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "quotas": {"fill_code": 9, "debug": 8, "design": 8, "unspecified": 3},
        },
        headers=teacher["headers"],
    )
    assert res_sub_short.status_code == 200, res_sub_short.text
    sub_short = res_sub_short.json()
    sub_rows = {row["slot"]: row for row in sub_short["slot_rows"]}
    assert sub_rows["unspecified"]["ai_supported"] is False
    assert sum(sub_short["ai_coding_counts"].values()) == 12
    assert set(sub_short["ai_coding_counts"].keys()) == {"fill_code", "debug", "design"}
    CodingExerciseGenerateRequest.model_validate(
        {"counts": sub_short["ai_coding_counts"], "knowledge_point_ids": sub_short["ai_knowledge_point_ids"]}
    )


def test_goals_preview_runtime_parity_cross_kp_contention_and_ai_hints(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1, kp2 = ws["course_id"], ws["ch1"], ws["kp1"], ws["kp2"]
    owner = teacher["id"]

    # Seed ONLY ONE shared objective question linked to BOTH kp1 and kp2 (difficulty="易")
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-shared-only", title="跨知识点共享题", kind="single_choice",
        prompt="共享题干", chapter_ids=[ch1], kp_ids=[kp1, kp2], options=["A", "B"], answer="A",
        source={"difficulty": "易"},
    )
    # Plus one draft on kp2
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-draft-kp2", title="草稿题", kind="boolean",
        prompt="草稿判断", chapter_ids=[ch1], kp_ids=[kp2], status="draft", answer=True,
    )
    # Plus one ready python question with samples on kp1
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-py-kp1", title="编程题1", kind="python",
        prompt="输出 1", chapter_ids=[ch1], kp_ids=[kp1], samples=[{"input": "", "output": "1"}],
        source={"coding_type": "design", "difficulty": "易"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    db.commit()

    # 1) Cross-KP contention: each goal individually sees available_ready=1 -> shortage=0,
    #    but allocate_initial fails due to cross-KP deduplication!
    res_contention = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "goals",
            "goals": [
                {"knowledge_point_id": kp1, "total": 1, "by_kind": {}},
                {"knowledge_point_id": kp2, "total": 1, "by_kind": {}},
            ],
        },
        headers=teacher["headers"],
    )
    assert res_contention.status_code == 200, res_contention.text
    c_data = res_contention.json()
    _assert_no_secret_leak(c_data, res_contention.text)
    assert c_data["ok"] is False
    assert all(row["shortage"] == 0 for row in c_data["goal_rows"])
    assert "去重" in c_data["global_error"]
    assert c_data["total_shortage"] >= 1
    assert len(c_data["ai_point_quotas"]) >= 1
    ExerciseGenerateRequest.model_validate({"point_quotas": c_data["ai_point_quotas"]})

    # 2) Individual goal shortages (typed + untyped) produce valid ai_point_quotas
    res_obj_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "goals",
            "goals": [
                {"knowledge_point_id": kp1, "total": 4, "by_kind": {"boolean": 2}},
            ],
        },
        headers=teacher["headers"],
    )
    assert res_obj_short.status_code == 200, res_obj_short.text
    os_data = res_obj_short.json()
    assert os_data["ok"] is False
    g_row = os_data["goal_rows"][0]
    assert g_row["required_total"] == 4
    assert g_row["available_ready"] == 1
    assert g_row["by_kind_shortages"] == {"boolean": 2}
    assert g_row["shortage"] == 3  # max(4-1=3, 2) = 3 (2 boolean + 1 untyped)
    assert len(os_data["ai_point_quotas"]) == 1
    pq = os_data["ai_point_quotas"][0]
    assert pq["knowledge_point_id"] == kp1
    assert pq["true_false"] == 2
    assert pq["single"] == 1
    ExerciseGenerateRequest.model_validate({"point_quotas": os_data["ai_point_quotas"]})

    # 3) Programming practice goals shortage produces valid ai_coding_counts + ai_knowledge_point_ids
    res_prog_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "goals",
            "goals": [
                {"knowledge_point_id": kp1, "total": 3, "by_kind": {"python": 3}},
                {"knowledge_point_id": kp2, "total": 2, "by_kind": {}},
            ],
        },
        headers=teacher["headers"],
    )
    assert res_prog_short.status_code == 200, res_prog_short.text
    ps_data = res_prog_short.json()
    assert ps_data["ok"] is False
    assert ps_data["total_shortage"] == 4  # kp1 needs 2, kp2 needs 2
    assert ps_data["ai_knowledge_point_ids"] == [kp1, kp2]
    assert sum(ps_data["ai_coding_counts"].values()) == 4
    CodingExerciseGenerateRequest.model_validate(
        {"counts": ps_data["ai_coding_counts"], "knowledge_point_ids": ps_data["ai_knowledge_point_ids"]}
    )

    # 4) Goals mode ignores difficulty filter to match runtime candidate_pool & configure_practice 100%
    res_goals_ok = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "goals",
            "difficulty": "难",
            "goals": [{"knowledge_point_id": kp1, "total": 1, "by_kind": {"python": 1}}],
        },
        headers=teacher["headers"],
    )
    assert res_goals_ok.status_code == 200, res_goals_ok.text
    ok_data = res_goals_ok.json()
    assert ok_data["ok"] is True
    assert ok_data["total_picked"] == 1
    assert ok_data["global_error"] == ""

    # Verify Reborn POST /activities accepts these exact rules
    create_goals = client.post(
        f"/api/teacher/courses/{cid}/activities",
        json={
            "id": "goals-prog-verified",
            "chapter_id": ch1,
            "title": "校验通过的目标编程练习",
            "kind": "practice",
            "practice_kind": "programming",
            "practice_rules": {"goals": [{"knowledge_point_id": kp1, "total": 1, "by_kind": {"python": 1}}]},
            "published": True,
        },
        headers=teacher["headers"],
    )
    assert create_goals.status_code == 201, create_goals.text

    # 5) Goals mode reserve (补充配额): requires required_total + reserve distinct questions and suggests AI gap-fill
    res_reserve_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "mode": "goals",
            "goals": [{"knowledge_point_id": kp1, "total": 1, "reserve": 2, "by_kind": {"python": 1}}],
        },
        headers=teacher["headers"],
    )
    assert res_reserve_short.status_code == 200, res_reserve_short.text
    rev_data = res_reserve_short.json()
    assert rev_data["ok"] is False
    assert rev_data["total_requested"] == 3
    assert rev_data["total_shortage"] == 2
    assert rev_data["goal_rows"][0]["required_total"] == 1
    assert rev_data["goal_rows"][0]["reserve"] == 2
    assert rev_data["goal_rows"][0]["target_pool_total"] == 3
    assert rev_data["goal_rows"][0]["shortage"] == 2
    assert sum(rev_data["ai_coding_counts"].values()) == 2
    # Reserve-only shortage still keeps exact base goal in feasible_goals so teacher can publish directly
    assert rev_data["feasible_goals"] == [{"knowledge_point_id": kp1, "total": 1, "by_kind": {"python": 1}}]

    # 6) Hard shortage (shared KP + 0-question KP + missing by_kind) -> feasible_goals computes maximal valid lowered goals
    kp_empty = client.post(
        f"/api/teacher/courses/{cid}/knowledge-points",
        json={"chapter_id": ch1, "title": "无题知识点"},
        headers=teacher["headers"],
    ).json()["id"]
    res_hard_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "goals",
            "goals": [
                {"knowledge_point_id": kp1, "total": 3, "reserve": 2, "by_kind": {"single_choice": 2, "boolean": 1}},
                {"knowledge_point_id": kp2, "total": 3, "reserve": 1, "by_kind": {}},
                {"knowledge_point_id": kp_empty, "total": 2, "reserve": 1, "by_kind": {}},
            ],
        },
        headers=teacher["headers"],
    )
    assert res_hard_short.status_code == 200, res_hard_short.text
    hard_data = res_hard_short.json()
    assert hard_data["ok"] is False
    feasible = hard_data["feasible_goals"]
    assert kp_empty not in {g["knowledge_point_id"] for g in feasible}
    assert len(feasible) >= 1
    # Lowered feasible_goals MUST be accepted directly by Reborn POST /activities (published=True)
    create_lowered = client.post(
        f"/api/teacher/courses/{cid}/activities",
        json={
            "id": "goals-obj-lowered-publish",
            "chapter_id": ch1,
            "title": "降配发布客观题练习",
            "kind": "practice",
            "practice_kind": "objective",
            "knowledge_point_ids": [g["knowledge_point_id"] for g in feasible],
            "practice_rules": {"goals": feasible},
            "published": True,
        },
        headers=teacher["headers"],
    )
    assert create_lowered.status_code == 201, create_lowered.text


def test_replacement_candidates_filtering_and_preference_sorting(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1, kp2 = ws["course_id"], ws["ch1"], ws["kp1"], ws["kp2"]
    owner = teacher["id"]

    q1 = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-1", title="Z优先同知识点题", kind="single_choice",
        prompt="题1", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易"},
    )
    q2 = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-2", title="A其他知识点题", kind="single_choice",
        prompt="题2", chapter_ids=[ch1], kp_ids=[kp2], options=["A", "B"], answer="A", source={"difficulty": "易"},
    )
    q_excl = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-excl", title="已选排除题", kind="single_choice",
        prompt="题3", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-draft", title="草稿不可选", kind="single_choice",
        prompt="题4", chapter_ids=[ch1], kp_ids=[kp1], status="draft", options=["A", "B"], answer="A",
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-hard", title="难题", kind="single_choice",
        prompt="题5", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "难"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-cand-untagged", title="B未关联题", kind="single_choice",
        prompt="题6", chapter_ids=[ch1], kp_ids=[], options=["A", "B"], answer="A", source={"difficulty": "易"},
    )
    db.commit()

    # Scope = [kp1, kp2], prefer kp1, exclude q_excl, difficulty=易
    res = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "slot": "single_choice",
            "knowledge_point_ids": [kp1, kp2],
            "include_untagged": False,
            "difficulty": "易",
            "exclude_question_ids": [q_excl.id],
            "prefer_knowledge_point_ids": [kp1],
        },
        headers=teacher["headers"],
    )
    assert res.status_code == 200, res.text
    data = res.json()
    _assert_no_secret_leak(data, res.text)
    assert [item["id"] for item in data["candidates"]] == [q1.id, q2.id]
    assert data["candidates"][0]["slot"] == "single_choice"

    # Whole chapter when knowledge_point_ids=[] and include_untagged=False -> includes untagged too
    res_all = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "slot": "single_choice",
            "difficulty": "易",
            "exclude_question_ids": [q_excl.id],
            "prefer_knowledge_point_ids": [kp1],
        },
        headers=teacher["headers"],
    )
    assert res_all.status_code == 200, res_all.text
    assert [item["id"] for item in res_all.json()["candidates"]] == [q1.id, q2.id, f"c{cid}-cand-untagged"]


def test_validation_rules_and_multi_teacher_isolation(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
    admin_account: dict[str, Any],
    student: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, ch2, kp1, kp_other_ch = ws["course_id"], ws["ch1"], ws["ch2"], ws["kp1"], ws["kp_other_ch"]

    # Create second teacher
    other_teacher = User(
        student_id="T-OTHER-999",
        name="其他教师",
        role="teacher",
        password_hash=hash_password("teacher-pass-123"),
    )
    db.add(other_teacher)
    db.commit()
    other_headers = {"Authorization": "Bearer " + issue(db, other_teacher)["access_token"]}

    # Inject another teacher's private chapter, KP, question, and activity into same course instance
    ch_private = Chapter(
        course_instance_id=cid,
        stable_id="ch-other-private",
        title="他人私有章",
        order_index=99,
        owner_id=other_teacher.id,
    )
    kp_private = KnowledgePoint(
        course_instance_id=cid,
        stable_id="kp-other-private",
        chapter_id=ch1,
        title="他人私有知识点",
        owner_id=other_teacher.id,
        content={},
    )
    db.add_all([ch_private, kp_private])
    db.flush()
    _seed_question(
        db,
        instance_id=cid,
        owner_id=other_teacher.id,
        qid=f"c{cid}-q-other-private",
        title="他人私有题",
        kind="single_choice",
        prompt="私有题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        answer="A",
    )
    db.add(
        Activity(
            id=f"c{cid}-act-other-private",
            stable_id="act-other-private",
            course_instance_id=cid,
            chapter_id=ch1,
            owner_id=other_teacher.id,
            title="他人私有活动",
            kind="practice",
            content={"practice_kind": "objective", "published": True},
        )
    )
    db.commit()

    # 1) Student forbidden
    assert (
        client.get(
            f"{ws['base_url']}/inventory",
            params={"chapter_id": ch1, "category": "assessment"},
            headers=student["headers"],
        ).status_code
        == 403
    )

    # 2) Other teacher forbidden on course
    assert (
        client.get(
            f"{ws['base_url']}/inventory",
            params={"chapter_id": ch1, "category": "assessment"},
            headers=other_headers,
        ).status_code
        == 403
    )

    # 3) Teacher A forbidden from another teacher's private chapter & private KP
    assert (
        client.get(
            f"{ws['base_url']}/inventory",
            params={"chapter_id": ch_private.id, "category": "assessment"},
            headers=teacher["headers"],
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "assessment",
                "knowledge_point_ids": [kp_private.id],
                "quotas": {"single_choice": 1},
            },
            headers=teacher["headers"],
        ).status_code
        == 403
    )

    # 4) Inventory restricts questions to {None, course.teacher_id} for BOTH teacher and admin
    #    (matching assign_activity_questions & candidate_pool parity), while admin still sees course KPs/activities.
    _seed_question(
        db,
        instance_id=cid,
        owner_id=teacher["id"],
        qid=f"c{cid}-q-course-owner",
        title="课程教师题",
        kind="single_choice",
        prompt="课程教师题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        answer="A",
    )
    _seed_question(
        db,
        instance_id=cid,
        owner_id=None,
        qid=f"c{cid}-q-shared",
        title="共享题库题",
        kind="single_choice",
        prompt="共享题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        answer="A",
    )
    db.commit()

    inv_teacher = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment"},
        headers=teacher["headers"],
    ).json()
    assert inv_teacher["total_ready"] == 2
    assert kp_private.id not in {p["id"] for p in inv_teacher["points"]}
    assert f"c{cid}-act-other-private" not in {a["id"] for a in inv_teacher["existing_activities"]}

    inv_admin = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment"},
        headers=admin_account["headers"],
    ).json()
    # Other teacher's private question must NOT be counted even for admin (would 403 on POST /activities).
    assert inv_admin["total_ready"] == 2
    assert kp_private.id in {p["id"] for p in inv_admin["points"]}
    assert f"c{cid}-act-other-private" in {a["id"] for a in inv_admin["existing_activities"]}

    # Admin preview & save via POST /activities succeeds end-to-end with zero 403 mismatch.
    admin_prev = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 2},
            "seed": 1,
        },
        headers=admin_account["headers"],
    )
    assert admin_prev.status_code == 200, admin_prev.text
    admin_qids = [q["id"] for q in admin_prev.json()["questions"]]
    assert len(admin_qids) == 2
    assert f"c{cid}-q-other-private" not in admin_qids
    admin_save = client.post(
        f"/api/teacher/courses/{cid}/activities",
        json={
            "id": "act-admin-assembled",
            "chapter_id": ch1,
            "title": "管理员组装测验",
            "kind": "assessment",
            "required": True,
            "published": True,
            "question_ids": admin_qids,
            "knowledge_point_ids": [kp1],
        },
        headers=admin_account["headers"],
    )
    assert admin_save.status_code == 201, admin_save.text

    # Replacement candidates ignore stale/deleted prefer_knowledge_point_ids gracefully instead of 422.
    res_stale_pref = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "slot": "single_choice",
            "knowledge_point_ids": [kp1],
            "prefer_knowledge_point_ids": [999999],
        },
        headers=teacher["headers"],
    )
    assert res_stale_pref.status_code == 200, res_stale_pref.text
    assert len(res_stale_pref.json()["candidates"]) == 2

    # 5) Validation checks (422s)
    # Extra field forbidden
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "assessment",
                "knowledge_point_ids": [kp1],
                "quotas": {"single_choice": 1},
                "unexpected": 1,
            },
            headers=teacher["headers"],
        ).status_code
        == 422
    )
    # Assessment goals mode forbidden
    res_ag = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "goals",
            "goals": [{"knowledge_point_id": kp1, "total": 1}],
        },
        headers=teacher["headers"],
    )
    assert res_ag.status_code == 422
    assert "章节测验仅支持固定题单模式" in res_ag.json()["detail"]

    # Fixed mode requires KP or include_untagged
    res_no_scope = client.post(
        f"{ws['base_url']}/preview",
        json={"chapter_id": ch1, "category": "assessment", "quotas": {"single_choice": 1}},
        headers=teacher["headers"],
    )
    assert res_no_scope.status_code == 422
    assert "请至少选择一个知识点" in res_no_scope.json()["detail"]

    # Mixing generic python and subtype coding quotas forbidden
    res_mix = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "programming_practice",
            "knowledge_point_ids": [kp1],
            "quotas": {"python": 1, "fill_code": 1},
        },
        headers=teacher["headers"],
    )
    assert res_mix.status_code == 422
    assert "请勿同时设置通用编程题数量与细分编程形式数量" in res_mix.json()["detail"]

    # Assessment > 100 questions forbidden
    res_over100 = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 60, "boolean": 41},
        },
        headers=teacher["headers"],
    )
    assert res_over100.status_code == 422
    assert "100" in res_over100.json()["detail"]

    # Disallowed slot for category
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "assessment",
                "knowledge_point_ids": [kp1],
                "quotas": {"interactive": 1},
            },
            headers=teacher["headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{ws['base_url']}/candidates",
            json={"chapter_id": ch1, "category": "objective_practice", "slot": "python"},
            headers=teacher["headers"],
        ).status_code
        == 422
    )

    # Goals mode by_kind mismatch
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "objective_practice",
                "mode": "goals",
                "goals": [{"knowledge_point_id": kp1, "by_kind": {"python": 1}}],
            },
            headers=teacher["headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "programming_practice",
                "mode": "goals",
                "goals": [{"knowledge_point_id": kp1, "by_kind": {"single_choice": 1}}],
            },
            headers=teacher["headers"],
        ).status_code
        == 422
    )

    # KP from another chapter rejected
    assert (
        client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "assessment",
                "knowledge_point_ids": [kp_other_ch],
                "quotas": {"single_choice": 1},
            },
            headers=teacher["headers"],
        ).status_code
        == 422
    )
    # Nonexistent chapter -> 404
    assert (
        client.get(
            f"{ws['base_url']}/inventory",
            params={"chapter_id": ch2 + 9999, "category": "assessment"},
            headers=teacher["headers"],
        ).status_code
        == 404
    )
    # Sanity check no stray json issues
    assert json.loads(json.dumps(inv_teacher))["chapter_id"] == ch1
    assert db.scalar(select(Chapter.id).where(Chapter.id == ch1)) == ch1


def test_activity_assembly_drafts_endpoint_filtering_sorting_admin_parity_and_privacy(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
    admin_account: dict[str, Any],
    student: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, ch2, kp1, kp2, kp_other_ch = ws["course_id"], ws["ch1"], ws["ch2"], ws["kp1"], ws["kp2"], ws["kp_other_ch"]
    owner = teacher["id"]

    other_teacher = User(
        student_id="T-DRAFT-OTHER",
        name="外师草稿隔离",
        role="teacher",
        password_hash=hash_password("teacher-pass-123"),
    )
    db.add(other_teacher)
    db.commit()
    other_headers = {"Authorization": "Bearer " + issue(db, other_teacher)["access_token"]}

    # Seed drafts covering timestamps, tie-breakers, usages, categories, untagged, samples, and ownership
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-b", title="空时间B", kind="single_choice",
        prompt="空时间B题干", chapter_ids=[ch1], kp_ids=[kp1], status="draft", options=["A", "B"],
        source={"difficulty": "易", "usage": "both"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=None, qid=f"c{cid}-d-a", title="空时间A共享", kind="single_choice",
        prompt="空时间A题干", chapter_ids=[ch1], kp_ids=[kp1], status="draft", options=["A", "B"],
        source={"difficulty": "易"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-old", title="较早草稿", kind="boolean",
        prompt="较早判断", chapter_ids=[ch1], kp_ids=[kp1], status="draft",
        source={"difficulty": "易", "usage": "practice", "created_at": "2026-11-01T08:00:00.000000Z"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-new-2", title="最新草稿2", kind="single_choice",
        prompt="最新单选2", chapter_ids=[ch1], kp_ids=[kp1], status="draft", options=["A", "B"],
        source={"difficulty": "中", "usage": "assessment", "created_at": "2026-11-02T10:00:00.000000Z"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-new-1", title="最新草稿1", kind="python",
        prompt="最新编程草稿", chapter_ids=[ch1], kp_ids=[kp1], status="draft",
        samples=[{"input": "1", "output": "1"}],
        source={"coding_type": "fill_code", "difficulty": "中", "usage": "both", "created_at": "2026-11-02T10:00:00.000000Z"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-py-nosamples", title="无样例编程草稿", kind="python",
        prompt="无样例编程", chapter_ids=[ch1], kp_ids=[kp1], status="draft", samples=[],
        source={"difficulty": "易", "created_at": "2026-11-03T10:00:00.000000Z"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-untagged", title="未关联草稿", kind="fill",
        prompt="未关联填空", chapter_ids=[ch1], kp_ids=[], status="draft",
        source={"difficulty": "易", "created_at": "2026-11-04T10:00:00.000000Z"},
    )
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-inter", title="交互草稿", kind="interactive",
        prompt="交互草稿", chapter_ids=[ch1], kp_ids=[kp2], status="draft",
        interactive={"html": "<div/>", "js": "console.log(1)"},
        source={"difficulty": "易", "created_at": "2026-11-05T10:00:00.000000Z"},
    )
    # Ready, disabled, deleted, and other-teacher private drafts must never appear
    _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-ready-skip", title="已就绪", kind="single_choice",
        prompt="就绪题", chapter_ids=[ch1], kp_ids=[kp1], status="ready", options=["A", "B"],
    )
    _seed_question(
        db, instance_id=cid, owner_id=other_teacher.id, qid=f"c{cid}-other-draft", title="外师私有草稿", kind="single_choice",
        prompt="外师草稿", chapter_ids=[ch1], kp_ids=[kp1], status="draft", options=["A", "B"],
        source={"difficulty": "易", "created_at": "2026-11-09T10:00:00.000000Z"},
    )
    db.commit()

    # 1) Assessment drafts scoped to kp1 (excludes usage=practice, interactive, ready, untagged, other-teacher)
    res_a = client.post(
        f"{ws['base_url']}/drafts",
        json={"chapter_id": ch1, "category": "assessment", "knowledge_point_ids": [kp1], "include_untagged": False},
        headers=teacher["headers"],
    )
    assert res_a.status_code == 200, res_a.text
    data_a = res_a.json()
    _assert_no_secret_leak(data_a, res_a.text)
    assert data_a["chapter_id"] == ch1 and data_a["category"] == "assessment"
    assert data_a["total"] == 5
    # Newest created_at desc -> tie-break id asc -> empty created_at last (id asc)
    assert [it["id"] for it in data_a["items"]] == [
        f"c{cid}-d-py-nosamples",
        f"c{cid}-d-new-1",
        f"c{cid}-d-new-2",
        f"c{cid}-d-a",
        f"c{cid}-d-b",
    ]
    slots_by_id = {it["id"]: it["slot"] for it in data_a["items"]}
    assert slots_by_id[f"c{cid}-d-py-nosamples"] == "unspecified"
    assert slots_by_id[f"c{cid}-d-new-1"] == "fill_code"
    assert slots_by_id[f"c{cid}-d-new-2"] == "single_choice"
    # Shared (owner_id=None) drafts are marked can_approve=False for non-admin teachers.
    can_approve_teacher = {it["id"]: it["can_approve"] for it in data_a["items"]}
    assert can_approve_teacher[f"c{cid}-d-a"] is False
    assert can_approve_teacher[f"c{cid}-d-b"] is True

    # Empty scope (no KP selected and include_untagged=False) returns empty monotonically.
    res_empty = client.post(
        f"{ws['base_url']}/drafts",
        json={"chapter_id": ch1, "category": "assessment", "knowledge_point_ids": [], "include_untagged": False},
        headers=teacher["headers"],
    )
    assert res_empty.status_code == 200
    assert res_empty.json()["total"] == 0 and res_empty.json()["items"] == []

    # 2) Admin owner_id parity: still excludes other_teacher's private draft, sees shared + course teacher drafts
    res_admin = client.post(
        f"{ws['base_url']}/drafts",
        json={"chapter_id": ch1, "category": "assessment", "knowledge_point_ids": [kp1], "include_untagged": False},
        headers=admin_account["headers"],
    )
    assert res_admin.status_code == 200, res_admin.text
    assert [it["id"] for it in res_admin.json()["items"]] == [it["id"] for it in data_a["items"]]
    assert all(it["can_approve"] is True for it in res_admin.json()["items"])
    assert f"c{cid}-other-draft" not in {it["id"] for it in res_admin.json()["items"]}

    # 3) objective_practice with include_untagged=True & difficulty="易" (excludes usage=assessment, python, difficulty="中")
    res_obj = client.post(
        f"{ws['base_url']}/drafts",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "knowledge_point_ids": [kp1, kp2],
            "include_untagged": True,
            "difficulty": "易",
        },
        headers=teacher["headers"],
    )
    assert res_obj.status_code == 200, res_obj.text
    assert [it["id"] for it in res_obj.json()["items"]] == [
        f"c{cid}-d-inter",
        f"c{cid}-d-untagged",
        f"c{cid}-d-old",
        f"c{cid}-d-a",
        f"c{cid}-d-b",
    ]

    # 4) programming_practice requires samples (excludes d-py-nosamples)
    res_prog = client.post(
        f"{ws['base_url']}/drafts",
        json={"chapter_id": ch1, "category": "programming_practice", "knowledge_point_ids": [kp1]},
        headers=teacher["headers"],
    )
    assert res_prog.status_code == 200, res_prog.text
    assert [it["id"] for it in res_prog.json()["items"]] == [f"c{cid}-d-new-1"]

    # 5) Access & input validation
    assert client.post(f"{ws['base_url']}/drafts", json={"chapter_id": ch1, "category": "assessment"}, headers=student["headers"]).status_code == 403
    assert client.post(f"{ws['base_url']}/drafts", json={"chapter_id": ch1, "category": "assessment"}, headers=other_headers).status_code == 403
    assert client.post(f"{ws['base_url']}/drafts", json={"chapter_id": ch1, "category": "assessment", "knowledge_point_ids": [kp_other_ch]}, headers=teacher["headers"]).status_code == 422
    assert client.post(f"{ws['base_url']}/drafts", json={"chapter_id": ch1, "category": "assessment", "extra": 1}, headers=teacher["headers"]).status_code == 422
    assert client.post(f"{ws['base_url']}/drafts", json={"chapter_id": ch2 + 9999, "category": "assessment"}, headers=teacher["headers"]).status_code == 404


def test_activity_assembly_mutual_exclusion_and_conflict_counts(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, ch2, kp1, kp_other = ws["course_id"], ws["ch1"], ws["ch2"], ws["kp1"], ws["kp_other_ch"]
    owner = teacher["id"]

    # Ready questions in ch1 (and one shared with ch2)
    q_in_prac = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-mx-p", title="练习占用单选", kind="single_choice",
        prompt="练习占用", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], source={"difficulty": "易", "usage": "both"},
    )
    q_in_prac_only = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-mx-ponly", title="练习专用单选", kind="single_choice",
        prompt="练习专用", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], source={"difficulty": "易", "usage": "practice"},
    )
    q_in_exam = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-mx-a", title="测验占用单选", kind="single_choice",
        prompt="测验占用", chapter_ids=[ch1, ch2], kp_ids=[kp1, kp_other], options=["A", "B"], source={"difficulty": "中", "usage": "both"},
    )
    q_free = _seed_question(
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-mx-free", title="空闲单选", kind="single_choice",
        prompt="空闲", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], source={"difficulty": "易", "usage": "both"},
    )

    act_p = Activity(
        id=f"c{cid}-mx-act-p", stable_id="mx-act-p", course_instance_id=cid, chapter_id=ch1,
        owner_id=owner, title="一章练习", kind="practice", content={"practice_kind": "objective", "published": True},
    )
    act_a = Activity(
        id=f"c{cid}-mx-act-a", stable_id="mx-act-a", course_instance_id=cid, chapter_id=ch1,
        owner_id=owner, title="一章测验", kind="assessment", content={"required": True, "published": True},
    )
    db.add_all([act_p, act_a])
    db.flush()
    set_activity_questions(db, act_p, [q_in_prac.id, q_in_prac_only.id])
    set_activity_questions(db, act_a, [q_in_exam.id])
    db.commit()

    # Assessment inventory in ch1: q_in_prac excluded by conflict (1); q_in_prac_only excluded by usage (not conflict!)
    inv_a = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch1, "category": "assessment"}, headers=teacher["headers"]).json()
    assert inv_a["total_ready"] == 2  # q_in_exam + q_free
    assert inv_a["excluded_conflict_count"] == 1

    # Difficulty="中" excludes q_in_prac (difficulty="易") from conflict count as well
    inv_a_med = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment", "difficulty": "中"},
        headers=teacher["headers"],
    ).json()
    assert inv_a_med["total_ready"] == 1  # q_in_exam
    assert inv_a_med["excluded_conflict_count"] == 0

    # Objective practice inventory in ch1: q_in_exam excluded by conflict (1)
    inv_o = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch1, "category": "objective_practice"}, headers=teacher["headers"]).json()
    assert inv_o["total_ready"] == 3  # q_in_prac + q_in_prac_only + q_free
    assert inv_o["excluded_conflict_count"] == 1

    # Cross-chapter: ch2 objective_practice is NOT conflicted by ch1 assessment!
    inv_ch2 = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch2, "category": "objective_practice"}, headers=teacher["headers"]).json()
    assert inv_ch2["total_ready"] == 1
    assert inv_ch2["excluded_conflict_count"] == 0

    # Preview (goals) and replacement candidates in ch1 also respect mutual exclusion
    prev_goals = client.post(
        f"{ws['base_url']}/preview",
        json={"chapter_id": ch1, "category": "objective_practice", "mode": "goals", "goals": [{"knowledge_point_id": kp1, "total": 4}]},
        headers=teacher["headers"],
    ).json()
    assert prev_goals["ok"] is False
    assert prev_goals["goal_rows"][0]["available_ready"] == 3

    cands_a = client.post(
        f"{ws['base_url']}/candidates",
        json={"chapter_id": ch1, "category": "assessment", "slot": "single_choice", "knowledge_point_ids": [kp1]},
        headers=teacher["headers"],
    ).json()
    assert {c["id"] for c in cands_a["candidates"]} == {q_in_exam.id, q_free.id}

    cands_p = client.post(
        f"{ws['base_url']}/candidates",
        json={"chapter_id": ch1, "category": "objective_practice", "slot": "single_choice", "knowledge_point_ids": [kp1]},
        headers=teacher["headers"],
    ).json()
    assert {c["id"] for c in cands_p["candidates"]} == {q_in_prac.id, q_in_prac_only.id, q_free.id}

    # keep_question_ids reports conflicted/invalid IDs so frontend preserves only valid manual selections
    prev_keep = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 1},
            "keep_question_ids": [q_free.id, q_in_prac.id],
        },
        headers=teacher["headers"],
    )
    assert prev_keep.status_code == 200, prev_keep.text
    assert prev_keep.json()["invalid_keep_question_ids"] == [q_in_prac.id]
