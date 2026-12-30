"""Server-side ffmpeg MP4 synthesis, caching, chapter indexing, and teacher video catalog."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import wave
from collections import defaultdict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from ..auth import as_utc
from ..material_blocks.models import MaterialInsertedPage
from ..materials.access import teacher_material as access_teacher_material
from ..materials.storage import get_storage, storage_root
from ..models import Chapter, Material, MaterialChapter, User, now
from ..narration import audio as narration_audio
from ..narration import render as narration_render
from ..narration import repository as narration_repo
from ..narration.models import PageContent, PageNarration
from ..teacher_scope import teacher_instance_id
from . import jobs
from .models import CourseStudioJob, MaterialVideoExport

log = logging.getLogger("course_studio.video_export")

VIDEO_WIDTH = 1280
VIDEO_HEIGHT = 720
CAPTION_HEIGHT = 104
VIDEO_FPS = 2
VIDEO_GOP_SECONDS = 10
PAGE_TAIL_PAUSE_SECONDS = 0.35
AUDIO_SAMPLE_RATE = 44100
AUDIO_BITRATE = "96k"
FFMPEG_AUDIO_TIMEOUT_SECONDS = 120
FFMPEG_MUX_TIMEOUT_SECONDS = 1800
_THREAD_FONT_CACHE = threading.local()
_NARRATABLE_KINDS = frozenset({"pdf", "presentation"})
_VIDEO_HUB_KINDS = frozenset({"pdf", "presentation", "video"})
_SUBTITLE_SPLIT_RE = re.compile(r"(?<=[。！？!?；;])\s*|\n+")
_FONT_CANDIDATES: tuple[str, ...] = (
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
)


def find_ffmpeg() -> str | None:
    """Locate ffmpeg binary via REBORN_FFMPEG_BIN override or PATH."""
    configured = (os.getenv("REBORN_FFMPEG_BIN") or "").strip()
    if configured:
        candidate = Path(configured)
        if candidate.is_file():
            return str(candidate)
        resolved = shutil.which(configured)
        if resolved:
            return resolved
    return shutil.which("ffmpeg")


def find_subtitle_font() -> str | None:
    """Locate a CJK-capable TrueType/OpenType font for crisp Pillow subtitle overlay."""
    configured = (os.getenv("REBORN_VIDEO_FONT_PATH") or "").strip()
    if configured and Path(configured).is_file():
        return configured
    for candidate in _FONT_CANDIDATES:
        if Path(candidate).is_file():
            return candidate
    return None


def video_storage_key(material_id: int, fingerprint: str, nonce: str | None = None) -> str:
    tag = (nonce or uuid4().hex)[:8]
    return f"video-exports/{material_id}/{fingerprint[:16]}-{tag}.mp4"


def _safe_delete_key(key: str | None) -> None:
    if not key:
        return
    try:
        get_storage().delete(key)
    except Exception:
        log.warning("Failed to clean up video export key %s", key, exc_info=True)


def _storage_exists(key: str | None) -> bool:
    if not key:
        return False
    try:
        return get_storage().size(key) > 0
    except (FileNotFoundError, OSError):
        return False
    except Exception:
        return False


def _slide_title(
    page_no: int,
    pages: dict[int, dict[str, Any]],
    contents: dict[int, PageContent],
) -> str:
    content_row = contents.get(page_no)
    if content_row is not None and (content_row.title or "").strip():
        return content_row.title.strip()[:80]
    raw_page = pages.get(page_no) or {}
    raw_title = str(raw_page.get("title") or "").strip()
    if raw_title:
        return raw_title[:80]
    return f"第 {page_no} 页"


def _collect_playable_entries(
    material: Material,
    items: Sequence[PageNarration],
    pages: dict[int, dict[str, Any]],
    contents: dict[int, PageContent],
) -> tuple[list[dict[str, Any]], int]:
    """Return ordered currently-valid narrated pages (accepted + fresh audio) and accepted count."""
    by_page = {row.page_no: row for row in items}
    accepted_count = 0
    playable: list[dict[str, Any]] = []
    for page_no in sorted(pages):
        row = by_page.get(page_no)
        if row is not None and row.status == "accepted":
            accepted_count += 1
        current = narration_audio.item_current_audio(material, row, pages, contents)
        if current is None or row is None:
            continue
        key, text_hash = current
        playable.append(
            {
                "page_no": page_no,
                "title": _slide_title(page_no, pages, contents),
                "text": str(row.text or "").strip(),
                "audio_key": key,
                "audio_text_hash": text_hash,
                "audio_seconds": max(1, int(row.audio_seconds or 0) or max(1, round(len(row.text or "") / 4.2))),
            }
        )
    return playable, accepted_count


def compute_video_fingerprint(
    material: Material,
    playable: Sequence[dict[str, Any]],
    *,
    include_subtitles: bool,
) -> str:
    """Hash PDF source, subtitle mode, and ordered page audio identities to detect stale exports."""
    payload = {
        "v": 4 if include_subtitles else 3,
        "pdf_key": narration_render.source_key(material) or "",
        "include_subtitles": bool(include_subtitles),
        "pages": [
            {
                "page_no": int(entry["page_no"]),
                "audio_key": str(entry["audio_key"]),
                "audio_text_hash": str(entry["audio_text_hash"]),
            }
            for entry in playable
        ],
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _wrap_subtitle_lines(text: str, max_units: float = 28.0) -> list[str]:
    """Wrap CJK/Latin caption text into balanced lines using visual width units."""
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if not clean:
        return []
    lines: list[str] = []
    buf: list[str] = []
    width = 0.0
    for ch in clean:
        w = 0.55 if ord(ch) < 128 else 1.0
        if width + w > max_units and buf:
            lines.append("".join(buf).strip())
            buf = [ch]
            width = w
        else:
            buf.append(ch)
            width += w
    if buf:
        tail = "".join(buf).strip()
        if tail:
            lines.append(tail)
    return lines


def split_subtitle_cues(text: str, duration: float, *, tail_pause: float = PAGE_TAIL_PAUSE_SECONDS) -> list[tuple[str, float]]:
    """Split spoken text into timed 1–2 line subtitle cues summing exactly to `duration`."""
    total_dur = max(0.5, float(duration))
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if not clean:
        return [("", total_dur)]

    raw_sentences = [seg.strip() for seg in _SUBTITLE_SPLIT_RE.split(clean) if seg.strip()]
    if not raw_sentences:
        return [("", total_dur)]

    # Merge very short trailing/leading fragments and split overly long sentences into 2-line chunks.
    merged: list[str] = []
    for seg in raw_sentences:
        if merged and len(merged[-1]) < 10 and len(merged[-1]) + len(seg) <= 46:
            merged[-1] = f"{merged[-1]} {seg}"
        else:
            merged.append(seg)

    chunks: list[str] = []
    for seg in merged:
        wrapped = _wrap_subtitle_lines(seg, max_units=26.0)
        for i in range(0, len(wrapped), 2):
            pair = "\n".join(wrapped[i : i + 2]).strip()
            if pair:
                chunks.append(pair)

    if not chunks:
        return [("", total_dur)]

    speech_dur = max(0.4, total_dur - min(tail_pause, total_dur * 0.25))
    weights = [max(4, len(chunk.replace("\n", ""))) for chunk in chunks]
    total_weight = sum(weights)
    cues: list[tuple[str, float]] = []
    elapsed = 0.0
    for idx, (chunk, w) in enumerate(zip(chunks, weights, strict=True)):
        if idx == len(chunks) - 1:
            cue_dur = max(0.3, total_dur - elapsed)
        else:
            cue_dur = max(0.45, round(speech_dur * (w / total_weight), 3))
            remaining_min = 0.35 * (len(chunks) - 1 - idx)
            if elapsed + cue_dur > total_dur - remaining_min:
                cue_dur = max(0.3, (total_dur - elapsed - remaining_min))
        cues.append((chunk, round(cue_dur, 3)))
        elapsed += cue_dur

    # Adjust final cue so total duration matches audio duration to millisecond precision.
    drift = round(total_dur - sum(d for _, d in cues), 3)
    if cues and abs(drift) > 0.001:
        last_text, last_dur = cues[-1]
        cues[-1] = (last_text, max(0.25, round(last_dur + drift, 3)))
    return cues


def _format_srt_time(seconds: float) -> str:
    ms_total = max(0, round(seconds * 1000))
    hours, rem = divmod(ms_total, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def build_srt_content(chapters_meta: Sequence[dict[str, Any]]) -> str:
    """Build standard UTF-8 SRT subtitles aligned to each slide chapter's start/end timing."""
    blocks: list[str] = []
    seq = 1
    for chapter in chapters_meta:
        start = float(chapter.get("start_sec") or 0.0)
        end = float(chapter.get("end_sec") or start)
        dur = max(0.5, end - start)
        text = str(chapter.get("text") or "").strip()
        if not text:
            continue
        cursor = start
        for cue_text, cue_dur in split_subtitle_cues(text, dur):
            if not cue_text.strip():
                cursor += cue_dur
                continue
            cue_end = min(end, cursor + cue_dur) if end > cursor else cursor + cue_dur
            blocks.append(
                f"{seq}\n{_format_srt_time(cursor)} --> {_format_srt_time(cue_end)}\n{cue_text}\n"
            )
            seq += 1
            cursor = cue_end
    return "\n".join(blocks).strip() + ("\n" if blocks else "")


def _escape_ffmetadata(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("=", "\\=")
        .replace(";", "\\;")
        .replace("#", "\\#")
        .replace("\r", " ")
        .replace("\n", " ")
    )


def _build_ffmetadata(title: str, chapters_meta: Sequence[dict[str, Any]]) -> str:
    lines = [";FFMETADATA1", f"title={_escape_ffmetadata(title)}"]
    for ch in chapters_meta:
        start_ms = max(0, round(float(ch.get("start_sec") or 0.0) * 1000))
        end_ms = max(start_ms + 100, round(float(ch.get("end_sec") or 0.0) * 1000))
        page_no = int(ch.get("page_no") or 0)
        label = str(ch.get("title") or f"第 {page_no} 页").strip()
        chapter_title = f"P{page_no} {label}" if label and not label.startswith(f"第 {page_no} 页") else f"第 {page_no} 页"
        lines.extend(
            [
                "[CHAPTER]",
                "TIMEBASE=1/1000",
                f"START={start_ms}",
                f"END={end_ms}",
                f"title={_escape_ffmetadata(chapter_title)}",
            ]
        )
    return "\n".join(lines) + "\n"


def _load_thread_font(font_path: str | None, size: int) -> Any:
    """Cache FreeTypeFont instances per worker thread to avoid disk reloads and FreeType races."""
    from PIL import ImageFont

    if not font_path:
        return ImageFont.load_default()
    cache = getattr(_THREAD_FONT_CACHE, "fonts", None)
    if cache is None:
        cache = {}
        _THREAD_FONT_CACHE.fonts = cache
    key = (font_path, size)
    font = cache.get(key)
    if font is None:
        font = ImageFont.truetype(font_path, size)
        cache[key] = font
    return font


def _prepare_slide_canvas(
    slide_source: bytes | Path | None,
    *,
    title: str,
    page_no: int,
    font_path: str | None = None,
    with_captions: bool = False,
) -> Any:
    """Keep the entire slide visible, including code at the bottom of the page."""
    from PIL import Image, ImageDraw

    canvas = Image.new("RGB", (VIDEO_WIDTH, VIDEO_HEIGHT), (15, 23, 42))
    height = VIDEO_HEIGHT - CAPTION_HEIGHT if with_captions else VIDEO_HEIGHT
    if slide_source:
        opened = Image.open(slide_source) if isinstance(slide_source, Path) else Image.open(io.BytesIO(slide_source))
        with opened as raw_img:
            if raw_img.mode in ("RGBA", "LA") or "transparency" in raw_img.info:
                rgba = raw_img.convert("RGBA")
                slide = Image.new("RGB", rgba.size, (255, 255, 255))
                slide.paste(rgba, mask=rgba.split()[3])
            else:
                slide = raw_img.convert("RGB")
            sw, sh = slide.size
            if sw > 0 and sh > 0:
                corners = (slide.getpixel((x, y)) for x in (0, sw - 1) for y in (0, sh - 1))
                if with_captions and all(isinstance(pixel, tuple) and min(pixel) >= 246 for pixel in corners):
                    canvas.paste((255, 255, 255), (0, 0, VIDEO_WIDTH, VIDEO_HEIGHT))
                scale = min(VIDEO_WIDTH / sw, height / sh)
                nw = max(2, round(sw * scale))
                nh = max(2, round(sh * scale))
                resized = slide if (nw == sw and nh == sh) else slide.resize((nw, nh), Image.Resampling.LANCZOS)
                canvas.paste(resized, ((VIDEO_WIDTH - nw) // 2, (height - nh) // 2))
    else:
        draw = ImageDraw.Draw(canvas)
        fallback_font = _load_thread_font(font_path, 42)
        label = f"第 {page_no} 页 · {title}" if title and title != f"第 {page_no} 页" else f"第 {page_no} 页"
        bbox = draw.textbbox((0, 0), label, font=fallback_font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        draw.text(((VIDEO_WIDTH - tw) // 2, (height - th) // 2 - 20), label, fill=(241, 245, 249), font=fallback_font)
    return canvas


def _render_subtitle_on_canvas(
    base_canvas: Any,
    subtitle: str,
    *,
    font_path: str | None = None,
) -> Any:
    """Overlay clean backgroundless outlined subtitles directly onto a copy of base_canvas."""
    from PIL import ImageDraw, ImageStat

    if not subtitle.strip() or not font_path:
        return base_canvas
    lines = [ln.strip() for ln in subtitle.splitlines() if ln.strip()][:2]
    if not lines:
        return base_canvas

    frame = base_canvas.copy()
    draw = ImageDraw.Draw(frame)
    font = _load_thread_font(font_path, 27)
    measure_stroke = 4
    line_metrics = []
    max_w: float = 0
    total_h: float = 0
    line_gap = 8
    for ln in lines:
        bbox = draw.textbbox((0, 0), ln, font=font, stroke_width=measure_stroke)
        w = bbox[2] - bbox[0]
        h = bbox[3] - bbox[1]
        line_metrics.append((ln, w, h, bbox[0], bbox[1]))
        max_w = max(max_w, w)
        total_h += h
    total_h += line_gap * (len(lines) - 1)
    start_y = VIDEO_HEIGHT - CAPTION_HEIGHT + max(0, (CAPTION_HEIGHT - total_h) // 2)
    sample_x0 = int(max(0, (VIDEO_WIDTH - max_w) // 2 - 16))
    sample_x1 = int(min(VIDEO_WIDTH, max(sample_x0 + 1, (VIDEO_WIDTH + max_w) // 2 + 16)))
    sample_y0 = int(max(0, start_y - 8))
    sample_y1 = int(min(VIDEO_HEIGHT, max(sample_y0 + 1, start_y + total_h + 8)))
    avg_luma = ImageStat.Stat(base_canvas.crop((sample_x0, sample_y0, sample_x1, sample_y1)).convert("L")).mean[0]
    if avg_luma >= 140.0:
        text_fill = (17, 24, 39)
        stroke_fill = (255, 255, 255)
        draw_stroke = 4
    else:
        text_fill = (248, 250, 252)
        stroke_fill = (15, 23, 42)
        draw_stroke = 3
    cur_y = start_y
    for ln, w, h, bx, by in line_metrics:
        tx = (VIDEO_WIDTH - w) // 2 - bx
        ty = cur_y - by
        draw.text(
            (tx, ty),
            ln,
            fill=text_fill,
            font=font,
            stroke_width=draw_stroke,
            stroke_fill=stroke_fill,
        )
        cur_y += h + line_gap
    return frame


def compose_slide_frame(
    slide_jpeg: bytes | None,
    *,
    title: str,
    page_no: int,
    subtitle: str = "",
    font_path: str | None = None,
) -> bytes:
    """Compose a 1280x720 HD slide frame with clean backgroundless outlined bottom subtitles."""
    base_canvas = _prepare_slide_canvas(
        slide_jpeg, title=title, page_no=page_no, font_path=font_path, with_captions=bool(subtitle.strip() and font_path),
    )
    frame = _render_subtitle_on_canvas(base_canvas, subtitle, font_path=font_path)
    out = io.BytesIO()
    frame.save(out, format="JPEG", quality=85)
    return out.getvalue()


def _normalize_audio_to_wav(
    ffmpeg_bin: str,
    raw_audio: Path,
    out_wav: Path,
    *,
    tail_pause: float = PAGE_TAIL_PAUSE_SECONDS,
) -> float:
    pad_seconds = max(0.0, float(tail_pause))
    decoded_wav = out_wav.with_name(f"{out_wav.stem}.decoded.wav") if pad_seconds > 0 else out_wav
    command = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(raw_audio),
        "-vn",
        "-ar",
        str(AUDIO_SAMPLE_RATE),
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        str(decoded_wav),
    ]
    try:
        try:
            proc = subprocess.run(
                command,
                capture_output=True,
                text=True,
                timeout=FFMPEG_AUDIO_TIMEOUT_SECONDS,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("音频轨标准化超时") from exc
        if proc.returncode != 0 or not decoded_wav.is_file() or decoded_wav.stat().st_size < 44:
            err = (proc.stderr or "").strip()[:240]
            raise RuntimeError(f"音频解码失败：{err or 'ffmpeg 退出异常'}")
        if pad_seconds > 0:
            with wave.open(str(decoded_wav), "rb") as src, wave.open(str(out_wav), "wb") as dst:
                channels = src.getnchannels() or 1
                sampwidth = src.getsampwidth() or 2
                rate = src.getframerate() or AUDIO_SAMPLE_RATE
                dst.setnchannels(channels)
                dst.setsampwidth(sampwidth)
                dst.setframerate(rate)
                frames = 0
                while True:
                    chunk = src.readframes(16384)
                    if not chunk:
                        break
                    dst.writeframes(chunk)
                    frames += len(chunk) // (channels * sampwidth)
                pad_frames = round(pad_seconds * rate)
                if pad_frames > 0:
                    dst.writeframes(b"\x00" * (pad_frames * channels * sampwidth))
                    frames += pad_frames
            return max(0.5, round(frames / rate, 3))
        with wave.open(str(out_wav), "rb") as handle:
            rate = handle.getframerate() or AUDIO_SAMPLE_RATE
            frames = handle.getnframes()
            return max(0.5, round(frames / rate, 3))
    finally:
        if decoded_wav != out_wav and decoded_wav.exists():
            decoded_wav.unlink(missing_ok=True)


def _concat_wavs(wav_paths: Sequence[Path], out_wav: Path) -> float:
    total_frames = 0
    with wave.open(str(out_wav), "wb") as dst:
        dst.setnchannels(1)
        dst.setsampwidth(2)
        dst.setframerate(AUDIO_SAMPLE_RATE)
        for path in wav_paths:
            with wave.open(str(path), "rb") as src:
                while True:
                    chunk = src.readframes(16384)
                    if not chunk:
                        break
                    dst.writeframes(chunk)
                total_frames += src.getnframes()
    return max(0.5, round(total_frames / AUDIO_SAMPLE_RATE, 3))


def _encode_mp4(
    ffmpeg_bin: str,
    concat_file: Path,
    full_audio_wav: Path,
    metadata_file: Path,
    out_mp4: Path,
) -> None:
    audio_duration: float | None = None
    try:
        with wave.open(str(full_audio_wav), "rb") as handle:
            rate = handle.getframerate() or AUDIO_SAMPLE_RATE
            frames = handle.getnframes()
            if frames > 0 and rate > 0:
                audio_duration = round(frames / rate, 3)
    except (OSError, wave.Error):
        audio_duration = None

    gop_frames = max(VIDEO_FPS, VIDEO_FPS * VIDEO_GOP_SECONDS)
    command = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(concat_file),
        "-i",
        str(full_audio_wav),
        "-i",
        str(metadata_file),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-map_metadata",
        "2",
        "-vf",
        f"fps={VIDEO_FPS}",
        "-c:v",
        "libx264",
        "-profile:v",
        "main",
        "-level",
        "4.0",
        "-preset",
        "superfast",
        "-tune",
        "stillimage",
        "-crf",
        "23",
        "-bf",
        "0",
        "-refs",
        "1",
        "-g",
        str(gop_frames),
        "-keyint_min",
        str(VIDEO_FPS),
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        AUDIO_BITRATE,
        "-ar",
        str(AUDIO_SAMPLE_RATE),
        "-ac",
        "1",
        "-movflags",
        "+faststart",
    ]
    if audio_duration is not None and audio_duration > 0:
        command.extend(["-t", f"{audio_duration:.3f}"])
    else:
        command.append("-shortest")
    command.append(str(out_mp4))
    try:
        proc = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=FFMPEG_MUX_TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("MP4 视频封装超时，请稍后重试") from exc
    if proc.returncode != 0 or not out_mp4.is_file() or out_mp4.stat().st_size <= 0:
        err = (proc.stderr or "").strip()[:300]
        raise RuntimeError(f"MP4 合成失败：{err or 'ffmpeg 编码失败'}")


def synthesize_lecture_mp4(
    *,
    ffmpeg_bin: str,
    render_source: narration_render.RenderSource,
    title: str,
    playable_entries: Sequence[dict[str, Any]],
    include_subtitles: bool,
    output_mp4: Path,
    on_page: Any | None = None,
    on_mux: Any | None = None,
    check_cancel: Any | None = None,
) -> tuple[float, list[dict[str, Any]]]:
    """Render slides + audio in parallel and mux into a fast-start chaptered H.264/AAC MP4."""
    storage = get_storage()
    font_path = find_subtitle_font() if include_subtitles else None
    total = len(playable_entries)
    if total == 0:
        raise RuntimeError("没有可合成的视频页面")

    chapters_meta: list[dict[str, Any]] = []
    concat_lines: list[str] = []
    wav_paths: list[Path] = []
    last_frame_path: Path | None = None
    cursor_sec = 0.0
    max_workers = min(6, max(2, os.cpu_count() or 4), total)
    cancelled_flag = threading.Event()
    use_batch_pdf = (
        getattr(narration_render.render_page, "__module__", "") == narration_render.__name__
        and narration_render.source_key(render_source) is not None
    )

    with tempfile.TemporaryDirectory(prefix="video-build-", dir=storage_root()) as tmp_name:
        tmp = Path(tmp_name)
        slides_dir = tmp / "slides"
        page_nos = [int(entry["page_no"]) for entry in playable_entries]

        if check_cancel is not None:
            check_cancel()
        if on_page is not None:
            on_page(0, total + 1, f"正在并行解码配音与批量渲染课件画面（共 {total} 页）…")

        def _decode_one(idx: int, entry: dict[str, Any]) -> tuple[int, Path, float]:
            if cancelled_flag.is_set():
                return idx, tmp / f"norm_{idx}.wav", 0.5
            page_no = int(entry["page_no"])
            audio_key = str(entry["audio_key"])
            raw_ext = Path(audio_key).suffix or ".mp3"
            raw_audio = tmp / f"raw_{idx:04d}_{page_no}{raw_ext}"
            try:
                storage.copy_to(audio_key, raw_audio)
            except (FileNotFoundError, OSError) as exc:
                raise RuntimeError(f"第 {page_no} 页配音文件缺失，请先重新生成配音") from exc
            norm_wav = tmp / f"norm_{idx:04d}_{page_no}.wav"
            dur = _normalize_audio_to_wav(ffmpeg_bin, raw_audio, norm_wav)
            return idx, norm_wav, dur

        decoded_by_idx: dict[int, tuple[Path, float]] = {}
        batch_slide_paths: dict[int, Path] = {}
        try:
            with ThreadPoolExecutor(max_workers=max_workers + (1 if use_batch_pdf else 0)) as pool:
                pdf_future = (
                    pool.submit(
                        narration_render.render_pages_to_dir,
                        render_source,
                        page_nos,
                        slides_dir,
                        target_width=VIDEO_WIDTH,
                    )
                    if use_batch_pdf
                    else None
                )
                audio_futures = [pool.submit(_decode_one, idx, entry) for idx, entry in enumerate(playable_entries)]
                for fut in as_completed(audio_futures):
                    if check_cancel is not None:
                        check_cancel()
                    idx, norm_wav, dur = fut.result()
                    decoded_by_idx[idx] = (norm_wav, dur)
                if pdf_future is not None:
                    if check_cancel is not None:
                        check_cancel()
                    batch_slide_paths = pdf_future.result()
        except BaseException:
            cancelled_flag.set()
            raise

        def _compose_one(idx: int, entry: dict[str, Any]) -> tuple[int, list[tuple[Path, float]]]:
            if cancelled_flag.is_set():
                return idx, []
            page_no = int(entry["page_no"])
            page_title = str(entry["title"] or f"第 {page_no} 页")
            text = str(entry["text"] or "")
            _, page_dur = decoded_by_idx[idx]
            slide_source: bytes | Path | None = batch_slide_paths.get(page_no)
            if slide_source is None:
                slide_source = narration_render.render_page(render_source, page_no)

            base_canvas = _prepare_slide_canvas(
                slide_source,
                title=page_title,
                page_no=page_no,
                font_path=font_path,
                with_captions=bool(include_subtitles and font_path),
            )
            if include_subtitles and font_path and text:
                cues = split_subtitle_cues(text, page_dur)
            else:
                cues = [("", page_dur)]

            written: list[tuple[Path, float]] = []
            for cue_idx, (cue_text, cue_dur) in enumerate(cues, start=1):
                frame_path = tmp / f"frame_{idx:04d}_{cue_idx:03d}.jpg"
                frame_img = _render_subtitle_on_canvas(
                    base_canvas,
                    cue_text if include_subtitles else "",
                    font_path=font_path,
                )
                frame_img.save(frame_path, format="JPEG", quality=85)
                written.append((frame_path, cue_dur))
            return idx, written

        frames_by_idx: dict[int, list[tuple[Path, float]]] = {}
        completed_pages = 0
        try:
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                compose_futures = [pool.submit(_compose_one, idx, entry) for idx, entry in enumerate(playable_entries)]
                for compose_fut in as_completed(compose_futures):
                    if check_cancel is not None:
                        check_cancel()
                    idx, page_frames = compose_fut.result()
                    frames_by_idx[idx] = page_frames
                    completed_pages += 1
                    if on_page is not None and (completed_pages == total or completed_pages % 4 == 0 or total <= 10):
                        on_page(completed_pages, total + 1, f"已完成 {completed_pages}/{total} 页画面与字幕合成…")
        except BaseException:
            cancelled_flag.set()
            raise

        for idx, entry in enumerate(playable_entries):
            page_no = int(entry["page_no"])
            page_title = str(entry["title"] or f"第 {page_no} 页")
            text = str(entry["text"] or "")
            norm_wav, page_dur = decoded_by_idx[idx]
            wav_paths.append(norm_wav)
            for frame_path, cue_dur in frames_by_idx[idx]:
                escaped = frame_path.as_posix().replace("'", "'\\''")
                concat_lines.append(f"file '{escaped}'")
                concat_lines.append(f"duration {cue_dur:.3f}")
                last_frame_path = frame_path

            start_sec = round(cursor_sec, 3)
            end_sec = round(cursor_sec + page_dur, 3)
            chapters_meta.append(
                {
                    "page_no": page_no,
                    "title": page_title,
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                    "text": text,
                }
            )
            cursor_sec = end_sec

        if last_frame_path is None or not wav_paths:
            raise RuntimeError("没有可合成的视频页面")
        # ffmpeg concat demuxer requires repeating the last file without duration to hold its length.
        escaped_last = last_frame_path.as_posix().replace("'", "'\\''")
        concat_lines.append(f"file '{escaped_last}'")

        if check_cancel is not None:
            check_cancel()
        if on_mux is not None:
            on_mux(total, total + 1, "正在高速封装标准 MP4 视频…")

        concat_file = tmp / "frames.txt"
        concat_file.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")
        full_audio = tmp / "full_audio.wav"
        total_duration = _concat_wavs(wav_paths, full_audio)
        metadata_file = tmp / "chapters.ffmetadata"
        metadata_file.write_text(_build_ffmetadata(title, chapters_meta), encoding="utf-8")

        _encode_mp4(ffmpeg_bin, concat_file, full_audio, metadata_file, output_mp4)
        return total_duration, chapters_meta


def _serialize_export(
    course_id: int,
    material_id: int,
    export: MaterialVideoExport | None,
    *,
    current_fingerprint: str | None,
    include_chapters: bool = True,
) -> dict[str, Any] | None:
    if export is None:
        return None
    stale = bool(current_fingerprint and export.source_fingerprint != current_fingerprint)
    return {
        "ready": True,
        "stale": stale,
        "include_subtitles": bool(export.include_subtitles),
        "page_count": int(export.page_count or 0),
        "total_pages": int(export.total_pages or 0),
        "duration_seconds": int(export.duration_seconds or 0),
        "size_bytes": int(export.size_bytes or 0),
        "chapters": list(export.chapters_meta or []) if include_chapters else [],
        "updated_at": as_utc(export.updated_at).isoformat() if export.updated_at else None,
        "stream_url": f"/api/teacher/courses/{course_id}/course-studio/materials/{material_id}/video/file",
        "download_url": f"/api/teacher/courses/{course_id}/course-studio/materials/{material_id}/video/file?download=1",
        "subtitles_url": f"/api/teacher/courses/{course_id}/course-studio/materials/{material_id}/video/subtitles",
    }


def load_video_state(
    db: Session, course_id: int, material_ids: Sequence[int], *, compact: bool = False,
) -> tuple[dict[int, MaterialVideoExport], dict[int, CourseStudioJob]]:
    """Retrieve exports and only the newest job per deck, regardless of the size of the job history."""
    if not material_ids:
        return {}, {}
    exports = select(MaterialVideoExport).where(
        MaterialVideoExport.course_instance_id == course_id,
        MaterialVideoExport.material_id.in_(material_ids),
    )
    if compact:
        exports = exports.options(defer(MaterialVideoExport.chapters_meta, raiseload=True))
    exports_by_mat = {export.material_id: export for export in db.scalars(exports)}
    order = CourseStudioJob.created_at.desc(), CourseStudioJob.id.desc()
    ranked = select(
        CourseStudioJob.id,
        func.row_number().over(partition_by=CourseStudioJob.scope_key, order_by=order).label("position"),
    ).where(
        CourseStudioJob.course_instance_id == course_id,
        CourseStudioJob.kind == "video_export",
        CourseStudioJob.scope_key.in_([f"video_export:m:{mid}" for mid in material_ids]),
    ).subquery()
    latest = select(CourseStudioJob).join(ranked, ranked.c.id == CourseStudioJob.id).where(
        ranked.c.position == 1, CourseStudioJob.status.in_(("queued", "running", "failed", "interrupted")),
    )
    jobs_by_mat: dict[int, CourseStudioJob] = {}
    for job in db.scalars(latest):
        mid = (job.payload or {}).get("material_id")
        progress = job.progress or {}
        if isinstance(mid, int) and (
            job.status in {"queued", "running"} or not (progress.get("queue_dismissed") or progress.get("retried"))
        ):
            jobs_by_mat[mid] = job
    return exports_by_mat, jobs_by_mat


def deck_video_item(
    course_id: int, mat: Material, chapter_ids: list[int], *, playable: list[dict[str, Any]],
    total_pages: int, accepted_count: int, inserted_count: int, export: MaterialVideoExport | None,
    active_job: CourseStudioJob | None, compact: bool = False,
) -> dict[str, Any]:
    current_fp = (
        compute_video_fingerprint(mat, playable, include_subtitles=bool(export.include_subtitles))
        if playable and export else None
    )
    return {
        "material_id": mat.id,
        "title": mat.title,
        "kind": mat.kind,
        "source_type": "narrated_deck",
        "status": mat.status,
        "chapter_ids": chapter_ids,
        "total_pages": total_pages,
        "playable_pages": len(playable),
        "accepted_pages": accepted_count,
        "inserted_exercise_count": inserted_count,
        "estimated_seconds": sum(int(p["audio_seconds"]) for p in playable),
        "size_bytes": int(export.size_bytes) if export else 0,
        "export": _serialize_export(course_id, mat.id, export, current_fingerprint=current_fp, include_chapters=not compact),
        "active_job": jobs.serialize_job(active_job) if active_job else None,
        "media_url": None,
    }


def list_course_videos(db: Session, user: User, course_id: int) -> dict[str, Any]:
    """Return all course narratable decks and native uploaded videos with MP4 synthesis status."""
    instance_id = teacher_instance_id(db, user, course_id)

    chapters = list(
        db.scalars(
            select(Chapter)
            .where(Chapter.course_instance_id == instance_id, Chapter.deleted_at.is_(None))
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    chapter_order = {ch.id: (ch.order_index, ch.id) for ch in chapters}

    mat_stmt = (
        select(Material)
        .where(
            Material.course_instance_id == instance_id,
            Material.deleted_at.is_(None),
            Material.kind.in_(_VIDEO_HUB_KINDS),
        )
        .order_by(Material.id.asc())
    )
    if user.role != "admin":
        mat_stmt = mat_stmt.where(Material.owner_id.is_(None) | (Material.owner_id == user.id))
    materials = list(db.scalars(mat_stmt))
    mat_ids = [m.id for m in materials]

    links_by_mat: dict[int, list[int]] = defaultdict(list)
    if mat_ids:
        for link in db.scalars(
            select(MaterialChapter)
            .where(MaterialChapter.material_id.in_(mat_ids))
            .order_by(MaterialChapter.order_index, MaterialChapter.chapter_id)
        ):
            if link.chapter_id in chapter_order:
                links_by_mat[link.material_id].append(link.chapter_id)

    narratable_ids = [m.id for m in materials if m.kind in _NARRATABLE_KINDS]
    narrations_by_mat: dict[int, list[PageNarration]] = defaultdict(list)
    contents_by_mat: dict[int, dict[int, PageContent]] = defaultdict(dict)
    exports_by_mat, jobs_by_mat = load_video_state(db, course_id, narratable_ids)
    inserted_counts_by_mat: dict[int, int] = defaultdict(int)

    if narratable_ids:
        for mid, cnt in db.execute(
            select(MaterialInsertedPage.material_id, func.count(MaterialInsertedPage.id))
            .where(
                MaterialInsertedPage.course_instance_id == instance_id,
                MaterialInsertedPage.material_id.in_(narratable_ids),
                MaterialInsertedPage.block_type == "exercise",
            )
            .group_by(MaterialInsertedPage.material_id)
        ):
            inserted_counts_by_mat[int(mid)] = int(cnt or 0)

        for row in db.scalars(
            select(PageNarration)
            .where(PageNarration.material_id.in_(narratable_ids))
            .order_by(PageNarration.material_id, PageNarration.page_no)
        ):
            narrations_by_mat[row.material_id].append(row)

        for crow in db.scalars(
            select(PageContent).where(PageContent.material_id.in_(narratable_ids))
        ):
            contents_by_mat[crow.material_id][crow.page_no] = crow

    items: list[dict[str, Any]] = []
    for mat in materials:
        chapter_ids = links_by_mat.get(mat.id, [])
        if mat.kind == "video":
            content = mat.content or {}
            items.append(
                {
                    "material_id": mat.id,
                    "title": mat.title,
                    "kind": mat.kind,
                    "source_type": "uploaded_video",
                    "status": mat.status,
                    "chapter_ids": chapter_ids,
                    "total_pages": 0,
                    "playable_pages": 0,
                    "accepted_pages": 0,
                    "inserted_exercise_count": 0,
                    "estimated_seconds": 0,
                    "size_bytes": int(content.get("size") or 0),
                    "export": None,
                    "active_job": None,
                    "media_url": f"/api/teacher/courses/{course_id}/materials/{mat.id}/file"
                    if mat.status == "ready" and mat.storage_key
                    else None,
                }
            )
            continue

        pages = narration_repo.page_map(mat)
        playable, accepted_count = _collect_playable_entries(
            mat,
            narrations_by_mat.get(mat.id, []),
            pages,
            contents_by_mat.get(mat.id, {}),
        )
        items.append(deck_video_item(
            course_id, mat, chapter_ids, playable=playable, total_pages=len(pages), accepted_count=accepted_count,
            inserted_count=inserted_counts_by_mat.get(mat.id, 0), export=exports_by_mat.get(mat.id),
            active_job=jobs_by_mat.get(mat.id),
        ))

    def _sort_key(item: dict[str, Any]) -> tuple[int, int, int]:
        cids = item["chapter_ids"]
        if cids and cids[0] in chapter_order:
            return (chapter_order[cids[0]][0], chapter_order[cids[0]][1], int(item["material_id"]))
        return (10**9, 10**9, int(item["material_id"]))

    items.sort(key=_sort_key)
    return {
        "ffmpeg_available": find_ffmpeg() is not None,
        "chapters": [
            {"id": ch.id, "title": ch.title, "order_index": ch.order_index}
            for ch in chapters
        ],
        "items": items,
    }


def _material_first_chapter_id(db: Session, material_id: int) -> int | None:
    return db.scalar(
        select(MaterialChapter.chapter_id)
        .where(MaterialChapter.material_id == material_id)
        .order_by(MaterialChapter.order_index, MaterialChapter.chapter_id)
        .limit(1)
    )


def enqueue_material_video_export(
    db: Session,
    user: User,
    course_id: int,
    material_id: int,
    *,
    include_subtitles: bool = True,
    force: bool = False,
) -> dict[str, Any]:
    """Validate playable narration audio and enqueue async ffmpeg MP4 synthesis."""
    instance_id = teacher_instance_id(db, user, course_id, exclusive=True)
    material = access_teacher_material(db, user, material_id, instance_id=instance_id)
    if material.kind not in _NARRATABLE_KINDS:
        raise HTTPException(422, "仅 PDF 或演示文稿课件支持合成讲解视频")
    if material.status != "ready":
        raise HTTPException(409, "课件尚未就绪，请等待解析完成后再合成视频")
    if find_ffmpeg() is None:
        raise HTTPException(503, "服务器尚未安装 ffmpeg，无法合成 MP4 视频，请先构建含 ffmpeg 的后端镜像")

    pages = narration_repo.page_map(material)
    items = narration_repo.rows(db, material.id)
    contents = narration_repo.content_map(db, material.id)
    playable, _ = _collect_playable_entries(material, items, pages, contents)
    if not playable:
        raise HTTPException(422, "当前课件尚无已确认并完成配音的页面，请先在「章节与课件」完成口播与配音")

    fingerprint = compute_video_fingerprint(material, playable, include_subtitles=include_subtitles)
    existing_export = db.scalar(
        select(MaterialVideoExport).where(MaterialVideoExport.material_id == material.id)
    )
    if (
        not force
        and existing_export is not None
        and existing_export.source_fingerprint == fingerprint
        and _storage_exists(existing_export.storage_key)
    ):
        return {
            "already_current": True,
            "job": None,
            "export": _serialize_export(course_id, material.id, existing_export, current_fingerprint=fingerprint),
        }

    first_chapter_id = _material_first_chapter_id(db, material.id)
    scope_key = f"video_export:m:{material.id}"
    prior_failed = list(
        db.scalars(
            select(CourseStudioJob).where(
                CourseStudioJob.course_instance_id == instance_id,
                CourseStudioJob.kind == "video_export",
                CourseStudioJob.scope_key == scope_key,
                CourseStudioJob.status.in_(("failed", "interrupted")),
            )
        )
    )
    for old_job in prior_failed:
        old_prog = dict(old_job.progress or {})
        if not old_prog.get("retried"):
            old_prog["retried"] = True
            old_job.progress = old_prog

    job = jobs.enqueue_job(
        db,
        course_instance_id=instance_id,
        kind="video_export",
        scope_key=scope_key,
        user=user,
        payload={
            "material_id": material.id,
            "material_title": material.title,
            "chapter_id": first_chapter_id,
            "include_subtitles": bool(include_subtitles),
        },
        total=len(playable) + 1,
        message=f"已加入视频合成队列（共 {len(playable)} 页）",
    )
    return {
        "already_current": False,
        "job": jobs.serialize_job(job),
        "export": _serialize_export(course_id, material.id, existing_export, current_fingerprint=fingerprint),
    }


def enqueue_batch_video_export(
    db: Session,
    user: User,
    course_id: int,
    *,
    material_ids: Sequence[int] | None = None,
    include_subtitles: bool = True,
    force: bool = False,
) -> dict[str, Any]:
    """Batch-enqueue MP4 synthesis for all eligible narrated decks missing an up-to-date MP4."""
    if find_ffmpeg() is None:
        raise HTTPException(503, "服务器尚未安装 ffmpeg，无法合成 MP4 视频，请先构建含 ffmpeg 的后端镜像")
    catalog = list_course_videos(db, user, course_id)
    wanted = set(material_ids) if material_ids else None
    enqueued_jobs: list[dict[str, Any]] = []
    skipped_ready = 0
    skipped_running = 0
    skipped_unready = 0

    for item in catalog["items"]:
        if item["source_type"] != "narrated_deck":
            continue
        mid = int(item["material_id"])
        if wanted is not None and mid not in wanted:
            continue
        if item["status"] != "ready" or item["playable_pages"] <= 0:
            skipped_unready += 1
            continue
        if item["active_job"] and item["active_job"]["status"] in {"queued", "running"}:
            skipped_running += 1
            continue
        export_info = item.get("export")
        if (
            not force
            and export_info
            and export_info.get("ready")
            and not export_info.get("stale")
            and bool(export_info.get("include_subtitles")) == bool(include_subtitles)
        ):
            skipped_ready += 1
            continue
        try:
            res = enqueue_material_video_export(
                db,
                user,
                course_id,
                mid,
                include_subtitles=include_subtitles,
                force=force,
            )
            if res["already_current"]:
                skipped_ready += 1
            elif res["job"] is not None:
                enqueued_jobs.append(res["job"])
        except HTTPException as exc:
            if exc.status_code == 409:
                skipped_running += 1
            elif exc.status_code == 422:
                skipped_unready += 1
            else:
                raise

    return {
        "enqueued": enqueued_jobs,
        "skipped_ready": skipped_ready,
        "skipped_running": skipped_running,
        "skipped_unready": skipped_unready,
    }


def resolve_video_export_file(
    db: Session,
    user: User,
    course_id: int,
    material_id: int,
) -> tuple[str, str]:
    """Verify teacher scope and return `(storage_key, download_filename)` before releasing DB."""
    instance_id = teacher_instance_id(db, user, course_id)
    material = access_teacher_material(db, user, material_id, instance_id=instance_id)
    export = db.scalar(
        select(MaterialVideoExport).where(MaterialVideoExport.material_id == material.id)
    )
    if export is None or not export.storage_key:
        raise HTTPException(404, "该课件尚未合成 MP4 视频，请先点击合成")
    clean_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", (material.title or "").strip()).strip("._ ") or f"material-{material.id}"
    return export.storage_key, f"{clean_title}.mp4"


def export_video_subtitles_srt(
    db: Session,
    user: User,
    course_id: int,
    material_id: int,
) -> tuple[bytes, str]:
    """Generate UTF-8 SRT subtitles matching the synthesized MP4 chapter timestamps."""
    instance_id = teacher_instance_id(db, user, course_id)
    material = access_teacher_material(db, user, material_id, instance_id=instance_id)
    export = db.scalar(
        select(MaterialVideoExport).where(MaterialVideoExport.material_id == material.id)
    )
    if export is None or not export.chapters_meta:
        raise HTTPException(404, "请先合成 MP4 视频后再导出同步字幕")
    srt_text = build_srt_content(export.chapters_meta)
    clean_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", (material.title or "").strip()).strip("._ ") or f"material-{material.id}"
    return srt_text.encode("utf-8-sig"), f"{clean_title}.srt"


def cleanup_material_video_keys(db: Session, material_ids: Sequence[int]) -> list[str]:
    """Collect video export storage keys for materials being deleted so caller can unlink post-commit."""
    if not material_ids:
        return []
    return [
        key
        for key in db.scalars(
            select(MaterialVideoExport.storage_key).where(MaterialVideoExport.material_id.in_(list(material_ids)))
        )
        if key
    ]


def _run_video_export(db: Session, job: CourseStudioJob) -> dict[str, Any]:
    """Background CourseStudioJob handler: render slides + audio and persist MP4 export."""
    payload = job.payload or {}
    material_id = int(payload.get("material_id") or 0)
    include_subtitles = bool(payload.get("include_subtitles", True))
    cancel_checker = jobs.make_cancel_checker(db, job.id)
    cancel_checker()

    ffmpeg_bin = find_ffmpeg()
    if ffmpeg_bin is None:
        raise RuntimeError("服务器尚未安装 ffmpeg，无法合成 MP4 视频")

    material = db.scalar(
        select(Material).where(
            Material.id == material_id,
            Material.course_instance_id == job.course_instance_id,
            Material.deleted_at.is_(None),
        )
    )
    if material is None:
        raise LookupError("课件不存在或已删除")
    if material.status != "ready":
        raise RuntimeError("课件尚未就绪，无法合成视频")

    pages = narration_repo.page_map(material)
    items = narration_repo.rows(db, material.id)
    contents = narration_repo.content_map(db, material.id)
    playable, _ = _collect_playable_entries(material, items, pages, contents)
    if not playable:
        raise RuntimeError("当前课件尚无已确认并完成配音的页面，无法合成视频")

    fingerprint = compute_video_fingerprint(material, playable, include_subtitles=include_subtitles)
    render_source = narration_render.source_descriptor(material)
    material_title = material.title
    total_pages = len(pages)
    requested_by = job.requested_by
    course_instance_id = job.course_instance_id
    # Release DB connection before long-running slide rendering and ffmpeg encoding.
    db.commit()

    storage = get_storage()
    staged_key = video_storage_key(material_id, fingerprint)
    uploaded = False

    def _on_progress(done: int, total: int, msg: str) -> None:
        jobs.update_progress(db, job.id, done=done, total=total, message=msg)

    try:
        with tempfile.TemporaryDirectory(prefix="video-stage-", dir=storage_root()) as stage_dir:
            output_mp4 = Path(stage_dir) / "lecture.mp4"
            total_duration, chapters_meta = synthesize_lecture_mp4(
                ffmpeg_bin=ffmpeg_bin,
                render_source=render_source,
                title=material_title,
                playable_entries=playable,
                include_subtitles=include_subtitles,
                output_mp4=output_mp4,
                on_page=_on_progress,
                on_mux=_on_progress,
                check_cancel=cancel_checker,
            )
            cancel_checker()
            size_bytes = output_mp4.stat().st_size
            storage.put(staged_key, output_mp4)
            uploaded = True

        # Short final transaction to atomically commit metadata and capture superseded key.
        existing = db.scalar(
            select(MaterialVideoExport).where(MaterialVideoExport.material_id == material_id)
        )
        old_key: str | None = None
        if existing is None:
            existing = MaterialVideoExport(
                material_id=material_id,
                course_instance_id=course_instance_id,
                storage_key=staged_key,
                source_fingerprint=fingerprint,
                include_subtitles=include_subtitles,
                page_count=len(playable),
                total_pages=total_pages,
                duration_seconds=max(1, round(total_duration)),
                size_bytes=size_bytes,
                chapters_meta=chapters_meta,
                created_by=requested_by,
            )
            db.add(existing)
        else:
            old_key = existing.storage_key if existing.storage_key != staged_key else None
            existing.storage_key = staged_key
            existing.source_fingerprint = fingerprint
            existing.include_subtitles = include_subtitles
            existing.page_count = len(playable)
            existing.total_pages = total_pages
            existing.duration_seconds = max(1, round(total_duration))
            existing.size_bytes = size_bytes
            existing.chapters_meta = chapters_meta
            existing.created_by = requested_by
            existing.updated_at = now()
        db.commit()
    except BaseException:
        if db.in_transaction():
            db.rollback()
        if uploaded:
            _safe_delete_key(staged_key)
        raise

    if old_key:
        _safe_delete_key(old_key)

    return {
        "material_id": material_id,
        "material_title": material_title,
        "page_count": len(playable),
        "total_pages": total_pages,
        "duration_seconds": max(1, round(total_duration)),
        "size_bytes": size_bytes,
        "include_subtitles": include_subtitles,
    }


def register() -> None:
    """Register video export handler with the Course Studio background worker."""
    jobs.register_handler("video_export", _run_video_export)
