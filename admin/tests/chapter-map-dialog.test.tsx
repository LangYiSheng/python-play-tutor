import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import atlasManifestRaw from "../../frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import townHubMapRaw from "../../frontend/public/assets/maps/town_hub.json";
import townHubMetaRaw from "../../frontend/public/assets/maps/town_hub_meta.json";
import * as chapterMapModule from "../../shared/world/chapterMap";
import {
  SCALE_POOLS,
  type AtlasManifestLike,
  type ChapterTownMeta,
  type GeneratedTiledMap,
} from "../../shared/world/chapterMap";
import {
  ChapterMapDialog,
  computeLandmarkPinStyle,
} from "../src/features/courseware/chapter-map-dialog";
import { setToken } from "../src/lib/api";
import type { Chapter, ChapterMapDetail, Classroom } from "../src/lib/types";
import { render } from "./render-with-toasts";

const manifest = atlasManifestRaw as unknown as AtlasManifestLike;
const fixedTiledMap = townHubMapRaw as unknown as GeneratedTiledMap;
const fixedTownMeta = townHubMetaRaw as unknown as ChapterTownMeta;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const classrooms: Classroom[] = [
  { id: 7, course_id: 10, name: "软件一班", teacher_id: 2, status: "active" },
];

const ch1: Chapter = {
  id: 1,
  title: "初识 Python",
  order_index: 1,
  owner_id: 2,
  map_mode: "fixed_hub",
  map_config: null,
  map_revision: 1,
};

const ch2: Chapter = {
  id: 2,
  title: "分支与循环",
  order_index: 2,
  owner_id: 2,
  map_mode: "procedural",
  map_config: { theme: "water_boardwalk", scale_mode: "standard", seed: "CH2-WATER-AAAA01" },
  map_revision: 2,
};

function makeCh2Detail(overrides?: Partial<ChapterMapDetail>): ChapterMapDetail {
  return {
    chapter_id: 2,
    course_id: 10,
    title: "分支与循环",
    order_index: 2,
    map_mode: "procedural",
    map_revision: 2,
    course_revision: 5,
    map_config: { theme: "water_boardwalk", scale_mode: "standard", seed: "CH2-WATER-AAAA01" },
    map_compiled: null,
    open_classroom_count: 1,
    active_student_count: 4,
    ...overrides,
  };
}

beforeEach(() => {
  setToken("teacher-token");
  vi.spyOn(chapterMapModule, "loadChapterAtlasManifest").mockResolvedValue(manifest);
  vi.spyOn(chapterMapModule, "loadFixedTownHubPreviewData").mockResolvedValue({
    tiledMap: fixedTiledMap,
    townMeta: fixedTownMeta,
  });
  vi.spyOn(chapterMapModule, "renderChapterMapPreview").mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChapterMapDialog", () => {
  it("renders Chapter 1 as locked classic fixed hub and enters chapter 1 town preview", async () => {
    const townRequests: Array<{ url: string; body: unknown }> = [];
    const fakeTab = {
      opener: window,
      closed: false,
      location: { href: "about:blank", replace: vi.fn() },
      document: { title: "", body: { textContent: "" } },
      sessionStorage: { removeItem: vi.fn(), setItem: vi.fn() },
      close: vi.fn(),
    };
    vi.stubGlobal("open", vi.fn(() => fakeTab));
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (url.pathname === "/api/teacher/courses/10/chapters/1/map") {
        return json({
          chapter_id: 1,
          course_id: 10,
          title: "初识 Python",
          order_index: 1,
          map_mode: "fixed_hub",
          map_revision: 1,
          course_revision: 5,
          map_config: null,
          map_compiled: null,
          open_classroom_count: 1,
          active_student_count: 2,
        } satisfies ChapterMapDetail);
      }
      if (url.pathname === "/api/teacher/classrooms/7/town-session" && init?.method === "POST") {
        townRequests.push({ url: url.pathname, body: JSON.parse(String(init.body)) });
        return json({ access_token: "preview-token-ch1" });
      }
      return json({ detail: `Unexpected ${url.pathname}` }, 404);
    });

    const user = userEvent.setup();
    render(
      <ChapterMapDialog
        open
        courseId={10}
        chapter={ch1}
        classrooms={classrooms}
        defaultClassroomId={7}
        onOpenChange={() => undefined}
      />,
    );

    expect(await screen.findByText("课程首章固定主镇")).toBeInTheDocument();
    expect(screen.getAllByText("56 × 44 格").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("img", { name: "章节地图鸟瞰预览" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /重新随机生成/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /应用为本章地图/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /进入本章实机体验/ }));
    await waitFor(() =>
      expect(townRequests).toEqual([
        { url: "/api/teacher/classrooms/7/town-session", body: { chapter_id: 1 } },
      ]),
    );
    expect(fakeTab.location.replace).toHaveBeenCalledWith(new URL("/world", location.origin).href);
  });

  it("previews draft locally on reroll/edit without PUT and saves compiled map only when Apply is clicked", async () => {
    const putCalls: Array<{
      url: string;
      body: {
        expected_revision?: number;
        map_config?: unknown;
        map_compiled?: { width: number; height: number; schema_version?: number; blocked_b64?: string };
      };
    }> = [];
    const onSaved = vi.fn();

    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (url.pathname === "/api/teacher/courses/10/chapters/2/map") {
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          putCalls.push({ url: url.pathname, body });
          return json(
            makeCh2Detail({
              map_revision: 3,
              map_config: body.map_config,
              map_compiled: body.map_compiled,
            }),
          );
        }
        return json(makeCh2Detail());
      }
      return json({ detail: `Unexpected ${url.pathname}` }, 404);
    });

    const user = userEvent.setup();
    render(
      <ChapterMapDialog
        open
        courseId={10}
        chapter={ch2}
        classrooms={classrooms}
        defaultClassroomId={7}
        onOpenChange={() => undefined}
        onSaved={onSaved}
      />,
    );

    expect(await screen.findByText("当前已应用 · v2")).toBeInTheDocument();
    expect(screen.getByText(/约 4 名学生正停留在本章/)).toBeInTheDocument();
    const applyBtn = screen.getByRole("button", { name: "应用为本章地图" });
    expect(applyBtn).toBeDisabled();

    // Reroll locally: no PUT sent, draft badge appears, apply becomes enabled
    const seedInput = screen.getByLabelText("随机种子") as HTMLInputElement;
    const originalSeed = seedInput.value;
    await user.click(screen.getByRole("button", { name: /重新随机生成/ }));
    expect(seedInput.value).not.toBe(originalSeed);
    expect(screen.getByText("预览草稿 · 未应用")).toBeInTheDocument();
    expect(applyBtn).toBeEnabled();
    expect(putCalls).toHaveLength(0);

    // Edit seed manually: still no PUT sent
    fireEvent.change(seedInput, { target: { value: "CH2-COAST-CUSTOM99" } });
    expect(putCalls).toHaveLength(0);

    // Click Apply: sends PUT with map_config, map_compiled, expected_revision
    await user.click(applyBtn);
    await waitFor(() => expect(putCalls).toHaveLength(1));
    expect(putCalls[0]!.url).toBe("/api/teacher/courses/10/chapters/2/map");
    expect(putCalls[0]!.body.expected_revision).toBe(2);
    expect(putCalls[0]!.body.map_config).toEqual({
      theme: "water_boardwalk",
      scale_mode: "standard",
      seed: "CH2-COAST-CUSTOM99",
    });
    expect(putCalls[0]!.body.map_compiled).toEqual(
      expect.objectContaining({
        schema_version: 1,
        blocked_b64: expect.any(String),
      }),
    );
    expect(SCALE_POOLS.standard).toContainEqual([
      putCalls[0]!.body.map_compiled?.width,
      putCalls[0]!.body.map_compiled?.height,
    ]);
    expect(await screen.findByText("当前已应用 · v3")).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ map_revision: 3 }));
  });

  it("handles 409 optimistic lock conflict while preserving draft and retries with refreshed revision", async () => {
    let getCount = 0;
    let putCount = 0;
    const putRevisions: number[] = [];

    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (url.pathname === "/api/teacher/courses/10/chapters/2/map") {
        if (init?.method === "PUT") {
          putCount += 1;
          const body = JSON.parse(String(init.body));
          putRevisions.push(body.expected_revision);
          if (putCount === 1) {
            return json({ detail: "章节地图已被其他教师更新，请刷新后重试。" }, 409);
          }
          return json(
            makeCh2Detail({
              map_revision: 6,
              map_config: body.map_config,
              map_compiled: body.map_compiled,
            }),
          );
        }
        getCount += 1;
        return json(makeCh2Detail({ map_revision: getCount === 1 ? 2 : 5 }));
      }
      return json({ detail: `Unexpected ${url.pathname}` }, 404);
    });

    const user = userEvent.setup();
    render(
      <ChapterMapDialog
        open
        courseId={10}
        chapter={ch2}
        classrooms={classrooms}
        defaultClassroomId={7}
        onOpenChange={() => undefined}
      />,
    );

    const seedInput = (await screen.findByLabelText("随机种子")) as HTMLInputElement;
    fireEvent.change(seedInput, { target: { value: "CH2-CONFLICT-DRAFT" } });

    await user.click(screen.getByRole("button", { name: "应用为本章地图" }));
    expect(await screen.findByText(/章节地图已被其他教师更新/)).toBeInTheDocument();
    expect(seedInput.value).toBe("CH2-CONFLICT-DRAFT");

    // Refresh latest revision without losing draft
    await user.click(screen.getByRole("button", { name: /刷新最新配置/ }));
    await waitFor(() => expect(getCount).toBe(2));
    expect(seedInput.value).toBe("CH2-CONFLICT-DRAFT");

    // Re-apply now uses refreshed expected_revision=5
    await user.click(screen.getByRole("button", { name: "应用为本章地图" }));
    await waitFor(() => expect(putRevisions).toEqual([2, 5]));
    expect(await screen.findByText("当前已应用 · v6")).toBeInTheDocument();
  });

  it("deduplicates chapter prefix in dialog title and clamps edge landmark pins inside preview bounds", async () => {
    const prefixedChapter: Chapter = {
      ...ch2,
      title: "第二章：分支与循环",
    };
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname === "/api/teacher/courses/10/chapters/2/map") {
        return json(makeCh2Detail({ title: "第二章：分支与循环" }));
      }
      return json({ detail: `Unexpected ${url.pathname}` }, 404);
    });

    // Verify edge-clamping math for west/east/north/south edge gates
    const westStyle = computeLandmarkPinStyle({ x: 0, y: 20 }, 56, 44);
    const eastStyle = computeLandmarkPinStyle({ x: 55, y: 20 }, 56, 44);
    const southStyle = computeLandmarkPinStyle({ x: 28, y: 43 }, 56, 44);
    expect(String(westStyle.transform)).toMatch(/translate\(-?[0-9.]+%, -50\.00%\)/);
    const westTx = Number(String(westStyle.transform).match(/translate\((-?[0-9.]+)%/)?.[1]);
    const eastTx = Number(String(eastStyle.transform).match(/translate\((-?[0-9.]+)%/)?.[1]);
    const southTy = Number(String(southStyle.transform).match(/,\s*(-?[0-9.]+)%\)/)?.[1]);
    expect(westTx).toBeGreaterThan(-10); // anchored near left edge (0%) so never clipped left
    expect(eastTx).toBeLessThan(-90); // anchored near right edge (-100%) so never clipped right
    expect(southTy).toBeLessThan(-90); // anchored near bottom edge (-100%) so never clipped bottom

    render(
      <ChapterMapDialog
        open
        courseId={10}
        chapter={prefixedChapter}
        classrooms={classrooms}
        defaultClassroomId={7}
        onOpenChange={() => undefined}
      />,
    );

    const title = await screen.findByRole("heading", { name: /章节地图设置/ });
    expect(title.textContent).toContain("第二章：分支与循环");
    expect(title.textContent).not.toContain("第 2 章 第二章");

    const exitPin = await screen.findByText(/出口$/);
    expect(exitPin.className).not.toContain("-translate-x-1/2");
    expect(exitPin.style.transform).toContain("translate(");
  });
});
