import { ArrowUpRight, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ScoreBarRows } from "../charts/score-bar-rows";
import type { AssessmentAverage } from "../types";
import type { AnalyticsTarget } from "../insights-page";

export function InsightsAssessmentsCard({
  averages,
  canNavigate,
  defaultRoomId,
  onGo,
}: {
  averages: AssessmentAverage[];
  canNavigate: boolean;
  defaultRoomId: number | null;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
}) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <BarChart3 className="size-4 text-(--chart-1)" aria-hidden="true" />
          各测验平均分对比
        </CardTitle>
        <CardDescription>
          已出分测验的平均分、及格率与参考人数，按课程顺序排列。
        </CardDescription>
        {canNavigate && (
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onGo("grades", defaultRoomId)}
            >
              查看学生成绩
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="pt-2">
        <ScoreBarRows averages={averages} />
      </CardContent>
    </Card>
  );
}
