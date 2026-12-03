"""Private local and object-storage adapters with bounded key access."""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import weakref
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, BinaryIO, Protocol


def _normalize_resolved_path(path: Path) -> Path:
    if os.name == "nt":
        raw = str(path)
        if raw.startswith("\\\\?\\UNC\\"):
            return Path("\\\\" + raw[8:])
        if raw.startswith("\\\\?\\") and len(raw) >= 6 and raw[5] == ":":
            return Path(raw[4:])
    return path


def storage_root() -> Path:
    raw = Path(os.getenv("REBORN_STORAGE_ROOT", "./reborn-storage"))
    raw.mkdir(parents=True, exist_ok=True)
    return _normalize_resolved_path(raw.resolve())


_WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        "CONIN$",
        "CONOUT$",
        "CLOCK$",
        *(f"COM{idx}" for idx in range(1, 10)),
        *(f"LPT{idx}" for idx in range(1, 10)),
    }
)


def safe_key(key: str) -> str:
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,250}", key):
        raise ValueError("非法存储键")
    for part in key.split("/"):
        if part in {"", ".", ".."} or part.endswith(".") or part.endswith(" "):
            raise ValueError("非法存储键")
        if part.split(".", 1)[0].upper() in _WINDOWS_RESERVED_NAMES:
            raise ValueError("非法存储键")
    return key


def _open_local_shared_read(path: Path) -> BinaryIO:
    """Open a local file for reading while allowing concurrent atomic replace/unlink even on Windows."""
    if os.name == "nt":
        import ctypes
        import msvcrt

        generic_read = 0x80000000
        file_share_all = 0x00000001 | 0x00000002 | 0x00000004  # READ | WRITE | DELETE
        open_existing = 3
        file_attribute_normal = 0x00000080
        invalid_handle = ctypes.c_void_p(-1).value
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateFileW.argtypes = [
            ctypes.c_wchar_p,
            ctypes.c_uint32,
            ctypes.c_uint32,
            ctypes.c_void_p,
            ctypes.c_uint32,
            ctypes.c_uint32,
            ctypes.c_void_p,
        ]
        kernel32.CreateFileW.restype = ctypes.c_void_p
        handle = kernel32.CreateFileW(
            str(path),
            generic_read,
            file_share_all,
            None,
            open_existing,
            file_attribute_normal,
            None,
        )
        if handle is None or handle == invalid_handle:
            err = ctypes.get_last_error()
            if err in (2, 3):
                raise FileNotFoundError(err, "File not found", str(path))
            raise OSError(err, os.strerror(err), str(path))
        try:
            fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
        except BaseException:
            kernel32.CloseHandle(handle)
            raise
        return os.fdopen(fd, "rb")
    return path.open("rb")


def _close_quietly(handle: Any) -> None:
    try:
        handle.close()
    except Exception:  # noqa: BLE001
        pass


def _read_file_chunks(stream: BinaryIO, length: int) -> Iterator[bytes]:
    remaining = length
    while remaining > 0:
        chunk = stream.read(min(65536, remaining))
        if not chunk:
            break
        remaining -= len(chunk)
        yield chunk


def _read_s3_chunks(body: Any) -> Iterator[bytes]:
    yield from body.iter_chunks(chunk_size=65536)


class _RangeStream(Iterator[bytes]):
    """Iterator wrapper owning an open handle via a non-cyclic weakref.finalize."""

    def __init__(self, raw_handle: Any, reader: Callable[[Any], Iterator[bytes]]) -> None:
        self._finalizer = weakref.finalize(self, _close_quietly, raw_handle)
        self._gen = self._iterate(raw_handle, reader, self._finalizer)

    @staticmethod
    def _iterate(
        raw_handle: Any,
        reader: Callable[[Any], Iterator[bytes]],
        finalizer: weakref.finalize[..., Any],
    ) -> Iterator[bytes]:
        try:
            yield from reader(raw_handle)
        finally:
            finalizer()

    def __iter__(self) -> Iterator[bytes]:
        return self

    def __next__(self) -> bytes:
        return next(self._gen)

    def close(self) -> None:
        try:
            close_gen = getattr(self._gen, "close", None)
            if callable(close_gen):
                close_gen()
        finally:
            self._finalizer()


def _raise_if_s3_missing(exc: Exception, key: str) -> None:
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        err = response.get("Error") or {}
        code = str(err.get("Code") or "")
        status = int((response.get("ResponseMetadata") or {}).get("HTTPStatusCode") or 0)
        if status == 404 or code in {"404", "NoSuchKey", "NotFound"}:
            raise FileNotFoundError(key) from exc


class StorageAdapter(Protocol):
    def delete(self, key: str) -> None: ...
    def put(self, key: str, source: Path) -> None: ...
    def copy_to(self, key: str, destination: Path) -> None: ...
    def local_path(self, key: str) -> Path | None: ...
    def size(self, key: str) -> int: ...
    def chunks(self, key: str, start: int, end: int) -> Iterator[bytes]: ...
    def open_range(
        self, key: str, resolve_range: Callable[[int], tuple[int, int, bool]]
    ) -> tuple[int, int, int, bool, Iterator[bytes]]: ...


class LocalStorage:
    def delete(self, key: str) -> None:
        self.path(key).unlink(missing_ok=True)

    def path(self, key: str) -> Path:
        root = storage_root()
        target = _normalize_resolved_path((root / safe_key(key)).resolve())
        if not target.is_relative_to(root):
            raise ValueError("存储路径越界")
        return target

    def local_path(self, key: str) -> Path | None:
        return self.path(key)

    def put(self, key: str, source: Path) -> None:
        target = self.path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".put-", suffix=".tmp", dir=target.parent)
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            shutil.copyfile(source, tmp_path)
            os.replace(tmp_path, target)
        except BaseException:
            tmp_path.unlink(missing_ok=True)
            raise

    def copy_to(self, key: str, destination: Path) -> None:
        shutil.copyfile(self.path(key), destination)

    def size(self, key: str) -> int:
        return self.path(key).stat().st_size

    def chunks(self, key: str, start: int, end: int) -> Iterator[bytes]:
        if end < start:
            return
        with _open_local_shared_read(self.path(key)) as stream:
            stream.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = stream.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    def open_range(
        self, key: str, resolve_range: Callable[[int], tuple[int, int, bool]]
    ) -> tuple[int, int, int, bool, Iterator[bytes]]:
        stream = _open_local_shared_read(self.path(key))
        try:
            size = os.fstat(stream.fileno()).st_size
            start, end, partial = resolve_range(size)
            if size == 0:
                stream.close()
                return 0, 0, -1, partial, iter(())
            stream.seek(start)
            length = end - start + 1
        except BaseException:
            stream.close()
            raise
        return size, start, end, partial, _RangeStream(stream, lambda raw: _read_file_chunks(raw, length))


class S3Storage:
    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=self.key(key))

    def __init__(self) -> None:
        import boto3

        self.client = boto3.client("s3", endpoint_url=os.getenv("REBORN_S3_ENDPOINT") or None)
        self.bucket = os.environ["REBORN_S3_BUCKET"]
        self.prefix = os.getenv("REBORN_S3_PREFIX", "reborn/").strip("/") + "/"
        if not self.prefix.startswith("reborn/"):
            raise RuntimeError("S3 prefix must remain inside reborn/")

    def key(self, key: str) -> str:
        return self.prefix + safe_key(key)

    def local_path(self, key: str) -> Path | None:
        del key
        return None

    def put(self, key: str, source: Path) -> None:
        self.client.upload_file(str(source), self.bucket, self.key(key))

    def copy_to(self, key: str, destination: Path) -> None:
        try:
            self.client.download_file(self.bucket, self.key(key), str(destination))
        except Exception as exc:
            _raise_if_s3_missing(exc, key)
            raise

    def size(self, key: str) -> int:
        try:
            return int(self.client.head_object(Bucket=self.bucket, Key=self.key(key))["ContentLength"])
        except Exception as exc:
            _raise_if_s3_missing(exc, key)
            raise

    def chunks(self, key: str, start: int, end: int) -> Iterator[bytes]:
        if end < start:
            return
        try:
            stream = self.client.get_object(Bucket=self.bucket, Key=self.key(key), Range=f"bytes={start}-{end}")["Body"]
        except Exception as exc:
            _raise_if_s3_missing(exc, key)
            raise
        try:
            yield from stream.iter_chunks(chunk_size=65536)
        finally:
            stream.close()

    def open_range(
        self, key: str, resolve_range: Callable[[int], tuple[int, int, bool]]
    ) -> tuple[int, int, int, bool, Iterator[bytes]]:
        size = self.size(key)
        start, end, partial = resolve_range(size)
        if size == 0:
            return 0, 0, -1, partial, iter(())
        try:
            body = self.client.get_object(Bucket=self.bucket, Key=self.key(key), Range=f"bytes={start}-{end}")["Body"]
        except Exception as exc:
            _raise_if_s3_missing(exc, key)
            raise
        return size, start, end, partial, _RangeStream(body, _read_s3_chunks)


def get_storage() -> StorageAdapter:
    mode = os.getenv("REBORN_STORAGE", "local")
    if mode == "s3":
        return S3Storage()
    if mode != "local":
        raise RuntimeError("REBORN_STORAGE must be local or s3")
    return LocalStorage()
