import { pageRanges } from "./graph-layout";
import { BRANCH_COLORS, type GNode } from "./studio-graph-layout";

export type RadialViewMode = "progressive" | "all";

export const ASTROLABE_DARK_COLORS = [
  "#38bdf8",
  "#4ade80",
  "#fbbf24",
  "#a78bfa",
  "#60a5fa",
  "#fb7185",
  "#2dd4bf",
  "#f59e0b",
] as const;

export interface RadialBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RadialLabelPos {
  lx: number;
  ly: number;
  anchor: "start" | "middle" | "end";
  showMeta: boolean;
  box: RadialBox;
}

export interface RadialRingNode {
  id: string;
  groupId: string;
  parentId: string;
  node: GNode;
  ring: number;
  r: number;
  side: 1 | -1;
  x: number;
  y: number;
  theta: number;
  rot: number;
  flip: boolean;
  label: string;
  metaText: string;
  hasPages: boolean;
  hasChildren: boolean;
  hasExpandedChildren: boolean;
  isFresh: boolean;
  color: string;
  labelMode: "horizontal" | "radial-in" | "radial-out";
  labelPos: RadialLabelPos;
}

export interface RadialRing {
  depth: number;
  r: number;
  nodes: RadialRingNode[];
  isOuterFresh: boolean;
}

export interface RadialEdge {
  id: string;
  depth: number;
  groupId: string;
  sourceId: string;
  targetId: string;
  color: string;
  isFresh: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  d: string;
}

export interface RadialSector {
  key: string;
  groupId: string;
  color: string;
  nebulaD: string;
  arcD: string;
}

export interface RadialStarDust {
  cx: number;
  cy: number;
  r: number;
  opacity: number;
}

export interface RadialScene {
  scopeMode: "course" | "chapter";
  isExpandAll: boolean;
  R0: number;
  maxVisibleRing: number;
  outerR: number;
  coreTitleLines: string[];
  coreSub: string;
  sectors: RadialSector[];
  rings: RadialRing[];
  allNodes: RadialRingNode[];
  edges: RadialEdge[];
  stars: RadialStarDust[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface RadialGroup {
  id: string;
  node: GNode;
  label: string;
  color: string;
  items: {
    id: string;
    node: GNode;
    label: string;
    metaText: string;
    hasPages: boolean;
  }[];
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

function isWideChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    code > 0x2e80 ||
    (code >= 0x2010 && code <= 0x203f) ||
    (code >= 0xff00 && code <= 0xffef)
  );
}

function resolveFontFamily(): string {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const bodyFont = getComputedStyle(document.body).fontFamily;
    if (bodyFont) return bodyFont;
    const varFont = getComputedStyle(document.documentElement)
      .getPropertyValue("--font-sans")
      .trim();
    if (varFont) return varFont;
  }
  return "'Inter', 'PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', 'Helvetica Neue', sans-serif";
}

export function measureTextWidth(
  text: string,
  size: number,
  weight: number | string = 700,
): number {
  if (!text) return 0;
  if (measureCtx === undefined && typeof document !== "undefined") {
    const isJsdom =
      typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isJsdom) {
      measureCtx = null;
    } else {
      try {
        measureCtx = document.createElement("canvas").getContext("2d");
      } catch {
        measureCtx = null;
      }
    }
  }
  if (measureCtx) {
    measureCtx.font = `${weight} ${size}px ${resolveFontFamily()}`;
    return Math.ceil(measureCtx.measureText(text).width * 1.04);
  }
  return Math.ceil(
    [...text].reduce((w, ch) => w + (isWideChar(ch) ? size : size * 0.68), 0),
  );
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function nodePathIds(n: GNode): string[] {
  const out: string[] = [];
  let cur: GNode | null = n;
  while (cur && cur.depth > 0) {
    out.unshift(cur.id);
    cur = cur.parent;
  }
  return out;
}

function trimToWidth(
  text: string,
  maxW: number,
  size: number,
  weight: number | string = 700,
): string {
  if (measureTextWidth(text, size, weight) <= maxW) return text;
  const chars = [...text];
  while (
    chars.length > 1 &&
    measureTextWidth(`${chars.join("")}…`, size, weight) > maxW
  ) {
    chars.pop();
  }
  return `${chars.join("")}…`;
}

function wrapCoreTitle(str: string, maxW = 74): string[] {
  const clean = str.trim() || "知识图谱";
  if (measureTextWidth(clean, 13, 700) <= maxW) return [clean];
  const asciiCjk = clean.match(
    /^([A-Za-z0-9][A-Za-z0-9\s._+-]{0,10}?)([^\p{ASCII}].*)$/u,
  );
  if (asciiCjk && asciiCjk[1].trim() && asciiCjk[2].trim()) {
    const p1 = trimToWidth(asciiCjk[1].trim(), maxW, 13, 700);
    const p2 = trimToWidth(asciiCjk[2].trim(), maxW, 13, 700);
    return [p1, p2];
  }
  const chars = [...clean];
  const mid = Math.ceil(chars.length / 2);
  const l1 = trimToWidth(chars.slice(0, mid).join(""), maxW, 13, 700);
  const l2 = trimToWidth(chars.slice(mid).join(""), maxW, 13, 700);
  return l2 ? [l1, l2] : [l1];
}

function countDescendantPoints(n: GNode): number {
  if (n.kind === "point") return 1;
  return n.children.reduce((acc, c) => acc + countDescendantPoints(c), 0);
}

function nodeMetaText(n: GNode): string {
  if (n.kind === "chapter") {
    const pts = countDescendantPoints(n);
    const hasSections = n.children.some((c) => c.kind === "section");
    if (pts > 0 && hasSections) return `${n.children.length} 节 · ${pts} 点`;
    if (pts > 0) return `${pts} 点`;
    if (n.children.length > 0) return `${n.children.length} 节`;
    return n.pages.length ? `P${pageRanges(n.pages)}` : "";
  }
  if (n.kind === "section") {
    if (n.children.length > 0) return `${n.children.length} 点`;
    return n.pages.length ? `P${pageRanges(n.pages)}` : "";
  }
  if (n.children.length > 0) return `${n.children.length} 项`;
  return n.pages.length ? `P${pageRanges(n.pages)}` : "";
}

function buildCoreSpoke(
  R0: number,
  target: { x: number; y: number; theta: number },
) {
  const cos = Math.cos(target.theta);
  const sin = Math.sin(target.theta);
  const x1 = cos * R0;
  const y1 = sin * R0;
  const x2 = target.x;
  const y2 = target.y;
  return {
    x1,
    y1,
    x2,
    y2,
    c1x: x1 + (x2 - x1) / 3,
    c1y: y1 + (y2 - y1) / 3,
    c2x: x1 + ((x2 - x1) * 2) / 3,
    c2y: y1 + ((y2 - y1) * 2) / 3,
    d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
  };
}

function buildPolarRadialCurve(
  x1: number,
  y1: number,
  r1: number,
  theta1: number,
  x2: number,
  y2: number,
  r2: number,
  theta2: number,
  c1T = 0.36,
  c2T = 0.64,
) {
  let dTheta = theta2 - theta1;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;
  const absD = Math.abs(dTheta);
  const c1Factor = absD > 0.35 ? Math.min(0.24, (absD - 0.35) * 0.28) : 0;
  const c2Factor = absD > 0.45 ? 0.82 : 0.94;
  const rC1 = r1 + (r2 - r1) * c1T;
  const rC2 = r1 + (r2 - r1) * c2T;
  const thetaC1 = theta1 + dTheta * c1Factor;
  const thetaC2 = theta1 + dTheta * c2Factor;
  const c1x = Math.cos(thetaC1) * rC1;
  const c1y = Math.sin(thetaC1) * rC1;
  const c2x = Math.cos(thetaC2) * rC2;
  const c2y = Math.sin(thetaC2) * rC2;
  return {
    x1,
    y1,
    x2,
    y2,
    c1x,
    c1y,
    c2x,
    c2y,
    d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`,
  };
}

function sampleCubic(
  x0: number,
  y0: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x3: number,
  y3: number,
  steps = [0.18, 0.42, 0.68],
) {
  return steps.map((t) => {
    const mt = 1 - t;
    return {
      x:
        mt * mt * mt * x0 +
        3 * mt * mt * t * c1x +
        3 * mt * t * t * c2x +
        t * t * t * x3,
      y:
        mt * mt * mt * y0 +
        3 * mt * mt * t * c1y +
        3 * mt * t * t * c2y +
        t * t * t * y3,
    };
  });
}

function hemiAngle(theta: number, side: 1 | -1): number {
  if (side > 0) return theta;
  return theta < 0 ? theta + Math.PI * 2 : theta;
}

function buildAnnularSector(
  rIn: number,
  rOut: number,
  aMin: number,
  aMax: number,
): string {
  const large = aMax - aMin > Math.PI ? 1 : 0;
  const x0o = Math.cos(aMin) * rOut;
  const y0o = Math.sin(aMin) * rOut;
  const x1o = Math.cos(aMax) * rOut;
  const y1o = Math.sin(aMax) * rOut;
  const x1i = Math.cos(aMax) * rIn;
  const y1i = Math.sin(aMax) * rIn;
  const x0i = Math.cos(aMin) * rIn;
  const y0i = Math.sin(aMin) * rIn;
  return `M ${x0o.toFixed(2)} ${y0o.toFixed(2)} A ${rOut} ${rOut} 0 ${large} 1 ${x1o.toFixed(2)} ${y1o.toFixed(2)} L ${x1i.toFixed(2)} ${y1i.toFixed(2)} A ${rIn} ${rIn} 0 ${large} 0 ${x0i.toFixed(2)} ${y0i.toFixed(2)} Z`;
}

function makeStarDust(outerR: number): RadialStarDust[] {
  const stars: RadialStarDust[] = [];
  for (let i = 0; i < 68; i++) {
    const a = ((i * 137.508) % 360) * (Math.PI / 180);
    const r = 68 + ((i * 83) % Math.max(120, Math.round(outerR + 104)));
    stars.push({
      cx: Math.cos(a) * r,
      cy: Math.sin(a) * r,
      r: i % 6 === 0 ? 1.15 : 0.65,
      opacity: i % 6 === 0 ? 0.34 : 0.16,
    });
  }
  return stars;
}

function boxesOverlap(a: RadialBox, b: RadialBox, padX = 5, padY = 4): boolean {
  return !(
    a.x + a.w + padX < b.x ||
    b.x + b.w + padX < a.x ||
    a.y + a.h + padY < b.y ||
    b.y + b.h + padY < a.y
  );
}

function boxesOverlapArea(
  a: RadialBox,
  b: RadialBox,
  padX = 5,
  padY = 4,
): number {
  const ix = Math.max(
    0,
    Math.min(a.x + a.w + padX, b.x + b.w + padX) - Math.max(a.x, b.x),
  );
  const iy = Math.max(
    0,
    Math.min(a.y + a.h + padY, b.y + b.h + padY) - Math.max(a.y, b.y),
  );
  return ix * iy;
}

function resolveProgressiveRing1Labels(
  ring1Nodes: RadialRingNode[],
  R0: number,
  R2: number,
  laterNodes: RadialRingNode[],
  edges: RadialEdge[],
) {
  const obstacles: RadialBox[] = [];
  ring1Nodes.forEach((n) =>
    obstacles.push({ x: n.x - 16, y: n.y - 16, w: 32, h: 32 }),
  );
  laterNodes.forEach((n) => {
    obstacles.push({ x: n.x - 14, y: n.y - 12, w: 28, h: 24 });
    obstacles.push(n.labelPos.box);
  });

  const curvePts: { x: number; y: number }[] = [];
  edges.forEach((e) => {
    sampleCubic(e.x1, e.y1, e.c1x, e.c1y, e.c2x, e.c2y, e.x2, e.y2, [
      0.2, 0.45, 0.7,
    ]).forEach((pt) => curvePts.push(pt));
  });

  const placed: RadialLabelPos[] = [];
  ring1Nodes.forEach((n) => {
    const w = measureTextWidth(n.label, 13, 680) + 8;
    const h = 19;
    const cos = Math.cos(n.theta);
    const sin = Math.sin(n.theta);
    const nearVert = Math.abs(cos) < 0.35;
    const inAnchor: "start" | "middle" | "end" = nearVert
      ? "middle"
      : cos > 0
        ? "end"
        : "start";

    const cands: {
      dx: number;
      dy: number;
      anchor: "start" | "middle" | "end";
    }[] = n.hasExpandedChildren
      ? [
          { dx: 0, dy: sin >= 0 ? -19 : 19, anchor: "middle" },
          { dx: nearVert ? 0 : -cos * 14, dy: -sin * 16, anchor: inAnchor },
          { dx: -n.side * 16, dy: 0, anchor: n.side > 0 ? "end" : "start" },
          { dx: 0, dy: sin >= 0 ? 19 : -19, anchor: "middle" },
          { dx: -n.side * 14, dy: -16, anchor: n.side > 0 ? "end" : "start" },
          { dx: -n.side * 14, dy: 16, anchor: n.side > 0 ? "end" : "start" },
        ]
      : [
          { dx: n.side * 13, dy: 0, anchor: n.side > 0 ? "start" : "end" },
          { dx: nearVert ? 0 : -cos * 13, dy: -sin * 15, anchor: inAnchor },
          { dx: 0, dy: sin >= 0 ? 18 : -18, anchor: "middle" },
          { dx: 0, dy: sin >= 0 ? -18 : 18, anchor: "middle" },
          { dx: -n.side * 15, dy: 0, anchor: n.side > 0 ? "end" : "start" },
          { dx: -n.side * 12, dy: -16, anchor: n.side > 0 ? "end" : "start" },
        ];

    let chosen: RadialLabelPos | null = null;
    let best = Infinity;
    cands.forEach((c, ci) => {
      const lx = n.x + c.dx;
      const ly = n.y + c.dy;
      const bx =
        c.anchor === "start"
          ? lx
          : c.anchor === "end"
            ? lx - w
            : lx - w / 2;
      const by = ly - h / 2;
      const box: RadialBox = { x: bx, y: by, w, h };
      let pen = ci * 6;
      const nearX = Math.max(box.x, Math.min(0, box.x + box.w));
      const nearY = Math.max(box.y, Math.min(0, box.y + box.h));
      if (Math.hypot(nearX, nearY) < R0 + 12) pen += 100000;
      obstacles.forEach((o) => {
        if (boxesOverlap(box, o)) pen += 1400 + boxesOverlapArea(box, o) * 5;
      });
      for (const p of placed) {
        if (boxesOverlap(box, p.box))
          pen += 5000 + boxesOverlapArea(box, p.box) * 5;
      }
      for (const pt of curvePts) {
        if (
          pt.x >= box.x - 4 &&
          pt.x <= box.x + box.w + 4 &&
          pt.y >= box.y - 3 &&
          pt.y <= box.y + box.h + 3
        ) {
          pen += n.hasExpandedChildren ? 60 : 18;
        }
      }
      if (Math.hypot(bx + w / 2, by + h / 2) > R2 - 20) pen += 500;
      if (pen < best) {
        best = pen;
        chosen = { lx, ly, anchor: c.anchor, showMeta: false, box };
      }
    });
    if (chosen) {
      n.labelPos = chosen;
      placed.push(chosen);
    }
  });
}

function resolveExpandAllRing1Labels(
  ring1Nodes: RadialRingNode[],
  R0: number,
  R2: number,
  ring2Nodes: RadialRingNode[],
  edges: RadialEdge[],
) {
  const obstacles: RadialBox[] = [];
  ring1Nodes.forEach((n) =>
    obstacles.push({ x: n.x - 16, y: n.y - 16, w: 32, h: 32 }),
  );
  ring2Nodes.forEach((n) => {
    if (n.labelMode === "radial-in" || n.labelMode === "radial-out") {
      obstacles.push({ x: n.x - 10, y: n.y - 10, w: 20, h: 20 });
      const lblW = measureTextWidth(n.label, 11.5, 600);
      const rNode = Math.hypot(n.x, n.y);
      const dir = n.labelMode === "radial-in" ? -1 : 1;
      for (let step = 0; step <= 9; step++) {
        const rr = rNode + dir * (9 + (lblW * step) / 9);
        const px = Math.cos(n.theta) * rr;
        const py = Math.sin(n.theta) * rr;
        obstacles.push({ x: px - 8, y: py - 8, w: 16, h: 16 });
      }
      return;
    }
    obstacles.push(n.labelPos.box);
  });

  const curvePts: { x: number; y: number }[] = [];
  edges.forEach((e) => {
    sampleCubic(e.x1, e.y1, e.c1x, e.c1y, e.c2x, e.c2y, e.x2, e.y2, [
      0.2, 0.45, 0.7,
    ]).forEach((pt) => curvePts.push(pt));
  });

  const hasRadialR2 = ring2Nodes.some((n) => n.labelMode === "radial-in");
  const placed: RadialLabelPos[] = [];
  ring1Nodes.forEach((n) => {
    const w = measureTextWidth(n.label, 13, 680) + 8;
    const h = 19;
    const cos = Math.cos(n.theta);
    const sin = Math.sin(n.theta);
    const nearVert = Math.abs(cos) < 0.35;
    const inAnchor: "start" | "middle" | "end" = nearVert
      ? "middle"
      : cos > 0
        ? "end"
        : "start";

    const cands: {
      dx: number;
      dy: number;
      anchor: "start" | "middle" | "end";
    }[] = hasRadialR2
      ? [
          { dx: nearVert ? 0 : -cos * 14, dy: -sin * 16, anchor: inAnchor },
          { dx: 0, dy: sin >= 0 ? -18 : 18, anchor: "middle" },
          {
            dx: -n.side * 15,
            dy: sin >= 0 ? -14 : 14,
            anchor: n.side > 0 ? "end" : "start",
          },
          {
            dx: -n.side * 15,
            dy: sin >= 0 ? 14 : -14,
            anchor: n.side > 0 ? "end" : "start",
          },
          { dx: -n.side * 16, dy: 0, anchor: n.side > 0 ? "end" : "start" },
          { dx: -sin * 16, dy: cos * 16, anchor: inAnchor },
          { dx: sin * 16, dy: -cos * 16, anchor: inAnchor },
          { dx: -cos * 28, dy: -sin * 30, anchor: inAnchor },
          { dx: -cos * 28, dy: -sin * 30, anchor: "middle" },
          { dx: -cos * 36, dy: -sin * 38, anchor: inAnchor },
          { dx: -cos * 36, dy: -sin * 38, anchor: "middle" },
          { dx: 0, dy: sin >= 0 ? -32 : 32, anchor: "middle" },
          {
            dx: n.side * 12,
            dy: -sin * 15,
            anchor: n.side > 0 ? "start" : "end",
          },
          {
            dx: n.side * 12,
            dy: sin >= 0 ? -15 : 15,
            anchor: n.side > 0 ? "start" : "end",
          },
          { dx: 0, dy: sin >= 0 ? 18 : -18, anchor: "middle" },
        ]
      : [
          { dx: n.side * 6, dy: -20, anchor: n.side > 0 ? "start" : "end" },
          { dx: 0, dy: -21, anchor: "middle" },
          { dx: -n.side * 6, dy: -20, anchor: n.side > 0 ? "end" : "start" },
          { dx: n.side * 6, dy: 21, anchor: n.side > 0 ? "start" : "end" },
          { dx: 0, dy: 22, anchor: "middle" },
          { dx: -n.side * 12, dy: -20, anchor: n.side > 0 ? "end" : "start" },
          { dx: -n.side * 16, dy: 0, anchor: n.side > 0 ? "end" : "start" },
        ];

    let chosen: RadialLabelPos | null = null;
    let best = Infinity;
    cands.forEach((c, ci) => {
      const lx = n.x + c.dx;
      const ly = n.y + c.dy;
      const bx =
        c.anchor === "start"
          ? lx
          : c.anchor === "end"
            ? lx - w
            : lx - w / 2;
      const by = ly - h / 2;
      const box: RadialBox = { x: bx, y: by, w, h };
      let pen = ci * 6;
      const nearX = Math.max(box.x, Math.min(0, box.x + box.w));
      const nearY = Math.max(box.y, Math.min(0, box.y + box.h));
      if (Math.hypot(nearX, nearY) < R0 + 12) pen += 100000;
      obstacles.forEach((o) => {
        if (boxesOverlap(box, o)) pen += 1800 + boxesOverlapArea(box, o) * 5;
      });
      for (const p of placed) {
        if (boxesOverlap(box, p.box, 8, 5))
          pen += 50000 + boxesOverlapArea(box, p.box, 8, 5) * 8;
      }
      for (const pt of curvePts) {
        if (
          pt.x >= box.x - 4 &&
          pt.x <= box.x + box.w + 4 &&
          pt.y >= box.y - 3 &&
          pt.y <= box.y + box.h + 3
        ) {
          pen += 26;
        }
      }
      if (Math.hypot(bx + w / 2, by + h / 2) > R2 - 20) pen += 600;
      if (pen < best) {
        best = pen;
        chosen = { lx, ly, anchor: c.anchor, showMeta: false, box };
      }
    });
    if (chosen) {
      n.labelPos = chosen;
      placed.push(chosen);
    }
  });
}

function splitIntoHemispheres(groups: RadialGroup[]): {
  right: RadialGroup[];
  left: RadialGroup[];
} {
  if (!groups.length) return { right: [], left: [] };
  const weight = (g: RadialGroup) => Math.max(1, g.items.length);
  const total = groups.reduce((acc, g) => acc + weight(g), 0);
  if (groups.length === 1) {
    const items = groups[0].items;
    if (items.length <= 1) return { right: [groups[0]], left: [] };
    const half = Math.ceil(items.length / 2);
    return {
      right: [{ ...groups[0], items: items.slice(0, half) }],
      left: [{ ...groups[0], items: items.slice(half) }],
    };
  }
  let bestIdx = 1;
  let bestPen = Infinity;
  let rightCount = 0;
  for (let i = 0; i < groups.length - 1; i++) {
    rightCount += weight(groups[i]);
    const leftCount = total - rightCount;
    const diff = Math.abs(rightCount - leftCount);
    const pen = diff * 10 + (rightCount < leftCount ? 1 : 0);
    if (pen < bestPen) {
      bestPen = pen;
      bestIdx = i + 1;
    }
  }
  return { right: groups.slice(0, bestIdx), left: groups.slice(bestIdx) };
}

function layoutTwoRingHemisphere(
  groups: RadialGroup[],
  sideSign: 1 | -1,
  R2: number,
): RadialRingNode[] {
  const nonEmpty = groups.filter((g) => g.items.length > 0);
  if (!nonEmpty.length) return [];
  const GAP_UNITS = 0.72;
  let totalUnits = 0;
  nonEmpty.forEach((g, gi) => {
    totalUnits += g.items.length;
    if (gi < nonEmpty.length - 1) totalUnits += GAP_UNITS;
  });

  const count = nonEmpty.reduce((a, g) => a + g.items.length, 0);
  const maxRatio = count <= 8 ? 0.79 : count <= 11 ? 0.83 : 0.85;
  const maxSpan = 2 * maxRatio * R2;
  const unitSpan =
    totalUnits > 1
      ? Math.min(54, Math.max(27, maxSpan / (totalUnits - 1)))
      : 0;
  const span = Math.min(maxSpan, (totalUnits - 1) * unitSpan);
  const yStart = -span / 2;

  const out: RadialRingNode[] = [];
  let cur = 0;
  nonEmpty.forEach((g, gi) => {
    g.items.forEach((item) => {
      const y =
        totalUnits <= 1 ? 0 : yStart + cur * (span / (totalUnits - 1));
      const x = sideSign * Math.sqrt(Math.max(0, R2 * R2 - y * y));
      const theta = Math.atan2(y, x);
      const lx = x + (sideSign > 0 ? 13 : -13);
      const anchor: "start" | "end" = sideSign > 0 ? "start" : "end";
      const lblW = measureTextWidth(item.label, 12.5, 500);
      const metaW = item.metaText
        ? measureTextWidth(item.metaText, 11, 500) + 7
        : 0;
      const totalW = lblW + metaW + 8;
      const bx = anchor === "start" ? lx : lx - totalW;
      out.push({
        id: item.id,
        groupId: g.id,
        parentId: g.id,
        node: item.node,
        ring: 2,
        r: R2,
        side: sideSign,
        x,
        y,
        theta,
        rot: 0,
        flip: false,
        label: item.label,
        metaText: item.metaText,
        hasPages: item.hasPages,
        hasChildren: item.node.children.length > 0,
        hasExpandedChildren: false,
        isFresh: false,
        color: g.color,
        labelMode: "horizontal",
        labelPos: {
          lx,
          ly: y,
          anchor,
          showMeta: Boolean(item.metaText),
          box: { x: bx, y: y - 10, w: totalW, h: 20 },
        },
      });
      cur += 1;
    });
    if (gi < nonEmpty.length - 1) cur += GAP_UNITS;
  });
  return out;
}

function separateRing1Angles(
  nodes: (RadialRingNode & { _elev?: number })[],
  minRad = (24 * Math.PI) / 180,
) {
  if (nodes.length <= 1) return nodes;
  const spreadSide = (list: (RadialRingNode & { _elev?: number })[]) => {
    if (!list.length) return;
    list.forEach((n) => {
      n._elev = Math.atan2(n.y, Math.abs(n.x));
    });
    list.sort((a, b) => (a._elev ?? 0) - (b._elev ?? 0));
    const minE = -Math.PI / 3;
    const maxE = Math.PI / 3;
    for (let iter = 0; iter < 28; iter++) {
      let moved = false;
      for (let i = 0; i < list.length - 1; i++) {
        const diff = (list[i + 1]._elev ?? 0) - (list[i]._elev ?? 0);
        if (diff < minRad) {
          const push = (minRad - diff) * 0.52;
          list[i]._elev = (list[i]._elev ?? 0) - push;
          list[i + 1]._elev = (list[i + 1]._elev ?? 0) + push;
          moved = true;
        }
      }
      list.forEach((n) => {
        if ((n._elev ?? 0) < minE) n._elev = minE;
        if ((n._elev ?? 0) > maxE) n._elev = maxE;
      });
      if (!moved) break;
    }
    list.forEach((n) => {
      const e = n._elev ?? 0;
      n.x = n.side * Math.cos(e) * n.r;
      n.y = Math.sin(e) * n.r;
      n.theta = Math.atan2(n.y, n.x);
    });
  };
  spreadSide(nodes.filter((n) => n.side > 0));
  spreadSide(nodes.filter((n) => n.side < 0));
  return nodes;
}

function buildProgressiveRadialScene(
  top: GNode,
  pal: readonly string[],
  activePathRaw: string[],
  chapterIndex: number,
): RadialScene {
  const isCourse = top.kind === "course";
  const coreTitleLines = wrapCoreTitle(top.label);
  const totalPts = countDescendantPoints(top);
  const directPointsOnly =
    !isCourse &&
    top.children.length > 0 &&
    top.children.every((c) => c.kind === "point");
  const coreSub = isCourse
    ? totalPts > 0
      ? `${top.children.length} 章 · ${totalPts} 点`
      : `${top.children.length} 章 · ${top.children.reduce((a, c) => a + c.children.length, 0)} 节`
    : directPointsOnly
      ? `${top.children.length} 点`
      : totalPts > 0
        ? `${top.children.length} 节 · ${totalPts} 点`
        : top.children.length > 0
          ? `${top.children.length} 节`
          : "暂无知识点";

  const R0 = isCourse ? 48 : 46;
  if (!top.children.length) {
    return {
      scopeMode: isCourse ? "course" : "chapter",
      isExpandAll: false,
      R0,
      maxVisibleRing: 0,
      outerR: R0 + 36,
      coreTitleLines,
      coreSub,
      sectors: [],
      rings: [],
      allNodes: [],
      edges: [],
      stars: makeStarDust(R0 + 80),
      minX: -180,
      maxX: 180,
      minY: -150,
      maxY: 150,
    };
  }

  const nodeById = new Map<string, GNode>();
  const indexTree = (cur: GNode) => {
    nodeById.set(cur.id, cur);
    cur.children.forEach(indexTree);
  };
  indexTree(top);

  const path: string[] = [];
  let expectParentId = top.id;
  for (const id of activePathRaw) {
    const found = nodeById.get(id);
    if (!found || found.parent?.id !== expectParentId) break;
    path.push(id);
    expectParentId = id;
  }

  let maxVisibleRing = 1;
  for (let d = 1; d <= path.length; d++) {
    const node = nodeById.get(path[d - 1]);
    if (node && node.children.length > 0) maxVisibleRing = d + 1;
    else break;
  }

  const l1Children = top.children;
  const rightCount = Math.ceil(l1Children.length / 2);
  const leftCount = l1Children.length - rightCount;
  const R1 = Math.max(174, 148 + Math.max(rightCount, leftCount) * 6);

  const r1Angles: number[] = [];
  const hemiHalfSpan = (cnt: number) =>
    cnt <= 1 ? 0 : cnt === 2 ? 32 : cnt === 3 ? 44 : cnt === 4 ? 54 : 62;
  const rightHalfSpan = hemiHalfSpan(rightCount);
  for (let i = 0; i < rightCount; i++) {
    const deg =
      rightCount === 1
        ? 0
        : -rightHalfSpan + (rightHalfSpan * 2 * i) / (rightCount - 1);
    r1Angles.push((deg * Math.PI) / 180);
  }
  const leftHalfSpan = hemiHalfSpan(leftCount);
  for (let i = 0; i < leftCount; i++) {
    const deg =
      leftCount === 1
        ? 180
        : -(180 - leftHalfSpan) - (leftHalfSpan * 2 * i) / (leftCount - 1);
    r1Angles.push((deg * Math.PI) / 180);
  }

  const chBaseOffset = isCourse ? 0 : Math.max(0, chapterIndex);

  const rings: RadialRing[] = [];
  const edges: RadialEdge[] = [];
  const sectors: RadialSector[] = [];
  const allNodes: RadialRingNode[] = [];
  const placedMap = new Map<string, RadialRingNode>();

  const ring1Nodes: RadialRingNode[] = l1Children.map((child, idx) => {
    const theta = r1Angles[idx];
    const side: 1 | -1 = Math.cos(theta) >= 0 ? 1 : -1;
    const x = Math.cos(theta) * R1;
    const y = Math.sin(theta) * R1;
    const color = pal[(chBaseOffset + idx) % pal.length];
    const isExpanded = maxVisibleRing >= 2 && path[0] === child.id;
    const placed: RadialRingNode = {
      id: child.id,
      groupId: child.id,
      parentId: top.id,
      node: child,
      ring: 1,
      r: R1,
      side,
      x,
      y,
      theta,
      rot: 0,
      flip: false,
      label: child.label,
      metaText: nodeMetaText(child),
      hasPages: child.pages.length > 0 || child.children.length > 0,
      hasChildren: child.children.length > 0,
      hasExpandedChildren: isExpanded,
      isFresh: false,
      color,
      labelMode: "horizontal",
      labelPos: {
        lx: x,
        ly: y,
        anchor: "middle",
        showMeta: true,
        box: { x, y, w: 0, h: 0 },
      },
    };
    placedMap.set(child.id, placed);
    allNodes.push(placed);
    return placed;
  });

  rings.push({ depth: 1, r: R1, nodes: ring1Nodes, isOuterFresh: false });

  ring1Nodes.forEach((n1, idx) => {
    const sp = buildCoreSpoke(R0, n1);
    edges.push({
      id: `p1-${idx}`,
      depth: 1,
      groupId: n1.groupId,
      sourceId: "root",
      targetId: n1.id,
      color: n1.color,
      isFresh: false,
      ...sp,
    });
  });

  const laterNodes: RadialRingNode[] = [];
  let prevR = R1;
  for (let d = 2; d <= maxVisibleRing; d++) {
    const parentId = path[d - 2];
    const parentRaw = nodeById.get(parentId);
    const parentPlaced = placedMap.get(parentId);
    if (!parentRaw || !parentPlaced || !parentRaw.children.length) break;

    const kids = parentRaw.children;
    const Rd = Math.max(
      prevR + 146,
      Math.ceil((kids.length * 25) / (2 * 0.88)),
    );
    prevR = Rd;
    const side = parentPlaced.side;
    const maxY = 0.88 * Rd;
    const rowGap =
      kids.length <= 1
        ? 0
        : Math.min(44, Math.max(25, (2 * maxY) / (kids.length - 1)));
    const totalSpan = (kids.length - 1) * rowGap;
    const yProjected = Math.sin(parentPlaced.theta) * Rd;
    let y0 = yProjected - totalSpan / 2;
    if (y0 < -maxY) y0 = -maxY;
    if (y0 + totalSpan > maxY) y0 = maxY - totalSpan;

    const ringNodes: RadialRingNode[] = kids.map((kid, kIdx) => {
      const y =
        kids.length === 1
          ? Math.max(-maxY, Math.min(maxY, yProjected))
          : y0 + kIdx * rowGap;
      const x = side * Math.sqrt(Math.max(0, Rd * Rd - y * y));
      const theta = Math.atan2(y, x);
      const isExpanded = d < maxVisibleRing && path[d - 1] === kid.id;
      const hasChildren = kid.children.length > 0;
      const metaText = nodeMetaText(kid);

      let lx: number;
      let ly: number;
      let anchor: "start" | "middle" | "end";
      let showMeta = true;

      if (isExpanded) {
        if (kids.length <= 1 || rowGap >= 40) {
          lx = x - side * 8;
          ly = y - 19;
        } else {
          lx = x - side * 12;
          ly = y;
        }
        anchor = side > 0 ? "end" : "start";
        showMeta = false;
      } else if (d < maxVisibleRing) {
        lx = x - side * 11;
        ly = y;
        anchor = side > 0 ? "end" : "start";
        showMeta = false;
      } else {
        lx = x + (side > 0 ? 12 : -12);
        ly = y;
        anchor = side > 0 ? "start" : "end";
      }

      const w = measureTextWidth(
        kid.label,
        hasChildren ? 12.5 : 12,
        hasChildren ? 560 : 500,
      );
      const metaW =
        showMeta && metaText ? measureTextWidth(metaText, 11, 500) + 7 : 0;
      const totalW = w + metaW + 8;
      const bx =
        anchor === "start"
          ? lx
          : anchor === "end"
            ? lx - totalW
            : lx - totalW / 2;
      const box: RadialBox = { x: bx, y: ly - 10, w: totalW, h: 20 };

      const placed: RadialRingNode = {
        id: kid.id,
        groupId: parentPlaced.groupId,
        parentId: parentPlaced.id,
        node: kid,
        ring: d,
        r: Rd,
        side,
        x,
        y,
        theta,
        rot: 0,
        flip: false,
        label: kid.label,
        metaText,
        hasPages: kid.pages.length > 0,
        hasChildren,
        hasExpandedChildren: isExpanded,
        isFresh: d === maxVisibleRing,
        color: parentPlaced.color,
        labelMode: "horizontal",
        labelPos: { lx, ly, anchor, showMeta, box },
      };
      placedMap.set(kid.id, placed);
      allNodes.push(placed);
      laterNodes.push(placed);
      return placed;
    });

    rings.push({
      depth: d,
      r: Rd,
      nodes: ringNodes,
      isOuterFresh: d === maxVisibleRing,
    });

    ringNodes.forEach((child, idx) => {
      const c = buildPolarRadialCurve(
        parentPlaced.x,
        parentPlaced.y,
        parentPlaced.r,
        parentPlaced.theta,
        child.x,
        child.y,
        Rd,
        child.theta,
        0.36,
        0.64,
      );
      edges.push({
        id: `p${d}-${idx}`,
        depth: d,
        groupId: child.groupId,
        sourceId: parentPlaced.id,
        targetId: child.id,
        color: child.color,
        isFresh: d === maxVisibleRing,
        ...c,
      });
    });

    const parentHemi = hemiAngle(parentPlaced.theta, side);
    const angles = [
      parentHemi,
      ...ringNodes.map((n) => hemiAngle(n.theta, side)),
    ];
    const aMin = Math.min(...angles);
    const aMax = Math.max(...angles);
    sectors.push({
      key: `psec-${d}`,
      groupId: parentPlaced.groupId,
      color: parentPlaced.color,
      nebulaD: buildAnnularSector(
        parentPlaced.r + 4,
        Rd - 6,
        aMin - 0.035,
        aMax + 0.035,
      ),
      arcD: "",
    });
  }

  if (maxVisibleRing === 1) {
    ring1Nodes.forEach((n1) => {
      const w = measureTextWidth(n1.label, 13, 680);
      const metaW = n1.metaText
        ? measureTextWidth(n1.metaText, 11, 500) + 7
        : 0;
      const lx = n1.x + (n1.side > 0 ? 14 : -14);
      const anchor: "start" | "end" = n1.side > 0 ? "start" : "end";
      const totalW = w + metaW + 8;
      const bx = anchor === "start" ? lx : lx - totalW;
      n1.labelPos = {
        lx,
        ly: n1.y,
        anchor,
        showMeta: Boolean(n1.metaText),
        box: { x: bx, y: n1.y - 10, w: totalW, h: 20 },
      };
    });
  } else {
    const r2Val = rings[1]?.r ?? R1 + 146;
    resolveProgressiveRing1Labels(ring1Nodes, R0, r2Val, laterNodes, edges);
  }

  const outerR = rings[rings.length - 1]?.r ?? R1;
  let minX = -(outerR + 24);
  let maxX = outerR + 24;
  let minY = -(outerR + 24);
  let maxY = outerR + 24;

  allNodes.forEach((n) => {
    const b = n.labelPos.box;
    minX = Math.min(minX, b.x - 8);
    maxX = Math.max(maxX, b.x + b.w + 8);
    minY = Math.min(minY, b.y - 8);
    maxY = Math.max(maxY, b.y + b.h + 8);
  });

  if (maxVisibleRing === 1) {
    const halfX = Math.max(Math.abs(minX), Math.abs(maxX));
    minX = -halfX;
    maxX = halfX;
  }

  return {
    scopeMode: isCourse ? "course" : "chapter",
    isExpandAll: false,
    R0,
    maxVisibleRing,
    outerR,
    coreTitleLines,
    coreSub,
    sectors,
    rings,
    allNodes,
    edges,
    stars: makeStarDust(outerR),
    minX: minX - 24,
    maxX: maxX + 24,
    minY: minY - 26,
    maxY: maxY + 46,
  };
}

function buildExpandAllTwoRingScene(
  top: GNode,
  pal: readonly string[],
  scopeMode: "course" | "chapter",
  chapterIndex: number,
): RadialScene {
  const coreTitleLines = wrapCoreTitle(top.label);
  let groups: RadialGroup[] = [];
  let coreSub: string;
  const totalGrandchildren = top.children.reduce(
    (acc, s) => acc + s.children.length,
    0,
  );
  const chIdx = scopeMode === "course" ? 0 : Math.max(0, chapterIndex);
  const R0 = scopeMode === "course" ? 48 : 44;
  const R1 = totalGrandchildren > 18 ? 144 : 136;
  const R2 = totalGrandchildren > 18 ? 284 : 258;

  if (totalGrandchildren > 0) {
    groups = top.children.map((sec, sIdx) => ({
      id: sec.id,
      node: sec,
      label: sec.label,
      color: pal[(chIdx === 0 ? sIdx : chIdx + sIdx) % pal.length],
      items: sec.children.map((pt) => ({
        id: pt.id,
        node: pt,
        label: pt.label,
        metaText: nodeMetaText(pt),
        hasPages: pt.pages.length > 0,
      })),
    }));
    coreSub =
      scopeMode === "course"
        ? `${top.children.length} 章 · ${totalGrandchildren} ${top.children.some((c) => c.children.some((g) => g.kind === "section")) ? "节" : "点"}`
        : `${top.children.length} 节 · ${totalGrandchildren} 点`;
  } else if (top.children.length > 0) {
    groups = [
      {
        id: `${top.id}:direct`,
        node: top,
        label: top.label,
        color: pal[chIdx % pal.length],
        items: top.children.map((child) => ({
          id: child.id,
          node: child,
          label: child.label,
          metaText: nodeMetaText(child),
          hasPages: child.pages.length > 0,
        })),
      },
    ];
    const allPoints = top.children.every((c) => c.kind === "point");
    coreSub =
      scopeMode === "course"
        ? `${top.children.length} 章`
        : allPoints
          ? `${top.children.length} 点`
          : `${top.children.length} 节`;
  } else {
    coreSub = "暂无知识点";
  }

  const { right, left } = splitIntoHemispheres(groups);
  const rightGroupIds = new Set(right.map((g) => g.id));
  const rightItems = layoutTwoRingHemisphere(right, 1, R2);
  const leftItems = layoutTwoRingHemisphere(left, -1, R2);
  const ring2 = [...rightItems, ...leftItems];

  const isDirectNoRing1 =
    top.children.length > 0 && top.children.every((s) => s.children.length === 0);
  const ring1Raw: RadialRingNode[] = isDirectNoRing1
    ? []
    : groups.map((g, idx) => {
        const kids = ring2.filter((k) => k.groupId === g.id);
        const sx = kids.reduce((a, k) => a + k.x, 0);
        const sy = kids.reduce((a, k) => a + k.y, 0);
        const mag = Math.hypot(sx, sy);
        const defaultSide: 1 | -1 = rightGroupIds.has(g.id) ? 1 : -1;
        const side: 1 | -1 = mag > 20 ? (sx >= 0 ? 1 : -1) : defaultSide;
        const theta =
          mag > 20
            ? Math.atan2(sy, sx)
            : side > 0
              ? idx * 0.25
              : Math.PI - idx * 0.25;
        const x = Math.cos(theta) * R1;
        const y = Math.sin(theta) * R1;
        return {
          id: g.id,
          groupId: g.id,
          parentId: top.id,
          node: g.node,
          ring: 1,
          r: R1,
          side,
          x,
          y,
          theta,
          rot: 0,
          flip: false,
          label: g.label,
          metaText: "",
          hasPages: true,
          hasChildren: g.items.length > 0,
          hasExpandedChildren: g.items.length > 0,
          isFresh: false,
          color: g.color,
          labelMode: "horizontal",
          labelPos: {
            lx: x,
            ly: y,
            anchor: "middle",
            showMeta: false,
            box: { x, y, w: 0, h: 0 },
          },
        };
      });

  const ring1 = separateRing1Angles(ring1Raw, (24 * Math.PI) / 180);
  const ring1ById = new Map(ring1.map((n) => [n.id, n]));

  const edges: RadialEdge[] = [];
  ring1.forEach((n1, idx) => {
    const sp = buildCoreSpoke(R0, n1);
    edges.push({
      id: `ec-${idx}`,
      depth: 1,
      groupId: n1.groupId,
      sourceId: "root",
      targetId: n1.id,
      color: n1.color,
      isFresh: false,
      ...sp,
    });
  });

  ring2.forEach((n2, idx) => {
    const p = ring1ById.get(n2.groupId);
    const fromCenter = !p || p.x >= 0 !== n2.x >= 0;
    const c = fromCenter
      ? buildCoreSpoke(R0, n2)
      : buildPolarRadialCurve(
          p.x,
          p.y,
          p.r,
          p.theta,
          n2.x,
          n2.y,
          R2,
          n2.theta,
          0.42,
          0.62,
        );
    edges.push({
      id: `es-${idx}`,
      depth: 2,
      groupId: n2.groupId,
      sourceId: fromCenter ? "root" : p.id,
      targetId: n2.id,
      color: n2.color,
      isFresh: false,
      ...c,
    });
  });

  resolveExpandAllRing1Labels(ring1, R0, R2, ring2, edges);

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const sectors: RadialSector[] = [];
  const addSectorForSide = (sideNodes: RadialRingNode[], sideSign: 1 | -1) => {
    const seen: string[] = [];
    sideNodes.forEach((n) => {
      if (!seen.includes(n.groupId)) seen.push(n.groupId);
    });
    seen.forEach((gid) => {
      const g = groupMap.get(gid);
      const kids = sideNodes.filter((n) => n.groupId === gid);
      if (!g || !kids.length) return;
      const angles = kids.map((k) => hemiAngle(k.theta, sideSign));
      const aMin = Math.min(...angles);
      const aMax = Math.max(...angles);
      sectors.push({
        key: `tsec-${sideSign}-${gid}`,
        groupId: gid,
        color: g.color,
        nebulaD: buildAnnularSector(R0 + 12, R2 - 8, aMin - 0.045, aMax + 0.045),
        arcD:
          kids.length >= 2
            ? `M ${(Math.cos(aMin) * R2).toFixed(2)} ${(Math.sin(aMin) * R2).toFixed(2)} A ${R2} ${R2} 0 ${aMax - aMin > Math.PI ? 1 : 0} 1 ${(Math.cos(aMax) * R2).toFixed(2)} ${(Math.sin(aMax) * R2).toFixed(2)}`
            : "",
      });
    });
  };
  addSectorForSide(rightItems, 1);
  addSectorForSide(leftItems, -1);

  const rings: RadialRing[] = [];
  if (ring1.length)
    rings.push({ depth: 1, r: R1, nodes: ring1, isOuterFresh: false });
  if (ring2.length)
    rings.push({ depth: 2, r: R2, nodes: ring2, isOuterFresh: false });
  const allNodes = [...ring1, ...ring2];

  let rawMinX = -(R2 + 18);
  let rawMaxX = R2 + 18;
  let rawMinY = -(R2 + 22);
  let rawMaxY = R2 + 22;

  allNodes.forEach((n) => {
    const b = n.labelPos.box;
    rawMinX = Math.min(rawMinX, b.x);
    rawMaxX = Math.max(rawMaxX, b.x + b.w);
    rawMinY = Math.min(rawMinY, b.y);
    rawMaxY = Math.max(rawMaxY, b.y + b.h);
  });

  const halfX = Math.max(Math.abs(rawMinX), Math.abs(rawMaxX)) + 28;
  return {
    scopeMode,
    isExpandAll: true,
    R0,
    maxVisibleRing: rings.length ? rings[rings.length - 1].depth : 0,
    outerR: R2,
    coreTitleLines,
    coreSub,
    sectors,
    rings,
    allNodes,
    edges,
    stars: makeStarDust(R2),
    minX: -halfX,
    maxX: halfX,
    minY: rawMinY - 22,
    maxY: rawMaxY + 52,
  };
}

function buildExpandAllCourseScene(
  top: GNode,
  pal: readonly string[],
): RadialScene {
  const coreTitleLines = wrapCoreTitle(top.label);
  const R0 = 48;
  const SECTION_GAP = 0.65;
  const CHAPTER_GAP = 1.55;

  const leafSlotMap = new Map<string, number>();
  let cursor = 0;
  let maxDepth = 1;
  let leafPointCount = 0;

  const assignSlotsFor = (node: GNode, start: number): number => {
    let cur = start;
    if (node.depth > maxDepth) maxDepth = node.depth;
    if (!node.children.length) {
      leafSlotMap.set(node.id, cur);
      if (node.kind === "point") leafPointCount += 1;
      return cur + 1;
    }
    node.children.forEach((child, idx) => {
      cur = assignSlotsFor(child, cur);
      if (node.depth === 1 && idx < node.children.length - 1)
        cur += SECTION_GAP;
    });
    return cur;
  };

  const chapterSpans: { ch: GNode; start: number; count: number }[] = [];
  top.children.forEach((ch) => {
    const start = cursor;
    const end = assignSlotsFor(ch, start);
    chapterSpans.push({ ch, start, count: Math.max(1, end - start) });
    cursor = end + CHAPTER_GAP;
  });

  if (leafPointCount === 0 || maxDepth <= 2) {
    return buildExpandAllTwoRingScene(top, pal, "course", 0);
  }

  const isTwoChapters = top.children.length === 2;
  const maxHalfSlots = isTwoChapters
    ? Math.max(chapterSpans[0].count, chapterSpans[1].count)
    : 0;
  const MAX_HEMI_ARC = (158 * Math.PI) / 180;
  const MIN_HEMI_ARC = (106 * Math.PI) / 180;
  const totalSlots = Math.max(8, cursor);
  const startAngle = -Math.PI / 2 + 0.08;
  const rOuter = isTwoChapters
    ? Math.max(312, Math.ceil((maxHalfSlots * 18.5) / MAX_HEMI_ARC))
    : Math.max(304, Math.ceil((totalSlots * 15.6) / (2 * Math.PI)));

  const radiiByDepth: Record<number, number> = { 0: R0 };
  if (maxDepth <= 3) {
    radiiByDepth[3] = rOuter;
    radiiByDepth[2] = Math.max(242, rOuter - 114);
    radiiByDepth[1] = Math.max(124, Math.min(152, radiiByDepth[2] - 134));
  } else {
    radiiByDepth[maxDepth] = rOuter;
    for (let d = maxDepth - 1; d >= 1; d--) {
      radiiByDepth[d] = Math.max(
        114 + (d - 1) * 95,
        radiiByDepth[d + 1] - 114,
      );
    }
  }
  const maxSecW = Math.max(
    82,
    (radiiByDepth[2] ?? 242) - (radiiByDepth[1] ?? 144) - 24,
  );

  const thetaMap = new Map<string, number>();
  const spanMap = new Map<string, [number, number]>();
  const computeThetas = (
    node: GNode,
    toTheta: (s: number) => number,
  ): [number, number] => {
    if (!node.children.length) {
      const t = toTheta(leafSlotMap.get(node.id) ?? 0);
      thetaMap.set(node.id, t);
      spanMap.set(node.id, [t, t]);
      return [t, t];
    }
    let lo = Infinity;
    let hi = -Infinity;
    node.children.forEach((child) => {
      const [cLo, cHi] = computeThetas(child, toTheta);
      if (cLo < lo) lo = cLo;
      if (cHi > hi) hi = cHi;
    });
    const mid = (lo + hi) / 2;
    thetaMap.set(node.id, mid);
    spanMap.set(node.id, [lo, hi]);
    return [lo, hi];
  };

  if (isTwoChapters) {
    // 两章时严格分居左右两侧（右 0° / 左 180°），避免单章跨过半圆产生绕中心长弧线
    chapterSpans.forEach(({ ch, start, count }, idx) => {
      const center = idx === 0 ? 0 : Math.PI;
      const arc = Math.min(
        MAX_HEMI_ARC,
        Math.max(MIN_HEMI_ARC, (count / maxHalfSlots) * MAX_HEMI_ARC),
      );
      const a0 = center - arc / 2;
      const denom = Math.max(1, count - 1);
      const toTheta = (s: number) =>
        count <= 1 ? center : a0 + ((s - start) / denom) * arc;
      computeThetas(ch, toTheta);
      thetaMap.set(ch.id, center);
    });
  } else {
    const slotToTheta = (s: number) =>
      startAngle + (s / totalSlots) * Math.PI * 2;
    top.children.forEach((ch) => computeThetas(ch, slotToTheta));
  }

  const ringsMap = new Map<number, RadialRingNode[]>();
  for (let d = 1; d <= maxDepth; d++) ringsMap.set(d, []);
  const allNodes: RadialRingNode[] = [];
  const placedById = new Map<string, RadialRingNode>();

  const placeAll = (node: GNode, chapterId: string, branchColor: string) => {
    if (node.depth > 0) {
      const d = node.depth;
      const isLeaf = !node.children.length;
      const r =
        d === 2 && isLeaf && node.kind === "point"
          ? rOuter
          : (radiiByDepth[d] ?? rOuter);
      const theta = thetaMap.get(node.id) ?? 0;
      const side: 1 | -1 = Math.cos(theta) >= 0 ? 1 : -1;
      const x = Math.cos(theta) * r;
      const y = Math.sin(theta) * r;
      const deg = (theta * 180) / Math.PI;
      const flip = Math.cos(theta) < 0;
      const rot = flip ? deg + 180 : deg;

      let labelMode: "horizontal" | "radial-in" | "radial-out" = "horizontal";
      if (d === 2) labelMode = isLeaf ? "radial-out" : "radial-in";
      else if (d >= 3 && isLeaf) labelMode = "radial-out";
      else if (d >= 3) labelMode = "radial-in";

      const dispLabel =
        labelMode === "radial-in"
          ? trimToWidth(node.label, maxSecW, 11.5, 600)
          : node.label;

      const placed: RadialRingNode = {
        id: node.id,
        groupId: chapterId,
        parentId: node.parent?.id ?? "root",
        node,
        ring: d,
        r,
        side,
        x,
        y,
        theta,
        rot,
        flip,
        label: dispLabel,
        metaText: "",
        hasPages: node.pages.length > 0 || !isLeaf,
        hasChildren: !isLeaf,
        hasExpandedChildren: !isLeaf,
        isFresh: false,
        color: branchColor,
        labelMode,
        labelPos: {
          lx: x,
          ly: y,
          anchor: "middle",
          showMeta: false,
          box: { x, y, w: 0, h: 0 },
        },
      };
      ringsMap.get(d)?.push(placed);
      allNodes.push(placed);
      placedById.set(node.id, placed);
    }
    node.children.forEach((child, idx) => {
      const nextGroupId = node.depth === 0 ? child.id : chapterId;
      const nextColor = node.depth === 0 ? pal[idx % pal.length] : branchColor;
      placeAll(child, nextGroupId, nextColor);
    });
  };
  placeAll(top, "", pal[0]);

  const edges: RadialEdge[] = [];
  allNodes.forEach((n, idx) => {
    if (n.ring === 1) {
      const sp = buildCoreSpoke(R0, n);
      edges.push({
        id: `ea-${idx}`,
        depth: 1,
        groupId: n.groupId,
        sourceId: "root",
        targetId: n.id,
        color: n.color,
        isFresh: false,
        ...sp,
      });
    } else {
      const p = placedById.get(n.parentId);
      if (!p) return;
      const c = buildPolarRadialCurve(
        p.x,
        p.y,
        p.r,
        p.theta,
        n.x,
        n.y,
        n.r,
        n.theta,
        n.ring >= 3 ? 0.45 : 0.42,
        n.ring >= 3 ? 0.56 : 0.62,
      );
      edges.push({
        id: `ea-${idx}`,
        depth: n.ring,
        groupId: n.groupId,
        sourceId: p.id,
        targetId: n.id,
        color: n.color,
        isFresh: false,
        ...c,
      });
    }
  });

  const ring1Nodes = ringsMap.get(1) ?? [];
  const ring2Nodes = ringsMap.get(2) ?? [];
  resolveExpandAllRing1Labels(
    ring1Nodes,
    R0,
    radiiByDepth[2] ?? 242,
    ring2Nodes,
    edges,
  );

  const rings: RadialRing[] = [];
  for (let d = 1; d <= maxDepth; d++) {
    rings.push({
      depth: d,
      r: radiiByDepth[d] ?? rOuter,
      nodes: ringsMap.get(d) ?? [],
      isOuterFresh: false,
    });
  }

  const sectors: RadialSector[] = [];
  top.children.forEach((ch, chIdx) => {
    const sp = spanMap.get(ch.id);
    if (!sp) return;
    const [aMin, aMax] = sp;
    const chColor = pal[chIdx % pal.length];
    sectors.push({
      key: `asec-${ch.id}`,
      groupId: ch.id,
      color: chColor,
      nebulaD: buildAnnularSector(
        R0 + 10,
        rOuter - 8,
        aMin - 0.014,
        aMax + 0.014,
      ),
      arcD:
        aMax - aMin > 0.01
          ? `M ${(Math.cos(aMin) * rOuter).toFixed(2)} ${(Math.sin(aMin) * rOuter).toFixed(2)} A ${rOuter} ${rOuter} 0 ${aMax - aMin > Math.PI ? 1 : 0} 1 ${(Math.cos(aMax) * rOuter).toFixed(2)} ${(Math.sin(aMax) * rOuter).toFixed(2)}`
          : "",
    });
  });

  let rawMinX = -(rOuter + 24);
  let rawMaxX = rOuter + 24;
  let rawMinY = -(rOuter + 24);
  let rawMaxY = rOuter + 24;

  allNodes.forEach((n) => {
    if (n.labelMode === "radial-out") {
      const w = measureTextWidth(n.label, 11.5, 500);
      const rTip = n.r + 8 + w + 8;
      const tipX = Math.cos(n.theta) * rTip;
      const tipY = Math.sin(n.theta) * rTip;
      rawMinX = Math.min(rawMinX, n.x - 10, tipX - 10);
      rawMaxX = Math.max(rawMaxX, n.x + 10, tipX + 10);
      rawMinY = Math.min(rawMinY, n.y - 10, tipY - 10);
      rawMaxY = Math.max(rawMaxY, n.y + 10, tipY + 10);
    }
  });

  const halfX = Math.max(Math.abs(rawMinX), Math.abs(rawMaxX)) + 20;
  return {
    scopeMode: "course",
    isExpandAll: true,
    R0,
    maxVisibleRing: maxDepth,
    outerR: rOuter,
    coreTitleLines,
    coreSub: `${top.children.length} 章 · ${leafPointCount} 点`,
    sectors,
    rings,
    allNodes,
    edges,
    stars: makeStarDust(rOuter),
    minX: -halfX,
    maxX: halfX,
    minY: rawMinY - 36,
    maxY: rawMaxY + 48,
  };
}

export function computeRadialScene(
  top: GNode | null,
  radialMode: RadialViewMode,
  activePath: string[],
  isDark: boolean,
  chapterIndex = 0,
): RadialScene | null {
  if (!top) return null;
  const pal = isDark ? ASTROLABE_DARK_COLORS : BRANCH_COLORS;
  if (radialMode === "progressive") {
    return buildProgressiveRadialScene(top, pal, activePath, chapterIndex);
  }
  if (top.kind === "course") {
    return buildExpandAllCourseScene(top, pal);
  }
  return buildExpandAllTwoRingScene(top, pal, "chapter", chapterIndex);
}
