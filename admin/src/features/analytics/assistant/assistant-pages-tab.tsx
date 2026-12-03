import { useState } from "react";
import { BookOpen, MessageSquareText, Search, X } from "lucide-react";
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
import { PageStrip } from "../charts/page-strip";
import { RankedBars } from "../charts/ranked-bars";
import type { PaginatedAnalytics } from "../types";
import type {
  AssistantPageHotspotItem,
  MaterialAskSummary,
  PageHistogramPoint,
  PageSort,
} from "./types";

function safeTime(val?: string | null): string {
  if (!val) return "—";
  try {
    return formatTimestamp(val);
  } catch {
    return val;
  }
}

export function AssistantPagesTab({
  materials,
  histogram,
  pageItems,
  loading,
  materialId,
  selectedPageNo,
  sort,
  search,
  page,
  size,
  compositionProps,
  onMaterialChange,
  onSelectPageNo,
  onSortChange,
  onSearchChange,
  onSearchFlush,
  onPageChange,
  onSizeChange,
  onDrillMessages,
  onOpenCoursewarePage,
}: {
  materials: MaterialAskSummary[];
  histogram: PageHistogramPoint[] | null | undefined;
  pageItems: PaginatedAnalytics<AssistantPageHotspotItem> | undefined;
  loading: boolean;
  materialId: number | null;
  selectedPageNo: number | null;
  sort: PageSort;
  search: string;
  page: number;
  size: number;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
  onMaterialChange: (next: number | null) => void;
  onSelectPageNo: (next: number | null) => void;
  onSortChange: (next: PageSort) => void;
  onSearchChange: (val: string) => void;
  onSearchFlush: () => void;
  onPageChange: (next: number) => void;
  onSizeChange: (next: number) => void;
  onDrillMessages: (spot: AssistantPageHotspotItem) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const [highlightedPage, setHighlightedPage] = useState<number | null>(null);
  const selectedMat =
    materialId !== null ? materials.find((m) => m.material_id === materialId) ?? null : null;
  const items = pageItems?.items ?? [];
  const total = pageItems?.total ?? 0;
  const activeBarPage = selectedPageNo ?? highlightedPage;

  function handleSelectBar(pno: number) {
    if (selectedPageNo === pno) {
      setHighlightedPage(null);
      onSelectPageNo(null);
      return;
    }
    setHighlightedPage(pno);
    const inCurrentItems = items.some((it) => it.page_no === pno);
    if (inCurrentItems && selectedPageNo === null) {
      const row = document.querySelector(`[data-page-row="${pno}"]`);
      if (row && "scrollIntoView" in row) {
        const reduced =
          typeof window !== "undefined" &&
          window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        row.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
      }
      return;
    }
    onSelectPageNo(pno);
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="text-base">
            {selectedMat
              ? `页码热度条带 · ${selectedMat.material_title}`
              : "课件提问汇总 Top 10"}
          </CardTitle>
          <CardDescription>
            {selectedMat
              ? `共 ${selectedMat.total_pages ?? selectedMat.page_count} 页，${selectedMat.page_count} 页有提问记录；点击热柱高亮下方对应页码行。`
              : "点击任意课件即可切入该课件的逐页热度条带。"}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-3">
          {selectedMat ? (
            <PageStrip
              totalPages={selectedMat.total_pages ?? selectedMat.page_count}
              points={histogram ?? []}
              selectedPage={activeBarPage}
              onSelectPage={handleSelectBar}
            />
          ) : (
            <RankedBars
              ariaLabel="课件提问排行"
              emptyText="暂无课件提问热点。"
              items={materials.slice(0, 10).map((mat) => ({
                key: String(mat.material_id),
                label: mat.material_title,
                sublabel: mat.chapter_title ?? undefined,
                value: mat.question_count,
                valueLabel: `${mat.question_count} 条`,
                meta: `${mat.student_count} 人 · ${mat.page_count} 页`,
                color: "var(--chart-1)",
                onClick: () => {
                  setHighlightedPage(null);
                  onMaterialChange(mat.material_id);
                },
              }))}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                aria-label="筛选课件"
                className="max-w-64 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                value={materialId !== null ? String(materialId) : "all"}
                onValueChange={(v) => {
                  setHighlightedPage(null);
                  onMaterialChange(v === "all" ? null : Number(v));
                }}
              >
                <option value="all">全部课件</option>
                {materials.map((mat) => (
                  <option key={mat.material_id} value={String(mat.material_id)}>
                    {mat.material_title}（{mat.question_count} 条）
                  </option>
                ))}
              </SelectField>

              <div className="search">
                <Search size={16} aria-hidden="true" />
                <Input
                  aria-label="搜索课件名或页码"
                  placeholder="搜索课件名或章节"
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
                aria-label="页码排序方式"
                value={sort}
                onValueChange={(v) => onSortChange(v as PageSort)}
              >
                <option value="questions">提问最多</option>
                <option value="students">提问学生最多</option>
                <option value="page">按页码顺序</option>
                <option value="recent">最近提问</option>
              </SelectField>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedPageNo !== null && (
                <Badge variant="secondary" className="gap-1 pr-1 font-normal">
                  <span>已定位：第 {selectedPageNo} 页</span>
                  <button
                    type="button"
                    aria-label="清除页码定位"
                    className="rounded p-0.5 hover:bg-muted"
                    onClick={() => {
                      setHighlightedPage(null);
                      onSelectPageNo(null);
                    }}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              )}
              <Badge variant="outline" className="font-mono font-normal tabular-nums">
                共 {total} 页
              </Badge>
            </div>
          </div>

          {!pageItems && loading ? (
            <TableSkeleton rows={5} framed={false} />
          ) : items.length === 0 ? (
            <ListEmpty
              title="暂无课件页码提问记录"
              description="学生在课件阅读中主动提问后，将按页码自动汇总。"
              filtered={Boolean(materialId !== null || selectedPageNo !== null || search.trim())}
              reset={() => {
                setHighlightedPage(null);
                onSelectPageNo(null);
                onMaterialChange(null);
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
                      <TableHead>课件</TableHead>
                      <TableHead>页码</TableHead>
                      <TableHead>章节</TableHead>
                      <TableHead className="text-right">提问数</TableHead>
                      <TableHead className="text-right">提问学生</TableHead>
                      <TableHead className="text-right">会话</TableHead>
                      <TableHead>最近提问</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((spot) => {
                      const highlighted =
                        materialId === spot.material_id && activeBarPage === spot.page_no;
                      return (
                        <TableRow
                          key={`${spot.material_id}:${spot.page_no}`}
                          data-page-row={spot.page_no}
                          data-highlighted={highlighted || undefined}
                          className={highlighted ? "bg-primary/10" : undefined}
                        >
                          <TableCell className="max-w-56 truncate font-medium">
                            {spot.material_title || `课件 #${spot.material_id}`}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="font-mono tabular-nums">
                              第 {spot.page_no} 页
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-44 truncate text-xs text-muted-foreground">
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
                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => onDrillMessages(spot)}
                              >
                                <MessageSquareText data-icon="inline-start" />
                                查看原文
                              </Button>
                              {onOpenCoursewarePage && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() =>
                                    onOpenCoursewarePage(spot.material_id, spot.page_no)
                                  }
                                >
                                  <BookOpen data-icon="inline-start" />
                                  打开 PPT 页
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
