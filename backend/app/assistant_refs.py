"""Resolve ordered student citations against the same public evidence as the tutor."""

import json
import re

from fastapi import HTTPException

from .assistant_context import question_text
from .assistant_threads import index_of, call_for
from .models import Material, Submission
from .submission_grading import public_feedback


def catalog(db, user, ctx):
    from .material_blocks.service import Catalog

    pages, topics, questions, quotes = [], [], [], []
    materials = {}
    for page in ctx["pages"]:
        mid, n = page["material_id"], page["page_no"]
        materials.setdefault(mid, set()).add(n)
        pages.append(dict(type="page", material_id=mid, page_no=n, label=f"第 {n} 页", detail=page["title"]))
    for mid, allowed in materials.items():
        material = db.get(Material, mid)
        if not material or not material.course_instance_id:
            continue
        for item in Catalog(db, material, user).segments:
            numbers = sorted(allowed.intersection(item.pages))
            if numbers:
                topics.append(
                    dict(
                        type="topic",
                        material_id=mid,
                        topic_id=item.knowledge_point_id,
                        page_no=numbers[0],
                        pages=numbers,
                        label=item.title,
                        detail="第 " + "、".join(map(str, numbers)) + " 页",
                    )
                )
    current = ctx.get("current_question")
    inline = ctx.get("inline_exercise")
    view = ctx.get("round_view")
    by_id = {q["id"]: q for q in ctx["activity"]["questions"]}

    def add(q, label):
        questions.append(dict(type="question", question_id=q["id"], label=label, detail=q.get("title") or q["prompt"][:80]))

    if inline:
        current = inline["question"]
        add(current, f"随堂练习·第 {inline['number']} 题" if inline.get("number") else "本题")
    elif view:
        for n, group in enumerate(view["groups"], 1):
            add(by_id[group["main"]["question_id"]], f"第 {n} 题")
            if group["child"]:
                add(by_id[group["child"]["question_id"]], f"第 {n} 题·巩固题")
    else:
        for n, q in enumerate(by_id.values(), 1):
            add(q, f"第 {n} 题")
    here = ctx["state"].get("page_no")
    if current:
        for line in [current["prompt"], *current.get("options", [])]:
            if isinstance(line, str) and line.strip():
                quotes.append(dict(type="excerpt", question_id=current["id"], text=line[:1200], label="题目摘录", detail=line[:120]))
    elif script := ctx["scripts"].get(here):
        for part in re.finditer(r"[^。！？\n]+[。！？]?", script):
            value = part.group().strip()[:1200]
            if not value:
                continue
            start = part.start() + part.group().index(value)
            quotes.append(
                dict(
                    type="quote",
                    page_no=here,
                    label="讲稿摘录",
                    detail=value[:120],
                    quote=dict(page_no=here, text=value, start_offset=start, end_offset=start + len(value), source="transcript"),
                )
            )
    return dict(pages=pages, topics=topics, questions=questions, quotes=quotes[:40])


def resolve(db, user, session, ctx, parts, scope):
    if sum(not isinstance(p, str) for p in parts) > 12 or sum(len(p) for p in parts if isinstance(p, str)) > 2000:
        raise HTTPException(422, "每条消息最多 2000 字、12 个引用")
    choices = catalog(db, user, ctx)
    marked, public, refs = [], [], []
    error = HTTPException(422, "引用与当前资料或题目不符，请重新选择")
    for part in parts:
        if isinstance(part, str):
            public.append(part)
            marked.append(part)
            continue
        kind = part.type
        if kind in ("topic", "page"):
            item = next(
                (
                    x
                    for x in choices[kind + "s"]
                    if x["material_id"] == part.material_id and (x["page_no"] == part.page_no if kind == "page" else x["topic_id"] == part.topic_id)
                ),
                None,
            )
            if not item:
                raise error
            if kind == "page":
                page = next(x for x in ctx["pages"] if x["material_id"] == part.material_id and x["page_no"] == part.page_no)
                data = dict(类型="课件页", 资料=page["material_title"], 页码=part.page_no, 标题=page["title"])
            else:
                data = dict(类型="知识点", 名称=item["label"], 关联页=item["pages"])
        elif kind == "quote":
            q = part.quote
            if (
                not q
                or q.page_no not in {x["page_no"] for x in choices["pages"]}
                or not q.text.strip()
                or q.end_offset != q.start_offset + len(q.text)
                or (ctx["scripts"].get(q.page_no) or "")[q.start_offset : q.end_offset] != q.text
            ):
                raise error
            item = dict(type=kind, label="讲稿摘录", page_no=q.page_no, detail=q.text, quote=q.model_dump())
            data = dict(类型="讲稿摘录", 页码=q.page_no, 原文=q.text)
        elif kind == "reply":
            idx = index_of(session, part.answer_id) if part.answer_id else None
            if not idx or not part.text or part.text not in session.messages[idx]["content"]:
                raise error
            trace = call_for(db, session, part.answer_id).trace
            if trace["checkpoint"]["prefix"].get("evidence_scope") != scope:
                raise error
            item = dict(type=kind, label="助教回复", answer_id=part.answer_id, detail=part.text, text=part.text)
            data = dict(类型="助教回复", 原文=part.text, 出处=f"本对话第 {(idx + 1) // 2} 轮回答")
        else:
            item = next((x for x in choices["questions"] if x["question_id"] == part.question_id), None)
            if not item:
                raise error
            number = item["label"]
            data = dict(类型="本轮题目", 题号=int(number.split()[1]) if " " in number else number, 标题=item["detail"])
            if "巩固" in number:
                data["题位"] = "巩固题"
            exercise = ctx.get("inline_exercise")
            if kind in ("code", "error"):
                if part.question_id != ctx["state"]["question_id"] or (ctx["current_question"] or {}).get("kind") != "python":
                    raise error
                if kind == "code":
                    value = ctx["snapshot"].get("当前作答")
                    if not (ctx["state"].get("code") or "").strip() or not value:
                        raise error
                    item = dict(type=kind, question_id=part.question_id, label="我的代码", detail=value)
                    # The current code is already in the snapshot or available through read_current_attempt.
                    data = dict(类型="我的代码", 题号=data["题号"], 作答标识=ctx["snapshot"]["作答标识"])
                else:
                    submission = ctx.get("submission")
                    if not submission or part.submission_id != submission["id"] or submission["status"] not in (
                        "wrong_answer", "compile_error", "runtime_error", "time_limit", "memory_limit"
                    ):
                        raise error
                    label = "运行反馈" if submission["status"] == "wrong_answer" else "运行报错"
                    detail = str((submission.get("feedback") or {}).get("detail") or submission["status"])[:1200]
                    if submission.get("code_changed"):
                        detail += "（对应修改前的代码）"
                    item = dict(type=kind, question_id=part.question_id, label=label, detail=detail)
                    data = dict(类型=label, 题号=data["题号"], 状态=submission["status"], 公开反馈=detail)
            elif kind == "answer" and exercise:
                latest = exercise.get("latest_attempt")
                if not latest or latest.get("answer") is None or exercise["question"]["id"] != part.question_id:
                    raise error
                if not part.attempt_id or latest.get("id") != part.attempt_id:
                    raise HTTPException(422, "随堂作答已更新，请回到题目重新引用")
                answer = latest["answer"]
                value = ("正确" if answer else "错误") if isinstance(answer, bool) else str(answer)
                item = dict(type=kind, question_id=part.question_id, label="我的作答", detail=value)
                data = dict(类型="随堂作答", 题号=data["题号"], 选中内容=answer)
            elif kind == "answer":
                value = ctx["snapshot"].get("当前作答")
                if part.question_id != ctx["state"]["question_id"] or not value or value == "尚未填写":
                    raise error
                item = dict(type=kind, question_id=part.question_id, label="我的作答", detail=value)
                data = dict(类型="我的作答", 题号=data["题号"], 选中内容=value)
            elif kind == "excerpt":
                q = ctx["current_question"] or (ctx["inline_exercise"] or {}).get("question")
                if not q or q["id"] != part.question_id or not part.text or not part.text.strip():
                    raise error
                label = "题目摘录"
                if part.submission_id:
                    # Only the selected span of a visible explanation may accompany this turn.
                    receipt = ctx.get("submission")
                    if not receipt or receipt["id"] != part.submission_id:
                        raise error
                    row = db.get(Submission, part.submission_id)
                    if not row or row.user_id != user.id or row.question_id != q["id"] or row.classroom_id != session.classroom_id:
                        raise error
                    feedback = public_feedback(row.question_id, row.feedback) or {}
                    if part.text not in (feedback.get("explanation") or ""):
                        raise error
                    label = "解析摘录"
                elif part.text not in question_text(q) and part.text not in (q.get("title") or ""):
                    raise error
                item = dict(type=kind, question_id=q["id"], label=label, detail=part.text, text=part.text)
                data = dict(类型=label, 题号=data["题号"], 原文=part.text)
        refs.append({"序号": len(refs) + 1, **data})
        marked.append(f"〔{len(refs)}·{item['label']}〕")
        public.append(item)
    if not refs or len(json.dumps(refs, ensure_ascii=False)) > 12000:
        raise HTTPException(422, "请检查引用数量和长度")
    return "".join(marked), public, json.dumps(refs, ensure_ascii=False)
