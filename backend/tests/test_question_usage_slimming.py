"""Tests for Plan A question usage slimming migration, unused-question filters, batch usage updates, and deck inline-quiz counts."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
import sqlalchemy as sa
from sqlalchemy import select

from app import config as app_config
from app.material_blocks.models import MaterialInsertedPage
from app.models import (
    Chapter,
    Material,
    MaterialChapter,
    Question,
)


def _alembic_config() -> Config:
    root = Path(__file__).resolve().parents[1]
    cfg = Config()
    cfg.set_main_option("script_location", str(root / "alembic"))
    return cfg


def test_alembic_migration_simplifies_legacy_question_usage(tmp_path: Path, monkeypatch) -> None:
    db_url = "sqlite:///" + str(tmp_path / "usage_migration.db")
    monkeypatch.setattr(app_config, "DATABASE_URL", db_url)

    cfg = _alembic_config()
    command.upgrade(cfg, "c7261209aa01")

    engine = sa.create_engine(db_url)
    stamp = datetime.now(UTC)
    with engine.begin() as conn:
        meta = sa.MetaData()
        meta.reflect(conn)

        def put(table: str, **values) -> None:
            conn.execute(meta.tables[table].insert().values(**values))

        put("users", id=1, name="Teacher 1", password_hash="x", role="teacher")
        put(
            "course_instances",
            id=1,
            teacher_id=1,
            package_id="pkg-1",
            name="Python 101",
            package_version="1",
            created_at=stamp,
        )
        for qid, src in (
            ("q-prac", {"usage": "practice", "difficulty": "易", "explanation": "ok"}),
            ("q-inline", {"usage": "inserted_page", "material_id": 12, "page_no": 3}),
            ("q-assess", {"usage": "assessment", "difficulty": "难"}),
            ("q-both", {"usage": "both", "difficulty": "中"}),
            ("q-none", {"difficulty": "易"}),
        ):
            put(
                "questions",
                id=qid,
                stable_id=qid,
                course_instance_id=1,
                owner_id=1,
                source_type="imported",
                status="ready",
                title=qid,
                kind="single_choice",
                prompt="prompt",
                options=["A", "B"],
                samples=[],
                hints=[],
                starter_code="",
                source=src,
                content_revision=1,
            )

    command.upgrade(cfg, "d8261210aa01")

    with engine.connect() as conn:
        meta2 = sa.MetaData()
        meta2.reflect(conn)
        q_table = meta2.tables["questions"]
        rows = dict(conn.execute(sa.select(q_table.c.id, q_table.c.source)).all())
    import json

    parsed = {k: (json.loads(v) if isinstance(v, str) else v) for k, v in rows.items()}
    assert "usage" not in parsed["q-prac"] and parsed["q-prac"]["difficulty"] == "易" and parsed["q-prac"]["explanation"] == "ok"
    assert "usage" not in parsed["q-inline"] and parsed["q-inline"]["material_id"] == 12 and parsed["q-inline"]["page_no"] == 3
    assert parsed["q-assess"]["usage"] == "assessment" and parsed["q-assess"]["difficulty"] == "难"
    assert parsed["q-both"]["usage"] == "both"
    assert "usage" not in parsed["q-none"]
    engine.dispose()


def test_batch_usage_respects_the_question_bank_selection_limit(client, db, teacher, classroom) -> None:
    course_id = classroom["course_id"]
    path = f"/api/teacher/courses/{course_id}/questions/batch-usage"
    ids = [f"usage-{i}" for i in range(1001)]
    db.add_all(Question(course_instance_id=course_id, owner_id=teacher["id"], id=qid, stable_id=qid,
                        title=qid, kind="boolean", prompt="判断", status="ready") for qid in ids)
    db.commit()
    too_many = client.post(path, headers=teacher["headers"], json={"question_ids": ids, "usage": "both"})
    assert too_many.status_code == 422
    result = client.post(path, headers=teacher["headers"], json={"question_ids": ids[:1000], "usage": "both"})
    assert result.status_code == 200, result.text
    assert result.json() == {"updated": 0, "skipped": 1000, "errors": []}


def test_unused_question_filter_batch_usage_and_video_inserted_count(client, db, teacher, classroom) -> None:
    cid = classroom["course_id"]
    ch1 = db.scalar(
        select(Chapter.id)
        .where(Chapter.course_instance_id == cid, Chapter.deleted_at.is_(None))
        .order_by(Chapter.order_index, Chapter.id)
    )
    assert ch1 is not None
    headers = teacher["headers"]
    q_url = f"/api/teacher/courses/{cid}/questions"
    a_url = f"/api/teacher/courses/{cid}/activities"

    def _create_q(sid: str, title: str, usage: str | None = None) -> str:
        payload = {
            "id": sid,
            "title": title,
            "kind": "single_choice",
            "prompt": f"{title}题干",
            "options": ["A", "B"],
            "answer": "A",
            "chapter_ids": [ch1],
            "status": "ready",
            "source": {"difficulty": "中", **({"usage": usage} if usage else {})},
        }
        res = client.post(q_url, headers=headers, json=payload)
        assert res.status_code == 201, res.text
        return res.json()["id"]

    q_idle_assess = _create_q("u-idle-assess", "闲置测验专用题", "assessment")
    q_used_assess = _create_q("u-used-assess", "已用测验专用题", "assessment")
    q_idle_general = _create_q("u-idle-general", "闲置通用题")
    q_used_prac = _create_q("u-used-prac", "已用练习题")
    q_used_inline = _create_q("u-used-inline", "已用随堂题")

    assert client.post(
        a_url,
        headers=headers,
        json={"id": "act-a-filter", "chapter_id": ch1, "title": "测验A", "kind": "assessment", "question_ids": [q_used_assess]},
    ).status_code == 201
    assert client.post(
        a_url,
        headers=headers,
        json={"id": "act-p-filter", "chapter_id": ch1, "title": "练习P", "kind": "practice", "question_ids": [q_used_prac]},
    ).status_code == 201

    mat = Material(
        course_instance_id=cid,
        owner_id=teacher["id"],
        stable_id="mat-inline-cnt",
        title="随堂计数课件",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 99001, "page_no": 1, "text": "第一页内容"}]},
    )
    db.add(mat)
    db.flush()
    db.add(MaterialChapter(material_id=mat.id, chapter_id=ch1))
    db.add(
        MaterialInsertedPage(
            course_instance_id=cid,
            material_id=mat.id,
            after_page_no=1,
            block_type="exercise",
            title="随堂一",
            config={"question_ids": [q_used_inline]},
            created_by=teacher["id"],
        )
    )
    db.commit()

    # 1) usage_state=unused & usage=assessment finds the exact idle exam-only question
    res_idle_exam = client.get(
        q_url,
        params={"usage": "assessment", "usage_state": "unused", "page": 1, "size": 50},
        headers=headers,
    )
    assert res_idle_exam.status_code == 200, res_idle_exam.text
    assert [it["id"] for it in res_idle_exam.json()["items"]] == [q_idle_assess]

    # 2) usage_state=used includes assessment, practice, and inline-bound questions; excludes idle ones
    res_used = client.get(
        q_url,
        params={"usage_state": "used", "page": 1, "size": 100},
        headers=headers,
    )
    assert res_used.status_code == 200, res_used.text
    used_ids = {it["id"] for it in res_used.json()["items"]}
    assert {q_used_assess, q_used_prac, q_used_inline}.issubset(used_ids)
    assert q_idle_assess not in used_ids and q_idle_general not in used_ids

    # 3) usage_state=unused includes both idle questions and excludes all 3 used ones
    res_unused = client.get(
        q_url,
        params={"usage_state": "unused", "page": 1, "size": 100},
        headers=headers,
    )
    assert res_unused.status_code == 200, res_unused.text
    unused_ids = {it["id"] for it in res_unused.json()["items"]}
    assert {q_idle_assess, q_idle_general}.issubset(unused_ids)
    assert not ({q_used_assess, q_used_prac, q_used_inline} & unused_ids)

    # 4) Batch-usage: clear idle assessment-only -> both (preserves difficulty="中")
    res_clear = client.post(
        f"{q_url}/batch-usage",
        headers=headers,
        json={"question_ids": [q_idle_assess, q_idle_general], "usage": "both"},
    )
    assert res_clear.status_code == 200, res_clear.text
    assert res_clear.json() == {"updated": 1, "skipped": 1, "errors": []}
    db.expire_all()
    q_row = db.get(Question, q_idle_assess)
    assert q_row is not None and "usage" not in (q_row.source or {}) and q_row.source.get("difficulty") == "中"

    # 5) Batch-usage: retire the practice link, keep an incompatible inline binding intact
    res_promote = client.post(
        f"{q_url}/batch-usage",
        headers=headers,
        json={"question_ids": [q_idle_general, q_used_prac, q_used_inline], "usage": "assessment"},
    )
    assert res_promote.status_code == 200, res_promote.text
    body = res_promote.json()
    assert body["updated"] == 2
    assert body["skipped"] == 0
    assert {err["id"] for err in body["errors"]} == {q_used_inline}
    assert db.get(Question, q_used_prac).source["usage"] == "assessment"

    # 6) Course videos catalog reports inserted_exercise_count accurately
    res_videos = client.get(f"/api/teacher/courses/{cid}/course-studio/videos", headers=headers)
    assert res_videos.status_code == 200, res_videos.text
    mat_item = next(item for item in res_videos.json()["items"] if item["material_id"] == mat.id)
    assert mat_item["inserted_exercise_count"] == 1
