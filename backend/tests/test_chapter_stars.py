from fractions import Fraction
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from app.assistant_context import MessageInput, build_context
from app.chapter_tasks.stars import coding_score, g, objective_stars, reading_stars
from app.material_blocks.models import MaterialInsertedPage
from app.models import (
    Activity,
    ActivityQuestion,
    ChapterRelease,
    ChapterProgressState,
    Classroom,
    KnowledgePoint,
    Material,
    MaterialChapter,
    MaterialParticipation,
    PracticeRound,
    PracticeRoundItem,
    Question,
    QuestionChapter,
    QuestionExposure,
    QuestionKnowledgePoint,
    QuestionSecret,
    TaskStarBest,
    User,
    now,
)
from test_narration_postgres import pg_engine  # noqa: F401 -- isolated PostgreSQL schema fixture


@pytest.mark.parametrize(("p", "t", "stars"), [(0, 1, 0), (1, 1, 3), (1, 4, 0), (1, 3, 1), (2, 3, 2), (65, 100, 1), (99, 100, 2)])
def test_exact_boundaries(p, t, stars):
    assert g(p, t) == stars
    assert reading_stars(Fraction(p, t), 0, 0, 0) == stars


@pytest.mark.parametrize(("correct", "total", "stars"), [
    (0, 1, 0), (299, 1000, 0), (3, 10, 1), (599, 1000, 1), (3, 5, 2),
    (799, 1000, 2), (4, 5, 3), (5, 6, 3), (1, 1, 3),
])
def test_objective_thresholds_only(correct, total, stars):
    assert objective_stars(correct, total) == stars
    assert coding_score({"sample": (4, 5)})[0] == 2
    assert reading_stars(Fraction(4, 5), 0, 0, 0) == 2


@pytest.mark.parametrize(("ratio", "answered", "correct", "stars"), [
    (Fraction(1, 3), 0, 0, 0),
    (Fraction(1, 3), 2, 2, 0),
    (Fraction(2, 3), 2, 2, 0),
    (Fraction(99, 100), 2, 1, 0),
    (Fraction(1), 0, 0, 1),
    (Fraction(1), 1, 1, 1),
    (Fraction(1), 2, 1, 2),
    (Fraction(1), 2, 2, 3),
])
def test_reading_stars_with_inline_quiz(ratio, answered, correct, stars):
    assert reading_stars(ratio, 2, answered, correct) == stars


@pytest.mark.parametrize(("status", "stars", "read", "total", "answered", "correct", "hint"), [
    ("ready", 3, 1, 0, 0, 0, None),
    ("ready", 3, 0, 2, 0, 0, None),
    ("ready", 0, 0, 0, 0, 0, "继续阅读，完成课件的阅读要求"),
    ("ready", 0, 0, 2, 2, 2, "继续阅读，完成课件的阅读要求"),
    ("ready", 1, 1, 2, 1, 0, "完成剩余的随堂小测"),
    ("ready", 2, 1, 2, 2, 0, "改正 2 道随堂小测错题可得 3 星"),
    ("ready", 3, 1, 2, 2, 2, None),
    ("unavailable", 0, 0, 2, 0, 0, None),
])
def test_reading_hint_states(status, stars, read, total, answered, correct, hint):
    from app.chapter_tasks.rules import reading_next_star_hint
    task = {"read_count": read, "read_total": 1, "seconds": 0, "required_seconds": 0,
            "inline_exercise_total": total, "inline_exercise_answered": answered, "inline_exercise_correct": correct}
    assert reading_next_star_hint(task, stars, status) == hint


@pytest.fixture
def bank(db, classroom, teacher):
    room = db.get(Classroom, classroom["id"])

    def question(name, page=1, usage="practice", kind="single_choice"):
        q = Question(
            id=name,
            course_instance_id=room.course_id,
            owner_id=teacher["id"],
            title=name,
            kind=kind,
            prompt="选 A",
            options=["A", "B"],
            status="ready",
            source={"page_no": page, "difficulty": "中", "usage": usage, "explanation": "公开讲评"},
        )
        db.add(q)
        db.flush()
        db.add_all([QuestionSecret(question_id=q.id, answer="A"), QuestionChapter(question_id=q.id, chapter_id=179)])
        db.flush()
        return q

    return room, question


def create_activity(db, room, aid, kind="practice", **content):
    a = Activity(
        id=aid,
        chapter_id=179,
        course_instance_id=room.course_id,
        owner_id=room.teacher_id,
        title=aid,
        kind=kind,
        content={"published": True, "practice_kind": "objective", **content},
    )
    db.add(a)
    db.flush()
    return a


def test_fixed_restarts_and_assistant_isolation(db, client, student, teacher, bank):
    room, question = bank
    q = question("fixed-repeat")
    kp = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="字典计数", owner_id=room.teacher_id)
    db.add(kp)
    db.flush()
    db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=kp.id))
    a = create_activity(db, room, "fixed-rounds")
    db.add(ActivityQuestion(activity_id=a.id, question_id=q.id, order_index=0))
    db.commit()
    headers = student["headers"]

    def start():
        response = client.post(f"/api/activities/{a.id}/rounds", headers=headers, json={"classroom_id": room.id, "mode": "standard"})
        assert response.status_code == 200, response.text
        return response.json()["round"]

    first = start()
    body = {
        "classroom_id": room.id,
        "activity_id": a.id,
        "round_id": first["id"],
        "round_item_id": first["items"][0]["id"],
        "question_id": q.id,
        "answer": "B",
        "idempotency_key": "wrong-first",
    }
    response = client.post("/api/submissions", headers=headers, json=body)
    assert response.status_code == 201, response.text
    assert response.json()["feedback"]["correct_answer"] == "A"
    assert response.json()["round_settled"] and response.json()["best_stars"] == 0
    assert client.post("/api/submissions", headers=headers, json=body).status_code == 409
    settled = client.get(f"/api/activities/{a.id}", params={"classroom_id": room.id}, headers=headers).json()
    assert settled["weak_knowledge_points"] == [{"id": kp.id, "title": kp.title, "wrong_count": 1}]
    assert not settled["can_weak_recovery"]
    second = start()
    detail = client.get(f"/api/activities/{a.id}", params={"classroom_id": room.id}, headers=headers).json()
    assert "resources" not in detail and detail["active_round"]["id"] == second["id"]
    assert detail["weak_knowledge_points"] == []
    session = SimpleNamespace(classroom_id=room.id, material_id=None)
    state = {"question_id": q.id, "round_item_id": second["items"][0]["id"]}
    ctx = build_context(db, db.get(User, student["id"]), session, a, MessageInput(message="提示", state=state))
    assert ctx["submission"] is None
    response = client.post(
        "/api/submissions",
        headers=headers,
        json={**body, "round_id": second["id"], "round_item_id": state["round_item_id"], "answer": "A", "idempotency_key": "correct-second"},
    )
    assert response.json()["best_stars"] == 3
    q.status = "disabled"
    db.commit()
    endpoint = f"/api/activities/{a.id}"
    past = client.get(endpoint, params={"classroom_id": room.id}, headers=headers)
    assert past.status_code == 200 and past.json()["latest_round"]["status"] == "completed"
    assert past.json()["latest_round"]["answered_count"] == 1 and not past.json()["questions"]
    q.status = "ready"
    db.commit()
    third = start()
    assert third["round_no"] == 3
    replacement = question("new-fixed-question")
    db.commit()
    updated = client.put(f"/api/teacher/courses/{room.course_id}/activities/{a.id}/questions",
                         headers=teacher["headers"], json={"question_ids": [replacement.id]})
    assert updated.status_code == 200, updated.text
    db.expire_all()
    assert db.get(PracticeRound, second["id"]).status == "completed"
    assert db.get(PracticeRound, third["id"]).status == "abandoned"
    from app.models import Submission
    assert db.get(Submission, response.json()["id"]).status == "accepted"
    q.source = {**q.source, "usage": "assessment"}
    db.commit()
    detail = client.get(f"/api/activities/{a.id}", params={"classroom_id": room.id}, headers=headers)
    assert detail.status_code == 200 and detail.json()["best_stars"] == 3 and detail.json()["can_restart"]
    assert not detail.json()["questions"] and not detail.json()["latest_round"]["items"]
    fourth = start()
    assert [i["question_id"] for i in fourth["items"]] == [replacement.id]


def test_knowledge_depth_recovery_and_real_accuracy(db, client, student, bank):
    room, question = bank
    point = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="循环")
    material = Material(kind="pdf", title="循环", course_instance_id=room.course_id,
                        content={"pages": [{"id": 70081, "page_no": 8}, {"id": 70091, "page_no": 9}]})
    db.add_all([point, material])
    db.flush()
    db.add(MaterialChapter(material_id=material.id, chapter_id=179))
    def add_question(name, source):
        q = question(name)
        q.source = {"usage": "practice", **source}
        db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=point.id))
        return q

    original = add_question("round-base", {"page_ids": [70081]})
    a = create_activity(db, room, "dynamic-rounds", practice_rules={"goals": [{"knowledge_point_id": point.id, "total": 1, "by_kind": {}}]})
    db.commit()

    def start(mode):
        resp = client.post(f"/api/activities/{a.id}/rounds", headers=student["headers"], json={"classroom_id": room.id, "mode": mode})
        assert resp.status_code == 200, resp.text
        return resp.json()["round"]

    def answer(row, item, value):
        resp = client.post(
            "/api/submissions",
            headers=student["headers"],
            json={
                "classroom_id": room.id,
                "activity_id": a.id,
                "round_id": row["id"],
                "round_item_id": item["id"],
                "question_id": item["question_id"],
                "answer": value,
                "idempotency_key": f"question-{item['id']}",
            },
        )
        assert resp.status_code == 201, resp.text
        return resp.json()

    first = start("standard")
    base = first["items"][0]
    assert (base["source_material_id"], base["source_page_no"]) == (material.id, 8)
    original.source = {"usage": "practice", "page_ids": [70091]}
    add_question("round-same-page", {"material_id": str(material.id), "page_no": "8"})
    add_question("round-near-ref", {"page_ids": [70091]})
    add_question("round-near-direct", {"material_id": material.id, "page_no": 7})
    add_question("round-other-material", {"material_id": 186, "page_no": 8})
    db.commit()
    wrong = answer(first, base, "B")
    assert (wrong["feedback"]["source_material_id"], wrong["feedback"]["source_page_no"]) == (material.id, 8)
    extra = wrong["appended_item"]
    assert extra["depth"] == 1 and extra["slot_index"] == base["slot_index"] and extra["parent_item_id"] == base["id"]
    assert (extra["question_id"], extra["source_material_id"], extra["source_page_no"]) == ("round-same-page", material.id, 8)
    result = answer(first, extra, "B")
    assert result["round_settled"] and "appended_item" not in result
    repair = start("weak_recovery")
    assert {i["question_id"] for i in repair["items"]} == {"round-near-ref", "round-near-direct"}
    assert {i["parent_item_id"] for i in repair["items"]} == {base["id"], extra["id"]}
    assert not {i["question_id"] for i in repair["items"]} & {base["question_id"], extra["question_id"]}
    for i in repair["items"]:
        result = answer(repair, i, "A")
    assert result["best_stars"] == 3
    assert db.get(PracticeRound, first["id"]).correct_count == 0


def test_practice_source_rejects_invalid_numbers_and_ambiguous_page_ids(db, bank):
    from app.practice_rounds import _question_locations

    room, question = bank
    material = db.get(Material, 186)
    material.content = {"pages": [{"id": 70001, "page_no": 1}, {"id": 70002, "page_no": 2}]}
    other = Material(kind="pdf", title="另一份课件", course_instance_id=room.course_id, content={"pages": [{"id": 70001, "page_no": 5}]})
    db.add(other)
    db.flush()
    sources = [
        ({"material_id": True, "page_no": False}, (None, None)),
        ({"material_id": {"id": 1}, "page_no": -2}, (None, None)),
        ({"material_id": 1.5, "page_no": 2**40}, (None, None)),
        ({"material_id": "0", "page_no": []}, (None, None)),
        ({"page_ids": [70001]}, (None, None)),
        ({"material_id": other.id, "page_ids": [70001]}, (other.id, 5)),
        ({"page_ids": [70001, 70002]}, (material.id, 2)),
        ({"material_id": other.id, "page_ids": [70002]}, (other.id, None)),
    ]
    questions = []
    for index, (source, _) in enumerate(sources):
        q = question(f"source-{index}")
        q.source = source
        questions.append(q)
    assert _question_locations(db, room.course_id, questions) == {q.id: expected for q, (_, expected) in zip(questions, sources, strict=True)}


def test_practice_source_redacts_unauthorized_materials_and_batches_queries(db, client, student, bank):
    from sqlalchemy import event

    from app.practice_rounds import _question_locations

    room, question = bank
    unlinked = Material(kind="pdf", title="未关联课件", course_instance_id=room.course_id,
                        content={"pages": [{"id": 71001, "page_no": 2}]})
    point = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="权限隔离")
    db.add_all([unlinked, point])
    db.flush()
    q_ref = question("unlinked-ref-q")
    q_ref.source = {"usage": "practice", "page_ids": [71001]}
    q_direct = question("unlinked-direct-q")
    q_direct.source = {"usage": "practice", "material_id": unlinked.id, "page_no": 2}
    db.add_all([
        QuestionKnowledgePoint(question_id=q_ref.id, knowledge_point_id=point.id),
        QuestionKnowledgePoint(question_id=q_direct.id, knowledge_point_id=point.id),
    ])
    activity = create_activity(
        db,
        room,
        "unlinked-material-round",
        practice_rules={"goals": [{"knowledge_point_id": point.id, "total": 2, "by_kind": {}}]},
    )
    db.commit()

    opened = client.post(
        f"/api/activities/{activity.id}/rounds",
        headers=student["headers"],
        json={"classroom_id": room.id, "mode": "standard"},
    )
    assert opened.status_code == 200, opened.text
    for item in opened.json()["round"]["items"]:
        assert item["source_material_id"] is None and item["source_page_no"] is None

    # Verify multi-material page_ids resolution executes O(1) batched SQL instead of N+1 queries.
    batch_questions = []
    allowed_ids = set()
    for idx in range(6):
        mat = Material(kind="pdf", title=f"批量课件-{idx}", course_instance_id=room.course_id,
                       content={"pages": [{"id": 72000 + idx, "page_no": idx + 1}]})
        db.add(mat)
        db.flush()
        allowed_ids.add(mat.id)
        q = question(f"batch-mat-q-{idx}")
        q.source = {"material_id": mat.id, "page_ids": [72000 + idx]}
        batch_questions.append(q)
    db.commit()

    selects = []

    def count_selects(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", count_selects)
    try:
        resolved = _question_locations(db, room.course_id, batch_questions, allowed_material_ids=allowed_ids)
    finally:
        event.remove(engine, "before_cursor_execute", count_selects)
    assert len(selects) <= 2, f"Expected O(1) queries, got {len(selects)}"
    assert all(resolved[q.id][1] == idx + 1 for idx, q in enumerate(batch_questions))


@pytest.fixture
def recovery_practice(db, client, student, bank):
    room, make_question = bank
    point = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="补星知识点")
    db.add(point)
    db.flush()
    activity = create_activity(db, room, "recovery-practice", practice_rules={
        "goals": [{"knowledge_point_id": point.id, "total": 3, "by_kind": {}}]})
    url = f"/api/activities/{activity.id}"
    classroom = {"classroom_id": room.id}
    headers = student["headers"]

    def add_questions(names):
        for name in names:
            q = make_question(name)
            db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=point.id))
        db.commit()

    def detail():
        response = client.get(url, headers=headers, params=classroom)
        assert response.status_code == 200, response.text
        return response.json()

    def request_round(mode):
        return client.post(f"{url}/rounds", headers=headers, json={**classroom, "mode": mode})

    def start(mode):
        response = request_round(mode)
        assert response.status_code == 200, response.text
        return response.json()["round"]

    def answer(row, item, value):
        response = client.post("/api/submissions", headers=headers, json={
            **classroom, "activity_id": activity.id, "question_id": item["question_id"],
            "round_id": row["id"], "round_item_id": item["id"], "answer": value,
            "idempotency_key": f"answer-{item['id']}",
        })
        assert response.status_code == 201, response.text
        return response.json()

    def zero_base(pool_size):
        add_questions(f"recovery-q-{n}" for n in range(pool_size))
        row = start("standard")
        assert len(row["items"]) == 3
        for item in row["items"]:
            extra = answer(row, item, "B")["appended_item"]
            assert extra["depth"] == 1
            result = answer(row, extra, "B")
        assert result["round_settled"] and result["stars_earned"] == 0
        latest = detail()["latest_round"]
        assert (latest["correct_count"], latest["total_count"]) == (0, 6)
        return latest

    return SimpleNamespace(room=room, activity=activity, add_questions=add_questions, detail=detail,
                           request_round=request_round, start=start, answer=answer, zero_base=zero_base)


def test_recovery_rejects_last_unseen_question_without_exposing_it(db, client, student, recovery_practice):
    practice = recovery_practice
    base = practice.zero_base(7)
    detail = practice.detail()
    assert detail["can_weak_recovery"] is False and detail["repairable_count"] == 0
    assert detail["recovery_unavailable_reason"] == "insufficient_for_star" and detail["recovery_unseen_count"] == 1
    response = client.get("/api/chapter-tasks", headers=student["headers"], params={"classroom_id": practice.room.id})
    assert response.status_code == 200, response.text
    task = next(t for ch in response.json()["chapters"] for t in ch["tasks"] if t["activity_id"] == practice.activity.id)
    assert task["round_summary"]["can_weak_recovery"] is False and task["round_summary"]["repairable_count"] == 0
    assert task["next_star_hint"] == "开启新一轮练习，按本轮正确率计星"
    denied = practice.request_round("weak_recovery")
    assert denied.status_code == 409 and denied.json()["detail"] == "剩余未见新题不足以提升星级，可开新一轮"
    assert list(db.scalars(select(PracticeRound.id).filter_by(activity_id=practice.activity.id))) == [base["id"]]
    exposed = db.scalars(select(QuestionExposure.question_id).filter_by(user_id=student["id"], course_instance_id=practice.room.course_id))
    assert set(exposed) == {item["question_id"] for item in base["items"]}


def test_recovery_awards_three_for_five_of_six_and_preserves_legacy_result(db, recovery_practice):
    practice = recovery_practice
    practice.zero_base(11)
    row = practice.start("weak_recovery")
    assert len(row["items"]) == 5
    for item in row["items"]:
        result = practice.answer(row, item, "A")
    assert result["round_settled"] and result["stars_earned"] == result["best_stars"] == 3
    assert practice.detail()["latest_round"]["stars_earned"] == 3
    db.get(PracticeRound, row["id"]).stars_earned = 2
    db.commit()
    assert practice.detail()["latest_round"]["stars_earned"] == 2


def test_recovery_earns_one_star_for_two_of_six(db, recovery_practice):
    practice = recovery_practice
    practice.zero_base(8)
    detail = practice.detail()
    assert detail["can_weak_recovery"] is True and detail["repairable_count"] == 2
    assert detail["recovery_unavailable_reason"] is None and detail["recovery_unseen_count"] == 2
    row = practice.start("weak_recovery")
    assert (row["base_effective_correct"], row["base_total_count"]) == (0, 6)
    active = practice.detail()
    assert active["can_weak_recovery"] is False and active["repairable_count"] == 0
    assert active["recovery_unavailable_reason"] is None and active["recovery_unseen_count"] == 0
    first, last = row["items"]
    partial = practice.answer(row, first, "A")
    assert not partial["round_settled"] and partial["base_effective_correct"] == 1
    result = practice.answer(row, last, "A")
    assert result["round_settled"] and result["stars_earned"] == result["best_stars"] == 1
    assert (result["base_effective_correct"], result["base_total_count"]) == (2, 6)
    assert db.get(PracticeRound, row["id"]).stars_earned == 1
    detail = practice.detail()
    latest = detail["latest_round"]
    assert (latest["stars_earned"], latest["base_effective_correct"], latest["base_total_count"]) == (1, 2, 6)
    assert detail["can_weak_recovery"] is False and detail["recovery_unavailable_reason"] == "no_unseen"


def test_recovery_counts_prior_repairs_and_reads_legacy_stars(db, recovery_practice):
    practice = recovery_practice
    practice.zero_base(8)
    row = practice.start("weak_recovery")
    first, last = row["items"]
    practice.answer(row, first, "A")
    result = practice.answer(row, last, "B")
    assert result["round_settled"] and result["stars_earned"] == result["best_stars"] == 0
    assert (result["base_effective_correct"], result["base_total_count"]) == (1, 6)
    stored = db.get(PracticeRound, row["id"])
    assert stored.stars_earned == 0
    stored.stars_earned = 3
    db.commit()
    assert practice.detail()["latest_round"]["stars_earned"] == 0

    practice.add_questions(["newly-published-question"])
    detail = practice.detail()
    assert detail["can_weak_recovery"] is True and detail["repairable_count"] == 1
    second = practice.start("weak_recovery")
    assert second["base_effective_correct"] == 1
    item, = second["items"]
    assert item["parent_item_id"] != first["parent_item_id"]
    result = practice.answer(second, item, "A")
    assert result["round_settled"] and result["stars_earned"] == result["best_stars"] == 1
    assert (result["base_effective_correct"], result["base_total_count"]) == (2, 6)


def test_recovery_must_improve_historical_best(db, recovery_practice):
    practice = recovery_practice
    original_pool = [f"original-q-{n}" for n in range(4)]
    practice.add_questions(original_pool)
    row = practice.start("standard")
    first, second, third = row["items"]
    extra = practice.answer(row, first, "B")["appended_item"]
    for item in (extra, second, third):
        result = practice.answer(row, item, "A")
    assert result["best_stars"] == 2
    for qid in original_pool:
        db.get(Question, qid).status = "disabled"
    practice.zero_base(8)
    detail = practice.detail()
    assert detail["best_stars"] == 2 and detail["recovery_unseen_count"] == 2
    assert detail["can_weak_recovery"] is False and detail["repairable_count"] == 0
    assert detail["recovery_unavailable_reason"] == "insufficient_for_star"
    assert practice.request_round("weak_recovery").status_code == 409


def test_recovery_multi_kp_shared_question_uses_max_matching(db, client, student, bank):
    from app.practice_rounds import recovery_status

    room, question = bank
    kp_a = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="知识点A")
    kp_b = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="知识点B")
    db.add_all([kp_a, kp_b])
    db.flush()
    for qid, kps in [
        ("mkp-seen-a", [kp_a]),
        ("mkp-seen-b", [kp_b]),
        ("mkp-only-a", [kp_a]),
        ("mkp-shared-ab", [kp_a, kp_b]),
    ]:
        q = question(qid)
        for kp in kps:
            db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=kp.id))
    activity = create_activity(
        db,
        room,
        "multi-kp-recovery",
        practice_rules={
            "goals": [
                {"knowledge_point_id": kp_a.id, "total": 1, "by_kind": {}},
                {"knowledge_point_id": kp_b.id, "total": 1, "by_kind": {}},
            ]
        },
    )
    base = PracticeRound(
        user_id=student["id"],
        classroom_id=room.id,
        chapter_id=179,
        activity_id=activity.id,
        mode="standard",
        status="completed",
        round_no=1,
        correct_count=0,
        total_count=2,
        stars_earned=0,
    )
    db.add(base)
    db.flush()
    db.add_all([
        PracticeRoundItem(round_id=base.id, position=0, slot_index=0, depth=0, knowledge_point_id=kp_a.id, question_id="mkp-seen-a", status="wrong"),
        PracticeRoundItem(round_id=base.id, position=1, slot_index=1, depth=0, knowledge_point_id=kp_b.id, question_id="mkp-seen-b", status="wrong"),
        QuestionExposure(user_id=student["id"], course_instance_id=room.course_id, question_id="mkp-seen-a"),
        QuestionExposure(user_id=student["id"], course_instance_id=room.course_id, question_id="mkp-seen-b"),
        TaskStarBest(user_id=student["id"], classroom_id=room.id, chapter_id=179, task_key=activity.id, task_kind="objective", best_stars=1),
    ])
    db.commit()

    for _ in range(15):
        status = recovery_status(db, student["id"], room.id, activity)
        assert status.can_raise_stars is True and status.repairable_count == 2
        assert {q.id for _, q in status.draws} == {"mkp-only-a", "mkp-shared-ab"}

    opened = client.post(
        f"/api/activities/{activity.id}/rounds",
        headers=student["headers"],
        json={"classroom_id": room.id, "mode": "weak_recovery"},
    )
    assert opened.status_code == 200, opened.text
    assert {i["question_id"] for i in opened.json()["round"]["items"]} == {"mkp-only-a", "mkp-shared-ab"}


def test_in_progress_round_hides_repairable_count_in_chapter_tasks_and_orphan_recovery_has_null_stars(db, client, student, recovery_practice):
    practice = recovery_practice
    practice.zero_base(8)
    # Start a new standard round while previous standard round still had 2 unseen repairable questions
    practice.start("standard")
    detail = practice.detail()
    assert detail["can_weak_recovery"] is False and detail["repairable_count"] == 0
    response = client.get("/api/chapter-tasks", headers=student["headers"], params={"classroom_id": practice.room.id})
    assert response.status_code == 200, response.text
    task = next(t for ch in response.json()["chapters"] for t in ch["tasks"] if t["activity_id"] == practice.activity.id)
    assert task["round_summary"]["can_weak_recovery"] is False and task["round_summary"]["repairable_count"] == 0

    # Legacy completed weak_recovery round missing a valid base round must not report stale 3★
    orphan = PracticeRound(
        user_id=student["id"],
        classroom_id=practice.room.id,
        chapter_id=179,
        activity_id=practice.activity.id,
        mode="weak_recovery",
        base_round_id=None,
        status="completed",
        round_no=99,
        correct_count=1,
        total_count=1,
        stars_earned=3,
    )
    db.add(orphan)
    db.commit()
    latest = practice.detail()["latest_round"]
    assert latest["id"] == orphan.id and latest["stars_earned"] is None


@pytest.mark.parametrize("explicit_chapter", [True, False])
def test_arena_follows_learner_chapter_unlocks(db, client, student, bank, explicit_chapter):
    from app.content_relations import set_question_chapters

    room, question = bank
    for chapter_id in (181, 182):
        db.add(ChapterRelease(classroom_id=room.id, chapter_id=chapter_id, status="published"))
    create_activity(db, room, "arena-second-boss", kind="assessment").chapter_id = 180
    second_question = question("arena-second-chapter", kind="fill")
    set_question_chapters(db, second_question.id, [180])
    db.commit()
    base = {"classroom_id": room.id}
    headers = student["headers"]
    url = "/api/training-arena/sessions"

    def options():
        response = client.get("/api/training-arena/options", params=base, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    first = options()
    assert [c["id"] for c in first["chapters"]] == [179]
    assert {p["chapter_id"] for p in first["knowledge_points"]} == {179}
    denied = client.post(url, headers=headers, json={**base, "chapter_ids": [179, 180]})
    assert denied.status_code == 403 and denied.json()["detail"] == "筛选包含未解锁章节"
    state = ChapterProgressState(user_id=student["id"], classroom_id=room.id, chapter_id=179, chapter_cleared_at=now())
    db.add(state)
    db.commit()
    unlocked = options()
    assert [c["id"] for c in unlocked["chapters"]] == [179, 180]
    assert {p["chapter_id"] for p in unlocked["knowledge_points"]} == {179, 180}

    filters = {"chapter_ids": [180]} if explicit_chapter else {}
    started = client.post(url, headers=headers, json={**base, **filters, "kinds": ["fill"], "batch_size": 50})
    assert started.status_code == 200, started.text
    row = started.json()["session"]
    item = next(i for i in row["items"] if i["question_id"] == second_question.id)
    assert options()["active_session"]["id"] == row["id"]
    db.delete(state)
    db.commit()
    stale = options()
    assert stale["active_session"] is None and stale["active_questions"] == []
    target = {**base, "round_item_id": item["id"]}
    assert client.post(f"{url}/{row['id']}/next", headers=headers, json=base).status_code == (403 if explicit_chapter else 409)
    answer = {**target, "answer": "A", "idempotency_key": "stale-chapter"}
    assert client.post(f"{url}/{row['id']}/submit", headers=headers, json=answer).status_code == 403
    assert client.post("/api/assistant/sessions", headers=headers, json={**target, "round_id": row["id"]}).status_code == 403


def test_arena_excludes_bound_questions_even_unpublished(db, client, student, teacher, bank, monkeypatch):
    room, question = bank
    usable = question("arena-usable")
    point = KnowledgePoint(chapter_id=179, course_instance_id=room.course_id, title="训练")
    db.add(point)
    db.flush()
    bound = question("arena-bound", usage="shared")
    exam = create_activity(db, room, "unpublished-boss", kind="assessment", published=False)
    db.add(ActivityQuestion(activity_id=exam.id, question_id=bound.id, order_index=0))
    future_source = Material(course_instance_id=room.course_id, title="后续章训练参考", kind="pdf",
                             content={"pages": [{"id": 9901, "page_no": 1, "text": "训练场依据"}]})
    db.add(future_source)
    db.flush()
    db.add(MaterialChapter(material_id=future_source.id, chapter_id=180))
    usable.source = {**usable.source, "material_id": future_source.id}
    for q in (usable, bound, question("arena-exam", usage="assessment")):
        db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=point.id))
    db.commit()
    from app.practice_rules import candidate_pool
    rules = {"goals": [{"knowledge_point_id": point.id, "total": 1}]}
    assert set(candidate_pool(db, exam, rules=rules)[point.id]) == {usable.id}
    url = "/api/training-arena/sessions"
    h = student["headers"]
    filters = {"classroom_id": room.id, "difficulty": "中", "knowledge_point_ids": [point.id]}
    material_url = f"/api/materials/{future_source.id}"
    assert client.get(material_url, params={"classroom_id": room.id}, headers=h).status_code == 403
    assert client.post(url, headers=h, json=filters).json()["questions"] == []
    db.add(MaterialChapter(material_id=future_source.id, chapter_id=179))
    future_source.status = "processing"
    db.commit()
    assert client.post(url, headers=h, json=filters).json()["questions"] == []
    future_source.status = "ready"
    db.commit()
    resp = client.post(url, headers=h, json=filters)
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert [q["id"] for q in data["questions"]] == [usable.id] and data["exhausted"]
    row = data["session"]
    assert not row["grants_stars"]
    body = {"classroom_id": room.id, "answer": "B", "round_item_id": row["items"][0]["id"], "idempotency_key": "arena-answer"}
    resp = client.post(f"{url}/{row['id']}/submit", headers=h, json=body)
    assert resp.status_code == 200, resp.text
    submission_id = resp.json()["id"]
    assert not resp.json()["grants_stars"] and resp.json()["feedback"]["correct_answer"] == "A"
    assert client.post(f"{url}/{row['id']}/submit", headers=h, json=body).status_code == 409
    repeated = client.post(f"{url}/{row['id']}/next", headers=h, json={"classroom_id": room.id}).json()
    assert repeated["questions"][0]["id"] == usable.id and len(repeated["session"]["items"]) == 2
    assert not db.scalar(select(TaskStarBest)) and not db.scalar(select(ChapterProgressState))
    assert db.get(QuestionExposure, (student["id"], room.course_id, usable.id))
    options = "/api/training-arena/options"
    base = {"classroom_id": room.id}
    resumed = client.get(options, params=base, headers=h).json()
    assert resumed["kinds"] == ["single_choice", "multiple_choice", "boolean", "fill", "code_order", "code_compare", "code_input"]
    assert client.post(url, headers=h, json={**base, "kinds": ["interactive"]}).status_code == 422
    assert resumed["active_session"]["id"] == row["id"]
    assert resumed["active_session"]["filters"] == {
        "chapter_ids": [], "knowledge_point_ids": [point.id], "difficulty": "中", "kinds": [],
    }
    assert [q["id"] for q in resumed["active_questions"]] == [usable.id, usable.id]
    assert all("explanation" not in str(q) and "correct_answer" not in str(q) for q in resumed["active_questions"])

    target = {**base, "round_id": row["id"], "round_item_id": repeated["session"]["items"][1]["id"]}
    api = "/api/assistant/sessions"
    assert client.post(api, headers=teacher["headers"], json=target).status_code in {403, 404}
    new = client.post(api, headers=h, json=target)
    assert new.status_code == 201, new.text
    sid = new.json()["id"]
    from app import assistant
    from sqlalchemy.orm import sessionmaker
    from langchain_core.messages import AIMessageChunk
    monkeypatch.setenv("REBORN_AI_API_KEY", "unit-test")
    monkeypatch.setenv("REBORN_AI_MODEL", "unit-test")
    monkeypatch.setattr(assistant, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    captured = []
    class Tutor:
        async def astream(self, *args, **kwargs):
            yield AIMessageChunk(content="提示", id="turn"), {"langgraph_node": "model"}
    def create_tutor(context, references, stats):
        captured.append(context)
        return Tutor()
    monkeypatch.setattr(assistant.AgentFactory, "create", create_tutor)
    for _ in range(2):
        turn = client.post(f"{api}/{sid}/messages", headers=h, json={"message": "提示"})
        assert turn.status_code == 200 and "event: done" in turn.text
    assert client.get(material_url, params=base, headers=h).status_code == 200
    assert all(any(p["material_id"] == future_source.id for p in ctx["pages"]) for ctx in captured)
    assert all(ctx["submission"] is None and ctx["current_question"]["id"] == usable.id for ctx in captured)
    assert captured and all(ctx["role"]["key"] == "professor" for ctx in captured)
    original_source = usable.source
    usable.source = {k: v for k, v in original_source.items() if k != "material_id"}
    db.commit()
    assert client.get(options, headers=h, params=base).json()["active_session"] is None
    assert client.post(f"{url}/{row['id']}/next", headers=h, json=base).status_code == 409
    historical = client.get(f"/api/submissions/{submission_id}", params=base, headers=h).json()
    assert not {"correct_answer", "explanation", "source_material_id", "source_page_no"} & historical["feedback"].keys()
    usable.source = original_source
    db.add(ActivityQuestion(activity_id=exam.id, question_id=usable.id, order_index=1))
    db.commit()
    hidden = client.get(options, headers=h, params=base).json()
    assert hidden["active_session"] is None and not hidden["active_questions"]
    assert client.get(f"{api}/{sid}", headers=h).status_code == 403
    historical = client.get(f"/api/submissions/{submission_id}", params=base, headers=h).json()
    assert historical["status"] == "wrong_answer"
    assert "correct_answer" not in historical["feedback"] and "explanation" not in historical["feedback"]


def test_arena_clear_and_legacy_rounds(db, client, student, teacher, bank):
    room, question = bank
    q = question("arena-clear")
    base = {"classroom_id": room.id}
    headers = student["headers"]
    url = "/api/training-arena/sessions"
    options = "/api/training-arena/options"
    response = client.post(url, headers=headers, json={**base, "difficulty": "中", "kinds": ["single_choice"]})
    assert response.status_code == 200
    row = db.get(PracticeRound, response.json()["session"]["id"])
    assert q.id in [item["id"] for item in response.json()["questions"]]
    issued = next(i for i in response.json()["session"]["items"] if i["question_id"] == q.id)
    answer = {**base, "round_item_id": issued["id"], "answer": "A", "idempotency_key": "legacy-arena-answer"}
    row.filters = {**row.filters, "kinds": ["single_choice", "interactive"]}
    db.commit()
    assert client.get(options, params=base, headers=headers).json()["active_session"] is None
    assert client.post(f"{url}/{row.id}/next", headers=headers, json=base).status_code == 409
    assert client.post(f"{url}/{row.id}/submit", headers=headers, json=answer).status_code == 409
    row.filters = {}
    q.kind = "interactive"
    db.commit()
    assert client.get(options, params=base, headers=headers).json()["active_session"] is None
    endpoint = f"{url}/{row.id}/clear"
    assert client.post(f"{url}/{row.id}/next", headers=headers, json=base).status_code == 409
    assert client.post(f"{url}/{row.id}/submit", headers=headers, json=answer).status_code == 403
    assert client.post(endpoint, headers=teacher["headers"], json=base).status_code == 403
    assert client.post(f"{url}/missing/clear", headers=headers, json=base).status_code == 404
    from app.models import Membership
    from conftest import make_student_account
    other = make_student_account(db, "10020408", "同班同学")
    db.add(Membership(user_id=other["id"], classroom_id=room.id))
    sibling = Classroom(name="另一个训练班", course=room.course, join_code="arena-sibling")
    db.add(sibling)
    db.flush()
    db.add(Membership(user_id=student["id"], classroom_id=sibling.id))
    db.commit()
    assert client.post(endpoint, headers=headers, json={"classroom_id": sibling.id}).status_code == 404
    assert client.post(endpoint, headers=other["headers"], json=base).status_code == 404
    for _ in range(2):
        cleared = client.post(endpoint, headers=headers, json=base)
        assert cleared.status_code == 200 and cleared.json() == {"cleared": True, "round_id": row.id}
    assert db.get(PracticeRound, row.id, populate_existing=True).status == "abandoned"
    assert client.get(options, params=base, headers=headers).json()["active_session"] is None
    assert client.post(f"{url}/{row.id}/next", headers=headers, json=base).status_code == 404
    row.status = "completed"
    db.commit()
    assert client.post(endpoint, headers=headers, json=base).status_code == 200
    assert db.get(PracticeRound, row.id, populate_existing=True).status == "completed"
    row.mode = "standard"
    db.commit()
    assert client.post(endpoint, headers=headers, json=base).status_code == 404
    assert db.get(PracticeRound, row.id, populate_existing=True).status == "completed"


def test_postgres_clear_racing_new_session_preserves_new_arena(pg_engine):  # noqa: F811
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sqlalchemy.orm import Session
    from app.models import Membership
    from app.training_arena import ClearArena, Filters, clear, create
    from course_fixtures import empty_course

    with Session(pg_engine) as db:
        teacher = User(name="教师", role="teacher", password_hash="test")
        learner = User(name="学生", role="student", password_hash="test")
        db.add_all([teacher, learner])
        db.flush()
        room = Classroom(name="训练班", course=empty_course(teacher.id), join_code="concurrent-arena")
        db.add(room)
        db.flush()
        cid, uid = room.id, learner.id
        db.add(Membership(user_id=uid, classroom_id=cid))
        old = create(Filters(classroom_id=cid), db, learner)["session"]["id"]
    barrier = Barrier(2)

    def run(start_new: bool):
        with Session(pg_engine) as db:
            student = db.get(User, uid)
            barrier.wait(timeout=10)
            if start_new:
                return create(Filters(classroom_id=cid), db, student)["session"]["id"]
            return clear(old, ClearArena(classroom_id=cid), db, student)["round_id"]

    with ThreadPoolExecutor(max_workers=2) as workers:
        cleared, created = workers.map(run, [False, True])
    assert cleared == old and created != old
    with Session(pg_engine) as db:
        assert db.get(PracticeRound, old).status == "abandoned"
        assert db.get(PracticeRound, created).status == "in_progress"


def test_inline_chapter_scope_no_gate(db, client, student, teacher, bank):
    room, question = bank
    q = question("inline-only")
    material = Material(
        kind="pdf", title="跨章课件", course_instance_id=room.course_id, content={"pages": [{"id": 1001, "page_no": 1, "title": "第1页"}]}
    )
    db.add(material)
    db.flush()
    for cid, rule in [(179, {"scope": "all"}), (180, {"minimum_seconds": 90})]:
        db.add(MaterialChapter(material_id=material.id, chapter_id=cid, task_role="required", rule=rule))
    db.add(MaterialParticipation(user_id=student["id"], classroom_id=room.id, chapter_id=179, material_id=material.id, evidence={"pages": [1001]}))
    db.add(MaterialParticipation(user_id=student["id"], classroom_id=room.id, chapter_id=180, material_id=material.id, evidence={"seconds": 30}))
    page = MaterialInsertedPage(
        course_instance_id=room.course_id, material_id=material.id, after_page_no=1, title="一题", config={"question_ids": [q.id]}
    )
    db.add(page)
    db.commit()
    catalogue = client.get(f"/api/teacher/courses/{room.course_id}/chapters/179/material-tasks", headers=teacher["headers"])
    assert next(item for item in catalogue.json()["items"] if item["material_id"] == material.id)["inline_question_count"] == 1
    url = f"/api/materials/{material.id}/inserted-pages"
    h = student["headers"]
    base = {"classroom_id": room.id}
    assert client.get(url, params=base, headers=h).status_code == 422
    beat = {"session_id": "inline-full", "sequence": 1, "page_id": 1001, "visible": True}
    progress_url = f"/api/chapters/179/materials/{material.id}/progress"
    before = client.post(progress_url, params=base, headers=h, json=beat).json()
    assert before["stars"] == 1
    assert before["next_star_hint"] == "完成剩余的随堂小测"
    assert [before[f"inline_exercise_{k}"] for k in ("total", "answered", "correct")] == [1, 0, 0]
    resp = client.post(
        f"{url}/{page.id}/submit", headers=h, json={**base, "chapter_id": 179, "question_id": q.id, "answer": "B", "idempotency_key": "inline-retry1"}
    )
    assert resp.status_code == 201, resp.text
    assert [resp.json()[f"inline_exercise_{k}"] for k in ("total", "answered", "correct")] == [1, 1, 0]
    assert resp.json()["reading_next_star_hint"] == "改正 1 道随堂小测错题可得 3 星"
    assert resp.json()["reading_stars"] == 2 and "correct_answer" not in resp.json()["attempt"]["feedback"]
    resp = client.get(url, params={**base, "chapter_id": 180}, headers=h)
    assert resp.status_code == 403
    assert client.post(progress_url.replace("/179/", "/180/"), params=base, headers=h, json=beat).status_code == 403
    state = db.merge(ChapterProgressState(user_id=student["id"], classroom_id=room.id, chapter_id=179))
    state.chapter_cleared_at = now()
    db.commit()
    resp = client.get(url, params={**base, "chapter_id": 180}, headers=h)
    assert resp.status_code == 200, resp.text
    other = resp.json()["items"][0]
    assert "required" not in other and "gate_blocked" not in other and other["questions"][0]["latest_attempt"] is None
    right = client.post(f"{url}/{page.id}/submit", headers=h, json={**base, "chapter_id": 180, "question_id": q.id,
                         "answer": "A", "idempotency_key": "inline-other-chapter"})
    assert right.status_code == 201
    assert right.json()["reading_stars"] == 0 and right.json()["inline_exercise_correct"] == 1
    # A learner who already earned a star at 30/90 seconds keeps it on the next heartbeat.
    db.add(TaskStarBest(user_id=student["id"], classroom_id=room.id, chapter_id=180,
                        task_key=f"reading:180:{material.id}", task_kind="reading", best_stars=1))
    db.commit()
    retained = client.post(progress_url.replace("/179/", "/180/"), params=base, headers=h, json=beat)
    assert retained.status_code == 200
    assert retained.json()["stars"] == 1 and retained.json()["seconds"] < 90
    report = f"/api/teacher/courses/{room.course_id}/analytics/mistakes"
    for params in ({"chapter_id": 179}, {}):
        data = client.get(report, headers=teacher["headers"], params={"source": "inline", **params}).json()
        assert data["summary"]["rates"]["unresolved_pairs"] == 1
        assert data["summary"]["rates"]["corrected_pairs"] == 0
    resp = client.post(
        f"{url}/{page.id}/submit", headers=h, json={**base, "chapter_id": 179, "question_id": q.id, "answer": "A", "idempotency_key": "inline-retry2"}
    )
    assert resp.json()["reading_stars"] == 3 and resp.json()["reading_next_star_hint"] is None
    assert [resp.json()[f"inline_exercise_{k}"] for k in ("total", "answered", "correct")] == [1, 1, 1]
    progress = client.post(progress_url, params=base, headers=h, json=beat)
    assert progress.status_code == 200
    assert progress.json()["stars"] == 3 and progress.json()["next_star_hint"] is None
    assert [progress.json()[f"inline_exercise_{k}"] for k in ("total", "answered", "correct")] == [1, 1, 1]


def test_coding_keeps_best_single_run_and_replays_receipt(db, client, student, bank):
    room, question = bank
    q = question("fixed-code", kind="python")
    q.samples = [{"input": "a", "output": "a"}, {"input": "b", "output": "b"}, {"input": "c", "output": "c"}]
    a = create_activity(db, room, "coding-rounds", practice_kind="programming")
    db.add(ActivityQuestion(activity_id=a.id, question_id=q.id, order_index=0))
    db.commit()

    def submit(key, passed):
        cases = [{**c, "stdout": c["output"] if i in passed else "", "stderr": ""} for i, c in enumerate(q.samples)]
        r = client.post(
            "/api/submissions",
            headers=student["headers"],
            json={
                "classroom_id": room.id,
                "activity_id": a.id,
                "question_id": q.id,
                "code": "print(input())",
                "browser_cases": cases,
                "idempotency_key": key,
            },
        )
        assert r.status_code == 201, r.text
        return r.json()

    first = submit("coding-first", {0, 1})
    assert first["best_stars"] == 2
    assert submit("coding-first", {0, 1}) == first
    second = submit("coding-second", {2})
    assert second["coding_progress"]["by_question"][q.id] == {"accepted": False, "passed_count": 2, "total_count": 3}
    assert second["best_stars"] == 2
    assert submit("coding-third", {0, 1, 2})["best_stars"] == 3


def test_teacher_threshold_role_and_reading_heartbeat(db, client, teacher, student, bank):
    room, _ = bank
    course = room.course_id
    h = teacher["headers"]
    doc = Material(course_instance_id=course, kind="presentation", title="课件", content={"pages": [{"id": 834, "page_no": 1}]})
    video = Material(course_instance_id=course, kind="video", title="参考", content={"duration_seconds": 120})
    db.add_all([doc, video])
    db.flush()
    prefix = "/api/teacher/chapters/179"

    def role(mat, role, rule):
        return client.put(f"{prefix}/material-tasks/{mat.id}", headers=h, json={"task_role": role, "rule": rule})

    assert role(doc, "required", {"scope": "all"}).status_code == 200
    assert role(video, "required", {}).status_code == 422
    assert role(video, "reference", {}).status_code == 200
    assert role(video, "reference", {"minimum_seconds": 2}).status_code == 422
    assert client.put(f"{prefix}/progression", headers=h, json={"boss_star_threshold": 100000}).status_code == 422
    assert client.put(f"{prefix}/progression", headers=h, json={"boss_star_threshold": 0}).json() == {"boss_star_threshold": 0}
    catalog = client.get(f"/api/teacher/courses/{course}", headers=h).json()
    assert next(c for c in catalog["chapters"] if c["id"] == 179)["boss_star_threshold"] == 0
    body = {"classroom_id": room.id, "chapter_id": 179, "material_id": doc.id, "session_id": "read", "page_id": 834, "visible": True, "sequence": 1}
    resp = client.post("/api/chapter-tasks/reading/heartbeat", headers=student["headers"], json=body)
    assert resp.status_code == 200, resp.text
    assert resp.json()["boss_unlocked"] and not resp.json()["completed"]
    assert resp.json()["next_star_hint"] == "继续阅读，完成课件的阅读要求"
    assert client.post("/api/chapter-tasks/reading/heartbeat", headers=student["headers"], json={**body, "position": 5}).status_code == 422
    assert client.post("/api/chapter-tasks/reading/heartbeat", headers=student["headers"], json={**body, "material_id": video.id}).status_code == 409
    state = client.get("/api/chapter-tasks", params={"classroom_id": room.id}, headers=student["headers"]).json()
    chapter = next(c for c in state["chapters"] if c["id"] == 179)
    assert chapter["boss_unlocked"] and not any(t.get("material_id") == video.id for t in chapter["tasks"])


def test_revision_changes_only_for_grading_content(db, teacher, bank):
    from app.course_content.question_contracts import QuestionUpdate
    from app.course_content.questions import update_question

    room, question = bank
    q = question("revisioned")
    db.commit()
    teacher_row = db.get(User, teacher["id"])
    update_question(q.id, QuestionUpdate(title="新标题"), db, teacher_row, room.course_id)
    assert q.content_revision == 1
    update_question(q.id, QuestionUpdate(prompt="实质性新题干"), db, teacher_row, room.course_id)
    assert q.content_revision == 2
    update_question(q.id, QuestionUpdate(answer="B"), db, teacher_row, room.course_id)
    assert q.content_revision == 3


def test_reference_video_range_and_assistant_time(db, client, student, bank, monkeypatch, tmp_path):
    from app.materials.storage import get_storage

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    room, _ = bank
    media = Material(
        kind="video",
        title="演示视频",
        course_instance_id=room.course_id,
        storage_key="materials/video.mp4",
        content={"pages": [], "duration_seconds": 120, "filename": "video.mp4", "library_available": True},
    )
    db.add(media)
    db.flush()
    db.add(MaterialChapter(material_id=media.id, chapter_id=179, task_role="reference", rule={}))
    db.commit()
    raw = tmp_path / "video.mp4"
    raw.write_bytes(bytes(range(50)))
    get_storage().put(media.storage_key, raw)
    resp = client.get(f"/api/materials/{media.id}/file", params={"classroom_id": room.id}, headers={**student["headers"], "Range": "bytes=5-12"})
    assert resp.status_code == 206 and resp.content == raw.read_bytes()[5:13]
    session = SimpleNamespace(material_id=media.id, classroom_id=room.id)
    ctx = build_context(db, db.get(User, student["id"]), session, None, MessageInput(message="这一段讲什么", state={"video_time": 23.5}))
    assert ctx["video_time"] == 23.5 and ctx["snapshot"]["视频位置"] == "23.5 秒"


def test_practice_stars_unlock_boss_and_amendment_preserves_frontier(db, client, student, teacher, bank):
    from app.content_relations import set_activity_questions
    from app.models import AssessmentAttempt, Chapter, ChapterRelease, Submission

    room, question = bank
    for a in db.scalars(select(Activity).where(Activity.course_instance_id == room.course_id)):
        a.content = {**a.content, "published": False}
    third = db.scalar(select(Chapter).where(Chapter.course_instance_id == room.course_id, Chapter.order_index > 2)
                      .order_by(Chapter.order_index))
    if not third:
        third = Chapter(title="第三章", order_index=3, course_instance_id=room.course_id)
        db.add(third)
        db.flush()
    db.merge(ChapterRelease(classroom_id=room.id, chapter_id=third.id, status="published"))
    material = Material(kind="pdf", title="测试课件", course_instance_id=room.course_id,
                        content={"pages": [{"id": 1, "page_no": 1}]}, status="ready")
    db.add(material)
    db.flush()
    db.add(MaterialChapter(material_id=material.id, chapter_id=179, task_role="required", rule={}))
    practice = create_activity(db, room, "star-side-quest", required=False)
    pq = question("side-question")
    set_activity_questions(db, practice, [pq.id])
    boss = create_activity(db, room, "amended-boss", kind="assessment")
    qids = [question(f"amend-q{i}", usage="assessment").id for i in range(4)]
    set_activity_questions(db, boss, qids[:3])
    later = []
    for ch in (180, third.id):
        act = create_activity(db, room, f"later-{ch}", required=False)
        act.chapter_id = ch
        later.append(act)
        db.add(TaskStarBest(user_id=student["id"], classroom_id=room.id, chapter_id=ch, task_key=act.id,
                            task_kind="objective", best_stars=2))
    db.commit()
    sh, th = student["headers"], teacher["headers"]
    base = {"classroom_id": room.id}
    exam = f"/api/activities/{boss.id}/assessment"
    author = f"/api/teacher/courses/{room.course_id}"
    def world():
        response = client.get("/api/world", headers=sh, params=base)
        assert response.status_code == 200, response.text
        return response.json()

    assert client.get(exam, headers=sh, params=base).status_code == 403
    chapters = client.get("/api/chapter-tasks", params=base, headers=sh).json()["chapters"]
    assert next(c for c in chapters if c["id"] == 179)["next_star_recommendation"]["npc_key"] == "librarian"
    started = client.post(f"/api/activities/{practice.id}/rounds", headers=sh, json={**base, "mode": "standard"}).json()["round"]
    passed = client.post("/api/submissions", headers=sh, json={**base, "activity_id": practice.id, "round_id": started["id"],
        "round_item_id": started["items"][0]["id"], "question_id": pq.id, "answer": "A", "idempotency_key": "side-quest-solved"})
    assert passed.json()["best_stars"] == 3
    checklist = client.get(exam, headers=sh, params=base).json()["preparation_checklist"]
    assert checklist["earned_stars"] == 3 and checklist["threshold_stars"] == 2
    assert any(t["kind"] == "reading" and t["stars"] == 0 for t in checklist["weak_tasks"])
    def submit(ids, answer, key):
        return client.post(exam + "/submit", headers=sh, json={**base, "idempotency_key": key,
            "answers": [{"question_id": qid, "answer": answer} for qid in ids]})
    draft = client.put(exam, headers=sh, json={**base, "revision": 0, "answers": [{"question_id": qids[0], "answer": "B"}]})
    assert draft.status_code == 200
    modified = client.put(author + "/questions/" + qids[0], headers=th, json={"prompt": "首次修改题干"})
    summary = modified.json()["amendment_summary"]
    assert summary["draft_students"] == 1 and summary["affected_students"] == summary["reopened_students"] == 0
    first = submit(qids[:3], "B", "amend-first")
    assert first.json()["score"] == 0 and first.json()["status"] == "graded"
    assert submit(qids[:3], "A", "amend-retake").status_code == 409
    travel = {**base, "mode": "map_teleport", "target_chapter_id": third.id}
    assert client.post("/api/world/chapter-travel", headers=sh, json=travel).json()["current_chapter_id"] == third.id
    allowed = world()["unlocked_chapter_ids"]
    paper = db.get(AssessmentAttempt, first.json()["id"])
    before = dict(paper.submission_ids)
    def assign(ids):
        res = client.put(author + f"/activities/{boss.id}/questions", headers=th, json={"question_ids": ids})
        assert res.status_code == 200, res.text
        return res.json()["amendment_summary"]
    assert assign(qids[:2]) == dict(affected_students=0, recalculated_students=1, reopened_students=0, draft_students=0, removed_count=1, added_count=0, modified_count=0)
    assert client.get(exam, headers=sh, params=base).json()["status"] == "graded"
    reordered = assign([qids[1], qids[0]])
    assert all(value == 0 for value in reordered.values())
    added = assign([qids[0], qids[1], qids[3]])
    assert added["added_count"] == added["reopened_students"] == added["affected_students"] == 1
    # Removing the only pending addition settles a reopened paper without a new hand-in.
    recalculated = assign(qids[:2])
    assert recalculated["recalculated_students"] == 1 and recalculated["affected_students"] == 0
    assert assign([qids[0], qids[1], qids[3]])["reopened_students"] == 1
    stale = client.get(exam, headers=sh, params=base).json()["expected_question_revisions"]
    changed = client.put(author + "/questions/" + qids[1], headers=th, json={"prompt": "更新题干"})
    assert changed.json()["amendment_summary"]["modified_count"] == 1
    sheet = client.get(exam, headers=sh, params=base).json()
    assert sheet["expected_question_revisions"] == {**stale, qids[1]: stale[qids[1]] + 1}
    old = {**base, "expected_question_revisions": stale, "revision": sheet["revision"],
           "answers": [{"question_id": qids[1], "answer": "A"}, {"question_id": qids[3], "answer": "B"}]}
    for response in (client.put(exam, headers=sh, json=old),
                     client.post(exam + "/submit", headers=sh, json={**old, "idempotency_key": "stale-page"})):
        assert response.status_code == 409 and "题目已更新" in response.text
    assert sheet["locked_question_ids"] == [qids[0]] and sheet["editable_question_ids"] == [qids[1], qids[3]]
    assert sheet["amended_reasons"] == {qids[1]: "modified", qids[3]: "added"}
    assert submit([qids[0]], "A", "locked-rewrite").status_code == 409
    assert client.put(exam, headers=sh, json={**base, "revision": sheet["revision"],
        "answers": [{"question_id": qids[0], "answer": "A"}]}).status_code == 409
    assert client.put(exam, headers=sh, json={**base, "revision": sheet["revision"],
        "answers": [{"question_id": qids[3], "answer": "A"}]}).status_code == 200
    returned = world()
    assert returned["relocated"] and returned["relocated_reason"] == "assessment_amended" and returned["current_chapter_id"] == 179
    assert returned["unlocked_chapter_ids"] == allowed
    tasks = client.get("/api/chapter-tasks", headers=sh, params=base).json()
    assert tasks["pending_amendment"] == returned["pending_amendment"]
    assert returned["pending_amendment"]["pending_question_count"] == 2
    assert all(c["earned_stars"] == 2 for c in tasks["chapters"] if c["id"] in {180, third.id})
    current = client.get(exam, params=base, headers=sh).json()
    hand_in = {**base, "idempotency_key": "amend-again", "revision": current["revision"],
               "expected_question_revisions": current["expected_question_revisions"],
               "answers": [{"question_id": q, "answer": "A"} for q in (qids[1], qids[3])]}
    assert client.post(exam + "/submit", headers=sh, json={**hand_in, "revision": 0}).status_code == 409
    for _ in range(2):
        assert client.post(exam + "/submit", headers=sh, json=hand_in).json()["score"] == 66
    assert client.post(exam + "/submit", headers=sh, json={**hand_in, "expected_question_revisions": stale}).status_code == 409
    db.refresh(paper)
    assert paper.submission_ids[qids[0]] == before[qids[0]] and paper.submission_ids[qids[1]] != before[qids[1]]
    assert all(db.get(Submission, sid) for sid in before.values())
    assert world()["pending_amendment"] is None
    assert client.post("/api/world/chapter-travel", headers=sh, json=travel).json()["current_chapter_id"] == third.id


def test_boss_binding_preserves_other_chapters_published_pool(db, client, teacher, bank):
    from app.content_relations import activity_questions
    room, question = bank
    shared = question("cross-chapter-draw", usage="shared")
    point = KnowledgePoint(chapter_id=180, course_instance_id=room.course_id, title="第二章目标")
    db.add(point)
    db.flush()
    db.add_all([QuestionChapter(question_id=shared.id, chapter_id=180),
                QuestionKnowledgePoint(question_id=shared.id, knowledge_point_id=point.id)])
    practice = create_activity(db, room, "other-chapter-draw", practice_rules={
        "goals": [{"knowledge_point_id": point.id, "total": 1, "by_kind": {}}]})
    practice.chapter_id = 180
    boss = create_activity(db, room, "cross-chapter-boss", kind="assessment", published=False)
    db.commit()
    url = f"/api/teacher/courses/{room.course_id}/activities/{boss.id}/questions"
    response = client.put(url, headers=teacher["headers"], json={"question_ids": [shared.id]})
    assert response.status_code == 409 and practice.title in response.text
    assert not activity_questions(db, boss)
