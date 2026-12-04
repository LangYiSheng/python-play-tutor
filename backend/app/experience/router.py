"""Developer experience HTTP routes and environment gates."""

from fastapi import APIRouter, Request

from app.experience.checkpoints import delete_checkpoint as _delete_checkpoint
from app.experience.checkpoints import preview_restore as _preview_restore
from app.experience.checkpoints import restore_checkpoint as _restore_checkpoint
from app.experience.checkpoints import save_checkpoint as _save_checkpoint
from app.experience.contracts import (
    Actor,
    ChapterInput,
    Db,
    DemoPassInput,
    OpenInput,
    ResetActivityInput,
    ResetChaptersInput,
    RestoreInput,
    SaveInput,
    Scope,
    WarpInput,
)
from app.experience.demo import reset_activity as _reset_activity
from app.experience.demo import set_demo_pass_mode as _set_demo_pass_mode
from app.experience.navigation import open_content as _open_content
from app.experience.navigation import overview as _overview
from app.experience.navigation import reset_chapters as _reset_chapters
from app.experience.navigation import return_to_spawn as _return_to_spawn
from app.experience.navigation import switch_chapter as _switch_chapter
from app.experience.navigation import warp_landmark as _warp_landmark

router = APIRouter(prefix="/experience", tags=["experience tools"])


@router.post("/chapter")
def switch_chapter(body: ChapterInput, request: Request, db: Db, user: Actor):
    return _switch_chapter(body=body, request=request, db=db, user=user)


@router.post("/warp")
def warp_landmark(body: WarpInput, request: Request, db: Db, user: Actor):
    return _warp_landmark(body=body, request=request, db=db, user=user)


@router.post("/reset-chapters")
def reset_chapters(body: ResetChaptersInput, request: Request, db: Db, user: Actor):
    return _reset_chapters(body=body, request=request, db=db, user=user)


@router.get("")
def overview(classroom_id: int, request: Request, db: Db, user: Actor):
    return _overview(classroom_id=classroom_id, request=request, db=db, user=user)


@router.post("/open")
def open_content(body: OpenInput, request: Request, db: Db, user: Actor):
    return _open_content(body=body, request=request, db=db, user=user)


@router.post("/checkpoints")
def save_checkpoint(body: SaveInput, request: Request, db: Db, user: Actor):
    return _save_checkpoint(body=body, request=request, db=db, user=user)


@router.get("/checkpoints/{checkpoint_id}/preview")
def preview_restore(checkpoint_id: str, classroom_id: int, request: Request, db: Db, user: Actor):
    return _preview_restore(checkpoint_id=checkpoint_id, classroom_id=classroom_id, request=request, db=db, user=user)


@router.post("/checkpoints/{checkpoint_id}/restore")
def restore_checkpoint(checkpoint_id: str, body: RestoreInput, request: Request, db: Db, user: Actor):
    return _restore_checkpoint(checkpoint_id=checkpoint_id, body=body, request=request, db=db, user=user)


@router.delete("/checkpoints/{checkpoint_id}")
def delete_checkpoint(checkpoint_id: str, classroom_id: int, request: Request, db: Db, user: Actor):
    return _delete_checkpoint(checkpoint_id=checkpoint_id, classroom_id=classroom_id, request=request, db=db, user=user)


@router.post("/spawn")
def return_to_spawn(body: Scope, request: Request, db: Db, user: Actor):
    return _return_to_spawn(body=body, request=request, db=db, user=user)


@router.post("/demo-pass")
def set_demo_pass_mode(body: DemoPassInput, request: Request, db: Db, user: Actor):
    return _set_demo_pass_mode(body=body, request=request, db=db, user=user)


@router.post("/reset-activity")
def reset_activity(body: ResetActivityInput, request: Request, db: Db, user: Actor):
    return _reset_activity(body=body, request=request, db=db, user=user)
