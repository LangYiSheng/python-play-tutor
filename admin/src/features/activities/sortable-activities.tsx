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
import { GripVertical } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import { api, errorMessage, scoped } from "@/lib/api";
import type { Activity } from "@/lib/types";

export function formatActivityConciseMeta(activity: Activity): string {
  if (activity.kind === "assessment") {
    return `${activity.question_ids.length} 题`;
  }
  const isProgramming = activity.practice_kind === "programming";
  if (!isProgramming && activity.practice_rules) {
    return `按知识点 · ${activity.practice_rules.goals.length} 个知识点`;
  }
  return `${activity.question_ids.length} 题`;
}

function ActivityRow({
  item,
  disabled,
  sortable,
  rowClassName,
  children,
}: {
  item: Activity;
  disabled: boolean;
  sortable: boolean;
  rowClassName?: string;
  children: ReactNode;
}) {
  const drag = useSortable({ id: item.id, disabled: disabled || !sortable });
  return (
    <li
      ref={drag.setNodeRef}
      style={{ transform: CSS.Transform.toString(drag.transform), transition: drag.transition }}
      data-dragging={drag.isDragging || undefined}
      className={cn(rowClassName ?? "task-row")}
    >
      {sortable ? (
        <Button
          ref={drag.setActivatorNodeRef}
          {...drag.attributes}
          {...drag.listeners}
          type="button"
          size="icon-sm"
          variant="ghost"
          className="task-row-grip shrink-0 touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
          disabled={disabled}
          aria-label={`拖动排序：${item.title}`}
        >
          <GripVertical />
        </Button>
      ) : (
        <span className="shrink-0" aria-hidden="true" />
      )}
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
}: {
  items: Activity[];
  allItems?: Activity[];
  courseId: number;
  chapterId: number;
  reload: () => void;
  renderRow: (item: Activity) => ReactNode;
  listClassName?: string;
  rowClassName?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ original: Activity[]; ordered: Activity[] } | null>(
    null,
  );
  const visible = pending?.original === items ? pending.ordered : items;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  async function reorder({ active, over }: DragEndEvent) {
    if (busy || !over || active.id === over.id) return;
    const from = visible.findIndex((item) => item.id === active.id);
    const to = visible.findIndex((item) => item.id === over.id);
    if (from < 0 || to < 0) return;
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
              "按空格键拾取活动，上下方向键移动，再按空格键放下，或按 Esc 取消。",
          },
        }}
      >
        <SortableContext
          items={visible.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className={cn(listClassName ?? "task-rows")}>
            {visible.map((item) => (
              <ActivityRow
                key={item.id}
                item={item}
                disabled={busy}
                sortable={visible.length > 1}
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
