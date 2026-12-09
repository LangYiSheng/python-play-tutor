from pathlib import Path

from sqlalchemy.orm import sessionmaker

from app import main


def test_health_version(client, db, monkeypatch):
    monkeypatch.setattr(main, "SessionLocal", sessionmaker(db.get_bind()))
    version = (Path(__file__).resolve().parents[2] / "VERSION").read_text(encoding="utf8").strip()
    assert client.get("/api/health").json() == {
        "status": "ok",
        "service": "pythontopia-reborn",
        "version": version,
    }
    assert main.app.version == version
