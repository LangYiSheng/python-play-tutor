import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATABASE_URL = os.getenv("REBORN_DATABASE_URL", "sqlite:///./reborn.db")
if DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg://", 1)
ENVIRONMENT = os.getenv("REBORN_ENV", "development")
if ENVIRONMENT == "production" and not DATABASE_URL.startswith("postgresql"):
    raise RuntimeError("Production requires a separate Reborn PostgreSQL database")
CORS_ORIGINS = os.getenv("REBORN_CORS_ORIGINS", "http://localhost:15174,http://127.0.0.1:15174").split(",")
VALID_PROCESS_ROLES = frozenset({"all", "api", "worker"})


def _int_env(name: str, default: int, *, minimum: int = 0) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw.strip())
    if value < minimum:
        raise ValueError(f"{name} must be >= {minimum}")
    return value


def db_pool_settings() -> dict[str, int]:
    return {
        "pool_size": _int_env("REBORN_DB_POOL_SIZE", 5, minimum=1),
        "max_overflow": _int_env("REBORN_DB_MAX_OVERFLOW", 10, minimum=0),
        "pool_timeout": _int_env("REBORN_DB_POOL_TIMEOUT", 10, minimum=1),
    }


DB_POOL_SIZE = _int_env("REBORN_DB_POOL_SIZE", 5, minimum=1)
DB_MAX_OVERFLOW = _int_env("REBORN_DB_MAX_OVERFLOW", 10, minimum=0)
DB_POOL_TIMEOUT = _int_env("REBORN_DB_POOL_TIMEOUT", 10, minimum=1)


def process_role() -> str:
    role = os.getenv("REBORN_PROCESS_ROLE", "all").strip()
    if role not in VALID_PROCESS_ROLES:
        raise ValueError(f"REBORN_PROCESS_ROLE must be one of all, api, worker; got {role!r}")
    return role


def dev_tools_enabled() -> bool:
    """Destructive helpers require both explicit development switches."""
    return os.getenv("REBORN_ENV") == "development" and os.getenv("REBORN_DEV_TOOLS") == "1"
