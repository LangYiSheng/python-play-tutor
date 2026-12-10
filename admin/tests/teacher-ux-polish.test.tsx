import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChapterStudioPage } from "@/features/chapter-studio/chapter-studio-page";
import { formatChapterLabel, hasChapterPrefix } from "@/features/chapter-studio/chapter-title";
import { StudioGraphCanvas } from "@/features/content-workspace/studio-graph-canvas";
import { StudioGraphInspector } from "@/features/content-workspace/studio-graph-inspector";
import { buildKnowledgeTree } from "@/features/content-workspace/studio-graph-layout";
import {
  DeckVideoPanel,
  DeckVideoStage,
  type DeckVideoController,
} from "@/features/courseware/deck-video-panel";
import { MaterialDialog } from "@/features/materials/editor-dialog";
import { useMaterialEditor } from "@/features/materials/use-editor";
import { narrationApi, type NarrationPage } from "@/features/materials/narration/api";
import { isRedundantPageTitle } from "@/features/materials/narration/page-preview";
import { NarrationPlayer, pickInitialListenPage } from "@/features/materials/narration/player";
import { formatVoiceDisplayName } from "@/features/materials/narration/voice-labels";
import {
  NarrationWorkbench,
  type FocusInspectorPanel,
} from "@/features/materials/narration/workbench";
import type { KnowledgeOverview } from "@/lib/course-studio-api";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import { useState } from "react";
import { render } from "./render-with-toasts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("Teacher UX polish — chapter title & voice helpers", () => {
  it("deduplicates Chinese/Arabic chapter prefixes while preserving unprefixed titles", () => {
    expect(hasChapterPrefix("第一章：Python 基础")).toBe(true);
    expect(hasChapterPrefix("第 2 章 流程控制")).toBe(true);
    expect(hasChapterPrefix("基础语法")).toBe(false);
    expect(formatChapterLabel("第一章：Python 基础", 1)).toBe("第一章：Python 基础");
    expect(formatChapterLabel("基础语法", 2, " · ")).toBe("第 2 章 · 基础语法");
  });

  it("maps built-in cloud voice IDs to friendly Chinese names without altering custom names", () => {
    expect(formatVoiceDisplayName(undefined, "longanhuan_v3.1")).toBe("龙安欢（女）");
    expect(formatVoiceDisplayName("longanhuan_v3.1", "longanhuan_v3.1")).toBe("龙安欢（女）");
    expect(formatVoiceDisplayName("xunanchuan_v3.1", null)).toBe("许南川（男）");
    expect(formatVoiceDisplayName("Meilin", "Meilin")).toBe("Meilin");
    expect(formatVoiceDisplayName("张老师课堂原声", "cosyvoice-v3-plus-abc")).toBe("张老师课堂原声");
  });

  it("picks current browsed page or nearest playable page for NarrationPlayer", () => {
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [2, 4, 5], 4)).toBe(4);
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [2, 5], 3)).toBe(2);
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [1, 5], 3)).toBe(5);
    expect(pickInitialListenPage([1, 2, 3], [], 2)).toBe(1);
  });
});

describe("Teacher UX polish — ChapterStudioPage hierarchy, dedup, completed pill & collapsed graph rail", () => {
  function stubStudioFetch() {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计与人工智能",
          chapters: [
            { id: 10, title: "第一章：Python 简介", order_index: 1, owner_id: 1, boss_star_threshold: null },
            { id: 11, title: "数据结构进阶", order_index: 2, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/materials")) {
        return json([
          {
            id: 50,
            title: "01-导论.pptx",
            kind: "presentation",
            status: "ready",
            owner_id: 1,
            chapter_ids: [10],
          },
        ]);
      }
      if (url.pathname.endsWith("/material-tasks")) {
        return json({
          items: [
            {
              material_id: 50,
              title: "01-导论.pptx",
              kind: "presentation",
              task_role: "required",
              rule: { scope: "all" },
              inline_question_count: 5,
            },
          ],
        });
      }
      if (url.pathname.endsWith("/course-studio/videos")) {
        return json({
          ffmpeg_available: true,
          chapters: [],
          items: [
            {
              material_id: 50,
              title: "01-导论.pptx",
              kind: "presentation",
              source_type: "narrated_deck",
              status: "ready",
              chapter_ids: [10],
              total_pages: 35,
              accepted_pages: 35,
              playable_pages: 35,
              inserted_exercise_count: 5,
              estimated_seconds: 600,
              size_bytes: 0,
              export: null,
              active_job: null,
              media_url: null,
            },
          ],
        });
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) {
        return json({ chapters: [] });
      }
      if (url.pathname.endsWith("/course-graph/tasks")) {
        return json([]);
      }
      if (url.pathname.endsWith("/course-studio/jobs")) {
        return json({ jobs: [] });
      }
      if (url.pathname.includes("/course-graph")) {
        return json({ title: "Python 程序设计与人工智能", chapters: [], materials: [], activities: [], npcs: [] });
      }
      if (url.pathname.endsWith("/content-review/summary")) {
        return json({ material_count: 0, question_count: 0 });
      }
      return json({});
    });
  }

  it("keeps a single primary solid button, deduplicates chapter prefix, and shows green 35/35 script pill", async () => {
    stubStudioFetch();
    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[]}
        defaultClassroomId={null}
      />,
    );

    const heading = await screen.findByRole("heading", { level: 2, name: "第一章：Python 简介" });
    expect(within(heading).queryByText("第 1 章")).not.toBeInTheDocument();

    // Script 35/35 completed pill must render green completed state, never amber
    const scriptPill = await screen.findByRole("button", { name: /讲稿 35\/35/ });
    expect(scriptPill).toHaveAttribute("data-script-status", "done");
    expect(scriptPill.className).toContain("emerald");
    expect(scriptPill.className).not.toContain("amber");

    // Strictly 1 pure-black solid (bg-primary) button on the chapter planning canvas
    const canvas = screen.getByRole("region", { name: "第一章：Python 简介" });
    const primaryButtons = within(canvas)
      .getAllByRole("button")
      .filter((btn) => btn.className.includes("bg-primary "));
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]).toHaveTextContent("上传课件 / 资料");

    // Demoted secondary/outline buttons must not use solid bg-primary
    expect(screen.getByRole("button", { name: /精编课件/ }).className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: /章末测验/ }).className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: /调整门槛/ }).className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: /查看地图/ }).className).not.toContain("bg-primary ");
  });

  it("defaults left chapter nav rail to collapsed on Knowledge Graph view while keeping expand toggle", async () => {
    stubStudioFetch();
    const user = userEvent.setup();
    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[]}
        defaultClassroomId={null}
        initialView="graph"
      />,
    );

    const expandBtn = await screen.findByRole("button", { name: "展开章节目录" });
    expect(expandBtn).toBeVisible();

    await user.click(expandBtn);
    expect(screen.queryByRole("button", { name: "展开章节目录" })).not.toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "章节目录" })).toBeVisible();
  });
});

describe("Teacher UX polish — Focus NarrationWorkbench, DeckVideoStage, NarrationPlayer", () => {
  it("shows completed 全部已审 state, demotes 重新生成, maps voice name, collapses tech metrics, uses textarea for 核心要点, and syncs inserted pages", async () => {
    const pages: NarrationPage[] = [1, 2, 3].map((n) => ({
      page_no: n,
      title: `第 ${n} 页标题`,
      has_text: true,
      source_chars: 24,
      source_text: `原文 ${n}`,
      raw_text: `原文 ${n}`,
      digest: {
        title: `第 ${n} 页标题`,
        topic: `这是一段超过二十个字的本页核心要点概括内容用于测试自动换行显示效果_${n}`,
        tags: ["Python"],
        text: `整理正文 ${n}`,
        status: "draft",
        source: "ai",
        image_state: "sent",
        model: "m",
      },
      narration: {
        text: `第 ${n} 页已审完的口播讲稿。`,
        target_seconds: 30,
        status: "accepted",
        source: "ai_generated",
        model: "m",
        image_used: true,
        anchors: [],
        edited_by_teacher: false,
        reviewed_at: "2026-12-01T00:00:00Z",
        stale_reason: null,
      },
    }));

    const insertedItems: InsertedPageItem[] = [
      {
        id: 101,
        material_id: 7,
        after_page_no: 1,
        sort_order: 0,
        block_type: "exercise",
        title: "P1 随堂测验",
        knowledge_point_id: 11,
        knowledge_point_title: "知识点 11",
        review_page_no: 1,
        config: { question_ids: ["q1"] },
        questions: [
          {
            id: "q1",
            title: "题目一",
            kind: "single_choice",
            prompt: "题干一",
            options: ["A", "B"],
            status: "ready",
            knowledge_point_ids: [11],
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: true,
          },
        ],
        missing_question_ids: [],
      },
      {
        id: 102,
        material_id: 7,
        after_page_no: 3,
        sort_order: 0,
        block_type: "exercise",
        title: "P3 随堂测验",
        knowledge_point_id: 12,
        knowledge_point_title: "知识点 12",
        review_page_no: 3,
        config: { question_ids: ["q2"] },
        questions: [
          {
            id: "q2",
            title: "题目二",
            kind: "boolean",
            prompt: "题干二",
            options: ["正确", "错误"],
            status: "ready",
            knowledge_point_ids: [12],
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: true,
          },
        ],
        missing_question_ids: [],
      },
    ];

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/narrations")) {
        return json({
          material_id: 7,
          title: "导论课件",
          pages,
          coverage: {
            pages: 3,
            covered: 3,
            missing: 0,
            draft: 0,
            accepted: 3,
            rejected: 0,
            unavailable: 0,
            stale: 0,
          },
        });
      }
      if (url.pathname.endsWith("/narrations/quota")) {
        return json({ used_today: 1, daily_limit: 100, available: true });
      }
      if (url.pathname.endsWith("/narrations/audio")) {
        return json({
          available: true,
          voice: "longanhuan_v3.1",
          voice_name: "longanhuan_v3.1",
          system_voice: "longanhuan_v3.1",
          model: "cosyvoice-v3",
          mismatched_count: 0,
          pages: [1, 2, 3].map((n) => ({ page_no: n, status: "accepted", ready: true, seconds: 12 })),
        });
      }
      if (url.pathname.endsWith("/narrations/job")) {
        return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
      }
      if (url.pathname.includes("/calibrate")) {
        return json({
          id: 1,
          complete: true,
          windows: 4,
          windows_done: 4,
          pages: 3,
          summary: "连贯",
          terms: [],
          fixes: [],
          issues: [],
          usage: { cache_hit_tokens: 800, cache_miss_tokens: 200 },
        });
      }
      if (url.pathname.endsWith("/voices")) return json({ items: [] });
      if (url.pathname.endsWith("/course-studio/videos")) return json({ ffmpeg_available: true, chapters: [], items: [] });
      if (url.pathname.includes("/page-image")) return new Response(new Blob(["img"], { type: "image/png" }));
      return json({});
    });

    const onListenSpy = vi.fn();
    function FocusHarness() {
      const [panel, setPanel] = useState<FocusInspectorPanel>("script");
      const [selectedInsId, setSelectedInsId] = useState<number | null>(101);
      return (
        <NarrationWorkbench
          courseId={1}
          materialId={7}
          title="导论课件"
          mode="focus"
          insertedPages={insertedItems}
          focusContext={{
            activePanel: panel,
            onPanelChange: setPanel,
            hasChapters: true,
            selectedInsertedId: selectedInsId,
            onSelectInsertedId: setSelectedInsId,
            onInsertedItemsChanged: () => undefined,
            onReloadInserted: async () => undefined,
            onListen: onListenSpy,
          }}
        />
      );
    }

    const user = userEvent.setup();
    render(<FocusHarness />);

    // 1. Completed state: 全部已审 button is disabled & secondary; 重新生成 moved into overflow menu
    const allReviewedBtn = await screen.findByRole("button", { name: /全部已审/ });
    expect(allReviewedBtn).toBeDisabled();
    expect(allReviewedBtn.className).not.toContain("bg-primary ");
    expect(screen.queryByRole("button", { name: /^重新生成$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更多一键梳理操作" })).toBeVisible();
    expect(screen.getByRole("button", { name: "更多配音操作" })).toBeVisible();

    // 2. Friendly Chinese voice name instead of raw longanhuan_v3.1
    expect(screen.getByText(/龙安欢（女）/)).toBeVisible();
    expect(screen.queryByText(/longanhuan_v3\.1/)).not.toBeInTheDocument();

    // 3. Switch to 原文 tab: 核心要点 is a multiline <textarea>, tech metrics folded in collapsible
    await user.click(screen.getByRole("tab", { name: /原文/ }));
    const topicField = await screen.findByLabelText("核心要点");
    expect(topicField.tagName).toBe("TEXTAREA");
    expect(screen.queryByText(/校准窗口 4 个/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /技术详情/ }));
    expect(await screen.findByText(/校准窗口 4 个 · 缓存命中 80%/)).toBeVisible();

    // 4. Switch to 随堂 tab: compact single-row selector (no nested scrollbar), dirty save check & bidirectional slide sync
    await user.click(screen.getByRole("tab", { name: /随堂/ }));
    const insertedSelector = await screen.findByTestId("focus-inserted-selector");
    expect(insertedSelector.className).not.toContain("overflow-y-auto");
    expect(screen.queryByTestId("focus-inserted-list")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("P1 随堂测验")).toBeVisible();

    // Save button is disabled when unmodified, enabled on edit, disabled again when reverted
    const saveInsertedBtn = screen.getByRole("button", { name: "保存随堂" });
    expect(saveInsertedBtn).toBeDisabled();
    const titleInput = screen.getByLabelText("随堂标题");
    await user.type(titleInput, "（改）");
    expect(saveInsertedBtn).toBeEnabled();
    await user.clear(titleInput);
    await user.type(titleInput, "P1 随堂测验");
    expect(saveInsertedBtn).toBeDisabled();

    // Switching slide in left rail auto-syncs right inserted selector & form
    await user.click(screen.getByRole("button", { name: /第 3 页/ }));
    await waitFor(() => expect(screen.getByDisplayValue("P3 随堂测验")).toBeVisible());
    expect(within(insertedSelector).getByText("当前页")).toBeVisible();

    // Double-clicking P1 inserted item in left rail jumps center slide back to page 1 and opens P1 editor
    await user.click(screen.getByRole("tab", { name: /讲稿/ }));
    const rail = screen.getByLabelText("幻灯片页码概览");
    fireEvent.doubleClick(within(rail).getByRole("button", { name: /P1 随堂测验/ }));
    await waitFor(() => expect(screen.getByText("第 1 / 3 页")).toBeVisible());
    expect(await screen.findByDisplayValue("P1 随堂测验")).toBeVisible();

    // Clicking P3 inserted item in left rail once also syncs center slide to page 3
    await user.click(within(rail).getByRole("button", { name: /P3 随堂测验/ }));
    await waitFor(() => expect(screen.getByText("第 3 / 3 页")).toBeVisible());

    // 5. Clicking 试听连播 passes current slide pageNo (3)
    await user.click(screen.getByRole("button", { name: /试听连播/ }));
    expect(onListenSpy).toHaveBeenCalledWith(3);
  });

  it("renders real slide image, non-clipped 2-line subtitle with expand toggle, single MP4 button, and unified 试听连播 label", async () => {
    const user = userEvent.setup();
    const mockVideo = {
      item: null,
      videoState: "none",
      videoError: "",
      activeJob: null,
      loading: false,
      error: "",
      playablePages: 3,
      totalPages: 3,
      durationSeconds: 90,
      includeSubtitles: true,
      setIncludeSubtitles: vi.fn(),
      ffmpegAvailable: true,
      busyAction: "",
      videoUrl: "",
      videoLoading: false,
      streamError: "",
      currentTime: 0,
      activeBookmarkPageNo: null,
      bookmarks: [{ page_no: 2, title: "第二页", start_sec: 30, end_sec: 60, text: "" }],
      videoRef: { current: null },
      setCurrentTime: vi.fn(),
      seekTo: vi.fn(),
      reloadVideoStream: vi.fn(),
      reloadCatalog: vi.fn(),
      triggerExport: vi.fn(),
      cancelExport: vi.fn(),
      downloadMp4: vi.fn(),
      downloadSubtitles: vi.fn(),
    } as unknown as DeckVideoController;

    const longScript =
      "这一页我们来看 Python 中变量赋值的底层绑定机制，对象本身存放在堆内存中，变量名只是指向该对象的引用标签，因此重新赋值时改变的是引用指向，而不是原地覆写原有不可变对象的内容。";

    const mockPage: NarrationPage = {
      page_no: 2,
      title: "变量赋值",
      has_text: true,
      source_chars: 12,
      source_text: "x = 1",
      raw_text: "x = 1",
      digest: { title: "变量赋值", topic: "", tags: [], text: "x = 1", status: "draft", source: "ai", image_state: "sent", model: "m" },
      narration: {
        text: longScript,
        target_seconds: 30,
        status: "accepted",
        source: "ai_generated",
        model: "m",
        image_used: true,
        anchors: [],
        edited_by_teacher: false,
        reviewed_at: null,
        stale_reason: null,
      },
    };

    render(
      <div>
        <DeckVideoStage
          video={mockVideo}
          page={mockPage}
          totalPages={3}
          previousPage={1}
          nextPage={3}
          pageImage="blob:slide-2-preview"
          imageFailed={false}
          onSelectPage={vi.fn()}
          onListenAll={vi.fn()}
        />
        <DeckVideoPanel
          video={mockVideo}
          currentPageNo={2}
          onSelectPage={vi.fn()}
        />
      </div>,
    );

    const previewImg = screen.getByRole("img", { name: "第 2 页视频画面预览" });
    expect(previewImg).toHaveAttribute("src", "blob:slide-2-preview");

    // Inner clamped <p> has exact leading-5 and line-clamp-2 with zero vertical padding so no half-line text leaks
    const subtitle = screen.getByLabelText("字幕叠加预览");
    expect(subtitle).toHaveTextContent(longScript);
    expect(subtitle.className).toContain("line-clamp-2");
    expect(subtitle.className).toContain("leading-5");
    expect(subtitle.className).not.toMatch(/\bpy-\d/);

    // Long script provides expand/collapse toggle with dark thin scrollbar + pb-3 bottom padding
    const expandBtn = screen.getByRole("button", { name: "展开全文" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(expandBtn);
    expect(subtitle.className).not.toContain("line-clamp-2");
    expect(subtitle.className).toContain("pb-3");
    expect(subtitle.className).toContain("[scrollbar-width:thin]");
    expect(subtitle.className).toContain("[color-scheme:dark]");
    expect(subtitle.className).toContain("[&::-webkit-scrollbar]:w-1.5");
    expect(screen.getByRole("button", { name: "收起" })).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "收起" }));
    expect(subtitle.className).toContain("line-clamp-2");

    // Unified listen button label & strictly one MP4 synthesis button on screen
    expect(screen.getByRole("button", { name: "试听连播" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /连播试听/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /立即合成 MP4/ })).not.toBeInTheDocument();
    const mp4Buttons = screen.getAllByRole("button", { name: /合成 MP4/ });
    expect(mp4Buttons).toHaveLength(1);
    expect(mp4Buttons[0]).toHaveTextContent("合成 MP4");
  });

  it("opens NarrationPlayer on current browsed page with clear header count and quick page jump strip", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/narrations")) {
        return json({
          material_id: 7,
          title: "导论课件",
          coverage: { pages: 3, covered: 3, missing: 0, draft: 0, accepted: 3, rejected: 0, unavailable: 0, stale: 0 },
          pages: [1, 2, 3].map((n) => ({
            page_no: n,
            title: `第 ${n} 页`,
            has_text: true,
            source_chars: 10,
            source_text: `内容 ${n}`,
            digest: null,
            narration: {
              text: `第 ${n} 页讲解词`,
              bridge_in: "",
              target_seconds: 10,
              status: "accepted",
              source: "ai_generated",
              model: "m",
              image_used: false,
              anchors: [],
              edited_by_teacher: false,
              reviewed_at: null,
              stale_reason: null,
            },
          })),
        });
      }
      if (url.pathname.endsWith("/narrations/audio")) {
        return json({
          available: true,
          voice: "longanhuan_v3.1",
          model: "cosyvoice-v3",
          pages: [
            { page_no: 1, status: "accepted", ready: true, seconds: 10 },
            { page_no: 2, status: "accepted", ready: true, seconds: 12 },
            { page_no: 3, status: "accepted", ready: false, seconds: null },
          ],
        });
      }
      return new Response(new Blob(["ok"], { type: "application/octet-stream" }));
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-media");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const user = userEvent.setup();
    render(
      <NarrationPlayer
        courseId={1}
        materialId={7}
        title="导论课件"
        initialPage={2}
        onClose={vi.fn()}
      />,
    );

    // Starts at browsed page 2 with unambiguous header format
    expect(await screen.findByText("第 2 / 3 页 · 2 页可听")).toBeVisible();
    expect(screen.getByText("第 2 页讲解词")).toBeVisible();

    // Quick page jump strip lets user jump directly to page 1, while page 3 is disabled
    const jumpNav = screen.getByRole("navigation", { name: "试听页码快选" });
    expect(within(jumpNav).getByRole("button", { name: "第 3 页暂无音频" })).toBeDisabled();
    await user.click(within(jumpNav).getByRole("button", { name: "试听第 1 页" }));
    expect(await screen.findByText("第 1 / 3 页 · 2 页可听")).toBeVisible();
    expect(screen.getByText("第 1 页讲解词")).toBeVisible();
  });
});

describe("Teacher UX polish Round 3 — uncurated deck, upload validation, video empty state, knowledge graph", () => {
  it("handles 200 { report: null } on calibrate?partial=1, shows 0 字 · —, omits redundant 第1页 title, joins jump control, and disables 试听连播 when unvoiced", async () => {
    expect(isRedundantPageTitle("第1页", 1)).toBe(true);
    expect(isRedundantPageTitle("第 1 页", 1)).toBe(true);
    expect(isRedundantPageTitle("P1", 1)).toBe(true);
    expect(isRedundantPageTitle("变量与赋值", 1)).toBe(false);

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/narrations")) {
        return json({
          material_id: 8,
          title: "未梳理课件",
          coverage: { pages: 2, covered: 0, missing: 2, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
          pages: [1, 2].map((n) => ({
            page_no: n,
            title: `第${n}页`,
            has_text: true,
            source_chars: 15,
            source_text: `原文 ${n}`,
            raw_text: `原文 ${n}`,
            digest: null,
            narration: null,
          })),
        });
      }
      if (url.pathname.endsWith("/narrations/quota")) {
        return json({ used_today: 0, daily_limit: 100, available: true });
      }
      if (url.pathname.endsWith("/narrations/audio")) {
        return json({ available: true, voice: "longanhuan_v3.1", model: "cosyvoice-v3", pages: [] });
      }
      if (url.pathname.endsWith("/narrations/job")) {
        return json({ running: false, queued: false, status: "idle", done: 0, total: 0, message: "", failed: [] });
      }
      if (url.pathname.includes("/calibrate")) {
        return json({ report: null }, 200);
      }
      if (url.pathname.endsWith("/voices")) return json({ voices: [] });
      if (url.pathname.endsWith("/course-studio/videos")) return json({ ffmpeg_available: true, chapters: [], items: [] });
      if (url.pathname.includes("/page-image")) return new Response(new Blob(["img"], { type: "image/png" }));
      return json({});
    });

    // Direct API helper unwraps { report: null } cleanly
    expect(await narrationApi.calibration(1, 8, true)).toBeNull();

    function UncuratedHarness() {
      const [panel, setPanel] = useState<FocusInspectorPanel>("script");
      return (
        <NarrationWorkbench
          courseId={1}
          materialId={8}
          title="未梳理课件"
          mode="focus"
          focusContext={{
            activePanel: panel,
            onPanelChange: setPanel,
            hasChapters: true,
            selectedInsertedId: null,
            onSelectInsertedId: () => undefined,
            onInsertedItemsChanged: () => undefined,
            onReloadInserted: async () => undefined,
            onListen: vi.fn(),
          }}
        />
      );
    }

    const user = userEvent.setup();
    render(<UncuratedHarness />);

    // 0-char narration shows 0 字 · — instead of 约 5 秒
    expect(await screen.findByText("0 字 · —")).toBeVisible();
    expect(screen.queryByText(/约 5 秒/)).not.toBeInTheDocument();

    // Slide header shows 第 1 / 2 页 without duplicating fallback title 第1页
    expect(screen.getByText("第 1 / 2 页")).toBeVisible();
    expect(screen.queryByText("第1页")).not.toBeInTheDocument();

    // Joined jump page input group
    const jumpInput = screen.getByLabelText("跳到页码");
    expect(jumpInput.closest('[data-slot="jump-page-group"]')).not.toBeNull();

    // 试听连播 is disabled with explicit tooltip hint when playable.length === 0
    const listenBtn = screen.getByRole("button", { name: /试听连播/ });
    expect(listenBtn).toBeDisabled();
    expect(listenBtn).toHaveAttribute("title", "暂无已合成配音页");

    // Switching to 原文 shows clean empty calibration message from { report: null }
    await user.click(screen.getByRole("tab", { name: /原文/ }));
    expect(await screen.findByText("本页没有校准记录。")).toBeVisible();

    // Switching to 视频 also keeps 试听连播 disabled when playablePages === 0
    await user.click(screen.getByRole("tab", { name: /视频/ }));
    const listenBtns = screen.getAllByRole("button", { name: /试听连播/ });
    expect(listenBtns.length).toBeGreaterThanOrEqual(2);
    for (const btn of listenBtns) {
      expect(btn).toBeDisabled();
      expect(btn).toHaveAttribute("title", "暂无已合成配音页");
    }
  });

  it("disables submit buttons in MaterialDialog when files or required fields are empty or all files are skipped", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/upload-preview")) {
        return json({
          items: [{ filename: "01-导论.pptx", title: "01-导论", chapter: null }],
          skipped: [],
        });
      }
      return json({});
    });

    function DialogHarness({ autoBatch }: { autoBatch: boolean }) {
      const editor = useMaterialEditor(1, vi.fn());
      return (
        <>
          <button type="button" onClick={() => editor.edit(null)}>
            打开上传弹窗
          </button>
          <MaterialDialog editor={editor} course={{ data: null }} autoBatchMode={autoBatch} />
        </>
      );
    }

    const user = userEvent.setup();
    const first = render(<DialogHarness autoBatch={false} />);
    await user.click(screen.getByRole("button", { name: "打开上传弹窗" }));
    const saveBtn = await screen.findByRole("button", { name: "保存资料" });
    expect(saveBtn).toBeDisabled();

    // Picking a valid file auto-fills title and enables 保存资料
    const fileInput = document.querySelector<HTMLInputElement>("#material-file")!;
    const ppt = new File(["ppt"], "01-导论.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    fireEvent.change(fileInput, { target: { files: [ppt] } });
    expect(saveBtn).toBeEnabled();

    // Clearing required 资料名称 disables 保存资料 again
    const titleField = screen.getByLabelText("资料名称");
    await user.clear(titleField);
    expect(saveBtn).toBeDisabled();
    first.unmount();

    // Batch import mode disables 开始批量导入 until valid files are chosen
    render(<DialogHarness autoBatch={true} />);
    await user.click(screen.getByRole("button", { name: "打开上传弹窗" }));
    const batchBtn = await screen.findByRole("button", { name: "开始批量导入" });
    expect(batchBtn).toBeDisabled();

    const batchInput = document.querySelector<HTMLInputElement>("#material-file")!;
    const ppt2 = new File(["ppt2"], "02-语法.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    fireEvent.change(batchInput, { target: { files: [ppt, ppt2] } });
    expect(batchBtn).toBeEnabled();

    // When upload-preview skips all selected files, submit becomes disabled again
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/upload-preview")) {
        return json({
          items: [],
          skipped: [{ filename: "bad.pptx", reason: "文件内容损坏" }],
        });
      }
      return json({});
    });
    const badPpt = new File(["bad"], "bad.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    fireEvent.change(batchInput, { target: { files: [badPpt, ppt2] } });
    await waitFor(() => expect(batchBtn).toBeDisabled());
  });

  it("renders rotated inner focus rings above edges in radial graph and shows 去题库查看全部 when total questions exceed preview count", async () => {
    const overview: KnowledgeOverview = {
      chapters: [
        {
          id: 10,
          stable_id: "ch-10",
          order_index: 1,
          title: "第一章 基础语法",
          materials: [],
          points: [
            {
              id: 201,
              stable_id: "kp-201",
              chapter_id: 10,
              title: "变量与赋值",
              section: "1.1 变量",
              brief: "变量绑定对象",
              question_count: 11,
              sources: [{ material_id: 9, material_title: "导论课件", pages: [1, 2] }],
            },
          ],
        },
      ],
    };

    const root = buildKnowledgeTree(overview, "Python 基础课", "all");
    function findFirstPoint(node: ReturnType<typeof buildKnowledgeTree>): ReturnType<typeof buildKnowledgeTree> {
      if (!node) return null;
      if (node.kind === "point") return node;
      for (const child of node.children) {
        const hit = findFirstPoint(child);
        if (hit) return hit;
      }
      return null;
    }
    const leafNode = findFirstPoint(root)!;
    expect(leafNode).not.toBeNull();

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/questions")) {
        return json({
          total: 11,
          page: 1,
          items: Array.from({ length: 10 }, (_, idx) => ({
            id: `q-${idx + 1}`,
            title: `变量练习题 ${idx + 1}`,
            kind: "single_choice",
          })),
        });
      }
      return json({});
    });

    const { container } = render(
      <div>
        <StudioGraphCanvas
          root={root}
          mode="radial"
          selectedId={leafNode.id}
          onSelect={vi.fn()}
        />
        <StudioGraphInspector
          courseId={12}
          courseTitle="Python 基础课"
          overview={overview}
          selected={leafNode}
          extractingChapterId={null}
          onSelectNode={vi.fn()}
          onSelectChapterScope={vi.fn()}
          onAddPoint={vi.fn()}
          onEditPoint={vi.fn()}
          onExtractChapter={vi.fn()}
          onOpenMaterial={vi.fn()}
        />
      </div>,
    );

    // Radial view layers .lg-nodes strictly after .lg-edges and puts .lg-leaf-focus-ring inside rotated inner <g>
    const edgesLayer = container.querySelector("g.lg-edges")!;
    const nodesLayer = container.querySelector("g.lg-nodes")!;
    expect(edgesLayer.compareDocumentPosition(nodesLayer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const leafFocusRing = container.querySelector("rect.lg-leaf-focus-ring");
    expect(leafFocusRing).not.toBeNull();
    expect(leafFocusRing!.parentElement?.getAttribute("transform")).toContain("rotate(");

    // Inspector shows truncation link 已显示前 10 题，共 11 题 · 去题库查看全部 pointing to filtered question bank
    const viewAllLink = await screen.findByRole("link", {
      name: /已显示前 10 题，共 11 题 · 去题库查看全部/,
    });
    expect(viewAllLink).toBeVisible();
    expect(viewAllLink).toHaveAttribute(
      "href",
      `/teacher/assessments?course=12&tab=bank&point=201&pointName=${encodeURIComponent("变量与赋值")}`,
    );
  });
});

describe("Teacher UX polish Round 5 — chapter studio badges/icons/threshold & focus workbench polish", () => {
  it("puts lock icon inside release pill, distinguishes PDF vs PPTX todo group icons, adds whitespace-nowrap to 测验 N 场, and drops X from threshold cancel", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第一章：Python 简介", order_index: 1, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [
            {
              id: "act-boss-1",
              chapter_id: 10,
              title: "第一章测验",
              kind: "assessment",
              npc_key: null,
              assistant_allowed: false,
              knowledge_point_ids: [],
              question_ids: ["q1"],
              required: true,
              published: true,
              owner_id: 1,
            },
          ],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/materials")) {
        return json([
          { id: 50, title: "01-导论.pptx", kind: "presentation", status: "ready", owner_id: 1, chapter_ids: [10] },
          { id: 51, title: "01-补充讲义.pdf", kind: "pdf", status: "ready", owner_id: 1, chapter_ids: [10] },
        ]);
      }
      if (url.pathname.endsWith("/material-tasks")) {
        return json({
          items: [
            { material_id: 50, title: "01-导论.pptx", kind: "presentation", task_role: "required", rule: { scope: "all" } },
            { material_id: 51, title: "01-补充讲义.pdf", kind: "pdf", task_role: "optional", rule: { scope: "all" } },
          ],
        });
      }
      if (url.pathname.endsWith("/course-studio/videos")) {
        return json({
          ffmpeg_available: true,
          chapters: [],
          items: [
            {
              material_id: 50, title: "01-导论.pptx", kind: "presentation", source_type: "narrated_deck", status: "ready",
              chapter_ids: [10], total_pages: 10, accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0,
              estimated_seconds: 100, size_bytes: 0, export: null, active_job: null, media_url: null,
            },
            {
              material_id: 51, title: "01-补充讲义.pdf", kind: "pdf", source_type: "narrated_deck", status: "ready",
              chapter_ids: [10], total_pages: 6, accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0,
              estimated_seconds: 60, size_bytes: 0, export: null, active_job: null, media_url: null,
            },
          ],
        });
      }
      if (url.pathname.endsWith("/releases")) {
        return json([{ chapter_id: 10, status: "published", opens_at: null }]);
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      if (url.pathname.endsWith("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
      return json({});
    });

    const user = userEvent.setup();
    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[
          { id: 100, course_id: 1, name: "计科 1 班", teacher_id: 1, join_code: "JOIN01", status: "active" },
        ]}
        defaultClassroomId={100}
      />,
    );

    // 1. Release status icon sits INSIDE the status Badge capsule (zero stray icon outside)
    const releaseBtn = await screen.findByRole("button", { name: /计科 1 班 · 已开放/ });
    const badge = releaseBtn.querySelector('[data-slot="badge"]')!;
    expect(badge).not.toBeNull();
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(releaseBtn.querySelectorAll(":scope > svg")).toHaveLength(0);

    // 2. Multi-deck prep todo groups use Presentation for PPTX and FileText for PDF
    const groups = await screen.findAllByRole("listitem");
    const deckGroups = groups.filter((li) => li.getAttribute("data-prep-group") === "deck");
    expect(deckGroups).toHaveLength(2);
    const pptGroup = deckGroups.find((li) => li.textContent?.includes("01-导论.pptx"))!;
    const pdfGroup = deckGroups.find((li) => li.textContent?.includes("01-补充讲义.pdf"))!;
    expect(pptGroup.querySelector('[data-deck-icon="presentation"]')).not.toBeNull();
    expect(pdfGroup.querySelector('[data-deck-icon="pdf"]')).not.toBeNull();

    // 3. 星级门槛 card keeps 测验 N 场 with whitespace-nowrap & threshold dialog Cancel has no X icon
    const examCountSpan = screen.getByText("测验 1 场");
    expect(examCountSpan.className).toContain("whitespace-nowrap");

    await user.click(screen.getByRole("button", { name: /调整门槛/ }));
    const thresholdDialog = await screen.findByRole("dialog");
    const cancelBtn = within(thresholdDialog).getByRole("button", { name: "取消" });
    expect(cancelBtn.querySelector("svg")).toBeNull();
  });

  it("keeps strictly one solid primary CTA in focus core ops (no competing 补齐 1 页配音 + 去配置), uses Chinese 秒 for audio ready status, and pads left rail collapse button", async () => {
    const pages: NarrationPage[] = [1, 2].map((n) => ({
      page_no: n,
      title: `内容页 ${n}`,
      has_text: true,
      source_chars: 20,
      source_text: `原文 ${n}`,
      raw_text: `原文 ${n}`,
      digest: null,
      narration: {
        text: `第 ${n} 页已接受讲稿内容。`,
        target_seconds: 10,
        status: "accepted",
        source: "ai_generated",
        model: "m",
        image_used: true,
        anchors: [],
        edited_by_teacher: false,
        reviewed_at: "2026-12-01T00:00:00Z",
        stale_reason: null,
      },
    }));

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/narrations")) {
        return json({
          material_id: 9,
          title: "精编课件测试",
          pages,
          coverage: { pages: 2, covered: 2, missing: 0, draft: 0, accepted: 2, rejected: 0, unavailable: 0, stale: 0 },
        });
      }
      if (url.pathname.endsWith("/narrations/quota")) {
        return json({ used_today: 0, daily_limit: 100, available: true });
      }
      if (url.pathname.endsWith("/narrations/audio")) {
        return json({
          available: true,
          voice: "longanhuan_v3.1",
          voice_name: "longanhuan_v3.1",
          system_voice: "longanhuan_v3.1",
          model: "cosyvoice-v3",
          mismatched_count: 0,
          pages: [
            { page_no: 1, status: "accepted", ready: true, seconds: 5 },
            { page_no: 2, status: "accepted", ready: false, seconds: null },
          ],
        });
      }
      if (url.pathname.endsWith("/narrations/job")) {
        return json({ running: false, queued: false, status: "idle", done: 0, total: 0, message: "", failed: [] });
      }
      if (url.pathname.includes("/calibrate")) return json({ report: null });
      if (url.pathname.endsWith("/voices")) return json({ items: [] });
      if (url.pathname.endsWith("/course-studio/videos")) return json({ ffmpeg_available: true, chapters: [], items: [] });
      if (url.pathname.includes("/page-image")) return new Response(new Blob(["img"], { type: "image/png" }));
      return json({});
    });

    render(
      <NarrationWorkbench
        courseId={1}
        materialId={9}
        title="精编课件测试"
        mode="focus"
        materialPoints={[
          { id: 1, stable_id: "kp-1", chapter_id: 1, title: "知识点一", section: "1.1", brief: "", question_count: 1, sources: [{ material_id: 9, material_title: "精编课件测试", pages: [1] }] },
          { id: 2, stable_id: "kp-2", chapter_id: 1, title: "知识点二", section: "1.2", brief: "", question_count: 1, sources: [{ material_id: 9, material_title: "精编课件测试", pages: [2] }] },
        ]}
        insertedPages={[]}
        focusContext={{
          activePanel: "script",
          onPanelChange: () => undefined,
          hasChapters: true,
          selectedInsertedId: null,
          onSelectInsertedId: () => undefined,
          onInsertedItemsChanged: () => undefined,
          onReloadInserted: async () => undefined,
        }}
      />,
    );

    const coreOps = await screen.findByRole("region", { name: "课件核心操作" });
    const primaryBtns = within(coreOps)
      .getAllByRole("button")
      .filter((btn) => btn.className.includes("bg-primary "));
    expect(primaryBtns).toHaveLength(1);
    expect(primaryBtns[0]).toHaveTextContent("补齐 1 页配音");

    const configureBtn = within(coreOps).getByRole("button", { name: /去配置/ });
    expect(configureBtn.className).not.toContain("bg-primary ");

    // Per-page audio status displays Chinese 秒 instead of s
    expect(screen.getByText("已就绪 5 秒")).toBeVisible();
    expect(screen.queryByText(/已就绪 5s/)).not.toBeInTheDocument();

    // Left rail collapse-groups button sits inside a right-padded control row
    const collapseGroupsBtn = screen.getByRole("button", { name: "折叠其他分组" });
    expect(collapseGroupsBtn.parentElement?.className).toContain("pr-1.5");
    expect(collapseGroupsBtn.className).toContain("mr-0.5");
  });
});
