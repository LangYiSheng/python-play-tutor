import { Archive } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function ArchivedScopeNotice({
  classroomName,
}: {
  classroomName?: string | null;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
    >
      <Badge variant="secondary" className="gap-1">
        <Archive className="size-3" aria-hidden="true" />
        已归档班级
      </Badge>
      <span>
        {classroomName
          ? `正在查看「${classroomName}」的历史学情，仅供查阅与导出。`
          : "正在查看历史归档班级的只读学情数据，仅供查阅与导出。"}
      </span>
    </div>
  );
}
