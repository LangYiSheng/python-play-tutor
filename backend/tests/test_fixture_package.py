"""Fixture generation must not open the configured app database or overwrite artifacts."""
import json
from pathlib import Path
import os
import subprocess
import sys

import pytest
from fixture_package import build_fixture_package
from app.course_packages.reader import load_bundle
from fixture_archive import unpack_archive
from app.course_packages.manifest import PackageError


def test_fixture_package_isolated_and_paused(tmp_path, monkeypatch):
    from app import db as app_db
    def forbidden(*args, **kwargs):
        raise AssertionError("configured database must never be opened")
    monkeypatch.setattr(app_db.engine, "connect", forbidden)
    monkeypatch.setenv("REBORN_STORAGE", "s3")
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "untouched-runtime"))
    destination = tmp_path / "fixture.zip"
    source = Path(os.environ["REBORN_COURSE_ROOT"])
    content = Path(os.environ["REBORN_CONTENT_ROOT"])
    result = build_fixture_package(source, content, destination,
                                   package_id="offline-test", name="合成课程包测试")
    assert result["assets"] == 0 and result["media"] == "existing_extracted_text_only"
    assert os.environ["REBORN_STORAGE"] == "s3" and not (tmp_path / "untouched-runtime").exists()
    directory = tmp_path / "package"
    directory.mkdir()
    unpack_archive(destination, directory)
    bundle = load_bundle(directory)
    assert bundle["manifest"]["package_id"] == "offline-test"
    assert bundle["manifest"]["schema_version"] == 5
    assert not {"releases", "prerequisites"} & bundle["course"].keys()
    assert not {"npc", "story", "quest"} & bundle["data"].keys()
    assert bundle["data"]["material"]
    assert all(task["task_role"] == "reference" and not task["rule"] for row in bundle["data"]["material"] for task in row["task_points"])
    practices = [a for a in bundle["data"]["activity"] if a["kind"] == "practice"]
    assert practices and all(a["content"]["practice_kind"] in {"objective", "programming"} for a in practices)
    assert "users" not in bundle and "student" not in bundle
    original = destination.read_bytes()
    with pytest.raises(PackageError):
        build_fixture_package(source, content, destination, package_id="x", name="x")
    assert destination.read_bytes() == original


def test_fixture_package_cli_registers_models_in_fresh_process(tmp_path: Path) -> None:
    backend = Path(__file__).resolve().parents[1]
    destination = tmp_path / "cli-fixture.zip"
    configured_db = tmp_path / "must-not-open.db"
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join((str(backend / "tests"), str(backend))),
        "PYTHONUTF8": "1",
        "REBORN_DATABASE_URL": f"sqlite:///{configured_db.as_posix()}",
        "REBORN_ENV": "development",
    }
    result = subprocess.run(
        [sys.executable, "-m", "fixture_package",
         "--source", env["REBORN_COURSE_ROOT"],
         "--content", env["REBORN_CONTENT_ROOT"],
         "--output", str(destination), "--package-id", "cli-test", "--name", "CLI测试课程"],
        cwd=backend, env=env, capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["package_id"] == "cli-test"
    assert not configured_db.exists()
    directory = tmp_path / "unpacked"
    directory.mkdir()
    unpack_archive(destination, directory)
    assert load_bundle(directory)["manifest"]["package_id"] == "cli-test"
