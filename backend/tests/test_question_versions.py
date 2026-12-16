"""Definitions, evidence and versioned review across authoring and practice."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.content_relations import set_activity_questions, set_question_knowledge_points
from app.course_content.question_contracts import QuestionInput
from app.models import Question, QuestionSecret, QuestionVersion, Submission
from app.question_domain import decode_response, public_question, teacher_definition
from app.question_history import issued_grading_pair, load_versions, statement
from app.question_types import boolean_key, grade_answer
from fixture_rounds import open_standard, position


@pytest.mark.parametrize(("kind", "values"), [
    ("single_choice", {"options": ["a", "b"], "answer": {"value": "b"}}),
    ("multiple_choice", {"options": ["a", "b", "c"], "answer": ["b", "c"]}),
    ("boolean", {"answer": False}),
    ("fill", {"answer": ["print", "PRINT"]}),
    ("code_order", {"structure": {"blocks": [{"id": "b", "code": "print(x)"}, {"id": "a", "code": "x = 2"}]},
                    "answer": {"orders": [["a", "b"]]}}),
    ("code_compare", {"structure": {"programs": {"A": "def solve(x): return x", "B": "def solve(x): return 0"},
                                    "input": {"type": "integer"}},
                      "answer": {"program": "A", "example": {"input": 1, "A": 1, "B": 0}}}),
    *[("python", {"source": {"coding_type": subtype}, "starter_code": code,
                  "samples": [{"input": "3", "expected_output": "3"}], "hidden_cases": [{"input": "private-input", "output": "3"}],
                  "answer": {"reference_solution": code.replace("pass", "print(input())") if subtype == "fill_code" else "print(input())"}})
      for subtype, code in (("fill_code", "# === 填空区 开始 ===\npass\n# === 填空区 结束 ==="), ("debug", "print(i)"), ("design", ""))],
])
def test_public_definition_and_private_key(kind, values):
    data = {**values, "source": {**values.get("source", {}), "explanation": "private-explanation", "difficulty": "中",
                                 "material_id": 123, "page_no": 3}}
    q = QuestionInput(id="q", kind=kind, title="题名", prompt="题干", chapter_ids=[179], status="ready", **data)
    student = public_question(q)
    teacher = teacher_definition(q, q, [179], [20])
    assert student["definition"]["difficulty"] == "medium"
    assert not {"answer", "answer_key", "hidden_cases", "reference_solution", "explanation"} & set(student)
    assert "private-" not in str(student) and "reference_solution" not in str(student)
    assert teacher["definition"]["knowledge_point_ids"] == [20]
    assert teacher["definition"]["references"] == [{"material_id": 123, "page_nos": [3], "page_ids": []}]
    assert teacher["answer_key"]["explanation"] == "private-explanation"
    key = teacher["answer_key"]["answer"]
    body = student["definition"]["body"]
    if kind == "single_choice":
        assert key["choice_id"] == body["choices"][1]["id"]
        q.options.reverse()
        assert public_question(q)["definition"]["body"]["choices"][0]["id"] == key["choice_id"]
    elif kind == "multiple_choice":
        assert key["choice_ids"] == [c["id"] for c in body["choices"][1:]]
    elif kind == "boolean":
        assert key["value"] is False
    elif kind == "fill":
        assert key["blanks"] == [{"id": "b1", "accepted": values["answer"]}]
    elif kind == "python":
        assert body["coding_type"] == values["source"]["coding_type"]
        assert body["samples"] == [{"input": "3", "output": "3"}] and body["runner"] == "stdio"
    else:
        assert student["definition"]["usage"] == "practice" and key == values["answer"]
        assert body == values["structure"]


def _envelope(kind, response, revision=1):
    return {"schema_version": 1, "revision": revision, "kind": kind, "response": response}


def test_zero_empty_false_and_legacy_letters_are_distinct():
    q = SimpleNamespace(definition_revision=1, kind="boolean")
    assert decode_response(q, _envelope("boolean", {"value": False})) is False
    assert boolean_key("B") is False and boolean_key("a") is True and boolean_key(None) is None
    assert grade_answer(False, {"value": "b"}, "boolean") and not grade_answer("b", "b", "boolean")
    with pytest.raises(ValueError, match="判断题答案必须是布尔值"):
        QuestionInput(id="q", title="t", prompt="p", status="ready", chapter_ids=[1], kind="boolean", answer="B")
    for value in [None, "", 0, "false", "a", [], {}]:
        with pytest.raises(HTTPException):
            decode_response(q, _envelope("boolean", {"value": value}))
    q.kind = "fill"
    assert decode_response(q, _envelope("fill", {"blanks": {"b1": "False"}})) == "False"


@pytest.mark.parametrize("correct", [True, False])
def test_authoring_response_replay_and_historical_review(client, db, teacher, student, classroom, correct):
    url = f"/api/teacher/courses/{classroom['course_id']}/questions"
    created = client.post(url, headers=teacher["headers"], json={
        "id": "revision", "kind": "single_choice", "title": "旧题名", "prompt": "旧题干", "options": ["a", "b"],
        "chapter_ids": [179], "status": "ready", "answer": "b", "source": {"explanation": "old-review"},
    })
    assert created.status_code == 201, created.text
    payload = created.json()
    qid = payload["id"]
    assert payload["definition"]["origin"] == "manual"
    set_activity_questions(db, "ch1-practice", [qid])
    db.commit()
    cid, auth = classroom["id"], student["headers"]
    opened = open_standard(client, auth, cid)
    read = f"/api/activities/ch1-practice?classroom_id={cid}"
    issued = client.get(read, headers=auth).json()["questions"][0]
    assert "old-review" not in str(issued) and "answer_key" not in issued
    choices = issued["definition"]["body"]["choices"]
    selected = choices[int(correct)]["id"]
    body = dict(classroom_id=cid, activity_id="ch1-practice", question_id=qid, idempotency_key="new-edition-1", **position(opened, qid))

    def submit(key, revision=1):
        return client.post("/api/submissions", headers=auth, json={**body, "answer": _envelope("single_choice", {"choice_id": key}, revision)})

    assert submit(selected, 2).status_code == 409
    assert submit("unknown").status_code == 422
    receipt = submit(selected).json()
    assert receipt["status"] == ("accepted" if correct else "wrong_answer")
    assert receipt["grading"]["revision"] == 1 and receipt["grading"]["legacy"] is False
    assert submit(selected).json() == receipt
    assert submit(choices[int(not correct)]["id"]).status_code == 409
    edited = client.put(f"{url}/{qid}", headers=teacher["headers"], json={
        "title": "新题名", "prompt": "新题干", "answer": "a", "source": {"explanation": "new-review"},
    })
    assert edited.status_code == 200, edited.text
    assert edited.json()["definition"]["revision"] == 2
    assert db.scalar(select(func.count()).select_from(Submission).where(Submission.question_id == qid)) == 1
    from app.course_content.progress import record_payload
    historical = record_payload(cid, student["id"], db)
    assert historical["submissions"][-1]["question_title"] == "旧题名"
    assert historical["submissions"][-1]["question_revision"] == 1
    assert submit(selected).json() == receipt
    stored = db.get(QuestionVersion, (qid, 1))
    assert stored.private_payload["answer"] == "b" and stored.private_payload["explanation"] == "old-review"
    assert "old-review" not in str(stored.public_payload)
    review = client.get(read, headers=auth).json()
    assert review["questions"][0]["title"] == "旧题名" and review["latest_round"]["items"][0]["submitted_answer"] == ("b" if correct else "a")
    data = client.get(f"/api/submissions/{receipt['id']}?classroom_id={cid}&include_question=true", headers=auth).json()
    assert data["question"] == issued and data["feedback"]["explanation"] == "old-review"
    assert "new-review" not in str(data)
    assert client.get(f"/api/submissions/{receipt['id']}?classroom_id={cid}&include_question=true", headers=teacher["headers"]).status_code == 404
    if not correct:
        from app.course_content.analytics_details import mistake_details
        mistakes = mistake_details(db, classroom["course_id"], cid, "practice", None, None, "旧题干", 1, 10)
        item = next(row for row in mistakes["questions"]["items"] if row["question_id"] == qid)
        assert item["question_revision"] == 1 and item["title"] == "旧题名" and item["answer"] == "b"


def test_snapshots_follow_commits_including_private_and_metadata_changes(db):
    q = Question(id="editions", kind="boolean", title="title", prompt="prompt", source_type="ai_generated", status="ready")
    db.add(q)
    db.flush()
    secret = QuestionSecret(question_id=q.id, answer=False)
    db.add(secret)
    db.commit()
    assert q.origin == "ai_generated" and q.definition_revision == 1
    q.source = {"difficulty": "易"}
    secret.answer = True
    db.flush()
    q.title = "edited"
    db.commit()
    assert q.definition_revision == 2 and q.content_revision == 1
    assert issued_grading_pair(db, q, 1)[1].answer is False
    assert issued_grading_pair(db, q, None)[1].answer is False
    assert statement(load_versions(db, [(q.id, None)])[(q.id, None)]).title == "title"
    q.status = "disabled"
    db.commit()
    assert q.definition_revision == 2
    q.prompt = "rolled back"
    db.flush()
    db.rollback()
    set_question_knowledge_points(db, q.id, [])
    db.commit()
    assert q.definition_revision == 2
    version = db.get(QuestionVersion, (q.id, 1))
    version.public_payload = {}
    with pytest.raises(ValueError, match="不能覆盖"):
        db.commit()
    db.rollback()


def test_migration_freezes_private_answer_without_inventing_old_revision(tmp_path, monkeypatch):
    from alembic import command
    import sqlalchemy as sa
    from sqlalchemy.orm import Session
    from app import config
    from test_migrate_comparisons import _alembic, _seed

    url = "sqlite:///" + str(tmp_path / "versions.db")
    monkeypatch.setattr(config, "DATABASE_URL", url)
    engine = sa.create_engine(url)
    _seed(engine)
    command.upgrade(_alembic(), "head")
    with Session(engine) as session:
        old = session.get(Submission, "attempt")
        assert old.question_revision is None and old.practice_receipt == {"stars": 3}
        version = session.get(QuestionVersion, ("legacy", 1))
        assert version.public_payload["origin"] == "imported" and "answer" not in version.public_payload
        assert version.private_payload["answer"]["example"]["A"] is False
        question = session.get(Question, "legacy")
        question.prompt = "edited later"
        session.commit()
        assert question.definition_revision == 2 and version.public_payload["prompt"] == "判断非负数"
        assert session.get(Submission, "attempt").status == "accepted"
    engine.dispose()
