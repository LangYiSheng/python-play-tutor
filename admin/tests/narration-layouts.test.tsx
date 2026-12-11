import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as apiLib from "@/lib/api";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import {
  narrationApi,
  type NarrationAudioStatus,
  type NarrationPage,
} from "@/features/materials/narration/api";
import { FocusScriptScrollView } from "@/features/materials/narration/focus-layout-script-scroll";
import type {
  FocusLayoutSharedProps,
  FocusPipelineSummary,
} from "@/features/materials/narration/focus-layout-types";
import {
  buildSlidePageGroups,
  type SlideRailMode,
} from "@/features/materials/narration/slide-page-rail";
import type { FocusInspectorPanel, FocusWorkbenchContext } from "@/features/materials/narration/workbench";

function createSamplePages(): NarrationPage[] {
  return [
    {
      page_no: 1,
      title: "welcome & print 输出",
      has_text: true,
      source_chars: 48,
      source_text: "欢迎来到代码小镇 · print() 输出到屏幕",
      raw_text: "[Raw 01] print(\"你好，青松学镇！\")",
      digest: {
        title: "welcome & print 输出",
        topic: "认识 print 输出指令",
        tags: ["print", "字符串"],
        text: "整理稿：print() 把括号和引号里的字符串原样输出到屏幕。",
        status: "accepted",
        source: "ai",
        image_state: "ready",
        model: "test-model",
      },
      narration: {
        text: "欢迎来到代码小镇！先认识 Python 最常用的指令 print，把想说的话放进括号和引号里，运行后就会出现在屏幕上。",
        target_seconds: 17,
        status: "accepted",
        source: "ai_generated",
        model: "test-model",
        image_used: true,
        anchors: ["print", "括号和引号"],
        edited_by_teacher: false,
        reviewed_at: "2026-12-11T00:00:00Z",
        stale_reason: null,
      },
    },
    {
      page_no: 2,
      title: "f-string 格式化",
      has_text: true,
      source_chars: 52,
      source_text: "f-string 格式化 · {变量} 自动替换为值",
      raw_text: "f-string 格式化",
      digest: {
        title: "f-string 格式化",
        topic: "使用 f-string 拼接变量",
        tags: ["f-string"],
        text: "整理稿：在字符串前加字母 f，并用花括号包裹变量名。",
        status: "accepted",
        source: "ai",
        image_state: "ready",
        model: "test-model",
      },
      narration: {
        text: "在字符串前加一个字母 f，用花括号把变量名包起来，Python 会自动替换成对应的值。",
        target_seconds: 20,
        status: "accepted",
        source: "ai_generated",
        model: "test-model",
        image_used: true,
        anchors: ["f-string", "花括号"],
        edited_by_teacher: false,
        reviewed_at: "2026-12-11T00:00:00Z",
        stale_reason: null,
      },
    },
    {
      page_no: 3,
      title: "变量命名与赋值",
      has_text: true,
      source_chars: 46,
      source_text: "= 表示赋值，变量名不能以数字开头",
      raw_text: "= 表示赋值",
      digest: {
        title: "变量命名与赋值",
        topic: "理解赋值号与标识符规则",
        tags: ["变量"],
        text: "整理稿：等号把右边的值放进左边变量，命名不可数字开头。",
        status: "accepted",
        source: "ai",
        image_state: "ready",
        model: "test-model",
      },
      narration: {
        text: "变量就像贴着名字的储物箱，用等号把右边的值放进左边箱子，起名不能以数字开头。",
        target_seconds: 18,
        status: "accepted",
        source: "ai_generated",
        model: "test-model",
        image_used: true,
        anchors: ["赋值", "不能以数字开头"],
        edited_by_teacher: false,
        reviewed_at: "2026-12-11T00:00:00Z",
        stale_reason: null,
      },
    },
    {
      page_no: 4,
      title: "input() 交互与类型转换",
      has_text: true,
      source_chars: 56,
      source_text: "input() 返回字符串，int() 转换后计算",
      raw_text: "input() 返回字符串",
      digest: {
        title: "input() 交互与类型转换",
        topic: "读取用户输入并做数值转换",
        tags: ["input", "int"],
        text: "整理稿：input() 返回的永远是字符串，加减运算前需用 int 或 float 转换。",
        status: "draft",
        source: "ai",
        image_state: "ready",
        model: "test-model",
      },
      narration: {
        text: "程序要听见用户说话就用到 input，它拿到的永远是字符串，计算前记得用 int 或 float 转换。",
        target_seconds: 22,
        status: "draft",
        source: "ai_generated",
        model: "test-model",
        image_used: true,
        anchors: ["input", "int"],
        edited_by_teacher: false,
        reviewed_at: null,
        stale_reason: null,
      },
    },
  ];
}

function createSamplePoints(materialId = 10): KnowledgePointItem[] {
  return [
    {
      id: 1,
      stable_id: "kp-1",
      chapter_id: 1,
      section: "1.1 输出语法",
      title: "print 输出与 f-string 格式化",
      brief: "掌握 print 与 f-string",
      question_count: 4,
      sources: [{ material_id: materialId, material_title: "第一章讲义", pages: [1, 2] }],
    },
    {
      id: 2,
      stable_id: "kp-2",
      chapter_id: 1,
      section: "1.2 变量交互",
      title: "变量命名、赋值与 input 输入",
      brief: "掌握变量赋值与 input",
      question_count: 3,
      sources: [{ material_id: materialId, material_title: "第一章讲义", pages: [3, 4] }],
    },
  ];
}

function createPipelineSummary(
  overrides: Partial<FocusPipelineSummary> = {},
): FocusPipelineSummary {
  return {
    totalPages: 4,
    acceptedCount: 3,
    pendingCount: 1,
    pendingOrStaleCount: 1,
    untouchedCount: 0,
    pipelineCompleted: false,
    pipelineUntouched: false,
    readyAudioCount: 4,
    playableAudioCount: 4,
    unvoicedAccepted: 0,
    mismatchedCount: 0,
    speechStyleDirty: false,
    audioCompleted: true,
    audioUntouched: false,
    activeVoiceLabel: "龙安欢（女）",
    insertedCount: 0,
    insertedQuestionCount: 0,
    insertedConfigured: false,
    insertedActionDisabled: false,
    primaryCoreStep: "script",
    videoState: "none",
    videoChipLabel: "未合成视频",
    videoChipTone: "",
    ...overrides,
  };
}

function buildTestProps(
  overrides: Partial<FocusLayoutSharedProps> & {
    activePageNo?: number;
    audioStatus?: NarrationAudioStatus | null;
    clipUrl?: string;
  } = {},
): FocusLayoutSharedProps {
  const materialId = overrides.materialId ?? 10;
  const pages = overrides.pages ?? createSamplePages();
  const materialPoints = overrides.materialPoints ?? createSamplePoints(materialId);
  const { groups, hasKnowledgeGroups } = buildSlidePageGroups(
    pages,
    materialPoints,
    materialId,
  );

  const pointsByPage = new Map<number, KnowledgePointItem[]>();
  for (const pt of materialPoints) {
    const src = pt.sources.find((s) => s.material_id === materialId);
    for (const pNo of src?.pages ?? []) {
      const prev = pointsByPage.get(pNo) ?? [];
      pointsByPage.set(pNo, [...prev, pt]);
    }
  }

  const audioState: NarrationAudioStatus =
    overrides.audioStatus === undefined
      ? {
          available: true,
          voice: "longanhuan",
          voice_name: "龙安欢（女）",
          model: "cosyvoice",
          pages: [
            { page_no: 1, status: "ready", ready: true, seconds: 17 },
            { page_no: 2, status: "ready", ready: true, seconds: 20 },
            { page_no: 3, status: "ready", ready: true, seconds: 18 },
            { page_no: 4, status: "ready", ready: true, seconds: 22 },
          ],
        }
      : (overrides.audioStatus as NarrationAudioStatus);

  const activePageNo = overrides.activePageNo ?? 1;
  const setPageNo = vi.fn();
  const setError = vi.fn();

  const reviewMock = {
    data: {
      material_id: materialId,
      title: "第一章讲义：欢迎来到代码小镇",
      coverage: {
        pages: pages.length,
        covered: pages.length,
        missing: 0,
        draft: 1,
        accepted: 3,
        rejected: 0,
        unavailable: 0,
        stale: 0,
      },
      pages,
    },
    quota: { used_today: 2, daily_limit: 200, available: true },
    audioState,
    pageNo: activePageNo,
    setPageNo,
    draftsByPage: {},
    busy: "",
    busyNow: false,
    running: false,
    error: "",
    setError,
  } as unknown as FocusLayoutSharedProps["review"];

  const mediaMock = {
    clip: overrides.clipUrl ?? "",
    setClip: vi.fn(),
    audioLoading: false,
    loadPageAudio: vi.fn().mockResolvedValue(undefined),
    imageFailed: false,
    setImageFailed: vi.fn(),
    pageImage: "blob:active-slide-preview",
    setPageImage: vi.fn(),
    pagePdf: "",
    pdfLoading: false,
    audioGeneration: { current: 1 },
    beginAudioLoad: vi.fn(),
    invalidateAudio: vi.fn(),
  } as unknown as FocusLayoutSharedProps["media"];

  const deckVideoMock = {
    videoState: "none",
    durationSeconds: 77,
    playablePages: 4,
    totalPages: pages.length,
  } as unknown as FocusLayoutSharedProps["deckVideo"];

  const focusContext: FocusWorkbenchContext = overrides.focusContext ?? {
    activePanel: "script",
    onPanelChange: vi.fn(),
    hasChapters: true,
    readingRuleLabel: "必读整份",
    onEditReadingRule: vi.fn(),
    selectedInsertedId: null,
    onSelectInsertedId: vi.fn(),
    onInsertedItemsChanged: vi.fn(),
    onReloadInserted: vi.fn().mockResolvedValue(undefined),
    onListen: vi.fn(),
  };

  const insertedPages = overrides.insertedPages ?? [];
  const insertedPagesByAfterPage =
    overrides.insertedPagesByAfterPage ??
    (() => {
      const map = new Map<number, InsertedPageItem[]>();
      for (const item of insertedPages) {
        const list = map.get(item.after_page_no) ?? [];
        map.set(item.after_page_no, [...list, item]);
      }
      return map;
    })();

  return {
    courseId: 1,
    materialId,
    materialTitle: "第一章讲义：欢迎来到代码小镇",
    review: reviewMock,
    media: mediaMock,
    deckVideo: deckVideoMock,
    focusContext,
    report: null,
    materialPoints,
    pointsByPage,
    currentPagePoints: pointsByPage.get(activePageNo) ?? [],
    slideGroups: overrides.slideGroups ?? groups,
    hasKnowledgeGroups: overrides.hasKnowledgeGroups ?? hasKnowledgeGroups,
    railMode: overrides.railMode ?? "knowledge",
    onRailModeChange: overrides.onRailModeChange ?? vi.fn(),
    insertedPages,
    insertedPagesByAfterPage,
    panelTabs: overrides.panelTabs ?? [
      { key: "script", label: "讲稿", badge: "1", warn: true },
      { key: "source", label: "原文", badge: "" },
      { key: "inserted", label: "随堂", badge: String(insertedPages.length) },
      { key: "video", label: "视频", badge: "" },
    ],
    pipeline: overrides.pipeline ?? createPipelineSummary(),
    voiceSettingsOpen: overrides.voiceSettingsOpen ?? false,
    onToggleVoiceSettings: overrides.onToggleVoiceSettings ?? vi.fn(),
    voiceSettingsControls: <div>配音高级设置控件</div>,
    pageListNode: <div>大纲节点</div>,
    scriptPanelNode: <div>单页讲稿面板</div>,
    sourcePanelNode: <div data-testid="drawer-source-node">原文精编抽屉内容</div>,
    insertedPanelNode: <div data-testid="drawer-inserted-node">随堂练习管理抽屉内容</div>,
    videoPanelNode: <div data-testid="drawer-video-node">课程视频合成抽屉内容</div>,
    onOpenKnowledgeTab: overrides.onOpenKnowledgeTab ?? vi.fn(),
    onTriggerRecommendInserted: overrides.onTriggerRecommendInserted ?? vi.fn(),
    onOpenInsertedForPage: overrides.onOpenInsertedForPage ?? vi.fn(),
    onSynthesizeAll: overrides.onSynthesizeAll ?? vi.fn(),
    onRunPipeline: overrides.onRunPipeline ?? vi.fn(),
    onAcceptAllDrafts: overrides.onAcceptAllDrafts ?? vi.fn(),
    onSavePageScript:
      overrides.onSavePageScript ?? vi.fn().mockResolvedValue(true),
    onAcceptPageScript:
      overrides.onAcceptPageScript ?? vi.fn().mockResolvedValue(true),
    onSynthesizeSinglePageAudio:
      overrides.onSynthesizeSinglePageAudio ?? vi.fn().mockResolvedValue(undefined),
    onRewritePageScript:
      overrides.onRewritePageScript ?? vi.fn().mockResolvedValue(undefined),
    pages,
    ...overrides,
  };
}

describe("FocusScriptScrollView (Opus×Neon V2 讲稿长卷)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("渲染全部多页分镜行、支持按知识点与按页码切换，并支持行内「讲稿 | 原文」对照与大图审阅", async () => {
    const onRailModeChange = vi.fn();

    function StatefulRailHarness() {
      const [mode, setMode] = useState<SlideRailMode>("knowledge");
      const props = buildTestProps({
        railMode: mode,
        onRailModeChange: (next) => {
          onRailModeChange(next);
          setMode(next);
        },
      });
      return <FocusScriptScrollView {...props} />;
    }

    render(<StatefulRailHarness />);

    expect(
      screen.getByRole("heading", { name: "第一章讲义：欢迎来到代码小镇" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/共 4 页 · 已审 3\/4 · 已配音 4\/4/),
    ).toBeInTheDocument();

    // All 4 storyboard rows are rendered in one continuous scroll
    for (let pageNo = 1; pageNo <= 4; pageNo += 1) {
      expect(
        screen.getByRole("region", { name: `第 ${pageNo} 页分镜` }),
      ).toBeInTheDocument();
    }

    // Knowledge mode renders serif group headings
    expect(
      screen.getByRole("heading", { name: /print 输出与 f-string 格式化/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /变量命名、赋值与 input 输入/ }),
    ).toBeInTheDocument();

    // Switch to flat page order
    fireEvent.click(screen.getByRole("tab", { name: "按页码" }));
    expect(onRailModeChange).toHaveBeenCalledWith("page");
    expect(
      screen.queryByRole("heading", { name: /print 输出与 f-string 格式化/ }),
    ).not.toBeInTheDocument();

    // Inline toggle "讲稿 | 原文" on Page 1 reveals digest source reference
    const row1 = screen.getByRole("region", { name: "第 1 页分镜" });
    expect(screen.queryByTestId("source-compare-1")).not.toBeInTheDocument();

    fireEvent.click(within(row1).getByRole("button", { name: "原文" }));
    const comparePane = screen.getByTestId("source-compare-1");
    expect(comparePane).toHaveTextContent(
      "整理稿：print() 把括号和引号里的字符串原样输出到屏幕。",
    );

    // Switch back to raw text inside compare pane, then close compare mode
    fireEvent.click(within(comparePane).getByRole("button", { name: "原始文本" }));
    expect(comparePane).toHaveTextContent('[Raw 01] print("你好，青松学镇！")');

    fireEvent.click(within(row1).getByRole("button", { name: "讲稿" }));
    expect(screen.queryByTestId("source-compare-1")).not.toBeInTheDocument();

    // Clicking slide thumbnail opens Lightbox Dialog with Prev/Next navigation
    fireEvent.click(
      within(row1).getByRole("button", { name: "放大审阅第 1 页幻灯片" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/第 1 \/ 4 页/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "下一页" }));
    expect(within(dialog).getByText(/第 2 \/ 4 页/)).toBeInTheDocument();
  });

  it("原地修改讲稿独立保持各页草稿，仅在有未保存改动时显现「保存」按钮，保存后触发回调并提示重配音", async () => {
    const onSavePageScript = vi.fn().mockResolvedValue(true);
    const onAcceptPageScript = vi.fn().mockResolvedValue(true);
    const onRewritePageScript = vi.fn().mockResolvedValue(undefined);
    const props = buildTestProps({
      onSavePageScript,
      onAcceptPageScript,
      onRewritePageScript,
    });

    render(<FocusScriptScrollView {...props} />);

    const row1 = screen.getByRole("region", { name: "第 1 页分镜" });
    const row2 = screen.getByRole("region", { name: "第 2 页分镜" });
    const row4 = screen.getByRole("region", { name: "第 4 页分镜" });

    // No save button before any edit
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();

    // Edit Page 2 script -> syncs active pageNo and reveals Save/Revert only on Page 2
    const ta2 = within(row2).getByLabelText("第 2 页口播讲稿");
    fireEvent.focus(ta2);
    expect(props.review.setPageNo).toHaveBeenCalledWith(2);

    const updatedPage2Text = "使用 f-string 时在引号前写 f，花括号里的变量就会直接替换成真实值。";
    fireEvent.change(ta2, { target: { value: updatedPage2Text } });

    expect(within(row2).getByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(within(row2).getByRole("button", { name: "还原" })).toBeInTheDocument();
    expect(within(row1).queryByRole("button", { name: "保存" })).not.toBeInTheDocument();

    // Edit Page 1 as well -> both drafts coexist without losing Page 2's unsaved text
    const ta1 = within(row1).getByLabelText("第 1 页口播讲稿");
    fireEvent.change(ta1, { target: { value: "临时修改第一页讲稿" } });
    expect(ta2).toHaveValue(updatedPage2Text);
    expect(within(row1).getByRole("button", { name: "保存" })).toBeInTheDocument();

    // Revert Page 1 -> Page 1 Save button disappears, Page 2 draft remains
    fireEvent.click(within(row1).getByRole("button", { name: "还原" }));
    expect(within(row1).queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(ta2).toHaveValue(updatedPage2Text);

    // Save Page 2 -> invokes onSavePageScript(2, updatedPage2Text)
    fireEvent.click(within(row2).getByRole("button", { name: "保存" }));
    await waitFor(() => {
      expect(onSavePageScript).toHaveBeenCalledWith(2, updatedPage2Text);
    });

    // Save button hides after commit, saved text stays, and re-synthesis hint stays visible
    await waitFor(() => {
      expect(within(row2).queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    });
    expect(ta2).toHaveValue(updatedPage2Text);
    expect(
      within(row2).getByText("讲稿已改，可重新合成本页配音"),
    ).toBeInTheDocument();

    // Draft Page 4 exposes "接受本页" and "AI 重写"
    fireEvent.click(within(row4).getByRole("button", { name: "接受本页" }));
    await waitFor(() => {
      expect(onAcceptPageScript).toHaveBeenCalledWith(4);
    });

    fireEvent.click(within(row4).getByRole("button", { name: "AI 重写" }));
    await waitFor(() => {
      expect(onRewritePageScript).toHaveBeenCalledWith(4);
    });
  });

  it("行间随堂缝区分未配置建议缝与已插入随堂卡，点击分别触发推荐与定向随堂抽屉", async () => {
    const onTriggerRecommendInserted = vi.fn();
    const onOpenInsertedForPage = vi.fn();

    const unconfiguredProps = buildTestProps({
      pipeline: createPipelineSummary({
        insertedConfigured: false,
        insertedCount: 0,
      }),
      onTriggerRecommendInserted,
      onOpenInsertedForPage,
    });

    const { unmount } = render(<FocusScriptScrollView {...unconfiguredProps} />);

    // Knowledge group end pages (2 and 4) render suggested terracotta gaps; pages 1 and 3 render subtle seams
    const suggest2 = screen.getByTestId("quiz-gap-suggest-2");
    expect(suggest2).toHaveTextContent("建议在此页后插入随堂小测");
    expect(screen.getByTestId("quiz-gap-suggest-4")).toBeInTheDocument();
    expect(screen.getByTestId("quiz-gap-subtle-1")).toBeInTheDocument();

    fireEvent.click(within(suggest2).getByRole("button"));
    expect(onTriggerRecommendInserted).toHaveBeenCalledWith(2);
    expect(unconfiguredProps.focusContext.onPanelChange).toHaveBeenCalledWith("inserted");
    expect(await screen.findByTestId("drawer-inserted-node")).toBeInTheDocument();

    unmount();

    // Configured deck renders neutral inserted card on Page 2 without terracotta suggestions
    const insertedEntry: InsertedPageItem = {
      id: 108,
      material_id: 10,
      after_page_no: 2,
      sort_order: 1,
      block_type: "exercise",
      title: "f-string 随堂巩固",
      knowledge_point_id: 1,
      knowledge_point_title: "print 输出与 f-string 格式化",
      review_page_no: 2,
      config: { question_ids: ["q1", "q2"] },
      questions: [
        {
          id: "q1",
          title: "f-string 前缀字母",
          kind: "single_choice",
          prompt: "f-string 字符串前需要添加哪个字母？",
          options: ["f", "s", "p", "r"],
          status: "ready",
          knowledge_point_ids: [1],
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: true,
        },
        {
          id: "q2",
          title: "花括号插值",
          kind: "boolean",
          prompt: "f-string 中使用花括号包裹变量名。",
          options: [],
          status: "ready",
          knowledge_point_ids: [1],
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: true,
        },
      ],
      missing_question_ids: [],
    };

    const configuredProps = buildTestProps({
      insertedPages: [insertedEntry],
      pipeline: createPipelineSummary({
        insertedConfigured: true,
        insertedCount: 1,
        insertedQuestionCount: 2,
      }),
      onOpenInsertedForPage,
    });

    render(<FocusScriptScrollView {...configuredProps} />);

    expect(screen.queryByTestId("quiz-gap-suggest-2")).not.toBeInTheDocument();
    const insertedCard = screen.getByTestId("quiz-gap-inserted-2");
    expect(insertedCard).toHaveTextContent("f-string 随堂巩固");
    expect(insertedCard).toHaveTextContent("2 题");
    expect(insertedCard).toHaveTextContent("print 输出与 f-string 格式化");

    fireEvent.click(within(insertedCard).getByRole("button"));
    expect(onOpenInsertedForPage).toHaveBeenCalledWith(2, 108);
    expect(await screen.findByTestId("drawer-inserted-node")).toBeInTheDocument();
  });

  it("底部走带展示单一图标「播放」按钮、松绿/浅灰进度分段、随堂菱形标与实时时长，原地连播自动切页且不触发外部试听弹窗", async () => {
    const onToggleVoiceSettings = vi.fn();
    const onListen = vi.fn();
    const onPanelChange = vi.fn();

    const audioFileSpy = vi.spyOn(narrationApi, "audioFile");
    const fileBlobSpy = vi
      .spyOn(apiLib, "fileBlob")
      .mockImplementation(async (path: string) => new Blob([path], { type: "audio/mpeg" }));

    let blobSeq = 0;
    const createdUrls: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      blobSeq += 1;
      const url = `blob:scroll-audio-${blobSeq}`;
      createdUrls.push(url);
      return url;
    });
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockImplementation(async () => undefined);
    const pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    const scrollIntoViewSpy = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    const insertedEntry: InsertedPageItem = {
      id: 205,
      material_id: 10,
      after_page_no: 2,
      sort_order: 1,
      block_type: "exercise",
      title: "第一组随堂小测",
      knowledge_point_id: 1,
      knowledge_point_title: "print 输出与 f-string 格式化",
      review_page_no: 2,
      config: { question_ids: ["q1"] },
      questions: [],
      missing_question_ids: [],
    };

    function StatefulTransportHarness() {
      const [currentPageNo, setCurrentPageNo] = useState(1);
      const [activePanel, setActivePanel] = useState<FocusInspectorPanel>("script");
      const baseProps = buildTestProps({
        activePageNo: currentPageNo,
        insertedPages: [insertedEntry],
        pipeline: createPipelineSummary({
          acceptedCount: 4,
          pendingCount: 0,
          pendingOrStaleCount: 0,
          pipelineCompleted: true,
          audioCompleted: true,
          readyAudioCount: 4,
          playableAudioCount: 4,
          insertedConfigured: true,
          insertedCount: 1,
          insertedQuestionCount: 1,
          primaryCoreStep: null,
        }),
        onToggleVoiceSettings,
        focusContext: {
          activePanel,
          onPanelChange: (panel) => {
            onPanelChange(panel);
            setActivePanel(panel);
          },
          hasChapters: true,
          selectedInsertedId: null,
          onSelectInsertedId: vi.fn(),
          onInsertedItemsChanged: vi.fn(),
          onReloadInserted: vi.fn().mockResolvedValue(undefined),
          onListen,
        },
      });
      baseProps.review.pageNo = currentPageNo;
      baseProps.review.setPageNo = vi.fn((next) => {
        const resolved = typeof next === "function" ? next(currentPageNo) : next;
        if (resolved !== null) setCurrentPageNo(resolved);
      });
      return <FocusScriptScrollView {...baseProps} />;
    }

    const { unmount } = render(<StatefulTransportHarness />);

    const transport = screen.getByRole("contentinfo", {
      name: "全卷播放与合成走带",
    });

    // 1. Bottom play button has strictly 1 SVG icon and concise text "播放" (no duplicate "▶")
    const playBtn = within(transport).getByTestId("transport-play-button");
    expect(playBtn).toHaveTextContent("播放");
    expect(playBtn.textContent).not.toContain("▶");
    expect(playBtn.textContent).not.toContain("试听连播");
    expect(playBtn.querySelectorAll("svg")).toHaveLength(1);

    // Total voiced duration: 17 + 20 + 18 + 22 = 77s = 1:17
    expect(screen.getByTestId("transport-page-duration")).toHaveTextContent(
      "第 1 / 4 页 · 0:00 / 1:17",
    );

    // 4 proportional page segments + diamond marker on seam after page 2
    for (let pageNo = 1; pageNo <= 4; pageNo += 1) {
      const seg = within(transport).getByTestId(`transport-segment-${pageNo}`);
      expect(seg).toBeInTheDocument();
      expect(seg).toHaveAttribute("data-voiced", "true");
    }
    expect(
      within(transport).getByTestId("transport-quiz-diamond-2"),
    ).toBeInTheDocument();

    // Idle click on segment 3 -> switches active page to Page 3 without starting audio
    fireEvent.click(within(transport).getByTestId("transport-segment-3"));
    expect(screen.getByTestId("transport-page-duration")).toHaveTextContent(
      "第 3 / 4 页 · 0:00 / 1:17",
    );
    expect(
      within(transport).getByTestId("transport-segment-3"),
    ).toHaveAttribute("aria-current", "step");

    // Jump back to Page 1, then click bottom "播放" -> inline continuous play without focusContext.onListen
    fireEvent.click(within(transport).getByTestId("transport-segment-1"));
    scrollIntoViewSpy.mockClear();
    fireEvent.click(playBtn);

    expect(onListen).not.toHaveBeenCalled();

    const row1 = screen.getByRole("region", { name: "第 1 页分镜" });
    const row2 = screen.getByRole("region", { name: "第 2 页分镜" });

    await waitFor(() => {
      expect(audioFileSpy).toHaveBeenCalledWith(1, 10, 1);
      expect(playSpy).toHaveBeenCalled();
      expect(playBtn).toHaveTextContent("暂停");
    });
    expect(playBtn.querySelectorAll("svg")).toHaveLength(1);
    expect(row1).toHaveAttribute("data-playing", "true");
    expect(within(row1).getByText("播报中")).toBeInTheDocument();
    expect(within(row1).getByTestId("row-playing-bar-1")).toBeInTheDocument();
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });

    // Next voiced page (Page 2) is prefetched in the background
    await waitFor(() => {
      expect(audioFileSpy).toHaveBeenCalledWith(1, 10, 2);
    });

    // Real-time timeupdate advances segment 1 fill and clock (0:14 / 1:17)
    const audioEl = screen.getByTestId("script-scroll-audio") as HTMLAudioElement;
    Object.defineProperty(audioEl, "duration", { configurable: true, value: 17 });
    audioEl.currentTime = 14;
    fireEvent.timeUpdate(audioEl);

    expect(screen.getByTestId("transport-page-duration")).toHaveTextContent(
      "第 1 / 4 页 · 0:14 / 1:17",
    );
    const seg1Fill = within(transport).getByTestId("transport-segment-fill-1");
    expect(Number.parseFloat(seg1Fill.style.width)).toBeCloseTo(82.35, 1);

    // Manual scroll pauses auto-follow for 5s and reveals floating return button
    fireEvent.scroll(screen.getByTestId("script-scroll-container"));
    expect(
      screen.getByRole("button", { name: "回到正在播报的第 1 页" }),
    ).toBeInTheDocument();

    // Firing ended on Page 1 seamlessly transitions to Page 2
    audioEl.currentTime = 0;
    Object.defineProperty(audioEl, "duration", { configurable: true, value: 20 });
    fireEvent.ended(audioEl);

    await waitFor(() => {
      expect(row2).toHaveAttribute("data-playing", "true");
      expect(within(row2).getByText("播报中")).toBeInTheDocument();
    });
    expect(row1).not.toHaveAttribute("data-playing");

    // Floating return button updates to Page 2; clicking it scrolls back and restores auto-follow
    const returnBtn = screen.getByRole("button", { name: "回到正在播报的第 2 页" });
    scrollIntoViewSpy.mockClear();
    fireEvent.click(returnBtn);
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    expect(
      screen.queryByTestId("return-to-playing-page"),
    ).not.toBeInTheDocument();

    // Click "暂停" -> pauses audio; clicking "播放" resumes without re-downloading Page 2
    const callsBeforePause = fileBlobSpy.mock.calls.filter(([p]) =>
      p.includes("/narrations/2/audio/file"),
    ).length;
    fireEvent.click(playBtn);
    expect(pauseSpy).toHaveBeenCalled();
    expect(playBtn).toHaveTextContent("播放");

    playSpy.mockClear();
    fireEvent.click(playBtn);
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(playBtn).toHaveTextContent("暂停");
    });
    const callsAfterResume = fileBlobSpy.mock.calls.filter(([p]) =>
      p.includes("/narrations/2/audio/file"),
    ).length;
    expect(callsAfterResume).toBe(callsBeforePause);

    // Click voice settings & video synthesis drawer
    fireEvent.click(within(transport).getByRole("button", { name: "配音设置" }));
    expect(onToggleVoiceSettings).toHaveBeenCalledTimes(1);

    const videoBtn = within(transport).getByRole("button", { name: /合成视频/ });
    fireEvent.click(videoBtn);
    expect(onPanelChange).toHaveBeenCalledWith("video");
    expect(await screen.findByTestId("drawer-video-node")).toBeInTheDocument();

    // Unmount revokes all cached blob URLs
    unmount();
    expect(createdUrls.length).toBeGreaterThan(0);
    for (const url of createdUrls) {
      expect(revokeSpy).toHaveBeenCalledWith(url);
    }
  });

  it("支持倍速调节与记忆、单页「试听本页」与时间轴跳播复用同一长卷播放器、Space 快捷键及无配音禁用保护", async () => {
    const onSynthesizeSinglePageAudio = vi.fn().mockResolvedValue(undefined);
    const onListen = vi.fn();

    vi.spyOn(apiLib, "fileBlob").mockImplementation(
      async (path: string) => new Blob([path], { type: "audio/mpeg" }),
    );
    let seq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:unit-${++seq}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockImplementation(async () => undefined);
    const pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    window.HTMLElement.prototype.scrollIntoView = vi.fn();

    // Page 2 unvoiced, Pages 1 & 3 voiced; start focused on unvoiced Page 2
    const props = buildTestProps({
      activePageNo: 2,
      audioStatus: {
        available: true,
        voice: "longanhuan",
        voice_name: "龙安欢（女）",
        model: "cosyvoice",
        pages: [
          { page_no: 1, status: "ready", ready: true, seconds: 17 },
          { page_no: 2, status: "none", ready: false, seconds: null },
          { page_no: 3, status: "ready", ready: true, seconds: 18 },
          { page_no: 4, status: "none", ready: false, seconds: null },
        ],
      },
      onSynthesizeSinglePageAudio,
    });
    props.focusContext.onListen = onListen;

    const { unmount } = render(<FocusScriptScrollView {...props} />);

    const row1 = screen.getByRole("region", { name: "第 1 页分镜" });
    const row2 = screen.getByRole("region", { name: "第 2 页分镜" });
    const row3 = screen.getByRole("region", { name: "第 3 页分镜" });
    const transport = screen.getByRole("contentinfo", {
      name: "全卷播放与合成走带",
    });

    // Unvoiced segment 2 has data-voiced="false"
    expect(
      within(transport).getByTestId("transport-segment-2"),
    ).toHaveAttribute("data-voiced", "false");

    // Focused on unvoiced Page 2 -> clicking bottom "播放" automatically picks nearest voiced Page 3
    const transportPlayBtn = within(transport).getByTestId("transport-play-button");
    fireEvent.click(transportPlayBtn);

    await waitFor(() => {
      expect(row3).toHaveAttribute("data-playing", "true");
      expect(within(row3).getByText("播报中")).toBeInTheDocument();
    });
    expect(onListen).not.toHaveBeenCalled();

    // Single-page "试听本页 · 17s" on Row 1 has no duplicate "▶" and reuses the exact same <audio>
    const row1PlayBtn = within(row1).getByRole("button", {
      name: "试听本页 · 17s",
    });
    expect(row1PlayBtn.textContent).not.toContain("▶");
    fireEvent.click(row1PlayBtn);

    await waitFor(() => {
      expect(row1).toHaveAttribute("data-playing", "true");
      expect(within(row1).getByRole("button", { name: "暂停 · 17s" })).toBeInTheDocument();
    });
    expect(row3).not.toHaveAttribute("data-playing");
    expect(document.querySelectorAll("audio")).toHaveLength(1);
    expect(props.media.loadPageAudio).not.toHaveBeenCalled();

    // Clicking timeline segment 3 while playing switches the unified player back to Page 3
    fireEvent.click(within(transport).getByTestId("transport-segment-3"));
    await waitFor(() => {
      expect(row3).toHaveAttribute("data-playing", "true");
    });
    expect(row1).not.toHaveAttribute("data-playing");
    expect(document.querySelectorAll("audio")).toHaveLength(1);

    // Adjust playback speed via Select -> updates audio.playbackRate & localStorage("narration-speed")
    const user = userEvent.setup();
    const speedTrigger = within(transport).getByRole("combobox", {
      name: "播放倍速",
    });
    expect(speedTrigger).toHaveTextContent("1×");
    await user.click(speedTrigger);
    const speedOption15 = await screen.findByRole("option", { name: "1.5×" });
    await user.click(speedOption15);

    const audioEl = screen.getByTestId("script-scroll-audio") as HTMLAudioElement;
    await waitFor(() => {
      expect(speedTrigger).toHaveTextContent("1.5×");
    });
    expect(audioEl.playbackRate).toBe(1.5);
    expect(window.localStorage.getItem("narration-speed")).toBe("1.5");

    // Keyboard shortcut: Space outside inputs pauses/resumes; Space inside Textarea does NOT toggle
    pauseSpy.mockClear();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(transportPlayBtn).toHaveTextContent("播放");

    playSpy.mockClear();
    const ta2 = within(row2).getByLabelText("第 2 页口播讲稿");
    fireEvent.keyDown(ta2, { key: " ", code: "Space" });
    expect(playSpy).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: " ", code: "Space" });
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(transportPlayBtn).toHaveTextContent("暂停");
    });

    // Last voiced page (Page 3, since Page 4 is unvoiced) ending stops playback cleanly
    fireEvent.ended(audioEl);
    await waitFor(() => {
      expect(transportPlayBtn).toHaveTextContent("播放");
    });
    expect(row3).not.toHaveAttribute("data-playing");

    // Unvoiced accepted Page 2 still supports single-page audio synthesis
    fireEvent.click(within(row2).getByRole("button", { name: "合成配音" }));
    await waitFor(() => {
      expect(onSynthesizeSinglePageAudio).toHaveBeenCalledWith(2);
    });

    unmount();

    // When 0 pages have ready audio, bottom "播放" button is disabled (and restores stored 1.5× speed)
    const unvoicedProps = buildTestProps({
      audioStatus: {
        available: true,
        voice: "longanhuan",
        voice_name: "龙安欢（女）",
        model: "cosyvoice",
        pages: [],
      },
      pipeline: createPipelineSummary({
        readyAudioCount: 0,
        playableAudioCount: 0,
        audioCompleted: false,
      }),
    });
    render(<FocusScriptScrollView {...unvoicedProps} />);
    const disabledTransport = screen.getByRole("contentinfo", {
      name: "全卷播放与合成走带",
    });
    expect(
      within(disabledTransport).getByTestId("transport-play-button"),
    ).toBeDisabled();
    expect(
      within(disabledTransport).getByRole("combobox", { name: "播放倍速" }),
    ).toHaveTextContent("1.5×");
  });

  it("多页课件（35 页含随堂菱形）底部走带启用紧凑密度与横向裁切保护，不溢出覆盖右侧配音按钮", () => {
    const pages35: NarrationPage[] = Array.from({ length: 35 }, (_, idx) => {
      const pageNo = idx + 1;
      return {
        page_no: pageNo,
        title: `第 ${pageNo} 页`,
        has_text: true,
        source_chars: 40,
        source_text: `第 ${pageNo} 页原文`,
        raw_text: `第 ${pageNo} 页原文`,
        digest: {
          title: `第 ${pageNo} 页主题`,
          topic: `第 ${pageNo} 页主题`,
          tags: [],
          text: `第 ${pageNo} 页摘要`,
          status: "accepted",
          source: "ai",
          image_state: "ready",
          model: "test-model",
        },
        narration: {
          text: `这是第 ${pageNo} 页的讲解稿，用来验证长课件底部走带分段条的紧凑密度与防溢出。`,
          target_seconds: 32,
          status: "accepted",
          source: "ai_generated",
          model: "test-model",
          image_used: true,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: "2026-12-11T00:00:00Z",
          stale_reason: null,
        },
      };
    });
    const insertedMap = new Map<number, InsertedPageItem[]>();
    for (const afterPage of [5, 10, 15, 20, 25, 30]) {
      insertedMap.set(afterPage, [
        {
          id: afterPage,
          material_id: 57,
          after_page_no: afterPage,
          sort_order: 0,
          block_type: "exercise",
          title: `第 ${afterPage} 页随堂小测`,
          knowledge_point_id: null,
          knowledge_point_title: null,
          review_page_no: afterPage,
          config: { question_ids: [`q-${afterPage}`] },
          questions: [],
          missing_question_ids: [],
        },
      ]);
    }
    const props = buildTestProps({
      pages: pages35,
      railMode: "page",
      insertedPagesByAfterPage: insertedMap,
      audioStatus: {
        available: true,
        voice: "longanhuan",
        voice_name: "龙安欢（女）",
        model: "cosyvoice",
        pages: pages35.map((p) => ({
          page_no: p.page_no,
          status: "ready",
          ready: true,
          seconds: 32,
        })),
      },
    });

    render(<FocusScriptScrollView {...props} />);
    const transport = screen.getByRole("contentinfo", {
      name: "全卷播放与合成走带",
    });
    const track = within(transport).getByRole("group", {
      name: "页面进度分段条",
    });
    expect(track).toHaveAttribute("data-density", "compact");
    expect(track.className).toContain("min-w-0");
    expect(track.className).toContain("overflow-x-auto");
    expect(within(track).getByTestId("transport-segment-1").className).toContain(
      "min-w-[5px]",
    );
    expect(within(track).getByTestId("transport-segment-35")).toBeInTheDocument();
    expect(
      within(track).getByTestId("transport-quiz-diamond-30"),
    ).toBeInTheDocument();
  });
});
