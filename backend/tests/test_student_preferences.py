from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import student_preferences
from app.auth import issue
from app.db import get_db
from app.models import AuthSession, StudentPreference, User


URL = "/api/student/preferences"
DEFAULT = {
    "keybindings": {"schema": 1, "bindings": {}, "pace_mode": "hold"},
    "tutorial_versions": {},
    "tutorials_muted": False,
    "last_seen_release_seq": 0,
    "revision": 0,
    "updated_at": None,
}


def binding(primary, secondary=None):
    return {"primary": primary, "secondary": secondary}


def controls(bindings, **changes):
    return {"schema": 1, "pace_mode": "toggle", "bindings": bindings, **changes}


def test_auth_and_initial_read(client, db, student):
    assert client.get(URL).status_code == 401
    assert client.patch(URL, json={}).status_code == 401
    assert client.get(URL, headers=student["headers"]).json() == DEFAULT
    assert db.get(StudentPreference, student["id"]) is None


def test_save_controls(client, student):
    headers = student["headers"]
    keys = controls({
        "move.up": binding("KeyW", "ArrowUp"), "move.pace": binding("ShiftLeft"),
        "map": binding(None), "materials": binding(None), "class": binding(None),
    })
    saved = client.patch(URL, headers=headers, json={"keybindings": keys, "expected_revision": 0})
    assert saved.status_code == 200
    snapshot = saved.json()
    assert snapshot["revision"] == 1 and snapshot["updated_at"]
    assert snapshot["keybindings"] == keys
    assert client.get(URL, headers=headers).json() == snapshot


def test_invalid_codes_never_create_preferences(client, student):
    codes = [
        "Escape", "Tab", "Enter", "Space", "Backspace", "CapsLock", "ContextMenu",
        "NumLock", "ScrollLock", "Pause", "MetaLeft", "MetaRight", "ControlLeft", "ControlRight",
        "AltLeft", "AltRight", "PrintScreen", "OSLeft", "OSRight", "", "W", "KeyWW", "MadeUp",
        *(f"F{i}" for i in range(1, 13)),
    ]
    for code in codes:
        keys = controls({"move.up": binding("KeyW", code)})
        result = client.patch(URL, headers=student["headers"], json={"keybindings": keys})
        assert result.status_code == 422, code
    assert client.get(URL, headers=student["headers"]).json() == DEFAULT


@pytest.mark.parametrize("keys", [
    controls({}, schema=2), controls({}, schema=True), controls({}, pace_mode="sprint"),
    controls({"unknown": binding("KeyW")}), controls({"move.up": binding(None, "KeyW")}),
    controls({"move.up": binding("KeyW", "KeyW")}),
    controls({"move.up": binding("KeyW", "ArrowUp"), "journal": binding("ArrowUp")}),
    controls({"map": binding("KeyJ")}),  # Sparse conflict with default journal primary KeyJ
    controls({"map": binding("KeyW")}),  # Sparse conflict with default move.up primary KeyW
    controls({"map": {"primary": "KeyM", "secondary": None, "typo": None}}),
])
def test_invalid_bindings(client, student, keys):
    assert client.patch(URL, headers=student["headers"], json={"keybindings": keys}).status_code == 422


def test_tutorial_merge_reset_and_mute(client, student):
    headers = student["headers"]

    def patch(**body):
        response = client.patch(URL, headers=headers, json=body)
        assert response.status_code == 200, response.text
        return response.json()

    saved = patch(tutorial_versions_upsert={"town.walk": 3, "journal": 1}, tutorials_muted=True)
    assert saved["tutorials_muted"] and saved["revision"] == 1
    assert patch(tutorial_versions_upsert={"town.walk": 2, "journal": 1}) == saved
    raised = patch(tutorial_versions_upsert={"journal": 4})
    assert raised["tutorial_versions"] == {"town.walk": 3, "journal": 4}
    assert raised["revision"] == 2 and raised["updated_at"] != saved["updated_at"]
    reset = patch(tutorial_versions_reset=["town.walk"])
    assert reset["tutorial_versions"] == {"journal": 4}
    reset = patch(tutorial_versions_reset="all", tutorial_versions_upsert={"journal": 1})
    assert reset["tutorial_versions"] == {"journal": 1}
    cleared = patch(tutorial_versions_reset="all", tutorials_muted=False)
    assert cleared["tutorial_versions"] == {} and cleared["tutorials_muted"] is False


@pytest.mark.parametrize("body", [
    {"tutorial_versions_upsert": {"": 1}}, {"tutorial_versions_upsert": {"town / map": 1}},
    {"tutorial_versions_upsert": {"journal": 0}}, {"tutorial_versions_upsert": {"journal": True}},
    {"tutorial_versions_reset": ["x" * 65]}, {"tutorial_versions_reset": "journal"},
    {"last_seen_release_seq": -1}, {"user_id": 1234},
])
def test_reject_invalid_patch(client, student, body):
    assert client.patch(URL, headers=student["headers"], json=body).status_code == 422


def test_nonfinite_value_is_a_validation_error(client, student):
    response = client.patch(URL, headers={**student["headers"], "Content-Type": "application/json"},
                            content='{"last_seen_release_seq":NaN}')
    assert response.status_code == 422


def test_revisions_and_release_sequence(client, student):
    headers = student["headers"]
    mismatch = client.patch(URL, headers=headers, json={"expected_revision": 1})
    assert mismatch.status_code == 409
    assert mismatch.json() == {"detail": "preferences_revision_conflict", "current": DEFAULT}
    first = client.patch(URL, headers=headers, json={}).json()
    assert first["revision"] == 1 and first["updated_at"]
    latest = client.patch(URL, headers=headers, json={"expected_revision": 1, "last_seen_release_seq": 5}).json()
    assert latest["revision"] == 2 and latest["last_seen_release_seq"] == 5
    assert client.patch(URL, headers=headers, json={"last_seen_release_seq": 4}).json() == latest
    conflict = client.patch(URL, headers=headers, json={"expected_revision": 1, "last_seen_release_seq": 6})
    assert conflict.status_code == 409
    assert conflict.json() == {"detail": "preferences_revision_conflict", "current": latest}
    assert client.get(URL, headers=headers).json() == latest


def test_preferences_are_personal_for_all_roles(client, student, teacher, admin_account):
    accounts = [student, teacher, admin_account]
    for seq, account in enumerate(accounts, start=1):
        assert client.get(URL, headers=account["headers"]).json() == DEFAULT
        saved = client.patch(URL, headers=account["headers"], json={"last_seen_release_seq": seq})
        assert saved.status_code == 200 and saved.json()["revision"] == 1
    for seq, account in enumerate(accounts, start=1):
        assert client.get(URL, headers=account["headers"]).json()["last_seen_release_seq"] == seq


def test_simultaneous_patches_use_latest_snapshot(tmp_path):
    engine = create_engine("sqlite:///" + (tmp_path / "race.db").as_posix())
    sessions = sessionmaker(engine)
    api = FastAPI()
    api.include_router(student_preferences.router, prefix="/api")

    def request_session():
        with sessions() as db:
            yield db

    api.dependency_overrides[get_db] = request_session
    try:
        User.metadata.create_all(engine, tables=[User.__table__, AuthSession.__table__, StudentPreference.__table__])
        with sessions() as db:
            user = User(student_id="10001", name="并发测试", password_hash="unused")
            db.add(user)
            db.flush()
            headers = {"Authorization": "Bearer " + issue(db, user)["access_token"]}
        barrier = Barrier(2)

        def patch(body):
            with TestClient(api) as client:
                barrier.wait(timeout=10)
                return client.patch(URL, headers=headers, json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = list(pool.map(patch, [{"expected_revision": 0}, {"expected_revision": 0}]))
            success, conflict = sorted(first, key=lambda response: response.status_code)
            assert success.status_code == 200 and conflict.status_code == 409
            assert conflict.json()["current"] == success.json()
            merged = list(pool.map(patch, [{"tutorial_versions_upsert": {key: 1}} for key in ["town", "map"]]))
            assert all(response.status_code == 200 for response in merged)
        with TestClient(api) as client:
            latest = client.get(URL, headers=headers).json()
        assert latest["revision"] == 3 and latest["tutorial_versions"] == {"town": 1, "map": 1}
    finally:
        engine.dispose()
