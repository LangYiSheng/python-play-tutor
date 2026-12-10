"""Inspect mounted package directories and copy bounded import snapshots."""

import hashlib
import json
import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, BinaryIO, TypedDict

from app.course_packages.manifest import (
    PackageError,
    PackageLimits,
    media_inventory,
    read_manifest,
    relative_package_path,
)


class UnavailablePackageItem(TypedDict):
    dir_name: str
    reason: str


def _safe_unavailable_reason(exc: Exception, root: Path) -> str:
    """Return a sanitized validation reason without leaking host paths or file contents."""
    if isinstance(exc, PackageError):
        message = str(exc).strip()
        if not message:
            return "未通过格式或清单校验"
        root_markers = {str(root), str(root.resolve()), root.as_posix(), root.resolve().as_posix()}
        if any(marker and marker in message for marker in root_markers):
            return "未通过格式或清单校验"
        return message[:200]
    if isinstance(exc, UnicodeError):
        return "清单或索引文件不是有效的 UTF-8 编码"
    if isinstance(exc, OSError):
        return "无法读取课程包目录或文件"
    return "未通过格式或清单校验"


@contextmanager
def regular_reader(path: Path | str, root: Path | str) -> Iterator[BinaryIO]:
    """Read a regular file within the private exchange tree, rejecting links."""
    resolved_path = Path(path).absolute()
    boundary = Path(root).resolve()
    if not resolved_path.is_relative_to(boundary) or not resolved_path.resolve().is_relative_to(boundary):
        raise PackageError("课程包路径越界")
    current = resolved_path
    while current != boundary:
        info = current.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
            raise PackageError("课程包不能使用链接")
        current = current.parent
    before = resolved_path.lstat()
    if not stat.S_ISREG(before.st_mode):
        raise PackageError("课程包文件类型无效")
    descriptor = os.open(
        resolved_path, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    )
    with os.fdopen(descriptor, "rb") as stream:
        opened = os.fstat(stream.fileno())
        if not stat.S_ISREG(opened.st_mode) or (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
            raise PackageError("课程包文件已变化，请刷新")
        yield stream


def package_counts(path: Path, limits: PackageLimits) -> dict[str, int]:
    """Read chapter definitions and question indexes without scanning media."""
    counts: dict[str, int] = {}
    for key, pattern in (("chapter_count", "curriculum/chapters/*/chapter.yaml"), ("question_count", "content/questions/*.jsonl")):
        count = total = 0
        for index, file in enumerate(path.glob(pattern)):
            if index >= limits.files:
                raise PackageError("课程目录条目过多")
            with regular_reader(file, path) as stream:
                raw = stream.read(limits.index_bytes + 1)
            total += len(raw)
            if total > limits.index_bytes:
                raise PackageError("课程目录索引过大")
            count += sum(bool(line.strip()) for line in raw.splitlines()) if key == "question_count" else 1
        counts[key] = count
    return counts


def scan_mounted_catalog_with_reasons(
    root: Path, limits: PackageLimits
) -> tuple[list[dict[str, Any]], list[tuple[Path, str]]]:
    """Scan root-level package directories into valid items and rejected entries with sanitized reasons."""
    items: list[dict[str, Any]] = []
    rejected: list[tuple[Path, str]] = []
    for index, path in enumerate(root.iterdir()):
        if index >= 1000:
            raise PackageError("课程交换目录条目过多，请管理员整理后重试")
        if path.name in {"imports", "exports"} or path.name.startswith(
            (".", "course-preview-", "course-export-", "course-apply-", "course-catalog-")
        ):
            continue
        try:
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
                continue
            relative_package_path(path.name)
            if stat.S_ISDIR(info.st_mode):
                if not (path / "manifest.yaml").exists():
                    continue
                with regular_reader(path / "manifest.yaml", root) as stream:
                    raw = stream.read(limits.manifest_bytes + 1)
                kind = "directory"
            else:
                continue
            if len(raw) > limits.manifest_bytes:
                raise PackageError("课程包清单过大")
            manifest = read_manifest(raw.decode("utf-8-sig"))
            # Directory size is filesystem metadata, not package content; Windows
            # may report 0 or 4096 for the same unchanged directory across reads.
            stamp = json.dumps([path.name, info.st_mtime_ns, hashlib.sha256(raw).hexdigest()])
            key = "mounted-" + hashlib.sha256(stamp.encode()).hexdigest()
            items.append(
                {
                    "key": key,
                    "name": manifest["name"],
                    "package_id": manifest["package_id"],
                    "package_version": manifest["package_version"],
                    "source": "mounted",
                    "path": path,
                    "kind": kind,
                    "directory": path.name,
                    "created_at": manifest.get("exported_at", manifest["created_at"]),
                    "can_delete": manifest.get("origin") == "exported",
                    **package_counts(path, limits),
                }
            )
        except (PackageError, OSError, UnicodeError, ValueError, RuntimeError, NotImplementedError) as exc:
            rejected.append((path, _safe_unavailable_reason(exc, root)))
    return (
        sorted(items, key=lambda item: (str(item["name"]), str(item["key"]))),
        sorted(rejected, key=lambda entry: entry[0].name),
    )


def scan_mounted_catalog(root: Path, limits: PackageLimits) -> tuple[list[dict[str, Any]], list[Path]]:
    """Scan root-level package directories into valid items and rejected entries."""
    items, rejected = scan_mounted_catalog_with_reasons(root, limits)
    return items, [path for path, _ in rejected]


def mounted_catalog_with_unavailable(
    root: Path, limits: PackageLimits
) -> tuple[list[dict[str, Any]], list[UnavailablePackageItem]]:
    """List root-level package directories and sanitized unavailable directory details."""
    items, rejected = scan_mounted_catalog_with_reasons(root, limits)
    if len(items) > 200:
        raise PackageError("可选课程包超过200份，请管理员整理后重试")
    unavailable_items: list[UnavailablePackageItem] = [
        {"dir_name": path.name, "reason": reason} for path, reason in rejected
    ]
    return items, unavailable_items


def mounted_catalog(root: Path, limits: PackageLimits) -> tuple[list[dict[str, Any]], int]:
    """List root-level package directories. Internal staging is private."""
    items, unavailable_items = mounted_catalog_with_unavailable(root, limits)
    return items, len(unavailable_items)


def copy_directory(source: Path | str, destination: Path, root: Path, limits: PackageLimits) -> str:
    """Create a private, bounded copy without compression or following links."""
    source_path = Path(source)
    if not source_path.resolve().is_relative_to(root.resolve()) or source_path.is_symlink():
        raise PackageError("课程包目录越界或使用链接")
    files, _ = media_inventory(source_path, limits)
    destination.mkdir()
    digest = hashlib.sha256()
    for relative, expected in sorted(files.items()):
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        digest.update(relative.encode())
        digest.update(b"\0")
        file_digest = hashlib.sha256()
        with regular_reader(source_path / relative, root) as reader, target.open("xb") as writer:
            size = 0
            while chunk := reader.read(1024 * 1024):
                size += len(chunk)
                if size > expected:
                    raise PackageError("课程包在读取期间发生变化，请重新预览")
                writer.write(chunk)
                file_digest.update(chunk)
        if size != expected:
            raise PackageError("课程包在读取期间发生变化，请重新预览")
        digest.update(file_digest.digest())
    return digest.hexdigest()
