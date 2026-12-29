"""Validate and manage reusable questions while preserving private answer data."""

from datetime import timedelta
from itertools import batched
from typing import Any
import re

from fastapi import HTTPException
from app.course_scope import course_class_ids
from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.answer_values import same_json
from app.case_contracts import is_v2
from app.case_evidence import changed_content, creation_enabled, prepared_answer
from app.coding_questions import CODING_TYPES, normalize_question_source_usage, normalize_question_usage
from app.content_relations import question_chapter_ids, question_knowledge_point_ids, set_question_chapters, set_question_knowledge_points
from app.course_content.question_contracts import CodingBatchImportInput, QuestionBatchUsageInput, QuestionInput, QuestionUpdate
from app.course_content.review_catalog import mark_unverified_comparisons, question_scope, visible
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.practice_changes import affected_rounds, end_rounds, pause_practice, practice_shortage
from app.question_types import OBJECTIVE_KINDS, PRACTICE_ONLY_KINDS
from app.models import (
    Activity,
    ActivityQuestion,
    AssessmentAttempt,
    Chapter,
    KnowledgePoint,
    Material,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    Submission,
    User,
    now,
)
from app.question_usages import (
    chapter_question_bindings,
    dynamic_practice_question_ids,
    inserted_page_question_ids,
    question_usages,
)
from app.teacher_scope import commit_content, require_scope, scoped_key, own_course, teacher_instance_id


_PROMPT_PLAIN_MAX_CHARS = 1200
_PROMPT_PREVIEW_MAX_CHARS = 160
_FENCE_OPEN_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_+#.-]*)[ \t]*$")
_FENCE_CLOSE_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})[ \t]*$")
_FENCE_LANG_PREFIX_RE = re.compile(r"^([a-zA-Z][a-zA-Z0-9_+#.-]{0,23})[ \t]+")
_FENCE_KNOWN_LANGS = frozenset(
    {
        "python",
        "py",
        "python3",
        "js",
        "javascript",
        "ts",
        "typescript",
        "html",
        "css",
        "json",
        "bash",
        "sh",
        "sql",
        "text",
        "txt",
        "plain",
    }
)
_HEADING_PREFIX_RE = re.compile(r"^[ \t]{0,3}#{1,6}[ \t]+")
_HEADING_TRAILING_RE = re.compile(r"[ \t]+#{1,6}[ \t]*$")
_BLOCKQUOTE_PREFIX_RE = re.compile(r"^[ \t]{0,3}(?:>[ \t]?)+")
_UNORDERED_LIST_RE = re.compile(r"^([ \t]*)[-*+][ \t]+(.*)$")
_ORDERED_LIST_RE = re.compile(r"^([ \t]*)(\d+)[.)][ \t]+(.*)$")
_HR_RE = re.compile(r"^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$")
_ESCAPED_MD_CHARS = frozenset("\\`*_{}[]()#+-.!~|")


def _is_ascii_word(ch: str) -> bool:
    return ch.isascii() and (ch.isalnum() or ch == "_")


def _strip_fence_lang_prefix(raw: str) -> str:
    trimmed = raw.strip()
    match = _FENCE_LANG_PREFIX_RE.match(trimmed)
    if match and match.group(1).lower() in _FENCE_KNOWN_LANGS:
        return trimmed[match.end() :].strip()
    return trimmed


def _find_closing_backticks(line: str, start: int, tick_count: int) -> int:
    idx = start
    length = len(line)
    while idx < length:
        if line[idx] == "`":
            run = 0
            while idx + run < length and line[idx + run] == "`":
                run += 1
            if run == tick_count:
                return idx
            idx += run
        else:
            idx += 1
    return -1


def _find_closing_double_delim(line: str, start: int, delim: str) -> int:
    idx = start
    length = len(line)
    while idx < length - 1:
        if line[idx] == "`":
            run = 0
            while idx + run < length and line[idx + run] == "`":
                run += 1
            close_tick = _find_closing_backticks(line, idx + run, run)
            idx = close_tick + run if close_tick != -1 else idx + run
            continue
        if line[idx] == delim and line[idx + 1] == delim:
            prev_ch = line[idx - 1] if idx > 0 else ""
            next_ch = line[idx + 2] if idx + 2 < length else ""
            if idx > start and not prev_ch.isspace():
                if delim == "_" and (prev_ch == "_" or (next_ch and _is_ascii_word(next_ch))):
                    idx += 2
                    continue
                if delim == "*" and _is_ascii_word(prev_ch) and next_ch and _is_ascii_word(next_ch):
                    idx += 2
                    continue
                return idx
            idx += 2
            continue
        idx += 1
    return -1


def _find_markdown_link(line: str, start: int) -> tuple[str, int] | None:
    is_image = line[start] == "!"
    bracket_start = start + 1 if is_image else start
    if bracket_start >= len(line) or line[bracket_start] != "[":
        return None
    close_bracket = line.find("]", bracket_start + 1)
    if close_bracket == -1 or close_bracket + 1 >= len(line) or line[close_bracket + 1] != "(":
        return None
    close_paren = line.find(")", close_bracket + 2)
    if close_paren == -1:
        return None
    url = line[close_bracket + 2 : close_paren].strip()
    if not (
        url.startswith(("http://", "https://", "/", "./", "../", "#"))
        or (is_image and bool(url))
    ):
        return None
    label = line[bracket_start + 1 : close_bracket]
    return label, close_paren + 1


def _strip_inline_markdown_line(line: str) -> str:
    out: list[str] = []
    i = 0
    length = len(line)
    while i < length:
        ch = line[i]
        if ch == "\\" and i + 1 < length and line[i + 1] in _ESCAPED_MD_CHARS:
            out.append(line[i + 1])
            i += 2
            continue

        if ch == "`":
            run = 0
            while i + run < length and line[i + run] == "`":
                run += 1
            if run >= 3:
                close_idx = _find_closing_backticks(line, i + run, run)
                raw_inner = line[i + run : close_idx] if close_idx != -1 else line[i + run :]
                out.append(_strip_fence_lang_prefix(raw_inner))
                i = close_idx + run if close_idx != -1 else length
                continue
            close_idx = _find_closing_backticks(line, i + run, run)
            if close_idx != -1:
                inner = line[i + run : close_idx]
                if len(inner) >= 2 and inner.startswith(" ") and inner.endswith(" ") and inner.strip():
                    inner = inner[1:-1]
                out.append(inner)
                i = close_idx + run
                continue
            i += run
            continue

        if ch in ("!", "["):
            link = _find_markdown_link(line, i)
            if link is not None:
                label, next_idx = link
                if label:
                    out.append(_strip_inline_markdown_line(label))
                i = next_idx
                continue

        if ch in ("*", "_") and i + 1 < length and line[i + 1] == ch and i + 2 < length and not line[i + 2].isspace():
            prev_ch = line[i - 1] if i > 0 else ""
            next_ch = line[i + 2]
            blocked_intraword = (
                (ch == "_" and (next_ch == "_" or (prev_ch and _is_ascii_word(prev_ch))))
                or (ch == "*" and prev_ch and _is_ascii_word(prev_ch) and _is_ascii_word(next_ch))
            )
            if not blocked_intraword:
                close_idx = _find_closing_double_delim(line, i + 2, ch)
                if close_idx != -1:
                    out.append(_strip_inline_markdown_line(line[i + 2 : close_idx]))
                    i = close_idx + 2
                    continue

        if ch == "~" and i + 1 < length and line[i + 1] == "~" and i + 2 < length and not line[i + 2].isspace():
            close_idx = _find_closing_double_delim(line, i + 2, "~")
            if close_idx != -1:
                out.append(_strip_inline_markdown_line(line[i + 2 : close_idx]))
                i = close_idx + 2
                continue

        out.append(ch)
        i += 1

    return "".join(out)


def _truncate_clean(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    if max_chars <= 1:
        return "…"[:max_chars]
    limit = max_chars - 1
    chunk = text[:limit]
    min_cut = max(1, limit - 40)
    cut = -1
    for idx in range(limit - 1, min_cut - 1, -1):
        ch = chunk[idx]
        if ch in "\n \t，。；！？、,.;:!)）】」》>":
            cut = idx + (0 if ch in "\n \t" else 1)
            break
    candidate = (chunk[:cut] if cut >= min_cut else chunk).rstrip()
    last_lt = candidate.rfind("<")
    last_gt = candidate.rfind(">")
    if last_lt > last_gt and last_lt >= min_cut:
        candidate = candidate[:last_lt].rstrip()
    return f"{candidate}…"


def _prompt_to_plain_text(prompt: str, *, max_chars: int = _PROMPT_PLAIN_MAX_CHARS) -> str:
    """Strip Markdown noise from a full prompt while preserving code, <placeholders>, and line breaks."""
    if not prompt:
        return ""
    text = prompt.replace("\r\n", "\n").replace("\r", "\n")
    raw_lines = text.split("\n")
    out_lines: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0

    for raw_line in raw_lines:
        if in_fence:
            close_match = _FENCE_CLOSE_RE.match(raw_line)
            if close_match:
                marker = close_match.group(1)
                if marker[0] == fence_char and len(marker) >= fence_len:
                    in_fence = False
                    fence_char = ""
                    fence_len = 0
                    continue
            out_lines.append(raw_line.rstrip())
            continue

        open_match = _FENCE_OPEN_RE.match(raw_line)
        if open_match:
            marker = open_match.group(1)
            in_fence = True
            fence_char = marker[0]
            fence_len = len(marker)
            continue

        if not raw_line.strip():
            if out_lines and out_lines[-1] != "":
                out_lines.append("")
            continue

        if _HR_RE.match(raw_line):
            if out_lines and out_lines[-1] != "":
                out_lines.append("")
            continue

        line = _BLOCKQUOTE_PREFIX_RE.sub("", raw_line)
        if not line.strip():
            if out_lines and out_lines[-1] != "":
                out_lines.append("")
            continue

        heading_stripped = _HEADING_PREFIX_RE.sub("", line)
        if heading_stripped != line:
            line = _HEADING_TRAILING_RE.sub("", heading_stripped)
            cleaned = " ".join(_strip_inline_markdown_line(line).split())
            if cleaned:
                out_lines.append(cleaned)
            continue

        ul_match = _UNORDERED_LIST_RE.match(line)
        if ul_match:
            indent, content = ul_match.group(1), ul_match.group(2)
            cleaned = " ".join(_strip_inline_markdown_line(content).split())
            if cleaned:
                prefix = "  • " if len(indent.expandtabs(2)) >= 2 else "• "
                out_lines.append(f"{prefix}{cleaned}")
            continue

        ol_match = _ORDERED_LIST_RE.match(line)
        if ol_match:
            indent, num, content = ol_match.group(1), ol_match.group(2), ol_match.group(3)
            cleaned = " ".join(_strip_inline_markdown_line(content).split())
            if cleaned:
                prefix = f"  {num}. " if len(indent.expandtabs(2)) >= 2 else f"{num}. "
                out_lines.append(f"{prefix}{cleaned}")
            continue

        cleaned = " ".join(_strip_inline_markdown_line(line).split())
        if cleaned:
            out_lines.append(cleaned)

    while out_lines and out_lines[0] == "":
        out_lines.pop(0)
    while out_lines and out_lines[-1] == "":
        out_lines.pop()

    plain = "\n".join(out_lines)
    return _truncate_clean(plain, max_chars)


def _prompt_to_preview(plain_text: str, *, max_chars: int = _PROMPT_PREVIEW_MAX_CHARS) -> str:
    """Build a compact single-line summary from already-cleaned plain prompt text."""
    single_line = " ".join(plain_text.split())
    return _truncate_clean(single_line, max_chars)


def _utc_timestamp(offset_us: int = 0) -> str:
    return (now() + timedelta(microseconds=offset_us)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def validate_question_links(db, user, body, instance_id=None):
    from app.curriculum import authoring_chapter
    from app.models import Material

    if "material_id" in body.source:
        material_id = body.source["material_id"]
        material = (
            db.scalar(select(Material).where(Material.id == material_id).with_for_update()) if type(material_id) is int and material_id > 0 else None
        )
        if not material:
            raise HTTPException(422, "题目来源资料不存在")
        require_scope(material, instance_id)
        if user.role != "admin" and material.owner_id not in {None, user.id}:
            raise HTTPException(403, "无权引用其他教师的私有资料")
        if "page_no" in body.source:
            page_no = body.source["page_no"]
            if type(page_no) is not int or not any(page.get("page_no") == page_no for page in material.content.get("pages", [])):
                raise HTTPException(422, "题目来源页必须属于所选资料")
    for chapter_id in body.chapter_ids:
        authoring_chapter(db, user, chapter_id, instance_id)
    for point_id in body.knowledge_point_ids:
        point = db.get(KnowledgePoint, point_id)
        if not point or point.course_instance_id != instance_id or point.chapter_id not in body.chapter_ids:
            raise HTTPException(422, "知识点必须存在且属于所选章节")
        if user.role != "admin" and point.owner_id not in {None, user.id}:
            raise HTTPException(403, "无权使用其他教师的私有知识点")


def _teacher_questions_payload_batch(db: Session, questions: list[Question], user: User) -> list[dict]:
    from collections import defaultdict
    from app.question_domain import teacher_definition

    if not questions:
        return []
    qids = [q.id for q in questions]
    secrets_by_qid: dict[str, QuestionSecret] = {}
    chapters_by_qid: dict[str, list[int]] = defaultdict(list)
    points_by_qid: dict[str, list[int]] = defaultdict(list)
    usage_by_id = question_usages(db, questions[0].course_instance_id, user, qids, include_activities=True)

    for start in range(0, len(qids), 500):
        chunk = qids[start : start + 500]
        for secret in db.scalars(select(QuestionSecret).where(QuestionSecret.question_id.in_(chunk))):
            secrets_by_qid[secret.question_id] = secret

        if user.role == "admin":
            for qid, cid in db.execute(
                select(QuestionChapter.question_id, QuestionChapter.chapter_id)
                .where(QuestionChapter.question_id.in_(chunk))
                .order_by(QuestionChapter.chapter_id)
            ):
                chapters_by_qid[qid].append(cid)
            for qid, pid in db.execute(
                select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id)
                .where(QuestionKnowledgePoint.question_id.in_(chunk))
                .order_by(QuestionKnowledgePoint.knowledge_point_id)
            ):
                points_by_qid[qid].append(pid)
        else:
            for qid, cid in db.execute(
                select(QuestionChapter.question_id, Chapter.id)
                .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
                .where(
                    QuestionChapter.question_id.in_(chunk),
                    Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
                    Chapter.deleted_at.is_(None),
                )
                .order_by(Chapter.id)
            ):
                chapters_by_qid[qid].append(cid)
            chapter_sets = {qid: set(cids) for qid, cids in chapters_by_qid.items()}
            for qid, pid, kp_cid in db.execute(
                select(QuestionKnowledgePoint.question_id, KnowledgePoint.id, KnowledgePoint.chapter_id)
                .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
                .where(
                    QuestionKnowledgePoint.question_id.in_(chunk),
                    KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == user.id),
                    KnowledgePoint.deleted_at.is_(None),
                )
                .order_by(KnowledgePoint.id)
            ):
                if kp_cid in chapter_sets.get(qid, ()):
                    points_by_qid[qid].append(pid)

    out: list[dict] = []
    for question in questions:
        secret = secrets_by_qid.get(question.id)
        out.append(
            {
                **teacher_definition(question, secret, chapters_by_qid[question.id], points_by_qid[question.id]),
                "chapter_ids": chapters_by_qid[question.id],
                "knowledge_point_ids": points_by_qid[question.id],
                "source_type": question.source_type,
                "status": question.status,
                "source": question.source,
                "owner_id": question.owner_id,
                **usage_by_id[question.id],
                "answer": secret.answer if secret else None,
                "hidden_cases": secret.hidden_cases if secret else [],
            }
        )
    return out


def teacher_question_payload(db, question, user):
    return _teacher_questions_payload_batch(db, [question], user)[0]


def apply_practice_edit(db, user, question, body, bound, *, modified: bool):
    """Remove invalid bindings and close only unfinished work, under the course lock."""
    from app.content_relations import activity_questions, set_activity_questions
    from app.practice_rules import candidate_pool, practice_question_available

    previous_points = set(question_knowledge_point_ids(db, question.id))
    removed_points = previous_points.difference(body.knowledge_point_ids)
    removed_chapters = set(question_chapter_ids(db, question.id)).difference(body.chapter_ids)
    usage = normalize_question_usage(body.source.get("usage"))
    available = practice_question_available(body.kind, body.status, bool(body.samples), usage)
    if not (modified or removed_points or removed_chapters or (question.status == "ready" and not available)):
        return
    paused = set()
    for activity in bound:
        if activity.kind != "practice":
            continue
        programming = activity.content.get("practice_kind") == "programming"
        if available and (body.kind == "python") == programming and activity.chapter_id not in removed_chapters:
            continue
        if user.role != "admin" and activity.owner_id != user.id:
            raise HTTPException(409, "题目仍被其他教师的练习引用，请先解除关联")
        retained = [q.id for q in activity_questions(db, activity) if q.id != question.id]
        set_activity_questions(db, activity, retained)
        if not retained:
            pause_practice(activity)
            paused.add(activity.id)

    if previous_points and (removed_points or removed_chapters or not available or question.kind != body.kind):
        activities = db.scalars(select(Activity).where(
            Activity.course_instance_id == question.course_instance_id, Activity.kind == "practice",
            Activity.deleted_at.is_(None),
        ))
        for activity in activities:
            rules = activity.content.get("practice_rules")
            if not rules or activity.content.get("published") is False:
                continue
            if not previous_points.intersection(g["knowledge_point_id"] for g in rules["goals"]):
                continue
            pool = candidate_pool(db, activity)
            if not any(question.id in choices for choices in pool.values()) or practice_shortage(db, activity, pool=pool):
                continue
            for point, choices in pool.items():
                if (available and body.kind != "python" and activity.chapter_id in body.chapter_ids
                        and point in body.knowledge_point_ids):
                    choices[question.id] = body.kind
                else:
                    choices.pop(question.id, None)
            if practice_shortage(db, activity, pool=pool):
                if user.role != "admin" and activity.owner_id != user.id:
                    raise HTTPException(409, "无权调整其他教师的练习，请联系管理员")
                pause_practice(activity)
                paused.add(activity.id)
    affected = affected_rounds(db, question.course_instance_id, question_ids=[question.id], activity_ids=paused)
    end_rounds(db, (row.id for row in affected))
    return len(paused)


def stage_question(db, user, question, body):
    validate_question_links(db, user, body, question.course_instance_id)
    if (
        question.kind is not None
        and question.kind != body.kind
        and (
            db.scalar(select(Submission.id).where(Submission.question_id == question.id).limit(1)) is not None
            or db.scalar(select(MaterialExerciseAttempt.id).where(MaterialExerciseAttempt.question_id == question.id).limit(1)) is not None
            or any(
                question.id in attempt.question_ids
                for attempt in db.scalars(
                    select(AssessmentAttempt).where(
                        AssessmentAttempt.classroom_id.in_(
                            course_class_ids(question.course_instance_id)
                        )
                    )
                )
            )
        )
    ):
        raise HTTPException(409, "题目已有作答或试卷记录，不能改变题型；请新建题目")
    bound = db.scalars(
        select(Activity).join(ActivityQuestion, ActivityQuestion.activity_id == Activity.id).where(ActivityQuestion.question_id == question.id)
    ).all()
    assessments = [a for a in bound if a.kind == "assessment"]
    if assessments and body.status != "ready":
        raise HTTPException(409, "题目仍被测验引用，请先从测验移除再改为草稿或停用")
    if body.kind in PRACTICE_ONLY_KINDS and assessments:
        raise HTTPException(409, "练习专用题只能用于练习活动，请先从其他活动移除此题")
    new_usage = normalize_question_usage((body.source or {}).get("usage"))
    if any(activity.chapter_id not in body.chapter_ids for activity in assessments):
        raise HTTPException(409, "题目仍被测验引用，不能移除所用章节")
    used_in_inserted_page = (
        question.id in inserted_page_question_ids(db, question.course_instance_id)
        if question.kind is not None
        else False
    )
    if used_in_inserted_page and body.kind in PRACTICE_ONLY_KINDS:
        raise HTTPException(409, "随堂小测不能改为练习专用题")
    if used_in_inserted_page and new_usage == "assessment":
        raise HTTPException(409, "题目仍被课件随堂练习引用，不能设为测验专用")
    modified = False
    fields = body.model_dump(exclude={"id", "answer", "hidden_cases", "chapter_ids", "knowledge_point_ids"})
    if question.content_revision is not None:
        previous = db.get(QuestionSecret, question.id)
        modified = changed_content(question, previous, fields, body.answer, body.hidden_cases)
    if is_v2(body.structure):
        if not is_v2(question.structure) and not creation_enabled():
            raise HTTPException(409, "当前已暂停新建多用例题")
        body.answer = prepared_answer(
            body.kind, body.structure, body.answer, question.course_instance_id, ready=body.status == "ready",
            force=question.content_revision is not None and question.prompt != body.prompt,
        )
    paused = 0
    if question.content_revision is not None:
        paused = apply_practice_edit(db, user, question, body, bound, modified=modified) or 0
    if used_in_inserted_page and body.status != "ready":
        from app.material_blocks.service import detach_questions

        pages = db.scalars(select(MaterialInsertedPage).where(
            MaterialInsertedPage.course_instance_id == question.course_instance_id,
            MaterialInsertedPage.block_type == "exercise",
        ))
        for page in pages:
            if question.id not in page.config.get("question_ids", []):
                continue
            material = db.get(Material, page.material_id)
            if user.role != "admin" and (not material or material.owner_id != user.id):
                raise HTTPException(403, "无权调整其他教师的随堂练习")
            detach_questions(db, page, {question.id})
    if modified:
        question.content_revision += 1
    structure_changed = question.structure == body.structure and not same_json(question.structure, body.structure)
    for key, value in fields.items():
        setattr(question, key, value)
    if structure_changed:
        flag_modified(question, "structure")
    db.add(question)
    db.flush()
    secret = db.get(QuestionSecret, question.id)
    if not secret:
        secret = QuestionSecret(question_id=question.id)
        db.add(secret)
    type_changed = secret.answer == body.answer and not same_json(secret.answer, body.answer)
    secret.answer, secret.hidden_cases = body.answer, body.hidden_cases
    if type_changed:  # Python and the ORM compare False == 0, but JSON outputs distinguish them.
        flag_modified(secret, "answer")
    set_question_chapters(db, question.id, body.chapter_ids)
    set_question_knowledge_points(db, question.id, body.knowledge_point_ids)

    from app.assessment_amendments import amend_sheets, amendment_summary
    from app.content_relations import activity_questions
    affected = set()
    if modified:
        for activity in assessments:
            affected.update(amend_sheets(db, activity.id, [q.id for q in activity_questions(db, activity)], modified=[question.id]))
    summary = amendment_summary(affected, modified=[question.id] if assessments and modified else [])
    if paused:
        summary["paused_practices"] = paused
    return summary


def save_question(db, user, question, body):
    try:
        summary = stage_question(db, user, question, body)
        commit_content(db, question.course_instance_id)
        return {**teacher_question_payload(db, question, user), "amendment_summary": summary}
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "题目标识冲突或内容同时更新，请刷新后重试") from exc


def create_question(body: QuestionInput, db: Session, user: User, course_id: int | None = None):
    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    runtime_id = scoped_key(instance_id, "question", body.id)
    if db.get(Question, runtime_id, execution_options={"include_deleted": True}):
        raise HTTPException(409, "题目ID已存在")
    if not body.source.get("created_at"):
        body = body.model_copy(update={"source": {**body.source, "created_at": _utc_timestamp()}})
    question = Question(id=runtime_id, stable_id=body.id, course_instance_id=instance_id,
                        owner_id=course.teacher_id, origin="manual")
    return save_question(db, user, question, body)


def bank_works(instance_id):
    from app.creation import Work
    from app.models import Classroom

    # Use the published question for content. Work.data may be a private revision.
    return (select(Work.question, Work.room, Classroom.name, Work.author, Work.state)
            .join(Classroom, Classroom.id == Work.room)
            .where(Classroom.course_id == instance_id, Work.question.is_not(None),
                   Work.state.not_in(("preview", "deleted", "trash"))))


def visible_questions(db, user, course_id, *, reviewable=False, bank=False):
    instance_id = teacher_instance_id(db, user, course_id)
    if reviewable:
        return select(Question).where(*question_scope(instance_id, user))
    query = select(Question).where(Question.course_instance_id == instance_id)
    regular = Question.origin != "student"
    if bank:
        published = bank_works(instance_id).subquery()
        query = query.where(regular | Question.id.in_(select(published.c.question)))
    else:
        query = query.where(regular)
    if user.role != "admin":
        query = query.where(Question.owner_id.is_(None) | (Question.owner_id == user.id))
    return query


def list_questions(db: Session, user: User, course_id: int | None = None):
    query = visible_questions(db, user, course_id)
    items = list(db.scalars(query.order_by(Question.id)))
    return _teacher_questions_payload_batch(db, items, user)


def _bank_points(instance_id: int, user: User):
    """Only count links the teacher can see in both the tree and question list."""
    links = (
        select(
            QuestionChapter.question_id.label("qid"),
            Chapter.id.label("chapter"),
            KnowledgePoint.id.label("point"),
        )
        .select_from(QuestionChapter)
        .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
        .join(QuestionKnowledgePoint, QuestionKnowledgePoint.question_id == QuestionChapter.question_id)
        .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
        .where(
            Chapter.course_instance_id == instance_id,
            Chapter.deleted_at.is_(None),
            KnowledgePoint.course_instance_id == instance_id,
            KnowledgePoint.chapter_id == Chapter.id,
            KnowledgePoint.deleted_at.is_(None),
        )
    )
    if user.role != "admin":
        links = links.where(
            Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
            KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == user.id),
        )
    return links


def question_distribution(db: Session, user: User, course_id: int):
    """Unfiltered visible inventory. A question may belong to several topics."""
    instance_id = teacher_instance_id(db, user, course_id)
    inventory = visible_questions(db, user, course_id, bank=True).with_only_columns(
        Question.id, Question.kind, Question.source["coding_type"].as_string().label("coding_type"),
    ).subquery()
    chapters = (
        select(QuestionChapter.question_id.label("qid"), Chapter.id.label("chapter"))
        .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
        .where(Chapter.course_instance_id == instance_id, Chapter.deleted_at.is_(None))
    )
    if user.role != "admin":
        chapters = chapters.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))

    def counts(links=None, key=None):
        fields = [inventory.c.kind, inventory.c.coding_type]
        query = select(*fields, func.count(inventory.c.id.distinct()).label("count"))
        if links is not None:
            query = query.join(links, links.c.qid == inventory.c.id).add_columns(links.c[key].label("id"))
            fields.append(links.c[key])
        return [dict(row) for row in db.execute(query.group_by(*fields)).mappings()]

    return {
        "all": counts(),
        "chapters": counts(chapters.subquery(), "chapter"),
        "points": counts(_bank_points(instance_id, user).subquery(), "point"),
    }


def _visible_inline_question_ids(db: Session, instance_id: int, user: User) -> set[str]:
    """Return question IDs referenced by live exercise inserted pages visible to the teacher."""
    pages = (
        select(MaterialInsertedPage.config)
        .join(Material, Material.id == MaterialInsertedPage.material_id)
        .where(
            MaterialInsertedPage.course_instance_id == instance_id,
            Material.course_instance_id == instance_id,
            Material.deleted_at.is_(None),
            MaterialInsertedPage.block_type == "exercise",
        )
    )
    if user.role != "admin":
        pages = pages.where(Material.owner_id.is_(None) | (Material.owner_id == user.id))
    bound: set[str] = set()
    for config in db.scalars(pages):
        if isinstance(config, dict):
            bound.update(qid for qid in (config.get("question_ids") or ()) if isinstance(qid, str))
    return bound


def question_page(
    db,
    user,
    course_id,
    page,
    size,
    search,
    kind,
    status,
    source,
    knowledge_point_id=None,
    chapter_id=None,
    *,
    reviewable=False,
    difficulty=None,
    coding_type=None,
    usage=None,
    usage_state=None,
    approval_only=False,
    bank=False,
    grouped=False,
):
    from app.course_content.catalog import page_window, point_detail

    instance_id = teacher_instance_id(db, user, course_id)
    difficulty_col = Question.source["difficulty"].as_string()
    coding_type_col = Question.source["coding_type"].as_string()
    usage_col = Question.source["usage"].as_string()
    created_at_col = Question.source["created_at"].as_string()
    source_column = Question.origin if bank or source in ("student", "manual") else Question.source_type
    grouped = grouped and bank and not approval_only
    bank = bank and not reviewable and not approval_only
    if bank:
        from app.question_domain import DIFFICULTY_LABELS

        difficulty_col = case(
            (Question.origin == "student", case(DIFFICULTY_LABELS, value=difficulty_col, else_=difficulty_col)),
            else_=difficulty_col,
        )
    query = visible_questions(db, user, course_id, reviewable=reviewable, bank=bank).with_only_columns(
        Question.id,
        Question.title,
        Question.prompt.label("prompt_raw"),
        Question.kind,
        Question.source_type,
        Question.origin,
        Question.definition_revision,
        Question.status,
        difficulty_col.label("difficulty"),
        coding_type_col.label("coding_type"),
        usage_col.label("usage"),
        created_at_col.label("created_at"),
    )
    if chapter_id is not None:
        linked_ch = select(QuestionChapter.question_id).where(QuestionChapter.chapter_id == chapter_id)
        query = query.where(Question.id.in_(linked_ch))
    if knowledge_point_id is not None:
        point_detail(db, user, course_id, knowledge_point_id)
        linked = select(QuestionKnowledgePoint.question_id).where(QuestionKnowledgePoint.knowledge_point_id == knowledge_point_id)
        query = query.where(Question.id.in_(linked))
    if search.strip():
        term = search.strip()
        query = query.where(Question.title.icontains(term, autoescape=True) | Question.prompt.icontains(term, autoescape=True))
    if kind == "objective":
        query = query.where(Question.kind.in_(OBJECTIVE_KINDS))
    elif kind is not None:
        query = query.where(Question.kind == kind)
    for column, value in ((Question.status, status), (source_column, source)):
        if value is not None:
            query = query.where(column == value)
    if difficulty == "unset":
        query = query.where(difficulty_col.is_(None) | (difficulty_col == ""))
    elif difficulty in {"易", "中", "难"}:
        query = query.where(difficulty_col == difficulty)
    if coding_type in CODING_TYPES:
        query = query.where(Question.kind == "python", coding_type_col == coding_type)
    if usage == "assessment":
        query = query.where(usage_col == "assessment")
    elif usage in {"both", "practice", "inserted_page"}:
        query = query.where(usage_col.is_(None) | (usage_col != "assessment"))
    if usage_state in {"used", "unused"}:
        bound_activities = (
            select(ActivityQuestion.question_id)
            .join(Activity, Activity.id == ActivityQuestion.activity_id)
            .join(Chapter, Chapter.id == Activity.chapter_id)
            .where(
                Activity.course_instance_id == instance_id,
                Activity.deleted_at.is_(None),
                Activity.kind.in_(("assessment", "practice")),
                Chapter.course_instance_id == instance_id,
                Chapter.deleted_at.is_(None),
            )
        )
        if user.role != "admin":
            bound_activities = bound_activities.where(
                Activity.owner_id.is_(None) | (Activity.owner_id == user.id),
                Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
            )
        extra_used_qids = sorted(
            _visible_inline_question_ids(db, instance_id, user)
            | dynamic_practice_question_ids(db, instance_id, user)
        )
        if usage_state == "used":
            clauses = [Question.id.in_(bound_activities)]
            if bank:
                clauses.append((Question.origin == "student") & (Question.status == "ready"))
            for chunk in batched(extra_used_qids, 500):
                clauses.append(Question.id.in_(chunk))
            query = query.where(or_(*clauses))
        else:
            query = query.where(Question.id.not_in(bound_activities))
            if bank:
                query = query.where((Question.origin != "student") | (Question.status != "ready"))
            for chunk in batched(extra_used_qids, 500):
                query = query.where(Question.id.not_in(chunk))
    if approval_only:
        query = query.with_only_columns(Question.id, Question.title, Question.kind, Question.status)
    if grouped:
        links = _bank_points(instance_id, user)
        if chapter_id is not None:
            links = links.where(Chapter.id == chapter_id)
        if knowledge_point_id is not None:
            links = links.where(KnowledgePoint.id == knowledge_point_id)
        primary = (
            links.with_only_columns(func.min(KnowledgePoint.id))
            .where(QuestionChapter.question_id == Question.id)
            .scalar_subquery()
        )
        query = query.order_by(primary.asc().nulls_last())
    meta, window = page_window(
        db,
        query.order_by(
            case((created_at_col.is_(None) | (created_at_col == ""), 1), else_=0),
            created_at_col.desc(),
            Question.id.asc(),
        ),
        page,
        size,
    )
    rows = [dict(row) for row in db.execute(window).mappings()]
    mark_unverified_comparisons(db, rows)
    if approval_only:
        return {**meta, "items": rows}
    items: list[dict] = []
    for row in rows:
        prompt_plain = _prompt_to_plain_text(str(row.get("prompt_raw") or ""))
        items.append(
            {
                **{k: v for k, v in row.items() if k != "prompt_raw"},
                "prompt_preview": _prompt_to_preview(prompt_plain),
                "prompt_plain": prompt_plain,
                "difficulty": (row.get("difficulty") or ""),
                "coding_type": (row.get("coding_type") or ""),
                "usage": ("assessment" if row.get("usage") == "assessment" else ""),
                "created_at": (row.get("created_at") or ""),
                "chapter_ids": [],
                **({"knowledge_point_ids": []} if grouped else {}),
                "knowledge_point_titles": [],
            }
        )
    by_id = {item["id"]: item for item in items}
    if bank:
        from app.creation import alias

        student_ids = [q["id"] for q in items if q["origin"] == "student"]
        if student_ids:
            published = bank_works(instance_id).subquery()
            for row in db.execute(select(published).where(published.c.question.in_(student_ids))):
                by_id[row.question]["student_work"] = dict(
                    classroom_id=row.room, classroom=row.name, author=alias(row.room, row.author), state=row.state,
                )
    if by_id:
        usage_by_id = question_usages(db, instance_id, user, by_id)
        for qid, item in by_id.items():
            item.update(usage_by_id[qid])
        chapters = (
            select(QuestionChapter.question_id, Chapter.id)
            .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
            .where(
                QuestionChapter.question_id.in_(by_id),
                Chapter.course_instance_id == instance_id,
                Chapter.deleted_at.is_(None),
            )
        )
        if user.role != "admin":
            chapters = chapters.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))
        for question_id, cid in db.execute(chapters.order_by(Chapter.id)):
            by_id[question_id]["chapter_ids"].append(cid)

        points = (
            select(
                QuestionKnowledgePoint.question_id,
                KnowledgePoint.id,
                KnowledgePoint.chapter_id,
                KnowledgePoint.title,
            )
            .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
            .where(
                QuestionKnowledgePoint.question_id.in_(by_id),
                KnowledgePoint.course_instance_id == instance_id,
                KnowledgePoint.deleted_at.is_(None),
            )
            .order_by(KnowledgePoint.id)
        )
        if user.role != "admin":
            points = points.where(KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == user.id))
        for question_id, kp_id, kp_cid, kp_title in db.execute(points):
            if user.role != "admin" and kp_cid not in by_id[question_id]["chapter_ids"]:
                continue
            if grouped:
                by_id[question_id]["knowledge_point_ids"].append(kp_id)
            cleaned_title = (kp_title or "").strip()
            if cleaned_title and cleaned_title not in by_id[question_id]["knowledge_point_titles"]:
                by_id[question_id]["knowledge_point_titles"].append(cleaned_title)
    return {**meta, "items": items}


def question_detail(db, user, course_id, question_id, *, bank=False):
    question = db.scalar(visible_questions(db, user, course_id, bank=bank).where(Question.id == question_id))
    if question is None:
        raise HTTPException(404, "题目不存在")
    return teacher_question_payload(db, question, user)


def activity_question_previews(db: Session, user: User, course_id: int, activity_id: str) -> list[dict[str, Any]]:
    """Only the ordered, visible questions in a fixed paper. Details stay lazy."""
    instance = teacher_instance_id(db, user, course_id)
    activity = db.scalar(
        select(Activity.id).join(Chapter, Chapter.id == Activity.chapter_id)
        .where(Activity.id == activity_id, *visible(Activity, instance, user), *visible(Chapter, instance, user))
    )
    if activity is None:
        raise HTTPException(404, "活动不存在")
    rows = db.execute(
        select(Question.id, Question.title, Question.kind, Question.prompt,
               Question.source["difficulty"].as_string().label("difficulty"))
        .select_from(ActivityQuestion).join(Question, Question.id == ActivityQuestion.question_id)
        .where(ActivityQuestion.activity_id == activity, *visible(Question, instance, user))
        .order_by(ActivityQuestion.order_index, Question.id)
    )
    by_id: dict[str, dict[str, Any]] = {
        row.id: {
            "id": row.id, "title": row.title, "kind": row.kind, "difficulty": row.difficulty,
            "prompt_preview": _prompt_to_preview(_prompt_to_plain_text(str(row.prompt or ""))),
            "knowledge_point_ids": [],
        } for row in rows
    }
    if by_id:
        points = (
            select(QuestionKnowledgePoint.question_id, KnowledgePoint.id)
            .join(KnowledgePoint, KnowledgePoint.id == QuestionKnowledgePoint.knowledge_point_id)
            .join(Chapter, Chapter.id == KnowledgePoint.chapter_id)
            .where(QuestionKnowledgePoint.question_id.in_(by_id),
                   *visible(KnowledgePoint, instance, user), *visible(Chapter, instance, user))
            .order_by(KnowledgePoint.id)
        )
        for qid, point_id in db.execute(points):
            by_id[qid]["knowledge_point_ids"].append(point_id)
    return list(by_id.values())


def chapter_candidates(db, user, course_id, chapter_id):
    from app.course_content.catalog import visible_points

    course = own_course(db, user, course_id)
    instance_id = course.id
    owner_id = course.teacher_id
    query = select(Question).join(QuestionChapter, QuestionChapter.question_id == Question.id).join(
        Chapter, Chapter.id == QuestionChapter.chapter_id).where(
        Question.course_instance_id == instance_id,
        Chapter.course_instance_id == instance_id,
        Chapter.id == chapter_id,
        Question.origin != "student",
        Question.owner_id.is_(None) | (Question.owner_id == owner_id),
    )
    if user.role != "admin":
        query = query.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))
    query = query.with_only_columns(
            Question.id, Question.title, Question.kind, Question.status, Question.owner_id,
            Question.prompt.label("prompt_raw"),
            Question.source["difficulty"].as_string().label("difficulty"),
            (func.json_array_length(Question.samples) > 0).label("has_samples"),
            Question.source["coding_type"].as_string().label("coding_type"),
            Question.source["usage"].as_string().label("usage"))
    points = visible_points(instance_id, user).where(KnowledgePoint.chapter_id == chapter_id).with_only_columns(KnowledgePoint.id)
    links = query.outerjoin(QuestionKnowledgePoint, (QuestionKnowledgePoint.question_id == Question.id)
                            & QuestionKnowledgePoint.knowledge_point_id.in_(points.correlate(None))).add_columns(QuestionKnowledgePoint.knowledge_point_id)
    by_id = {}
    for row in db.execute(links.order_by(Question.id, QuestionKnowledgePoint.knowledge_point_id)).mappings():
        if row.id not in by_id:
            candidate = dict(row)
            prompt_raw = candidate.pop("prompt_raw", "")
            candidate["prompt_preview"] = _prompt_to_preview(_prompt_to_plain_text(str(prompt_raw or "")))
            candidate["usage"] = "assessment" if candidate.get("usage") == "assessment" else ""
            del candidate["knowledge_point_id"]
            by_id[row.id] = dict(
                candidate,
                knowledge_point_ids=[],
            )
        if row.knowledge_point_id is not None:
            by_id[row.id]["knowledge_point_ids"].append(row.knowledge_point_id)
    usage_by_id = question_usages(db, instance_id, user, by_id)
    occupied = chapter_question_bindings(db, instance_id, chapter_id)
    return [
        {
            **row,
            **usage_by_id[qid],
            "conflicts_with_practice": qid in occupied["assessment"] or qid in occupied["inserted_page"],
            "conflicts_with_assessment": qid in occupied["practice"] or qid in occupied["inserted_page"],
        }
        for qid, row in by_id.items()
    ]


def updated_question_input(db, question, user, body):
    from pydantic import ValidationError
    fields = teacher_question_payload(db, question, user)
    fields = {key: value for key, value in fields.items() if key in QuestionInput.model_fields}
    patch = body.model_dump(exclude_unset=True)
    patch.pop("expected_status", None)
    if (question.kind == "code_compare" and not is_v2(question.structure) and "structure" in patch and "answer" not in patch
            and not same_json(patch["structure"], fields["structure"])):
        # A partial edit must never silently reuse outputs from the old programs.
        if patch.get("status", question.status) == "ready":
            raise HTTPException(422, "修改程序或输入范围后，请在浏览器重新验证示例反例")
        fields["answer"] = None
    fields.update(patch)
    try:
        return QuestionInput.model_validate(fields)
    except ValidationError as exc:
        raise HTTPException(422, "题目配置无效：" + "; ".join(error["msg"] for error in exc.errors())) from exc


def update_question(question_id: str, body: QuestionUpdate, db: Session, user: User, course_id: int | None = None):
    from app.curriculum import editable

    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    question = editable(db.scalar(select(Question).where(Question.id == question_id).with_for_update()), user, instance_id)
    if body.expected_status is not None and question.status != body.expected_status:
        raise HTTPException(409, "题目状态已变更，请刷新后重试")
    return save_question(db, user, question, updated_question_input(db, question, user, body))


def batch_update_question_usage(
    body: QuestionBatchUsageInput,
    db: Session,
    user: User,
    course_id: int,
):
    """Bulk-update static source.usage ('both' or 'assessment') while preserving all other metadata and invariants."""
    from app.curriculum import editable

    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    unique_ids = list(dict.fromkeys(qid.strip() for qid in body.question_ids if isinstance(qid, str) and qid.strip()))
    updated = 0
    skipped = 0
    errors: list[dict[str, str]] = []

    for qid in unique_ids:
        try:
            question = editable(
                db.scalar(select(Question).where(Question.id == qid).with_for_update()),
                user,
                instance_id,
            )
            current_source = dict(question.source or {})
            current_norm = normalize_question_usage(current_source.get("usage"))
            if body.usage == "both":
                if "usage" not in current_source and current_norm == "both":
                    skipped += 1
                    continue
                next_source = dict(current_source)
                next_source.pop("usage", None)
            else:
                if current_norm == "assessment":
                    skipped += 1
                    continue
                next_source = {**current_source, "usage": "assessment"}
            validated = updated_question_input(db, question, user, QuestionUpdate(source=next_source))
            with db.begin_nested():
                stage_question(db, user, question, validated)
            updated += 1
        except HTTPException as exc:
            errors.append({"id": qid, "detail": str(exc.detail)})
        except IntegrityError:
            errors.append({"id": qid, "detail": "题目内容同时更新，请刷新后重试"})

    if updated > 0:
        commit_content(db, instance_id)
    return {"updated": updated, "skipped": skipped, "errors": errors}


def delete_question(question_id: str, db: Session, user: User, course_id: int | None = None):
    from app.curriculum import editable

    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    editable(db.scalar(select(Question).where(Question.id == question_id).with_for_update()), user, instance_id)
    raise HTTPException(409, "请先预览删除影响并完成二次确认")


_ALLOWED_IMPORT_SOURCE_KEYS = frozenset(
    {"coding_type", "difficulty", "usage", "explanation", "tags", "provenance", "material_id", "page_no"}
)


def _normalize_imported_cases(raw_cases, *, expected_key: str, field_name: str):
    if raw_cases is None:
        return []
    if not isinstance(raw_cases, list):
        raise ValueError(f"{field_name} 必须为列表")
    out = []
    for raw_case in raw_cases:
        if not isinstance(raw_case, dict):
            out.append(raw_case)
            continue
        out.append({
            "input": raw_case.get("input", ""),
            expected_key: raw_case.get("expected_output", raw_case.get("output", "")),
        })
    return out


def _normalize_coding_import_item(
    raw: dict,
    *,
    chapter_by_id: dict[int, Chapter],
    chapter_by_order: dict[int, Chapter],
    kp_by_id_chapter: dict[int, int],
    kp_by_chapter_title: dict[tuple[int, str], int],
    valid_material_pages: dict[int, set[int]],
    default_chapter_id: int | None,
) -> dict:
    raw_kind = raw.get("kind", "python")
    if raw_kind != "python":
        raise ValueError("批量编程题导入仅支持 kind 为 python 的题目")

    raw_hints = raw.get("hints", [])
    if raw_hints is not None and not isinstance(raw_hints, list):
        raise ValueError("hints 必须为字符串列表")
    raw_starter = raw.get("starter_code", "")
    if raw_starter is not None and not isinstance(raw_starter, str):
        raise ValueError("starter_code 必须为字符串")
    if raw.get("source") is not None and not isinstance(raw.get("source"), dict):
        raise ValueError("source 必须为对象")

    chapter_ids: list[int] = []
    raw_cids = raw.get("chapter_ids")
    if isinstance(raw_cids, list):
        chapter_ids = list(dict.fromkeys(cid for cid in raw_cids if type(cid) is int and cid in chapter_by_id))
    if not chapter_ids and type(raw.get("chapter_order")) is int and raw["chapter_order"] in chapter_by_order:
        chapter_ids = [chapter_by_order[raw["chapter_order"]].id]
    if not chapter_ids and default_chapter_id is not None:
        chapter_ids = [default_chapter_id]

    point_ids: list[int] = []
    raw_kp_ids = raw.get("knowledge_point_ids")
    if isinstance(raw_kp_ids, list):
        point_ids = list(
            dict.fromkeys(
                pid
                for pid in raw_kp_ids
                if type(pid) is int and kp_by_id_chapter.get(pid) in chapter_ids
            )
        )
    if not point_ids and isinstance(raw.get("knowledge_points"), list) and chapter_ids:
        for title in raw["knowledge_points"]:
            if not isinstance(title, str) or not title.strip():
                continue
            for cid in chapter_ids:
                matched = kp_by_chapter_title.get((cid, title.strip()))
                if matched is not None and matched not in point_ids:
                    point_ids.append(matched)

    raw_source = raw.get("source") if isinstance(raw.get("source"), dict) else {}
    source = {k: v for k, v in raw_source.items() if k in _ALLOWED_IMPORT_SOURCE_KEYS and v is not None}
    for key in ("coding_type", "difficulty", "usage", "explanation", "tags", "provenance"):
        if key not in source and raw.get(key) not in (None, ""):
            source[key] = raw[key]
    source = normalize_question_source_usage(source)

    # Only retain material_id/page_no if valid inside this course; otherwise strip foreign IDs safely.
    mid = source.get("material_id")
    if type(mid) is not int or mid not in valid_material_pages:
        source.pop("material_id", None)
        source.pop("page_no", None)
    elif "page_no" in source:
        pno = source["page_no"]
        if type(pno) is not int or pno not in valid_material_pages[mid]:
            source.pop("page_no", None)

    answer = raw.get("answer")
    if answer is None and isinstance(raw.get("reference_solution"), str) and raw["reference_solution"].strip():
        answer = {"reference_solution": raw["reference_solution"]}

    provenance = str(source.get("provenance") or "")
    source_type = raw.get("source_type")
    if source_type not in {"ai_generated", "imported"}:
        source_type = "ai_generated" if provenance == "ai_synthesized" else "imported"

    return {
        "id": raw.get("id", ""),
        "title": raw.get("title", ""),
        "kind": "python",
        "prompt": raw.get("prompt", ""),
        "chapter_ids": chapter_ids,
        "knowledge_point_ids": point_ids,
        "source_type": source_type,
        "status": "draft",
        "options": [],
        "samples": _normalize_imported_cases(raw.get("samples", []), expected_key="output", field_name="samples"),
        "hints": raw_hints or [],
        "starter_code": raw_starter or "",
        "answer": answer,
        "hidden_cases": _normalize_imported_cases(
            raw.get("hidden_cases", []), expected_key="expected_output", field_name="hidden_cases"
        ),
        "source": source,
    }


def import_coding_questions(
    body: CodingBatchImportInput,
    db: Session,
    user: User,
    course_id: int,
):
    """Batch-import Python coding questions as reviewable drafts with full schema & scope validation."""
    from pydantic import ValidationError
    from app.curriculum import authoring_chapter
    from app.models import Material

    course = own_course(db, user, course_id, exclusive=True)
    instance_id = course.id
    if body.default_chapter_id is not None:
        authoring_chapter(db, user, body.default_chapter_id, instance_id)

    ch_query = select(Chapter).where(Chapter.course_instance_id == instance_id)
    kp_query = select(KnowledgePoint).where(KnowledgePoint.course_instance_id == instance_id)
    mat_query = select(Material).where(Material.course_instance_id == instance_id)
    if user.role != "admin":
        ch_query = ch_query.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))
        kp_query = kp_query.where(KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == user.id))
        mat_query = mat_query.where(Material.owner_id.is_(None) | (Material.owner_id == user.id))
    chapters = list(db.scalars(ch_query.order_by(Chapter.order_index, Chapter.id)))
    chapter_by_id = {ch.id: ch for ch in chapters}
    chapter_by_order = {ch.order_index: ch for ch in chapters}
    kp_by_id_chapter: dict[int, int] = {}
    kp_by_chapter_title: dict[tuple[int, str], int] = {}
    for kp in db.scalars(kp_query.order_by(KnowledgePoint.id)):
        if kp.chapter_id in chapter_by_id:
            kp_by_id_chapter[kp.id] = kp.chapter_id
            if kp.title.strip():
                kp_by_chapter_title.setdefault((kp.chapter_id, kp.title.strip()), kp.id)
    valid_material_pages: dict[int, set[int]] = {}
    for mat in db.scalars(mat_query):
        valid_material_pages[mat.id] = {
            int(page["page_no"])
            for page in (mat.content or {}).get("pages", [])
            if isinstance(page, dict) and type(page.get("page_no")) is int
        }

    created_ids: list[str] = []
    skipped_ids: list[str] = []
    errors: list[dict] = []
    batch_now = now()

    for index, raw in enumerate(body.items, start=1):
        label = str(raw.get("id") or f"第 {index} 题") if isinstance(raw, dict) else f"第 {index} 题"
        if not isinstance(raw, dict):
            errors.append({"index": index, "id": label, "detail": "题目条目必须为 JSON 对象"})
            continue
        try:
            normalized = _normalize_coding_import_item(
                raw,
                chapter_by_id=chapter_by_id,
                chapter_by_order=chapter_by_order,
                kp_by_id_chapter=kp_by_id_chapter,
                kp_by_chapter_title=kp_by_chapter_title,
                valid_material_pages=valid_material_pages,
                default_chapter_id=body.default_chapter_id,
            )
            normalized["source"] = {
                **normalized["source"],
                "created_at": (batch_now + timedelta(microseconds=index)).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            }
            validated = QuestionInput.model_validate(normalized)
        except ValidationError as exc:
            errors.append({
                "index": index,
                "id": label,
                "detail": "; ".join(err["msg"] for err in exc.errors()),
            })
            continue
        except ValueError as exc:
            errors.append({"index": index, "id": label, "detail": str(exc)})
            continue

        runtime_id = scoped_key(instance_id, "question", validated.id)
        existing = db.scalar(
            select(Question.id)
            .where(
                (Question.id == runtime_id)
                | ((Question.course_instance_id == instance_id) & (Question.stable_id == validated.id))
            )
            .execution_options(include_deleted=True)
            .limit(1)
        )
        if existing is not None:
            if body.skip_existing:
                skipped_ids.append(validated.id)
            else:
                errors.append({"index": index, "id": validated.id, "detail": "题目 ID 已存在（含历史已移除标识）"})
            continue

        try:
            with db.begin_nested():
                question = Question(
                    id=runtime_id,
                    stable_id=validated.id,
                    origin="imported",
                    course_instance_id=instance_id,
                    owner_id=course.teacher_id,
                )
                stage_question(db, user, question, validated)
            created_ids.append(runtime_id)
        except HTTPException as exc:
            errors.append({"index": index, "id": validated.id, "detail": str(exc.detail)})
        except IntegrityError:
            errors.append({"index": index, "id": validated.id, "detail": "题目标识冲突"})

    if created_ids:
        commit_content(db, instance_id)
    return {
        "created": len(created_ids),
        "skipped": len(skipped_ids),
        "created_ids": created_ids,
        "skipped_ids": skipped_ids,
        "errors": errors,
    }
