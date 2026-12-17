"""One source for current content associations; callers own authorization and commits."""

from sqlalchemy import delete, select, update

from .models import (
    Activity,
    ActivityQuestion,
    Chapter,
    KnowledgePoint,
    Material,
    MaterialChapter,
    PracticeRound,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
)


def material_chapter_ids(db, material_id):
    return list(db.scalars(select(MaterialChapter.chapter_id).where(
        MaterialChapter.material_id == material_id).order_by(MaterialChapter.chapter_id)))


def material_in_chapter(db, material_id, chapter_id):
    return db.get(MaterialChapter, (material_id, chapter_id)) is not None


def question_chapter_ids(db, question_id):
    return list(db.scalars(select(QuestionChapter.chapter_id).where(
        QuestionChapter.question_id == question_id).order_by(QuestionChapter.chapter_id)))


def question_knowledge_point_ids(db, question_id):
    return list(db.scalars(select(QuestionKnowledgePoint.knowledge_point_id).where(
        QuestionKnowledgePoint.question_id == question_id).order_by(QuestionKnowledgePoint.knowledge_point_id)))


def activity_questions(db, activity):
    activity_id = activity.id if isinstance(activity, Activity) else activity
    return list(db.scalars(select(Question).join(ActivityQuestion, ActivityQuestion.question_id == Question.id).where(
        ActivityQuestion.activity_id == activity_id).order_by(ActivityQuestion.order_index, Question.id)))


def _validate_ids(db, parent, parent_id, model, ids):
    if not isinstance(ids, (list, tuple)) or len(ids) > 5000:
        raise ValueError("关联必须为最多5000项的标识列表")
    if any(type(key) is not (str if model is Question else int) for key in ids):
        raise ValueError("关联标识类型无效")
    if len(set(ids)) != len(ids):
        raise ValueError("关联标识不能重复")
    db.flush()
    parent_item = db.get(parent, parent_id)
    if parent_item is None:
        raise ValueError("关联对象不存在")
    found = set(db.scalars(select(model.id).where(
        model.id.in_(ids), model.course_instance_id == parent_item.course_instance_id))) if ids else set()
    if found != set(ids):
        raise ValueError("引用的内容不存在或不属于同一班级课程")


def set_material_chapters(db, material_id, ids):
    _validate_ids(db, Material, material_id, Chapter, ids)
    reading = db.get(Material, material_id).kind in {"pdf", "presentation"}
    existing = set(material_chapter_ids(db, material_id))
    db.execute(delete(MaterialChapter).where(MaterialChapter.material_id == material_id, MaterialChapter.chapter_id.not_in(ids)))
    db.add_all(MaterialChapter(material_id=material_id, chapter_id=key, task_role="required" if reading else "reference",
                               rule={"scope": "all"} if reading else {})
               for key in ids if key not in existing)
    db.flush()


def set_question_chapters(db, question_id, ids):
    from .question_versioning import track_definition
    _validate_ids(db, Question, question_id, Chapter, ids)
    track_definition(db, question_id)
    db.execute(delete(QuestionChapter).where(QuestionChapter.question_id == question_id))
    db.add_all(QuestionChapter(question_id=question_id, chapter_id=key) for key in ids)
    db.flush()


def set_question_knowledge_points(db, question_id, ids):
    from .question_versioning import track_definition
    _validate_ids(db, Question, question_id, KnowledgePoint, ids)
    track_definition(db, question_id)
    db.execute(delete(QuestionKnowledgePoint).where(QuestionKnowledgePoint.question_id == question_id))
    db.add_all(QuestionKnowledgePoint(question_id=question_id, knowledge_point_id=key) for key in ids)
    db.flush()


def set_activity_questions(db, activity, ids):
    activity_id = activity.id if isinstance(activity, Activity) else activity
    _validate_ids(db, Activity, activity_id, Question, ids)
    if ids and db.scalar(select(Question.id).where(Question.id.in_(ids), Question.origin == "student")):
        raise ValueError("学生作品不能绑定固定题单或考试")
    current_ids = list(db.scalars(select(ActivityQuestion.question_id).filter_by(activity_id=activity_id)
                                  .order_by(ActivityQuestion.order_index, ActivityQuestion.question_id)))
    if list(ids) == current_ids:
        return
    definition = activity if isinstance(activity, Activity) else db.get(Activity, activity_id)
    if definition.kind == "practice" and not definition.content.get("practice_rules"):
        db.execute(update(PracticeRound).where(PracticeRound.activity_id == activity_id, PracticeRound.status == "in_progress")
                   .values(status="abandoned", revision=PracticeRound.revision + 1))
    db.execute(delete(ActivityQuestion).where(ActivityQuestion.activity_id == activity_id))
    db.add_all(ActivityQuestion(activity_id=activity_id, question_id=key, order_index=index) for index, key in enumerate(ids))
    db.flush()
