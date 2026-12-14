"""Course participation totals and class-specific activity and assessment reports."""

from collections import Counter, defaultdict
from types import SimpleNamespace
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import func, select, union
from sqlalchemy.orm import Session

from app.assessment_grades import ACCEPTED, evaluate_assessment_summary, resolve_assessment_state
from app.auth import as_utc, require_teacher
from app.chapter_tasks.rules import reading_task
from app.classrooms.access import own_classroom
from app.course_content.analytics_contracts import (
    MistakeInclude,
    MistakesReport,
    MistakeSort,
    RoomScopeName,
    SceneFilter,
    SourceFilter,
)
from app.course_content.analytics_details import mistake_details
from app.course_content.analytics_scope import formal_students, resolve_rooms, scope_echo
from app.course_content.assistant_contracts import (
    AssistantReport,
    AssistantSort,
    AssistantView,
    QuestionSourceFilter,
    TrendRange,
)
from app.course_content.assistant_views import assistant_details
from app.course_content.insights_analytics import build_course_insights_extras
from app.course_content.learning import bound_activity_questions_batch
from app.course_content.report_contracts import ClassroomReport, ReportActivity, TaskResult
from app.course_content.report_export import ExportFormat, ExportKind, ExportView, export_report
from app.db import get_db
from app.models import (
    Activity,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    KnowledgePoint,
    LearningRecord,
    Material,
    MaterialChapter,
    MaterialParticipation,
    Membership,
    PracticeRound,
    Question,
    Submission,
    TownPreviewStudent,
    User,
    now,
)
from app.teacher_scope import own_course

router = APIRouter(tags=["learning reports"])
Db = Annotated[Session, Depends(get_db)]
Teacher = Annotated[User, Depends(require_teacher)]
ReportId = Annotated[int | None, Query(ge=1, le=2_147_483_647)]
KnowledgePointFilter = Annotated[int | None, Query(ge=0, le=2_147_483_647)]
ReportScope = Annotated[RoomScopeName | None, Query()]
ReportPage = Annotated[int, Query(ge=1, le=10000)]
ReportSize = Annotated[int, Query(ge=1, le=100)]
ReportSearch = Annotated[str, Query(max_length=200)]
ReportDate = Annotated[str | None, Query(max_length=20)]


@router.get("/teacher/courses/{course_id}/analytics/mistakes")
def mistakes(
    course_id: int,
    db: Db,
    user: Teacher,
    classroom_id: ReportId = None,
    scope: ReportScope = None,
    source: SourceFilter = Query("all"),
    chapter_id: ReportId = None,
    knowledge_point_id: KnowledgePointFilter = None,
    search: ReportSearch = "",
    include: MistakeInclude = Query("all"),
    sort: MistakeSort = Query("unresolved"),
    page: ReportPage = 1,
    size: ReportSize = 10,
) -> MistakesReport:
    own_course(db, user, course_id)
    return mistake_details(
        db,
        course_id,
        classroom_id,
        source,
        chapter_id,
        knowledge_point_id,
        search,
        page,
        size,
        room_scope=scope or "all",
        include=include,
        sort=sort,
    )


@router.get("/teacher/courses/{course_id}/analytics/assistant")
def assistant_statistics(
    course_id: int,
    db: Db,
    user: Teacher,
    classroom_id: ReportId = None,
    scope: ReportScope = None,
    scene: SceneFilter = Query("all"),
    chapter_id: ReportId = None,
    view: AssistantView = Query("full"),
    trend: TrendRange = Query("30"),
    sort: AssistantSort = Query("questions"),
    question_source: QuestionSourceFilter | None = Query(None),
    student_id: ReportId = None,
    material_id: ReportId = None,
    page_no: ReportId = None,
    question_id: Annotated[str | None, Query(max_length=100)] = None,
    date_from: ReportDate = None,
    date_to: ReportDate = None,
    search: ReportSearch = "",
    page: ReportPage = 1,
    size: ReportSize = 10,
) -> AssistantReport:
    own_course(db, user, course_id)
    return assistant_details(
        db,
        course_id,
        classroom_id,
        scene,
        student_id,
        material_id,
        page_no,
        question_id,
        search,
        page,
        size,
        room_scope=scope or "all",
        chapter_id=chapter_id,
        view=view,
        trend=trend,
        sort=sort,
        question_source=question_source,
        date_from=date_from,
        date_to=date_to,
    )


def participation(classes):
    queries = []
    for model in (LearningRecord, Submission, PracticeRound, AssessmentAttempt):
        query = select(model.classroom_id, model.user_id, model.activity_id).where(
            model.classroom_id.in_(classes), model.user_id.in_(formal_students()))
        if model is Submission:
            query = query.where(Submission.mode == "submit")
        queries.append(query.where(model.activity_id.is_not(None)))
    return union(*queries).subquery()


def _initial_practice_total(activity: Activity, fixed_count: int) -> int:
    rules = activity.content.get("practice_rules")
    if rules:
        return sum(max(goal["total"], sum(goal.get("by_kind", {}).values())) for goal in rules.get("goals", []))
    return fixed_count


@router.get("/teacher/courses/{course_id}/insights")
def insights(
    course_id: int,
    db: Db,
    user: Teacher,
    classroom_id: ReportId = None,
    scope: ReportScope = None,
) -> dict[str, Any]:
    course = own_course(db, user, course_id)
    rooms = resolve_rooms(db, course_id, classroom_id, scope or "active")
    ids = rooms.ids
    room_subq = rooms.id_subquery()
    totals: dict[str, int] = {
        "classrooms": len(ids),
        "students": (
            db.scalar(
                select(func.count(func.distinct(Membership.user_id))).where(
                    Membership.classroom_id.in_(room_subq), Membership.user_id.in_(formal_students())
                )
            )
            or 0
            if ids
            else 0
        ),
    }
    counters = {"chapters": Chapter, "materials": Material, "points": KnowledgePoint, "questions": Question}
    totals.update(db.execute(select(*(
        select(func.count(model.id)).where(model.course_instance_id == course_id, model.deleted_at.is_(None))
        .scalar_subquery().label(key) for key, model in counters.items()
    ))).mappings().one())
    usage: Counter[str] = Counter()
    if ids:
        evidence = participation(room_subq)
        for kind, count in db.execute(
            select(Activity.kind, func.count())
            .select_from(evidence)
            .join(Activity, Activity.id == evidence.c.activity_id)
            .where(Activity.course_instance_id == course_id)
            .group_by(Activity.kind)
            .execution_options(include_deleted=True)
        ):
            usage[kind if kind in {"practice", "assessment"} else "learning"] += count
        usage["learning"] += db.scalar(
            select(func.count()).select_from(MaterialParticipation).where(
                MaterialParticipation.classroom_id.in_(room_subq), MaterialParticipation.user_id.in_(formal_students())
            )
        ) or 0
    extras = build_course_insights_extras(db, course, rooms)
    teacher = db.get(User, course.teacher_id)
    return {
        "name": course.name,
        "teacher": teacher.name if teacher else "",
        "scope": scope_echo(rooms),
        "totals": totals,
        "usage": usage,
        **extras,
    }


@router.get("/teacher/classrooms/{classroom_id}/activity-report")
def class_report(classroom_id: int, db: Db, user: Teacher, grades: bool = False) -> ClassroomReport:
    room = own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    members = select(Membership.user_id).where(Membership.classroom_id == room.id)
    roster = set(db.scalars(members))
    evidence = participation([room.id])
    # Grades retain former students with evidence. Read the four evidence
    # sources once and reuse the same membership and activity sets.
    started = set(db.execute(select(evidence.c.user_id, evidence.c.activity_id)))
    departed = {uid for uid, _ in started} - roster if grades else set()
    student_ids = members
    if departed:
        student_ids = union(members, select(evidence.c.user_id)) if len(departed) > 400 else union(
            members, select(User.id).where(User.id.in_(departed)))
    students = list(
        db.execute(
            select(User.id, User.name, User.student_id)
            .where(
                User.id.in_(student_ids),
                User.role == "student",
                User.id.not_in(select(TownPreviewStudent.student_user_id)),
            )
            .order_by(User.student_id)
        ).all()
    )
    activities_query = (
        select(Activity, Chapter.title)
        .join(Chapter, Chapter.id == Activity.chapter_id)
        .where(
            Activity.course_instance_id == room.course_id,
            Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
        )
        .order_by(Chapter.order_index, Activity.title, Activity.id)
    )
    if grades:
        activities_query = activities_query.where(
            Activity.kind == "assessment",
            (Activity.deleted_at.is_(None) & Chapter.deleted_at.is_(None))
            | Activity.id.in_({aid for _, aid in started}),
        ).execution_options(include_deleted=True)
    releases = {r.chapter_id: r for r in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id == room.id))}
    chapter_rows = list(
        db.scalars(
            select(Chapter).where(
                Chapter.course_instance_id == room.course_id,
                Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            )
        )
    )
    chapter_order = {c.id: c.order_index for c in chapter_rows}
    current_time = now()
    open_chapter_count = sum(
        1
        for c in chapter_rows
        if (rel := releases.get(c.id)) is not None
        and rel.status == "published"
        and (not rel.opens_at or as_utc(rel.opens_at) <= current_time)
    )
    from app.models import TaskStarBest, ChapterProgressState
    bests = {(key, uid): stars for key, uid, stars in db.execute(
        select(TaskStarBest.task_key, TaskStarBest.user_id, TaskStarBest.best_stars)
        .where(TaskStarBest.classroom_id == room.id, TaskStarBest.user_id.in_(members)))} if not grades else {}
    columns: list[ReportActivity] = []
    if not grades:
        records = {
            (r.chapter_id, r.material_id, r.user_id): r.evidence
            for r in db.execute(
                select(MaterialParticipation.chapter_id, MaterialParticipation.material_id,
                       MaterialParticipation.user_id, MaterialParticipation.evidence).where(
                    MaterialParticipation.classroom_id == room.id,
                    MaterialParticipation.user_id.in_(members),
                    MaterialParticipation.user_id.in_(formal_students()),
                )
            )
        }
        links = db.execute(
            select(MaterialChapter, Material, Chapter)
            .join(Material, Material.id == MaterialChapter.material_id)
            .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
            .where(
                Chapter.course_instance_id == room.course_id,
                Material.course_instance_id == room.course_id,
                Material.kind.in_(("pdf", "presentation")), MaterialChapter.task_role != "reference",
                Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
                Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
            )
            .order_by(Chapter.order_index, MaterialChapter.order_index, Material.id)
        )
        for link, material, chapter in links:
            release = releases.get(chapter.id)
            results: dict[int, TaskResult] = {}
            for student in students:
                evidence_key = (chapter.id, material.id, student.id)
                stars = bests.get((f"reading:{chapter.id}:{material.id}", student.id), 0)
                if evidence_key not in records and not stars:
                    continue
                state = reading_task(link, material, records.get(evidence_key, {}))
                results[student.id] = {
                    "completed": stars >= 1, "stars": stars, "max_stars": 3,
                    "current": state["current"],
                    "total": state["total"],
                    "fraction": state["current"] / state["total"] if state["total"] else 0,
                    "unit": state["unit"],
                    "resources": [
                        {
                            "material_id": material.id,
                            "read_count": state["read_count"],
                            "read_total": state["read_total"],
                            "seconds": state["seconds"],
                            "required_seconds": state["required_seconds"],
                        }
                    ],
                }
            completed_count = sum(1 for r in results.values() if r["completed"])
            in_progress_count = sum(1 for r in results.values() if not r["completed"])
            columns.append(
                {
                    "id": f"reading:{chapter.id}:{material.id}",
                    "title": material.title,
                    "chapter": chapter.title,
                    "chapter_id": chapter.id,
                    "chapter_order": chapter.order_index,
                    "kind": "reading",
                    "material_kind": material.kind,
                    "task_role": link.task_role, "required": link.task_role == "required",
                    "material_titles": {material.id: material.title},
                    "opened": bool(
                        release and release.status == "published" and (not release.opens_at or as_utc(release.opens_at) <= current_time)
                    ),
                    "results": results,
                    "completed": completed_count,
                    "in_progress": in_progress_count,
                }
            )

    activity_rows = list(db.execute(activities_query))
    activity_objs = [act for act, _ in activity_rows]
    activity_ids = [act.id for act in activity_objs]
    chunk_size = 400

    active_qids_by_activity, binding_valid_by_activity, fixed_counts = bound_activity_questions_batch(
        db, activity_objs, course_id=room.course_id, teacher_id=room.teacher_id, include_raw_counts=True
    )

    rounds = defaultdict(list)
    if not grades:
        for row in db.execute(select(PracticeRound.activity_id, PracticeRound.user_id, PracticeRound.mode,
                                     PracticeRound.status, PracticeRound.correct_count, PracticeRound.total_count)
                              .where(PracticeRound.classroom_id == room.id, PracticeRound.user_id.in_(members),
                                     PracticeRound.activity_id.is_not(None), PracticeRound.grants_stars.is_(True))
                              .order_by(PracticeRound.round_no, PracticeRound.started_at, PracticeRound.id)):
            rounds[(row.activity_id, row.user_id)].append(row)

    attempt_submitted_at: dict[tuple[str, int], str | None] = {}
    attempt_by_key: dict[tuple[str, int], SimpleNamespace] = {}
    assessments = [item.id for item in activity_objs if item.kind == "assessment"]
    for start in range(0, len(assessments), chunk_size):
        a_chunk = assessments[start : start + chunk_size]
        for aid, uid, state, qids, sub_ids, submitted_at in db.execute(
            select(
                AssessmentAttempt.activity_id,
                AssessmentAttempt.user_id,
                AssessmentAttempt.state,
                AssessmentAttempt.question_ids,
                AssessmentAttempt.submission_ids,
                AssessmentAttempt.submitted_at,
            ).where(
                AssessmentAttempt.classroom_id == room.id,
                AssessmentAttempt.user_id.in_(formal_students() if grades else members),
                AssessmentAttempt.activity_id.in_(a_chunk),
            )
        ):
            attempt_submitted_at[(aid, uid)] = as_utc(submitted_at).isoformat() if submitted_at else None
            attempt_by_key[(aid, uid)] = SimpleNamespace(
                state=state, question_ids=qids, submission_ids=sub_ids
            )

    sub_status_by_qid_sid_key: dict[tuple[str, int], dict[tuple[str, str], str]] = defaultdict(dict)
    accepted_by_key: dict[tuple[str, int], set[str]] = defaultdict(set)
    if activity_ids:
        fb_source = Submission.feedback["source"].as_string()
        for start in range(0, len(activity_ids), chunk_size):
            a_chunk = activity_ids[start : start + chunk_size]
            for sid, uid, aid, qid, status, source in db.execute(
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
                    Submission.user_id.in_(formal_students() if grades else members),
                    Submission.activity_id.in_(a_chunk),
                    Submission.mode == "submit",
                )
            ):
                key = (aid, uid)
                if not grades and status in ACCEPTED:
                    accepted_by_key[key].add(qid)
                if source != "browser_practice" and key in attempt_by_key:
                    sub_status_by_qid_sid_key[key][(qid, sid)] = status

    for activity, chapter_title in activity_rows:
        release = releases.get(activity.chapter_id)
        opened = bool(
            release
            and release.status == "published"
            and (not release.opens_at or as_utc(release.opens_at) <= current_time)
            and activity.content.get("published") is not False
        )
        fixed_qids = active_qids_by_activity[activity.id]
        binding_valid = binding_valid_by_activity.get(activity.id, True)
        results = {}
        for student in students:
            if (student.id, activity.id) not in started and (activity.id, student.id) not in bests:
                continue
            key = (activity.id, student.id)
            att = attempt_by_key.get(key)
            if activity.kind == "assessment":
                qids, statuses_by_qid, locked = resolve_assessment_state(
                    att.state if att else None,
                    att.question_ids if att else None,
                    att.submission_ids if att else None,
                    fixed_qids,
                    {},
                    binding_valid=binding_valid,
                    submission_status_by_qid_sid=sub_status_by_qid_sid_key[key],
                )
                summary = evaluate_assessment_summary(qids, statuses_by_qid, locked=locked)
                results[student.id] = {
                    "completed": summary["completed"],
                    "score": summary["score"],
                    "assessment_status": "reopened" if att and att.state == "reopened" else summary["status"],
                    "reopened": bool(att and att.state == "reopened"),
                    "pending_amendment_count": len(set(att.question_ids) - att.submission_ids.keys()) if att and att.state == "reopened" else 0,
                    "correct_count": summary["correct_count"],
                    "total": summary["total"],
                    "submitted_at": attempt_submitted_at.get(key),
                }
            else:
                stars = bests.get(key, 0)
                history = rounds[key]
                standards = [r for r in history if r.mode == "standard" and r.status == "completed"]
                first = standards[0] if standards else None
                last = standards[-1] if standards else None
                results[student.id] = {
                    "completed": stars >= 1, "stars": stars, "max_stars": 3,
                    "accepted": len(accepted_by_key[key]), "assigned": history[-1].total_count if history else len(fixed_qids),
                    "rounds_count": len(history),
                    "first_round_accuracy": first.correct_count / first.total_count if first and first.total_count else None,
                    "latest_accuracy": last.correct_count / last.total_count if last and last.total_count else None,
                }
        completed_count = sum(1 for row in results.values() if row["completed"])
        in_progress_count = sum(1 for row in results.values() if not row["completed"])
        kind = activity.content.get("practice_kind", activity.kind)
        columns.append(
            {
                "chapter_id": activity.chapter_id,
                "chapter_order": chapter_order.get(activity.chapter_id, 0),
                "kind": kind,
                "task_role": "boss" if activity.kind == "assessment" else "required" if activity.content.get("required", True) else "optional",
                "required": True if activity.kind == "assessment" else activity.content.get("required", True),
                "material_titles": {},
                "id": activity.id,
                "title": activity.title,
                "chapter": chapter_title,
                "opened": opened, "published": activity.content.get("published", True),
                "initial_total": _initial_practice_total(activity, fixed_counts.get(activity.id, 0)),
                "results": results,
                "completed": completed_count,
                "in_progress": in_progress_count,
            }
        )
    chapter_stars = []
    by_student = defaultdict(list)
    if not grades:
        unlocked = {(r.user_id, r.chapter_id) for r in db.scalars(select(ChapterProgressState).where(
            ChapterProgressState.classroom_id == room.id, ChapterProgressState.boss_unlocked_at.is_not(None)))}
        for col in columns:
            if col["kind"] != "assessment":
                distribution = Counter(col["results"].get(st.id, {}).get("stars", 0) for st in students)
                col["star_distribution"] = [distribution[i] for i in range(4)]
        for ch in sorted(chapter_rows, key=lambda ch: ch.order_index):
            release = releases.get(ch.id)
            opened = bool(release and release.status == "published" and (not release.opens_at or as_utc(release.opens_at) <= current_time))
            tasks = [col for col in columns if col["chapter_id"] == ch.id and col.get("published", True)]
            required = [t for t in tasks if t["task_role"] == "required"]
            optional = [t for t in tasks if t["task_role"] == "optional"]
            threshold = (ch.content or {}).get("boss_star_threshold")
            threshold = 2 * len(required) if threshold is None else min(threshold, 3 * len(required))
            met_count = skipped = 0
            for st in students:
                earned = sum(t["results"].get(st.id, {}).get("stars", 0) for t in required + optional)
                met = earned >= threshold
                boss_unlocked = (opened and met) or (st.id, ch.id) in unlocked
                missing = [t["title"] for t in required if not t["results"].get(st.id, {}).get("stars", 0)]
                by_student[st.id].append({"chapter_id": ch.id, "chapter": ch.title, "opened": opened, "earned_stars": earned,
                    "threshold_stars": threshold, "required_max_stars": 3 * len(required), "met_threshold": met,
                    "boss_unlocked": boss_unlocked, "missing_required_titles": missing})
                met_count += met
                skipped += bool(boss_unlocked and missing)
            chapter_stars.append({"chapter_id": ch.id, "chapter": ch.title, "chapter_order": ch.order_index,
                "opened": opened, "required_count": len(required), "optional_count": len(optional),
                "required_max_stars": 3 * len(required), "threshold_stars": threshold,
                "boss_count": sum(t["task_role"] == "boss" for t in tasks), "met_threshold_count": met_count,
                "below_threshold_count": len(students) - met_count, "skipped_required_count": skipped})
    columns.sort(key=lambda row: chapter_order.get(row["chapter_id"], 0))
    return {
        "classroom_status": room.status,
        "classroom_name": room.name,
        "course_name": room.course.name,
        "total_chapters": len(chapter_rows),
        "open_chapters": open_chapter_count,
        "activities": columns, "chapter_stars": chapter_stars, "student_chapter_stars": dict(by_student),
        "students": [
            {"id": s.id, "name": s.name, "student_id": s.student_id, "enrolled": s.id in roster}
            for s in students
        ],
    }


@router.get("/teacher/classrooms/{classroom_id}/activity-report/export")
def download_class_report(classroom_id: int, db: Db, user: Teacher, kind: ExportKind = "grades",
                          fmt: ExportFormat = "xlsx", view: ExportView = "matrix") -> Response:
    report = class_report(classroom_id, db, user, grades=(kind == "grades"))
    return export_report(report, kind, fmt, view)
