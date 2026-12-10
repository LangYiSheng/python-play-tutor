import { useEffect, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowUpRight, CheckCircle2, CircleAlert, Clock, Eye,
  Headphones, History, NotebookPen, RefreshCw, Settings, XCircle,
} from 'lucide-react';
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { PageHeader, ErrorNotice, Pager, ListEmpty } from '@/components/common';
import { MetricsRowSkeleton, TableSkeleton } from '@/components/skeletons';
import { ManagementTable } from "@/components/management-table";
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/select-field';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { NarrationReview } from '@/features/materials/narration/review';
import { NarrationPlayer } from '@/features/materials/narration/player';
import { api, errorMessage } from '@/lib/api';
import { useDebouncedQuery } from '@/lib/use-debounced-query';
import { useVisibilityPoll } from '@/lib/use-visibility-poll';
import { formatTaskDuration, StudioTaskDetail, type StudioTaskRow } from "@/features/synthesis/studio-task-detail";
import { displayMessage, KIND_LABELS, STATUS_LABELS, StudioJobActions, studioJobRetried } from "@/features/content-workspace/studio-job-list";
import { formatTimestamp } from '@/lib/time';
import { TaskButtons, useTaskCommands } from '@/features/content-workspace/task-queue';
import { stageTitle, taskFailed, taskPercent, taskStage, taskStatus, taskTitle, taskWork, type TaskSnapshot } from '@/features/content-workspace/task-presentation';
import '@/features/content-workspace/inspector-content.css';
import '@/features/synthesis/synthesis.css';

type Task = TaskSnapshot & {
  source?: "narration";
  course_id?: number;
  course_name?: string;
  id: number; material_id: number; title: string; material_kind: string; kind: string; status: string;
  requested_by: string; scope: string; material_available: boolean;
  done: number; total: number; message: string; started_at: string | null; finished_at: string | null;
  failed: { page_no: number; error?: string }[]; retryable: boolean; retry_note: string;
};
type Overview = { items: (Task | StudioTaskRow)[]; total: number; counts: Record<string, number> };
const statuses: Record<string, string> = { running: '处理中', done: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消', cancelling: '正在取消' };

function formatTime(value: string | null) {
  if (!value) return '—';
  try {
    return formatTimestamp(value);
  } catch {
    return new Date(value).toLocaleString('zh-CN');
  }
}

function isRunCompleted(job: Task, percent: number | null): boolean {
  if (taskFailed(job)) return false;
  if (job.status === 'done' || job.status === 'succeeded') return true;
  const active = job.queued || job.status === 'running' || job.status === 'cancelling';
  const stopped = job.status === 'failed' || job.status === 'interrupted' || job.status === 'cancelled';
  return percent === 100 && !active && !stopped;
}

function runStatusLabel(job: Task): string {
  if (job.status === 'succeeded') return job.failed?.length ? '部分失败' : '已完成';
  return taskStatus(job);
}

function runWorkSummary(job: Task): string {
  const stageCount = job.stages?.length ?? 0;
  if (stageCount > 1) {
    const completed = isRunCompleted(job, taskPercent(job));
    if (completed) {
      return `已执行 ${stageCount} / ${stageCount} 步`;
    }
    if (job.progress_unit === 'steps' || job.stage === 'done') {
      const cursor = job.stages!.indexOf(job.stage);
      let doneSteps: number;
      if (job.queued) {
        doneSteps = 0;
      } else if (cursor >= 0) {
        const active = job.status === 'running' || job.status === 'cancelling';
        const currentStepFinished = active && job.total > 0 && job.done >= job.total;
        doneSteps = Math.min(stageCount, cursor + (currentStepFinished ? 1 : 0));
      } else if (job.stage === 'done') {
        doneSteps = stageCount;
      } else {
        doneSteps = Math.max(0, Math.min(stageCount, job.done));
      }
      return `已执行 ${doneSteps} / ${stageCount} 步`;
    }
  }
  return taskWork(job);
}

function statusTone(item: Task): 'active' | 'danger' | 'warn' | 'ok' | 'muted' {
  if (item.retried || item.superseded) return 'muted';
  if (item.status === 'failed') return 'danger';
  if (item.status === 'interrupted' || item.status === 'cancelling') return 'warn';
  if (item.status === 'cancelled') return 'muted';
  if (item.status === 'done' || item.status === 'succeeded') return item.failed?.length ? 'warn' : 'ok';
  return 'active';
}

export type SynthesisProps = {
  courseId?: number;
  embedded?: boolean;
  refreshToken?: number;
  onLiveStatusChange?: (status: { updatedAt: string; refreshing: boolean }) => void;
  onOpenCourse?: (courseId: number) => void;
  onOpenSettings?: () => void;
};

export function Synthesis({
  courseId,
  embedded = false,
  refreshToken = 0,
  onLiveStatusChange,
  onOpenCourse,
  onOpenSettings,
}: SynthesisProps) {
  return (
    <SynthesisPage
      key={courseId ?? 'global'}
      courseId={courseId}
      embedded={embedded}
      refreshToken={refreshToken}
      onLiveStatusChange={onLiveStatusChange}
      onOpenCourse={onOpenCourse}
      onOpenSettings={onOpenSettings}
    />
  );
}

function compactStudioMessage(job: StudioTaskRow["job"], statusLabel: string): string {
  const message = displayMessage(job);
  if (job.status === "done" && statusLabel === "已完成") {
    const stripped = message.replace(/^已完成[：:]\s*/, "").trim();
    if (stripped) return stripped;
  }
  return message;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function SynthesisPage({
  courseId,
  embedded = false,
  refreshToken = 0,
  onLiveStatusChange,
  onOpenCourse,
  onOpenSettings,
}: SynthesisProps) {
  const [query, setQuery] = useState(''), [status, setStatus] = useState('all');
  const [view, setView] = useState('running');
  const [page, setPage] = useState(1), [size, setSize] = useState(DEFAULT_PAGE_SIZE), [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<Overview>(), [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false), [updatedAt, setUpdatedAt] = useState('');
  const [review, setReview] = useState<Task>(), [listen, setListen] = useState<Task>(), [selected, setSelected] = useState<Task>();
  const [selectedStudio, setSelectedStudio] = useState<StudioTaskRow>();
  const commands = useTaskCommands(courseId, () => setRefresh(n => n + 1));
  const firstLoad = useRef(true);
  const queryDebounce = useDebouncedQuery(query, { scopeKey: courseId ?? 'global' });
  const committedQuery = queryDebounce.committed;
  const [prevCommittedQuery, setPrevCommittedQuery] = useState(committedQuery);
  let effectivePage = page;
  if (prevCommittedQuery !== committedQuery) {
    setPrevCommittedQuery(committedQuery);
    if (page !== 1) setPage(1);
    effectivePage = 1;
  }

  useVisibilityPoll(
    async (signal) => {
      setRefreshing(true);
      try {
        const params = new URLSearchParams({
          query: committedQuery,
          status,
          view,
          page: String(effectivePage),
          size: String(size),
        });
        const base = courseId === undefined ? '/admin/synthesis' : `/teacher/courses/${courseId}/synthesis`;
        const result = await api.get<Overview>(`${base}?${params}`, signal);
        if (!signal.aborted) {
          const maxPage = Math.max(1, Math.ceil((result.total || 0) / size));
          if (effectivePage > maxPage) {
            setError('');
            setPage(maxPage);
            return false;
          }
          setData(result);
          setError('');
          setUpdatedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
          firstLoad.current = false;
          if (view === 'history' && (result.counts.running ?? 0) === 0) {
            return false;
          }
        }
        return true;
      } catch (e) {
        if (!signal.aborted && !isAbortError(e)) setError(errorMessage(e));
        throw e;
      } finally {
        if (!signal.aborted) {
          setRefreshing(false);
        }
      }
    },
    {
      enabled: true,
      intervalMs: 5000,
      scopeKey: `${courseId ?? 'global'}|${committedQuery}|${status}|${view}|${effectivePage}|${size}|${refresh}|${refreshToken}`,
    },
  );

  useEffect(() => {
    onLiveStatusChange?.({
      updatedAt,
      refreshing: refreshing && !firstLoad.current,
    });
  }, [onLiveStatusChange, updatedAt, refreshing]);

  function focusFilter(nextView: 'running' | 'history', nextStatus: string) {
    setView(nextView);
    setStatus(nextStatus);
    setPage(1);
  }

  const runningCount = data?.counts.running ?? 0;
  const failedCount = data?.counts.failed ?? 0;
  const interruptedCount = data?.counts.interrupted ?? 0;
  const doneCount = data?.counts.done ?? 0;
  const hasAlerts = failedCount > 0 || interruptedCount > 0;

  return <>
    {!embedded && (
      <PageHeader title="任务管理">
        {updatedAt && <span className="synthesis-live-meta" aria-live="polite">
          <span className="synthesis-live-dot" aria-hidden="true" />
          上次更新 {updatedAt}
        </span>}
        <Button variant="outline" onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw className={refreshing && !firstLoad.current ? 'animate-spin' : ''} />刷新
        </Button>
      </PageHeader>
    )}
    <ErrorNotice message={error} />{commands.feedback}
    {!data && !error && <div className="mb-4"><MetricsRowSkeleton embedded /></div>}
    {data && <div className="synthesis-metrics" role="group" aria-label="生成任务总览">
      <button type="button" className="synthesis-metric" data-tone={runningCount > 0 ? 'active' : 'neutral'}
        aria-pressed={view === 'running'} onClick={() => focusFilter('running', 'all')}>
        <span className="synthesis-metric-label"><Activity size={14} aria-hidden="true" />正在执行</span>
        <strong>{runningCount}</strong>
      </button>
      <button type="button" className="synthesis-metric" data-tone={failedCount > 0 ? 'danger' : 'neutral'}
        aria-pressed={view === 'history' && status === 'failed'} onClick={() => focusFilter('history', 'failed')}>
        <span className="synthesis-metric-label"><XCircle size={14} aria-hidden="true" />执行失败</span>
        <strong>{failedCount}</strong>
      </button>
      <button type="button" className="synthesis-metric" data-tone={interruptedCount > 0 ? 'warn' : 'neutral'}
        aria-pressed={view === 'history' && status === 'interrupted'} onClick={() => focusFilter('history', 'interrupted')}>
        <span className="synthesis-metric-label"><AlertTriangle size={14} aria-hidden="true" />中断待核查</span>
        <strong>{interruptedCount}</strong>
      </button>
      <button type="button" className="synthesis-metric" data-tone={doneCount > 0 ? 'ok' : 'neutral'}
        aria-pressed={view === 'history' && status === 'done'} onClick={() => focusFilter('history', 'done')}>
        <span className="synthesis-metric-label"><CheckCircle2 size={14} aria-hidden="true" />已完成</span>
        <strong>{doneCount}</strong>
      </button>
    </div>}
    {data && hasAlerts && <div className="synthesis-alert" data-tone={failedCount > 0 ? 'danger' : 'warn'} role="status">
      <div className="synthesis-alert-text">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>
          {[failedCount ? `${failedCount} 条任务执行失败` : '', interruptedCount ? `${interruptedCount} 条任务中断待核查` : ''].filter(Boolean).join('，')}。
          {courseId === undefined ? '可进入对应课程处理。' : '可查看任务详情、重试或取消失败任务。'}
        </span>
      </div>
      <div className="synthesis-alert-actions">
        {failedCount > 0 && !(view === 'history' && status === 'failed') && (
          <Button type="button" size="sm" variant="outline" onClick={() => focusFilter('history', 'failed')}>查看失败任务</Button>
        )}
        {interruptedCount > 0 && !(view === 'history' && status === 'interrupted') && (
          <Button type="button" size="sm" variant="outline" onClick={() => focusFilter('history', 'interrupted')}>查看待核查</Button>
        )}
        {courseId === undefined && onOpenSettings && (
          <Button type="button" size="sm" variant="outline" onClick={onOpenSettings}><Settings />模型与语音设置</Button>
        )}
      </div>
    </div>}
    <Tabs value={view} onValueChange={v => { setView(v as string); setStatus('all'); setPage(1); }} className="mb-4">
      <TabsList>
        <TabsTrigger value="running"><Activity />正在执行{data ? `（${data.counts.running}）` : ''}</TabsTrigger>
        <TabsTrigger value="history"><History />历史记录</TabsTrigger>
      </TabsList>
    </Tabs>
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Input
        className="max-w-sm"
        aria-label="搜索任务或资料名称"
        placeholder="搜索任务或资料名称"
        value={query}
        {...queryDebounce.compositionProps}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            queryDebounce.flush();
          }
        }}
        onChange={e => setQuery(e.target.value)}
      />
      {view === 'history' && <SelectField aria-label="任务状态" value={status} onValueChange={v => { setStatus(v); setPage(1); }}>
        <option value="all">全部状态</option>{Object.entries(statuses).filter(([key]) => key !== 'running' && key !== 'cancelling').map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </SelectField>}
      <span id="synthesis-columns-0" className="ml-auto" />
    </div>
    {!data ? !error && <TableSkeleton /> : <div>
      {data.items.length > 0 && <ManagementTable toolsId="synthesis-columns-0" pageSize={{value:size,total:data.total,change:v => {setSize(v);setPage(1);}}}><TableHeader><TableRow><TableHead>任务 / 内容</TableHead><TableHead>类型 / 范围</TableHead><TableHead>状态 / 进度</TableHead><TableHead>执行时间</TableHead><TableHead className="text-right">操作</TableHead></TableRow></TableHeader>
        <TableBody>{data.items.map(item => {
          if (item.source === "studio") {
            const { job } = item;
            const active = job.status === "running" || job.status === "queued";
            const retried = studioJobRetried(job);
            const tone = retried ? "muted" : active ? "active" : job.status === "failed" ? "danger" : job.status === "done" ? "ok" : "muted";
            const status = retried ? "已重试" : job.cancel_requested && active ? "正在取消" : STATUS_LABELS[job.status] ?? job.status;
            return <TableRow key={job.id}>
              <TableCell><span className="font-medium">{item.title}</span>
                <div className="hint">{courseId === undefined ? item.course_name : "AI 创作"}</div></TableCell>
              <TableCell>{KIND_LABELS[job.kind] ?? job.kind}<div className="hint">{item.requested_by}</div></TableCell>
              <TableCell className="max-w-72 whitespace-normal"><span className="synthesis-pill" data-tone={tone}>{status}</span>
                {active && job.progress.total > 0 && <progress className="synthesis-progress" aria-label="AI 任务进度" max={job.progress.total} value={job.progress.done} />}
                <div className="hint">{compactStudioMessage(job, status)}</div>{job.error && <p className={retried ? "hint" : "text-destructive"}>{job.error}</p>}
                {Array.isArray(job.result?.failures) && job.result.failures.length > 0 && <details><summary>查看失败明细</summary>
                  <ul>{job.result.failures.map((failure, index) => <li key={index}>{String(failure)}</li>)}</ul></details>}
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">提交：{formatTime(job.created_at)}
                {job.finished_at && <div>结束：{formatTime(job.finished_at)}</div>}</TableCell>
              <TableCell><div className="flex flex-wrap justify-end gap-1">
                <Button variant="ghost" size="sm" onClick={() => setSelectedStudio(item)}><Eye/>任务详情</Button>
                {courseId !== undefined
                ? <StudioJobActions job={job} courseId={courseId} refresh={() => setRefresh(n => n + 1)} />
                : onOpenCourse && <Button size="sm" variant="ghost" onClick={() => onOpenCourse(job.course_instance_id)}><ArrowUpRight />进入课程</Button>}</div></TableCell>
            </TableRow>;
          }
          const percent = taskPercent(item);
          const failed = taskFailed(item);
          const superseded = item.retried || item.superseded;
          const diagnostic = item.diagnostic || item.message;
          const duration = formatTaskDuration(item.started_at, item.finished_at);
          const workSummary = runWorkSummary(item);
          return <TableRow key={item.id}>
            <TableCell>
              <span className="font-medium">{item.title}</span>
              <div className="hint">{item.material_kind === 'pdf' ? 'PDF' : '演示文稿'}{courseId === undefined && item.course_name && ` · ${item.course_name}`}</div>
            </TableCell>
            <TableCell>
              {taskTitle(item)}
              <div className="hint">{item.scope}</div>
              <div className="hint">任务 #{item.id} · {item.requested_by}</div>
            </TableCell>
            <TableCell className="max-w-72 whitespace-normal">
              <div className="flex flex-wrap items-center gap-2">
                <span className="synthesis-pill" data-tone={statusTone(item)}>{runStatusLabel(item)}</span>
                {percent !== null && <span className="text-xs font-medium tabular-nums">{percent}%</span>}
              </div>
              {percent !== null && (item.status === 'running' || item.status === 'cancelling' || failed) && (
                <progress className="synthesis-progress" data-failed={failed} max={100} value={percent} aria-label={`${item.title}进度`} />
              )}
              <div className="hint mt-1">{taskStage(item)}{workSummary && ' · ' + workSummary}</div>
              {(failed || superseded) && diagnostic && <p className={superseded ? "hint mt-1" : "synthesis-diagnostic"}>{diagnostic}</p>}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              <div>开始：{formatTime(item.started_at)}</div>
              <div>结束：{formatTime(item.finished_at)}</div>
              {duration && <div className="synthesis-duration" data-slow={duration.slow}><Clock size={12} aria-hidden="true" />{duration.text}</div>}
            </TableCell>
            <TableCell><div className="flex flex-wrap justify-end gap-1">
              <Button variant="ghost" size="sm" onClick={() => setSelected(item)}><Eye/>任务详情</Button>
              {courseId === undefined && onOpenCourse && item.course_id !== undefined && (
                <Button variant="ghost" size="sm" onClick={() => onOpenCourse(item.course_id!)}><ArrowUpRight />进入课程</Button>
              )}
              {courseId !== undefined && <>
                <Button variant="ghost" size="sm" disabled={item.material_available === false} onClick={() => setReview(item)}><NotebookPen />打开课件审校</Button>
                {item.kind === 'audio' && <Button variant="ghost" size="sm" disabled={item.material_available === false} onClick={() => setListen(item)}><Headphones />试听</Button>}
                <TaskButtons job={item} material={item.title} request={commands.request} variant="ghost"/>
              </>}
            </div></TableCell>
          </TableRow>;
        })}</TableBody>
      </ManagementTable>}
      {!data.items.length && <div className="surface"><ListEmpty title={view === "running" ? "没有进行中的任务" : "暂无执行记录"} filtered={Boolean(query.trim()) || Boolean(committedQuery.trim()) || status !== "all"} reset={() => { setQuery(""); queryDebounce.flush(""); setStatus("all"); setPage(1); }} /></div>}
      <Pager total={data.total} page={effectivePage} size={size} onPage={setPage} onSize={v => { setSize(v); setPage(1); }} />
    </div>}
    <p className="hint mt-3">
      {view === 'history' && data !== undefined && runningCount === 0
        ? '当前无运行中任务，已暂停自动轮询；可随时点击「刷新」获取最新记录。'
        : '每 5 秒自动更新执行状态。'}
    </p>
    {courseId !== undefined && review && <NarrationReview courseId={courseId} materialId={review.material_id} title={review.title} onClose={() => { setReview(undefined); setRefresh(n => n + 1); }} />}
    {courseId !== undefined && listen && <NarrationPlayer courseId={courseId} materialId={listen.material_id} title={listen.title} onClose={() => setListen(undefined)} />}
    {selectedStudio && (
      <StudioTaskDetail
        key={selectedStudio.job.id}
        row={selectedStudio}
        onOpenCourse={courseId === undefined ? onOpenCourse : undefined}
        close={() => setSelectedStudio(undefined)}
      />
    )}
    {selected && <RunDetailDialog key={selected.id} task={selected} courseId={courseId}
      onRequest={courseId !== undefined ? command => { setSelected(undefined); commands.request(command); } : undefined}
      onReview={courseId !== undefined ? (item => { setSelected(undefined); setReview(item); }) : undefined}
      onListen={courseId !== undefined ? (item => { setSelected(undefined); setListen(item); }) : undefined}
      onOpenCourse={courseId === undefined ? onOpenCourse : undefined}
      close={() => setSelected(undefined)}/>}
  </>;
}

function RunDetailDialog({task, courseId, onRequest, onReview, onListen, onOpenCourse, close}: {
  task: Task;
  courseId?: number;
  onRequest?: ReturnType<typeof useTaskCommands>['request'];
  onReview?: (item: Task) => void;
  onListen?: (item: Task) => void;
  onOpenCourse?: (courseId: number) => void;
  close: () => void;
}) {
  const [detail, setDetail] = useState(task), [error, setError] = useState('');
  useVisibilityPoll(
    async (signal) => {
      try {
        const base = courseId === undefined ? '/admin/synthesis' : `/teacher/courses/${courseId}/synthesis`;
        const row = await api.get<Task>(`${base}/runs/${task.id}`, signal);
        if (signal.aborted) return false;
        setDetail(row);
        setError('');
        return row.status === 'running' || row.status === 'cancelling';
      } catch (cause) {
        if (!signal.aborted && !isAbortError(cause)) setError(errorMessage(cause));
        throw cause;
      }
    },
    {
      enabled: true,
      intervalMs: 4000,
      scopeKey: `${courseId ?? 'global'}:${task.id}`,
    },
  );
  const duration = formatTaskDuration(detail.started_at, detail.finished_at);
  const failed = taskFailed(detail);
  const rawPercent = taskPercent(detail);
  const completed = isRunCompleted(detail, rawPercent);
  const stageCount = detail.stages?.length ?? 0;
  const percent = rawPercent === null && completed && stageCount > 1 ? 100 : rawPercent;
  const active = detail.queued || detail.status === 'running' || detail.status === 'cancelling';
  const stopped = detail.status === 'failed' || detail.status === 'interrupted' || detail.status === 'cancelled';
  const work = runWorkSummary(detail);
  const statusLabel = runStatusLabel(detail);
  const stageCursor = detail.stages?.indexOf(detail.stage) ?? -1;
  const stagePrefix =
    detail.kind === 'pipeline' && detail.stage_index && detail.stage_total
      ? `阶段 ${detail.stage_index}/${detail.stage_total} · `
      : detail.kind === 'pipeline' && stageCount > 1 && completed
        ? `阶段 ${stageCount}/${stageCount} · `
        : '';
  const hasTaskButtons = Boolean(
    onRequest &&
      ((detail.cancellable && (detail.run_id || detail.started_at)) ||
        (detail.retryable && detail.started_at)),
  );
  const hasBodyActions = Boolean(onReview || (onListen && detail.kind === 'audio') || hasTaskButtons);

  function stageState(index: number) {
    if (detail.status === 'done' || detail.status === 'succeeded' || (stageCursor >= 0 && index < stageCursor)) {
      return '已完成';
    }
    if (stageCursor === index && !detail.queued) return statusLabel;
    if (detail.queued) return '等待执行';
    if (stageCursor < 0 && stopped) return '未记录';
    return stopped ? '未执行' : '等待执行';
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="synthesis-detail"><DialogHeader>
      <DialogTitle>任务详情 · {taskTitle(detail)}</DialogTitle>
      <DialogDescription>{detail.title} · 任务 #{detail.id}{courseId === undefined && detail.course_name ? ` · ${detail.course_name}` : ''}</DialogDescription>
    </DialogHeader>
      <div className="synthesis-detail-body">
        <ErrorNotice message={error}/>
        <dl className="synthesis-detail-facts">
          <div><dt>处理范围</dt><dd>{detail.scope}</dd></div>
          <div><dt>发起人</dt><dd>{detail.requested_by}</dd></div>
          <div><dt>开始时间</dt><dd>{detail.started_at ? formatTime(detail.started_at) : '未记录'}</dd></div>
          {detail.finished_at && <div><dt>结束时间</dt><dd>{formatTime(detail.finished_at)}</dd></div>}
          {duration && <div><dt>执行耗时</dt><dd>{detail.finished_at ? duration.elapsed : duration.text}</dd></div>}
        </dl>
        <section className="inspector-section inspector-task" data-failed={failed}>
          <h3>
            执行进度{' '}
            <span
              className={
                completed
                  ? 'inspector-status bg-emerald-50! text-emerald-700! dark:bg-emerald-950/50! dark:text-emerald-300!'
                  : 'inspector-status'
              }
            >
              {failed && <CircleAlert size={13} />} {statusLabel}
            </span>
          </h3>
          <div className="inspector-task-progress">
            <div>
              <span>{stagePrefix}{taskStage(detail)}</span>
              <strong className={completed ? 'text-emerald-700! dark:text-emerald-400!' : undefined}>
                {percent === null ? (active ? '进度待更新' : '未记录百分比') : `${percent}%`}
              </strong>
            </div>
            {percent !== null && (
              <div
                role="progressbar"
                aria-label="任务进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                data-status={completed ? 'done' : failed ? 'failed' : 'running'}
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  data-slot="progress-indicator"
                  className={
                    failed
                      ? 'h-full rounded-full bg-destructive transition-[width] duration-200'
                      : completed
                        ? 'h-full rounded-full bg-emerald-600 transition-[width] duration-200'
                        : 'h-full rounded-full bg-primary transition-[width] duration-200'
                  }
                  style={{ width: `${percent}%` }}
                />
              </div>
            )}
            {work && <small className="inspector-work">{work}</small>}
          </div>
          {detail.stages?.length ? (
            <ol aria-label="本次任务阶段" className="inspector-stages">
              {detail.stages.map((stage, index) => {
                const stateText = stageState(index);
                const stageDone = stateText === '已完成';
                return (
                  <li
                    key={stage}
                    aria-current={index === stageCursor ? 'step' : undefined}
                    className={stageDone ? 'border-emerald-500/60!' : undefined}
                  >
                    <span>{index + 1}. {stageTitle(stage)}</span>
                    <small className={stageDone ? 'text-emerald-700! dark:text-emerald-400!' : undefined}>
                      {stateText}
                    </small>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {(detail.position || stopped) && (
            <p className="inspector-meta">
              {stopped ? '停止位置' : '执行位置'} · {detail.position || (detail.stage || detail.kind !== 'pipeline' ? taskStage(detail) : '尚未记录具体阶段')}
            </p>
          )}
          {(detail.diagnostic || detail.message) && (
            <p className={completed ? 'inspector-job-message text-muted-foreground!' : 'inspector-job-message'}>
              {detail.diagnostic || detail.message}
            </p>
          )}
          {Boolean(detail.failed?.length) && (
            <details open>
              <summary>失败记录（{detail.failed!.length}）</summary>
              <ul>
                {detail.failed!.map((item, index) => (
                  <li key={index}>{item.page_no ? `第 ${item.page_no} 页 · ` : ''}{item.error || '处理失败'}</li>
                ))}
              </ul>
            </details>
          )}
          {detail.retry_note && !detail.retryable && !detail.cancellable && (
            <p className="inspector-meta">{detail.retry_note}</p>
          )}
          {hasBodyActions && (
            <div className="inspector-task-actions">
              {onReview && <Button variant="outline" size="sm" disabled={detail.material_available === false} onClick={() => onReview(detail)}><NotebookPen />打开课件审校</Button>}
              {onListen && detail.kind === 'audio' && <Button variant="outline" size="sm" disabled={detail.material_available === false} onClick={() => onListen(detail)}><Headphones />试听</Button>}
              {onRequest && <TaskButtons job={detail} material={detail.title} request={onRequest} />}
            </div>
          )}
        </section>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>关闭详情</Button>
        {onOpenCourse && detail.course_id !== undefined && (
          <Button onClick={() => { close(); onOpenCourse(detail.course_id!); }}>
            <ArrowUpRight />
            进入课程处理
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
