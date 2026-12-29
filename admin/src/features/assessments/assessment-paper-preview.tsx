import { useAuthoringFlow } from "./authoring-flow";
import { useState } from "react";
import { CheckCheck, LoaderCircle, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/select-field";
import type { PracticeSlot } from "./activity-plan";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ActivityPreviewQuestion } from "@/lib/course-studio-api";
import { QTypeTag } from "./studio-v2-shared";
import { SLOT_LABELS } from "./wizard-v2-shared-ui";

export interface AssessmentPaper {
  order: readonly string[];
  drafts: readonly ActivityPreviewQuestion[];
  practiceMode?: "fixed" | "goals";
  generating: number;
  emptySlots: readonly string[];
  bindings?: {
    points: readonly { id: number; title: string }[];
    slots: PracticeSlot[];
    change: (slot: PracticeSlot, pointId: number | null) => void;
  };
  batch?: { requested: number; created: number; failed: number; message?: string; notes?: string[] } | null;
  target: number;
  restored: boolean;
  busy: boolean;
  onReview: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onRegenerate: () => void;
  onRetry: () => void;
  onDiscard: () => void;
}

type PaperChange = {
  title: string;
  description: string;
  label: string;
  execute: () => void;
};

export function usePaperConfirmation(locked: boolean) {
  const [change, setChange] = useState<PaperChange | null>(null);
  return {
    confirm: setChange,
    dialog: change && (
      <Dialog open onOpenChange={(open) => !open && setChange(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{change.title}</DialogTitle>
            <DialogDescription>{change.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setChange(null)}>取消</Button>
            <Button
              type="button"
              disabled={locked}
              onClick={() => {
                setChange(null);
                change.execute();
              }}
            >
              {change.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  };
}

export function AssessmentPaperSummary({
  paper,
  ready,
  locked,
  quotaMode,
  onClear,
  confirm,
}: {
  paper: AssessmentPaper;
  ready: number;
  locked: boolean;
  quotaMode: boolean;
  onClear?: () => void;
  confirm: (change: PaperChange) => void;
}) {
  const { batch, drafts, target, emptySlots, generating } = paper;
  const pending = drafts.length;
  const retryCount = Math.min(batch?.failed ?? 0, emptySlots.length);
  const goals = paper.practiceMode === "goals";
  const shortage = goals ? Math.max(0, target - ready) : emptySlots.length;
  const subject = goals ? "智能刷题" : paper.practiceMode ? "题单" : "试卷";
  const scope = goals ? "本次" : paper.practiceMode ? "本题单" : "本卷";
  const flow = useAuthoringFlow();
  const canReplace = !goals && ready + pending > 0;
  return (
    <>
      {paper.restored && (
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3.5 py-1.5 text-xs">
          已恢复上次编辑的{subject}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={locked}
            onClick={() => confirm({
              title: `放弃上次编辑的${subject}？`,
              description: `未保存的调整将丢失。已发布的${paper.practiceMode ? "练习" : "试卷"}和本章题库不受影响。`,
              label: "放弃编辑",
              execute: paper.onDiscard,
            })}
          >
            放弃上次编辑
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-3.5 py-2 text-xs">
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
          {!flow && quotaMode && <span>{goals ? "每轮" : "目标"} {target} 道</span>}
          {(!flow || ready > 0 || !quotaMode || !shortage) && (
            <span className="font-medium text-foreground">{flow && !goals ? "已选" : "已就绪"} {ready} 道</span>
          )}
          {pending > 0 && (
            <span className="font-medium text-amber-700 dark:text-amber-300">待审核 {pending} 道</span>
          )}
          {generating > 0 && <span>生成中 {generating} 道</span>}
          {quotaMode && (!flow || shortage > 0) && (
            <span>{flow ? "待补充" : goals ? "每轮缺" : "空缺"} {shortage} 道</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {pending > 0 && (
            <Button
              type="button"
              size="xs"
              disabled={locked}
              onClick={() => paper.onReview(drafts.map((item) => item.id))}
            >
              <CheckCheck aria-hidden="true" />
              审核{scope} {pending} 道题
            </Button>
          )}
          {!flow && quotaMode && target > 0 && canReplace && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => confirm({
                title: `用 AI 重新生成全部 ${target} 道题？`,
                description: `将按当前方案生成整套新题，替换${subject}中的已选题和待审题。原题仍保留在题库，已发布的${subject}在重新发布前保持不变。`,
                label: "生成整套新题",
                execute: paper.onRegenerate,
              })}
            >
              <Sparkles aria-hidden="true" />
              整套 AI 出题
            </Button>
          )}
          {canReplace && onClear && (
            <Button
              type="button"
              size="xs"
              variant={flow ? "outline" : "ghost"}
              className={flow ? undefined : "text-muted-foreground"}
              disabled={locked}
              onClick={() => pending === 0 ? onClear() : confirm({
                title: "清空题单？",
                description: `${scope}的 ${ready} 道已选题和 ${pending} 道待审题将全部移出${subject}，题库中的原题和草稿会保留。`,
                label: "确认清空",
                execute: onClear,
              })}
            >
              <Trash2 aria-hidden="true" />
              清空题单
            </Button>
          )}
        </div>
      </div>
      {batch && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs">
          <div role="status" className="min-w-0 space-y-1 tabular-nums">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 font-medium">
                {generating ? (
                  <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : <Sparkles className="size-3.5" aria-hidden="true" />}
                {generating ? "AI 正在补题" : "上轮 AI 补题"}
              </span>
              <span>计划 {batch.requested} 道 · 已生成 {batch.created} 道</span>
              {batch.failed > 0 && <span className="text-destructive">{batch.failed} 道未生成</span>}
            </div>
            {batch.message && <p className="break-words text-muted-foreground">{batch.message}</p>}
            {batch.failed > 0 && !!batch.notes?.length && (
              <details className="text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">查看未补齐原因</summary>
                <ul className="mt-1 max-h-36 list-disc space-y-1 overflow-y-auto pl-4 leading-relaxed">
                  {batch.notes.map(note => <li key={note} className="break-words">{note}</li>)}
                </ul>
              </details>
            )}
          </div>
          {retryCount > 0 && !generating && (
            <Button type="button" variant="outline" size="xs" disabled={locked} onClick={paper.onRetry}>
              <RefreshCw aria-hidden="true" />
              重试 {retryCount} 道
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export function AssessmentOpenSlots({
  paper,
  start,
  locked,
  onPick,
}: {
  paper: AssessmentPaper;
  start: number;
  locked: boolean;
  onPick: (slot: string, pointId?: number | null) => void;
}) {
  const slots = [...Array<string>(paper.generating).fill(""), ...paper.emptySlots];
  return slots.map((slot, offset) => {
    const number = start + offset + 1;
    const binding = paper.bindings?.slots[offset];
    return (
      <div
        key={number}
        className="flex min-h-10 items-center gap-2 border-dashed bg-muted/15 px-3.5 py-2 text-xs text-muted-foreground"
      >
        <span className="w-5 shrink-0 font-medium tabular-nums">{String(number).padStart(2, "0")}</span>
        {slot ? (
          <>
            <QTypeTag kind={slot} />
            <span className="shrink-0">待补充</span>
            {binding && paper.bindings && (
              <SelectField aria-label={`第 ${number} 题知识点`} disabled={locked}
                className="h-7 min-w-0 max-w-52 bg-background text-xs"
                value={String(binding.pointId ?? "any")}
                onValueChange={value => paper.bindings?.change(binding, value === "any" ? null : Number(value))}>
                <option value="any">不限知识点</option>
                {paper.bindings.points.map(p => <option key={p.id} value={String(p.id)}>{p.title}</option>)}
              </SelectField>
            )}
            <span className="min-w-0 flex-1 border-t border-dashed" aria-hidden="true" />
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={`为第 ${number} 题手动选择${SLOT_LABELS[slot] ?? "题目"}`}
              disabled={locked}
              onClick={() => onPick(slot, binding?.pointId)}
            >
              <Plus aria-hidden="true" /> 手动选题
            </Button>
          </>
        ) : (
          <>
            <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            AI 生成中
          </>
        )}
      </div>
    );
  });
}
