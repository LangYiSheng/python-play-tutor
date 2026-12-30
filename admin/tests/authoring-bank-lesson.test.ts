import { describe, expect, it, vi } from "vitest";
import {
  asChapterPlan, chapterRows, initialBankPlan, initialDistribution, maxBatch, maxCoding, maxColumn, resize, slotsOf,
  sum, topicsOf, totalsOf, updateScope,
} from "@/features/authoring/bank/distribution";
import {
  addToSelected, assign, buildRows, changeAmount, keyFor, lessonSelection, pageRange, snapshotOf, switchPage,
  toggleQuestion, type LessonPlanState,
} from "@/features/authoring/lesson/selection";
import { insertApprovedLesson, reconcile } from "@/features/authoring/lesson/insert";
import type { KnowledgeChapter } from "@/lib/course-studio-api";
import {
  materialBlocksApi, type InsertedPageItem, type InsertedPageQuestion, type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";

function chapter(id: number, ...points: number[]): KnowledgeChapter {
  return {
    id, title: "章" + id, order_index: id, stable_id: String(id), materials: [],
    points: points.map((point) => ({
      id: point, chapter_id: id, title: "知识点" + point, sources: [], question_count: 0,
      brief: "", section: "", stable_id: String(point),
    })),
  };
}

describe("跨章节命题", () => {
  const topics = topicsOf([chapter(2, 21, 22), chapter(3, 31, 32)]);
  it("保留总数均分，手调后只改对应知识点，恢复后题位与原归属一致", () => {
    const start = initialDistribution(topics, 3);
    expect(start.scope).toEqual([31, 32]);
    const cross = updateScope(start, [22, 31, 32]);
    expect(cross.scope.map((id) => sum(cross.rows[id]))).toEqual([2, 2, 2]);
    const tuned = resize(cross, 9, 2, 22);
    expect(tuned.rows[31]).toEqual(cross.rows[31]);
    const expanded = updateScope(tuned, [21, 22, 32]);
    expect(sum(expanded.rows[21])).toBe(0);
    expect(expanded.rows[22][9]).toBe(2);
    const slots = slotsOf(expanded, topics);
    expect(slots.filter((s) => s.kind === "python")).toEqual([
      expect.objectContaining({ chapter_id: 2, point_id: 22, coding_type: "design" }),
      expect.objectContaining({ chapter_id: 2, point_id: 22, coding_type: "design" }),
    ]);
    expect(slots.some((s) => s.chapter_id === 3 && s.point_id === 32)).toBe(true);
    expect(new Set(slots.map((s) => s.id)).size).toBe(slots.length);
    const saved = JSON.parse(JSON.stringify(expanded));
    expect(slotsOf(initialDistribution(topics, 2, 21, undefined, saved), topics)).toEqual(slots);
  });

  it("从分布空格只补一个指定题型，编程合计和整批均有上限", () => {
    let plan = initialDistribution(topics, 3, 21, "debug");
    expect(slotsOf(plan, topics)).toEqual([
      expect.objectContaining({ chapter_id: 2, point_id: 21, kind: "python", coding_type: "debug" }),
    ]);
    plan = resize(resize(plan, 7, 1000), 9, 1000);
    expect(sum(totalsOf(plan).slice(7))).toBe(maxCoding);
    for (let k = 0; k < 7; k++) plan = resize(plan, k, 1000, 21);
    expect(totalsOf(plan)[0]).toBe(maxColumn);
    expect(slotsOf(plan, topics)).toHaveLength(maxBatch);
  });

  it("清空知识点保留逐章题型和题量，章节与知识点编号相同也能恢复", () => {
    const chapters = [chapter(2, 3, 5), chapter(3, 2), chapter(4)];
    const points = topicsOf(chapters);
    const initial = initialBankPlan(chapters, 2, 3, "fill");
    const cross = resize(updateScope(initial, [3, 5, 2]), 9, 2, 2);
    const plan = asChapterPlan(cross, points);
    expect(plan.scope).toEqual([2, 3]);
    expect(totalsOf(plan)).toEqual(totalsOf(cross));
    const slots = slotsOf(plan, chapterRows(chapters));
    expect(slots.map((s) => [s.chapter_id, s.point_id, s.coding_type ?? s.kind]))
      .toEqual([[2, null, "fill"], [3, null, "design"], [3, null, "design"]]);
    const restored = initialBankPlan(chapters, 4, 3, undefined, JSON.parse(JSON.stringify(plan)));
    expect(slotsOf(restored, chapterRows(chapters))).toEqual(slots);
    const empty = initialBankPlan(chapters, 4, undefined, "single_choice");
    expect(slotsOf(resize(empty, 0, 2), chapterRows(chapters)))
      .toEqual(Array(2).fill(expect.objectContaining({ chapter_id: 4, point_id: null })));
  });
});

function question(id: string, extra?: Partial<InsertedPageQuestion>): InsertedPageQuestion {
  return {
    id, title: id, prompt: "题干", kind: "single_choice", options: ["A", "B"], status: "ready",
    knowledge_point_ids: [21, 22], usages: [], used_in_assessment: false, used_in_practice: false,
    used_in_inserted_page: false, ...extra,
  };
}

function recommendation(point: number, after: number): InsertedPageRecommendation {
  return {
    knowledge_point_id: point, knowledge_point_title: "知识点" + point, section: "", pages: [after],
    after_page_no: after, review_page_no: after, title: "练习" + point, already_exists: false, available_ready_count: 1,
    recommended_questions: [], needs_ai_generation: false,
    candidate_questions: [
      question("后页", { source_page_no: after + 1 }), question("试卷", { used_in_assessment: true }),
      question("练习", { used_in_practice: true }), question("随堂", { used_in_inserted_page: true }),
      question("其他", { knowledge_point_ids: [44] }), question("共用"),
    ],
  };
}

function item(...ids: string[]): InsertedPageItem {
  return {
    id: 11, material_id: 9, after_page_no: 2, sort_order: 0, block_type: "exercise", title: "练习21",
    knowledge_point_id: 21, knowledge_point_title: "知识点21", review_page_no: 2, missing_question_ids: [],
    config: { question_ids: ids }, questions: ids.map((id) => question(id)),
  };
}

describe("随堂出题与回填", () => {
  const unit = chapter(2, 21, 22);
  const resources = { items: [], candidates: [], recommendations: [recommendation(21, 2), recommendation(22, 4)] };

  it("忽略其他知识点、后页和已用题，在各页间去重，全部新题时不使用旧题", () => {
    const rows = buildRows(unit, resources);
    expect(rows[0].candidates.map((q) => q.id)).toEqual(["共用"]);
    const reuse = lessonSelection(1, 9, 2, true, false, rows, "批量");
    expect(reuse.slots).toEqual([expect.objectContaining({ point_id: 22, after_page_no: 4 })]);
    const assigned = assign(rows, false);
    rows[0].page = toggleQuestion(rows[0].page, rows[0].candidates[0], assigned);
    expect([...assign(rows, false).keys()]).toEqual([rows[1].page.slots[0].id]);
    const fresh = lessonSelection(1, 9, 2, true, true, rows, "批量");
    expect(fresh.source).toBe("all_new");
    expect(fresh.slots.map((s) => [s.point_id, s.after_page_no])).toEqual([[21, 2], [22, 4]]);
    expect(reconcile(fresh.initial as LessonPlanState, [], { [fresh.slots[0].id]: "新题" }).updates).toEqual([
      expect.objectContaining({ after_page_no: 2, question_ids: ["新题"], expected_page: "empty" }),
    ]);
  });

  it("同一收尾页只允许一个知识点，已保存内容不可超出每页五题", () => {
    const rows = buildRows(unit, { ...resources, recommendations: [recommendation(21, 2), recommendation(22, 2)] });
    expect(rows.map((r) => r.page.enabled)).toEqual([true, false]);
    expect(switchPage(rows, keyFor(rows[1].page), true).map((r) => r.page.enabled)).toEqual([false, true]);
    const page = { ...rows[0].page, question_ids: ["原1", "原2"] };
    expect(changeAmount(page, "fill", 10).slots.length).toBe(3);
  });

  it("关联课件页按真实区间列出，插页不越过已讲页，不移动已有随堂", () => {
    const rec = { ...recommendation(21, 8), pages: [1, 2, 3, 6, 7, 8] };
    const data = { ...resources, recommendations: [rec] };
    const row = buildRows(unit, data)[0];
    expect(pageRange(row.sourcePages)).toEqual("1–3、6–8");
    expect(row.page.after_page_no).toBe(8);
    const draft = { insertedPageId: null, afterPageNo: 5, title: "练习", knowledgePointId: 21, reviewPageNo: 1, existingQuestionIds: [] };
    expect(buildRows(unit, data, draft)[0].sourcePages).toEqual([1, 2, 3, 5]);
    expect(buildRows(unit, data, { ...draft, knowledgePointId: null })[0].sourcePages).toEqual([5]);
    const [blocked] = buildRows(unit, { ...data, items: [item("原题")], recommendations: [{ ...rec, existing_page_id: 11 }] });
    expect(blocked.issue).toContain("第 2 页");
    expect(blocked.page.enabled).toBe(false);
  });

  it("默认跳过已配置的随堂，手动选回后批量加题跳过已满和未选项", () => {
    const saved = item("甲", "乙", "丙", "丁");
    const rows = buildRows(chapter(2, 21, 22, 23), {
      ...resources, items: [saved], recommendations: [
        { ...recommendation(21, 2), existing_page_id: 11 },
        recommendation(22, 4), { ...recommendation(23, 6), candidate_questions: [question("填空", { kind: "fill" })] },
      ],
    });
    expect(rows.map((r) => r.page.slots.map((s) => s.kind)))
      .toEqual([[], ["single_choice"], ["single_choice"]]);
    expect(rows[0].page.enabled).toBe(false);
    const includeSaved = switchPage(rows, keyFor(rows[0].page), true);
    const active = switchPage(includeSaved, keyFor(rows[2].page), false);
    const next = addToSelected(active, "boolean");
    expect([next.added, next.full]).toEqual([1, 1]);
    expect(next.rows[0]).toBe(includeSaved[0]);
    expect(next.rows[0].page.question_ids).toEqual(saved.config.question_ids);
    expect(next.rows[1].page.slots.map((s) => s.kind)).toEqual(["single_choice", "boolean"]);
    expect(next.rows[2].page.slots).toHaveLength(0);
    expect(active[1].page.slots).toHaveLength(1);
    expect(switchPage(active, keyFor(rows[2].page), true)[2].page.slots[0].kind).toBe("single_choice");
  });

  it("支持部分通过、乱序审批及断线重试，拒绝覆盖他人修改", async () => {
    const original = item("原题");
    const draft = { insertedPageId: 11, afterPageNo: 2, title: "练习21", knowledgePointId: 21, reviewPageNo: 2,
      existingQuestionIds: ["原题"], expectedPage: snapshotOf(original) };
    const rows = buildRows(unit, { ...resources, items: [original] }, draft);
    rows[0].page = changeAmount(rows[0].page, "fill", 1);
    const { initial, slots } = lessonSelection(1, 9, 2, false, true, rows, draft.title);
    const plan = initial as LessonPlanState;
    const accepted = { [slots[1].id]: "乙" };
    expect(reconcile(plan, [original], accepted).updates).toEqual([
      expect.objectContaining({ inserted_page_id: 11, question_ids: ["原题", "乙"], expected_page: snapshotOf(original) }),
    ]);
    const appended = item("原题", "乙");
    const all = { ...accepted, [slots[0].id]: "甲" };
    expect(reconcile(plan, [appended], accepted).updates).toEqual([]);
    expect(reconcile(plan, [appended], all).updates[0].question_ids).toEqual(["原题", "甲", "乙"]);
    for (const changed of [[], [item("另选")], [{ ...appended, title: "其他" }], [item("原题", "其他")]]) {
      expect(() => reconcile(plan, changed, all)).toThrow("已变更");
    }
    const list = vi.spyOn(materialBlocksApi, "list").mockResolvedValue({
      material_id: 9, total_pages: 5, items: [item("原题", "甲", "乙")],
    });
    const apply = vi.spyOn(materialBlocksApi, "applyRecommendations");
    await expect(insertApprovedLesson(1, initial, all, draft)).resolves.toEqual({ pageId: 11, ids: ["原题", "甲", "乙"] });
    expect(apply).not.toHaveBeenCalled();
    await expect(insertApprovedLesson(2, initial, all, draft)).rejects.toThrow("无法确认");
    expect(list).toHaveBeenCalledTimes(1);
  });
});
