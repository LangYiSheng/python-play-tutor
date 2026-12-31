"""Optional question retirement for explicitly selected teaching activities."""
from dataclasses import dataclass, field
from itertools import batched

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Activity, Chapter, KnowledgePoint, Question, QuestionChapter, QuestionKnowledgePoint, User
from .practice_rules import eligible_questions
from .question_usages import inserted_page_question_ids, questions_used_by_practices


@dataclass
class ActivityQuestionCleanup:
    scope: str
    pool_chapters: int
    removable: dict[str, str] = field(default_factory=dict)
    protected: dict[str, str] = field(default_factory=dict)


def _chapter_pool(db: Session, course_id: int, draws: set[str], inline_ids: set[str]) -> set[str]:
    # Cover every live point in these chapters, even if this round draws only a subset.
    statement = (
        eligible_questions(course_id, exclude_question_ids=inline_ids)
        .with_only_columns(Question.id)
        .select_from(Question)
        .join(QuestionChapter, QuestionChapter.question_id == Question.id)
        .join(QuestionKnowledgePoint, QuestionKnowledgePoint.question_id == Question.id)
        .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
        .join(Activity, Activity.chapter_id == QuestionChapter.chapter_id)
        .where(
            Activity.id.in_(draws), Activity.course_instance_id == course_id,
            KnowledgePoint.course_instance_id == course_id, KnowledgePoint.chapter_id == Activity.chapter_id,
            Question.owner_id.is_(None) | (Question.owner_id == Activity.owner_id),
        )
        .distinct()
    )
    return set(db.scalars(statement))


def activity_question_cleanup(
    db: Session, user: User, course_id: int, activities: dict[str, Activity], questions: dict[str, Question],
    selected: set[str], bindings: dict[str, set[str]],
) -> ActivityQuestionCleanup:
    draws = {key for key in selected if activities[key].kind == "practice"
             and activities[key].content.get("practice_kind") != "programming"
             and (activities[key].content.get("practice_rules") or {}).get("goals")}
    fixed = selected - draws
    scope = "mixed" if draws and fixed else "chapter_pool" if draws else "bound"
    cleanup = ActivityQuestionCleanup(scope, len({activities[key].chapter_id for key in draws}))
    bound = {qid for key in fixed for qid in bindings[key] if qid in questions}
    if not draws and not bound:
        return cleanup

    inline = inserted_page_question_ids(db, course_id)
    pool = _chapter_pool(db, course_id, draws, inline) if draws else set()
    candidates = (bound | pool) & questions.keys()
    if not candidates:
        return cleanup

    remaining = activities.keys() - selected
    other_bound = {qid for key in remaining for qid in bindings[key]}
    other_drawn = questions_used_by_practices(
        db, course_id, (activities[key] for key in remaining), candidates, inline,
    )
    shared = set()
    single_chapter = {qid: activities[key].chapter_id for key in fixed for qid in bindings[key]}
    for chunk in batched(sorted(candidates), 500):
        for qid, chapter_id in db.execute(
            select(QuestionChapter.question_id, Chapter.id)
            .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
            .where(QuestionChapter.question_id.in_(chunk))
        ):
            # A second selected activity must not turn a cross-chapter question into a disposable one.
            if single_chapter.setdefault(qid, chapter_id) != chapter_id:
                shared.add(qid)

    for qid in sorted(candidates):
        question = questions[qid]
        if question.origin == "student":
            cleanup.protected[qid] = "学生创作的题目需单独下架"
        elif user.role != "admin" and question.owner_id != user.id:
            cleanup.protected[qid] = "没有这道题的删除权限"
        elif qid in shared:
            cleanup.protected[qid] = "其他章节仍在使用"
        elif qid in inline:
            cleanup.protected[qid] = "随堂练习仍在使用"
        elif qid in other_bound:
            cleanup.protected[qid] = "其他活动仍绑定这道题"
        elif qid in other_drawn:
            cleanup.protected[qid] = "其他知识点练习仍可抽到这道题"
        else:
            cleanup.removable[qid] = "所选活动的绑定题" if qid in bound else "本章知识点练习题池"
    return cleanup
