import { useEffect, useState } from "react";
import { ArrowLeftRight, ChevronDown, ChevronUp } from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { DialogSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { QuestionDetail } from "@/features/activities/question-choice";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
import { errorMessage } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityDifficultyFilter,
  type ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
import type { QuestionKind } from "../../../../shared/questions";

function SwapCandidateRow({
  courseId,
  candidate,
  onSelect,
}: {
  courseId: number;
  candidate: ActivityPreviewQuestion;
  onSelect: (candidate: ActivityPreviewQuestion) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const kindLabel = kinds[candidate.kind as QuestionKind] ?? candidate.kind;
  const codingLabel =
    candidate.kind === "python"
      ? codingTypeLabels[candidate.coding_type as CodingType] ?? "未分类编程题"
      : "";

  return (
    <li className="rounded-md border p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{kindLabel}</Badge>
          {codingLabel && <Badge variant="outline">{codingLabel}</Badge>}
          <Badge variant="outline">
            {candidate.difficulty ? `难度：${candidate.difficulty}` : "难度未标注"}
          </Badge>
          {candidate.usage === "assessment" && (
            <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">
              测验专用
            </Badge>
          )}
          {candidate.knowledge_point_titles.slice(0, 3).map((kp, kpIdx) => (
            <Badge key={`${candidate.knowledge_point_ids[kpIdx] ?? kpIdx}-${kp}`} variant="secondary">
              {kp}
            </Badge>
          ))}
          <QuestionUsageBadges source={candidate} prefix="已用于" compact />
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"}${candidate.title}的详情`}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <ChevronUp /> : <ChevronDown />} 详情
          </Button>
          <Button type="button" size="xs" onClick={() => onSelect(candidate)}>
            <ArrowLeftRight /> 选为本题
          </Button>
        </div>
      </div>
      <p className="font-medium leading-relaxed break-words">{candidate.title}</p>
      {!expanded && candidate.prompt_preview && candidate.prompt_preview !== candidate.title && (
        <p className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">
          {candidate.prompt_preview}
        </p>
      )}
      {expanded && <QuestionDetail courseId={courseId} questionId={candidate.id} />}
    </li>
  );
}

function SwapBody({
  target,
  courseId,
  chapterId,
  category,
  difficulty,
  knowledgePointIds,
  includeUntagged,
  excludeQuestionIds,
  assessmentOnly,
  onPick,
  onClose,
}: {
  target: ActivityPreviewQuestion;
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  difficulty: ActivityDifficultyFilter;
  knowledgePointIds: number[];
  includeUntagged: boolean;
  excludeQuestionIds: string[];
  assessmentOnly?: boolean;
  onPick: (candidate: ActivityPreviewQuestion) => void;
  onClose: () => void;
}) {
  const [candidates, setCandidates] = useState<ActivityPreviewQuestion[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    courseStudioApi
      .listActivityReplacementCandidates(
        courseId,
        {
          chapter_id: chapterId,
          category,
          slot: target.slot,
          knowledge_point_ids: knowledgePointIds,
          include_untagged: includeUntagged,
          difficulty,
          exclude_question_ids: excludeQuestionIds.slice(0, 500),
          prefer_knowledge_point_ids: target.knowledge_point_ids,
          ...(category === "assessment" && assessmentOnly !== undefined
            ? { assessment_only: assessmentOnly }
            : {}),
        },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setCandidates(res.candidates);
        setLoading(false);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(e));
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [
    courseId,
    chapterId,
    category,
    difficulty,
    includeUntagged,
    assessmentOnly,
    target.slot,
    target.knowledge_point_ids,
    knowledgePointIds,
    excludeQuestionIds,
  ]);

  const trimmed = search.trim().toLowerCase();
  const visible = trimmed
    ? candidates.filter((c) =>
        [c.title, c.prompt_preview, ...c.knowledge_point_titles]
          .join(" ")
          .toLowerCase()
          .includes(trimmed),
      )
    : candidates;

  return (
    <>
      <div
        data-slot="swap-scroll-body"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1"
      >
        <ErrorNotice message={error} />
        {!loading && candidates.length > 4 && (
          <Input
            aria-label="筛选替换候选题目"
            placeholder="按题名、题干或知识点筛选候选"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {loading ? (
          <DialogSkeleton rows={3} />
        ) : visible.length === 0 ? (
          <Empty
            title={candidates.length === 0 ? "当前范围暂无可替换的同题型候选" : "没有匹配的候选题目"}
          />
        ) : (
          <ul className="space-y-2">
            {visible.map((c) => (
              <SwapCandidateRow
                key={c.id}
                courseId={courseId}
                candidate={c}
                onSelect={(picked) => {
                  onPick(picked);
                  onClose();
                }}
              />
            ))}
          </ul>
        )}
      </div>
      <DialogFooter className="shrink-0">
        <Button type="button" variant="outline" onClick={onClose}>
          关闭
        </Button>
      </DialogFooter>
    </>
  );
}

export function ActivitySwapDialog({
  target,
  courseId,
  chapterId,
  category,
  difficulty,
  knowledgePointIds,
  includeUntagged,
  excludeQuestionIds,
  assessmentOnly,
  onPick,
  onClose,
}: {
  target: ActivityPreviewQuestion | null;
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  difficulty: ActivityDifficultyFilter;
  knowledgePointIds: number[];
  includeUntagged: boolean;
  excludeQuestionIds: string[];
  assessmentOnly?: boolean;
  onPick: (candidate: ActivityPreviewQuestion) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>替换题目</DialogTitle>
          <DialogDescription>
            优先推荐同知识点、未出现在当前题单中的同题型可用题目。
          </DialogDescription>
        </DialogHeader>
        {target !== null && (
          <SwapBody
            key={target.id}
            target={target}
            courseId={courseId}
            chapterId={chapterId}
            category={category}
            difficulty={difficulty}
            knowledgePointIds={knowledgePointIds}
            includeUntagged={includeUntagged}
            excludeQuestionIds={excludeQuestionIds}
            assessmentOnly={assessmentOnly}
            onPick={onPick}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
