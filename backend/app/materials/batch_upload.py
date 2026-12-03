"""Batch and ZIP-archive courseware upload into an authorized course."""

from __future__ import annotations

import hashlib
import json
import logging
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.content_relations import set_material_chapters
from app.materials.service import (
    AUTO_CHAPTER_KINDS,
    await_upload_thread,
    cleanup_staged_keys,
    cleanup_upload_tempdirs,
    create_upload_tempdir,
    ensure_chapter_for_material,
    parse_chapter_number,
    spool_upload_file,
)
from app.materials.storage import get_storage
from app.materials.uploads import KINDS, MAX_UPLOAD, UploadValidationError, validate_upload
from app.models import Material, User
from app.teacher_scope import commit_content, new_stable_id, own_course

log = logging.getLogger(__name__)

MAX_BATCH_MATERIALS = 50
MAX_ZIP_ENTRIES = 200
MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024


def _decode_zip_name(info: zipfile.ZipInfo) -> str:
    raw = info.filename
    if info.flag_bits & 0x800:
        return raw
    try:
        raw_bytes = raw.encode("cp437")
    except UnicodeEncodeError:
        return raw
    for encoding in ("utf-8", "gb18030"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw


def _clean_filename(raw: str) -> str:
    normalized = raw.replace("\\", "/").strip()
    parts = [p for p in PurePosixPath(normalized).parts if p not in ("", "/", ".")]
    if not parts or any(p == ".." for p in parts):
        return ""
    if "__MACOSX" in parts:
        return ""
    name = parts[-1].strip()
    if not name or name.startswith(".") or name.startswith("~$") or "/" in name or "\\" in name or ":" in name:
        return ""
    return name[:200]


def _title_from_filename(name: str) -> str:
    stem = Path(name).stem.strip()
    return (stem or name)[:200]


def _store_validated_file(
    db: Session,
    *,
    path: Path,
    filename: str,
    suffix: str,
    size: int,
    sha256_hex: str,
    owner_id: int | None,
    instance_id: int,
    selected_chapters: list[int] | None,
    auto_create_chapter: bool | None = None,
) -> tuple[Material, dict[str, Any] | None]:
    validate_upload(path, suffix)
    key = f"materials/{uuid4().hex}{suffix}"
    get_storage().put(key, path)
    title = _title_from_filename(filename)
    kind = KINDS[suffix]
    material = Material(
        title=title,
        kind=kind,
        owner_id=owner_id,
        course_instance_id=instance_id,
        stable_id=new_stable_id(),
        status="queued",
        error=None,
        storage_key=key,
        content={"filename": filename, "size": size, "sha256": sha256_hex, "pages": []},
    )
    db.add(material)
    db.flush()
    created_chapter: dict[str, Any] | None = None
    target_chapters = selected_chapters
    should_auto_chapter = not target_chapters and (
        auto_create_chapter is True or (auto_create_chapter is None and kind in AUTO_CHAPTER_KINDS)
    )
    if should_auto_chapter:
        chapter, was_created = ensure_chapter_for_material(
            db,
            title=title,
            owner_id=owner_id,
            instance_id=instance_id,
        )
        target_chapters = [chapter.id]
        if was_created:
            created_chapter = {"id": chapter.id, "title": chapter.title, "order_index": chapter.order_index}
    if target_chapters is not None:
        set_material_chapters(db, material.id, target_chapters, required_by_default=material.kind == "pdf")
    return material, created_chapter


def courseware_zip_entries(zipped: zipfile.ZipFile):
    infos = [info for info in zipped.infolist() if not info.is_dir()]
    if len(infos) > MAX_ZIP_ENTRIES:
        return [], f"压缩包内文件过多（超过 {MAX_ZIP_ENTRIES} 个）", False
    entries = [(info, _clean_filename(_decode_zip_name(info))) for info in infos]
    if any(name.lower() == "manifest.yaml" for _, name in entries):
        return [], "完整课程包请通过课程包页面导入", True
    return entries, "", False


def _extract_zip_candidates(
    zip_path: Path,
    tmp_dir: Path,
    *,
    filename: str,
    remaining_slots: int,
) -> tuple[list[tuple[Path, str, str, int, str]], list[dict[str, str]], bool]:
    extracted: list[tuple[Path, str, str, int, str]] = []
    skipped: list[dict[str, str]] = []
    total_bytes = 0

    try:
        zf = zipfile.ZipFile(zip_path)
    except zipfile.BadZipFile:
        skipped.append({"filename": filename, "reason": "压缩包已损坏或不是有效的 ZIP 文件"})
        return extracted, skipped, False

    with zf:
        entries, reason, is_package = courseware_zip_entries(zf)
        if reason:
            return [], [{"filename": filename, "reason": reason}], is_package
        for index, (info, clean_name) in enumerate(entries):
            if not clean_name:
                continue
            suffix = Path(clean_name).suffix.lower()
            if suffix not in KINDS:
                skipped.append({"filename": clean_name, "reason": "不支持此文件类型"})
                continue
            if len(extracted) >= remaining_slots:
                skipped.append({"filename": clean_name, "reason": f"超出单次批量导入上限（{MAX_BATCH_MATERIALS} 份）"})
                continue
            if info.file_size > MAX_UPLOAD:
                skipped.append({"filename": clean_name, "reason": "文件超过单文件大小限制"})
                continue
            out_path = tmp_dir / f"{zip_path.stem}-{index}{suffix}"
            size = 0
            digest = hashlib.sha256()
            try:
                with zf.open(info, "r") as src, out_path.open("wb") as dst:
                    while chunk := src.read(65536):
                        size += len(chunk)
                        total_bytes += len(chunk)
                        if size > MAX_UPLOAD or total_bytes > MAX_ZIP_TOTAL_BYTES:
                            raise ValueError("压缩包解压体积超过限制")
                        digest.update(chunk)
                        dst.write(chunk)
            except RuntimeError:
                out_path.unlink(missing_ok=True)
                skipped.append({"filename": clean_name, "reason": "暂不支持加密压缩包"})
                continue
            except zipfile.BadZipFile:
                out_path.unlink(missing_ok=True)
                skipped.append({"filename": clean_name, "reason": "压缩包内文件已损坏"})
                continue
            except ValueError as exc:
                out_path.unlink(missing_ok=True)
                skipped.append({"filename": clean_name, "reason": str(exc)})
                continue
            if size == 0:
                out_path.unlink(missing_ok=True)
                skipped.append({"filename": clean_name, "reason": "文件为空"})
                continue
            extracted.append((out_path, clean_name, suffix, size, digest.hexdigest()))

    return extracted, skipped, False


def _preflight_batch_upload(
    db: Session,
    user: User,
    course_id: int,
    selected_chapters: list[int] | None,
) -> None:
    from app.curriculum import authoring_chapter
    from app.models import CourseInstance

    try:
        fresh_user = db.get(User, user.id, populate_existing=True) or user
        course = db.get(CourseInstance, course_id, populate_existing=True)
        if course is None:
            raise HTTPException(404, "课程不存在")
        if fresh_user.role != "admin" and course.teacher_id != fresh_user.id:
            raise HTTPException(403, "只能管理自己的课程")
        if selected_chapters is not None:
            for cid in selected_chapters:
                authoring_chapter(db, fresh_user, cid, course.id)
    finally:
        if db.in_transaction():
            db.commit()


def _stage_batch_candidates(
    candidates: list[tuple[int, Path, str, str, int, str]],
    owned_keys: list[str] | None = None,
) -> tuple[list[tuple[str, str, str, int, str]], list[dict[str, str]]]:
    staged: list[tuple[str, str, str, int, str]] = []
    registered_keys: list[str] = []
    skipped: list[dict[str, str]] = []
    storage = get_storage()
    try:
        for _, cand_path, cand_name, cand_suffix, cand_size, cand_hash in candidates:
            try:
                validate_upload(cand_path, cand_suffix)
            except UploadValidationError as exc:
                skipped.append({"filename": cand_name, "reason": str(exc)})
                continue
            key = f"materials/{uuid4().hex}{cand_suffix}"
            registered_keys.append(key)
            if owned_keys is not None:
                owned_keys.append(key)
            storage.put(key, cand_path)
            staged.append((key, cand_name, cand_suffix, cand_size, cand_hash))
    except BaseException:
        cleanup_staged_keys(registered_keys)
        if owned_keys is not None:
            for reg_key in registered_keys:
                if reg_key in owned_keys:
                    owned_keys.remove(reg_key)
        raise
    return staged, skipped


def _commit_batch_upload(
    db: Session,
    *,
    user: User,
    course_id: int,
    staged: list[tuple[str, str, str, int, str]],
    selected_chapters: list[int] | None,
    auto_create_chapter: bool | None,
    commit_state: dict[str, bool],
    owned_keys: list[str] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    from app.curriculum import authoring_chapter

    commit_state["entered"] = True
    commit_attempted = False
    committed = False
    staged_keys = [item[0] for item in staged]
    try:
        fresh_user = db.get(User, user.id, populate_existing=True) or user
        course = own_course(db, fresh_user, course_id, exclusive=True)
        instance_id = course.id
        if selected_chapters is not None:
            for cid in selected_chapters:
                authoring_chapter(db, fresh_user, cid, instance_id)

        created: list[dict[str, Any]] = []
        created_chapters: list[dict[str, Any]] = []
        for key, cand_name, cand_suffix, cand_size, cand_hash in staged:
            title = _title_from_filename(cand_name)
            kind = KINDS[cand_suffix]
            material = Material(
                title=title,
                kind=kind,
                owner_id=course.teacher_id,
                course_instance_id=instance_id,
                stable_id=new_stable_id(),
                status="queued",
                error=None,
                storage_key=key,
                content={"filename": cand_name, "size": cand_size, "sha256": cand_hash, "pages": []},
            )
            db.add(material)
            db.flush()
            target_chapters = selected_chapters
            should_auto_chapter = not target_chapters and (
                auto_create_chapter is True or (auto_create_chapter is None and kind in AUTO_CHAPTER_KINDS)
            )
            if should_auto_chapter:
                chapter, was_created = ensure_chapter_for_material(
                    db,
                    title=title,
                    owner_id=course.teacher_id,
                    instance_id=instance_id,
                )
                target_chapters = [chapter.id]
                if was_created:
                    created_chapters.append(
                        {"id": chapter.id, "title": chapter.title, "order_index": chapter.order_index}
                    )
            if target_chapters is not None:
                set_material_chapters(db, material.id, target_chapters, required_by_default=material.kind == "pdf")
            created.append(
                {
                    "id": material.id,
                    "title": material.title,
                    "kind": material.kind,
                    "status": material.status,
                    "filename": cand_name,
                }
            )
        db.flush()
        commit_attempted = True
        commit_content(db, instance_id)
        committed = True
        if owned_keys is not None:
            owned_keys.clear()
        return created, created_chapters
    except BaseException as exc:
        if owned_keys is not None:
            owned_keys.clear()
        if not committed:
            if not commit_attempted or isinstance(exc, IntegrityError):
                rollback_ok = False
                if db.in_transaction():
                    try:
                        db.rollback()
                        rollback_ok = True
                    except Exception:  # noqa: BLE001
                        rollback_ok = False
                else:
                    rollback_ok = True
                if rollback_ok:
                    cleanup_staged_keys(staged_keys)
                if isinstance(exc, IntegrityError):
                    raise HTTPException(409, "资料同时更新，请刷新后重试") from exc
            else:
                if db.in_transaction():
                    try:
                        db.rollback()
                    except Exception:  # noqa: BLE001
                        pass
                log.warning(
                    "Batch upload commit outcome uncertain for keys %s; preserving staged files",
                    staged_keys,
                )
        raise


async def upload_materials_batch(
    user: User,
    db: Session,
    course_id: int,
    files: list[UploadFile],
    chapter_ids: str | None = None,
    auto_create_chapter: bool | None = None,
) -> dict[str, Any]:
    """Upload one or more courseware files (and auto-extract supported files from .zip archives)."""
    await await_upload_thread(db.commit)
    if not files:
        raise HTTPException(422, "请至少选择一个文件")
    from app.curriculum import validate_id_list

    selected_chapters: list[int] | None = None
    if chapter_ids is not None:
        try:
            selected_chapters = validate_id_list(json.loads(chapter_ids))
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, "chapter_ids 必须是有效的章节ID JSON数组") from exc

    await await_upload_thread(_preflight_batch_upload, db, user, course_id, selected_chapters)

    skipped: list[dict[str, str]] = []
    course_pkg_detected = False
    staged: list[tuple[str, str, str, int, str]] = []
    owned_tempdirs: list[Path] = []
    owned_keys: list[str] = []
    commit_state = {"entered": False}

    try:
        tmp_dir = await await_upload_thread(create_upload_tempdir, "upload-batch-", owned_tempdirs)
        try:
            all_candidates: list[tuple[int, Path, str, str, int, str]] = []
            seq = 0
            for idx, upload in enumerate(files):
                raw_name = upload.filename or ""
                clean_name = _clean_filename(raw_name)
                if not clean_name:
                    skipped.append({"filename": raw_name or f"文件{idx + 1}", "reason": "文件名无效"})
                    continue
                suffix = Path(clean_name).suffix.lower()
                if suffix not in KINDS and suffix != ".zip":
                    skipped.append({"filename": clean_name, "reason": "不支持此文件类型"})
                    continue

                saved_path = tmp_dir / f"raw-{idx}{suffix}"
                max_limit = MAX_ZIP_TOTAL_BYTES if suffix == ".zip" else MAX_UPLOAD
                size, sha256_hex, oversize = await spool_upload_file(upload, saved_path, max_limit)
                if oversize:
                    skipped.append({"filename": clean_name, "reason": "文件超过上传大小限制"})
                    continue
                if size == 0:
                    skipped.append({"filename": clean_name, "reason": "文件为空"})
                    continue

                candidates: list[tuple[Path, str, str, int, str]]
                if suffix == ".zip":
                    remaining = max(0, MAX_BATCH_MATERIALS - len(all_candidates))
                    candidates, zip_skipped, is_pkg = await await_upload_thread(
                        _extract_zip_candidates, saved_path, tmp_dir, filename=clean_name, remaining_slots=remaining
                    )
                    skipped.extend(zip_skipped)
                    course_pkg_detected = course_pkg_detected or is_pkg
                else:
                    if len(all_candidates) >= MAX_BATCH_MATERIALS:
                        skipped.append({"filename": clean_name, "reason": f"超出单次批量导入上限（{MAX_BATCH_MATERIALS} 份）"})
                        continue
                    candidates = [(saved_path, clean_name, suffix, size, sha256_hex)]

                for cand in candidates:
                    all_candidates.append((seq, *cand))
                    seq += 1

            if not selected_chapters:
                # Allocate explicitly numbered chapters (e.g. 第一章 / 第六章) before unnumbered uploads
                # so an unnumbered PPT uploaded earlier in the same batch never steals chapter 1.
                def _candidate_order(item: tuple[int, Path, str, str, int, str]) -> tuple[int, int, int]:
                    orig_seq, _, cand_name, _, _, _ = item
                    num = parse_chapter_number(_title_from_filename(cand_name))
                    return (0, num, orig_seq) if num is not None else (1, 0, orig_seq)

                all_candidates.sort(key=_candidate_order)

            staged, val_skipped = await await_upload_thread(_stage_batch_candidates, all_candidates, owned_keys)
            skipped.extend(val_skipped)
        finally:
            if owned_tempdirs:
                await await_upload_thread(cleanup_upload_tempdirs, owned_tempdirs)

        if not staged:
            if course_pkg_detected:
                raise HTTPException(
                    422,
                    "检测到压缩包内含 manifest.yaml（完整课程包），请解压放入课程交换目录并在「课程包」页面导入。",
                )
            detail = skipped[0]["reason"] if skipped else "未找到可导入的课件文件"
            raise HTTPException(422, f"未能导入任何资料：{detail}")

        created, created_chapters = await await_upload_thread(
            _commit_batch_upload,
            db,
            user=user,
            course_id=course_id,
            staged=staged,
            selected_chapters=selected_chapters,
            auto_create_chapter=auto_create_chapter,
            commit_state=commit_state,
            owned_keys=owned_keys,
        )
        return {"created": created, "skipped": skipped, "created_chapters": created_chapters}
    finally:
        if owned_tempdirs:
            await await_upload_thread(cleanup_upload_tempdirs, owned_tempdirs)
        if owned_keys and not commit_state["entered"]:
            leftover = list(owned_keys)
            owned_keys.clear()
            await await_upload_thread(cleanup_staged_keys, leftover)
