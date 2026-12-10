import { createElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { graphLayout, type GraphData, type GraphQuestion, type Job, type MaterialDetail, type PointDetail } from "@/features/content-workspace/graph-layout";
import { StudioGraphCanvas } from "@/features/content-workspace/studio-graph-canvas";
import { buildKnowledgeTree } from "@/features/content-workspace/studio-graph-layout";
import { computeRadialScene } from "@/features/content-workspace/studio-graph-radial";
import type { KnowledgeOverview } from "@/lib/course-studio-api";

afterEach(() => {
  vi.restoreAllMocks();
});

const data: GraphData = {
  title: "计算思维",
  chapters: [{ id: 3, title: "变量" }],
  materials: [{ id: 4, title: "变量与赋值", status: "ready", kind: "pdf", chapter_ids: [3] }],
};
const point: PointDetail = { id: 5, title: "变量赋值", chapter_id: 3, questions: 6, sources: [{ material_id: 4, pages: [2] }] };
const material: MaterialDetail = { points: [{ ...point, pages: [2] }], pages: 5, narrations: 1, drafts: 1, audio: 0 };

describe("教师课程图谱", () => {
  it("选择章节保留全貌，点进一个知识点后只展开该点及真实来源", () => {
    const chapter = { kind: "chapter" as const, id: 3 };
    const all = graphLayout(data, null, null, []);
    const selected = graphLayout(data, chapter, null, []);
    expect(selected).toEqual(all);
    const selectedPoint = graphLayout(data, chapter, null, [], point);
    expect(selectedPoint.links).toContainEqual({ from: "chapter-3", to: "point-5" });
    expect(selectedPoint.links).toContainEqual({ from: "material-4", to: "point-5" });
    const deck = graphLayout(data, { kind: "material", id: 4 }, material, []);
    expect(deck.cards.map(c => c.key)).toEqual(expect.arrayContaining(["point-5", "narration-4"]));
  });

  it("不同运行的任务节点使用独立身份，失败、中断和取消不显示运行中的动画", () => {
    const task: Job = { id: 12, run_id: 21, material_id: 4, kind: "generate", stage: "script", queued: false,
      done: 2, total: 5, status: "running", percent: 40 };
    const jobs = [task, { ...task, run_id: 19, status: "interrupted" }, { ...task, run_id: 17, status: "failed" },
      { ...task, run_id: 15, status: "cancelled", percent: null, done: 0, total: 0 }];
    const view = graphLayout(data, { kind: "material", id: 4 }, material, jobs);
    const overview = graphLayout(data, null, null, jobs);
    expect(overview.cards.find(c => c.key === "material-4")?.caption).toContain("40%");
    expect(overview.cards.filter(c => c.kind === "task")).toEqual([]);
    expect(view.cards.find(c => c.key === "task-21")?.caption).toContain("40%");
    expect(view.links.filter(l => l.active).map(l => l.to)).toEqual(["task-21"]);
    expect(view.links.filter(l => l.failed).map(l => l.to)).toEqual(["task-19", "task-17"]);
    expect(view.cards.find(c => c.key === "task-15")?.caption).not.toMatch(/%/);
  });

  it("按页展开关联题目，同一道跨知识点题目只有一个节点", () => {
    const question: GraphQuestion = { id: "test-1", title: "变量操作", kind: "boolean", status: "draft", source_type: "imported",
      prompt: "判断赋值表达式", chapter_ids: [3], points: [point, { id: 7, title: "表达式", chapter_id: 3 }], sources: [{ material_id: 4, pages: [2] }] };
    const other = { ...question, id: "test-2" };
    const page = graphLayout(data, null, null, [], point, [question, other], question);
    expect(page.cards.filter(c => c.kind === "question")).toHaveLength(2);
    expect(page.links.filter(l => l.to === "question-test-1").map(l => l.from).sort()).toEqual(["chapter-3", "material-4", "point-5", "point-7"]);
    expect(page.links.filter(l => l.to === "question-test-2")).toEqual([{ from: "point-5", to: "question-test-2" }]);
    expect(graphLayout(data, null, null, [], point, [other]).cards.some(c => c.key === "question-test-1")).toBe(false);
    const orphan = { ...question, points: [], chapter_ids: [], sources: [] };
    const located = graphLayout(data, null, null, [], undefined, [], orphan);
    expect(located.links.filter(l => l.to === "question-test-1")).toEqual([{ from: "course-0", to: "question-test-1" }]);
  });

  it("StudioGraphCanvas 使用 role=group 暴露内部节点按钮键盘交互，合并 rAF 拖拽并在 pointercancel 时清理拖拽状态", () => {
    const rafMap = new Map<number, FrameRequestCallback>();
    let nextRafId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      nextRafId += 1;
      rafMap.set(nextRafId, cb);
      return nextRafId;
    });
    const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafMap.delete(id);
    });

    const overview: KnowledgeOverview = {
      chapters: [
        {
          id: 1,
          stable_id: "ch-1",
          order_index: 1,
          title: "第一章 基础语法",
          materials: [],
          points: [
            {
              id: 101,
              stable_id: "pt-101",
              chapter_id: 1,
              title: "变量与赋值",
              section: "1.1 变量",
              brief: "变量绑定对象",
              question_count: 3,
              sources: [{ material_id: 4, material_title: "讲义", pages: [2, 3] }],
            },
          ],
        },
      ],
    };
    const root = buildKnowledgeTree(overview, "Python 程序设计", "all");
    const onSelect = vi.fn();

    render(
      createElement(StudioGraphCanvas, {
        root,
        mode: "tree",
        selectedId: "",
        onSelect,
      }),
    );

    const flushRaf = (ts = 16) => {
      const pending = [...rafMap.entries()];
      rafMap.clear();
      for (const [, cb] of pending) cb(ts);
    };

    expect(screen.queryByRole("img", { name: "PPT 知识点图谱画布" })).toBeNull();
    const svg = screen.getByRole("group", { name: "PPT 知识点图谱画布" });
    Object.defineProperty(svg, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(svg, "clientHeight", { value: 500, configurable: true });
    act(() => {
      flushRaf(16);
    });
    const initialViewBox = svg.getAttribute("viewBox");

    const pointNode = screen.getByRole("button", { name: "变量与赋值" });
    expect(pointNode).toHaveAttribute("tabindex", "0");
    pointNode.focus();
    fireEvent.keyDown(pointNode, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe("p:101");

    fireEvent.keyDown(pointNode, { key: " " });
    expect(onSelect).toHaveBeenCalledTimes(2);

    // Drag coalesces multiple pointermoves into a single rAF viewBox update and suppresses click selection
    fireEvent.pointerDown(svg, { button: 0, clientX: 100, clientY: 100 });
    expect(svg).toHaveClass("grabbing");
    fireEvent.pointerMove(svg, { clientX: 120, clientY: 110 });
    fireEvent.pointerMove(svg, { clientX: 150, clientY: 130 });
    fireEvent.pointerMove(svg, { clientX: 180, clientY: 150 });
    expect(rafMap.size).toBe(1);
    expect(svg.getAttribute("viewBox")).toBe(initialViewBox);

    act(() => {
      flushRaf(32);
    });
    const pannedViewBox = svg.getAttribute("viewBox");
    expect(pannedViewBox).not.toBe(initialViewBox);

    // Click right after drag does not select node
    fireEvent.click(pointNode);
    expect(onSelect).toHaveBeenCalledTimes(2);
    fireEvent.pointerUp(window);

    // pointercancel cleans up grabbing class, cancels pending rAF pan, and clears dragRef immediately
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    expect(svg).toHaveClass("grabbing");
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 260, clientY: 250 });
    expect(rafMap.size).toBe(1);

    // Another pointer's pointercancel/pointerup must NOT interrupt pointerId 1 drag
    fireEvent.pointerCancel(window, { pointerId: 2 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(svg).toHaveClass("grabbing");
    expect(rafMap.size).toBe(1);
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 290, clientY: 270 });
    expect(rafMap.size).toBe(1);

    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(rafMap.size).toBe(0);
    expect(svg).not.toHaveClass("grabbing");
    expect(svg.getAttribute("viewBox")).toBe(pannedViewBox);

    // Subsequent click after pointercancel is NOT blocked by stale dragRef.moved
    fireEvent.click(pointNode);
    expect(onSelect).toHaveBeenCalledTimes(3);
  });

  it("两章星盘全部展开时严格左右对称分居，避免大章跨半圆绕中心长弧线", () => {
    const ch1Points = Array.from({ length: 16 }, (_, idx) => ({
      id: 100 + idx,
      stable_id: `kp-1-${idx}`,
      chapter_id: 1,
      title: `第一章知识点 ${idx + 1}`,
      section: idx < 8 ? "1.1 基础概念" : "1.2 进阶操作",
      brief: "",
      question_count: 1,
      sources: [],
    }));
    const ch2Points = Array.from({ length: 4 }, (_, idx) => ({
      id: 200 + idx,
      stable_id: `kp-2-${idx}`,
      chapter_id: 2,
      title: `第二章知识点 ${idx + 1}`,
      section: "2.1 流程控制",
      brief: "",
      question_count: 1,
      sources: [],
    }));
    const overview: KnowledgeOverview = {
      chapters: [
        { id: 1, stable_id: "ch-1", title: "第一章", order_index: 1, materials: [], points: ch1Points },
        { id: 2, stable_id: "ch-2", title: "第二章", order_index: 2, materials: [], points: ch2Points },
      ],
    };
    const root = buildKnowledgeTree(overview, "Python 课程", "all");
    const scene = computeRadialScene(root, "all", [], false);
    expect(scene).not.toBeNull();
    const ring1 = scene!.rings.find((r) => r.depth === 1)?.nodes ?? [];
    expect(ring1).toHaveLength(2);
    expect(ring1[0].theta).toBeCloseTo(0, 5);
    expect(ring1[1].theta).toBeCloseTo(Math.PI, 5);

    const ch1Leaves = scene!.allNodes.filter((n) => n.groupId === ring1[0].id && n.node.kind === "point");
    const ch2Leaves = scene!.allNodes.filter((n) => n.groupId === ring1[1].id && n.node.kind === "point");
    expect(ch1Leaves).toHaveLength(16);
    expect(ch2Leaves).toHaveLength(4);
    // Chapter 1 strictly stays in right hemisphere (cos > 0), Chapter 2 strictly in left hemisphere (cos < 0)
    expect(ch1Leaves.every((n) => Math.cos(n.theta) > 0)).toBe(true);
    expect(ch2Leaves.every((n) => Math.cos(n.theta) < 0)).toBe(true);
  });
});
