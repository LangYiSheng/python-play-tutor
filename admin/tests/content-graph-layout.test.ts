import { createElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioGraphCanvas } from "@/features/content-workspace/studio-graph-canvas";
import { buildKnowledgeTree } from "@/features/content-workspace/studio-graph-layout";
import { computeRadialScene } from "@/features/content-workspace/studio-graph-radial";
import {
  hasActiveCourseGraphTasks,
  useGraphData,
} from "@/features/content-workspace/use-graph-data";
import type { KnowledgeOverview } from "@/lib/course-studio-api";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
});
