"""Teacher preview controls for the current classroom."""
from fastapi import Request

from app.experience.access import guard_teacher_preview
from app.experience.contracts import Actor, Db, DemoPassInput, ResetActivityInput
from app.progress_reset import reset_student_activity_progress
from app.chapter_tasks.override import set_demo_pass, set_stage_override
from app.teaching.world.fixed import world_payload


def set_demo_pass_mode(body: DemoPassInput, request: Request, db: Db, user: Actor):
    guard_teacher_preview(db, user, body.classroom_id, request, mutate=True)
    set_demo_pass(db, user, body.classroom_id, body.enabled)
    set_stage_override(db, user.id, body.classroom_id, None)
    db.flush()
    world = world_payload(db, user, body.classroom_id)
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id, "demo_pass": body.enabled, "world": world}


def reset_activity(body: ResetActivityInput, request: Request, db: Db, user: Actor):
    _, room = guard_teacher_preview(db, user, body.classroom_id, request, mutate=True)
    cleared_scope = {}
    deleted = reset_student_activity_progress(
        db,
        room,
        user.id,
        body.activity_id,
        cleared_scope=cleared_scope,
        clear_question_exposures=True,
    )
    db.flush()
    world = world_payload(db, user, room.id, commit=False)
    db.commit()
    return {"ok": True, "user_id": user.id, "classroom_id": room.id, "activity_id": body.activity_id,
            "deleted": deleted, "cleared_scope": cleared_scope, "world": world}
