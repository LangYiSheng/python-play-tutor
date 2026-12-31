import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorNotice } from "@/components/common";
import { DialogSkeleton } from "@/components/skeletons";
import { ApiError, errorMessage, request, token } from "@/lib/api";

export type DeletionKind = "chapter" | "material" | "question" | "activity" | "knowledge_point";
type Impact = { kind: string; id?: string; title: string; reason?: string; count?: number };
type Preview = {
  related_question_count?: number;
  activity_question_cleanup?: { scope: "bound" | "chapter_pool" | "mixed"; pool_chapters: number; protected_count: number };
  id: string; confirmation: string; remove: Impact[]; detach: Impact[]; preserve: Impact[];
  classrooms?: {id: number; name: string; students: number; ending_sessions: number; ending_preview_sessions?: number}[];
  practice_adjustments?: Impact[];
  ending_preview_sessions?: number; ending_arena_sessions?: number; ending_started_sessions?: number;
  recalculated_sheets?: number; updated_drafts?: number;
  blockers: { message: string; path?: string }[]; affected_students: number; ending_sessions: number; history_policy: string;
};
const names: Record<string, string> = { chapter: "章节", material: "资料", question: "题目", activity: "活动", knowledge_point: "知识点" };

type DeleteProps = {
  courseId: number; targets: { kind: DeletionKind; id: string }[]; onClose: () => void; onDone: (questionCount?: number) => void;
};

function previewError(cause: unknown) {
  if (cause instanceof ApiError && cause.status === 422 && Array.isArray(cause.detail)) {
    const issue = cause.detail.find(item => item?.loc?.at(-1) === "targets");
    if (issue?.type === "too_long" && Number.isInteger(issue.ctx?.max_length)) {
      return `本次最多可选择 ${issue.ctx.max_length} 项，请减少选择后分批删除。`;
    }
    if (issue?.type === "value_error" && typeof issue.msg === "string") {
      return issue.msg.replace(/^Value error, /, "");
    }
  }
  return errorMessage(cause);
}

export function ContentDeleteDialog(props: DeleteProps) {
  return <DeletePreview key={JSON.stringify([props.courseId, props.targets])} {...props} />;
}

function DeletePreview({ courseId, targets, onClose, onDone }: DeleteProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [includeQuestions, setIncludeQuestions] = useState(false);
  const [revision, setRevision] = useState(0), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const action = useRef<AbortController | null>(null);
  const encoded = JSON.stringify(targets);
  const cleanup = preview?.activity_question_cleanup;
  const bankSelection = targets.every(target => target.kind === "question");
  const questionCount = cleanup && includeQuestions ? preview.remove.filter(item => item.kind === "question").length : 0;
  useEffect(() => {
    const controller = new AbortController(), captured = token();
    setLoading(true); setError(""); setStale(false);
    void request<Preview>(`/teacher/courses/${courseId}/content-deletions/preview`, {
      method: "POST", signal: controller.signal, body: JSON.stringify({ targets: JSON.parse(encoded), ...(includeQuestions && {include_related_questions: true}) }),
    }).then(value => { if (!controller.signal.aborted && token() === captured) {setPreview(value); setLoading(false);} })
      .catch(e => { if (!controller.signal.aborted) {setError(previewError(e)); setLoading(false);} });
    return () => controller.abort();
  }, [courseId, encoded, revision, includeQuestions]);
  useEffect(() => () => action.current?.abort(), []);
  async function confirm() {
    if (!preview || busy || stale || loading || error || preview.blockers.length) return;
    const controller = new AbortController(), captured = token();
    action.current = controller;
    setBusy(true); setError("");
    try {
      await request(`/teacher/courses/${courseId}/content-deletions/${encodeURIComponent(preview.id)}/confirm`, {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({ confirmation: preview.confirmation, confirmed: true }),
      });
      if (!controller.signal.aborted && captured === token()) onDone(questionCount);
    } catch (e) {
      if (!controller.signal.aborted) { setError(errorMessage(e)); setStale(true); }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl" showCloseButton={!busy}>
      <DialogHeader><DialogTitle>删除影响范围</DialogTitle>
        <DialogDescription>请核对将删除的内容及关联。学生历史记录会保留。</DialogDescription>
      </DialogHeader>
      <ErrorNotice message={error} />
      {loading && !preview ? <DialogSkeleton rows={3} /> : null}
      {preview && <QuestionCleanupOption preview={preview} checked={includeQuestions} disabled={loading || busy}
        onChange={value => { setLoading(true); setIncludeQuestions(value); }} />}
      {preview ? <div className="min-h-0 max-h-[55dvh] space-y-4 overflow-auto pr-1 aria-busy:opacity-50" aria-busy={loading}>
          {preview.blockers.length > 0 ? <div className="rounded-md border border-destructive/30 p-3"><h3 className="font-semibold">需要先处理</h3>
            {preview.blockers.map((b, i) => <p className="mt-2 text-sm" key={i}>{b.message}{b.path ? <span className="mt-1 block break-all text-xs text-muted-foreground">位置：{b.path}</span> : null}</p>)}
          </div> : null}
          <LearningImpact preview={preview} />
          {preview.practice_adjustments?.length ? <ImpactList title="自动调整练习" rows={preview.practice_adjustments} /> : null}
          <ImpactList title="一起删除" rows={preview.remove} groupQuestions={!!cleanup || bankSelection} />
          {(!cleanup || preview.detach.length > 0) && <ImpactList title="解除关联" rows={preview.detach} />}
          {(!cleanup || preview.preserve.length > 0) && <ImpactList title="保留" rows={preview.preserve} groupQuestions={!!cleanup} />}
          <p className="text-sm text-muted-foreground">{preview.history_policy}</p>
        </div> : null}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
        {error || stale || preview?.blockers.length ? <Button variant="outline" disabled={busy || loading} onClick={() => setRevision(v => v + 1)}>重新预览</Button> : null}
        <Button variant="destructive" disabled={!preview || !!preview.blockers.length || !!error || busy || stale || loading} onClick={() => void confirm()}>
          {busy ? "正在删除…" : loading && preview ? "更新范围中…" : questionCount ? `删除活动和 ${questionCount} 道题` : cleanup ? "仅删除活动" : "确认级联删除"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function QuestionCleanupOption({ preview, checked, disabled, onChange }: {
  preview: Preview; checked: boolean; disabled: boolean; onChange: (value: boolean) => void;
}) {
  const cleanup = preview.activity_question_cleanup;
  const count = preview.related_question_count ?? 0;
  if (!count && !checked) {
    return cleanup?.protected_count
      ? <p className="text-sm text-muted-foreground">关联的 {cleanup.protected_count} 道题需保留，可在下方查看原因。</p>
      : null;
  }
  const chapters = cleanup && cleanup.pool_chapters > 1 ? `所选 ${cleanup.pool_chapters} 章` : "本章";
  const title = cleanup?.scope === "chapter_pool" ? `同时清理${chapters}练习题池`
    : cleanup?.scope === "mixed" ? "同时删除绑定题并清理练习题池"
    : cleanup ? "同时删除绑定的题目"
    : `同时删除仅由本次所选内容关联的 ${count} 道题目`;
  return <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm has-aria-checked:border-destructive/30 has-aria-checked:bg-destructive/5">
    <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex flex-wrap items-center justify-between gap-x-4 font-medium">
        {title}
        {cleanup && <span className={checked ? "text-destructive" : "text-muted-foreground"}>{count} 道</span>}
      </span>
      {cleanup && <span className="text-xs leading-5 text-muted-foreground">
        {cleanup.scope === "bound" ? "勾选后，这些题会从题库移除。" : "范围覆盖整章可抽取的客观题，包括本次练习未选的知识点。"}
        {cleanup.protected_count > 0 && `另有 ${cleanup.protected_count} 道题会保留，原因见下方。`}
      </span>}
    </span>
  </label>;
}

function LearningImpact({ preview }: { preview: Preview }) {
  const total = preview.ending_sessions;
  const demo = preview.ending_preview_sessions ?? 0;
  const arena = preview.ending_arena_sessions ?? 0;
  const graded = preview.recalculated_sheets ?? 0;
  const drafts = preview.updated_drafts ?? 0;
  if (!total && !graded && !drafts && !preview.affected_students) return null;
  return <section className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
    <h3 className="font-semibold">涉及 {preview.affected_students} 名正式学生</h3>
    {total > 0 ? <div className="space-y-1">
      <p>将结束 {total} 个进行中的轮次，其中学生 {total - demo} 个，教师体验 {demo} 个。</p>
      <p className="text-xs text-muted-foreground">
        练习 {total - arena} 个，训练场 {arena} 个。已有作答的 {preview.ending_started_sessions ?? 0} 个轮次保留提交记录。
        {total > arena ? "再次进入仍开放的练习时会开启新一轮。" : null}
      </p>
    </div> : null}
    {graded > 0 ? <p className="font-medium">已交的 {graded} 份测验将按剩余题目重新计分。</p> : null}
    {drafts > 0 ? <p>{drafts} 份待提交的测验将同步移除所删题目。</p> : null}
    {preview.classrooms?.length ? <details>
      <summary className="cursor-pointer text-xs text-muted-foreground">查看 {preview.classrooms.length} 个班级的影响</summary>
      <ul className="mt-1 space-y-1 text-xs">{preview.classrooms.map(room =>
        <li key={room.id}>{room.name} · {room.students} 名正式学生
          {room.ending_sessions ? `，结束 ${room.ending_sessions} 个轮次（含教师体验 ${room.ending_preview_sessions ?? 0} 个）` : null}
        </li>
      )}</ul>
    </details> : null}
  </section>;
}

function ImpactList({ title, rows, groupQuestions }: { title: string; rows: Impact[]; groupQuestions?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const questions = groupQuestions ? rows.filter(item => item.kind === "question") : [];
  const fold = questions.length > 5;
  const visible = fold ? rows.filter(item => item.kind !== "question") : rows;
  return <section><h3 className="mb-2 text-sm font-semibold">{title}（{rows.length}）</h3>
    {rows.length ? <div className="divide-y overflow-hidden rounded-md border">
      {visible.map((row, i) => <div key={`${row.kind}:${row.id ?? i}:${i}`} className="break-words px-3 py-2 text-sm">
        <span className="mr-2 text-xs text-muted-foreground">{names[row.kind] ?? "历史"}</span>{row.title}{row.count && row.kind !== "question" ? ` · ${row.count} 条` : ""}
        {row.reason && row.reason !== "本次选择" ? <p className="mt-1 text-xs text-muted-foreground">{row.reason}</p> : null}
      </div>)}
      {fold && <details className="group" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm hover:bg-muted">
          <span className="text-xs text-muted-foreground">题目</span>查看 {questions.length} 道题
          <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
        </summary>
        {expanded && <ol className="list-decimal space-y-1.5 border-t bg-muted/30 py-2 pr-3 pl-10 text-sm marker:text-muted-foreground">
          {questions.map(row => <li key={row.id} className="break-words">{row.title}
            {row.reason && row.count ? <span className="ml-2 text-xs text-muted-foreground">{row.reason}</span> : null}
          </li>)}
        </ol>}
      </details>}
    </div> : <p className="text-xs text-muted-foreground">无</p>}
  </section>;
}
