"""Authorize classroom course visibility, releases and learner content access."""

from datetime import datetime, timezone
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, lazyload, selectinload

from app.auth import as_utc, preview_classroom
from app.content_relations import material_chapter_ids
from app.course_scope import belongs_to_course, lock_course
from app.models import (
    Activity,
    AssessmentAttempt,
    Chapter,
    ChapterRelease,
    Classroom,
    Material,
    Membership,
    TownPreviewStudent,
    User,
)


def _check_classroom_member(db: Session, user: User, classroom: Classroom | None, membership_uid: int | None) -> Classroom:
    if not classroom or classroom.status != "active":
        raise HTTPException(404, "班级不存在")
    if (
        user.role == "admin"
        or classroom.teacher_id == user.id
        or (user.role == "student" and membership_uid is not None)
    ):
        return classroom
    preview = db.get(TownPreviewStudent, user.id)
    if preview and preview.classroom_id == classroom.id:
        return preview_classroom(db, preview)
    raise HTTPException(403, "无权访问此班级")


def authorize_classroom(db: Session, user: User, classroom_id: int) -> Classroom:
    if db.get_bind().dialect.name == "postgresql":
        lock_course(db, classroom_id)
    row = db.execute(
        select(Classroom, Membership.user_id)
        .options(joinedload(Classroom.course))
        .outerjoin(
            Membership,
            (Membership.classroom_id == Classroom.id) & (Membership.user_id == user.id),
        )
        .where(Classroom.id == classroom_id)
        .execution_options(populate_existing=True)
    ).first()
    classroom = row[0] if row else None
    membership_uid = row[1] if row else None
    return _check_classroom_member(db, user, classroom, membership_uid)


_UNSET = object()


def _is_preview_for_classroom(db: Session, user: User, classroom: Classroom) -> bool:
    cached = getattr(user, "_preview_classroom_id", _UNSET)
    if cached is not _UNSET:
        return cached == classroom.id
    preview = db.get(TownPreviewStudent, user.id)
    return preview is not None and preview.classroom_id == classroom.id


def _preview_override_chapter_id(db: Session, user: User, classroom: Classroom) -> int | None:
    if not _is_preview_for_classroom(db, user, classroom):
        return None
    from app.teaching.world.fixed import dev_override_chapter_id

    override_id = dev_override_chapter_id(db, user, classroom.id, None, is_preview=True)
    if override_id is None:
        return None
    exists = db.scalar(
        select(Chapter.id).where(
            Chapter.id == override_id,
            Chapter.course_instance_id == classroom.course_id,
            Chapter.owner_id.is_(None) | (Chapter.owner_id == classroom.teacher_id),
            Chapter.deleted_at.is_(None),
        )
    )
    return override_id if exists is not None else None


def accessible_chapter_ids(db: Session, user: User, classroom: Classroom) -> set[int]:
    from app.chapter_tasks.service import open_chapters
    from app.teaching.world.fixed import demo_pass_enabled

    if user.role == "admin":
        return set(
            db.scalars(
                select(Chapter.id).where(
                    Chapter.course_instance_id == classroom.course_id,
                    Chapter.deleted_at.is_(None),
                )
            )
        )
    if classroom.teacher_id == user.id:
        return set(
            db.scalars(
                select(Chapter.id).where(
                    Chapter.course_instance_id == classroom.course_id,
                    Chapter.owner_id.is_(None) | (Chapter.owner_id == classroom.teacher_id),
                    Chapter.deleted_at.is_(None),
                )
            )
        )
    is_preview = _is_preview_for_classroom(db, user, classroom)
    if is_preview and demo_pass_enabled(db, user, classroom.id, is_preview=True):
        return set(
            db.scalars(
                select(Chapter.id).where(
                    Chapter.course_instance_id == classroom.course_id,
                    Chapter.owner_id.is_(None) | (Chapter.owner_id == classroom.teacher_id),
                    Chapter.deleted_at.is_(None),
                )
            )
        )
    ids = {chapter.id for chapter in open_chapters(db, classroom, current_time=datetime.now(timezone.utc))}
    if is_preview:
        preview_override = _preview_override_chapter_id(db, user, classroom)
        if preview_override is not None:
            ids.add(preview_override)
    return ids


def chapter_available(db: Session, user: User, classroom_id: int, chapter_id: int, visiting=None) -> bool:
    chapter = db.get(Chapter, chapter_id)
    classroom = db.get(Classroom, classroom_id)
    if (
        not belongs_to_course(db, chapter, classroom_id)
        or not classroom
        or (chapter.owner_id is not None and chapter.owner_id != classroom.teacher_id and user.role != "admin")
    ):
        return False
    release = db.get(ChapterRelease, (classroom_id, chapter_id))
    if not release or release.status != "published" or (release.opens_at and as_utc(release.opens_at) > datetime.now(timezone.utc)):
        return False
    return True


def _validate_chapter_row(
    user: User,
    classroom: Classroom,
    chapter: Chapter | None,
    release: ChapterRelease | None,
    *,
    require_open: bool,
) -> None:
    if not chapter:
        raise HTTPException(404, "章节不存在")
    if getattr(chapter, "deleted_at", None) is not None or chapter.course_instance_id != classroom.course_id:
        raise HTTPException(403, "内容不属于当前班级课程")
    if chapter.owner_id is not None and chapter.owner_id != classroom.teacher_id and user.role != "admin":
        raise HTTPException(403, "章节不属于当前班级教师")
    if require_open:
        if (
            not release
            or release.status != "published"
            or (release.opens_at and as_utc(release.opens_at) > datetime.now(timezone.utc))
        ):
            raise HTTPException(403, "章节尚未开放")


def authorize_chapter(db: Session, user: User, classroom_id: int, chapter_id: int) -> Classroom:
    from app.teaching.world.fixed import demo_pass_enabled

    classroom = authorize_classroom(db, user, classroom_id)
    row = db.execute(
        select(Chapter, ChapterRelease)
        .outerjoin(
            ChapterRelease,
            (ChapterRelease.classroom_id == classroom_id) & (ChapterRelease.chapter_id == Chapter.id),
        )
        .where(Chapter.id == chapter_id)
        .execution_options(populate_existing=True)
    ).first()
    chapter = row[0] if row else None
    release = row[1] if row else None
    is_preview = _is_preview_for_classroom(db, user, classroom)
    preview_override = _preview_override_chapter_id(db, user, classroom) if is_preview else None
    demo_pass = is_preview and demo_pass_enabled(db, user, classroom.id, is_preview=True)
    require_open = not (user.role == "admin" or classroom.teacher_id == user.id or preview_override == chapter_id or demo_pass)
    _validate_chapter_row(user, classroom, chapter, release, require_open=require_open)
    return classroom


def authorize_activity_with_attempt(
    db: Session,
    user: User,
    classroom_id: int,
    activity_id: str,
    *,
    load_resources: bool = False,
    narrow_attempt: bool = False,
) -> tuple[Activity, Classroom, AssessmentAttempt | SimpleNamespace | None]:
    if db.get_bind().dialect.name == "postgresql":
        lock_course(db, classroom_id)
    act_opt = selectinload(Activity.resources) if load_resources else lazyload(Activity.resources)
    if narrow_attempt:
        row = db.execute(
            select(
                Classroom,
                Membership.user_id,
                Activity,
                AssessmentAttempt.id,
                AssessmentAttempt.state,
                AssessmentAttempt.revision,
                AssessmentAttempt.question_ids,
                AssessmentAttempt.submission_ids,
            )
            .options(joinedload(Classroom.course), act_opt)
            .outerjoin(
                Membership,
                (Membership.classroom_id == Classroom.id) & (Membership.user_id == user.id),
            )
            .outerjoin(Activity, Activity.id == activity_id)
            .outerjoin(
                AssessmentAttempt,
                (AssessmentAttempt.user_id == user.id)
                & (AssessmentAttempt.classroom_id == Classroom.id)
                & (AssessmentAttempt.activity_id == activity_id),
            )
            .where(Classroom.id == classroom_id)
            .execution_options(populate_existing=True)
        ).first()
        raw_classroom = row[0] if row else None
        membership_uid = row[1] if row else None
        activity = row[2] if row else None
        attempt = (
            SimpleNamespace(
                id=row[3],
                state=row[4],
                revision=row[5],
                question_ids=row[6],
                submission_ids=row[7],
            )
            if row and row[3] is not None
            else None
        )
    else:
        row = db.execute(
            select(Classroom, Membership.user_id, Activity, AssessmentAttempt)
            .options(joinedload(Classroom.course), act_opt)
            .outerjoin(
                Membership,
                (Membership.classroom_id == Classroom.id) & (Membership.user_id == user.id),
            )
            .outerjoin(Activity, Activity.id == activity_id)
            .outerjoin(
                AssessmentAttempt,
                (AssessmentAttempt.user_id == user.id)
                & (AssessmentAttempt.classroom_id == Classroom.id)
                & (AssessmentAttempt.activity_id == activity_id),
            )
            .where(Classroom.id == classroom_id)
            .execution_options(populate_existing=True)
        ).first()
        raw_classroom = row[0] if row else None
        membership_uid = row[1] if row else None
        activity = row[2] if row else None
        attempt = row[3] if row else None
    classroom = _check_classroom_member(db, user, raw_classroom, membership_uid)
    if not activity:
        raise HTTPException(404, "活动不存在")
    if getattr(activity, "deleted_at", None) is not None or activity.course_instance_id != classroom.course_id:
        raise HTTPException(403, "内容不属于当前班级课程")

    can_preview = user.role == "admin" or (user.role == "teacher" and classroom.teacher_id == user.id)
    staff_chapter_access = user.role == "admin" or classroom.teacher_id == user.id
    if staff_chapter_access:
        chapter = db.get(Chapter, activity.chapter_id)
        _validate_chapter_row(user, classroom, chapter, None, require_open=False)
        if user.role != "admin" and activity.owner_id is not None and activity.owner_id != classroom.teacher_id:
            raise HTTPException(403, "无权访问其他教师的活动")
        if not can_preview:
            if activity.content.get("published") is False or (activity.owner_id and activity.owner_id != classroom.teacher_id):
                raise HTTPException(403, "此活动不在当前班级发布范围")
        return activity, classroom, attempt

    from app.chapter_tasks.service import (
        chapters_state_batch,
        first_incomplete_prerequisite_chapter,
        open_chapters,
    )
    from app.teaching.world.fixed import demo_pass_enabled, dev_override_chapter_id

    chapters = open_chapters(db, classroom, current_time=datetime.now(timezone.utc))
    is_preview = _is_preview_for_classroom(db, user, classroom)
    demo_pass = is_preview and demo_pass_enabled(db, user, classroom.id, is_preview=True)
    preview_override = _preview_override_chapter_id(db, user, classroom) if is_preview else None
    is_draft = activity.content.get("published") is False
    target_idx = next((idx for idx, ch in enumerate(chapters) if ch.id == activity.chapter_id), None)
    if target_idx is None:
        if is_preview and (preview_override == activity.chapter_id or demo_pass):
            preview_chapter = db.get(Chapter, activity.chapter_id)
            _validate_chapter_row(user, classroom, preview_chapter, None, require_open=False)
            if user.role != "admin" and activity.owner_id is not None and activity.owner_id != classroom.teacher_id:
                raise HTTPException(403, "无权访问其他教师的活动")
            if not demo_pass and not is_draft and activity.kind in {"practice", "assessment"} and not (
                activity.kind == "assessment" and attempt is not None and attempt.state in {"submitted", "legacy"}
            ):
                state = chapters_state_batch(
                    db,
                    user,
                    classroom,
                    [preview_chapter],
                    include_draft_answers=False,
                    include_draft_activities=True,
                )[0]
                task = next((t for t in state["tasks"] if t.get("activity_id") == activity.id), None)
                if not task or task["locked"]:
                    raise HTTPException(403, task["lock_reason"] if task else "此活动尚未发布")
            return activity, classroom, attempt
        ch_row = db.execute(
            select(Chapter, ChapterRelease)
            .outerjoin(
                ChapterRelease,
                (ChapterRelease.classroom_id == classroom_id) & (ChapterRelease.chapter_id == Chapter.id),
            )
            .where(Chapter.id == activity.chapter_id)
        ).first()
        _validate_chapter_row(
            user,
            classroom,
            ch_row[0] if ch_row else None,
            ch_row[1] if ch_row else None,
            require_open=True,
        )
        raise HTTPException(403, "章节尚未开放")

    if user.role != "admin" and activity.owner_id is not None and activity.owner_id != classroom.teacher_id:
        raise HTTPException(403, "无权访问其他教师的活动")
    if is_draft and not is_preview:
        raise HTTPException(403, "此活动不在当前班级发布范围")

    if activity.kind in {"practice", "assessment"}:
        if demo_pass or (is_preview and is_draft):
            return activity, classroom, attempt
        if (
            activity.kind == "assessment"
            and attempt is not None
            and attempt.state in {"submitted", "legacy"}
        ):
            if target_idx > 0:
                blocker_idx = first_incomplete_prerequisite_chapter(
                    db, user, classroom, chapters[:target_idx]
                )
                if blocker_idx is not None:
                    override_id = dev_override_chapter_id(
                        db,
                        user,
                        classroom_id,
                        {chapter.id for chapter in chapters},
                        is_preview=is_preview,
                    )
                    if activity.chapter_id != override_id:
                        blocker = chapters[blocker_idx]
                        prerequisite = f"「{blocker.title}」" if blocker else "前置章节"
                        raise HTTPException(403, f"请先完成{prerequisite}的全部必做任务")
            return activity, classroom, attempt

        states = chapters_state_batch(
            db, user, classroom, chapters[: target_idx + 1], include_draft_answers=False
        )
        blocker_idx = next(
            (i for i in range(target_idx) if any(t["required"] and not t["completed"] for t in states[i]["tasks"])),
            None,
        )
        if blocker_idx is not None:
            override_id = dev_override_chapter_id(
                db,
                user,
                classroom_id,
                {chapter.id for chapter in chapters},
                is_preview=is_preview,
            )
            if activity.chapter_id != override_id:
                blocker = chapters[blocker_idx]
                prerequisite = f"「{blocker.title}」" if blocker else "前置章节"
                raise HTTPException(403, f"请先完成{prerequisite}的全部必做任务")
        state = states[target_idx]
        task = next((t for t in state["tasks"] if t.get("activity_id") == activity.id), None)
        if not task or task["locked"]:
            raise HTTPException(403, task["lock_reason"] if task else "此活动尚未发布")
    return activity, classroom, attempt


def authorize_activity(db: Session, user: User, classroom_id: int, activity_id: str, *, load_resources: bool = False) -> Activity:
    activity, _, _ = authorize_activity_with_attempt(
        db, user, classroom_id, activity_id, load_resources=load_resources, narrow_attempt=True
    )
    return activity


def authorized_material_chapters(
    db,
    user,
    classroom_id,
    material,
    *,
    classroom: Classroom | None = None,
    allowed_chapters: set[int] | None = None,
):
    """Return only usable associations; an unpublished sibling chapter stays private."""
    if classroom is None:
        classroom = authorize_classroom(db, user, classroom_id)
    if material is None or getattr(material, "deleted_at", None) is not None or material.course_instance_id != classroom.course_id:
        raise HTTPException(403, "内容不属于当前班级课程")
    if material.owner_id not in {None, classroom.teacher_id} and user.role != "admin":
        raise HTTPException(403, "无权访问其他班级教师资料")
    if allowed_chapters is None:
        allowed_chapters = accessible_chapter_ids(db, user, classroom)
    chapters = [chapter_id for chapter_id in material_chapter_ids(db, material.id) if chapter_id in allowed_chapters]
    if not chapters:
        raise HTTPException(403, "资料未关联当前班级可访问的已发布章节或活动")
    return chapters


def authorize_material(db: Session, user: User, classroom_id: int, material_id: int) -> Material:
    classroom = authorize_classroom(db, user, classroom_id)
    material = db.get(Material, material_id)
    if not material:
        raise HTTPException(404, "资料不存在")
    authorized_material_chapters(db, user, classroom_id, material, classroom=classroom)
    return material
