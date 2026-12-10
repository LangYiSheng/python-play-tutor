from datetime import datetime, UTC
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
import sqlalchemy as sa

from app import config


@pytest.mark.parametrize("partial_paper", [False, True])
def test_populated_clean_break(tmp_path, monkeypatch, partial_paper):
    url = "sqlite:///" + str(tmp_path / "upgrade.db")
    monkeypatch.setattr(config, "DATABASE_URL", url)
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "fc261203aa01")
    engine = sa.create_engine(url)
    stamp = datetime.now(UTC)
    with engine.begin() as conn:
        meta = sa.MetaData()
        meta.reflect(conn)

        def put(table, **values):
            conn.execute(meta.tables[table].insert().values(**values))

        for uid in (1, 2):
            put("users", id=uid, name="u", password_hash="x", role="teacher" if uid == 1 else "student")
        put("course_instances", id=1, teacher_id=1, package_id="test", name="test", package_version="1", created_at=stamp)
        put("classrooms", id=1, course_id=1, name="room", join_code="room", status="active")
        put("memberships", user_id=2, classroom_id=1)
        for cid in (1, 2):
            put("chapters", id=cid, title="章", order_index=cid, course_id=43, course_instance_id=1)
            put("chapter_releases", classroom_id=1, chapter_id=cid, status="published")
        for mid, kind in ((1, "presentation"), (2, "video")):
            put(
                "materials",
                id=mid,
                title=kind,
                kind=kind,
                content={"pages": [{"id": 11, "page_no": 1}]},
                status="ready",
                created_at=stamp,
                course_instance_id=1,
            )
            put("material_chapters", material_id=mid, chapter_id=1, required=mid == 1, rule={"scope": "all"})
        put("material_participation", user_id=2, classroom_id=1, chapter_id=1, material_id=1, evidence={"pages": [11]})
        for qid in ("objective", "code", "test"):
            put(
                "questions",
                id=qid,
                course_instance_id=1,
                title=qid,
                kind="python" if qid == "code" else "fill",
                prompt="题",
                options=[],
                samples=[{"input": "", "output": "x"}],
                source={},
                status="ready",
            )
            put("question_secrets", question_id=qid, answer="A", hidden_cases=[])
        put(
            "material_inserted_pages",
            id=88,
            course_instance_id=1,
            material_id=1,
            after_page_no=1,
            config={"question_ids": ["objective"]},
            created_at=stamp,
            updated_at=stamp,
        )
        put(
            "material_exercise_attempts",
            id="inline",
            user_id=2,
            classroom_id=1,
            material_id=1,
            inserted_page_id=88,
            after_page_no=1,
            question_id="objective",
            idempotency_key="inline-key",
            attempt_no=1,
            is_correct=True,
            answer="A",
            feedback={},
            created_at=stamp,
        )
        for aid, kind, content, qid in [
            ("old", "practice", {"required": False, "practice_kind": "programming", "practice_rules": {"goals": []}}, "code"),
            ("fixed", "practice", {"practice_kind": "objective"}, "objective"),
            ("prog", "practice", {"practice_kind": "programming"}, "code"),
            ("exam", "assessment", {"required": False}, "test"),
        ]:
            put("activities", id=aid, chapter_id=1, title=aid, kind=kind, assistant_allowed=True, content=content, course_instance_id=1)
            put("activity_questions", activity_id=aid, question_id=qid, order_index=0)
            put(
                "submissions",
                id=aid + "-s",
                user_id=2,
                classroom_id=1,
                activity_id=aid,
                question_id=qid,
                idempotency_key=aid,
                mode="submit",
                status="accepted",
                answer="A",
                feedback={"source": "browser_practice", "passed_count": 1, "total_count": 1} if qid == "code" else {},
                created_at=stamp,
                updated_at=stamp,
            )
        put(
            "assistant_sessions",
            id="old-session",
            user_id=2,
            classroom_id=1,
            activity_id="old",
            messages=[],
            revision=0,
            runtime={},
            created_at=stamp,
        )
        put(
            "assistant_calls",
            id="old-call",
            user_id=2,
            classroom_id=1,
            session_id="old-session",
            status="done",
            model_calls=1,
            tokens=3,
            elapsed_ms=4,
            created_at=stamp,
        )
        put("learning_records", id="old-record", user_id=2, classroom_id=1, activity_id="old", kind="practice", data={}, created_at=stamp)
        put("practice_sessions", user_id=2, classroom_id=1, activity_id="old", items=[])
        put("activity_progress", user_id=2, classroom_id=1, activity_id="old", visited_pages=[], completed=True)
        if partial_paper:
            put("activity_questions", activity_id="exam", question_id="objective", order_index=1)
        else:
            put("player_positions", user_id=2, classroom_id=1, chapter_id=2, map_key="town_hub", tile_x=1, tile_y=1, direction="down")
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        inspector = sa.inspect(conn)
        assert not {"practice_sessions", "activity_progress", "activity_materials"}.intersection(inspector.get_table_names())
        assert all("required" not in {c["name"] for c in inspector.get_columns(t)} for t in ("material_chapters", "material_inserted_pages"))
        assert conn.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        assert conn.exec_driver_sql("select task_role from material_chapters order by material_id").scalars().all() == ["required", "reference"]
        import json

        from app.material_blocks.contracts import AttemptView, Progress

        raw_receipt = json.loads(conn.exec_driver_sql("select receipt from material_exercise_attempts").scalar_one())
        attempt_view = AttemptView.model_validate(raw_receipt["attempt"])
        page_progress = Progress.model_validate(raw_receipt["page_progress"])
        assert attempt_view.answer == "A" and attempt_view.status == "accepted" and page_progress.all_correct
        assert raw_receipt["reading_stars"] == 3 and raw_receipt["chapter_stars_earned"] == 9 and raw_receipt["boss_unlocked"] is True
        assert conn.exec_driver_sql("select chapter_id from material_exercise_attempts").scalar_one() == 1
        assert conn.exec_driver_sql("select count(*) from submissions").scalar_one() == 3
        for table in ("assistant_calls", "assistant_sessions", "learning_records"):
            assert conn.exec_driver_sql(f"select count(*) from {table}").scalar_one() == 0
        assert dict(conn.exec_driver_sql("select task_key,best_stars from task_star_bests").all()) == {"reading:1:1": 3, "fixed": 3, "prog": 3}
        assert conn.exec_driver_sql("select status from practice_rounds").scalar_one() == "completed"
        assert conn.exec_driver_sql("select question_id from question_exposures").scalar_one() == "objective"
        sheet = conn.execute(sa.select(sa.Table("assessment_attempts", sa.MetaData(), autoload_with=conn))).mappings().one()
        cleared = conn.exec_driver_sql("select chapter_cleared_at from chapter_progress_states where chapter_id=1").scalar_one_or_none()
        if partial_paper:
            assert sheet["state"] == "reopened" and sheet["submitted_at"] is None
            assert sheet["question_ids"] == ["test", "objective"]
            assert sheet["submission_ids"] == {"test": "exam-s"} and sheet["question_revisions"] == {"test": 1}
            assert cleared is None
            assert not conn.exec_driver_sql("select 1 from chapter_progress_states where chapter_id=2 and boss_unlocked_at is not null").first()
        else:
            assert sheet["state"] == "submitted" and cleared
    engine.dispose()
