// Keep the real glyphs, line breaks, selection and inline code intact.
// Only the color of the first paragraph changes.
export function mount({ question, mark, reduced }) {
  const icon = mark.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("class", "rmg-sign");
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = `
    <path d="M2.1 14.6 7.9 4.7M7 15.4l6-10.6M12.4 15.5l5.5-9.8" fill="none"
          stroke="currentColor" stroke-width="2.45" stroke-linecap="round"/>`;
  mark.append(icon);
  const stem = question.querySelector(':scope > [data-slot="question-markdown"] p, [data-rm-stem]');
  if (reduced || !stem) return () => icon.remove();
  stem.style.setProperty("--rmg-ink", getComputedStyle(stem).color);
  stem.classList.add("rmg-light");
  return () => {
    icon.remove();
    stem.classList.remove("rmg-light");
    stem.style.removeProperty("--rmg-ink");
  };
}
