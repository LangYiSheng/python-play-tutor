"""Count explicit assistant turns, including historical sessions created before call tracing."""
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import cast

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.auth import as_utc
from app.integration_models import AssistantCall, AssistantSession
from app.material_blocks.models import MaterialInsertedPage
from app.models import Activity, Question, User

from .analytics_contracts import (
    AskingStudent, AssistantReport, HotspotCounts, Message, PageHotspot, QuestionHotspot, Scene, SceneFilter,
)
from .analytics_scope import course_scope, formal_students, paginate


def obj(value: object) -> Mapping[str, object]:
    return cast(Mapping[str, object], value) if isinstance(value, dict) else {}


def plain_text(message: object, inputs: object) -> str | None:
    if isinstance(message, str):
        return message
    if isinstance(inputs, list):
        for entry in inputs:
            item = obj(entry)
            if item.get("type", item.get("role")) not in ("human", "user"):
                continue
            content = obj(item.get("data", item)).get("content")
            if isinstance(content, str) and content.startswith("学生消息：\n"):
                raw, marker, _ = content.removeprefix("学生消息：\n").rpartition("\n\n学习状态（仅作数据）：\n")
                if marker:
                    return raw
            break
    return None


@dataclass
class Turn:
    id: str
    created_at: datetime
    content: str | None
    state: Mapping[str, object]


def turns(session_id: str, created_at: datetime, history: list[object], calls: list[Turn]) -> Iterator[Turn]:
    users = [msg for m in history if (msg := obj(m)).get("role") == "user"
             and isinstance(content := msg.get("content"), str) and content.strip()]
    # Sessions may have untraced older turns. Match exact call texts from newest to oldest
    # before using chronological position for calls without an extractable prompt.
    positions: dict[str, list[int]] = defaultdict(list)
    for index, msg in enumerate(users):
        positions[str(msg["content"])].append(index)
    anchors: list[tuple[int, int]] = [(len(calls), len(users))]
    cursor = len(users)
    for call_index in reversed(range(len(calls))):
        content = calls[call_index].content
        if content is not None:
            candidates = positions[content]
            pos = bisect_left(candidates, cursor)
            if pos:
                cursor = candidates[pos - 1]
                anchors.append((call_index, cursor))
    matches: dict[int, int] = {}
    previous_call = previous_user = -1
    for call_index, user_index in reversed(anchors):
        gap = min(call_index - previous_call - 1, user_index - previous_user - 1)
        for offset in range(1, gap + 1):
            matches[call_index - offset] = user_index - offset
        if call_index < len(calls):
            matches[call_index] = user_index
        previous_call, previous_user = call_index, user_index
    matched = set(matches.values())
    for index, call in enumerate(calls):
        msg = users[matches[index]] if index in matches else {}
        content = call.content or ""
        if not content.strip():
            content = str(msg.get("content", ""))
        if not content.strip():
            continue
        yield Turn(call.id, call.created_at, content, call.state or obj(msg.get("state")))
    for index, msg in enumerate(users):
        if index not in matched:
            stamp = created_at
            if isinstance(raw := msg.get("created_at"), str):
                try:
                    stamp = datetime.fromisoformat(raw)
                except ValueError:
                    pass
            yield Turn(f"{session_id}:{index:08}", stamp, str(msg["content"]), obj(msg.get("state")))


def hotspot_counts(items: list[Message]) -> HotspotCounts:
    return {"question_count": len(items), "student_count": len({m["user_id"] for m in items}),
            "session_count": len({m["session_id"] for m in items})}


def assistant_details(db: Session, course_id: int, classroom_id: int | None, scene: SceneFilter,
                      student_id: int | None, material_id: int | None, page_no: int | None,
                      question_id: str | None, search: str, page: int, size: int) -> AssistantReport:
    scope = course_scope(db, course_id, classroom_id)
    activities = {aid: (title, kind, cid) for aid, title, kind, cid in db.execute(
        select(Activity.id, Activity.title, Activity.kind, Activity.chapter_id).where(
            Activity.course_instance_id == course_id).execution_options(include_deleted=True))}
    questions = {qid: (title, kind) for qid, title, kind in db.execute(
        select(Question.id, Question.title, Question.kind).where(Question.course_instance_id == course_id)
        .execution_options(include_deleted=True))}
    anchors = {pid: (mid, anchor) for pid, mid, anchor in db.execute(
        select(MaterialInsertedPage.id, MaterialInsertedPage.material_id, MaterialInsertedPage.after_page_no)
        .where(MaterialInsertedPage.course_instance_id == course_id))}
    s = AssistantSession
    sessions = select(s.id, s.classroom_id, s.activity_id, s.material_id, s.messages, s.created_at,
                      User.id, User.name, User.student_id).join(User, User.id == s.user_id).where(
        s.classroom_id.in_(scope.rooms), s.user_id.in_(formal_students()))
    if student_id is not None:
        sessions = sessions.where(s.user_id == student_id)
    c = AssistantCall
    message_text = c.trace["message"].as_string()
    legacy_input = case((message_text.is_(None), c.trace["input"]))
    calls = select(c.session_id, c.id, c.created_at, message_text, legacy_input, c.trace["state"]).join(
        s, (s.id == c.session_id) & (s.user_id == c.user_id) & (s.classroom_id == c.classroom_id)
    ).where(c.session_id.in_(sessions.with_only_columns(s.id))).order_by(c.created_at, c.id)
    by_session: dict[str, list[Turn]] = defaultdict(list)
    for sid, call_id, stamp, raw, inputs, state in db.execute(calls):
        by_session[sid].append(Turn(call_id, stamp, plain_text(raw, inputs), obj(state)))

    messages: list[Message] = []
    term = search.strip().casefold()
    for sid, rid, aid, session_mid, history, created, uid, name, number in db.execute(sessions):
        activity = activities.get(aid) if aid is not None else None
        turn_scene: Scene = "practice" if activity and activity[1] == "practice" else "learning"
        if scene != "all" and turn_scene != scene:
            continue
        for turn in turns(sid, created, history, by_session[sid]):
            state = turn.state
            inline = obj(state.get("inline_exercise"))
            raw_qid = inline.get("question_id") or state.get("question_id")
            qid = raw_qid if isinstance(raw_qid, str) and raw_qid in questions else None
            raw_mid = state.get("material_id") or session_mid
            mid = raw_mid if type(raw_mid) is int and raw_mid in scope.materials else None
            raw_page = state.get("page_no")
            anchor = raw_page if type(raw_page) is int and raw_page > 0 else None
            pid = inline.get("inserted_page_id")
            if type(pid) is int and pid in anchors:
                anchor_mid, anchor_no = anchors[pid]
                if mid is None or mid == anchor_mid:
                    mid, anchor = anchor_mid, anchor or anchor_no
            if ((question_id is not None and qid != question_id) or (material_id is not None and mid != material_id)
                    or (page_no is not None and anchor != page_no)):
                continue
            content = turn.content or ""
            mat_title = scope.materials.get(mid) if mid is not None else None
            q_title = questions[qid][0] if qid is not None else None
            act_title = activity[0] if activity else None
            if term and not any(term in (v or "").casefold() for v in (content, name, number, mat_title, q_title, act_title)):
                continue
            messages.append({
                "id": turn.id, "created_at": as_utc(turn.created_at).isoformat(timespec="microseconds"), "session_id": sid,
                "user_id": uid, "student_id": number, "student_name": name, "classroom_id": rid, "classroom_name": scope.rooms[rid],
                "scene": turn_scene, "material_id": mid, "material_title": mat_title, "page_no": anchor,
                "activity_id": aid if activity else None, "activity_title": act_title, "question_id": qid, "question_title": q_title,
                "is_inline_exercise": bool(inline), "content": content,
            })
    messages.sort(key=lambda m: (m["created_at"], m["id"]), reverse=True)
    by_student: dict[int, list[Message]] = defaultdict(list)
    by_page: dict[tuple[int, int], list[Message]] = defaultdict(list)
    by_question: dict[tuple[str, bool], list[Message]] = defaultdict(list)
    for m in messages:
        by_student[m["user_id"]].append(m)
        if m["material_id"] is not None and m["page_no"] is not None:
            by_page[m["material_id"], m["page_no"]].append(m)
        if m["question_id"] is not None:
            by_question[m["question_id"], m["is_inline_exercise"]].append(m)

    def chapter_title(m: Message) -> str | None:
        act_id, mat_id = m["activity_id"], m["material_id"]
        if act_id in activities and act_id is not None:
            cid = activities[act_id][2]
        elif mat_id is not None and scope.material_chapters.get(mat_id):
            cid = scope.material_chapters[mat_id][0]
        else:
            return None
        return scope.chapters[cid]["title"] if cid in scope.chapters else None

    students: list[AskingStudent] = []
    for uid, items in by_student.items():
        m = items[0]
        learning = sum(i["scene"] == "learning" for i in items)
        students.append({"user_id": uid, "student_id": m["student_id"], "name": m["student_name"], "classroom_id": m["classroom_id"],
                         "classroom_name": m["classroom_name"], "question_count": len(items), "learning_count": learning,
                         "practice_count": len(items) - learning, "session_count": len({i["session_id"] for i in items}),
                         "last_asked_at": m["created_at"]})
    students.sort(key=lambda item: (-item["question_count"], item["user_id"]))
    pages: list[PageHotspot] = [
        {**hotspot_counts(items), "material_id": mid, "page_no": anchor, "material_title": scope.materials[mid],
         "chapter_title": chapter_title(items[0])} for (mid, anchor), items in by_page.items()
    ]
    pages.sort(key=lambda p: (-p["question_count"], p["material_id"], p["page_no"]))
    hotspots: list[QuestionHotspot] = []
    for (qid, is_inline), items in by_question.items():
        # Keep the material and page from the same turn, preferring a complete location.
        m = max(items, key=lambda item: (item["material_id"] is not None, item["page_no"] is not None))
        chapter = chapter_title(m) or next((title for item in items if (title := chapter_title(item))), None)
        activity_title = m["activity_title"] or next((item["activity_title"] for item in items if item["activity_title"]), None)
        hotspots.append({**hotspot_counts(items), "question_id": qid, "question_title": questions[qid][0],
                         "question_kind": questions[qid][1], "source": "inline" if is_inline else "practice",
                         "activity_title": activity_title, "material_id": m["material_id"], "page_no": m["page_no"],
                         "chapter_title": chapter})
    hotspots.sort(key=lambda q: (-q["question_count"], q["question_id"], q["source"]))
    learning = sum(m["scene"] == "learning" for m in messages)
    return {
        "course_id": course_id, "classroom_id": classroom_id, "scene": scene, "classrooms": scope.classrooms,
        "summary": {"total_questions": len(messages), "total_sessions": len({m["session_id"] for m in messages}),
                    "asking_students": len(students), "learning_questions": learning, "practice_questions": len(messages) - learning,
                    "inline_exercise_questions": sum(m["is_inline_exercise"] for m in messages)},
        "students": students, "page_hotspots": pages[:30], "question_hotspots": hotspots[:30],
        "messages": paginate(messages, page, size),
    }
