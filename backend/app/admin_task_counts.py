"""Count required tasks using only the evidence needed for the global dashboard."""
from collections import defaultdict

from sqlalchemy import select

from .assessment_grades import evaluate_assessment_summary
from .auth import as_utc
from .chapter_tasks.rules import reading_ratio, reading_task
from .chapter_tasks.stars import chapter_reading_quiz_slots
from .course_content.analytics_scope import formal_students
from .models import (
    Activity, ActivityQuestion, AssessmentAttempt, Chapter, ChapterRelease, Classroom, CourseInstance,
    Material, MaterialChapter, MaterialParticipation, Membership, Submission, TaskStarBest, now,
)


def _required_tasks(db, chapter_ids):
    required, bosses = defaultdict(set), defaultdict(set)
    links = (
        select(MaterialChapter.chapter_id, Material.id)
        .join(Material, Material.id == MaterialChapter.material_id)
        .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
        .join(CourseInstance, Chapter.course_instance_id == CourseInstance.id)
        .where(MaterialChapter.chapter_id.in_(chapter_ids), MaterialChapter.task_role == "required",
               Material.course_instance_id == Chapter.course_instance_id, Material.deleted_at.is_(None),
               Material.owner_id.is_(None) | (Material.owner_id == CourseInstance.teacher_id),
               Material.kind.in_(("presentation", "pdf")))
    )
    for cid, mid in db.execute(links):
        required[cid].add(f"reading:{cid}:{mid}")
    activities = (
        select(Activity.chapter_id, Activity.id, Activity.kind, Activity.content)
        .join(Chapter, Chapter.id == Activity.chapter_id)
        .join(CourseInstance, Chapter.course_instance_id == CourseInstance.id)
        .where(Activity.chapter_id.in_(chapter_ids), Activity.course_instance_id == Chapter.course_instance_id,
               Activity.deleted_at.is_(None), Activity.owner_id.is_(None) | (Activity.owner_id == CourseInstance.teacher_id),
               Activity.kind.in_(("practice", "assessment")))
    )
    for cid, aid, kind, content in db.execute(activities):
        if not content.get("published", True):
            continue
        if kind == "assessment":
            bosses[cid].add(aid)
        elif content.get("required", True):
            required[cid].add(aid)
    return required, bosses


def _count_readings_without_stars(db, rows, open_pairs, required, members, completed):
    # A teacher may reduce a reading requirement after a student's last visit.
    # Re-evaluate those visits without loading every course's page data.
    missing = defaultdict(list)
    evidence = select(MaterialParticipation.classroom_id, MaterialParticipation.user_id,
                      MaterialParticipation.chapter_id, MaterialParticipation.material_id,
                      MaterialParticipation.evidence).where(
        MaterialParticipation.classroom_id.in_(rows), MaterialParticipation.chapter_id.in_(required))
    for rid, uid, cid, mid, record in db.execute(evidence):
        key = f"reading:{cid}:{mid}"
        if ((rid, cid) in open_pairs and uid in members[rid] and key in required[cid]
                and (rid, uid, cid, key) not in completed):
            missing[cid, mid].append((rid, record))
    if not missing:
        return
    links = select(MaterialChapter, Material).join(Material, Material.id == MaterialChapter.material_id).where(
        MaterialChapter.material_id.in_({mid for _, mid in missing}), Material.status == "ready",
        MaterialChapter.chapter_id.in_({cid for cid, _ in missing}))
    partial = defaultdict(list)
    for link, material in db.execute(links):
        for rid, record in missing.get((link.chapter_id, material.id), ()):
            task = reading_task(link, material, record)
            ratio = reading_ratio({**task, "seconds": record.get("seconds", 0)})
            if ratio >= 1:
                rows[rid]["task_completed"] += 1
            elif 3 * ratio >= 1:
                partial[material.course_instance_id].append((rid, link, material))
    # Partial reads can earn a star only when the assigned page range has no quiz.
    # A material shared between chapters can have distinct page ranges.
    for course_id, entries in partial.items():
        by_task = {(link.chapter_id, material.id): (link, material) for _, link, material in entries}
        quizzes = chapter_reading_quiz_slots(db, course_id, rows[entries[0][0]]["teacher_id"], by_task.values())
        for rid, link, material in entries:
            if not quizzes.get((link.chapter_id, material.id)):
                rows[rid]["task_completed"] += 1


def _count_bosses(db, rows, open_pairs, bosses, members):
    activities = {aid: cid for cid, ids in bosses.items() for aid in ids}
    attempts = select(AssessmentAttempt.classroom_id, AssessmentAttempt.user_id, AssessmentAttempt.activity_id,
                      AssessmentAttempt.question_ids, AssessmentAttempt.submission_ids).where(
        AssessmentAttempt.classroom_id.in_(rows), AssessmentAttempt.activity_id.in_(activities),
        AssessmentAttempt.state == "submitted")
    submitted = [(rid, uid, aid, questions, bindings) for rid, uid, aid, questions, bindings in db.execute(attempts)
                 if uid in members[rid] and (rid, activities[aid]) in open_pairs and bindings]
    if not submitted:
        return
    fallback = defaultdict(list)
    legacy = {aid for _, _, aid, questions, _ in submitted if not questions}
    if legacy:
        for aid, qid in db.execute(select(ActivityQuestion.activity_id, ActivityQuestion.question_id)
                                   .where(ActivityQuestion.activity_id.in_(legacy))):
            fallback[aid].append(qid)
    statuses = {}
    submission_ids = list({sid for *_, bindings in submitted for sid in bindings.values()})
    for start in range(0, len(submission_ids), 5000):
        for rid, uid, aid, qid, sid, status in db.execute(
            select(Submission.classroom_id, Submission.user_id, Submission.activity_id, Submission.question_id,
                   Submission.id, Submission.status).where(Submission.id.in_(submission_ids[start:start + 5000]))
        ):
            statuses[rid, uid, aid, qid, sid] = status
    for rid, uid, aid, questions, bindings in submitted:
        linked = {qid: statuses.get((rid, uid, aid, qid, sid)) for qid, sid in bindings.items()}
        if evaluate_assessment_summary(questions or fallback[aid], linked)["completed"]:
            rows[rid]["task_completed"] += 1


def populate_task_counts(db, rows):
    members = defaultdict(set)
    for rid, uid in db.execute(select(Membership.classroom_id, Membership.user_id).where(
        Membership.classroom_id.in_(rows), Membership.user_id.in_(formal_students())
    )):
        members[rid].add(uid)
    if not members:
        return
    for rid, ids in members.items():
        rows[rid]["student_count"] = len(ids)
    releases = (
        select(ChapterRelease.classroom_id, Chapter.id, ChapterRelease.opens_at)
        .join(Chapter, Chapter.id == ChapterRelease.chapter_id)
        .join(Classroom, Classroom.id == ChapterRelease.classroom_id)
        .join(CourseInstance, CourseInstance.id == Classroom.course_id)
        .where(ChapterRelease.classroom_id.in_(members), ChapterRelease.status == "published",
               Chapter.course_instance_id == Classroom.course_id, Chapter.deleted_at.is_(None),
               Chapter.owner_id.is_(None) | (Chapter.owner_id == CourseInstance.teacher_id))
    )
    current = now()
    open_pairs = {(rid, cid) for rid, cid, opens in db.execute(releases) if opens is None or as_utc(opens) <= current}
    if not open_pairs:
        return
    required, bosses = _required_tasks(db, {cid for _, cid in open_pairs})
    for rid, cid in open_pairs:
        rows[rid]["task_total"] += len(members[rid]) * (len(required.get(cid, ())) + len(bosses.get(cid, ())))
    if required:
        stars = select(TaskStarBest.classroom_id, TaskStarBest.user_id, TaskStarBest.chapter_id, TaskStarBest.task_key).where(
            TaskStarBest.classroom_id.in_(members), TaskStarBest.chapter_id.in_(required), TaskStarBest.best_stars > 0)
        completed = set()
        for rid, uid, cid, key in db.execute(stars):
            if (rid, cid) in open_pairs and uid in members[rid] and key in required[cid]:
                rows[rid]["task_completed"] += 1
                completed.add((rid, uid, cid, key))
        _count_readings_without_stars(db, rows, open_pairs, required, members, completed)
    if bosses:
        _count_bosses(db, rows, open_pairs, bosses, members)
