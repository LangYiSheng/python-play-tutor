"""Knowledge-point practice quotas shared by authoring, package import and learner draws."""
from collections import deque
from random import SystemRandom
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select

from app.models import Activity, ActivityQuestion, Question, QuestionChapter, QuestionKnowledgePoint
from app.question_types import KIND_LABELS, OBJECTIVE_KINDS, ObjectivePracticeKind

Count = Annotated[int, Field(strict=True, ge=0, le=500)]


def eligible_questions(course_id, *, audience=None, exclude_question_ids=None, allow_inserted_page_usage: bool = False):
    _ = allow_inserted_page_usage
    bound = (
        select(ActivityQuestion.question_id)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .where(Activity.course_instance_id == course_id, Activity.kind == "assessment", Activity.deleted_at.is_(None))
    )
    usage = Question.source["usage"].as_string()
    stmt = select(Question).where(
        Question.course_instance_id == course_id,
        Question.deleted_at.is_(None),
        Question.status == "ready",
        Question.kind.in_(OBJECTIVE_KINDS),
        usage.is_(None) | (usage != "assessment"),
        Question.id.not_in(bound),
    )
    if audience is None:
        stmt = stmt.where(Question.origin != "student")
    else:
        from app.creation import Work, Viewed
        from app.models import TownPreviewStudent
        uid, cid = audience
        # A teacher can try a displayed work without invalidating a preview round.
        preview = select(TownPreviewStudent).where(TownPreviewStudent.student_user_id == uid)
        viewed = select(Viewed).where(Viewed.work == Work.id, Viewed.learner == uid).exists()
        allowed = select(Work.question).where(
            Work.room == cid, Work.author != uid, Work.state == "accepted",
            Work.question.is_not(None),
            ~preview.where(TownPreviewStudent.classroom_id != cid).exists(),
            ~viewed | preview.where(TownPreviewStudent.classroom_id == cid).exists(),
        )
        stmt = stmt.where((Question.origin != "student") | Question.id.in_(allowed))
    if exclude_question_ids:
        stmt = stmt.where(Question.id.not_in(sorted(exclude_question_ids)))
    return stmt


def practice_eligible_questions(db, course_id, audience=None):
    """Eligible objective questions for chapter practice and training arena (excludes assessments and inline exercises)."""
    from app.question_usages import inserted_page_question_ids

    return eligible_questions(course_id, audience=audience, exclude_question_ids=inserted_page_question_ids(db, course_id))


class QuestionShortages(ValueError):
    def __init__(self, messages):
        self.messages = list(messages)
        super().__init__("\n".join(self.messages))


class PracticeGoal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    knowledge_point_id: int = Field(strict=True, gt=0)
    total: Count = 0
    by_kind: dict[ObjectivePracticeKind, Count] = Field(default_factory=dict)

    @model_validator(mode="after")
    def positive_quota(self):
        if not self.total and not any(self.by_kind.values()):
            raise ValueError("知识点至少设置一项正数目标")
        return self


class PracticeRules(BaseModel):
    model_config = ConfigDict(extra="forbid")
    goals: list[PracticeGoal] = Field(min_length=1, max_length=65)

    @model_validator(mode="after")
    def unique_points(self):
        if len({goal.knowledge_point_id for goal in self.goals}) != len(self.goals):
            raise ValueError("练习知识点不能重复")
        return self


def practice_question_available(kind, status, has_public_samples, usage=None):
    """Formal browser Python submissions require a nonempty public sample set and cannot be assessment-only."""
    return status == "ready" and usage != "assessment" and (kind in KIND_LABELS or (kind == "python" and has_public_samples))


def candidate_pool(db, activity, *, rules=None, audience=None):
    """Return only approved, visible questions linked to both chapter and goal."""
    rules = rules if rules is not None else activity.content["practice_rules"]
    pool = {goal["knowledge_point_id"]: {} for goal in rules["goals"]}
    rows = db.execute(
        practice_eligible_questions(db, activity.course_instance_id, audience)
        .with_only_columns(QuestionKnowledgePoint.knowledge_point_id, Question.id, Question.kind)
        .select_from(Question)
        .join(QuestionKnowledgePoint, QuestionKnowledgePoint.question_id == Question.id)
        .join(QuestionChapter, QuestionChapter.question_id == Question.id)
        .where(
            Question.owner_id.is_(None) | (Question.owner_id == activity.owner_id),
            QuestionChapter.chapter_id == activity.chapter_id,
            QuestionKnowledgePoint.knowledge_point_id.in_(pool),
        )
        .order_by(Question.id)
    )
    for point_id, question_id, kind in rows:
        pool[point_id][question_id] = kind
    return pool


def _augment(group, candidates, assigned):
    """Move existing assignments along an alternating path to free one question."""
    queue = deque([group])
    parents = {group: None}
    while queue:
        current = queue.popleft()
        for question in candidates[current]:
            owner = assigned.get(question)
            if owner is None:
                while current != group:
                    assigned[question] = current
                    current, question = parents[current]
                assigned[question] = group
                return True
            if owner not in parents:
                parents[owner] = (current, question)
                queue.append(owner)
    return False


def allocate_initial(rules, pool, *, shuffle=True, point_titles=None, exact_kinds=False, is_similar=None):
    """Match distinct questions across goals; fixed papers can reserve exact kind counts."""
    quotas, candidates = {}, {}
    rng = SystemRandom()
    result = {}
    for goal in rules["goals"]:
        point = goal["knowledge_point_id"]
        result[point] = []
        minima = goal.get("by_kind", {})
        remaining = max(0, goal.get("total", 0) - sum(minima.values()))
        choices = pool.get(point, {})
        for kind, count in [*minima.items(), (None, remaining)]:
            if count:
                group = (point, kind)
                quotas[group] = count
                if kind is None:
                    candidates[group] = [key for key, actual in choices.items() if not exact_kinds or actual not in minima]
                else:
                    candidates[group] = [key for key, actual in choices.items() if actual == kind]
                if shuffle:
                    rng.shuffle(candidates[group])

    assigned = {}
    shortages = []
    for group in sorted(quotas, key=lambda g: len(candidates[g]) - quotas[g]):
        needed = quotas[group]
        # Pass 1: prefer candidates that are not near-duplicates of already-assigned questions.
        if is_similar is not None and assigned:
            for question in candidates[group]:
                if question in assigned:
                    continue
                if any(is_similar(question, picked) for picked in assigned):
                    continue
                assigned[question] = group
                needed -= 1
                if needed == 0:
                    break
        # Pass 2: fill any remaining need from remaining distinct question IDs.
        if needed > 0:
            for question in candidates[group]:
                if question not in assigned:
                    assigned[question] = group
                    needed -= 1
                    if needed == 0:
                        break
        for remaining in range(needed, 0, -1):
            if not _augment(group, candidates, assigned):
                point, kind = group
                title = (point_titles or {}).get(point, str(point))
                has_typed_quota = any(goal["knowledge_point_id"] == point and goal.get("by_kind") for goal in rules["goals"])
                label = KIND_LABELS.get(kind, "其余题型" if exact_kinds and has_typed_quota else "任意题型")
                message = f"知识点「{title}」的{label}目标缺少 {remaining} 道可分配题目（已按各知识点去重）"
                if not exact_kinds:
                    raise ValueError(message)
                shortages.append(message)
                break
    if shortages:
        raise QuestionShortages(shortages)
    for question, (point, _) in assigned.items():
        result[point].append(question)
    if shuffle:
        for questions in result.values():
            rng.shuffle(questions)
    return result
