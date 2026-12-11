import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { QuestionUsageRef } from "@/lib/types";
import { cn } from "cn";

export type QuestionUsageKind = QuestionUsageRef["kind"] | "dynamic_practice";
export type QuestionUsageEntry = Omit<QuestionUsageRef, "kind"> & {
  kind: QuestionUsageKind;
};
type DisplayKind = QuestionUsageKind | "activity";

export interface QuestionUsageSource {
  usages?: (QuestionUsageRef | QuestionUsageEntry)[] | null;
  used_in_assessment?: boolean | null;
  used_in_practice?: boolean | null;
  used_in_dynamic_practice?: boolean | null;
  dynamic_practice_count?: number | null;
  used_in_inserted_page?: boolean | null;
  activities?: { id: string; title: string; chapter_id?: number; kind?: string }[] | null;
}

export interface QuestionUsageGroup {
  kind: DisplayKind;
  label: string;
  count: number;
  items: string[];
  refs: QuestionUsageEntry[];
  tooltipTitle: string;
  tooltipSummary: string;
}

const KIND_ORDER: readonly DisplayKind[] = [
  "assessment",
  "practice",
  "dynamic_practice",
  "inserted_page",
  "activity",
];

const KIND_META: Record<
  DisplayKind,
  {
    label: string;
    heading: string;
    fallbackSummary: string;
    badgeClassName: string;
  }
> = {
  activity: {
    label: "活动",
    heading: "已用于活动",
    fallbackSummary: "已用于教学活动",
    badgeClassName: "text-muted-foreground",
  },
  assessment: {
    label: "测验",
    heading: "已用于测验",
    fallbackSummary: "已用于章节测验",
    badgeClassName:
      "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700/60 dark:bg-rose-950/35 dark:text-rose-200",
  },
  practice: {
    label: "练习",
    heading: "已用于练习",
    fallbackSummary: "已用于练习活动",
    badgeClassName:
      "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-700/60 dark:bg-blue-950/35 dark:text-blue-200",
  },
  dynamic_practice: {
    label: "动态练习池",
    heading: "已纳入动态练习池",
    fallbackSummary: "已纳入按知识点动态抽题练习池",
    badgeClassName:
      "border-dashed border-sky-300 bg-sky-50/80 text-sky-800 dark:border-sky-700/60 dark:bg-sky-950/35 dark:text-sky-200",
  },
  inserted_page: {
    label: "随堂练习",
    heading: "已用于随堂练习",
    fallbackSummary: "已用于课件随堂练习",
    badgeClassName:
      "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-700/60 dark:bg-teal-950/35 dark:text-teal-200",
  },
};

function isUsageKind(kind: unknown): kind is QuestionUsageKind {
  return (
    kind === "assessment"
    || kind === "practice"
    || kind === "dynamic_practice"
    || kind === "inserted_page"
  );
}

function formatUsageItem(ref: QuestionUsageEntry): string {
  const title = (ref.title ?? "").trim();
  if (ref.kind === "inserted_page") {
    const pageNo =
      typeof ref.after_page_no === "number" && Number.isFinite(ref.after_page_no) && ref.after_page_no > 0
        ? Math.floor(ref.after_page_no)
        : null;
    if (pageNo !== null) {
      if (!title) return `第 ${pageNo} 页后随堂练习`;
      const mentionsPage =
        title.includes(`第 ${pageNo} 页`) ||
        title.includes(`第${pageNo}页`) ||
        new RegExp(`\\bP${pageNo}\\b`, "i").test(title);
      return mentionsPage ? title : `${title}（第 ${pageNo} 页后）`;
    }
    return title || "随堂练习";
  }
  if (ref.kind === "dynamic_practice") {
    return title || "按知识点练习";
  }
  return title || (ref.kind === "assessment" ? "章节测验" : "练习活动");
}

export function normalizeQuestionUsageGroups(
  source?: QuestionUsageSource | null,
): QuestionUsageGroup[] {
  if (!source) return [];

  const buckets: Record<
    DisplayKind,
    { active: boolean; seenKeys: Set<string>; items: string[]; refs: QuestionUsageEntry[] }
  > = {
    assessment: { active: false, seenKeys: new Set(), items: [], refs: [] },
    practice: { active: false, seenKeys: new Set(), items: [], refs: [] },
    dynamic_practice: { active: false, seenKeys: new Set(), items: [], refs: [] },
    inserted_page: { active: false, seenKeys: new Set(), items: [], refs: [] },
    activity: { active: false, seenKeys: new Set(), items: [], refs: [] },
  };

  if (Array.isArray(source.usages)) {
    for (const ref of source.usages) {
      if (!ref || !isUsageKind(ref.kind)) continue;
      const bucket = buckets[ref.kind];
      bucket.active = true;
      const label = formatUsageItem(ref);
      const dedupeKey = ref.id
        ? `id:${ref.id}`
        : `label:${label}:${ref.material_id ?? ""}:${ref.after_page_no ?? ""}`;
      if (!bucket.seenKeys.has(dedupeKey)) {
        bucket.seenKeys.add(dedupeKey);
        bucket.items.push(label);
        bucket.refs.push(ref);
      }
    }
  }

  if (!source.usages?.length && Array.isArray(source.activities)) {
    for (const act of source.activities) {
      if (!act || (act.kind && act.kind !== "assessment" && act.kind !== "practice")) continue;
      const kind = act.kind === "assessment" || act.kind === "practice" ? act.kind : "activity";
      const bucket = buckets[kind];
      bucket.active = true;
      const label = (act.title ?? "").trim() || KIND_META[kind].label;
      const dedupeKey = act.id ? `id:${act.id}` : `label:${label}`;
      if (!bucket.seenKeys.has(dedupeKey)) {
        bucket.seenKeys.add(dedupeKey);
        bucket.items.push(label);
        if (typeof act.chapter_id === "number" && act.chapter_id > 0) {
          bucket.refs.push({
            kind: act.kind === "assessment" ? "assessment" : "practice",
            id: act.id,
            title: label,
            chapter_id: act.chapter_id,
            material_id: null,
            after_page_no: null,
          });
        }
      }
    }
  }

  if (source.used_in_assessment) buckets.assessment.active = true;
  if (source.used_in_practice) buckets.practice.active = true;
  if (
    source.used_in_dynamic_practice
    || (typeof source.dynamic_practice_count === "number" && source.dynamic_practice_count > 0)
  ) {
    buckets.dynamic_practice.active = true;
  }
  if (source.used_in_inserted_page) buckets.inserted_page.active = true;

  const groups: QuestionUsageGroup[] = [];
  for (const kind of KIND_ORDER) {
    const bucket = buckets[kind];
    if (!bucket.active) continue;
    const meta = KIND_META[kind];
    const items = bucket.items;
    const fallbackCount =
      kind === "dynamic_practice"
      && typeof source.dynamic_practice_count === "number"
      && Number.isFinite(source.dynamic_practice_count)
      && source.dynamic_practice_count > 0
        ? Math.floor(source.dynamic_practice_count)
        : 0;
    const count = items.length > 0 ? items.length : fallbackCount;
    const tooltipSummary =
      items.length > 0 ? `${meta.heading}：${items.join("、")}` : meta.fallbackSummary;
    groups.push({
      kind,
      label: meta.label,
      count,
      items,
      refs: bucket.refs,
      tooltipTitle: meta.heading,
      tooltipSummary,
    });
  }
  return groups;
}

function isJumpableUsageRef(ref?: QuestionUsageEntry | null): ref is QuestionUsageEntry {
  if (!ref) return false;
  if (ref.kind === "inserted_page") return typeof ref.material_id === "number" && ref.material_id > 0;
  return typeof ref.chapter_id === "number" && ref.chapter_id > 0;
}

export function QuestionUsageBadges({
  source,
  showEmpty = false,
  compact = false,
  prefix,
  className,
  onUsageClick,
}: {
  source?: QuestionUsageSource | null;
  showEmpty?: boolean;
  compact?: boolean;
  prefix?: string;
  className?: string;
  onUsageClick?: (ref: QuestionUsageEntry) => void;
}) {
  const groups = useMemo(() => normalizeQuestionUsageGroups(source), [source]);
  if (groups.length === 0) {
    if (!showEmpty) return null;
    return <span className={cn("text-xs text-muted-foreground", className)}>未使用</span>;
  }

  return (
    <span
      className={cn("inline-flex flex-wrap items-center gap-1", className)}
      data-slot="question-usage-badges"
    >
      {prefix && (
        <span
          className={cn(
            "text-muted-foreground",
            compact ? "text-[10px]" : "text-[11px]",
          )}
        >
          {prefix}
        </span>
      )}
      {groups.map((group) => {
        const meta = KIND_META[group.kind];
        const primaryRef = onUsageClick ? group.refs.find(isJumpableUsageRef) : undefined;
        const clickable = Boolean(onUsageClick && primaryRef);
        return (
          <Tooltip key={group.kind}>
            <TooltipTrigger
              tabIndex={0}
              aria-label={group.tooltipSummary}
              role={clickable ? "button" : undefined}
              onClick={
                clickable && primaryRef
                  ? (event) => {
                      event.stopPropagation();
                      onUsageClick?.(primaryRef);
                    }
                  : undefined
              }
              onKeyDown={
                clickable && primaryRef
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        onUsageClick?.(primaryRef);
                      }
                    }
                  : undefined
              }
              render={
                <Badge
                  variant="outline"
                  title={group.tooltipSummary}
                  className={cn(
                    compact ? "h-4.5 px-1.5 text-[10px]" : "h-5 px-1.5 text-[11px]",
                    meta.badgeClassName,
                    clickable && "cursor-pointer hover:opacity-85",
                  )}
                />
              }
            >
              {clickable && <ExternalLink className="size-2.5 opacity-75" aria-hidden="true" />}
              <span>{group.label}</span>
              {group.count > 1 && (
                <span className="tabular-nums opacity-80">×{group.count}</span>
              )}
            </TooltipTrigger>
            <TooltipContent className="max-w-xs space-y-1">
              <p className="font-medium">{group.tooltipTitle}</p>
              {group.items.length > 0 ? (
                <ul className="space-y-0.5 text-[11px] opacity-90">
                  {group.items.map((item, idx) => (
                    <li key={`${group.kind}-${idx}`} className="break-words">
                      · {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] opacity-90">{group.tooltipSummary}</p>
              )}
              {clickable && (
                <p className="pt-0.5 text-[10px] opacity-75">点击徽章跳转定位</p>
              )}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </span>
  );
}
