import { Fragment, useState, type ReactNode } from "react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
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

export function useTopicSections<T>(items: readonly T[], section: (item: T) => string | undefined, active?: (item: T) => boolean) {
  const outline = sections(items, section);
  const [opened, setOpened] = useState(() => new Map<string, boolean>());
  const current = outline.find(g => active && g.items.some(active))?.title;
  const groups = outline.map(({title, items: rows}, i) => {
    const open = opened.get(title) ?? (current ? current === title : !i || items.length <= 10);
    return { title, rows, open, toggle: () => setOpened(state => new Map(state).set(title, !open)) };
  });
  const allOpen = groups.every(g => g.open);
  function toggleAll() {
    setOpened(state => {
      const next = new Map(state);
      for (const group of groups) next.set(group.title, !allOpen);
      return next;
    });
  }
  return { items, groups, allOpen, toggleAll };
}

type TopicSections<T> = ReturnType<typeof useTopicSections<T>>;

export function SectionHead({ sections, children }: { sections: TopicSections<unknown>; children: ReactNode }) {
  const { groups, allOpen, toggleAll } = sections;
  return <TableHead scope="col">
    <div className="flex flex-wrap items-center gap-x-2">
      {children}
      {!!groups.length && (
        <Button type="button" variant="ghost" size="xs" className="gap-1 px-1 text-muted-foreground"
          onClick={toggleAll}>
          {allOpen ? <ChevronsDownUp /> : <ChevronsUpDown />}
          {allOpen ? "全部收起" : "全部展开"}
        </Button>
      )}
    </div>
  </TableHead>;
}

export function TopicTree({ points, current, selection, toggle, children }: {
  points: KnowledgePointItem[];
  current?: number;
  selection?: number[];
  toggle?: (ids: number[]) => void;
  children: (point: KnowledgePointItem) => ReactNode;
}) {
  const { groups } = useTopicSections(points, p => p.section, p => p.id === current);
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

export function SectionRows<T>({ sections, summary, children }: {
  sections: TopicSections<T>;
  summary: (rows: T[]) => ReactNode;
  children: (item: T) => ReactNode;
}) {
  const { groups, items } = sections;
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
