// A single text node keeps the status readable as a phrase and fixes its width.
// Only the decorative layer moves. AI and multi-digit numbers stay together.
export function mount({ mark, label, reduced }) {
  const doc = label.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const spark = doc.createElementNS(ns, "svg");
  spark.setAttribute("viewBox", "0 0 20 20");
  spark.setAttribute("class", "rmd-spark");
  spark.setAttribute("aria-hidden", "true");
  spark.setAttribute("focusable", "false");
  for (const d of [
    "M8.4 3.1C9.36 8.47 10.23 9.38 15.3 10.5C10.23 11.62 9.36 12.53 8.4 17.9C7.44 12.53 6.57 11.62 1.5 10.5C6.57 9.38 7.44 8.47 8.4 3.1Z",
    "M15.7 1.2Q16.1 3.97 18.7 4.4Q16.1 4.83 15.7 7.6Q15.3 4.83 12.7 4.4Q15.3 3.97 15.7 1.2Z",
  ]) {
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", d);
    spark.append(path);
  }
  mark.append(spark);
  const removeWave = reduced ? null : mountText(label);
  if (!reduced) spark.classList.add("rmd-live");
  return () => {
    removeWave?.();
    spark.remove();
  };
}

export function mountText(label) {
  const doc = label.ownerDocument;
  const wave = doc.createElement("span");
  wave.className = "rmd-wave";
  wave.setAttribute("aria-hidden", "true");
  const units = label.textContent.match(/[a-z0-9]+|./giu) || [];
  let order = 0;
  for (const unit of units) {
    const glyph = doc.createElement("span");
    glyph.dataset.rmdGlyph = unit;
    glyph.style.setProperty("--rmd-lag", Math.min(order, 12) * 68 + "ms");
    wave.append(glyph);
    if (unit.trim()) order++;
  }
  label.append(wave);
  return () => wave.remove();
}
