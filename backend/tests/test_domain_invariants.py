"""Pure domain invariant and security-boundary tests for core backend logic."""
from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta, timezone
from fractions import Fraction
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from sqlalchemy.orm import Session

from app.assessment_amendments import amend_sheets, amendment_summary
from app.assessment_grades import (
    assessment_answered,
    evaluate_assessment_summary,
    grade_status,
    practice_completed,
    status_signature,
)
from app.auth import as_utc, hash_password, verify_password
from app.chapter_tasks.override import demo_pass_enabled, dev_override_chapter_id, set_demo_pass, set_stage_override
from app.chapter_tasks.rules import reading_next_star_hint, reading_ratio, reading_task, validate_rule
from app.chapter_tasks.stars import coding_score, g, reading_stars
from app.go_judge import GoJudgeAdapter
from app.judge import JudgeNotDispatched, JudgeSubmissionUnknown, JudgeUnavailable
from app.models import Activity, AssessmentAttempt, Chapter, Classroom, CourseInstance, Question, User, WorldFlag
from app.question_types import QUESTION_TYPES, grade_answer, normalize_fill_answer, question_type
from app.submission_grading import format_objective_answer, question_explanation


# ---------------------------------------------------------------------------
# question_types: normalize_fill_answer idempotency + full validation matrix
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("  print( 'hello' )  ", 'print("hello")'),
        ("print（‘hello’）", 'print("hello")'),
        ("`x = a + b`", "x=a+b"),
        ("x　＝　a　＋　b", "x=a+b"),
        ("range( 1 ,  10 )", "range(1,10)"),
        ("a\u200b+\ufeffb", "a+b"),
        ("'a\\'b'", '"a\\\'b"'),
        ('  "a   b" + \'c  d\'  ', '"a   b"+"c  d"'),
        ("【1, 2】", "[1,2]"),
        ("'unterminated  string", "'unterminated string"),
        ("TRUE", "true"),
    ],
)
def test_normalize_fill_answer_equivalence_and_idempotency(raw: str, expected: str) -> None:
    normalized = normalize_fill_answer(raw)
    assert normalized == expected
    assert normalize_fill_answer(normalized) == normalized


def test_question_type_definition_validation_matrix() -> None:
    def q(**kw: Any) -> SimpleNamespace:
        defaults: dict[str, Any] = {
            "status": "ready",
            "options": [],
            "answer": None,
            "samples": [],
            "hidden_cases": [],
            "interactive": None,
        }
        defaults.update(kw)
        return SimpleNamespace(**defaults)

    # single_choice
    question_type("single_choice").validate_definition(q(options=["A", "B"], answer="A"))
    question_type("single_choice").validate_definition(q(status="draft", options=[], answer=None))
    with pytest.raises(ValueError, match="单选答案必须属于选项"):
        question_type("single_choice").validate_definition(q(options=["A", "B"], answer="C"))

    # multiple_choice
    question_type("multiple_choice").validate_definition(q(options=["A", "B", "C"], answer=["A", "C"]))
    with pytest.raises(ValueError, match="至少两个"):
        question_type("multiple_choice").validate_definition(q(options=["A", "B"], answer=["A"]))
    with pytest.raises(ValueError, match="至少两个非空且不重复"):
        question_type("multiple_choice").validate_definition(q(options=["A", "A"], answer=["A", "A"]))

    # boolean (strict bool vs int)
    question_type("boolean").validate_definition(q(answer=True))
    with pytest.raises(ValueError, match="布尔值"):
        question_type("boolean").validate_definition(q(answer=1))

    # fill (scalar and synonym list)
    question_type("fill").validate_definition(q(answer="len(x)"))
    question_type("fill").validate_definition(q(answer=["len(x)", "len( x )"]))
    with pytest.raises(ValueError, match="非空白字符串"):
        question_type("fill").validate_definition(q(answer=["ok", "   "]))

    # python (case cap <= 20, ready requires hidden cases)
    question_type("python").validate_definition(q(samples=[{"input": ""}], hidden_cases=[{"input": ""}]))
    with pytest.raises(ValueError, match="不能超过20个"):
        question_type("python").validate_definition(q(samples=[{}] * 11, hidden_cases=[{}] * 10))
    with pytest.raises(ValueError, match="私有用例"):
        question_type("python").validate_definition(q(samples=[{}], hidden_cases=[]))

    # interactive
    valid_inter = SimpleNamespace(html="<div></div>", js="function check(){}")
    question_type("interactive").validate_definition(q(interactive=valid_inter, answer={"n": 1}))
    with pytest.raises(ValueError, match="交互练习题"):
        question_type("interactive").validate_definition(q(interactive=SimpleNamespace(html="", js="x"), answer=1))

    # unknown kind rejected
    with pytest.raises(ValueError, match="不支持的题型"):
        question_type("essay")


def test_grade_answer_strict_types_and_execution_guard() -> None:
    assert grade_answer(True, {"value": True}, "boolean") is True
    assert grade_answer(1, {"value": True}, "boolean") is False
    assert grade_answer("A", {"value": "A"}, "single_choice") is True
    assert grade_answer(["B", "A"], {"value": ["A", "B"]}, "multiple_choice") is True
    assert grade_answer(["A", "A"], {"value": ["A", "B"]}, "multiple_choice") is False
    assert grade_answer("print（'hi'）", {"value": ['print("hi")']}, "fill") is True
    for non_objective in ("python", "interactive"):
        assert QUESTION_TYPES[non_objective].grade is None
        with pytest.raises(ValueError, match="代码评测服务"):
            grade_answer("x", "x", non_objective)


# ---------------------------------------------------------------------------
# chapter_tasks/stars & rules: exact mathematical invariants
# ---------------------------------------------------------------------------

def test_star_ratio_function_g_invariants() -> None:
    for bad_num, bad_den in ((-1, 3), (4, 3), (0, 0), (1, -2)):
        with pytest.raises(ValueError, match="invalid star ratio"):
            g(bad_num, bad_den)

    for den in range(1, 31):
        prev = 0
        for num in range(den + 1):
            stars = g(num, den)
            assert 0 <= stars <= 3
            assert stars >= prev, f"non-monotone at {num}/{den}"
            prev = stars
            if num == den:
                assert stars == 3
            elif 3 * num >= 2 * den:
                assert stars == 2
            elif 3 * num >= den:
                assert stars == 1
            else:
                assert stars == 0


def test_coding_score_single_vs_multi_question_rule() -> None:
    # Empty question set -> 0 stars
    assert coding_score({})[0] == 0
    # Single question with >= 1/3 passed samples CAN get 1 star without full AC
    assert coding_score({"q1": (1, 3)})[0] == 1
    assert coding_score({"q1": (2, 3)})[0] == 2
    assert coding_score({"q1": (3, 3)})[0] == 3
    # Multiple questions: mean >= 1/3 with ZERO full AC must clamp 1 star down to 0
    stars, detail = coding_score({"q1": (1, 2), "q2": (1, 2)})
    assert stars == 0
    assert detail["accepted_count"] == 0
    assert detail["passed_ratio"] == pytest.approx(0.5)
    # Multiple questions: 1 full AC + 0 -> mean 1/2 -> 1 star allowed
    stars_ok, detail_ok = coding_score({"q1": (2, 2), "q2": (0, 2)})
    assert stars_ok == 1
    assert detail_ok["accepted_count"] == 1


def test_reading_stars_and_rule_validation_invariants() -> None:
    # No quiz: purely driven by reading ratio
    assert reading_stars(Fraction(0), 0, 0, 0) == 0
    assert reading_stars(Fraction(1, 3), 0, 0, 0) == 1
    assert reading_stars(Fraction(2, 3), 0, 0, 0) == 2
    assert reading_stars(Fraction(1), 0, 0, 0) == 3

    # With quiz: must finish reading (ratio == 1) before earning any star
    assert reading_stars(Fraction(9, 10), 2, 2, 2) == 0
    assert reading_stars(Fraction(1), 2, 1, 1) == 1
    assert reading_stars(Fraction(1), 2, 2, 1) == 2
    assert reading_stars(Fraction(1), 2, 2, 2) == 3

    pdf = SimpleNamespace(id=1, title="课件", kind="pdf", status="ready", content={"pages": [{"id": 10, "page_no": 1}, {"id": 11, "page_no": 2}]})
    video = SimpleNamespace(id=2, title="视频", kind="video", status="ready", content={})
    validate_rule({"scope": "all"}, pdf, "required")
    validate_rule({"scope": "range", "start_page": 1, "end_page": 2, "minimum_seconds": 30}, pdf, "optional")
    validate_rule({"scope": "count", "count": 2}, pdf, "required")
    validate_rule({}, video, "reference")

    # bool is a subclass of int in Python; validate_rule must reject bool strictly
    with pytest.raises(ValueError, match="正整数"):
        validate_rule({"scope": "count", "count": True}, pdf, "required")
    with pytest.raises(ValueError, match="正整数"):
        validate_rule({"minimum_seconds": False}, pdf, "required")
    with pytest.raises(ValueError, match="视频和文本只能作为参考资料"):
        validate_rule({}, video, "required")
    with pytest.raises(ValueError, match="阅读页范围无效"):
        validate_rule({"scope": "range", "start_page": 2, "end_page": 1}, pdf, "required")
    with pytest.raises(ValueError, match="超出实际页数"):
        validate_rule({"scope": "count", "count": 3}, pdf, "required")

    link = SimpleNamespace(chapter_id=1, task_role="required", rule={"scope": "all", "minimum_seconds": 60})
    task = reading_task(link, pdf, {"pages": [10, 11], "seconds": 30, "page_id": 11})
    assert reading_ratio(task) == Fraction(1, 2)
    assert reading_next_star_hint({**task, "inline_exercise_total": 0, "inline_exercise_answered": 0, "inline_exercise_correct": 0}, 1, "ready") == "继续阅读，完成课件的阅读要求"


# ---------------------------------------------------------------------------
# assessment_grades & submission_grading invariants
# ---------------------------------------------------------------------------

def test_assessment_summary_and_signature_invariants() -> None:
    draft = evaluate_assessment_summary(["q1", "q2"], {}, locked=False)
    assert draft["status"] == "draft" and draft["completed"] is False and draft["score"] is None
    assert status_signature(["q1", "q2"], {"q1": "accepted"}, locked=False) == ""

    # Order sensitivity in status_signature
    sig_ab = status_signature(["q1", "q2"], {"q1": "accepted", "q2": "wrong_answer"}, locked=True)
    sig_ba = status_signature(["q2", "q1"], {"q1": "accepted", "q2": "wrong_answer"}, locked=True)
    assert sig_ab != sig_ba and len(sig_ab) == 16

    # Floor division score and completion invariant: completed <=> score is not None
    graded = evaluate_assessment_summary(["q1", "q2", "q3"], {"q1": "accepted", "q2": "accepted", "q3": "wrong_answer"}, locked=True)
    assert graded["completed"] is True and graded["score"] == 66 and graded["passed"] is False

    perfect = evaluate_assessment_summary(["q1", "q2"], {"q1": "accepted", "q2": "AC"}, locked=True)
    assert perfect["completed"] is True and perfect["score"] == 100 and perfect["passed"] is True

    pending = evaluate_assessment_summary(["q1", "q2"], {"q1": "accepted", "q2": "prepared"}, locked=True)
    assert pending["status"] == "grading" and pending["completed"] is False and pending["score"] is None

    attention = evaluate_assessment_summary(["q1", "q2"], {"q1": "accepted", "q2": "submission_unknown"}, locked=True)
    assert attention["status"] == "attention" and attention["completed"] is False and attention["score"] is None
    assert grade_status(["accepted", "submission_unknown"], 2) == "attention"

    # assessment_answered treats untouched starter_code as unanswered
    py_q = SimpleNamespace(kind="python", starter_code="x = 1\n")
    assert assessment_answered(py_q, None, "  x = 1  ") is False
    assert assessment_answered(py_q, None, "x = 2") is True

    # practice_completed goal satisfaction
    rules = {"goals": [{"knowledge_point_id": 10, "total": 2, "by_kind": {"single_choice": 1}}]}
    items_ok = [
        {"knowledge_point_id": 10, "kind": "single_choice", "status": "accepted"},
        {"knowledge_point_id": 10, "kind": "fill", "status": "accepted"},
    ]
    items_missing_kind = [
        {"knowledge_point_id": 10, "kind": "fill", "status": "accepted"},
        {"knowledge_point_id": 10, "kind": "fill", "status": "accepted"},
    ]
    assert practice_completed(rules, items_ok, (), ()) is True
    assert practice_completed(rules, items_missing_kind, (), ()) is False


def test_submission_grading_public_answer_formatting_never_leaks_code_or_interactive() -> None:
    assert format_objective_answer(SimpleNamespace(kind="python"), SimpleNamespace(answer={"reference_solution": "secret"})) == ""
    assert format_objective_answer(SimpleNamespace(kind="interactive"), SimpleNamespace(answer={"secret": 42})) == ""
    assert format_objective_answer(SimpleNamespace(kind="boolean"), SimpleNamespace(answer={"value": True})) == "正确"
    assert format_objective_answer(SimpleNamespace(kind="boolean"), SimpleNamespace(answer={"value": False})) == "错误"
    assert format_objective_answer(SimpleNamespace(kind="multiple_choice"), SimpleNamespace(answer={"value": ["A", "B"]})) == "A；B"
    assert format_objective_answer(SimpleNamespace(kind="fill"), SimpleNamespace(answer={"value": ["len(x)", "len( x )"]})) == "len(x)"
    assert question_explanation(SimpleNamespace(source={"explanation": "  说明  "})) == "说明"
    assert question_explanation(SimpleNamespace(source=None)) == ""


# ---------------------------------------------------------------------------
# auth: verify_password robustness & as_utc normalization
# ---------------------------------------------------------------------------

def test_auth_password_and_utc_invariants() -> None:
    encoded = hash_password("valid-pass-123")
    assert verify_password("valid-pass-123", encoded) is True
    assert verify_password("wrong-pass-123", encoded) is False
    for malformed in ("", "no-colon", ":only-digest", "only-salt:", "zzzz:1234", "00:"):
        assert verify_password("anything", malformed) is False

    naive = datetime(2026, 5, 1, 12, 0, 0)  # noqa: DTZ001 -- testing naive-to-UTC coercion
    assert as_utc(naive) == datetime(2026, 5, 1, 12, 0, 0, tzinfo=UTC)
    cst = datetime(2026, 5, 1, 20, 0, 0, tzinfo=timezone(timedelta(hours=8)))
    assert as_utc(cst) == datetime(2026, 5, 1, 12, 0, 0, tzinfo=UTC)


# ---------------------------------------------------------------------------
# go_judge: dispatch vs unknown vs compile-error boundary invariants
# ---------------------------------------------------------------------------

def test_go_judge_dispatch_and_boundary_invariants(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("REBORN_GO_JUDGE_AUTH_TOKEN", "test-token")

    # Missing URL or invalid case bounds -> JudgeUnavailable
    with pytest.raises(JudgeUnavailable, match="未配置"):
        asyncio.run(GoJudgeAdapter(base_url="").execute("print(1)", [{"input": "", "expected_output": "1"}]))
    with pytest.raises(JudgeUnavailable, match="测试用例配置无效"):
        asyncio.run(GoJudgeAdapter(base_url="http://judge.local").execute("print(1)", []))
    with pytest.raises(JudgeUnavailable, match="测试用例配置无效"):
        asyncio.run(GoJudgeAdapter(base_url="http://judge.local").execute("print(1)", [{"input": "", "expected_output": ""}] * 21))
    with pytest.raises(JudgeUnavailable, match="测试用例配置无效"):
        asyncio.run(GoJudgeAdapter(base_url="http://judge.local").execute("print(1)", [{"input": "", "expected_output": ""}], public_count=2))

    # First-case ConnectError -> JudgeNotDispatched (safe to leave prepared)
    def fail_first(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    adapter_first = GoJudgeAdapter(base_url="http://judge.local", transport=httpx.MockTransport(fail_first))
    with pytest.raises(JudgeNotDispatched):
        asyncio.run(adapter_first.execute("print(1)", [{"input": "", "expected_output": "1"}]))

    # Second-case ConnectError -> JudgeSubmissionUnknown (never auto-retry!)
    calls = 0

    def fail_second(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(200, json=[{"status": "Accepted", "exitStatus": 0, "files": {"stdout": "1\n", "stderr": ""}}])
        raise httpx.ConnectError("connection reset", request=request)

    adapter_second = GoJudgeAdapter(base_url="http://judge.local", transport=httpx.MockTransport(fail_second))
    with pytest.raises(JudgeSubmissionUnknown):
        asyncio.run(
            adapter_second.execute(
                "print(input())",
                [{"input": "1", "expected_output": "1"}, {"input": "2", "expected_output": "2"}],
            )
        )

    # IndentationError on final traceback line -> compile_error; >16384 stdout triggers output_truncated
    def compile_err_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=[
                {
                    "status": "Nonzero Exit Status",
                    "exitStatus": 1,
                    "files": {
                        "stdout": "a" * 16385,
                        "stderr": '  File "/w/main.py", line 1\n    x = 1\n    ^\nIndentationError: unexpected indent\n',
                    },
                }
            ],
        )

    adapter_ce = GoJudgeAdapter(base_url="http://judge.local", transport=httpx.MockTransport(compile_err_handler))
    res = asyncio.run(adapter_ce.execute("  x = 1", [{"input": "", "expected_output": ""}], public_count=1))
    assert res.status == "compile_error"
    assert adapter_ce.diagnostics[0]["output_truncated"] is True
    assert len(adapter_ce.diagnostics[0]["stdout"]) == 16384

    # MemoryError on final traceback line -> memory_limit
    def mem_err_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=[{"status": "Nonzero Exit Status", "exitStatus": 1, "files": {"stdout": "", "stderr": "MemoryError\n"}}],
        )

    adapter_mem = GoJudgeAdapter(base_url="http://judge.local", transport=httpx.MockTransport(mem_err_handler))
    res_mem = asyncio.run(adapter_mem.execute("x = [0] * 10**9", [{"input": "", "expected_output": ""}]))
    assert res_mem.status == "memory_limit"
    assert adapter_mem.diagnostics[0]["output_truncated"] is False


# ---------------------------------------------------------------------------
# chapter_tasks/override: strict security boundary for dev overrides
# ---------------------------------------------------------------------------

def test_override_security_boundaries(db: Session, student: dict[str, Any], classroom: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    user = db.get(User, student["id"])
    assert user is not None
    cid = classroom["id"]

    # Even if a stage-override flag exists in DB, regular student with REBORN_DEV_TOOLS=0 gets None.
    set_stage_override(db, user.id, cid, 180)
    db.flush()
    monkeypatch.setenv("REBORN_ENV", "production")
    monkeypatch.setenv("REBORN_DEV_TOOLS", "0")
    assert dev_override_chapter_id(db, user, cid, {179, 180}) is None
    assert demo_pass_enabled(db, user, cid) is False

    # Only when BOTH development switches are enabled does a regular student resolve the override.
    monkeypatch.setenv("REBORN_ENV", "development")
    monkeypatch.setenv("REBORN_DEV_TOOLS", "1")
    assert dev_override_chapter_id(db, user, cid, {179, 180}) == 180
    # Unopened chapter is still rejected.
    assert dev_override_chapter_id(db, user, cid, {179}) is None

    # Preview session demo pass requires both matching classroom and preview token hash.
    user._preview_classroom_id = cid  # type: ignore[attr-defined]
    user._preview_teacher_token_hash = "a" * 64  # type: ignore[attr-defined]
    set_demo_pass(db, user, cid, True)
    db.flush()
    assert demo_pass_enabled(db, user, cid) is True
    assert demo_pass_enabled(db, user, cid + 999) is False
    set_demo_pass(db, user, cid, False)
    db.flush()
    assert demo_pass_enabled(db, user, cid) is False
    assert db.get(WorldFlag, (user.id, cid, f"dev_demo_pass:{'a' * 32}")) is None


# ---------------------------------------------------------------------------
# assessment_amendments: state machine transitions
# ---------------------------------------------------------------------------

def test_amend_sheets_state_transitions(db: Session, student: dict[str, Any], classroom: dict[str, Any]) -> None:
    course = db.get(CourseInstance, classroom["course_id"])
    room = db.get(Classroom, classroom["id"])
    assert course is not None and room is not None
    chapter = Chapter(course_instance_id=course.id, stable_id="amend-ch", title="章", order_index=99, owner_id=room.teacher_id)
    db.add(chapter)
    db.flush()
    act = Activity(
        id="amend-exam",
        course_instance_id=course.id,
        stable_id="amend-exam",
        chapter_id=chapter.id,
        title="测验",
        kind="assessment",
        owner_id=room.teacher_id,
        content={"published": True},
    )
    db.add(act)
    db.add(Question(id="aq1", course_instance_id=course.id, stable_id="aq1", title="Q1", kind="single_choice", prompt="p", options=["A"], status="ready"))
    db.add(Question(id="aq2", course_instance_id=course.id, stable_id="aq2", title="Q2", kind="single_choice", prompt="p", options=["A"], status="ready"))
    db.flush()

    u_draft = User(student_id="99900001", name="草稿生", role="student", password_hash="x")
    u_sub = User(student_id="99900002", name="交卷生", role="student", password_hash="x")
    db.add_all([u_draft, u_sub])
    db.flush()

    draft_sheet = AssessmentAttempt(
        user_id=u_draft.id,
        classroom_id=room.id,
        activity_id=act.id,
        state="draft",
        revision=1,
        question_ids=["aq1", "aq2"],
        answers={"aq1": {"answer": "A"}, "aq2": {"answer": "A"}},
        submission_ids={},
        question_revisions={"aq1": 1, "aq2": 1},
    )
    sub_sheet = AssessmentAttempt(
        user_id=u_sub.id,
        classroom_id=room.id,
        activity_id=act.id,
        state="submitted",
        revision=1,
        question_ids=["aq1", "aq2"],
        answers={"aq1": {"answer": "A"}, "aq2": {"answer": "A"}},
        submission_ids={"aq1": "s1", "aq2": "s2"},
        question_revisions={"aq1": 1, "aq2": 1},
    )
    db.add_all([draft_sheet, sub_sheet])
    db.flush()

    # 1. No-op when question_ids and modified are unchanged
    assert amend_sheets(db, act.id, ["aq1", "aq2"]) == set()
    assert sub_sheet.revision == 1

    # 2. Removing a question keeps submitted sheet submitted and counts recalculated_students
    aff_remove = amend_sheets(db, act.id, ["aq1"])
    summary_remove = amendment_summary(aff_remove, removed={"aq2"})
    assert sub_sheet.state == "submitted"
    assert sub_sheet.submission_ids == {"aq1": "s1"}
    assert summary_remove["recalculated_students"] == 1
    assert summary_remove["draft_students"] == 1
    assert summary_remove["reopened_students"] == 0

    # 3. Modifying aq1 reopens submitted sheet and clears only aq1 while preserving untouched questions
    sub_sheet.question_ids = ["aq1", "aq2"]
    sub_sheet.answers = {"aq1": {"answer": "A"}, "aq2": {"answer": "A"}}
    sub_sheet.submission_ids = {"aq1": "s1", "aq2": "s2"}
    db.flush()
    aff_mod = amend_sheets(db, act.id, ["aq1", "aq2"], modified={"aq1"})
    summary_mod = amendment_summary(aff_mod, modified={"aq1"})
    assert sub_sheet.state == "reopened"
    assert sub_sheet.submission_ids == {"aq2": "s2"}
    assert "aq1" not in sub_sheet.answers and "aq2" in sub_sheet.answers
    assert summary_mod["reopened_students"] == 1 and summary_mod["affected_students"] == 1
