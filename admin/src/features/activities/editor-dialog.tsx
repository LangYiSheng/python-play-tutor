import { AlertTriangle } from "lucide-react";
import { useRef } from "react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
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
import { KnowledgePointPicker } from "@/features/curriculum/knowledge-point-picker";
import type { Course, QuestionCandidate } from "@/lib/types";
import { PaperEditor } from "./paper-editor";
import { EditorTabs } from "@/components/editor-tabs";
import { PracticeGoalsEditor } from "./practice-goals-editor";
import type { ClearRecordsPrompt, useActivityEditor } from "./use-editor";

function buildClearImpactItems(prompt: ClearRecordsPrompt): { key: string; text: string }[] {
  const items: { key: string; text: string }[] = [];
  if (prompt.student_count > 0) items.push({ key: "students", text: `${prompt.student_count} 名学生` });
  if (prompt.session_count > 0) items.push({ key: "sessions", text: `${prompt.session_count} 轮练习` });
  if (prompt.attempt_count > 0) items.push({ key: "attempts", text: `${prompt.attempt_count} 份试卷` });
  if (prompt.submission_count > 0) items.push({ key: "submissions", text: `${prompt.submission_count} 条提交` });
  if (prompt.star_count > 0) items.push({ key: "stars", text: `${prompt.star_count} 条星级记录` });
  return items;
}

export function ActivityDialog({
  editor,
  course,
  questions,
  candidates,
  excludedConflictCount = 0,
}: {
  editor: ReturnType<typeof useActivityEditor>;
  course: { data: Course | null };
  questions: { data: QuestionCandidate[] | null; error: string };
  candidates: QuestionCandidate[];
  excludedConflictCount?: number;
}) {
  const {
    editing,
    open,
    setOpen,
    questionMode,
    title,
    setTitle,
    id,
    chapter,
    kind,
    pointIds,
    setPointIds,
    selected,
    setSelected,
    error,
    clearPrompt,
    setClearPrompt,
    busy,
    markDirty,
    save,
    confirmClearAndSave,
  } = editor;
  const saveButton = useRef<HTMLButtonElement>(null);
  const programming = kind === "practice" && editor.practiceKind === "programming";
  const pickLabel = programming ? "选择编程题" : "按知识点选题";
  const clearImpactItems = clearPrompt ? buildClearImpactItems(clearPrompt) : [];
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy && !clearPrompt) {
          setOpen(v);
        }
      }}
    >
      <DialogContent className="editor-dialog tabbed-editor activity-editor" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {editing ? "编辑" : "新增"}{kind === "assessment" ? "测验" : editor.practiceKind === "programming" ? "编程题练习" : "客观题练习"}
          </DialogTitle>
          <DialogDescription>
            {course.data?.chapters.find(c => c.id === chapter)?.title}
          </DialogDescription>
        </DialogHeader>
        <form
          inert={busy || Boolean(clearPrompt)}
          aria-busy={busy}
          onSubmit={save}
          onChange={markDirty}
        >
          <div className="dialog-scroll">
            <ErrorNotice message={error || questions.error} />
            {kind === "assessment" && editing && (
              <p
                role="note"
                className="mb-3 rounded-md border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs leading-relaxed text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-100"
              >
                增/删/改题将局部重发变更题目，保留未变题的原答案与成绩（纯删题将自动重算分数，无需清空已有测验记录）。
              </p>
            )}
            <EditorTabs initial={questionMode ? pickLabel : "活动信息"} pages={[
              { label: "活动信息", content: <div className="activity-form-grid"><section className="activity-form-card"><h3>基本信息</h3>
                <div className="field">
                  <Label htmlFor="a-title">活动名称</Label>
                  <Input
                    id="a-title"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                </section>
                <section className="activity-form-card publish-options"><h3>发布设置</h3>
                <div className="grid gap-4">
                  <label className="field">发布状态<SelectField value={editor.published ? "published" : "draft"} onValueChange={value => { editor.setPublished(value === "published"); markDirty(); }}>
                    <option value="published">已发布</option><option value="draft">草稿</option></SelectField></label>
                </div>
                {kind === "practice" ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={editor.required} onChange={e => editor.setRequired(e.target.checked)}/>
                    <span>必做练习（计入章节门槛）</span>
                  </label>
                ) : (
                  <p className="hint">
                    章节测验：一次作答，计入正式成绩。
                  </p>
                )}
                </section>
                {kind === "practice" && !programming && (
                  <fieldset className="activity-form-card mode-options">
                    <legend>出题方式</legend>
                    <div className="mode-choices">
                      <label className="flex items-center gap-2">
                        <input aria-label="固定题单" type="radio" name="practice-mode" value="fixed"
                          checked={editor.practiceMode === "fixed"} onChange={() => editor.setPracticeMode("fixed")} />
                        <span>固定题单<small>固定题单，允许学生整轮重刷取最高星</small></span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input aria-label="知识点练习" type="radio" name="practice-mode" value="goals"
                          checked={editor.practiceMode === "goals"} onChange={() => editor.setPracticeMode("goals")} />
                        <span>知识点练习<small>每轮基础题数 + 答错同页巩固 + 薄弱点补星</small></span>
                      </label>
                    </div>
                    {editor.goalPractice && editing && editing.question_ids.length > 0 && !editing.practice_rules &&
                      <p className="hint">保存后会移除原固定题单，改按知识点练习动态出题。</p>}
                  </fieldset>
                )}
                {programming && (
                  <section className="activity-form-card">
                    <h3>出题方式</h3>
                    <p className="text-sm font-medium">固定题单</p>
                    <p className="hint mt-1">
                      按公开样例通过率计星，不涉隐藏用例（编程题练习不支持按知识点规则出题）。
                    </p>
                  </section>
                )}
              </div> },
              ...(editor.goalPractice ? [{label: "知识点目标", content: <>
                    <PracticeGoalsEditor rules={editor.rules}
                      points={(course.data?.knowledge_points ?? []).filter(point => point.chapter_id === chapter)}
                      candidates={questions.data ? candidates : null}
                      excludedConflictCount={excludedConflictCount}
                      onChange={value => { editor.setRules(value); markDirty(); }} />
              </>}] : []),
              ...(kind === "assessment" || (kind === "practice" && !editor.goalPractice) ?
                [pickLabel, "题目顺序"].map(label => ({ label, content: <PaperEditor order={label === "题目顺序"} assessment={kind === "assessment"} programming={programming} courseId={editor.courseId} chapterId={chapter}
                  candidates={candidates} questions={questions.data ?? []} points={(course.data?.knowledge_points ?? []).filter(p => p.chapter_id === chapter)}
                  excludedConflictCount={excludedConflictCount}
                  selected={selected} onChange={ids => { setSelected(ids); markDirty(); }} /> })) : []),
              ...(!editor.goalPractice ? [{ label: "关联知识点", content: <KnowledgePointPicker
                  key={id}
                  chapters={(course.data?.chapters ?? []).filter(c => c.id === chapter)}
                  points={(course.data?.knowledge_points ?? []).filter(p => p.chapter_id === chapter)}
                  selected={pointIds}
                  initialChapterId={chapter}
                  onChange={(ids) => {
                    setPointIds(ids);
                    markDirty();
                  }}
                /> }] : []),
            ]} />
          </div>
          <DialogFooter>
            <span className="activity-editor-summary">{editor.published ? "保存后发布" : "保存为草稿"} · {editor.goalPractice ? `${editor.rules.goals.length} 个知识点目标` : `题单共 ${selected.length} 题`}</span>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              取消
            </Button>
            <Button ref={saveButton} type="submit" disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <Dialog
        open={Boolean(clearPrompt)}
        onOpenChangeComplete={shown => {
          if (!shown && open) saveButton.current?.focus();
        }}
        onOpenChange={(v) => {
          if (!v && !busy) {
            setClearPrompt(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md" showCloseButton={!busy} forceRenderBackdrop finalFocus={false}>
          <DialogHeader>
            <div className="flex items-start gap-3 pr-6">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive"
              >
                <AlertTriangle className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1.5">
                <DialogTitle>清除已有记录并保存修改？</DialogTitle>
                {clearPrompt && (
                  <DialogDescription>{clearPrompt.message}</DialogDescription>
                )}
              </div>
            </div>
          </DialogHeader>
          {clearPrompt && (
            <div className="space-y-3">
              {clearPrompt.stale && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-amber-300/80 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span>影响范围已更新，请重新核对。</span>
                </div>
              )}
              <div className="space-y-2.5 rounded-lg border bg-muted/40 p-3 text-sm">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">
                    受影响的在教班级
                  </div>
                  <div className="font-medium text-foreground">
                    {clearPrompt.classrooms.map((room) => room.name).join("、") || "无"}
                  </div>
                </div>
                {clearImpactItems.length > 0 && (
                  <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                    <div className="text-xs font-medium text-muted-foreground">
                      将清除的学生记录
                    </div>
                    <ul className="flex flex-wrap gap-1.5" aria-label="受影响记录统计">
                      {clearImpactItems.map((item) => (
                        <li
                          key={item.key}
                          className="inline-flex items-center rounded-md border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-foreground"
                        >
                          {item.text}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <p className="text-xs leading-relaxed text-destructive">
                {clearPrompt.classrooms.length > 0
                  ? "确认后将清除该活动在上述班级中的已有作答记录、练习轮次与该项星级并保存本次修改，清除后无法恢复。"
                  : "当前已无受影响的正式学生记录，确认后保存本次修改。"}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setClearPrompt(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmClearAndSave()}
            >
              {clearPrompt?.classrooms.length === 0
                ? (busy ? "保存中…" : "确认保存")
                : (busy ? "正在清除并保存…" : "清除记录并保存")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
