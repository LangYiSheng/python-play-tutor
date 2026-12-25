"""Conversation versions. Only assistant_sessions.messages is a public transcript."""

from __future__ import annotations

from copy import deepcopy
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import select

from .assistant_context import MessageInput, build_context, TEMPLATE_VERSION
from .assistant_runtime import complete_history, restore_messages, serialise
from .integration_models import AssistantCall


# The shared fields belong to the whole conversation, not a single path.
SHARED = ("versions", "pinned", "arena_target")
FROZEN = (
    "state",
    "snapshot",
    "progress",
    "submission",
    "local_run",
    "round_view",
    "partner_answer",
    "inline_exercise",
    "question_no",
    "video_time",
    "student_code",
)


def shared(runtime):
    return {k: runtime[k] for k in SHARED if k in runtime}


def private(runtime):
    return {k: v for k, v in runtime.items() if k not in SHARED}


def evidence(context):
    # The model can read any of these pages or public questions through a tool.
    # Refuse a replay if those tools would now read another revision.
    inline = context.get("inline_exercise") or {}
    data = [context.get("kind"), context.get("pages"), context.get("activity"), context.get("current_question"), inline.get("question")]
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def checkpoint(context, body, runtime, history):
    window = runtime.get("window", [])
    result = {
        "source": evidence(context),
        "message": body.message,
        "window": window,
        "state": body.turn_state().model_dump(),
        "frozen": {k: context[k] for k in FROZEN if k in context},
        "prefix": {k: runtime[k] for k in ("system_prompt", "template_version", "evidence_scope", "compression") if k in runtime},
    }
    # First new turn after a legacy / interrupted transcript is a checkpoint.
    if history and not window:
        result["leading"] = serialise(history)
    return result


def call_for(db, session, key):
    row = db.scalar(select(AssistantCall).filter_by(id=key, session_id=session.id, user_id=session.user_id))
    if not row:
        raise HTTPException(409, "该回复已不可用，请刷新对话")
    return row


def index_of(session, key):
    for i, msg in enumerate(session.messages):
        if i and msg.get("role") == "assistant" and msg.get("answer_id") == key:
            return i
    raise HTTPException(409, "对话版本已改变，请重新加载")


def restore_window(db, session, point):
    # Read only the path up to the target question. Each call owns one delta.
    # Compaction starts a new window, so a later summary is never an ancestor.
    ids = point["window"]
    if not ids:
        return restore_messages(point.get("leading", []))
    rows = dict(
        db.execute(
            select(AssistantCall.id, AssistantCall.trace["segment"]).where(
                AssistantCall.session_id == session.id, AssistantCall.user_id == session.user_id, AssistantCall.id.in_(ids)
            )
        ).all()
    )
    messages = []
    for key in ids:
        segment = rows.get(key)
        if not isinstance(segment, list):
            raise HTTPException(409, "无法完整恢复提问时的上下文，请重新提问")
        messages.extend(segment)
    return complete_history(restore_messages(messages))


def prepare_retry(db, session, user, activity, key, config):
    index = index_of(session, key)
    row = call_for(db, session, key)
    trace = row.trace
    point = trace.get("checkpoint")
    if not point or not trace.get("input") or point["prefix"].get("template_version") != TEMPLATE_VERSION:
        raise HTTPException(409, "旧回复缺少原始上下文，请重新提问")
    body = MessageInput(message=trace["message"], state=point["state"])
    ctx = build_context(db, user, session, activity, body)
    if evidence(ctx) != point["source"]:
        raise HTTPException(409, "原题或课件已更新，请根据当前内容重新提问")
    ctx.update(point["frozen"])
    history = restore_window(db, session, point)
    (current,) = restore_messages(trace["input"])
    if point.get("parts"):
        from .assistant_refs import resolve

        original = MessageInput(message=trace["message"], parts=point["parts"])
        _, _, refs = resolve(db, user, session, ctx, original.parts, point["prefix"].get("evidence_scope"))
        if not current.content.endswith("\n" + refs):
            raise HTTPException(409, "引用内容已经改变，请重新选择")
    ctx.update(system_prompt=point["prefix"]["system_prompt"], model_config=config)
    return ctx, history, current, point, index


def save_suffix(db, session, index):
    row = call_for(db, session, session.messages[index]["answer_id"])
    row.trace = {
        **row.trace,
        "continuation": {
            "messages": session.messages[index:],
            "runtime": private(session.runtime),
            "following": (len(session.messages) - index - 1) // 2,
        },
    }


def select_version(db, session, current, selected):
    index = index_of(session, current)
    root = session.messages[index]["root_id"]
    if selected == current:
        return
    if selected not in session.runtime.get("versions", {}).get(root, []):
        raise HTTPException(409, "请选择同一问题的回答")
    row = call_for(db, session, selected)
    path = row.trace.get("continuation")
    if not path or path["messages"][0].get("answer_id") != selected:
        raise HTTPException(409, "会话已更新，请重新加载")
    save_suffix(db, session, index)
    row.trace = {k: v for k, v in row.trace.items() if k != "continuation"}
    session.messages = session.messages[:index] + path["messages"]
    session.runtime = {**path["runtime"], **shared(session.runtime)}
    session.revision += 1


def finish(db, session, call, status, text, references, steps, clean, compression):
    """The active branch changes only in the transaction committing a successful retry."""
    trace = call.trace
    point = trace["checkpoint"]
    retry = trace.get("retry_of")
    if retry and status != "complete":
        return
    if retry:
        index = index_of(session, retry)
        root = session.messages[index]["root_id"]
        save_suffix(db, session, index)
        versions = deepcopy(session.runtime.get("versions", {}))
        versions[root] = [*versions.get(root, [root]), call.id]
        prefix = session.messages[:index]
        runtime = {**shared(session.runtime), **point["prefix"], "versions": versions, "snapshot": point["frozen"]["snapshot"]}
    else:
        root = call.id
        prefix = session.messages
        runtime = dict(session.runtime)
    reply = {
        "role": "assistant",
        "content": text,
        "status": status,
        "references": references,
        "answer_id": call.id,
        "root_id": root,
        "steps": steps,
        "created_at": call.created_at.isoformat(),
    }
    session.messages = [*prefix, reply]
    window = point["window"]
    if compression or not window:
        segment = serialise(clean)
        window = []
    else:
        # A normal turn can only append messages. Fall back to a full checkpoint
        # if middleware replaced a prefix or stopped before emitting a message id.
        current = next((i for i in range(len(clean) - 1, -1, -1) if clean[i].type == "human"), None)
        if current is None or clean[current].content != trace["input"][0]["data"]["content"]:
            segment = serialise(clean)
            window = []
        else:
            segment = serialise(clean[current:])
    call.trace = {**trace, "segment": segment}
    session.runtime = {
        **runtime,
        "messages": serialise(clean),
        "compression": compression or runtime.get("compression"),
        "window": [*window, call.id],
    }


def transcript(db, session, start=None, limit=None):
    total = len(session.messages)
    if limit is None:
        start, limit = 0, total
    elif start is None:
        start = max(0, total - limit)
    start = min(start, total)
    messages = session.messages[start : start + limit]
    choices = session.runtime.get("versions", {})
    keys = {item for msg in messages for item in choices.get(msg.get("root_id"), []) if item != msg.get("answer_id")}
    counts = {}
    if keys:
        for key, following in db.execute(
            select(AssistantCall.id, AssistantCall.trace["continuation"]["following"].as_integer()).where(
                AssistantCall.session_id == session.id, AssistantCall.id.in_(keys)
            )
        ):
            counts[key] = following or 0
    visible = []
    for i, msg in enumerate(messages):
        row = dict(msg)
        if msg.get("root_id") in choices:
            row["versions"] = [{"id": key, "following": counts.get(key, (total - start - i - 1) // 2)} for key in choices[msg["root_id"]]]
        visible.append(row)
    return {"messages": visible, "start": start, "total": total, "title": title(session.messages)}


def title(messages):
    first = next((m["content"] for m in messages if m.get("role") == "user"), "")
    return " ".join(first.split())[:40] or "新对话"


TOOL_NAMES = {
    "list_material_pages": "查看课件目录",
    "search_material_pages": "搜索课件",
    "read_material_page": "查阅课件",
    "get_reading_progress": "查看阅读进度",
    "list_activity_questions": "查看本轮题目",
    "read_activity_question": "查看题目",
    "read_current_attempt": "查看当前作答",
    "get_current_question_feedback": "查看本题反馈",
    "search_practice_materials": "检索相关资料",
    "read_practice_material": "查阅相关课件",
}


def tool_steps(messages, seen):
    for message in messages[-1:]:
        note_sent = False
        for call in getattr(message, "tool_calls", []):
            if call["id"] in seen or call["name"] not in TOOL_NAMES:
                continue
            seen.add(call["id"])
            # Only use public text blocks from a tool-requesting assistant message.
            # Never copy arguments, outputs, metadata or reasoning blocks into the UI.
            if not note_sent:
                content = message.content
                visible = (
                    content
                    if isinstance(content, str)
                    else "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
                )
                if visible.strip():
                    yield {"phase": "message", "text": visible.strip()}
                note_sent = True
            label = TOOL_NAMES[call["name"]]
            for key, unit in (("page_no", "页"), ("question_no", "题")):
                number = call.get("args", {}).get(key)
                if isinstance(number, int) and 0 < number < 100000:
                    label += f" · 第 {number} {unit}"
            yield {"phase": "tool", "name": call["name"], "text": label}
