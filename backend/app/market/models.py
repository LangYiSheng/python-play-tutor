"""Class-scoped market inventory and accounting records."""
from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Index, String, Text, UniqueConstraint, false, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models import now


class LearnerScope:
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, sort_order=-2)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True, sort_order=-1)


class CurrencyLedger(Base):
    __tablename__ = "currency_ledger"
    __table_args__ = (
        UniqueConstraint("user_id", "classroom_id", "source_type", "source_key", name="uq_currency_source"),
        Index("uq_adoption_chapter", "user_id", "classroom_id", "adoption_chapter", unique=True),
        CheckConstraint("(source_type = 'star_gain' AND amount = 20) OR "
                        "(source_type = 'adoption' AND amount = 10) OR "
                        "(source_type = 'recognition' AND amount = 1) OR "
                        "(source_type = 'featured' AND amount = 30) OR "
                        "(source_type IN ('purchase','code_frame') AND amount < 0)", name="ck_currency_source_amount"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"))
    adoption_chapter: Mapped[int | None]
    source_type: Mapped[str] = mapped_column(String(16))
    source_key: Mapped[str] = mapped_column(String(200))
    amount: Mapped[int]
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class UserMarketItem(LearnerScope, Base):
    __tablename__ = "user_market_items"
    item_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    quantity: Mapped[int] = mapped_column(default=1, server_default="1")


class UserMarketProfile(LearnerScope, Base):
    __tablename__ = "user_market_profiles"
    outfit_id: Mapped[str] = mapped_column(String(64), server_default="outfit_default")
    dye_id: Mapped[str] = mapped_column(String(64), server_default="original")
    pet_id: Mapped[str | None] = mapped_column(String(64))
    pet_name: Mapped[str | None] = mapped_column(String(12))
    title_id: Mapped[str | None] = mapped_column(String(64))
    photo_wall_visible: Mapped[bool] = mapped_column(server_default=false())


class PlayerMarketAnchor(LearnerScope, Base):
    __tablename__ = "player_market_anchors"
    chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id", ondelete="SET NULL"))
    map_revision: Mapped[int | None] = mapped_column(default=None)
    map_key: Mapped[str] = mapped_column(String(40))
    tile_x: Mapped[int]
    tile_y: Mapped[int]
    direction: Mapped[str] = mapped_column(String(8))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class CottagePlacement(LearnerScope, Base):
    __tablename__ = "cottage_placements"
    slot: Mapped[str] = mapped_column(String(40), primary_key=True)
    item_id: Mapped[str] = mapped_column(String(64))


class CottageLayout(LearnerScope, Base):
    __tablename__ = "cottage_layouts"
    version: Mapped[int] = mapped_column(default=0, server_default="0")
    items: Mapped[list[dict]] = mapped_column(JSON, default=list, server_default="[]")
    preset_key: Mapped[str | None] = mapped_column(String(40))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, server_default=func.now())


class CottageCodeFrame(LearnerScope, Base):
    __tablename__ = "cottage_code_frames"
    slot: Mapped[str] = mapped_column(String(40), primary_key=True)
    submission_id: Mapped[str] = mapped_column(ForeignKey("submissions.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(80))
    note: Mapped[str] = mapped_column(String(300), server_default="")
