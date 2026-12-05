from sqlalchemy import select, update

from app.models import User


def lock_learner(db, user_id):
    # SQLite ignores FOR UPDATE. Acquire its write lock before reading the queue.
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(User).where(User.id == user_id).values(id=User.id))
    else:
        db.execute(select(User.id).where(User.id == user_id).with_for_update())
