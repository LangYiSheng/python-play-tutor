import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ActivityWizardModal } from "@/features/assessments/activity-wizard-modal";
import { applyActivityPlan, estimatePlan, openPracticeSlots, missingCodingPoints, poolShortages } from "@/features/assessments/activity-plan";
import { assessmentBindings, submitAssessmentJobs, submitFixedSlots } from "@/features/assessments/assessment-fill";
import type { ActivityPlan } from "@/lib/course-studio-api";

const row = (id: number, slots: string[], reserve = 0) => ({
  knowledge_point_id: id, slots, pages: [2], reserve, draw: 0, pool_by_kind: {},
});
const suggestion = (rows: ActivityPlan["rows"]) => ({
  rows, strategy: "理解边界与下标", trimmed: 0, estimated_seconds: 90,
});
const costs: Record<string, [number,number,number]> = {
  single_choice: [30,45,60], code_order: [60,90,150], design: [300,600,900],
};

afterEach(() => vi.unstubAllGlobals());

it("题池独立规划，跨点题和待审题只扣一次", () => {
  const goals = [1,2].map(id => ({ knowledge_point_id:id, total:1, reserve:2, by_kind:{}, pool_by_kind:{ code_input:2, single_choice:1 } }));
  const bank = [
    {id:"a",kind:"code_input",knowledge_point_ids:[1,2]},
    {id:"b",kind:"code_input",knowledge_point_ids:[1]},
    {id:"c",kind:"single_choice",knowledge_point_ids:[2]},
  ];
  const missing = poolShortages(goals,bank);
  const gaps = [...missing.values()].flat();
  expect(gaps.sort()).toEqual(["code_input","code_input","single_choice"]);
  const actual = applyActivityPlan(suggestion([{...row(1, [], 3), draw: 1, pool_by_kind: { single_choice: 2, code_order: 2 }}]), [], "中");
  const goal = actual.goals[1];
  expect(goal.by_kind).toEqual({});
  expect(goal.total).toBe(1);
  expect(estimatePlan(costs, "中", [goal], [], [])).toMatchObject({
    poolCounts:{ single_choice:2, code_order:2 }, seconds:{single_choice:22.5, code_order:45}, minutes:2,
  });
});

it("同题型空位按绑定知识点抵扣，未绑定与已绑定的补题分开提交", async () => {
  const bindings = {boolean:[1,2,null],code_input:[3]};
  const rows = [{slot:"boolean",need:3,gap:2},{slot:"code_input",need:1,gap:1}]
    .map(r=>({...r,avail:0,draft:0,label:"题型"}));
  const slots = openPracticeSlots(bindings,rows,[{id:"b",kind:"boolean",knowledge_point_ids:[2]}],new Set([1,2,3]));
  expect(slots.map(s=>s.pointId)).toEqual([1,null,3]);
  const requests: Record<string,unknown>[] = [];
  vi.stubGlobal("fetch", async (_url:string, init:RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({id:"job"});
  });
  await submitFixedSlots(12,17,undefined,"中",slots);
  expect(requests).toEqual([
    expect.objectContaining({paper_mode:"fixed",point_quotas:[
      expect.objectContaining({knowledge_point_id:1,true_false:1}),
      expect.objectContaining({knowledge_point_id:3,code_input:1}),
    ]}),
    expect.objectContaining({paper_mode:"fixed",counts:expect.objectContaining({true_false:1})}),
  ]);
});

it("测验补题保留同型编程题的知识点顺序，客观题只补尚未占用的题位", async () => {
  const requests: Record<string,unknown>[] = [];
  vi.stubGlobal("fetch", async (_url:string, init:RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({id:"j"});
  });
  const slots = openPracticeSlots({single_choice:[1,2,null], design:[2,1,2], debug:[3]},
    [{slot:"single_choice",need:3,gap:2},{slot:"design",need:3,gap:2},{slot:"debug",need:1,gap:1}]
      .map(r=>({...r,avail:0,draft:0,label:"题型"})),
    [{id:"a",kind:"single_choice",knowledge_point_ids:[1]},
      {id:"b",kind:"python",coding_type:"design",knowledge_point_ids:[2]}], new Set([1,2,3]));
  const plan = {objectiveCounts:{single:2,multiple:0,true_false:0,fill_blank:0},objectiveTotal:2,
    codingCounts:{fill_code:0,design:2,debug:1},codingTotal:3,total:5};
  await submitAssessmentJobs(1,2,plan,[1,2,3],"中",assessmentBindings(slots,[1,2,3],plan));
  expect(requests).toHaveLength(2);
  expect(requests[0].point_quotas).toEqual([
    expect.objectContaining({knowledge_point_id:2,single:1}),
    expect.objectContaining({knowledge_point_id:1,single:1}),
  ]);
  expect(requests[1]).toMatchObject({slot_point_ids:{design:[1,2],debug:[3]},usage:"assessment"});
});

it("多标签题只占一位，缺口保留知识点和题型，预估排除备用题", () => {
  const plan = suggestion([row(1, ["single_choice","code_order"], 2),row(2,["single_choice"])]);
  const bank = [
    { id: "a", kind: "single_choice", knowledge_point_ids: [1,2] },
    { id: "b", kind: "single_choice", knowledge_point_ids: [1,3] },
  ];
  const applied = applyActivityPlan(plan, bank, "中");
  expect(applied.questions).toEqual(["b","a"]);
  expect(applied.goals).toEqual({});
  const rows = [{ slot: "code_order", gap: 1, need: 1, draft: 0, label: "排序", avail: 0 }];
  expect(estimatePlan(costs, "中", null, bank, rows).minutes).toBe(3);
  expect(openPracticeSlots(applied.pointIds, rows, bank, new Set([1,2])))
    .toEqual([{slot:"code_order", index:0, pointId:1}]);
});

it("编程练习只补缺题点，手动改变题型后按选择范围补题", () => {
  const plan = suggestion([row(1, ["design"]), row(2, ["design"])]);
  const occupied = [{id:"a", kind:"python", coding_type:"design", knowledge_point_ids:[1]}];
  const gap = {slot:"design", gap:1, need:2, draft:0, label:"设计", avail:1};
  expect(missingCodingPoints(plan, occupied, [gap])).toEqual([2]);
  expect(missingCodingPoints(plan, occupied, [{...gap,slot:"debug"}])).toBeNull();
});

it.each(["goals","fixed","programming","assessment","concept"] as const)("工作台 %s 仅点击后配题，按方案补题，手动配置可用", async scene => {
  const user = userEvent.setup();
  const plans: Record<string,unknown>[] = [];
  const jobs: Record<string,unknown>[] = [];
  const category = scene === "assessment" ? "assessment" : scene === "programming" || scene === "concept" ? "programming_practice" : "objective_practice";
  const slot = scene === "programming" ? "design" : "single_choice";
  let approved = false;
  const code = {id:"c1", title:"切片取值", kind:"python", slot:"design", coding_type:"design",
    has_samples:true, knowledge_point_ids:[81], knowledge_point_titles:["索引"], usage:"both",
    can_approve:true, prompt_preview:"按索引获取元素", difficulty:"中", usages:[]};
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname.endsWith("/inventory")) return Response.json({
      chapter_id: 17, category, chapter_title: "数据结构", difficulty: "all", total_ready: Number(approved),
      total_draft: Number(scene === "programming" && !approved),
      seconds_by_slot: costs, ready_by_slot: {}, draft_by_slot: {}, untagged_ready: 0, existing_activities: [],
      points: [{id: 81, title: "索引", ready_total: 0, draft_total: 0, ready_by_slot: {}, draft_by_slot: {}}],
    });
    if (url.pathname.endsWith("/plan")) {
      plans.push(body);
      if (scene === "concept") return Response.json({...suggestion([]), strategy:"建议改用客观练习。", estimated_seconds:0});
      return Response.json(suggestion([scene === "goals" ? {...row(81, [], 2), draw: 1, pool_by_kind: {single_choice:1, code_order:2}} : row(81, [slot])]));
    }
    if (url.pathname.endsWith("/question-candidates")) return Response.json(approved ? [{...code,status:"ready"}] : []);
    if (url.pathname.endsWith("/drafts")) return Response.json({items:[code], total:1});
    if (url.pathname.endsWith("/questions/batch-approve")) {
      approved = true;
      return Response.json({approved_ids:["c1"], errors:[]});
    }
    if (url.pathname.endsWith("/questions/c1")) return Response.json({...code, samples:[], options:[]});
    if (url.pathname.endsWith("/paper")) {
      const mode = url.searchParams.get("mode") ?? "fixed";
      if (scene === "fixed" && init?.method !== "PUT") {
        const state = {
          title: "恢复的题单", quotas: {}, fixedTarget: {total: 4, preset: "balanced", pointIds: {single_choice:[81]}},
          selectedKpIds: [81], fillDiff: "中", fillPreset:"choice_mix", fillRatios:{single:60,multiple:20,true_false:20,fill_blank:0},
          difficulty: "all", splitCoding: false, assessmentOnly:false, includeUntagged:false,
          goalsMap: {81:{knowledge_point_id:81,total:1,reserve:1,by_kind:{}}},
        };
        return Response.json({ mode, paper:{state, question_ids:[],job_ids:[]}, revision:1, jobs:[],questions:[] });
      }
      return Response.json({ paper: null, revision: 0, jobs: [], questions: [] });
    }
    if (url.pathname.endsWith("/jobs")) return Response.json({ jobs: [] });
    if (url.pathname.endsWith("/generate")) {
      jobs.push(body);
      return Response.json({ detail: "演示失败" }, {status:503});
    }
    return Response.json({});
  });
  render(<ActivityWizardModal open courseId={12} chapterId={17}
    initialKind={scene === "concept" ? "programming" : scene === "assessment" || scene === "programming" ? scene : "objective"}
    onOpenChange={vi.fn()} onSaved={vi.fn()} />);
  const click = async (name: string | RegExp) => user.click(await screen.findByRole("button",{name}));
  expect(await screen.findByRole("button",{name:"AI 智能分配"})).toBeVisible();
  await click("手动配置");
  if (scene === "fixed") {
    await click(/改用固定题单/);
    expect(await screen.findByLabelText("第 1 题知识点")).toHaveTextContent("索引");
    await click(/切回按知识点抽题/);
    await screen.findByRole("button",{name:/改用固定题单/});
  }
  await click("AI 智能配题");
  if (scene === "fixed") await click("固定题单");
  await click(/30\s*分钟/);
  expect(plans).toHaveLength(0);
  await click("AI 智能分配");
  if (scene === "concept") {
    expect(await screen.findByText("建议改用客观练习。")).toBeVisible();
    expect(screen.queryByRole("button",{name:/AI 补齐/})).toBeNull();
    expect(screen.getByRole("button",{name:"创建并发布"})).toBeDisabled();
    expect(jobs).toHaveLength(0);
    await click("手动配置");
    expect(screen.getByRole("button",{name:"AI 智能配题"})).toBeVisible();
    return;
  }
  expect(await screen.findByText("理解边界与下标")).toBeVisible();
  expect(screen.queryByRole("button",{name:"查看配题理由"})).toBeNull();
  if (scene === "goals") expect(screen.getByText(/题池目标 3 道，含 2 道备用题/)).toBeVisible();
  if (scene === "fixed" || scene === "assessment") expect(screen.getByLabelText("第 1 题知识点")).toHaveTextContent("索引");
  expect(plans).toEqual([expect.objectContaining({
    minutes:30, chapter_id:17, category, mode:scene === "goals" ? "goals" : "fixed",
  })]);
  expect(jobs).toHaveLength(0);
  await click(/AI 补齐/);
  await waitFor(() => expect(jobs).toHaveLength(1));
  if (scene === "programming") expect(jobs[0]).toMatchObject({counts:{design:1}, knowledge_point_ids:[81]});
  else {
    expect(jobs[0]).toMatchObject({usage:scene === "assessment" ? "assessment" : "both",
      point_quotas: [expect.objectContaining({knowledge_point_id:81, single:1, ...(scene === "goals" ? {code_order:2} : {})})]});
    if (scene !== "assessment") expect(jobs[0].paper_mode).toBe(scene);
  }
  expect(plans).toHaveLength(1);
  if (scene === "programming") {
    await click(/审核草稿/);
    await click(/一键全部通过/);
    await waitFor(() => expect(approved).toBe(true));
    await click(/返回配置/);
    expect(await screen.findByRole("button",{name:"创建并发布"})).toBeEnabled();
    expect(screen.queryByRole("button",{name:/AI 补齐/})).toBeNull();
  }
});
