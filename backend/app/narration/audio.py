"""Narration audio: one recording per approved page, invalidated when the wording changes.

The container format follows `REBORN_TTS_FORMAT` (default mp3). It is carried in the storage
key, so the streaming endpoints can answer with an honest Content-Type instead of always
claiming `audio/mpeg`.
"""

import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..course_scope import lock_course_content
from ..models import Material, now
from app.materials.storage import get_storage, storage_root
from . import repository, tts
from .contracts import AudioRecord, SpeechSettings
from .models import PageContent, PageNarration

PENDING_DELETES_KEY = repository.PENDING_DELETES_KEY
STAGED_AUDIO_KEYS = repository.STAGED_AUDIO_KEYS
discard_staged_key = repository.discard_staged_key
flush_pending_deletes = repository.flush_pending_deletes
clear_pending_deletes = repository.clear_pending_deletes

MEDIA_TYPES = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "opus": "audio/ogg",
    "flac": "audio/flac",
    "aac": "audio/aac",
    "m4a": "audio/mp4",
}


def _extension(fmt: str | None = None) -> str:
    """Normalise the configured container format; unknown values fall back to mp3.

    DeepSeek can return raw pcm, which the client wraps into a wav container, so the
    stored file is always a playable container.
    """
    value = (fmt or tts.settings()["format"] or "mp3").strip().lower().lstrip(".")
    if value == "pcm":
        return "wav"
    return value if value in MEDIA_TYPES else "mp3"


def media_type(key: str) -> str:
    return MEDIA_TYPES.get(Path(key).suffix.lower().lstrip("."), "audio/mpeg")


def download_name(material_id: int, page_no: int, key: str) -> str:
    return f"narration-{material_id}-{page_no}{Path(key).suffix or '.mp3'}"


def audio_key(
    material_id: int,
    page_no: int,
    text_hash: str,
    fmt: str | None = None,
    voice: str | None = None,
    nonce: str | None = None,
) -> str:
    """The hash in the key makes stale audio unreachable instead of silently reused."""
    voice_suffix = f"-{hashlib.sha256(voice.encode('utf-8')).hexdigest()[:8]}" if voice else ""
    nonce_suffix = f"-{nonce[:8]}" if nonce else ""
    return f"narrations/{material_id}/{page_no}-{text_hash[:16]}{voice_suffix}{nonce_suffix}.{_extension(fmt)}"


def voice_matches(item: PageNarration, target_voice: str, system_voice: str) -> bool:
    """Return True when the stored audio was synthesized with `target_voice`."""
    recorded = item.audio_voice or system_voice
    return recorded == target_voice


def stage_audio_bytes(
    material_id: int,
    page_no: int,
    digest: str,
    payload: bytes,
    stored_format: str,
    *,
    voice: str | None = None,
) -> str:
    """Upload synthesized audio under a unique versioned key outside any DB transaction."""
    key = audio_key(
        material_id,
        page_no,
        digest,
        stored_format,
        voice=voice,
        nonce=uuid4().hex,
    )
    storage = get_storage()
    try:
        with tempfile.TemporaryDirectory(prefix="narr-tts-", dir=storage_root()) as tmp_name:
            local = Path(tmp_name) / f"page.{Path(key).suffix.lstrip('.')}"
            local.write_bytes(payload)
            storage.put(key, local)
    except BaseException:
        discard_staged_key(key)
        raise
    return key


def item_current_audio(
    material: Material,
    item: PageNarration | None,
    pages: dict[int, dict[str, Any]],
    contents: dict[int, PageContent],
) -> tuple[str, str] | None:
    """Pure in-memory check for (storage_key, text_hash) using preloaded maps."""
    if item is None or item.status not in {"accepted"}:
        return None
    if not item.audio_key or not item.audio_text_hash:
        return None
    if item.audio_text_hash != repository.text_hash(item.text):
        return None
    expected = repository.page_narration_hash(material, item.page_no, pages, contents)
    if expected is None or item.page_hash != expected:
        return None
    return item.audio_key, item.audio_text_hash


def current_audio(db: Session, material: Material, page_no: int) -> tuple[str, str] | None:
    """Return (storage key, text hash) only when the audio still matches approved wording."""
    item = repository.row(db, material.id, page_no)
    if item is None or item.status not in {"accepted"}:
        return None
    if not item.audio_key or not item.audio_text_hash:
        return None
    if item.audio_text_hash != repository.text_hash(item.text):
        return None
    pages = repository.page_map(material)
    page = pages.get(page_no)
    if page is None:
        return None
    c_row = repository.content_row(db, material.id, page_no)
    expected = repository.narration_page_hash(material, page_no, str(page.get("text") or ""), c_row)
    if item.page_hash != expected:
        return None
    return item.audio_key, item.audio_text_hash


def audio_stream_descriptor(db: Session, material: Material, page_no: int) -> tuple[str, str, str] | None:
    """Verify target page only and return pure (storage_key, filename, media_type) before db.commit()."""
    item, pages, c_row = repository.sync_page_staleness(db, material, page_no)
    contents = {page_no: c_row} if c_row is not None else {}
    current = item_current_audio(material, item, pages, contents)
    if current is None:
        return None
    key, _ = current
    return key, download_name(int(material.id), page_no, key), media_type(key)


def needs_audio(db: Session, material: Material, page_no: int) -> bool:
    return current_audio(db, material, page_no) is None


def prepare_page_tts(
    db: Session,
    material: Material,
    page_no: int,
    *,
    engine_override: SpeechSettings | None = None,
    regenerate_mismatch: bool = False,
    force: bool = False,
) -> tuple[AudioRecord | None, tuple[str, str, SpeechSettings] | None]:
    """主线程校验单页可合成性；返回 (已复用结果, None) 或 (None, (text, digest, engine))。"""
    reason = tts.unavailable_reason(db)
    if reason:
        raise tts.SpeechUnavailable(reason)
    item = repository.row(db, material.id, page_no)
    if item is None:
        raise LookupError("本页还没有讲解")
    if item.status != "accepted":
        raise ValueError("只有老师已接受的讲解才能生成音频")
    if item.page_hash != repository.narration_hash(db, material, page_no):
        raise ValueError("页面已更新，请重新审校讲解")
    if not item.text.strip():
        raise ValueError("讲解为空，无法生成音频")
    base = tts.settings(db)
    engine = engine_override or base
    digest = repository.text_hash(item.text)
    if not force and item.audio_key and item.audio_text_hash == digest:
        if not regenerate_mismatch or voice_matches(item, engine["voice"], base["voice"]):
            return AudioRecord(
                page_no=page_no,
                reused=True,
                key=item.audio_key,
                seconds=item.audio_seconds or _duration_seconds(item.text),
            ), None
    return None, (item.text, digest, engine)


def synthesize_audio_bytes(text: str, engine: SpeechSettings) -> tuple[bytes, str, int]:
    """线程安全的纯 TTS 合成与可选转码；返回 (payload, format, seconds)。"""
    spoken = tts.synthesize(text, settings_override=engine)
    seconds = _duration_seconds(text, spoken, engine["format"])
    payload, stored_format = _stored_audio(spoken, engine["format"])
    return payload, stored_format, seconds


def commit_synthesized_page(
    db: Session,
    material: Material,
    page_no: int,
    digest: str,
    payload: bytes,
    stored_format: str,
    seconds: int,
    *,
    voice: str | None = None,
    model: str | None = None,
    force: bool = False,
    staged_key: str | None = None,
) -> AudioRecord:
    """短事务内校验租约与讲稿指纹并原子切换 audio_key；冲突或异常时立即回收新音频键。"""
    key = staged_key or stage_audio_bytes(
        material.id,
        page_no,
        digest,
        payload,
        stored_format,
        voice=voice,
    )
    staged_list: list[str] = db.info.setdefault(STAGED_AUDIO_KEYS, [])
    if key not in staged_list:
        staged_list.append(key)

    try:
        instance_id = material.course_instance_id
        if instance_id is not None:
            lock_course_content(db, instance_id, exclusive=True)
        locked_material = db.scalar(
            select(Material)
            .where(Material.id == material.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if locked_material is None:
            raise LookupError("资料不存在或已删除")
        repository.ensure_lease(db, locked_material.id)
        item = db.scalar(
            select(PageNarration)
            .where(PageNarration.material_id == locked_material.id, PageNarration.page_no == page_no)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if item is None:
            raise LookupError("本页还没有讲解")
        c_row = db.scalar(
            select(PageContent)
            .where(PageContent.material_id == locked_material.id, PageContent.page_no == page_no)
            .execution_options(populate_existing=True)
        )
        expected_page_hash = repository.narration_page_hash(
            locked_material,
            page_no,
            repository.page_text(locked_material, page_no),
            c_row,
        )
        same_audio = (
            not force
            and bool(item.audio_key)
            and item.audio_text_hash == digest
            and (voice is None or item.audio_voice == voice)
        )
        if (
            item.status != "accepted"
            or same_audio
            or repository.text_hash(item.text) != digest
            or item.page_hash != expected_page_hash
        ):
            raise ValueError("讲解或音频已更新，本次合成未覆盖新内容，请刷新")
        previous = item.audio_key
        if previous and previous != key:
            pending: list[str] = db.info.setdefault(PENDING_DELETES_KEY, [])
            if previous not in pending:
                pending.append(previous)
        item.audio_key = key
        item.audio_text_hash = digest
        item.audio_seconds = seconds
        item.audio_voice = voice
        item.audio_model = model
        item.audio_created_at = now()
        db.flush()
        return AudioRecord(page_no=page_no, reused=False, key=key, seconds=seconds)
    except BaseException:
        if not db.in_nested_transaction():
            rollback_ok = False
            if db.in_transaction():
                try:
                    db.rollback()
                    rollback_ok = True
                except Exception:
                    rollback_ok = False
            else:
                rollback_ok = True
            if rollback_ok:
                tracked: list[str] | None = db.info.get(STAGED_AUDIO_KEYS)
                if tracked and key in tracked:
                    tracked.remove(key)
                discard_staged_key(key)
        raise


def synthesize_page(
    db: Session,
    material: Material,
    page_no: int,
    *,
    engine_override: SpeechSettings | None = None,
    regenerate_mismatch: bool = True,
    force: bool = False,
) -> AudioRecord:
    """Speak one approved page. Refuses unapproved wording instead of speaking a draft."""
    reused, pending = prepare_page_tts(
        db,
        material,
        page_no,
        engine_override=engine_override,
        regenerate_mismatch=regenerate_mismatch,
        force=force,
    )
    repository.ensure_lease(db, material.id)
    material_id = material.id
    db.commit()
    if reused is not None:
        return reused
    assert pending is not None
    text, digest, engine = pending
    payload, stored_format, seconds = synthesize_audio_bytes(text, engine)
    staged_key = stage_audio_bytes(
        material_id,
        page_no,
        digest,
        payload,
        stored_format,
        voice=engine["voice"],
    )
    return commit_synthesized_page(
        db,
        material,
        page_no,
        digest,
        payload,
        stored_format,
        seconds,
        voice=engine["voice"],
        model=engine["model"],
        force=force,
        staged_key=staged_key,
    )


def _stored_audio(audio: bytes, fmt: str | None = None) -> tuple[bytes, str]:
    """Store mp3 when we can encode it, otherwise keep the engine's own container.

    DeepSeek only produces wav/pcm, and a 315-character page is ~2.8MB of wav against
    ~680KB of 96k mono mp3. Transcoding costs about 0.4s per page, so it happens once at
    generation time rather than on every playback.
    """
    engine_format = _extension(fmt)
    if engine_format == "mp3" or not _transcode_enabled():
        return audio, engine_format
    encoded = _to_mp3(audio)
    if encoded is None:
        return audio, engine_format
    return encoded, "mp3"


def _transcode_enabled() -> bool:
    value = (os.getenv("REBORN_TTS_TRANSCODE") or "mp3").strip().lower()
    return value not in {"off", "none", "0", "false"}


def _to_mp3(audio: bytes) -> bytes | None:
    """Return mp3 bytes, or None when no encoder is available (keep the original).

    `lame` is the intended encoder: it only needs wav→mp3 and costs a few MB, while
    ffmpeg drags in hundreds of MB of codec libraries. ffmpeg is still accepted when a
    development machine happens to have it.
    """
    bitrate = (os.getenv("REBORN_TTS_MP3_BITRATE") or "96k").strip()
    ffmpeg = shutil.which("ffmpeg")
    lame = shutil.which("lame")
    if ffmpeg is None and lame is None:
        return None
    try:
        with tempfile.TemporaryDirectory(prefix="narr-mp3-", dir=storage_root()) as tmp_name:
            source = Path(tmp_name) / "source.wav"
            target = Path(tmp_name) / "encoded.mp3"
            source.write_bytes(audio)
            if ffmpeg:
                command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                           "-ac", "1", "-c:a", "libmp3lame", "-b:a", bitrate, str(target)]
            else:
                command = [str(lame), "--silent", "-m", "m", "-b", bitrate.rstrip("kK"),
                           str(source), str(target)]
            subprocess.run(command, check=True, capture_output=True, timeout=180)
            return target.read_bytes()
    except (OSError, subprocess.SubprocessError):
        return None


def _duration_seconds(text: str, data: bytes | None = None, audio_format: str = "") -> int:
    """Prefer the actual duration. Keep estimation available on minimal installations."""
    exact = _wav_seconds(data)
    if not exact and data and audio_format == "mp3":
        exact = _mp3_seconds(data)
    if exact:
        return exact
    return max(1, round(len(text.strip()) / 4.2))


def _mp3_seconds(data: bytes) -> int | None:
    # Streaming TTS may concatenate variable-rate frames without a duration header.
    # Decode only the in-memory audio stream, without granting access to files or URLs.
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None
    try:
        result = subprocess.run(
            [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
             "-protocol_whitelist", "pipe", "-f", "mp3", "-i", "pipe:0", "-map", "0:a:0",
             "-progress", "pipe:1", "-nostats", "-f", "null", "-"],
            input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=12, check=True,
        )
        fields = dict(line.split(b"=", 1) for line in result.stdout.splitlines() if b"=" in line)
        micros = int(fields.get(b"out_time_us", b"0"))
        if fields.get(b"progress") == b"end" and micros > 0:
            return max(1, round(micros / 1_000_000))
    except (OSError, subprocess.SubprocessError, ValueError, OverflowError):
        pass
    return None


def _wav_seconds(data: bytes | None) -> int | None:
    if not data or len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        return None
    position, byte_rate, data_size = 12, 0, 0
    while position + 8 <= len(data):
        chunk_id = data[position:position + 4]
        chunk_size = int.from_bytes(data[position + 4:position + 8], "little")
        body = position + 8
        if chunk_id == b"fmt " and chunk_size >= 12 and body + 12 <= len(data):
            byte_rate = int.from_bytes(data[body + 8:body + 12], "little")
        elif chunk_id == b"data":
            data_size = min(chunk_size, max(0, len(data) - body))
        position = body + chunk_size + (chunk_size & 1)
    if not byte_rate or not data_size:
        return None
    return max(1, round(data_size / byte_rate))
