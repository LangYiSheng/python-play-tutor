from course_fixtures import create_test_class
from copy import deepcopy

import pytest
from sqlalchemy import select

from fixture_rounds import cleared_chapter, open_standard, recorded_round
from app.content_relations import activity_questions
from app.course_packages.snapshot import package_snapshot
from app.course_packages.apply import import_bundle
from app.course_packages.impact import preview_impact
from app.course_packages.reader import load_bundle
from app.course_packages.writer import write_package
from app.integration_models import AssistantSession, SubmissionDiagnostic, SubmissionPayload
from app.models import (
    Activity, ChapterProgressState, Classroom, CourseInstance, KnowledgePoint, PracticeRound,
    PracticeRoundItem, Submission, TaskStarBest, TownPreviewStudent,
)
from app.practice_rules import allocate_initial


def test_matching_can_reassign_shared_questions_and_overlap_minima_with_total():
    rules = {"goals": [{"knowledge_point_id": i, "total": n, "by_kind": minima}
                       for i, n, minima in [(1, 2, {"python": 1}), (2, 1, {}), (3, 1, {})]]}
    pool = {1: {"a": "python", "b": "python", "c": "fill"}, 2: {"a": "python", "d": "fill"}, 3: {"b": "python", "d": "fill"}}
    for _ in range(20):
        result = allocate_initial(rules, pool)
        assert "a" in result[1] or "b" in result[1]
        assert [len(group) for group in result.values()] == [2, 1, 1]
        assert {q for group in result.values() for q in group} == {"a", "b", "c", "d"}
    pool[2].pop("d")
    pool[3].pop("d")
    with pytest.raises(ValueError, match="去重"):
        allocate_initial(rules, pool)


@pytest.fixture
def authored_class(client, teacher, student):
    headers = teacher["headers"]
    classroom = create_test_class(client, headers=headers, json={"name": "独立出题测试"}).json()
    course_url = f"/api/teacher/courses/{classroom['course_id']}"
    for index in (1, 2):
        chapter = client.post(course_url + "/chapters", headers=headers, json={"title": f"第{index}章"}).json()
        classroom[f"chapter_{index}"] = chapter["id"]
        assert client.put(f"/api/teacher/classrooms/{classroom['id']}/releases/{chapter['id']}", headers=headers,
                          json={"status": "published"}).status_code == 200
    assert client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": classroom["join_code"]}).status_code == 200
    return classroom


def test_rule_draft_publication_deletion_protection_and_package_roundtrip(client, authored_class, teacher, student, db, tmp_path):
    classroom = authored_class
    scope = f"?classroom_id={classroom['id']}"
    headers = teacher["headers"]
    base = f"/api/teacher/courses/{classroom['course_id']}/activities"
    point = client.post(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points" + scope, headers=headers,
                        json={"chapter_id": classroom["chapter_1"], "title": "专用抽题目标"}).json()["id"]
    rules = {"goals": [{"knowledge_point_id": point, "by_kind": {"boolean": 1}}]}
    body = {"id": "adaptive", "chapter_id": classroom["chapter_1"], "title": "知识点练习", "kind": "practice", "practice_rules": rules}
    assert client.post(base + scope, headers=headers, json=body).status_code == 422
    assert client.post(base + scope, headers=headers, json={**body, "chapter_id": classroom["chapter_2"], "published": False}).status_code == 422
    draft = client.post(base + scope, headers=headers, json={**body, "published": False})
    assert draft.status_code == 201, draft.text
    activity_id = draft.json()["id"]
    assert client.get(f"/api/activities/{activity_id}" + scope, headers=student["headers"]).status_code == 403
    edit = base + "/" + activity_id
    assert client.put(edit + scope, headers=headers, json={"published": True}).status_code == 422
    db.rollback()  # The shared TestClient session normally ends at the request boundary.
    assert client.put(edit + "/questions" + scope, headers=headers, json={"question_ids": []}).status_code == 422
    question = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions" + scope, headers=headers, json={
        "id": "adaptive-only", "title": "判断", "prompt": "测试", "answer": True, "kind": "boolean",
        "chapter_ids": [classroom["chapter_1"]], "knowledge_point_ids": [point], "status": "ready"})
    assert question.status_code == 201, question.text
    question_id = question.json()["id"]
    assert client.put(edit + scope, headers=headers, json={"practice_rules": None}).status_code == 200
    assert client.put(edit + scope, headers=headers, json={"question_ids": [question_id], "published": True}).status_code == 200
    fixed = client.get(f"/api/activities/{activity_id}" + scope, headers=student["headers"])
    assert fixed.status_code == 200, fixed.text
    assert [q["id"] for q in fixed.json()["questions"]] == [question_id]
    assert client.put(edit + scope, headers=headers, json={"practice_rules": rules, "published": True}).status_code == 200
    assert client.put(f"/api/teacher/courses/{classroom['course_id']}/questions/" + question_id + scope, headers=headers, json={"status": "disabled"}).status_code == 409

    instance = db.scalar(select(CourseInstance).where(CourseInstance.id == classroom["course_id"]))
    data = package_snapshot(db, instance)[0]
    portable = next(row for row in data["activity"] if row["id"] == "adaptive")
    stable_point = db.get(KnowledgePoint, point).stable_id
    assert portable["content"]["practice_rules"]["goals"][0]["knowledge_point_id"] == stable_point
    write_package(db, instance, tmp_path)
    bundle = load_bundle(tmp_path)
    new_class = create_test_class(client, headers=headers, json={"name": "导入练习"}).json()
    copied = import_bundle(db, db.get(Classroom, new_class["id"]).course, bundle, tmp_path)
    imported = db.scalar(select(Activity).where(Activity.course_instance_id == copied.id, Activity.stable_id == "adaptive"))
    mapped = db.scalar(select(KnowledgePoint).where(KnowledgePoint.course_instance_id == copied.id, KnowledgePoint.stable_id == stable_point))
    assert imported.content["practice_rules"]["goals"][0]["knowledge_point_id"] == mapped.id != point
    db.commit()

    db.add(recorded_round(db, user_id=student["id"], classroom_id=classroom["id"], activity_id=activity_id,
                           items=[{"question_id": question_id, "kind": "boolean", "knowledge_point_id": point}]))
    db.commit()
    assert client.put(edit + scope, headers=headers, json={"practice_rules": {**rules, "retry_interval": 2}}).status_code == 422
    more = {"goals": [{**rules["goals"][0], "total": 2}]}
    assert client.put(edit + scope, headers=headers, json={"practice_rules": None}).status_code == 422
    assert client.put(edit + scope, headers=headers, json={"practice_rules": more}).status_code == 422
    changed = deepcopy(bundle)
    next(row for row in changed["data"]["activity"] if row["id"] == "adaptive")["content"]["practice_rules"]["goals"][0]["total"] = 2
    assert any("练习目标" in message for message in preview_impact(db, instance, changed)["blockers"])


def test_hidden_only_python_reserved_for_assessments(client, authored_class, teacher, admin_account, student, db, tmp_path):
    classroom = authored_class
    from app.course_packages.manifest import PackageError
    from app.course_packages.validation import validate_bundle

    scope = f"?classroom_id={classroom['id']}"
    headers = teacher["headers"]
    point = client.post(f"/api/teacher/courses/{classroom['course_id']}/knowledge-points" + scope, headers=headers,
                        json={"chapter_id": classroom["chapter_1"], "title": "编程目标题池"}).json()["id"]
    case = {"input": "1", "output": "1"}
    definition = {"id": "hidden-only", "title": "编程", "prompt": "回显", "kind": "python",
                  "chapter_ids": [classroom["chapter_1"]], "knowledge_point_ids": [point], "status": "ready", "hidden_cases": [case]}
    question = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions" + scope, headers=headers, json=definition)
    assert question.status_code == 201, question.text
    question_id = question.json()["id"]
    edit_question = f"/api/teacher/courses/{classroom['course_id']}/questions/" + question_id + scope
    activity_url = f"/api/teacher/courses/{classroom['course_id']}/activities"
    assessment = client.post(activity_url + scope, headers=headers,
                             json={"id": "server-exam", "chapter_id": classroom["chapter_1"], "title": "测验", "kind": "assessment", "question_ids": [question_id]}).json()["id"]
    assert client.put(f"{activity_url}/{assessment}/questions" + scope, headers=headers, json={"question_ids": [question_id]}).status_code == 200
    rules = {"goals": [{"knowledge_point_id": point, "by_kind": {"python": 1}}]}
    body = {"id": "browser-adaptive", "chapter_id": classroom["chapter_1"], "title": "浏览器练习", "kind": "practice", "practice_kind": "programming", "practice_rules": rules}
    # Cannot create browser programming practice while only question has no samples and is bound to same-chapter assessment.
    assert client.post(activity_url + scope, headers=headers, json=body).status_code == 422
    # Even after adding public samples, a question bound to same-chapter server-exam is excluded from browser-adaptive.
    assert client.put(edit_question, headers=headers, json={"samples": [case]}).status_code == 200
    assert client.post(activity_url + scope, headers=headers, json=body).status_code == 422

    # Separate python question initially without public samples is still ineligible until samples are provided.
    practice_py = client.post(
        f"/api/teacher/courses/{classroom['course_id']}/questions" + scope,
        headers=headers,
        json={**definition, "id": "practice-py"},
    )
    assert practice_py.status_code == 201, practice_py.text
    practice_py_id = practice_py.json()["id"]
    edit_practice_py = f"/api/teacher/courses/{classroom['course_id']}/questions/" + practice_py_id + scope
    assert client.post(activity_url + scope, headers=headers, json=body).status_code == 422
    assert client.put(edit_practice_py, headers=headers, json={"samples": [case]}).status_code == 200

    body.pop("practice_rules")
    body["question_ids"] = [practice_py_id]
    created = client.post(activity_url + scope, headers=admin_account["headers"], json=body)
    assert created.status_code == 201, created.text
    activity_id = created.json()["id"]
    assert db.get(Activity, activity_id).owner_id == teacher["id"]
    assert [row.id for row in activity_questions(db, activity_id)] == [practice_py_id]
    assert client.put(edit_practice_py, headers=headers, json={"samples": []}).status_code == 409

    instance = db.get(CourseInstance, db.get(Activity, activity_id).course_instance_id)
    write_package(db, instance, tmp_path)
    bundle = load_bundle(tmp_path)
    changed = deepcopy(bundle)
    next(row for row in changed["data"]["question"] if row["id"] == "practice-py")["samples"] = []
    with pytest.raises(PackageError, match="编程"):
        validate_bundle(changed, tmp_path)

    second = client.post(f"/api/teacher/courses/{classroom['course_id']}/questions" + scope, headers=headers, json={**definition, "id": "second", "samples": [case]})
    assert second.status_code == 201, second.text
    db.add(recorded_round(db, user_id=student["id"], classroom_id=classroom["id"], activity_id=activity_id,
                           items=[{"question_id": practice_py_id, "kind": "python", "knowledge_point_id": point}]))
    db.commit()
    assert "公开样例" in client.put(edit_practice_py, headers=headers, json={"samples": []}).json()["detail"]
    assert any("公开样例" in message for message in preview_impact(db, instance, changed)["blockers"])
    other = client.put(f"/api/teacher/courses/{classroom['course_id']}/questions/" + second.json()["id"] + scope, headers=headers, json={"samples": []})
    assert other.status_code == 200, other.text
    assert [row.id for row in activity_questions(db, activity_id)] == [practice_py_id]


def test_full_question_usage_bidirectional_enforcement_and_filters(client, authored_class, teacher, db, tmp_path):
    from app.course_packages.manifest import PackageError
    from app.course_packages.validation import validate_bundle

    classroom = authored_class
    course_id = classroom["course_id"]
    ch1 = classroom["chapter_1"]
    headers = teacher["headers"]
    q_url = f"/api/teacher/courses/{course_id}/questions"
    a_url = f"/api/teacher/courses/{course_id}/activities"

    # 1) Interactive cannot be set to usage="assessment", while practice/both are accepted.
    bad_interactive = client.post(
        q_url,
        headers=headers,
        json={
            "id": "inter-bad-usage",
            "title": "交互不可测验专用",
            "kind": "interactive",
            "prompt": "交互题干",
            "chapter_ids": [ch1],
            "status": "ready",
            "interactive": {"html": "<div/>", "js": "console.log(1)"},
            "answer": {"ok": True},
            "source": {"usage": "assessment"},
        },
    )
    assert bad_interactive.status_code == 422
    assert "交互练习题" in bad_interactive.text

    good_interactive = client.post(
        q_url,
        headers=headers,
        json={
            "id": "inter-practice-ok",
            "title": "交互练习专用",
            "kind": "interactive",
            "prompt": "交互题干",
            "chapter_ids": [ch1],
            "status": "ready",
            "interactive": {"html": "<div/>", "js": "console.log(1)"},
            "answer": {"ok": True},
            "source": {"usage": "practice"},
        },
    )
    assert good_interactive.status_code == 201, good_interactive.text

    unset_interactive = client.post(
        q_url,
        headers=headers,
        json={
            "id": "inter-unset-usage",
            "title": "交互默认练习专用",
            "kind": "interactive",
            "prompt": "交互题干2",
            "chapter_ids": [ch1],
            "status": "ready",
            "interactive": {"html": "<div/>", "js": "console.log(2)"},
            "answer": {"ok": True},
        },
    )
    assert unset_interactive.status_code == 201, unset_interactive.text

    # 2) Objective questions support both / practice / assessment and reject invalid usage.
    bad_obj_usage = client.post(
        q_url,
        headers=headers,
        json={
            "id": "obj-invalid-usage",
            "title": "无效用途单选",
            "kind": "single_choice",
            "prompt": "题干",
            "options": ["A", "B"],
            "answer": "A",
            "chapter_ids": [ch1],
            "status": "ready",
            "source": {"usage": "invalid"},
        },
    )
    assert bad_obj_usage.status_code == 422

    q_both_unset = client.post(
        q_url,
        headers=headers,
        json={
            "id": "obj-both-unset",
            "title": "通用单选未设用途",
            "kind": "single_choice",
            "prompt": "题干1",
            "options": ["A", "B"],
            "answer": "A",
            "chapter_ids": [ch1],
            "status": "ready",
        },
    ).json()["id"]
    q_both_explicit = client.post(
        q_url,
        headers=headers,
        json={
            "id": "obj-both-explicit",
            "title": "通用判断显式both",
            "kind": "boolean",
            "prompt": "题干2",
            "answer": True,
            "chapter_ids": [ch1],
            "status": "ready",
            "source": {"usage": "both"},
        },
    ).json()["id"]
    q_practice = client.post(
        q_url,
        headers=headers,
        json={
            "id": "obj-practice-only",
            "title": "练习专用单选",
            "kind": "single_choice",
            "prompt": "题干3",
            "options": ["A", "B"],
            "answer": "A",
            "chapter_ids": [ch1],
            "status": "ready",
            "source": {"usage": "practice"},
        },
    ).json()["id"]
    q_assessment = client.post(
        q_url,
        headers=headers,
        json={
            "id": "obj-assessment-only",
            "title": "测验专用判断",
            "kind": "boolean",
            "prompt": "题干4",
            "answer": False,
            "chapter_ids": [ch1],
            "status": "ready",
            "source": {"usage": "assessment"},
        },
    ).json()["id"]

    # 3) GET /teacher/courses/{course_id}/questions?usage=... (enters question_page even without page param)
    res_both = client.get(q_url, params={"usage": "both"}, headers=headers)
    assert res_both.status_code == 200, res_both.text
    assert {item["id"] for item in res_both.json()["items"]} == {q_both_unset, q_both_explicit}

    res_prac = client.get(q_url, params={"usage": "practice"}, headers=headers)
    assert res_prac.status_code == 200
    assert {item["id"] for item in res_prac.json()["items"]} == {
        q_practice,
        good_interactive.json()["id"],
        unset_interactive.json()["id"],
    }

    res_assess = client.get(q_url, params={"usage": "assessment"}, headers=headers)
    assert res_assess.status_code == 200
    assert {item["id"] for item in res_assess.json()["items"]} == {q_assessment}

    # 4) Bidirectional usage enforcement in assign_activity_questions
    bad_assess = client.post(
        a_url,
        headers=headers,
        json={"id": "assess-bad", "chapter_id": ch1, "title": "测验", "kind": "assessment", "question_ids": [q_practice]},
    )
    assert bad_assess.status_code == 422
    assert "练习专用题目不能选入测验活动" in bad_assess.json()["detail"]

    bad_prac = client.post(
        a_url,
        headers=headers,
        json={"id": "prac-bad", "chapter_id": ch1, "title": "练习", "kind": "practice", "question_ids": [q_assessment]},
    )
    assert bad_prac.status_code == 422
    assert "测验专用题目不能选入练习活动" in bad_prac.json()["detail"]

    # 5) Bidirectional usage protection in stage_question when editing bound questions
    ok_assess = client.post(
        a_url,
        headers=headers,
        json={"id": "assess-ok", "chapter_id": ch1, "title": "合法测验", "kind": "assessment", "question_ids": [q_both_explicit]},
    )
    assert ok_assess.status_code == 201, ok_assess.text
    ok_prac = client.post(
        a_url,
        headers=headers,
        json={"id": "prac-ok", "chapter_id": ch1, "title": "合法练习", "kind": "practice", "question_ids": [q_both_unset]},
    )
    assert ok_prac.status_code == 201, ok_prac.text

    block_assess_to_prac = client.put(f"{q_url}/{q_both_explicit}", headers=headers, json={"source": {"usage": "practice"}})
    assert block_assess_to_prac.status_code == 409
    assert "题目仍被测验引用，不能设为练习专用" in block_assess_to_prac.json()["detail"]

    block_prac_to_assess = client.put(f"{q_url}/{q_both_unset}", headers=headers, json={"source": {"usage": "assessment"}})
    assert block_prac_to_assess.status_code == 409
    assert "题目仍被练习引用，不能设为测验专用" in block_prac_to_assess.json()["detail"]

    # 6) Course package validation rejects practice-only question in assessment & same-chapter overlap
    instance = db.get(CourseInstance, course_id)
    write_package(db, instance, tmp_path)
    bundle = load_bundle(tmp_path)

    bad_usage_pkg = deepcopy(bundle)
    next(row for row in bad_usage_pkg["data"]["question"] if row["id"] == "obj-both-explicit")["source"]["usage"] = "practice"
    with pytest.raises(PackageError, match="练习专用题目不能用于测验活动"):
        validate_bundle(bad_usage_pkg, tmp_path)

    overlap_pkg = deepcopy(bundle)
    next(row for row in overlap_pkg["data"]["activity"] if row["id"] == "assess-ok")["question_ids"].append("obj-both-unset")
    with pytest.raises(PackageError, match="不能共用相同题目"):
        validate_bundle(overlap_pkg, tmp_path)


def test_same_chapter_assessment_practice_mutual_exclusion_and_goal_guard(client, authored_class, teacher, student, db):
    from app.practice_rules import candidate_pool

    classroom = authored_class
    course_id = classroom["course_id"]
    ch1, ch2 = classroom["chapter_1"], classroom["chapter_2"]
    headers = teacher["headers"]
    kp_url = f"/api/teacher/courses/{course_id}/knowledge-points"
    q_url = f"/api/teacher/courses/{course_id}/questions"
    a_url = f"/api/teacher/courses/{course_id}/activities"

    kp1 = client.post(kp_url, headers=headers, json={"chapter_id": ch1, "title": "第一章知识点"}).json()["id"]
    kp2 = client.post(kp_url, headers=headers, json={"chapter_id": ch2, "title": "第二章知识点"}).json()["id"]

    def make_bool(sid: str, chapters: list[int], kps: list[int]) -> str:
        res = client.post(
            q_url,
            headers=headers,
            json={
                "id": sid,
                "title": f"判断-{sid}",
                "kind": "boolean",
                "prompt": f"题干-{sid}",
                "answer": True,
                "chapter_ids": chapters,
                "knowledge_point_ids": kps,
                "status": "ready",
            },
        )
        assert res.status_code == 201, res.text
        return res.json()["id"]

    q_p = make_bool("q-prac", [ch1], [kp1])
    q_a = make_bool("q-assess", [ch1], [kp1])
    q_g1 = make_bool("q-goal-1", [ch1], [kp1])
    q_cross = make_bool("q-cross", [ch1, ch2], [kp1, kp2])

    # Create fixed practice with q_p and assessment with q_a in ch1
    prac1 = client.post(
        a_url,
        headers=headers,
        json={"id": "p1", "chapter_id": ch1, "title": "练习1", "kind": "practice", "question_ids": [q_p]},
    )
    assert prac1.status_code == 201, prac1.text
    assess1 = client.post(
        a_url,
        headers=headers,
        json={"id": "a1", "chapter_id": ch1, "title": "测验1", "kind": "assessment", "question_ids": [q_a, q_cross]},
    )
    assert assess1.status_code == 201, assess1.text
    assess1_id = assess1.json()["id"]

    # Fixed-to-fixed mutual exclusion in both directions (422)
    conflict_a = client.post(
        a_url,
        headers=headers,
        json={"id": "a-conflict", "chapter_id": ch1, "title": "冲突测验", "kind": "assessment", "question_ids": [q_p]},
    )
    assert conflict_a.status_code == 422
    assert "题目已被本章练习使用" in conflict_a.json()["detail"]

    conflict_p = client.post(
        a_url,
        headers=headers,
        json={"id": "p-conflict", "chapter_id": ch1, "title": "冲突练习", "kind": "practice", "question_ids": [q_a]},
    )
    assert conflict_p.status_code == 422
    assert "题目已被本章测验使用" in conflict_p.json()["detail"]

    # Same-kind sharing in the same chapter remains allowed
    prac2 = client.post(
        a_url,
        headers=headers,
        json={"id": "p2", "chapter_id": ch1, "title": "练习2", "kind": "practice", "question_ids": [q_p]},
    )
    assert prac2.status_code == 201, prac2.text
    assess2 = client.post(
        a_url,
        headers=headers,
        json={"id": "a2", "chapter_id": ch1, "title": "测验2", "kind": "assessment", "question_ids": [q_a]},
    )
    assert assess2.status_code == 201, assess2.text

    # Cross-chapter reuse STILL allowed (q_cross in ch1 assessment AND ch2 fixed + goal practice)
    ch2_prac = client.post(
        a_url,
        headers=headers,
        json={"id": "ch2-p", "chapter_id": ch2, "title": "二章练习", "kind": "practice", "question_ids": [q_cross]},
    )
    assert ch2_prac.status_code == 422, ch2_prac.text
    ch2_goal = client.post(
        a_url,
        headers=headers,
        json={
            "id": "ch2-goal",
            "chapter_id": ch2,
            "title": "二章目标练习",
            "kind": "practice",
            "practice_rules": {"goals": [{"knowledge_point_id": kp2, "by_kind": {"boolean": 1}}]},
            "published": True,
        },
    )
    assert ch2_goal.status_code == 422, ch2_goal.text

    # Chapter candidates report placements throughout the course.
    cands_ch1 = {row["id"]: row for row in client.get(f"/api/teacher/courses/{course_id}/chapters/{ch1}/question-candidates", headers=headers).json()}
    assert cands_ch1[q_p]["used_in_practice"] is True and cands_ch1[q_p]["used_in_assessment"] is False
    assert cands_ch1[q_a]["used_in_assessment"] is True and cands_ch1[q_a]["used_in_practice"] is False
    assert cands_ch1[q_cross]["used_in_assessment"] is True and cands_ch1[q_cross]["used_in_practice"] is False

    cands_ch2 = {row["id"]: row for row in client.get(f"/api/teacher/courses/{course_id}/chapters/{ch2}/question-candidates", headers=headers).json()}
    assert cands_ch2[q_cross]["usages"] == cands_ch1[q_cross]["usages"]
    assert cands_ch2[q_cross]["used_in_assessment"] is True and cands_ch2[q_cross]["used_in_practice"] is False

    # Published goal-practice feasibility guard (409 when assessment steals required question)
    # Currently ch1 eligible for kp1 goal-practice = {q_p, q_g1} (q_a and q_cross excluded by assess1) -> 2 questions
    goal_prac = client.post(
        a_url,
        headers=headers,
        json={
            "id": "ch1-goal-pub",
            "chapter_id": ch1,
            "title": "一章目标练习",
            "kind": "practice",
            "practice_rules": {"goals": [{"knowledge_point_id": kp1, "by_kind": {"boolean": 2}}]},
            "published": True,
        },
    )
    assert goal_prac.status_code == 201, goal_prac.text
    goal_prac_id = goal_prac.json()["id"]
    assert set(candidate_pool(db, db.get(Activity, goal_prac_id))[kp1]) == {q_p, q_g1}

    # Adding q_g1 to a new assessment breaks published ch1-goal-pub -> 409 and rolls back cleanly!
    break_create = client.post(
        a_url,
        headers=headers,
        json={"id": "a-breaks-goal", "chapter_id": ch1, "title": "抢题测验", "kind": "assessment", "question_ids": [q_g1]},
    )
    assert break_create.status_code == 409
    assert "一章目标练习" in break_create.json()["detail"]
    assert db.scalar(select(Activity).where(Activity.course_instance_id == course_id, Activity.stable_id == "a-breaks-goal")) is None

    # Updating existing assessment question_ids to include q_g1 also returns 409 and preserves original question_ids!
    break_update = client.put(
        f"{a_url}/{assess1_id}/questions",
        headers=headers,
        json={"question_ids": [q_a, q_cross, q_g1]},
    )
    assert break_update.status_code == 409
    assert "一章目标练习" in break_update.json()["detail"]
    assert set(candidate_pool(db, db.get(Activity, goal_prac_id))[kp1]) == {q_p, q_g1}

    # Unpublished goal-practice does NOT block, and adding a spare question q_g2 allows assessment to take q_g1
    draft_goal = client.post(
        a_url,
        headers=headers,
        json={
            "id": "ch1-goal-draft",
            "chapter_id": ch1,
            "title": "草稿目标练习",
            "kind": "practice",
            "practice_rules": {"goals": [{"knowledge_point_id": kp1, "by_kind": {"boolean": 5}}]},
            "published": False,
        },
    )
    assert draft_goal.status_code == 201, draft_goal.text

    q_g2 = make_bool("q-goal-2", [ch1], [kp1])
    ok_update = client.put(
        f"{a_url}/{assess1_id}/questions",
        headers=headers,
        json={"question_ids": [q_a, q_cross, q_g1]},
    )
    assert ok_update.status_code == 200, ok_update.text
    assert set(candidate_pool(db, db.get(Activity, goal_prac_id))[kp1]) == {q_p, q_g2}

    # Active PracticeSession containing q_g2 blocks adding q_g2 to same-chapter assessment even when spare q_g3 exists
    make_bool("q-goal-3", [ch1], [kp1])
    db.add(
        recorded_round(db,
            user_id=student["id"],
            classroom_id=classroom["id"],
            activity_id=goal_prac_id,
            items=[{"question_id": q_g2, "kind": "boolean", "knowledge_point_id": kp1}],
        )
    )
    db.commit()
    blocked_by_session = client.put(
        f"{a_url}/{assess1_id}/questions",
        headers=headers,
        json={"question_ids": [q_a, q_cross, q_g1, q_g2]},
    )
    assert blocked_by_session.status_code == 409
    assert "学生练习题单" in blocked_by_session.json()["detail"]


def test_activity_edit_confirm_clear_existing_records(client, authored_class, teacher, student, db):
    from app.models import AssessmentAttempt

    classroom = authored_class
    course_id = classroom["course_id"]
    ch1 = classroom["chapter_1"]
    headers = teacher["headers"]
    scope = f"?classroom_id={classroom['id']}"
    q_url = f"/api/teacher/courses/{course_id}/questions"
    a_url = f"/api/teacher/courses/{course_id}/activities"

    def make_bool(qid):
        r = client.post(
            q_url + scope,
            headers=headers,
            json={
                "id": qid,
                "title": qid,
                "kind": "boolean",
                "prompt": f"判断 {qid}",
                "answer": True,
                "status": "ready",
                "chapter_ids": [ch1],
                "knowledge_point_ids": [],
            },
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    q1, q2 = make_bool("clr-q1"), make_bool("clr-q2")
    assess = client.post(
        a_url + scope,
        headers=headers,
        json={"id": "clr-exam", "chapter_id": ch1, "title": "可清记录测验", "kind": "assessment", "question_ids": [q1]},
    )
    assert assess.status_code == 201, assess.text
    exam_id = assess.json()["id"]

    attempt = AssessmentAttempt(
        user_id=student["id"],
        classroom_id=classroom["id"],
        activity_id=exam_id,
        state="submitted",
        question_ids=[q1],
        answers={q1: True},
    )
    db.add(attempt)
    db.commit()

    changed = client.put(f"{a_url}/{exam_id}{scope}", headers=headers, json={"question_ids": [q2, q1]})
    assert changed.status_code == 200, changed.text
    assert changed.json()["amendment_summary"] == {"affected_students": 1, "reopened_students": 1, "recalculated_students": 0, "draft_students": 0, "added_count": 1, "removed_count": 0, "modified_count": 0}
    db.refresh(attempt)
    assert attempt.state == "reopened" and attempt.question_ids == [q2, q1]
    assert attempt.answers[q1] is True


def submit_practice_round(client, student, classroom_id, activity_id):
    row = open_standard(client, student["headers"], classroom_id, activity_id)["round"]
    item, = row["items"]
    response = client.post("/api/submissions", headers=student["headers"], json={
        "activity_id": activity_id, "classroom_id": classroom_id, "question_id": item["question_id"],
        "round_id": row["id"], "round_item_id": item["id"], "answer": True,
        "idempotency_key": f"answer-{item['id']}",
    })
    assert response.status_code == 201, response.text
    assert response.json()["round_settled"] and response.json()["best_stars"] == 3
    return row["id"], item["id"], response.json()["id"]


@pytest.fixture
def practice_history(client, authored_class, teacher, student, db):
    room = authored_class
    chapter_id = room["chapter_1"]
    course = f"/api/teacher/courses/{room['course_id']}"

    def create(path, body):
        response = client.post(course + path, headers=teacher["headers"], json=body)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    point = create("/knowledge-points", {"title": "布尔值", "chapter_id": chapter_id})
    question = create("/questions", {"id": "bool", "title": "判断", "kind": "boolean", "prompt": "True 是布尔值",
                                     "answer": True, "knowledge_point_ids": [point], "chapter_ids": [chapter_id],
                                     "status": "ready"})
    configs = {
        "fixed": {"practice_rules": None, "question_ids": [question]},
        "goals": {"practice_rules": {"goals": [{"knowledge_point_id": point, "total": 1}]}},
        "quota": {"practice_rules": {"goals": [{"knowledge_point_id": point, "by_kind": {"boolean": 1}}]}},
    }
    activities = {}
    for mode in ("fixed", "goals"):
        activity_id = create("/activities", {"id": mode, "title": mode, "kind": "practice",
                                             "chapter_id": chapter_id, **configs[mode]})
        round_id, item_id, sub_id = submit_practice_round(client, student, room["id"], activity_id)
        # Historical server-judged submissions can also have private child rows.
        db.add_all([SubmissionPayload(submission_id=sub_id), SubmissionDiagnostic(submission_id=sub_id)])
        star_key = (student["id"], room["id"], chapter_id, activity_id)
        activities[mode] = (activity_id, [(PracticeRound, round_id), (PracticeRoundItem, item_id),
                                          (Submission, sub_id), (TaskStarBest, star_key),
                                          (SubmissionPayload, sub_id), (SubmissionDiagnostic, sub_id)])
    cleared_chapter(db, student["id"], room["id"], chapter_id)
    return course + "/activities", configs, activities


@pytest.mark.parametrize(("source", "destination"), [("fixed", "goals"), ("goals", "fixed"), ("goals", "quota")])
def test_confirm_practice_change(client, practice_history, authored_class, teacher, student, db, source, destination):
    base, configs, activities = practice_history
    activity_id, history = activities[source]
    _, other_history = activities["goals" if source == "fixed" else "fixed"]
    room = authored_class
    session = AssistantSession(user_id=student["id"], classroom_id=room["id"], activity_id=activity_id)
    db.add(session)
    db.commit()
    progress_key = (student["id"], room["id"], room["chapter_1"])
    progress = db.get(ChapterProgressState, progress_key)
    unlocked = (progress.boss_unlocked_at, progress.chapter_cleared_at)
    assert all(unlocked)

    def update(**confirmation):
        return client.put(f"{base}/{activity_id}", headers=teacher["headers"],
                          json={**configs[destination], **confirmation})

    def assert_preview(response, *, stale, rounds):
        assert response.status_code == 409, response.text
        detail = response.json()["detail"]
        change = "修改知识点出题规则" if destination == "quota" else "修改出题方式"
        assert detail["message"] == f"该练习已有学生作答记录，{change}需先清除已有记录"
        assert detail["stale"] is stale and detail["code"] == "confirm_clear_records"
        assert detail["classrooms"] == [{"id": room["id"], "name": room["name"]}]
        assert (detail["student_count"], detail["attempt_count"], detail["star_count"]) == (1, 0, 1)
        assert (detail["session_count"], detail["submission_count"]) == (rounds, rounds)
        assert detail["clear_records_token"]
        return detail["clear_records_token"]

    original_content = deepcopy(db.get(Activity, activity_id).content)
    original_questions = [q.id for q in activity_questions(db, activity_id)]
    token = assert_preview(update(), stale=False, rounds=1)
    # Another real answer changes the batch between preview and confirmation.
    new_round, new_item, new_sub = submit_practice_round(client, student, room["id"], activity_id)
    history += [(PracticeRound, new_round), (PracticeRoundItem, new_item), (Submission, new_sub)]
    refreshed = assert_preview(update(clear_existing_records=True, clear_records_token=token), stale=True, rounds=2)
    assert refreshed != token
    db.expire_all()
    assert db.get(Activity, activity_id).content == original_content
    assert [q.id for q in activity_questions(db, activity_id)] == original_questions
    assert all(db.get(model, key) is not None for model, key in history)
    # Keep the best row in the identity map across the bulk delete.
    best_key = (student["id"], room["id"], room["chapter_1"], activity_id)
    best = db.get(TaskStarBest, best_key)
    assert best.best_stars == 3
    saved = update(clear_existing_records=True, clear_records_token=refreshed)
    assert saved.status_code == 200, saved.text
    assert best not in db
    db.expire_all()
    activity = db.get(Activity, activity_id)
    if destination == "fixed":
        assert activity.content.get("practice_rules") is None
        assert [q.id for q in activity_questions(db, activity)] == configs["fixed"]["question_ids"]
    else:
        goal, = activity.content["practice_rules"]["goals"]
        assert goal == {"total": 0, "by_kind": {}, **configs[destination]["practice_rules"]["goals"][0]}
        assert activity_questions(db, activity) == []
    assert all(db.get(model, key) is None for model, key in history)
    assert all(db.get(model, key) is not None for model, key in other_history)
    assert db.get(AssistantSession, session.id).activity_id == activity_id
    assert (progress.boss_unlocked_at, progress.chapter_cleared_at) == unlocked


@pytest.mark.parametrize(("source", "destination"), [("fixed", "goals"), ("goals", "fixed")])
def test_invalid_practice_change_preserves_history(client, practice_history, teacher, db, source, destination):
    base, configs, activities = practice_history
    activity_id, history = activities[source]
    url = f"{base}/{activity_id}"
    preview = client.put(url, headers=teacher["headers"], json=configs[destination])
    assert preview.status_code == 409, preview.text
    invalid = deepcopy(configs[destination])
    if destination == "fixed":
        del invalid["question_ids"]
    else:
        invalid["practice_rules"]["goals"][0]["total"] = 2
    activity = db.get(Activity, activity_id)
    original_content = deepcopy(activity.content)
    original_questions = [q.id for q in activity_questions(db, activity)]
    token = preview.json()["detail"]["clear_records_token"]
    for confirmation in ({}, {"clear_existing_records": True, "clear_records_token": token}):
        response = client.put(url, headers=teacher["headers"], json={"title": "无效修改", **invalid, **confirmation})
        assert response.status_code == 422, response.text
        db.expire_all()
        assert activity.content == original_content and activity.title == source
        assert [q.id for q in activity_questions(db, activity)] == original_questions
        assert all(db.get(model, key) is not None for model, key in history)


def test_archive_blocks_previously_confirmable_practice_change(client, practice_history, authored_class, teacher, db):
    base, configs, activities = practice_history
    activity_id, history = activities["goals"]
    url = f"{base}/{activity_id}"
    preview = client.put(url, headers=teacher["headers"], json=configs["fixed"])
    assert preview.status_code == 409, preview.text
    token = preview.json()["detail"]["clear_records_token"]
    db.get(Classroom, authored_class["id"]).status = "archived"
    db.commit()
    response = client.put(url, headers=teacher["headers"], json={
        **configs["fixed"], "clear_existing_records": True, "clear_records_token": token,
    })
    assert response.status_code == 409, response.text
    assert "已归档或已删除班级" in response.json()["detail"]
    db.expire_all()
    assert db.get(Activity, activity_id).content["practice_rules"]
    assert all(db.get(model, key) is not None for model, key in history)


@pytest.mark.parametrize("preview_student", [False, True])
def test_pending_submission_blocks_clear_after_question_validation(
    client, practice_history, authored_class, teacher, student, db, preview_student,
):
    base, configs, activities = practice_history
    activity_id, history = activities["goals"]
    url = f"{base}/{activity_id}"
    db.get(Submission, dict(history)[Submission]).status = "submission_unknown"
    if preview_student:
        db.add(TownPreviewStudent(student_user_id=student["id"], teacher_id=teacher["id"],
                                  classroom_id=authored_class["id"]))
    db.commit()
    invalid = client.put(url, headers=teacher["headers"], json={"practice_rules": None, "question_ids": ["missing"]})
    assert invalid.status_code == 422 and "题目不存在" in invalid.json()["detail"]
    response = client.put(url, headers=teacher["headers"], json=configs["fixed"])
    assert response.status_code == 409, response.text
    if not preview_student:
        token = response.json()["detail"]["clear_records_token"]
        response = client.put(url, headers=teacher["headers"], json={
            **configs["fixed"], "clear_existing_records": True, "clear_records_token": token,
        })
    assert response.status_code == 409 and "判题" in response.json()["detail"]
    db.expire_all()
    assert db.get(Activity, activity_id).content["practice_rules"]
    assert all(db.get(model, key) is not None for model, key in history)


def test_equivalent_practice_quotas_keep_existing_history(client, practice_history, teacher, db):
    base, configs, activities = practice_history
    activity_id, history = activities["goals"]
    activity = db.get(Activity, activity_id)
    # Earlier activity updates persisted only the fields supplied by the teacher.
    activity.content = {**activity.content, **configs["goals"]}
    db.commit()
    rules = deepcopy(configs["goals"]["practice_rules"])
    rules["goals"][0]["by_kind"] = {"boolean": 0}
    response = client.put(f"{base}/{activity_id}", headers=teacher["headers"], json={"practice_rules": rules})
    assert response.status_code == 200, response.text
    db.expire_all()
    assert activity.content["practice_rules"] == rules
    assert all(db.get(model, key) is not None for model, key in history)


def test_retained_assistant_session_isolates_reused_item_id(
    client, practice_history, authored_class, teacher, student, db, monkeypatch,
):
    import langchain_openai
    from sqlalchemy.orm import sessionmaker
    from app import assistant
    from test_assistant_redesign import Model

    model = Model()
    monkeypatch.setattr(langchain_openai, "ChatOpenAI", lambda **kwargs: model)
    monkeypatch.setenv("REBORN_AI_API_KEY", "test-only")
    monkeypatch.setenv("REBORN_AI_MODEL", "test-only")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    base, configs, activities = practice_history
    activity_id, history = activities["goals"]
    old_item_id = dict(history)[PracticeRoundItem]
    question_id = db.get(PracticeRoundItem, old_item_id).question_id
    session = AssistantSession(user_id=student["id"], classroom_id=authored_class["id"], activity_id=activity_id)
    db.add(session)
    db.commit()

    def ask(message, item_id):
        response = client.post(f"/api/assistant/sessions/{session.id}/messages", headers=student["headers"],
                               json={"message": message, "state": {"question_id": question_id, "round_item_id": item_id}})
        assert "event: done" in response.text, response.text

    marker = "刚才那道判断题已答对"
    ask(marker, old_item_id)
    url = f"{base}/{activity_id}"
    preview = client.put(url, headers=teacher["headers"], json=configs["fixed"])
    assert preview.status_code == 409, preview.text
    saved = client.put(url, headers=teacher["headers"], json={
        **configs["fixed"], "clear_existing_records": True, "clear_records_token": preview.json()["detail"]["clear_records_token"],
    })
    assert saved.status_code == 200, saved.text
    row = open_standard(client, student["headers"], authored_class["id"], activity_id)["round"]
    item, = row["items"]
    assert item["id"] == old_item_id and row["id"] != dict(history)[PracticeRound]
    ask("给我一个提示", item["id"])
    assert len(model.inputs) == 2
    assert any(marker in m.content for m in model.inputs[0])
    assert all(marker not in m.content for m in model.inputs[1])
