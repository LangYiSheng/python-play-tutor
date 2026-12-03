from datetime import datetime
from sqlalchemy import DateTime, create_engine, event
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker, with_loader_criteria
from sqlalchemy.pool import QueuePool, StaticPool
from .config import DATABASE_URL, db_pool_settings


class Base(DeclarativeBase):
    pass


class RetirableContent:
    """Removed from current teaching; retained for immutable learner evidence."""
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


@event.listens_for(Session, "do_orm_execute")
def current_content_only(state):
    if state.is_select and not state.is_column_load and not state.execution_options.get("include_deleted", False):
        state.statement = state.statement.options(with_loader_criteria(
            RetirableContent, lambda model: model.deleted_at.is_(None), include_aliases=True,
        ))


def _query_values(parsed: URL, key: str) -> tuple[str, ...]:
    raw = parsed.query.get(key)
    if raw is None:
        return ()
    if isinstance(raw, tuple):
        return tuple(str(v) for v in raw)
    return (str(raw),)


def _is_sqlite_memory_url(parsed: URL) -> bool:
    if parsed.get_backend_name() != "sqlite":
        return False
    if parsed.database in (None, "", ":memory:"):
        return True
    uri_vals = _query_values(parsed, "uri")
    uri_enabled = bool(uri_vals) and uri_vals[-1].strip().lower() in {"true", "1", "yes", "on"}
    if not uri_enabled:
        return False
    db_path = parsed.database or ""
    if db_path == "file::memory:":
        return True
    mode_vals = _query_values(parsed, "mode")
    return bool(mode_vals) and mode_vals[-1].strip().lower() == "memory"


def _uses_static_sqlite_pool(parsed: URL, poolclass=None) -> bool:
    if poolclass is not None:
        return not issubclass(poolclass, QueuePool)
    return _is_sqlite_memory_url(parsed)


def build_engine(database_url: str | URL = DATABASE_URL, *, poolclass=None):
    parsed = make_url(database_url)
    is_sqlite = parsed.get_backend_name() == "sqlite"
    kwargs: dict = {
        "pool_pre_ping": True,
        "hide_parameters": True,
        "connect_args": {"check_same_thread": False} if is_sqlite else {"connect_timeout": 5},
    }
    if _uses_static_sqlite_pool(parsed, poolclass):
        kwargs["poolclass"] = poolclass or StaticPool
    else:
        if poolclass is not None:
            kwargs["poolclass"] = poolclass
        kwargs.update(db_pool_settings())
    engine_instance = create_engine(parsed, **kwargs)
    if is_sqlite:

        @event.listens_for(engine_instance, "connect")
        def sqlite_foreign_keys(dbapi_connection, _):
            dbapi_connection.execute("PRAGMA foreign_keys=ON")

    return engine_instance


engine = build_engine(DATABASE_URL)


SessionLocal = sessionmaker(engine, expire_on_commit=False)


def get_db():
    with SessionLocal() as session:
        yield session
