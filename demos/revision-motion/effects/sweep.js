import { mount as drift } from "./drift.js";

// Only text belonging to the question participates. Keep controls, the source,
// the model's verdict and the slide rail available throughout the animation.
const content = '[data-slot="question-markdown"], .wf-choice, .wf-answer-key';
const skip = 'button, svg, [aria-hidden="true"], [hidden], [role="button"]';

function letters(question) {
  const doc = question.ownerDocument;
  const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
  const runs = [];
  const glyphs = [];
  const walker = doc.createTreeWalker(question, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.data.trim() || !parent.closest(content) || parent.closest(skip)) continue;
    // Keep each run a single flex/grid item. Inline letters retain the original
    // word breaks, code spacing and selectable text, including whitespace.
    const run = doc.createElement("rm-run");
    for (const { segment } of segments.segment(node.data)) {
      if (!segment.trim()) {
        run.append(segment);
        continue;
      }
      const glyph = doc.createElement("rm-letter");
      glyph.textContent = segment;
      run.append(glyph);
      glyphs.push(glyph);
    }
    runs.push([node, run]);
  }
  for (const [node, run] of runs) node.replaceWith(run);
  return {
    glyphs,
    restore() {
      for (const [node, run] of runs) run.replaceWith(node);
    },
  };
}

// Traverse the 2D layout rather than the DOM index. On a wrapped line the
// diagonal still meets the right glyphs. Reading mode follows the visual rows.
function schedule(glyphs, lines) {
  if (!glyphs.length) return;
  const points = glyphs.map(glyph => {
    const rect = glyph.getBoundingClientRect();
    return { glyph, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (lines) {
    let row = -Infinity, start = 0, advance = 0, left = 0;
    for (const p of points) {
      if (p.y > row + 5) {
        row = p.y;
        start = advance;
        left = p.x;
      }
      p.time = start + (p.x - left) * 1.32;
      advance = p.time + 125;
    }
  } else {
    for (const p of points) p.time = (p.x + 1.25 * p.y) * 3.15;
  }
  const first = Math.min(...points.map(p => p.time));
  const last = Math.max(...points.map(p => p.time));
  // Leave still time between passes, even for a very long explanation.
  const scale = Math.min(1, (lines ? 5350 : 4100) / (last - first || 1));
  for (const p of points) {
    p.glyph.style.setProperty("--rms-delay", Math.round(260 + (p.time - first) * scale) + "ms");
  }
}

export function mount(context) {
  const { question, path, retry, reduced } = context;
  const removeStatus = drift({ ...context, reduced: reduced || retry });
  if (reduced || !Intl.Segmenter) return removeStatus;
  const lines = path === "lines";
  let text;
  function rebuild() {
    text?.restore();
    text = letters(question);
    schedule(text.glyphs, lines);
    question.dataset.sweep = path;
  }
  rebuild();
  // The reveal button mounts/unmounts the answer. Wrapped lines can also
  // change independently when the teacher collapses the slide panel.
  const changes = new MutationObserver(rebuild);
  changes.observe(question.querySelector(".wf-solution"), { childList: true });
  let width = question.clientWidth;
  const resize = new ResizeObserver(() => {
    if (width !== question.clientWidth) {
      width = question.clientWidth;
      rebuild();
    }
  });
  resize.observe(question);
  question.ownerDocument.fonts?.addEventListener("loadingdone", rebuild);
  return () => {
    resize.disconnect();
    changes.disconnect();
    question.ownerDocument.fonts?.removeEventListener("loadingdone", rebuild);
    delete question.dataset.sweep;
    text.restore();
    removeStatus();
  };
}
