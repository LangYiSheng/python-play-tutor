export function mount({ mark, reduced }) {
  const icon = mark.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  icon.setAttribute("class", reduced ? "rmo-glyph" : "rmo-glyph rmo-live");
  icon.innerHTML = `
    <circle class="rmo-seed" cx="16" cy="16" r="1.45" />
    <path class="rmo-spark" d="M15.6 1.5 Q16 .4 16.4 1.5 C16.9 3.1 17 3.2 18.6 3.7 Q19.7 4.1 18.6 4.5 C17 5 16.9 5.1 16.4 6.7 Q16 7.8 15.6 6.7 C15.1 5.1 15 5 13.4 4.5 Q12.3 4.1 13.4 3.7 C15 3.2 15.1 3.1 15.6 1.5Z" />
    <path class="rmo-star" d="M7.7 4 Q8.25 2.4 8.8 4 C9.8 8.25 10.6 9.1 14.3 10.05 Q15.9 10.6 14.3 11.15 C10.6 12.1 9.8 12.95 8.8 17.2 Q8.25 18.8 7.7 17.2 C6.7 12.95 5.9 12.1 2.2 11.15 Q.6 10.6 2.2 10.05 C5.9 9.1 6.7 8.25 7.7 4Z" />`;
  mark.replaceChildren(icon);
  return () => icon.remove();
}
