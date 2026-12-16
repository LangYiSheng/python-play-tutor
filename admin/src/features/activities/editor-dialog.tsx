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
import type { useActivityEditor } from "./use-editor";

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
    busy,
    markDirty,
    save,
  } = editor;
  const programming = kind === "practice" && editor.practiceKind === "programming";
  const pickLabel = programming ? "选择编程题" : "按知识点选题";
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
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
          inert={busy}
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
            <Button type="submit" disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
