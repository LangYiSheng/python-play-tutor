import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LearningTasks } from "../src/features/activities/activities-page";

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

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
  expect(screen.getByText("本章暂无活动")).toBeVisible();
  expect(screen.queryByRole("button", { name: "选题章节测验" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", {name:"第一章"}));
  const create = await screen.findByRole("button", { name: "新增客观题练习" });
  await waitFor(() => expect(create).toBeEnabled());
  await user.click(create);
  const title = screen.getByRole("textbox", { name: "活动名称" });
  expect(title).toHaveValue("第一章 客观题练习");
  await user.clear(title);
  await user.type(title, "变量练习");
  expect(screen.getByRole("radio", { name: "按知识点出题" })).toBeChecked();
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  expect(screen.queryByRole("checkbox", { name: "循环" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "变量" }));
  await user.clear(screen.getByRole("spinbutton", { name: /答对总数/ }));
  await user.type(screen.getByRole("spinbutton", { name: /答对总数/ }), "3");
  await user.type(screen.getByRole("spinbutton", { name: /填空题至少/ }), "1");
  await user.click(screen.getByRole("checkbox", { name: "表达式" }));
  expect(screen.getAllByRole("spinbutton", { name: /答对总数/ })).toHaveLength(1);
  expect(screen.getByRole("spinbutton", { name: /交互练习题至少/ })).toBeVisible();
  expect(screen.getByRole("spinbutton", { name: /答对总数/ })).toHaveValue(1);
  await user.click(screen.getByRole("button", { name: "应用到已选 2 个知识点" }));
  expect(screen.getByRole("spinbutton", { name: /答对总数/ })).toHaveValue(2);
  await user.click(screen.getByRole("button", { name: "变量" }));
  expect(screen.getByRole("spinbutton", { name: /答对总数/ })).toHaveValue(2);
  expect(screen.getByRole("checkbox", { name: "表达式" })).toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: "表达式" }));
  expect(screen.getByText("按此目标至少需要 2 道不同题目，当前还缺 2 道。")).toBeVisible();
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
  await user.click(await screen.findByRole("button", { name: "选题章节测验" }));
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
  await user.click(await screen.findByRole("button", {name: "选题固定题单"}));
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
  await user.click(await screen.findByRole("button", {name:"新增测验"}));
  expect(screen.getByRole("textbox", {name:"活动名称"})).toHaveValue("基础 测验");
  await user.click(screen.getByRole("button", {name:"取消"}));
  await user.click(screen.getByRole("button", {name:"新增编程题练习"}));
  expect(screen.getByRole("textbox", {name:"活动名称"})).toHaveValue("基础 编程题练习");
  expect(screen.getByRole("radio", {name:"固定题单"})).toBeChecked();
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
  await user.click(await screen.findByRole("button", { name: "删除综合复习" }));
  expect(await within(screen.getByRole("dialog")).findByText("一起删除（1）")).toBeVisible();
  await user.click(screen.getByRole("button", {name: "取消"}));
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole("button", {name: "删除综合复习"}));
  await waitFor(() => expect(screen.getByRole("button", {name: "确认级联删除"})).toBeEnabled());
  await user.click(screen.getByRole("button", {name: "确认级联删除"}));
  expect(await screen.findByText("本章暂无活动")).toBeVisible();
  expect(calls).toEqual([{confirmation: "综合复习", confirmed: true}]);
});

it("creates a fixed practice and switches an existing goal practice back to a fixed list", async () => {
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }], knowledge_points: [{ id: 11, chapter_id: 1, title: "变量" }], npcs: [],
    activities: [{ id: "guided", chapter_id: 1, title: "变量目标", kind: "practice", practice_kind: "objective", question_ids: [],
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
  expect(screen.getByRole("radio", { name: "按知识点出题" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  expect(screen.getByRole("combobox", { name: "发布状态" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await user.click(screen.getByRole("button", { name: "新增客观题练习" }));
  expect(screen.getByRole("radio", {name:"按知识点出题"})).toBeChecked();
  await user.type(screen.getByRole("textbox", { name: "活动名称" }), "固定练习");
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[0]).toMatchObject({ method: "PUT", body: { practice_rules: null, knowledge_point_ids: [11] } });
  expect(writes[1]).toMatchObject({ method: "POST", body: { practice_rules: null, kind: "practice" } });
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
  const create = await screen.findByRole("button", { name: "新增客观题练习" });
  await waitFor(() => expect(create).toBeEnabled());
  await user.click(create);
  await user.click(screen.getByRole("tab", { name: "知识点目标" }));
  await user.click(screen.getByRole("checkbox", { name: "变量" }));
  expect(screen.getByRole("spinbutton", { name: /答对总数/ })).toHaveAccessibleName(/可用 2 题/);
});

it("keeps required reading and advanced rules scoped to the selected chapter", async () => {
  history.replaceState({}, "", "/teacher/activities?course=7&chapter=1");
  const chapters = [{id:1,title:"第一章"}, {id:2,title:"第二章"}];
  const makeTask = () => ({ material_id:9, title:"共用课件", kind:"pdf", required:false, rule:{}, order_index:1 });
  const tasks = [makeTask(), makeTask()];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/catalog")) return json({chapters, activities:[], knowledge_points:[]});
    const match = /\/chapters\/(1|2)\/material-tasks(\/9)?$/.exec(url);
    if (!match) throw Error(url);
    const index = Number(match[1]) - 1;
    if (match[2] && init.method === "PUT") {
      Object.assign(tasks[index], JSON.parse(String(init.body)));
      return json(tasks[index]);
    }
    return json({items:[tasks[index]]});
  }));
  const user = userEvent.setup();
  render(<LearningTasks courseId={7}/>);
  const required = () => screen.findByRole("checkbox", { name:"共用课件必读" });
  expect(screen.queryByRole("button", {name:"上传资料"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button", {name:"关联已有资料"})).not.toBeInTheDocument();
  await user.click(await required());
  expect(await screen.findByText("读完整份")).toBeVisible();
  await user.click(screen.getByRole("button", { name:"共用课件高级设置" }));
  await user.clear(screen.getByLabelText("有效阅读秒数"));
  await user.type(screen.getByLabelText("有效阅读秒数"), "45");
  await user.click(screen.getByRole("button", {name:"保存"}));
  expect(await screen.findByText("读完整份，有效阅读 45 秒")).toBeVisible();
  await user.click(screen.getByRole("button",{name:"第二章"}));
  expect(await required()).not.toBeChecked();
  await user.click(screen.getByRole("button",{name:"第一章"}));
  expect(await required()).toBeChecked();
  await user.click(await required());
  await waitFor(() => expect(tasks[0].required).toBe(false));
  expect(tasks[0].rule).toEqual({scope:"all",minimum_seconds:45});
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
  await user.click(await screen.findByRole("button", { name: "选题章节测验" }));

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
    { id: "q-in-prac", title: "已在练习使用的题", kind: "single_choice", usage: "both", used_in_practice: true },
    { id: "q-in-exam", title: "已在测验使用的题", kind: "single_choice", usage: "both", used_in_assessment: true },
    { id: "q-common", title: "通用单选", kind: "single_choice", usage: "both" },
  ].map((q) => ({ ...q, chapter_ids: [1], knowledge_point_ids: [11], owner_id: null, status: "ready", has_samples: false }));

  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(candidates);
    return json([]);
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);

  // Assessment excludes usage=practice and used_in_practice=true, and shows 1-question conflict hint + 测验专用 badge
  await user.click(await screen.findByRole("button", { name: "新增测验" }));
  await user.click(screen.getByRole("tab", { name: "按知识点选题" }));
  expect(await screen.findByRole("checkbox", { name: "测验专用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "通用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "已在测验使用的题" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "练习专用单选" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "已在练习使用的题" })).not.toBeInTheDocument();
  expect(screen.getByText("测验专用")).toBeVisible();
  expect(screen.getByText("已自动排除 1 道本章练习互斥题目")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // Objective practice (fixed) excludes usage=assessment and used_in_assessment=true, and shows 1-question conflict hint + 练习专用 badge
  await user.click(screen.getByRole("button", { name: "新增客观题练习" }));
  await user.click(screen.getByRole("radio", { name: "固定题单" }));
  await user.click(screen.getByRole("tab", { name: "按知识点选题" }));
  expect(await screen.findByRole("checkbox", { name: "练习专用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "通用单选" })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "已在练习使用的题" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "测验专用单选" })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "已在测验使用的题" })).not.toBeInTheDocument();
  expect(screen.getByText("练习专用")).toBeVisible();
  expect(screen.getByText("已自动排除 1 道本章测验互斥题目")).toBeVisible();
});

it("prompts for confirmation to clear existing records when modifying an assessment with attempts", async () => {
  const puts: Record<string, unknown>[] = [];
  const course = {
    chapters: [{ id: 1, title: "第一章" }],
    knowledge_points: [{ id: 11, title: "变量", chapter_id: 1 }],
    npcs: [],
    activities: [
      { id: "exam-1", title: "第一章测验", kind: "assessment", chapter_id: 1, question_ids: ["q1"], published: true, required: true },
    ],
  };
  const candidates = [
    { id: "q1", title: "旧测验题", kind: "single_choice", usage: "assessment" },
    { id: "q2", title: "新测验题", kind: "single_choice", usage: "assessment" },
  ].map((q) => ({ ...q, chapter_ids: [1], knowledge_point_ids: [11], owner_id: null, status: "ready", has_samples: false }));

  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      puts.push(body);
      if (puts.length <= 2) {
        return new Response(
          JSON.stringify({
            detail: {
              code: "confirm_clear_records",
              message: "该测验已有学生试卷记录，更换题集或顺序需先清除已有测验记录",
              clear_records_token: puts.length === 1 ? "a".repeat(64) : "b".repeat(64),
              classrooms: [{ id: 1, name: "教学一班" }],
              stale: puts.length === 2,
              student_count: puts.length === 1 ? 2 : 3,
              attempt_count: 2,
              submission_count: 0,
              session_count: 0,
              progress_count: 0,
            },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      if (puts.length > 3) {
        return new Response(JSON.stringify({ detail: "该活动在已归档或已删除班级中存在历史记录，为保护历史成绩不可清除；请新建活动" }),
          { status: 409, headers: { "Content-Type": "application/json" } });
      }
      return json({ id: "exam-1" });
    }
    if (url.includes("/catalog")) return json(course);
    if (url.includes("/question-candidates")) return json(candidates);
    return json([]);
  }));

  const user = userEvent.setup();
  render(<LearningTasks courseId={7} />);
  await user.click(await screen.findByRole("button", { name: "选题第一章测验" }));
  await user.click(await screen.findByRole("checkbox", { name: "新测验题" }));
  await user.click(screen.getByRole("button", { name: "保存" }));

  const confirmDialog = await screen.findByRole("dialog", { name: "清除已有记录并保存修改？" });
  expect(confirmDialog).toHaveTextContent("当前涉及 2 名学生、2 份试卷");
  await user.click(within(confirmDialog).getByRole("button", { name: "清除已有记录并保存" }));

  expect(await within(confirmDialog).findByRole("status")).toHaveTextContent("影响范围已更新");
  expect(confirmDialog).toHaveTextContent("教学一班");
  expect(confirmDialog).toHaveTextContent("当前涉及 3 名学生、2 份试卷、0 条提交");
  await user.click(within(confirmDialog).getByRole("button", { name: "清除已有记录并保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "清除已有记录并保存修改？" })).toBeNull());
  expect(puts).toHaveLength(3);
  expect(puts[2]).toMatchObject({ clear_existing_records: true, clear_records_token: "b".repeat(64) });
  expect(puts[0]).not.toHaveProperty("clear_existing_records");
  expect(puts[1]).toMatchObject({
    question_ids: ["q1", "q2"],
    clear_existing_records: true,
    clear_records_token: "a".repeat(64),
  });

  await user.click(await screen.findByRole("button", { name: "选题第一章测验" }));
  await user.click(await screen.findByRole("checkbox", { name: "新测验题" }));
  await user.click(screen.getByRole("button", { name: "保存" }));
  expect(await screen.findByText(/为保护历史成绩不可清除/)).toBeInTheDocument();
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
  await user.click(await screen.findByRole("button", { name: "选题大题库练习" }));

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
