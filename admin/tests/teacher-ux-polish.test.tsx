import { readiness } from "./preparation-fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChapterStudioPage } from "@/features/chapter-studio/chapter-studio-page";
import { formatChapterLabel, hasChapterPrefix } from "@/features/chapter-studio/chapter-title";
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
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "111100"), readiness(11, "000000")],
          releases_by_classroom: {},
          material_tasks_by_chapter: { 10: [
            {
              material_id: 50,
              title: "01-导论.pptx",
              kind: "presentation",
              task_role: "required",
              rule: { scope: "all" },
              inline_question_count: 5,
            },
          ] },
          videos: [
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

  it("keeps a single primary solid button, deduplicates chapter prefix, and shows neutral low-saturation 35/35 script pill", async () => {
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

    // Script 35/35 completed meta button must render calm neutral completed state, never amber or bright emerald
    const scriptPill = await screen.findByRole("button", { name: /讲稿 35\/35/ });
    expect(scriptPill).toHaveAttribute("data-script-status", "done");
    expect(scriptPill.className).toContain("text-muted-foreground");
    expect(scriptPill.className).not.toContain("emerald");
    expect(scriptPill.className).not.toContain("amber");
    expect(scriptPill.className).not.toContain("#B4691F");

    // Only primary CTA actions (上传课件 / 资料 & 精编课件) use standard bg-primary theme styling
    const canvas = screen.getByRole("region", { name: "第一章：Python 简介" });
    const primaryButtons = within(canvas)
      .getAllByRole("button")
      .filter((btn) => btn.className.includes("bg-primary "));
    expect(primaryButtons.map((btn) => btn.textContent?.trim())).toEqual([
      "上传课件 / 资料",
      "精编课件",
    ]);

    const polishDeckBtn = screen.getByRole("button", { name: /精编课件/ });
    expect(polishDeckBtn.className).toContain("bg-primary ");
    expect(polishDeckBtn.className).toContain("text-primary-foreground");
    expect(polishDeckBtn.className).not.toContain("bg-[#1f4d3a]");
    expect(polishDeckBtn.className).not.toContain("bg-secondary");

    // Demoted secondary/outline buttons must not use solid bg-primary; bottom auxiliary card section is removed
    const assessmentStage = screen.getByRole("region", { name: "章末测验" });
    expect(within(assessmentStage).getByRole("button", { name: "章末测验" }).className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: /调整门槛/ }).className).not.toContain("bg-primary ");
    expect(screen.getByRole("button", { name: /体验本章/ }).className).not.toContain("bg-primary ");
    expect(screen.queryByRole("region", { name: "章节地图与各班安排" })).not.toBeInTheDocument();
  });

  it("keeps left chapter nav rail expanded by default on Knowledge Graph view while preserving collapse/expand toggle", async () => {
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

    expect(await screen.findByRole("complementary", { name: "章节目录" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "展开章节目录" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "收起章节目录" }));
    expect(screen.queryByRole("complementary", { name: "章节目录" })).not.toBeInTheDocument();

    const expandBtn = await screen.findByRole("button", { name: "展开章节目录" });
    expect(expandBtn).toBeVisible();
    await user.click(expandBtn);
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

    // 1. Completed state: shows calm 全部已审完 hint (no dead disabled button); 重新生成 moved into overflow menu
    expect(await screen.findByText("全部已审完")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^重新生成$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更多一键生成讲义操作" })).toBeVisible();
    expect(screen.getByRole("button", { name: "更多配音操作" })).toBeVisible();

    // 2. Friendly Chinese voice name instead of raw longanhuan_v3.1 (shown in topbar & audio waveform dock)
    expect(screen.getAllByText(/龙安欢（女）/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/longanhuan_v3\.1/)).not.toBeInTheDocument();

    // 3. Direct-generation workbench hides legacy 原文 tab
    expect(screen.queryByRole("tab", { name: /原文/ })).not.toBeInTheDocument();

    // 4. Switch to 随堂 tab: selected item opens detail editor with dirty save check & back-to-list overview
    await user.click(screen.getByRole("tab", { name: /随堂/ }));
    expect(await screen.findByDisplayValue("P1 随堂测验")).toBeVisible();

    // Save button is disabled when unmodified, enabled on edit, disabled again when reverted
    const saveInsertedBtn = screen.getByRole("button", { name: "保存随堂" });
    expect(saveInsertedBtn).toBeDisabled();
    const titleInput = screen.getByLabelText("随堂标题");
    await user.type(titleInput, "（改）");
    expect(saveInsertedBtn).toBeEnabled();
    await user.clear(titleInput);
    await user.type(titleInput, "P1 随堂测验");
    expect(saveInsertedBtn).toBeDisabled();

    // Returning to list overview hides edit form; switching slides does not auto-open an unselected quiz
    await user.click(screen.getByRole("button", { name: /返回随堂列表/ }));
    expect(screen.queryByLabelText("随堂标题")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /第 3 页/ }));
    await waitFor(() => expect(screen.getByText("第 3 / 3 页")).toBeVisible());
    expect(screen.queryByLabelText("随堂标题")).not.toBeInTheDocument();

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

    // Starts at browsed page 2 with unambiguous header format & segmented track + searchable directory popover
    expect(await screen.findByText("第 2 / 3 页 · 2 页可听")).toBeVisible();
    expect(screen.getByText("第 2 页讲解词")).toBeVisible();
    expect(screen.getByRole("slider", { name: "试听进度轨道" })).toBeVisible();

    // Directory popover replaces flat 35-square strip and jumps directly to page 1
    await user.click(screen.getByRole("button", { name: "目录（3 页）" }));
    const dirDialog = await screen.findByRole("dialog", { name: "课件页面目录" });
    expect(within(dirDialog).getByText("待合成语音")).toBeVisible();
    await user.click(within(dirDialog).getByRole("option", { name: /P1 第 1 页/ }));
    expect(await screen.findByText("第 1 / 3 页 · 2 页可听")).toBeVisible();
    expect(screen.getByText("第 1 页讲解词")).toBeVisible();
  });
});

describe("Teacher UX polish Round 3 — uncurated deck, upload validation, video empty state", () => {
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

    // Legacy 原文/校准 tab is hidden in direct-generation workbench
    expect(screen.queryByRole("tab", { name: /原文/ })).not.toBeInTheDocument();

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
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "100011", 5)],
          releases_by_classroom: {100:[{chapter_id:10,status:"published",opens_at:null}]},
          material_tasks_by_chapter: { 10: [
            { material_id: 50, title: "01-导论.pptx", kind: "presentation", task_role: "required", rule: { scope: "all" } },
            { material_id: 51, title: "01-补充讲义.pdf", kind: "pdf", task_role: "optional", rule: { scope: "all" } },
          ] },
          videos: [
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

    // 1. Inline reference classroom bar renders synced classroom selector + low-saturation neutral dot status button
    const headerRefSelect = await screen.findByRole("combobox", { name: "切换参考班级" });
    expect(headerRefSelect).toHaveTextContent("计科 1 班");
    const releaseBtn = await screen.findByRole("button", { name: "计科 1 班 · 已开放" });
    expect(releaseBtn).toHaveTextContent("已开放");
    expect(releaseBtn.className).not.toContain("emerald");

    // 2. Multi-deck prep todo groups use Presentation for PPTX and FileText for PDF
    const groups = await screen.findAllByRole("listitem");
    const deckGroups = groups.filter((li) => li.getAttribute("data-prep-group") === "deck");
    expect(deckGroups).toHaveLength(2);
    const pptGroup = deckGroups.find((li) => li.textContent?.includes("01-导论.pptx"))!;
    const pdfGroup = deckGroups.find((li) => li.textContent?.includes("01-补充讲义.pdf"))!;
    expect(pptGroup.querySelector('[data-deck-icon="presentation"]')).not.toBeNull();
    expect(pdfGroup.querySelector('[data-deck-icon="pdf"]')).not.toBeNull();

    // 3. 达标解锁线 shows unlock target & threshold dialog Cancel has no X icon
    const unlockGate = screen.getByRole("region", { name: "达标解锁线" });
    expect(within(unlockGate).getByText(/解锁章末测验/)).toBeVisible();

    await user.click(within(unlockGate).getByRole("button", { name: "调整门槛" }));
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

describe("Teacher UX polish Round 6 — chapter studio annotations, visual star rules & newly parsed deck readiness", () => {
  it("applies streamlined copy, removes 关联已有资料, groups 随堂 into deck card, highlights 精编课件, and renders visual 章节计星规则", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第一章计算工具与计算思维", order_index: 1, owner_id: 1, boss_star_threshold: null },
            { id: 11, title: "第二章空白章节", order_index: 2, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/materials")) {
        return json([
          {
            id: 801,
            title: "第一章计算工具与计算思维.pptx",
            kind: "presentation",
            status: "ready",
            owner_id: 1,
            chapter_ids: [10],
            pages: 12,
          },
        ]);
      }
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "100000"), readiness(11, "000000")],
          releases_by_classroom: {},
          material_tasks_by_chapter: { 10: [
            {
              material_id: 801,
              title: "第一章计算工具与计算思维.pptx",
              kind: "presentation",
              task_role: "required",
              rule: { scope: "all" },
            },
          ] },
          videos: [
            {
              material_id: 801,
              title: "第一章计算工具与计算思维.pptx",
              kind: "presentation",
              source_type: "narrated_deck",
              status: "ready",
              chapter_ids: [10],
              total_pages: 12,
              accepted_pages: 0,
              playable_pages: 0,
              inserted_exercise_count: 0,
              estimated_seconds: 0,
              size_bytes: 0,
              export: null,
              active_job: null,
              media_url: null,
            },
          ],
        });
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
        classrooms={[]}
        defaultClassroomId={null}
      />,
    );

    const prepStrip = await screen.findByRole("region", { name: "本章备课度" });
    // #4: Percentage stays visible; redundant 已完成 X/6 类准备 · Y 项待办 subtext removed
    expect(within(prepStrip).getByText("17%")).toBeVisible();
    expect(within(prepStrip).queryByText(/已完成 1\/6 类准备/)).not.toBeInTheDocument();

    // #2: 尚未配置随堂测试 is grouped inside the deck card alongside script & audio todos (3 项待办)
    const deckGroups = prepStrip.querySelectorAll('[data-prep-group="deck"]');
    expect(deckGroups).toHaveLength(1);
    const deckGroup = deckGroups[0] as HTMLElement;
    expect(within(deckGroup).getByText("第一章计算工具与计算思维.pptx")).toBeVisible();
    expect(within(deckGroup).getByText("3 项待办")).toBeVisible();
    expect(within(deckGroup).getByText("尚未一键梳理")).toBeVisible();
    expect(within(deckGroup).getByText("尚未生成配音")).toBeVisible();
    expect(within(deckGroup).getByText("尚未配置随堂测试")).toBeVisible();
    expect(within(prepStrip).queryByText("本章尚未配置随堂测试")).not.toBeInTheDocument();

    // #5 - #10: Updated concise copy across Carbon V2 3-stage learning timeline
    expect(screen.queryByText(/按学生的学习路径编排/)).not.toBeInTheDocument();
    expect(screen.getByText("PPT / PDF 课件")).toBeVisible();
    expect(screen.queryByText("PPT / PDF 课件计 0–3★")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "闯关练习" })).toBeVisible();
    expect(screen.queryByText(/练习计 0–3★/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "章末测验" })).toBeVisible();
    expect(screen.getByText("0 项（均必做）")).toBeVisible();
    expect(screen.queryByText(/章末测验（Boss）/)).not.toBeInTheDocument();
    expect(
      screen.getByText("还没有章末测验。学生完成一定量的练习和阅读后即可直接通关本章。"),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "达标解锁线" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "章节地图与各班安排" })).not.toBeInTheDocument();
    expect(screen.queryByText(/攒多少星进考场/)).not.toBeInTheDocument();

    // Top overflow menu (···) folds both 章节地图 and 章节安排 cleanly
    await user.click(screen.getByRole("button", { name: "更多章节操作" }));
    expect(await screen.findByRole("menuitem", { name: "章节地图" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "章节安排" })).toBeVisible();
    await user.keyboard("{Escape}");

    // #11: No 关联已有资料 button in header or empty chapter state
    expect(screen.queryByRole("button", { name: /关联已有资料/ })).not.toBeInTheDocument();

    // #12: 精编课件 aligns to standard primary CTA theme styling with comfortable hit area
    const polishBtn = screen.getByRole("button", { name: /精编课件/ });
    expect(polishBtn.className).toContain("bg-primary ");
    expect(polishBtn.className).toContain("text-primary-foreground");
    expect(polishBtn.className).toContain("h-7.5");
    expect(polishBtn.className).not.toContain("bg-[#1f4d3a]");
    expect(polishBtn.className).not.toContain("bg-secondary");

    // #1: Visual 章节计星规则 dialog with 3-step flow, 4 grouped rule cards, amber star tiers & note
    await user.click(screen.getByRole("button", { name: /计星规则/ }));
    const rulesDialog = await screen.findByRole("dialog", { name: /章节计星规则/ });
    expect(rulesDialog.className).toContain("sm:max-w-xl");
    expect(rulesDialog.querySelector('[data-star-rules-flow="true"]')).not.toBeNull();
    expect(within(rulesDialog).getByText("完成课件阅读 / 练习攒星")).toBeVisible();
    expect(within(rulesDialog).getByText("达到星级门槛")).toBeVisible();
    expect(within(rulesDialog).getByText("解锁章末测验")).toBeVisible();
    expect(within(rulesDialog).getByText("选做星级可补位")).toBeVisible();
    expect(rulesDialog.querySelectorAll("[data-star-rule-card]")).toHaveLength(4);
    expect(within(rulesDialog).getByText("课件（无随堂小测）")).toBeVisible();
    expect(within(rulesDialog).getByText("课件（含随堂小测）")).toBeVisible();
    expect(within(rulesDialog).getByText("客观题练习")).toBeVisible();
    expect(within(rulesDialog).getByText("编程题练习")).toBeVisible();
    expect(within(rulesDialog).getByText(/仅 PDF \/ PPT 课件计 0–3★（取历史最高星）/)).toBeVisible();
    await user.click(within(rulesDialog).getByRole("button", { name: /知道了/ }));

    // Empty chapter also has no 关联已有资料 button
    const navRail = screen.getByRole("complementary", { name: "章节目录" });
    await user.click(within(navRail).getByRole("button", { name: "第二章空白章节" }));
    await screen.findByRole("heading", { level: 2, name: "第二章空白章节" });
    expect(screen.queryByRole("button", { name: /关联已有资料/ })).not.toBeInTheDocument();
  });

  it("keeps the last complete progress snapshot until the refreshed preparation summary arrives", async () => {
    let deckReady = false;
    let preparationFetchCount = 0;
    let resolveSecondSummary: ((resp: Response) => void) | null = null;

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第一章计算工具与计算思维", order_index: 1, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/materials")) {
        return json([
          {
            id: 901,
            title: "第一章计算工具与计算思维.pptx",
            kind: "presentation",
            status: deckReady ? "ready" : "processing",
            owner_id: 1,
            chapter_ids: [10],
            pages: deckReady ? 12 : 0,
          },
        ]);
      }
      if (url.pathname.endsWith("/preparation-summary")) {
        preparationFetchCount += 1;
        if (preparationFetchCount > 1) return new Promise<Response>((resolve) => {
          resolveSecondSummary = resolve;
        });
        return json({
          chapters: [readiness(10, "000000")],
          releases_by_classroom: {},
          material_tasks_by_chapter: { 10: [
            {
              material_id: 901,
              title: "第一章计算工具与计算思维.pptx",
              kind: "presentation",
              task_role: "required",
              rule: { scope: "all" },
            },
          ] },
          videos: [
              {
                material_id: 901,
                title: "第一章计算工具与计算思维.pptx",
                kind: "presentation",
                source_type: "narrated_deck",
                status: "processing",
                chapter_ids: [10],
                total_pages: 0,
                accepted_pages: 0,
                playable_pages: 0,
                inserted_exercise_count: 0,
                estimated_seconds: 0,
                size_bytes: 0,
                export: null,
                active_job: null,
                media_url: null,
              },
          ],
        });
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      if (url.pathname.endsWith("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
      return json({});
    });

    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[]}
        defaultClassroomId={null}
      />,
    );

    // 1. While converting: 0% and converting notice
    const prepStrip = await screen.findByRole("region", { name: "本章备课度" });
    expect(within(prepStrip).getByText("0%")).toBeVisible();
    expect(within(prepStrip).getByText(/0 \/ 1 份课件已就绪，其余转换中/)).toBeVisible();
    await waitFor(() => {
      expect(preparationFetchCount).toBe(1);
    });

    // 2. Backend finishes conversion; trigger visibility poll tick
    deckReady = true;
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(preparationFetchCount).toBe(2));
    expect(within(prepStrip).getByText("0%")).toBeVisible();
    expect(within(prepStrip).queryByText("50%")).not.toBeInTheDocument();
    expect(resolveSecondSummary).not.toBeNull();
    resolveSecondSummary!(
      json({
        chapters: [readiness(10, "100000")],
        releases_by_classroom: {},
        material_tasks_by_chapter: {10: [{material_id:901,kind:"presentation",task_role:"required",rule:{scope:"all"}}]},
        videos: [
          {
            material_id: 901,
            title: "第一章计算工具与计算思维.pptx",
            kind: "presentation",
            source_type: "narrated_deck",
            status: "ready",
            chapter_ids: [10],
            total_pages: 12,
            accepted_pages: 0,
            playable_pages: 0,
            inserted_exercise_count: 0,
            estimated_seconds: 0,
            size_bytes: 0,
            export: null,
            active_job: null,
            media_url: null,
          },
        ],
      }),
    );

    await waitFor(() => expect(within(prepStrip).getByText("17%")).toBeVisible());
    const deckGroup = prepStrip.querySelector('[data-prep-group="deck"]') as HTMLElement;
    expect(within(deckGroup).getByText("3 项待办")).toBeVisible();
    expect(within(deckGroup).getByText("尚未一键梳理")).toBeVisible();
    expect(within(deckGroup).getByText(/共 12 页/)).toBeVisible();
    expect(within(deckGroup).getByText("尚未生成配音")).toBeVisible();
    expect(within(deckGroup).getByText("尚未配置随堂测试")).toBeVisible();
    expect(await screen.findByRole("button", { name: /讲稿 0\/12/ })).toBeVisible();
    expect(within(prepStrip).getByText("17%")).toBeVisible();
    expect(within(prepStrip).queryByText("50%")).not.toBeInTheDocument();
    expect(preparationFetchCount).toBe(2);
  });
});

describe("Teacher UX polish Round 7 — schedule overflow guard, preview dialog filter/expand, readiness & hit targets", () => {
  it("fits long classroom names, shows readiness once and keeps release actions separate in the split layout", async () => {
    const longRoomName = "2026级人工智能与数据科学拔尖创新实验班（春季学期第一教学班）";
    const scheduledRoomName = "计算机科学与技术（卓越工程师班）";
    const unpublishedRoomName = "软件工程 3 班";
    const classrooms = [
      { id: 100, course_id: 1, name: longRoomName, teacher_id: 1, join_code: "JOIN01", status: "active" as const },
      { id: 101, course_id: 1, name: scheduledRoomName, teacher_id: 1, join_code: "JOIN02", status: "active" as const },
      { id: 102, course_id: 1, name: unpublishedRoomName, teacher_id: 1, join_code: "JOIN03", status: "active" as const },
    ];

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
              id: "act-p1",
              chapter_id: 10,
              title: "第一章练习",
              kind: "practice",
              practice_kind: "objective",
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [],
              question_ids: ["q1"],
              required: true,
              published: true,
              owner_id: 1,
            },
            {
              id: "act-a1",
              chapter_id: 10,
              title: "第一章测验",
              kind: "assessment",
              npc_key: null,
              assistant_allowed: false,
              knowledge_point_ids: [],
              question_ids: ["q2"],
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
        ]);
      }
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "111111")],
          releases_by_classroom: {100:[{chapter_id:10,status:"published",opens_at:null}],101:[{chapter_id:10,status:"published",opens_at:"2099-03-01T08:30:00Z"}],102:[]},
          material_tasks_by_chapter: { 10: [
            {
              material_id: 50,
              title: "01-导论.pptx",
              kind: "presentation",
              task_role: "required",
              rule: { scope: "all" },
              inline_question_count: 2,
            },
          ] },
          videos: [
            {
              material_id: 50,
              title: "01-导论.pptx",
              kind: "presentation",
              source_type: "narrated_deck",
              status: "ready",
              chapter_ids: [10],
              total_pages: 10,
              accepted_pages: 10,
              playable_pages: 10,
              inserted_exercise_count: 2,
              estimated_seconds: 120,
              size_bytes: 0,
              export: null,
              active_job: null,
              media_url: null,
            },
          ],
        });
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      if (url.pathname.endsWith("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
      return json({});
    });

    const user = userEvent.setup();
    const onOpenReleaseSpy = vi.fn();
    const { container } = render(
      <ChapterStudioPage
        courseId={1}
        classrooms={classrooms}
        defaultClassroomId={100}
        onOpenRelease={onOpenReleaseSpy}
      />,
    );

    // 1. A ready, open chapter needs only the six labeled segments and one total.
    const prepStrip = await screen.findByRole("region", { name: "本章备课度" });
    expect(await within(prepStrip).findByText("6/6 就绪")).toBeVisible();
    expect(within(prepStrip).getByText("100%")).toBeVisible();
    expect(within(prepStrip).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "6");
    const checklist = within(prepStrip).getByRole("list", { name: "6 项备课检查清单" });
    expect(checklist.querySelectorAll('[data-segment-done="true"]')).toHaveLength(6);
    expect(within(checklist).queryByRole("button")).not.toBeInTheDocument();
    expect(prepStrip).not.toHaveTextContent(/全部就绪|本章备课内容已就绪|已完成 6\/6 类准备/);
    expect(within(prepStrip).queryByRole("button", { name: /去开放 \/ 定时/ })).not.toBeInTheDocument();
    expect(prepStrip.innerHTML).not.toContain("emerald");

    // 2. Bottom 章节地图与各班安排 section is completely removed; header inline classroom bar & ··· menu provide clean access
    expect(screen.queryByRole("region", { name: "章节地图与各班安排" })).not.toBeInTheDocument();
    const headerClassSelect = within(prepStrip).getByRole("combobox", { name: "切换参考班级" });
    expect(headerClassSelect).toHaveTextContent(longRoomName);
    expect(headerClassSelect.className).toContain("max-w-60");
    const inlineReleaseBtn = await screen.findByRole("button", { name: `${longRoomName} · 已开放` });
    await user.click(inlineReleaseBtn);
    expect(onOpenReleaseSpy).toHaveBeenCalledWith(10);

    await user.click(screen.getByRole("button", { name: "更多章节操作" }));
    expect(await screen.findByRole("menuitem", { name: "章节地图" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "章节安排" }));
    expect(onOpenReleaseSpy).toHaveBeenCalledTimes(2);

    // 3. Split layout activates side-by-side at md breakpoint & key action buttons use 28-30px hit targets
    const navRail = screen.getByRole("complementary", { name: "章节目录" });
    expect(navRail.innerHTML).not.toContain("emerald");
    expect(navRail.className).toContain("md:border-r");
    expect(navRail.className).not.toContain("lg:border-r");
    const splitRoot = navRail.parentElement?.parentElement as HTMLElement;
    expect(splitRoot.className).toContain("md:flex-row");
    expect(navRail.parentElement?.className).toContain("md:w-60");
    expect(container.querySelector('[aria-label="收起章节目录"]')?.className).toContain("size-7");
    expect(screen.getByRole("button", { name: /上传课件 \/ 资料/ }).className).toContain("h-7");
    expect(screen.getByRole("button", { name: /新章/ }).className).toContain("h-7");

    // 4. Switching classrooms changes release readiness only.
    const refSelect = within(navRail).getByRole("combobox", { name: "按班级显示开放状态" });
    await user.click(refSelect);
    await user.click(await screen.findByRole("option", { name: unpublishedRoomName }));
    expect(await within(prepStrip).findByText("软件工程 3 班尚未开放本章")).toBeVisible();
    expect(within(prepStrip).getByText("6/6 就绪")).toBeVisible();
    expect(within(prepStrip).getByText("100%")).toBeVisible();
    expect(prepStrip).not.toHaveTextContent(/全部就绪|本章备课内容已就绪|已完成 6\/6 类准备/);
    const openRelease = within(prepStrip).getByRole("button", { name: /去开放 \/ 定时/ });
    expect(openRelease).toBeVisible();
    await user.click(openRelease);
    expect(onOpenReleaseSpy).toHaveBeenCalledTimes(3);
    expect(onOpenReleaseSpy).toHaveBeenLastCalledWith(10);
  });

  it("supports clickable KP filtering, empty filter recovery, lazy-loaded answer/explanation details, and cache reuse in 预览题目", async () => {
    const questionFetchCounts: Record<string, number> = {};
    const fullQuestions: Record<string, Record<string, unknown>> = {
      q1: {
        id: "q1",
        title: "变量绑定机制",
        kind: "single_choice",
        prompt: "在 Python 中，执行 `a = 10` 表示什么？",
        options: ["创建静态类型变量", "将变量名 `a` 绑定到整数对象 `10`", "在栈上分配定长字节"],
        answer: { value: "将变量名 `a` 绑定到整数对象 `10`" },
        samples: [],
        hidden_cases: [],
        source: {
          difficulty: "易",
          explanation: "Python 变量是对象引用，**赋值即绑定**到堆中的对象。",
        },
        source_type: "imported",
        status: "ready",
        chapter_ids: [10],
        knowledge_point_ids: [101],
        owner_id: 1,
        usages: [],
        used_in_assessment: false,
        used_in_practice: true,
        used_in_inserted_page: false,
      },
      q2: {
        id: "q2",
        title: "运算符优先级填空",
        kind: "fill",
        prompt: "表达式 `2 + 3 * 4` 的计算结果是 ____。",
        options: [],
        answer: { value: "14" },
        samples: [],
        hidden_cases: [],
        source: { difficulty: "中" },
        source_type: "imported",
        status: "ready",
        chapter_ids: [10],
        knowledge_point_ids: [102],
        owner_id: 1,
        usages: [],
        used_in_assessment: false,
        used_in_practice: true,
        used_in_inserted_page: false,
      },
      "q-order": {
        id: "q-order", kind: "code_order", title: "赋值与输出", prompt: "输出变量 a 的值。",
        structure: { blocks: [{ id: "p", code: "print(a)" }, { id: "a", code: "a = 10" }] },
        answer: { orders: [["a", "p"]] }, source: { explanation: "先赋值再使用变量。" },
      },
      "q-py": {
        id: "q-py",
        title: "输出两数之和",
        kind: "python",
        prompt: "读入两个整数并输出它们的和。",
        options: [],
        answer: null,
        samples: [{ input: "3 5", expected_output: "8" }],
        hidden_cases: [{ input: "99 1", expected_output: "100" }],
        source: { explanation: "使用 `input().split()` 读取输入后相加。" },
        source_type: "imported",
        status: "ready",
        chapter_ids: [10],
        knowledge_point_ids: [102],
        owner_id: 1,
        usages: [],
        used_in_assessment: true,
        used_in_practice: false,
        used_in_inserted_page: false,
      },
    };

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第一章：Python 基础", order_index: 1, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [
            {
              id: "act-goal",
              chapter_id: 10,
              title: "基础概念练习",
              kind: "practice",
              practice_kind: "objective",
              practice_rules: {
                goals: [
                  { knowledge_point_id: 101, total: 2, by_kind: {} },
                  { knowledge_point_id: 102, total: 1, by_kind: {} },
                  { knowledge_point_id: 103, total: 1, by_kind: {} },
                ],
              },
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [101, 102, 103],
              question_ids: [],
              required: true,
              published: true,
              owner_id: 1,
            },
            {
              id: "act-fixed",
              chapter_id: 10,
              title: "章末综合测验",
              kind: "assessment",
              npc_key: null,
              assistant_allowed: false,
              knowledge_point_ids: [101, 102],
              question_ids: ["q1", "q-py"],
              required: true,
              published: true,
              owner_id: 1,
            },
          ],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) {
        return json({
          chapters: [
            {
              id: 10,
              stable_id: "ch-10",
              order_index: 1,
              title: "第一章：Python 基础",
              materials: [],
              points: [
                { id: 101, stable_id: "kp-101", chapter_id: 10, title: "变量与赋值", section: "1.1", brief: "", question_count: 1, sources: [] },
                { id: 102, stable_id: "kp-102", chapter_id: 10, title: "运算符优先级", section: "1.2", brief: "", question_count: 2, sources: [] },
                { id: 103, stable_id: "kp-103", chapter_id: 10, title: "空题池知识点", section: "1.3", brief: "", question_count: 0, sources: [] },
              ],
            },
          ],
        });
      }
      if (url.pathname.endsWith("/activities/act-fixed/question-previews")) {
        return json(["q1", "q-py"].map((id) => {
          const { title, kind, prompt, knowledge_point_ids } = fullQuestions[id];
          return { id, title, kind, prompt_preview: prompt, knowledge_point_ids, difficulty: null };
        }));
      }
      if (url.pathname.endsWith("/question-candidates")) {
        return json([
          {
            id: "q1",
            title: "变量绑定机制",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [101],
            has_samples: false,
            prompt_preview: "在 Python 中，执行 a = 10 表示什么？",
            difficulty: "易",
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: true,
            used_in_inserted_page: false,
          },
          {
            id: "q2",
            title: "运算符优先级填空",
            kind: "fill",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [102],
            has_samples: false,
            prompt_preview: "表达式 2 + 3 * 4 的计算结果是 ____。",
            difficulty: "中",
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: true,
            used_in_inserted_page: false,
          },
          { id: "q-order", title: "赋值与输出", kind: "code_order", status: "ready", knowledge_point_ids: [101], usage: "both" },
          { id: "q-taken", title: "测验占用题", kind: "boolean", status: "ready", knowledge_point_ids: [101], usage: "both", used_in_assessment: true },
        ]);
      }
      const qMatch = /\/questions\/([^/?]+)$/.exec(url.pathname);
      if (qMatch) {
        const qid = decodeURIComponent(qMatch[1]);
        questionFetchCounts[qid] = (questionFetchCounts[qid] ?? 0) + 1;
        return json(fullQuestions[qid] ?? {});
      }
      if (url.pathname.endsWith("/materials")) return json([]);
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "000011")],
          releases_by_classroom: {},
          material_tasks_by_chapter: { 10: [] },
          videos: [],
        });
      }
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      if (url.pathname.endsWith("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
      return json({});
    });

    const user = userEvent.setup();
    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[]}
        defaultClassroomId={null}
      />,
    );

    // 1. Open goal-based practice preview dialog
    const previewGoalBtn = await screen.findByRole("button", { name: "预览题目：基础概念练习" });
    await user.click(previewGoalBtn);
    const dialog = await screen.findByRole("dialog", { name: /预览题目 · 基础概念练习/ });
    expect(await within(dialog).findByText("变量绑定机制")).toBeVisible();
    expect(within(dialog).getByText("运算符优先级填空")).toBeVisible();

    // 2. Filter by KP button, toggle off by clicking again, and verify empty filter recovery
    const filterBar = within(dialog).getByRole("group", { name: "按知识点筛选题目" });
    expect(within(dialog).queryByText("测验占用题")).not.toBeInTheDocument();
    const allFilterBtn = within(filterBar).getByRole("button", { name: /全部（3）/ });
    const kp1Btn = within(filterBar).getByRole("button", { name: /变量与赋值/ });
    const kp3Btn = within(filterBar).getByRole("button", { name: /空题池知识点/ });
    expect(allFilterBtn).toHaveAttribute("aria-pressed", "true");
    expect(kp1Btn).toHaveAttribute("title", "点击按该知识点筛选");

    await user.click(kp1Btn);
    expect(kp1Btn).toHaveAttribute("aria-pressed", "true");
    expect(kp1Btn.className).toContain("bg-primary");
    expect(within(dialog).getByText("变量绑定机制")).toBeVisible();
    expect(within(dialog).queryByText("运算符优先级填空")).not.toBeInTheDocument();

    // Clicking active KP again restores all
    await user.click(kp1Btn);
    expect(allFilterBtn).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByText("运算符优先级填空")).toBeVisible();

    // Clicking KP with 0 matching items shows empty state + 查看全部题目 button
    await user.click(kp3Btn);
    expect(within(dialog).getByText("该知识点下暂无匹配题目")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "查看全部题目" }));
    expect(within(dialog).getByText("变量绑定机制")).toBeVisible();

    // 3. Lazy-load full question detail (Markdown stem + highlighted correct option + explanation) & preserve cache on collapse/re-expand
    expect(questionFetchCounts.q1 ?? 0).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: "展开详情：变量绑定机制" }));
    const correctOption = await waitFor(() => {
      const el = dialog.querySelector('[data-correct="true"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(correctOption).toHaveTextContent("将变量名 a 绑定到整数对象 10");
    expect(within(correctOption).getByText("正确答案")).toBeVisible();
    expect(within(dialog).getByText(/赋值即绑定/)).toBeVisible();
    expect(questionFetchCounts.q1).toBe(1);

    // Collapse then re-expand does not refetch q1
    await user.click(within(dialog).getByRole("button", { name: "收起详情：变量绑定机制" }));
    await user.click(within(dialog).getByRole("button", { name: "展开详情：变量绑定机制" }));
    expect(within(dialog).getByText(/赋值即绑定/)).toBeVisible();
    expect(questionFetchCounts.q1).toBe(1);

    // Only previously collapsed details need fetching.
    await user.click(within(dialog).getByRole("button", { name: "展开全部" }));
    expect(await within(dialog).findByText("14")).toBeVisible();
    expect(within(dialog).getByText("暂未填写题目解析")).toBeVisible();
    expect(questionFetchCounts.q1).toBe(1);
    expect(questionFetchCounts.q2).toBe(1);
    expect(await within(dialog).findByText("正确顺序 2 → 1")).toBeVisible();
    expect(within(dialog).getByText("print(a)")).toBeVisible();
    expect(questionFetchCounts["q-order"]).toBe(1);

    const closeBtns = within(dialog).getAllByRole("button", { name: /关闭/ });
    await user.click(closeBtns[closeBtns.length - 1]);

    // 4. Fixed question list with >=2 KPs shows KP filter bar, loads only the fixed list summary, and shows python public samples without hidden cases
    await user.click(screen.getByRole("button", { name: "预览题目：章末综合测验" }));
    const fixedDialog = await screen.findByRole("dialog", { name: /预览题目 · 章末综合测验/ });
    expect(await within(fixedDialog).findByText("输出两数之和")).toBeVisible();
    const fixedFilterBar = within(fixedDialog).getByRole("group", { name: "按知识点筛选题目" });
    expect(within(fixedFilterBar).getByRole("button", { name: /变量与赋值（1）/ })).toBeVisible();
    expect(within(fixedFilterBar).getByRole("button", { name: /运算符优先级（1）/ })).toBeVisible();

    // Only an explicit expansion loads private detail for this question.
    expect(questionFetchCounts["q-py"]).toBeUndefined();
    await user.click(within(fixedDialog).getByRole("button", { name: "展开详情：输出两数之和" }));
    expect(await within(fixedDialog).findByText("公开样例 1")).toBeVisible();
    expect(within(fixedDialog).getByText("3 5")).toBeVisible();
    expect(within(fixedDialog).queryByText("99 1")).not.toBeInTheDocument();
    expect(questionFetchCounts["q-py"]).toBe(1);
  });
});

describe("Teacher UX polish Round 8 — concise activity rows, overflow unpublish & neutral completed states", () => {
  it("uses concise 客观/编程/测验 badges with mode in meta, short 编辑 button, moves published toggle into overflow menu, and shows 草稿 + 发布 for drafts", async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "PUT" && url.pathname.includes("/activities/")) {
        putCalls.push({
          url: url.pathname,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return json({ ok: true });
      }
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第一章：Python 基础", order_index: 1, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [
            {
              id: "act-fixed-obj",
              chapter_id: 10,
              title: "基础选择固定卷",
              kind: "practice",
              practice_kind: "objective",
              practice_rules: null,
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [101],
              question_ids: ["q1", "q2"],
              required: true,
              published: true,
              owner_id: 1,
            },
            {
              id: "act-goal-obj",
              chapter_id: 10,
              title: "知识点抽题巩固",
              kind: "practice",
              practice_kind: "objective",
              practice_rules: {
                goals: [{ knowledge_point_id: 101, total: 3, by_kind: {} }],
              },
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [101],
              question_ids: [],
              required: false,
              published: true,
              owner_id: 1,
            },
            {
              id: "act-prog-draft",
              chapter_id: 10,
              title: "变量编程草稿",
              kind: "practice",
              practice_kind: "programming",
              practice_rules: null,
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [101],
              question_ids: ["q-py"],
              required: true,
              published: false,
              owner_id: 1,
            },
            {
              id: "act-boss",
              chapter_id: 10,
              title: "章末综合测验",
              kind: "assessment",
              npc_key: null,
              assistant_allowed: false,
              knowledge_point_ids: [101],
              question_ids: ["q1", "q-py"],
              required: true,
              published: true,
              owner_id: 1,
            },
          ],
          npcs: [],
          knowledge_points: [],
        });
      }
      if (url.pathname.endsWith("/materials")) return json([]);
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "000011")],
          releases_by_classroom: {},
          material_tasks_by_chapter: { 10: [] },
          videos: [],
        });
      }
      if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      if (url.pathname.endsWith("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
      if (url.pathname.endsWith("/question-candidates") || url.pathname.endsWith("/question-previews")) return json([]);
      return json({});
    });

    const user = userEvent.setup();
    render(
      <ChapterStudioPage
        courseId={1}
        classrooms={[]}
        defaultClassroomId={null}
      />,
    );

    const practiceStage = await screen.findByRole("region", { name: "闯关练习" });
    const assessmentStage = screen.getByRole("region", { name: "章末测验" });

    // 1. No inline publish switch rendered anywhere in practices or assessments
    expect(within(practiceStage).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(assessmentStage).queryByRole("switch")).not.toBeInTheDocument();

    // 2. Concise edit button copy: strictly 「编辑」, never 「编辑 / 组题」 or 「编辑 / 换题」
    expect(within(practiceStage).getAllByRole("button", { name: "编辑" })).toHaveLength(3);
    expect(within(assessmentStage).getAllByRole("button", { name: "编辑" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /编辑 \/ 组题|编辑 \/ 换题/ })).not.toBeInTheDocument();

    // 3. Published fixed objective practice: badge = 客观, meta = 2 题 · 固定题单, overflow menu has 转为草稿
    const fixedRow = within(practiceStage).getByText("基础选择固定卷").closest("li") as HTMLElement;
    const fixedBadge = fixedRow.querySelector('[data-slot="badge"]') as HTMLElement;
    expect(fixedBadge).toHaveTextContent(/^客观$/);
    expect(within(fixedRow).getByText("2 题 · 固定题单")).toBeVisible();
    expect(within(fixedRow).queryByText("已发布")).not.toBeInTheDocument();
    expect(within(fixedRow).queryByRole("button", { name: "发布" })).not.toBeInTheDocument();

    await user.click(within(fixedRow).getByRole("button", { name: "更多操作：基础选择固定卷" }));
    const unpublishItem = await screen.findByRole("menuitem", { name: "转为草稿" });
    expect(unpublishItem).toBeVisible();
    await user.click(unpublishItem);
    await waitFor(() =>
      expect(putCalls).toContainEqual(
        expect.objectContaining({
          url: expect.stringContaining("/activities/act-fixed-obj"),
          body: expect.objectContaining({ published: false }),
        }),
      ),
    );

    // 4. Published goal objective practice: badge = 客观, meta = 按知识点抽题 · 1 个知识点 · 每轮 3 题
    const goalRow = within(practiceStage).getByText("知识点抽题巩固").closest("li") as HTMLElement;
    expect(goalRow.querySelector('[data-slot="badge"]')).toHaveTextContent(/^客观$/);
    expect(within(goalRow).getByText("按知识点抽题 · 1 个知识点 · 每轮 3 题")).toBeVisible();

    // 5. Draft programming practice: badge = 编程, meta = 1 题, shows 草稿 warning badge + one-click 发布 button; overflow menu omits 转为草稿
    const draftRow = within(practiceStage).getByText("变量编程草稿").closest("li") as HTMLElement;
    const draftBadges = draftRow.querySelectorAll('[data-slot="badge"]');
    expect(draftBadges[0]).toHaveTextContent(/^编程$/);
    expect(within(draftRow).getByText("1 题")).toBeVisible();
    const draftBadge = within(draftRow).getByText("草稿");
    expect(draftBadge).toHaveAttribute("data-variant", "warning");
    const publishBtn = within(draftRow).getByRole("button", { name: "发布" });
    expect(publishBtn).toBeVisible();

    await user.click(within(draftRow).getByRole("button", { name: "更多操作：变量编程草稿" }));
    expect(await screen.findByRole("menuitem", { name: /删除/ })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "转为草稿" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(publishBtn);
    await waitFor(() =>
      expect(putCalls).toContainEqual(
        expect.objectContaining({
          url: expect.stringContaining("/activities/act-prog-draft"),
          body: expect.objectContaining({ published: true }),
        }),
      ),
    );

    // 6. Published assessment: badge = 测验, meta = 2 题, preview dialog footer uses concise 编辑
    const bossRow = within(assessmentStage).getByText("章末综合测验").closest("li") as HTMLElement;
    expect(bossRow.querySelector('[data-slot="badge"]')).toHaveTextContent(/^测验$/);
    expect(within(bossRow).getByText("2 题")).toBeVisible();

    await user.click(within(bossRow).getByRole("button", { name: "预览题目：章末综合测验" }));
    const previewDialog = await screen.findByRole("dialog", { name: /预览题目 · 章末综合测验/ });
    expect(within(previewDialog).getByRole("button", { name: "编辑" })).toBeVisible();
    expect(within(previewDialog).queryByRole("button", { name: /编辑 \/ 换题/ })).not.toBeInTheDocument();
  });

  it("pairs each persistent label with its segment and locates the action for the pending check", async () => {
    const classrooms = [
      { id: 100, course_id: 1, name: "计科 1 班", teacher_id: 1, join_code: "J1", status: "active" as const },
      { id: 101, course_id: 1, name: "软工 2 班", teacher_id: 1, join_code: "J2", status: "active" as const },
    ];

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({
          id: 1,
          name: "Python 程序设计",
          chapters: [
            { id: 10, title: "第 1 章 初入代码小镇", order_index: 1, owner_id: 1, boss_star_threshold: null },
          ],
          activities: [
            {
              id: "p-req",
              chapter_id: 10,
              title: "客观必做题单",
              kind: "practice",
              practice_kind: "objective",
              practice_rules: null,
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [],
              question_ids: ["q1", "q2"],
              required: true,
              published: true,
              owner_id: 1,
            },
            {
              id: "p-opt",
              chapter_id: 10,
              title: "课外巩固选做",
              kind: "practice",
              practice_kind: "objective",
              practice_rules: null,
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [],
              question_ids: ["q3"],
              required: false,
              published: true,
              owner_id: 1,
            },
            {
              id: "p-draft",
              chapter_id: 10,
              title: "概念速测草稿",
              kind: "practice",
              practice_kind: "programming",
              practice_rules: null,
              npc_key: null,
              assistant_allowed: true,
              knowledge_point_ids: [],
              question_ids: ["q4"],
              required: false,
              published: false,
              owner_id: 1,
            },
            {
              id: "a-boss",
              chapter_id: 10,
              title: "第一章章末测验",
              kind: "assessment",
              npc_key: null,
              assistant_allowed: false,
              knowledge_point_ids: [],
              question_ids: ["q1", "q2", "q3"],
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
          { id: 50, title: "第一章讲义.pdf", kind: "pdf", status: "ready", owner_id: 1, chapter_ids: [10] },
        ]);
      }
      if (url.pathname.endsWith("/preparation-summary")) {
        return json({
          chapters: [readiness(10, "111011")],
          releases_by_classroom: {100:[{chapter_id:10,status:"published",opens_at:null}],101:[]},
          material_tasks_by_chapter: { 10: [
            {
              material_id: 50,
              title: "第一章讲义.pdf",
              kind: "pdf",
              task_role: "required",
              rule: { scope: "all" },
              inline_question_count: 0,
            },
          ] },
          videos: [
            {
              material_id: 50,
              title: "第一章讲义.pdf",
              kind: "pdf",
              source_type: "narrated_deck",
              status: "ready",
              chapter_ids: [10],
              total_pages: 4,
              accepted_pages: 4,
              playable_pages: 4,
              inserted_exercise_count: 0,
              estimated_seconds: 80,
              size_bytes: 0,
              export: null,
              active_job: null,
              media_url: null,
            },
          ],
        });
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
        classrooms={classrooms}
        defaultClassroomId={100}
      />,
    );

    // 1. Left nav rail renders 3px 6-segment pine-green / light-gray progress bar and completely omits 课件 X · 练习 Y · 测验 Z
    const navRail = await screen.findByRole("complementary", { name: "章节目录" });
    const railBar = within(navRail).getByRole("progressbar");
    const railDoneSegs = railBar.querySelectorAll('[data-segment-done="true"]');
    const railUndoneSeg = railBar.querySelector('[data-prep-segment="inserted"]') as HTMLElement;
    expect(railBar.querySelectorAll("[data-prep-segment]")).toHaveLength(6);
    expect(railDoneSegs).toHaveLength(5);
    expect(railDoneSegs[0].className).toContain("h-[3px]");
    expect(railDoneSegs[0].className).not.toContain("h-1.5");
    expect(railDoneSegs[0].className).toContain("bg-[#3B7A57]");
    expect(railUndoneSeg).toHaveAttribute("data-segment-done", "false");
    expect(railUndoneSeg.className).toContain("h-[3px]");
    expect(railUndoneSeg.className).toContain("bg-muted-foreground/18");
    expect(railUndoneSeg.className).not.toContain("#BE5A32");
    expect(within(navRail).queryByText(/课件 \d+ · 练习 \d+ · 测验 \d+/)).not.toBeInTheDocument();
    expect(within(navRail).queryByText(/\d+ 待办/)).not.toBeInTheDocument();

    // 2. Opus V1 Header: breadcrumb + inline classroom selector synced with left rail
    const breadcrumb = screen.getByRole("navigation", { name: "面包屑" });
    expect(breadcrumb).toHaveTextContent("课程内容/备课与章节/第 1 章");

    const headerClassSelect = screen.getByRole("combobox", { name: "切换参考班级" });
    await user.click(headerClassSelect);
    await user.click(await screen.findByRole("option", { name: "软工 2 班" }));
    expect(within(navRail).getByRole("combobox", { name: "按班级显示开放状态" })).toHaveTextContent(
      "软工 2 班",
    );
    expect(await screen.findByRole("button", { name: "软工 2 班 · 未开放" })).toBeVisible();

    // 3. Keep actionable labels outside the progressbar so they retain their semantics.
    const prepStrip = screen.getByRole("region", { name: "本章备课度" });
    const headerBar = within(prepStrip).getByRole("progressbar");
    expect(headerBar).toHaveAttribute("aria-valuenow", "5");
    expect(headerBar).toHaveAccessibleName(/随堂测试/);
    expect(within(prepStrip).getByText("5/6 就绪")).toBeVisible();
    expect(within(prepStrip).getByText("83%")).toBeVisible();
    expect(prepStrip).not.toHaveTextContent(/还差 1 项|查看 6 项检查/);
    const checklist = within(prepStrip).getByRole("list", { name: "6 项备课检查清单" });
    expect(headerBar).not.toContainElement(checklist);
    const items = within(checklist).getAllByRole("listitem");
    expect(items).toHaveLength(6);
    expect(items[0].querySelector("svg")).toHaveClass("text-[#3B7A57]");
    const checks = [
      ["deck", "课件就绪", "已就绪 1 份课件"],
      ["script", "讲稿梳理", "已审 4/4 页"],
      ["audio", "语音配音", "已配音 4/4 页"],
      ["inserted", "随堂测试", "尚未配置随堂小测"],
      ["practice", "闯关练习", "已发布 2 项（另 1 草稿）"],
      ["assessment", "章末测验", "已发布 1 场"],
    ];
    checks.forEach(([key, label, detail], index) => {
      const item = items[index];
      expect(within(item).getByText(label)).toBeVisible();
      expect(item).toHaveAttribute("title", detail);
      expect(item).not.toHaveTextContent(detail);
      const segment = item.querySelector("[data-prep-segment]");
      expect(segment).toHaveAttribute("data-prep-segment", key);
      expect(segment).toHaveAttribute("data-segment-done", key === "inserted" ? "false" : "true");
      expect(segment).toHaveClass(key === "inserted" ? "bg-muted-foreground/18" : "bg-[#3B7A57]");
    });
    const singleCallout = prepStrip.querySelector('[data-prep-todo-callout="single"]') as HTMLElement;
    expect(singleCallout).not.toBeNull();
    expect(singleCallout.className).toContain("bg-card");
    expect(singleCallout.className).toContain("border-l-amber-600/75");
    expect(singleCallout.className).not.toContain("#FAF4EC");
    expect(within(singleCallout).getByText("本章尚未配置随堂测试")).toBeVisible();
    const singleBtn = within(singleCallout).getByRole("button", { name: "去配置随堂" });
    expect(singleBtn).toBeVisible();
    expect(singleBtn).toHaveAttribute("data-prep-cta", "primary");
    expect(singleBtn.className).toContain("bg-foreground");

    const locate = within(checklist).getByRole("button", { name: "定位待办：随堂测试" });
    await user.click(locate);
    await waitFor(() => expect(singleBtn).toHaveFocus());

    // 4. Carbon V2 4-node spine DOM order: stage-1 -> stage-2 -> stage-unlock-gate -> stage-3
    const spineSections = Array.from(
      document.querySelectorAll('[data-learning-spine="true"] > section'),
    ).map((el) => el.id);
    expect(spineSections).toEqual(["stage-1", "stage-2", "stage-unlock-gate", "stage-3"]);

    // Unlock gate displays 4 / 6 ★（标准）解锁章末测验 (2 required items: 1 PDF + 1 required published practice)
    const unlockGate = screen.getByRole("region", { name: "达标解锁线" });
    expect(unlockGate).toHaveTextContent("4 / 6 ★");
    expect(unlockGate).toHaveTextContent("解锁章末测验");

    // 5. Practice quick filter pills: 全部 3 / 必做 1 / 选做 2 / 草稿 1
    const practiceStage = screen.getByRole("region", { name: "闯关练习" });
    const filterGroup = within(practiceStage).getByRole("group", { name: "筛选闯关练习" });
    expect(within(filterGroup).getByRole("button", { name: "全部 3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Drag handles exist on "全部"
    expect(within(practiceStage).getAllByRole("button", { name: /拖动排序/ })).toHaveLength(3);

    // Filter by 必做 1 -> only 客观必做题单 visible, drag handles hidden
    await user.click(within(filterGroup).getByRole("button", { name: "必做 1" }));
    expect(within(practiceStage).getByText("客观必做题单")).toBeVisible();
    expect(within(practiceStage).queryByText("课外巩固选做")).not.toBeInTheDocument();
    expect(within(practiceStage).queryByText("概念速测草稿")).not.toBeInTheDocument();
    expect(within(practiceStage).queryByRole("button", { name: /拖动排序/ })).not.toBeInTheDocument();

    // Filter by 草稿 1 -> only 概念速测草稿 visible
    await user.click(within(filterGroup).getByRole("button", { name: "草稿 1" }));
    expect(within(practiceStage).getByText("概念速测草稿")).toBeVisible();
    expect(within(practiceStage).queryByText("客观必做题单")).not.toBeInTheDocument();

    // Restore 全部 3 -> all 3 visible and drag handles restored
    await user.click(within(filterGroup).getByRole("button", { name: "全部 3" }));
    expect(within(practiceStage).getAllByRole("button", { name: /拖动排序/ })).toHaveLength(3);
  });

  it("renders low-saturation neutral styling for completed states in ChapterStudioPage, ChapterNavRail, and Focus NarrationWorkbench", async () => {
    const pages: NarrationPage[] = [1, 2].map((n) => ({
      page_no: n,
      title: `内容页 ${n}`,
      has_text: true,
      source_chars: 20,
      source_text: `原文 ${n}`,
      raw_text: `原文 ${n}`,
      digest: null,
      narration: {
        text: `第 ${n} 页已接受讲稿。`,
        target_seconds: 15,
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
          title: "精编课件中性态测试",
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
            { page_no: 1, status: "accepted", ready: true, seconds: 17 },
            { page_no: 2, status: "accepted", ready: true, seconds: 15 },
          ],
        });
      }
      if (url.pathname.endsWith("/narrations/job")) {
        return json({ running: false, queued: false, status: "idle", done: 0, total: 0, message: "", failed: [] });
      }
      if (url.pathname.includes("/calibrate")) return json({ report: null });
      if (url.pathname.endsWith("/voices")) return json({ items: [] });
      if (url.pathname.endsWith("/course-studio/videos")) {
        return json({
          ffmpeg_available: true,
          chapters: [],
          items: [
            {
              material_id: 9,
              title: "精编课件中性态测试",
              kind: "presentation",
              source_type: "narrated_deck",
              status: "ready",
              chapter_ids: [1],
              total_pages: 2,
              accepted_pages: 2,
              playable_pages: 2,
              inserted_exercise_count: 1,
              estimated_seconds: 32,
              size_bytes: 1024,
              export: {
                ready: true,
                stale: false,
                include_subtitles: true,
                size_bytes: 1024,
                duration_seconds: 32,
                updated_at: "2026-12-01T00:00:00Z",
                stream_url: "/api/video.mp4",
                chapters: [],
              },
              active_job: null,
              media_url: null,
            },
          ],
        });
      }
      if (url.pathname.includes("/page-image")) return new Response(new Blob(["img"], { type: "image/png" }));
      return json({});
    });

    const { container } = render(
      <NarrationWorkbench
        courseId={1}
        materialId={9}
        title="精编课件中性态测试"
        mode="focus"
        materialPoints={[
          {
            id: 1,
            stable_id: "kp-1",
            chapter_id: 1,
            title: "变量绑定",
            section: "1.1",
            brief: "",
            question_count: 1,
            sources: [{ material_id: 9, material_title: "精编课件中性态测试", pages: [1, 2] }],
          },
        ]}
        insertedPages={[
          {
            id: 101,
            material_id: 9,
            after_page_no: 1,
            block_type: "exercise",
            title: "随堂测",
            sort_order: 0,
            knowledge_point_id: 1,
            knowledge_point_title: "变量绑定",
            review_page_no: 1,
            config: { question_ids: ["q1"] },
            questions: [
              {
                id: "q1",
                title: "题1",
                kind: "single_choice",
                prompt: "",
                options: [],
                status: "ready",
                knowledge_point_ids: [1],
                source_page_no: 1,
                usages: [],
                used_in_assessment: false,
                used_in_practice: false,
                used_in_inserted_page: true,
              },
            ],
            missing_question_ids: [],
          },
        ]}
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
    const continueQuiz = within(coreOps).getByRole("button", { name: /随堂.*继续配置/ });
    expect(continueQuiz).toBeEnabled();
    expect(continueQuiz.className).not.toContain("emerald");
    const doneBadges = within(coreOps).getAllByText("已完成");
    expect(doneBadges).toHaveLength(2);
    for (const b of doneBadges) {
      expect(b).toHaveAttribute("data-variant", "secondary");
      expect(b.className).not.toContain("emerald");
    }

    const videoChip = within(coreOps).getByRole("button", { name: "视频已就绪" });
    expect(videoChip.className).toContain("bg-muted/55");
    expect(videoChip.className).not.toContain("emerald");

    const acceptedStatus = screen.getByText("已接受");
    expect(acceptedStatus.className).toContain("bg-muted");
    expect(acceptedStatus.className).not.toContain("emerald");

    const audioReady = screen.getByText("已就绪 17 秒");
    expect(audioReady.className).toContain("text-foreground/75");
    expect(audioReady.className).not.toContain("emerald");

    const pageRailDot = container.querySelector('[aria-label="已接受"]') as HTMLElement;
    expect(pageRailDot).not.toBeNull();
    expect(pageRailDot.className).toContain("bg-foreground/35");
    expect(pageRailDot.className).not.toContain("emerald");

    const kpPill = screen.getByRole("button", { name: "1.1 · 变量绑定" });
    expect(kpPill.className).toContain("bg-muted/60");
    expect(kpPill.className).not.toContain("teal");
    expect(kpPill.className).not.toContain("emerald");
  });
});
