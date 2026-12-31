// A short pen stroke below the stem. Keep the selectable text and the
// markdown renderer's children intact, even when the last line wraps.
export function mount({ question, mark, reduced }) {
  const doc = question.ownerDocument;
  const pen = doc.createElement("span");
  pen.className = "rmq-pen";
  pen.setAttribute("aria-hidden", "true");
  pen.innerHTML = `
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor"
         stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">
      <path d="m3.5 15.5 1.1-4.1 8.2-8.2a2.1 2.1 0 0 1 3 3l-8.2 8.2-4.1 1.1ZM11.4 4.6l3 3"/>
      <path d="M10.5 16h5.8" opacity=".55"/>
    </svg>`;
  mark.append(pen);

  const stem = question.querySelector(
    ':scope > [data-slot="question-markdown"] p, :scope > p, [data-rm-stem] p, p[data-rm-stem]',
  ) ?? question.querySelector("[data-rm-stem]");
  if (reduced || !stem) return () => pen.remove();

  const ink = doc.createElement("span");
  ink.className = "rmq-ink";
  ink.setAttribute("aria-hidden", "true");
  ink.innerHTML = `
    <svg viewBox="0 0 60 8" preserveAspectRatio="none" fill="currentColor">
      <path class="rmq-stroke" d="M2 5Q22 2 54 4" pathLength="100" fill="none"
            stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      <circle class="rmq-tip" r="1.5"/>
      <path class="rmq-glint" d="M54 0Q54.6 3.4 58 4Q54.6 4.6 54 8Q53.4 4.6 50 4Q53.4 3.4 54 0Z"/>
    </svg>`;
  question.append(ink);

  function place() {
    const range = doc.createRange();
    range.selectNodeContents(stem);
    const lines = Array.from(range.getClientRects()).filter(r => r.width && r.height);
    const last = lines.at(-1);
    const bounds = question.getBoundingClientRect();
    if (!last || !bounds.width || !bounds.height) {
      ink.hidden = true;
      return;
    }
    // Inline marks can split one line into multiple text rectangles.
    const middle = (last.top + last.bottom) / 2;
    const row = lines.filter(r => r.top <= middle && r.bottom >= middle);
    const left = Math.min(...row.map(r => r.left));
    const right = Math.max(...row.map(r => r.right));
    const scaleX = question.offsetWidth / bounds.width;
    const scaleY = question.offsetHeight / bounds.height;
    const width = Math.min(60, (right - left) * scaleX);
    ink.hidden = width < 22;
    ink.style.width = width + "px";
    ink.style.left = (right - bounds.left) * scaleX - width - question.clientLeft + "px";
    ink.style.top = (stem.getBoundingClientRect().bottom - bounds.top) * scaleY - question.clientTop - 3 + "px";
  }

  place();
  const resize = new ResizeObserver(place);
  resize.observe(question);
  resize.observe(stem);
  doc.fonts?.addEventListener("loadingdone", place);
  return () => {
    resize.disconnect();
    doc.fonts?.removeEventListener("loadingdone", place);
    ink.remove();
    pen.remove();
  };
}
