import { ArrowUpRight, School } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { pct, type ClassroomInsight } from "../types";
import type { AnalyticsTarget } from "../insights-page";

export function InsightsClassroomsCard({
  classrooms,
  includeArchived,
  canNavigate,
  onGo,
}: {
  classrooms: ClassroomInsight[];
  includeArchived: boolean;
  canNavigate: boolean;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
}) {
  const ordered = [...classrooms].sort((a, b) => {
    const aArch = a.status === "archived" ? 1 : 0;
    const bArch = b.status === "archived" ? 1 : 0;
    if (aArch !== bArch) return aArch - bArch;
    return a.id - b.id;
  });

  return (
    <Card className="lg:col-span-5">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <School className="size-4 text-muted-foreground" aria-hidden="true" />
          {includeArchived ? "班级横向对比" : "在教班级横向对比"}
        </CardTitle>
        <CardDescription>
          对比各班活跃度、必做任务进度与测验均分，支持直达单班明细、成绩册与错题分析。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-1">
        {ordered.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            当前暂无在教班级，可在「班级与安排」创建教学班并导入学生名单。
          </div>
        ) : (
          ordered.map((room) => {
            const roomReqPct = pct(room.required_completed, room.required_total);
            const roomActivePct = pct(room.active_students, room.student_count);
            const isArchived = room.status === "archived";
            return (
              <div
                key={room.id}
                className="rounded-lg border border-border/80 bg-muted/15 p-3.5 transition-colors hover:bg-muted/30"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-sans font-semibold text-foreground">{room.name}</p>
                      {isArchived && (
                        <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px]">
                          已归档
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      在籍 <span className="font-mono text-foreground">{room.student_count}</span> 人 · 活跃{" "}
                      <span className="font-mono text-foreground">{room.active_students}</span> 人（{roomActivePct}%） · 开放{" "}
                      <span className="font-mono text-foreground">
                        {room.open_chapters}/{room.total_chapters}
                      </span>{" "}
                      章
                    </p>
                  </div>
                  {canNavigate && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onGo("details", room.id)}
                      >
                        任务明细
                        <ArrowUpRight data-icon="inline-end" />
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onGo("grades", room.id)}
                      >
                        成绩册
                        <ArrowUpRight data-icon="inline-end" />
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onGo("mistakes", room.id)}
                      >
                        错题
                        <ArrowUpRight data-icon="inline-end" />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="mt-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">开放必做完成率</span>
                    <span className="font-mono font-medium tabular-nums">
                      {room.required_total > 0
                        ? `${roomReqPct}%（${room.required_completed}/${room.required_total}）`
                        : "暂未开放必做任务"}
                    </span>
                  </div>
                  <Progress value={roomReqPct} aria-label={`${room.name}必做完成率`} />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>
                    测验均分{" "}
                    <strong className="font-mono font-medium text-foreground">
                      {room.average_score != null ? `${room.average_score} 分` : "—"}
                    </strong>
                  </span>
                  <span>
                    交卷{" "}
                    <strong className="font-mono font-medium text-foreground">
                      {room.assessment_expected > 0
                        ? `${room.assessment_submitted}/${room.assessment_expected}`
                        : "—"}
                    </strong>
                  </span>
                  <span
                    title={
                      typeof room.assistant_questions === "number"
                        ? `含助教回复共 ${room.assistant_messages} 条消息`
                        : undefined
                    }
                  >
                    {typeof room.assistant_questions === "number" ? "学生提问 " : "助教消息 "}
                    <strong className="font-mono font-medium text-foreground">
                      {typeof room.assistant_questions === "number"
                        ? room.assistant_questions
                        : room.assistant_messages}
                    </strong>
                  </span>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
