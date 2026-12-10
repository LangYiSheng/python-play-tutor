"""Verify multi-view assistant analytics, stable hotspots, Shanghai trend buckets, and scaling."""
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, UTC
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.integration_models import AssistantCall, AssistantSession
from app.models import (
    Activity,
    Chapter,
    Classroom,
    CourseInstance,
    Material,
    MaterialChapter,
    Membership,
    Question,
    TownPreviewStudent,
    User,
)

Account = dict[str, Any]


@dataclass
class AssistantCourse:
    id: int
    active: int
    archived: int
    removed: int
    ch1: int
    ch2: int
    mat1: int
    mat2: int
    student1: int
    student2: int
    student3: int
    preview: int

    @property
    def url(self) -> str:
        return f"/api/teacher/courses/{self.id}/analytics/assistant"


@pytest.fixture
def afx(db: Session, teacher: Account, student: Account) -> AssistantCourse:
    course = CourseInstance(name="助教统计课", teacher_id=teacher["id"], package_id="ast-test", package_version="1")
    db.add(course)
    db.flush()
    active = Classroom(course_id=course.id, name="一班", join_code="ast-a", status="active")
    archived = Classroom(course_id=course.id, name="旧班", join_code="ast-ar", status="archived")
    removed = Classroom(course_id=course.id, name="删班", join_code="ast-d", status="deleted")
    ch1 = Chapter(course_instance_id=course.id, title="第一章", order_index=1)
    ch2 = Chapter(course_instance_id=course.id, title="第二章", order_index=2)
    mat1 = Material(
        course_instance_id=course.id,
        title="第一章课件",
        kind="pdf",
        content={"pages": [{"id": i, "page_no": i} for i in range(1, 13)]},
    )
    mat2 = Material(
        course_instance_id=course.id,
        title="第二章课件",
        kind="pdf",
        content={"pages": [{"id": 100 + i, "page_no": i} for i in range(1, 6)]},
    )
    s2 = User(name="李四", student_id="2026002", role="student", password_hash="unused")
    s3 = User(name="王五", student_id="2026003", role="student", password_hash="unused")
    preview = User(name="体验账号", student_id="PREV", role="student", password_hash="unused")
    db.add_all([active, archived, removed, ch1, ch2, mat1, mat2, s2, s3, preview])
    db.flush()
    db.add_all(
        [
            Membership(classroom_id=active.id, user_id=student["id"]),
            Membership(classroom_id=active.id, user_id=s2.id),
            Membership(classroom_id=active.id, user_id=s3.id),
            Membership(classroom_id=active.id, user_id=preview.id),
            Membership(classroom_id=archived.id, user_id=s2.id),
            TownPreviewStudent(classroom_id=active.id, teacher_id=teacher["id"], student_user_id=preview.id),
            MaterialChapter(material_id=mat1.id, chapter_id=ch1.id, task_role="required", rule={"scope": "all"}),
            MaterialChapter(material_id=mat2.id, chapter_id=ch2.id, task_role="required", rule={"scope": "all"}),
            Question(id="ast-q1", course_instance_id=course.id, title="循环练习题", kind="single_choice", prompt="p", status="ready"),
            Activity(id="ast-prac1", course_instance_id=course.id, chapter_id=ch1.id, title="第一章练习", kind="practice", content={}),
        ]
    )
    db.commit()
    return AssistantCourse(course.id, active.id, archived.id, removed.id, ch1.id, ch2.id, mat1.id, mat2.id, student["id"], s2.id, s3.id, preview.id)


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


def _seed_sample_sessions(db: Session, c: AssistantCourse) -> None:
    t1 = datetime(2026, 12, 2, 16, 30, tzinfo=UTC)  # 2026-12-03 00:30 Asia/Shanghai
    t2 = datetime(2026, 12, 2, 10, 0, tzinfo=UTC)   # 2026-12-02 18:00 Asia/Shanghai
    s1 = AssistantSession(id="as-1", user_id=c.student1, classroom_id=c.active, material_id=c.mat1, created_at=t1, messages=[])
    s2 = AssistantSession(id="as-2", user_id=c.student2, classroom_id=c.active, activity_id="ast-prac1", created_at=t2, messages=[])
    s3 = AssistantSession(id="as-3", user_id=c.student2, classroom_id=c.archived, material_id=c.mat2, created_at=t2, messages=[])
    db.add_all([s1, s2, s3])
    db.flush()
    db.add_all(
        [
            AssistantCall(
                id="c1",
                session_id=s1.id,
                user_id=c.student1,
                classroom_id=c.active,
                created_at=t1,
                trace={"message": "第3页什么意思", "state": {"material_id": c.mat1, "page_no": 3}},
            ),
            AssistantCall(
                id="c2",
                session_id=s1.id,
                user_id=c.student1,
                classroom_id=c.active,
                created_at=t1 + timedelta(minutes=2),
                trace={
                    "message": "随堂题不懂",
                    "state": {"material_id": c.mat1, "page_no": 5, "inline_exercise": {"question_id": "ast-q1"}},
                },
            ),
            AssistantCall(
                id="c3",
                session_id=s2.id,
                user_id=c.student2,
                classroom_id=c.active,
                created_at=t2,
                trace={"message": "普通练习怎么写", "state": {"question_id": "ast-q1"}},
            ),
            AssistantCall(
                id="c4",
                session_id=s3.id,
                user_id=c.student2,
                classroom_id=c.archived,
                created_at=t2,
                trace={"message": "归档班第二章提问", "state": {"material_id": c.mat2, "page_no": 2}},
            ),
        ]
    )
    db.commit()


def test_b_a01_a06_a08_stable_hotspots_full_compat_and_scope(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account
) -> None:
    _seed_sample_sessions(db, afx)

    full = client.get(afx.url, headers=teacher["headers"]).json()
    # B-A06: full view includes all legacy top-level keys
    for key in ("course_id", "classroom_id", "scene", "classrooms", "summary", "page_hotspots", "question_hotspots", "students", "messages"):
        assert key in full
    assert full["scope"] == "all"
    assert full["view"] == "full"
    assert full["summary"]["total_questions"] == 4
    assert full["summary"]["roster_students"] == 3  # student1, student2, student3 (preview excluded)

    # B-A01: drill-down filters ONLY messages, never shrinking hotspots/students/summary
    drilled = client.get(
        afx.url,
        params={"material_id": afx.mat1, "page_no": 3, "student_id": afx.student1, "search": "第3页"},
        headers=teacher["headers"],
    ).json()
    assert drilled["summary"] == full["summary"]
    assert drilled["page_hotspots"] == full["page_hotspots"]
    assert drilled["question_hotspots"] == full["question_hotspots"]
    assert drilled["students"] == full["students"]
    assert [m["id"] for m in drilled["messages"]["items"]] == ["c1"]

    # B-A08: scope=active excludes archived session c4; deleted classroom -> 404
    active_only = client.get(afx.url, params={"scope": "active"}, headers=teacher["headers"]).json()
    assert active_only["summary"]["total_questions"] == 3
    assert client.get(afx.url, params={"classroom_id": afx.removed}, headers=teacher["headers"]).status_code == 404


def test_b_a02_a03_a04_pages_questions_students_views(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account
) -> None:
    _seed_sample_sessions(db, afx)

    # B-A02: pages view with material_id histogram, pagination, sorting, chapter filter
    pages_all = client.get(afx.url, params={"view": "pages", "sort": "page", "size": 2, "page": 1}, headers=teacher["headers"]).json()
    assert pages_all["page_histogram"] is None
    assert pages_all["page_items"]["total"] == 3
    assert len(pages_all["page_items"]["items"]) == 2
    assert pages_all["materials"][0]["total_pages"] == 12

    pages_mat1 = client.get(
        afx.url, params={"view": "pages", "material_id": afx.mat1, "sort": "recent"}, headers=teacher["headers"]
    ).json()
    assert [pt["page_no"] for pt in pages_mat1["page_histogram"]] == [3, 5]
    assert pages_mat1["page_items"]["items"][0]["page_no"] == 5

    pages_ch2 = client.get(afx.url, params={"view": "pages", "chapter_id": afx.ch2}, headers=teacher["headers"]).json()
    assert pages_ch2["page_items"]["total"] == 1
    assert pages_ch2["page_items"]["items"][0]["material_id"] == afx.mat2

    # B-A03: questions view separates inline vs practice for same question_id
    qs_all = client.get(afx.url, params={"view": "questions"}, headers=teacher["headers"]).json()
    assert {(q["question_id"], q["source"]) for q in qs_all["question_items"]["items"]} == {
        ("ast-q1", "inline"),
        ("ast-q1", "practice"),
    }
    qs_inline = client.get(
        afx.url, params={"view": "questions", "question_source": "inline"}, headers=teacher["headers"]
    ).json()
    assert [(q["question_id"], q["source"]) for q in qs_inline["question_items"]["items"]] == [("ast-q1", "inline")]

    # B-A04: students view buckets sum to asking_students, search by student_id, roster_students accurate
    st_view = client.get(afx.url, params={"view": "students", "scope": "active"}, headers=teacher["headers"]).json()
    assert sum(b["count"] for b in st_view["buckets"]) == st_view["summary"]["asking_students"] == 2
    assert st_view["summary"]["roster_students"] == 3
    st_search = client.get(
        afx.url, params={"view": "students", "scope": "active", "search": "2026002"}, headers=teacher["headers"]
    ).json()
    assert [s["user_id"] for s in st_search["student_items"]["items"]] == [afx.student2]


def test_b_a05_shanghai_trend_buckets_weekly_and_date_drilldown(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_sample_sessions(db, afx)
    # Freeze now() to 2026-12-03 10:00 UTC (2026-12-03 18:00 Shanghai)
    fixed_now = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)
    monkeypatch.setattr("app.course_content.assistant_views.now", lambda: fixed_now)

    # 7-day daily trend: c1 & c2 at 2026-12-02T16:30Z fall into 2026-12-03 (Asia/Shanghai)!
    ov7 = client.get(afx.url, params={"view": "overview", "trend": "7"}, headers=teacher["headers"]).json()
    assert ov7["trend"]["granularity"] == "day"
    assert len(ov7["trend"]["items"]) == 7
    by_day = {pt["start"]: pt for pt in ov7["trend"]["items"]}
    assert by_day["2026-12-03"] == {"start": "2026-12-03", "learning": 1, "inline": 1, "practice": 0, "students": 1}
    assert by_day["2026-12-02"] == {"start": "2026-12-02", "learning": 1, "inline": 0, "practice": 1, "students": 1}
    assert by_day["2026-11-27"] == {"start": "2026-11-27", "learning": 0, "inline": 0, "practice": 0, "students": 0}

    # Date drill-down on messages view (P1)
    day_msgs = client.get(
        afx.url,
        params={"view": "messages", "date_from": "2026-12-03", "date_to": "2026-12-03"},
        headers=teacher["headers"],
    ).json()
    assert {m["id"] for m in day_msgs["messages"]["items"]} == {"c1", "c2"}
    assert client.get(afx.url, params={"view": "messages", "date_from": "not-a-date"}, headers=teacher["headers"]).status_code == 422

    # Span > 90 days under trend=all -> weekly buckets
    old_ts = datetime(2026, 7, 1, 10, 0, tzinfo=UTC)
    old_sess = AssistantSession(id="as-old", user_id=afx.student1, classroom_id=afx.active, material_id=afx.mat1, created_at=old_ts, messages=[])
    db.add(old_sess)
    db.flush()
    db.add(
        AssistantCall(
            id="c-old",
            session_id=old_sess.id,
            user_id=afx.student1,
            classroom_id=afx.active,
            created_at=old_ts,
            trace={"message": "很早的提问", "state": {"material_id": afx.mat1, "page_no": 1}},
        )
    )
    db.commit()
    ov_all = client.get(afx.url, params={"view": "overview", "trend": "all"}, headers=teacher["headers"]).json()
    assert ov_all["trend"]["granularity"] == "week"
    assert sum(pt["learning"] + pt["inline"] + pt["practice"] for pt in ov_all["trend"]["items"]) == 5


def test_b_a07_constant_sql_1_vs_200_sessions(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account
) -> None:
    base = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    s0 = AssistantSession(id="scale-0", user_id=afx.student1, classroom_id=afx.active, material_id=afx.mat1, created_at=base, messages=[{"role": "user", "content": "q0"}])
    db.add(s0)
    db.commit()
    db.expire_all()
    with count_selects(db) as sql_one:
        r1 = client.get(afx.url, params={"view": "overview"}, headers=teacher["headers"])
    assert r1.status_code == 200

    db.add_all(
        [
            AssistantSession(
                id=f"scale-{i}",
                user_id=afx.student1 if i % 2 == 0 else afx.student2,
                classroom_id=afx.active,
                material_id=afx.mat1,
                created_at=base + timedelta(minutes=i),
                messages=[{"role": "user", "content": f"q-{i}"}],
            )
            for i in range(1, 200)
        ]
    )
    db.commit()
    db.expire_all()
    with count_selects(db) as sql_many:
        r2 = client.get(afx.url, params={"view": "overview"}, headers=teacher["headers"])
    assert r2.status_code == 200
    assert r2.json()["summary"]["total_questions"] == 200
    assert len(sql_many) == len(sql_one)


def test_p1_2_p2_3_p2_7_withdrawn_coverage_page_no_filter_and_date_bounds(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    """P1-2 withdrawn student coverage, P2-3 view=pages page_no filter + 4 sorts, P2-7 date validation & future bound."""
    fixed_now = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)
    monkeypatch.setattr("app.course_content.assistant_views.now", lambda: fixed_now)

    # Keep ONLY student3 enrolled in active class (never asks); withdraw student1 and student2 who both asked
    db.query(Membership).filter(
        Membership.classroom_id == afx.active,
        Membership.user_id.in_([afx.student1, afx.student2]),
    ).delete(synchronize_session=False)

    base = datetime(2026, 12, 2, 10, 0, tzinfo=UTC)
    future_ts = datetime(2099, 1, 1, 10, 0, tzinfo=UTC)
    sess1 = AssistantSession(id="w-s1", user_id=afx.student1, classroom_id=afx.active, material_id=afx.mat1, created_at=base, messages=[])
    sess2 = AssistantSession(id="w-s2", user_id=afx.student2, classroom_id=afx.active, material_id=afx.mat1, created_at=base, messages=[])
    db.add_all([sess1, sess2])
    db.flush()
    db.add_all(
        [
            AssistantCall(
                id="w-c1",
                session_id=sess1.id,
                user_id=afx.student1,
                classroom_id=afx.active,
                created_at=base,
                trace={"message": "第一页疑问", "state": {"material_id": afx.mat1, "page_no": 1}},
            ),
            AssistantCall(
                id="w-c2",
                session_id=sess1.id,
                user_id=afx.student1,
                classroom_id=afx.active,
                created_at=base + timedelta(minutes=1),
                trace={"message": "第十五页疑问一", "state": {"material_id": afx.mat1, "page_no": 15}},
            ),
            AssistantCall(
                id="w-c3",
                session_id=sess2.id,
                user_id=afx.student2,
                classroom_id=afx.active,
                created_at=base + timedelta(minutes=2),
                trace={"message": "第十五页疑问二", "state": {"material_id": afx.mat1, "page_no": 15}},
            ),
            AssistantCall(
                id="w-future",
                session_id=sess1.id,
                user_id=afx.student1,
                classroom_id=afx.active,
                created_at=future_ts,
                trace={"message": "未来时间戳记录", "state": {"material_id": afx.mat1, "page_no": 2}},
            ),
        ]
    )
    db.commit()

    # P1-2: 2 withdrawn students asked, 1 enrolled student never asked -> asking=2, enrolled_asking=0, roster=1 (0% coverage, not 200%)
    ov = client.get(afx.url, params={"classroom_id": afx.active, "view": "overview"}, headers=teacher["headers"]).json()
    assert ov["summary"]["asking_students"] == 2
    assert ov["summary"]["enrolled_asking_students"] == 0
    assert ov["summary"]["roster_students"] == 1
    # P2-7: future timestamp must NOT be counted in recent_7d_questions (only 3 real calls)
    assert ov["summary"]["recent_7d_questions"] == 3

    # P2-7: inverted date range returns 422
    bad_range = client.get(
        afx.url,
        params={"view": "messages", "date_from": "2026-12-05", "date_to": "2026-12-01"},
        headers=teacher["headers"],
    )
    assert bad_range.status_code == 422

    # P2-3 & B-A02: view=pages supports page_no filter while preserving full page_histogram, plus all 4 sorts
    p_filtered = client.get(
        afx.url,
        params={"classroom_id": afx.active, "view": "pages", "material_id": afx.mat1, "page_no": 15},
        headers=teacher["headers"],
    ).json()
    assert [it["page_no"] for it in p_filtered["page_items"]["items"]] == [15]
    assert [pt["page_no"] for pt in p_filtered["page_histogram"]] == [1, 2, 15]

    for sort_val, expected_first in (("questions", 15), ("students", 15), ("page", 1), ("recent", 2)):
        sorted_pages = client.get(
            afx.url,
            params={"classroom_id": afx.active, "view": "pages", "material_id": afx.mat1, "sort": sort_val},
            headers=teacher["headers"],
        ).json()
        assert sorted_pages["page_items"]["items"][0]["page_no"] == expected_first


def test_messages_include_paired_assistant_reply_from_call_trace_and_history(
    client: TestClient, db: Session, afx: AssistantCourse, teacher: Account
) -> None:
    t1 = datetime(2026, 12, 2, 10, 0, tzinfo=UTC)
    t2 = datetime(2026, 12, 2, 10, 5, tzinfo=UTC)
    s_traced = AssistantSession(
        id="reply-traced",
        user_id=afx.student1,
        classroom_id=afx.active,
        material_id=afx.mat1,
        created_at=t1,
        messages=[
            {"role": "user", "content": "切片为什么左闭右开？"},
            {"role": "assistant", "content": "这样区间长度刚好等于右端点减左端点。", "status": "complete"},
            {"role": "user", "content": "历史未追踪的追问"},
            {"role": "assistant", "content": "历史会话中的助教回复内容。", "status": "complete"},
        ],
    )
    s_failed = AssistantSession(
        id="reply-failed",
        user_id=afx.student2,
        classroom_id=afx.active,
        material_id=afx.mat1,
        created_at=t2,
        messages=[
            {"role": "user", "content": "超时未回复的问题"},
            {"role": "assistant", "content": "", "status": "failed"},
        ],
    )
    db.add_all([s_traced, s_failed])
    db.flush()
    db.add_all(
        [
            AssistantCall(
                id="call-reply-1",
                session_id=s_traced.id,
                user_id=afx.student1,
                classroom_id=afx.active,
                status="complete",
                created_at=t1,
                trace={
                    "message": "切片为什么左闭右开？",
                    "reply": "左闭右开方便拼接和计算长度。",
                    "state": {"material_id": afx.mat1, "page_no": 4},
                },
            ),
            AssistantCall(
                id="call-reply-2",
                session_id=s_failed.id,
                user_id=afx.student2,
                classroom_id=afx.active,
                status="failed",
                created_at=t2,
                trace={
                    "message": "超时未回复的问题",
                    "state": {"material_id": afx.mat1, "page_no": 5},
                },
            ),
        ]
    )
    db.commit()

    res = client.get(
        afx.url,
        params={"classroom_id": afx.active, "view": "messages"},
        headers=teacher["headers"],
    )
    assert res.status_code == 200, res.text
    by_content = {m["content"]: m for m in res.json()["messages"]["items"]}
    assert by_content["切片为什么左闭右开？"]["reply"] == "左闭右开方便拼接和计算长度。"
    assert by_content["切片为什么左闭右开？"]["reply_status"] == "complete"
    assert by_content["历史未追踪的追问"]["reply"] == "历史会话中的助教回复内容。"
    assert by_content["历史未追踪的追问"]["reply_status"] == "complete"
    assert by_content["超时未回复的问题"]["reply"] is None
    assert by_content["超时未回复的问题"]["reply_status"] == "failed"
