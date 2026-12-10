import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChapterStudioPage } from "@/features/chapter-studio/chapter-studio-page";
import { formatChapterLabel, hasChapterPrefix } from "@/features/chapter-studio/chapter-title";
import {
  DeckVideoPanel,
  DeckVideoStage,
  type DeckVideoController,
} from "@/features/courseware/deck-video-panel";
import { NarrationPlayer, pickInitialListenPage } from "@/features/materials/narration/player";
import { formatVoiceDisplayName } from "@/features/materials/narration/voice-labels";
import {
  NarrationWorkbench,
  type FocusInspectorPanel,
} from "@/features/materials/narration/workbench";
import type { NarrationPage } from "@/features/materials/narration/api";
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
        questions: [],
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
        questions: [],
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

    // 4. Switch to 随堂 tab: bounded scrollable list & auto-sync when switching to slide 3
    await user.click(screen.getByRole("tab", { name: /随堂/ }));
    const insertedList = await screen.findByTestId("focus-inserted-list");
    expect(insertedList.className).toContain("max-h-44");
    expect(insertedList.className).toContain("overflow-y-auto");
    expect(screen.getByDisplayValue("P1 随堂测验")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /第 3 页/ }));
    await waitFor(() => expect(screen.getByDisplayValue("P3 随堂测验")).toBeVisible());
    expect(within(insertedList).getByText("当前页")).toBeVisible();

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

    // Long script provides expand/collapse toggle
    const expandBtn = screen.getByRole("button", { name: "展开全文" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(expandBtn);
    expect(subtitle.className).not.toContain("line-clamp-2");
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
