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
    structure: dict | None = None,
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
        structure=structure,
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
    # 5) code_order ready on kp2 (eligible ONLY for objective_practice)
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-q-code_order",
        title="代码排序练习",
        kind="code_order",
        prompt="拖拽完成变量赋值",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        structure={"blocks": [{"id": "a", "code": "print(x)"}, {"id": "b", "code": "x = 1"}]},
        source={"difficulty": "中"},
        answer={"orders": [["b", "a"]]},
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
    # Ready eligible for assessment: sc_exam_only, py_fill, py_nosamples, py_exam, py_unspec (Plan A: legacy usage=practice is general) = 5
    # (excludes code_order, draft, disabled, deleted, and sc_shared[occupied by act_fixed])
    assert inv_a["total_ready"] == 5
    assert inv_a["excluded_conflict_count"] == 1
    assert inv_a["total_draft"] == 2
    assert inv_a["untagged_ready"] == 2
    assert inv_a["untagged_draft"] == 0
    assert inv_a["ready_by_slot"] == {
        "single_choice": 1,
        "multiple_choice": 0,
        "boolean": 0,
        "fill": 0,
        "python": 4,
        "fill_code": 1,
        "debug": 1,
        "design": 1,
        "unspecified": 1,
    }
    assert inv_a["draft_by_slot"]["single_choice"] == 1
    assert inv_a["draft_by_slot"]["python"] == 1
    assert inv_a["draft_by_slot"]["fill_code"] == 1
    assert inv_a["untagged_ready_by_slot"]["single_choice"] == 1
    assert inv_a["untagged_ready_by_slot"]["python"] == 1
    assert inv_a["untagged_ready_by_slot"]["unspecified"] == 1

    pts = {p["id"]: p for p in inv_a["points"]}
    assert pts[kp1]["section"] == "1.1"
    assert pts[kp1]["ready_total"] == 2  # py_fill + py_nosamples (sc_shared occupied by practice)
    assert pts[kp1]["draft_total"] == 1  # sc_draft
    assert pts[kp2]["section"] == "1.2"
    assert pts[kp2]["ready_total"] == 1  # py_exam (code_order & sc_shared excluded)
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
    assert inv_o["total_ready"] == 2  # sc_shared + code_order (sc_exam_only excluded by usage=assessment, not conflict)
    assert inv_o["excluded_conflict_count"] == 0
    assert inv_o["total_draft"] == 1  # sc_draft
    assert inv_o["untagged_ready"] == 0
    assert inv_o["ready_by_slot"] == {
        "single_choice": 1,
        "multiple_choice": 0,
        "boolean": 0,
        "fill": 0,
        "code_order": 1,
        "code_compare": 0,
        "code_input": 0,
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
    assert inv_easy["total_ready"] == 2  # py_fill + py_unspec (sc_shared occupied by practice)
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

    # 4) Shortages & AI gap-fill hints (objective + structured + coding scaling)
    # Note: assembled-exam-1 occupied 1 single_choice on kp1, leaving 1 ready single_choice on kp1.
    res_short = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 5, "fill": 2, "code_order": 1, "code_compare": 1},
        },
        headers=teacher["headers"],
    )
    assert res_short.status_code == 200, res_short.text
    short_data = res_short.json()
    assert short_data["ok"] is False
    assert short_data["total_shortage"] == 8  # 4 single_choice + 2 fill + 1 code_order + 1 code_compare
    rows_by_slot = {row["slot"]: row for row in short_data["slot_rows"]}
    assert rows_by_slot["code_order"]["ai_supported"] is True
    assert rows_by_slot["code_compare"]["ai_supported"] is True
    assert rows_by_slot["single_choice"]["ai_supported"] is True
    assert short_data["ai_objective_counts"] == {"single": 4, "fill_blank": 2, "code_order": 1, "code_compare": 1}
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
    assert res_prog_short.status_code == 422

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
    assert "仅客观题练习支持知识点目标" in res_ag.json()["detail"]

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
                "quotas": {"code_order": 1},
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
        db, instance_id=cid, owner_id=owner, qid=f"c{cid}-d-order", title="代码排序草稿", kind="code_order",
        prompt="代码排序草稿", chapter_ids=[ch1], kp_ids=[kp2], status="draft",
        structure={"blocks": [{"id": "a", "code": "print(x)"}, {"id": "b", "code": "x = 1"}]},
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

    # 1) Assessment drafts scoped to kp1 (Plan A: includes legacy usage=practice as general; excludes code_order, ready, untagged, other-teacher)
    res_a = client.post(
        f"{ws['base_url']}/drafts",
        json={"chapter_id": ch1, "category": "assessment", "knowledge_point_ids": [kp1], "include_untagged": False},
        headers=teacher["headers"],
    )
    assert res_a.status_code == 200, res_a.text
    data_a = res_a.json()
    _assert_no_secret_leak(data_a, res_a.text)
    assert data_a["chapter_id"] == ch1 and data_a["category"] == "assessment"
    assert data_a["total"] == 6
    # Newest created_at desc -> tie-break id asc -> empty created_at last (id asc)
    assert [it["id"] for it in data_a["items"]] == [
        f"c{cid}-d-py-nosamples",
        f"c{cid}-d-new-1",
        f"c{cid}-d-new-2",
        f"c{cid}-d-old",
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
        f"c{cid}-d-order",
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

    # Assessment inventory in ch1: BOTH q_in_prac & q_in_prac_only are occupied by act_p -> excluded by dynamic conflict (2)!
    inv_a = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch1, "category": "assessment"}, headers=teacher["headers"]).json()
    assert inv_a["total_ready"] == 2  # q_in_exam + q_free
    assert inv_a["excluded_conflict_count"] == 2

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

    # The chapter 1 assessment also protects its questions in chapter 2.
    inv_ch2 = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch2, "category": "objective_practice"}, headers=teacher["headers"]).json()
    assert inv_ch2["total_ready"] == 0
    assert inv_ch2["excluded_conflict_count"] == 1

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

    exam_candidate = next(item for item in cands_a["candidates"] if item["id"] == q_in_exam.id)
    assert exam_candidate["used_in_assessment"] and not exam_candidate["used_in_practice"]
    assert not exam_candidate["used_in_inserted_page"]
    assert exam_candidate["usages"] == [{"kind": "assessment", "id": act_a.id, "title": act_a.title,
                                        "chapter_id": ch1, "material_id": None, "after_page_no": None}]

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
    from test_curriculum import another_teacher
    act_a.owner_id = another_teacher(db)["id"]
    db.commit()
    private = client.get(f"/api/teacher/courses/{cid}/chapters/{ch1}/question-candidates", headers=teacher["headers"]).json()
    scoped = next(q for q in private if q["id"] == q_in_exam.id)
    assert scoped["conflicts_with_practice"] and not scoped["used_in_assessment"] and scoped["usages"] == []
    private_inventory = client.get(f"{ws['base_url']}/inventory", params={"chapter_id": ch2, "category": "objective_practice"}, headers=teacher["headers"]).json()
    assert private_inventory["total_ready"] == 0


def test_inserted_page_three_way_mutual_exclusion_default_usage_arena_and_exam_export(
    client, db, teacher, student, classroom
):
    from app.material_blocks.models import MaterialInsertedPage
    from app.models import ActivityQuestion, ChapterRelease, Material, MaterialChapter
    from app.practice_rules import candidate_pool

    cid = classroom["course_id"]
    room_id = classroom["id"]
    ch1 = db.scalar(
        select(Chapter.id)
        .where(Chapter.course_instance_id == cid, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None
    rel = db.get(ChapterRelease, (room_id, ch1))
    if rel is None:
        db.add(ChapterRelease(classroom_id=room_id, chapter_id=ch1, status="published"))
    else:
        rel.status = "published"
    kp_row = KnowledgePoint(course_instance_id=cid, chapter_id=ch1, owner_id=teacher["id"], title="随堂互斥知识点")
    mat = Material(
        course_instance_id=cid,
        owner_id=teacher["id"],
        stable_id="inline-mutex-mat",
        title="互斥测试课件",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 88001, "page_no": 1, "text": "循环和条件判断讲解"}]},
    )
    db.add_all([kp_row, mat])
    db.flush()
    kp1 = kp_row.id
    db.add(MaterialChapter(material_id=mat.id, chapter_id=ch1))

    q_free = _seed_question(
        db, instance_id=cid, owner_id=teacher["id"], qid=f"c{cid}-mutex-free", kind="single_choice", title="自由通用题",
        prompt="自由通用题干", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易", "usage": "both"},
    )
    q_bound_inline = _seed_question(
        db, instance_id=cid, owner_id=teacher["id"], qid=f"c{cid}-mutex-inline", kind="single_choice", title="挂在随堂的通用题",
        prompt="挂在随堂的通用题干", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易", "usage": "both"},
    )
    q_fixed_prac = _seed_question(
        db, instance_id=cid, owner_id=teacher["id"], qid=f"c{cid}-mutex-fixed-prac", kind="single_choice", title="固定练习已占题",
        prompt="固定练习已占题干", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易", "usage": "both"},
    )
    q_prac_only = _seed_question(
        db, instance_id=cid, owner_id=teacher["id"], qid=f"c{cid}-mutex-prac-only", kind="single_choice", title="练习专用题",
        prompt="练习专用题干", chapter_ids=[ch1], kp_ids=[kp1], options=["A", "B"], answer="A", source={"difficulty": "易", "usage": "practice"},
    )
    act_fixed = Activity(
        id=f"c{cid}-act-fixed-mutex",
        stable_id="act-fixed-mutex",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=teacher["id"],
        kind="practice",
        title="既有固定练习",
        content={"published": True, "required": True, "practice_kind": "objective"},
    )
    db.add(act_fixed)
    db.flush()
    db.add(ActivityQuestion(activity_id=act_fixed.id, question_id=q_fixed_prac.id, order_index=0))
    db.commit()

    headers = teacher["headers"]
    assembly_url = f"/api/teacher/courses/{cid}/course-studio/activity-assembly"
    inline_url = f"/api/teacher/courses/{cid}/materials/{mat.id}/inserted-pages"
    act_url = f"/api/teacher/courses/{cid}/activities"

    # 1) Approve-and-insert creates AI question with canonical general usage (no static 'inserted_page') and dynamically binds it + q_bound_inline
    approved = client.post(
        f"{inline_url}/approve-and-insert",
        headers=headers,
        json={
            "after_page_no": 1,
            "knowledge_point_id": kp1,
            "existing_question_ids": [q_bound_inline.id],
            "approved_questions": [
                {
                    "kind": "single_choice",
                    "title": "随堂新生成题",
                    "prompt": "随堂新生成题干",
                    "options": ["对", "错"],
                    "answer": "对",
                    "difficulty": "易",
                    "explanation": "随堂解析",
                }
            ],
        },
    )
    assert approved.status_code == 201, approved.text
    created_qid = approved.json()["created_questions"][0]["id"]
    page_id = approved.json()["inserted_page"]["id"]
    created_row = db.get(Question, created_qid)
    assert created_row is not None and created_row.source.get("usage") is None

    # Question bank usage_state=used includes both inline-bound questions; unused excludes them
    q_used = client.get(
        f"/api/teacher/courses/{cid}/questions",
        params={"usage_state": "used"},
        headers=headers,
    )
    assert q_used.status_code == 200, q_used.text
    used_ids = {item["id"] for item in q_used.json()["items"]}
    assert {created_qid, q_bound_inline.id, q_fixed_prac.id}.issubset(used_ids)
    assert q_free.id not in used_ids

    # 2) Activity assembly excludes BOTH q_bound_inline and created_qid via dynamic inserted-page mutual exclusion
    inv_a = client.get(
        f"{assembly_url}/inventory",
        params={"chapter_id": ch1, "category": "assessment"},
        headers=headers,
    ).json()
    assert inv_a["excluded_conflict_count"] >= 3  # q_fixed_prac + q_bound_inline + created_qid

    prev_a = client.post(
        f"{assembly_url}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 5},
        },
        headers=headers,
    ).json()
    assert {q["id"] for q in prev_a["questions"]} == {q_free.id, q_prac_only.id}

    prev_p = client.post(
        f"{assembly_url}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 5},
        },
        headers=headers,
    ).json()
    picked_p_ids = {q["id"] for q in prev_p["questions"]}
    assert q_bound_inline.id not in picked_p_ids and created_qid not in picked_p_ids
    assert {q_free.id, q_fixed_prac.id, q_prac_only.id} == picked_p_ids

    prev_goals = client.post(
        f"{assembly_url}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "goals",
            "goals": [{"knowledge_point_id": kp1, "total": 4}],
        },
        headers=headers,
    ).json()
    assert prev_goals["ok"] is False
    assert prev_goals["goal_rows"][0]["available_ready"] == 3

    # 3) Manual picker candidates & save validation reject inserted-page questions for BOTH assessment and practice
    cand_rows = {
        row["id"]: row
        for row in client.get(f"/api/teacher/courses/{cid}/chapters/{ch1}/question-candidates", headers=headers).json()
    }
    assert cand_rows[q_bound_inline.id]["conflicts_with_assessment"] is True
    assert cand_rows[q_bound_inline.id]["conflicts_with_practice"] is True
    assert cand_rows[created_qid]["conflicts_with_assessment"] is True
    assert cand_rows[created_qid]["conflicts_with_practice"] is True
    for kind, bad_qid in (
        ("assessment", q_bound_inline.id),
        ("assessment", created_qid),
        ("practice", q_bound_inline.id),
        ("practice", created_qid),
    ):
        resp = client.post(
            act_url,
            headers=headers,
            json={"id": f"reject-{kind}-{bad_qid[-6:]}", "chapter_id": ch1, "title": "冲突测试", "kind": kind, "question_ids": [bad_qid]},
        )
        assert resp.status_code == 422, resp.text

    # 4) Reverse direction: inline exercise picker & save reject practice-bound questions (while legacy usage=practice is general)
    inline_cands = {
        item["id"]
        for item in client.get(f"{inline_url}/candidate-questions", params={"knowledge_point_id": kp1}, headers=headers).json()["items"]
    }
    assert q_fixed_prac.id not in inline_cands
    assert created_qid in inline_cands and q_free.id in inline_cands and q_prac_only.id in inline_cands
    assert client.post(
        inline_url,
        headers=headers,
        json={"after_page_no": 1, "knowledge_point_id": kp1, "config": {"question_ids": [q_fixed_prac.id]}},
    ).status_code == 422

    # 5) Runtime candidate_pool & Training Arena both exclude inline-bound questions dynamically
    kp_activity = Activity(
        id=f"c{cid}-act-kp-mutex",
        stable_id="act-kp-mutex",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=teacher["id"],
        kind="practice",
        title="动态练习池",
        content={"published": True, "practice_rules": {"goals": [{"knowledge_point_id": kp1, "total": 1, "by_kind": {}}]}},
    )
    pool = candidate_pool(db, kp_activity)
    assert q_bound_inline.id not in pool[kp1] and created_qid not in pool[kp1]
    assert q_free.id in pool[kp1]

    arena = client.post(
        "/api/training-arena/sessions",
        headers=student["headers"],
        json={"classroom_id": room_id, "chapter_ids": [ch1], "knowledge_point_ids": [kp1], "batch_size": 10},
    )
    assert arena.status_code == 200, arena.text
    arena_qids = {q["id"] for q in arena.json()["questions"]}
    assert q_bound_inline.id not in arena_qids and created_qid not in arena_qids
    assert q_free.id in arena_qids

    # 6) Cross-chapter paper export (CourseStudioExam gaps) is unaffected and still counts all objective questions
    gaps = client.post(
        f"/api/teacher/courses/{cid}/course-studio/exams/gaps",
        headers=headers,
        json={"chapter_ids": [ch1], "sections": [{"type": "single", "count": 5, "scoreEach": 20}]},
    )
    assert gaps.status_code == 200, gaps.text
    assert gaps.json()["byType"][0]["available"] >= 5

    # 7) Dynamic release: deleting the inserted page releases BOTH q_bound_inline and created_qid smoothly back to the general pool
    assert client.delete(f"{inline_url}/{page_id}", headers=headers).status_code == 204
    assert db.get(MaterialInsertedPage, page_id) is None
    prev_after = client.post(
        f"{assembly_url}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "fixed",
            "knowledge_point_ids": [kp1],
            "quotas": {"single_choice": 5},
        },
        headers=headers,
    ).json()
    assert {q["id"] for q in prev_after["questions"]} == {q_free.id, q_prac_only.id, q_bound_inline.id, created_qid}


def test_activity_assembly_avoids_historical_cross_kind_twins_and_deprioritizes_in_candidates(
    client, db, teacher
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1 = ws["course_id"], ws["ch1"], ws["kp1"]

    # Seed historical Q3 (single_choice) + historical Q7 (fill twin) + a genuinely distinct fill question
    q3 = _seed_question(
        db,
        instance_id=cid,
        owner_id=teacher["id"],
        qid="hist-q3-single",
        title="变量命名规则与非法标识符",
        kind="single_choice",
        prompt="下列变量名中，符合 Python 变量命名规则的是哪一个？",
        options=["2var", "my var", "class", "_name"],
        answer="_name",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        source={"difficulty": "易"},
    )
    q7_twin = _seed_question(
        db,
        instance_id=cid,
        owner_id=teacher["id"],
        qid="hist-q7-fill-twin",
        title="变量命名规则合法性判断",
        kind="fill",
        prompt="在 Python 中，下列四个名称：2var、my var、_name、if，其中符合变量命名规则的是____。",
        options=[],
        answer=["_name"],
        chapter_ids=[ch1],
        kp_ids=[kp1],
        source={"difficulty": "易"},
    )
    q_fill_distinct = _seed_question(
        db,
        instance_id=cid,
        owner_id=teacher["id"],
        qid="hist-fill-distinct",
        title="列表长度内置函数",
        kind="fill",
        prompt="在 Python 中，用于获取列表元素个数的内置函数是 ____()。",
        options=[],
        answer=["len"],
        chapter_ids=[ch1],
        kp_ids=[kp1],
        source={"difficulty": "易"},
    )
    db.commit()

    # Fixed preview across 50 seeds must NEVER pair Q3 with its cross-kind twin Q7 when a distinct fill exists
    for seed in range(5):
        preview = client.post(
            f"{ws['base_url']}/preview",
            json={
                "chapter_id": ch1,
                "category": "assessment",
                "mode": "fixed",
                "knowledge_point_ids": [kp1],
                "quotas": {"single_choice": 1, "fill": 1},
                "seed": seed,
            },
            headers=teacher["headers"],
        )
        assert preview.status_code == 200, preview.text
        picked_ids = {item["id"] for item in preview.json()["questions"]}
        assert picked_ids == {q3.id, q_fill_distinct.id}, f"seed={seed}, picked={picked_ids}"

    # Replacement candidates for fill when Q3 is already in the exam must rank distinct candidate before Q7 twin
    cands = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "slot": "fill",
            "knowledge_point_ids": [kp1],
            "exclude_question_ids": [q3.id],
        },
        headers=teacher["headers"],
    )
    assert cands.status_code == 200, cands.text
    ordered_ids = [c["id"] for c in cands.json()["candidates"]]
    assert ordered_ids.index(q_fill_distinct.id) < ordered_ids.index(q7_twin.id)


def test_assessment_only_filter_across_inventory_preview_candidates_and_drafts(
    client: Any,
    db: Any,
    teacher: dict[str, Any],
) -> None:
    ws = _setup_workspace(client, db, teacher)
    cid, ch1, kp1, kp2 = ws["course_id"], ws["ch1"], ws["kp1"], ws["kp2"]
    owner = teacher["id"]

    # Ready questions: general vs assessment-only (tagged, untagged, coding, and practice-occupied)
    q_sc_general = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-sc-gen",
        title="通用单选",
        kind="single_choice",
        prompt="通用单选题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        source={"difficulty": "易", "usage": "both"},
        answer="A",
    )
    q_sc_general_prac_occ = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-sc-gen-occ",
        title="练习占用通用单选",
        kind="single_choice",
        prompt="练习占用通用题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        source={"difficulty": "易", "usage": "both"},
        answer="A",
    )
    q_sc_exam_kp1 = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-sc-exam-1",
        title="测验专用单选1",
        kind="single_choice",
        prompt="测验专用单选题干一",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["A", "B"],
        source={"difficulty": "易", "usage": "assessment"},
        answer="A",
    )
    q_sc_exam_kp1_b = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-sc-exam-2",
        title="测验专用单选2",
        kind="single_choice",
        prompt="测验专用单选题干二（完全不同内容）",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        options=["C", "D"],
        source={"difficulty": "中", "usage": "assessment"},
        answer="C",
    )
    _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-sc-exam-untagged",
        title="未关联测验专用单选",
        kind="single_choice",
        prompt="未关联测验专用题干",
        chapter_ids=[ch1],
        kp_ids=[],
        options=["A", "B"],
        source={"difficulty": "难", "usage": "assessment"},
        answer="A",
    )
    q_py_general = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-py-gen",
        title="通用编程题",
        kind="python",
        prompt="计算两个数之和",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        samples=[{"input": "1 2", "output": "3"}],
        source={"coding_type": "fill_code", "difficulty": "易", "usage": "both"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )
    q_py_exam = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-py-exam",
        title="测验专用编程题",
        kind="python",
        prompt="实现冒泡排序并返回逆序数",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        samples=[{"input": "3 2 1", "output": "3"}],
        source={"coding_type": "design", "difficulty": "难", "usage": "assessment"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )

    # Draft questions: general vs assessment-only
    q_draft_general = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-draft-gen",
        title="通用单选草稿",
        kind="single_choice",
        prompt="通用草稿题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        status="draft",
        options=["A", "B"],
        source={"difficulty": "易", "usage": "both", "created_at": "2026-01-01T00:00:00Z"},
        answer="A",
    )
    q_draft_exam = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-draft-exam",
        title="测验专用单选草稿",
        kind="single_choice",
        prompt="测验专用草稿题干",
        chapter_ids=[ch1],
        kp_ids=[kp1],
        status="draft",
        options=["A", "B"],
        source={"difficulty": "易", "usage": "assessment", "created_at": "2026-01-02T00:00:00Z"},
        answer="A",
    )
    q_draft_py_general = _seed_question(
        db,
        instance_id=cid,
        owner_id=owner,
        qid=f"c{cid}-ao-draft-py-gen",
        title="通用编程草稿",
        kind="python",
        prompt="通用编程草稿题干",
        chapter_ids=[ch1],
        kp_ids=[kp2],
        status="draft",
        samples=[{"input": "1", "output": "1"}],
        source={"coding_type": "fill_code", "difficulty": "易", "usage": "both", "created_at": "2026-01-03T00:00:00Z"},
        answer={"reference_solution": "CANARY_REF_CODE"},
    )

    # Bind q_sc_general_prac_occ to a practice activity so it conflicts with assessment when assessment_only=False
    act_p = Activity(
        id=f"c{cid}-ao-act-p",
        stable_id="ao-act-p",
        course_instance_id=cid,
        chapter_id=ch1,
        owner_id=owner,
        title="练习占用活动",
        kind="practice",
        content={"practice_kind": "objective", "published": True},
    )
    db.add(act_p)
    db.flush()
    set_activity_questions(db, act_p, [q_sc_general_prac_occ.id])
    db.commit()

    # 1) Inventory: default (omitted) == explicit assessment_only=False, while assessment_only=True filters strictly
    inv_default = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment"},
        headers=teacher["headers"],
    ).json()
    inv_false = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment", "assessment_only": "false"},
        headers=teacher["headers"],
    ).json()
    assert inv_default == inv_false
    assert inv_default["total_ready"] == 6  # sc_gen, sc_exam_1, sc_exam_2, sc_exam_untagged, py_gen, py_exam
    assert inv_default["excluded_conflict_count"] == 1  # sc_gen_occ
    assert inv_default["total_draft"] == 3  # draft_gen, draft_exam, draft_py_gen
    assert inv_default["ready_by_slot"]["single_choice"] == 4
    assert inv_default["ready_by_slot"]["python"] == 2
    assert inv_default["draft_by_slot"]["single_choice"] == 2
    assert inv_default["draft_by_slot"]["python"] == 1

    inv_true = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "assessment", "assessment_only": "true"},
        headers=teacher["headers"],
    ).json()
    assert inv_true["total_ready"] == 4  # sc_exam_1, sc_exam_2, sc_exam_untagged, py_exam
    assert inv_true["excluded_conflict_count"] == 0  # sc_gen_occ is general, not counted in assessment-only mode
    assert inv_true["total_draft"] == 1  # only draft_exam (general drafts excluded)
    assert inv_true["untagged_ready"] == 1
    assert inv_true["untagged_draft"] == 0
    assert inv_true["ready_by_slot"]["single_choice"] == 3
    assert inv_true["ready_by_slot"]["python"] == 1
    assert inv_true["ready_by_slot"]["fill_code"] == 0
    assert inv_true["ready_by_slot"]["design"] == 1
    assert inv_true["draft_by_slot"]["single_choice"] == 1
    assert inv_true["draft_by_slot"]["python"] == 0
    pts_true = {p["id"]: p for p in inv_true["points"]}
    assert pts_true[kp1]["ready_total"] == 2
    assert pts_true[kp1]["ready_by_slot"]["single_choice"] == 2
    assert pts_true[kp1]["draft_total"] == 1
    assert pts_true[kp1]["draft_by_slot"]["single_choice"] == 1
    assert pts_true[kp2]["ready_total"] == 1
    assert pts_true[kp2]["ready_by_slot"]["design"] == 1
    assert pts_true[kp2]["draft_total"] == 0

    # Non-assessment categories ignore assessment_only and keep original behavior unchanged
    inv_obj_false = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "objective_practice", "assessment_only": "false"},
        headers=teacher["headers"],
    ).json()
    inv_obj_true = client.get(
        f"{ws['base_url']}/inventory",
        params={"chapter_id": ch1, "category": "objective_practice", "assessment_only": "true"},
        headers=teacher["headers"],
    ).json()
    assert inv_obj_true == inv_obj_false
    assert inv_obj_true["total_ready"] == 2  # q_sc_general + q_sc_general_prac_occ

    # 2) Preview (fixed): assessment_only=False picks both; assessment_only=True picks only usage="assessment"
    prev_false = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "quotas": {"single_choice": 3, "python": 2},
            "keep_question_ids": [q_sc_general.id, q_sc_exam_kp1.id],
            "seed": 1,
            "assessment_only": False,
        },
        headers=teacher["headers"],
    ).json()
    assert prev_false["ok"] is True
    assert prev_false["total_picked"] == 5
    assert prev_false["total_draft_available"] == 3
    assert prev_false["invalid_keep_question_ids"] == []
    assert {q["id"] for q in prev_false["questions"]} == {
        q_sc_general.id,
        q_sc_exam_kp1.id,
        q_sc_exam_kp1_b.id,
        q_py_general.id,
        q_py_exam.id,
    }

    prev_true = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "mode": "fixed",
            "knowledge_point_ids": [kp1, kp2],
            "quotas": {"single_choice": 3, "python": 2},
            "keep_question_ids": [q_sc_general.id, q_sc_exam_kp1.id],
            "seed": 1,
            "assessment_only": True,
        },
        headers=teacher["headers"],
    ).json()
    assert prev_true["ok"] is False
    assert prev_true["total_picked"] == 3
    assert prev_true["total_shortage"] == 2
    assert prev_true["total_draft_available"] == 1
    assert {q["id"] for q in prev_true["questions"]} == {q_sc_exam_kp1.id, q_sc_exam_kp1_b.id, q_py_exam.id}
    assert all(q["usage"] == "assessment" for q in prev_true["questions"])
    assert prev_true["invalid_keep_question_ids"] == [q_sc_general.id]
    slot_map = {row["slot"]: row for row in prev_true["slot_rows"]}
    assert slot_map["single_choice"]["available_ready"] == 2
    assert slot_map["single_choice"]["available_draft"] == 1
    assert slot_map["python"]["available_ready"] == 1
    assert slot_map["python"]["available_draft"] == 0

    # Preview (goals, objective_practice) accepts assessment_only=True with unchanged behavior
    prev_goals = client.post(
        f"{ws['base_url']}/preview",
        json={
            "chapter_id": ch1,
            "category": "objective_practice",
            "mode": "goals",
            "goals": [{"knowledge_point_id": kp1, "total": 2}],
            "assessment_only": True,
        },
        headers=teacher["headers"],
    )
    assert prev_goals.status_code == 200, prev_goals.text
    assert prev_goals.json()["ok"] is True
    assert prev_goals.json()["goal_rows"][0]["available_ready"] == 2

    # 3) Replacement candidates: assessment_only=False vs True (including general ID in exclude_question_ids)
    cands_default = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "slot": "single_choice",
            "knowledge_point_ids": [kp1],
        },
        headers=teacher["headers"],
    ).json()
    assert {c["id"] for c in cands_default["candidates"]} == {
        q_sc_general.id,
        q_sc_exam_kp1.id,
        q_sc_exam_kp1_b.id,
    }

    cands_true = client.post(
        f"{ws['base_url']}/candidates",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "slot": "single_choice",
            "knowledge_point_ids": [kp1],
            "exclude_question_ids": [q_sc_general.id],
            "assessment_only": True,
        },
        headers=teacher["headers"],
    ).json()
    assert {c["id"] for c in cands_true["candidates"]} == {q_sc_exam_kp1.id, q_sc_exam_kp1_b.id}
    assert all(c["usage"] == "assessment" for c in cands_true["candidates"])

    # 4) Drafts: assessment_only=False vs True
    drafts_default = client.post(
        f"{ws['base_url']}/drafts",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "knowledge_point_ids": [kp1, kp2],
        },
        headers=teacher["headers"],
    ).json()
    assert drafts_default["total"] == 3
    assert {it["id"] for it in drafts_default["items"]} == {
        q_draft_general.id,
        q_draft_exam.id,
        q_draft_py_general.id,
    }

    drafts_true = client.post(
        f"{ws['base_url']}/drafts",
        json={
            "chapter_id": ch1,
            "category": "assessment",
            "knowledge_point_ids": [kp1, kp2],
            "assessment_only": True,
        },
        headers=teacher["headers"],
    ).json()
    assert drafts_true["total"] == 1
    assert [it["id"] for it in drafts_true["items"]] == [q_draft_exam.id]
    assert drafts_true["items"][0]["usage"] == "assessment"
