import io
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.auth import hash_password, verify_password
from app.bootstrap import bootstrap_admin
from app.models import AuthSession, Membership, User
from app.student_accounts import parse_table, parse_table_with_meta


def test_bootstrap_admin_once_and_collision(db, monkeypatch):
    monkeypatch.setenv("REBORN_ADMIN_STUDENT_ID", "000900")
    monkeypatch.setenv("REBORN_ADMIN_PASSWORD", "first-admin-password")
    assert bootstrap_admin(db)
    db.commit()
    user = db.scalar(select(User).where(User.student_id == "000900"))
    assert user.role == "admin" and verify_password("first-admin-password", user.password_hash)
    monkeypatch.setenv("REBORN_ADMIN_PASSWORD", "different-password")
    assert not bootstrap_admin(db)
    assert verify_password("first-admin-password", user.password_hash)


def test_bootstrap_rejects_existing_student_and_invalid_config(db, student, monkeypatch):
    monkeypatch.setenv("REBORN_ADMIN_STUDENT_ID", student["student_id"])
    monkeypatch.setenv("REBORN_ADMIN_PASSWORD", "initial-admin-password")
    with pytest.raises(ValueError, match="占用"):
        bootstrap_admin(db)
    assert db.get(User, student["id"]).role == "student"
    monkeypatch.setenv("REBORN_ADMIN_PASSWORD", "short")
    with pytest.raises(ValueError, match="配置无效"):
        bootstrap_admin(db)


@pytest.mark.parametrize("role", ["student", "teacher"])
def test_self_password_and_session_revocation(client, db, student, teacher, role):
    account = student if role == "student" else teacher
    password = role + "-password-123"
    missing = client.post("/api/auth/password", headers=account["headers"], json={"new_password": "new-password-456"})
    assert missing.status_code == 400
    bad = client.post("/api/auth/password", headers=account["headers"], json={"current_password": "wrong", "new_password": "new-password-456"})
    assert bad.status_code == 400
    result = client.post("/api/auth/password", headers=account["headers"], json={"current_password": password, "new_password": "new-password-456"})
    assert result.status_code == 200, result.text
    assert client.get("/api/auth/me", headers=account["headers"]).status_code == 401
    assert client.post("/api/auth/login", json={"student_id": account["student_id"], "password": password}).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer " + result.json()["access_token"]}).status_code == 200


def test_provision_reset_force_change_and_remove(client, db, teacher, classroom):
    base = f"/api/teacher/classrooms/{classroom['id']}/students"
    body = {"students": [{"student_id": "00000012", "name": "新同学"}]}
    assert client.post(base, headers=teacher["headers"], json=body).json()["created"] == 1
    assert client.post(base, headers=teacher["headers"], json=body).json()["existing"] == 1
    login = client.post("/api/auth/login", json={"student_id": "00000012", "password": "00000012"}).json()
    headers = {"Authorization": "Bearer " + login["access_token"]}
    assert login["user"]["must_change_password"]
    assert client.get("/api/classrooms", headers=headers).status_code == 403
    result = client.post("/api/auth/password", headers=headers, json={"new_password": "private-password-123"})
    assert result.status_code == 200
    assert not result.json()["user"]["must_change_password"]
    assert client.get("/api/auth/me", headers=headers).status_code == 401
    headers = {"Authorization": "Bearer " + result.json()["access_token"]}
    assert client.get("/api/classrooms", headers=headers).status_code == 200
    reset = {"student_ids": ["00000012"], "action": "reset-password"}
    assert client.post(base + "/batch", headers=teacher["headers"], json=reset).json()["affected"] == 1
    assert client.get("/api/auth/me", headers=headers).status_code == 401
    assert client.post("/api/auth/login", json={"student_id": "00000012", "password": "private-password-123"}).status_code == 401
    login = client.post("/api/auth/login", json={"student_id": "00000012", "password": "00000012"}).json()
    assert login["user"]["must_change_password"]
    reset_headers = {"Authorization": "Bearer " + login["access_token"]}
    changed = client.post("/api/auth/password", headers=reset_headers, json={"new_password": "another-private-password"})
    assert changed.status_code == 200
    assert client.post(base + "/batch", headers=teacher["headers"], json={**reset, "action": "remove"}).status_code == 200
    assert db.get(User, login["user"]["id"])
    assert not db.get(Membership, (login["user"]["id"], classroom["id"]))


def test_initial_password_setup_requires_session_and_valid_new_password(client, db, student):
    user = db.get(User, student["id"])
    user.must_change_password = True
    db.commit()
    assert client.post("/api/auth/password", json={"new_password": "private-password"}).status_code == 401
    for password in ["short", student["student_id"], "student-password-123"]:
        result = client.post("/api/auth/password", headers=student["headers"], json={"new_password": password})
        assert result.status_code == 422
    assert client.get("/api/classrooms", headers=student["headers"]).status_code == 403


def test_account_management_permissions_and_atomicity(client, db, teacher, student, classroom):
    outsider = User(student_id="00099", name="其他班学生", password_hash=hash_password("private-password-123"), role="student")
    other_teacher = User(student_id="00098", name="其他老师", password_hash=hash_password("private-password-123"), role="teacher")
    db.add_all([outsider, other_teacher])
    db.commit()
    base = f"/api/teacher/classrooms/{classroom['id']}/students"
    body = {"students": [{"student_id": "00000013", "name": "不应创建"}, {"student_id": "00099", "name": "已有"}]}
    mismatch = client.post(base, headers=teacher["headers"], json=body)
    assert mismatch.status_code == 422 and outsider.name not in mismatch.text
    assert not db.scalar(select(User).where(User.student_id == "00000013"))
    assert client.post(base, headers=student["headers"], json=body).status_code == 403
    login = client.post("/api/auth/login", json={"student_id": "00098", "password": "private-password-123"}).json()
    assert client.get(base, headers={"Authorization": "Bearer " + login["access_token"]}).status_code == 403
    original = db.get(User, student["id"]).password_hash
    assert (
        client.post(
            base + "/batch", headers=teacher["headers"], json={"student_ids": [student["student_id"], "00099"], "action": "reset-password"}
        ).status_code
        == 403
    )
    assert db.get(User, student["id"]).password_hash == original
    assert db.scalar(select(AuthSession).where(AuthSession.user_id == student["id"]))
    original = outsider.password_hash
    body["students"][1]["name"] = outsider.name
    assert client.post(base, headers=teacher["headers"], json=body).json() == {"created": 1, "bound": 1, "existing": 0}
    assert outsider.password_hash == original and not outsider.must_change_password
    assert db.get(Membership, (outsider.id, classroom["id"]))


def test_import_preview_and_invalid_rows(client, teacher, classroom):
    path = f"/api/teacher/classrooms/{classroom['id']}/students/import-preview"
    content = "学号,姓名\n00000123,小明\n00000124,小红\n".encode("utf-8-sig")
    result = client.post(path, headers=teacher["headers"], files={"file": ("students.csv", content, "text/csv")})
    assert result.status_code == 200, result.text
    assert result.json()["students"][0]["student_id"] == "00000123"
    assert client.get(path.removesuffix("/import-preview"), headers=teacher["headers"]).json().__len__() == 1
    for content in ["学号,姓名\n12,甲\n12,乙", "学号,姓名\nwrong,甲", "邮箱,姓名\na,甲"]:
        assert client.post(path, headers=teacher["headers"], files={"file": ("students.csv", content.encode())}).status_code == 422


def workbook_rows(rows: list[list[str | int | None]]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    return buffer.getvalue()


def workbook_bytes(value: str | int) -> bytes:
    return workbook_rows([["学号", "姓名"], [value, "同学"]])


def test_eight_character_password_boundary(client, student):
    for password, expected in [("1234567", 422), ("12345678", 200)]:
        response = client.post("/api/auth/password", headers=student["headers"],
                               json={"current_password": "student-password-123", "new_password": password})
        assert response.status_code == expected
    assert client.post("/api/auth/login", json={"student_id": student["student_id"], "password": "12345678"}).status_code == 200


def test_excel_preserves_text_and_rejects_formulas_numbers_limits():
    assert parse_table("students.xlsx", workbook_bytes("000123"))[0].student_id == "000123"
    for value in [123, "=1+2"]:
        with pytest.raises(ValueError):
            parse_table("students.xlsx", workbook_bytes(value))
    with pytest.raises(ValueError, match="500"):
        parse_table("students.csv", ("学号,姓名\n" + "12,同学\n" * 501).encode())
    with pytest.raises(ValueError, match="2MB"):
        parse_table("students.csv", b"x" * (2 * 1024 * 1024 + 1))


def test_roster_templates_round_trip_through_import_preview(client, teacher, student, classroom):
    assert client.get("/api/teacher/roster-template", headers=student["headers"]).status_code == 403
    preview_path = f"/api/teacher/classrooms/{classroom['id']}/students/import-preview"
    for fmt, mime in [
        ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("csv", "text/csv"),
    ]:
        tpl = client.get(f"/api/teacher/roster-template?fmt={fmt}", headers=teacher["headers"])
        assert tpl.status_code == 200
        assert mime in tpl.headers["content-type"]
        res = client.post(
            preview_path,
            headers=teacher["headers"],
            files={"file": (f"template.{fmt}", tpl.content, mime)},
        )
        assert res.status_code == 200, res.text
        ids = [row["student_id"] for row in res.json()["students"]]
        assert ids == ["20260001", "20260002"]



@pytest.mark.parametrize(("headers", "values", "id_col", "name_col"), [
    (["学 号/工号", "其他学号", "学生\n姓名", "备用姓名"], ["00000001", 9, "甲", "乙"], 1, 3),
    (["学号/姓名", "姓名"], ["00000001", "甲"], 1, 2),
    (["学号/姓名", "学生学号"], ["甲", "00000001"], 2, 1),
    (["学号/姓名", "学号", "姓名"], ["合并展示", "00000001", "甲"], 2, 3),
    (["学生姓名", "学号/工号", "学号"], ["甲", "00000001", "=1+2"], 2, 1),
])
def test_excel_header_pair(headers: list[str], values: list[str | int], id_col: int, name_col: int) -> None:
    table = parse_table_with_meta("教务.xlsx", workbook_rows([["教务名册"], headers, [], values]))
    assert table.row_numbers == [4]
    assert [(s.student_id, s.name) for s in table.students] == [("00000001", "甲")]
    assert table.detected_columns == {"header_row": 2, "student_id_column": id_col, "name_column": name_col,
                                      "student_id_header": headers[id_col - 1], "name_header": headers[name_col - 1]}


@pytest.mark.parametrize(("values", "message"), [
    (["=1+1", "甲", "备注"], "表格不能包含公式"),
    (["00000023", '="甲"', "备注"], "表格不能包含公式"),
    ([23, "甲"], "第5行：请将学号设为文本格式后重新填写，以保留前导零"),
    ([None, None, "非空备注"], "第5行：学号须为1–32位数字，姓名须为1–80字"),
    (["00000023"], "第5行：学号须为1–32位数字，姓名须为1–80字"),
])
def test_excel_rejects_invalid_selected_cells(values: list[str | int | None], message: str) -> None:
    with pytest.raises(ValueError, match=message):
        parse_table("名册.xlsx", workbook_rows([["大标题"], [], ["学号", "姓名", "备注"], [], values]))


def test_header_and_student_count_limits() -> None:
    header = ["备注"] * 48 + ["学号", "姓名"]
    student_row = [None] * 48 + ["00000001", "同学"]
    prefix = [["标题"]] * 19 + [header]
    assert len(parse_table("学生.xlsx", workbook_rows(prefix + [student_row] * 500))) == 500
    with pytest.raises(ValueError, match="每次导入最多500名学生"):
        parse_table("学生.xlsx", workbook_rows(prefix + [student_row] * 500 + [[]] * 10 + [student_row]))
    with pytest.raises(ValueError, match="每次导入1–500名学生"):
        parse_table("学生.xlsx", workbook_rows(prefix + [[]]))
    for rows in [[["说明"]] + prefix, [["说明"] + header], [["学号/姓名"]]]:
        with pytest.raises(ValueError, match="未找到同时包含「学号」和「姓名」的表头列"):
            parse_table("学生.xlsx", workbook_rows(rows))
    with pytest.raises(ValueError, match="表格不能包含公式"):
        parse_table("学生.xlsx", workbook_rows([['="学号"', "姓名"]]))


def test_gb18030_preview_preserves_headers_and_error_rows(client: TestClient, db: Session, teacher: dict[str, Any],
                                                        classroom: dict[str, Any]) -> None:
    path = f"/api/teacher/classrooms/{classroom['id']}/students/import-preview"
    csv_text = "学生名册\r\n序号,学生姓名,学号/工号,备注\r\n\r\n1,小明,00000023,甲\r\n"

    def preview(data: str) -> Response:
        return client.post(path, headers=teacher["headers"], files={"file": ("名册.csv", data.encode("gb18030"))})

    response = preview(csv_text)
    assert response.status_code == 200
    assert response.json() == {
        "students": [{"student_id": "00000023", "name": "小明", "action": "create"}],
        "detected_columns": {"header_row": 2, "student_id_header": "学号/工号", "student_id_column": 3,
                             "name_header": "学生姓名", "name_column": 2},
    }
    response = preview(csv_text + "\r\n2,小明,00000023,乙")
    assert response.status_code == 422 and response.json()["detail"] == "第6行：学号重复"
    db.add(User(student_id="00000024", name="其他姓名", password_hash="unused", role="student"))
    db.commit()
    response = preview(csv_text + "\r\n\r\n2,小明,00000024,乙")
    assert response.status_code == 422 and response.json()["detail"] == "第7行：学号与姓名不匹配，请核对名册"
    bad_csv = client.post(path, headers=teacher["headers"], files={"file": ("bad.csv", b"\xff\xfe\x00\x00\x80\xff")})
    assert bad_csv.status_code == 422 and bad_csv.json()["detail"] == "表格无法读取，请检查文件格式"
