import { CheckCircle2, Loader2, RotateCcw, Square } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { courseStudioApi, type CourseStudioJob } from "@/lib/course-studio-api";

export const KIND_LABELS: Record<string, string> = {
  knowledge_extract: "AI 知识点抽取",
  exercises_generate: "AI 智能出题",
  coding_exercises_generate: "AI 编程出题",
  exam_fill_gaps: "AI 试卷补题",
  inserted_pages_generate: "AI 随堂补题",
  video_export: "课件视频合成",
};

export const STATUS_LABELS: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};

function summaryForDoneJob(job: CourseStudioJob): string {
  const msg = job.progress.message?.trim() ?? "";
  if (msg && !msg.startsWith("正在") && !msg.startsWith("已加入")) return msg;
  const res = job.result ?? {};
  const requested = typeof res.requested === "number" && res.requested > 0 ? res.requested : null;
  const created = typeof res.created === "number" ? res.created : null;
  const skipped = typeof res.skipped === "number" ? res.skipped : 0;
  const updated = typeof res.updated === "number" ? res.updated : 0;
  if (job.kind === "exercises_generate" && created !== null) {
    if (created > 0) {
      if (requested !== null && created < requested) {
        return `已完成：新增 ${created}/${requested} 道待审题目（其余因查重或质检未通过已过滤${skipped > 0 ? `，入库跳过 ${skipped} 道` : ""}）`;
      }
      return `已完成：新增 ${created} 道待审题目${skipped > 0 ? `（跳过重复或无效 ${skipped} 道）` : ""}`;
    }
    return "已完成：未新增题目（均已存在或被跳过）";
  }
  if (job.kind === "coding_exercises_generate" && created !== null) {
    const failed = typeof res.failed === "number" ? res.failed : 0;
    const parts: string[] = [];
    if (failed > 0) parts.push(`${failed} 道未通过自动验题`);
    if (skipped > 0) parts.push(`跳过重复 ${skipped} 道`);
    const suffix = parts.length ? `（${parts.join("，")}）` : "";
    if (created > 0) return `已完成：新增 ${created} 道已验编程题草稿${suffix}`;
    return `已完成：未新增编程题${suffix || "（均已存在或未通过自动验题）"}`;
  }
  if (job.kind === "exam_fill_gaps" && created !== null) {
    return created > 0 ? `已完成：补充 ${created} 道待审题目` : "已完成：题库已满足需求";
  }
  if (job.kind === "knowledge_extract" && created !== null) {
    const parts: string[] = [];
    if (created > 0) parts.push(`新增 ${created} 个知识点`);
    if (updated > 0) parts.push(`更新 ${updated} 个`);
    return parts.length ? `已完成：${parts.join("，")}` : "已完成：知识点已同步";
  }
  if (job.kind === "video_export") {
    const pages = typeof res.page_count === "number" ? res.page_count : 0;
    const secs = typeof res.duration_seconds === "number" ? res.duration_seconds : 0;
    const mins = Math.floor(Math.max(0, secs) / 60);
    const rem = Math.max(0, secs) % 60;
    const dur = mins > 0 ? `${mins} 分 ${rem} 秒` : `${rem} 秒`;
    return pages > 0 ? `已完成：已合成 ${pages} 页讲解视频（时长 ${dur}）` : "已完成：讲解视频已合成";
  }
  return "任务已完成";
}

function summaryForEndedJob(job: CourseStudioJob): string {
  const verb = job.status === "cancelled" ? "取消" : job.status === "failed" ? "失败" : "中断";
  const res = job.result ?? {};
  const created = typeof res.created === "number" ? res.created : null;
  const skipped = typeof res.skipped === "number" ? res.skipped : 0;
  if (
    job.kind === "exercises_generate"
    || job.kind === "coding_exercises_generate"
    || job.kind === "exam_fill_gaps"
  ) {
    if (created !== null) {
      if (created > 0) {
        return `${verb}前已生成并入库 ${created} 道待审题目${skipped > 0 ? `（跳过重复或无效 ${skipped} 道）` : ""}`;
      }
      return `${verb}前未入库新题目`;
    }
    if (job.progress.total > 1 && job.progress.done > 0) {
      return `${verb}前已执行 ${job.progress.done}/${job.progress.total} 批（历史任务未记录准确入库数，请以题库待审列表为准）`;
    }
    return `${verb}前未写入题目`;
  }
  const msg = job.progress.message?.trim() ?? "";
  if (!msg || msg.startsWith("正在") || msg.startsWith("已加入")) return "";
  return msg;
}

export function displayMessage(job: CourseStudioJob): string {
  if (job.kind === "inserted_pages_generate") return job.progress.message;
  if (job.status === "done") return summaryForDoneJob(job);
  if (job.status === "failed" || job.status === "interrupted" || job.status === "cancelled") {
    return summaryForEndedJob(job);
  }
  const msg = job.progress.message?.trim() ?? "";
  const created = typeof job.result?.created === "number" ? job.result.created : 0;
  if (
    (job.kind === "exercises_generate"
      || job.kind === "coding_exercises_generate"
      || job.kind === "exam_fill_gaps")
    && created > 0
    && !msg.includes("已入库")
  ) {
    return msg ? `${msg}（已入库 ${created} 道）` : `已入库 ${created} 道待审题目`;
  }
  return msg;
}

export function outstandingJob(job: CourseStudioJob) {
  return !job.retried && ["queued", "running", "failed", "interrupted"].includes(job.status);
}

export function studioJobRetried(job: CourseStudioJob) {
  return job.retried && (job.status === "failed" || job.status === "interrupted");
}

export function StudioJobActions({ job, courseId, refresh }: {
  job: CourseStudioJob; courseId: number; refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const active = job.status === "running" || job.status === "queued";
  if (!active && (job.retried || (job.status !== "failed" && job.status !== "interrupted"))) return null;

  async function act(command: "cancelJob" | "retryJob") {
    if (busy) return;
    setBusy(true);
    try {
      await courseStudioApi[command](courseId, job.id);
      setConfirm(false);
    } catch (error) {
      toast.add({ title: errorMessage(error), type: "error" });
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return active
    ? <Button size="xs" variant="outline" disabled={busy || job.cancel_requested} onClick={() => void act("cancelJob")}>
        <Square />{job.cancel_requested ? "正在取消…" : "取消"}
      </Button>
    : <>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => setConfirm(true)}><RotateCcw />重试</Button>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void act("cancelJob")}><Square/>取消任务</Button>
        <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
          <DialogContent><DialogHeader><DialogTitle>重试{KIND_LABELS[job.kind] ?? "生成任务"}？</DialogTitle>
            <DialogDescription>将按原配置重新生成，可能产生模型费用。已生成的内容会保留。</DialogDescription>
          </DialogHeader><DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>返回</Button>
            <Button disabled={busy} onClick={() => void act("retryJob")}>确认重试</Button>
          </DialogFooter></DialogContent>
        </Dialog>
      </>;
}

export function StudioJobList({ jobs, courseId, refresh }: {
  jobs: CourseStudioJob[]; courseId: number; refresh: () => void;
}) {
  if (!jobs.length) return null;
  return (
    <section className="inspector-section" aria-label="AI 创作任务">
      <ul className="space-y-1.5 text-xs">
        {jobs.map((job) => {
          const active = job.status === "queued" || job.status === "running";
          const done = job.status === "done";
          const pct =
            job.progress.total > 0
              ? Math.min(100, Math.round((100 * job.progress.done) / job.progress.total))
              : null;
          const message = displayMessage(job);
          return (
            <li
              key={job.id}
              className="rounded-md border bg-background px-3 py-2 space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  {active ? (
                    <Loader2 size={14} className="shrink-0 animate-spin text-primary" />
                  ) : done ? (
                    <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                  ) : null}
                  <strong className="whitespace-nowrap text-xs font-medium">{KIND_LABELS[job.kind] ?? job.kind}</strong>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge
                    variant={job.status === "failed" ? "destructive" : active ? "default" : "outline"}
                    className={
                      done
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : undefined
                    }
                  >
                    {active && job.cancel_requested ? "正在取消" : STATUS_LABELS[job.status] ?? job.status}
                  </Badge>
                  <StudioJobActions job={job} courseId={courseId} refresh={refresh} />
                </div>
              </div>
              {message && <p className="break-words text-muted-foreground leading-relaxed">{message}</p>}
              {!active && Array.isArray(job.result?.failures) && job.result.failures.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-800">
                  {(job.result.failures as unknown[]).slice(0, 3).map((item, idx) => (
                    <li key={idx} className="break-words">
                      {String(item)}
                    </li>
                  ))}
                </ul>
              )}
              {pct !== null && active && (
                <progress aria-label="AI 任务进度" max={100} value={pct} className="w-full h-1.5" />
              )}
              {job.error && <p className="text-destructive">{job.error}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
