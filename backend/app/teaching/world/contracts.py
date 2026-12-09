"""Player position and portal transition request contracts."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.world_config import validate_point


class PositionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    chapter_id: int | None = None
    map_revision: int | None = None
    map_key: str = Field(min_length=1, max_length=40)
    tile_x: int = Field(ge=0)
    tile_y: int = Field(ge=0)
    direction: Literal["up", "down", "left", "right"] = "down"

    @model_validator(mode="after")
    def validate_map_position(self):
        if self.map_key != "town_hub":
            validate_point(self.map_key, self.tile_x, self.tile_y)
        return self


class TransitionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    chapter_id: int | None = None
    map_revision: int | None = None
    portal_id: str = Field(min_length=1, max_length=100)
    source_map_key: str | None = Field(default=None, min_length=1, max_length=40)
    source_tile_x: int | None = Field(default=None, ge=0)
    source_tile_y: int | None = Field(default=None, ge=0)
    source_direction: Literal["up", "down", "left", "right"] | None = None

    @model_validator(mode="after")
    def validate_source_position(self):
        coords = (self.source_map_key, self.source_tile_x, self.source_tile_y)
        if any(value is not None for value in coords):
            if any(value is None for value in coords):
                raise ValueError("起点位置字段不完整")
            if self.source_map_key != "town_hub":
                validate_point(self.source_map_key, self.source_tile_x, self.source_tile_y)
        elif self.source_direction is not None:
            raise ValueError("起点位置字段不完整")
        return self


class ChapterTravelInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    chapter_id: int | None = None
    map_revision: int | None = None
    mode: Literal["statue", "map_teleport", "next_chapter", "prev_chapter"]
    target_chapter_id: int | None = None


class MarketTravelInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    direction: Literal["enter", "return"]
    chapter_id: int | None = None
    map_revision: int | None = None
