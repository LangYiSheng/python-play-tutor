from course_fixtures import create_test_class
from copy import deepcopy

import pytest
from sqlalchemy import select

from app.course_packages.snapshot import package_snapshot
from app.course_packages.apply import import_bundle
from app.course_packages.impact import preview_impact
from app.course_packages.reader import load_bundle
from app.course_packages.writer import write_package
from app.models import Activity, Classroom, CourseInstance, KnowledgePoint, PracticeSession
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

    db.add(PracticeSession(user_id=student["id"], classroom_id=classroom["id"], activity_id=activity_id,
                           items=[{"question_id": question_id, "kind": "boolean", "knowledge_point_id": point}]))
    db.commit()
    assert client.put(edit + scope, headers=headers, json={"practice_rules": {**rules, "retry_interval": 2}}).status_code == 200
    more = {"goals": [{**rules["goals"][0], "total": 2}]}
    assert client.put(edit + scope, headers=headers, json={"practice_rules": None}).status_code == 409
    assert client.put(edit + scope, headers=headers, json={"practice_rules": more}).status_code == 409
    changed = deepcopy(bundle)
    next(row for row in changed["data"]["activity"] if row["id"] == "adaptive")["content"]["practice_rules"]["retry_interval"] = 2
    assert not preview_impact(db, instance, changed)["blockers"]
    next(row for row in changed["data"]["activity"] if row["id"] == "adaptive")["content"]["practice_rules"]["goals"][0]["total"] = 2
    assert any("练习目标" in message for message in preview_impact(db, instance, changed)["blockers"])


def test_hidden_only_python_reserved_for_assessments(client, authored_class, teacher, admin_account, student, db, tmp_path):
    classroom = authored_class
    from app.course_packages.manifest import PackageError
    from app.course_packages.validation import validate_bundle
    from app.practice_rules import candidate_pool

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

    created = client.post(activity_url + scope, headers=admin_account["headers"], json=body)
    assert created.status_code == 201, created.text
    activity_id = created.json()["id"]
    assert db.get(Activity, activity_id).owner_id == teacher["id"]
    assert set(candidate_pool(db, db.get(Activity, activity_id))[point]) == {practice_py_id}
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
    db.add(PracticeSession(user_id=student["id"], classroom_id=classroom["id"], activity_id=activity_id,
                           items=[{"question_id": practice_py_id, "kind": "python", "knowledge_point_id": point}]))
    db.commit()
    assert "公开样例" in client.put(edit_practice_py, headers=headers, json={"samples": []}).json()["detail"]
    assert any("公开样例" in message for message in preview_impact(db, instance, changed)["blockers"])
    other = client.put(f"/api/teacher/courses/{classroom['course_id']}/questions/" + second.json()["id"] + scope, headers=headers, json={"samples": []})
    assert other.status_code == 200, other.text
    assert set(candidate_pool(db, db.get(Activity, activity_id))[point]) == {practice_py_id}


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
    assert ch2_prac.status_code == 201, ch2_prac.text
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
    assert ch2_goal.status_code == 201, ch2_goal.text
    assert set(candidate_pool(db, db.get(Activity, ch2_goal.json()["id"]))[kp2]) == {q_cross}

    # chapter_candidates exposes used_in_assessment & used_in_practice per chapter
    cands_ch1 = {row["id"]: row for row in client.get(f"/api/teacher/courses/{course_id}/chapters/{ch1}/question-candidates", headers=headers).json()}
    assert cands_ch1[q_p]["used_in_practice"] is True and cands_ch1[q_p]["used_in_assessment"] is False
    assert cands_ch1[q_a]["used_in_assessment"] is True and cands_ch1[q_a]["used_in_practice"] is False
    assert cands_ch1[q_cross]["used_in_assessment"] is True and cands_ch1[q_cross]["used_in_practice"] is False

    cands_ch2 = {row["id"]: row for row in client.get(f"/api/teacher/courses/{course_id}/chapters/{ch2}/question-candidates", headers=headers).json()}
    assert cands_ch2[q_cross]["used_in_assessment"] is False and cands_ch2[q_cross]["used_in_practice"] is True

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
        PracticeSession(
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
    assert "个人题单" in blocked_by_session.json()["detail"]


def test_activity_edit_confirm_clear_existing_records(client, authored_class, teacher, student, db):
    from app.models import AssessmentAttempt, Classroom, LearningRecord, Submission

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

    # Without clear_existing_records -> 409 with structured confirm_clear_records detail
    conflict = client.put(f"{a_url}/{exam_id}{scope}", headers=headers, json={"question_ids": [q2, q1]})
    assert conflict.status_code == 409
    detail = conflict.json()["detail"]
    assert isinstance(detail, dict) and detail["code"] == "confirm_clear_records"
    assert detail["student_count"] == 1 and detail["attempt_count"] == 1

    assert detail["classrooms"] == [{"id": classroom["id"], "name": classroom["name"]}]
    token = detail["clear_records_token"]
    assert len(token) == 64
    edit_url = f"{a_url}/{exam_id}/questions{scope}"
    confirm = {"question_ids": [q2, q1], "clear_existing_records": True}
    missing = client.put(edit_url, headers=headers, json=confirm)
    assert missing.status_code == 409 and missing.json()["detail"]["stale"]
    assert missing.json()["detail"]["clear_records_token"] == token

    # Pending judge submission still blocks clearing with 409
    pending_sub = Submission(
        user_id=student["id"],
        classroom_id=classroom["id"],
        activity_id=exam_id,
        question_id=q1,
        idempotency_key="pending-clear-check",
        status="queued",
    )
    db.add(pending_sub)
    db.commit()
    stale = client.put(edit_url, headers=headers, json={**confirm, "clear_records_token": token})
    assert stale.status_code == 409
    latest = stale.json()["detail"]
    assert latest["stale"] and latest["code"] == "confirm_clear_records" and latest["submission_count"] == 1
    assert latest["clear_records_token"] != token
    confirm["clear_records_token"] = latest["clear_records_token"]
    blocked_pending = client.put(edit_url, headers=headers, json=confirm)
    assert blocked_pending.status_code == 409
    assert "未完成" in str(blocked_pending.json()["detail"])

    # Once submission is settled, clear_existing_records=True clears attempt + submission and updates question order
    pending_sub.status = "accepted"
    db.commit()
    ok = client.put(
        f"{a_url}/{exam_id}{scope}",
        headers=headers,
        json=confirm,
    )
    assert ok.status_code == 200, ok.text
    assert db.scalar(select(AssessmentAttempt).where(AssessmentAttempt.activity_id == exam_id)) is None
    assert db.scalar(select(Submission).where(Submission.activity_id == exam_id)) is None
    from app.content_relations import activity_questions

    assert [q.id for q in activity_questions(db, db.get(Activity, exam_id))] == [q2, q1]

    history_room = Classroom(course_id=course_id, name="往届班", join_code="history-test", status="archived")
    db.add(history_room)
    db.flush()
    history = LearningRecord(user_id=student["id"], classroom_id=history_room.id, activity_id=exam_id)
    db.add(history)
    db.commit()
    for status in ("archived", "deleted"):
        history_room.status = status
        db.commit()
        for flags in ({}, {"clear_existing_records": True, "clear_records_token": token}):
            protected = client.put(edit_url, headers=headers, json={"question_ids": [q1], **flags})
            assert protected.status_code == 409
            assert "为保护历史成绩不可清除" in protected.json()["detail"]
        assert db.scalar(select(LearningRecord.id).where(LearningRecord.id == history.id)) == history.id
        assert [q.id for q in activity_questions(db, db.get(Activity, exam_id))] == [q2, q1]
