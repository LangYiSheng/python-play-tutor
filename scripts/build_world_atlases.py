#!/usr/bin/env python3
"""将前端散装像素贴图打包为 3 张紧凑运行时图集，并同步全量内容哈希版本。

用法：
    python scripts/build_world_atlases.py                # 打包图集 + 写清单 + 同步 SRW_ASSET_VERSION
    python scripts/build_world_atlases.py --check        # 只读校验图集、清单与版本号是否与当前资产一致
    python scripts/build_world_atlases.py --sync-version # 仅重新计算并同步 SRW_ASSET_VERSION

产物：
    frontend/public/assets/pixel/atlases/world_props.png
    frontend/public/assets/pixel/atlases/world_characters.png
    frontend/public/assets/pixel/atlases/world_creatures.png
    shared/world/worldAtlases.json
    shared/world/srwAssets.config.ts (更新 SRW_ASSET_VERSION)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image

REPO = Path(__file__).resolve().parent.parent
PUBLIC = REPO / "frontend/public"
PIXEL = PUBLIC / "assets/pixel"
MAPS_DIR = PUBLIC / "assets/maps"
ATLAS_DIR = PIXEL / "atlases"
TILESET_MANIFEST = PIXEL / "tilesets/super-retro-world/town_tiles.json"
ATLAS_MANIFEST_OUT = REPO / "shared/world/worldAtlases.json"
SRW_CONFIG_TS = REPO / "shared/world/srwAssets.config.ts"

PADDING = 2

STATIC_PROP_DIRS = (
    "buildings/super-retro-world",
    "props/super-retro-world/barrels",
    "props/super-retro-world/books",
    "props/super-retro-world/crates",
    "props/super-retro-world/crops",
    "props/super-retro-world/lamps",
    "props/super-retro-world/potted_plants",
    "props/super-retro-world/rocks",
    "props/super-retro-world/town",
    "props/super-retro-world/trees",
    "props/super-retro-world/library",
    "props/super-retro-world/mayor-hall",
    "props/super-retro-world/practice-hall",
    "props/super-retro-world/teaching-rooms",
    "props/market",
)

EXTRA_STATIC_FILES = (
    "effects/light/glow_soft.png",
    "ui/portal-chevron-up.png",
)


def to_public_url(path: Path) -> str:
    rel = path.relative_to(PUBLIC).as_posix()
    return "/" + rel


def png_bytes(im: Image.Image) -> bytes:
    buf = BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def next_multiple_of_16(value: int) -> int:
    return max(16, int(math.ceil(value / 16.0)) * 16)


def pack_shelf(
    items: list[tuple[str, Image.Image]],
    max_width: int,
    padding: int = PADDING,
) -> tuple[Image.Image, dict[str, tuple[int, int, int, int]]]:
    """Deterministic height-sorted shelf packer with transparent padding."""
    ordered = sorted(items, key=lambda pair: (-pair[1].height, -pair[1].width, pair[0]))
    placements: dict[str, tuple[int, int, int, int]] = {}
    x = padding
    y = padding
    shelf_h = 0
    used_w = padding

    for key, im in ordered:
        w, h = im.size
        if x > padding and x + w + padding > max_width:
            y += shelf_h + padding
            x = padding
            shelf_h = 0
        placements[key] = (x, y, w, h)
        x += w + padding
        shelf_h = max(shelf_h, h)
        used_w = max(used_w, x)

    total_w = next_multiple_of_16(used_w)
    total_h = next_multiple_of_16(y + shelf_h + padding)
    canvas = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
    for key, im in ordered:
        px, py, _, _ = placements[key]
        canvas.paste(im.convert("RGBA"), (px, py))
    return canvas, placements


def pack_uniform_grid(
    items: list[tuple[str, Image.Image]],
    columns: int,
    padding: int = PADDING,
) -> tuple[Image.Image, dict[str, tuple[int, int, int, int]]]:
    """Deterministic uniform grid packer for equal-sized character spritesheets."""
    ordered = sorted(items, key=lambda pair: pair[0])
    if not ordered:
        raise ValueError("Cannot pack an empty character sheet list")
    cell_w = max(im.width for _, im in ordered)
    cell_h = max(im.height for _, im in ordered)
    rows = int(math.ceil(len(ordered) / columns))
    total_w = next_multiple_of_16(padding + columns * (cell_w + padding))
    total_h = next_multiple_of_16(padding + rows * (cell_h + padding))
    canvas = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
    placements: dict[str, tuple[int, int, int, int]] = {}
    for idx, (key, im) in enumerate(ordered):
        col = idx % columns
        row = idx // columns
        px = padding + col * (cell_w + padding)
        py = padding + row * (cell_h + padding)
        canvas.paste(im.convert("RGBA"), (px, py))
        placements[key] = (px, py, im.width, im.height)
    return canvas, placements


def collect_static_props() -> list[tuple[str, Image.Image]]:
    items: list[tuple[str, Image.Image]] = []
    seen: set[str] = set()
    for rel_dir in STATIC_PROP_DIRS:
        directory = PIXEL / rel_dir
        if not directory.is_dir():
            continue
        for png in sorted(directory.glob("*.png")):
            url = to_public_url(png)
            if url in seen:
                continue
            seen.add(url)
            with Image.open(png) as raw:
                items.append((url, raw.convert("RGBA")))
    for rel_file in EXTRA_STATIC_FILES:
        png = PIXEL / rel_file
        if not png.is_file():
            raise FileNotFoundError(f"Missing required static pixel asset: {png}")
        url = to_public_url(png)
        if url in seen:
            continue
        seen.add(url)
        with Image.open(png) as raw:
            items.append((url, raw.convert("RGBA")))
    return items


def collect_sheets(manifest: dict[str, Any]) -> tuple[
    list[tuple[str, Image.Image, dict[str, Any]]],
    list[tuple[str, Image.Image, dict[str, Any]]],
]:
    char_entries: list[tuple[str, Image.Image, dict[str, Any]]] = []
    creature_entries: list[tuple[str, Image.Image, dict[str, Any]]] = []

    for key, spec in sorted((manifest.get("characters") or {}).items()):
        url = str(spec["url"])
        path = PUBLIC / url.lstrip("/")
        with Image.open(path) as raw:
            im = raw.convert("RGBA")
        fw = int(spec["frameWidth"])
        fh = int(spec["frameHeight"])
        char_entries.append((
            key,
            im,
            {
                "url": url,
                "fw": fw,
                "fh": fh,
                "cols": max(1, im.width // fw),
                "rows": max(1, im.height // fh),
            },
        ))

    for section in ("animals", "farmers", "doors", "anims"):
        for key, spec in sorted((manifest.get(section) or {}).items()):
            url = str(spec["url"])
            path = PUBLIC / url.lstrip("/")
            with Image.open(path) as raw:
                im = raw.convert("RGBA")
            fw = int(spec["frameWidth"])
            fh = int(spec["frameHeight"])
            cols = int(spec.get("cols") or max(1, im.width // fw))
            rows = int(spec.get("rows") or max(1, im.height // fh))
            creature_entries.append((
                key,
                im,
                {
                    "url": url,
                    "fw": fw,
                    "fh": fh,
                    "cols": cols,
                    "rows": rows,
                },
            ))

    return char_entries, creature_entries


def build_atlases_in_memory() -> tuple[dict[str, bytes], dict[str, Any]]:
    manifest = json.loads(TILESET_MANIFEST.read_text(encoding="utf-8"))

    static_items = collect_static_props()
    props_img, props_rects = pack_shelf(static_items, max_width=640)

    char_entries, creature_entries = collect_sheets(manifest)
    chars_img, chars_rects = pack_uniform_grid(
        [(k, im) for k, im, _ in char_entries],
        columns=8,
    )
    creatures_img, creatures_rects = pack_shelf(
        [(k, im) for k, im, _ in creature_entries],
        max_width=512,
    )

    atlas_bytes = {
        "world_props.png": png_bytes(props_img),
        "world_characters.png": png_bytes(chars_img),
        "world_creatures.png": png_bytes(creatures_img),
    }

    images_out: dict[str, Any] = {}
    for url in sorted(props_rects):
        x, y, w, h = props_rects[url]
        images_out[url] = {
            "atlas": "world_props",
            "x": x,
            "y": y,
            "w": w,
            "h": h,
        }

    sheets_out: dict[str, Any] = {}
    for key, _, meta in sorted(char_entries, key=lambda row: row[0]):
        x, y, w, h = chars_rects[key]
        sheets_out[key] = {
            "atlas": "world_characters",
            "url": meta["url"],
            "x": x,
            "y": y,
            "w": w,
            "h": h,
            "fw": meta["fw"],
            "fh": meta["fh"],
            "cols": meta["cols"],
            "rows": meta["rows"],
        }
    for key, _, meta in sorted(creature_entries, key=lambda row: row[0]):
        x, y, w, h = creatures_rects[key]
        sheets_out[key] = {
            "atlas": "world_creatures",
            "url": meta["url"],
            "x": x,
            "y": y,
            "w": w,
            "h": h,
            "fw": meta["fw"],
            "fh": meta["fh"],
            "cols": meta["cols"],
            "rows": meta["rows"],
        }

    atlas_manifest = {
        "version": 1,
        "atlases": {
            "world_props": {
                "key": "atlas:world_props",
                "url": "/assets/pixel/atlases/world_props.png",
                "width": props_img.width,
                "height": props_img.height,
            },
            "world_characters": {
                "key": "atlas:world_characters",
                "url": "/assets/pixel/atlases/world_characters.png",
                "width": chars_img.width,
                "height": chars_img.height,
            },
            "world_creatures": {
                "key": "atlas:world_creatures",
                "url": "/assets/pixel/atlases/world_creatures.png",
                "width": creatures_img.width,
                "height": creatures_img.height,
            },
        },
        "images": images_out,
        "sheets": sheets_out,
    }
    return atlas_bytes, atlas_manifest


def compute_full_asset_version(
    atlas_bytes_override: dict[str, bytes] | None = None,
    atlas_manifest_bytes_override: bytes | None = None,
) -> str:
    """Compute content hash across all versioned world/map/pixel/portrait/audio assets."""
    digest = hashlib.sha256()

    # 1. Packed atlases and shared atlas manifest
    for filename in ("world_props.png", "world_characters.png", "world_creatures.png"):
        digest.update(f"atlas:{filename}".encode("utf-8"))
        if atlas_bytes_override is not None and filename in atlas_bytes_override:
            digest.update(atlas_bytes_override[filename])
        else:
            p = ATLAS_DIR / filename
            if p.is_file():
                digest.update(p.read_bytes())

    digest.update(b"manifest:worldAtlases.json")
    if atlas_manifest_bytes_override is not None:
        digest.update(atlas_manifest_bytes_override)
    elif ATLAS_MANIFEST_OUT.is_file():
        digest.update(ATLAS_MANIFEST_OUT.read_bytes())

    # 2. Tilesets and SRW manifest
    tileset_dir = PIXEL / "tilesets/super-retro-world"
    for name in ("town_tiles.png", "water_anim.png", "town_tiles.json", "farming_source.png"):
        p = tileset_dir / name
        if p.is_file():
            digest.update(f"tileset:{name}".encode("utf-8"))
            digest.update(p.read_bytes())

    # 3. Builtin portraits (webp/png)
    portraits_dir = PIXEL / "portraits/galgame"
    if portraits_dir.is_dir():
        for portrait in sorted(
            p for p in portraits_dir.iterdir()
            if p.is_file() and p.suffix.lower() in {".webp", ".png", ".jpg", ".jpeg"}
        ):
            digest.update(f"portrait:{portrait.name}".encode("utf-8"))
            digest.update(portrait.read_bytes())

    # 4. Active BGM
    bgm_file = PIXEL / "bgm/track_01.mp3"
    if bgm_file.is_file():
        digest.update(b"bgm:track_01.mp3")
        digest.update(bgm_file.read_bytes())

    # 5. All map JSON and metadata files
    if MAPS_DIR.is_dir():
        for map_file in sorted(MAPS_DIR.glob("*.json")):
            digest.update(f"map:{map_file.name}".encode("utf-8"))
            digest.update(map_file.read_bytes())

    return digest.hexdigest()[:10]


def read_current_srw_version() -> str:
    text = SRW_CONFIG_TS.read_text(encoding="utf-8")
    match = re.search(r"export const SRW_ASSET_VERSION = '([0-9a-f]+)' as const;", text)
    if not match:
        raise ValueError(f"Could not find SRW_ASSET_VERSION in {SRW_CONFIG_TS}")
    return match.group(1)


def update_srw_version(version: str) -> bool:
    text = SRW_CONFIG_TS.read_text(encoding="utf-8")
    updated, count = re.subn(
        r"export const SRW_ASSET_VERSION = '[0-9a-f]+' as const;",
        f"export const SRW_ASSET_VERSION = '{version}' as const;",
        text,
        count=1,
    )
    if count != 1:
        raise ValueError(f"Could not replace SRW_ASSET_VERSION in {SRW_CONFIG_TS}")
    if updated == text:
        return False
    SRW_CONFIG_TS.write_text(updated, encoding="utf-8", newline="\n")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="Build or check packed world sprite atlases.")
    parser.add_argument("--check", action="store_true", help="Verify atlases, manifest, and asset version without writing.")
    parser.add_argument("--sync-version", action="store_true", help="Only recompute and sync SRW_ASSET_VERSION.")
    args = parser.parse_args()

    if args.sync_version:
        version = compute_full_asset_version()
        if args.check:
            current = read_current_srw_version()
            if current != version:
                print(f"SRW_ASSET_VERSION mismatch: config={current}, expected={version}", file=sys.stderr)
                return 1
            print(f"SRW_ASSET_VERSION OK: {version}")
            return 0
        changed = update_srw_version(version)
        print(f"SRW_ASSET_VERSION {'updated' if changed else 'unchanged'}: {version}")
        return 0

    atlas_bytes, atlas_manifest = build_atlases_in_memory()
    manifest_bytes = (json.dumps(atlas_manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    version = compute_full_asset_version(atlas_bytes, manifest_bytes)

    if args.check:
        errors: list[str] = []
        for filename, expected_bytes in atlas_bytes.items():
            path = ATLAS_DIR / filename
            if not path.is_file():
                errors.append(f"Missing atlas image: {path.relative_to(REPO)}")
            elif path.read_bytes() != expected_bytes:
                errors.append(f"Outdated atlas image: {path.relative_to(REPO)}")
        if not ATLAS_MANIFEST_OUT.is_file():
            errors.append(f"Missing atlas manifest: {ATLAS_MANIFEST_OUT.relative_to(REPO)}")
        elif ATLAS_MANIFEST_OUT.read_bytes() != manifest_bytes:
            errors.append(f"Outdated atlas manifest: {ATLAS_MANIFEST_OUT.relative_to(REPO)}")
        current_version = read_current_srw_version()
        if current_version != version:
            errors.append(f"Outdated SRW_ASSET_VERSION: config={current_version}, expected={version}")
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        print(
            f"World atlases OK: 3 atlases ({len(atlas_manifest['images'])} images, "
            f"{len(atlas_manifest['sheets'])} sheets), version={version}"
        )
        return 0

    ATLAS_DIR.mkdir(parents=True, exist_ok=True)
    for filename, data in atlas_bytes.items():
        (ATLAS_DIR / filename).write_bytes(data)
    ATLAS_MANIFEST_OUT.write_bytes(manifest_bytes)
    update_srw_version(version)

    total_kb = sum(len(b) for b in atlas_bytes.values()) / 1024.0
    print(
        f"Built 3 world atlases ({total_kb:.1f} KB total): "
        f"{len(atlas_manifest['images'])} static images + {len(atlas_manifest['sheets'])} spritesheets; "
        f"SRW_ASSET_VERSION={version}"
    )
    for name, info in atlas_manifest["atlases"].items():
        size_kb = len(atlas_bytes[f"{name}.png"]) / 1024.0
        print(f"  - {name}: {info['width']}x{info['height']} ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
