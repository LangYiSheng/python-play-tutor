"""Administrative assistant budgets, separate from the model connection editor."""

import os
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import assistant_settings
from .auth import require_admin
from .db import get_db
from .integration_models import AssistantModelSettings
from .models import User

router = APIRouter(prefix="/assistant", tags=["service-settings"])
Database = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_admin)]
DAILY_ID = 6
FIELDS = (*assistant_settings.DEFAULTS, "user_daily_requests")


class Daily(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    user_daily_tokens: int = Field(ge=0, le=1_000_000_000)
    class_daily_tokens: int = Field(ge=0, le=1_000_000_000)
    class_daily_requests: int = Field(ge=0, le=10_000_000)


class Update(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    revision: int = Field(ge=0)
    model_revision: int = Field(ge=0)
    daily: Daily
    limits: dict[str, int | bool]


def daily_caps(db: Session) -> dict[str, int]:
    row = db.get(AssistantModelSettings, DAILY_ID)
    if row:
        return dict(row.configuration)
    return {
        "user_daily_tokens": int(os.getenv("REBORN_AI_USER_DAILY_TOKENS", "120000")),
        "class_daily_tokens": int(os.getenv("REBORN_AI_CLASS_DAILY_TOKENS", "1200000")),
        "class_daily_requests": int(os.getenv("REBORN_AI_CLASS_DAILY_REQUESTS", "100")),
    }


@router.get("")
def read_limits(db: Database, user: Admin) -> dict:
    model = assistant_settings.read_model(db, user)
    row = db.get(AssistantModelSettings, DAILY_ID)
    return {
        "revision": row.revision if row else 0, "model_revision": model["revision"],
        "daily": daily_caps(db), "limits": {k: model[k] for k in FIELDS},
    }


@router.put("")
def save_limits(body: Update, db: Database, user: Admin) -> dict:
    db.scalar(select(User).where(User.role == "admin").order_by(User.id).limit(1).with_for_update())
    row = db.get(AssistantModelSettings, DAILY_ID, with_for_update=True)
    current = read_limits(db, user)
    if body.revision != current["revision"] or body.model_revision != current["model_revision"]:
        raise HTTPException(409, "助教设置已更新，请重新打开后再保存")
    if set(body.limits) != set(FIELDS) or any(type(v) is not (bool if k == "enabled" else int) for k, v in body.limits.items()):
        raise HTTPException(422, "请检查助教限额字段")
    if body.daily.model_dump() != current["daily"]:
        if row is None:
            row = AssistantModelSettings(id=DAILY_ID)
            db.add(row)
        row.configuration = body.daily.model_dump()
        row.revision = body.revision + 1
    if body.limits != current["limits"]:
        # Reuse the connection's existing validation and revision lock. Connection
        # fields are read here, never accepted from the budget editor.
        base = assistant_settings.configuration(db, include_key=False)
        try:
            updated = assistant_settings.ModelInput.model_validate({**base, **body.limits, "expected_revision": body.model_revision})
        except ValidationError:
            raise HTTPException(422, "请检查数值范围。压缩阈值、输出上限与 2048 Token 的预留之和须小于上下文上限，单次预算不得小于上下文。") from None
        assistant_settings.save_model(updated, db, user)
    else:
        db.commit()
    return read_limits(db, user)
