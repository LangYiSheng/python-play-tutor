"""Resolve the same chapter state for access control, reports and learner navigation."""
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from datetime import datetime
from types import SimpleNamespace
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import lazyload

from app.assessment_grades import (
    ACCEPTED,
    assessment_answered,
    evaluate_assessment_summary,
    practice_completed,
    resolve_assessment_state,
)
from app.auth import as_utc
from app.chapter_tasks.rules import reading_task
from app.course_content.learning import bound_activity_questions_batch
from app.models import (
    Activity,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    Material,
    MaterialChapter,
    MaterialParticipation,
    PracticeSession,
    Question,
    Submission,
    now,
)

_CHUNK_SIZE = 350


def _chunks(seq: Sequence[Any], size: int = _CHUNK_SIZE):
    for start in range(0, len(seq), size):
        yield seq[start : start + size]


def chapter_materials(chapter, teacher_id):
    return (
        select(MaterialChapter, Material)
        .join(Material, Material.id == MaterialChapter.material_id)
        .where(
            MaterialChapter.chapter_id == chapter.id,
            Material.course_instance_id == chapter.course_instance_id,
            Material.owner_id.is_(None) | (Material.owner_id == teacher_id),
        )
        .order_by(MaterialChapter.order_index, Material.id)
    )


def open_chapters(db, room, *, current_time: datetime | None = None):
    check_time = as_utc(current_time) if current_time is not None else now()
    rows = db.execute(
        select(Chapter, ChapterRelease.opens_at)
        .join(ChapterRelease, ChapterRelease.chapter_id == Chapter.id)
        .where(
            Chapter.course_instance_id == room.course_id,
            ChapterRelease.classroom_id == room.id,
            Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            ChapterRelease.status == "published",
        )
        .order_by(Chapter.order_index)
    ).all()
    return [chapter for chapter, opens_at in rows if opens_at is None or as_utc(opens_at) <= check_time]


def evaluate_activity_task(
    activity: Activity,
    *,
    fixed_qids: Sequence[str] = (),
    binding_valid: bool = True,
    accepted_qids: Collection[str] = (),
    session_items: Sequence[Mapping[str, Any]] | None = None,
    attempt_state: str | None = None,
    attempt_question_ids: Sequence[str] | None = None,
    attempt_answers: Mapping[str, Any] | None = None,
    attempt_submission_ids: Mapping[str, str] | None = None,
    submission_status_by_id: Mapping[str, str | None] = {},
    submission_status_by_qid_sid: Mapping[tuple[str, str], str | None] | None = None,
    legacy_status_by_qid: Mapping[str, str | None] = {},
    draft_questions_by_id: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    kind = activity.content.get("practice_kind", "objective") if activity.kind == "practice" else "assessment"
    complete = handed_in = False
    grading_status = None
    rules = activity.content.get("practice_rules") if kind != "assessment" else None
    if rules:
        items = session_items or ()
        goals = rules.get("goals", ())
        total = len(items) or sum(max(g["total"], sum(g.get("by_kind", {}).values())) for g in goals)
        current = sum(1 for item in items if item.get("status") == "accepted")
        complete = practice_completed(rules, items, (), ())
    elif kind == "assessment":
        qids, statuses_by_qid, locked, _ = resolve_assessment_state(
            attempt_state,
            attempt_question_ids,
            attempt_submission_ids,
            fixed_qids,
            submission_status_by_id,
            legacy_status_by_qid,
            binding_valid=binding_valid,
            submission_status_by_qid_sid=submission_status_by_qid_sid,
        )
        total = len(qids)
        if locked:
            summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=True)
            grading_status = summary["status"]
            complete = summary["completed"]
            handed_in = True
            current = len(attempt_answers or {}) if attempt_state in {"submitted", "legacy"} else len(statuses_by_qid)
        else:
            current = 0
            if attempt_state == "draft" and attempt_answers and draft_questions_by_id:
                qset = set(qids)
                for qid, entry in attempt_answers.items():
                    if qid in qset and (q := draft_questions_by_id.get(qid)) is not None:
                        if assessment_answered(q, entry.get("answer"), entry.get("code")):
                            current += 1
    else:
        accepted = accepted_qids if isinstance(accepted_qids, (set, frozenset)) else set(accepted_qids)
        total = len(fixed_qids)
        current = sum(1 for qid in fixed_qids if qid in accepted)
        complete = bool(total) and binding_valid and current == total
    published = activity.content.get("published", True) is not False
    return {
        "id": activity.id,
        "activity_id": activity.id,
        "title": activity.title,
        "kind": kind,
        "required": False if not published else (kind == "assessment" or activity.content.get("required", True)),
        "completed": complete,
        "locked": False,
        "handed_in": handed_in,
        "grading_status": grading_status,
        "lock_reason": None,
        "current": current,
        "total": total,
        "unit": "题",
        **({"draft_preview": True} if not published else {}),
    }


def activities_tasks_batch(
    db,
    user,
    room,
    activities: Sequence[Activity],
    *,
    include_draft_answers: bool = True,
) -> list[dict[str, Any]]:
    if not activities:
        return []
    rule_ids: list[str] = []
    fixed_acts: list[Activity] = []
    assessment_ids: list[str] = []
    fixed_practice_ids: list[str] = []
    for act in activities:
        is_assessment = act.kind != "practice"
        if not is_assessment and act.content.get("practice_rules"):
            rule_ids.append(act.id)
        else:
            fixed_acts.append(act)
            if is_assessment:
                assessment_ids.append(act.id)
            else:
                fixed_practice_ids.append(act.id)

    sessions_by_aid: dict[str, list] = {}
    for r_chunk in _chunks(rule_ids):
        for aid, items in db.execute(
            select(PracticeSession.activity_id, PracticeSession.items).where(
                PracticeSession.user_id == user.id,
                PracticeSession.classroom_id == room.id,
                PracticeSession.activity_id.in_(r_chunk),
            )
        ):
            sessions_by_aid[aid] = items

    fixed_qids_by_aid, binding_valid_by_aid = bound_activity_questions_batch(
        db, fixed_acts, course_id=room.course_id, teacher_id=room.teacher_id
    )

    attempts_by_aid: dict[str, SimpleNamespace] = {}
    if include_draft_answers:
        for a_chunk in _chunks(assessment_ids):
            for aid, state, qids, answers, sub_ids in db.execute(
                select(
                    AssessmentAttempt.activity_id,
                    AssessmentAttempt.state,
                    AssessmentAttempt.question_ids,
                    AssessmentAttempt.answers,
                    AssessmentAttempt.submission_ids,
                ).where(
                    AssessmentAttempt.user_id == user.id,
                    AssessmentAttempt.classroom_id == room.id,
                    AssessmentAttempt.activity_id.in_(a_chunk),
                )
            ):
                attempts_by_aid[aid] = SimpleNamespace(
                    state=state, question_ids=qids, answers=answers, submission_ids=sub_ids
                )
    else:
        for a_chunk in _chunks(assessment_ids):
            for aid, state, qids, sub_ids in db.execute(
                select(
                    AssessmentAttempt.activity_id,
                    AssessmentAttempt.state,
                    AssessmentAttempt.question_ids,
                    AssessmentAttempt.submission_ids,
                ).where(
                    AssessmentAttempt.user_id == user.id,
                    AssessmentAttempt.classroom_id == room.id,
                    AssessmentAttempt.activity_id.in_(a_chunk),
                )
            ):
                attempts_by_aid[aid] = SimpleNamespace(
                    state=state, question_ids=qids, answers=None, submission_ids=sub_ids
                )

    sub_activity_ids = [*fixed_practice_ids, *assessment_ids]
    sub_status_by_aid: dict[str, dict[str, str]] = defaultdict(dict)
    sub_status_by_aid_qid_sid: dict[str, dict[tuple[str, str], str]] = defaultdict(dict)
    legacy_status_by_aid: dict[str, dict[str, str]] = defaultdict(dict)
    accepted_by_aid: dict[str, set[str]] = defaultdict(set)
    if sub_activity_ids:
        fb_source = Submission.feedback["source"].as_string()
        for s_chunk in _chunks(sub_activity_ids):
            for sid, aid, qid, status, source in db.execute(
                select(Submission.id, Submission.activity_id, Submission.question_id, Submission.status, fb_source)
                .where(
                    Submission.user_id == user.id,
                    Submission.classroom_id == room.id,
                    Submission.activity_id.in_(s_chunk),
                    Submission.mode == "submit",
                )
                .order_by(Submission.created_at.desc(), Submission.id.desc())
            ):
                if status in ACCEPTED:
                    accepted_by_aid[aid].add(qid)
                if source != "browser_practice":
                    sub_status_by_aid[aid][sid] = status
                    sub_status_by_aid_qid_sid[aid][(qid, sid)] = status
                    legacy_status_by_aid[aid].setdefault(qid, status)

    draft_qids: set[str] = set()
    for aid in assessment_ids:
        att = attempts_by_aid.get(aid)
        if att and att.state == "draft" and att.answers:
            qset = set(fixed_qids_by_aid[aid])
            draft_qids.update(qset.intersection(att.answers))
    draft_questions_by_id: dict[str, SimpleNamespace] = {}
    for d_chunk in _chunks(list(draft_qids)):
        for qid, q_kind, q_options, q_starter in db.execute(
            select(Question.id, Question.kind, Question.options, Question.starter_code).where(
                Question.id.in_(d_chunk),
                Question.deleted_at.is_(None),
            )
        ):
            draft_questions_by_id[qid] = SimpleNamespace(
                id=qid, kind=q_kind, options=q_options, starter_code=q_starter
            )

    out: list[dict[str, Any]] = []
    for act in activities:
        att = attempts_by_aid.get(act.id)
        out.append(
            evaluate_activity_task(
                act,
                fixed_qids=fixed_qids_by_aid[act.id],
                binding_valid=binding_valid_by_aid.get(act.id, True),
                accepted_qids=accepted_by_aid[act.id],
                session_items=sessions_by_aid.get(act.id),
                attempt_state=att.state if att else None,
                attempt_question_ids=att.question_ids if att else None,
                attempt_answers=att.answers if att else None,
                attempt_submission_ids=att.submission_ids if att else None,
                submission_status_by_id=sub_status_by_aid[act.id],
                submission_status_by_qid_sid=sub_status_by_aid_qid_sid[act.id],
                legacy_status_by_qid=legacy_status_by_aid[act.id],
                draft_questions_by_id=draft_questions_by_id,
            )
        )
    return out


def activity_task(db, user, room, activity):
    return activities_tasks_batch(db, user, room, [activity])[0]


def _assemble_chapter_state(
    chapter: Chapter,
    materials: Sequence[tuple[MaterialChapter, Material]],
    reading_evidence_by_mid: Mapping[int, dict],
    ordered_activities: Sequence[Activity],
    tasks_by_aid: Mapping[str, dict[str, Any]],
    *,
    bypass_locks: bool = False,
) -> dict[str, Any]:
    tasks = [reading_task(link, material, reading_evidence_by_mid.get(material.id, {})) for link, material in materials]
    readings_pending = any(t["required"] and not t["completed"] for t in tasks)
    practice_pending = False
    for activity in ordered_activities:
        task = dict(tasks_by_aid[activity.id])
        is_draft_preview = bool(task.get("draft_preview"))
        if not task["completed"] and not task["handed_in"]:
            reason = "请先完成本章必读资料" if readings_pending else None
            if not reason and practice_pending and task["kind"] == "assessment":
                reason = "请先完成本章必做练习"
            if bypass_locks or is_draft_preview:
                task.update(locked=False, lock_reason=reason, **({"demo_bypassed": True} if bypass_locks and reason else {}))
            else:
                task.update(locked=bool(reason), lock_reason=reason)
        if not is_draft_preview and task["kind"] != "assessment" and task["required"] and not task["completed"]:
            practice_pending = True
        tasks.append(task)
    return {
        "id": chapter.id,
        "title": chapter.title,
        "order_index": chapter.order_index,
        "tasks": tasks,
        "completed": bool(tasks) and all(t["completed"] for t in tasks if t["required"]),
    }


def _load_chapter_definitions(db, room, chapter_ids: Sequence[int], *, include_draft_activities: bool = False):
    materials_by_chapter: dict[int, list[tuple[MaterialChapter, Material]]] = defaultdict(list)
    for link, material in db.execute(
        select(MaterialChapter, Material)
        .join(Material, Material.id == MaterialChapter.material_id)
        .where(
            MaterialChapter.chapter_id.in_(chapter_ids),
            Material.course_instance_id == room.course_id,
            Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
        )
        .order_by(MaterialChapter.chapter_id, MaterialChapter.order_index, Material.id)
    ):
        materials_by_chapter[link.chapter_id].append((link, material))

    raw_activities = list(
        db.scalars(
            select(Activity)
            .options(lazyload(Activity.resources))
            .where(
                Activity.chapter_id.in_(chapter_ids),
                Activity.course_instance_id == room.course_id,
                Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
                Activity.kind.in_(("practice", "assessment")),
            )
        )
    )

    by_chapter: dict[int, list[Activity]] = defaultdict(list)
    for act in raw_activities:
        if include_draft_activities or act.content.get("published", True):
            by_chapter[act.chapter_id].append(act)
    for cid, acts in by_chapter.items():
        acts.sort(key=lambda a: (a.kind == "assessment", a.content.get("published", True) is False, a.content.get("order_index", 0), a.id))
    return materials_by_chapter, by_chapter


def chapters_state_batch(
    db,
    user,
    room,
    chapters: Sequence[Chapter],
    *,
    include_draft_answers: bool = True,
    include_draft_activities: bool = False,
    bypass_locks: bool = False,
) -> list[dict[str, Any]]:
    if not chapters:
        return []
    chapter_ids = [chapter.id for chapter in chapters]
    materials_by_chapter, activities_by_chapter = _load_chapter_definitions(
        db, room, chapter_ids, include_draft_activities=include_draft_activities
    )

    reading_by_chapter: dict[int, dict[int, dict]] = defaultdict(dict)
    if materials_by_chapter:
        for mp in db.scalars(
            select(MaterialParticipation).where(
                MaterialParticipation.user_id == user.id,
                MaterialParticipation.classroom_id == room.id,
                MaterialParticipation.chapter_id.in_(list(materials_by_chapter)),
            )
        ):
            reading_by_chapter[mp.chapter_id][mp.material_id] = mp.evidence

    all_activities = [act for cid in chapter_ids for act in activities_by_chapter[cid]]
    tasks_list = activities_tasks_batch(
        db, user, room, all_activities, include_draft_answers=include_draft_answers
    )
    tasks_by_aid = {act.id: task for act, task in zip(all_activities, tasks_list, strict=True)}

    return [
        _assemble_chapter_state(
            chapter,
            materials_by_chapter[chapter.id],
            reading_by_chapter[chapter.id],
            activities_by_chapter[chapter.id],
            tasks_by_aid,
            bypass_locks=bypass_locks,
        )
        for chapter in chapters
    ]


def chapter_state(db, user, room, chapter, *, include_draft_activities: bool = False, bypass_locks: bool = False):
    return chapters_state_batch(
        db,
        user,
        room,
        [chapter],
        include_draft_activities=include_draft_activities,
        bypass_locks=bypass_locks,
    )[0]


def first_incomplete_prerequisite_chapter(
    db,
    user,
    room,
    prereq_chapters: Sequence[Chapter],
) -> int | None:
    """Return the earliest prerequisite chapter index with an incomplete required task, or None."""
    if not prereq_chapters:
        return None
    idx_by_cid = {c.id: idx for idx, c in enumerate(prereq_chapters)}
    prereq_ids = list(idx_by_cid)
    earliest_blocker: int | None = None

    for c_chunk in _chunks(prereq_ids):
        for link, material, evidence in db.execute(
            select(MaterialChapter, Material, MaterialParticipation.evidence)
            .join(Material, Material.id == MaterialChapter.material_id)
            .outerjoin(
                MaterialParticipation,
                (MaterialParticipation.user_id == user.id)
                & (MaterialParticipation.classroom_id == room.id)
                & (MaterialParticipation.chapter_id == MaterialChapter.chapter_id)
                & (MaterialParticipation.material_id == Material.id),
            )
            .where(
                MaterialChapter.chapter_id.in_(c_chunk),
                MaterialChapter.required.is_(True),
                Material.course_instance_id == room.course_id,
                Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
            )
        ):
            idx = idx_by_cid[link.chapter_id]
            if earliest_blocker is not None and idx >= earliest_blocker:
                continue
            if not reading_task(link, material, evidence or {})["completed"]:
                earliest_blocker = idx if earliest_blocker is None else min(earliest_blocker, idx)
    if earliest_blocker == 0:
        return 0

    check_ids = [c.id for c in prereq_chapters[:earliest_blocker]] if earliest_blocker is not None else prereq_ids
    req_acts: list[Activity] = []
    sessions_by_aid: dict[str, list] = {}
    attempts_by_aid: dict[str, SimpleNamespace] = {}
    for c_chunk in _chunks(check_ids):
        for act, sess_items, att_state, att_qids, att_sids in db.execute(
            select(
                Activity,
                PracticeSession.items,
                AssessmentAttempt.state,
                AssessmentAttempt.question_ids,
                AssessmentAttempt.submission_ids,
            )
            .options(lazyload(Activity.resources))
            .outerjoin(
                PracticeSession,
                (PracticeSession.user_id == user.id)
                & (PracticeSession.classroom_id == room.id)
                & (PracticeSession.activity_id == Activity.id),
            )
            .outerjoin(
                AssessmentAttempt,
                (AssessmentAttempt.user_id == user.id)
                & (AssessmentAttempt.classroom_id == room.id)
                & (AssessmentAttempt.activity_id == Activity.id),
            )
            .where(
                Activity.chapter_id.in_(c_chunk),
                Activity.course_instance_id == room.course_id,
                Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
                Activity.kind.in_(("practice", "assessment")),
            )
        ):
            if not act.content.get("published", True):
                continue
            if not (act.kind == "assessment" or act.content.get("required", True)):
                continue
            req_acts.append(act)
            if sess_items is not None:
                sessions_by_aid[act.id] = sess_items
            if att_state is not None:
                attempts_by_aid[act.id] = SimpleNamespace(
                    state=att_state, question_ids=att_qids, submission_ids=att_sids
                )

    if not req_acts:
        return earliest_blocker

    pending_eval_acts: list[Activity] = []
    for act in req_acts:
        idx = idx_by_cid[act.chapter_id]
        if earliest_blocker is not None and idx >= earliest_blocker:
            continue
        if act.kind == "practice" and act.content.get("practice_rules"):
            if not practice_completed(act.content["practice_rules"], sessions_by_aid.get(act.id), (), ()):
                earliest_blocker = idx if earliest_blocker is None else min(earliest_blocker, idx)
        else:
            pending_eval_acts.append(act)

    if earliest_blocker == 0 or not pending_eval_acts:
        return earliest_blocker

    pending_eval_acts = [
        act for act in pending_eval_acts if earliest_blocker is None or idx_by_cid[act.chapter_id] < earliest_blocker
    ]
    if not pending_eval_acts:
        return earliest_blocker

    need_binding_acts = [
        act
        for act in pending_eval_acts
        if act.kind == "practice"
        or (attempts_by_aid.get(act.id) is None or attempts_by_aid[act.id].state not in {"submitted", "legacy"})
    ]
    fixed_qids_by_aid, binding_valid_by_aid = bound_activity_questions_batch(
        db, need_binding_acts, course_id=room.course_id, teacher_id=room.teacher_id
    )

    sub_act_ids = [act.id for act in pending_eval_acts]
    sub_status_by_aid: dict[str, dict[str, str]] = defaultdict(dict)
    sub_status_by_aid_qid_sid: dict[str, dict[tuple[str, str], str]] = defaultdict(dict)
    legacy_status_by_aid: dict[str, dict[str, str]] = defaultdict(dict)
    accepted_by_aid: dict[str, set[str]] = defaultdict(set)
    fb_source = Submission.feedback["source"].as_string()
    for s_chunk in _chunks(sub_act_ids):
        for sid, aid, qid, status, source in db.execute(
            select(Submission.id, Submission.activity_id, Submission.question_id, Submission.status, fb_source)
            .where(
                Submission.user_id == user.id,
                Submission.classroom_id == room.id,
                Submission.activity_id.in_(s_chunk),
                Submission.mode == "submit",
            )
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ):
            if status in ACCEPTED:
                accepted_by_aid[aid].add(qid)
            if source != "browser_practice":
                sub_status_by_aid[aid][sid] = status
                sub_status_by_aid_qid_sid[aid][(qid, sid)] = status
                legacy_status_by_aid[aid].setdefault(qid, status)

    for act in pending_eval_acts:
        idx = idx_by_cid[act.chapter_id]
        if earliest_blocker is not None and idx >= earliest_blocker:
            continue
        att = attempts_by_aid.get(act.id)
        task = evaluate_activity_task(
            act,
            fixed_qids=fixed_qids_by_aid.get(act.id, ()),
            binding_valid=binding_valid_by_aid.get(act.id, True),
            accepted_qids=accepted_by_aid[act.id],
            attempt_state=att.state if att else None,
            attempt_question_ids=att.question_ids if att else None,
            attempt_submission_ids=att.submission_ids if att else None,
            submission_status_by_id=sub_status_by_aid[act.id],
            submission_status_by_qid_sid=sub_status_by_aid_qid_sid[act.id],
            legacy_status_by_qid=legacy_status_by_aid[act.id],
        )
        if not task["completed"]:
            earliest_blocker = idx if earliest_blocker is None else min(earliest_blocker, idx)

    return earliest_blocker


def classroom_chapters_state_batch(
    db,
    room,
    chapters: Sequence[Chapter],
    member_ids: Sequence[int],
    *,
    submissions_rows: Sequence[tuple[str, int, str, str, str, str | None]] | None = None,
) -> dict[int, list[dict[str, Any]]]:
    """Batch-compute chapter states for every member of a classroom with chunked IN predicates."""
    if not member_ids:
        return {}
    if not chapters:
        return {uid: [] for uid in member_ids}

    chapter_ids = [c.id for c in chapters]
    member_list = list(member_ids)
    member_set = set(member_list)
    materials_by_chapter, activities_by_chapter = _load_chapter_definitions(db, room, chapter_ids)

    reading_by_user_chapter: dict[tuple[int, int], dict[int, dict]] = defaultdict(dict)
    if materials_by_chapter:
        mat_chapter_ids = list(materials_by_chapter)
        for c_chunk in _chunks(mat_chapter_ids):
            for m_chunk in _chunks(member_list):
                for mp in db.scalars(
                    select(MaterialParticipation).where(
                        MaterialParticipation.classroom_id == room.id,
                        MaterialParticipation.chapter_id.in_(c_chunk),
                        MaterialParticipation.user_id.in_(m_chunk),
                    )
                ):
                    reading_by_user_chapter[(mp.user_id, mp.chapter_id)][mp.material_id] = mp.evidence

    all_activities = [act for cid in chapter_ids for act in activities_by_chapter[cid]]
    rule_ids = [a.id for a in all_activities if a.kind == "practice" and a.content.get("practice_rules")]
    fixed_acts = [a for a in all_activities if not (a.kind == "practice" and a.content.get("practice_rules"))]
    assessment_ids = [a.id for a in all_activities if a.kind != "practice"]
    fixed_practice_ids = [a.id for a in all_activities if a.kind == "practice" and not a.content.get("practice_rules")]

    sessions_by_key: dict[tuple[int, str], list] = {}
    for r_chunk in _chunks(rule_ids):
        for m_chunk in _chunks(member_list):
            for uid, aid, items in db.execute(
                select(PracticeSession.user_id, PracticeSession.activity_id, PracticeSession.items).where(
                    PracticeSession.classroom_id == room.id,
                    PracticeSession.activity_id.in_(r_chunk),
                    PracticeSession.user_id.in_(m_chunk),
                )
            ):
                sessions_by_key[(uid, aid)] = items

    fixed_qids_by_aid, binding_valid_by_aid = bound_activity_questions_batch(
        db, fixed_acts, course_id=room.course_id, teacher_id=room.teacher_id
    )

    attempts_by_key: dict[tuple[int, str], SimpleNamespace] = {}
    for a_chunk in _chunks(assessment_ids):
        for m_chunk in _chunks(member_list):
            for uid, aid, state, qids, sub_ids in db.execute(
                select(
                    AssessmentAttempt.user_id,
                    AssessmentAttempt.activity_id,
                    AssessmentAttempt.state,
                    AssessmentAttempt.question_ids,
                    AssessmentAttempt.submission_ids,
                ).where(
                    AssessmentAttempt.classroom_id == room.id,
                    AssessmentAttempt.activity_id.in_(a_chunk),
                    AssessmentAttempt.user_id.in_(m_chunk),
                )
            ):
                attempts_by_key[(uid, aid)] = SimpleNamespace(
                    state=state, question_ids=qids, submission_ids=sub_ids
                )

    sub_status_by_key: dict[tuple[int, str], dict[str, str]] = defaultdict(dict)
    sub_status_by_qid_sid_key: dict[tuple[int, str], dict[tuple[str, str], str]] = defaultdict(dict)
    legacy_status_by_key: dict[tuple[int, str], dict[str, str]] = defaultdict(dict)
    accepted_by_key: dict[tuple[int, str], set[str]] = defaultdict(set)
    sub_activity_list = [*fixed_practice_ids, *assessment_ids]
    sub_activity_set = set(sub_activity_list)
    if sub_activity_set:
        if submissions_rows is not None:
            rows_iter = submissions_rows
        else:
            fb_source = Submission.feedback["source"].as_string()
            fetched_rows = []
            for s_chunk in _chunks(sub_activity_list):
                for m_chunk in _chunks(member_list):
                    fetched_rows.extend(
                        db.execute(
                            select(
                                Submission.id,
                                Submission.user_id,
                                Submission.activity_id,
                                Submission.question_id,
                                Submission.status,
                                fb_source,
                            )
                            .where(
                                Submission.classroom_id == room.id,
                                Submission.activity_id.in_(s_chunk),
                                Submission.user_id.in_(m_chunk),
                                Submission.mode == "submit",
                            )
                            .order_by(Submission.created_at.desc(), Submission.id.desc())
                        ).all()
                    )
            rows_iter = fetched_rows
        for sid, uid, aid, qid, status, source in rows_iter:
            if uid not in member_set or aid not in sub_activity_set:
                continue
            key = (uid, aid)
            if status in ACCEPTED:
                accepted_by_key[key].add(qid)
            if source != "browser_practice":
                sub_status_by_key[key][sid] = status
                sub_status_by_qid_sid_key[key][(qid, sid)] = status
                legacy_status_by_key[key].setdefault(qid, status)

    result: dict[int, list[dict[str, Any]]] = {}
    for uid in member_list:
        tasks_by_aid: dict[str, dict[str, Any]] = {}
        for act in all_activities:
            key = (uid, act.id)
            att = attempts_by_key.get(key)
            tasks_by_aid[act.id] = evaluate_activity_task(
                act,
                fixed_qids=fixed_qids_by_aid[act.id],
                binding_valid=binding_valid_by_aid.get(act.id, True),
                accepted_qids=accepted_by_key[key],
                session_items=sessions_by_key.get(key),
                attempt_state=att.state if att else None,
                attempt_question_ids=att.question_ids if att else None,
                attempt_answers=None,
                attempt_submission_ids=att.submission_ids if att else None,
                submission_status_by_id=sub_status_by_key[key],
                submission_status_by_qid_sid=sub_status_by_qid_sid_key[key],
                legacy_status_by_qid=legacy_status_by_key[key],
            )
        result[uid] = [
            _assemble_chapter_state(
                chapter,
                materials_by_chapter[chapter.id],
                reading_by_user_chapter[(uid, chapter.id)],
                activities_by_chapter[chapter.id],
                tasks_by_aid,
            )
            for chapter in chapters
        ]
    return result
