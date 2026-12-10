import { useState } from "react";
import { AlertTriangle, Info, Star, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SegmentedProgress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  formatChapterLabel,
  normalizeChapterTitle,
  resolveActivityAvailability,
  resolveActivityRole,
  stripLeadingChapterPrefix,
  type ActivityStudentResult,
  type ReportActivity,
  type ReportChapterStarSummary,
  type ReportStudent,
  type StudentChapterStarStatus,
} from "./types";

export interface DerivedChapterStarRow {
  key: string;
  chapterId?: number;
  chapter: string;
  chapterOrder: number;
  requiredCount: number;
  optionalCount: number;
  requiredMaxStars: number;
  thresholdStars: number;
  bossCount: number;
  metThresholdCount: number;
  belowThresholdCount: number;
  skippedRequiredCount: number;
  belowThresholdStudentIds: number[];
  skippedRequiredStudentIds: number[];
}

export interface StudentStarOverview {
  earnedStars: number;
  thresholdStars: number;
  requiredMaxStars: number;
  belowThreshold: boolean;
  skippedRequiredTitles: string[];
}

export interface ChapterStarAnalytics {
  chapters: DerivedChapterStarRow[];
  studentOverview: Map<number, StudentStarOverview>;
  belowThresholdIds: Set<number>;
  skippedRequiredIds: Set<number>;
}

function earnedTaskStars(result?: ActivityStudentResult): number {
  if (!result) return 0;
  if (result.stars != null) return Math.max(0, Math.min(3, Math.floor(result.stars)));
  if (result.completed) return 3;
  if (result.fraction != null) {
    if (result.fraction >= 2 / 3) return 2;
    if (result.fraction >= 1 / 3) return 1;
  }
  return 0;
}

export function deriveChapterStarAnalytics(
  students: ReportStudent[],
  activities: ReportActivity[],
  explicitChapters?: ReportChapterStarSummary[],
  explicitByStudent?: Record<number, StudentChapterStarStatus[]>,
): ChapterStarAnalytics {
  const studentOverview = new Map<number, StudentStarOverview>();
  const belowThresholdIds = new Set<number>();
  const skippedRequiredIds = new Set<number>();

  for (const s of students) {
    studentOverview.set(s.id, {
      earnedStars: 0,
      thresholdStars: 0,
      requiredMaxStars: 0,
      belowThreshold: false,
      skippedRequiredTitles: [],
    });
  }

  const explicitChapterById = new Map<number, ReportChapterStarSummary>();
  for (const ch of explicitChapters ?? []) {
    explicitChapterById.set(ch.chapter_id, ch);
  }

  const buckets = new Map<
    string,
    {
      chapterId?: number;
      chapter: string;
      chapterOrder: number;
      opened: boolean;
      thresholdOverride: number | null;
      requiredTasks: ReportActivity[];
      optionalTasks: ReportActivity[];
      bossTasks: ReportActivity[];
    }
  >();

  for (const act of activities) {
    const role = resolveActivityRole(act);
    if (role === "reference") continue;
    const key = act.chapter_id !== undefined ? String(act.chapter_id) : act.chapter;
    let bucket = buckets.get(key);
    if (!bucket) {
      const explicit =
        act.chapter_id !== undefined ? explicitChapterById.get(act.chapter_id) : undefined;
      bucket = {
        chapterId: act.chapter_id,
        chapter: act.chapter,
        chapterOrder: act.chapter_order ?? explicit?.chapter_order ?? buckets.size + 1,
        opened: Boolean(explicit?.opened),
        thresholdOverride:
          explicit?.threshold_stars ?? act.chapter_threshold_stars ?? null,
        requiredTasks: [],
        optionalTasks: [],
        bossTasks: [],
      };
      buckets.set(key, bucket);
    }
    const isOpen = resolveActivityAvailability(act) === "open";
    if (isOpen) bucket.opened = true;
    if (act.chapter_threshold_stars != null && bucket.thresholdOverride === null) {
      bucket.thresholdOverride = act.chapter_threshold_stars;
    }
    if (!isOpen) continue;
    if (role === "required") bucket.requiredTasks.push(act);
    else if (role === "optional") bucket.optionalTasks.push(act);
    else if (role === "boss") bucket.bossTasks.push(act);
  }

  const chapters: DerivedChapterStarRow[] = [];
  const sortedBuckets = Array.from(buckets.entries())
    .filter(
      ([, b]) =>
        b.opened &&
        (b.requiredTasks.length > 0 || b.optionalTasks.length > 0 || b.bossTasks.length > 0),
    )
    .sort(([, a], [, b]) => a.chapterOrder - b.chapterOrder);

  for (const [key, bucket] of sortedBuckets) {
    const explicit =
      bucket.chapterId !== undefined ? explicitChapterById.get(bucket.chapterId) : undefined;
    const requiredCount = explicit?.required_count ?? bucket.requiredTasks.length;
    const optionalCount = explicit?.optional_count ?? bucket.optionalTasks.length;
    const requiredMaxStars = explicit?.required_max_stars ?? 3 * requiredCount;
    const thresholdStars =
      bucket.thresholdOverride !== null
        ? Math.min(requiredMaxStars, Math.max(0, bucket.thresholdOverride))
        : 2 * requiredCount;

    let metThresholdCount = 0;
    let belowThresholdCount = 0;
    let skippedRequiredCount = 0;
    const belowThresholdStudentIds: number[] = [];
    const skippedRequiredStudentIds: number[] = [];
    const processTasks = [...bucket.requiredTasks, ...bucket.optionalTasks];

    for (const s of students) {
      const explicitEntry =
        bucket.chapterId !== undefined
          ? explicitByStudent?.[s.id]?.find((row) => row.chapter_id === bucket.chapterId)
          : undefined;
      const earned =
        explicitEntry?.earned_stars ??
        processTasks.reduce((sum, t) => sum + earnedTaskStars(t.results[s.id]), 0);
      const metThreshold = explicitEntry?.met_threshold ?? earned >= thresholdStars;
      const missingRequiredTitles =
        explicitEntry?.missing_required_titles ??
        bucket.requiredTasks
          .filter((t) => earnedTaskStars(t.results[s.id]) < 1)
          .map((t) => t.title);
      const hasBossActivity = bucket.bossTasks.some((b) => Boolean(b.results[s.id]));
      const skippedRequired =
        missingRequiredTitles.length > 0 &&
        ((thresholdStars > 0 && metThreshold) ||
          Boolean(explicitEntry?.boss_unlocked) ||
          hasBossActivity);

      if (metThreshold) {
        metThresholdCount += 1;
      } else if (thresholdStars > 0) {
        belowThresholdCount += 1;
        belowThresholdIds.add(s.id);
        belowThresholdStudentIds.push(s.id);
      }

      if (skippedRequired) {
        skippedRequiredCount += 1;
        skippedRequiredIds.add(s.id);
        skippedRequiredStudentIds.push(s.id);
      }

      const ov = studentOverview.get(s.id)!;
      ov.earnedStars += earned;
      ov.thresholdStars += thresholdStars;
      ov.requiredMaxStars += requiredMaxStars;
      if (!metThreshold && thresholdStars > 0) ov.belowThreshold = true;
      if (skippedRequired) {
        for (const title of missingRequiredTitles) {
          if (!ov.skippedRequiredTitles.includes(title)) {
            ov.skippedRequiredTitles.push(title);
          }
        }
      }
    }

    chapters.push({
      key,
      chapterId: bucket.chapterId,
      chapter: bucket.chapter,
      chapterOrder: bucket.chapterOrder,
      requiredCount,
      optionalCount,
      requiredMaxStars,
      thresholdStars,
      bossCount: explicit?.boss_count ?? bucket.bossTasks.length,
      metThresholdCount: explicit?.met_threshold_count ?? metThresholdCount,
      belowThresholdCount: explicit?.below_threshold_count ?? belowThresholdCount,
      skippedRequiredCount: explicit?.skipped_required_count ?? skippedRequiredCount,
      belowThresholdStudentIds,
      skippedRequiredStudentIds,
    });
  }

  return { chapters, studentOverview, belowThresholdIds, skippedRequiredIds };
}

function ScopeButton({
  icon: Icon,
  label,
  count,
  onClick,
}: {
  icon: typeof Users;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={count === 0}
      aria-label={`查看${label}名单（${count} 人）`}
      onClick={onClick}
    >
      <Icon
        className={`size-3.5 ${
          count > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
        }`}
        aria-hidden="true"
      />
      <span className="tabular-nums">
        {label} {count} 人
      </span>
    </Button>
  );
}

function ChapterStarRow({
  row,
  displayOrder,
  totalStudents,
  onInspectScope,
}: {
  row: DerivedChapterStarRow;
  displayOrder: number;
  totalStudents: number;
  onInspectScope: (scope: "below_threshold" | "skipped_required", chapterKey?: string) => void;
}) {
  const hasAttention = row.belowThresholdCount > 0 || row.skippedRequiredCount > 0;
  const normalizedChapter = normalizeChapterTitle(row.chapter);
  const cleanChapterTopic = stripLeadingChapterPrefix(row.chapter);
  const hasPureChapterNumberOnly =
    cleanChapterTopic === normalizedChapter &&
    /^(?:第\s*[0-9一二三四五六七八九十百千两〇零]+\s*(?:章|单元|讲|课)|Chapter\s+\d+)$/i.test(
      normalizedChapter,
    );
  const chapterTooltip = formatChapterLabel(row.chapter, displayOrder);

  return (
    <TableRow
      data-attention={hasAttention || undefined}
      className="data-[attention]:bg-amber-50/40 dark:data-[attention]:bg-amber-950/10"
    >
      <TableCell className="py-2 pl-4 first:pl-4">
        <div className="flex min-w-0 items-center gap-2">
          {!hasPureChapterNumberOnly && (
            <span className="inline-grid min-w-6 shrink-0 place-items-center rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground tabular-nums">
              {displayOrder}
            </span>
          )}
          <span
            className="min-w-0 truncate font-medium text-foreground"
            title={chapterTooltip}
          >
            {cleanChapterTopic}
          </span>
        </div>
      </TableCell>
      <TableCell className="hidden w-24 py-2 sm:table-cell">
        {row.requiredMaxStars === 0 ? (
          <Badge variant="ghost" className="text-muted-foreground" title="无必做任务计星">
            无必做
          </Badge>
        ) : row.thresholdStars === 0 ? (
          <Badge variant="ghost" className="text-muted-foreground">
            无门槛
          </Badge>
        ) : (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {row.thresholdStars}/{row.requiredMaxStars}★
          </span>
        )}
      </TableCell>
      <TableCell className="w-36 py-2 sm:w-48 lg:w-72">
        {totalStudents === 0 ? (
          <div className="flex items-center gap-2">
            <SegmentedProgress
              className="h-1.5 flex-1"
              total={0}
              segments={[]}
              aria-label={`第${displayOrder}章 暂无在籍学生`}
            />
            <span className="w-10 text-right font-mono text-xs text-muted-foreground tabular-nums">
              —
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <SegmentedProgress
              className="h-1.5 flex-1"
              total={totalStudents}
              segments={[
                {
                  key: "met",
                  label: "已达门槛",
                  value: row.metThresholdCount,
                  colorClassName: "bg-(--chart-4)",
                },
                {
                  key: "below",
                  label: "未达门槛",
                  value: row.belowThresholdCount,
                  colorClassName: "bg-amber-500/80",
                },
              ]}
              aria-label={`第${displayOrder}章 已达门槛 ${row.metThresholdCount} 人，未达 ${row.belowThresholdCount} 人，共 ${totalStudents} 人`}
            />
            <span className="w-10 text-right font-mono text-xs text-foreground tabular-nums">
              {row.metThresholdCount}/{totalStudents}
            </span>
          </div>
        )}
      </TableCell>
      <TableCell className="w-20 py-2 text-right">
        {row.belowThresholdCount > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="font-mono text-amber-700 tabular-nums hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200"
            aria-label={`查看第${displayOrder}章未达门槛的 ${row.belowThresholdCount} 名学生`}
            onClick={() => onInspectScope("below_threshold", row.key)}
          >
            {row.belowThresholdCount} 人
          </Button>
        ) : (
          <span className="text-muted-foreground/60">—</span>
        )}
      </TableCell>
      <TableCell className="w-24 py-2 text-right">
        {row.skippedRequiredCount > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="font-mono text-amber-700 tabular-nums hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200"
            aria-label={`查看第${displayOrder}章跳过主线的 ${row.skippedRequiredCount} 名学生`}
            onClick={() => onInspectScope("skipped_required", row.key)}
          >
            {row.skippedRequiredCount} 人
          </Button>
        ) : (
          <span className="text-muted-foreground/60">—</span>
        )}
      </TableCell>
      <TableCell className="hidden w-16 py-2 pr-4 text-right last:pr-4 md:table-cell">
        {row.bossCount > 0 ? (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {row.bossCount}
          </span>
        ) : (
          <span className="text-muted-foreground/60">—</span>
        )}
      </TableCell>
    </TableRow>
  );
}

export function ChapterStarsSupervisionCard({
  analytics,
  totalStudents,
  onInspectScope,
}: {
  analytics: ChapterStarAnalytics;
  totalStudents: number;
  onInspectScope: (scope: "below_threshold" | "skipped_required", chapterKey?: string) => void;
}) {
  const rows = analytics.chapters;
  const [attentionChoice, setAttentionChoice] = useState<boolean | null>(null);

  if (rows.length === 0) return null;

  const belowCount = analytics.belowThresholdIds.size;
  const skippedCount = analytics.skippedRequiredIds.size;
  const indexedRows = rows.map((row, idx) => ({
    row,
    displayOrder: row.chapterOrder > 0 ? row.chapterOrder : idx + 1,
  }));
  const attentionRows = indexedRows.filter(
    ({ row }) => row.belowThresholdCount > 0 || row.skippedRequiredCount > 0,
  );
  const showAttentionToggle = rows.length > 4 && attentionRows.length > 0;
  const attentionOnly = showAttentionToggle && (attentionChoice ?? rows.length > 8);
  const visibleRows = attentionOnly ? attentionRows : indexedRows;
  const hiddenClearedCount = rows.length - attentionRows.length;

  return (
    <Card size="sm" aria-label="过程星级与门槛督学" className="max-w-5xl">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2 text-base group-data-[size=sm]/card:text-base">
          <Star className="size-4 text-amber-500" aria-hidden="true" />
          <span>过程星级与门槛督学</span>
        </CardTitle>
        <CardDescription>
          {totalStudents === 0
            ? "本班暂无在籍学生"
            : "各章过程星级的门槛达标情况，点击人数查看名单。"}
        </CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center gap-1.5">
            {showAttentionToggle && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-pressed={attentionOnly}
                className={
                  attentionOnly ? "bg-muted text-foreground" : "text-muted-foreground"
                }
                onClick={() => setAttentionChoice(!attentionOnly)}
              >
                只看需关注（{attentionRows.length}）
              </Button>
            )}
            <ScopeButton
              icon={Users}
              label="未达门槛"
              count={belowCount}
              onClick={() => onInspectScope("below_threshold")}
            />
            <ScopeButton
              icon={AlertTriangle}
              label="跳过主线"
              count={skippedCount}
              onClick={() => onInspectScope("skipped_required")}
            />
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <div
          className={
            visibleRows.length > 8
              ? "[&_[data-slot=table-container]]:max-h-[22rem] [&_[data-slot=table-container]]:overflow-y-auto"
              : undefined
          }
        >
          <Table className="w-full table-fixed">
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-9 pl-4 first:pl-4">章节</TableHead>
                <TableHead className="hidden h-9 w-24 sm:table-cell">门槛</TableHead>
                <TableHead className="h-9 w-36 sm:w-48 lg:w-72">达标进度</TableHead>
                <TableHead className="h-9 w-20 text-right">未达门槛</TableHead>
                <TableHead className="h-9 w-24 text-right">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          tabIndex={0}
                          className="inline-flex cursor-help items-center justify-end gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      }
                    >
                      <span>跳过主线</span>
                      <Info className="size-3 text-muted-foreground" aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipContent>
                      必做未完成，却已达门槛或已进入测验
                    </TooltipContent>
                  </Tooltip>
                </TableHead>
                <TableHead className="hidden h-9 w-16 pr-4 text-right last:pr-4 md:table-cell">
                  测验
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map(({ row, displayOrder }) => (
                <ChapterStarRow
                  key={row.key}
                  row={row}
                  displayOrder={displayOrder}
                  totalStudents={totalStudents}
                  onInspectScope={onInspectScope}
                />
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t px-4 py-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-xs bg-(--chart-4)" aria-hidden="true" />
              已达门槛
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-xs bg-amber-500/80" aria-hidden="true" />
              未达门槛
            </span>
            <span>跳过主线：必做未完成，却已达门槛或已进入测验</span>
          </div>
          {attentionOnly && hiddenClearedCount > 0 && (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs"
              onClick={() => setAttentionChoice(false)}
            >
              另有 {hiddenClearedCount} 章全部达标
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
