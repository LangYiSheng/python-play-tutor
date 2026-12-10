import { useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronUp,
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
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedMessage, setSelectedMessage] = useState<AssistantMessageItem | null>(null);
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setSelectedMessage(null);
  }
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
                    <TableHead className="w-28 text-right">操作</TableHead>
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
                              {sceneLabel(msg)}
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
                          <button
                            type="button"
                            onClick={() => setSelectedMessage(msg)}
                            className="block w-full rounded-sm text-left whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {display}
                          </button>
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
                        <TableCell className="align-top text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => setSelectedMessage(msg)}
                          >
                            <Eye data-icon="inline-start" />
                            查看回复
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
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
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
                <SheetHeader>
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

                <div className="space-y-4 px-4 pb-6 text-sm">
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
                      <div className="whitespace-pre-wrap break-words rounded-lg border border-primary/15 bg-primary/[0.03] p-3.5 leading-relaxed text-foreground">
                        {selectedMessage.reply}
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

                  <div className="flex flex-wrap items-center gap-2 pt-2">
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
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
