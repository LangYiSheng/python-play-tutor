"""Shared Alembic and SQLite helpers for active schema migration tests."""

import os
from pathlib import Path
import subprocess
import sys

from sqlalchemy import create_engine, event

BACKEND = Path(__file__).resolve().parents[1]


def migrate(url, *arguments, check=True):
    env = {**os.environ, "REBORN_DATABASE_URL": url, "PYTHONUTF8": "1", "REBORN_ENV": "development"}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *arguments],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=45,
    )
    if check:
        assert result.returncode == 0, result.stderr or result.stdout
    return result


def sqlite_engine(path):
    engine = create_engine("sqlite:///" + path.as_posix())

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    return engine
