from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from sqlalchemy.orm import Session

from app.auth import current_user, require_teacher
from app.classrooms.access import own_classroom
from app.course_content.access import authorize_material
from app.db import get_db
from app.materials.access import teacher_material
from app.models import User
from app.teacher_scope import commit_content, own_course

from . import authoring, contracts as c, learner, stats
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


@teacher.patch("/required")
def required(body: c.Required, cat: Edit) -> c.RequiredResult:
    with edit(cat):
        ids = set(body.page_ids or [])
        pages = cat.pages()
        if ids.difference(p.id for p in pages):
            raise HTTPException(404, "所选插页不属于本课件")
        selected = [p for p in pages if not ids or p.id in ids]
        for page in selected:
            page.required = body.required
        return c.RequiredResult(updated=len(selected), required=body.required, items=cat.items(pages))


@teacher.get("/candidate-questions")
def candidates(
    cat: Read,
    knowledge_point_id: Annotated[int | None, Query(ge=1, le=c.MAX_INTEGER)] = None,
    kind: str | None = None,
    search: str = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 80,
) -> c.Candidates:
    return cat.candidates(knowledge_point_id, kind, search, limit)


@teacher.post("/recommend")
def recommend(cat: Read, body: c.Recommend = c.Recommend()) -> c.Recommendations:
    return cat.recommendations(body.questions_per_page, body.required)


@teacher.post("/apply-recommendations", status_code=201)
def apply_recommendations(body: c.Apply, cat: Edit, user: Teacher) -> c.Applied:
    with edit(cat):
        existing_pages = [p for p in cat.pages() if p.block_type == "exercise"]
        by_kp = {p.knowledge_point_id: p for p in existing_pages if p.knowledge_point_id is not None}
        by_slot = {(p.after_page_no, p.title.strip()): p for p in existing_pages}
        saved_pages = []
        seen_ids: set[int] = set()
        for item in body.items:
            data = validate(c.CreatePage, {**item.model_dump(exclude={"question_ids"}), "config": {"question_ids": item.question_ids}})
            point = cat.point(data.knowledge_point_id)
            resolved_title = data.title.strip() or (f"{point.title} · 随堂练习" if point else f"第 {data.after_page_no} 页随堂练习")
            target = (
                by_kp.get(data.knowledge_point_id) if data.knowledge_point_id is not None else None
            ) or by_slot.get((data.after_page_no, resolved_title))
            page = cat.save(data, user, target)
            if page.knowledge_point_id is not None:
                by_kp[page.knowledge_point_id] = page
            by_slot[(page.after_page_no, page.title.strip())] = page
            if page.id not in seen_ids:
                seen_ids.add(page.id)
                saved_pages.append(page)
        return c.Applied(created=cat.items(saved_pages), items=cat.listing().items)


@teacher.post("/ai-draft")
def draft(cat: Read, body: c.DraftRequest = c.DraftRequest()) -> c.Drafts:
    return authoring.generate(cat, body)


@teacher.post("/approve-and-insert", status_code=201)
def approve(body: c.Approve, cat: Edit, user: Teacher) -> c.Approval:
    with edit(cat):
        return authoring.approve(cat, user, body)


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
def classroom_stats(classroom_id: PathId, material_id: PathId, user: Teacher, db: Db) -> stats.Report:
    classroom = own_classroom(db, user, classroom_id, statuses=("active", "archived"))
    material = teacher_material(db, user, material_id, instance_id=classroom.course_id)
    return stats.report(Catalog(db, material, user), classroom)


def student_catalog(db: Session, user: User, classroom_id: int, material_id: int) -> Catalog:
    material = authorize_material(db, user, classroom_id, material_id)
    if material.status != "ready":
        raise HTTPException(409, "当前资料不可用")
    return Catalog(db, material, user)


@router.get("/materials/{material_id}/inserted-pages")
def read(material_id: PathId, classroom_id: QueryId, user: Actor, db: Db) -> c.StudentPages:
    cat = student_catalog(db, user, classroom_id, material_id)
    pages = [p for p in cat.pages() if p.block_type == "exercise" and p.after_page_no in cat.numbers]
    return c.StudentPages(
        material_id=material_id,
        total_pages=len(cat.numbers),
        knowledge_segments=cat.segments,
        items=learner.student_pages(cat, user, classroom_id, pages),
    )


@router.post("/materials/{material_id}/inserted-pages/{page_id}/submit", status_code=201)
def submit(material_id: PathId, page_id: PathId, body: c.Submit, user: Actor, db: Db) -> c.SubmitResult:
    try:
        cat = student_catalog(db, user, body.classroom_id, material_id)
        return learner.submit(cat, user, page_id, body)
    except Exception:
        db.rollback()
        raise
