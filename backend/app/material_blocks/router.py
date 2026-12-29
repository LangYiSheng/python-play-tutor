from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from sqlalchemy.orm import Session

from app.auth import current_user, require_teacher
from app.classrooms.access import own_classroom
from app.db import get_db
from app.materials.access import teacher_material
from app.models import MaterialChapter, QuestionSecret, User
from app.question_types import grade_answer, question_type
from app.question_usages import inserted_page_question_ids
from app.teacher_scope import commit_content, own_course

from . import authoring, batch_jobs, contracts as c, learner, stats
from .service import Catalog, remove_page, validate

router = APIRouter(tags=["material exercises"])
teacher = APIRouter(prefix="/teacher/courses/{course_id}/materials/{material_id}/inserted-pages")
Db = Annotated[Session, Depends(get_db)]
Teacher = Annotated[User, Depends(require_teacher)]
Actor = Annotated[User, Depends(current_user)]
PathId = Annotated[int, Path(ge=1, le=c.MAX_INTEGER)]
QueryId = Annotated[int, Query(ge=1, le=c.MAX_INTEGER)]


def catalog(course_id: PathId, material_id: PathId, user: Teacher, db: Db) -> Catalog:
    own_course(db, user, course_id)
    return Catalog(db, teacher_material(db, user, material_id, instance_id=course_id), user)


def edit_catalog(course_id: PathId, material_id: PathId, user: Teacher, db: Db) -> Catalog:
    own_course(db, user, course_id, exclusive=True)
    return Catalog(db, teacher_material(db, user, material_id, instance_id=course_id), user)


Read = Annotated[Catalog, Depends(catalog)]
Edit = Annotated[Catalog, Depends(edit_catalog)]


@contextmanager
def edit(cat: Catalog) -> Iterator[None]:
    try:
        yield
        commit_content(cat.db, cat.course_id)
    except Exception:
        cat.db.rollback()
        raise


@teacher.get("")
def list_pages(cat: Read) -> c.InsertedPages:
    return cat.listing()


@teacher.post("", status_code=201)
def create_page(body: c.CreatePage, cat: Edit, user: Teacher) -> c.InsertedPageItem:
    with edit(cat):
        return cat.items([cat.save(body, user)])[0]


@teacher.put("/reorder")
def reorder(body: c.Reorder, cat: Edit) -> c.InsertedPages:
    with edit(cat):
        if len({i.id for i in body.items}) != len(body.items):
            raise HTTPException(422, "排序请求中有重复插页")
        for item in body.items:
            page = cat.page(item.id)
            cat.check_page(item.after_page_no)
            page.after_page_no = item.after_page_no
            page.sort_order = item.sort_order
        return cat.listing()


@teacher.get("/candidate-questions")
def candidates(
    cat: Read,
    knowledge_point_id: Annotated[int | None, Query(ge=1, le=c.MAX_INTEGER)] = None,
    kind: str | None = None,
    search: str = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 80,
) -> c.Candidates:
    return cat.candidates(knowledge_point_id, kind, search, limit)


@teacher.post("/try-question")
def try_question(body: c.TeacherTrial, cat: Read) -> dict[str, bool]:
    """Use the learner's grading rules without writing attempts or reading evidence."""
    question = cat.questions([body.question_id]).get(body.question_id)
    if question is None:
        raise HTTPException(404, "本课程中没有这道可试做的随堂题")
    if not question_type(question.kind).complete(question, body.answer, None):
        raise HTTPException(422, "请完整填写本题作答")
    secret = cat.db.get(QuestionSecret, question.id)
    if secret is None:
        raise HTTPException(422, "本题缺少判题依据")
    return {"correct": grade_answer(body.answer, secret.answer, question.kind)}


@teacher.post("/recommend")
def recommend(cat: Read, body: c.Recommend | None = None) -> c.Recommendations:
    req = body or c.Recommend()
    result = cat.recommendations(req.questions_per_page, randomize=req.randomize)
    job = batch_jobs.latest(cat)
    result.batch_job_id = job.id if job else None
    return result


@teacher.post("/apply-recommendations", status_code=201)
def apply_recommendations(body: c.Apply, cat: Edit, user: Teacher) -> c.Applied:
    with edit(cat):
        saved_pages = []
        seen_ids: set[int] = set()
        occupied = inserted_page_question_ids(cat.db, cat.course_id) if any(i.expected_page is not None for i in body.items) else set()
        for item in body.items:
            target = cat.resolve_batch_target(item, seen_ids)
            if item.expected_page is not None:
                retained = set(target.config.get("question_ids", [])) if target else set()
                if (set(item.question_ids) - retained) & occupied:
                    raise HTTPException(409, "所选题目已用于其他随堂练习，请重新选题")
            occupied.update(item.question_ids)
            data = validate(c.CreatePage, {
                **item.model_dump(exclude={"question_ids", "inserted_page_id", "expected_page"}),
                "sort_order": target.sort_order if target else 0,
                "config": {"question_ids": item.question_ids},
            })
            page = cat.save(data, user, target)
            seen_ids.add(page.id)
            saved_pages.append(page)
        return c.Applied(created=cat.items(saved_pages), items=cat.listing().items)


@teacher.post("/ai-draft")
def draft(cat: Read, body: c.DraftRequest | None = None) -> c.Drafts:
    return authoring.generate(cat, body or c.DraftRequest())


@teacher.post("/ai-draft-batch")
def draft_batch(cat: Read, body: c.BatchDraftRequest) -> c.BatchDrafts:
    return authoring.generate_batch(cat, body)


@teacher.post("/ai-draft-batch/jobs", status_code=202)
def start_batch_job(cat: Edit, body: c.BatchJobRequest) -> dict:
    return batch_jobs.review(batch_jobs.enqueue(cat, body))


@teacher.get("/ai-draft-batch/jobs/{job_id}")
def read_batch_job(cat: Read, job_id: str) -> dict:
    return batch_jobs.review(batch_jobs.owned(cat, job_id))


@teacher.post("/ai-draft-batch/jobs/{job_id}/retry", status_code=202)
def retry_batch_job(cat: Edit, job_id: str, knowledge_point_id: QueryId | None = None) -> dict:
    source = batch_jobs.owned(cat, job_id)
    return batch_jobs.review(batch_jobs.retry(cat.db, cat.actor, source, knowledge_point_id))


@teacher.post("/approve-and-insert", status_code=201)
def approve(body: c.Approve, cat: Edit, user: Teacher) -> c.Approval:
    with edit(cat):
        return authoring.approve(cat, user, body)


@teacher.post("/approve-and-insert-batch", status_code=201)
def approve_batch(body: c.BatchApproveRequest, cat: Edit, user: Teacher) -> c.BatchApproval:
    job = batch_jobs.owned(cat, body.draft_job_id) if body.draft_job_id else None
    if job:
        prior = batch_jobs.previous_approval(cat, job, body)
        if prior:
            return prior
    with edit(cat):
        result = authoring.approve_batch(cat, user, body)
        if job:
            batch_jobs.record_approval(job, body, result)
        return result


@teacher.put("/{page_id}")
def update_page(page_id: PathId, body: c.UpdatePage, cat: Edit, user: Teacher) -> c.InsertedPageItem:
    with edit(cat):
        page = cat.page(page_id)
        old = {k: getattr(page, k) for k in c.CreatePage.model_fields}
        data = validate(c.CreatePage, {**old, **body.model_dump(exclude_unset=True)})
        return cat.items([cat.save(data, user, page)])[0]


@teacher.delete("/{page_id}", status_code=204)
def delete_page(page_id: PathId, cat: Edit) -> Response:
    with edit(cat):
        remove_page(cat.db, cat.page(page_id))
    return Response(status_code=204)


@teacher.post("/deduplicate")
def deduplicate_pages(cat: Edit) -> c.CleanupResult:
    with edit(cat):
        return cat.deduplicate()


@teacher.post("/clear")
def clear_pages(cat: Edit) -> c.CleanupResult:
    with edit(cat):
        return cat.clear_all()


router.include_router(teacher)


@router.get("/teacher/classrooms/{classroom_id}/materials/{material_id}/inserted-page-stats")
def classroom_stats(classroom_id: PathId, material_id: PathId, chapter_id: QueryId, user: Teacher, db: Db) -> stats.Report:
    classroom = own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    material = teacher_material(db, user, material_id, instance_id=classroom.course_id)
    if not db.get(MaterialChapter, (material_id, chapter_id)):
        raise HTTPException(404, "当前章节未关联该资料")
    return stats.report(Catalog(db, material, user), classroom, chapter_id)


@router.get("/materials/{material_id}/inserted-pages")
def read(material_id: PathId, classroom_id: QueryId, chapter_id: QueryId, user: Actor, db: Db) -> c.StudentPages:
    cat = learner.student_catalog(db, user, classroom_id, material_id, chapter_id)
    pages = [p for p in cat.pages() if p.block_type == "exercise" and p.after_page_no in cat.numbers]
    return c.StudentPages(
        material_id=material_id,
        total_pages=len(cat.numbers),
        knowledge_segments=cat.segments,
        items=learner.student_pages(cat, user, classroom_id, chapter_id, pages),
    )


@router.post("/materials/{material_id}/inserted-pages/{page_id}/submit", status_code=201)
def submit(material_id: PathId, page_id: PathId, body: c.Submit, user: Actor, db: Db) -> c.SubmitResult:
    try:
        cat = learner.student_catalog(db, user, body.classroom_id, material_id, body.chapter_id)
        return learner.submit(cat, user, page_id, body)
    except Exception:
        db.rollback()
        raise
