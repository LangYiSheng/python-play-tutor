"""Resolve the same chapter state for access control, reports and learner navigation."""
from collections.abc import Collection, Mapping, Sequence
from collections import defaultdict
from typing import Any

from sqlalchemy import func, select

from app.assessment_grades import (
    assessment_answered,
    evaluate_assessment_summary,
    practice_completed,
    resolve_assessment_state,
)
from app.chapter_tasks.rules import reading_next_star_hint
from app.chapter_tasks.stars import open_chapters as open_chapters
from app.models import (
    Activity,
    Material,
    MaterialChapter,
    MaterialParticipation,
    PracticeRoundItem,
)

def material_item(row, material):
    return {"material_id": material.id, "title": material.title, "kind": material.kind,
            "task_role": row.task_role, "rule": row.rule, "order_index": row.order_index}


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
        qids, statuses_by_qid, locked = resolve_assessment_state(
            attempt_state,
            attempt_question_ids,
            attempt_submission_ids,
            fixed_qids,
            submission_status_by_id,
            binding_valid=binding_valid,
            submission_status_by_qid_sid=submission_status_by_qid_sid,
        )
        total = len(qids)
        if locked:
            summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=True)
            grading_status = summary["status"]
            complete = summary["completed"]
            handed_in = True
            current = len(attempt_answers or {}) if attempt_state == "submitted" else len(statuses_by_qid)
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
    return {
        "id": activity.id,
        "activity_id": activity.id,
        "title": activity.title,
        "kind": kind,
        "required": kind == "assessment" or activity.content.get("required", True),
        "completed": complete,
        "locked": False,
        "handed_in": handed_in,
        "grading_status": grading_status,
        "lock_reason": None,
        "current": current,
        "total": total,
        "unit": "题",
    }


def activity_task(db, user, room, activity):
    from app.chapter_tasks.stars import boss_result
    from app.practice_rounds import best_stars, latest, recovery_status
    task = evaluate_activity_task(activity)
    if activity.kind == "assessment":
        boss = boss_result(db, user.id, room.id, activity)
        return {**task, "task_role": "boss", "stars": None, "max_stars": None, "completed": boss["completed"],
                "handed_in": boss["handed_in"], "grading_status": boss["status"], "score": boss["score"],
                "reopened": boss["reopened"], "pending_amendment_count": boss["pending_amendment_count"], "current": boss["graded_count"], "total": boss["total"]}
    row = latest(db, user.id, room.id, activity.id)
    summary = None
    if row:
        recovery = recovery_status(db, user.id, room.id, activity)
        stars = recovery.current_best
        summary = {"round_id": row.id, "round_no": row.round_no, "status": row.status, "correct_count": row.correct_count,
                   "total_count": row.total_count, "wrong_count": db.scalar(select(func.count()).select_from(PracticeRoundItem)
                    .filter_by(round_id=row.id, status="wrong")), "can_weak_recovery": bool(recovery.can_raise_stars and row.status == "completed"),
                   "repairable_count": recovery.repairable_count if row.status == "completed" else 0}
    else:
        stars = best_stars(db, user.id, room.id, activity)
    hint = None
    if stars < 3:
        if task["kind"] == "programming":
            hint = "提交通过更多公开样例的程序"
        elif row and row.status == "in_progress":
            hint = "完成本轮剩余题目后结算星级"
        elif summary and summary["can_weak_recovery"]:
            hint = "完成薄弱点补星题，修复本轮错题"
        else:
            hint = "开启新一轮练习，按本轮正确率计星"
    return {**task, "task_role": "required" if task["required"] else "optional", "stars": stars, "max_stars": 3,
            "completed": stars >= 1, "current": stars, "total": 3, "unit": "星", "round_summary": summary,
            "next_star_hint": hint, "practice_mode": "knowledge" if activity.content.get("practice_rules") else "fixed"}


def activities_tasks_batch(db, user, room, activities, *, include_draft_answers=True):
    return [activity_task(db, user, room, a) for a in activities]


def chapter_state(db, user, room, chapter, *, include_draft_activities=False, bypass_locks=False):
    from app.chapter_tasks.stars import chapter_definitions, chapter_metrics
    links, activities = chapter_definitions(db, chapter, room.teacher_id, include_drafts=include_draft_activities)
    metrics, bests, bosses = chapter_metrics(db, user.id, room, chapter)
    tasks = []
    for link, material in links:
        evidence = db.get(MaterialParticipation, (user.id, room.id, chapter.id, material.id))
        from app.chapter_tasks.stars import reading_detail
        task = reading_detail(db, user, room, link, material, evidence.evidence if evidence else {})
        stars = max(task["stars"], bests.get(task["id"], 0))
        hint = reading_next_star_hint(task, stars, material.status)
        tasks.append({**task, "stars": stars, "completed": stars >= 1, "activity_id": None, "next_star_hint": hint})
    for a in activities:
        task = activity_task(db, user, room, a)
        draft = not a.content.get("published", True)
        if draft:
            task.update(draft_preview=True, required=False)
            if a.kind == "practice":
                task["task_role"] = "optional"
        if a.kind == "assessment" and not metrics["boss_unlocked"] and not task["handed_in"]:
            task.update(locked=not (draft or bypass_locks), lock_reason=f"本章还差 {metrics['threshold_stars'] - metrics['earned_stars']} 颗星解锁章节考试")
            if bypass_locks:
                task["demo_bypassed"] = True
        tasks.append(task)
    next_task = next((t for t in tasks if not t["locked"] and not t.get("draft_preview") and t.get("next_star_hint")), None)
    recommendation = None
    if next_task:
        npc = {"reading": "librarian", "objective": "professor", "programming": "coach", "assessment": "mayor"}[next_task["kind"]]
        recommendation = {"task_id": next_task["id"], "npc_key": npc, "text": next_task["next_star_hint"]}
    return {"id": chapter.id, "title": chapter.title, "order_index": chapter.order_index, "tasks": tasks, **metrics,
            "completed": metrics["chapter_cleared"], "preview_only": False, "next_star_recommendation": recommendation,
            "boss_summary": {"total": len(bosses), "submitted": sum(b["handed_in"] for b in bosses.values()),
                            "graded": sum(b["completed"] for b in bosses.values()), "attention": sum(b["status"] == "attention" for b in bosses.values()),
                            "reopened": sum(b["reopened"] for b in bosses.values())}}


def chapters_state_batch(db, user, room, chapters, *, include_draft_answers=True, include_draft_activities=False, bypass_locks=False):
    return [chapter_state(db, user, room, c, include_draft_activities=include_draft_activities, bypass_locks=bypass_locks)
            for c in chapters]


def pending_amendment(db, user_id, room, unlocked):
    from app.models import AssessmentAttempt, Chapter
    rows = db.execute(select(Chapter.id, Chapter.title, Activity.id, Activity.content,
                             AssessmentAttempt.question_ids, AssessmentAttempt.submission_ids)
                      .select_from(AssessmentAttempt).join(Activity).join(Chapter)
                      .where(AssessmentAttempt.user_id == user_id, AssessmentAttempt.classroom_id == room.id,
                             AssessmentAttempt.state == "reopened", Chapter.id.in_(unlocked),
                             Activity.course_instance_id == room.course_id, Activity.kind == "assessment",
                             Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id))
                      .order_by(Chapter.order_index, Chapter.id, Activity.id))
    pending = None
    for chapter_id, title, activity_id, content, qids, submissions in rows:
        if not content.get("published", True):
            continue
        if pending is None:
            pending = {"chapter_id": chapter_id, "chapter_title": title, "activity_ids": [], "pending_question_count": 0}
        if chapter_id != pending["chapter_id"]:
            break
        pending["activity_ids"].append(activity_id)
        pending["pending_question_count"] += len(set(qids) - submissions.keys())
    return pending


def classroom_chapters_state_batch(db, room, chapters, member_ids, *, submissions_rows):
    from app.chapter_tasks.stars import course_definitions
    from app.models import AssessmentAttempt, ChapterProgressState, TaskStarBest

    chapter_ids = [chapter.id for chapter in chapters]
    links, activities = course_definitions(db, chapter_ids, room.course_id, room.teacher_id)
    star_roles = defaultdict(dict)
    bosses = defaultdict(list)
    for link, material in links:
        star_roles[link.chapter_id][f"reading:{link.chapter_id}:{material.id}"] = link.task_role
    for activity in activities:
        if activity.kind == "assessment":
            bosses[activity.chapter_id].append(activity.id)
        else:
            star_roles[activity.chapter_id][activity.id] = "required" if activity.content.get("required", True) else "optional"
    stars = defaultdict(dict)
    for uid, cid, key, value in db.execute(select(TaskStarBest.user_id, TaskStarBest.chapter_id,
            TaskStarBest.task_key, TaskStarBest.best_stars).where(TaskStarBest.classroom_id == room.id,
            TaskStarBest.chapter_id.in_(chapter_ids))):
        if key in star_roles[cid]:
            stars[uid, cid][key] = value
    statuses = {(uid, aid, qid, sid): status for sid, uid, aid, qid, status, _ in submissions_rows}
    graded = defaultdict(set)
    for uid, aid, qids, bindings in db.execute(select(AssessmentAttempt.user_id, AssessmentAttempt.activity_id,
            AssessmentAttempt.question_ids, AssessmentAttempt.submission_ids).where(
            AssessmentAttempt.classroom_id == room.id, AssessmentAttempt.state == "submitted")):
        linked = {qid: statuses.get((uid, aid, qid, sid)) for qid, sid in bindings.items()}
        if evaluate_assessment_summary(qids, linked)["completed"]:
            graded[uid].add(aid)
    cleared = set(db.execute(select(ChapterProgressState.user_id, ChapterProgressState.chapter_id).where(
        ChapterProgressState.classroom_id == room.id, ChapterProgressState.chapter_cleared_at.is_not(None))).all())
    result = defaultdict(list)
    for chapter in chapters:
        cid = chapter.id
        required = list(star_roles[cid].values()).count("required")
        override = (chapter.content or {}).get("boss_star_threshold")
        threshold = 2 * required if override is None else min(override, required * 3)
        for uid in member_ids:
            bests = stars[uid, cid]
            completed_bosses = [aid in graded[uid] for aid in bosses[cid]]
            reached = all(completed_bosses) if completed_bosses else sum(bests.values()) >= threshold
            result[uid].append({"completed": (uid, cid) in cleared or reached,
                                "tasks": [{"completed": value > 0} for value in bests.values()]
                                         + [{"completed": value} for value in completed_bosses]})
    return result
