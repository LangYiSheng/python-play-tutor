"""AI objective question generation job orchestration and Xuexitong validation/export."""

from __future__ import annotations

from collections import defaultdict
from itertools import batched
import os
from typing import Any, Literal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..case_evidence import creation_enabled
from ..coding_questions import normalize_question_usage
from ..models import (
    Chapter,
    KnowledgePoint,
    Material,
    MaterialChapter,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    User,
)
from ..question_types import STRUCTURED_KINDS
from ..teacher_scope import own_course, teacher_instance_id
from . import adapter, exercise_store, jobs, paper_service
from .engine import coding_exercises as coding_exercises_engine
from .engine import exercises as exercises_engine
from .engine import knowledge as knowledge_engine
from .engine import llm as llm_engine
from .models import CourseStudioJob


def collect_chapter_pages(
    db: Session,
    instance_id: int,
    chapter_id: int,
    *,
    material_id: int | None = None,
    owner_filter_id: int | None = None,
) -> tuple[list[dict[str, Any]], dict[int, tuple[int, int]]]:
    """Collect ordered pages for a chapter or material with non-colliding page numbers."""
    mat_stmt = (
        select(Material)
        .join(MaterialChapter, MaterialChapter.material_id == Material.id)
        .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
        .where(
            Material.course_instance_id == instance_id,
            Chapter.course_instance_id == instance_id,
            MaterialChapter.chapter_id == chapter_id,
        )
        .order_by(Material.id)
    )
    if owner_filter_id is not None:
        mat_stmt = mat_stmt.where(Material.owner_id.is_(None) | (Material.owner_id == owner_filter_id))
    if material_id is not None:
        mat_stmt = mat_stmt.where(Material.id == material_id)
    materials = list(db.scalars(mat_stmt))

    per_material: list[tuple[Material, list[dict[str, Any]]]] = []
    for mat in materials:
        pages = [p for p in adapter.material_pages(db, mat) if str(p.get("text") or "").strip()]
        if pages:
            per_material.append((mat, pages))
    if not per_material:
        return [], {}

    combined: list[dict[str, Any]] = []
    origin: dict[int, tuple[int, int]] = {}
    if len(per_material) == 1:
        mat, pages = per_material[0]
        for page in pages:
            pno = int(page["page_no"])
            combined.append({**page, "page_no": pno})
            origin[pno] = (mat.id, pno)
        return combined, origin

    seq = 1
    for mat, pages in per_material:
        for page in pages:
            real_no = int(page["page_no"])
            combined.append({**page, "page_no": seq})
            origin[seq] = (mat.id, real_no)
            seq += 1
    return combined, origin


def chapter_knowledge_catalog(
    db: Session,
    instance_id: int,
    chapter_id: int,
    origin: dict[int, tuple[int, int]],
    *,
    owner_filter_id: int | None = None,
) -> tuple[dict[str, Any] | None, dict[int, list[int]]]:
    """Build knowledge section catalog and map material real pages to engine page indices."""
    stmt = select(KnowledgePoint).where(KnowledgePoint.course_instance_id == instance_id, KnowledgePoint.chapter_id == chapter_id)
    if owner_filter_id is not None:
        stmt = stmt.where(KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == owner_filter_id))
    points = list(db.scalars(stmt.order_by(KnowledgePoint.id)))
    if not points:
        return None, {}

    materials = {m.stable_id: m.id for m in db.scalars(select(Material).where(Material.course_instance_id == instance_id)) if m.stable_id}
    reverse_origin = {val: key for key, val in origin.items()}
    sec_buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)
    kp_engine_pages: dict[int, list[int]] = {}

    for pt in points:
        studio_meta = (pt.content or {}).get("course_studio")
        sec_label = knowledge_engine.WHOLE_CHAPTER
        brief = ""
        pgs: list[int] = []
        if isinstance(studio_meta, dict):
            sec_label = str(studio_meta.get("section") or "").strip() or knowledge_engine.WHOLE_CHAPTER
            brief = str(studio_meta.get("brief") or "").strip()
            raw_srcs = studio_meta.get("sources")
            for src in raw_srcs if isinstance(raw_srcs, list) else []:
                if not isinstance(src, dict):
                    continue
                mid = materials.get(str(src.get("material_stable_id") or ""))
                if mid is None:
                    continue
                for real_p in src.get("pages") or []:
                    eng_p = reverse_origin.get((mid, real_p))
                    if eng_p is not None:
                        pgs.append(eng_p)
        kp_engine_pages[pt.id] = sorted(set(pgs))
        sec_buckets[sec_label].append({"title": pt.title, "brief": brief, "pages": kp_engine_pages[pt.id]})

    return {"sections": [{"number": "", "title": t, "points": pts} for t, pts in sec_buckets.items()]}, kp_engine_pages


def enqueue_generate_exercises(
    db: Session,
    user: User,
    course_id: int,
    chapter_id: int,
    *,
    material_id: int | None = None,
    counts: dict[str, int] | None = None,
    point_quotas: list[dict[str, Any]] | None = None,
    difficulty: str = "balanced",
    usage: Literal["both", "assessment"] = "both",
    paper_mode: Literal["fixed", "goals"] | None = None,
    paper_activity_id: str | None = None,
    paper_batch_id: str | None = None,
) -> CourseStudioJob:
    """Validate chapter inputs and enqueue async objective question generation."""
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    adapter.authoring_chapter(db, user, chapter_id, instance_id)
    if paper_activity_id:
        paper_service.editable_activity(db, user, instance_id, chapter_id, paper_activity_id, "objective_practice")
    owner_filter = None if user.role == "admin" else course.teacher_id
    payload = {
        "chapter_id": chapter_id,
        "material_id": material_id,
        "counts": counts,
        "point_quotas": point_quotas,
        "difficulty": difficulty,
        "usage": normalize_question_usage(usage),
        "owner_filter_id": owner_filter,
    }
    scope_key = f"chapter:{chapter_id}:exercises"
    if paper_mode is not None:
        payload.update(paper_mode=paper_mode, paper_activity_id=paper_activity_id)
    if paper_batch_id:
        # Multiple quota batches from one explicit fill can coexist. A repeated HTTP
        # submission returns the same task even after it has finished.
        payload["paper_batch_id"] = paper_batch_id
        scope_key += f":paper:{user.id}:{paper_batch_id}"
        existing = db.scalar(select(CourseStudioJob).where(
            CourseStudioJob.course_instance_id == instance_id,
            CourseStudioJob.requested_by == user.id,
            CourseStudioJob.scope_key == scope_key,
        ))
        if existing:
            if existing.payload != payload:
                raise HTTPException(409, "补题批次已使用，请刷新后重新生成")
            return existing
    if any(row.get(kind) for row in [counts or {}, *(point_quotas or [])] for kind in STRUCTURED_KINDS):
        if not creation_enabled():
            raise HTTPException(409, "多用例代码练习暂不开放新建")
        if not os.getenv("REBORN_GO_JUDGE_URL", "").strip():
            raise HTTPException(409, "生成多用例代码练习需要配置 go-judge 隔离验题服务")
    reason = adapter.authoring_unavailable_reason(db)
    if reason:
        raise HTTPException(409, reason)

    if material_id is not None:
        linked = db.scalar(
            adapter.visible_query(Material, instance_id, user)
            .join(MaterialChapter, MaterialChapter.material_id == Material.id)
            .where(Material.id == material_id, MaterialChapter.chapter_id == chapter_id)
        )
        if linked is None:
            raise HTTPException(422, "所选资料不存在或不属于当前章节")

    if point_quotas:
        kp_ids = [int(q["knowledge_point_id"]) for q in point_quotas]
        valid_kps = set(
            db.scalars(
                adapter.visible_query(KnowledgePoint, instance_id, user)
                .where(KnowledgePoint.chapter_id == chapter_id, KnowledgePoint.id.in_(kp_ids))
                .with_only_columns(KnowledgePoint.id)
            )
        )
        if set(kp_ids) - valid_kps:
            raise HTTPException(422, "配额中包含不存在或不属于当前章节的知识点")

    pages, _ = collect_chapter_pages(db, instance_id, chapter_id, material_id=material_id, owner_filter_id=owner_filter)
    if not pages:
        raise HTTPException(409, "当前章节下还没有可用于智能出题的资料页面")

    return jobs.enqueue_job(
        db,
        course_instance_id=instance_id,
        kind="exercises_generate",
        scope_key=scope_key,
        user=user,
        payload=payload,
        total=1,
        message="已加入智能出题队列",
    )


def chapter_existing_question_items(
    db: Session,
    course_instance_id: int,
    chapter_id: int,
) -> list[dict[str, Any]]:
    """Return existing chapter questions with canonical kind and linked KP titles for smart dedup."""
    rows = list(
        db.scalars(
            select(Question)
            .join(QuestionChapter, QuestionChapter.question_id == Question.id)
            .where(Question.course_instance_id == course_instance_id, QuestionChapter.chapter_id == chapter_id)
            .order_by(Question.id)
        )
    )
    if not rows:
        return []
    qids = [q.id for q in rows]
    pts_by_qid: dict[str, list[str]] = defaultdict(list)
    answer_by_qid: dict[str, Any] = {}
    for chunk in batched(qids, 500):
        for qid, kp_title in db.execute(
            select(QuestionKnowledgePoint.question_id, KnowledgePoint.title)
            .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
            .where(QuestionKnowledgePoint.question_id.in_(chunk))
        ):
            if kp_title:
                pts_by_qid[qid].append(kp_title)
        for qid, ans in db.execute(
            select(QuestionSecret.question_id, QuestionSecret.answer).where(QuestionSecret.question_id.in_(chunk))
        ):
            answer_by_qid[qid] = ans
    return [
        {
            "stem": (q.prompt or q.title or "").strip(),
            "kind": exercises_engine.canonical_type(q.kind),
            "title": (q.title or "").strip(),
            "options": list(q.options) if isinstance(q.options, list) else (dict(q.options) if isinstance(q.options, dict) else None),
            "answer": answer_by_qid.get(q.id),
            "structure": q.structure,
            "points": pts_by_qid.get(q.id, []),
        }
        for q in rows
        if (q.prompt or q.title or "").strip()
    ]


def _run_exercises_generate(db: Session, job: CourseStudioJob) -> dict[str, Any]:
    payload = job.payload or {}
    chapter_id = int(payload["chapter_id"])
    material_id = payload.get("material_id")
    owner_filter = payload.get("owner_filter_id", payload.get("owner_id"))

    pages, origin = collect_chapter_pages(
        db,
        job.course_instance_id,
        chapter_id,
        material_id=int(material_id) if material_id is not None else None,
        owner_filter_id=owner_filter,
    )
    if not pages:
        raise ValueError("章节下没有可用的资料页面")

    catalog, kp_pages = chapter_knowledge_catalog(db, job.course_instance_id, chapter_id, origin, owner_filter_id=owner_filter)
    existing_items = chapter_existing_question_items(db, job.course_instance_id, chapter_id)
    existing_stems = [it["stem"] for it in existing_items]

    quotas_engine: list[dict[str, Any]] | None = None
    if payload.get("point_quotas"):
        raw_quotas = payload["point_quotas"]
        kps = {
            kp.id: kp
            for kp in db.scalars(
                select(KnowledgePoint).where(
                    KnowledgePoint.course_instance_id == job.course_instance_id,
                    KnowledgePoint.chapter_id == chapter_id,
                    KnowledgePoint.id.in_([int(q["knowledge_point_id"]) for q in raw_quotas]),
                )
            )
        }
        quotas_engine = []
        for item in raw_quotas:
            kp = kps.get(int(item["knowledge_point_id"]))
            if kp is None:
                continue
            studio_meta = (kp.content or {}).get("course_studio")
            sec = str(studio_meta.get("section") or "") if isinstance(studio_meta, dict) else ""
            quotas_engine.append(
                {
                    "title": kp.title,
                    "section": sec,
                    "pages": kp_pages.get(kp.id, []),
                    **{kind: int(item.get(kind) or 0) for kind in exercises_engine.OBJECTIVE_TYPES},
                }
            )

    if quotas_engine:
        requested_total = sum(
            max(0, min(exercises_engine.MAX_PER_POINT_TYPE, int(item.get(k) or 0)))
            for item in quotas_engine
            for k in exercises_engine.OBJECTIVE_TYPES
        )
    else:
        requested_total = sum(
            max(0, min(exercises_engine.MAX_PER_TYPE, int(v or 0)))
            for k, v in (payload.get("counts") or {}).items()
            if exercises_engine.canonical_type(k) in exercises_engine.OBJECTIVE_TYPES
        )

    cancel_checker = jobs.make_cancel_checker(db, job.id)
    llm = adapter.build_llm_client(db, check_cancel=cancel_checker)
    jobs.update_progress(
        db,
        job.id,
        done=0,
        total=1,
        message="正在根据课件内容生成客观题…",
        result={"chapter_id": chapter_id, "requested": requested_total, "created": 0, "skipped": 0, "question_ids": []},
    )
    created_ids: list[str] = []
    skipped_total = 0
    batch_persisted = False
    has_checked_questions = False
    progress_state = {"done": 0, "total": 1}
    usage = normalize_question_usage(payload.get("usage"))

    def _on_progress(d: int, t: int, msg: str) -> None:
        progress_state["done"] = d
        progress_state["total"] = max(1, t)
        suffix = f"（已入库 {len(created_ids)} 道）" if created_ids else ""
        jobs.update_progress(db, job.id, done=d, total=progress_state["total"], message=f"{msg}{suffix}")

    def _on_batch(batch_questions: list[dict[str, Any]]) -> None:
        nonlocal skipped_total, batch_persisted, has_checked_questions
        if not batch_questions:
            return
        jobs.check_cancel(db, job.id)
        batch_ids, batch_skipped = exercise_store.persist_generated_questions(
            db,
            instance_id=job.course_instance_id,
            chapter_id=chapter_id,
            raw_questions=batch_questions,
            page_origin=origin,
            usage=usage,
        )
        batch_persisted = True
        if batch_ids and any(q.get("type") in STRUCTURED_KINDS for q in batch_questions):
            has_checked_questions = True
        created_ids.extend(batch_ids)
        skipped_total += batch_skipped
        jobs.update_progress(
            db,
            job.id,
            done=progress_state["done"],
            total=progress_state["total"],
            result={
                "chapter_id": chapter_id,
                "requested": requested_total,
                "created": len(created_ids),
                "skipped": skipped_total,
                "question_ids": list(created_ids),
            },
        )

    result = exercises_engine.generate_exercises_from_pages(
        pages,
        llm,
        counts=payload.get("counts"),
        point_quotas=quotas_engine,
        existing_stems=existing_stems,
        existing_items=existing_items,
        knowledge=catalog,
        difficulty=str(payload.get("difficulty") or "balanced"),
        allow_short_answer=False,
        single_blank_only=True,
        on_progress=_on_progress,
        on_batch=_on_batch,
    )
    jobs.check_cancel(db, job.id)
    if not batch_persisted and (result.get("questions") or []):
        fallback_ids, fallback_skipped = exercise_store.persist_generated_questions(
            db,
            instance_id=job.course_instance_id,
            chapter_id=chapter_id,
            raw_questions=result.get("questions") or [],
            page_origin=origin,
            usage=usage,
        )
        created_ids.extend(fallback_ids)
        skipped_total += fallback_skipped
        has_checked_questions = bool(fallback_ids) and any(
            q.get("type") in STRUCTURED_KINDS for q in result["questions"]
        )
    notes = list(result.get("notes") or [])
    if has_checked_questions:
        notes.append("代码练习已通过运行校验，请继续审核题意、测试数据和参考答案。")
    return {
        "chapter_id": chapter_id,
        "requested": int(result.get("requested") or requested_total),
        "created": len(created_ids),
        "skipped": skipped_total,
        "question_ids": created_ids,
        "notes": notes,
        **({"generation_stats": result["generation_stats"]} if result.get("generation_stats") else {}),
    }


def _collect_exportable_questions(
    db: Session,
    user: User,
    course_id: int,
    *,
    chapter_id: int | None = None,
    status: Literal["all", "ready", "draft"] = "all",
) -> tuple[list[dict[str, Any]], int, str]:
    instance_id = teacher_instance_id(db, user, course_id)
    q_stmt = adapter.visible_query(Question, instance_id, user).where(Question.status != "disabled")
    if status != "all":
        q_stmt = q_stmt.where(Question.status == status)
    if chapter_id is not None:
        adapter.authoring_chapter(db, user, chapter_id, instance_id)
        q_stmt = q_stmt.join(QuestionChapter, QuestionChapter.question_id == Question.id).where(
            QuestionChapter.chapter_id == chapter_id
        )

    questions = list(db.scalars(q_stmt.order_by(Question.id)))
    if not questions:
        return [], 0, "课程题库"

    qids = [q.id for q in questions]
    secrets = {s.question_id: s for s in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(qids)))}
    chapters = {c.id: c for c in db.scalars(adapter.visible_query(Chapter, instance_id, user))}

    q_chapters: dict[str, list[int]] = defaultdict(list)
    for qid, cid in db.execute(select(QuestionChapter.question_id, QuestionChapter.chapter_id).where(QuestionChapter.question_id.in_(qids))):
        if cid in chapters:
            q_chapters[qid].append(cid)

    q_points: dict[str, list[str]] = defaultdict(list)
    for qid, title in db.execute(
        select(QuestionKnowledgePoint.question_id, KnowledgePoint.title)
        .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
        .join(Chapter, Chapter.id == KnowledgePoint.chapter_id)
        .where(QuestionKnowledgePoint.question_id.in_(qids))
    ):
        q_points[qid].append(title)

    items: list[dict[str, Any]] = []
    skipped_non_objective = 0
    for q in questions:
        cids = q_chapters.get(q.id, [])
        ch_label = chapters[chapter_id].title if chapter_id in chapters else (chapters[cids[0]].title if cids else "")
        converted = exercise_store.reborn_question_to_studio(
            q, secrets.get(q.id), chapter_label=ch_label, point_titles=q_points.get(q.id, [])
        )
        if converted is None:
            skipped_non_objective += 1
            continue
        items.append(converted)

    catalog_name = chapters[chapter_id].title if chapter_id is not None and chapter_id in chapters else "课程题库"
    return items, skipped_non_objective, catalog_name


def validate_exercises_export(
    db: Session,
    user: User,
    course_id: int,
    *,
    chapter_id: int | None = None,
    status: Literal["all", "ready", "draft"] = "all",
) -> dict[str, Any]:
    """Validate exportable objective questions for Xuexitong compatibility."""
    items, skipped, _ = _collect_exportable_questions(db, user, course_id, chapter_id=chapter_id, status=status)
    report = exercises_engine.validate_xuexitong_export(items)
    if skipped:
        report["warnings"] = [f"已跳过 {skipped} 道编程/交互类题目（仅导出客观题）", *report["warnings"]]
    return {**report, "skipped_non_objective": skipped}


def export_exercises(
    db: Session,
    user: User,
    course_id: int,
    *,
    fmt: Literal["xuexitong_xlsx", "xuexitong_txt", "xuexitong_docx", "xlsx"],
    chapter_id: int | None = None,
    status: Literal["all", "ready", "draft"] = "all",
) -> tuple[bytes, str, str]:
    """Export objective questions as Xuexitong XLSX/DOCX/TXT or readable XLSX."""
    items, _, catalog_name = _collect_exportable_questions(db, user, course_id, chapter_id=chapter_id, status=status)
    if not items:
        raise HTTPException(409, "当前筛选条件下没有可导出的客观题")
    if fmt == "xuexitong_xlsx":
        return (
            exercises_engine.export_xuexitong_xlsx(items, catalog_name=catalog_name),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            f"{catalog_name}-学习通题库导入.xlsx",
        )
    if fmt == "xuexitong_docx":
        return (
            exercises_engine.export_xuexitong_docx(items),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            f"{catalog_name}-学习通智能导入.docx",
        )
    if fmt == "xuexitong_txt":
        return (
            exercises_engine.export_xuexitong_txt(items).encode("utf-8"),
            "text/plain; charset=utf-8",
            f"{catalog_name}-学习通智能导入.txt",
        )
    return (
        exercises_engine.export_exercises_xlsx(items),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        f"{catalog_name}-客观题汇总.xlsx",
    )


def _overlay_current_editor_state(
    stored: dict[str, Any],
    reborn_kind: str,
    current: dict[str, Any] | None,
) -> dict[str, Any]:
    """Merge unsaved editor fields (in Reborn Question shape) into a studio question dict."""
    if not current:
        return stored
    merged = dict(stored)
    cur_prompt = str(current.get("prompt") or "").strip()
    if cur_prompt:
        merged["question"] = cur_prompt
    cur_exp = str(current.get("explanation") or "").strip()
    if cur_exp:
        merged["explanation"] = cur_exp
    cur_diff = str(current.get("difficulty") or "").strip()
    if cur_diff in {"易", "中", "难"}:
        merged["difficulty"] = cur_diff

    raw_opts = current.get("options")
    opts_list = [str(o).strip() for o in raw_opts if str(o).strip()] if isinstance(raw_opts, list) else []
    raw_ans = current.get("answer")
    if reborn_kind in {"single_choice", "multiple_choice"}:
        if opts_list:
            merged["options"] = {chr(97 + idx): val for idx, val in enumerate(opts_list[:8])}
        raw_opt_map = merged.get("options")
        opt_map: dict[str, str] = raw_opt_map if isinstance(raw_opt_map, dict) else {}
        if reborn_kind == "single_choice" and isinstance(raw_ans, str) and raw_ans.strip():
            ans_str = raw_ans.strip()
            matched = next((k for k, v in opt_map.items() if v == ans_str), "")
            if not matched and len(ans_str) == 1 and ans_str.lower() in opt_map:
                matched = ans_str.lower()
            if matched:
                merged["answer"] = matched
        elif reborn_kind == "multiple_choice" and isinstance(raw_ans, list):
            selected: list[str] = []
            for item in raw_ans:
                s = str(item).strip()
                k = next((key for key, val in opt_map.items() if val == s), "")
                if not k and len(s) == 1 and s.lower() in opt_map:
                    k = s.lower()
                if k and k not in selected:
                    selected.append(k)
            if selected:
                merged["answer"] = sorted(selected)
    elif reborn_kind == "boolean":
        if raw_ans is True or str(raw_ans).strip().lower() == "true":
            merged["answer"] = "a"
        elif raw_ans is False or str(raw_ans).strip().lower() == "false":
            merged["answer"] = "b"
    elif reborn_kind == "fill":
        if isinstance(raw_ans, list):
            cleaned = [str(x).strip() for x in raw_ans if str(x).strip()]
            if cleaned:
                merged["answer"] = [" / ".join(cleaned)]
        elif isinstance(raw_ans, str) and raw_ans.strip():
            merged["answer"] = [raw_ans.strip()]
    return merged


def ai_edit_question(
    db: Session,
    user: User,
    course_id: int,
    question_id: str,
    *,
    instruction: str,
    current: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Revise one existing objective question with AI and return draft fields without mutating DB."""
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    reason = adapter.authoring_unavailable_reason(db)
    if reason:
        raise HTTPException(409, reason)

    question = db.scalar(
        adapter.visible_query(Question, instance_id, user).where(
            (Question.id == question_id) | (Question.stable_id == question_id)
        )
    )
    if question is None:
        raise HTTPException(404, "未找到该题目")
    if question.kind not in exercise_store.REBORN_TO_STUDIO:
        raise HTTPException(422, "目前仅支持对单选、多选、判断、填空题进行 AI 修改")

    secret = db.get(QuestionSecret, question.id)
    kp_titles = list(
        db.scalars(
            select(KnowledgePoint.title)
            .join(QuestionKnowledgePoint, QuestionKnowledgePoint.knowledge_point_id == KnowledgePoint.id)
            .where(QuestionKnowledgePoint.question_id == question.id)
        )
    )
    stored_studio = exercise_store.reborn_question_to_studio(
        question,
        secret,
        chapter_label="",
        point_titles=[t for t in kp_titles if t],
    )
    if stored_studio is None:
        raise HTTPException(422, "目前仅支持对单选、多选、判断、填空题进行 AI 修改")

    cur_studio = _overlay_current_editor_state(stored_studio, question.kind, current)

    page_text = ""
    valid_pages: set[int] = set()
    source = question.source if isinstance(question.source, dict) else {}
    mat_id = source.get("material_id")
    page_no = source.get("page_no")
    if isinstance(mat_id, int):
        mat = db.scalar(
            adapter.visible_query(Material, instance_id, user).where(Material.id == mat_id)
        )
        if mat is not None:
            pages = [p for p in adapter.material_pages(db, mat) if str(p.get("text") or "").strip()]
            valid_pages = {int(p["page_no"]) for p in pages}
            if isinstance(page_no, int):
                page_text = next((str(p["text"]) for p in pages if int(p["page_no"]) == page_no), "")
                if not page_text:
                    raise HTTPException(409, f"第 {page_no} 页没有可用原文，请先在精编课件中补齐原文")

    llm = adapter.build_llm_client(db)
    try:
        normalized = exercises_engine.ai_edit_objective_question(
            cur_studio,
            instruction,
            llm,
            page_text=page_text,
            valid_pages=valid_pages,
        )
    except llm_engine.LLMUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc
    except llm_engine.LLMFailed as exc:
        raise HTTPException(502, f"AI 改题调用失败：{exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    converted = exercise_store.convert_generated_to_reborn(
        normalized,
        stable_id=question.stable_id or question.id,
        chapter_id=0,
        knowledge_point_ids=[],
        source={},
    )
    if converted is None:
        raise HTTPException(422, "AI 改写结果与当前题型不兼容，请重试")

    return {
        "prompt": converted["prompt"],
        "title": str(normalized.get("title") or "").strip(),
        "options": list(converted["options"]),
        "answer": converted["answer"],
        "explanation": str(normalized.get("explanation") or "").strip(),
        "difficulty": str(normalized.get("difficulty") or cur_studio.get("difficulty") or "").strip(),
    }


def coding_sandbox_unavailable_reason() -> str | None:
    """Return a teacher-facing error when server-side coding verification sandbox is unavailable."""
    go_judge_url = os.getenv("REBORN_GO_JUDGE_URL", "").strip()
    if go_judge_url:
        return None
    if config.ENVIRONMENT == "production":
        return "生产环境生成编程题并自动验题需要配置 go-judge 隔离评测服务"
    return None


def build_coding_runner() -> coding_exercises_engine.CodingRunner:
    """Select go-judge when configured, or isolated local Python subprocess outside production."""
    go_judge_url = os.getenv("REBORN_GO_JUDGE_URL", "").strip()
    if go_judge_url:
        return coding_exercises_engine.GoJudgeCodingRunner(
            go_judge_url,
            os.getenv("REBORN_GO_JUDGE_AUTH_TOKEN", ""),
        )
    if config.ENVIRONMENT == "production":
        raise HTTPException(409, "生产环境生成编程题并自动验题需要配置 go-judge 隔离评测服务")
    return coding_exercises_engine.LocalSubprocessCodingRunner()


def enqueue_generate_coding_exercises(
    db: Session,
    user: User,
    course_id: int,
    chapter_id: int,
    *,
    material_id: int | None = None,
    counts: dict[str, int],
    difficulty: str = "balanced",
    usage: str = "both",
    knowledge_point_ids: list[int] | None = None,
    slot_point_ids: dict[str, list[int | None]] | None = None,
    allowed_syntax_note: str = "",
    enable_blind_solve: bool = True,
) -> CourseStudioJob:
    """Validate chapter inputs and enqueue async sandbox-verified Python coding question generation."""
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    adapter.authoring_chapter(db, user, chapter_id, instance_id)
    reason = adapter.authoring_unavailable_reason(db) or coding_sandbox_unavailable_reason()
    if reason:
        raise HTTPException(409, reason)

    if material_id is not None:
        linked = db.scalar(
            adapter.visible_query(Material, instance_id, user)
            .join(MaterialChapter, MaterialChapter.material_id == Material.id)
            .where(Material.id == material_id, MaterialChapter.chapter_id == chapter_id)
        )
        if linked is None:
            raise HTTPException(422, "所选资料不存在或不属于当前章节")

    if knowledge_point_ids:
        valid_kps = set(
            db.scalars(
                adapter.visible_query(KnowledgePoint, instance_id, user)
                .where(KnowledgePoint.chapter_id == chapter_id, KnowledgePoint.id.in_(knowledge_point_ids))
                .with_only_columns(KnowledgePoint.id)
            )
        )
        if set(knowledge_point_ids) - valid_kps:
            raise HTTPException(422, "所选知识点不存在或不属于当前章节")

    owner_filter = None if user.role == "admin" else course.teacher_id
    pages, _ = collect_chapter_pages(db, instance_id, chapter_id, material_id=material_id, owner_filter_id=owner_filter)
    if not pages:
        raise HTTPException(409, "当前章节下还没有可用于智能出题的资料页面")

    total = sum(int(v) for v in counts.values() if int(v) > 0)
    return jobs.enqueue_job(
        db,
        course_instance_id=instance_id,
        kind="coding_exercises_generate",
        scope_key=f"chapter:{chapter_id}:coding_exercises",
        user=user,
        payload={
            "chapter_id": chapter_id,
            "material_id": material_id,
            "counts": counts,
            "difficulty": difficulty,
            "usage": normalize_question_usage(usage),
            "knowledge_point_ids": list(knowledge_point_ids or []),
            "slot_point_ids": slot_point_ids or {},
            "allowed_syntax_note": allowed_syntax_note.strip(),
            "enable_blind_solve": bool(enable_blind_solve),
            "owner_filter_id": owner_filter,
        },
        total=max(1, total),
        message="已加入 AI 编程出题队列",
    )


def _chapter_existing_coding_items(
    db: Session,
    course_instance_id: int,
    chapter_id: int,
) -> list[dict[str, str]]:
    rows = list(
        db.scalars(
            select(Question)
            .join(QuestionChapter, QuestionChapter.question_id == Question.id)
            .where(
                Question.course_instance_id == course_instance_id,
                QuestionChapter.chapter_id == chapter_id,
                Question.kind == "python",
            )
            .order_by(Question.id)
        )
    )
    return [
        {"title": (q.title or "").strip(), "stem": (q.prompt or "").strip()}
        for q in rows
        if (q.title or q.prompt or "").strip()
    ]


def _run_coding_exercises_generate(db: Session, job: CourseStudioJob) -> dict[str, Any]:
    payload = job.payload or {}
    chapter_id = int(payload["chapter_id"])
    material_id = payload.get("material_id")
    owner_filter = payload.get("owner_filter_id")
    counts = dict(payload.get("counts") or {})
    total_target = max(1, sum(int(v) for v in counts.values() if int(v) > 0))

    chapter = db.scalar(
        select(Chapter).where(Chapter.id == chapter_id, Chapter.course_instance_id == job.course_instance_id)
    )
    if chapter is None:
        raise ValueError("章节已删除，无法生成编程题")

    pages, origin = collect_chapter_pages(
        db,
        job.course_instance_id,
        chapter_id,
        material_id=int(material_id) if material_id is not None else None,
        owner_filter_id=owner_filter,
    )
    if not pages:
        raise ValueError("章节下没有可用的资料页面")

    catalog, kp_pages = chapter_knowledge_catalog(
        db, job.course_instance_id, chapter_id, origin, owner_filter_id=owner_filter
    )
    existing_items = _chapter_existing_coding_items(db, job.course_instance_id, chapter_id)

    raw_kp_ids = [int(k) for k in (payload.get("knowledge_point_ids") or [])]
    focus_points: list[dict[str, Any]] = []
    if raw_kp_ids:
        kps_by_id = {
            kp.id: kp
            for kp in db.scalars(
                select(KnowledgePoint).where(
                    KnowledgePoint.course_instance_id == job.course_instance_id,
                    KnowledgePoint.chapter_id == chapter_id,
                    KnowledgePoint.id.in_(raw_kp_ids),
                )
            )
        }
        for kid in raw_kp_ids:
            kp = kps_by_id.get(kid)
            if kp is None:
                continue
            studio_meta = (kp.content or {}).get("course_studio")
            brief = str(studio_meta.get("brief") or "").strip() if isinstance(studio_meta, dict) else ""
            focus_points.append({"id": kp.id, "title": kp.title, "brief": brief, "pages": kp_pages.get(kp.id, [])})

    cancel_checker = jobs.make_cancel_checker(db, job.id)
    llm = adapter.build_llm_client(db, check_cancel=cancel_checker)
    runner = build_coding_runner()
    jobs.update_progress(
        db,
        job.id,
        done=0,
        total=total_target,
        message="正在根据课件内容生成并沙箱验证编程题…",
        result={
            "chapter_id": chapter_id,
            "created": 0,
            "skipped": 0,
            "failed": 0,
            "question_ids": [],
            "failures": [],
        },
    )

    created_ids: list[str] = []
    skipped_total = 0
    progress_state = {"done": 0, "total": total_target}

    def _on_progress(d: int, t: int, msg: str) -> None:
        progress_state["done"] = d
        progress_state["total"] = max(1, t)
        suffix = f"（已入库 {len(created_ids)} 道）" if created_ids else ""
        jobs.update_progress(db, job.id, done=d, total=progress_state["total"], message=f"{msg}{suffix}")

    def _on_item(verified_item: dict[str, Any]) -> None:
        nonlocal skipped_total
        jobs.check_cancel(db, job.id)
        item_ids, item_skipped = exercise_store.persist_generated_coding_questions(
            db,
            instance_id=job.course_instance_id,
            chapter_id=chapter_id,
            raw_questions=[verified_item],
            page_origin=origin,
            fallback_kp_ids=raw_kp_ids,
        )
        created_ids.extend(item_ids)
        skipped_total += item_skipped
        jobs.update_progress(
            db,
            job.id,
            done=progress_state["done"],
            total=progress_state["total"],
            result={
                "chapter_id": chapter_id,
                "created": len(created_ids),
                "skipped": skipped_total,
                "failed": 0,
                "question_ids": list(created_ids),
            },
        )

    chapter_label = f"第 {chapter.order_index} 章 · {chapter.title}"
    result = coding_exercises_engine.generate_coding_exercises_from_pages(
        pages,
        llm,
        runner,
        counts=counts,
        chapter_label=chapter_label,
        difficulty=str(payload.get("difficulty") or "balanced"),
        usage=normalize_question_usage(payload.get("usage")),
        knowledge=catalog,
        focus_points=focus_points or None,
        slot_point_ids=payload.get("slot_point_ids"),
        existing_items=existing_items,
        allowed_syntax_note=str(payload.get("allowed_syntax_note") or ""),
        enable_blind_solve=bool(payload.get("enable_blind_solve", True)),
        on_progress=_on_progress,
        on_item=_on_item,
        check_cancel=cancel_checker,
    )
    jobs.check_cancel(db, job.id)
    failures = list(result.get("failures") or [])
    return {
        "chapter_id": chapter_id,
        "created": len(created_ids),
        "skipped": skipped_total,
        "failed": len(failures),
        "question_ids": created_ids,
        "warnings": list(result.get("warnings") or [])[:10],
        "failures": failures[:10],
        "notes": failures[:5],
    }


def register() -> None:
    """Register Course Studio exercise generation job handlers."""
    jobs.register_handler("exercises_generate", _run_exercises_generate)
    jobs.register_handler("coding_exercises_generate", _run_coding_exercises_generate)
