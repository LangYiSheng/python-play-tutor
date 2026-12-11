import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Eye,
  Search,
  User,
  X,
} from "lucide-react";
import { ListEmpty, Pager } from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import { resolveSheetTopFocus } from "../shared/sheet-focus";
import type { PaginatedAnalytics } from "../types";
import { ReplyMarkdown } from "./reply-markdown";
import type { AssistantMessageItem, AssistantTab, QuestionSourceFilter } from "./types";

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

const REPLY_STATUS_LABELS: Record<string, string> = {
  failed: "回复失败",
  cancelled: "已取消",
  interrupted: "已中断",
  running: "生成中",
};

function sceneLabel(msg: Pick<AssistantMessageItem, "is_inline_exercise" | "scene">): string {
  if (msg.is_inline_exercise) return "随堂练习";
  return msg.scene === "practice" ? "练习辅导" : "课件阅读";
}

export function AssistantMessagesTab({
  messagesPage,
  loading,
  resetKey,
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
  resetKey?: string;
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
  const [selectedMessage, setSelectedMessage] = useState<AssistantMessageItem | null>(null);
  const sheetHeaderRef = useRef<HTMLDivElement>(null);
  const sheetBodyRef = useRef<HTMLDivElement>(null);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setSelectedMessage(null);
  }
  useEffect(() => {
    if (selectedMessage && sheetBodyRef.current) {
      sheetBodyRef.current.scrollTop = 0;
    }
  }, [selectedMessage]);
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
              <Table className="min-w-[830px] table-fixed">
                <colgroup>
                  <col className="w-[124px]" />
                  <col className="w-[144px]" />
                  <col className="w-[220px]" />
                  <col className="min-w-[260px]" />
                  <col className="w-[78px]" />
                </colgroup>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[124px] px-3 first:pl-4">时间</TableHead>
                    <TableHead className="w-[144px] px-3">学生</TableHead>
                    <TableHead className="w-[220px] max-w-[240px] px-3">场景与位置</TableHead>
                    <TableHead className="min-w-[260px] px-3">提问原文</TableHead>
                    <TableHead className="w-[78px] px-2 text-right last:pr-3">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((msg) => {
                    const studentLabel = msg.student_id
                      ? `${msg.student_name}（${msg.student_id}）`
                      : msg.student_name;
                    const studentMeta = [msg.student_id, msg.classroom_name]
                      .filter(Boolean)
                      .join(" · ");
                    const locationSummary = [
                      msg.material_title,
                      msg.activity_title,
                      msg.question_title,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const previewContent = msg.content.trim() || msg.content;

                    return (
                      <TableRow
                        key={msg.id}
                        className="cursor-pointer"
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest("button, a")) return;
                          if (window.getSelection()?.toString()) return;
                          setSelectedMessage(msg);
                        }}
                      >
                        <TableCell className="w-[124px] px-3 align-top font-mono text-xs leading-snug whitespace-normal text-muted-foreground tabular-nums first:pl-4">
                          {safeTime(msg.created_at)}
                        </TableCell>
                        <TableCell className="w-[144px] px-3 align-top text-xs whitespace-normal">
                          <button
                            type="button"
                            title={studentLabel}
                            onClick={(e) => {
                              e.stopPropagation();
                              onClickStudentName(msg.user_id, studentLabel);
                            }}
                            className="block max-w-full truncate text-left font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            {msg.student_name}
                          </button>
                          {studentMeta && (
                            <div
                              title={studentMeta}
                              className="mt-0.5 line-clamp-2 break-words text-[11px] leading-snug text-muted-foreground"
                            >
                              {studentMeta}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="w-[220px] max-w-[240px] px-3 align-top text-xs whitespace-normal">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge
                              variant={msg.scene === "practice" ? "secondary" : "outline"}
                              className="shrink-0"
                            >
                              {sceneLabel(msg)}
                            </Badge>
                            {msg.material_id !== null && msg.page_no !== null && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-5 shrink-0 px-1.5 text-[11px]"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenCoursewarePage?.(msg.material_id!, msg.page_no);
                                }}
                              >
                                <BookOpen className="size-3" aria-hidden="true" />
                                第 {msg.page_no} 页
                              </Button>
                            )}
                          </div>
                          {locationSummary && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <p
                                    tabIndex={0}
                                    title={locationSummary}
                                    className="mt-1 line-clamp-2 rounded-xs break-words text-[11px] leading-snug text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  />
                                }
                              >
                                {locationSummary}
                              </TooltipTrigger>
                              <TooltipContent className="max-w-sm">
                                <p className="leading-snug break-words">{locationSummary}</p>
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell className="min-w-[260px] px-3 align-top whitespace-normal">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMessage(msg);
                            }}
                            className="block w-full rounded-sm text-left text-sm leading-relaxed text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="line-clamp-3 break-words whitespace-pre-wrap">
                              {previewContent}
                            </span>
                          </button>
                        </TableCell>
                        <TableCell className="w-[78px] px-2 align-top text-right last:pr-3">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            aria-label="查看回复"
                            title="查看回复"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMessage(msg);
                            }}
                          >
                            <Eye data-icon="inline-start" aria-hidden="true" />
                            查看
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

      <Sheet
        open={Boolean(selectedMessage)}
        onOpenChange={(open) => {
          if (!open) setSelectedMessage(null);
        }}
      >
        <SheetContent
          className="flex h-full w-full flex-col overflow-hidden p-0 sm:max-w-xl"
          initialFocus={() => resolveSheetTopFocus(sheetHeaderRef)}
        >
          {selectedMessage && (() => {
            const hasReply = Boolean(selectedMessage.reply?.trim());
            const statusKey = selectedMessage.reply_status ?? "";
            const abnormalStatusLabel =
              statusKey && statusKey !== "complete" && (statusKey !== "running" || !hasReply)
                ? (REPLY_STATUS_LABELS[statusKey] ?? statusKey)
                : null;
            const selectedStudentLabel = selectedMessage.student_id
              ? `${selectedMessage.student_name}（${selectedMessage.student_id}）`
              : selectedMessage.student_name;
            const locationParts = [
              selectedMessage.material_title,
              selectedMessage.page_no !== null ? `第 ${selectedMessage.page_no} 页` : null,
              selectedMessage.activity_title,
              selectedMessage.question_title,
            ].filter(Boolean);

            return (
              <>
                <SheetHeader ref={sheetHeaderRef} className="shrink-0 border-b px-6 py-4 pr-12">
                  <SheetTitle>师生问答详情</SheetTitle>
                  <SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
                    <span className="font-medium text-foreground">
                      {selectedMessage.student_name}
                    </span>
                    {selectedMessage.student_id && (
                      <span className="font-mono tabular-nums">{selectedMessage.student_id}</span>
                    )}
                    <span>· {selectedMessage.classroom_name}</span>
                    <span className="font-mono tabular-nums">
                      · {safeTime(selectedMessage.created_at)}
                    </span>
                  </SheetDescription>
                </SheetHeader>

                <div
                  ref={sheetBodyRef}
                  className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                    <Badge variant={selectedMessage.scene === "practice" ? "secondary" : "outline"}>
                      {sceneLabel(selectedMessage)}
                    </Badge>
                    {locationParts.length > 0 ? (
                      <span className="break-words text-muted-foreground">
                        {locationParts.join(" · ")}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">未关联具体课件页或题目</span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <User className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        学生原话
                      </span>
                      <span className="font-mono tabular-nums">
                        {safeTime(selectedMessage.created_at)}
                      </span>
                    </div>
                    <div className="whitespace-pre-wrap break-words rounded-lg border bg-muted/25 p-3.5 leading-relaxed text-foreground">
                      {selectedMessage.content}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <Bot className="size-3.5 text-(--chart-1)" aria-hidden="true" />
                        AI 助教回复
                      </span>
                      {abnormalStatusLabel && (
                        <Badge
                          variant={statusKey === "failed" ? "destructive" : "secondary"}
                          className="h-5 px-1.5 text-[11px] font-normal"
                        >
                          {abnormalStatusLabel}
                        </Badge>
                      )}
                    </div>
                    {hasReply ? (
                      <div className="min-w-0 rounded-lg border border-primary/15 bg-primary/[0.03] p-3.5 text-sm leading-relaxed text-foreground">
                        <ReplyMarkdown content={selectedMessage.reply!} />
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed bg-muted/15 px-3.5 py-5 text-center text-xs text-muted-foreground">
                        {statusKey === "running"
                          ? "AI 助教正在生成回复，请稍后刷新查看。"
                          : abnormalStatusLabel
                            ? `本次助教回复未正常完成（${abnormalStatusLabel}），暂无可展示的回复内容。`
                            : "该条提问暂无对应的 AI 助教回复记录。"}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-muted/20 px-6 py-3">
                  {selectedMessage.material_id !== null &&
                    selectedMessage.page_no !== null &&
                    onOpenCoursewarePage && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const mid = selectedMessage.material_id!;
                          const pno = selectedMessage.page_no;
                          setSelectedMessage(null);
                          onOpenCoursewarePage(mid, pno);
                        }}
                      >
                        <BookOpen data-icon="inline-start" />
                        打开对应课件页（第 {selectedMessage.page_no} 页）
                      </Button>
                    )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const uid = selectedMessage.user_id;
                      setSelectedMessage(null);
                      onClickStudentName(uid, selectedStudentLabel);
                    }}
                  >
                    <User data-icon="inline-start" />
                    只看该生全部提问
                  </Button>
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
