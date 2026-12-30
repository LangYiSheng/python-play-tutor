"""Backend tests for teacher Course Video hub, ffmpeg async MP4 synthesis, streaming, and SRT export."""

from __future__ import annotations

import io
import wave
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops
from sqlalchemy import select

from app.content_relations import set_material_chapters
from app.course_studio import jobs as course_studio_jobs
from app.course_studio import video_export_service as ves
from app.course_studio.models import CourseStudioJob, MaterialVideoExport
from app.materials.storage import get_storage
from app.models import Chapter, Material
from app.narration import audio as narration_audio
from app.narration import render as narration_render
from app.narration import repository as narration_repo
from app.narration.models import PageContent, PageNarration


def _make_wav_bytes(seconds: float = 2.0, rate: int = 44100) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x00" * int(rate * seconds))
    return buf.getvalue()


def _make_slide_jpeg(width: int = 800, height: int = 450, color: tuple[int, int, int] = (240, 245, 255)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def _seed_video_course_materials(db: Any, instance_id: int, chapter_id: int, teacher_id: int) -> tuple[Material, Material]:
    storage = get_storage()
    deck = Material(
        course_instance_id=instance_id,
        stable_id="video-hub-deck-1",
        owner_id=teacher_id,
        title="第一章 Python 入门课件",
        kind="presentation",
        status="ready",
        storage_key="uploads/deck-1.pptx",
        content={
            "preview_key": "uploads/deck-1.pdf",
            "pages": [
                {"id": 1, "page_no": 1, "title": "课程导入", "text": "Python 语言简介与应用场景"},
                {"id": 2, "page_no": 2, "title": "变量与赋值", "text": "使用等号给变量赋值，查看数据类型。"},
            ],
        },
    )
    uploaded_vid = Material(
        course_instance_id=instance_id,
        stable_id="video-hub-raw-1",
        owner_id=teacher_id,
        title="安装配置演示视频",
        kind="video",
        status="ready",
        storage_key="uploads/install-demo.mp4",
        content={"filename": "install-demo.mp4", "size": 2048, "pages": []},
    )
    db.add_all([deck, uploaded_vid])
    db.flush()
    set_material_chapters(db, deck.id, [chapter_id])
    set_material_chapters(db, uploaded_vid.id, [chapter_id])

    # Persist real storage files for uploaded video & page narrations
    tmp_vid = Path(storage.local_path("uploads/install-demo.mp4"))
    tmp_vid.parent.mkdir(parents=True, exist_ok=True)
    tmp_vid.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 1024)

    pages = narration_repo.page_map(deck)
    contents: dict[int, PageContent] = {}
    for page_no, title, _spoken in (
        (1, "课程导入", "大家好，欢迎来到 Python 课堂。今天先了解课程整体目标。"),
        (2, "变量与赋值", "在 Python 中使用等号赋值，变量无需提前声明类型。"),
    ):
        pc = PageContent(
            material_id=deck.id,
            page_no=page_no,
            title=title,
            text=pages[page_no]["text"],
            raw_text_hash=narration_repo.text_hash(pages[page_no]["text"]),
            status="accepted",
        )
        db.add(pc)
        contents[page_no] = pc
    db.flush()

    wav_data = _make_wav_bytes(2.0)
    for page_no, spoken in (
        (1, "大家好，欢迎来到 Python 课堂。今天先了解课程整体目标。"),
        (2, "在 Python 中使用等号赋值，变量无需提前声明类型。"),
    ):
        t_hash = narration_repo.text_hash(spoken)
        p_hash = narration_repo.page_narration_hash(deck, page_no, pages, contents) or ""
        a_key = narration_audio.stage_audio_bytes(deck.id, page_no, t_hash, wav_data, "wav")
        db.add(
            PageNarration(
                material_id=deck.id,
                page_no=page_no,
                text=spoken,
                status="accepted",
                page_hash=p_hash,
                audio_key=a_key,
                audio_text_hash=t_hash,
                audio_seconds=2,
            )
        )
    db.commit()
    return deck, uploaded_vid


def test_subtitles_keep_bottom_of_slide_in_view(monkeypatch) -> None:
    # Simulate code running down to the very last row of a slide.
    image = Image.new("RGB", (ves.VIDEO_WIDTH, ves.VIDEO_HEIGHT), "white")
    image.paste((0, 0, 0), (20, ves.VIDEO_HEIGHT - 18, ves.VIDEO_WIDTH - 20, ves.VIDEO_HEIGHT))
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    args = dict(title="demo", page_no=1)
    plain = ves._prepare_slide_canvas(buf.getvalue(), **args)
    assert plain.getpixel((640, 718)) == (0, 0, 0)
    base = ves._prepare_slide_canvas(buf.getvalue(), with_captions=True, **args)
    boundary = ves.VIDEO_HEIGHT - ves.CAPTION_HEIGHT
    assert base.getpixel((640, boundary - 2)) == (0, 0, 0)
    assert base.getpixel((640, boundary + 1)) == (255, 255, 255)
    # Use a built-in font so this also runs in a minimal installation.
    load = ves._load_thread_font
    monkeypatch.setattr(ves, "_load_thread_font", lambda _path, size: load(None, size))
    for text in ("one line", "two\nlines"):
        rendered = ves._render_subtitle_on_canvas(base, text, font_path="default")
        diff = ImageChops.difference(base, rendered).getbbox()
        assert diff and diff[1] >= boundary and diff[3] < ves.VIDEO_HEIGHT


def test_subtitle_cues_srt_and_frame_composition() -> None:
    cues = ves.split_subtitle_cues("第一句介绍变量。第二句说明类型转换！第三句做总结。", 9.0)
    assert len(cues) >= 2
    assert abs(sum(dur for _, dur in cues) - 9.0) < 0.05

    srt = ves.build_srt_content(
        [
            {"page_no": 1, "title": "变量", "start_sec": 0.0, "end_sec": 4.0, "text": "变量用来保存数据。"},
            {"page_no": 2, "title": "输出", "start_sec": 4.0, "end_sec": 8.0, "text": "print 用于打印结果。"},
        ]
    )
    assert "00:00:00,000 -->" in srt
    assert "变量用来保存数据。" in srt
    assert "print 用于打印结果。" in srt

    frame = ves.compose_slide_frame(_make_slide_jpeg(), title="变量", page_no=1, subtitle="变量用来保存数据。")
    with Image.open(io.BytesIO(frame)) as img:
        assert img.size == (ves.VIDEO_WIDTH, ves.VIDEO_HEIGHT)

    fallback = ves.compose_slide_frame(None, title="无图页", page_no=2)
    with Image.open(io.BytesIO(fallback)) as img:
        assert img.size == (ves.VIDEO_WIDTH, ves.VIDEO_HEIGHT)


def test_course_videos_end_to_end_export_stream_range_srt_stale_and_auth(
    client, db, teacher, student, classroom, monkeypatch, tmp_path
) -> None:
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    instance_id = db.info["fixture_course_instance_id"]
    chapter = db.scalar(select(Chapter).where(Chapter.course_instance_id == instance_id).order_by(Chapter.id))
    deck, uploaded_vid = _seed_video_course_materials(db, instance_id, chapter.id, teacher["id"])

    # Student must NEVER access teacher video hub or export endpoints
    assert client.get(f"/api/teacher/courses/{instance_id}/course-studio/videos", headers=student["headers"]).status_code == 403
    assert client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/export",
        json={"include_subtitles": True},
        headers=student["headers"],
    ).status_code == 403

    # Without ffmpeg, catalog reports ffmpeg_available=False and export returns 503
    monkeypatch.setattr(ves, "find_ffmpeg", lambda: None)
    cat_no_ff = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/videos",
        headers=teacher["headers"],
    )
    assert cat_no_ff.status_code == 200, cat_no_ff.text
    body = cat_no_ff.json()
    assert body["ffmpeg_available"] is False
    by_id = {item["material_id"]: item for item in body["items"]}
    assert by_id[deck.id]["source_type"] == "narrated_deck"
    assert by_id[deck.id]["playable_pages"] == 2
    assert by_id[deck.id]["export"] is None
    assert by_id[uploaded_vid.id]["source_type"] == "uploaded_video"
    assert by_id[uploaded_vid.id]["media_url"] == f"/api/teacher/courses/{instance_id}/materials/{uploaded_vid.id}/file"

    no_ff = client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/export",
        json={"include_subtitles": True},
        headers=teacher["headers"],
    )
    assert no_ff.status_code == 503

    # Stub ffmpeg + slide renderer while running real WAV concat, Pillow frame composition, ffmetadata, and storage
    monkeypatch.setattr(ves, "find_ffmpeg", lambda: "/usr/bin/ffmpeg")
    monkeypatch.setattr(narration_render, "render_page", lambda src, page_no: _make_slide_jpeg())

    def fake_norm_wav(ffmpeg_bin: str, raw_audio: Path, out_wav: Path, *, tail_pause: float = 0.35) -> float:
        out_wav.write_bytes(_make_wav_bytes(2.0 + tail_pause))
        return round(2.0 + tail_pause, 3)

    captured_mux: dict[str, str] = {}

    def fake_encode_mp4(ffmpeg_bin: str, concat_file: Path, full_audio_wav: Path, metadata_file: Path, out_mp4: Path) -> None:
        captured_mux["concat"] = concat_file.read_text(encoding="utf-8")
        captured_mux["meta"] = metadata_file.read_text(encoding="utf-8")
        with wave.open(str(full_audio_wav), "rb") as w:
            assert w.getnframes() > 44100 * 4
        out_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"MP4DATA!" * 128)

    monkeypatch.setattr(ves, "_normalize_audio_to_wav", fake_norm_wav)
    monkeypatch.setattr(ves, "_encode_mp4", fake_encode_mp4)

    # Enqueue export job and execute synchronously via Course Studio worker
    queued = client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/export",
        json={"include_subtitles": True},
        headers=teacher["headers"],
    )
    assert queued.status_code == 202, queued.text
    queued_data = queued.json()
    assert queued_data["already_current"] is False
    job_id = queued_data["job"]["id"]
    assert queued_data["job"]["kind"] == "video_export"

    assert course_studio_jobs.run_next(db) is True
    assert "[CHAPTER]" in captured_mux["meta"]
    assert "P1 课程导入" in captured_mux["meta"]
    assert "duration " in captured_mux["concat"]

    job_detail = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/jobs/{job_id}",
        headers=teacher["headers"],
    ).json()
    assert job_detail["status"] == "done", job_detail
    assert job_detail["result"]["page_count"] == 2
    assert "已合成 2 页讲解视频" in job_detail["progress"]["message"]

    # Task management center lists the video_export job under the slide deck title
    tasks = client.get(
        f"/api/teacher/courses/{instance_id}/synthesis?view=all&status=all",
        headers=teacher["headers"],
    )
    assert tasks.status_code == 200, tasks.text
    studio_rows = [row for row in tasks.json()["items"] if row.get("source") == "studio" and row["job"]["id"] == job_id]
    assert len(studio_rows) == 1
    assert studio_rows[0]["title"] == deck.title

    # Re-requesting without force detects up-to-date cache
    cached = client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/export",
        json={"include_subtitles": True, "force": False},
        headers=teacher["headers"],
    )
    assert cached.status_code == 202, cached.text
    assert cached.json()["already_current"] is True
    assert cached.json()["job"] is None
    assert cached.json()["export"]["stale"] is False

    # Inline streaming, HTTP Range 206, attachment download, and SRT subtitle export
    stream = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/file",
        headers=teacher["headers"],
    )
    assert stream.status_code == 200
    assert stream.headers["content-type"] == "video/mp4"
    assert stream.content.startswith(b"\x00\x00\x00\x18ftypmp42")

    partial = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/file",
        headers={**teacher["headers"], "Range": "bytes=0-11"},
    )
    assert partial.status_code == 206
    assert partial.headers["content-range"].startswith("bytes 0-11/")
    assert len(partial.content) == 12

    dl = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/file?download=1",
        headers=teacher["headers"],
    )
    assert dl.status_code == 200
    assert dl.headers["content-disposition"].startswith("attachment;")
    assert "filename*=UTF-8''" in dl.headers["content-disposition"]

    srt = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/subtitles",
        headers=teacher["headers"],
    )
    assert srt.status_code == 200
    assert "课程整体目标" in srt.text

    # Student still blocked from streaming or downloading teacher exported MP4 / SRT
    assert client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/file",
        headers=student["headers"],
    ).status_code == 403
    assert client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/subtitles",
        headers=student["headers"],
    ).status_code == 403

    # Updating narration audio marks export as stale and batch export enqueues it
    row1 = db.scalar(select(PageNarration).where(PageNarration.material_id == deck.id, PageNarration.page_no == 1))
    new_text = "更新后的第一页导入讲稿，补充了更多案例。"
    new_hash = narration_repo.text_hash(new_text)
    row1.text = new_text
    row1.audio_text_hash = new_hash
    row1.audio_key = narration_audio.stage_audio_bytes(deck.id, 1, new_hash, _make_wav_bytes(2.0), "wav")
    db.commit()

    stale_cat = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/videos",
        headers=teacher["headers"],
    ).json()
    deck_entry = next(it for it in stale_cat["items"] if it["material_id"] == deck.id)
    assert deck_entry["export"]["stale"] is True

    batch = client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/videos/export-batch",
        json={"include_subtitles": True},
        headers=teacher["headers"],
    )
    assert batch.status_code == 202, batch.text
    assert len(batch.json()["enqueued"]) == 1

    # Running the second job replaces the old MP4 storage key cleanly
    old_key = db.scalar(select(MaterialVideoExport.storage_key).where(MaterialVideoExport.material_id == deck.id))
    assert course_studio_jobs.run_next(db) is True
    db.expire_all()
    new_key = db.scalar(select(MaterialVideoExport.storage_key).where(MaterialVideoExport.material_id == deck.id))
    assert new_key and new_key != old_key
    assert not ves._storage_exists(old_key)
    assert ves._storage_exists(new_key)

    # An older un-retried failed job must NEVER resurface in active_job once a newer job has succeeded
    from datetime import timedelta
    from app.models import now as utc_now

    stale_failed = CourseStudioJob(
        course_instance_id=instance_id,
        kind="video_export",
        scope_key=f"video_export:m:{deck.id}",
        status="failed",
        payload={"material_id": deck.id, "material_title": deck.title},
        progress={"done": 0, "total": 3, "message": "旧失败"},
        error="旧版 ffmpeg 报错",
        created_at=utc_now() - timedelta(hours=1),
        updated_at=utc_now() - timedelta(hours=1),
    )
    db.add(stale_failed)
    db.commit()

    after_cat = client.get(
        f"/api/teacher/courses/{instance_id}/course-studio/videos",
        headers=teacher["headers"],
    ).json()
    after_entry = next(it for it in after_cat["items"] if it["material_id"] == deck.id)
    assert after_entry["active_job"] is None

    # Enqueuing a forced retry marks prior failed jobs for this material as retried
    retry_resp = client.post(
        f"/api/teacher/courses/{instance_id}/course-studio/materials/{deck.id}/video/export",
        json={"include_subtitles": True, "force": True},
        headers=teacher["headers"],
    )
    assert retry_resp.status_code == 202, retry_resp.text
    db.refresh(stale_failed)
    assert (stale_failed.progress or {}).get("retried") is True
