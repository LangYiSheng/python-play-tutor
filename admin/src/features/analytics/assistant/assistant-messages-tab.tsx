import { useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Search,
  X,
} from "lucide-react";
import { ListEmpty, Pager } from "@/components/common";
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
import { formatTimestamp } from "@/lib/time";
import type { PaginatedAnalytics } from "../types";
import type { AssistantMessageItem, AssistantTab, QuestionSourceFilter } from "./types";

const LONG_MESSAGE_THRESHOLD = 120;

const TAB_LABELS: Record<AssistantTab, string> = {
  overview: "概览",
  pages: "课件页码",
  questions: "练习题目",
  students: "学生",
  messages: "提问原文",
};

function safeTime(val?: string | null): string {
  if (!val) return "—";
  try {
    return formatTimestamp(val);
  } catch {
    return val;
  }
}

export function AssistantMessagesTab({
  messagesPage,
  loading,
  search,
  page,
  size,
  fromTab,
  studentChip,
  pageChip,
  questionChip,
  questionSource,
  dateChip,
  compositionProps,
  onSearchChange,
  onSearchFlush,
  onPageChange,
  onSizeChange,
  onBackToSource,
  onClearStudent,
  onClearPage,
  onClearQuestion,
  onClearDate,
  onClearAll,
  onClickStudentName,
  onOpenCoursewarePage,
}: {
  messagesPage: PaginatedAnalytics<AssistantMessageItem> | undefined;
  loading: boolean;
  search: string;
  page: number;
  size: number;
  fromTab: AssistantTab | null;
  studentChip: string | null;
  pageChip: string | null;
  questionChip: string | null;
  questionSource: QuestionSourceFilter | null;
  dateChip: string | null;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
  onSearchChange: (val: string) => void;
  onSearchFlush: () => void;
  onPageChange: (next: number) => void;
  onSizeChange: (next: number) => void;
  onBackToSource: () => void;
  onClearStudent: () => void;
  onClearPage: () => void;
  onClearQuestion: () => void;
  onClearDate: () => void;
  onClearAll: () => void;
  onClickStudentName: (userId: number, label: string) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const items = messagesPage?.items ?? [];
  const total = messagesPage?.total ?? 0;
  const hasDrilldown = Boolean(studentChip || pageChip || questionChip || dateChip);
  const isFiltered = Boolean(hasDrilldown || search.trim());

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="search">
            <Search size={16} aria-hidden="true" />
            <Input
              aria-label="搜索提问原文、学生、课件或题目"
              placeholder="搜索提问原文、学生姓名、学号、课件或题目"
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

          <Badge variant="outline" className="font-mono font-normal tabular-nums">
            共 {total} 条
          </Badge>
        </div>

        {(hasDrilldown || fromTab) && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
            {fromTab && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="-ml-1 text-foreground"
                onClick={onBackToSource}
              >
                <ArrowLeft data-icon="inline-start" />
                返回{TAB_LABELS[fromTab]}
              </Button>
            )}
            {studentChip && (
              <Badge variant="secondary" className="gap-1.5 pr-1">
                <span>学生：{studentChip}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 rounded-full"
                  aria-label="清除学生筛选"
                  onClick={onClearStudent}
                >
                  <X />
                </Button>
              </Badge>
            )}
            {pageChip && (
              <Badge variant="secondary" className="gap-1.5 pr-1">
                <span>课件页：{pageChip}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 rounded-full"
                  aria-label="清除课件页筛选"
                  onClick={onClearPage}
                >
                  <X />
                </Button>
              </Badge>
            )}
            {questionChip && (
              <Badge variant="secondary" className="gap-1.5 pr-1">
                <span>
                  题目：{questionChip}
                  {questionSource === "inline"
                    ? "（随堂练习）"
                    : questionSource === "practice"
                      ? "（普通练习）"
                      : ""}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 rounded-full"
                  aria-label="清除题目筛选"
                  onClick={onClearQuestion}
                >
                  <X />
                </Button>
              </Badge>
            )}
            {dateChip && (
              <Badge variant="secondary" className="gap-1.5 pr-1">
                <span>日期：{dateChip}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 rounded-full"
                  aria-label="清除日期筛选"
                  onClick={onClearDate}
                >
                  <X />
                </Button>
              </Badge>
            )}
          </div>
        )}

        {!messagesPage && loading ? (
          <TableSkeleton rows={5} framed={false} />
        ) : items.length === 0 ? (
          <ListEmpty
            title="暂无提问原文"
            description="当前筛选条件下没有匹配的学生主动提问记录。"
            filtered={isFiltered}
            reset={onClearAll}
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
                    <TableHead className="w-36">时间</TableHead>
                    <TableHead className="w-40">学生</TableHead>
                    <TableHead className="w-60">场景与位置</TableHead>
                    <TableHead>提问原文</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((msg) => {
                    const isLong = msg.content.length > LONG_MESSAGE_THRESHOLD;
                    const isOpen = Boolean(expanded[msg.id]);
                    const display =
                      isLong && !isOpen
                        ? `${msg.content.slice(0, LONG_MESSAGE_THRESHOLD)}…`
                        : msg.content;
                    const studentLabel = msg.student_id
                      ? `${msg.student_name}（${msg.student_id}）`
                      : msg.student_name;

                    return (
                      <TableRow key={msg.id}>
                        <TableCell className="align-top font-mono text-xs text-muted-foreground tabular-nums">
                          {safeTime(msg.created_at)}
                        </TableCell>
                        <TableCell className="align-top text-xs">
                          <button
                            type="button"
                            onClick={() => onClickStudentName(msg.user_id, studentLabel)}
                            className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            {msg.student_name}
                          </button>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {msg.student_id ? `${msg.student_id} · ` : ""}
                            {msg.classroom_name}
                          </div>
                        </TableCell>
                        <TableCell className="align-top text-xs">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant={msg.scene === "practice" ? "secondary" : "outline"}>
                              {msg.is_inline_exercise
                                ? "随堂练习"
                                : msg.scene === "practice"
                                  ? "练习辅导"
                                  : "课件阅读"}
                            </Badge>
                            {msg.material_id !== null && msg.page_no !== null && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-5 px-1.5 text-[11px]"
                                onClick={() =>
                                  onOpenCoursewarePage?.(msg.material_id!, msg.page_no)
                                }
                              >
                                <BookOpen className="size-3" />
                                第 {msg.page_no} 页
                              </Button>
                            )}
                          </div>
                          {(msg.material_title || msg.activity_title || msg.question_title) && (
                            <p className="mt-1 line-clamp-2 break-words text-[11px] text-muted-foreground">
                              {[msg.material_title, msg.activity_title, msg.question_title]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="align-top whitespace-normal">
                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                            {display}
                          </p>
                          {isLong && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="mt-1 -ml-1.5 h-6 text-xs text-muted-foreground"
                              onClick={() =>
                                setExpanded((prev) => ({ ...prev, [msg.id]: !isOpen }))
                              }
                            >
                              {isOpen ? (
                                <>
                                  <ChevronUp data-icon="inline-start" />
                                  收起
                                </>
                              ) : (
                                <>
                                  <ChevronDown data-icon="inline-start" />
                                  展开全文
                                </>
                              )}
                            </Button>
                          )}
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
