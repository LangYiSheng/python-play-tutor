import { QuestionKindSelect } from "@/components/question-kind-select";
import { isCodingType } from "../../../../shared/codingQuestions";
import { useCallback, useEffect } from "react";
import { Check, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { KnowledgePointPicker } from "@/features/curriculum/knowledge-point-picker";
import type { Course, Material, Question } from "@/lib/types";
import { Cases } from "./cases-editor";
import { CasebookEditor } from "./casebook-editor";
import { isStructuredKind } from "../../../../shared/questions";
import { questionEditors } from "./editor-registry";
import "./questions.css";
import { questionUsageLabels, statuses, type QuestionUsage } from "./types";
import type { useQuestionEditor } from "./use-editor";

export interface QuestionReviewQueue {
  index: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  loading?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onApproved?: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[role='combobox'],[role='listbox']"));
}

function statusPillClass(status: Question["status"]): string {
  if (status === "ready") return "border-emerald-300 bg-emerald-50 text-emerald-800";
  if (status === "draft") return "border-amber-300 bg-amber-50 text-amber-800";
  return "border-border bg-muted text-muted-foreground";
}

export function QuestionDialog({
  editor,
  courseId,
  course,
  materials,
  queue,
}: {
  editor: ReturnType<typeof useQuestionEditor>;
  courseId: number;
  course: { data: Pick<Course, "chapters"> | null };
  materials: { data: Material[] | null };
  queue?: QuestionReviewQueue;
}) {
  const {
    editing,
    open,
    setOpen,
    title,
    setTitle,
    prompt,
    setPrompt,
    explanation,
    setExplanation,
    difficulty,
    setDifficulty,
    codingType,
    setCodingType,
    usage,
    setUsage,
    kind,
    setKind,
    status,
    setStatus,
    chapterIds,
    setChapterIds,
    pointIds,
    setPointIds,
    referenceMaterial,
    setReferenceMaterial,
    referencePage,
    setReferencePage,
    error,
    busy,
    aiInstruction,
    setAiInstruction,
    aiBusy,
    canAiEdit,
    runAiEdit,
    dirty,
    setDirty,
    save,
    saveWithStatus,
  } = editor;

  const TypeFields = questionEditors[kind].Fields;
  const formBusy = busy || aiBusy || Boolean(queue?.loading);
  const navBusy = formBusy || editor.casebookRunning;

  const navigateQueue = useCallback(
    (go: () => void) => {
      if (navBusy) return;
      if (dirty && !window.confirm("当前题目有未保存的修改，确定放弃并切换题目？")) return;
      go();
    },
    [dirty, navBusy],
  );

  const approveAndAdvance = useCallback(async () => {
    if (navBusy || !editing) return;
    if (status === "ready" && !dirty) {
      if (queue?.onApproved) queue.onApproved();
      else if (queue?.hasNext) queue.onNext();
      else setOpen(false);
      return;
    }
    const ok = await saveWithStatus("ready", { keepOpen: Boolean(queue?.onApproved) });
    if (ok && queue?.onApproved) queue.onApproved();
  }, [dirty, editing, navBusy, queue, saveWithStatus, setOpen, status]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (navBusy) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        if (!editing) return;
        event.preventDefault();
        void approveAndAdvance();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveWithStatus(status);
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === "ArrowLeft" && queue?.hasPrev) {
          event.preventDefault();
          navigateQueue(queue.onPrev);
        } else if (event.key === "ArrowRight" && queue?.hasNext) {
          event.preventDefault();
          navigateQueue(queue.onNext);
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || isEditableElement(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "a" && editing) {
        event.preventDefault();
        void approveAndAdvance();
      } else if ((event.key === "ArrowLeft" || key === "k") && queue?.hasPrev) {
        event.preventDefault();
        navigateQueue(queue.onPrev);
      } else if ((event.key === "ArrowRight" || key === "j") && queue?.hasNext) {
        event.preventDefault();
        navigateQueue(queue.onNext);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [approveAndAdvance, editing, navBusy, navigateQueue, open, queue, saveWithStatus, status]);

  const linksSection = (
    <div className="flex flex-col gap-4">
      <KnowledgePointPicker
        chapters={course.data?.chapters ?? []}
        courseId={courseId}
        initialChapterId={chapterIds[0] ?? course.data?.chapters[0]?.id ?? 0}
        selected={pointIds}
        chapterSelection={{
          ids: chapterIds,
          change: (ids) => {
            setChapterIds(ids);
            setDirty(true);
          },
        }}
        onChange={(ids) => {
          setPointIds(ids);
          setDirty(true);
        }}
      />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_110px]">
        <div className="field !mb-0">
          <Label htmlFor="question-source">参考资料（可选）</Label>
          <SelectField
            id="question-source"
            value={referenceMaterial ?? ""}
            onValueChange={(value) => {
              setDirty(true);
              setReferenceMaterial(value ? Number(value) : null);
              setReferencePage("");
            }}
          >
            <option value="">无参考资料</option>
            {materials.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </SelectField>
        </div>
        {referenceMaterial !== null && (
          <div className="field !mb-0">
            <Label htmlFor="question-page">参考页码</Label>
            <Input
              id="question-page"
              type="number"
              min={1}
              step={1}
              value={referencePage}
              onChange={(e) => {
                setReferencePage(e.target.value);
                setDirty(true);
              }}
            />
          </div>
        )}
      </div>
      {referenceMaterial !== null && (
        <p className="hint -mt-2">按原始资料页码填写，保存时会检查页面是否存在。</p>
      )}
    </div>
  );

  const statusSelect = (
    <div className="field !mb-0">
      <Label htmlFor="q-status">状态</Label>
      <SelectField
        id="q-status"
        value={status}
        onValueChange={(value) => {
          setStatus(value as Question["status"]);
          setDirty(true);
        }}
      >
        {Object.entries(statuses).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </SelectField>
    </div>
  );

  const kindSelect = (
    <div className="field !mb-0">
      <Label htmlFor="q-kind">题型</Label>
      <QuestionKindSelect
        id="q-kind"
        editing
        value={kind === "python" && codingType ? codingType : kind}
        onValueChange={(value) => {
          const subtype = isCodingType(value) ? value : "";
          setKind(subtype ? "python" : value as Question["kind"]);
          if (subtype || value === "python") setCodingType(subtype);
          setDirty(true);
        }}
      />
    </div>
  );

  const difficultySelect = (
    <div className="field !mb-0">
      <Label htmlFor="q-difficulty">难度</Label>
      <SelectField
        id="q-difficulty"
        value={difficulty || "__none__"}
        onValueChange={(value) => {
          setDifficulty(value === "__none__" ? "" : value);
          setDirty(true);
        }}
      >
        <option value="__none__">未标注</option>
        <option value="易">易</option>
        <option value="中">中</option>
        <option value="难">难</option>
      </SelectField>
    </div>
  );

  const explanationField = (
    <div className="field !mb-0">
      <Label htmlFor="q-explanation">答案解析（可选）</Label>
      <Textarea
        id="q-explanation"
        rows={3}
        className="max-h-40 overflow-y-auto"
        value={explanation}
        maxLength={2000}
        placeholder={isStructuredKind(kind)
          ? "解释关键步骤或易错点，学生提交后可查看"
          : "填写解题思路或易错点，导出试卷解析与复核时会一并展示"}
        onChange={(e) => {
          setExplanation(e.target.value);
          setDirty(true);
        }}
      />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!navBusy) setOpen(v);
      }}
    >
      <DialogContent className="editor-dialog tabbed-editor question-editor-dialog">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{editing ? "审校与编辑题目" : "新建题目"}</DialogTitle>
              <Badge variant="outline" className={statusPillClass(status)}>
                {statuses[status]}
              </Badge>
              {editing && (
                <Badge variant="secondary">
                  {editing.source_type === "ai_generated" ? "AI 生成" : "手动 / 导入"}
                </Badge>
              )}
              {editing && <QuestionUsageBadges source={editing} prefix="已用于" />}
            </div>
            {editing && queue && queue.total > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!queue.hasPrev || navBusy}
                  onClick={() => navigateQueue(queue.onPrev)}
                >
                  <ChevronLeft /> 上一题
                </Button>
                <span className="px-1 text-xs tabular-nums text-muted-foreground">
                  {queue.index + 1} / {queue.total}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!queue.hasNext || navBusy}
                  onClick={() => navigateQueue(queue.onNext)}
                >
                  下一题 <ChevronRight />
                </Button>
              </div>
            )}
          </div>
          <DialogDescription>
            {isStructuredKind(kind)
              ? "核对题意、答案和关联章节。设为「可用」后，可用于客观题练习和无限训练场。"
              : "题干、答案、解析与章节关联同屏核对。设为「可用」后，教师可按教学用途选题。"}
          </DialogDescription>
        </DialogHeader>
        <form
          inert={formBusy}
          aria-busy={navBusy}
          onSubmit={save}
          onChange={() => setDirty(true)}
        >
          <div className="dialog-scroll">
            <ErrorNotice message={editor.unsupported ? "题目版本较新，请升级教师端后再编辑。" : error} />
            {editing?.activities && editing.activities.some((a) => a.kind === "assessment") && (
              <p
                role="note"
                className="mb-3 rounded-md border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs leading-relaxed text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-100"
              >
                此题已用于章节测验（
                {editing.activities
                  .filter((a) => a.kind === "assessment")
                  .map((a) => a.title)
                  .join("、")}
                ）。修改题干、选项、答案或判题用例后，将对已交卷学生局部重发本题并保留未变题的原答案与成绩。
              </p>
            )}
            <div className="grid gap-5 pt-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(310px,1fr)]">
              <div className="flex min-w-0 flex-col gap-4">
                {canAiEdit && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-2">
                    <Sparkles
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      id="q-ai-instruction"
                      aria-label="AI 修改要求"
                      value={aiInstruction}
                      disabled={navBusy}
                      maxLength={600}
                      placeholder="输入 AI 修改要求（如：提高难度、换个生活场景、优化干扰项）"
                      className="h-8 min-w-[180px] flex-1 bg-background text-xs"
                      onChange={(e) => {
                        e.stopPropagation();
                        setAiInstruction(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          void runAiEdit();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={navBusy || !aiInstruction.trim()}
                      onClick={() => void runAiEdit()}
                    >
                      {aiBusy ? "改写中…" : "AI 修改"}
                    </Button>
                  </div>
                )}
                <div className="field !mb-0">
                  <Label htmlFor="q-prompt">题干</Label>
                  <Textarea
                    id="q-prompt"
                    rows={4}
                    className="max-h-60 overflow-y-auto"
                    value={prompt}
                    disabled={editor.casebookRunning}
                    onChange={(e) => setPrompt(e.target.value)}
                    required
                    maxLength={30000}
                  />
                </div>
                {editor.unsupported ? null : editor.casebook ?
                  <CasebookEditor key={editor.id + kind} draft={editor.casebook} courseId={courseId}
                    onChange={editor.setCasebook} onRunning={editor.setCasebookRunning}/> : <>
                  {isStructuredKind(kind) && <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-3">
                    <p className="min-w-44 flex-1 text-xs text-muted-foreground">
                      {kind === "code_order"
                        ? "旧题按指定顺序判分。升级后保留第一组参考顺序，请补充公开用例，允许多种排法。"
                        : "升级后保留原有参考反例，支持辅助函数和类。"}
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={editor.upgrade}>{kind === "code_order" ? "升级为多用例题" : "升级辨析题"}</Button>
                  </div>}
                  <TypeFields key={editor.id} {...editor} />
                </>}
                {kind === "python" && (
                  <Cases
                    samples={editor.samples}
                    hidden={editor.cases}
                    codingType={editor.codingType}
                    starterCode={editor.starterCode}
                    referenceSolution={editor.referenceSolution}
                    onSamples={(value) => {
                      editor.setSamples(value);
                      setDirty(true);
                    }}
                    onHidden={(value) => {
                      editor.setCases(value);
                      setDirty(true);
                    }}
                  />
                )}
                {explanationField}
              </div>
              <aside inert={editor.casebookRunning} className="question-links-aside flex min-w-0 flex-col gap-4 rounded-lg border bg-muted/20 p-3.5">
                <div className="grid grid-cols-3 gap-2.5">
                  {kindSelect}
                  {difficultySelect}
                  {statusSelect}
                </div>
                <div className="field !mb-0">
                  <Label htmlFor="q-title">题目名称</Label>
                  <Input
                    id="q-title"
                    value={title}
                    placeholder="默认同步题干首行"
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={200}
                  />
                  <p className="hint">用于列表简短展示，留空时自动取题干首行。</p>
                </div>
                {isStructuredKind(kind) && <p className="text-sm text-muted-foreground">仅用于客观题练习和无限训练场</p>}
                {editing && isStructuredKind(kind) && <p className="text-xs leading-relaxed text-muted-foreground">
                  修改题干、程序或答案会结束包含本题的进行中轮次，已完成的成绩保留。
                </p>}
                {!isStructuredKind(kind) && (
                  <div>
                    <div className="field !mb-0 min-w-0">
                      <Label htmlFor="q-coding-usage">教学用途</Label>
                      <SelectField
                        id="q-coding-usage"
                        className="w-full"
                        value={usage}
                        onValueChange={(value) => {
                          setUsage(value as QuestionUsage);
                          setDirty(true);
                        }}
                      >
                        {Object.entries(questionUsageLabels).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </SelectField>
                    </div>
                  </div>
                )}
                <div className="border-t pt-3.5">{linksSection}</div>
              </aside>
            </div>
          </div>
          <DialogFooter className="mt-3 flex-wrap items-center gap-2 border-t pt-3 sm:justify-between">
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              {editing
                ? queue
                  ? status !== "ready"
                    ? "快捷键：A / Ctrl+Enter 通过并下一题 · ← / → 切题 · Ctrl+S 保存"
                    : "快捷键：A / Ctrl+Enter 保存并下一题 · ← / → 切题 · Ctrl+S 保存"
                  : "快捷键：A / Ctrl+Enter 通过审核 · Ctrl+S 保存"
                : "快捷键：Ctrl+S 保存题目"}
            </span>
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <Button
                type="button"
                variant="outline"
                disabled={navBusy}
                onClick={() => setOpen(false)}
              >
                取消
              </Button>
              {editing && isStructuredKind(kind) && !editor.unsupported && (
                <Button type="button" variant="outline" disabled={navBusy}
                  onClick={() => void saveWithStatus(status, { asCopy: true })}>另存为新题</Button>
              )}
              <Button
                type="submit"
                variant={editing && status !== "ready" ? "outline" : "default"}
                disabled={navBusy || editor.unsupported}
              >
                {busy ? "保存中…" : "保存题目"}
              </Button>
              {editing && !editor.unsupported && (status !== "ready" || queue?.hasNext) && (
                <Button
                  type="button"
                  disabled={navBusy}
                  onClick={() => void approveAndAdvance()}
                >
                  <Check />
                  {status !== "ready"
                    ? queue?.hasNext
                      ? "通过并下一题"
                      : "通过审核"
                    : "保存并下一题"}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
