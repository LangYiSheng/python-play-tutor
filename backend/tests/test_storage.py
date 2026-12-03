import app.materials.conversion as materials_conversion
import app.materials.jobs as materials_jobs
import app.materials.storage as materials_storage
from conftest import make_material
import pytest
from fastapi import HTTPException
from app.materials.storage import LocalStorage
from app.materials.delivery import byte_range
from app.materials.uploads import UploadValidationError, validate_upload
from app.materials.conversion import convert_presentation


def test_local_storage_rejects_traversal_and_symlink_escape(tmp_path, monkeypatch):
    import os
    import subprocess

    private_root = tmp_path / "private"
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(private_root))
    adapter = LocalStorage()
    invalid_keys = [
        "../secret",
        "/etc/passwd",
        "a/../b",
        "C:/outside",
        "a//b",
        "CON",
        "con.pdf",
        "materials/NUL.txt",
        "materials/aux",
        "materials/COM1.mp3",
        "materials/lpt9.bin",
        "materials/a.",
        "materials/dir./a.txt",
    ]
    for key in invalid_keys:
        with pytest.raises(ValueError):
            adapter.path(key)

    # Real filesystem symlink / Windows NTFS junction escape verification
    outside_dir = tmp_path / "outside_secret"
    outside_dir.mkdir(parents=True, exist_ok=True)
    (outside_dir / "leak.txt").write_text("do-not-expose", encoding="utf-8")
    private_root.mkdir(parents=True, exist_ok=True)
    escape_link = private_root / "escape_link"
    try:
        os.symlink(outside_dir, escape_link, target_is_directory=True)
    except OSError:
        if os.name == "nt":
            subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(escape_link), str(outside_dir)],
                check=True,
                capture_output=True,
            )
        else:
            raise
    with pytest.raises(ValueError, match="存储路径越界"):
        adapter.path("escape_link/leak.txt")

    source = tmp_path / "source.txt"
    source.write_text("private course text")
    adapter.put("materials/a.txt", source)
    assert b"".join(adapter.chunks("materials/a.txt", 8, 13)) == b"course"


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        (None, (0, 99, False)),
        ("bytes=10-19", (10, 19, True)),
        ("bytes=90-", (90, 99, True)),
        ("bytes=-10", (90, 99, True)),
        ("bytes=95-999", (95, 99, True)),
    ],
)
def test_media_ranges(header, expected):
    assert byte_range(header, 100) == expected


@pytest.mark.parametrize(
    "header",
    [
        "bytes=100-",
        "bytes=10-9",
        "bytes=-0",
        "bytes=1-2,3-4",
        "wat",
        "bytes=-",
        "bytes=0-" + ("9" * 6000),
        "bytes=" + ("9" * 6000) + "-",
        "bytes=-" + ("9" * 6000),
    ],
)
def test_invalid_ranges_are_416(header):
    with pytest.raises(HTTPException) as exc:
        byte_range(header, 100)
    assert exc.value.status_code == 416
    assert exc.value.headers["Content-Range"] == "bytes */100"
    assert exc.value.headers["Accept-Ranges"] == "bytes"
    assert exc.value.headers["Cache-Control"] == "private, no-store"
    assert exc.value.headers["X-Content-Type-Options"] == "nosniff"


def test_preopened_range_streams_close_on_gc_without_first_read_and_never_double_close(tmp_path, monkeypatch):
    import gc
    from app.materials.storage import S3Storage

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "private"))
    src = tmp_path / "payload.bin"
    src.write_bytes(b"0123456789abcdef")
    local = LocalStorage()
    local.put("materials/gc-test.bin", src)

    local_closes = 0
    real_open = materials_storage._open_local_shared_read

    class TrackedLocalHandle:
        def __init__(self, inner):
            self._inner = inner

        def fileno(self) -> int:
            return self._inner.fileno()

        def seek(self, pos: int) -> int:
            return self._inner.seek(pos)

        def read(self, n: int = -1) -> bytes:
            return self._inner.read(n)

        def close(self) -> None:
            nonlocal local_closes
            local_closes += 1
            self._inner.close()

    monkeypatch.setattr(materials_storage, "_open_local_shared_read", lambda p: TrackedLocalHandle(real_open(p)))

    # 1. Drop unstarted LocalStorage stream -> GC closes handle once
    _sz, _st, _ed, _pt, unstarted_local = local.open_range("materials/gc-test.bin", lambda total: byte_range(None, total))
    assert local_closes == 0
    del unstarted_local
    gc.collect()
    assert local_closes == 1

    # 2. Normal consumption + GC -> closed once (no double close)
    _sz, _st, _ed, _pt, consumed_local = local.open_range("materials/gc-test.bin", lambda total: byte_range(None, total))
    assert b"".join(consumed_local) == b"0123456789abcdef"
    assert local_closes == 2
    del consumed_local
    gc.collect()
    assert local_closes == 2

    # 3. Drop unstarted S3Storage stream -> GC closes Body once
    s3_closes = 0

    class TrackedS3Body:
        def iter_chunks(self, chunk_size: int = 65536):
            yield b"s3-bytes"

        def close(self) -> None:
            nonlocal s3_closes
            s3_closes += 1

    class FakeS3Client:
        def head_object(self, *, Bucket: str, Key: str):
            return {"ContentLength": 8}

        def get_object(self, *, Bucket: str, Key: str, Range: str):
            return {"Body": TrackedS3Body()}

    s3 = S3Storage.__new__(S3Storage)
    s3.client = FakeS3Client()
    s3.bucket = "test-bucket"
    s3.prefix = "reborn/"

    _sz, _st, _ed, _pt, unstarted_s3 = s3.open_range("materials/s3-gc.bin", lambda total: byte_range(None, total))
    assert s3_closes == 0
    del unstarted_s3
    gc.collect()
    assert s3_closes == 1

    _sz, _st, _ed, _pt, consumed_s3 = s3.open_range("materials/s3-gc.bin", lambda total: byte_range(None, total))
    assert b"".join(consumed_s3) == b"s3-bytes"
    assert s3_closes == 2
    del consumed_s3
    gc.collect()
    assert s3_closes == 2


def test_local_storage_put_is_atomic_and_cleans_temp_file_on_failure(tmp_path, monkeypatch):
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "private"))
    adapter = LocalStorage()
    initial = tmp_path / "initial.bin"
    initial.write_bytes(b"original-intact-payload")
    adapter.put("materials/atomic.bin", initial)

    broken = tmp_path / "broken.bin"
    broken.write_bytes(b"new-payload")
    real_copyfile = materials_storage.shutil.copyfile

    def fail_mid_copy(src, dst, *args, **kwargs):
        from pathlib import Path

        Path(dst).write_bytes(b"half-written")
        raise OSError("disk full during staging")

    monkeypatch.setattr(materials_storage.shutil, "copyfile", fail_mid_copy)
    with pytest.raises(OSError, match="disk full"):
        adapter.put("materials/atomic.bin", broken)
    monkeypatch.setattr(materials_storage.shutil, "copyfile", real_copyfile)

    target = adapter.path("materials/atomic.bin")
    assert target.read_bytes() == b"original-intact-payload"
    assert list(target.parent.glob(".put-*.tmp")) == []


def test_zero_byte_stream_and_s3_missing_object_mapping(tmp_path, monkeypatch):
    import asyncio
    from starlette.requests import Request
    from app.materials.delivery import stream_storage_key
    from app.materials.storage import S3Storage

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "private"))
    empty_src = tmp_path / "empty.txt"
    empty_src.write_bytes(b"")
    LocalStorage().put("materials/empty.txt", empty_src)

    req = Request({"type": "http", "method": "GET", "path": "/", "headers": []})
    resp = stream_storage_key("materials/empty.txt", req, filename="empty.txt", media_type="text/plain")
    assert resp.status_code == 200
    assert resp.headers["content-length"] == "0"
    assert resp.headers["cache-control"] == "private, no-store"

    async def _drain() -> bytes:
        parts = [chunk async for chunk in resp.body_iterator]
        return b"".join(parts)

    assert asyncio.run(_drain()) == b""

    # Verify S3Storage maps missing-object ClientError to FileNotFoundError and skips get_object on 0-byte objects
    class FakeClientError(Exception):
        def __init__(self, code: str, status: int) -> None:
            super().__init__(code)
            self.response = {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}

    get_calls: list[str] = []

    class FakeS3Client:
        def head_object(self, *, Bucket: str, Key: str):
            if Key.endswith("missing.pdf"):
                raise FakeClientError("404", 404)
            if Key.endswith("zero.bin"):
                return {"ContentLength": 0}
            return {"ContentLength": 4}

        def get_object(self, *, Bucket: str, Key: str, Range: str):
            get_calls.append(f"{Key}:{Range}")
            if Key.endswith("vanished.pdf"):
                raise FakeClientError("NoSuchKey", 404)
            raise AssertionError("unexpected get_object")

    s3 = S3Storage.__new__(S3Storage)
    s3.client = FakeS3Client()
    s3.bucket = "test-bucket"
    s3.prefix = "reborn/"

    with pytest.raises(FileNotFoundError):
        s3.size("materials/missing.pdf")

    size, start, end, partial, zero_iter = s3.open_range("materials/zero.bin", lambda total: byte_range(None, total))
    assert (size, start, end, partial, list(zero_iter)) == (0, 0, -1, False, [])
    assert get_calls == []

    with pytest.raises(FileNotFoundError):
        s3.open_range("materials/vanished.pdf", lambda total: byte_range(None, total))


def test_fake_pdf_rejected_and_utf8_text_accepted(tmp_path):
    path = tmp_path / "test.pdf"
    path.write_text("not a PDF")
    with pytest.raises(UploadValidationError):
        validate_upload(path, ".pdf")
    path = tmp_path / "test.txt"
    path.write_text("Python 语言基础", encoding="utf-8")
    validate_upload(path, ".txt")


def test_missing_ppt_converter_reports_failure(tmp_path, monkeypatch):
    monkeypatch.delenv("REBORN_CONVERTER_IMAGE", raising=False)
    monkeypatch.delenv("REBORN_CONVERTER_URL", raising=False)
    with pytest.raises(ValueError, match="PPT转换器未配置"):
        convert_presentation(tmp_path / "source.pptx", tmp_path)


def test_teacher_upload_processing_range_and_current_material_authorization(client, db, teacher, student, classroom, tmp_path, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.orm import sessionmaker
    from app.models import Material

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "private"))
    monkeypatch.setattr(materials_jobs, "SessionLocal", sessionmaker(db.bind, expire_on_commit=False))
    upload = client.post(
        f"/api/teacher/courses/{classroom['course_id']}/materials/upload",
        data={"chapter_ids": "[179]", "title": "教师补充文本"},
        files={"file": ("lesson.txt", "教师上传的真实文本。Python 学习。".encode(), "text/plain")},
        headers=teacher["headers"])
    assert upload.status_code == 201, upload.text
    material_id = upload.json()["id"]
    row = db.get(Material, material_id)
    materials_jobs.process_material(row.id)
    db.expire_all()
    assert db.get(Material, row.id).status == "ready"
    url = f"/api/materials/{material_id}/file?classroom_id={classroom['id']}"
    library = client.get(f"/api/library?classroom_id={classroom['id']}", headers=student["headers"])
    assert library.is_success and material_id in {item["id"] for item in library.json()}
    response = client.get(url, headers={**student["headers"], "Range": "bytes=0-5"})
    assert response.status_code == 206, response.text
    assert response.headers["content-length"] == "6"
    assert "private" in response.headers["cache-control"]
    assert client.get(url).status_code == 401
    update = client.post(
        f"/api/teacher/courses/{classroom['course_id']}/materials/upload",
        data={"chapter_ids": "[179]", "title": "更新", "material_id": material_id},
        files={"file": ("lesson.txt", b"updated content", "text/plain")},
        headers=teacher["headers"])
    assert update.status_code == 201 and update.json()["id"] == material_id
    assert "version" not in update.json()
    assert client.get(url, headers=student["headers"]).status_code == 409
    materials_jobs.process_material(material_id)
    db.expire_all()
    response = client.get(url, headers=student["headers"])
    assert response.status_code == 200 and response.content == b"updated content"
    db.expire_all()
    assert db.get(Material, material_id).title == "更新"
    assert len(db.scalars(select(Material).where(Material.id == material_id)).all()) == 1


def test_material_worker_retries_database_and_recovers_queued_job(db, monkeypatch, caplog):
    import asyncio
    from sqlalchemy import select
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import sessionmaker
    from app.models import Material

    row = db.scalar(select(Material))
    row.status = "processing"
    db.commit()
    factory = sessionmaker(db.bind, expire_on_commit=False)
    attempts, delays, processed = [], [], []

    def flaky_database():
        attempts.append(1)
        if len(attempts) == 1:
            raise OperationalError("connection", {}, RuntimeError("private-connection-value"))
        return factory()

    async def sleep(delay):
        delays.append(delay)

    def stop_after_job(material_id):
        processed.append(material_id)
        raise asyncio.CancelledError

    monkeypatch.setattr(materials_jobs, "SessionLocal", flaky_database)
    monkeypatch.setattr(materials_jobs.asyncio, "sleep", sleep)
    monkeypatch.setattr(materials_jobs, "process_material", stop_after_job)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(materials_jobs.material_worker())
    db.expire_all()
    assert delays == [1] and processed == [row.id]
    assert db.get(Material, row.id).status == "queued"
    assert "private-connection-value" not in caplog.text


def test_private_http_converter_adapter_auth_type_and_pdf_contract(tmp_path, monkeypatch):
    import io
    import httpx
    from pypdf import PdfReader, PdfWriter

    output = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.write(output)
    pdf = output.getvalue()
    source = tmp_path / "source.pptx"
    source.write_bytes(b"explicit-test-presentation-payload")
    real_client = httpx.Client

    def handler(request):
        assert str(request.url) == "http://private-converter.test/convert"
        assert request.headers["X-Convert-Token"] == "test-only-private-converter-token"
        assert request.headers["X-Source-Type"] == "pptx"
        assert request.read() == source.read_bytes()
        return httpx.Response(200, content=pdf, headers={"Content-Type": "application/pdf"})

    monkeypatch.setenv("REBORN_CONVERTER_URL", "http://private-converter.test")
    monkeypatch.setenv("REBORN_CONVERTER_TOKEN", "test-only-private-converter-token")
    monkeypatch.setattr(materials_conversion.httpx, "Client", lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs))
    result = materials_conversion.convert_presentation(source, tmp_path)
    assert result.read_bytes() == pdf and len(PdfReader(result).pages) == 1
    monkeypatch.setattr(materials_conversion, "MAX_UPLOAD", 8)
    with pytest.raises(ValueError, match="过大"):
        materials_conversion.convert_presentation(source, tmp_path)


def test_private_http_converter_does_not_follow_redirects(tmp_path, monkeypatch):
    import httpx

    source = tmp_path / "source.pptx"
    source.write_bytes(b"explicit-test-presentation-payload")
    real_client = httpx.Client
    requests = []

    def handler(request):
        requests.append(str(request.url))
        return httpx.Response(302, headers={"Location": "http://unauthorized-redirect.test/private"})

    monkeypatch.setenv("REBORN_CONVERTER_URL", "http://private-converter.test")
    monkeypatch.setenv("REBORN_CONVERTER_TOKEN", "test-only-private-converter-token")
    monkeypatch.setattr(materials_conversion.httpx, "Client", lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs))
    with pytest.raises(ValueError, match="转换服务"):
        materials_conversion.convert_presentation(source, tmp_path)
    assert requests == ["http://private-converter.test/convert"]


def test_image_fallback_keeps_host_read_only_and_applies_isolation(tmp_path, monkeypatch):
    import subprocess

    source = tmp_path / "self authored.pptx"
    source.write_bytes(b"explicit-test-presentation")
    monkeypatch.delenv("REBORN_CONVERTER_URL", raising=False)
    monkeypatch.setenv("REBORN_CONVERTER_IMAGE", "pythontopia-reborn-converter:test-only")
    pdf = b"%PDF-1.4\nexplicit-test-output\n%%EOF"

    def fake_process(command, **kwargs):
        assert command[:3] == ["docker", "run", "--rm"]
        assert "--network=none" in command and "--cap-drop=ALL" in command
        assert "--security-opt=no-new-privileges:true" in command and "--read-only" in command
        assert "HOME=/tmp" in command and "TMPDIR=/tmp" in command
        mounts = [arg for arg in command if arg.startswith("type=bind,")]
        assert len(mounts) == 1 and mounts[0].endswith("dst=/input,readonly")
        assert "timeout" in command and "55s" in command
        assert kwargs["timeout"] == 70 and kwargs.get("shell") is not True
        assert command[command.index("--name") + 1].startswith("reborn-presentation-")
        return subprocess.CompletedProcess(command, 0, stdout=pdf, stderr=b"")

    monkeypatch.setattr(materials_conversion.subprocess, "run", fake_process)
    result = materials_conversion.convert_presentation(source, tmp_path)
    assert result.read_bytes() == pdf


def test_image_fallback_timeout_only_removes_its_own_container(tmp_path, monkeypatch):
    import subprocess

    source = tmp_path / "source.pptx"
    source.write_bytes(b"explicit-test-presentation")
    monkeypatch.delenv("REBORN_CONVERTER_URL", raising=False)
    monkeypatch.setenv("REBORN_CONVERTER_IMAGE", "pythontopia-reborn-converter:test-only")
    calls = []

    def fake_process(command, **kwargs):
        calls.append(command)
        if command[1] == "run":
            raise subprocess.TimeoutExpired(command, 70)
        return subprocess.CompletedProcess(command, 0, stdout=b"", stderr=b"")

    monkeypatch.setattr(materials_conversion.subprocess, "run", fake_process)
    with pytest.raises(ValueError, match="超时"):
        materials_conversion.convert_presentation(source, tmp_path)
    name = calls[0][calls[0].index("--name") + 1]
    assert calls[1] == ["docker", "rm", "--force", name]
    assert name.startswith("reborn-presentation-") and len(calls) == 2


def test_replaced_material_is_not_overwritten_by_old_processing_job(db, monkeypatch, tmp_path):
    from sqlalchemy.orm import sessionmaker
    from app.models import Material

    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "private"))
    factory = sessionmaker(db.bind, expire_on_commit=False)
    monkeypatch.setattr(materials_jobs, "SessionLocal", factory)
    row = make_material(db, chapter_ids=[179], title="current upload", kind="text", status="queued", storage_key="materials/old.txt", content={"pages": []})
    db.add(row)
    db.commit()
    material_id = row.id
    source = tmp_path / "old.txt"
    source.write_text("old upload", encoding="utf-8")
    materials_storage.get_storage().put(row.storage_key, source)

    def replaced_during_parse(path, tmp):
        with factory() as other:
            current = other.get(Material, material_id)
            current.storage_key = "materials/replacement.txt"
            current.content = {"filename": "replacement.txt", "pages": []}
            current.status = "queued"
            other.commit()
        return {"pages": [{"id": 1, "page_no": 1, "text": "stale output"}]}

    monkeypatch.setattr(materials_jobs, "parse_bounded", replaced_during_parse)
    materials_jobs.process_material(material_id)
    db.expire_all()
    saved = db.get(Material, material_id)
    assert saved.storage_key == "materials/replacement.txt" and saved.status == "queued"
    assert saved.content == {"filename": "replacement.txt", "pages": []}
