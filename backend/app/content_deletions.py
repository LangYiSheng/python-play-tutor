"""Two-stage, classroom-scoped retirement with impact review and retained evidence."""
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from hashlib import sha256
import json
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from .activity_question_cleanup import activity_question_cleanup
from .auth import as_utc, require_teacher
from .chapter_maps import reconcile_course_first_chapter_map
from .course_content.analytics_scope import formal_students
from .course_content.question_contracts import QUESTION_BANK_BATCH_LIMIT
from .course_scope import course_class_ids
from .db import Base, get_db
from .deletion_models import ContentDeletionPreview
from .material_blocks.models import MaterialInsertedPage
from .material_blocks.service import detach_questions, remove_page
from .models import (
    Activity, ActivityQuestion, Chapter, ChapterRelease, Classroom, CourseInstance,
    KnowledgePoint, Material, MaterialChapter, Question, QuestionChapter, QuestionKnowledgePoint,
    PracticeRound, PracticeRoundItem, TownPreviewStudent, User, now,
)
from .practice_changes import affected_rounds, end_rounds, pause_practice, practice_shortage
from .practice_rules import candidate_pool
from .teacher_scope import commit_content, require_scope, teacher_instance_id

router = APIRouter(prefix="/teacher/courses/{course_id}/content-deletions", tags=["content-deletions"])
MODELS = {"chapter": Chapter, "material": Material, "question": Question, "activity": Activity,
          "knowledge_point": KnowledgePoint}
LABELS = {"chapter": "章节", "material": "资料", "question": "题目", "activity": "活动",
          "knowledge_point": "知识点"}
Kind = Literal["chapter", "material", "question", "activity", "knowledge_point"]
Teacher = Annotated[User, Depends(require_teacher)]
Database = Annotated[Session, Depends(get_db)]


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Kind
    id: str = Field(min_length=1, max_length=100)


class PreviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    targets: list[Target] = Field(min_length=1, max_length=QUESTION_BANK_BATCH_LIMIT)
    include_related_questions: bool = False

    @field_validator("targets")
    @classmethod
    def check_target_limit(cls, targets: list[Target]) -> list[Target]:
        # Chapters and other parent objects can expand to many more targets.
        if len(targets) > 100 and any(target.kind != "question" for target in targets):
            raise ValueError("包含章节、资料、活动或知识点时，每次最多选择 100 项")
        return targets


class ConfirmInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: str = Field(min_length=1, max_length=200)
    confirmed: Literal[True]


@dataclass
class DeletionChanges:
    """Private execution plan. Only aggregate impacts are sent to the teacher."""

    rules: dict[str, dict] = field(default_factory=dict)
    pause: set[str] = field(default_factory=set)
    assessments: set[str] = field(default_factory=set)
    rounds: list[PracticeRound] = field(default_factory=list)
    student_works: dict = field(default_factory=dict)


def _plan_practices(db, user, instance_id, rows, retiring, blockers, point_ids, questions_by_activity):
    changes = DeletionChanges()
    question_ids = set(retiring["question"])
    adjustments = []
    affected_activities = set(retiring["activity"])
    affected_activities.update(
        key for key, selected in questions_by_activity.items()
        if rows["activity"][key].kind == "practice" and question_ids.intersection(selected)
    )
    question_points = set(db.scalars(select(QuestionKnowledgePoint.knowledge_point_id).where(
        QuestionKnowledgePoint.question_id.in_(question_ids)
    ))) if question_ids else set()
    for key, activity in rows["activity"].items():
        rules = activity.content.get("practice_rules")
        if key in affected_activities or not rules or not (point_ids or question_ids):
            continue
        goals = [goal for goal in rules["goals"] if goal["knowledge_point_id"] not in point_ids]
        removed = len(rules["goals"]) - len(goals)
        published = activity.content.get("published", True)
        if not removed and (not published or not any(goal["knowledge_point_id"] in question_points for goal in goals)):
            continue
        updated = {**rules, "goals": goals}
        shortage = None
        if published:
            pool = candidate_pool(db, activity, rules=updated) if goals else {}
            # An unrelated shortage elsewhere in the course is not a consequence
            # of this deletion. Only recheck a changed pool or changed targets.
            if not removed:
                if not any(question_ids.intersection(choices) for choices in pool.values()):
                    continue
                if practice_shortage(db, activity, rules=updated, pool=pool):
                    continue
            for choices in pool.values():
                for qid in question_ids.intersection(choices):
                    del choices[qid]
            shortage = practice_shortage(db, activity, rules=updated, pool=pool)
        if not removed and not shortage:
            continue
        if user.role != "admin" and activity.owner_id != user.id:
            blockers.append({"kind": "activity", "id": key, "message": f"无权调整练习“{activity.title}”，请联系管理员"})
        if removed:
            changes.rules[key] = updated
        if shortage:
            changes.pause.add(key)
        affected_activities.add(key)
        reasons = []
        if removed:
            reasons.append(f"移除 {removed} 个知识点目标")
        if not goals:
            reasons.append("已无可用目标，保留为空题单草稿")
        elif shortage:
            reasons.append(f"{shortage}，转为未发布草稿")
        elif published:
            reasons.append("其余目标仍可抽题，保持发布")
        adjustments.append({"kind": "activity", "id": key, "title": activity.title, "reason": "。".join(reasons),
                            "paused": bool(shortage), "removed_goals": removed})
    changes.rounds = affected_rounds(
        db, instance_id, question_ids=question_ids, activity_ids=affected_activities,
        point_ids=point_ids, chapter_ids=map(int, retiring["chapter"]), material_ids=map(int, retiring["material"]),
    )
    return changes, adjustments


def _learning_impact(db, instance_id, evidence, changes):
    """Separate formal students from teacher previews, including unsubmitted work."""
    records = [(row["classroom_id"], row["user_id"]) for group in evidence.values() for row in group
               if row.get("classroom_id") is not None and row.get("user_id") is not None]
    user_ids = {uid for _, uid in records}
    formal = set(db.scalars(formal_students().where(User.id.in_(user_ids)))) if user_ids else set()
    previews = set(db.scalars(select(TownPreviewStudent.student_user_id).where(
        TownPreviewStudent.student_user_id.in_(user_ids)
    ))) if user_ids else set()
    learners_by_class = defaultdict(set)
    for cid, uid in records:
        if uid in formal:
            learners_by_class[cid].add(uid)
    ending = Counter(row.classroom_id for row in changes.rounds)
    preview_ending = Counter(row.classroom_id for row in changes.rounds if row.user_id in previews)
    classrooms = [
        {"id": cid, "name": name, "students": len(learners_by_class[cid]),
         "ending_sessions": ending[cid], "ending_preview_sessions": preview_ending[cid]}
        for cid, name in db.execute(select(Classroom.id, Classroom.name).where(
            Classroom.course_id == instance_id, Classroom.id.in_(set(learners_by_class) | set(ending))
        ).order_by(Classroom.id))
    ]
    answered = {item["round_id"] for item in evidence.get("practice_round_items", ()) if item["status"] != "unanswered"}
    sheets = [sheet for sheet in evidence.get("assessment_attempts", ())
              if sheet["activity_id"] in changes.assessments and sheet["user_id"] in formal]
    return {
        "classrooms": classrooms, "affected_students": len(formal),
        "ending_sessions": len(changes.rounds), "ending_preview_sessions": sum(preview_ending.values()),
        "ending_arena_sessions": sum(row.mode == "arena" for row in changes.rounds),
        "ending_started_sessions": sum(row.id in answered for row in changes.rounds),
        "recalculated_sheets": sum(sheet["state"] == "submitted" for sheet in sheets),
        "updated_drafts": sum(sheet["state"] != "submitted" for sheet in sheets),
    }


def title(row):
    return row.title


def studio_sources(point):
    metadata = (point.content or {}).get("course_studio")
    sources = metadata.get("sources") if isinstance(metadata, dict) else None
    return sources if isinstance(sources, list) else []


def material_source_id(source):
    return str(source.get("material_stable_id") or "") if isinstance(source, dict) else ""


def _load_course_rows_and_selections(db, instance_id: int):
    rows = {
        kind: {
            str(row.id): row
            for row in db.scalars(
                select(model)
                .where(model.course_instance_id == instance_id)
                .execution_options(populate_existing=(model is Activity))
            )
        }
        for kind, model in MODELS.items()
    }
    act_ids = [r.id for r in rows["activity"].values()]
    selections = (
        list(db.scalars(select(ActivityQuestion).where(ActivityQuestion.activity_id.in_(act_ids))))
        if act_ids
        else []
    )
    return rows, selections


def _student_work_targets(db, user, course_id, questions, question_ids):
    from .creation import Work

    ids = {qid for qid in question_ids if questions[qid].origin == "student"}
    if not ids:
        return {}
    query = (select(Work, Classroom).join(Classroom, Classroom.id == Work.room)
             .where(Work.question.in_(ids), Classroom.course_id == course_id,
                    Work.state.in_(("accepted", "paused", "draft", "review", "retired", "archived")))
             .order_by(Work.id).with_for_update(of=Work))
    works = {}
    for work, room in db.execute(query):
        if user.role != "admin" and room.teacher_id != user.id:
            raise HTTPException(403, "只能下架自己班级的作品")
        if work.question in works:
            raise HTTPException(409, "作品关联异常，请核对后重试")
        works[work.question] = work
        question_ids[work.question] = f"学生创作 · {room.name} · 从题库移除并同步下架"
    if works.keys() != ids:
        raise HTTPException(409, "学生作品已变更，请刷新题库")
    return works


def plan_deletion(db, user, instance, targets, *, preloaded_rows=None, preloaded_selections=None):
    if preloaded_rows is not None and preloaded_selections is not None:
        rows, selections = preloaded_rows, preloaded_selections
    else:
        rows, selections = _load_course_rows_and_selections(db, instance.id)
    retiring = {kind: {} for kind in MODELS}
    blockers, detach, preserved = [], [], []

    def add(kind, key, reason):
        key = str(key)
        if key in rows[kind] and key not in retiring[kind]:
            row = rows[kind][key]
            if user.role != "admin" and hasattr(row, "owner_id") and row.owner_id != user.id:
                blockers.append({"message": f"无权删除{LABELS[kind]}“{title(row)}”，请联系管理员", "kind": kind, "id": key})
            retiring[kind][key] = reason
            return True
        return False

    for target in targets:
        row = rows[target["kind"]].get(target["id"])
        require_scope(row, instance.id)
        if user.role != "admin" and row.owner_id != user.id:
            raise HTTPException(403, "只能删除自己管理的内容，共享课程由管理员维护")
        add(target["kind"], target["id"], target.get("reason") or "本次选择")

    questions_by_activity: dict[str, set[str]] = {key: set() for key in rows["activity"]}
    for link in selections:
        act_key = str(link.activity_id)
        if act_key in questions_by_activity:
            questions_by_activity[act_key].add(str(link.question_id))

    # Only a direct selection of activities offers pool cleanup. An activity
    # implicitly retired by a chapter or question must never expand this scope.
    cleanup = None
    if targets and all(target["kind"] == "activity" for target in targets):
        cleanup = activity_question_cleanup(
            db, user, instance.id, rows["activity"], rows["question"], set(retiring["activity"]), questions_by_activity,
        )
        if all(target.get("include_related_questions") for target in targets):
            for qid, reason in cleanup.removable.items():
                add("question", qid, reason)

    for kind in ("knowledge_point", "activity"):
        for key, row in rows[kind].items():
            if str(row.chapter_id) in retiring["chapter"]:
                add(kind, key, "所属章节将删除")
    retiring_question_ids = set(retiring["question"])
    for key, selected in questions_by_activity.items():
        if selected and selected <= retiring_question_ids:
            add("activity", key, "删除所选题目后活动将为空")
    retired_material_ids = {str(rows["material"][key].stable_id) for key in retiring["material"] if rows["material"][key].stable_id}
    live_material_ids = {str(row.stable_id) for row in rows["material"].values() if row.stable_id} - retired_material_ids
    retained_sources = {}
    for key, row in rows["knowledge_point"].items():
        if key in retiring["knowledge_point"] or not retired_material_ids:
            continue
        sources = studio_sources(row)
        remaining = [source for source in sources if material_source_id(source) not in retired_material_ids]
        if len(remaining) == len(sources):
            continue
        has_summary = str((row.content or {}).get("summary_markdown") or "").strip()
        if not has_summary and not any(material_source_id(source) in live_material_ids for source in remaining):
            add("knowledge_point", key, "仅来源于本次删除的课件，将同步移除")
        else:
            retained_sources[key] = remaining

    point_ids = {int(key) for key in retiring["knowledge_point"]}
    changes, adjustments = _plan_practices(db, user, instance.id, rows, retiring, blockers, point_ids, questions_by_activity)
    for key in retiring["material"]:
        if rows["material"][key].status in {"queued", "processing"}:
            blockers.append({"message": f"资料“{title(rows['material'][key])}”仍在转换，请完成后重试", "kind": "material", "id": key})

    def unlink(kind, key, reason):
        row = rows[kind][str(key)]
        if user.role != "admin" and row.owner_id != user.id:
            issue = {"kind": kind, "id": str(key), "message": f"无权调整关联的{LABELS[kind]}“{title(row)}”，请联系管理员"}
            if issue not in blockers:
                blockers.append(issue)
        detach.append({"kind": kind, "id": str(key), "title": title(row), "reason": reason})

    for kind, model, source in (("material", MaterialChapter, "material_id"), ("question", QuestionChapter, "question_id")):
        for link in db.scalars(select(model).where(model.chapter_id.in_([int(key) for key in retiring["chapter"]]))):
            key = str(getattr(link, source))
            if key in rows[kind] and key not in retiring[kind]:
                unlink(kind, key, f"解除与章节“{title(rows['chapter'][str(link.chapter_id)])}”的关联；内容保留")
    for link in selections:
        if str(link.question_id) in retiring["question"] and str(link.activity_id) not in retiring["activity"]:
            if rows["activity"][link.activity_id].kind == "assessment":
                changes.assessments.add(link.activity_id)
            unlink("activity", link.activity_id, f"移除题目“{title(rows['question'][str(link.question_id)])}”，保留原始提交")
    if retiring["question"] or point_ids:
        for page in db.scalars(select(MaterialInsertedPage).where(MaterialInsertedPage.course_instance_id == instance.id)
                               .order_by(MaterialInsertedPage.material_id, MaterialInsertedPage.id)):
            if str(page.material_id) not in rows["material"] or str(page.material_id) in retiring["material"]:
                continue
            ids = set(page.config.get("question_ids", []))
            if page.block_type == "exercise" and ids.intersection(retiring["question"]):
                reason = "移除已清空的随堂练习页" if ids.issubset(retiring["question"]) else "从随堂练习页移除所选题目"
                unlink("material", page.material_id, f"{reason}「{page.title}」")
                if ids.issubset(retiring["question"]):
                    continue
            if page.knowledge_point_id in point_ids:
                unlink("material", page.material_id, f"解除插页「{page.title}」与已删除知识点的关联")
    for key, row in rows["activity"].items():
        if key not in retiring["activity"] and key not in changes.rules and point_ids & set(row.content.get("knowledge_point_ids", [])):
            unlink("activity", key, "解除已删除知识点的关联")
    for link in db.scalars(select(QuestionKnowledgePoint).where(QuestionKnowledgePoint.knowledge_point_id.in_(point_ids))):
        key = str(link.question_id)
        if key in rows["question"] and key not in retiring["question"]:
            unlink("question", key, "解除已删除知识点的关联")
    for key, row in rows["question"].items():
        src = row.source if isinstance(row.source, dict) else {}
        if key not in retiring["question"] and str(src.get("material_id")) in retiring["material"]:
            unlink("question", key, "清除已删除资料的来源引用与页码；题目保留")
    for key in retained_sources:
        unlink("knowledge_point", key, "移除已删除课件的页码来源；知识点保留")
    # Retain full rows/files, including records referenced only through JSON snapshots.
    evidence = {}
    round_ids = [row.id for row in changes.rounds]
    association_tables = {"activity_questions", "material_chapters", "question_chapters", "question_versions",
                          "question_knowledge_points", "question_secrets", "chapter_releases", "material_inserted_pages"}
    model_tables = {model.__tablename__: kind for kind, model in MODELS.items()}
    for table in Base.metadata.sorted_tables:
        if table.name in association_tables or table.name in model_tables:
            continue
        conditions = []
        for foreign in table.foreign_keys:
            kind = model_tables.get(foreign.column.table.name)
            if kind and retiring[kind]:
                keys = [rows[kind][key].id for key in retiring[kind]]
                conditions.append(foreign.parent.in_(keys))
        if table.name == "task_star_bests" and retiring["activity"]:
            conditions.append(table.c.task_kind.in_(("objective", "programming")) & table.c.task_key.in_(retiring["activity"]))
        if table.name == "practice_rounds":
            if round_ids:
                conditions.append(table.c.id.in_(round_ids))
            if retiring["question"]:
                conditions.append(table.c.id.in_(select(PracticeRoundItem.round_id).where(
                    PracticeRoundItem.question_id.in_(retiring["question"].keys())
                )))
        if table.name == "practice_round_items" and round_ids:
            conditions.append(table.c.round_id.in_(round_ids))
        if table.name == "assessment_attempts" and changes.assessments:
            # The question IDs in a sheet are JSON, not foreign keys. Include
            # sheets of the surviving assessments whose question sets will change.
            conditions.append(table.c.activity_id.in_(changes.assessments))
        if not conditions:
            continue
        found = list(db.execute(select(table).where(or_(*conditions))).mappings())
        if found:
            evidence[table.name] = sorted([dict(row) for row in found], key=lambda r: json.dumps(r, sort_keys=True, default=str))
            preserved.append({"kind": "history", "title": {"practice_rounds": "练习轮次", "learning_records": "学习记录",
                "submissions": "提交与评测记录", "assessment_attempts": "试卷与成绩", "assistant_sessions": "助教会话",
                "practice_round_items": "练习题位", "question_exposures": "题目接触记录",
                "task_star_bests": "任务最高星级", "player_quests": "任务进度", "material_exercise_attempts": "随堂练习记录"}.get(table.name, "关联历史记录"), "count": len(found)})
    changes.student_works = _student_work_targets(db, user, instance.id, rows["question"], retiring["question"])
    retiring_rows = [{"kind": kind, "id": key, "title": title(rows[kind][key]), "reason": reason}
                     for kind, items in retiring.items() for key, reason in sorted(items.items())]
    # Root chapter deletion never expands to independent material/question bank entries.
    for item in detach:
        if item["kind"] in {"material", "question"}:
            preserved.append({"kind": item["kind"], "id": item["id"], "title": item["title"], "count": 1})
    activity_questions = {qid for key in retiring["activity"] for qid in questions_by_activity[key]}
    if cleanup:
        activity_questions.update(cleanup.removable)
        activity_questions.update(cleanup.protected)
    for qid in sorted(activity_questions):
        if qid in rows["question"] and qid not in retiring["question"]:
            item = {"kind": "question", "id": qid, "title": title(rows["question"][qid]), "count": 1}
            if cleanup and qid in cleanup.protected:
                item["reason"] = cleanup.protected[qid]
            preserved.append(item)
    public = {**_learning_impact(db, instance.id, evidence, changes),
              "remove": retiring_rows, "detach": detach, "preserve": list({json.dumps(x, sort_keys=True): x for x in preserved}.values()),
              "blockers": blockers, "practice_adjustments": adjustments,
              "history_policy": "原始提交、已结束轮次、历史最高星级和阅读记录保留。删除的内容退出当前教学，历史所需文件保留。"}
    if cleanup:
        public["related_question_count"] = len(cleanup.removable)
        public["activity_question_cleanup"] = {
            "scope": cleanup.scope, "pool_chapters": cleanup.pool_chapters, "protected_count": len(cleanup.protected),
        }
    if changes.student_works:
        evidence["student_works"] = {
            qid: (w.id, w.version, rows["question"][qid].definition_revision)
            for qid, w in changes.student_works.items()
        }
        public["history_policy"] += (
            f"其中 {len(changes.student_works)} 道学生题将同步下架、撤展并停止抽取。"
            "保留作者作品、处理记录和已发松果。"
        )
    # Hash actual evidence too: newly submitted work or session progress invalidates a stale preview.
    fingerprint = sha256(json.dumps({"plan": public, "evidence": evidence, "round_ids": round_ids,
                                     "rules": changes.rules}, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()
    return public, fingerprint, retiring, rows, changes


def _find_related_questions(db: Session, user: User, retiring: dict[str, dict[str, str]], rows: dict[str, dict[str, object]]) -> dict[str, str]:
    """Identify editable questions exclusively tied to retiring KPs/chapters or sourced from retiring materials."""
    q_rows = rows["question"]
    if not q_rows:
        return {}
    editable_qids = {
        qid for qid, q in q_rows.items()
        if q.origin != "student" and qid not in retiring["question"] and (user.role == "admin" or getattr(q, "owner_id", None) == user.id)
    }
    if not editable_qids:
        return {}

    editable_list = list(editable_qids)
    related: dict[str, str] = {}
    if retiring["knowledge_point"]:
        live_kp_ids = {int(k) for k in rows["knowledge_point"]}
        retiring_kp_ids = {int(k) for k in retiring["knowledge_point"]}
        kp_by_q: dict[str, set[int]] = {}
        for start in range(0, len(editable_list), 400):
            q_chunk = editable_list[start : start + 400]
            for qid, kpid in db.execute(
                select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id).where(
                    QuestionKnowledgePoint.question_id.in_(q_chunk)
                )
            ):
                if kpid in live_kp_ids:
                    kp_by_q.setdefault(str(qid), set()).add(kpid)
        for qid, kp_set in kp_by_q.items():
            if (kp_set & retiring_kp_ids) and kp_set <= retiring_kp_ids:
                related[qid] = "仅关联本次删除的知识点，已勾选同步删除"

    if retiring["material"]:
        for qid in editable_qids:
            q = q_rows[qid]
            raw_src = getattr(q, "source", None)
            src = raw_src if isinstance(raw_src, dict) else {}
            if str(src.get("material_id")) in retiring["material"]:
                related.setdefault(qid, "来源于本次删除的课件，已勾选同步删除")

    if retiring["chapter"]:
        live_ch_ids = {int(k) for k in rows["chapter"]}
        retiring_ch_ids = {int(k) for k in retiring["chapter"]}
        ch_by_q: dict[str, set[int]] = {}
        for start in range(0, len(editable_list), 400):
            q_chunk = editable_list[start : start + 400]
            for qid, cid in db.execute(
                select(QuestionChapter.question_id, QuestionChapter.chapter_id).where(
                    QuestionChapter.question_id.in_(q_chunk)
                )
            ):
                if cid in live_ch_ids:
                    ch_by_q.setdefault(str(qid), set()).add(cid)
        for qid, ch_set in ch_by_q.items():
            if (ch_set & retiring_ch_ids) and ch_set <= retiring_ch_ids:
                related.setdefault(qid, "仅属于本次删除的章节，已勾选同步删除")

    return related


@router.post("/preview")
def preview_deletion(course_id: int, body: PreviewInput, user: Teacher, db: Database):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    instance = db.get(CourseInstance, instance_id)
    base_targets = list({(t.kind, t.id): t.model_dump() for t in body.targets}.values())
    # Save the opt-in with the requested activities, not a client-supplied or
    # frozen list of questions. Confirmation re-resolves the pool under lock.
    if body.include_related_questions and all(t["kind"] == "activity" for t in base_targets):
        for target in base_targets:
            target["include_related_questions"] = True
    rows, selections = _load_course_rows_and_selections(db, instance_id)
    plan, fingerprint, retiring, *_ = plan_deletion(
        db, user, instance, base_targets, preloaded_rows=rows, preloaded_selections=selections
    )
    related = {} if "activity_question_cleanup" in plan else _find_related_questions(db, user, retiring, rows)
    related_count = plan.get("related_question_count", len(related))
    targets = base_targets
    if body.include_related_questions and related:
        targets = [
            *base_targets,
            *({"kind": "question", "id": qid, "reason": reason} for qid, reason in sorted(related.items())),
        ]
        plan, fingerprint, *_ = plan_deletion(
            db, user, instance, targets, preloaded_rows=rows, preloaded_selections=selections
        )
    first = next(item for item in plan["remove"] if item["kind"] == base_targets[0]["kind"] and item["id"] == base_targets[0]["id"])
    confirmation = first["title"] if len(base_targets) == 1 else f"删除所选{len(base_targets)}项"
    preview = ContentDeletionPreview(teacher_id=user.id, course_instance_id=instance_id,
                                     revision=instance.revision, targets=targets, fingerprint=fingerprint, confirmation=confirmation)
    db.add(preview)
    db.commit()
    return {"id": preview.id, "revision": preview.revision, "confirmation": confirmation,
            "expires_at": as_utc(preview.created_at) + timedelta(minutes=15),
            "related_question_count": related_count, **plan}


@router.post("/{preview_id}/confirm")
def confirm_deletion(course_id: int, preview_id: str, body: ConfirmInput, user: Teacher, db: Database):
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    preview = db.scalar(select(ContentDeletionPreview).where(ContentDeletionPreview.id == preview_id).with_for_update())
    if not preview or preview.teacher_id != user.id or preview.course_instance_id != instance_id:
        raise HTTPException(404, "删除预览不存在")
    if body.confirmation != preview.confirmation:
        raise HTTPException(422, "确认文字不匹配")
    if preview.result is not None:
        return preview.result
    if now() - as_utc(preview.created_at) > timedelta(minutes=15):
        raise HTTPException(409, "删除预览已过期，请重新查看影响范围")
    instance = db.get(CourseInstance, instance_id)
    if instance.revision != preview.revision:
        raise HTTPException(409, "课程内容已变化，请重新查看影响范围")
    plan, fingerprint, retiring, rows, changes = plan_deletion(db, user, instance, preview.targets)
    if fingerprint != preview.fingerprint:
        raise HTTPException(409, "学生记录或删除影响已变化，请重新查看影响范围")
    if plan["blockers"]:
        raise HTTPException(409, "存在尚未处理的引用，请先修正后重新预览")
    ended = end_rounds(db, (row.id for row in changes.rounds))
    if ended != plan["ending_sessions"]:
        raise HTTPException(409, "练习轮次已变化，请重新查看影响范围")
    if changes.student_works:
        from .creation import retire_bank_works

        retire_bank_works(db, user, changes.student_works, rows["question"])
    at = now()
    for kind, items in retiring.items():
        for key in items:
            rows[kind][key].deleted_at = at
    chapter_ids = [int(k) for k in retiring["chapter"]]
    point_ids = [int(k) for k in retiring["knowledge_point"]]
    if retiring["material"] or retiring["question"] or point_ids:
        for page in db.scalars(select(MaterialInsertedPage).where(MaterialInsertedPage.course_instance_id == instance_id)):
            if str(page.material_id) in retiring["material"]:
                remove_page(db, page)
                continue
            if page.knowledge_point_id in point_ids:
                page.knowledge_point_id = None
            detach_questions(db, page, retiring["question"].keys())
    # ORM deletion also notifies definition tracking of the final association set.
    for model, column, keys in (
        (QuestionChapter, QuestionChapter.chapter_id, chapter_ids),
        (QuestionKnowledgePoint, QuestionKnowledgePoint.knowledge_point_id, point_ids),
    ):
        if keys:
            for link in db.scalars(select(model).where(column.in_(keys))):
                db.delete(link)
    for model, column, keys in (
        (MaterialChapter, MaterialChapter.chapter_id, chapter_ids),
        (ActivityQuestion, ActivityQuestion.question_id, list(retiring["question"])),
        (ActivityQuestion, ActivityQuestion.activity_id, list(retiring["activity"])),
    ):
        if keys:
            db.execute(delete(model).where(column.in_(keys)))
    from app.assessment_amendments import amend_sheets
    from app.content_relations import activity_questions
    for key, row in rows["activity"].items():
        if key in changes.assessments:
            amend_sheets(db, key, [q.id for q in activity_questions(db, row)])
        if key in changes.rules:
            rules = changes.rules[key]
            content = {**row.content, "knowledge_point_ids": [goal["knowledge_point_id"] for goal in rules["goals"]]}
            if rules["goals"]:
                content["practice_rules"] = rules
            else:
                # An empty goals list is invalid on save and course-package import.
                content.pop("practice_rules", None)
            row.content = content
        elif key not in retiring["activity"] and set(row.content.get("knowledge_point_ids", [])) & set(point_ids):
            row.content = {**row.content, "knowledge_point_ids": [p for p in row.content["knowledge_point_ids"] if p not in point_ids]}
        if key in changes.pause:
            pause_practice(row)
    for key, row in rows["question"].items():
        src = row.source if isinstance(row.source, dict) else {}
        if key not in retiring["question"] and str(src.get("material_id")) in retiring["material"]:
            row.source = {k: v for k, v in src.items() if k not in {"material_id", "page_no"}}
    retired_material_ids = {str(rows["material"][key].stable_id) for key in retiring["material"] if rows["material"][key].stable_id}
    for key, row in rows["knowledge_point"].items():
        if key in retiring["knowledge_point"] or not retired_material_ids:
            continue
        sources = studio_sources(row)
        remaining = [source for source in sources if material_source_id(source) not in retired_material_ids]
        if len(remaining) != len(sources):
            row.content = {**row.content, "course_studio": {**row.content["course_studio"], "sources": remaining}}
    for release in db.scalars(select(ChapterRelease).where(ChapterRelease.classroom_id.in_(course_class_ids(course_id)))):
        if release.chapter_id in chapter_ids:
            release.status = "paused"
    if chapter_ids:
        db.flush()
        reconcile_course_first_chapter_map(db, instance_id)
    preview.result = {"ok": True, "removed": len(plan["remove"]), "detached": len(plan["detach"]),
                      "ended_sessions": ended, "paused_practices": len(changes.pause), "history_preserved": True}
    commit_content(db, instance_id)
    return preview.result
