type Part = { label: string; count: number; color: string };

export function TypeRatio({ entries, name = "全卷题型占比" }: { entries: Part[]; name?: string }) {
  const parts = entries.filter(item => item.count > 0);
  const total = parts.reduce((n, item) => n + item.count, 0);
  if (!total) return null;
  const summary = parts.map(({label, count}) =>
    label + " " + count + " 道 · " + Number((100 * count / total).toFixed(1)) + "%");
  return <figure className="dp-ratio" aria-label={name}>
    <div role="img" aria-label={summary.join("，")}>
      {parts.map(({label, count, color}, i) =>
        <span key={label} style={{ flexGrow: count, background: color }} title={summary[i]} />)}
    </div>
    <figcaption>
      {parts.map(({label, count, color}, i) => <span key={label} title={summary[i]}>
        <i className="dp-dot" style={{background: color}} />{label}
        <b>{count}</b>
        <small>{Number((100 * count / total).toFixed(1))}%</small>
      </span>)}
    </figcaption>
  </figure>;
}
