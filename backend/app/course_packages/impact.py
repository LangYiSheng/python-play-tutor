"""Compute replacement impact without changing course content or learner history."""
from collections import Counter
from dataclasses import dataclass
import hashlib

from app.answer_values import same_json
from app.case_evidence import authored_answer
from app.course_scope import course_class_ids

from sqlalchemy import func, select

from app.course_packages.snapshot import stable_id
from app.course_packages.snapshot import chapters_with_maps, package_snapshot
from app.course_instances import MODEL_NAMES, content_mapping
from app.course_packages.contracts import PACKAGE_MODELS
from app.integration_models import AssistantSession
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.materials.storage import get_storage
from app.practice_changes import affected_rounds, practice_quotas
from app.models import (
    AssessmentAttempt, Classroom, LearningRecord, Material, MaterialParticipation, PracticeRound,
    PracticeRoundItem, Submission, TaskStarBest, TownPreviewStudent,
)


@dataclass
class ImportChanges:
    """Execution details live only for the duration of the locked import."""

    round_ids: tuple[str, ...] = ()
    changed_assessments: tuple[str, ...] = ()


def _reserved(data, *, assessment):
    if assessment:
        return {qid for row in data["activity"].values() if row["kind"] == "assessment" for qid in row["question_ids"]}
    return {qid for page in data.get("inserted_pages", {}).values() for qid in page["config"].get("question_ids", ())}


def _practice_updates(db, instance, current, incoming, maps, diff, protect, changes):
    """Compare stable IDs first. Only resolve affected slots within the target course."""
    changed = set(diff["answers"]["updated"])
    for stable in diff["question"]["updated"]:
        before, after = current["question"][stable], incoming["question"][stable]
        if (any(not same_json(before.get(k), after.get(k))
                for k in ("kind", "prompt", "options", "samples", "starter_code", "structure"))
                or (before["status"] == "ready" and after["status"] != "ready")
                or any(set(before[k]) - set(after[k]) for k in ("knowledge_point_ids", "chapter_ids"))
                or any(before["source"].get(k) != after["source"].get(k) for k in ("material_id", "difficulty"))
                or (before["source"].get("usage") != "assessment" and after["source"].get("usage") == "assessment")):
            changed.add(stable)
    reserved = _reserved(incoming, assessment=True) - _reserved(current, assessment=True)
    changed.update(reserved)
    changed.update(_reserved(incoming, assessment=False) - _reserved(current, assessment=False))
    affected_activities, assessments = set(), set()
    for stable in diff["activity"]["updated"]:
        before, after = current["activity"][stable], incoming["activity"][stable]
        old, new = before["content"], after["content"]
        if after["kind"] == "assessment":
            if before["question_ids"] != after["question_ids"]:
                assessments.add(maps["activity"][stable])
        elif (before["question_ids"] != after["question_ids"] or before["chapter_id"] != after["chapter_id"]
              or (old.get("published", True) and not new.get("published", True))
              or practice_quotas(old.get("practice_rules")) != practice_quotas(new.get("practice_rules"))):
            affected_activities.add(maps["activity"][stable])
    changes.changed_assessments = tuple(sorted(assessments))
    if reserved:
        # A package cannot bypass the protection on assigning an active
        # student's practice question to a formal test.
        by_id = {maps["question"][qid]: qid for qid in reserved if qid in maps["question"]}
        for qid, cid in db.execute(
            select(PracticeRoundItem.question_id, PracticeRound.classroom_id)
            .join(PracticeRound, PracticeRound.id == PracticeRoundItem.round_id)
            .where(PracticeRound.classroom_id.in_(course_class_ids(instance.id)), PracticeRound.status == "in_progress",
                   PracticeRound.mode != "arena", PracticeRoundItem.question_id.in_(by_id.keys()),
                   PracticeRound.user_id.not_in(select(TownPreviewStudent.student_user_id))).distinct()
        ):
            protect("question", by_id[qid], [cid], "题目已进入学生练习题单，不能选入测验")
    rounds = affected_rounds(db, instance.id, question_ids=[maps["question"][qid] for qid in changed if qid in maps["question"]],
                             activity_ids=affected_activities)
    changes.round_ids = tuple(row.id for row in rounds)
    return rounds


def has_learning_history(db, course_id):
    from app.models import ChapterProgressState, PlayerPosition, TaskStarBest

    return any(
        db.scalar(select(model).where(model.classroom_id.in_(course_class_ids(course_id))).limit(1)) is not None
        for model in (
            MaterialExerciseAttempt,
            MaterialParticipation,
            ChapterProgressState,
            TaskStarBest,
            LearningRecord,
            Submission,
            AssessmentAttempt,
            PracticeRound,
            AssistantSession,
            PlayerPosition,
        )
    )


def preview_impact(db, instance, bundle, *, changes=None):
    from app.course_packages.exams import current_rows as current_exam_rows, preview_exams
    from app.course_packages.narrations import preview_narrations, revision

    narration_revision = revision(db, instance)
    snapshot = package_snapshot(db, instance) if instance else None
    previous = snapshot[0] if snapshot else {MODEL_NAMES[model]: [] for model in PACKAGE_MODELS}
    diff = {}

    def compare(kind, old, new):
        diff[kind] = {
            "added": sorted(new.keys() - old.keys()),
            "removed": sorted(old.keys() - new.keys()),
            "updated": sorted(key for key in old.keys() & new.keys() if not same_json(old[key], new[key])),
        }

    for kind, incoming in bundle["data"].items():
        if kind == "chapter":
            incoming = chapters_with_maps(incoming, instance.id if instance else None)
        compare(kind, {row["id"]: row for row in previous.get(kind, [])}, {row["id"]: row for row in incoming})
    diff["narrations"] = preview_narrations(db, instance, bundle)
    if current_exam_rows(db, instance) or bundle.get("exams_present") or bundle.get("exams"):
        diff["exams"] = preview_exams(db, instance, bundle)
    structures = {row["id"]: row.get("structure") for row in bundle["data"]["question"]}
    normalized = {row["id"]: {**row, "answer": authored_answer(structures[row["id"]], row["answer"])}
                  for row in bundle["secrets"]}
    compare("answers", {row["id"]: row for row in snapshot[1]} if snapshot else {}, normalized)
    old_config = snapshot[2] if snapshot else {}
    old_assets = {row["id"]: row["sha256"] for row in old_config.get("_assets", [])}
    if snapshot:
        material_assets = {row["id"]: row["asset_id"] for row in previous["material"]}
        adapter = get_storage()
        for material in snapshot[3][Material]:
            if material.storage_key:
                try:
                    digest = hashlib.sha256()
                    for chunk in adapter.chunks(material.storage_key, 0, adapter.size(material.storage_key) - 1):
                        digest.update(chunk)
                    old_assets[material_assets[stable_id(material)]] = digest.hexdigest()
                except Exception:
                    old_assets[material_assets[stable_id(material)]] = None
    compare("assets", old_assets, {row["id"]: row["sha256"] for row in bundle["assets"]})
    compare(
        "manifest",
        {"package_id": instance.package_id, "name": instance.name, "package_version": instance.package_version} if instance else {},
        {key: bundle["manifest"][key] for key in ("package_id", "name", "package_version")},
    )
    blockers, learning_impact = [], []
    rounds = []
    if instance:
        from app.db import RetirableContent
        from app.course_studio.jobs import has_active_course_jobs

        if has_active_course_jobs(db, instance.id):
            blockers.append("课程备课任务仍在处理，请完成后重新预览")
        for model in PACKAGE_MODELS:
            if not issubclass(model, RetirableContent):
                continue
            incoming_ids = {row["id"] for row in bundle["data"][MODEL_NAMES[model]]}
            retired = db.scalars(
                select(model.stable_id)
                .where(model.course_instance_id == instance.id, model.deleted_at.is_not(None), model.stable_id.in_(incoming_ids))
                .execution_options(include_deleted=True)
            ).all()
            if retired:
                blockers.append(f"{MODEL_NAMES[model]} 包含已删除且保留历史的ID，请为新内容使用新ID：" + "、".join(retired[:10]))
    if instance and db.scalar(
        select(Material.id).where(Material.course_instance_id == instance.id, Material.status.in_(["queued", "processing"])).limit(1)
    ):
        blockers.append("课程资料仍在转换，请完成后重新预览")
    if instance and has_learning_history(db, instance.id):
        if instance.package_id != bundle["manifest"]["package_id"]:
            blockers.append("课程已有班级学习记录，请新建课程后导入其他课程包")
        elif any(diff[MODEL_NAMES[model]]["removed"] for model in PACKAGE_MODELS):
            blockers.append("课程已有班级学习记录，本次更新包含删除定义；请保留原ID并停用内容后重新预览")
    if instance:
        incoming = {kind: {row["id"]: row for row in values} for kind, values in bundle["data"].items()}
        current = {kind: {row["id"]: row for row in values} for kind, values in previous.items()}
        maps = content_mapping(db, instance)
        # Retired definitions still own historical foreign keys, even when no
        # learner has used them. Package replacement must not hard-delete their
        # current parents or fail later as an unexplained integrity error.
        from sqlalchemy import or_

        table_kinds = {model.__tablename__: MODEL_NAMES[model] for model in PACKAGE_MODELS}
        for model in PACKAGE_MODELS:
            if not issubclass(model, RetirableContent):
                continue
            references = []
            for foreign in model.__table__.foreign_keys:
                kind = table_kinds.get(foreign.column.table.name)
                if kind:
                    removed_keys = [maps[kind][key] for key in diff[kind]["removed"]]
                    if removed_keys:
                        references.append(foreign.parent.in_(removed_keys))
            if references and db.scalar(
                select(model)
                .where(model.course_instance_id == instance.id, model.deleted_at.is_not(None), or_(*references))
                .execution_options(include_deleted=True)
                .limit(1)
            ):
                blockers.append("待移除定义仍被历史保留内容引用，请先使用级联删除预览处理，再重新导入")
        attempts = list(db.scalars(select(AssessmentAttempt).where(AssessmentAttempt.classroom_id.in_(course_class_ids(instance.id)))))
        practices = list(db.scalars(select(PracticeRound).where(PracticeRound.classroom_id.in_(course_class_ids(instance.id)))))
        submissions = list(db.scalars(select(Submission).where(Submission.classroom_id.in_(course_class_ids(instance.id)))))
        room_names = dict(db.execute(select(Classroom.id, Classroom.name).where(Classroom.course_id == instance.id)).all())

        def protect(kind, stable_id, class_ids, reason):
            counts = Counter(class_ids)
            if not counts:
                return
            reason += "（" + "、".join(f"{room_names[cid]} {n} 条" for cid, n in sorted(counts.items())) + "）"
            learning_impact.append({"kind": kind, "stable_id": stable_id, "affected_records": sum(counts.values()), "reason": reason})
            blockers.append(reason)

        removed_pages = set(diff["inserted_pages"]["removed"])
        if removed_pages:
            attempts_by_page = {}
            page = MaterialInsertedPage
            attempt = MaterialExerciseAttempt
            for stable, page_id, cid, count in db.execute(
                select(page.stable_id, page.id, attempt.classroom_id, func.count())
                .join(attempt, attempt.inserted_page_id == page.id)
                .where(page.course_instance_id == instance.id)
                .group_by(page.stable_id, page.id, attempt.classroom_id)
            ):
                key = stable or str(page_id)
                if key in removed_pages:
                    attempts_by_page.setdefault(key, {})[cid] = count
            for stable, classrooms in attempts_by_page.items():
                protect("inserted_pages", stable, classrooms, "随堂插页已有作答记录，请保留原插页")
        for stable in diff["question"]["updated"]:
            key = maps["question"][stable]
            if current["question"][stable]["kind"] != incoming["question"][stable]["kind"]:
                count = [r.classroom_id for r in submissions if r.question_id == key] + [r.classroom_id for r in attempts if key in r.question_ids]
                count.extend(db.scalars(select(MaterialExerciseAttempt.classroom_id).where(MaterialExerciseAttempt.question_id == key)))
                count.extend(db.scalars(select(PracticeRound.classroom_id).join(PracticeRoundItem).where(
                    PracticeRoundItem.question_id == key, PracticeRound.classroom_id.in_(course_class_ids(instance.id)))))
                protect("question", stable, count, "已有正式题目证据，改变题型需要新的题目ID")
        for stable in diff["activity"]["updated"]:
            old, new = current["activity"][stable], incoming["activity"][stable]
            key = maps["activity"][stable]
            if old["content"].get("practice_kind", "objective") != new["content"].get("practice_kind", "objective") or old["kind"] != new["kind"]:
                class_ids = [row.classroom_id for rows in (attempts, submissions, practices) for row in rows if row.activity_id == key]
                class_ids.extend(db.scalars(select(LearningRecord.classroom_id).where(
                    LearningRecord.classroom_id.in_(course_class_ids(instance.id)), LearningRecord.activity_id == key)))
                class_ids.extend(db.scalars(select(TaskStarBest.classroom_id).where(
                    TaskStarBest.classroom_id.in_(course_class_ids(instance.id)), TaskStarBest.task_key == key,
                    TaskStarBest.task_kind.in_(("objective", "programming")))))
                protect("activity", stable, class_ids, "活动已有学习或测验证据，改变活动类型或练习类别需要新的活动ID")
        if instance.package_id == bundle["manifest"]["package_id"]:
            rounds = _practice_updates(db, instance, current, incoming, maps, diff, protect, changes or ImportChanges())
    warnings = ["各班的开放时间和暂停状态单独维护。", "同 ID 更新保留历史提交与练习最高星级。"]
    practice_revision = None
    if rounds:
        previews = set(db.scalars(select(TownPreviewStudent.student_user_id).where(
            TownPreviewStudent.classroom_id.in_(course_class_ids(instance.id))
        )))
        demo_count = sum(row.user_id in previews for row in rounds)
        arena_count = sum(row.mode == "arena" for row in rounds)
        warnings.append(f"更新将结束 {len(rounds)} 个进行中的轮次，其中教师体验 {demo_count} 个。"
                        f"练习 {len(rounds) - arena_count} 个，训练场 {arena_count} 个。已结束的轮次和原始提交保留。")
        practice_revision = hashlib.sha256(repr([(r.id, r.revision, r.total_count, r.user_id in previews) for r in rounds]).encode()).hexdigest()
    return {
        "practice_revision": practice_revision, "ending_sessions": len(rounds),
        "narration_revision": narration_revision,
        "diff": diff,
        "blockers": list(dict.fromkeys(blockers)),
        "learning_impact": learning_impact,
        "warnings": warnings,
    }
