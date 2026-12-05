import { ArrowUpRight } from "lucide-react";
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
import { GroupedBarChart, type ChartConfig } from "@/components/ui/chart";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChapterFunnel } from "../types";
import type { AnalyticsTarget } from "../insights-page";

const CHAPTER_STAGE_KEYS = ["reading", "objective", "programming", "assessment"] as const;
const ZERO_CHAPTER_PREVIEW_LIMIT = 10;

const stageChartConfig: ChartConfig = {
  reading: { label: "必读资料", color: "var(--chart-1)" },
  objective: { label: "客观练习", color: "var(--chart-2)" },
  programming: { label: "编程练习", color: "var(--chart-3)" },
  assessment: { label: "单元测验", color: "var(--chart-4)" },
};

export function hasChapterProgress(ch: ChapterFunnel): boolean {
  return CHAPTER_STAGE_KEYS.some((key) => (ch.stages[key]?.completed ?? 0) > 0);
}

function ZeroProgressChaptersTooltip({
  chapters,
  label,
  className,
}: {
  chapters: ChapterFunnel[];
  label: string;
  className: string;
}) {
  const preview = chapters.slice(0, ZERO_CHAPTER_PREVIEW_LIMIT);
  const extra = Math.max(0, chapters.length - preview.length);
  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" className={className} />}>
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm">
        <ul className="space-y-0.5 text-xs">
          {preview.map((ch) => (
            <li key={ch.id} className="truncate">
              {ch.title}
            </li>
          ))}
          {extra > 0 && (
            <li className="text-muted-foreground">等 {chapters.length} 章</li>
          )}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

export function formatChapterStarSublabel(ch: ChapterFunnel, singleLayout: boolean): string {
  const baseSub = singleLayout ? `本班 ${ch.target_students} 人` : `覆盖 ${ch.target_students} 名学生`;
  const starNotes: string[] = [];
  if (ch.threshold_stars != null) {
    starNotes.push(
      ch.required_max_stars != null && ch.required_max_stars > 0
        ? `门槛 ${ch.threshold_stars}/${ch.required_max_stars}★`
        : `门槛 ${ch.threshold_stars}★`,
    );
  } else if (ch.required_max_stars != null) {
    starNotes.push(`必做满星 ${ch.required_max_stars}★`);
  }
  if (ch.average_stars != null) {
    const rounded = Math.round(ch.average_stars * 10) / 10;
    starNotes.push(`均星 ${rounded}★`);
  }
  if (ch.unlocked_boss_count != null) {
    starNotes.push(
      ch.target_students > 0
        ? `已解锁考核 ${ch.unlocked_boss_count}/${ch.target_students} 人`
        : `已解锁考核 ${ch.unlocked_boss_count} 人`,
    );
  }
  return starNotes.length > 0 ? `${baseSub} · ${starNotes.join(" · ")}` : baseSub;
}

export function InsightsChaptersCard({
  chapters,
  totalClassrooms,
  singleLayout,
  canNavigate,
  defaultRoomId,
  onGo,
}: {
  chapters: ChapterFunnel[];
  totalClassrooms: number;
  singleLayout: boolean;
  canNavigate: boolean;
  defaultRoomId: number | null;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
}) {
  const openChapters = chapters.filter((ch) => ch.open_classrooms > 0);
  const progressedChapters = openChapters.filter(hasChapterProgress);
  const zeroProgressChapters = openChapters.filter((ch) => !hasChapterProgress(ch));

  const funnelRows = progressedChapters.map((ch) => ({
    id: ch.id,
    label: ch.title,
    sublabel: formatChapterStarSublabel(ch, singleLayout),
    badge: singleLayout ? undefined : `已开放 ${ch.open_classrooms}/${totalClassrooms} 班`,
    cells: CHAPTER_STAGE_KEYS.map((key) => {
      const s = ch.stages[key];
      if (!s || s.task_count === 0) {
        return {
          key,
          value: null,
          mutedLabel: "未设",
          detail: "本章未设置该类型的必做任务",
        };
      }
      if (s.total === 0) {
        return {
          key,
          value: 0,
          detail: `共 ${s.task_count} 项任务，当前已开放班级暂无在籍学生`,
        };
      }
      const rate = (s.completed / s.total) * 100;
      return {
        key,
        value: rate,
        detail: `${s.task_count} 项任务 · 已完成 ${s.completed} / ${s.total} 人次（${Math.round(rate)}%）`,
      };
    }),
  }));

  return (
    <Card className={singleLayout ? "lg:col-span-12" : "lg:col-span-7"}>
      <CardHeader className="border-b">
        <CardTitle>章节推进总览</CardTitle>
        <CardDescription>
          按课程顺序展示已有进度的开放章节「必读资料 → 客观练习 → 编程练习 → 单元测验」必做完成率。
        </CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center gap-1.5">
            {chapters.length > 0 && (
              <Badge variant="outline" className="font-normal">
                已开放 {openChapters.length} / {chapters.length} 章
              </Badge>
            )}
            {canNavigate &&
              (singleLayout ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => onGo("details", defaultRoomId)}
                  >
                    任务明细
                    <ArrowUpRight data-icon="inline-end" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => onGo("grades", defaultRoomId)}
                  >
                    成绩册
                    <ArrowUpRight data-icon="inline-end" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => onGo("mistakes", defaultRoomId)}
                  >
                    错题
                    <ArrowUpRight data-icon="inline-end" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => onGo("assistant-stats", defaultRoomId)}
                  >
                    助教统计
                    <ArrowUpRight data-icon="inline-end" />
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => onGo("details", defaultRoomId)}
                >
                  前往任务点明细图表
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
              ))}
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="pt-1">
        {chapters.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            课程尚未创建章节，可在「章节与课件」编排教学内容。
          </div>
        ) : openChapters.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            当前统计范围尚未开放任何章节，可在「定时开放」开放章节后查看推进情况。
          </div>
        ) : progressedChapters.length === 0 ? (
          <div className="py-1">
            <ZeroProgressChaptersTooltip
              chapters={zeroProgressChapters}
              label={`已开放 ${openChapters.length} 个章节，暂无必做任务完成记录。`}
              className="text-left text-sm text-muted-foreground tabular-nums underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            <GroupedBarChart config={stageChartConfig} rows={funnelRows} />
            {zeroProgressChapters.length > 0 && (
              <div className="pt-0.5">
                <ZeroProgressChaptersTooltip
                  chapters={zeroProgressChapters}
                  label={`另有 ${zeroProgressChapters.length} 个已开放章节暂无必做任务完成记录`}
                  className="text-left text-xs text-muted-foreground tabular-nums underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
