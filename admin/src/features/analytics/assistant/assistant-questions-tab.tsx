import { AlertTriangle, BookOpen, MessageSquareText, Search } from "lucide-react";
import { ListEmpty, Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/lib/time";
import { RankedBars } from "../charts/ranked-bars";
import { questionLabel, type PaginatedAnalytics } from "../types";
import type {
  AssistantQuestionHotspotItem,
  QuestionHotspotSort,
  QuestionSourceFilter,
} from "./types";

function safeTime(val?: string | null): string {
  if (!val) return "—";
  try {
    return formatTimestamp(val);
  } catch {
    return val;
  }
}

export function AssistantQuestionsTab({
  questionItems,
  loading,
  sourceFilter,
  sort,
  search,
  page,
  size,
  compositionProps,
  onSourceChange,
  onSortChange,
  onSearchChange,
  onSearchFlush,
  onPageChange,
  onSizeChange,
  onDrillMessages,
  onOpenCoursewarePage,
  onOpenMistakeQuestion,
}: {
  questionItems: PaginatedAnalytics<AssistantQuestionHotspotItem> | undefined;
  loading: boolean;
  sourceFilter: "all" | QuestionSourceFilter;
  sort: QuestionHotspotSort;
  search: string;
  page: number;
  size: number;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
  onSourceChange: (next: "all" | QuestionSourceFilter) => void;
  onSortChange: (next: QuestionHotspotSort) => void;
  onSearchChange: (val: string) => void;
  onSearchFlush: () => void;
  onPageChange: (next: number) => void;
  onSizeChange: (next: number) => void;
  onDrillMessages: (spot: AssistantQuestionHotspotItem) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenMistakeQuestion?: (questionId: string) => void;
}) {
  const items = questionItems?.items ?? [];
  const total = questionItems?.total ?? 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="text-base">高频提问题目 Top 10</CardTitle>
          <CardDescription>
            青色为随堂练习，蓝色/紫色为普通练习；点击单项直接查看该题的提问原文。
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-3">
          <RankedBars
            ariaLabel="题目提问排行"
            emptyText="暂无题目提问记录。"
            items={items.slice(0, 10).map((q) => ({
              key: `${q.question_id}-${q.source}`,
              label: q.question_title || q.question_id,
              sublabel: q.source === "inline" ? "随堂练习" : "普通练习",
              value: q.question_count,
              valueLabel: `${q.question_count} 条`,
              meta: `${q.student_count} 人`,
              color: q.source === "inline" ? "var(--chart-2)" : "var(--chart-3)",
              onClick: () => onDrillMessages(q),
            }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                aria-label="题目来源筛选"
                value={sourceFilter}
                onValueChange={(v) => onSourceChange(v as "all" | QuestionSourceFilter)}
              >
                <option value="all">全部来源</option>
                <option value="inline">随堂练习</option>
                <option value="practice">普通练习</option>
              </SelectField>

              <div className="search">
                <Search size={16} aria-hidden="true" />
                <Input
                  aria-label="搜索题名或活动名"
                  placeholder="搜索题名、题号或活动名"
                  value={search}
                  maxLength={200}
                  {...compositionProps}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      onSearchFlush();
                    }
                  }}
                  onChange={(e) => onSearchChange(e.target.value.slice(0, 200))}
                />
              </div>

              <SelectField
                aria-label="题目排序方式"
                value={sort}
                onValueChange={(v) => onSortChange(v as QuestionHotspotSort)}
              >
                <option value="questions">提问最多</option>
                <option value="students">提问学生最多</option>
                <option value="recent">最近提问</option>
              </SelectField>
            </div>

            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              共 {total} 项
            </Badge>
          </div>

          {!questionItems && loading ? (
            <TableSkeleton rows={5} framed={false} />
          ) : items.length === 0 ? (
            <ListEmpty
              title="暂无题目提问记录"
              description="学生在随堂练习或练习活动中针对具体题目向助教求助后，将在此统计。"
              filtered={Boolean(sourceFilter !== "all" || search.trim())}
              reset={() => {
                onSourceChange("all");
                onSearchChange("");
                onSearchFlush();
              }}
            />
          ) : (
            <>
              <div
                className={`overflow-x-auto rounded-md border transition-opacity motion-reduce:transition-none ${
                  loading ? "opacity-65" : ""
                }`}
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-60 max-w-60">题目</TableHead>
                      <TableHead>来源</TableHead>
                      <TableHead>题型</TableHead>
                      <TableHead>所在位置</TableHead>
                      <TableHead>章节</TableHead>
                      <TableHead className="text-right">提问数</TableHead>
                      <TableHead className="text-right">学生</TableHead>
                      <TableHead className="text-right">会话</TableHead>
                      <TableHead>最近提问</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((spot) => {
                      const locText = spot.activity_title
                        ? spot.activity_title
                        : spot.material_id && spot.page_no
                          ? `课件 #${spot.material_id} · 第 ${spot.page_no} 页`
                          : "—";
                      return (
                        <TableRow key={`${spot.question_id}-${spot.source}`}>
                          <TableCell className="w-60 max-w-60 whitespace-normal font-medium">
                            {spot.question_title || spot.question_id}
                          </TableCell>
                          <TableCell>
                            <Badge variant={spot.source === "inline" ? "default" : "secondary"}>
                              {spot.source === "inline" ? "随堂练习" : "普通练习"}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {questionLabel(spot.question_kind)}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-44 truncate text-xs text-muted-foreground">
                            {locText}
                          </TableCell>
                          <TableCell className="max-w-36 truncate text-xs text-muted-foreground">
                            {spot.chapter_title ?? "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold tabular-nums">
                            {spot.question_count}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {spot.student_count} 人
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {spot.session_count}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {safeTime(spot.last_asked_at)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => onDrillMessages(spot)}
                              >
                                <MessageSquareText data-icon="inline-start" />
                                查看原文
                              </Button>
                              {spot.material_id !== null && onOpenCoursewarePage && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() =>
                                    onOpenCoursewarePage(spot.material_id!, spot.page_no)
                                  }
                                >
                                  <BookOpen data-icon="inline-start" />
                                  定位课件页
                                </Button>
                              )}
                              {onOpenMistakeQuestion && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => onOpenMistakeQuestion(spot.question_id)}
                                >
                                  <AlertTriangle data-icon="inline-start" />
                                  查看错题统计
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <Pager
                page={page}
                size={size}
                total={total}
                maxPage={10000}
                onPage={onPageChange}
                onSize={(next) => {
                  onSizeChange(next);
                  onPageChange(1);
                }}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
