"""Student market and classroom photo wall routes."""
from collections import Counter
from typing import Annotated, Any, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy.orm import Session

from app import assistant_settings
from app.auth import current_user
from app.course_content.access import authorize_classroom
from app.db import get_db
from app.market import service
from app.market.catalog import CATALOG
from app.market.models import CottageCodeFrame, UserMarketProfile
from app.market.pet_name import moderate_pet_name, parse_pet_name
from app.models import User
from app.teaching.world.fixed import ChapterWorld, load_chapter_world, resolve_chapter_world

router = APIRouter(prefix="/market", tags=["market"])
Database = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(current_user)]
Key = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Slot = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
FrameSlot = Literal["frame_1", "frame_2", "frame_3"]
StudentSearch = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]


class ClassroomInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int


class PurchaseInput(ClassroomInput):
    item_id: str
    idempotency_key: Key


class PurchaseLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_id: str
    count: int = Field(strict=True, ge=1, le=6)


class BatchInput(ClassroomInput):
    items: list[PurchaseLine] = Field(min_length=1, max_length=40)
    idempotency_key: Key


class LayoutItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_id: str
    variant: str | None = None
    x: int = Field(strict=True)
    y: int = Field(strict=True)


class LayoutInput(ClassroomInput):
    version: int = Field(strict=True, ge=0)
    preset_key: str | None = Field(default=None, max_length=40)
    items: list[LayoutItem] = Field(max_length=40)


class AppearanceInput(ClassroomInput):
    outfit_id: str | None = None
    dye_id: str | None = None
    pet_id: str | None = None
    pet_name_statement: str | None = Field(default=None, max_length=512)
    title_id: str | None = None
    photo_wall_visible: bool | None = None

    @field_validator("pet_name_statement")
    @classmethod
    def require_statement(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("请输入给 name 赋值的语句")
        return value


class PlaceInput(ClassroomInput):
    slot: Slot
    item_id: str | None


class FrameInput(ClassroomInput):
    slot: FrameSlot
    submission_id: str
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    note: str | None = Field(default=None, max_length=300)
    idempotency_key: Key


def learner(db: Session, user: User, classroom_id: int) -> ChapterWorld:
    if user.role != "student":
        raise HTTPException(403, "请使用学生或教师体验身份进入松荫集")
    return cast(ChapterWorld, load_chapter_world(db, user, classroom_id))


def finish(state: ChapterWorld) -> dict[str, Any]:
    payload = service.market_state(state)
    state.db.commit()
    return payload


@router.get("/state")
def state(classroom_id: int, db: Database, user: Viewer) -> dict[str, Any]:
    return finish(learner(db, user, classroom_id))


@router.post("/purchase")
def purchase(body: PurchaseInput, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, body.classroom_id)
    service.purchase(state, body.item_id, body.idempotency_key)
    return dict(finish(state), item_id=body.item_id)


@router.post("/appearance")
def appearance(body: AppearanceInput, db: Database, user: Viewer) -> dict[str, Any]:
    fields = body.model_dump(exclude_unset=True, exclude={"classroom_id"})
    if "pet_name_statement" in fields:
        if user.role != "student":
            raise HTTPException(403, "请使用学生或教师体验身份进入松荫集")
        parsed_name = parse_pet_name(fields["pet_name_statement"])
        room = authorize_classroom(db, user, body.classroom_id)
        preview_state = resolve_chapter_world(db, user, room, None)
        service.require_unlocked(preview_state)
        profile = db.get(UserMarketProfile, (user.id, room.id))
        target_pet = fields["pet_id"] if "pet_id" in fields else (profile.pet_id if profile else None)
        if not target_pet:
            raise HTTPException(422, "请先选一只伴宠")
        if "pet_id" in fields and (
            target_pet not in service.owned_items(preview_state)
            or not any(item["id"] == target_pet for item in CATALOG["pets"])
        ):
            raise HTTPException(422, "请先选用已拥有的对应商品")
        if profile is None or profile.pet_name != parsed_name:
            # Release any read transaction before the outbound moderation request.
            from ..model_catalog import assistant_config
            config = assistant_config(db, assistant_settings.configuration(db), "pet")
            db.rollback()
            moderate_pet_name(parsed_name, config)
        fields.pop("pet_name_statement")
        fields["pet_name"] = parsed_name
    state = learner(db, user, body.classroom_id)
    service.change_appearance(state, fields)
    return finish(state)


@router.post("/purchase-batch")
def purchase_batch(body: BatchInput, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, body.classroom_id)
    counts: Counter[str] = Counter()
    for item in body.items:
        counts[item.item_id] += item.count
    service.buy_items(state, counts, body.idempotency_key, batch=True)
    return finish(state)


@router.get("/cottage/layout")
def cottage_layout(classroom_id: int, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, classroom_id)
    service.require_unlocked(state)
    return service.layout_payload(state)


@router.put("/cottage/layout")
def update_layout(body: LayoutInput, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, body.classroom_id)
    service.save_layout(state, body.version, body.preset_key, [item.model_dump() for item in body.items])
    result = service.layout_payload(state)
    db.commit()
    return result


@router.post("/cottage/place")
def place(body: PlaceInput, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, body.classroom_id)
    service.place(state, body.slot, body.item_id)
    payload = service.cottage_decor_response(state)
    db.commit()
    return payload


@router.get("/cottage/eligible-codes")
def eligible_codes(
    classroom_id: int,
    db: Database,
    user: Viewer,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=50)] = 12,
    q: StudentSearch = "",
) -> dict[str, Any]:
    state = learner(db, user, classroom_id)
    service.require_unlocked(state)
    return service.eligible_codes_page(
        db,
        user.id,
        classroom_id,
        page=page,
        page_size=page_size,
        q=q,
    )


@router.post("/cottage/frame-code")
def frame_code(body: FrameInput, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, body.classroom_id)
    service.frame_code(state, body.slot, body.submission_id, body.title, body.note or "", body.idempotency_key)
    payload = service.cottage_decor_response(state, include_wallet=True)
    db.commit()
    return payload


@router.delete("/cottage/frame-code")
def remove_frame(classroom_id: int, slot: FrameSlot, db: Database, user: Viewer) -> dict[str, Any]:
    state = learner(db, user, classroom_id)
    service.require_unlocked(state)
    row = db.get(CottageCodeFrame, (user.id, classroom_id, slot))
    if row:
        db.delete(row)
        db.flush()
    payload = service.cottage_decor_response(state)
    db.commit()
    return payload


@router.get("/bounties")
def bounties(classroom_id: int, db: Database, user: Viewer) -> dict[str, Any]:
    return {"classroom_id": classroom_id, "items": service.bounties(learner(db, user, classroom_id))}


@router.get("/star-ranking")
def star_ranking(classroom_id: int, db: Database, user: Viewer, page: Annotated[int, Query(ge=1)] = 1,
                 page_size: Annotated[int, Query(ge=1, le=50)] = 20, q: StudentSearch = "") -> dict[str, Any]:
    return service.star_ranking(load_chapter_world(db, user, classroom_id), page=page, page_size=page_size, q=q)


@router.get("/photo-wall")
def photo_wall(classroom_id: int, db: Database, user: Viewer, page: Annotated[int, Query(ge=1)] = 1,
               page_size: Annotated[int, Query(ge=1, le=48)] = 16, q: StudentSearch = "",
               wall_filter: Annotated[Literal["all", "with_pet", "with_title"], Query(alias="filter")] = "all",
               seed: Annotated[int | None, Query(gt=0)] = None) -> dict[str, Any]:
    authorize_classroom(db, user, classroom_id)
    return service.photo_wall(db, classroom_id, user, page=page, page_size=page_size, q=q, wall_filter=wall_filter, seed=seed)
