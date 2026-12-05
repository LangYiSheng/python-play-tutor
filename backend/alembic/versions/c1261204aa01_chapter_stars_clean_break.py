"""Convert chapter learning evidence into rounds, stars and monotone chapter progress."""

from collections import defaultdict
from datetime import datetime, timezone
from fractions import Fraction
import logging
from uuid import uuid4

from alembic import op
import sqlalchemy as sa

revision = "c1261204aa01"
down_revision = "fc261203aa01"
branch_labels = None
depends_on = None


def create_tables():
    op.create_table(
        "chapter_progress_states",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("classroom_id", sa.Integer(), nullable=False),
        sa.Column("chapter_id", sa.Integer(), nullable=False),
        sa.Column("boss_unlocked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("chapter_cleared_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["chapter_id"], ["chapters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["classroom_id"], ["classrooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "classroom_id", "chapter_id"),
    )
    op.create_table(
        "task_star_bests",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("classroom_id", sa.Integer(), nullable=False),
        sa.Column("chapter_id", sa.Integer(), nullable=False),
        sa.Column("task_key", sa.String(length=128), nullable=False),
        sa.Column("task_kind", sa.String(length=24), nullable=False),
        sa.Column("best_stars", sa.Integer(), nullable=False),
        sa.Column("best_accuracy", sa.Integer(), nullable=True),
        sa.Column("best_evidence_id", sa.String(length=64), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("best_stars BETWEEN 1 AND 3", name="ck_task_star_best"),
        sa.ForeignKeyConstraint(["chapter_id"], ["chapters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["classroom_id"], ["classrooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "classroom_id", "chapter_id", "task_key"),
    )
    op.create_table(
        "practice_rounds",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("classroom_id", sa.Integer(), nullable=False),
        sa.Column("activity_id", sa.String(length=100), nullable=True),
        sa.Column("chapter_id", sa.Integer(), nullable=True),
        sa.Column("mode", sa.String(length=24), nullable=False),
        sa.Column("round_no", sa.Integer(), server_default="1", nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("grants_stars", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("base_round_id", sa.String(length=36), nullable=True),
        sa.Column("filters", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("correct_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("total_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("stars_earned", sa.Integer(), server_default="0", nullable=False),
        sa.Column("revision", sa.Integer(), server_default="0", nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("mode IN ('standard','weak_recovery','arena')", name="ck_practice_round_mode"),
        sa.CheckConstraint("status IN ('in_progress','completed','abandoned')", name="ck_practice_round_status"),
        sa.ForeignKeyConstraint(["activity_id"], ["activities.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["base_round_id"], ["practice_rounds.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["chapter_id"], ["chapters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["classroom_id"], ["classrooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_practice_rounds_activity_id"), "practice_rounds", ["activity_id"], unique=False)
    op.create_index(op.f("ix_practice_rounds_classroom_id"), "practice_rounds", ["classroom_id"], unique=False)
    op.create_index(op.f("ix_practice_rounds_user_id"), "practice_rounds", ["user_id"], unique=False)
    op.create_index(
        "uq_practice_rounds_active_activity",
        "practice_rounds",
        ["user_id", "classroom_id", "activity_id"],
        unique=True,
        sqlite_where=sa.text("activity_id IS NOT NULL AND status = 'in_progress'"),
        postgresql_where=sa.text("activity_id IS NOT NULL AND status = 'in_progress'"),
    )
    op.create_index(
        "uq_practice_rounds_active_arena",
        "practice_rounds",
        ["user_id", "classroom_id"],
        unique=True,
        sqlite_where=sa.text("mode = 'arena' AND status = 'in_progress'"),
        postgresql_where=sa.text("mode = 'arena' AND status = 'in_progress'"),
    )
    op.create_table(
        "practice_round_items",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("round_id", sa.String(length=36), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("slot_index", sa.Integer(), nullable=False),
        sa.Column("depth", sa.Integer(), server_default="0", nullable=False),
        sa.Column("parent_item_id", sa.Integer(), nullable=True),
        sa.Column("question_id", sa.String(length=100), nullable=False),
        sa.Column("knowledge_point_id", sa.Integer(), nullable=True),
        sa.Column("source_material_id", sa.Integer(), nullable=True),
        sa.Column("source_page_no", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=16), server_default="unanswered", nullable=False),
        sa.Column("submission_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('unanswered','accepted','wrong')", name="ck_practice_item_status"),
        sa.CheckConstraint("depth IN (0,1)", name="ck_practice_item_depth"),
        sa.ForeignKeyConstraint(["knowledge_point_id"], ["knowledge_points.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["parent_item_id"], ["practice_round_items.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["questions.id"],
        ),
        sa.ForeignKeyConstraint(["round_id"], ["practice_rounds.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["submission_id"], ["submissions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("round_id", "position", name="uq_practice_round_position"),
    )
    op.create_index(op.f("ix_practice_round_items_question_id"), "practice_round_items", ["question_id"], unique=False)
    op.create_index(op.f("ix_practice_round_items_round_id"), "practice_round_items", ["round_id"], unique=False)
    op.create_table(
        "question_exposures",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("course_instance_id", sa.Integer(), nullable=False),
        sa.Column("question_id", sa.String(length=100), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["course_instance_id"], ["course_instances.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["question_id"], ["questions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "course_instance_id", "question_id"),
    )


def stars(ratio):
    return 3 if ratio == 1 else 2 if 3 * ratio >= 2 else int(3 * ratio >= 1)


def read_ratio(material, rule, evidence):
    seconds = rule.get("minimum_seconds", 0)
    scope = rule.get("scope", None if seconds else "all")
    pages = {p["id"] for p in material["content"].get("pages", []) if scope != "range" or rule["start_page"] <= p["page_no"] <= rule["end_page"]}
    target = rule.get("count", len(pages))
    ratios = []
    if scope and target:
        ratios.append(Fraction(len(pages.intersection(evidence.get("pages", []))), target))
    if seconds:
        ratios.append(Fraction(str(evidence.get("seconds", 0))) / seconds)
    return min([Fraction(1), *ratios]) if ratios else Fraction(0)


def convert(db):
    stamp = datetime.now(timezone.utc)
    create_tables()
    for name, column in (
        ("chapters", sa.Column("content", sa.JSON(), nullable=False, server_default="{}")),
        ("questions", sa.Column("content_revision", sa.Integer(), nullable=False, server_default="1")),
        ("assessment_attempts", sa.Column("question_revisions", sa.JSON(), nullable=False, server_default="{}")),
        ("material_chapters", sa.Column("task_role", sa.String(16), nullable=False, server_default="required")),
        ("material_exercise_attempts", sa.Column("chapter_id", sa.Integer())),
    ):
        op.add_column(name, column)
    with op.batch_alter_table("submissions") as batch:
        batch.alter_column("activity_id", existing_type=sa.String(100), nullable=True)
        batch.add_column(sa.Column("round_id", sa.String(36)))
        batch.add_column(sa.Column("round_item_id", sa.Integer()))
        batch.add_column(sa.Column("practice_mode", sa.String(16)))
        batch.add_column(sa.Column("practice_receipt", sa.JSON()))
        batch.create_index("ix_submissions_round_id", ["round_id"])
    meta = sa.MetaData()
    meta.reflect(db)
    tables = meta.tables

    def rows(name):
        return db.execute(sa.select(tables[name])).mappings()

    def update(name, key, values):
        table = tables[name]
        db.execute(table.update().where(*(table.c[k] == v for k, v in key.items())).values(**values))

    def insert(name, **values):
        return db.execute(tables[name].insert().values(**values))

    original_sub_count = db.scalar(sa.select(sa.func.count()).select_from(tables["submissions"]))
    acts = {a["id"]: a for a in rows("activities")}
    chapters = {c["id"]: c for c in rows("chapters")}
    rooms = {r["id"]: r for r in rows("classrooms")}
    courses = {c["id"]: c for c in rows("course_instances")}
    questions = {q["id"]: q for q in rows("questions")}
    materials = {m["id"]: m for m in rows("materials")}
    bindings = defaultdict(list)
    for link in sorted(rows("activity_questions"), key=lambda link: link["order_index"]):
        bindings[link["activity_id"]].append(link["question_id"])
    links = list(rows("material_chapters"))
    participation = {(r["user_id"], r["classroom_id"], r["chapter_id"], r["material_id"]): r["evidence"] for r in rows("material_participation")}
    participants = defaultdict(list)
    for (uid, cid, chid, mid), evidence in participation.items():
        participants[uid, cid, mid].append((evidence.get("received_at") or "", -chapters[chid]["order_index"], chid))
    chapter_links = defaultdict(list)
    for link in links:
        mid, chid = link["material_id"], link["chapter_id"]
        chapter_links[mid].append(chid)
        reading = materials[mid]["kind"] in ("pdf", "presentation")
        update(
            "material_chapters",
            {"material_id": mid, "chapter_id": chid},
            {"task_role": ("required" if link["required"] else "optional") if reading else "reference", "rule": link["rule"] if reading else {}},
        )
    inline = {}
    for attempt in sorted(rows("material_exercise_attempts"), key=lambda r: (r["created_at"], r["id"])):
        uid, cid, mid = (attempt[k] for k in ("user_id", "classroom_id", "material_id"))
        active = participants[uid, cid, mid]
        candidates = [c for c in chapter_links[mid] if chapters[c]["course_instance_id"] == rooms[cid]["course_id"]]
        if active:
            chid = max(active)[2]
        elif candidates:
            chid = min(candidates, key=lambda c: (chapters[c]["order_index"], c))
        else:
            logging.getLogger(__name__).warning("Removing unassociated inline attempt %s", attempt["id"])
            db.execute(tables["material_exercise_attempts"].delete().where(tables["material_exercise_attempts"].c.id == attempt["id"]))
            continue
        update("material_exercise_attempts", {"id": attempt["id"]}, {"chapter_id": chid})
        inline[uid, cid, chid, mid, attempt["inserted_page_id"], attempt["question_id"]] = attempt["is_correct"]

    old_pass = set()
    submitted = set()
    old_boss_done = set()
    sessions = {(r["user_id"], r["classroom_id"], r["activity_id"]): r for r in rows("practice_sessions")}
    subs = defaultdict(list)
    for sub in sorted(rows("submissions"), key=lambda r: (r["created_at"], r["id"])):
        if sub["mode"] == "submit":
            subs[sub["user_id"], sub["classroom_id"], sub["activity_id"]].append(sub)
    attempts = {(r["user_id"], r["classroom_id"], r["activity_id"]): r for r in rows("assessment_attempts")}
    by_sid = {s["id"]: s for values in subs.values() for s in values}
    accepted = {"accepted", "AC", "ac"}
    terminal = {"accepted", "wrong_answer", "compile_error", "runtime_error", "time_limit", "memory_limit", "AC", "ac"}
    for key in set(subs) | set(sessions) | set(attempts):
        uid, cid, aid = key
        act = acts[aid]
        qids = bindings[aid]
        history = subs[key]
        passed = {s["question_id"] for s in history if s["status"] in accepted}
        old_items = sessions.get(key, {}).get("items", [])
        if act["kind"] == "assessment":
            attempt = attempts.get(key)
            latest = {s["question_id"]: s for s in history if s["question_id"] in qids and s["feedback"].get("source") != "browser_practice"}
            if attempt and attempt["state"] in ("submitted", "legacy"):
                ids = attempt["submission_ids"]
                update("assessment_attempts", {"id": attempt["id"]}, {"state": "submitted", "question_revisions": {q: 1 for q in ids}})
                locked_qids = attempt["question_ids"]
            elif latest:
                ids = {q: s["id"] for q, s in latest.items()}
                locked_qids = list(qids)
                complete = set(ids) == set(locked_qids)
                answers = {q: a for q, a in (attempt["answers"] if attempt else {}).items() if q in locked_qids}
                answers.update({q: {"answer": s["answer"], "code": s["code"]} for q, s in latest.items()})
                values = dict(
                    state="submitted" if complete else "reopened",
                    question_ids=locked_qids,
                    submission_ids=ids,
                    question_revisions={q: 1 for q in ids},
                    answers=answers,
                    updated_at=stamp,
                    submitted_at=max(s["created_at"] for s in latest.values()) if complete else None,
                )
                if attempt:
                    update("assessment_attempts", {"id": attempt["id"]}, values)
                else:
                    insert(
                        "assessment_attempts", id=str(uuid4()), user_id=uid, classroom_id=cid, activity_id=aid, revision=1, created_at=stamp, **values
                    )
                if not complete:
                    continue
            else:
                continue
            submitted.add(key)
            if locked_qids and all(by_sid.get(ids.get(q), {}).get("status") in terminal for q in locked_qids):
                old_boss_done.add(key)
        elif act["content"].get("practice_rules"):
            if old_items and all(i.get("status") == "accepted" for i in old_items):
                old_pass.add(key)
        elif qids and set(qids) <= passed:
            old_pass.add(key)

    removed = {
        a["id"]
        for a in acts.values()
        if a["kind"] == "practice" and a["content"].get("practice_kind") == "programming" and "practice_rules" in a["content"]
    }
    removed_sub_count = db.scalar(
        sa.select(sa.func.count()).select_from(tables["submissions"]).where(tables["submissions"].c.activity_id.in_(removed))
    )
    for aid in removed:
        sub_ids = sa.select(tables["submissions"].c.id).where(tables["submissions"].c.activity_id == aid)
        session_ids = sa.select(tables["assistant_sessions"].c.id).where(tables["assistant_sessions"].c.activity_id == aid)
        for name, column, values in (
            ("assistant_calls", "session_id", session_ids),
            ("submission_payloads", "submission_id", sub_ids),
            ("submission_diagnostics", "submission_id", sub_ids),
        ):
            db.execute(tables[name].delete().where(tables[name].c[column].in_(values)))
        for name in (
            "assistant_sessions",
            "practice_sessions",
            "submissions",
            "learning_records",
            "activity_progress",
            "activity_materials",
            "activity_questions",
            "assessment_attempts",
        ):
            db.execute(tables[name].delete().where(tables[name].c.activity_id == aid))
        db.execute(tables["activities"].delete().where(tables["activities"].c.id == aid))
    for aid, act in acts.items():
        if aid in removed:
            continue
        content = dict(act["content"])
        if act["kind"] == "assessment":
            content["required"] = True
        if rules := content.get("practice_rules"):
            rules = {k: v for k, v in rules.items() if k != "retry_interval"}
            for goal in rules["goals"]:
                goal.get("by_kind", {}).pop("python", None)
            content["practice_rules"] = rules
        update("activities", {"id": aid}, {"content": content})

    seen = set()

    def best(uid, cid, chid, key, kind, value, evidence=None, accuracy=None):
        if value:
            insert(
                "task_star_bests",
                user_id=uid,
                classroom_id=cid,
                chapter_id=chid,
                task_key=key,
                task_kind=kind,
                best_stars=value,
                best_evidence_id=evidence,
                best_accuracy=accuracy,
                updated_at=stamp,
            )

    for key in set(subs) | set(sessions):
        uid, cid, aid = key
        act = acts[aid]
        if aid in removed or act["kind"] != "practice":
            continue
        history = subs[key]
        qids = bindings[aid]
        if act["content"].get("practice_kind") == "programming":
            ratios = dict.fromkeys(qids, Fraction(0))
            for s in history:
                qid, fb = s["question_id"], s["feedback"]
                p, t = fb.get("passed_count"), fb.get("total_count")
                if qid in ratios and fb.get("source") == "browser_practice" and type(t) is int and type(p) is int and t > 0 and 0 <= p <= t:
                    ratios[qid] = max(ratios[qid], Fraction(p, t))
            value = stars(sum(ratios.values(), Fraction(0)) / len(ratios)) if ratios else 0
            best(uid, cid, act["chapter_id"], aid, "programming", 0 if value == 1 and len(qids) > 1 and 1 not in ratios.values() else value)
            continue
        assigned = list(sessions.get(key, {}).get("items") or [{"question_id": q} for q in qids])
        known = {i["question_id"] for i in assigned}
        for s in history:
            if s["question_id"] not in known:
                assigned.append({"question_id": s["question_id"]})
                known.add(s["question_id"])
        if not assigned:
            continue
        rid = str(uuid4())
        first = history[0]["created_at"] if history else stamp
        insert(
            "practice_rounds",
            id=rid,
            user_id=uid,
            classroom_id=cid,
            activity_id=aid,
            chapter_id=act["chapter_id"],
            mode="standard",
            status="in_progress",
            started_at=first,
        )
        correct = answered = 0
        for pos, item in enumerate(assigned):
            qid = item["question_id"]
            matching = [s for s in history if s["question_id"] == qid]
            last = next((s for s in reversed(matching) if s["status"] in accepted), matching[-1] if matching else None)
            status = ("accepted" if last["status"] in accepted else "wrong") if last else item.get("status", "unanswered")
            status = status if status in ("accepted", "wrong") else "unanswered"
            correct += status == "accepted"
            answered += status != "unanswered"
            src = questions[qid]["source"]
            iid = insert(
                "practice_round_items",
                round_id=rid,
                position=pos,
                slot_index=pos,
                depth=int(bool(item.get("appended"))),
                question_id=qid,
                knowledge_point_id=item.get("knowledge_point_id"),
                source_material_id=src.get("material_id"),
                source_page_no=src.get("page_no"),
                status=status,
                submission_id=last["id"] if last else None,
                created_at=first,
            ).inserted_primary_key[0]
            for s in matching:
                update("submissions", {"id": s["id"]}, {"round_id": rid, "round_item_id": iid, "practice_mode": "standard"})
            exposure = uid, rooms[cid]["course_id"], qid
            if exposure not in seen:
                insert("question_exposures", user_id=uid, course_instance_id=exposure[1], question_id=qid, first_seen_at=first)
                seen.add(exposure)
        settled = answered == len(assigned)
        value = stars(Fraction(correct, len(assigned))) if settled else 0
        update(
            "practice_rounds",
            {"id": rid},
            dict(
                correct_count=correct,
                total_count=len(assigned),
                stars_earned=value,
                status="completed" if settled else "in_progress",
                completed_at=stamp if settled else None,
            ),
        )
        best(uid, cid, act["chapter_id"], aid, "objective", 3 if key in old_pass else value, rid, correct * 100 // len(assigned) if settled else None)

    slots = defaultdict(list)
    secrets = {r["question_id"] for r in rows("question_secrets")}
    for page in rows("material_inserted_pages"):
        for qid in page["config"].get("question_ids", []):
            q = questions.get(qid)
            if (
                q
                and qid in secrets
                and q["status"] == "ready"
                and not q["deleted_at"]
                and q["kind"] in ("fill", "boolean", "single_choice", "multiple_choice")
            ):
                slots[page["material_id"]].append((page["after_page_no"], page["id"], qid))
    link_by_key = {(link["chapter_id"], link["material_id"]): link for link in links}
    old_read = set()
    for key, evidence in participation.items():
        uid, cid, chid, mid = key
        link = link_by_key.get((chid, mid))
        if not link:
            continue
        material = materials[mid]
        rule = link["rule"]
        if material["kind"] == "video":
            video = evidence.get("video", {})
            segments = rule.get("segments", [])
            target = rule.get("minimum_seconds", 0 if segments else int(material["content"].get("duration_seconds") or 0))
            if (
                (target or segments)
                and video.get("watched_seconds", 0) + 0.25 >= target
                and all(
                    any(a <= seg["start_seconds"] + 0.25 and b >= seg["end_seconds"] - 0.25 for a, b in video.get("covered", [])) for seg in segments
                )
            ):
                old_read.add(key)
            continue
        ratio = read_ratio(material, rule, evidence)
        if ratio == 1 and material["status"] == "ready":
            old_read.add(key)
        if material["kind"] not in ("pdf", "presentation") or material["status"] != "ready":
            continue
        valid_pages = {
            p["page_no"]
            for p in material["content"].get("pages", [])
            if rule.get("scope") != "range" or rule["start_page"] <= p["page_no"] <= rule["end_page"]
        }
        verdicts = [inline.get((*key, p, q)) for n, p, q in slots[mid] if n in valid_pages]
        value = stars(ratio)
        if verdicts:
            value = (3 if all(verdicts) else 2) if ratio == 1 and None not in verdicts else int(3 * ratio >= 1)
        best(uid, cid, chid, f"reading:{chid}:{mid}", "reading", value)

    releases = defaultdict(list)
    for r in rows("chapter_releases"):
        opens = r["opens_at"]
        if opens and opens.tzinfo is None:
            opens = opens.replace(tzinfo=timezone.utc)
        if r["status"] == "published" and (not opens or opens <= stamp):
            releases[r["classroom_id"]].append(r["chapter_id"])
    positions = {(r["user_id"], r["classroom_id"]): r["chapter_id"] for r in rows("player_positions")}
    for membership in rows("memberships"):
        uid, cid = membership["user_id"], membership["classroom_id"]
        course = rooms[cid]["course_id"]
        owner = courses[course]["teacher_id"]
        frontier = positions.get((uid, cid))
        reachable = True
        for chid in sorted(releases[cid], key=lambda c: chapters[c]["order_index"]):
            if chapters[chid]["deleted_at"] or chapters[chid]["course_instance_id"] != course or chapters[chid]["owner_id"] not in (None, owner):
                continue
            required = [
                link["material_id"]
                for link in links
                if link["chapter_id"] == chid
                and link["required"]
                and materials[link["material_id"]]["deleted_at"] is None
                and materials[link["material_id"]]["owner_id"] in (None, owner)
            ]
            published = [
                a
                for a in acts.values()
                if a["chapter_id"] == chid and not a["deleted_at"] and a["owner_id"] in (None, owner) and a["content"].get("published", True)
            ]
            practices = [a["id"] for a in published if a["kind"] == "practice" and a["content"].get("required", True)]
            bosses = [a["id"] for a in published if a["kind"] == "assessment"]
            qualified = all((uid, cid, chid, mid) in old_read for mid in required) and all((uid, cid, aid) in old_pass for aid in practices)
            handed = any((uid, cid, aid) in submitted for aid in bosses)
            earlier = frontier in releases[cid] and chapters[chid]["order_index"] < chapters[frontier]["order_index"]
            cleared = earlier or reachable and qualified and all((uid, cid, aid) in old_boss_done for aid in bosses)
            unlocked = earlier or handed or reachable and qualified
            if unlocked or cleared:
                insert(
                    "chapter_progress_states",
                    user_id=uid,
                    classroom_id=cid,
                    chapter_id=chid,
                    boss_unlocked_at=stamp if unlocked else None,
                    chapter_cleared_at=stamp if cleared else None,
                    updated_at=stamp,
                )
            reachable = cleared

    best_rows = {(r["user_id"], r["classroom_id"], r["chapter_id"], r["task_key"]): r["best_stars"] for r in rows("task_star_bests")}
    unlocked = {(r["user_id"], r["classroom_id"], r["chapter_id"]) for r in rows("chapter_progress_states") if r["boss_unlocked_at"]}
    pages_by_id = {p["id"]: p for p in rows("material_inserted_pages")}
    point_titles = {p["id"]: p["title"] for p in rows("knowledge_points")}
    answers_by_page = defaultdict(dict)
    earned = defaultdict(int)
    for task_key, value in best_rows.items():
        earned[task_key[:3]] += value
    for attempt in sorted(rows("material_exercise_attempts"), key=lambda r: (r["created_at"], r["attempt_no"], r["id"])):
        uid, cid, chid, mid = (attempt[k] for k in ("user_id", "classroom_id", "chapter_id", "material_id"))
        key = (uid, cid, chid)
        page_id, qid = attempt["inserted_page_id"], attempt["question_id"]
        feedback = dict(attempt["feedback"] or {})
        feedback.setdefault("status", "accepted" if attempt["is_correct"] else "wrong_answer")
        if feedback != attempt["feedback"]:
            update("material_exercise_attempts", {"id": attempt["id"]}, {"feedback": feedback})
        page_answers = answers_by_page[(*key, mid, page_id)]
        page_answers[qid] = attempt["is_correct"]
        receipt = dict(attempt["receipt"] or {})
        if "attempt" not in receipt:
            page = pages_by_id.get(page_id, {})
            qids = set((page.get("config") or {}).get("question_ids", [])) | {qid}
            answers = [correct for question, correct in page_answers.items() if question in qids]
            receipt = {
                "attempt": {k: attempt[k] for k in ("id", "question_id", "inserted_page_id", "attempt_no", "is_first_attempt", "is_correct")},
                "knowledge_point_id": attempt["knowledge_point_id"],
                "knowledge_point_title": point_titles.get(attempt["knowledge_point_id"]),
                "review_page_no": page.get("review_page_no") or attempt["after_page_no"],
                "page_progress": {
                    "total_questions": len(qids), "answered_questions": len(answers), "correct_questions": sum(answers),
                    "completed": len(answers) == len(qids), "all_correct": sum(answers) == len(qids), "has_wrong": not all(answers),
                },
            }
            receipt["attempt"].update(created_at=attempt["created_at"].isoformat(), feedback=feedback, status=feedback["status"])
        receipt["attempt"] = {**receipt["attempt"], "answer": attempt["answer"]}
        receipt.update(
            reading_stars=best_rows.get((*key, f"reading:{chid}:{mid}"), 0),
            chapter_stars_earned=earned[key],
            boss_unlocked=key in unlocked,
        )
        update("material_exercise_attempts", {"id": attempt["id"]}, {"receipt": receipt})

    remaining_sub_count = db.scalar(sa.select(sa.func.count()).select_from(tables["submissions"]))
    if remaining_sub_count != original_sub_count - removed_sub_count:
        raise RuntimeError("历史提交数量对账失败")
    for name, condition in [
        ("assessment_attempts", tables["assessment_attempts"].c.state.not_in(("draft", "submitted", "reopened"))),
        ("material_exercise_attempts", tables["material_exercise_attempts"].c.chapter_id.is_(None)),
        ("activities", tables["activities"].c.id.in_(removed)),
    ]:
        if db.scalar(sa.select(sa.exists().where(condition))):
            raise RuntimeError(f"{name} 存在未转换的历史记录")
    with op.batch_alter_table("material_chapters") as batch:
        batch.create_check_constraint("ck_material_task_role", "task_role IN ('required','optional','reference')")
        batch.drop_column("required")
    with op.batch_alter_table("material_inserted_pages") as batch:
        batch.add_column(sa.Column("stable_id", sa.String(100)))
        batch.create_unique_constraint("uq_inserted_page_stable", ["course_instance_id", "stable_id"])
        batch.drop_column("required")
    with op.batch_alter_table("assessment_attempts") as batch:
        batch.create_check_constraint("ck_assessment_attempt_state", "state IN ('draft','submitted','reopened')")
    with op.batch_alter_table("material_exercise_attempts") as batch:
        batch.alter_column("chapter_id", existing_type=sa.Integer(), nullable=False)
        batch.create_foreign_key("fk_mat_ex_attempt_chapter", "chapters", ["chapter_id"], ["id"], ondelete="CASCADE")
        batch.drop_index("ix_mat_ex_attempt_lookup")
        batch.create_index("ix_mat_ex_attempt_lookup", ["classroom_id", "user_id", "chapter_id", "inserted_page_id", "question_id"])
    for name in ("practice_sessions", "activity_materials", "activity_progress"):
        op.drop_table(name)


def upgrade():
    db = op.get_bind()
    if db.dialect.name != "sqlite":
        convert(db)
        return
    with op.get_context().autocommit_block():
        db.exec_driver_sql("PRAGMA foreign_keys=OFF")
        db.exec_driver_sql("BEGIN IMMEDIATE")
        try:
            convert(db)
            if db.exec_driver_sql("PRAGMA foreign_key_check").first():
                raise RuntimeError("章节星级迁移后存在无效外键")
            db.exec_driver_sql("COMMIT")
        except BaseException:
            db.exec_driver_sql("ROLLBACK")
            raise
        finally:
            db.exec_driver_sql("PRAGMA foreign_keys=ON")


def downgrade():
    raise RuntimeError("请从迁移前备份恢复旧版章节数据")
