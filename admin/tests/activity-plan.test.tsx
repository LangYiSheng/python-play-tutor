import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ActivityWizardModal } from "@/features/assessments/activity-wizard-modal";
import { applyActivityPlan, estimatePlan, planGaps } from "@/features/assessments/activity-plan";
import type { ActivityPlan } from "@/lib/course-studio-api";

const row = (id: number, slots: string[], reserve = 0) => ({
  knowledge_point_id: id, slots, pages: [2], reason: "测试边界条件", reserve,
});
const suggestion = (rows: ActivityPlan["rows"]) => ({
  rows, strategy: "理解边界与下标", trimmed: 0, estimated_seconds: 90,
});
const costs: Record<string, [number,number,number]> = {
  single_choice: [30,45,60], code_order: [60,90,150], design: [300,600,900],
};

afterEach(() => vi.unstubAllGlobals());

it("多标签题只占一位，缺口保留知识点和题型，预估排除备用题", () => {
  const plan = suggestion([row(1, ["single_choice","code_order"], 2),row(2,["single_choice"])]);
  const bank = [
    { id: "a", kind: "single_choice", knowledge_point_ids: [1,2] },
    { id: "b", kind: "single_choice", knowledge_point_ids: [1,3] },
  ];
  const applied = applyActivityPlan(plan, bank, "中");
  expect(applied.questions).toEqual(["b","a"]);
  expect(estimatePlan(costs, "中", Object.values(applied.goals), [], []).minutes).toBe(3);
  const gaps = planGaps(plan, bank, [{ slot: "code_order", gap: 1, need: 1, draft: 0, label: "排序", avail: 0 }]);
  expect(gaps.quotas).toEqual([expect.objectContaining({ knowledge_point_id: 1, code_order: 1 })]);
});

it.each(["goals","fixed","programming","assessment"] as const)("工作台 %s 仅点击后配题，按方案补题，手动配置可用", async scene => {
  const user = userEvent.setup();
  const plans: Record<string,unknown>[] = [];
  const jobs: Record<string,unknown>[] = [];
  const category = scene === "assessment" ? "assessment" : scene === "programming" ? "programming_practice" : "objective_practice";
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
      return Response.json(suggestion([row(81, [slot], scene === "goals" ? 1 : 0)]));
    }
    if (url.pathname.endsWith("/question-candidates")) return Response.json(approved ? [{...code,status:"ready"}] : []);
    if (url.pathname.endsWith("/drafts")) return Response.json({items:[code], total:1});
    if (url.pathname.endsWith("/questions/batch-approve")) {
      approved = true;
      return Response.json({approved_ids:["c1"], errors:[]});
    }
    if (url.pathname.endsWith("/questions/c1")) return Response.json({...code, samples:[], options:[]});
    if (url.pathname.endsWith("/paper")) {
      const mode = url.searchParams.get("mode") ?? "goals";
      if (scene === "fixed" && init?.method !== "PUT") {
        const state = {
          title: "恢复的题单", quotas: {}, fixedTarget: {total: 4, preset: "balanced"},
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
    initialKind={scene === "assessment" || scene === "programming" ? scene : "objective"}
    onOpenChange={vi.fn()} onSaved={vi.fn()} />);
  const click = async (name: string | RegExp) => user.click(await screen.findByRole("button",{name}));
  expect(await screen.findByRole("button",{name:"AI 智能分配"})).toBeVisible();
  await click("手动配置");
  if (scene === "fixed") {
    await click(/改用固定题单/);
    await click(/切回按知识点抽题/);
    await screen.findByRole("button",{name:/改用固定题单/});
  }
  await click("AI 智能配题");
  if (scene === "fixed") await click("固定题单");
  await click(/30\s*分钟/);
  expect(plans).toHaveLength(0);
  await click("AI 智能分配");
  await screen.findByRole("button",{name:"查看配题理由"});
  expect(screen.queryByText("理解边界与下标")).toBeNull();
  await click("查看配题理由");
  expect(await screen.findByText("理解边界与下标")).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByText("理解边界与下标")).toBeNull());
  expect(plans).toEqual([expect.objectContaining({
    minutes:30, chapter_id:17, category, mode:scene === "goals" ? "goals" : "fixed",
  })]);
  expect(jobs).toHaveLength(0);
  await click(/AI 补齐/);
  await waitFor(() => expect(jobs).toHaveLength(1));
  if (scene === "programming") expect(jobs[0]).toMatchObject({counts:{design:1}, knowledge_point_ids:[81]});
  else {
    expect(jobs[0]).toMatchObject({usage:scene === "assessment" ? "assessment" : "both",
      point_quotas: [expect.objectContaining({knowledge_point_id:81, single:expect.any(Number)})]});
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
