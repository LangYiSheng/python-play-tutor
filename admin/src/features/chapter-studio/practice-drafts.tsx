import { FileText, Pencil } from "lucide-react";
import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useResource } from "@/lib/use-resource";
import type { Activity } from "@/lib/types";

export type DraftMode = "fixed" | "goals";
type Draft = { activity_id: string | null; mode: DraftMode; title: string; required: boolean };
type Entry = Draft & { activity: Activity | null };

export function usePracticeDrafts(courseId: number, chapterId: number | undefined, activities: Activity[]) {
  const resource = useResource<Draft[]>(chapterId ?
    `/teacher/courses/${courseId}/course-studio/activity-assembly/practice-drafts?chapter_id=${chapterId}` : null);
  const entries = useMemo(() => {
    const byId = new Map(activities.map(item => [item.id, item]));
    const rows: Entry[] = [];
    if (Array.isArray(resource.data)) for (const draft of resource.data) {
      const activity = draft.activity_id ? byId.get(draft.activity_id) : null;
      if (draft.activity_id && !activity) continue;
      rows.push({ ...draft, activity: activity ?? null });
    }
    return rows;
  }, [activities, resource.data]);
  return { ...resource, entries };
}

export function PracticeDraftRows({ entries, onResume }: {
  entries: Entry[];
  onResume: (activity: Activity | null, mode: DraftMode) => void;
}) {
  if (!entries.length) return null;
  return (
    <ul aria-label="我的练习草稿" className="divide-y divide-border/70 overflow-hidden rounded-xl border bg-card">
      {entries.map(({ mode, activity, title, required }) => {
        const label = title || activity?.title || "客观题练习";
        const type = mode === "fixed" ? "固定题单" : "按知识点";
        return (
          <li key={mode + ":" + (activity?.id ?? "")} className="flex flex-wrap items-center gap-3 bg-amber-500/5 px-4 py-3">
            <FileText aria-hidden="true" className="size-4 text-muted-foreground" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium">{label}</span>
                <Badge variant="warning">{activity ? "修改草稿" : "草稿"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{type} · {required ? "必做" : "选做"} · 仅自己可见</p>
            </div>
            <Button type="button" variant="outline" size="sm" aria-label={`继续编辑${label}（${type}）`}
              onClick={() => onResume(activity, mode)}>
              <Pencil aria-hidden="true" /> 继续编辑
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
