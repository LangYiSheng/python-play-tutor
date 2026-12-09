"""Classroom- and chapter-scoped student progress reset helpers."""

from collections.abc import Sequence

from fastapi import HTTPException
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from .integration_models import AssistantCall, SubmissionPayload
from .material_blocks.models import MaterialExerciseAttempt
from .market.models import CottageCodeFrame, CottageLayout, CottagePlacement, CurrencyLedger, PlayerMarketAnchor, UserMarketItem, UserMarketProfile
from .models import (
    Activity,
    TaskStarBest, ChapterProgressState,
    AssessmentAttempt,
    BuildingUnlock,
    Chapter,
    Classroom,
    ActivityQuestion,
    KnowledgePoint,
    LearningEvent,
    LearningRecord,
    MaterialChapter,
    MaterialParticipation,
    NodeState,
    PlayerPosition,
    PlayerQuest,
    PracticeRound,
    PracticeRoundItem,
    QuestionChapter,
    QuestionExposure,
    QuestionKnowledgePoint,
    QuestDefinition,
    StoryDefinition,
    StorySession,
    Submission,
    User,
    WorldFlag,
)

PENDING_SUBMISSIONS = {"prepared", "dispatching", "queued", "running", "submission_unknown"}


def delete_rows(db: Session, model, *conditions) -> int:
    if model is PracticeRound:
        round_ids = select(PracticeRound.id).where(*conditions)
        db.execute(delete(PracticeRoundItem).where(PracticeRoundItem.round_id.in_(round_ids)))
    # World serialization in this transaction may still hold a loaded star or unlock row.
    synchronize = "fetch" if model in (TaskStarBest, ChapterProgressState, CottageCodeFrame, CottageLayout, CottagePlacement,
                                       CurrencyLedger, PlayerMarketAnchor, UserMarketItem, UserMarketProfile) else False
    result = db.execute(delete(model).where(*conditions).execution_options(synchronize_session=synchronize))
    return int(result.rowcount or 0)


def _check_active_assistant(db: Session, classroom_id: int, user_ids: Sequence[int]) -> None:
    assistant_running = db.scalar(
        select(AssistantCall.id)
        .where(
            AssistantCall.user_id.in_(user_ids),
            AssistantCall.classroom_id == classroom_id,
            AssistantCall.status.in_(["running", "cancel_requested"]),
        )
        .limit(1)
    )
    if assistant_running:
        raise HTTPException(409, "助教仍在回复，请结束回复后再重置")


def reset_students_progress(
    db: Session,
    classroom: Classroom,
    user_ids: Sequence[int],
    *,
    chapter_ids: Sequence[int] | None = None,
    cleared_scope: dict | None = None,
    clear_question_exposures: bool = False,
    delete_rows=delete_rows,
) -> dict[str, int]:
    """Reset full classroom or selected-chapter progress for locked student rows.

    Callers must already authorize the classroom, hold appropriate locks, and commit/rollback.
    """
    target_uids = sorted({int(uid) for uid in user_ids})
    if not target_uids:
        return {}
    classroom_id = classroom.id

    if chapter_ids is None:
        statuses = db.execute(
            select(Submission.id, Submission.status)
            .where(Submission.user_id.in_(target_uids), Submission.classroom_id == classroom_id)
            .with_for_update()
        ).all()
        if any(status in PENDING_SUBMISSIONS for _, status in statuses):
            raise HTTPException(409, "还有未完成或状态待确认的判题提交，请处理完成后再重新开始")
        _check_active_assistant(db, classroom_id, target_uids)

        quest_ids = select(PlayerQuest.id).where(
            PlayerQuest.user_id.in_(target_uids), PlayerQuest.classroom_id == classroom_id
        )
        submission_ids = [submission_id for submission_id, _ in statuses]
        deleted: dict[str, int] = {}
        for model in (CottageCodeFrame, CottageLayout, CottagePlacement, PlayerMarketAnchor, UserMarketItem, UserMarketProfile, CurrencyLedger):
            deleted[model.__tablename__] = delete_rows(db, model, model.user_id.in_(target_uids), model.classroom_id == classroom_id)
        for entry in (
            (MaterialExerciseAttempt, (MaterialExerciseAttempt.user_id.in_(target_uids), MaterialExerciseAttempt.classroom_id == classroom_id)),
            (LearningEvent, (LearningEvent.user_id.in_(target_uids), LearningEvent.classroom_id == classroom_id)),
            (NodeState, (NodeState.player_quest_id.in_(quest_ids),)),
            (PlayerQuest, (PlayerQuest.user_id.in_(target_uids), PlayerQuest.classroom_id == classroom_id)),
            (StorySession, (StorySession.user_id.in_(target_uids), StorySession.classroom_id == classroom_id)),
            (MaterialParticipation, (MaterialParticipation.user_id.in_(target_uids), MaterialParticipation.classroom_id == classroom_id)),
            (TaskStarBest, (TaskStarBest.user_id.in_(target_uids), TaskStarBest.classroom_id == classroom_id)),
            (ChapterProgressState, (ChapterProgressState.user_id.in_(target_uids), ChapterProgressState.classroom_id == classroom_id)),
            (LearningRecord, (LearningRecord.user_id.in_(target_uids), LearningRecord.classroom_id == classroom_id)),
            (SubmissionPayload, (SubmissionPayload.submission_id.in_(submission_ids),)) if submission_ids else None,
            (PracticeRound, (PracticeRound.user_id.in_(target_uids), PracticeRound.classroom_id == classroom_id)),
            (AssessmentAttempt, (AssessmentAttempt.user_id.in_(target_uids), AssessmentAttempt.classroom_id == classroom_id)),
            (Submission, (Submission.user_id.in_(target_uids), Submission.classroom_id == classroom_id)),
            (WorldFlag, (WorldFlag.user_id.in_(target_uids), WorldFlag.classroom_id == classroom_id)),
            (BuildingUnlock, (BuildingUnlock.user_id.in_(target_uids), BuildingUnlock.classroom_id == classroom_id)),
            (PlayerPosition, (PlayerPosition.user_id.in_(target_uids), PlayerPosition.classroom_id == classroom_id)),
        ):
            if entry is None:
                continue
            model, conditions = entry
            deleted[model.__tablename__] = delete_rows(db, model, *conditions)
        if SubmissionPayload.__tablename__ not in deleted:
            deleted[SubmissionPayload.__tablename__] = 0
        if clear_question_exposures:
            deleted[QuestionExposure.__tablename__] = delete_rows(
                db,
                QuestionExposure,
                QuestionExposure.user_id.in_(target_uids),
                QuestionExposure.course_instance_id == classroom.course_id,
            )
        return deleted

    target_chapter_ids = sorted({int(cid) for cid in chapter_ids})
    if not target_chapter_ids:
        raise HTTPException(422, "请至少选择一个要重置的章节")

    valid_chapters = set(
        db.scalars(
            select(Chapter.id).where(
                Chapter.id.in_(target_chapter_ids),
                Chapter.course_instance_id == classroom.course_id,
                Chapter.deleted_at.is_(None),
            )
        )
    )
    if len(valid_chapters) != len(target_chapter_ids):
        raise HTTPException(422, "所选章节不存在或不属于当前课程")

    activity_ids = list(
        db.scalars(
            select(Activity.id).execution_options(include_deleted=True).where(
                Activity.course_instance_id == classroom.course_id,
                Activity.chapter_id.in_(target_chapter_ids),
            )
        )
    )
    quest_def_ids = list(
        db.scalars(
            select(QuestDefinition.id).execution_options(include_deleted=True).where(
                QuestDefinition.course_instance_id == classroom.course_id,
                QuestDefinition.chapter_id.in_(target_chapter_ids),
            )
        )
    )
    story_def_ids = list(
        db.scalars(
            select(StoryDefinition.id).execution_options(include_deleted=True).where(
                StoryDefinition.course_instance_id == classroom.course_id,
                StoryDefinition.chapter_id.in_(target_chapter_ids),
            )
        )
    )
    mat_ids_in_target = set(
        db.scalars(select(MaterialChapter.material_id).where(MaterialChapter.chapter_id.in_(target_chapter_ids)))
    )
    shared_mat_ids = (
        set(
            db.scalars(
                select(MaterialChapter.material_id).where(
                    MaterialChapter.material_id.in_(mat_ids_in_target),
                    ~MaterialChapter.chapter_id.in_(target_chapter_ids),
                )
            )
        )
        if mat_ids_in_target
        else set()
    )
    exclusive_mat_ids = sorted(mat_ids_in_target - shared_mat_ids)

    if cleared_scope is not None:
        # Older fixed practice drafts used the question ID alone. Keep keys used by sibling chapters.
        fixed_questions = select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id.in_(activity_ids))
        other_questions = select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id.not_in(activity_ids))
        cleared_scope.update(
            chapter_ids=target_chapter_ids,
            activity_ids=sorted(activity_ids),
            material_ids=exclusive_mat_ids,
            legacy_question_ids=sorted(db.scalars(fixed_questions.except_(other_questions))),
        )

    submission_ids: list[str] = []
    if activity_ids:
        statuses = db.execute(
            select(Submission.id, Submission.status)
            .where(
                Submission.user_id.in_(target_uids),
                Submission.classroom_id == classroom_id,
                Submission.activity_id.in_(activity_ids),
            )
            .with_for_update()
        ).all()
        if any(status in PENDING_SUBMISSIONS for _, status in statuses):
            raise HTTPException(409, "所选章节还有未完成或状态待确认的判题提交，请处理完成后再重置")
        submission_ids = [submission_id for submission_id, _ in statuses]
    _check_active_assistant(db, classroom_id, target_uids)

    deleted = {}
    for model in (TaskStarBest, ChapterProgressState, MaterialExerciseAttempt):
        deleted[model.__tablename__] = delete_rows(db, model, model.user_id.in_(target_uids),
                                                  model.classroom_id == classroom_id, model.chapter_id.in_(target_chapter_ids))
    deleted[MaterialParticipation.__tablename__] = delete_rows(
        db,
        MaterialParticipation,
        MaterialParticipation.user_id.in_(target_uids),
        MaterialParticipation.classroom_id == classroom_id,
        MaterialParticipation.chapter_id.in_(target_chapter_ids),
    )

    if quest_def_ids:
        player_quest_ids = list(
            db.scalars(
                select(PlayerQuest.id).where(
                    PlayerQuest.user_id.in_(target_uids),
                    PlayerQuest.classroom_id == classroom_id,
                    PlayerQuest.quest_id.in_(quest_def_ids),
                )
            )
        )
    else:
        player_quest_ids = []
    if player_quest_ids:
        deleted[LearningEvent.__tablename__] = delete_rows(db, LearningEvent, LearningEvent.player_quest_id.in_(player_quest_ids))
        deleted[NodeState.__tablename__] = delete_rows(db, NodeState, NodeState.player_quest_id.in_(player_quest_ids))
        deleted[PlayerQuest.__tablename__] = delete_rows(db, PlayerQuest, PlayerQuest.id.in_(player_quest_ids))
    else:
        deleted[LearningEvent.__tablename__] = 0
        deleted[NodeState.__tablename__] = 0
        deleted[PlayerQuest.__tablename__] = 0

    story_filters = []
    if story_def_ids:
        story_filters.append(StorySession.story_id.in_(story_def_ids))
    if activity_ids:
        story_filters.append(StorySession.pending_activity_id.in_(activity_ids))
    if story_filters:
        deleted[StorySession.__tablename__] = delete_rows(
            db,
            StorySession,
            StorySession.user_id.in_(target_uids),
            StorySession.classroom_id == classroom_id,
            or_(*story_filters),
        )
    else:
        deleted[StorySession.__tablename__] = 0

    chapter_question_ids: set[str] = set()
    if clear_question_exposures:
        chapter_question_ids.update(
            db.scalars(select(QuestionChapter.question_id).where(QuestionChapter.chapter_id.in_(target_chapter_ids)))
        )
        chapter_question_ids.update(
            db.scalars(
                select(QuestionKnowledgePoint.question_id)
                .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
                .where(KnowledgePoint.chapter_id.in_(target_chapter_ids))
            )
        )
        if activity_ids:
            chapter_question_ids.update(
                db.scalars(select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id.in_(activity_ids)))
            )
            chapter_question_ids.update(
                db.scalars(
                    select(PracticeRoundItem.question_id)
                    .join(PracticeRound, PracticeRound.id == PracticeRoundItem.round_id)
                    .where(
                        PracticeRound.user_id.in_(target_uids),
                        PracticeRound.classroom_id == classroom_id,
                        PracticeRound.activity_id.in_(activity_ids),
                    )
                )
            )

    if activity_ids:
        deleted[LearningRecord.__tablename__] = delete_rows(
            db,
            LearningRecord,
            LearningRecord.user_id.in_(target_uids),
            LearningRecord.classroom_id == classroom_id,
            LearningRecord.activity_id.in_(activity_ids),
        )
        deleted[CottageCodeFrame.__tablename__] = (
            delete_rows(db, CottageCodeFrame, CottageCodeFrame.submission_id.in_(submission_ids))
            if submission_ids
            else 0
        )
        deleted[SubmissionPayload.__tablename__] = (
            delete_rows(db, SubmissionPayload, SubmissionPayload.submission_id.in_(submission_ids))
            if submission_ids
            else 0
        )
        deleted[PracticeRound.__tablename__] = delete_rows(
            db,
            PracticeRound,
            PracticeRound.user_id.in_(target_uids),
            PracticeRound.classroom_id == classroom_id,
            PracticeRound.activity_id.in_(activity_ids),
        )
        deleted[AssessmentAttempt.__tablename__] = delete_rows(
            db,
            AssessmentAttempt,
            AssessmentAttempt.user_id.in_(target_uids),
            AssessmentAttempt.classroom_id == classroom_id,
            AssessmentAttempt.activity_id.in_(activity_ids),
        )
        deleted[Submission.__tablename__] = delete_rows(
            db,
            Submission,
            Submission.user_id.in_(target_uids),
            Submission.classroom_id == classroom_id,
            Submission.activity_id.in_(activity_ids),
        )
    else:
        for model in (LearningRecord, CottageCodeFrame, SubmissionPayload, PracticeRound, AssessmentAttempt, Submission):
            deleted[model.__tablename__] = 0

    if clear_question_exposures:
        deleted[QuestionExposure.__tablename__] = (
            delete_rows(
                db,
                QuestionExposure,
                QuestionExposure.user_id.in_(target_uids),
                QuestionExposure.course_instance_id == classroom.course_id,
                QuestionExposure.question_id.in_(sorted(chapter_question_ids)),
            )
            if chapter_question_ids
            else 0
        )

    # Clear any developer stage override flags when chapters are reset so progression stays consistent.
    deleted[WorldFlag.__tablename__] = delete_rows(
        db,
        WorldFlag,
        WorldFlag.user_id.in_(target_uids),
        WorldFlag.classroom_id == classroom_id,
        WorldFlag.key.in_([f"dev_stage_override:{cid}" for cid in target_chapter_ids]),
    )

    db.flush()

    from .market.catalog import MARKET_MAPS
    from .market.service import first_chapter_cleared, prune_invalid_titles

    prune_invalid_titles(db, classroom, target_uids)

    # Reconcile player positions: if a student stood in a reset chapter or a chapter that is now locked,
    # return them cleanly to the spawn point of their highest unlocked (or current reset) chapter.
    from .chapter_tasks.service import open_chapters
    from .teaching.world.fixed import chapter_unlock_status, demo_pass_enabled, resolve_player_chapter
    from .chapter_maps import geometry, land

    chapters = open_chapters(db, classroom)
    open_ids = {chapter.id for chapter in chapters}
    target_chapter_set = set(target_chapter_ids)
    users_by_id = {u.id: u for u in db.scalars(select(User).where(User.id.in_(target_uids)))}
    repositioned = 0
    for uid in target_uids:
        position = db.get(PlayerPosition, (uid, classroom_id))
        student = users_by_id.get(uid)
        if not position or not student:
            continue
        unlocked_ids, _ = chapter_unlock_status(db, student, classroom, chapters)
        unlocked_set = set(unlocked_ids)
        if position.map_key in MARKET_MAPS:
            if demo_pass_enabled(db, student, classroom_id) or first_chapter_cleared(db, uid, classroom):
                continue
        else:
            effective_chapter_id = position.chapter_id if position.chapter_id is not None else (chapters[0].id if chapters else None)
            if effective_chapter_id not in target_chapter_set:
                if effective_chapter_id in unlocked_set:
                    continue
                if position.chapter_id in open_ids and demo_pass_enabled(db, student, classroom_id):
                    continue
        chapter_id = resolve_player_chapter(chapters, position, unlocked_ids)
        active = next((ch for ch in chapters if ch.id == chapter_id), None)
        land(position, active, geometry(active)["spawn"])
        repositioned += 1
    deleted["player_positions_reset"] = repositioned
    return deleted


def reset_student_activity_progress(
    db: Session,
    classroom: Classroom,
    user_id: int,
    activity_id: str,
    *,
    cleared_scope: dict | None = None,
    clear_question_exposures: bool = False,
    delete_rows=delete_rows,
) -> dict[str, int]:
    """Reset a single practice or assessment activity for one student without touching other chapter data."""
    classroom_id = classroom.id
    activity = db.scalar(
        select(Activity).where(
            Activity.id == activity_id,
            Activity.course_instance_id == classroom.course_id,
            Activity.deleted_at.is_(None),
            Activity.owner_id.is_(None) | (Activity.owner_id == classroom.teacher_id),
        )
    )
    if not activity:
        raise HTTPException(404, "活动不存在或不属于当前课程")
    from .chapter_tasks.service import open_chapters

    if activity.chapter_id not in {chapter.id for chapter in open_chapters(db, classroom)}:
        raise HTTPException(403, "章节尚未开放")
    if activity.kind not in {"practice", "assessment"}:
        raise HTTPException(422, "仅支持重置练习或测验活动")

    statuses = db.execute(
        select(Submission.id, Submission.status)
        .where(
            Submission.user_id == user_id,
            Submission.classroom_id == classroom_id,
            Submission.activity_id == activity_id,
        )
        .with_for_update()
    ).all()
    if any(status in PENDING_SUBMISSIONS for _, status in statuses):
        raise HTTPException(409, "该活动还有未完成或状态待确认的判题提交，请处理完成后再重来")
    _check_active_assistant(db, classroom_id, [user_id])

    submission_ids = [submission_id for submission_id, _ in statuses]
    if cleared_scope is not None:
        fixed_questions = select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id == activity_id)
        other_questions = select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id != activity_id)
        cleared_scope.update(
            chapter_ids=[],
            activity_ids=[activity_id],
            material_ids=[],
            legacy_question_ids=sorted(db.scalars(fixed_questions.except_(other_questions))),
        )

    activity_question_ids: set[str] = set()
    if clear_question_exposures:
        activity_question_ids.update(
            db.scalars(select(ActivityQuestion.question_id).where(ActivityQuestion.activity_id == activity_id))
        )
        activity_question_ids.update(
            db.scalars(
                select(PracticeRoundItem.question_id)
                .join(PracticeRound, PracticeRound.id == PracticeRoundItem.round_id)
                .where(
                    PracticeRound.user_id == user_id,
                    PracticeRound.classroom_id == classroom_id,
                    PracticeRound.activity_id == activity_id,
                )
            )
        )
        rules = activity.content.get("practice_rules") if isinstance(activity.content, dict) else None
        goal_kp_ids = (
            [
                goal["knowledge_point_id"]
                for goal in (rules.get("goals") or [])
                if isinstance(goal, dict) and isinstance(goal.get("knowledge_point_id"), int)
            ]
            if isinstance(rules, dict)
            else []
        )
        if goal_kp_ids and activity.chapter_id is not None:
            activity_question_ids.update(
                db.scalars(
                    select(QuestionKnowledgePoint.question_id)
                    .join(QuestionChapter, QuestionChapter.question_id == QuestionKnowledgePoint.question_id)
                    .where(
                        QuestionChapter.chapter_id == activity.chapter_id,
                        QuestionKnowledgePoint.knowledge_point_id.in_(goal_kp_ids),
                    )
                )
            )

    deleted: dict[str, int] = {}
    deleted[TaskStarBest.__tablename__] = delete_rows(
        db, TaskStarBest, TaskStarBest.user_id == user_id, TaskStarBest.classroom_id == classroom_id,
        TaskStarBest.chapter_id == activity.chapter_id, TaskStarBest.task_key == activity.id,
        TaskStarBest.task_kind.in_(("objective", "programming")),
    )
    deleted[StorySession.__tablename__] = delete_rows(
        db,
        StorySession,
        StorySession.user_id == user_id,
        StorySession.classroom_id == classroom_id,
        StorySession.pending_activity_id == activity_id,
    )
    for model in (LearningRecord, PracticeRound, AssessmentAttempt):
        deleted[model.__tablename__] = delete_rows(
            db, model, model.user_id == user_id, model.classroom_id == classroom_id, model.activity_id == activity_id,
        )
    deleted[CottageCodeFrame.__tablename__] = (
        delete_rows(db, CottageCodeFrame, CottageCodeFrame.submission_id.in_(submission_ids))
        if submission_ids
        else 0
    )
    deleted[SubmissionPayload.__tablename__] = (
        delete_rows(db, SubmissionPayload, SubmissionPayload.submission_id.in_(submission_ids))
        if submission_ids
        else 0
    )
    deleted[Submission.__tablename__] = delete_rows(
        db,
        Submission,
        Submission.user_id == user_id,
        Submission.classroom_id == classroom_id,
        Submission.activity_id == activity_id,
    )
    if clear_question_exposures:
        deleted[QuestionExposure.__tablename__] = (
            delete_rows(
                db,
                QuestionExposure,
                QuestionExposure.user_id == user_id,
                QuestionExposure.course_instance_id == classroom.course_id,
                QuestionExposure.question_id.in_(sorted(activity_question_ids)),
            )
            if activity_question_ids
            else 0
        )
    # Only revoke a milestone supported by the evidence being reset. In particular,
    # replaying a Boss does not revoke a star threshold already earned by other work.
    state = db.get(ChapterProgressState, (user_id, classroom_id, activity.chapter_id))
    if state is not None and activity.content.get("published", True):
        if activity.kind == "assessment" and deleted[AssessmentAttempt.__tablename__]:
            state.chapter_cleared_at = None
        elif deleted[TaskStarBest.__tablename__]:
            from .chapter_tasks.stars import chapter_metrics
            metrics, _, bosses = chapter_metrics(db, user_id, classroom, db.get(Chapter, activity.chapter_id))
            if metrics["earned_stars"] < metrics["threshold_stars"]:
                state.boss_unlocked_at = None
                if not bosses:
                    state.chapter_cleared_at = None
        if state.boss_unlocked_at is None and state.chapter_cleared_at is None:
            db.delete(state)
            deleted[ChapterProgressState.__tablename__] = 1
    db.flush()
    from .market.service import prune_invalid_titles

    prune_invalid_titles(db, classroom, [user_id])
    return deleted
