import { Eye, Search, X } from "lucide-react";
import { ListEmpty, Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatRate,
  mistakeSourceLabels,
  questionLabel,
  type PaginatedAnalytics,
} from "../types";
import { RateBadge } from "../shared/rate-badge";
import type {
  MistakeQuestionItem,
  MistakeSort,
  MistakeSource,
  MistakeSourceFilter,
} from "./types";

function sourceBadgeClass(source: MistakeSource): string {
  if (source === "inline") return "border-(--chart-1)/40 bg-(--chart-1)/10 text-foreground";
  if (source === "practice") return "border-(--chart-2)/40 bg-(--chart-2)/10 text-foreground";
  return "border-(--chart-5)/40 bg-(--chart-5)/10 text-foreground";
}

export function MistakeQuestionsTab({
  questionsPage,
  loading,
  source,
  search,
  sort,
  kpChipLabel,
  isFiltered,
  page,
  size,
  compositionProps,
  onSearchChange,
  onSearchFlush,
  onSortChange,
  onClearKpChip,
  onResetFilters,
  onPageChange,
  onSizeChange,
  onSelectDetail,
}: {
  questionsPage: PaginatedAnalytics<MistakeQuestionItem> | null;
  loading: boolean;
  source: MistakeSourceFilter;
  search: string;
  sort: MistakeSort;
  kpChipLabel: string | null;
  isFiltered: boolean;
  page: number;
  size: number;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
  onSearchChange: (val: string) => void;
  onSearchFlush: () => void;
  onSortChange: (next: MistakeSort) => void;
  onClearKpChip: () => void;
  onResetFilters: () => void;
  onPageChange: (next: number) => void;
  onSizeChange: (next: number) => void;
  onSelectDetail: (q: MistakeQuestionItem) => void;
}) {
  const items = questionsPage?.items ?? [];
  const total = questionsPage?.total ?? 0;
  const isOutOfBounds = Boolean(questionsPage && total > 0 && items.length === 0 && page > 1);

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="search">
              <Search size={16} aria-hidden="true" />
              <Input
                aria-label="搜索错题或知识点"
                placeholder="搜索题号、题名、题干或知识点"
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
              aria-label="排序方式"
              value={sort}
              onValueChange={(v) => onSortChange(v as MistakeSort)}
            >
              <option value="unresolved">仍未掌握人数最多</option>
              <option value="first_pass">首次通过率最低</option>
              <option value="correction" disabled={source === "assessment"}>
                {source === "assessment" ? "错后订正率最低（测验为一次交卷）" : "错后订正率最低"}
              </option>
              <option value="wrong_submissions">原始错答次数最多</option>
            </SelectField>

            {kpChipLabel && (
              <Badge variant="secondary" className="gap-1.5 pr-1">
                <span>知识点：{kpChipLabel}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 rounded-full"
                  aria-label="清除知识点筛选"
                  onClick={onClearKpChip}
                >
                  <X />
                </Button>
              </Badge>
            )}
          </div>

          <Badge variant="outline" className="font-mono font-normal tabular-nums">
            共 {total} 题
          </Badge>
        </div>

        {!questionsPage && loading ? (
          <TableSkeleton rows={5} framed={false} />
        ) : isOutOfBounds ? (
          <TableSkeleton rows={3} framed={false} />
        ) : items.length === 0 ? (
          <ListEmpty
            title="暂无错题记录"
            description="学生在随堂练习、普通练习或单元测验中产生错答后，将在此列出明细。"
            filtered={isFiltered}
            reset={onResetFilters}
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
                    <TableHead className="w-64 max-w-64">题目</TableHead>
                    <TableHead>题型</TableHead>
                    <TableHead>来源</TableHead>
                    <TableHead className="w-44 max-w-44">知识点</TableHead>
                    <TableHead className="text-right">作答人数</TableHead>
                    <TableHead className="text-right">首次通过率</TableHead>
                    <TableHead className="text-right">最终掌握率</TableHead>
                    <TableHead className="text-right">仍未掌握</TableHead>
                    <TableHead className="text-right">原始错答</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((q) => {
                    const unresolved = q.unresolved_learners ?? q.wrong_learners;
                    return (
                      <TableRow key={q.question_id}>
                        <TableCell className="w-64 max-w-64 whitespace-normal">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  title={q.title}
                                  onClick={() => onSelectDetail(q)}
                                  className="line-clamp-2 break-words text-left font-medium text-foreground underline-offset-4 hover:underline"
                                />
                              }
                            >
                              {q.title}
                            </TooltipTrigger>
                            <TooltipContent className="max-w-sm">
                              <p className="font-medium leading-snug break-words">{q.title}</p>
                              {q.chapter_title && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground break-words">
                                  {q.chapter_title}
                                </p>
                              )}
                            </TooltipContent>
                          </Tooltip>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            {q.retired && (
                              <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] font-normal text-muted-foreground">
                                已删除
                              </Badge>
                            )}
                            {q.chapter_title && (
                              <span
                                className="truncate text-xs text-muted-foreground"
                                title={q.chapter_title}
                              >
                                {q.chapter_title}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{questionLabel(q.kind)}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {q.sources.map((src) => (
                              <Badge
                                key={src}
                                variant="outline"
                                className={`h-5 px-1.5 text-[11px] ${sourceBadgeClass(src)}`}
                              >
                                {mistakeSourceLabels[src]}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="w-44 max-w-44 whitespace-normal">
                          {q.knowledge_points.length === 0 ? (
                            <span className="text-xs text-muted-foreground">未关联</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {q.knowledge_points.map((kp) => (
                                <Badge key={kp.id} variant="secondary" className="text-[11px] font-normal">
                                  {kp.title}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {q.learners} 人
                        </TableCell>
                        <TableCell className="text-right">
                          <RateBadge
                            rate={q.rates?.first_pass_rate}
                            lowSample={q.low_sample}
                          />
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {formatRate(q.rates?.final_mastery_rate)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          <span className={unresolved > 0 ? "font-semibold text-destructive" : "text-muted-foreground"}>
                            {unresolved} 人
                          </span>
                        </TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                          <div>{q.wrong_attempts} 次</div>
                          {q.appended_count > 0 && (
                            <div className="text-[11px]">补题 {q.appended_count}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => onSelectDetail(q)}
                          >
                            <Eye data-icon="inline-start" />
                            查看详情
                          </Button>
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
  );
}
