"""Render one PDF page to a bounded JPEG so the model can read what the text layer lost.

Measured on a real lecture deck: 85% of slides carry fewer than 200 characters of text,
and 51% effectively none. The image is therefore the primary input for `presentation`
material; the text layer only supplies anchors.

Poppler builds differ (the Windows 25.02 build has no `-jpeg`), so pages are rendered to
PNG and encoded here — uniform across platforms and keeps the quality knob in one place.
"""

import io
import os
import shutil
import subprocess
import tempfile
from collections import OrderedDict
from collections.abc import Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
import re
from threading import BoundedSemaphore, Event, Lock
from typing import Any

from ..models import Material
from app.materials.storage import LocalStorage, get_storage, storage_root

TARGET_WIDTH = 1600  # 16:9 -> 900 high, ~1.44M px, still inside the provider's per-image token cap
JPEG_QUALITY = 82
MAX_BYTES = 3 * 1024 * 1024
TIMEOUT_SECONDS = 60
_CACHE_LIMIT = 48
_PAGE_CACHE: OrderedDict[tuple[str, str, int], bytes] = OrderedDict()
_PAGE_CACHE_LOCK = Lock()
_RENDER_SEMAPHORE = BoundedSemaphore(4)


@dataclass(frozen=True)
class RenderSource:
    storage_key: str | None
    content: dict[str, Any]


class _InFlightRender:
    def __init__(self) -> None:
        self.event = Event()
        self.result: bytes | None = None
        self.error: BaseException | None = None


_IN_FLIGHT: dict[tuple[str, str, int], _InFlightRender] = {}

_WINRT_RENDER_SCRIPT = r"""
param([string]$PdfPath, [int]$PageNo, [string]$OutPath, [int]$TargetWidth)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]
function AwaitOp($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait() | Out-Null
  return $task.Result
}
function AwaitAct($act) {
  $task = $asTaskAction.Invoke($null, @($act))
  $task.Wait() | Out-Null
}
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]

$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($PdfPath)) ([Windows.Storage.StorageFile])
$doc = AwaitOp ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
if ($PageNo -lt 1 -or $PageNo -gt $doc.PageCount) { exit 2 }
$page = $doc.GetPage([uint32]($PageNo - 1))
$opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
$opts.DestinationWidth = [uint32]$TargetWidth
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
AwaitAct ($page.RenderToStreamAsync($stream, $opts))
$size = [uint32]$stream.Size
$reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
[void](AwaitOp ($reader.LoadAsync($size)) ([uint32]))
$bytes = New-Object byte[] $size
$reader.ReadBytes($bytes)
[System.IO.File]::WriteAllBytes($OutPath, $bytes)
$reader.Dispose(); $stream.Dispose(); $page.Dispose()
"""

_WINRT_BATCH_RENDER_SCRIPT = r"""
param([string]$PdfPath, [string]$OutDir, [int]$TargetWidth, [string]$PagesCsv)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]
function AwaitOp($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait() | Out-Null
  return $task.Result
}
function AwaitAct($act) {
  $task = $asTaskAction.Invoke($null, @($act))
  $task.Wait() | Out-Null
}
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]

$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($PdfPath)) ([Windows.Storage.StorageFile])
$doc = AwaitOp ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
$opts.DestinationWidth = [uint32]$TargetWidth
foreach ($pStr in $PagesCsv.Split(',')) {
  if (-not $pStr) { continue }
  $pageNo = [int]$pStr
  if ($pageNo -lt 1 -or $pageNo -gt $doc.PageCount) { continue }
  $page = $doc.GetPage([uint32]($pageNo - 1))
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  AwaitAct ($page.RenderToStreamAsync($stream, $opts))
  $size = [uint32]$stream.Size
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  [void](AwaitOp ($reader.LoadAsync($size)) ([uint32]))
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $outPath = Join-Path $OutDir ("page-{0:D5}.png" -f $pageNo)
  [System.IO.File]::WriteAllBytes($outPath, $bytes)
  $reader.Dispose()
  $stream.Dispose()
  $page.Dispose()
}
"""

_TRAILING_PAGE_NUM_RE = re.compile(r"-(\d+)\.png$")


def _contiguous_runs(pages: Sequence[int], *, max_chunk: int = 16) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    if not pages:
        return runs
    start = prev = pages[0]
    for p in pages[1:]:
        if p == prev + 1 and (p - start + 1) <= max_chunk:
            prev = p
        else:
            runs.append((start, prev))
            start = prev = p
    runs.append((start, prev))
    return runs


def render_pages_to_dir(
    material: Any,
    page_nos: Sequence[int],
    out_dir: Path,
    *,
    target_width: int = TARGET_WIDTH,
) -> dict[int, Path]:
    """Batch-render requested PDF pages directly to PNG files inside out_dir."""
    wanted = sorted({int(p) for p in page_nos if int(p) >= 1})
    if not wanted:
        return {}
    key = source_key(material)
    if not key:
        return {}
    out_dir.mkdir(parents=True, exist_ok=True)
    binary = shutil.which("pdftoppm")
    use_winrt = binary is None and os.name == "nt"
    if binary is None and not use_winrt:
        return {}

    wanted_set = set(wanted)
    result: dict[int, Path] = {}
    with tempfile.TemporaryDirectory(prefix="narr-batch-", dir=storage_root()) as tmp_name:
        tmp = Path(tmp_name)
        try:
            with _open_pdf_source(key, tmp) as source:
                if binary is not None:
                    runs = _contiguous_runs(wanted, max_chunk=16)

                    def _run_pdftoppm(idx_run: tuple[int, tuple[int, int]]) -> dict[int, Path]:
                        idx, (first_p, last_p) = idx_run
                        prefix = out_dir / f"batch{idx}-page"
                        command = [
                            binary,
                            "-png",
                            "-f",
                            str(first_p),
                            "-l",
                            str(last_p),
                            "-scale-to-x",
                            str(target_width),
                            "-scale-to-y",
                            "-1",
                            str(source),
                            str(prefix),
                        ]
                        proc = subprocess.run(
                            command,
                            capture_output=True,
                            timeout=max(TIMEOUT_SECONDS, (last_p - first_p + 1) * 8),
                            check=False,
                        )
                        if proc.returncode != 0:
                            return {}
                        found: dict[int, Path] = {}
                        for png in out_dir.glob(f"batch{idx}-page-*.png"):
                            match = _TRAILING_PAGE_NUM_RE.search(png.name)
                            if not match:
                                continue
                            pno = int(match.group(1))
                            if pno in wanted_set and png.stat().st_size > 0:
                                found[pno] = png
                        return found

                    workers = min(4, len(runs))
                    if workers <= 1:
                        result.update(_run_pdftoppm((0, runs[0])))
                    else:
                        with ThreadPoolExecutor(max_workers=workers) as pool:
                            for chunk_map in pool.map(_run_pdftoppm, enumerate(runs)):
                                result.update(chunk_map)
                    return result

                ps = shutil.which("powershell.exe") or shutil.which("powershell")
                if not ps:
                    return {}
                script = tmp / "winrt_pdf_batch.ps1"
                script.write_text(_WINRT_BATCH_RENDER_SCRIPT, encoding="utf-8")
                # Split large decks into 2 parallel WinRT workers to halve cold render latency.
                chunks = (
                    [wanted[: len(wanted) // 2], wanted[len(wanted) // 2 :]]
                    if len(wanted) >= 24
                    else [wanted]
                )

                def _run_winrt_chunk(chunk_pages: list[int]) -> None:
                    csv_pages = ",".join(str(p) for p in chunk_pages)
                    subprocess.run(
                        [
                            ps,
                            "-NoProfile",
                            "-NonInteractive",
                            "-ExecutionPolicy",
                            "Bypass",
                            "-File",
                            str(script),
                            "-PdfPath",
                            str(source.resolve()),
                            "-OutDir",
                            str(out_dir.resolve()),
                            "-TargetWidth",
                            str(target_width),
                            "-PagesCsv",
                            csv_pages,
                        ],
                        capture_output=True,
                        timeout=max(TIMEOUT_SECONDS, len(chunk_pages) * 8),
                        check=False,
                    )

                if len(chunks) == 1:
                    _run_winrt_chunk(chunks[0])
                else:
                    with ThreadPoolExecutor(max_workers=len(chunks)) as pool:
                        list(pool.map(_run_winrt_chunk, chunks))

                for pno in wanted:
                    candidate = out_dir / f"page-{pno:05d}.png"
                    if candidate.is_file() and candidate.stat().st_size > 0:
                        result[pno] = candidate
                return result
        except (FileNotFoundError, OSError, subprocess.TimeoutExpired):
            return result


def _render_with_windows_winrt(source: Path, page_no: int, out_png: Path, tmp: Path) -> bool:
    """Render one PDF page on local Windows using built-in WinRT Windows.Data.Pdf (zero external tools)."""
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        return False
    script = tmp / "winrt_pdf_page.ps1"
    script.write_text(_WINRT_RENDER_SCRIPT, encoding="utf-8")
    try:
        proc = subprocess.run(
            [
                ps,
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(script),
                "-PdfPath",
                str(source.resolve()),
                "-PageNo",
                str(page_no),
                "-OutPath",
                str(out_png.resolve()),
                "-TargetWidth",
                str(TARGET_WIDTH),
            ],
            capture_output=True,
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise ValueError("页图渲染超时") from exc
    if proc.returncode == 2:
        raise ValueError("页图渲染失败，可能页码超出范围")
    return proc.returncode == 0 and out_png.exists() and out_png.stat().st_size > 0


def source_descriptor(material: Material) -> RenderSource:
    """Extract pure detached render metadata before releasing the database transaction."""
    raw = material.content or {}
    preview = raw.get("preview_key")
    return RenderSource(
        storage_key=material.storage_key,
        content={"preview_key": preview} if isinstance(preview, str) else {},
    )


def source_key(material: Any) -> str | None:
    """The converted preview is what students read, so it is what the teacher narrates."""
    if material is None:
        return None
    if isinstance(material, str):
        return material if material.lower().endswith(".pdf") else None
    content = getattr(material, "content", None) or {}
    preview = content.get("preview_key")
    key = preview if isinstance(preview, str) and preview.strip() else getattr(material, "storage_key", None)
    return key if isinstance(key, str) and key.lower().endswith(".pdf") else None


@contextmanager
def _open_pdf_source(key: str, tmp: Path) -> Iterator[Path]:
    storage = get_storage()
    if isinstance(storage, LocalStorage):
        direct = storage.path(key)
        if not direct.is_file():
            raise FileNotFoundError(key)
        yield direct
        return
    source = tmp / "source.pdf"
    storage.copy_to(key, source)
    yield source


def render_page_pdf(material: Any, page_no: int) -> bytes | None:
    """Slice one exact PDF page so browser preview stays strictly synced to page_no."""
    if page_no < 1:
        return None
    key = source_key(material)
    if not key:
        return None
    from pypdf import PdfReader, PdfWriter

    with tempfile.TemporaryDirectory(prefix="narr-pdf-", dir=storage_root()) as tmp_name:
        try:
            with _open_pdf_source(key, Path(tmp_name)) as source:
                reader = PdfReader(str(source))
                if page_no > len(reader.pages):
                    return None
                writer = PdfWriter()
                writer.add_page(reader.pages[page_no - 1])
                buf = io.BytesIO()
                writer.write(buf)
                return buf.getvalue()
        except (FileNotFoundError, OSError):
            return None


def _render_uncached(key: str, page_no: int) -> bytes | None:
    binary = shutil.which("pdftoppm")
    use_winrt = binary is None and os.name == "nt"
    if binary is None and not use_winrt:
        raise ValueError("缺少 PDF 渲染工具（poppler-utils），无法生成页图")
    with tempfile.TemporaryDirectory(prefix="narr-", dir=storage_root()) as tmp_name:
        tmp = Path(tmp_name)
        with _open_pdf_source(key, tmp) as source:
            if binary is not None:
                prefix = tmp / f"page-{page_no}"
                command = [
                    binary,
                    "-png",
                    "-f",
                    str(page_no),
                    "-l",
                    str(page_no),
                    "-scale-to-x",
                    str(TARGET_WIDTH),
                    "-scale-to-y",
                    "-1",
                    str(source),
                    str(prefix),
                ]
                try:
                    subprocess.run(command, check=True, timeout=TIMEOUT_SECONDS, capture_output=True)
                except subprocess.TimeoutExpired as exc:
                    raise ValueError("页图渲染超时") from exc
                except subprocess.CalledProcessError as exc:
                    raise ValueError("页图渲染失败，可能页码超出范围") from exc
                produced = sorted(tmp.glob("page-*.png"))
                if not produced:
                    return None
                return _encode(produced[0])
            out_png = tmp / f"page-{page_no}.png"
            if not _render_with_windows_winrt(source, page_no, out_png, tmp):
                raise ValueError("缺少 PDF 渲染工具（poppler-utils），无法生成页图")
            return _encode(out_png)


def render_page(material: Any, page_no: int) -> bytes | None:
    """Return JPEG bytes for one page, or None when the material has no readable source."""
    if page_no < 1:
        raise ValueError("页图渲染失败，可能页码超出范围")
    key = source_key(material)
    if not key:
        return None
    cache_key = (str(storage_root()), key, page_no)
    with _PAGE_CACHE_LOCK:
        cached = _PAGE_CACHE.get(cache_key)
        if cached is not None:
            _PAGE_CACHE.move_to_end(cache_key)
            return cached
        flight = _IN_FLIGHT.get(cache_key)
        is_leader = flight is None
        if flight is None:
            flight = _InFlightRender()
            _IN_FLIGHT[cache_key] = flight

    if not is_leader:
        flight.event.wait()
        if flight.error is not None:
            if isinstance(flight.error, ValueError):
                raise ValueError(str(flight.error))
            raise flight.error
        return flight.result

    try:
        with _RENDER_SEMAPHORE:
            encoded = _render_uncached(key, page_no)
        if encoded is not None:
            with _PAGE_CACHE_LOCK:
                _PAGE_CACHE[cache_key] = encoded
                _PAGE_CACHE.move_to_end(cache_key)
                while len(_PAGE_CACHE) > _CACHE_LIMIT:
                    _PAGE_CACHE.popitem(last=False)
        flight.result = encoded
        return encoded
    except BaseException as exc:
        flight.error = exc
        raise
    finally:
        with _PAGE_CACHE_LOCK:
            _IN_FLIGHT.pop(cache_key, None)
        flight.event.set()


def _encode(png: Path) -> bytes:
    """JPEG keeps a 1600x900 slide around 200KB, well under the request budget."""
    try:
        from PIL import Image
    except ImportError as exc:  # pragma: no cover - Pillow is a locked dependency
        raise ValueError("缺少图片编码依赖，无法生成页图") from exc
    buffer = io.BytesIO()
    with Image.open(png) as image:
        if image.mode in ("RGBA", "LA") or "transparency" in image.info:
            rgba = image.convert("RGBA")
            canvas = Image.new("RGB", rgba.size, (255, 255, 255))
            canvas.paste(rgba, mask=rgba.split()[3])
            canvas.save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True)
        else:
            image.convert("RGB").save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    data = buffer.getvalue()
    if len(data) > MAX_BYTES:
        raise ValueError("页图过大，无法作为讲解输入")
    return data
