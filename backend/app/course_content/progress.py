"""Aggregate authorized classroom learner progress and evidence."""

from collections import Counter
from typing import Any, TypedDict

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, lazyload

from app.assessment_grades import evaluate_assessment_summary, resolve_assessment_state
from app.auth import as_utc
from app.chapter_tasks.service import (
    activities_tasks_batch,
    chapters_state_batch,
    classroom_chapters_state_batch,
    open_chapters,
)
from app.classrooms.access import own_classroom
from app.course_content.analytics_scope import formal_students
from app.course_content.learning import bound_activity_questions_batch
from app.models import (
    Activity,
    AssessmentAttempt,
    Chapter,
    Classroom,
    Material,
    MaterialParticipation,
    Membership,
    PracticeSession,
    Question,
    Submission,
    TownPreviewStudent,
    User,
)


class ClassroomProgress(TypedDict):
    members: list[dict[str, Any]]
    submissions: list[dict[str, Any]]
    error_distribution: Counter[str]


class StudentRecord(TypedDict):
    student: dict[str, Any]
    chapters: list[dict[str, Any]]
    assessments: list[dict[str, Any]]
    participation: list[dict[str, Any]]
    submissions: list[dict[str, Any]]


_CHUNK_SIZE = 400


def _chunks(seq, size: int = _CHUNK_SIZE):
    items = list(seq)
    for start in range(0, len(items), size):
        yield items[start : start + size]


def progress(classroom_id: int, db: Session, user: User) -> ClassroomProgress:
    room = own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    students_filter = formal_students()

    chapters = open_chapters(db, room)
    members = list(
        db.execute(
            select(User.id, User.name, User.student_id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.classroom_id == classroom_id,
                User.role == "student",
                User.id.not_in(select(TownPreviewStudent.student_user_id)),
            )
        ).all()
    )
    member_ids = [m.id for m in members]
    fb_source = Submission.feedback["source"].as_string()
    raw_sub_rows = list(
        db.execute(
            select(
                Submission.id,
                Submission.user_id,
                Submission.activity_id,
                Submission.question_id,
                Submission.status,
                Submission.created_at,
                fb_source,
            )
            .where(
                Submission.classroom_id == classroom_id,
                Submission.mode == "submit",
                Submission.user_id.in_(students_filter),
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ).all()
    )
    task_sub_rows = [(sid, uid, aid, qid, status, src) for sid, uid, aid, qid, status, _, src in raw_sub_rows]
    chapter_progress = classroom_chapters_state_batch(
        db, room, chapters, member_ids, submissions_rows=task_sub_rows
    )
    material_counts = dict(
        db.execute(
            select(MaterialParticipation.user_id, func.count())
            .where(
                MaterialParticipation.classroom_id == classroom_id,
                MaterialParticipation.user_id.in_(students_filter),
            )
            .group_by(MaterialParticipation.user_id)
        ).all()
    )
    formal_subs = list(reversed(raw_sub_rows))
    submission_counts = Counter(row[1] for row in formal_subs)
    distribution = Counter(row[4] for row in formal_subs)
    return {
        "members": [
            {
                "id": m.id,
                "name": m.name,
                "student_id": m.student_id,
                "completed_chapters": sum(c["completed"] for c in chapter_progress.get(m.id, ())),
                "completed_tasks": sum(t["completed"] for c in chapter_progress.get(m.id, ()) for t in c["tasks"]),
                "submissions": submission_counts[m.id],
                "records": material_counts.get(m.id, 0),
            }
            for m in members
        ],
        "submissions": [
            {
                "id": sid,
                "user_id": uid,
                "question_id": qid,
                "status": status,
                "created_at": as_utc(created_at).isoformat(),
            }
            for sid, uid, _, qid, status, created_at, _ in formal_subs
        ],
        "error_distribution": distribution,
    }


def student_record(classroom_id: int, student_id: int, db: Session, user: User) -> StudentRecord:
    own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    is_formal_member = db.scalar(
        select(Membership.user_id)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.classroom_id == classroom_id,
            Membership.user_id == student_id,
            User.role == "student",
            User.id.not_in(select(TownPreviewStudent.student_user_id)),
        )
    )
    if is_formal_member is None:
        raise HTTPException(404, "学生不在当前班级")
    return record_payload(classroom_id, student_id, db)


def participation_rows(db, room, student):
    records = []
    readings = (
        select(MaterialParticipation, Chapter.title, Material)
        .join(Chapter, Chapter.id == MaterialParticipation.chapter_id)
        .join(Material, Material.id == MaterialParticipation.material_id)
        .where(
            MaterialParticipation.classroom_id == room.id,
            MaterialParticipation.user_id == student.id,
            Chapter.course_instance_id == room.course_id,
            Material.course_instance_id == room.course_id,
        )
        .execution_options(include_deleted=True)
    )
    for entry, chapter, material in db.execute(readings):
        state = entry.evidence
        evidence = (
            {"watched_seconds": int(state.get("video", {}).get("watched_seconds", 0))}
            if material.kind == "video"
            else {"read_pages": len(set(state.get("pages", []))), "read_seconds": int(state.get("seconds", 0))}
        )
        records.append(
            {
                "id": f"reading:{entry.chapter_id}:{material.id}",
                "chapter": chapter,
                "title": material.title,
                "kind": "reading",
                "created_at": state.get("received_at"),
                **evidence,
            }
        )
    last_action: dict[str, str | None] = {}
    for model, timestamp in ((Submission, Submission.created_at), (AssessmentAttempt, AssessmentAttempt.updated_at)):
        for key, date in db.execute(
            select(model.activity_id, timestamp).where(model.user_id == student.id, model.classroom_id == room.id)
        ):
            iso = as_utc(date).isoformat()
            prev = last_action.get(key)
            last_action[key] = max(prev, iso) if prev else iso
    for key in db.scalars(
        select(PracticeSession.activity_id).where(
            PracticeSession.user_id == student.id, PracticeSession.classroom_id == room.id
        )
    ):
        last_action.setdefault(key, None)
    if last_action:
        act_rows = []
        for a_chunk in _chunks(last_action):
            act_rows.extend(
                db.execute(
                    select(Activity, Chapter.title)
                    .options(lazyload(Activity.resources))
                    .join(Chapter, Chapter.id == Activity.chapter_id)
                    .where(Activity.id.in_(a_chunk), Activity.course_instance_id == room.course_id)
                    .execution_options(include_deleted=True)
                ).all()
            )
        tasks = activities_tasks_batch(db, student, room, [act for act, _ in act_rows])
        for (activity, chapter), task in zip(act_rows, tasks, strict=True):
            records.append(
                {
                    "id": activity.id,
                    "chapter": chapter,
                    "title": activity.title,
                    "kind": task["kind"],
                    "current": task["current"],
                    "total": task["total"],
                    "created_at": last_action[activity.id],
                }
            )
    return sorted(records, key=lambda r: r["created_at"] or "", reverse=True)


def record_payload(classroom_id: int, student_id: int, db: Session) -> StudentRecord:
    room = db.get(Classroom, classroom_id)
    student = db.get(User, student_id)
    subs = list(
        db.scalars(
            select(Submission)
            .where(Submission.classroom_id == classroom_id, Submission.user_id == student_id)
            .order_by(Submission.created_at)
        )
    )
    qids = {s.question_id for s in subs}
    aids = {s.activity_id for s in subs}
    questions: dict[str, tuple[str, str]] = {}
    for q_chunk in _chunks(qids):
        for qid, title, kind in db.execute(
            select(Question.id, Question.title, Question.kind)
            .where(Question.id.in_(q_chunk))
            .execution_options(include_deleted=True)
        ):
            questions[qid] = (title, kind)
    activities: dict[str, str] = {}
    for a_chunk in _chunks(aids):
        for aid, title in db.execute(
            select(Activity.id, Activity.title)
            .where(Activity.id.in_(a_chunk))
            .execution_options(include_deleted=True)
        ):
            activities[aid] = title
    return {
        "student": {"id": student.id, "name": student.name, "student_id": student.student_id},
        "chapters": chapters_state_batch(db, student, room, open_chapters(db, room)),
        "assessments": student_assessments(db, classroom_id, student_id, room=room),
        "participation": participation_rows(db, room, student),
        "submissions": [
            {
                "id": s.id,
                "activity_id": s.activity_id,
                "activity_title": activities.get(s.activity_id),
                "question_id": s.question_id,
                "question_title": questions[s.question_id][0] if s.question_id in questions else s.question_id,
                "question_kind": questions[s.question_id][1] if s.question_id in questions else None,
                "mode": s.mode,
                "status": s.status,
                "answer": s.answer,
                "code": s.code,
                "feedback": s.feedback,
                "created_at": as_utc(s.created_at).isoformat(),
            }
            for s in subs
        ],
    }


def student_assessments(db: Session, classroom_id: int, student_id: int, *, room: Classroom | None = None):
    if room is None:
        room = db.get(Classroom, classroom_id)
    if room is None:
        return []
    attempt_rows = list(
        db.execute(
            select(
                AssessmentAttempt.id,
                AssessmentAttempt.state,
                AssessmentAttempt.question_ids,
                AssessmentAttempt.submission_ids,
                AssessmentAttempt.submitted_at,
                Activity,
                Chapter.title.label("chapter_title"),
            )
            .options(lazyload(Activity.resources))
            .join(Activity, Activity.id == AssessmentAttempt.activity_id)
            .outerjoin(Chapter, Chapter.id == Activity.chapter_id)
            .where(
                AssessmentAttempt.classroom_id == classroom_id,
                AssessmentAttempt.user_id == student_id,
                Activity.course_instance_id == room.course_id,
                Activity.kind == "assessment",
                Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
                Chapter.id.is_(None) | Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            )
            .order_by(AssessmentAttempt.created_at, Activity.id)
            .execution_options(include_deleted=True)
        ).all()
    )

    fb_source = Submission.feedback["source"].as_string()
    sub_rows = list(
        db.execute(
            select(
                Submission.id,
                Submission.activity_id,
                Submission.question_id,
                Submission.status,
                fb_source,
                Activity,
                Chapter.title.label("chapter_title"),
                Chapter.order_index.label("chapter_order"),
            )
            .options(lazyload(Activity.resources))
            .join(Activity, Activity.id == Submission.activity_id)
            .outerjoin(Chapter, Chapter.id == Activity.chapter_id)
            .where(
                Submission.classroom_id == classroom_id,
                Submission.user_id == student_id,
                Submission.mode == "submit",
                Activity.course_instance_id == room.course_id,
                Activity.kind == "assessment",
                Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
                Chapter.id.is_(None) | Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
            .execution_options(include_deleted=True)
        ).all()
    )

    sub_status_by_aid_qid_sid: dict[str, dict[tuple[str, str], str]] = {}
    legacy_status_by_aid: dict[str, dict[str, str]] = {}
    legacy_only_activities: dict[str, tuple[Activity, str | None, int]] = {}
    attempted_aids = {row[5].id for row in attempt_rows}

    for sid, aid, qid, status, source, act_obj, ch_title, ch_order in sub_rows:
        if source == "browser_practice":
            continue
        sub_status_by_aid_qid_sid.setdefault(aid, {})[(qid, sid)] = status
        legacy_status_by_aid.setdefault(aid, {}).setdefault(qid, status)
        if aid not in attempted_aids and aid not in legacy_only_activities:
            legacy_only_activities[aid] = (act_obj, ch_title, ch_order if ch_order is not None else 0)

    ordered_entries: list[tuple[str, str | None, list | None, dict | None, Any, Activity, str | None]] = [
        (row[0], row[1], row[2], row[3], row[4], row[5], row[6]) for row in attempt_rows
    ]
    for aid, (act_obj, ch_title, _) in sorted(
        legacy_only_activities.items(),
        key=lambda item: (item[1][2], item[1][0].title, item[0]),
    ):
        ordered_entries.append((f"legacy:{aid}", None, None, None, None, act_obj, ch_title))

    if not ordered_entries:
        return []

    need_binding_acts = [
        entry[5] for entry in ordered_entries if entry[1] not in {"submitted", "legacy"}
    ]
    fixed_qids_by_aid, binding_valid_by_aid = bound_activity_questions_batch(
        db, need_binding_acts, course_id=room.course_id, teacher_id=room.teacher_id
    )

    assessments = []
    for row_id, att_state, att_qids, att_sids, submitted_at, act_obj, ch_title in ordered_entries:
        aid = act_obj.id
        fixed_qids = fixed_qids_by_aid.get(aid, [])
        qids, statuses_by_qid, locked, _ = resolve_assessment_state(
            att_state,
            att_qids,
            att_sids,
            fixed_qids,
            {},
            legacy_status_by_aid.get(aid, {}),
            binding_valid=binding_valid_by_aid.get(aid, True),
            submission_status_by_qid_sid=sub_status_by_aid_qid_sid.get(aid, {}),
        )
        summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=locked)
        assessments.append(
            {
                "id": row_id,
                "activity_id": aid,
                "activity_title": act_obj.title,
                "chapter_title": ch_title,
                "submitted_at": as_utc(submitted_at).isoformat() if submitted_at else None,
                "status": summary["status"],
                "score": summary["score"],
                "max_score": summary["max_score"],
                "correct_count": summary["correct_count"],
                "total": summary["total"],
            }
        )
    return assessments
