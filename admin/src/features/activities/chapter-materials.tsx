import { useState, type FormEvent } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import {
  BookOpen,
  ChevronDown,
  Clock,
  Files,
  FileText,
  GripVertical,
  Layers,
  ListChecks,
  MoreHorizontal,
  Presentation,
  SlidersHorizontal,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { api, errorMessage, scoped } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { materialKindLabel } from "@/lib/material-kind";
import type { ChapterMaterialTask, MaterialTaskRole, ReadingTaskRule } from "@/lib/types";
import { isStarCoursewareKind } from "./chapter-progression-card";

const readingModes = [
  { value: "all", title: "读完整份", description: "逐页阅读，所有页面都计入要求。", icon: BookOpen },
  { value: "range", title: "指定连续页", description: "读完从起始页到结束页的每一页。", icon: Files },
  { value: "count", title: "任意不同页", description: "学生自选页面，重复阅读同一页只算一页。", icon: Layers },
  { value: "time", title: "仅要求阅读时长", description: "累计前台阅读时间，页数不限。", icon: Clock },
] as const;

function hasInlineQuiz(item: ChapterMaterialTask): boolean {
  if (typeof item.has_inline_exercises === "boolean") return item.has_inline_exercises;
  const count = item.inline_question_count ?? item.inline_exercise_count;
  return typeof count === "number" && count > 0;
}

function starRuleSummary(item: ChapterMaterialTask): string {
  const count = item.inline_question_count ?? item.inline_exercise_count;
  if (hasInlineQuiz(item)) {
    const countLabel = typeof count === "number" && count > 0 ? `（${count} 题）` : "";
    return `含随堂小测${countLabel}：★ 达成全部阅读要求 · ★★ 读完且答完小测 · ★★★ 读完且小测全对（可订正）`;
  }
  return "无随堂小测：★ 阅读≥1/3 · ★★ 阅读≥2/3 · ★★★ 达成全部阅读要求";
}

function readingRequirement(rule: ReadingTaskRule): string {
  const conditions: string[] = [];
  if (rule.scope === "range") {
    conditions.push(`阅读第 ${rule.start_page}–${rule.end_page} 页`);
  } else if (rule.scope === "count") {
    conditions.push(`阅读任意 ${rule.count} 个不同页`);
  } else if (rule.scope === "all" || !rule.minimum_seconds) {
    conditions.push("读完整份");
  }
  if (rule.minimum_seconds) conditions.push(`有效阅读 ${rule.minimum_seconds} 秒`);
  return conditions.join("，") || "读完整份";
}

export function MaterialOptions({
  item,
  onSave,
  onClose,
}: {
  item: ChapterMaterialTask;
  onSave: (item: ChapterMaterialTask) => Promise<void>;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<"all" | "range" | "count" | "time">(
    item.rule.scope ?? (item.rule.minimum_seconds ? "time" : "all"),
  );
  const [start, setStart] = useState(item.rule.start_page ?? 1);
  const [end, setEnd] = useState(item.rule.end_page ?? 1);
  const [count, setCount] = useState(item.rule.count ?? 1);
  const [seconds, setSeconds] = useState(item.rule.minimum_seconds ?? 0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useDraft(dirty);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rule: ReadingTaskRule = {};
    if (scope !== "time") rule.scope = scope;
    if (scope === "range") Object.assign(rule, { start_page: start, end_page: end });
    if (scope === "count") rule.count = count;
    if (seconds) rule.minimum_seconds = seconds;
    setBusy(true);
    try {
      await onSave({ ...item, rule });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{item.title} · 阅读要求设置</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={submit}
          onChange={() => setDirty(true)}
          className="space-y-4"
          inert={busy}
        >
          <ErrorNotice message={error} />
          <fieldset>
            <legend className="mb-2 font-semibold">阅读要求</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {readingModes.map(({ value, title, description, icon: Icon }) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-accent/50 focus-within:ring-2"
                >
                  <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1">
                    <strong className="block font-medium">{title}</strong>
                    <span className="hint">{description}</span>
                  </span>
                  <input
                    type="radio"
                    name="reading-scope"
                    aria-label={title}
                    checked={scope === value}
                    onChange={() => setScope(value)}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          {scope === "range" && (
            <div className="grid grid-cols-2 gap-3">
              <label>
                起始页
                <Input
                  type="number"
                  min={1}
                  required
                  value={start}
                  onChange={(e) => setStart(Number(e.target.value))}
                />
              </label>
              <label>
                结束页
                <Input
                  type="number"
                  min={start}
                  required
                  value={end}
                  onChange={(e) => setEnd(Number(e.target.value))}
                />
              </label>
            </div>
          )}
          {scope === "count" && (
            <label className="field">
              至少阅读页数
              <Input
                type="number"
                min={1}
                required
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              />
            </label>
          )}
          <label className="field">
            有效阅读秒数
            <Input
              type="number"
              min={scope === "time" ? 1 : 0}
              max={86400}
              required
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
            />
          </label>
          <p className="hint">
            {scope === "time"
              ? "至少设置 1 秒。切换到后台的时间不计入阅读时长。"
              : "填 0 表示只考查页数。设置时长后，学生须同时达到页数和前台阅读时长。"}
          </p>
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <strong className="font-medium text-foreground">生效星级阶梯（只读）：</strong>
            <p className="mt-1">{starRuleSummary(item)}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit">保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CoursewareTaskList({
  courseId,
  chapterId,
  rows,
  onReload,
}: {
  courseId: number;
  chapterId: number;
  rows: ChapterMaterialTask[];
  onReload: () => void;
}) {
  const path = scoped(`/teacher/chapters/${chapterId}/material-tasks`, courseId);
  const [advanced, setAdvanced] = useState<ChapterMaterialTask | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{
    original: ChapterMaterialTask[];
    ordered: ChapterMaterialTask[];
  } | null>(null);

  const visible = pending?.original === rows ? pending.ordered : rows;
  const coursewareRows = visible.filter((row) => isStarCoursewareKind(row.kind));

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function put(item: Pick<ChapterMaterialTask, "material_id" | "task_role" | "rule">) {
    await api.put(`/teacher/chapters/${chapterId}/material-tasks/${item.material_id}`, {
      task_role: item.task_role,
      rule: item.rule,
    });
    onReload();
  }

  async function changeRole(
    item: ChapterMaterialTask,
    taskRole: Exclude<MaterialTaskRole, "reference">,
  ) {
    if (item.task_role === taskRole || busy) return;
    setBusy(true);
    setError("");
    try {
      await put({ material_id: item.material_id, task_role: taskRole, rule: item.rule });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reorder({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id || busy) return;
    const from = coursewareRows.findIndex((row) => row.material_id === active.id);
    const to = coursewareRows.findIndex((row) => row.material_id === over.id);
    if (from < 0 || to < 0) return;
    const reorderedCourseware = arrayMove(coursewareRows, from, to);
    let cursor = 0;
    const ordered = visible.map((row) =>
      isStarCoursewareKind(row.kind) ? reorderedCourseware[cursor++] : row,
    );
    setPending({ original: rows, ordered });
    setError("");
    setBusy(true);
    try {
      await api.put(`${path}/order`, {
        previous: visible.map((row) => row.material_id),
        ordered: ordered.map((row) => row.material_id),
      });
    } catch (err) {
      setPending(null);
      setError(errorMessage(err));
    } finally {
      onReload();
      setBusy(false);
    }
  }

  return (
    <>
      <ErrorNotice message={error} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={reorder}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "按空格键拾取课件，上下方向键移动，再按空格键放下，或按 Esc 取消。",
          },
        }}
      >
        <SortableContext
          items={coursewareRows.map((row) => row.material_id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="task-rows">
            {coursewareRows.map((row) => (
              <CoursewareTaskRow
                key={row.material_id}
                courseId={courseId}
                row={row}
                busy={busy}
                sortable={coursewareRows.length > 1}
                onEdit={() => setAdvanced(row)}
                onRole={(role) => void changeRole(row, role)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {advanced && (
        <MaterialOptions
          item={advanced}
          onSave={put}
          onClose={() => setAdvanced(null)}
        />
      )}
    </>
  );
}

function CoursewareTaskRow({
  courseId,
  row,
  busy,
  sortable,
  onEdit,
  onRole,
}: {
  courseId: number;
  row: ChapterMaterialTask;
  busy: boolean;
  sortable: boolean;
  onEdit: () => void;
  onRole: (role: "required" | "optional") => void;
}) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.material_id, disabled: busy || !sortable });
  const isRequired = row.task_role === "required";
  const quizConfigured = hasInlineQuiz(row);
  const quizCount = row.inline_question_count ?? row.inline_exercise_count;
  const quizStatusText = quizConfigured
    ? typeof quizCount === "number" && quizCount > 0
      ? `小测 ${quizCount} 题`
      : "已配小测"
    : "";
  const inlineHref = `/teacher/courseware?course=${courseId}&material=${row.material_id}&tab=inserted`;
  const kindLabel = materialKindLabel(row.kind) || "课件";
  const metaText = `${kindLabel} · ${readingRequirement(row.rule)}`;
  const isPresentation = row.kind.trim().toLowerCase() === "presentation";

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-dragging={isDragging || undefined}
      className="task-row"
    >
      {sortable ? (
        <Button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          type="button"
          size="icon-sm"
          variant="ghost"
          className="task-row-grip touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
          disabled={busy}
          aria-label={`拖动排序：${row.title}`}
        >
          <GripVertical />
        </Button>
      ) : (
        <span aria-hidden="true" />
      )}

      <span className="task-row-icon" aria-hidden="true">
        {isPresentation ? <Presentation className="size-4" /> : <FileText className="size-4" />}
      </span>

      <div className="task-row-main">
        <div className="task-row-title" title={row.title}>
          {row.title}
        </div>
        <div className="task-row-meta">
          <span className="task-row-meta-text" title={metaText}>
            {metaText}
          </span>
          <span className="task-row-compact-tags">
            <span>·</span>
            <span>{isRequired ? "必做" : "选做"}</span>
            {quizStatusText ? <span>· {quizStatusText}</span> : null}
          </span>
        </div>
      </div>

      <div className="task-row-role">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            render={
              <button
                type="button"
                disabled={busy}
                aria-label={`${row.title}任务角色：${isRequired ? "必做" : "选做"}，点击修改`}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
                  isRequired
                    ? "border-border bg-background font-medium text-foreground hover:bg-muted"
                    : "border-transparent bg-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground",
                )}
              />
            }
          >
            <span>{isRequired ? "必做" : "选做"}</span>
            <ChevronDown className="size-3 opacity-70" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-32">
            <DropdownMenuRadioGroup
              value={isRequired ? "required" : "optional"}
              onValueChange={(value) => {
                if (value === "required" || value === "optional") {
                  onRole(value);
                }
              }}
            >
              <DropdownMenuRadioItem value="required" closeOnClick>
                必做
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="optional" closeOnClick>
                选做
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="task-row-status">
        {quizConfigured ? (
          <span className="text-xs text-muted-foreground tabular-nums">{quizStatusText}</span>
        ) : (
          <ButtonLink
            size="xs"
            variant="link"
            className="h-auto p-0 text-xs"
            href={inlineHref}
          >
            添加小测
          </ButtonLink>
        )}
      </div>

      <div className="task-row-actions">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={`${row.title}阅读要求`}
          onClick={onEdit}
        >
          <SlidersHorizontal />
          阅读要求
        </Button>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  disabled={busy}
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`更多操作：${row.title}`}
                    />
                  }
                />
              }
            >
              <MoreHorizontal />
            </TooltipTrigger>
            <TooltipContent>更多操作</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-auto min-w-36">
            <DropdownMenuItem render={<a href={inlineHref} />}>
              <ListChecks />
              管理随堂小测
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-[801px]:hidden"
              onClick={() => onRole(isRequired ? "optional" : "required")}
            >
              {isRequired ? "切换为选做" : "切换为必做"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

export function ReferenceMaterialsRow({ rows }: { rows: ChapterMaterialTask[] }) {
  const [open, setOpen] = useState(false);

  if (rows.length === 0) return null;

  return (
    <div className="border-t pt-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          type="button"
          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground">参考资料</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{rows.length} 份</span>
            <span aria-hidden="true">·</span>
            <span>仅在图书馆展示，不计星</span>
          </span>
          <ChevronDown
            size={15}
            aria-hidden="true"
            className={`shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${
              open ? "rotate-180" : ""
            }`}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="divide-y px-2 pt-1">
            {rows.map((row) => (
              <li
                key={row.material_id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words">{row.title}</span>
                  <Badge variant="secondary">
                    {materialKindLabel(row.kind) || "资料"}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
