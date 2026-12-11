import { useState, type ReactNode } from "react";
import { cn } from "cn";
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
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import { api, errorMessage, scoped } from "@/lib/api";
import type { Activity } from "@/lib/types";

export function formatActivityConciseMeta(activity: Activity): string {
  if (activity.kind === "assessment") {
    return `${activity.question_ids.length} 题`;
  }
  const isProgramming = activity.practice_kind === "programming";
  if (isProgramming) {
    return `${activity.question_ids.length} 题`;
  }
  if (activity.practice_rules) {
    const goals = activity.practice_rules.goals ?? [];
    const perRound = goals.reduce((sum, g) => sum + (Number(g.total) || 0), 0);
    if (perRound > 0) {
      return `按知识点抽题 · ${goals.length} 个知识点 · 每轮 ${perRound} 题`;
    }
    return goals.length > 0
      ? `按知识点抽题 · ${goals.length} 个知识点`
      : "按知识点抽题";
  }
  return `${activity.question_ids.length} 题 · 固定题单`;
}

function ActivityRow({
  item,
  index,
  total,
  disabled,
  sortable,
  showMoveButtons,
  onMove,
  rowClassName,
  children,
}: {
  item: Activity;
  index: number;
  total: number;
  disabled: boolean;
  sortable: boolean;
  showMoveButtons: boolean;
  onMove: (from: number, to: number) => void;
  rowClassName?: string;
  children: ReactNode;
}) {
  const drag = useSortable({ id: item.id, disabled: disabled || !sortable });
  const isCustomRow = Boolean(rowClassName);
  return (
    <li
      ref={drag.setNodeRef}
      style={{
        transform: CSS.Transform.toString(drag.transform),
        transition: drag.transition,
      }}
      data-dragging={drag.isDragging || undefined}
      className={cn(
        rowClassName ?? "task-row",
        "group/row data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:rounded-md data-[dragging]:bg-accent/80 data-[dragging]:shadow-sm",
      )}
    >
      {showMoveButtons ? (
        <div className="flex shrink-0 flex-col">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="size-5 text-muted-foreground"
            disabled={disabled || index === 0}
            aria-label={`上移：${item.title}`}
            title="上移"
            onClick={() => onMove(index, index - 1)}
          >
            <ArrowUp className="size-3" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="size-5 text-muted-foreground"
            disabled={disabled || index === total - 1}
            aria-label={`下移：${item.title}`}
            title="下移"
            onClick={() => onMove(index, index + 1)}
          >
            <ArrowDown className="size-3" />
          </Button>
        </div>
      ) : sortable ? (
        <Button
          ref={drag.setActivatorNodeRef}
          {...drag.attributes}
          {...drag.listeners}
          type="button"
          size="icon-sm"
          variant="ghost"
          className="task-row-grip size-7 shrink-0 touch-none cursor-grab text-muted-foreground/75 transition-opacity hover:text-foreground group-hover/row:opacity-100 active:cursor-grabbing"
          disabled={disabled}
          aria-label={`拖动排序：${item.title}`}
          title="拖动排序"
        >
          <GripVertical />
        </Button>
      ) : !isCustomRow ? (
        <span className="shrink-0" aria-hidden="true" />
      ) : null}
      {children}
    </li>
  );
}

export function SortableActivities({
  items,
  allItems,
  courseId,
  chapterId,
  reload,
  renderRow,
  listClassName,
  rowClassName,
  showMoveButtons = false,
}: {
  items: Activity[];
  allItems?: Activity[];
  courseId: number;
  chapterId: number;
  reload: () => void;
  renderRow: (item: Activity) => ReactNode;
  listClassName?: string;
  rowClassName?: string;
  showMoveButtons?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    original: Activity[];
    ordered: Activity[];
  } | null>(null);
  const visible = pending?.original === items ? pending.ordered : items;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function commitMove(from: number, to: number) {
    if (busy || from < 0 || to < 0 || from >= visible.length || to >= visible.length || from === to) {
      return;
    }
    const orderedGroup = arrayMove(visible, from, to);
    const fullPrevious = (allItems ?? visible).map((item) => item.id);
    const groupIdSet = new Set(visible.map((item) => item.id));
    let cursor = 0;
    const fullOrdered = allItems
      ? allItems.map((item) => (groupIdSet.has(item.id) ? orderedGroup[cursor++].id : item.id))
      : orderedGroup.map((item) => item.id);
    setBusy(true);
    setError("");
    setPending({ original: items, ordered: orderedGroup });
    try {
      await api.put(scoped(`/teacher/chapters/${chapterId}/activities/order`, courseId), {
        previous: fullPrevious,
        ordered: fullOrdered,
      });
    } catch (e) {
      setPending(null);
      setError(errorMessage(e));
    } finally {
      reload();
      setBusy(false);
    }
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (busy || !over || active.id === over.id) return;
    const from = visible.findIndex((item) => item.id === active.id);
    const to = visible.findIndex((item) => item.id === over.id);
    void commitMove(from, to);
  }

  return (
    <>
      <ErrorNotice message={error} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "按空格键拾取活动，上下方向键移动，再按空格键放下，或按 Esc 取消。",
          },
        }}
      >
        <SortableContext
          items={visible.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className={cn(listClassName ?? "task-rows")}>
            {visible.map((item, idx) => (
              <ActivityRow
                key={item.id}
                item={item}
                index={idx}
                total={visible.length}
                disabled={busy}
                sortable={visible.length > 1 && !showMoveButtons}
                showMoveButtons={showMoveButtons}
                onMove={(from, to) => void commitMove(from, to)}
                rowClassName={rowClassName}
              >
                {renderRow(item)}
              </ActivityRow>
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </>
  );
}
