import { MessageSquareText, Search } from "lucide-react";
import { ListEmpty, Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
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
import { Input } from "@/components/ui/input";
import { SegmentedProgress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimestamp } from "@/lib/time";
import type { PaginatedAnalytics } from "../types";
import type { AssistantStudentItem, StudentBucket, StudentSort } from "./types";

function safeTime(val?: string | null): string {
  if (!val) return "—";
  try {
    return formatTimestamp(val);
  } catch {
    return val;
  }
}

export function AssistantStudentsTab({
  studentItems,
  buckets,
  rosterStudents,
  askingStudents,
  showClassroomCol,
  loading,
  sort,
  search,
  page,
  size,
  compositionProps,
  onSortChange,
  onSearchChange,
  onSearchFlush,
  onPageChange,
  onSizeChange,
  onDrillMessages,
}: {
  studentItems: PaginatedAnalytics<AssistantStudentItem> | undefined;
  buckets: StudentBucket[];
  rosterStudents: number;
  askingStudents?: number;
  showClassroomCol: boolean;
  loading: boolean;
  sort: StudentSort;
  search: string;
  page: number;
  size: number;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
  onSortChange: (next: StudentSort) => void;
  onSearchChange: (val: string) => void;
  onSearchFlush: () => void;
  onPageChange: (next: number) => void;
  onSizeChange: (next: number) => void;
  onDrillMessages: (st: AssistantStudentItem) => void;
}) {
  const items = studentItems?.items ?? [];
  const total = studentItems?.total ?? 0;
  const unasked =
    typeof askingStudents === "number" ? Math.max(0, rosterStudents - askingStudents) : null;
  const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="text-base">提问次数分布</CardTitle>
          <CardDescription>
            快速识别「普遍使用」与「少数学生高频依赖」。
          </CardDescription>
          <CardAction>
            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              {unasked !== null ? `未提问 ${unasked} 人` : "未提问人数暂不可用"}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="pt-3">
          {buckets.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">暂无学生分布数据。</p>
          ) : (
            <div
              role="list"
              aria-label="学生提问次数分布"
              className="grid h-40 grid-cols-5 items-end gap-3 pt-4"
            >
              {buckets.map((bin) => {
                const heightPct =
                  bin.count > 0 ? Math.max(8, (bin.count / maxBucket) * 100) : 0;
                return (
                  <Tooltip key={bin.key}>
                    <TooltipTrigger
                      render={
                        <div
                          role="listitem"
                          tabIndex={0}
                          aria-label={`${bin.label}：${bin.count} 人`}
                          className="flex h-full flex-col items-center justify-end gap-1.5 rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      }
                    >
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                        {bin.count}
                      </span>
                      <div className="flex h-24 w-full max-w-12 items-end overflow-hidden rounded-t-md bg-muted/60">
                        <div
                          className="w-full rounded-t-md bg-(--chart-1) transition-all duration-300 motion-reduce:transition-none"
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span className="text-center text-[11px] text-muted-foreground">
                        {bin.label}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {bin.label}：{bin.count} 人
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="search">
                <Search size={16} aria-hidden="true" />
                <Input
                  aria-label="搜索学生姓名或学号"
                  placeholder="搜索学生姓名、学号或班级"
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
                aria-label="学生排序方式"
                value={sort}
                onValueChange={(v) => onSortChange(v as StudentSort)}
              >
                <option value="questions">提问最多</option>
                <option value="recent">最近提问</option>
                <option value="sessions">会话最多</option>
              </SelectField>
            </div>

            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              共 {total} 人
            </Badge>
          </div>

          {!studentItems && loading ? (
            <TableSkeleton rows={5} framed={false} />
          ) : items.length === 0 ? (
            <ListEmpty
              title="暂无学生提问记录"
              description="当前筛选下没有产生过助教提问的学生。"
              filtered={Boolean(search.trim())}
              reset={() => {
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
                      <TableHead>学生</TableHead>
                      {showClassroomCol && <TableHead>班级</TableHead>}
                      <TableHead className="text-right">提问数</TableHead>
                      <TableHead className="text-right">会话</TableHead>
                      <TableHead className="w-44">场景构成</TableHead>
                      <TableHead>最近提问</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((st) => {
                      const pureRead = Math.max(0, st.learning_count - (st.inline_count ?? 0));
                      return (
                        <TableRow key={st.user_id}>
                          <TableCell>
                            <div className="font-medium text-foreground">{st.name}</div>
                            {st.student_id && (
                              <div className="font-mono text-xs text-muted-foreground">
                                {st.student_id}
                              </div>
                            )}
                          </TableCell>
                          {showClassroomCol && (
                            <TableCell className="text-xs text-muted-foreground">
                              {st.classroom_name}
                            </TableCell>
                          )}
                          <TableCell className="text-right font-mono font-semibold tabular-nums">
                            {st.question_count}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {st.session_count}
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              <SegmentedProgress
                                total={Math.max(1, st.question_count)}
                                aria-label={`${st.name}提问场景构成`}
                                segments={[
                                  {
                                    key: "reading",
                                    label: "阅读",
                                    value: pureRead,
                                    colorClassName: "bg-(--chart-1)",
                                  },
                                  {
                                    key: "inline",
                                    label: "随堂",
                                    value: st.inline_count ?? 0,
                                    colorClassName: "bg-(--chart-2)",
                                  },
                                  {
                                    key: "practice",
                                    label: "练习",
                                    value: st.practice_count,
                                    colorClassName: "bg-(--chart-3)",
                                  },
                                ]}
                              />
                              <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums">
                                <span>阅 {pureRead}</span>
                                <span>堂 {st.inline_count ?? 0}</span>
                                <span>练 {st.practice_count}</span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            {safeTime(st.last_asked_at)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => onDrillMessages(st)}
                            >
                              <MessageSquareText data-icon="inline-start" />
                              查看原文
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
    </div>
  );
}
