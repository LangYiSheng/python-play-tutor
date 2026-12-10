"""Delete shared exported packages without touching imported classroom content."""

from typing import TypedDict

from sqlalchemy.orm import Session

from app.course_packages.manifest import PackageError
from app.models import User


class DeleteResult(TypedDict):
    deleted: bool
    directory: str


class CleanupUnavailableResult(TypedDict):
    removed: int
    directories: list[str]
    failed: int


def delete_export(course_id: int | None, package_key: str, db: Session, user: User) -> DeleteResult:
    from fastapi import HTTPException

    from app.course_packages.service import selected_package
    from app.course_exchange_models import CourseExport
    from app.course_packages.cleanup import exchange_guard, remove_scratch
    from app.course_packages.paths import exchange_root
    from app.teacher_scope import own_course

    if course_id is not None:
        own_course(db, user, course_id)
    root = exchange_root()
    with exchange_guard(root):
        try:
            item = selected_package(db, user, package_key)
            if not item["can_delete"]:
                raise HTTPException(403, "无权删除此课程包")
            # Reject every link/junction before removal; learner and import staging are separate.
            remove_scratch(root, item["path"])
            owner = db.get(CourseExport, item["directory"])
            if owner is not None:
                db.delete(owner)
                db.commit()
            return {"deleted": True, "directory": item["directory"]}
        except (OSError, PackageError) as exc:
            raise HTTPException(422, "课程包删除失败，请刷新列表后重试") from exc


def cleanup_unavailable_packages(db: Session, user: User) -> CleanupUnavailableResult:
    import logging

    from fastapi import HTTPException

    from app.course_exchange_models import CourseExport
    from app.course_packages.catalog import scan_mounted_catalog
    from app.course_packages.cleanup import exchange_guard, remove_scratch
    from app.course_packages.contracts import LIMITS
    from app.course_packages.paths import exchange_root

    if user.role != "admin":
        raise HTTPException(403, "需要管理员权限")
    root = exchange_root().resolve()
    removed: list[str] = []
    failed = 0
    dirty = False
    with exchange_guard(root):
        try:
            _, rejected = scan_mounted_catalog(root, LIMITS)
        except (OSError, PackageError) as exc:
            raise HTTPException(
                422,
                str(exc) if isinstance(exc, PackageError) else "无法读取课程交换目录，请稍后重试",
            ) from exc
        for path in rejected:
            try:
                # Reject every link/junction and out-of-root path before removal.
                remove_scratch(root, path)
            except OSError:
                failed += 1
                logging.getLogger(__name__).warning(
                    "Failed to clean unavailable exchange entry: %s",
                    path.name,
                    exc_info=True,
                )
                continue
            removed.append(path.name)
            owner = db.get(CourseExport, path.name)
            if owner is not None:
                db.delete(owner)
                dirty = True
        if dirty:
            db.commit()
    return {"removed": len(removed), "directories": removed, "failed": failed}
