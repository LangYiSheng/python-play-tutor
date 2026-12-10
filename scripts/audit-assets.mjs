import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'frontend/public');
const world = JSON.parse(fs.readFileSync(path.join(root, 'shared/world/world.json'), 'utf8'));
const atlasManifestPath = path.join(publicDir, 'assets/pixel/tilesets/super-retro-world/town_tiles.json');
const atlasManifest = JSON.parse(fs.readFileSync(atlasManifestPath, 'utf8'));

// Existence only: attribution and optional click/glow contract references are included.
// The resulting count is not a count of actual runtime downloads or rendered files.
const paths = new Set([
  'assets/pixel/tilesets/super-retro-world/town_tiles.png',
  'assets/pixel/tilesets/super-retro-world/water_anim.png',
  'assets/pixel/tilesets/super-retro-world/town_tiles.json',
  'assets/maps/town_hub_meta.json',
  'assets/pixel/LICENSE.md',
]);

const propUrlByStem = new Map();
for (const [stem, meta] of Object.entries(atlasManifest.props ?? {})) {
  if (typeof meta?.url === 'string') propUrlByStem.set(stem, meta.url.replace(/^\//, ''));
}
for (const section of ['houses', 'doors', 'anims', 'characters', 'farmers', 'animals']) {
  for (const [key, meta] of Object.entries(atlasManifest[section] ?? {})) {
    if (key.includes('chest')) throw new Error(`Retired chest asset found in town_tiles.json: ${section}.${key}`);
    if (typeof meta?.url === 'string') paths.add(meta.url.replace(/^\//, ''));
  }
}

let mapCount = 0;
for (const area of Object.values(world.maps)) {
  if (!area.asset) continue;
  mapCount += 1;
  const relative = area.asset.replace(/^\//, '');
  paths.add(relative);
  const map = JSON.parse(fs.readFileSync(path.join(publicDir, relative), 'utf8'));
  for (const tileset of map.tilesets ?? []) {
    if (tileset.image) paths.add(path.posix.normalize(path.posix.join(path.posix.dirname(relative), tileset.image)));
    if (tileset.source) paths.add(path.posix.normalize(path.posix.join(path.posix.dirname(relative), tileset.source)));
  }
  for (const layer of map.layers) {
    for (const obj of layer.objects ?? []) {
      const texture = obj.properties?.find((p) => p.name === 'texture')?.value;
      if (typeof texture === 'string') paths.add(texture.replace(/^\//, ''));
      const key = obj.properties?.find((p) => p.name === 'sprite')?.value;
      if (typeof key !== 'string' || key === 'srw_town') continue;
      const stem = key.replace(/^srw_/, '');
      if (stem.startsWith('house_')) {
        paths.add(`assets/pixel/buildings/super-retro-world/${stem}.png`);
      } else {
        const mapped = propUrlByStem.get(stem);
        if (!mapped) throw new Error(`Unknown SRW prop reference in ${relative}: ${key}`);
        paths.add(mapped);
      }
    }
  }
}

const townMetaPath = path.join(publicDir, 'assets/maps/town_hub_meta.json');
if (fs.existsSync(townMetaPath)) {
  const townMeta = JSON.parse(fs.readFileSync(townMetaPath, 'utf8'));
  for (const b of townMeta.buildings ?? []) {
    if (b.houseKey && !atlasManifest.houses?.[b.houseKey]) throw new Error(`Missing house in manifest: ${b.houseKey}`);
    if (b.crestKey && !atlasManifest.props?.[b.crestKey]) throw new Error(`Missing crest in manifest: ${b.crestKey}`);
    if (b.door?.doorKey && !atlasManifest.doors?.[b.door.doorKey]) throw new Error(`Missing door in manifest: ${b.door.doorKey}`);
  }
  for (const p of [...(townMeta.props ?? []), ...(townMeta.surroundTrees ?? [])]) {
    if (p.spriteKey === 'town_tiles') continue;
    if (!atlasManifest.props?.[p.spriteKey]) throw new Error(`Missing prop in manifest: ${p.spriteKey}`);
  }
  for (const a of townMeta.animProps ?? []) {
    if (a.kind === 'chest' || String(a.animKey).includes('chest')) throw new Error(`Retired chest in town_hub_meta.json: ${a.id}`);
    if (!atlasManifest.anims?.[a.animKey]) throw new Error(`Missing anim in manifest: ${a.animKey}`);
  }
  for (const f of townMeta.farmers ?? []) {
    if (!atlasManifest.farmers?.[f.spriteKey]) throw new Error(`Missing farmer in manifest: ${f.spriteKey}`);
  }
  for (const v of townMeta.villagers ?? []) {
    if (!atlasManifest.characters?.[v.spriteKey]) throw new Error(`Missing villager sprite in manifest: ${v.spriteKey}`);
  }
  for (const w of townMeta.wildlife ?? []) {
    if (!atlasManifest.animals?.[w.spriteKey]) throw new Error(`Missing wildlife sprite in manifest: ${w.spriteKey}`);
  }
}

if (world.portal_marker?.asset) paths.add(world.portal_marker.asset.replace(/^\//, ''));
const characters = JSON.parse(fs.readFileSync(path.join(root, 'shared/world/characters.json'), 'utf8'));
const ids = new Set();
for (const asset of characters) {
  if (ids.has(asset.id) || !asset.id.startsWith('builtin:') || !['portrait', 'sprite'].includes(asset.kind)) {
    throw new Error('Invalid character catalog: ' + asset.id);
  }
  ids.add(asset.id);
  const rel = asset.url.replace(/^\//, '');
  paths.add(rel);
  if (asset.kind === 'sprite') {
    const png = fs.readFileSync(path.join(publicDir, rel));
    if (png.readUInt32BE(16) !== asset.frame_width * 3 || png.readUInt32BE(20) !== asset.frame_height * 4) {
      throw new Error('Invalid sprite layout: ' + asset.id);
    }
  }
}

for (const rel of [
  'assets/pixel/bgm/track_01.mp3',
  'assets/pixel/sfx/click/click.ogg',
  'assets/pixel/effects/light/glow_soft.png',
]) {
  paths.add(rel);
}

const worldAtlasesPath = path.join(root, 'shared/world/worldAtlases.json');
if (!fs.existsSync(worldAtlasesPath)) {
  throw new Error('Missing shared/world/worldAtlases.json');
}
const worldAtlases = JSON.parse(fs.readFileSync(worldAtlasesPath, 'utf8'));
const atlasDims = new Map();
for (const [atlasId, info] of Object.entries(worldAtlases.atlases ?? {})) {
  const rel = String(info.url ?? '').replace(/^\//, '');
  paths.add(rel);
  const full = path.join(publicDir, rel);
  if (fs.existsSync(full)) {
    const png = fs.readFileSync(full);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== info.width || height !== info.height) {
      throw new Error(`Atlas dimensions mismatch for ${atlasId}: file=${width}x${height}, manifest=${info.width}x${info.height}`);
    }
    atlasDims.set(atlasId, { width, height });
  }
}
for (const [url, rect] of Object.entries(worldAtlases.images ?? {})) {
  const dim = atlasDims.get(rect.atlas);
  if (!dim) throw new Error(`Unknown atlas "${rect.atlas}" for image ${url}`);
  if (rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0 || rect.x + rect.w > dim.width || rect.y + rect.h > dim.height) {
    throw new Error(`Atlas frame out of bounds for ${url}`);
  }
}
for (const [sheetKey, rect] of Object.entries(worldAtlases.sheets ?? {})) {
  const dim = atlasDims.get(rect.atlas);
  if (!dim) throw new Error(`Unknown atlas "${rect.atlas}" for sheet ${sheetKey}`);
  if (rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0 || rect.x + rect.w > dim.width || rect.y + rect.h > dim.height) {
    throw new Error(`Atlas sheet out of bounds for ${sheetKey}`);
  }
}

const missing = [...paths].filter((p) => !fs.existsSync(path.join(publicDir, p)));
if (missing.length) {
  console.error(missing.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Asset existence audit OK: ${paths.size} unique required files across ${mapCount} configured maps and retained contract references (not a runtime usage count).`);
}
