import { useState } from "react";
import { ArrowRight, ClipboardList, Files, LoaderCircle, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/common";
import { toast } from "@/components/ui/toast";
import { authoringApi, type AuthoringSummary } from "@/lib/authoring-api";
import { newId } from "@/lib/id";
import { errorMessage } from "@/lib/api";
import { isActive, originLabels, partialDraftProgress } from "./plan";
import { Confirm } from "./confirm";
import { Pager } from "./question";
import "./inbox.css";

type Props = {
  courseId: number;
  tab: "review" | "jobs";
  queue: { jobs: AuthoringSummary[]; error: string; refresh: () => void };
  resume: (id: string) => void;
  close: () => void;
};

function actionFor(job: AuthoringSummary) {
  if (job.status === "done") return job.origin === "lesson" ? "插入课件" : "继续配题";
  if (job.review) return "继续审题";
  if (isActive(job)) return "出题与审题";
  if (job.failed) return "查看失败题";
  return job.total ? "继续出题" : "继续配题";
}

function labelFor(job: AuthoringSummary) {
  if (!job.total) return "配题草稿";
  if (job.status === "done") return job.approved + " 题已入库";
  if (isActive(job)) return "已生成 " + job.completed + " / " + job.total + " 题" +
    (job.review > job.checked ? " · " + (job.review - job.checked) + " 题可审" : "");
  if (job.review) return "待审 " + job.review + " 题" + (job.checked ? " · 已检查 " + job.checked + " 题" : "");
  return partialDraftProgress(job) ?? "共 " + job.total + " 题";
}

export default function InboxList({ courseId, tab, queue, close, resume }: Props) {
  const [page, setPage] = useState(0);
  const [removing, ask] = useState<AuthoringSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const items = queue.jobs.filter(job => tab === "review" ? job.review > 0 : !job.review || isActive(job));
  const current = Math.min(page, Math.max(0, Math.ceil(items.length / 10) - 1));

  async function discard(job: AuthoringSummary) {
    setBusy(true);
    try {
      const task = job.status === "done" ? await authoringApi.detail(courseId, job.id) : null;
      await authoringApi.act(courseId, job.id, {
        action: task ? "save" : "cancel", request_id: newId("cancel"), slots: [], expected_revision: job.revision,
        ...(task ? { context: { ...task.context, pending_return: false } } : {}),
      });
      toast.add({ title: "出题任务已结束，已入库的题目已保留", type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusy(false);
      ask(null);
      queue.refresh();
    }
  }

  if (queue.error) return <div className="space-y-2"><ErrorNotice message={queue.error} />
    <Button size="sm" variant="outline" onClick={queue.refresh}>重新读取出题任务</Button></div>;
  if (!items.length) return tab === "jobs" ? <p className="wf-meta mb-4">当前没有未完成的出题任务。</p> : null;
  const name = tab === "review" ? "待审题目批次" : "出题任务";
  return <div className="wi-pane mb-4">
    <div className="wi-list">
      <section className="wi-section" aria-label={name}>
        <h3>{name}<span>{items.length}</span></h3>
        <ul className="wi-rows">{items.slice(current * 10, current * 10 + 10).map(job => {
          const Icon = isActive(job) ? LoaderCircle : job.review ? ClipboardList : Files;
          return <li key={job.id}>
            <span className="wi-symbol" data-kind={isActive(job) ? "running" : job.review ? "review" : "task"}>
              <Icon size={17} aria-hidden />
            </span>
            <div className="wi-summary">
              <h4>{job.title}</h4>
              <div className="wi-info">
                <span>{originLabels[job.origin]}</span>
                <span>{labelFor(job)}</span>
                {!!job.failed && <span className="wi-risk"><TriangleAlert size={13} />{job.failed} 题失败</span>}
                <time dateTime={job.created_at}>{new Date(job.created_at).toLocaleString("zh-CN", {
                  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
                })}</time>
              </div>
              {isActive(job) && <progress aria-label={job.title + " 生成进度"} max={Math.max(1, job.total)}
                value={job.completed} />}
            </div>
            <div className="wi-actions">
              <Button size="sm" className="text-muted-foreground" variant="ghost" onClick={() => ask(job)}>
                {job.status === "done" ? "结束" : "放弃"}
              </Button>
              <Button size="sm" variant={job.review ? "default" : "outline"} onClick={() => { close(); resume(job.id); }}>
                {actionFor(job)}<ArrowRight />
              </Button>
            </div>
          </li>;
        })}</ul>
        <Pager page={current} set={setPage} count={items.length} />
      </section>
    </div>
    {removing && <Confirm title="结束这次出题？" label="结束任务" destructive busy={busy}
      cancel={() => ask(null)} onConfirm={() => void discard(removing)}>
      「{removing.title}」将从待处理清单中移除。尚未开始的题目会停止生成，已入库的题目会保留。
    </Confirm>}
  </div>;
}
