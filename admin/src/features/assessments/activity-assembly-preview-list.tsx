import { memo, useState } from "react";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Empty } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { QuestionDetail } from "@/features/activities/question-choice";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
import type {
  ActivityAssemblyPreviewResponse,
  ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
import type { QuestionKind } from "../../../../shared/questions";

export const SHORT_KIND_LABELS: Record<QuestionKind, string> = {
  single_choice: "单选",
  multiple_choice: "多选",
  boolean: "判断",
  fill: "填空",
  interactive: "交互",
  python: "编程",
};

export function formatGoalRequirement(requiredTotal: number, byKind: Record<string, number>): string {
  const parts = Object.entries(byKind)
    .filter(([kind, count]) => kind !== "python" && count > 0)
    .map(([kind, count]) => `${SHORT_KIND_LABELS[kind as QuestionKind] ?? kind}≥${count}`);
  if (parts.length === 0) return `每轮出题 ${requiredTotal} 题`;
  return `每轮出题 ${requiredTotal} 题（${parts.join("、")}）`;
}

export const ActivityAssemblyGapTable = memo(function ActivityAssemblyGapTable({
  preview,
}: {
  preview: ActivityAssemblyPreviewResponse;
}) {
  if (preview.mode === "fixed") {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>题型</TableHead>
            <TableHead>需求题数</TableHead>
            <TableHead>已审可用</TableHead>
            <TableHead>待审草稿</TableHead>
            <TableHead>缺口</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {preview.slot_rows.map((row) => (
            <TableRow key={row.slot}>
              <TableCell className="font-medium">{row.label}</TableCell>
              <TableCell className="tabular-nums">{row.requested}</TableCell>
              <TableCell className="tabular-nums">{row.available_ready}</TableCell>
              <TableCell className="tabular-nums text-muted-foreground">
                {row.available_draft}
              </TableCell>
              <TableCell>
                <Badge variant={row.shortage > 0 ? "destructive" : "secondary"}>
                  {row.shortage}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>知识点</TableHead>
          <TableHead>目标要求</TableHead>
          <TableHead>补充配额</TableHead>
          <TableHead>已审可用</TableHead>
          <TableHead>待审草稿</TableHead>
          <TableHead>缺口</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {preview.goal_rows.map((row) => {
          const rowReserve = row.reserve ?? 0;
          const rowPoolTarget = row.target_pool_total ?? (row.required_total + rowReserve);
          return (
            <TableRow key={row.knowledge_point_id}>
              <TableCell className="font-medium">{row.title}</TableCell>
              <TableCell className="text-xs">
                {formatGoalRequirement(row.required_total, row.by_kind)}
              </TableCell>
              <TableCell className="text-xs tabular-nums">
                {rowReserve > 0 ? (
                  <>
                    +{rowReserve}
                    <span className="ml-1 text-muted-foreground">
                      （池需 {rowPoolTarget}）
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">0</span>
                )}
              </TableCell>
              <TableCell className="tabular-nums">{row.available_ready}</TableCell>
              <TableCell className="tabular-nums text-muted-foreground">
                {row.available_draft}
              </TableCell>
              <TableCell className="space-x-1">
                <Badge variant={row.shortage > 0 ? "destructive" : "secondary"}>
                  {row.shortage}
                </Badge>
                {Object.entries(row.by_kind_shortages).map(([k, cnt]) => (
                  <span key={k} className="text-xs text-destructive">
                    {SHORT_KIND_LABELS[k as QuestionKind] ?? k}缺 {cnt}
                  </span>
                ))}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
});

const PreviewQuestionItem = memo(function PreviewQuestionItem({
  courseId,
  question,
  index,
  total,
  onMoveQuestion,
  onSelectSwap,
  onRemoveQuestion,
}: {
  courseId: number;
  question: ActivityPreviewQuestion;
  index: number;
  total: number;
  onMoveQuestion: (index: number, delta: -1 | 1) => void;
  onSelectSwap: (question: ActivityPreviewQuestion) => void;
  onRemoveQuestion: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const kindLabel = kinds[question.kind as QuestionKind] ?? question.kind;
  const codingLabel =
    question.kind === "python"
      ? codingTypeLabels[question.coding_type as CodingType] ?? "未分类编程题"
      : "";

  return (
    <li className="rounded-md border p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-xs font-semibold tabular-nums text-muted-foreground">
            第 {index + 1} 题
          </span>
          <Badge variant="secondary">{kindLabel}</Badge>
          {codingLabel && <Badge variant="outline">{codingLabel}</Badge>}
          <Badge variant="outline">
            {question.difficulty ? `难度：${question.difficulty}` : "难度未标注"}
          </Badge>
          {question.usage === "assessment" && (
            <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">
              测验专用
            </Badge>
          )}
          {question.usage === "practice" && (
            <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800">
              练习专用
            </Badge>
          )}
          {question.usage === "inserted_page" && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
              随堂专用
            </Badge>
          )}
          {question.knowledge_point_titles.slice(0, 3).map((kp, kpIdx) => (
            <Badge key={`${question.knowledge_point_ids[kpIdx] ?? kpIdx}-${kp}`} variant="secondary">
              {kp}
            </Badge>
          ))}
          <QuestionUsageBadges source={question} prefix="已用于" compact />
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"}${question.title}的详情`}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <ChevronUp /> : <ChevronDown />} 详情
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`上移第 ${index + 1} 题`}
            disabled={index === 0}
            onClick={() => onMoveQuestion(index, -1)}
          >
            <ArrowUp />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`下移第 ${index + 1} 题`}
            disabled={index === total - 1}
            onClick={() => onMoveQuestion(index, 1)}
          >
            <ArrowDown />
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label={`替换 ${question.title}`}
            onClick={() => onSelectSwap(question)}
          >
            <ArrowLeftRight /> 换题
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`移出 ${question.title}`}
            onClick={() => onRemoveQuestion(question.id)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      <p className="font-medium leading-relaxed break-words">{question.title}</p>
      {!expanded && question.prompt_preview && question.prompt_preview !== question.title && (
        <p className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">
          {question.prompt_preview}
        </p>
      )}
      {expanded && <QuestionDetail courseId={courseId} questionId={question.id} />}
    </li>
  );
});

export interface ActivityAssemblyPreviewListProps {
  courseId: number;
  draftQuestions: ActivityPreviewQuestion[];
  coveredCount: number;
  totalTargetCount: number;
  isBusy: boolean;
  onReroll: () => void;
  onSort: (by: "kind" | "point" | "title") => void;
  onMoveQuestion: (index: number, delta: -1 | 1) => void;
  onSelectSwap: (question: ActivityPreviewQuestion) => void;
  onRemoveQuestion: (id: string) => void;
}

export const ActivityAssemblyPreviewList = memo(function ActivityAssemblyPreviewList({
  courseId,
  draftQuestions,
  coveredCount,
  totalTargetCount,
  isBusy,
  onReroll,
  onSort,
  onMoveQuestion,
  onSelectSwap,
  onRemoveQuestion,
}: ActivityAssemblyPreviewListProps) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">已抽 {draftQuestions.length} 题</span>
          {totalTargetCount > 0 && (
            <span className="text-xs text-muted-foreground">
              · 知识点覆盖 {coveredCount} / {totalTargetCount}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={onReroll}
          >
            <RefreshCw /> 重新随机抽取
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={draftQuestions.length < 2}
            onClick={() => onSort("kind")}
          >
            按题型排序
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={draftQuestions.length < 2}
            onClick={() => onSort("point")}
          >
            按知识点排序
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={draftQuestions.length < 2}
            onClick={() => onSort("title")}
          >
            按题名排序
          </Button>
        </div>
      </div>

      {draftQuestions.length === 0 ? (
        <Empty
          title="当前尚未抽到可用题目"
          description="请补充并审核通过题库题目后点击「重新检测」。"
        />
      ) : (
        <ol className="space-y-2">
          {draftQuestions.map((q, idx) => (
            <PreviewQuestionItem
              key={q.id}
              courseId={courseId}
              question={q}
              index={idx}
              total={draftQuestions.length}
              onMoveQuestion={onMoveQuestion}
              onSelectSwap={onSelectSwap}
              onRemoveQuestion={onRemoveQuestion}
            />
          ))}
        </ol>
      )}
    </div>
  );
});
