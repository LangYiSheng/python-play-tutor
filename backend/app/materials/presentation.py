"""Present material metadata and authenticated delivery links."""

from math import isfinite
import re

from sqlalchemy import select

from app.content_relations import material_chapter_ids

_PLACEHOLDER_PAGE_TITLE_RE = re.compile(r"^第\s*\d+\s*页$")


def _resolved_page_title(raw_title: object, digest_row: object | None) -> str:
    base = str(raw_title or "").strip()
    if digest_row is None or getattr(digest_row, "status", None) == "stale":
        return base
    cand = str(getattr(digest_row, "title", "") or "").strip()
    if not cand or _PLACEHOLDER_PAGE_TITLE_RE.fullmatch(cand):
        return base
    if getattr(digest_row, "source", None) == "teacher":
        return cand
    if not base or _PLACEHOLDER_PAGE_TITLE_RE.fullmatch(base):
        return cand
    return base


def embeddable_media(material):
    return bool(material.storage_key and material.status == "ready" and (
        material.kind != "presentation" or material.content.get("preview_key")
    ))


def authoring_page_text(page):
    text = str(page.get("text") or "")
    notes = page.get("speaker_notes")
    if notes:
        return "\n\n".join(filter(None, (text, f"[讲者备注]\n{notes}")))[:40000]
    return text


def material_payload(db, material, *, chapter_ids=None, include_notes=False):
    chapters = material_chapter_ids(db, material.id) if chapter_ids is None else chapter_ids
    duration = material.content.get("duration_seconds")
    if material.kind != "video" or type(duration) not in (int, float) or (type(duration) is float and not isfinite(duration)) or duration <= 0:
        duration = None
    raw_pages = material.content.get("pages", [])
    digests = {}
    if raw_pages and material.kind != "video" and getattr(material, "id", None) is not None:
        from app.narration.models import PageContent

        digests = {
            row.page_no: row
            for row in db.scalars(select(PageContent).where(PageContent.material_id == material.id))
        }
    pages = []
    for page in raw_pages:
        if not isinstance(page, dict):
            pages.append(page)
            continue
        p_no = page.get("page_no") or page.get("id")
        digest_row = digests.get(p_no) if isinstance(p_no, int) else None
        if digest_row is not None:
            from app.narration.repository import original_page

            text, digest_row = original_page(material, page, digest_row)
            # 仍可用当前整理标题替换占位页名。学生端只同步已确认的整理正文。
            if digest_row and (include_notes or digest_row.status == "accepted"):
                page = {**page, "text": text}
        title = _resolved_page_title(page.get("title"), digest_row)
        if material.kind == "presentation":
            pages.append(
                {
                    **{key: value for key, value in page.items() if key != "speaker_notes"},
                    **({"title": title} if title else {}),
                    "text": authoring_page_text(page) if include_notes else page.get("text", ""),
                }
            )
        elif title and title != page.get("title"):
            pages.append({**page, "title": title})
        else:
            pages.append(page)
    return {
        "id": material.id,
        "title": material.title,
        "kind": material.kind,
        "chapter_id": chapters[0] if chapters else None,
        "chapter_ids": chapters,
        "status": material.status,
        "pages": pages,
        "notice": material.content.get("notice"),
        "media_url": f"/api/materials/{material.id}/file" if embeddable_media(material) else None,
        "error": material.error,
        "duration_seconds": duration,
    }
