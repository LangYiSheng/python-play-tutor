import { afterEach, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LearningTasks } from "../src/features/activities/activities-page";
import { formatAmendmentSummary, parseClearPrompt } from "../src/features/activities/use-editor";
import { ApiError } from "../src/lib/api";
import { render } from "./render-with-toasts";

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

async function clickCreateTask(
  user: ReturnType<typeof userEvent.setup>,
  name: "新增客观题练习" | "新增编程题练习" | "新增测验",
) {
  const trigger = await screen.findByRole("button", { name: "新增任务" });
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
  await user.click(await screen.findByRole("menuitem", { name }));
}

async function clickRowMoreAction(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  action: "选题" | "删除",
) {
  await user.click(await screen.findByRole("button", { name: `更多操作：${title}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

it("creates a chapter-scoped practice draft and preserves goals after a rejected publication", async () => {
  const writes: Record<string, unknown>[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }, { id: 2, title: "第二章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }, { id: 12, title: "表达式", chapter_id: 1 }, { id: 22, title: "循环", chapter_id: 2 }],
    npcs: [], activities: [{ id: "exam", title: "章节测验", chapter_id: 1, kind: "assessment", question_ids: [] }],
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      const body = JSON.parse(init.body as string);
      writes.push(body);
      return body.published
        ? new Response(JSON.stringify({ detail: "变量缺少可用编程题" }), { status: 422 })
        : json({});
    }
    if (url.includes("/question-candidates")) return json([{
      id: "private-cases", title: "仅私有用例", kind: "python", owner_id: 9,
      status: "ready", chapter_ids: [1], knowledge_point_ids: [11], samples: [],
    }, { id: "fruits", title: "水果索引", kind: "interactive", owner_id: 9,
      status: "ready", chapter_ids: [1], knowledge_point_ids: [12] }]);
    return json(url.includes("/catalog") ? course : []);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  await user.click(await screen.findByRole("button", {name:"第二章"}));
  expect(screen.getByText("本章还没有学习任务")).toBeVisible();
  expect(screen.queryByRole("button", { name: "更多操作：章节测验" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", {name:"第一章"}));
  await clickCreateTask(user, "新增客观题练习");
  const title = screen.getByRole("textbox", { name: "活动名称" });
  expect(title).toHaveValue("第一章 客观题练习");
  await user.clear(title);
  await user.type(title, "变量练习");
  expect(screen.getByRole("radio", { name: "知识点练习" })).toBeChecked();
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  expect(screen.queryByRole("checkbox", { name: "循环" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "变量" }));
  await user.clear(screen.getByRole("spinbutton", { name: /每轮出题数/ }));
  await user.type(screen.getByRole("spinbutton", { name: /每轮出题数/ }), "3");
  await user.type(screen.getByRole("spinbutton", { name: /填空题至少/ }), "1");
  await user.click(screen.getByRole("checkbox", { name: "表达式" }));
  expect(screen.getAllByRole("spinbutton", { name: /每轮出题数/ })).toHaveLength(1);
  expect(screen.getByRole("spinbutton", { name: /交互练习题至少/ })).toBeVisible();
  expect(screen.getByRole("spinbutton", { name: /每轮出题数/ })).toHaveValue(1);
  await user.click(screen.getByRole("button", { name: "应用到已选 2 个知识点" }));
  expect(screen.getByRole("spinbutton", { name: /每轮出题数/ })).toHaveValue(2);
  await user.click(screen.getByRole("button", { name: "变量" }));
  expect(screen.getByRole("spinbutton", { name: /每轮出题数/ })).toHaveValue(2);
  expect(screen.getByRole("checkbox", { name: "表达式" })).toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: "表达式" }));
  expect(screen.getByText("按此配额每轮至少需要 2 道不同题目，当前还缺 2 道。")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText("变量缺少可用编程题")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "活动信息" }));
  await user.click(screen.getByRole("combobox", { name: "发布状态" }));
  await user.click(await screen.findByRole("option", { name: "草稿" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({
    kind: "practice", chapter_id: 1, published: false, knowledge_point_ids: [11],
    practice_rules: { goals: [{ knowledge_point_id: 11, total: 2, by_kind: { fill: 1 } }] },
  });
  await clickRowMoreAction(user, "章节测验", "选题");
  expect(await screen.findByRole("checkbox", { name: "仅私有用例" })).toBeEnabled();
  expect(screen.queryByRole("checkbox", { name: "水果索引" })).not.toBeInTheDocument();
});

it("selects shared and untagged questions once and saves their final positions with the activity", async () => {
  const update = vi.fn();
  const course = {
    chapters: [{id: 1, title: "第一章"}],
    knowledge_points: [{id: 11, title: "变量", chapter_id: 1}, {id: 12, title: "表达式", chapter_id: 1}],
    npcs: [], activities: [{id: "paper", title: "固定题单", kind: "practice", practice_kind: "objective", chapter_id: 1, question_ids: []}],
  };
  const questions = [
    {id: "both", title: "B 变量题", knowledge_point_ids: [11, 12]},
    {id: "expression", title: "A 表达式题", knowledge_point_ids: [12]},
    {id: "untagged", title: "C 综合题", knowledge_point_ids: []},
  ].map(q => ({...q, chapter_ids: [1], owner_id: null, kind: q.id === "untagged" ? "boolean" : "fill", status: "ready"}));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "PUT") { update(url, JSON.parse(String(init.body))); return json({}); }
    return json(url.includes("/catalog") ? course : url.includes("/question-candidates") ? questions : []);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  await clickRowMoreAction(user, "固定题单", "选题");
  await user.click(screen.getByRole("checkbox", {name: "B 变量题"}));
  await user.click(within(screen.getByRole("region", {name: "本章知识点"})).getByRole("button", {name: /表达式/}));
  expect(screen.getByRole("checkbox", {name: "B 变量题"})).toBeChecked();
  await user.click(screen.getByRole("checkbox", {name: /全选当前/}));
  await user.click(screen.getByRole("button", {name: /未关联本章知识点/}));
  await user.click(screen.getByRole("checkbox", {name: "C 综合题"}));
  await user.click(screen.getByRole("tab", {name: "题目顺序"}));
  await user.click(screen.getByRole("button", {name: "按题目名称排序"}));
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("A 表达式题");
  await user.click(screen.getByRole("button", {name: "按知识点排序"}));
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("B 变量题");
  await user.click(screen.getByRole("button", {name: "按题目类型排序"}));
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("C 综合题");
  await user.click(screen.getByRole("button", {name: "保存"}));
  await waitFor(() => expect(update).toHaveBeenCalledWith(expect.stringContaining("/teacher/courses/7/activities/paper"),
    expect.objectContaining({title: "固定题单", question_ids: ["untagged", "both", "expression"]})));
});

it("defaults programming practice to a fixed list and shows chapter-wide previews, subtypes and samples", async () => {
  const questions = [
    { id: "a", title: "循环求和", knowledge_point_ids: [11], coding_type: "debug" },
    { id: "b", title: "条件判断", knowledge_point_ids: [12], coding_type: "fill_code" },
  ].map(q => ({...q, kind: "python", difficulty: "中", status: "ready", has_samples: true, prompt_preview: "编写 Python 程序"}));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/catalog")) return json({chapters: [{id: 1, title: "基础"}], activities: [],
      knowledge_points: [{id:11, title:"循环", chapter_id:1}, {id:12, title:"判断", chapter_id:1}]});
    if (url.includes("/question-candidates")) return json(questions);
    if (url.endsWith("/questions/b")) return json({prompt:"完整题干", samples:[{input:"5", expected_output:"10"}]});
    return json([]);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  await clickCreateTask(user, "新增测验");
  expect(screen.getByRole("textbox", {name:"活动名称"})).toHaveValue("基础 测验");
  await user.click(screen.getByRole("button", {name:"取消"}));
  await clickCreateTask(user, "新增编程题练习");
  expect(screen.getByRole("textbox", {name:"活动名称"})).toHaveValue("基础 编程题练习");
  expect(screen.queryByRole("radio", {name:"知识点练习"})).not.toBeInTheDocument();
  expect(screen.queryByRole("radio", {name:"固定题单"})).not.toBeInTheDocument();
  expect(screen.getByText(/按公开样例通过率计星，不涉隐藏用例/)).toBeVisible();
  expect(screen.queryByText("显示顺序")).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", {name:"选择编程题"}));
  expect(screen.getByText("程序改错")).toBeVisible();
  expect(screen.getAllByText("难度：中")).toHaveLength(2);
  await user.click(screen.getByRole("button", {name:"展开条件判断的详情"}));
  expect(await screen.findByText("完整题干")).toBeVisible();
  expect(screen.getByText("公开样例 1")).toBeVisible();
  expect(screen.getByRole("checkbox", {name:"条件判断"})).not.toBeChecked();
});

it("previews cascading impact, requires an explicit confirmation, and refreshes after deletion", async () => {
  let removed = false;
  const calls: unknown[] = [];
  const activity = { id: "review", chapter_id: 1, title: "综合复习", kind: "practice", practice_kind: "objective", question_ids: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/content-deletions/preview")) return json({ id: "p1", confirmation: "综合复习", remove: [{kind: "activity", id: "review", title: "综合复习"}], detach: [], preserve: [], blockers: [], affected_students: 0, ending_sessions: 0, history_policy: "学生历史记录保留" });
    if (url.endsWith("/p1/confirm")) { calls.push(JSON.parse(init.body as string)); removed = true; return json({ok: true}); }
    return json(url.includes("/catalog") ? { chapters: [{id: 1, title: "第一章"}], npcs: [], knowledge_points: [], activities: removed ? [] : [activity] } : []);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  await clickRowMoreAction(user, "综合复习", "删除");
  expect(await within(screen.getByRole("dialog")).findByText("一起删除（1）")).toBeVisible();
  await user.click(screen.getByRole("button", {name: "取消"}));
  expect(calls).toHaveLength(0);
  await clickRowMoreAction(user, "综合复习", "删除");
  await waitFor(() => expect(screen.getByRole("button", {name: "确认级联删除"})).toBeEnabled());
  await user.click(screen.getByRole("button", {name: "确认级联删除"}));
  expect(await screen.findByText("本章还没有学习任务")).toBeVisible();
  expect(calls).toEqual([{confirmation: "综合复习", confirmed: true}]);
});

it("sends an explicit empty question list when creating or switching to a fixed practice draft", async () => {
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }], knowledge_points: [{ id: 11, chapter_id: 1, title: "变量" }], npcs: [],
    activities: [{ id: "guided", chapter_id: 1, title: "变量目标", kind: "practice", practice_kind: "objective", published: false, question_ids: [],
      knowledge_point_ids: [11], practice_rules: { goals: [{ knowledge_point_id: 11, total: 3, by_kind: {} }] } }],
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST" || init.method === "PUT") {
      writes.push({ method: init.method, body: JSON.parse(init.body as string) });
      return json({});
    }
    return json(url.includes("/catalog") ? course : []);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  await user.click(await screen.findByRole("button", { name: "编辑变量目标" }));
  expect(screen.getByRole("radio", { name: "知识点练习" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  expect(screen.getByRole("combobox", { name: "发布状态" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await clickCreateTask(user, "新增客观题练习");
  expect(screen.getByRole("radio", {name:"知识点练习"})).toBeChecked();
  await user.type(screen.getByRole("textbox", { name: "活动名称" }), "固定练习");
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  await user.click(screen.getByRole("combobox", { name: "发布状态" }));
  await user.click(await screen.findByRole("option", { name: "草稿" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[0]).toMatchObject({ method: "PUT", body: { published: false, question_ids: [], practice_rules: null, knowledge_point_ids: [11] } });
  expect(writes[1]).toMatchObject({ method: "POST", body: { published: false, question_ids: [], practice_rules: null, kind: "practice" } });
});

it("counts the class teacher's practice pool when an administrator creates an activity", async () => {

  history.replaceState({}, "", "/teacher/activities?course=32");
  const question = { kind: "single_choice", status: "ready", chapter_ids: [1], knowledge_point_ids: [11], samples: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
    if (new URL(url, location.origin).pathname.endsWith("/classrooms")) return json([{ id: 7, name: "一班", teacher_id: 9 }]);
    if (url.endsWith("/teacher/courses")) return json([{id: 32, name: "课程", teacher_id: 9}]);
    if (url.includes("/catalog")) return json({ chapters: [{ id: 1, title: "第一章", order_index: 1, owner_id: null }],
      knowledge_points: [{ id: 11, chapter_id: 1, title: "变量" }], npcs: [], activities: [] });
    if (url.includes("/question-candidates")) return json([
      { ...question, id: "shared", owner_id: null }, { ...question, id: "teacher", owner_id: 9 },
    ]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={32}/>);
  await user.click(await screen.findByRole("button", {name:"第一章"}));
  await clickCreateTask(user, "新增客观题练习");
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  await user.click(screen.getByRole("checkbox", { name: "变量" }));
  expect(screen.getByRole("spinbutton", { name: /每轮出题数/ })).toHaveAccessibleName(/可用 2 题/);
});

it("manages chapter material roles, reading rules, reference foldout, and chapter star threshold", async () => {
  history.replaceState({}, "", "/teacher/activities?course=7&chapter=1");
  const chapters = [
    { id: 1, title: "第一章", boss_star_threshold: null as number | null },
    { id: 2, title: "第二章", boss_star_threshold: null as number | null },
  ];
  const makeTask = () => ({ material_id: 9, title: "共用课件", kind: "pdf", task_role: "optional", rule: {}, order_index: 1 });
  const refVideo = { material_id: 19, title: "演示视频", kind: "video", task_role: "reference", rule: {}, order_index: 2 };
  const tasks = [[makeTask(), refVideo], [{ ...makeTask(), inline_question_count: 2 }]];
  const progressionPuts: { url: string; body: Record<string, unknown> }[] = [];

  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/catalog")) return json({ chapters, activities: [], knowledge_points: [] });
    const progMatch = /\/teacher\/chapters\/(1|2)\/progression$/.exec(url);
    if (progMatch && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { boss_star_threshold: number | null };
      progressionPuts.push({ url, body });
      chapters[Number(progMatch[1]) - 1]!.boss_star_threshold = body.boss_star_threshold;
      return json(body);
    }
    const saveMatch = /\/teacher\/chapters\/(1|2)\/material-tasks\/9$/.exec(url);
    if (saveMatch && init?.method === "PUT") {
      const idx = Number(saveMatch[1]) - 1;
      Object.assign(tasks[idx]![0]!, JSON.parse(String(init.body)));
      return json(tasks[idx]![0]);
    }
    const listMatch = /\/chapters\/(1|2)\/material-tasks$/.exec(url);
    if (listMatch) {
      return json({ items: tasks[Number(listMatch[1]) - 1] });
    }
    throw Error(url);
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  const roleButton = (roleLabel: "必做" | "选做") =>
    screen.findByRole("button", { name: `共用课件任务角色：${roleLabel}，点击修改` });
  expect(screen.queryByRole("button", { name: "上传资料" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "关联已有资料" })).not.toBeInTheDocument();

  // Video reference material is folded in 参考资料 without task controls or repeated per-row hint
  const refTrigger = await screen.findByRole("button", { name: /参考资料/ });
  expect(refTrigger).toHaveTextContent("仅在图书馆展示，不计星");
  expect(screen.queryByRole("button", { name: "演示视频阅读要求" })).not.toBeInTheDocument();
  await user.click(refTrigger);
  expect(await screen.findByText("演示视频")).toBeVisible();
  expect(screen.getAllByText("仅在图书馆展示，不计星")).toHaveLength(1);

  // Compact threshold bar shows saved status and star rules popover without Boss / formula jargon
  const thresholdBar = screen.getByRole("region", { name: "章节星级门槛" });
  expect(thresholdBar).toHaveTextContent("无必做计星");
  expect(thresholdBar).toHaveTextContent("必做 0 · 选做 1 · 测验 0");
  expect(screen.queryByText(/Boss/)).not.toBeInTheDocument();
  expect(screen.queryByText(/必做未完成不会拦截学生/)).not.toBeInTheDocument();

  // Star rules popover reflects exact backend rules for courseware, objective practice, and programming practice
  await user.click(screen.getByRole("button", { name: "查看计星规则" }));
  expect(await screen.findByText(/课件（含随堂小测）：★ 达成全部阅读要求/)).toBeVisible();
  expect(screen.getByText(/课件（无随堂小测）：★ 阅读 ≥ 1\/3/)).toBeVisible();
  expect(await screen.findByText(/客观题练习：整轮结算按答对比例/)).toBeVisible();
  expect(screen.getByText(/编程题练习：按各题最高公开样例通过率的均值/)).toBeVisible();
  expect(screen.getByText(/多题拿 1★ 须至少完整通过 1 题/)).toBeVisible();
  await user.keyboard("{Escape}");

  // Switch PDF from optional -> required via RoleMenu and verify threshold bar updates live (K=1 -> 2/3★)
  await user.click(await roleButton("选做"));
  await user.click(await screen.findByRole("menuitemradio", { name: "必做" }));
  await waitFor(() => expect(thresholdBar).toHaveTextContent("2/3★"));
  expect(thresholdBar).toHaveTextContent("必做 1 · 选做 0 · 测验 0");
  expect(screen.getByRole("link", { name: "添加小测" })).toHaveAttribute(
    "href",
    "/teacher/courseware?course=7&material=9&tab=inserted",
  );

  // Courseware overflow menu preserves 管理随堂小测 link
  await user.click(screen.getByRole("button", { name: "更多操作：共用课件" }));
  expect(await screen.findByRole("menuitem", { name: "管理随堂小测" })).toHaveAttribute(
    "href",
    "/teacher/courseware?course=7&material=9&tab=inserted",
  );
  await user.keyboard("{Escape}");

  // Configure custom reading seconds on PDF
  await user.click(screen.getByRole("button", { name: "共用课件阅读要求" }));
  expect(screen.getByText(/无随堂小测：★ 阅读≥1\/3/)).toBeVisible();
  await user.clear(screen.getByLabelText("有效阅读秒数"));
  await user.type(screen.getByLabelText("有效阅读秒数"), "45");
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText(/读完整份，有效阅读 45 秒/)).toBeVisible();

  // Open threshold dialog, discard draft on cancel, then save 严格满星 = 3★ via PUT /teacher/chapters/1/progression
  await user.click(screen.getByRole("button", { name: "调整门槛" }));
  const thresholdDialog = await screen.findByRole("dialog", { name: "章节测验门槛" });
  await user.click(within(thresholdDialog).getByRole("radio", { name: /严格满星/ }));
  await user.click(within(thresholdDialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "章节测验门槛" })).not.toBeInTheDocument());
  expect(thresholdBar).toHaveTextContent("2/3★");

  await user.click(screen.getByRole("button", { name: "调整门槛" }));
  const reopenDialog = await screen.findByRole("dialog", { name: "章节测验门槛" });
  expect(within(reopenDialog).getByRole("radio", { name: /标准（2\/3）/ })).toBeChecked();
  await user.click(within(reopenDialog).getByRole("radio", { name: /严格满星/ }));
  await user.click(within(reopenDialog).getByRole("button", { name: "保存门槛" }));
  await waitFor(() =>
    expect(progressionPuts).toEqual([
      { url: "/api/teacher/chapters/1/progression", body: { boss_star_threshold: 3 } },
    ]),
  );
  await waitFor(() => expect(thresholdBar).toHaveTextContent("3/3★"));

  // Chapter 2 keeps independent optional state; switching back to chapter 1 preserves required
  await user.click(screen.getByRole("button", { name: "第二章" }));
  expect(await roleButton("选做")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "共用课件阅读要求" }));
  expect(screen.getByText(/含随堂小测（2 题）：★ 达成全部阅读要求/)).toBeVisible();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "第一章" }));
  await user.click(await roleButton("必做"));
  await user.click(await screen.findByRole("menuitemradio", { name: "选做" }));
  await waitFor(() => expect(tasks[0]![0]!.task_role).toBe("optional"));
  expect(tasks[0]![0]!.rule).toEqual({ scope: "all", minimum_seconds: 45 });
});

it("defaults PaperEditor to the special 全部 view, supports random draw, and links to 活动组卷", async () => {
  history.replaceState({}, "", "/teacher/activities?course=7&class=3&chapter=1");
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [
      { id: 11, title: "变量", chapter_id: 1 },
      { id: 12, title: "表达式", chapter_id: 1 },
    ],
    npcs: [],
    activities: [
      { id: "quiz-1", title: "章节测验", kind: "assessment", chapter_id: 1, question_ids: [] },
    ],
  };
  const questions = [
    { id: "q1", title: "变量题一", knowledge_point_ids: [11], kind: "single_choice" },
    { id: "q2", title: "变量题二", knowledge_point_ids: [11], kind: "boolean" },
    { id: "q3", title: "表达式题一", knowledge_point_ids: [12], kind: "fill" },
    { id: "q4", title: "综合题一", knowledge_point_ids: [], kind: "python", has_samples: true },
  ].map((q) => ({ ...q, chapter_ids: [1], owner_id: null, status: "ready" }));

  const saved: { question_ids?: string[] }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      saved.push(JSON.parse(String(init.body)) as { question_ids?: string[] });
      return json({});
    }
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(questions);
    return json([]);
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await clickRowMoreAction(user, "章节测验", "选题");

  const kpRegion = await screen.findByRole("region", { name: "本章知识点" });
  const allBtn = within(kpRegion).getByRole("button", { name: /全部/ });
  expect(allBtn).toHaveAttribute("aria-pressed", "true");
  expect(allBtn).toHaveTextContent("0 / 4");

  const selectAll = screen.getByRole("checkbox", { name: "全选当前 4 题" });
  await user.click(selectAll);
  expect(allBtn).toHaveTextContent("4 / 4");

  await user.click(screen.getByRole("button", { name: "清空已选" }));
  expect(allBtn).toHaveTextContent("0 / 4");

  const drawInput = screen.getByRole("textbox", { name: "随机抽题数量" });
  await user.clear(drawInput);
  await user.type(drawInput, "2");
  await user.click(screen.getByRole("button", { name: "随机抽取" }));
  expect(allBtn).toHaveTextContent("2 / 4");

  // Filtering to fewer visible items after typing a larger draw count must NOT block form save.
  await user.clear(drawInput);
  await user.type(drawInput, "99");
  await user.type(screen.getByRole("textbox", { name: "搜索题目" }), "变量题一");
  const assemblyLink = screen.getByRole("link", { name: "前往「活动组卷」" });
  expect(assemblyLink).toHaveAttribute(
    "href",
    "/teacher/assessments?course=7&class=3&tab=assembly&chapter=1&category=assessment",
  );
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0].question_ids).toHaveLength(2);
});

it("enforces bidirectional usage and same-chapter conflict filtering with exclusion hints and usage badges", async () => {
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [],
  };
  const candidates = [
    { id: "q-assess", title: "测验专用单选", kind: "single_choice", usage: "assessment" },
    { id: "q-practice", title: "练习专用单选", kind: "single_choice", usage: "practice" },
    {
      id: "q-in-prac",
      title: "已在练习使用的题",
      kind: "single_choice",
      usage: "both",
      used_in_practice: true,
      usages: [{ kind: "practice", id: "prac-1", title: "变量练习" }],
    },
    {
      id: "q-in-exam",
      title: "已在测验使用的题",
      kind: "single_choice",
      usage: "both",
      used_in_assessment: true,
      usages: [
        { kind: "assessment", id: "exam-1", title: "第一章测验" },
        { kind: "inserted_page", id: "ip-1", title: "变量课件", after_page_no: 3 },
      ],
    },
    { id: "q-common", title: "通用单选", kind: "single_choice", usage: "both" },
  ].map((q) => ({ ...q, chapter_ids: [1], knowledge_point_ids: [11], owner_id: null, status: "ready", has_samples: false }));

  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(candidates);
    return json([]);
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);

  // Assessment excludes usage=practice and used_in_practice=true, and shows 1-question conflict hint + 测验专用 & usage badges
  await clickCreateTask(user, "新增测验");
  await user.click(screen.getByRole("tab", { name: "按知识点选题" }));
  expect(await screen.findByRole("checkbox", { name: "测验专用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "通用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "已在测验使用的题" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "练习专用单选" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "已在练习使用的题" })).not.toBeInTheDocument();
  expect(screen.getByText("测验专用")).toBeVisible();
  expect(screen.getByTitle("已用于测验：第一章测验")).toHaveTextContent("测验");
  expect(screen.getByTitle("已用于随堂练习：变量课件（第 3 页后）")).toHaveTextContent("随堂练习");
  expect(screen.getByText("已自动排除 1 道本章练习或随堂练习互斥题目")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // Objective practice (fixed) excludes usage=assessment and used_in_assessment=true, and shows 1-question conflict hint + 练习专用 & usage badge
  await clickCreateTask(user, "新增客观题练习");
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  await user.click(screen.getByRole("tab", { name: "按知识点选题" }));
  expect(await screen.findByRole("checkbox", { name: "练习专用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "通用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "已在练习使用的题" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "测验专用单选" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "已在测验使用的题" })).not.toBeInTheDocument();
  expect(screen.getByText("练习专用")).toBeVisible();
  expect(screen.getByTitle("已用于练习：变量练习")).toHaveTextContent("练习");
  expect(screen.getByText("已自动排除 1 道本章测验或随堂练习互斥题目")).toBeVisible();
});

it("explains localized amendment re-issue for Boss assessments and displays amendment_summary toast without clear-records dialog", async () => {
  const puts: Record<string, unknown>[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      { id: "prac-req", title: "必做练习", kind: "practice", practice_kind: "objective", chapter_id: 1, question_ids: [], published: true, required: true },
      { id: "prac-opt", title: "选做练习", kind: "practice", practice_kind: "programming", chapter_id: 1, question_ids: [], published: true, required: false },
      { id: "exam-1", title: "第一章测验", kind: "assessment", chapter_id: 1, question_ids: ["q1"], published: true, required: true },
    ],
  };
  const candidates = [
    { id: "q1", title: "旧测验题", kind: "single_choice", usage: "assessment" },
    { id: "q2", title: "新测验题", kind: "single_choice", usage: "assessment" },
  ].map((q) => ({ ...q, chapter_ids: [1], knowledge_point_ids: [11], owner_id: null, status: "ready", has_samples: false }));

  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)));
      return json({
        id: "exam-1",
        amendment_summary: {
          affected_students: 3,
          reopened_students: 3,
          recalculated_students: 0,
          draft_students: 0,
          added_count: 1,
          modified_count: 0,
          removed_count: 0,
        },
      });
    }
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(candidates);
    return json({ items: [] });
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  expect(await screen.findByText("课件阅读")).toBeVisible();
  expect(screen.getByText("练习")).toBeVisible();
  expect(screen.getByText("章节测验")).toBeVisible();
  expect(screen.getByText(/达到 2★ 后解锁/)).toBeVisible();
  expect(screen.queryByText(/3K★/)).not.toBeInTheDocument();
  expect(screen.getByText("测验 · 1 道题")).toBeVisible();
  expect(screen.queryByText(/考核组/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Boss/)).not.toBeInTheDocument();

  await clickRowMoreAction(user, "第一章测验", "选题");
  expect(await screen.findByText(/局部重发变更题目，保留未变题的原答案与成绩/)).toBeVisible();
  await user.click(await screen.findByRole("checkbox", { name: "新测验题" }));
  await user.click(screen.getByRole("button", { name: "保存" }));

  await waitFor(() => expect(puts).toHaveLength(1));
  expect(puts[0]).not.toHaveProperty("clear_existing_records");
  expect(puts[0]).toMatchObject({ question_ids: ["q1", "q2"] });
  expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).toBeNull();
  expect(
    await screen.findByText(/测验变更（新增 1 题）：已为 3 名已交卷学生重发变更题（保留未变题答案与成绩）。/),
  ).toBeVisible();
});

it("formats amendment_summary precisely across reopened, recalculated, draft-only, and zero-impact edits", () => {
  expect(
    formatAmendmentSummary({
      affected_students: 5,
      reopened_students: 2,
      recalculated_students: 1,
      draft_students: 2,
      added_count: 1,
      modified_count: 0,
      removed_count: 1,
    }),
  ).toBe(
    "测验变更（新增 1 题、移除 1 题）：已为 2 名已交卷学生重发变更题（保留未变题答案与成绩）；已为 1 名学生按剩余题自动重算成绩；已同步更新 2 份作答草稿。",
  );

  const recalcOnly = formatAmendmentSummary({
    affected_students: 4,
    reopened_students: 0,
    recalculated_students: 4,
    draft_students: 0,
    added_count: 0,
    modified_count: 0,
    removed_count: 1,
  });
  expect(recalcOnly).toBe("测验变更（移除 1 题）：已为 4 名学生按剩余题自动重算成绩。");
  expect(recalcOnly).not.toContain("待补答");
  expect(recalcOnly).not.toContain("重发变更题");

  const draftOnlyReorder = formatAmendmentSummary({
    affected_students: 2,
    reopened_students: 0,
    recalculated_students: 0,
    draft_students: 2,
    added_count: 0,
    modified_count: 0,
    removed_count: 0,
  });
  expect(draftOnlyReorder).toBe("已同步更新 2 份作答草稿。");
  expect(draftOnlyReorder).not.toContain("已交卷");
  expect(draftOnlyReorder).not.toContain("待补答");

  expect(
    formatAmendmentSummary({
      affected_students: 0,
      reopened_students: 0,
      recalculated_students: 0,
      draft_students: 0,
      added_count: 0,
      modified_count: 0,
      removed_count: 0,
    }),
  ).toBeNull();
  expect(
    formatAmendmentSummary({
      affected_students: 2,
      reopened_students: 0,
      recalculated_students: 0,
      draft_students: 0,
      added_count: 1,
      modified_count: 0,
      removed_count: 0,
    }),
  ).toBeNull();
  expect(formatAmendmentSummary(null)).toBeNull();
});

it("shows recalculated, draft-only, and plain save toasts cleanly and saves fixed practice edits without 409 clear-records", async () => {
  const puts: { url: string; body: Record<string, unknown> }[] = [];
  const summaries = [
    {
      affected_students: 2,
      reopened_students: 0,
      recalculated_students: 2,
      draft_students: 0,
      added_count: 0,
      modified_count: 0,
      removed_count: 1,
    },
    {
      affected_students: 3,
      reopened_students: 0,
      recalculated_students: 0,
      draft_students: 3,
      added_count: 0,
      modified_count: 0,
      removed_count: 0,
    },
    {
      affected_students: 0,
      reopened_students: 0,
      recalculated_students: 0,
      draft_students: 0,
      added_count: 0,
      modified_count: 0,
      removed_count: 0,
    },
  ];
  let examPutIndex = 0;

  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      { id: "fixed-prac", title: "固定练习", kind: "practice", practice_kind: "objective", chapter_id: 1, question_ids: ["p1"], published: true, required: true },
      { id: "exam-1", title: "第一章测验", kind: "assessment", chapter_id: 1, question_ids: ["q1", "q2"], published: true, required: true },
    ],
  };
  const candidates = [
    { id: "p1", title: "固定练习题一", kind: "single_choice", usage: "practice" },
    { id: "p2", title: "固定练习题二", kind: "single_choice", usage: "practice" },
    { id: "q1", title: "测验题一", kind: "single_choice", usage: "assessment" },
    { id: "q2", title: "测验题二", kind: "single_choice", usage: "assessment" },
  ].map((q) => ({ ...q, chapter_ids: [1], knowledge_point_ids: [11], owner_id: null, status: "ready", has_samples: false }));

  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push({ url, body: JSON.parse(String(init.body)) });
      if (url.includes("/activities/exam-1")) {
        return json({ id: "exam-1", amendment_summary: summaries[examPutIndex++] });
      }
      return json({ id: "fixed-prac" });
    }
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(candidates);
    return json({ items: [] });
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);

  // 1) Recalculated-only Boss edit
  await clickRowMoreAction(user, "第一章测验", "选题");
  await user.click(await screen.findByRole("checkbox", { name: "测验题二" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText("测验变更（移除 1 题）：已为 2 名学生按剩余题自动重算成绩。")).toBeVisible();

  // 2) Draft-only edit (no false 待补答 notice)
  await user.click(screen.getByRole("button", { name: "编辑第一章测验" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText("已同步更新 3 份作答草稿。")).toBeVisible();

  // 3) All-zero summary -> plain save toast
  await user.click(screen.getByRole("button", { name: "编辑第一章测验" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText("活动已保存")).toBeVisible();

  // 4) Fixed practice question-list change saves seamlessly without 409 clear-records
  await clickRowMoreAction(user, "固定练习", "选题");
  await user.click(await screen.findByRole("checkbox", { name: "固定练习题二" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(puts).toHaveLength(4));
  expect(puts[3].url).toContain("/activities/fixed-prac");
  expect(puts[3].body).toMatchObject({ question_ids: ["p1", "p2"], practice_rules: null });
  expect(puts[3].body).not.toHaveProperty("clear_existing_records");
  expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).toBeNull();
});

it("mounts at most 50 candidate rows per page in PaperEditor while select-all covers all 120 visible questions", async () => {
  const puts: { question_ids?: string[] }[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      { id: "big-quiz", title: "大题库练习", kind: "practice", practice_kind: "objective", chapter_id: 1, question_ids: [] },
    ],
  };
  const largeCandidates = Array.from({ length: 120 }, (_, i) => {
    const num = String(i + 1).padStart(3, "0");
    return {
      id: `q-${num}`,
      title: `大题库题目${num}`,
      kind: "single_choice",
      status: "ready",
      owner_id: null,
      chapter_ids: [1],
      knowledge_point_ids: [11],
      has_samples: false,
    };
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)) as { question_ids?: string[] });
        return json({});
      }
      if (url.includes("/catalog")) return json(course);
      if (url.includes("/question-candidates")) return json(largeCandidates);
      return json([]);
    }),
  );

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await clickRowMoreAction(user, "大题库练习", "选题");

  expect(await screen.findByRole("checkbox", { name: "大题库题目001" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "大题库题目050" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "大题库题目051" })).not.toBeInTheDocument();
  expect(screen.getByText(/显示第 1–50 题（第 1 \/ 3 页，共 120 题）/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByRole("checkbox", { name: "大题库题目051" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "大题库题目001" })).not.toBeInTheDocument();
  expect(screen.getByText(/显示第 51–100 题（第 2 \/ 3 页，共 120 题）/)).toBeVisible();

  // Select-all still selects the full 120-question visible set across all pages
  await user.click(screen.getByRole("checkbox", { name: "全选当前 120 题" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(puts).toHaveLength(1));
  expect(puts[0].question_ids).toHaveLength(120);
});

it("prompts to clear existing records when switching fixed practice to goal practice, hides zero-count metrics, and cancels without a second PUT", async () => {
  const puts: Record<string, unknown>[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      {
        id: "prac-fixed",
        title: "变量固定练习",
        kind: "practice",
        practice_kind: "objective",
        chapter_id: 1,
        question_ids: ["q1"],
        knowledge_point_ids: [11],
        practice_rules: null,
        published: true,
        required: true,
      },
    ],
  };
  const candidates = [
    {
      id: "q1",
      title: "变量单选一",
      kind: "single_choice",
      usage: "practice",
      chapter_ids: [1],
      knowledge_point_ids: [11],
      owner_id: null,
      status: "ready",
      has_samples: false,
    },
  ];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            detail: {
              code: "confirm_clear_records",
              message: "切换出题方式前需清除该练习的已有学生记录",
              stale: false,
              clear_records_token: "tok-v1",
              classrooms: [
                { id: 101, name: "一班" },
                { id: 102, name: "二班" },
              ],
              student_count: 4,
              attempt_count: 0,
              submission_count: 9,
              session_count: 5,
              star_count: 3,
            },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/catalog")) return json(course);
      if (url.includes("/question-candidates")) return json(candidates);
      return json({ items: [] });
    }),
  );

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await user.click(await screen.findByRole("button", { name: "编辑变量固定练习" }));
  await user.click(screen.getByRole("radio", { name: "知识点练习" }));
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  await user.click(screen.getByRole("checkbox", { name: "变量" }));
  await user.click(screen.getByRole("button", { name: "保存" }));

  const confirmDialog = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
  expect(within(confirmDialog).getByText("切换出题方式前需清除该练习的已有学生记录")).toBeVisible();
  expect(within(confirmDialog).getByText("一班、二班")).toBeVisible();
  expect(within(confirmDialog).getByText("4 名学生")).toBeVisible();
  expect(within(confirmDialog).getByText("5 轮练习")).toBeVisible();
  expect(within(confirmDialog).getByText("9 条提交")).toBeVisible();
  expect(within(confirmDialog).getByText("3 条星级记录")).toBeVisible();
  expect(within(confirmDialog).queryByText(/份试卷/)).not.toBeInTheDocument();
  expect(within(confirmDialog).queryByRole("status")).not.toBeInTheDocument();
  expect(within(confirmDialog).getByText(/清除后无法恢复/)).toBeVisible();
  // Main editor stays open without showing a top-level red error alert for the 409 prompt
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await user.click(within(confirmDialog).getByRole("button", { name: "取消" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("dialog", { name: "编辑客观题练习" })).toBeVisible();
  expect(puts).toHaveLength(1);
  expect(puts[0]).not.toHaveProperty("clear_existing_records");
  expect(puts[0]).not.toHaveProperty("clear_records_token");
  const save = screen.getByRole("button", { name: "保存" });
  await waitFor(() => expect(save).toHaveFocus());
  for (const dismiss of ["escape", "backdrop"]) {
    await user.click(save);
    const prompt = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
    await waitFor(() => expect(within(prompt).getByRole("button", { name: "取消" })).toHaveFocus());
    if (dismiss === "escape") {
      await user.keyboard("{Escape}");
    } else {
      await user.click(prompt.parentElement!.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!);
    }
    await waitFor(() => expect(save).toHaveFocus());
    expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: /每轮出题数/ })).toHaveValue(1);
  }
  expect(puts).toHaveLength(3);
  expect(puts.every(body => !("clear_records_token" in body))).toBe(true);
  await user.click(screen.getByRole("button", { name: "取消" }));
  await user.click(await screen.findByRole("button", { name: "编辑变量固定练习" }));
  expect(screen.getByRole("radio", { name: "固定题单" })).toBeChecked();
  expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).not.toBeInTheDocument();
});

it("confirms clear-records save with token, locks dialog while submitting, closes dialogs, reloads catalog, and shows success toast", async () => {
  const puts: Record<string, unknown>[] = [];
  let catalogLoads = 0;
  let updated = false;
  let resolveSecondPut: ((res: Response) => void) | null = null;

  const baseActivity = {
    id: "prac-goal",
    title: "变量知识点练习",
    kind: "practice",
    practice_kind: "objective",
    chapter_id: 1,
    question_ids: [],
    knowledge_point_ids: [11],
    practice_rules: { goals: [{ knowledge_point_id: 11, total: 2, by_kind: {} }] },
    published: true,
    required: true,
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        puts.push(body);
        if (puts.length === 1) {
          return new Response(
            JSON.stringify({
              detail: {
                code: "confirm_clear_records",
                message: "修改知识点规则前需清除该活动已有学生记录",
                clear_records_token: "tok-confirm-1",
                classrooms: [{ id: 101, name: "一班" }],
                student_count: 2,
                attempt_count: 0,
                submission_count: 4,
                session_count: 2,
              },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Promise<Response>((resolve) => {
          resolveSecondPut = (res) => {
            updated = true;
            resolve(res);
          };
        });
      }
      if (url.includes("/catalog")) {
        catalogLoads += 1;
        return json({
          chapters: [{ id: 1, title: "第一章" }],
          knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
          npcs: [],
          activities: [
            updated
              ? { ...baseActivity, practice_rules: null }
              : baseActivity,
          ],
        });
      }
      if (url.includes("/question-candidates")) return json([{
        id: "q-new", title: "变量判断题", kind: "boolean", chapter_ids: [1],
        knowledge_point_ids: [11], owner_id: null, status: "ready",
      }]);
      return json({ items: [] });
    }),
  );

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await user.click(await screen.findByRole("button", { name: "编辑变量知识点练习" }));
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  await user.click(screen.getByRole("tab", { name: "按知识点选题" }));
  const choice = screen.getByRole("checkbox", { name: "变量判断题" });
  await user.click(choice);
  await user.click(choice);
  await user.click(choice);
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(puts[0]).toMatchObject({ practice_rules: null, question_ids: ["q-new"] });

  const confirmDialog = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
  expect(within(confirmDialog).getByText("2 名学生")).toBeVisible();
  expect(within(confirmDialog).getByText("2 轮练习")).toBeVisible();
  expect(within(confirmDialog).getByText("4 条提交")).toBeVisible();
  // Omitted star_count defaults to 0 and is hidden along with 0 attempt_count
  expect(within(confirmDialog).queryByText(/星级记录/)).not.toBeInTheDocument();
  expect(within(confirmDialog).queryByText(/份试卷/)).not.toBeInTheDocument();

  await user.click(within(confirmDialog).getByRole("button", { name: "清除记录并保存" }));
  await waitFor(() => expect(resolveSecondPut).not.toBeNull());
  expect(within(confirmDialog).getByRole("button", { name: "正在清除并保存…" })).toBeDisabled();
  expect(within(confirmDialog).getByRole("button", { name: "取消" })).toBeDisabled();
  expect(within(confirmDialog).queryByRole("button", { name: "关闭" })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  const overlay = confirmDialog.parentElement!.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!;
  await user.click(overlay);
  await user.click(within(confirmDialog).getByRole("button", { name: "正在清除并保存…" }));
  expect(confirmDialog).toBeVisible();
  expect(puts).toHaveLength(2);

  resolveSecondPut!(json({ id: "prac-goal" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(puts).toHaveLength(2);
  expect(puts[1]).toEqual({
    ...puts[0],
    clear_existing_records: true,
    clear_records_token: "tok-confirm-1",
  });
  await waitFor(() => expect(catalogLoads).toBeGreaterThanOrEqual(2));
  expect(await screen.findByText("已清除原有记录并保存活动")).toBeVisible();
});

it("refreshes the clear-records dialog in place when the server reports stale records, then saves with the new token", async () => {
  const puts: Record<string, unknown>[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      {
        id: "prac-stale",
        title: "变量规则练习",
        kind: "practice",
        practice_kind: "objective",
        chapter_id: 1,
        question_ids: [],
        knowledge_point_ids: [11],
        practice_rules: { goals: [{ knowledge_point_id: 11, total: 2, by_kind: {} }] },
        published: true,
        required: true,
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        puts.push(body);
        if (puts.length === 1) {
          return new Response(
            JSON.stringify({
              detail: {
                code: "confirm_clear_records",
                message: "修改出题规则前需清除已有记录",
                stale: false,
                clear_records_token: "tok-old",
                classrooms: [{ id: 101, name: "一班" }],
                student_count: 2,
                attempt_count: 0,
                submission_count: 4,
                session_count: 2,
                star_count: 1,
              },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        if (puts.length === 2) {
          return new Response(
            JSON.stringify({
              detail: {
                code: "confirm_clear_records",
                message: "修改出题规则前需清除已有记录",
                stale: true,
                clear_records_token: "tok-fresh",
                classrooms: [
                  { id: 101, name: "一班" },
                  { id: 102, name: "二班" },
                ],
                student_count: 3,
                attempt_count: 0,
                submission_count: 7,
                session_count: 4,
                star_count: 2,
              },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          );
        }
        if (puts.length === 3) {
          return new Response(JSON.stringify({ detail: {
            code: "confirm_clear_records", message: "修改出题规则前需清除已有记录", stale: true,
            clear_records_token: "tok-empty", classrooms: [], student_count: 0, attempt_count: 0,
            submission_count: 0, session_count: 0, star_count: 0,
          } }), { status: 409 });
        }
        return json({ id: "prac-stale" });
      }
      if (url.includes("/catalog")) return json(course);
      if (url.includes("/question-candidates")) return json([]);
      return json({ items: [] });
    }),
  );

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await user.click(await screen.findByRole("button", { name: "编辑变量规则练习" }));
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  const total = screen.getByRole("spinbutton", { name: /每轮出题数/ });
  await user.clear(total);
  await user.type(total, "1");
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(puts[0]).toMatchObject({ practice_rules: { goals: [{ knowledge_point_id: 11, total: 1, by_kind: {} }] } });
  expect(puts[0]).not.toHaveProperty("question_ids");

  const confirmDialog = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
  expect(within(confirmDialog).getByText("2 名学生")).toBeVisible();
  expect(within(confirmDialog).queryByRole("status")).not.toBeInTheDocument();

  await user.click(within(confirmDialog).getByRole("button", { name: "清除记录并保存" }));
  const staleNotice = await within(confirmDialog).findByRole("status");
  expect(staleNotice).toHaveTextContent("影响范围已更新，请重新核对。");
  expect(within(confirmDialog).getByText("一班、二班")).toBeVisible();
  expect(within(confirmDialog).getByText("3 名学生")).toBeVisible();
  expect(within(confirmDialog).getByText("4 轮练习")).toBeVisible();
  expect(within(confirmDialog).getByText("7 条提交")).toBeVisible();
  expect(within(confirmDialog).getByText("2 条星级记录")).toBeVisible();

  await user.click(within(confirmDialog).getByRole("button", { name: "清除记录并保存" }));
  expect(await within(confirmDialog).findByText("当前已无受影响的正式学生记录，确认后保存本次修改。")).toBeVisible();
  expect(within(confirmDialog).queryByRole("list")).not.toBeInTheDocument();
  await user.click(within(confirmDialog).getByRole("button", { name: "确认保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(puts).toHaveLength(4);
  expect(puts[1]).toMatchObject({ clear_existing_records: true, clear_records_token: "tok-old" });
  expect(puts[2]).toMatchObject({ clear_existing_records: true, clear_records_token: "tok-fresh" });
  expect(puts[3]).toEqual({ ...puts[0], clear_existing_records: true, clear_records_token: "tok-empty" });
  expect(await screen.findByText("活动已保存")).toBeVisible();
});

it.each([
  { status: 409, message: "该活动在已归档或已删除班级中存在历史记录，为保护历史成绩不可清除；请新建活动", afterPreview: false },
  { status: 409, message: "还有未完成或状态待确认的判题提交，请处理完成后再清除已有记录", afterPreview: true },
  { status: 422, message: "发布前请至少选择一道题", afterPreview: false },
])("keeps the draft and shows the inline error for $message", async ({ status, message, afterPreview }) => {
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      {
        id: "prac-archived",
        title: "历史练习",
        kind: "practice",
        practice_kind: "objective",
        chapter_id: 1,
        question_ids: [],
        knowledge_point_ids: [11],
        practice_rules: { goals: [{ knowledge_point_id: 11, total: 2, by_kind: {} }] },
        published: true,
        required: true,
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        if (afterPreview && !body.clear_existing_records) {
          return new Response(JSON.stringify({ detail: {
            code: "confirm_clear_records", message: "请确认清除已有记录", clear_records_token: "pending-judgement",
            classrooms: [{ id: 101, name: "一班" }], student_count: 1, session_count: 1, submission_count: 1, attempt_count: 0,
          } }), { status: 409 });
        }
        return new Response(JSON.stringify({ detail: message }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/catalog")) return json(course);
      if (url.includes("/question-candidates")) return json([]);
      return json({ items: [] });
    }),
  );

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await user.click(await screen.findByRole("button", { name: "编辑历史练习" }));
  if (status === 422) {
    await user.click(screen.getByRole("radio", { name: "固定题单" }));
  } else {
    await user.click(screen.getByRole("tab", { name: "知识点目标" }));
    const total = screen.getByRole("spinbutton", { name: /每轮出题数/ });
    await user.clear(total);
    await user.type(total, "1");
  }
  await user.click(screen.getByRole("button", { name: "保存" }));
  if (afterPreview) {
    const prompt = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
    await user.click(within(prompt).getByRole("button", { name: "清除记录并保存" }));
  }

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(message);
  expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "编辑客观题练习" })).toBeVisible();
});

it("recognizes an empty refreshed impact and rejects malformed record counts", () => {
  const empty = {
    code: "confirm_clear_records", stale: true, message: "请重新核对", clear_records_token: "fresh",
    classrooms: [], student_count: 0, attempt_count: 0, submission_count: 0, session_count: 0, star_count: 0,
  };
  expect(parseClearPrompt(new ApiError(409, empty.message, empty))).toMatchObject({ classrooms: [], stale: true });
  expect(parseClearPrompt(new ApiError(409, empty.message, { ...empty, student_count: "4" }))).toBeNull();
  const archivedError = "归档班级不可清除";
  expect(parseClearPrompt(new ApiError(409, archivedError, archivedError))).toBeNull();
  expect(
    parseClearPrompt(
      new ApiError(422, "invalid", {
        code: "confirm_clear_records",
        message: "x",
        clear_records_token: "t",
        classrooms: [],
      }),
    ),
  ).toBeNull();
  expect(
    parseClearPrompt(
      new ApiError(409, "bad rooms", {
        code: "confirm_clear_records",
        message: "x",
        clear_records_token: "t",
        classrooms: [{ id: "bad", name: "一班" }],
      }),
    ),
  ).toBeNull();
  expect(
    parseClearPrompt(
      new ApiError(409, "ok", {
        code: "confirm_clear_records",
        message: "请确认",
        clear_records_token: "tok",
        classrooms: [{ id: 1, name: "一班" }],
        student_count: 2,
        attempt_count: 0,
        submission_count: 3,
        session_count: 1,
      }),
    ),
  ).toEqual({
    message: "请确认",
    stale: false,
    clear_records_token: "tok",
    classrooms: [{ id: 1, name: "一班" }],
    student_count: 2,
    attempt_count: 0,
    submission_count: 3,
    session_count: 1,
    star_count: 0,
  });
});
