import { Fragment, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { TableHead, TableRow } from "@/components/ui/table";
import type { KnowledgePointItem } from "@/lib/course-studio-api";

type Group<T> = { title: string; items: T[] };

// Collapse is purely presentational. Hidden rows still belong to the plan.
// Without a reliable outline, use ordinal ranges rather than inventing topic names.
function sections<T>(items: readonly T[], section: (item: T) => string | undefined): Group<T>[] {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const name = section(item)?.trim() || "未分节";
    const group = grouped.get(name) ?? [];
    group.push(item);
    grouped.set(name, group);
  }
  if (grouped.size <= 1) {
    if (items.length < 16) return [];
    return Array.from({ length: Math.ceil(items.length / 10) }, (_, i) => ({
      title: "知识点 " + (i * 10 + 1) + "–" + Math.min(items.length, (i + 1) * 10),
      items: items.slice(i * 10, i * 10 + 10),
    }));
  }
  return Array.from(grouped, ([title, items]) => ({ title, items }));
}

function useGroups<T>(items: readonly T[], section: (item: T) => string | undefined, active?: (item: T) => boolean) {
  const groups = sections(items, section);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const current = groups.find(g => active && g.items.some(active))?.title;
  return groups.map(({title, items: rows}, i) => {
    const open = opened[title] ?? (current ? current === title : !i || items.length <= 10);
    return { title, rows, open, toggle: () => setOpened(state => ({ ...state, [title]: !open })) };
  });
}

export function TopicTree({ points, current, selection, toggle, children }: {
  points: KnowledgePointItem[];
  current?: number;
  selection?: number[];
  toggle?: (ids: number[]) => void;
  children: (point: KnowledgePointItem) => ReactNode;
}) {
  const groups = useGroups(points, p => p.section, p => p.id === current);
  if (!groups.length) return <>{points.map(children)}</>;
  return <>{groups.map(({ title, rows, open, toggle: expand }) => {
    const ids = rows.map(p => p.id);
    const count = ids.filter(id => selection?.includes(id)).length;
    return <Fragment key={title}>
      <div className="qb-topic-section" data-current={ids.some(id => current === id)}>
        {toggle && <Checkbox checked={count === ids.length || (count ? "indeterminate" : false)}
          aria-label={"选择整节 " + title} onCheckedChange={() => toggle(ids)} />}
        <button type="button" aria-expanded={open} title={title} onClick={expand}>
          <ChevronRight className="qb-fold-icon" size={14} />
          <span className="truncate">{title}</span>
          <small>{count > 0 ? count + " / " : ""}{ids.length} 点</small>
        </button>
      </div>
      {open && <div className="qb-topic-items tab-panel-enter">{rows.map(children)}</div>}
    </Fragment>;
  })}</>;
}

export function SectionRows<T>({ items, section, summary, children, reveal }: {
  items: readonly T[];
  section: (row: T) => string | undefined;
  summary: (rows: T[]) => ReactNode;
  children: (item: T) => ReactNode;
  reveal?: (row: T) => boolean;
}) {
  const groups = useGroups(items, section, reveal);
  if (!groups.length) return <>{items.map(children)}</>;
  return <>{groups.map(({ title, rows, open, toggle }) => <Fragment key={title}>
    <TableRow className="dp-section" data-open={open} onClick={toggle}>
      <TableHead scope="row">
        <button type="button" aria-expanded={open} title={title}>
          <ChevronRight size={15} />
          <span>{title}</span>
          <small>{rows.length} 点</small>
        </button>
      </TableHead>
      {summary(rows)}
    </TableRow>
    {open && rows.map(children)}
  </Fragment>)}</>;
}
