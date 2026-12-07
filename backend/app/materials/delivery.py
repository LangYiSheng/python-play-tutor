"""Deliver authorized material files, pages and derived assets."""

from __future__ import annotations

import mimetypes
import re
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.materials.access import teacher_material
from app.materials.storage import get_storage
from app.models import User
from app.teacher_scope import teacher_instance_id


def _range_416_headers(size: int) -> dict[str, str]:
    return {
        "Content-Range": f"bytes */{size}",
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }


def byte_range(value: str | None, size: int) -> tuple[int, int, bool]:
    if not value:
        return 0, max(0, size - 1), False
    match = re.fullmatch(r"bytes=(\d{0,20})-(\d{0,20})", value)
    if not match or not any(match.groups()) or size <= 0:
        raise HTTPException(416, "Range 无效", headers=_range_416_headers(size))
    left, right = match.groups()
    try:
        if not left:
            length = int(right)
            if length <= 0:
                raise HTTPException(416, "Range 无效", headers=_range_416_headers(size))
            start, end = max(0, size - length), size - 1
        else:
            start, end = int(left), min(int(right), size - 1) if right else size - 1
    except ValueError as exc:
        raise HTTPException(416, "Range 无效", headers=_range_416_headers(size)) from exc
    if start > end or start >= size:
        raise HTTPException(416, "Range 越界", headers=_range_416_headers(size))
    return start, end, True


def _material_descriptor(item: Any, *, student_view: bool = False) -> tuple[str, str, str]:
    if not item or not item.storage_key:
        raise HTTPException(404, "原媒体文件缺失")
    if item.status != "ready":
        raise HTTPException(409, "资料尚未就绪")
    content = item.content or {}
    if student_view and item.kind == "presentation" and not content.get("preview_key"):
        raise HTTPException(404, "此演示文稿仅提供已提取的页正文")
    key = str(content.get("preview_key") or item.storage_key)
    filename = "material" + Path(key).suffix
    mime = mimetypes.guess_type(key)[0] or "application/octet-stream"
    return key, filename, mime


def _content_disposition(disposition: Literal["inline", "attachment"], filename: str) -> str:
    clean = filename.replace('"', "").replace("\r", "").replace("\n", "").strip() or "file"
    if all(ord(ch) < 128 for ch in clean):
        return f'{disposition}; filename="{clean}"'
    suffix = Path(clean).suffix
    ascii_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(clean).stem).strip("._") or "file"
    ascii_name = f"{ascii_stem}{suffix}" if suffix and all(ord(ch) < 128 for ch in suffix) else ascii_stem
    return f'{disposition}; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(clean)}'


def stream_storage_key(
    key: str,
    request: Request,
    *,
    filename: str,
    media_type: str | None = None,
    missing_detail: str = "媒体文件缺失",
    disposition: Literal["inline", "attachment"] = "inline",
) -> StreamingResponse:
    adapter = get_storage()
    range_header = request.headers.get("range")
    try:
        if hasattr(adapter, "open_range"):
            size, start, end, partial, chunk_iter = adapter.open_range(
                key, lambda total: byte_range(range_header, total)
            )
        else:
            size = adapter.size(key)
            start, end, partial = byte_range(range_header, size)
            chunk_iter = iter(()) if size == 0 else adapter.chunks(key, start, end)
    except (FileNotFoundError, OSError) as exc:
        raise HTTPException(404, missing_detail) from exc
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(0 if size == 0 else end - start + 1),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": _content_disposition(disposition, filename),
    }
    if partial:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    resolved_type = media_type or mimetypes.guess_type(key)[0] or "application/octet-stream"
    return StreamingResponse(
        chunk_iter,
        status_code=206 if partial else 200,
        media_type=resolved_type,
        headers=headers,
    )


def material_file(material_id: int, classroom_id: int, request: Request, user: User, db: Session) -> StreamingResponse:
    from app.course_content.access import authorize_material

    try:
        item = authorize_material(db, user, classroom_id, material_id)
        key, filename, mime = _material_descriptor(item, student_view=True)
    finally:
        if db.in_transaction():
            db.commit()
    return stream_storage_key(key, request, filename=filename, media_type=mime)


def teacher_material_file(
    material_id: int, request: Request, user: User, db: Session, course_id: int | None = None
) -> StreamingResponse:
    try:
        instance_id = teacher_instance_id(db, user, course_id)
        item = teacher_material(db, user, material_id, instance_id=instance_id)
        key, filename, mime = _material_descriptor(item, student_view=False)
    finally:
        if db.in_transaction():
            db.commit()
    return stream_storage_key(key, request, filename=filename, media_type=mime)


def stream_material(item: Any, request: Request) -> StreamingResponse:
    key, filename, mime = _material_descriptor(item, student_view=False)
    return stream_storage_key(key, request, filename=filename, media_type=mime)
