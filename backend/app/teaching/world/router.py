"""World state and movement HTTP routes."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth import current_user
from app.db import get_db
from app.models import User
from app.teaching.world.fixed import world_payload as _world
from app.teaching.world.contracts import ChapterTravelInput, MarketTravelInput, PositionInput, TransitionInput
from app.teaching.world.movement import market_travel as _market_travel
from app.teaching.world.movement import chapter_travel as _chapter_travel
from app.teaching.world.movement import transition as _transition
from app.teaching.world.movement import update_position as _update_position

router = APIRouter(tags=["quests"])


@router.get("/world")
def world(classroom_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    return _world(classroom_id=classroom_id, db=db, user=user)


@router.put("/world/position")
def update_position(body: PositionInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    return _update_position(body=body, db=db, user=user)


@router.post("/world/transition")
def transition(body: TransitionInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    return _transition(body=body, db=db, user=user)


@router.post("/world/chapter-travel")
def chapter_travel(body: ChapterTravelInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]):
    return _chapter_travel(body=body, db=db, user=user)


@router.post("/world/market-travel")
def market_travel(body: MarketTravelInput, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(current_user)]) -> dict[str, Any]:
    return _market_travel(body, db, user)
