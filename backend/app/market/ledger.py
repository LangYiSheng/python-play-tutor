"""Currency ledger and star-coin accounting shared by progression and market."""
from __future__ import annotations

from sqlalchemy import case, func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.market.catalog import COINS_PER_STAR
from app.market.models import CurrencyLedger


def award_star_coins(
    db: Session,
    user_id: int,
    classroom_id: int,
    chapter_id: int,
    task_key: str,
    previous: int,
    best: int,
) -> None:
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    rows = [
        dict(
            user_id=user_id,
            classroom_id=classroom_id,
            source_type="star_gain",
            amount=COINS_PER_STAR,
            source_key=f"star:{chapter_id}:{task_key}:{level}",
            note="任务升星",
        )
        for level in range(previous + 1, best + 1)
    ]
    if rows:
        db.execute(
            insert(CurrencyLedger)
            .values(rows)
            .on_conflict_do_nothing(index_elements=["user_id", "classroom_id", "source_type", "source_key"])
        )


def ensure_star_coins_synced(db: Session, user_id: int, classroom_id: int) -> None:
    db.flush()
    db.execute(
        text("""
            INSERT INTO currency_ledger (user_id, classroom_id, source_type, source_key, amount, note, created_at)
            SELECT :uid, :cid, 'star_gain', earned.star_key, :amount, '任务升星', earned.updated_at
            FROM (
                SELECT 'star:' || CAST(chapter_id AS VARCHAR) || ':' || task_key || ':' || CAST(level AS VARCHAR) AS star_key, updated_at
                FROM task_star_bests CROSS JOIN (SELECT 1 AS level UNION ALL SELECT 2 AS level UNION ALL SELECT 3) AS levels
                WHERE user_id = :uid AND classroom_id = :cid AND level <= best_stars
            ) AS earned
            WHERE NOT EXISTS (
                SELECT 1 FROM currency_ledger
                WHERE user_id = :uid AND classroom_id = :cid AND source_type = 'star_gain' AND source_key = earned.star_key
            )
            ON CONFLICT (user_id, classroom_id, source_type, source_key) DO NOTHING
        """),
        dict(uid=user_id, cid=classroom_id, amount=COINS_PER_STAR),
    )


def wallet(db: Session, user_id: int, classroom_id: int, *, sync_coins: bool = True) -> dict[str, int]:
    if sync_coins:
        ensure_star_coins_synced(db, user_id, classroom_id)
    earned, spent = db.execute(
        select(
            func.sum(case((CurrencyLedger.amount > 0, CurrencyLedger.amount), else_=0)),
            func.sum(case((CurrencyLedger.amount < 0, -CurrencyLedger.amount), else_=0)),
        ).filter_by(user_id=user_id, classroom_id=classroom_id)
    ).one()
    earned, spent = earned or 0, spent or 0
    return dict(balance=earned - spent, total_earned=earned, total_spent=spent, coins_per_star=COINS_PER_STAR)
