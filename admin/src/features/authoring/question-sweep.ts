import { useLayoutEffect, useRef } from "react";

// Only the visible question is decorated. Leave links, buttons, review badges,
// native controls and the original text nodes intact for cleanup.
const skip = 'button, a, summary, [role="button"], [hidden], [aria-hidden="true"], svg, .sr-only, [data-slot="code-language"]';

function wrap(root: HTMLElement, segments: Intl.Segmenter) {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.nodeValue?.trim() || parent.closest(skip) ||
      parent.closest(".wf-question > .wf-line") || !parent.getClientRects().length) continue;
    nodes.push(node as Text);
  }

  // Long programs travel in small groups. Keep real whitespace and inline
  // flow so wrapping, indentation and copying the program still work.
  const step = Math.ceil(nodes.reduce((n, node) => n + node.length, 0) / 1100);
  const letters: HTMLElement[] = [];
  const runs = nodes.map(node => {
    const run = document.createElement("wf-run");
    let part = "", size = 0;
    function flush() {
      if (!part) return;
      if (part.trim()) {
        const glyph = document.createElement("wf-glyph");
        glyph.textContent = part;
        run.append(glyph);
        letters.push(glyph);
      } else run.append(part);
      part = "";
      size = 0;
    }
    for (const { segment } of segments.segment(node.data)) {
      if (segment === "\n" || size >= step) flush();
      if (segment === "\n") run.append(segment);
      else { part += segment; size++; }
    }
    flush();
    node.replaceWith(run);
    return { node, run };
  });
  return { letters, restore: () => runs.forEach(({ node, run }) => run.replaceWith(node)) };
}

function stagger(letters: HTMLElement[]) {
  // Measure the actual lines after layout, including mixed Chinese and Python.
  // Different font metrics can shift adjacent characters by a few pixels.
  const points = letters.map(glyph => {
    const r = glyph.getBoundingClientRect();
    return { glyph, x: r.left + r.width / 2, y: r.top + r.height / 2, time: 0 };
  }).sort((a, b) => a.y - b.y);
  let elapsed = 0;
  for (let i = 0; i < points.length;) {
    let end = i + 1;
    while (end < points.length && points[end].y - points[i].y <= 6) end++;
    const row = points.slice(i, end).sort((a, b) => a.x - b.x);
    for (const p of row) p.time = elapsed + (p.x - row[0].x) * 1.32;
    elapsed = row[row.length - 1].time + 125;
    i = end;
  }
  const scale = Math.min(1, 5350 / Math.max(elapsed - 125, 1));
  for (const p of points) p.glyph.style.setProperty("--wf-delay", Math.round(260 + p.time * scale) + "ms");
}

export function useQuestionSweep(active: boolean, answerOpen: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!active || !root || !window.matchMedia || !Intl.Segmenter || !window.ResizeObserver) return;
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (forced-colors: none)");
    const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
    let text: ReturnType<typeof wrap> | undefined;
    let width = root.clientWidth;
    function rebuild() {
      if (!root) return;
      text?.restore();
      text = undefined;
      if (!motion.matches || !root.clientWidth) return;
      text = wrap(root, segments);
      stagger(text.letters);
    }
    rebuild();
    const resize = new ResizeObserver(() => {
      if (width === root.clientWidth) return;
      width = root.clientWidth;
      rebuild();
    });
    resize.observe(root);
    motion.addEventListener("change", rebuild);
    root.addEventListener("toggle", rebuild, true);
    document.fonts?.addEventListener("loadingdone", rebuild);
    return () => {
      resize.disconnect();
      motion.removeEventListener("change", rebuild);
      root.removeEventListener("toggle", rebuild, true);
      document.fonts?.removeEventListener("loadingdone", rebuild);
      text?.restore();
    };
  }, [active, answerOpen]);
  return ref;
}
