export interface DyeSpec {
  hue: number;
  sat: number;
  light: number;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hn = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hueToRgb(p, q, hn + 1 / 3) * 255),
    Math.round(hueToRgb(p, q, hn) * 255),
    Math.round(hueToRgb(p, q, hn - 1 / 3) * 255),
  ];
}

function normalizeDelta(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return Math.abs(value) > 1.5 ? value / 100 : value;
}

function isMultiplierMode(sat: number, light: number): boolean {
  return sat >= 0.15 && sat <= 2.5 && light >= 0.4 && light <= 2.5;
}

function isWarmSkinPixel(
  r: number,
  g: number,
  b: number,
  h: number,
  s: number,
  l: number,
): boolean {
  return (
    h >= 12 &&
    h <= 44 &&
    s >= 0.14 &&
    s <= 0.68 &&
    l >= 0.44 &&
    l <= 0.88 &&
    r > g &&
    g >= b
  );
}

export function isNeutralDyeSpec(dye: DyeSpec | null | undefined): boolean {
  if (!dye) return true;
  const zeroHue = !dye.hue || dye.hue % 360 === 0;
  if (!zeroHue) return false;
  if (!dye.sat && !dye.light) return true;
  return Math.abs(dye.sat - 1) < 0.005 && Math.abs(dye.light - 1) < 0.005;
}

export function applyDyePixels(data: Uint8ClampedArray, dye: DyeSpec): void {
  if (isNeutralDyeSpec(dye)) return;
  const hueVal = Number.isFinite(dye.hue) ? dye.hue : 0;
  const targetHue = ((hueVal % 360) + 360) % 360;
  const multiplier = isMultiplierMode(dye.sat, dye.light);
  const satDelta = normalizeDelta(dye.sat);
  const lightDelta = normalizeDelta(dye.light);

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] ?? 0;
    if (a < 16) continue;
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    if (Math.max(r, g, b) < 38) continue;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l <= 0.08) continue;

    if (multiplier) {
      if (l < 0.14 || l > 0.9 || s < 0.12) continue;
      if (isWarmSkinPixel(r, g, b, h, s, l)) continue;
      const nextS = Math.max(0.08, Math.min(1, s * dye.sat));
      const nextL = Math.max(0.12, Math.min(0.92, l * dye.light));
      const [nr, ng, nb] = hslToRgb(targetHue, nextS, nextL);
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    } else {
      const nextH = (((h + hueVal) % 360) + 360) % 360;
      const nextS = Math.max(0, Math.min(1, s + satDelta));
      const nextL = Math.max(0.06, Math.min(0.98, l + lightDelta));
      const [nr, ng, nb] = hslToRgb(nextH, nextS, nextL);
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    }
  }
}
