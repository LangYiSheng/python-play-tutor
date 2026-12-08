from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from .auth import as_utc, current_user
from .db import get_db
from .db_locks import lock_learner
from .models import StudentPreference, User, default_keybindings

router = APIRouter(prefix="/student/preferences", tags=["student-preferences"])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(current_user)]
ModuleId = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")]
TutorialVersion = Annotated[int, Field(ge=1)]
Action = Literal[
    "move.up", "move.down", "move.left", "move.right", "move.pace",
    "interact", "journal", "map", "materials", "class",
]
OPTIONAL_ACTIONS = {"map", "materials", "class"}

DEFAULT_ACTION_BINDINGS: dict[str, tuple[str | None, str | None]] = {
    "move.up": ("KeyW", "ArrowUp"),
    "move.down": ("KeyS", "ArrowDown"),
    "move.left": ("KeyA", "ArrowLeft"),
    "move.right": ("KeyD", "ArrowRight"),
    "move.pace": ("ShiftLeft", "ShiftRight"),
    "interact": ("KeyE", None),
    "journal": ("KeyJ", None),
    "map": (None, None),
    "materials": (None, None),
    "class": (None, None),
}

# KeyboardEvent.code values strictly aligned with shared/input/actions.ts ALLOWED_BINDABLE_CODES.
ALLOWED_CODES = {
    *("Key" + letter for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
    *(f"Digit{i}" for i in range(10)),
    *(f"Numpad{i}" for i in range(10)),
    *(f"F{i}" for i in range(13, 25)),
    *"""
    ArrowUp ArrowDown ArrowLeft ArrowRight ShiftLeft ShiftRight
    Backquote Backslash BracketLeft BracketRight Comma Equal IntlBackslash IntlRo IntlYen
    Minus Period Quote Semicolon Slash Delete End Help Home Insert PageDown PageUp
    NumpadAdd NumpadComma NumpadDecimal NumpadDivide NumpadEnter NumpadEqual NumpadMultiply NumpadSubtract
    """.split(),
}


class Binding(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    primary: str | None
    secondary: str | None


class Keybindings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_version: Annotated[int, Field(alias="schema", ge=1, le=1)]
    bindings: dict[Action, Binding]
    pace_mode: Literal["hold", "toggle"]

    @model_validator(mode="after")
    def validate_codes(self):
        used = set()
        for action, (def_primary, def_secondary) in DEFAULT_ACTION_BINDINGS.items():
            binding = self.bindings.get(action)
            primary = binding.primary if binding is not None else def_primary
            secondary = binding.secondary if binding is not None else def_secondary
            if primary is None and action not in OPTIONAL_ACTIONS:
                raise ValueError(f"{action} 需要主键位")
            for code in (primary, secondary):
                if code is None:
                    continue
                if code not in ALLOWED_CODES:
                    raise ValueError("不支持的键码")
                if code in used:
                    raise ValueError(f"{code} 重复绑定")
                used.add(code)
        return self


class PreferencesPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: int | None = None
    keybindings: Keybindings | None = None
    tutorial_versions_upsert: dict[ModuleId, TutorialVersion] | None = None
    tutorial_versions_reset: list[ModuleId] | Literal["all"] | None = None
    tutorials_muted: bool | None = None
    last_seen_release_seq: int | None = Field(default=None, ge=0, le=2_147_483_647)


def snapshot(row: StudentPreference | None) -> dict:
    return {
        "keybindings": row.keybindings if row else default_keybindings(),
        "tutorial_versions": row.tutorial_versions if row else {},
        "tutorials_muted": row.tutorials_muted if row else False,
        "last_seen_release_seq": row.last_seen_release_seq if row else 0,
        "revision": row.revision if row else 0,
        "updated_at": as_utc(row.updated_at).isoformat() if row else None,
    }


@router.get("")
def read_preferences(db: Db, user: Actor):
    return snapshot(db.get(StudentPreference, user.id))


@router.patch("")
def patch_preferences(body: PreferencesPatch, db: Db, user: Actor):
    lock_learner(db, user.id)
    row = db.get(StudentPreference, user.id, populate_existing=True)
    current = snapshot(row)
    if body.expected_revision is not None and body.expected_revision != current["revision"]:
        db.rollback()
        return JSONResponse(status_code=409, content={"detail": "preferences_revision_conflict", "current": current})

    versions = current["tutorial_versions"].copy()
    if body.tutorial_versions_reset == "all":
        versions.clear()
    else:
        for module in body.tutorial_versions_reset or ():
            versions.pop(module, None)
    for module, version in (body.tutorial_versions_upsert or {}).items():
        versions[module] = max(versions.get(module, 0), version)

    values = {
        "keybindings": body.keybindings.model_dump(by_alias=True) if body.keybindings else current["keybindings"],
        "tutorial_versions": versions,
        "tutorials_muted": current["tutorials_muted"] if body.tutorials_muted is None else body.tutorials_muted,
        "last_seen_release_seq": max(current["last_seen_release_seq"], body.last_seen_release_seq or 0),
    }
    if row is None:
        row = StudentPreference(user_id=user.id, **values)
        db.add(row)
    elif any(value != current[key] for key, value in values.items()):
        for key, value in values.items():
            setattr(row, key, value)
        row.revision += 1
    db.flush()
    result = snapshot(row)
    db.commit()
    return result
