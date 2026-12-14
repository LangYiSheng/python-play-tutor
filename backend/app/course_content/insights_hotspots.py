"""Scoped assistant hotspots and denoised difficult questions for course insights."""
from collections import Counter, defaultdict
from types import SimpleNamespace
from typing import TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integration_models import AssistantSession
from app.models import Activity, Chapter, Material, MaterialChapter, Question, QuestionChapter

from .analytics_scope import RoomScope, formal_students
from .mistake_metrics import PairMeasures
from .mistake_pairs import PairState, collect_appended, collect_contexts, merge_pair


class DifficultQuestionItem(TypedDict):
    question_id: str
    title: str
    kind: str
    chapter_title: str | None
    attempts: int
    learners: int
    failed_attempts: int
    accepted_learners: int
    appended_count: int
    first_wrong_learners: int
    unresolved_learners: int
    first_pass_rate: float | None


class AssistantHotspotItem(TypedDict):
    key: str
    kind: str
    title: str
    chapter_title: str | None
    learners: int
    sessions: int
    messages: int
    questions: int


class AssistantQuestionCounts(TypedDict):
    learning: int
    practice: int
    total: int


def compute_assistant_hotspots(
    db: Session,
    course_id: int,
    rooms: RoomScope,
    chapter_titles: dict[int, str],
) -> tuple[
    set[int],
    Counter[int],
    Counter[int],
    AssistantQuestionCounts,
    list[AssistantHotspotItem],
    dict[str, dict[str, int]],
]:
    assistant_learners: set[int] = set()
    room_assistant_msgs: Counter[int] = Counter()
    room_assistant_questions: Counter[int] = Counter()
    activity_totals = {key: {"sessions": 0, "messages": 0} for key in ("learning", "practice")}
    empty_questions: AssistantQuestionCounts = {"learning": 0, "practice": 0, "total": 0}
    if not rooms.ids:
        return assistant_learners, room_assistant_msgs, room_assistant_questions, empty_questions, [], activity_totals

    students = formal_students()
    activity_lookup = {
        aid: SimpleNamespace(id=aid, kind=akind, title=atitle, chapter_id=ach_id)
        for aid, akind, atitle, ach_id in db.execute(
            select(Activity.id, Activity.kind, Activity.title, Activity.chapter_id)
            .where(Activity.course_instance_id == course_id)
            .execution_options(include_deleted=True)
        )
    }
    material_lookup = {
        mid: SimpleNamespace(id=mid, title=mtitle)
        for mid, mtitle in db.execute(
            select(Material.id, Material.title)
            .where(Material.course_instance_id == course_id)
            .execution_options(include_deleted=True)
        )
    }
    mat_chapter_map: dict[int, str] = {}
    if chapter_titles:
        for mc_mid, mc_cid in db.execute(
            select(MaterialChapter.material_id, MaterialChapter.chapter_id)
            .join(Material, Material.id == MaterialChapter.material_id)
            .where(Material.course_instance_id == course_id)
        ):
            if mc_cid in chapter_titles:
                mat_chapter_map.setdefault(mc_mid, chapter_titles[mc_cid])

    hotspot_sessions: Counter[str] = Counter()
    hotspot_messages: Counter[str] = Counter()
    hotspot_questions: Counter[str] = Counter()
    hotspot_learners: dict[str, set[int]] = defaultdict(set)
    hotspot_meta: dict[str, tuple[str, str, str | None]] = {}
    learning_questions = 0
    practice_questions = 0

    sess_rows = db.execute(
        select(AssistantSession.classroom_id, AssistantSession.user_id, AssistantSession.activity_id,
               AssistantSession.material_id, AssistantSession.messages)
        .where(
            AssistantSession.classroom_id.in_(rooms.id_subquery()),
            AssistantSession.user_id.in_(students),
        )
        .execution_options(include_deleted=True, yield_per=100)
    )
    for sess in sess_rows:
        if not any(isinstance(m, dict) and m.get("role") == "user" for m in sess.messages):
            continue
        msg_count = sum(1 for m in sess.messages if isinstance(m, dict) and m.get("role") in {"user", "assistant"})
        q_count = sum(
            1
            for m in sess.messages
            if isinstance(m, dict)
            and m.get("role") == "user"
            and isinstance(m.get("content"), str)
            and m["content"].strip()
        )
        assistant_learners.add(sess.user_id)
        room_assistant_msgs[sess.classroom_id] += msg_count
        room_assistant_questions[sess.classroom_id] += q_count
        act = activity_lookup.get(sess.activity_id) if sess.activity_id else None
        bucket = activity_totals["practice" if act is not None and act.kind == "practice" else "learning"]
        bucket["sessions"] += 1
        bucket["messages"] += msg_count
        if act is not None and act.kind == "practice":
            practice_questions += q_count
        else:
            learning_questions += q_count
        if sess.material_id and sess.material_id in material_lookup:
            mat = material_lookup[sess.material_id]
            hkey = f"material:{mat.id}"
            hotspot_meta[hkey] = ("material", mat.title, mat_chapter_map.get(mat.id) or None)
        elif act is not None:
            kind = "practice" if act.kind == "practice" else "learning"
            hkey = f"activity:{act.id}"
            hotspot_meta[hkey] = (kind, act.title, chapter_titles.get(act.chapter_id))
        else:
            continue
        hotspot_sessions[hkey] += 1
        hotspot_messages[hkey] += msg_count
        hotspot_questions[hkey] += q_count
        hotspot_learners[hkey].add(sess.user_id)

    ranked_hotspots = sorted(
        hotspot_meta.keys(),
        key=lambda k: (hotspot_questions[k], hotspot_messages[k], hotspot_sessions[k], len(hotspot_learners[k]), k),
        reverse=True,
    )[:8]
    items: list[AssistantHotspotItem] = [
        {
            "key": k,
            "kind": hotspot_meta[k][0],
            "title": hotspot_meta[k][1],
            "chapter_title": hotspot_meta[k][2],
            "learners": len(hotspot_learners[k]),
            "sessions": hotspot_sessions[k],
            "messages": hotspot_messages[k],
            "questions": hotspot_questions[k],
        }
        for k in ranked_hotspots
    ]
    question_counts: AssistantQuestionCounts = {
        "learning": learning_questions,
        "practice": practice_questions,
        "total": learning_questions + practice_questions,
    }
    return assistant_learners, room_assistant_msgs, room_assistant_questions, question_counts, items, activity_totals


def compute_difficult_questions(
    db: Session,
    course_id: int,
    rooms: RoomScope,
    chapter_titles: dict[int, str],
) -> tuple[list[DifficultQuestionItem], dict[int, set[int]]]:
    inline_active_by_room: dict[int, set[int]] = defaultdict(set)
    if not rooms.ids:
        return [], inline_active_by_room

    contexts = collect_contexts(db, course_id, rooms, None, "all")
    appended_rows = collect_appended(db, course_id, rooms)

    pairs: dict[tuple[int, str, int | None], PairState] = {}
    per_question: dict[str, PairMeasures] = defaultdict(PairMeasures)
    for row in contexts:
        if row.source == "inline" and row.ctx:
            inline_active_by_room[int(row.ctx[0])].add(row.user_id)
        per_question[row.qid].add_raw(row.source, row.user_id, row.attempts, row.wrong)
        merge_pair(pairs, (row.user_id, row.qid, row.chapter), row)

    for _uid, qid, _cid in appended_rows:
        per_question[qid].appended += 1

    for (uid, qid, _chapter), state in pairs.items():
        per_question[qid].add_pair(uid, qid, state)

    candidates = [
        qid
        for qid, m in per_question.items()
        if m.overall.pairs and (m.wrong.total() or m.overall.unresolved_pairs or m.appended)
    ]
    if not candidates:
        return [], inline_active_by_room

    q_lookup: dict[str, SimpleNamespace] = {}
    for qid, qtitle, qkind in db.execute(
        select(Question.id, Question.title, Question.kind)
        .where(Question.course_instance_id == course_id)
        .execution_options(include_deleted=True)
    ):
        q_lookup[qid] = SimpleNamespace(id=qid, title=qtitle, kind=qkind)

    ranked_qids = sorted(
        (qid for qid in candidates if qid in q_lookup),
        key=lambda qid: (
            -len(per_question[qid].unresolved_students),
            -len(per_question[qid].first_wrong_students),
            -per_question[qid].wrong.total(),
            qid,
        ),
    )[:8]
    if not ranked_qids:
        return [], inline_active_by_room

    q_chapter_map: dict[str, str] = {}
    for qid, ch_id in db.execute(
        select(QuestionChapter.question_id, QuestionChapter.chapter_id)
        .join(Chapter, Chapter.id == QuestionChapter.chapter_id)
        .where(
            QuestionChapter.question_id.in_(ranked_qids),
            Chapter.course_instance_id == course_id,
        )
        .order_by(Chapter.order_index, Chapter.id)
        .execution_options(include_deleted=True)
    ):
        if ch_id in chapter_titles and qid not in q_chapter_map:
            q_chapter_map[qid] = chapter_titles[ch_id]

    result: list[DifficultQuestionItem] = []
    for qid in ranked_qids:
        q = q_lookup[qid]
        m = per_question[qid]
        rates = m.overall.to_rates()
        result.append(
            {
                "question_id": qid,
                "title": q.title,
                "kind": q.kind,
                "chapter_title": q_chapter_map.get(qid),
                "attempts": m.attempts.total(),
                "learners": len(m.students),
                "failed_attempts": m.wrong.total(),
                "accepted_learners": len(m.accepted_learners),
                "appended_count": m.appended,
                "first_wrong_learners": len(m.first_wrong_students),
                "unresolved_learners": len(m.unresolved_students),
                "first_pass_rate": rates["first_pass_rate"],
            }
        )
    return result, inline_active_by_room
