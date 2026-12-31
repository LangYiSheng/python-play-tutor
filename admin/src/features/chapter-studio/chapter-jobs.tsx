import { ClipboardList, LoaderCircle, TriangleAlert } from "lucide-react";
import type { AuthoringSummary } from "@/lib/authoring-api";
import { isActive, originLabels, partialDraftProgress } from "../authoring/plan";
import { Button } from "@/components/ui/button";

export function ChapterJobs({jobs, resume}: {jobs: AuthoringSummary[]; resume?: (id: string) => void}) {
  if (!resume || !jobs.length) return null;
  return <div className="divide-y rounded-xl border bg-card" aria-label="本章出题进度">
    {jobs.map(job => {
      const running = isActive(job);
      const partial = partialDraftProgress(job);
      const action = running ? "出题与审题" : job.review ? "继续审题" : job.failed ? "查看未完成" :
        job.status === "draft" && job.total ? "继续出题" :
        job.origin === "lesson" ? "继续插入" : "继续配题";
      const status = running ? job.status === "queued" ? "排队中" : "生成与验题中" :
        job.review ? job.review + " 题待审" : job.failed ? "待处理" : "待确认";
      return <div key={job.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        {running ? <LoaderCircle className="size-4 animate-spin text-muted-foreground"/> :
          job.failed ? <TriangleAlert className="size-4 text-amber-700" /> : <ClipboardList className="size-4" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium" title={job.title}>{job.title}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span>{originLabels[job.origin]}</span>
            {partial ? <span className="tabular-nums">{partial}</span> : <>
              <span>{status}</span>
              <span className="tabular-nums">已完成 {job.completed} / {job.total} 题</span>
            </>}
            {running && job.review > job.checked && <span>{job.review - job.checked} 题可审</span>}
            {!!job.retrying && <span>{job.retrying} 题重试中</span>}
            {!!job.failed && <span className="text-amber-700">{job.failed} 题未完成</span>}
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => resume(job.id)}>{action}</Button>
      </div>;
    })}
  </div>;
}
