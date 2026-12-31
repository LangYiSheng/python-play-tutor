"""Real teacher inventory, safe lesson insertion and non-mutating teacher trials."""

from sqlalchemy import event, func, select

from app.material_blocks.models import MaterialExerciseAttempt
from app.models import KnowledgePoint, Material, MaterialChapter, Question, QuestionKnowledgePoint, now
from app.narration.models import PageContent
from test_curriculum import another_teacher
from test_material_inserted_pages import Example, ex as ex  # Re-export the isolated HTTP fixture to pytest.


def test_knowledge_index_resolves_mixed_links_once_without_private_or_ambiguous_pages(ex: Example):
    other = another_teacher(ex.db)
    point = ex.db.get(KnowledgePoint, ex.point)
    point.stable_id = "point-page-refs"
    point.content = {"page_refs": [78101, 78102, 78103, 99000, "1234", None],
                     "course_studio": {"sources": [{"material_stable_id": "inline-source", "pages": [1, 2]},
                                                   {"material_stable_id": "private", "pages": [1]}]}}
    for label, owner, ref in (("private", other["id"], 99000), ("ambiguous", None, 78103)):
        material = Material(course_instance_id=ex.course, title=label, stable_id=label, owner_id=owner,
                            content={"pages": [{"id": ref, "page_no": 1, "text": "test"}]})
        ex.db.add(material)
        ex.db.flush()
        ex.db.add(MaterialChapter(chapter_id=179, material_id=material.id))
    for i in range(30):
        ex.db.add(KnowledgePoint(course_instance_id=ex.course, chapter_id=179, title=f"ref-{i}",
                                 stable_id=f"ref-{i}", content={"page_refs": [78101]}))
    ex.db.add_all([PageContent(material_id=ex.material, page_no=no, text="digest") for no in (1, 5)])
    ex.db.commit()
    statements = []

    def record(_conn, _cursor, statement, *_):
        statements.append(statement.lower())

    engine = ex.db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        result = ex.client.get(f"/api/teacher/courses/{ex.course}/course-studio/knowledge", headers=ex.staff)
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert result.status_code == 200, result.text
    chapter = next(c for c in result.json()["chapters"] if c["id"] == 179)
    assert "private" not in result.text
    # The leftover digest for page 5 cannot add a fourth page to the current three-page deck.
    assert next(m for m in chapter["materials"] if m["id"] == ex.material)["pages"] == 3
    sources = {p["stable_id"]: p["sources"] for p in chapter["points"]}
    assert sources[point.stable_id] == [{"material_id": ex.material, "material_title": "循环课件", "pages": [1, 2]}]
    assert all(sources[f"ref-{i}"] == [{"material_id": ex.material, "material_title": "循环课件", "pages": [1]}]
               for i in range(30))
    assert sum("json_each" in sql for sql in statements) == 1
    assert all("from page_contents" not in sql for sql in statements)
    assert all("from page_narrations" not in sql for sql in statements)
    recs = ex.client.post(ex.teacher_path + "/recommend", headers=ex.staff).json()["recommendations"]
    assert sum(row["pages"] == [1] and row["after_page_no"] == 1 for row in recs) == 30


def test_distribution_matches_visible_bank_and_paginates_each_question_once(ex: Example, admin_account):
    base = f"/api/teacher/courses/{ex.course}"
    other = another_teacher(ex.db)
    extra = [
        KnowledgePoint(course_instance_id=ex.course, chapter_id=179, owner_id=owner, title=label, stable_id=label)
        for label, owner in [("another", None), ("private", other["id"]), ("removed", None)]
    ]
    ex.db.add_all(extra)
    ex.db.flush()
    for point in extra:
        ex.db.add(QuestionKnowledgePoint(knowledge_point_id=point.id, question_id="inline-s"))
    extra[-1].deleted_at = now()
    ex.db.get(Question, "inline-m").owner_id = other["id"]
    ex.db.get(Question, "inline-code").source = {"coding_type": "debug"}
    ex.db.commit()

    for headers in [other["headers"], ex.learner]:
        assert ex.client.get(base + "/question-distribution", headers=headers).status_code == 403
    inventory = ex.client.get(base + "/question-distribution", headers=ex.staff)
    assert inventory.is_success and "PRIVATE" not in inventory.text
    totals = inventory.json()
    admin_totals = ex.client.get(base + "/question-distribution", headers=admin_account["headers"]).json()
    assert {t["id"] for t in admin_totals["points"]} & {p.id for p in extra} == {extra[0].id, extra[1].id}
    assert {t["id"] for t in totals["points"]} & {p.id for p in extra} == {extra[0].id}
    point_counts = {t["kind"]: t["count"] for t in totals["points"] if t["id"] == ex.point}
    # Draft included, retired, private and unlinked excluded.
    assert point_counts == {"single_choice": 1, "boolean": 3, "fill": 1, "python": 1}
    assert {"id": ex.point, "kind": "python", "coding_type": "debug", "count": 1} in totals["points"]

    def page(**params):
        response = ex.client.get(base + "/questions", headers=ex.staff,
                                 params={"bank": True, "grouped": True, "size": 100, **params})
        assert response.status_code == 200 and "PRIVATE" not in response.text
        return response.json()

    assert sum(t["count"] for t in totals["all"]) == page()["total"]
    assert sum(t["count"] for t in totals["chapters"] if t["id"] == 179) == page(chapter_id=179)["total"]
    assert page(knowledge_point_id=ex.point, coding_type="debug")["total"] == 1
    assert page(search="随堂", reviewable=True)["items"][0]["knowledge_point_ids"] == [ex.point]
    questions = page(search="随堂")["items"]
    by_id = {q["id"]: q for q in questions}
    assert set(by_id) == {"inline-" + k for k in ("s", "f", "b", "code", "other", "nosecret", "draft")}
    assert by_id["inline-s"]["knowledge_point_ids"] == [ex.point, extra[0].id]
    assert questions[-1]["id"] == "inline-other"  # No knowledge point linked.
    assert questions == [q for i in range(1, 5) for q in page(search="随堂", size=2, page=i)["items"]]


def test_lesson_trial_uses_real_grading_without_attempts_or_hidden_answers(ex: Example):
    url = ex.teacher_path + "/try-question"

    def trial(key, answer, headers=None):
        return ex.client.post(url, headers=headers or ex.staff, json={"question_id": "inline-" + key, "answer": answer})

    for kind, right, wrong in (("s", "一", "二"), ("m", ["二", "一"], ["一"]), ("b", False, True),
                               ("f", "private-fill", "wrong")):
        assert trial(kind, right).json() == {"correct": True}
        assert trial(kind, wrong).json() == {"correct": False}
    assert trial("m", []).status_code == 422
    for kind in ("draft", "gone", "code", "nosecret"):
        assert trial(kind, "一").status_code == 404
    assert trial("s", "一", ex.learner).status_code == 403
    assert trial("s", "一", another_teacher(ex.db)["headers"]).status_code == 403
    assert ex.db.scalar(select(func.count()).select_from(MaterialExerciseAttempt)) == 0


def test_guarded_lesson_insertion_checks_every_target_and_rolls_back_the_batch(ex: Example):
    url = ex.teacher_path
    saved = ex.create("inline-b")
    original = {
        "after_page_no": 2,
        "review_page_no": saved["review_page_no"],
        "title": saved["title"],
        "knowledge_point_id": ex.point,
        "question_ids": ["inline-b"],
    }
    append = {**original, "inserted_page_id": saved["id"], "question_ids": ["inline-b", "inline-m"],
              "expected_page": original}
    new = {"after_page_no": 3, "title": "出口题", "expected_page": "empty", "question_ids": ["inline-s"]}

    def submit(*items):
        return ex.client.post(url + "/apply-recommendations", headers=ex.staff, json={"items": items})

    def pages():
        return ex.client.get(url, headers=ex.staff).json()["items"]

    for stale in ({"after_page_no": 3}, {"review_page_no": 2}, {"title": "旧标题"},
                  {"knowledge_point_id": None}, {"question_ids": ["inline-f"]}):
        assert submit(new, {**append, "expected_page": {**original, **stale}}).status_code == 409
        assert pages() == [saved]
    assert submit({**new, "after_page_no": 2}).status_code == 409
    assert submit({**new, "question_ids": ["inline-b"]}).status_code == 409
    assert submit(append, {**new, "question_ids": ["inline-m"]}).status_code == 409
    assert pages() == [saved]

    result = submit(append, new)
    assert result.status_code == 201, result.text
    assert [p["config"]["question_ids"] for p in pages()] == [["inline-b", "inline-m"], ["inline-s"]]
    assert submit(append).status_code == submit(new).status_code == 409
