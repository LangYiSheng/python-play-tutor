import { act, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { render } from "./render-with-toasts";
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Synthesis } from '../src/pages/synthesis';
import { api } from '../src/lib/api';

vi.mock('../src/lib/drafts', () => ({ useDraft: vi.fn() }));
vi.mock('../src/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() }, errorMessage: (e: Error) => e.message, token: () => null }));
vi.mock('../src/features/materials/narration/review', () => ({ NarrationReview: () => <div>审校对话框</div> }));
vi.mock('../src/features/materials/narration/player', () => ({ NarrationPlayer: () => <div>试听对话框</div> }));
const task = { id: 1, requested_by: '老师', scope: '第 1–2 页', material_available: true, material_id: 11, title: '变量讲义', material_kind: 'pdf', kind: 'generate', status: 'failed',
  done: 2, total: 2, message: '有一页失败', started_at: '2026-11-15T00:00:00', failed: [{ page_no: 2, error: '服务繁忙' }], retryable: true, retry_note: '' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockResolvedValue({ items: [task], total: 1, counts: { running: 0, failed: 1, interrupted: 0 } });
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
it('shows global synthesis records with their class and keeps changes in class workspaces', async () => {
  vi.mocked(api.get).mockResolvedValue({ items: [{ ...task, course_name: '一班' }], total: 1, counts: { running: 0, failed: 1, interrupted: 0 } });
  render(<Synthesis />);
  expect(await screen.findByText('PDF · 一班')).toBeVisible();
  expect(vi.mocked(api.get).mock.calls[0][0]).toContain('/admin/synthesis?');
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
});
it('loads class tasks without invoking services and requires confirmation before retry', async () => {
  vi.mocked(api.post).mockResolvedValue({ ...task, status: 'running', queued: true });
  render(<Synthesis courseId={7} />);
  await screen.findByText('变量讲义');
  expect(vi.mocked(api.get).mock.calls[0][0]).toContain('/courses/7/synthesis?');
  expect(vi.mocked(api.get).mock.calls[0][0]).toContain('view=running');
  fireEvent.click(screen.getByRole('tab', { name: '历史记录' }));
  await waitFor(() => expect(vi.mocked(api.get).mock.calls.at(-1)?.[0]).toContain('view=history'));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认重试' }));
  await screen.findByText(/已提交重试/);
  expect(api.post).toHaveBeenCalledWith('/teacher/courses/7/synthesis/11/retry', { expected_started_at: task.started_at });
  fireEvent.click(screen.getByRole('button', { name: '打开课件审校' }));
  expect(screen.getByText('审校对话框')).toBeInTheDocument();
});
it('explains the current stage and the real unit in the run detail, with audio actions only on audio runs', async () => {
  const record = { ...task, id: 9, kind: 'pipeline', stage: 'calibrate', stage_index: 2, stage_total: 4,
    stages: ['digest', 'calibrate', 'apply', 'script'],
    done: 2, total: 13, progress_unit: 'groups', position: '第 3 个窗口，课件第 9–12 页',
    diagnostic: '第 3 个窗口服务请求超时' };
  const audio = { ...task, id: 10, kind: 'audio', title: '语音批次' };
  vi.mocked(api.get).mockImplementation(async (url) => url.endsWith('/runs/9') ? record : {
    items: [record, audio], total: 2, counts: { running: 0, failed: 2, interrupted: 0 }
  });
  render(<Synthesis courseId={7} />);
  const row = (await screen.findByText('变量讲义')).closest('tr')!;
  expect(within(row).getByText('课程生成')).toBeVisible();
  expect(within(row).getByText(/已处理 2 \/ 13 个文本窗口/)).toBeVisible();
  expect(within(row).queryByRole('button', {name:'试听'})).toBeNull();
  expect(screen.getAllByRole('button', {name:'试听'})).toHaveLength(1);
  expect(within(row).getByRole('button', {name:'重试'}).className).toEqual(within(row).getByRole('button', {name:'打开课件审校'}).className);
  fireEvent.click(within(row).getByRole('button', {name:'任务详情'}));
  const popup = await screen.findByRole('dialog', {name:/任务详情 · 课程生成/});
  expect(within(popup).getByText('阶段 2/4 · 校准整理稿')).toBeVisible();
  const stages = within(popup).getByRole('list', {name: '本次任务阶段'});
  expect(within(stages).getByText('1. 梳理原文').closest('li')).toHaveTextContent('已完成');
  expect(within(stages).getByText('2. 校准整理稿').closest('li')).toHaveTextContent('执行失败');
  expect(within(stages).getByText('3. 应用校准修正').closest('li')).toHaveTextContent('未执行');
  expect(within(popup).getByText(/停止位置 · 第 3 个窗口/)).toBeVisible();
  expect(within(popup).getByText(record.diagnostic)).toBeVisible();
  expect(api.get).toHaveBeenCalledWith('/teacher/courses/7/synthesis/runs/9', expect.any(AbortSignal));
});
it('keeps refresh failures visible and aborts reads when leaving', async () => {
  const view = render(<Synthesis courseId={7} />);
  await screen.findByText('变量讲义');
  vi.mocked(api.get).mockRejectedValue(new Error('连接中断'));
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await screen.findByRole('alert');
  expect(screen.getByText('变量讲义')).toBeInTheDocument();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  const signal = vi.mocked(api.get).mock.calls[1][1];
  view.unmount();
  expect(signal?.aborted).toBe(true);
});

it('surfaces failure and interruption cards for one-click triage and provides global jump actions', async () => {
  const openCourse = vi.fn();
  const openSettings = vi.fn();
  vi.mocked(api.get).mockResolvedValue({
    items: [{ ...task, course_id: 9, course_name: '数据结构' }],
    total: 1,
    counts: { running: 0, failed: 2, interrupted: 1, done: 5 },
  });
  render(<Synthesis onOpenCourse={openCourse} onOpenSettings={openSettings} />);
  await screen.findByText('PDF · 数据结构');
  expect(screen.getByText(/2 条任务执行失败，1 条任务中断待核查/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '查看失败任务' }));
  await waitFor(() => expect(vi.mocked(api.get).mock.calls.at(-1)?.[0]).toContain('view=history'));
  expect(vi.mocked(api.get).mock.calls.at(-1)?.[0]).toContain('status=failed');
  fireEvent.click(screen.getByRole('button', { name: '进入课程' }));
  expect(openCourse).toHaveBeenCalledWith(9);
  fireEvent.click(screen.getByRole('button', { name: '模型与语音设置' }));
  expect(openSettings).toHaveBeenCalledTimes(1);
});

it('allows retrying directly from the course run detail dialog', async () => {
  vi.mocked(api.get).mockImplementation(async (url) => url.endsWith('/runs/1') ? task : {
    items: [task], total: 1, counts: { running: 0, failed: 1, interrupted: 0, done: 0 },
  });
  vi.mocked(api.post).mockResolvedValue({ ...task, status: 'running', queued: true });
  render(<Synthesis courseId={7} />);
  await screen.findByText('变量讲义');
  fireEvent.click(screen.getByRole('button', { name: '任务详情' }));
  const popup = await screen.findByRole('dialog', { name: /任务详情/ });
  fireEvent.click(within(popup).getByRole('button', { name: '重试' }));
  fireEvent.click(screen.getByRole('button', { name: '确认重试' }));
  await screen.findByText(/已提交重试/);
  expect(api.post).toHaveBeenCalledWith('/teacher/courses/7/synthesis/11/retry', { expected_started_at: task.started_at });
});

it.each([
  { retried: true, status: 'failed', label: '已重试' },
  { retried: false, status: 'interrupted', label: '已重新执行' },
])('keeps the diagnostic for a narration attempt marked $label without showing an alert or actions', async ({ retried, status, label }) => {
  const record = { ...task, run_id: task.id, status, retried, superseded: true, cancellable: false, retryable: false,
    diagnostic: retried ? '原请求超时' : undefined };
  const diagnostic = record.diagnostic || record.message;
  const detailUrl = `/teacher/courses/7/synthesis/runs/${record.id}`;
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === detailUrl) return record;
    const history = new URL(url, location.origin).searchParams.get('view') === 'history';
    return { items: history ? [record] : [], total: Number(history), counts: { running: 0, failed: 0, interrupted: 0 } };
  });
  const { container } = render(<Synthesis courseId={7} />);
  fireEvent.click(screen.getByRole('tab', { name: '历史记录' }));
  const row = within(await screen.findByRole('row', { name: /变量讲义/ }));
  expect(row.getByText(label)).toHaveAttribute('data-tone', 'muted');
  expect(row.getByText(diagnostic)).toHaveClass('hint', 'mt-1');
  expect(row.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(row.queryByRole('button', { name: /取消|重试/ })).not.toBeInTheDocument();
  expect(container.querySelector('.synthesis-alert')).not.toBeInTheDocument();

  fireEvent.click(row.getByRole('button', { name: '任务详情' }));
  const dialog = within(await screen.findByRole('dialog', { name: /任务详情/ }));
  expect(api.get).toHaveBeenCalledWith(detailUrl, expect.any(AbortSignal));
  expect(dialog.getByText(diagnostic)).toBeVisible();
  expect(dialog.getByText(label)).toBeVisible();
  expect(dialog.queryByRole('button', { name: /取消|重试/ })).not.toBeInTheDocument();
});

it('shows a retried AI job with muted status and error and keeps its read-only detail', async () => {
  const job = {
    id: 'ai-retried', kind: 'coding_exercises_generate', status: 'failed', course_instance_id: 7, retried: true,
    created_at: '2026-11-28T01:00:00Z', progress: { done: 1, total: 2, message: '' }, error: '生成超时',
  };
  const record = { source: 'studio', title: '循环', course_name: '基础课', requested_by: '教师', job };
  const detailUrl = `/teacher/courses/7/course-studio/jobs/${job.id}`;
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === detailUrl) return { ...job, output_questions: [] };
    const history = new URL(url, location.origin).searchParams.get('view') === 'history';
    return { items: history ? [record] : [], total: Number(history), counts: { running: 0, failed: 0, interrupted: 0 } };
  });
  render(<Synthesis courseId={7} />);
  fireEvent.click(screen.getByRole('tab', { name: '历史记录' }));
  const row = within(await screen.findByRole('row', { name: /AI 编程出题/ }));
  expect(row.getByText('已重试')).toHaveAttribute('data-tone', 'muted');
  expect(row.getByText(job.error)).toHaveClass('hint');
  expect(row.queryByRole('button', { name: /取消|重试/ })).not.toBeInTheDocument();

  fireEvent.click(row.getByRole('button', { name: '任务详情' }));
  const dialog = within(await screen.findByRole('dialog', { name: '任务详情 · AI 编程出题' }));
  expect(api.get).toHaveBeenCalledWith(detailUrl, expect.any(AbortSignal));
  expect(dialog.getByText('任务状态').nextElementSibling).toHaveTextContent('已重试');
  expect(dialog.getByText(job.error)).toBeVisible();
});

it('keeps a cancelled AI job in history and refreshes its failure count', async () => {
  const row = { source: 'studio', title: '循环', course_name: '基础课', requested_by: '教师',
    job: { id: 'j1', kind: 'coding_exercises_generate', status: 'failed', course_instance_id: 7,
      progress: { done: 1, total: 2, message: '' }, result: { created: 1 }, error: '生成超时' } };
  let cancelled = false;
  vi.mocked(api.get).mockImplementation(async () => ({
    items: cancelled ? [{...row, job:{...row.job, status:"cancelled"}}] : [row], counts: { running: 0, failed: Number(!cancelled) }, total: 1,
  }));
  vi.mocked(api.post).mockImplementation(async () => { cancelled = true; return {...row.job, status:"cancelled"}; });
  render(<Synthesis courseId={7} />);
  fireEvent.click(await screen.findByRole('tab', { name: '历史记录' }));
  expect(await screen.findByText('AI 编程出题')).toBeVisible();
  expect(screen.getByText('失败前已生成并入库 1 道待审题目')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '取消任务' }));
  expect(api.post).toHaveBeenCalledWith('/teacher/courses/7/course-studio/jobs/j1/cancel', {});
  const updatedRow = within(screen.getByRole('row', {name:/AI 编程出题/}));
  expect(await updatedRow.findByText('已取消')).toBeVisible();
  expect(updatedRow.getByText('生成超时')).toBeVisible();
  expect(updatedRow.queryByRole('button', {name:'取消任务'})).not.toBeInTheDocument();
  expect(screen.getByRole('button', {name:/执行失败/})).toHaveTextContent("0");
});

it.each([
  { scope: 'course', courseId: 7, listPath: '/teacher/courses/7/synthesis' },
  { scope: 'administrator', courseId: undefined, listPath: '/admin/synthesis' },
])('opens a completed AI coding job from the $scope history and reads its results without starting work', async ({ courseId, listPath }) => {
  const job = {
    id: 'coding-7', kind: 'coding_exercises_generate', course_instance_id: 7,
    scope_key: 'chapter:17:coding_exercises', status: 'done', cancel_requested: false, error: '',
    created_at: '2026-11-28T01:00:00Z', started_at: '2026-11-28T01:00:10Z',
    finished_at: '2026-11-28T01:02:00Z', updated_at: '2026-11-28T01:02:00Z',
    progress: { done: 4, total: 4, message: '已完成：新增 2 道已验编程题草稿' },
    result: { created: 2, skipped: 1, failed: 1, question_ids: ['q-a', 'q-b'], failures: ['边界样例验题失败'] },
  };
  const row = { source: 'studio', title: '二进制转换', course_name: '计算机基础', requested_by: '赵老师', job };
  const questions = [{ id: 'q-a', title: '把二进制转换成整数' }, { id: 'q-b', title: '修复小数位权计算' }];
  const detailUrl = '/teacher/courses/7/course-studio/jobs/coding-7';
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === detailUrl) return { ...job, output_questions: questions };
    if (!url.startsWith(listPath + '?')) throw new Error('意外的请求 ' + url);
    const history = new URL(url, location.origin).searchParams.get('view') === 'history';
    return { items: history ? [row] : [], total: Number(history), counts: { running: 0, done: 1 } };
  });
  const openCourse = vi.fn();
  render(<Synthesis courseId={courseId} onOpenCourse={courseId === undefined ? openCourse : undefined} />);
  fireEvent.click(await screen.findByRole('tab', { name: '历史记录' }));
  const resultRow = await screen.findByRole('row', { name: /AI 编程出题/ });
  // Table row strips redundant "已完成：" prefix directly below the green 已完成 pill
  expect(within(resultRow).getByText('新增 2 道已验编程题草稿')).toBeVisible();
  expect(within(resultRow).queryByText(/^已完成：/)).not.toBeInTheDocument();
  fireEvent.click(within(resultRow).getByRole('button', { name: '任务详情' }));
  const dialog = within(await screen.findByRole('dialog', { name: '任务详情 · AI 编程出题' }));
  expect(api.get).toHaveBeenCalledWith(detailUrl, expect.any(AbortSignal));
  for (const question of questions) expect(await dialog.findByText(question.title)).toBeVisible();
  for (const [label, value] of [['任务状态', '已完成'], ['执行进度', '4 / 4'], ['新增题目', '2'], ['跳过', '1'], ['未通过验题', '1']]) {
    expect(dialog.getByText(label).nextElementSibling).toHaveTextContent(value);
  }
  expect(dialog.getByText(job.progress.message)).toBeVisible();
  expect(dialog.getByText(job.result.failures[0])).toBeVisible();
  expect(api.post).not.toHaveBeenCalled();
  if (courseId === undefined) {
    const footer = dialog.getByRole('button', { name: '关闭详情' }).closest('[data-slot="dialog-footer"]') as HTMLElement;
    expect(within(footer).getByRole('button', { name: '进入课程处理' })).toBeVisible();
    const progressBar = dialog.getByRole('progressbar', { name: '任务进度' });
    expect(progressBar.querySelector('[data-slot="progress-indicator"]')?.className).toContain('bg-emerald-600');
    expect(dialog.getByText('执行耗时').nextElementSibling).toHaveTextContent('1 分 50 秒');
    expect(dialog.getByText('执行耗时').nextElementSibling).not.toHaveTextContent('耗时');
    fireEvent.click(dialog.getByRole('button', { name: '关闭详情' }));
    fireEvent.click(within(resultRow).getByRole('button', { name: '进入课程' }));
    expect(openCourse).toHaveBeenCalledWith(7);
  }
});

it('clamps out-of-bounds page back to valid maxPage and re-reads valid rows when running task count decreases', async () => {
  vi.useFakeTimers();
  let shrunk = false;
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    const parsed = new URL(url, 'http://localhost');
    const requestedPage = Number(parsed.searchParams.get('page') ?? '1');
    if (!shrunk) {
      const items =
        requestedPage === 1
          ? Array.from({ length: 25 }, (_, idx) => ({ ...task, id: idx + 1, title: `运行任务 ${idx + 1}` }))
          : Array.from({ length: 5 }, (_, idx) => ({ ...task, id: idx + 26, title: `运行任务 ${idx + 26}` }));
      return {
        items,
        total: 30,
        counts: { running: 30, failed: 0, interrupted: 0, done: 0 },
      };
    }
    if (requestedPage > 1) {
      return {
        items: [],
        total: 8,
        counts: { running: 8, failed: 0, interrupted: 0, done: 22 },
      };
    }
    return {
      items: Array.from({ length: 8 }, (_, idx) => ({ ...task, id: idx + 1, title: `剩余任务 ${idx + 1}` })),
      total: 8,
      counts: { running: 8, failed: 0, interrupted: 0, done: 22 },
    };
  });

  render(<Synthesis courseId={7} />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText('运行任务 1')).toBeInTheDocument();

  // Navigate to page 2 while total=30
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await Promise.resolve();
  });
  expect(screen.getByText('运行任务 26')).toBeInTheDocument();

  // Running tasks shrink from 30 -> 8 on next poll: page=2 clamps back to page=1 and immediately re-fetches page=1
  shrunk = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.getByText('剩余任务 1')).toBeInTheDocument();
  expect(screen.getByText('剩余任务 8')).toBeInTheDocument();
  expect(screen.queryByText('没有进行中的任务')).not.toBeInTheDocument();
  expect(vi.mocked(api.get).mock.calls.at(-1)?.[0]).toContain('page=1');
});

it('stops 5s background polling on static history tab when running count is 0 while keeping manual refresh working', async () => {
  vi.useFakeTimers();
  vi.mocked(api.get).mockResolvedValue({
    items: [],
    total: 0,
    counts: { running: 0, failed: 0, interrupted: 0, done: 2 },
  });

  render(<Synthesis courseId={7} />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(api.get).toHaveBeenCalledTimes(1);

  // Switch to static 历史记录 tab with running=0 -> fetches once and stops polling
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: '历史记录' }));
    await Promise.resolve();
  });
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/已暂停自动轮询/)).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.resolve();
  });
  expect(api.get).toHaveBeenCalledTimes(2);

  // Manual refresh still triggers a single on-demand fetch and stays quiet afterwards
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await Promise.resolve();
  });
  expect(api.get).toHaveBeenCalledTimes(3);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
    await Promise.resolve();
  });
  expect(api.get).toHaveBeenCalledTimes(3);
});

it('shows 5 / 5 steps, deduplicated elapsed duration, green progress bar, and footer course action in platform run detail', async () => {
  const openCourse = vi.fn();
  const completedPipeline = {
    ...task,
    id: 42,
    course_id: 19,
    course_name: 'Python 程序设计',
    kind: 'pipeline',
    status: 'done',
    stage: 'done',
    stage_index: null,
    stage_total: 5,
    stages: ['digest', 'calibrate', 'apply', 'script', 'knowledge'],
    done: 1,
    total: 1,
    percent: 100,
    progress_unit: 'steps',
    started_at: '2026-11-15T00:00:00Z',
    finished_at: '2026-11-15T00:00:56Z',
    failed: [],
    retryable: false,
    message: '课程生成流程已完成',
  };
  const runningPipeline = {
    ...completedPipeline,
    id: 43,
    title: '函数讲义',
    status: 'running',
    stage: 'apply',
    stage_index: 3,
    done: 0,
    total: 1,
    percent: 60,
    finished_at: null,
    message: '正在应用校准修正',
  };
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url.endsWith('/runs/42')) return completedPipeline;
    if (url.endsWith('/runs/43')) return runningPipeline;
    return {
      items: [completedPipeline, runningPipeline],
      total: 2,
      counts: { running: 1, failed: 0, interrupted: 0, done: 1 },
    };
  });

  render(<Synthesis onOpenCourse={openCourse} />);
  const doneRow = (await screen.findByText('变量讲义')).closest('tr')!;
  expect(within(doneRow).getByText(/已执行 5 \/ 5 步/)).toBeVisible();
  expect(within(doneRow).queryByText(/1 \/ 1 步/)).not.toBeInTheDocument();

  fireEvent.click(within(doneRow).getByRole('button', { name: '任务详情' }));
  const popup = await screen.findByRole('dialog', { name: /任务详情 · 课程生成/ });

  // Top progress reflects all 5 substeps instead of contradictory 1 / 1 步
  expect(within(popup).getByText('阶段 5/5 · 执行结束')).toBeVisible();
  expect(within(popup).getByText('已执行 5 / 5 步')).toBeVisible();
  expect(within(popup).queryByText(/1 \/ 1 步/)).not.toBeInTheDocument();
  const stages = within(popup).getByRole('list', { name: '本次任务阶段' });
  expect(within(stages).getAllByRole('listitem')).toHaveLength(5);
  expect(within(stages).getByText('1. 梳理原文').closest('li')).toHaveTextContent('已完成');
  expect(within(stages).getByText('5. 抽取知识点').closest('li')).toHaveTextContent('已完成');

  // Deduplicated duration label: 执行耗时 -> 56 秒 (not 耗时 56 秒)
  const durationDd = within(popup).getByText('执行耗时').nextElementSibling;
  expect(durationDd).toHaveTextContent('56 秒');
  expect(durationDd).not.toHaveTextContent('耗时');

  // Completed progress bar uses semantic emerald green
  const doneBar = within(popup).getByRole('progressbar', { name: '任务进度' });
  expect(doneBar).toHaveAttribute('data-status', 'done');
  expect(doneBar.querySelector('[data-slot="progress-indicator"]')?.className).toContain('bg-emerald-600');

  // 进入课程处理 lives in DialogFooter alongside 关闭详情, not floating in detail body
  const body = popup.querySelector('.synthesis-detail-body') as HTMLElement;
  expect(within(body).queryByRole('button', { name: '进入课程处理' })).not.toBeInTheDocument();
  const footer = popup.querySelector('[data-slot="dialog-footer"]') as HTMLElement;
  expect(within(footer).getByRole('button', { name: '关闭详情' })).toBeVisible();
  const enterCourseBtn = within(footer).getByRole('button', { name: '进入课程处理' });
  expect(enterCourseBtn).toBeVisible();

  fireEvent.click(enterCourseBtn);
  expect(openCourse).toHaveBeenCalledWith(19);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  // Running task uses non-green active progress bar and accurate 2 / 5 steps
  const runRow = screen.getByText('函数讲义').closest('tr')!;
  fireEvent.click(within(runRow).getByRole('button', { name: '任务详情' }));
  const runPopup = await screen.findByRole('dialog', { name: /任务详情 · 课程生成/ });
  expect(within(runPopup).getByText('已执行 2 / 5 步')).toBeVisible();
  const runBar = within(runPopup).getByRole('progressbar', { name: '任务进度' });
  expect(runBar).toHaveAttribute('data-status', 'running');
  expect(runBar.querySelector('[data-slot="progress-indicator"]')?.className).toContain('bg-primary');
  expect(runBar.querySelector('[data-slot="progress-indicator"]')?.className).not.toContain('bg-emerald-600');
});
