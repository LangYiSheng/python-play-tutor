import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioGraphCanvas } from "@/features/content-workspace/studio-graph-canvas";
import {
  buildKnowledgeTree,
  computeGraphLayout,
  computeRadialLabelScales,
  RADIAL_BASE_FONT_PX,
} from "@/features/content-workspace/studio-graph-layout";
import {
  hasActiveCourseGraphTasks,
  useGraphData,
} from "@/features/content-workspace/use-graph-data";
import type { KnowledgeOverview } from "@/lib/course-studio-api";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("教师课程图谱", () => {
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

  it("keeps radial Chinese leaf labels at readable tilt angles and widens center course title pill", () => {
    const chapters = [1, 2, 3, 4].map((chIdx) => ({
      id: chIdx,
      stable_id: `ch-${chIdx}`,
      order_index: chIdx,
      title: `第${chIdx}章 核心概念${chIdx}`,
      materials: [],
      points: [1, 2, 3, 4].map((ptIdx) => ({
        id: chIdx * 100 + ptIdx,
        stable_id: `pt-${chIdx}-${ptIdx}`,
        chapter_id: chIdx,
        title: `知识点名称_${chIdx}_${ptIdx}`,
        section: `${chIdx}.${ptIdx} 小节`,
        brief: "简介",
        question_count: 1,
        sources: [],
      })),
    }));

    const root = buildKnowledgeTree({ chapters }, "Python 程序设计与人工智能", "all");
    expect(root).not.toBeNull();
    expect(root!.shortLabel).toBe("Python 程序设计与人工智能");

    const radial = computeGraphLayout(root, "radial");
    const leaves = radial.nodes.filter((n) => n.children.length === 0 && n.depth > 0);
    expect(leaves.length).toBe(16);
    for (const leaf of leaves) {
      expect(Math.abs(leaf.rot)).toBeLessThanOrEqual(22);
    }

    // At 1280×800 (canvas ~1160×670 after collapsing right overview), scale compensation keeps labels legible (>= 10px)
    const fitScale = Math.min(1160 / radial.width, 670 / radial.height);
    expect(fitScale).toBeGreaterThan(0.55);
    const scales = computeRadialLabelScales(fitScale);
    expect(RADIAL_BASE_FONT_PX.leaf * scales.leaf * fitScale).toBeGreaterThanOrEqual(10);
    expect(RADIAL_BASE_FONT_PX.chapter * scales.chapter * fitScale).toBeGreaterThanOrEqual(12);
    expect(scales.focus).toBeGreaterThanOrEqual(scales.leaf);

    // StudioGraphCanvas exposes scale-compensated radial leaf boost when fitted into 1160×670
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    render(
      createElement(StudioGraphCanvas, {
        root,
        mode: "radial",
        selectedId: "",
        onSelect: vi.fn(),
      }),
    );
    const svg = screen.getByRole("group", { name: "PPT 知识点图谱画布" });
    Object.defineProperty(svg, "clientWidth", { value: 1160, configurable: true });
    Object.defineProperty(svg, "clientHeight", { value: 670, configurable: true });
    act(() => {
      while (rafQueue.length > 0) rafQueue.shift()?.(16);
    });
    expect(Number(svg.getAttribute("data-render-scale"))).toBeGreaterThan(0.55);
    expect(Number(svg.getAttribute("data-radial-leaf-scale"))).toBeGreaterThan(1);
  });

  it("keeps radial <g class='lg-nodes'> DOM order strictly stable during Tab and Arrow navigation without jumping out early", async () => {
    // 1 course + 2 chapters + 4 sections + 6 points = 13 focusable nodes
    const overview: KnowledgeOverview = {
      chapters: [
        {
          id: 1,
          stable_id: "ch-1",
          order_index: 1,
          title: "第一章 基础语法",
          materials: [],
          points: [
            { id: 101, stable_id: "pt-101", chapter_id: 1, title: "变量定义", section: "1.1 变量", brief: "", question_count: 1, sources: [] },
            { id: 102, stable_id: "pt-102", chapter_id: 1, title: "命名规则", section: "1.1 变量", brief: "", question_count: 1, sources: [] },
            { id: 103, stable_id: "pt-103", chapter_id: 1, title: "整数与浮点", section: "1.2 类型", brief: "", question_count: 1, sources: [] },
          ],
        },
        {
          id: 2,
          stable_id: "ch-2",
          order_index: 2,
          title: "第二章 流程控制",
          materials: [],
          points: [
            { id: 201, stable_id: "pt-201", chapter_id: 2, title: "条件分支", section: "2.1 分支", brief: "", question_count: 1, sources: [] },
            { id: 202, stable_id: "pt-202", chapter_id: 2, title: "for 循环", section: "2.2 循环", brief: "", question_count: 1, sources: [] },
            { id: 203, stable_id: "pt-203", chapter_id: 2, title: "while 循环", section: "2.2 循环", brief: "", question_count: 1, sources: [] },
          ],
        },
      ],
    };

    const root = buildKnowledgeTree(overview, "Python 程序设计", "all");
    const selectedIds: string[] = [];

    function RadialHarness() {
      const [selectedId, setSelectedId] = useState("");
      return createElement(StudioGraphCanvas, {
        root,
        mode: "radial",
        selectedId,
        onSelect: (node) => {
          selectedIds.push(node.id);
          setSelectedId(node.id);
        },
      });
    }

    const user = userEvent.setup();
    const { container } = render(createElement(RadialHarness));

    const getDomNodeIds = () =>
      Array.from(container.querySelectorAll("g.lg-nodes > g.lg-node")).map((el) =>
        el.getAttribute("data-node-id"),
      );

    const expectedOrder = [
      "root",
      "c:1",
      "s:1:0",
      "p:101",
      "p:102",
      "s:1:1",
      "p:103",
      "c:2",
      "s:2:0",
      "p:201",
      "s:2:1",
      "p:202",
      "p:203",
    ];
    expect(getDomNodeIds()).toEqual(expectedOrder);

    // Tab sequentially across ALL 13 nodes; DOM order never mutates and focus never exits early to 放大
    for (const expectedId of expectedOrder) {
      await user.tab();
      expect(document.activeElement?.getAttribute("data-node-id")).toBe(expectedId);
      expect(getDomNodeIds()).toEqual(expectedOrder);
    }

    // Only after the 13th (last) node does the next Tab exit the SVG to the 放大 button
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "放大" }));

    // ArrowRight / ArrowDown / ArrowLeft / ArrowUp / Home / End roam cleanly while preserving DOM order
    const firstNode = container.querySelector<SVGGElement>('g.lg-node[data-node-id="root"]')!;
    firstNode.focus();
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("root");

    await user.keyboard("{ArrowRight}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("c:1");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("s:1:0");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("p:101");
    expect(getDomNodeIds()).toEqual(expectedOrder);

    // Enter selects the focused node without reordering DOM nodes, and rotated leaf focus ring remains intact
    await user.keyboard("{Enter}");
    expect(selectedIds).toEqual(["p:101"]);
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("p:101");
    expect(getDomNodeIds()).toEqual(expectedOrder);
    const leafRing = document.activeElement?.querySelector("rect.lg-leaf-focus-ring");
    expect(leafRing).not.toBeNull();
    expect(leafRing?.parentElement?.getAttribute("transform")).toContain("rotate(");

    // ArrowLeft / ArrowUp wrap backward; End / Home jump to last and first nodes
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("s:1:0");
    await user.keyboard("{Home}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("root");
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("p:203");
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("root");
    await user.keyboard("{End}");
    expect(document.activeElement?.getAttribute("data-node-id")).toBe("p:203");
    await user.keyboard(" ");
    expect(selectedIds).toEqual(["p:101", "p:203"]);
    expect(getDomNodeIds()).toEqual(expectedOrder);
  });

  it("stops /course-graph/tasks polling when idle and aborts immediately on unmount", async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      let callCount = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: RequestInit) => {
          callCount += 1;
          if (init?.signal) signals.push(init.signal);
          if (callCount === 1) {
            return Promise.resolve(
              Response.json([{ material_id: 1, kind: "pipeline", running: true, queued: false }]),
            );
          }
          if (callCount === 2) {
            return Promise.resolve(
              Response.json([{ material_id: 1, kind: "pipeline", running: false, queued: false }]),
            );
          }
          return new Promise<Response>(() => {});
        }),
      );

      function TaskProbe({ url }: { url: string | null }) {
        const res = useGraphData<{ running?: boolean; queued?: boolean }[]>(url, 0, 2000, {
          shouldPoll: hasActiveCourseGraphTasks,
        });
        return createElement("div", null, `count:${res?.data?.length ?? -1}`);
      }

      const view = render(createElement(TaskProbe, { url: "/teacher/course-graph/tasks?course=1" }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(callCount).toBe(1);

      // Active task keeps polling once -> returns idle -> stops polling permanently
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(callCount).toBe(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(callCount).toBe(2);

      // Mount a second probe with a never-resolving request, then unmount -> must abort immediately & never fire again
      view.unmount();
      callCount = 0;
      const pendingSignals: AbortSignal[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: RequestInit) => {
          callCount += 1;
          if (init?.signal) pendingSignals.push(init.signal);
          return new Promise<Response>(() => {});
        }),
      );
      const view2 = render(createElement(TaskProbe, { url: "/teacher/course-graph/tasks?course=2" }));
      expect(callCount).toBe(1);
      expect(pendingSignals[0]?.aborted).toBe(false);

      view2.unmount();
      expect(pendingSignals[0]?.aborted).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(callCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds background halo backing rects, CSS stroke cushion, and increased chapter vertical spacing in tree mode", () => {
    const chapters = [1, 2, 3, 4].map((chIdx) => ({
      id: chIdx,
      stable_id: `ch-${chIdx}`,
      order_index: chIdx,
      title: `第${chIdx}章 核心概念${chIdx}`,
      materials: [],
      points: [1, 2].map((ptIdx) => ({
        id: chIdx * 100 + ptIdx,
        stable_id: `pt-${chIdx}-${ptIdx}`,
        chapter_id: chIdx,
        title: `知识点_${chIdx}_${ptIdx}`,
        section: `${chIdx}.1 小节`,
        brief: "",
        question_count: 1,
        sources: [],
      })),
    }));

    const root = buildKnowledgeTree({ chapters }, "Python 程序设计", "all");
    const tree = computeGraphLayout(root, "tree");
    const ch2 = tree.nodes.find((n) => n.id === "c:2")!;
    const ch3 = tree.nodes.find((n) => n.id === "c:3")!;
    const ch4 = tree.nodes.find((n) => n.id === "c:4")!;
    expect(ch3.y - ch2.y).toBeGreaterThanOrEqual(120);
    expect(ch4.y - ch3.y).toBeGreaterThanOrEqual(120);

    const { container } = render(
      createElement(StudioGraphCanvas, {
        root,
        mode: "tree",
        selectedId: "",
        onSelect: vi.fn(),
      }),
    );

    const ch3Group = container.querySelector('g.lg-node[data-node-id="c:3"]')!;
    expect(ch3Group).not.toBeNull();
    const bgRect = ch3Group.querySelector("rect.lg-tree-label-bg");
    const textEl = ch3Group.querySelector("text.lg-tree-label");
    expect(bgRect).not.toBeNull();
    expect(textEl).not.toBeNull();
    expect(bgRect!.compareDocumentPosition(textEl!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const css = readFileSync(
      resolve(__dirname, "../src/features/content-workspace/studio-graph.css"),
      "utf8",
    );
    expect(css).toContain("paint-order: stroke;");
    expect(css).toContain("stroke: var(--background);");
    expect(css).toContain("stroke-width: 4px;");
    expect(css).toContain("stroke-linejoin: round;");
  });
});
