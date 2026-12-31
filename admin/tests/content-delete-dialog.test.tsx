import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContentDeleteDialog } from '../src/components/content-delete-dialog';

it("includes exclusively related questions in a fresh course-scoped preview", async () => {
  const previews = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    previews(path, payload);
    return json({
      ...plan,
      related_question_count: 1,
      remove: payload.include_related_questions
        ? [...plan.remove, {kind: "question", id: "q1", title: "随章删除的题目"}]
        : plan.remove,
    });
  }));
  const user = userEvent.setup();
  render(<ContentDeleteDialog courseId={7} targets={[{kind: "chapter", id: "1"}]} onClose={vi.fn()} onDone={vi.fn()} />);
  await user.click(await screen.findByRole("checkbox", {name: /同时删除仅由本次所选内容关联的 1 道题目/}));
  expect(await screen.findByText("随章删除的题目")).toBeVisible();
  expect(previews).toHaveBeenLastCalledWith("/api/teacher/courses/7/content-deletions/preview", {
    targets: [{kind: "chapter", id: "1"}], include_related_questions: true,
  });
});
const plan = { id: 'preview', confirmation: '章节一', remove: [{kind:'chapter', id:'1', title:'章节一'}], detach: [], preserve: [], blockers: [], affected_students: 0, ending_sessions: 0, history_policy: '学生历史记录保留' };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type':'application/json'}});
afterEach(() => vi.unstubAllGlobals());

it("explains the server target limit and never confirms a rejected batch", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({detail: [{
    type: "too_long", loc: ["body", "targets"], ctx: {max_length: 100},
    msg: "List should have at most 100 items after validation, not 500",
  }]}, 422)));
  const targets = Array.from({length: 500}, (_, i) => ({kind: "question" as const, id: String(i)}));
  render(<ContentDeleteDialog courseId={7} targets={targets} onClose={vi.fn()} onDone={vi.fn()} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("本次最多可选择 100 项，请减少选择后分批删除。");
  expect(screen.getByRole("button", {name: "确认级联删除"})).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

const quiz = {kind: "activity", id: "quiz", title: "流程自动化测验"};
const bank = Array.from({length: 8}, (_, i) => ({kind: "question", id: `q${i}`, title: `第 ${i + 1} 道绑定题`}));
function activityPlan(include: boolean, pool = false) {
  return {
    ...plan, id: include ? "with-bank" : "activity-only", confirmation: quiz.title,
    related_question_count: 8,
    activity_question_cleanup: {scope: pool ? "chapter_pool" : "bound", protected_count: 1, pool_chapters: pool ? 1 : 0},
    remove: include ? [quiz, ...bank] : [quiz],
    preserve: [
      ...(include ? [] : bank),
      {kind: "question", id: "q9", title: "另一份题单的题", reason: "其他活动仍绑定这道题", count: 1},
      {kind: "history", title: "试卷与成绩", count: 1},
    ],
  };
}

it("默认只删活动，选择绑定题后仅确认新的预览，并保留共享题和历史成绩", async () => {
  const done = vi.fn(), calls = vi.fn();
  const user = userEvent.setup();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    calls(url, payload);
    if (url.endsWith("/confirm")) return json({ok: true});
    if (payload.include_related_questions) await pending;
    return json(activityPlan(payload.include_related_questions));
  }));
  const targets = [{kind: "activity" as const, id: quiz.id}];
  render(<ContentDeleteDialog courseId={24} targets={targets} onClose={vi.fn()} onDone={done} />);
  const checkbox = await screen.findByRole("checkbox", {name: /同时删除绑定的题目/});
  expect(checkbox).not.toBeChecked();
  expect(calls).toHaveBeenCalledWith("/api/teacher/courses/24/content-deletions/preview", {targets});
  expect(screen.getByRole("button", {name: "仅删除活动"})).toBeEnabled();
  await user.click(checkbox);
  expect(screen.getByRole("button", {name: "更新范围中…"})).toBeDisabled();
  release();
  const apply = await screen.findByRole("button", {name: "删除活动和 8 道题"});
  expect(calls).toHaveBeenLastCalledWith("/api/teacher/courses/24/content-deletions/preview", {targets, include_related_questions: true});
  expect(screen.getByText("其他活动仍绑定这道题")).toBeVisible();
  expect(screen.getByText(/试卷与成绩/)).toBeVisible();
  await user.click(screen.getByText("查看 8 道题"));
  expect(screen.getByText(bank[0].title)).toBeVisible();
  await user.click(apply);
  await waitFor(() => expect(done).toHaveBeenCalledWith(8));
  expect(calls).toHaveBeenLastCalledWith("/api/teacher/courses/24/content-deletions/with-bank/confirm", {
    confirmation: quiz.title, confirmed: true,
  });
});

it("整章题池明确覆盖未选的知识点，取消勾选或切换目标后不沿用清理选项", async () => {
  const user = userEvent.setup(), calls = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    calls(payload);
    return json(activityPlan(payload.include_related_questions, true));
  }));
  const view = (id: string) => <ContentDeleteDialog courseId={24} targets={[{kind:"activity",id}]} onClose={vi.fn()} onDone={vi.fn()} />;
  const {rerender} = render(view("draw"));
  const option = await screen.findByRole("checkbox", {name:/同时清理本章练习题池/});
  expect(screen.getByText(/包括本次练习未选的知识点/)).toBeVisible();
  await user.click(option);
  expect(await screen.findByRole("button", {name:/删除活动和 8 道题/})).toBeEnabled();
  await user.click(option);
  expect(await screen.findByRole("button", {name:"仅删除活动"})).toBeEnabled();
  expect(calls).toHaveBeenLastCalledWith({targets: [{kind:"activity",id:"draw"}]});
  await user.click(option);
  await screen.findByRole("button", {name:/删除活动和 8 道题/});
  rerender(view("another"));
  expect(await screen.findByRole("checkbox")).not.toBeChecked();
  expect(calls).toHaveBeenCalledTimes(5);
  expect(calls).toHaveBeenLastCalledWith({targets: [{kind:"activity",id:"another"}]});
});

it("所有关联题都需保留时不显示可执行的题库清理", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({...activityPlan(false), related_question_count: 0})));
  render(<ContentDeleteDialog courseId={24} targets={[{kind:"activity",id:"quiz"}]} onClose={vi.fn()} onDone={vi.fn()} />);
  expect(await screen.findByText(/关联的 1 道题需保留/)).toBeVisible();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByRole("button", {name:"仅删除活动"})).toBeEnabled();
});

it("分别显示正式学生、教师体验、练习调整及测验重算，单次确认即可处理", async () => {
  const done = vi.fn();
  const fetchMock = vi.fn(async (url: string) => url.endsWith("/confirm") ? json({ok: true}) : json({
    ...plan, affected_students: 2, ending_sessions: 4, ending_preview_sessions: 1,
    ending_arena_sessions: 2, ending_started_sessions: 1, recalculated_sheets: 2, updated_drafts: 1,
    classrooms: [{id: 1, name: "一班", students: 2, ending_sessions: 4, ending_preview_sessions: 1}],
    practice_adjustments: [{kind: "activity", id: "goal", title: "循环练习", reason: "缺少 1 道题，转为未发布草稿"}],
  }));
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  render(<ContentDeleteDialog courseId={7} targets={[{kind:"question",id:"q"}]} onClose={vi.fn()} onDone={done} />);
  expect(await screen.findByText("涉及 2 名正式学生")).toBeVisible();
  expect(screen.getByText(/将结束 4 个进行中的轮次，其中学生 3 个，教师体验 1 个/)).toBeVisible();
  expect(screen.getByText(/训练场 2 个/)).toBeVisible();
  expect(screen.getByText(/已交的 2 份测验将按剩余题目重新计分/)).toBeVisible();
  expect(screen.getByText(/缺少 1 道题，转为未发布草稿/)).toBeVisible();
  await user.click(screen.getByText("查看 1 个班级的影响"));
  expect(screen.getByText(/一班 · 2 名正式学生/)).toBeVisible();
  await user.click(screen.getByRole("button", {name:"确认级联删除"}));
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('blocks confirmation and shows the dependency location', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({...plan, blockers: [{message:'建筑开放条件仍引用此章节',path:'configuration.buildings.library'}]})));
  render(<ContentDeleteDialog courseId={7} targets={[{kind:'chapter',id:'1'}]} onClose={() => {}} onDone={() => {}} />);
  expect(await screen.findByText('建筑开放条件仍引用此章节')).toBeVisible();
  expect(screen.getByText('位置：configuration.buildings.library')).toBeVisible();
  expect(screen.getByRole('button', {name:'确认级联删除'})).toBeDisabled();
});

it('requires a fresh preview after a conflict and clears previous confirmation', async () => {
  const done = vi.fn(), previews = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/confirm')) return json({detail:'学生记录或删除影响已变化，请重新查看影响范围'},409);
    previews(); return json(plan);
  }));
  const user = userEvent.setup();
  render(<ContentDeleteDialog courseId={7} targets={[{kind:'chapter',id:'1'}]} onClose={() => {}} onDone={done} />);
  await waitFor(() => expect(screen.getByRole('button',{name:'确认级联删除'})).toBeEnabled());
  await user.click(screen.getByRole('button',{name:'确认级联删除'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('学生记录或删除影响已变化');
  expect(screen.getByRole('button',{name:'确认级联删除'})).toBeDisabled();
  expect(done).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:'重新预览'}));
  await waitFor(() => expect(previews).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button',{name:'确认级联删除'})).toBeEnabled());
  expect(done).not.toHaveBeenCalled();
});
