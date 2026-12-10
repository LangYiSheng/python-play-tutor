"""Verify denoised pair-level mistake metrics, scope rules, SQL scaling, and insights parity."""
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, UTC
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from fixture_rounds import recorded_round
from app.integration_models import AssistantSession
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.models import (
    Activity,
    ActivityQuestion,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    Classroom,
    CourseInstance,
    KnowledgePoint,
    Material,
    MaterialChapter,
    Membership,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    Submission,
    TownPreviewStudent,
    User,
)

Account = dict[str, Any]
FORBIDDEN_PRIVACY_KEYS = {"hidden_cases", "reference", "reference_code", "reference_solution", "solution", "secret"}


@dataclass
class FixtureCourse:
    id: int
    active: int
    archived: int
    removed: int
    chapter1: int
    chapter2: int
    material: int
    kp1: int
    kp2: int
    student1: int
    student2: int
    preview: int

    @property
    def url(self) -> str:
        return f"/api/teacher/courses/{self.id}"


@pytest.fixture
def fx(db: Session, teacher: Account, student: Account) -> FixtureCourse:
    course = CourseInstance(name="去噪统计课", teacher_id=teacher["id"], package_id="pair-test", package_version="1")
    db.add(course)
    db.flush()
    active = Classroom(course_id=course.id, name="在教班", join_code="pair-a", status="active")
    archived = Classroom(course_id=course.id, name="归档班", join_code="pair-ar", status="archived")
    removed = Classroom(course_id=course.id, name="删除班", join_code="pair-d", status="deleted")
    ch1 = Chapter(course_instance_id=course.id, title="第一章", order_index=1)
    ch2 = Chapter(course_instance_id=course.id, title="第二章", order_index=2)
    mat = Material(
        course_instance_id=course.id,
        title="基础讲义",
        kind="pdf",
        content={"pages": [{"id": 1, "page_no": 1}, {"id": 2, "page_no": 2}]},
    )
    stu2 = User(name="学生乙", student_id="S2026002", role="student", password_hash="unused")
    preview = User(name="体验生", student_id="PREVIEW1", role="student", password_hash="unused")
    db.add_all([active, archived, removed, ch1, ch2, mat, stu2, preview])
    db.flush()
    db.add_all(
        [
            Membership(classroom_id=active.id, user_id=student["id"]),
            Membership(classroom_id=active.id, user_id=stu2.id),
            Membership(classroom_id=active.id, user_id=preview.id),
            Membership(classroom_id=archived.id, user_id=student["id"]),
            Membership(classroom_id=archived.id, user_id=stu2.id),
            TownPreviewStudent(classroom_id=active.id, teacher_id=teacher["id"], student_user_id=preview.id),
            ChapterRelease(classroom_id=active.id, chapter_id=ch1.id, status="published"),
            ChapterRelease(classroom_id=archived.id, chapter_id=ch1.id, status="published"),
            MaterialChapter(material_id=mat.id, chapter_id=ch1.id, task_role="required", rule={"scope": "all"}),
        ]
    )
    kp1 = KnowledgePoint(course_instance_id=course.id, chapter_id=ch1.id, title="变量与类型")
    kp2 = KnowledgePoint(course_instance_id=course.id, chapter_id=ch2.id, title="循环结构")
    db.add_all([kp1, kp2])
    db.flush()
    for i, (ch, kp) in enumerate(((ch1, kp1), (ch2, kp2)), 1):
        qid = f"mp-q{i}"
        db.add(
            Question(
                id=qid,
                course_instance_id=course.id,
                title=f"题目{i}",
                kind="single_choice",
                prompt=f"题干{i}",
                status="ready",
                options=["A", "B"],
                source={"difficulty": "中", "explanation": f"解析{i}"},
            )
        )
        db.flush()
        db.add_all(
            [
                QuestionChapter(question_id=qid, chapter_id=ch.id),
                QuestionKnowledgePoint(question_id=qid, knowledge_point_id=kp.id),
                QuestionSecret(question_id=qid, answer="A", hidden_cases=[{"input": "1", "output": "2"}]),
            ]
        )
    db.add_all(
        [
            Activity(
                id="mp-prac1",
                course_instance_id=course.id,
                chapter_id=ch1.id,
                title="练习一",
                kind="practice",
                content={"published": True, "required": True},
            ),
            Activity(
                id="mp-exam1",
                course_instance_id=course.id,
                chapter_id=ch1.id,
                title="测验一",
                kind="assessment",
                content={"published": True, "order_index": 1},
            ),
        ]
    )
    db.flush()
    db.add(ActivityQuestion(activity_id="mp-exam1", question_id="mp-q1", order_index=0))
    db.commit()
    return FixtureCourse(
        course.id, active.id, archived.id, removed.id, ch1.id, ch2.id, mat.id, kp1.id, kp2.id, student["id"], stu2.id, preview.id
    )


@contextmanager
def count_selects(db: Session):
    sqls: list[str] = []

    def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            sqls.append(statement)

    event.listen(db.bind, "before_cursor_execute", listener)
    try:
        yield sqls
    finally:
        event.remove(db.bind, "before_cursor_execute", listener)


def _scan_keys(obj: object, found: set[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in FORBIDDEN_PRIVACY_KEYS:
                found.add(k)
            _scan_keys(v, found)
    elif isinstance(obj, list):
        for item in obj:
            _scan_keys(item, found)


def test_b_m01_repeated_errors_denoised(client: TestClient, db: Session, fx: FixtureCourse, teacher: Account) -> None:
    base = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    for i in range(20):
        db.add(
            Submission(
                id=f"w-{i}",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key=f"w-{i}",
                mode="submit",
                status="wrong_answer",
                created_at=base + timedelta(seconds=i),
            )
        )
    db.add_all(
        [
            Submission(
                id="ok-a",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="ok-a",
                mode="submit",
                status="accepted",
                created_at=base + timedelta(seconds=25),
            ),
            Submission(
                id="ok-b",
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="ok-b",
                mode="submit",
                status="accepted",
                created_at=base + timedelta(seconds=30),
            ),
        ]
    )
    # B-M09: appended supplement only increments appended_count, never alters pairs/rates
    db.add(
        recorded_round(db,
            classroom_id=fx.active,
            user_id=fx.student2,
            activity_id="mp-prac1",
            items=[{"question_id": "mp-q1", "appended": True}],
        )
    )
    db.commit()
    res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    s = res["summary"]
    assert s["rates"]["pairs"] == 2
    assert s["rates"]["first_pass_rate"] == 50.0
    assert s["rates"]["final_mastery_rate"] == 100.0
    assert s["rates"]["correction_rate"] == 100.0
    assert s["first_wrong_students"] == 1
    assert s["unresolved_students"] == 0
    assert s["total_wrong_attempts"] == 20
    assert res["questions"]["items"][0]["appended_count"] == 1


def test_b_m02_m03_m05_inline_attempt_no_deleted_page_and_regression(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    same_ts = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    # B-M02 & B-M03: same timestamp, attempt_no=1 wrong, attempt_no=2 right, inserted_page_id=NULL
    db.add_all(
        [
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="in-1",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=None,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="in-1",
                attempt_no=1,
                is_first_attempt=True,
                answer="B",
                is_correct=False,
                created_at=same_ts,
            ),
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="in-2",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=None,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="in-2",
                attempt_no=2,
                is_first_attempt=False,
                answer="A",
                is_correct=True,
                created_at=same_ts,
            ),
            # B-M05: regressed (first right -> later wrong)
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="reg-1",
                classroom_id=fx.active,
                user_id=fx.student2,
                material_id=fx.material,
                inserted_page_id=None,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="reg-1",
                attempt_no=1,
                is_first_attempt=True,
                answer="A",
                is_correct=True,
                created_at=same_ts,
            ),
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="reg-2",
                classroom_id=fx.active,
                user_id=fx.student2,
                material_id=fx.material,
                inserted_page_id=None,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="reg-2",
                attempt_no=2,
                is_first_attempt=False,
                answer="B",
                is_correct=False,
                created_at=same_ts,
            ),
        ]
    )
    db.commit()
    res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    rates = res["summary"]["rates"]
    assert rates["pairs"] == 2
    assert rates["first_pass_pairs"] == 1
    assert rates["corrected_pairs"] == 1
    assert rates["unresolved_pairs"] == 1
    assert rates["mastered_pairs"] == 1
    regressed = 1
    assert rates["mastered_pairs"] == rates["first_pass_pairs"] - regressed + rates["corrected_pairs"]


def test_b_m04_cross_source_merge_and_assessment_only_correction_null(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    t0 = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)
    # student1: practice wrong -> exam right (corrected)
    # student2: exam wrong -> practice right (corrected)
    sub_e1 = Submission(
        id="cs-e1",
        classroom_id=fx.active,
        user_id=fx.student1,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="cs-e1",
        mode="submit",
        status="accepted",
        created_at=t0 + timedelta(minutes=10),
    )
    sub_e2 = Submission(
        id="cs-e2",
        classroom_id=fx.active,
        user_id=fx.student2,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="cs-e2",
        mode="submit",
        status="wrong_answer",
        created_at=t0,
    )
    db.add_all(
        [
            Submission(
                id="cs-p1",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="cs-p1",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            sub_e1,
            sub_e2,
            Submission(
                id="cs-p2",
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="cs-p2",
                mode="submit",
                status="accepted",
                created_at=t0 + timedelta(minutes=10),
            ),
            AssessmentAttempt(
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-exam1",
                state="submitted",
                question_ids=["mp-q1"],
                submission_ids={"mp-q1": sub_e1.id},
            ),
            AssessmentAttempt(
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-exam1",
                state="submitted",
                question_ids=["mp-q1"],
                submission_ids={"mp-q1": sub_e2.id},
            ),
        ]
    )
    db.commit()

    all_res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    assert all_res["summary"]["rates"]["pairs"] == 2
    assert all_res["summary"]["rates"]["corrected_pairs"] == 2
    assert all_res["summary"]["rates"]["correction_rate"] == 100.0

    exam_only = client.get(fx.url + "/analytics/mistakes", params={"source": "assessment"}, headers=teacher["headers"]).json()
    assert exam_only["summary"]["rates"]["pairs"] == 2
    assert exam_only["summary"]["rates"]["first_pass_rate"] == 50.0
    assert exam_only["summary"]["rates"]["correction_rate"] is None


def test_b_m06_m07_assessment_official_binding_draft_and_browser_receipt(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    t0 = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    stu3 = User(name="学生丙", student_id="S2026003", role="student", password_hash="unused")
    db.add(stu3)
    db.flush()
    db.add(Membership(classroom_id=fx.active, user_id=stu3.id))
    # student1: submitted paper bound to EARLIER wrong submission (ignoring later accepted)
    s1_early = Submission(
        id="e-early-wrong",
        classroom_id=fx.active,
        user_id=fx.student1,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="e-early-wrong",
        mode="submit",
        status="wrong_answer",
        feedback={},  # no feedback.source key -> must NOT be dropped by coalesce!
        created_at=t0,
    )
    s1_late = Submission(
        id="e-late-ac",
        classroom_id=fx.active,
        user_id=fx.student1,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="e-late-ac",
        mode="submit",
        status="accepted",
        feedback={},
        created_at=t0 + timedelta(seconds=30),
    )
    # student2: DRAFT paper -> completely ignored
    s2_draft = Submission(
        id="e-draft-wrong",
        classroom_id=fx.active,
        user_id=fx.student2,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="e-draft-wrong",
        mode="submit",
        status="wrong_answer",
        feedback={},
        created_at=t0,
    )
    # stu3: legacy (no AssessmentAttempt) with a browser_practice receipt AND normal accepted submission
    s3_browser = Submission(
        id="e-browser",
        classroom_id=fx.active,
        user_id=stu3.id,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="e-browser",
        mode="submit",
        status="wrong_answer",
        feedback={"source": "browser_practice"},
        created_at=t0 + timedelta(seconds=60),
    )
    s3_normal = Submission(
        id="e-normal-ac",
        classroom_id=fx.active,
        user_id=stu3.id,
        activity_id="mp-exam1",
        question_id="mp-q1",
        idempotency_key="e-normal-ac",
        mode="submit",
        status="accepted",
        feedback={},
        created_at=t0 + timedelta(seconds=10),
    )
    db.add_all(
        [
            s1_early,
            s1_late,
            s2_draft,
            s3_browser,
            s3_normal,
            AssessmentAttempt(
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-exam1",
                state="submitted",
                question_ids=["mp-q1"],
                submission_ids={"mp-q1": s1_early.id},
            ),
            AssessmentAttempt(
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-exam1",
                state="draft",
                question_ids=["mp-q1"],
                submission_ids={"mp-q1": s2_draft.id},
            ),
        ]
    )
    db.commit()
    res = client.get(fx.url + "/analytics/mistakes", params={"source": "assessment"}, headers=teacher["headers"]).json()
    rates = res["summary"]["rates"]
    # Only the submitted paper with its bound verdict counts.
    assert rates["pairs"] == 1
    assert rates["first_pass_pairs"] == 0
    assert rates["unresolved_pairs"] == 1
    assert res["summary"]["total_wrong_attempts"] == 1


def test_b_m10_m11_m12_m13_m15_m16_scope_cross_room_include_unlinked_and_privacy(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    # Unlinked question with wrong answer
    q_unlinked = Question(
        id="mp-q-unlinked",
        course_instance_id=fx.id,
        title="未挂知识点题",
        kind="single_choice",
        prompt="未关联题干",
        status="ready",
        options=["X", "Y"],
    )
    db.add(q_unlinked)
    db.flush()
    db.add(QuestionChapter(question_id=q_unlinked.id, chapter_id=fx.chapter1))
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    db.add_all(
        [
            # Same student in both active & archived on mp-q1 -> merged into 1 pair under scope=all (B-M11)
            Submission(
                id="cr-ar",
                classroom_id=fx.archived,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="cr-ar",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="cr-ac",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="cr-ac",
                mode="submit",
                status="accepted",
                created_at=t0 + timedelta(minutes=5),
            ),
            # Fully mastered KP2 (B-M15)
            Submission(
                id="kp2-ok",
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q2",
                idempotency_key="kp2-ok",
                mode="submit",
                status="accepted",
                created_at=t0,
            ),
            # Unlinked question wrong answer
            Submission(
                id="unlinked-w",
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id=q_unlinked.id,
                idempotency_key="unlinked-w",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            # Deleted room & preview student -> never included
            Submission(
                id="del-rm",
                classroom_id=fx.removed,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="del-rm",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="prev-u",
                classroom_id=fx.active,
                user_id=fx.preview,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="prev-u",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
        ]
    )
    db.commit()

    def get(**params: Any) -> dict[str, Any]:
        r = client.get(fx.url + "/analytics/mistakes", params=params, headers=teacher["headers"])
        assert r.status_code == 200, r.text
        return r.json()

    # B-M11 & B-M15: scope=all merges student1's active+archived mp-q1 into 1 pair; kp2 appears as mastered star
    full = get(scope="all")
    assert full["scope"] == "all"
    assert full["summary"]["rates"]["pairs"] == 3  # (s1,q1), (s2,q2), (s2,unlinked)
    assert full["summary"]["point_count"] == 2
    assert full["summary"]["weak_kp_count"] == 1
    assert full["summary"]["unlinked_question_count"] == 1
    kp_by_id = {kp["knowledge_point_id"]: kp for kp in full["knowledge_points"]}
    assert kp_by_id[fx.kp2]["unresolved_learners"] == 0
    assert kp_by_id[fx.kp2]["wrong_attempts"] == 0

    # B-M10: scope=active excludes archived wrong attempt on mp-q1
    act = get(scope="active")
    assert act["scope"] == "active"
    assert act["summary"]["total_wrong_attempts"] == 1  # only unlinked-w

    # B-M12: kp filter & search do NOT shrink summary or knowledge_points
    by_kp = get(scope="all", knowledge_point_id=fx.kp1)
    assert by_kp["summary"] == full["summary"]
    assert by_kp["knowledge_points"] == full["knowledge_points"]
    assert [q["question_id"] for q in by_kp["questions"]["items"]] == ["mp-q1"]

    by_unlinked = get(scope="all", knowledge_point_id=0)
    assert by_unlinked["summary"] == full["summary"]
    assert [q["question_id"] for q in by_unlinked["questions"]["items"]] == [q_unlinked.id]

    by_search = get(scope="all", search="未关联题干")
    assert by_search["summary"] == full["summary"]
    assert by_search["knowledge_points"] == full["knowledge_points"]
    assert [q["question_id"] for q in by_search["questions"]["items"]] == [q_unlinked.id]

    # B-M13: include=points / include=questions
    pts_only = get(scope="all", include="points")
    assert pts_only["questions"]["items"] == []
    assert pts_only["questions"]["total"] == 2
    assert len(pts_only["knowledge_points"]) == 2
    qs_only = get(scope="all", include="questions")
    assert qs_only["knowledge_points"] == []
    assert len(qs_only["questions"]["items"]) == 2

    # B-M16: top_questions <= 3, objective answers only on paged teacher items, and no hidden cases/reference secrets anywhere
    for kp in full["knowledge_points"]:
        assert len(kp["top_questions"]) <= 3
        assert "answer" not in kp
        for ref in kp["top_questions"]:
            assert "answer" not in ref
    leaked: set[str] = set()
    _scan_keys(full, leaked)
    assert not leaked, f"Leaked private keys: {leaked}"
    q_by_id = {q["question_id"]: q for q in full["questions"]["items"]}
    assert q_by_id["mp-q1"]["answer"] == "A"
    assert q_by_id[q_unlinked.id]["answer"] is None


def test_b_m14_deterministic_sorts_and_low_sample_tail(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    # Create 6 students so q_large has >= 5 pairs (not low_sample) while q_small has 2 pairs (low_sample)
    extra_users = [User(name=f"生{i}", role="student", password_hash="unused") for i in range(5)]
    db.add_all(extra_users)
    db.flush()
    for u in extra_users:
        db.add(Membership(classroom_id=fx.active, user_id=u.id))
    q_large = Question(
        id="mp-q-large",
        course_instance_id=fx.id,
        title="大样本题",
        kind="single_choice",
        prompt="p",
        status="ready",
    )
    q_small = Question(
        id="mp-q-small",
        course_instance_id=fx.id,
        title="小样本题",
        kind="single_choice",
        prompt="p",
        status="ready",
    )
    db.add_all([q_large, q_small])
    db.flush()
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    # q_large: 5 students (2 pass, 3 wrong -> 40% first pass, NOT low_sample)
    for idx, uid in enumerate([fx.student1, fx.student2, *(u.id for u in extra_users[:3])]):
        db.add(
            Submission(
                id=f"lg-{idx}",
                classroom_id=fx.active,
                user_id=uid,
                activity_id="mp-prac1",
                question_id=q_large.id,
                idempotency_key=f"lg-{idx}",
                mode="submit",
                status="accepted" if idx < 2 else "wrong_answer",
                created_at=t0,
            )
        )
    # q_small: 2 students (0 pass -> 0% first pass, LOW SAMPLE!)
    for idx, uid in enumerate([fx.student1, fx.student2]):
        db.add(
            Submission(
                id=f"sm-{idx}",
                classroom_id=fx.active,
                user_id=uid,
                activity_id="mp-prac1",
                question_id=q_small.id,
                idempotency_key=f"sm-{idx}",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            )
        )
    db.commit()
    res = client.get(fx.url + "/analytics/mistakes", params={"sort": "first_pass"}, headers=teacher["headers"]).json()
    ids = [q["question_id"] for q in res["questions"]["items"]]
    # q_large (40%, sufficient sample) comes BEFORE q_small (0%, low_sample)
    assert ids == [q_large.id, q_small.id]
    for sort_name in ("unresolved", "first_pass", "correction", "wrong_submissions"):
        r = client.get(fx.url + "/analytics/mistakes", params={"sort": sort_name}, headers=teacher["headers"])
        assert r.status_code == 200


def test_b_m17_m18_constant_sql_and_1200_questions_sqlite_limit(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    # Small dataset: 1 student x 2 questions
    db.add_all(
        [
            Submission(
                id="small-1",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="small-1",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="small-2",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q2",
                idempotency_key="small-2",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
        ]
    )
    db.commit()
    db.expire_all()
    with count_selects(db) as sql_small:
        r1 = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"])
    assert r1.status_code == 200
    assert len(sql_small) <= 16

    # Scale to 1,200 distinct questions with submissions (B-M18: exceeds SQLite 999 IN limit!)
    new_questions = [
        Question(
            id=f"bulk-q-{i:04d}",
            course_instance_id=fx.id,
            title=f"批量题{i}",
            kind="single_choice",
            prompt="p",
            status="ready",
        )
        for i in range(1200)
    ]
    db.add_all(new_questions)
    db.flush()
    db.add_all(
        [
            Submission(
                id=f"bulk-s-{i:04d}",
                classroom_id=fx.active,
                user_id=fx.student1 if i % 2 == 0 else fx.student2,
                activity_id="mp-prac1",
                question_id=f"bulk-q-{i:04d}",
                idempotency_key=f"bulk-s-{i:04d}",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            )
            for i in range(1200)
        ]
    )
    db.commit()
    db.expire_all()
    with count_selects(db) as sql_large:
        r2 = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"])
    assert r2.status_code == 200, r2.text
    assert r2.json()["questions"]["total"] == 1202
    assert len(sql_large) == len(sql_small) <= 16


def test_b_i01_to_i06_insights_scope_echo_empty_and_denoised_difficult(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    # Active room: student1 fails mp-q1 5 times then passes (unresolved=0, first_wrong=1, failed_attempts=5)
    # Active room: student2 fails mp-q2 once and never passes (unresolved=1, first_wrong=1, failed_attempts=1)
    for i in range(5):
        db.add(
            Submission(
                id=f"iq1-w-{i}",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key=f"iq1-w-{i}",
                mode="submit",
                status="wrong_answer",
                created_at=t0 + timedelta(seconds=i),
            )
        )
    db.add_all(
        [
            Submission(
                id="iq1-ok",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="iq1-ok",
                mode="submit",
                status="accepted",
                created_at=t0 + timedelta(seconds=20),
            ),
            Submission(
                id="iq2-w",
                classroom_id=fx.active,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q2",
                idempotency_key="iq2-w",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            # Archived room activity & assistant session
            Submission(
                id="iar-w",
                classroom_id=fx.archived,
                user_id=fx.student2,
                activity_id="mp-prac1",
                question_id="mp-q1",
                idempotency_key="iar-w",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            AssistantSession(
                classroom_id=fx.archived,
                user_id=fx.student2,
                material_id=fx.material,
                messages=[{"role": "user", "content": "归档提问"}, {"role": "assistant", "content": "回复"}],
            ),
        ]
    )
    db.commit()

    # B-I02 & B-I04 & B-I06: default scope=active excludes archived & ranks mp-q2 (unresolved=1) above mp-q1 (unresolved=0)
    ins_active = client.get(fx.url + "/insights", headers=teacher["headers"]).json()
    assert ins_active["scope"] == {"classroom_id": None, "scope": "active", "room_count": 1, "archived_only": False}
    assert ins_active["assistant"]["learning"]["sessions"] == 0
    assert ins_active["assistant_hotspots"] == []
    assert [q["question_id"] for q in ins_active["difficult_questions"]] == ["mp-q2", "mp-q1"]
    assert ins_active["difficult_questions"][0]["unresolved_learners"] == 1
    assert ins_active["difficult_questions"][1]["unresolved_learners"] == 0
    assert ins_active["difficult_questions"][1]["first_wrong_learners"] == 1
    assert ins_active["difficult_questions"][1]["first_pass_rate"] == 0.0

    # B-I01: single archived room
    ins_arch = client.get(fx.url + "/insights", params={"classroom_id": fx.archived}, headers=teacher["headers"]).json()
    assert ins_arch["scope"] == {"classroom_id": fx.archived, "scope": "all", "room_count": 1, "archived_only": True}
    assert ins_arch["totals"]["classrooms"] == 1
    assert len(ins_arch["classrooms"]) == 1
    assert ins_arch["classrooms"][0]["status"] == "archived"
    assert ins_arch["assistant"]["learning"]["sessions"] == 1

    # scope=all includes both active and archived
    ins_all = client.get(fx.url + "/insights", params={"scope": "all"}, headers=teacher["headers"]).json()
    assert ins_all["scope"] == {"classroom_id": None, "scope": "all", "room_count": 2, "archived_only": False}
    assert [r["status"] for r in ins_all["classrooms"]] == ["active", "archived"]
    assert ins_all["assistant"]["learning"]["sessions"] == 1

    # B-I03: invalid room & invalid scope
    assert client.get(fx.url + "/insights", params={"classroom_id": fx.removed}, headers=teacher["headers"]).status_code == 404
    assert client.get(fx.url + "/insights", params={"scope": "invalid"}, headers=teacher["headers"]).status_code == 422

    # B-I05: empty scope (archive the only active room, request scope=active)
    db.get(Classroom, fx.active).status = "archived"
    db.commit()
    empty_res = client.get(fx.url + "/insights", params={"scope": "active"}, headers=teacher["headers"])
    assert empty_res.status_code == 200, empty_res.text
    body = empty_res.json()
    assert body["scope"]["room_count"] == 0
    assert body["classrooms"] == []
    assert body["difficult_questions"] == []
    assert body["totals"]["classrooms"] == 0
    assert body["totals"]["students"] == 0


def test_p1_1_dual_inserted_pages_same_anchor_and_deleted_receipt_identity(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    """P1-1: Two inserted pages after the same PPT page with the same question must not mix attempt_no."""
    page_a = MaterialInsertedPage(
        course_instance_id=fx.id,
        material_id=fx.material,
        after_page_no=2,
        knowledge_point_id=fx.kp1,
    )
    page_b = MaterialInsertedPage(
        course_instance_id=fx.id,
        material_id=fx.material,
        after_page_no=2,
        knowledge_point_id=fx.kp2,
    )
    db.add_all([page_a, page_b])
    db.flush()

    t0 = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    db.add_all(
        [
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="dp-a1",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=page_a.id,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="dp-a1",
                attempt_no=1,
                is_first_attempt=True,
                answer="B",
                is_correct=False,
                receipt={"attempt": {"inserted_page_id": page_a.id}},
                created_at=t0,
            ),
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="dp-a2",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=page_a.id,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="dp-a2",
                attempt_no=2,
                is_first_attempt=False,
                answer="A",
                is_correct=True,
                receipt={"attempt": {"inserted_page_id": page_a.id}},
                created_at=t0 + timedelta(minutes=1),
            ),
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="dp-b1",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=page_b.id,
                after_page_no=2,
                knowledge_point_id=fx.kp2,
                question_id="mp-q1",
                idempotency_key="dp-b1",
                attempt_no=1,
                is_first_attempt=True,
                answer="B",
                is_correct=False,
                receipt={"attempt": {"inserted_page_id": page_b.id}},
                created_at=t0 + timedelta(minutes=2),
            ),
        ]
    )
    db.commit()

    def assert_unresolved() -> None:
        res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
        rates = res["summary"]["rates"]
        assert rates["pairs"] == 1
        assert rates["mastered_pairs"] == 0
        assert rates["unresolved_pairs"] == 1
        assert rates["correction_rate"] == 0.0
        kp_ids = {kp["knowledge_point_id"] for kp in res["knowledge_points"]}
        assert {fx.kp1, fx.kp2}.issubset(kp_ids)
        q = res["questions"]["items"][0]
        assert {kp["id"] for kp in q["knowledge_points"]} == {fx.kp1, fx.kp2}
        assert q["unresolved_learners"] == 1

        ins = client.get(fx.url + "/insights", headers=teacher["headers"]).json()
        assert ins["difficult_questions"][0]["question_id"] == "mp-q1"
        assert ins["difficult_questions"][0]["unresolved_learners"] == 1

    assert_unresolved()

    # Delete page_a (inserted_page_id -> NULL) while receipt keeps inserted_page_id identity
    db.delete(page_a)
    db.commit()
    assert_unresolved()


def test_p1_1_moved_inserted_page_anchor_preserves_attempt_order(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    """P1-1: Moving an inserted page to another after_page_no must not split its attempt_no sequence."""
    page = MaterialInsertedPage(
        course_instance_id=fx.id,
        material_id=fx.material,
        after_page_no=5,
        knowledge_point_id=fx.kp1,
    )
    db.add(page)
    db.flush()

    t0 = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    db.add_all(
        [
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="z-move-1",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=page.id,
                after_page_no=2,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="mv-1",
                attempt_no=1,
                is_first_attempt=True,
                answer="B",
                is_correct=False,
                receipt={"attempt": {"inserted_page_id": page.id}},
                created_at=t0,
            ),
            MaterialExerciseAttempt(
                chapter_id=fx.chapter1,
                id="a-move-2",
                classroom_id=fx.active,
                user_id=fx.student1,
                material_id=fx.material,
                inserted_page_id=page.id,
                after_page_no=5,
                knowledge_point_id=fx.kp1,
                question_id="mp-q1",
                idempotency_key="mv-2",
                attempt_no=2,
                is_first_attempt=False,
                answer="A",
                is_correct=True,
                receipt={"attempt": {"inserted_page_id": page.id}},
                created_at=t0,
            ),
        ]
    )
    db.commit()

    def assert_corrected() -> None:
        res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
        rates = res["summary"]["rates"]
        assert rates["pairs"] == 1
        assert rates["first_pass_rate"] == 0.0
        assert rates["final_mastery_rate"] == 100.0
        assert rates["correction_rate"] == 100.0
        assert rates["unresolved_pairs"] == 0
        assert res["questions"]["items"][0]["page_no"] == 5

    assert_corrected()

    # Also remains accurate after page deletion (FK -> NULL, identity from receipt)
    db.delete(page)
    db.commit()
    assert_corrected()


def test_p1_6_220_classrooms_under_sqlite_999_variable_limit(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    """P1-6: 220 classrooms in one course must succeed under SQLITE_LIMIT_VARIABLE_NUMBER=999."""
    db.add_all(
        [
            Classroom(
                course_id=fx.id,
                name=f"规模班-{i}",
                join_code=f"SC{i:04d}",
                status="active" if i % 2 == 0 else "archived",
            )
            for i in range(220)
        ]
    )
    db.commit()

    bind = db.get_bind()

    def enforce_999(dbapi_conn: Any, _conn_record: Any) -> None:
        if hasattr(dbapi_conn, "setlimit") and hasattr(sqlite3, "SQLITE_LIMIT_VARIABLE_NUMBER"):
            dbapi_conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)

    raw_conn = db.connection().connection.dbapi_connection
    prev_limit: int | None = None
    if hasattr(raw_conn, "setlimit") and hasattr(sqlite3, "SQLITE_LIMIT_VARIABLE_NUMBER"):
        prev_limit = raw_conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)
    event.listen(bind, "connect", enforce_999)
    try:
        for path in ("/insights", "/analytics/mistakes", "/analytics/assistant"):
            res = client.get(fx.url + path, params={"scope": "all"}, headers=teacher["headers"])
            assert res.status_code == 200, f"{path}: {res.text}"
        ins = client.get(fx.url + "/insights", params={"scope": "all"}, headers=teacher["headers"]).json()
        assert ins["scope"]["room_count"] == 222
    finally:
        event.remove(bind, "connect", enforce_999)
        if prev_limit is not None and hasattr(raw_conn, "setlimit"):
            raw_conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, prev_limit)


def test_p2_5_p2_6_b_m14_b_m16_b_i06_sorts_retired_appended_and_exact_top_keys(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account
) -> None:
    """Verify retired flag, appended-only exclusion from KP top_questions, exact Top-3 keys, all 4 sorts, and insights tie parity."""
    prac = Activity(id="act-p2", course_instance_id=fx.id, chapter_id=fx.chapter1, title="综合练习", kind="practice")
    db.add(prac)
    q_ret = Question(
        id="mp-q-ret",
        course_instance_id=fx.id,
        title="已删错题",
        kind="single_choice",
        prompt="题干",
        options=["A", "B"],
        deleted_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
    )
    q_app = Question(
        id="mp-q-app",
        course_instance_id=fx.id,
        title="仅补题全对",
        kind="single_choice",
        prompt="题干",
        options=["A", "B"],
    )
    db.add_all([q_ret, q_app])
    db.flush()
    db.add_all(
        [
            QuestionChapter(question_id="mp-q-ret", chapter_id=fx.chapter1),
            QuestionChapter(question_id="mp-q-app", chapter_id=fx.chapter1),
            QuestionKnowledgePoint(question_id="mp-q-ret", knowledge_point_id=fx.kp1),
            QuestionKnowledgePoint(question_id="mp-q-app", knowledge_point_id=fx.kp1),
            recorded_round(db,
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                items=[{"question_id": "mp-q-app", "appended": True}],
            ),
        ]
    )
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    db.add_all(
        [
            # mp-q-app: appended, 1st try right -> 0 wrong attempts
            Submission(
                id="p2-app-1",
                idempotency_key="p2-app-1",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q-app",
                mode="submit",
                status="accepted",
                created_at=t0,
            ),
            # mp-q-ret: 1 student wrong then still wrong (unresolved=1, wrong_attempts=3)
            Submission(
                id="p2-ret-1",
                idempotency_key="p2-ret-1",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q-ret",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="p2-ret-2",
                idempotency_key="p2-ret-2",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q-ret",
                mode="submit",
                status="wrong_answer",
                created_at=t0 + timedelta(minutes=1),
            ),
            Submission(
                id="p2-ret-3",
                idempotency_key="p2-ret-3",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q-ret",
                mode="submit",
                status="wrong_answer",
                created_at=t0 + timedelta(minutes=2),
            ),
            # mp-q1: student1 wrong then right (unresolved=0, correction=100%, wrong_attempts=1)
            Submission(
                id="p2-q1-1",
                idempotency_key="p2-q1-1",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q1",
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="p2-q1-2",
                idempotency_key="p2-q1-2",
                user_id=fx.student1,
                classroom_id=fx.active,
                activity_id=prac.id,
                question_id="mp-q1",
                mode="submit",
                status="accepted",
                created_at=t0 + timedelta(minutes=1),
            ),
        ]
    )
    db.commit()

    base_res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"]).json()
    by_id = {q["question_id"]: q for q in base_res["questions"]["items"]}
    assert by_id["mp-q-ret"]["retired"] is True
    assert by_id["mp-q1"]["retired"] is False

    # KP top_questions excludes appended-only 0-wrong question and carries exact public keys only (B-M16)
    kp1 = next(kp for kp in base_res["knowledge_points"] if kp["knowledge_point_id"] == fx.kp1)
    assert all(q["question_id"] != "mp-q-app" for q in kp1["top_questions"])
    assert kp1["wrong_question_count"] == 2
    expected_top_keys = {"question_id", "title", "kind", "learners", "unresolved_learners", "first_pass_rate"}
    for ref in kp1["top_questions"]:
        assert set(ref.keys()) == expected_top_keys

    # B-M14: verify all 4 sort modes produce expected order
    s_unres = client.get(fx.url + "/analytics/mistakes", params={"sort": "unresolved"}, headers=teacher["headers"]).json()
    assert [q["question_id"] for q in s_unres["questions"]["items"]][:2] == ["mp-q-ret", "mp-q1"]

    s_wrong = client.get(fx.url + "/analytics/mistakes", params={"sort": "wrong_submissions"}, headers=teacher["headers"]).json()
    assert [q["question_id"] for q in s_wrong["questions"]["items"]][:2] == ["mp-q-ret", "mp-q1"]

    s_fp = client.get(fx.url + "/analytics/mistakes", params={"sort": "first_pass"}, headers=teacher["headers"]).json()
    assert s_fp["questions"]["items"][-1]["question_id"] == "mp-q-app"

    s_corr = client.get(fx.url + "/analytics/mistakes", params={"sort": "correction"}, headers=teacher["headers"]).json()
    assert s_corr["questions"]["items"][0]["question_id"] == "mp-q-ret"

    # B-I06: insights difficult_questions matches mistakes sort=unresolved order
    ins = client.get(fx.url + "/insights", headers=teacher["headers"]).json()
    assert [q["question_id"] for q in ins["difficult_questions"]] == [
        q["question_id"] for q in s_unres["questions"]["items"]
    ]


def test_mistakes_teacher_objective_answer_enrichment_and_privacy_isolation(
    client: TestClient, db: Session, fx: FixtureCourse, teacher: Account, student: Account
) -> None:
    """Teacher mistakes returns standard answers for objective questions only; never leaks python/interactive secrets or to students."""
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    q_multi = Question(
        id="mp-q-multi",
        course_instance_id=fx.id,
        title="多选题",
        kind="multiple_choice",
        prompt="选出可变类型",
        status="ready",
        options=["list", "tuple", "dict"],
    )
    q_bool = Question(
        id="mp-q-bool",
        course_instance_id=fx.id,
        title="判断题",
        kind="boolean",
        prompt="元组可变",
        status="ready",
        options=[],
    )
    q_py = Question(
        id="mp-q-py",
        course_instance_id=fx.id,
        title="编程题",
        kind="python",
        prompt="输出和",
        status="ready",
        options=[],
    )
    db.add_all([q_multi, q_bool, q_py])
    db.flush()
    db.add_all(
        [
            QuestionSecret(question_id=q_multi.id, answer={"value": ["list", "dict"]}),
            QuestionSecret(question_id=q_bool.id, answer=False),
            QuestionSecret(
                question_id=q_py.id,
                answer={"reference_solution": "print(sum(map(int, input().split())))"},
                hidden_cases=[{"input": "1 2", "output": "3"}],
            ),
            Submission(
                id="ans-m",
                idempotency_key="ans-m",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id=q_multi.id,
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="ans-b",
                idempotency_key="ans-b",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id=q_bool.id,
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
            Submission(
                id="ans-p",
                idempotency_key="ans-p",
                classroom_id=fx.active,
                user_id=fx.student1,
                activity_id="mp-prac1",
                question_id=q_py.id,
                mode="submit",
                status="wrong_answer",
                created_at=t0,
            ),
        ]
    )
    db.commit()

    # Students are strictly forbidden
    assert client.get(fx.url + "/analytics/mistakes", headers=student["headers"]).status_code == 403

    res = client.get(fx.url + "/analytics/mistakes", headers=teacher["headers"])
    assert res.status_code == 200, res.text
    body = res.json()
    leaked: set[str] = set()
    _scan_keys(body, leaked)
    assert not leaked, f"Leaked private keys: {leaked}"
    by_id = {item["question_id"]: item for item in body["questions"]["items"]}
    assert by_id[q_multi.id]["answer"] == ["list", "dict"]
    assert by_id[q_bool.id]["answer"] is False
    assert by_id[q_py.id]["answer"] is None
    assert "reference_solution" not in res.text
    assert "hidden_cases" not in res.text
