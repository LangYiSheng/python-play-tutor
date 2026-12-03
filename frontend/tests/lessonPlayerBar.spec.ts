import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
import LessonPlayerBar from "../src/features/learning/LessonPlayerBar.vue";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import LessonMaterial from "../src/features/learning/LessonMaterial.vue";
import PdfReader from "../src/features/learning/PdfReader.vue";
import { createEmptyLectureState, type LectureAudioState } from "../src/features/learning/LectureStage.vue";
import { useLessonVideo } from "../src/features/learning/useLessonVideo";
import { usePdfThumbnails } from "../src/features/learning/usePdfThumbnails";
import type {
  LessonFlowExerciseItem,
  LessonFlowGroup,
  LessonFlowItem,
  LessonFlowSlideItem,
} from "../src/features/learning/useLessonFlow";
import type {
  StudentInsertedPage,
  StudentInsertedPagesPayload,
} from "../src/features/learning/insertedPagesApi";
import { api } from "../src/shared/api";
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { useSession } from "../src/shared/session";
import { useModalFocus } from "../src/shared/modalFocus";
import {
  createWorkspaceSidebar,
  provideWorkspaceSidebar,
} from "../src/shared/workspaceSidebar";
import { defineComponent, h, ref } from "vue";

vi.mock("pdfjs-dist", () => ({
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: "" },
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "worker-url",
}));

const mounted: VueWrapper[] = [];
let pinia: Pinia;

const renderPage = vi.fn(() => ({
  promise: Promise.resolve(),
  cancel: vi.fn(),
}));
const pdfPageMock = {
  getViewport: ({ scale }: { scale: number }) => ({
    width: 1200 * scale,
    height: 675 * scale,
  }),
  render: renderPage,
};
const pdfDocMock = {
  numPages: 4,
  getPage: vi.fn(async () => pdfPageMock),
  destroy: vi.fn(async () => undefined),
};

function makeExerciseItem(
  id: number,
  afterPageNo: number,
  kpId: number | null,
  kpTitle: string | null,
  opts: {
    title?: string;
    required?: boolean;
    completed?: boolean;
    allCorrect?: boolean;
  } = {},
): LessonFlowExerciseItem {
  const completed = opts.completed ?? false;
  const allCorrect = opts.allCorrect ?? completed;
  const progress = {
    total_questions: 2,
    answered_questions: completed ? 2 : 0,
    correct_questions: allCorrect ? 2 : 0,
    completed,
    all_correct: allCorrect,
    has_wrong: completed && !allCorrect,
  };
  const insertedPage: StudentInsertedPage = {
    id,
    after_page_no: afterPageNo,
    sort_order: 0,
    block_type: "exercise",
    title: opts.title ?? `随堂练 ${id}`,
    knowledge_point_id: kpId,
    knowledge_point_title: kpTitle,
    review_page_no: afterPageNo,
    required: Boolean(opts.required),
    questions: [],
    progress,
  };
  return {
    key: `exercise:${id}`,
    kind: "exercise",
    insertedPage,
    pageId: id,
    afterPageNo,
    title: insertedPage.title,
    knowledgePointId: kpId,
    knowledgePointTitle: kpTitle,
    required: insertedPage.required,
    progress,
    skippedIncomplete: false,
  };
}

function buildLongDeck(withKnowledgePoints: boolean, withExercises: boolean) {
  const kpSizes = [6, 7, 7, 8, 8, 8, 7, 7, 8, 8, 8, 7, 6, 5]; // sums to 100
  const flowGroups: LessonFlowGroup[] = [];
  const flowItems: LessonFlowItem[] = [];
  const timeline: LectureAudioState["timeline"] = [];
  const durations: Record<number, number> = {};
  let pageNo = 1;
  let audioCursor = 0;

  if (!withKnowledgePoints) {
    const slides: LessonFlowSlideItem[] = [];
    for (let p = 1; p <= 100; p += 1) {
      const slide: LessonFlowSlideItem = {
        key: `slide:${p}`,
        kind: "slide",
        pageNo: p,
        pageIndex: p - 1,
        title: `普通课件第 ${p} 页标题`,
        knowledgePointId: null,
        knowledgePointTitle: null,
        sectionTitle: null,
      };
      slides.push(slide);
      flowItems.push(slide);
    }
    flowGroups.push({
      key: "unassigned:courseware#0",
      knowledgePointId: null,
      title: "导言 / 课件页",
      section: null,
      startPage: 1,
      endPage: 100,
      slidePages: slides.map((s) => s.pageNo),
      slideCount: 100,
      exerciseCount: 0,
      completedExerciseCount: 0,
      totalQuestions: 0,
      answeredQuestions: 0,
      correctQuestions: 0,
      items: slides,
    });
    return { flowGroups, flowItems, timeline, durations };
  }

  kpSizes.forEach((count, kpIdx) => {
    const kpId = kpIdx + 1;
    const kpTitle = `知识点 ${kpId}`;
    const startPage = pageNo;
    const groupItems: (LessonFlowSlideItem | LessonFlowExerciseItem)[] = [];
    const slidePages: number[] = [];

    for (let i = 0; i < count; i += 1) {
      const seconds = 10;
      durations[pageNo] = seconds;
      timeline.push({ pageNo, start: audioCursor, seconds });
      audioCursor += seconds;

      const slide: LessonFlowSlideItem = {
        key: `slide:${pageNo}`,
        kind: "slide",
        pageNo,
        pageIndex: pageNo - 1,
        title: `KP${kpId} 第 ${pageNo} 页要点`,
        knowledgePointId: kpId,
        knowledgePointTitle: kpTitle,
        sectionTitle: `1.${kpId}`,
        timeSeconds: timeline.at(-1)!.start,
      };
      slidePages.push(pageNo);
      groupItems.push(slide);
      flowItems.push(slide);
      pageNo += 1;
    }

    const endPage = pageNo - 1;
    let exCount = 0;
    let completedExCount = 0;
    if (withExercises) {
      const ex = makeExerciseItem(100 + kpIdx, endPage, kpId, kpTitle, {
        title: `随堂练 ${kpId}`,
        completed: kpIdx < 4,
        allCorrect: kpIdx < 4,
        required: kpIdx === 4 || kpIdx === 6,
      });
      groupItems.push(ex);
      flowItems.push(ex);
      exCount = 1;
      if (ex.progress.completed) completedExCount = 1;
    }

    flowGroups.push({
      key: `kp:${kpId}#${kpIdx}`,
      knowledgePointId: kpId,
      title: kpTitle,
      section: `1.${kpId}`,
      startPage,
      endPage,
      slidePages,
      slideCount: count,
      exerciseCount: exCount,
      completedExerciseCount: completedExCount,
      totalQuestions: exCount * 2,
      answeredQuestions: completedExCount * 2,
      correctQuestions: completedExCount * 2,
      items: groupItems,
    });
  });

  flowItems.push({ key: "summary", kind: "summary", title: "本节观看总结" });
  return { flowGroups, flowItems, timeline, durations };
}

function mockTrackWidth(wrapper: VueWrapper, width = 1000) {
  const trackWrap = wrapper.get(".lpb-seg-track-wrap").element as HTMLElement;
  const segTrack = wrapper.get(".lpb-seg-track").element as HTMLElement;
  vi.spyOn(trackWrap, "getBoundingClientRect").mockReturnValue({
    left: 0,
    right: width + 24,
    top: 0,
    bottom: 28,
    width: width + 24,
    height: 28,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.spyOn(segTrack, "getBoundingClientRect").mockReturnValue({
    left: 12,
    right: 12 + width,
    top: 8,
    bottom: 22,
    width,
    height: 14,
    x: 12,
    y: 8,
    toJSON: () => ({}),
  });
}

function dispatchPointer(
  el: Element,
  type: string,
  coords: { clientX?: number; clientY?: number; button?: number } = {},
) {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX ?? 0,
    clientY: coords.clientY ?? 0,
    button: coords.button ?? 0,
  });
  Object.defineProperty(ev, "pointerId", { value: 1 });
  el.dispatchEvent(ev);
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  pdfCache.clear();
  mediaCache.clear();
  vi.clearAllMocks();

  pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = {
    id: 9,
    student_id: "20260001",
    name: "小松",
    role: "student",
  };
  session.classroomId = 4;
  session.world = {
    default_role: {
      key: "librarian",
      name: "图书管理员",
      portrait: "/librarian.png",
      sprite: {
        id: "librarian",
        url: "/sprite.png",
        frame_width: 32,
        frame_height: 32,
      },
    },
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    chapters: [],
    flags: [],
  };

  pdfDocMock.numPages = 4;
  pdfDocMock.getPage.mockResolvedValue(pdfPageMock);
  vi.mocked(getDocument).mockReturnValue({
    promise: Promise.resolve(pdfDocMock),
    destroy: vi.fn(async () => undefined),
  } as unknown as PDFDocumentLoadingTask);

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  URL.createObjectURL = vi.fn(() => "blob:narration-audio");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {
        /* No-op */
      }
      disconnect() {
        /* No-op */
      }
    },
  );
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("pdf-page-stage") ? 800 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("pdf-page-stage") ? 500 : 0;
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    {} as CanvasRenderingContext2D,
  );
  HTMLElement.prototype.scrollTo = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  pdfCache.clear();
  mediaCache.clear();
  sessionStorage.clear();
  localStorage.clear();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("LessonPlayerBar segmentation, hover preview, D+C+E micro-capsules and controls", () => {
  it("renders seamless pages within each KP segment, splits strictly between KPs, merges 0-KP decks into one continuous track, and only shades server-verified visited pages", async () => {
    const deck = buildLongDeck(true, false);
    const serverVisited = new Set([1, 2, 3, 7, 8]);
    const wrapper = mount(LessonPlayerBar, {
      props: {
        materialId: 101,
        currentSlidePage: 2,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:2",
        hasPrev: true,
        hasNext: true,
        visitedPages: serverVisited,
        hasServerReadEvidence: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    // 100 pages across 14 KPs => exactly 14 segments (adjacent pages inside a KP are seamless, NOT 100 blocks)
    const segs = wrapper.findAll(".lpb-kp-seg");
    expect(segs).toHaveLength(14);
    expect(segs[0]!.attributes("data-start-page")).toBe("1");
    expect(segs[0]!.attributes("data-end-page")).toBe("6");

    // First segment (pages 1..6) has pages 1..3 visited, 4..6 unvisited => 2 merged cells (1 visited, 1 unvisited)
    const seg0Cells = segs[0]!.findAll(".lpb-kp-visited-cell");
    expect(seg0Cells).toHaveLength(2);
    expect(seg0Cells[0]!.classes()).toContain("is-visited");
    expect(seg0Cells[1]!.classes()).not.toContain("is-visited");

    // When hasServerReadEvidence is false, NEVER fake visited cells even if currentSlidePage is 10
    await wrapper.setProps({
      currentSlidePage: 10,
      hasServerReadEvidence: false,
    });
    expect(wrapper.findAll(".lpb-kp-visited-cell.is-visited")).toHaveLength(0);

    // 0-KP plain PDF/PPT merges into ONE continuous track and hides KP directory trigger
    const plainDeck = buildLongDeck(false, false);
    const plainWrapper = mount(LessonPlayerBar, {
      props: {
        materialId: 102,
        currentSlidePage: 18,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: plainDeck.flowGroups,
        flowItems: plainDeck.flowItems,
        activeFlowKey: "slide:18",
        hasPrev: true,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(plainWrapper);

    expect(plainWrapper.findAll(".lpb-kp-seg")).toHaveLength(1);
    expect(plainWrapper.find(".lpb-kp-anchor").exists()).toBe(false);
  });

  it("maps pointer hover accurately across 100-page/14-KP and 0-KP decks, renders hover preview card with/without KP line, and triggers zero AI calls", async () => {
    const deck = buildLongDeck(true, false);
    const audioState: LectureAudioState = {
      ...createEmptyLectureState(),
      hasNarration: true,
      hasPlayableAudio: true,
      canPlay: true,
      hasClip: true,
      playablePages: Array.from({ length: 100 }, (_, i) => i + 1),
      durations: deck.durations,
      timeline: deck.timeline,
      totalDuration: 1000,
      globalPosition: 10,
      currentLine: "第 2 页讲解字幕",
    };
    const postSpy = vi.spyOn(api, "post");

    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 103,
        currentSlidePage: 2,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:2",
        hasPrev: true,
        hasNext: true,
        visitedPages: new Set([1, 2, 50]),
        hasServerReadEvidence: true,
        audioState,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    mockTrackWidth(wrapper, 1000);

    const wrapEl = wrapper.get(".lpb-seg-track-wrap").element;
    // Hover near page 50 (weight 495/1000 => x = 12 + 495 = 507)
    dispatchPointer(wrapEl, "pointermove", { clientX: 507 });
    await flushPromises();

    const preview = wrapper.get(".lpb-hover-preview");
    expect(preview.text()).toContain("第 50 页要点");
    expect(preview.get(".lpb-preview-stamp").text()).toContain("第 50 页");
    expect(preview.get(".lpb-preview-stamp").text()).toContain("08:15");
    expect(preview.get(".lpb-preview-status-tag").text()).toBe("已看");
    expect(preview.get(".lpb-preview-kp-line").text()).toContain("知识点 · 知识点 7");

    // Hover near unvisited page 75 (weight 745/1000 => x = 12 + 745 = 757)
    dispatchPointer(wrapEl, "pointermove", { clientX: 757 });
    await flushPromises();
    expect(preview.text()).toContain("第 75 页要点");
    expect(preview.get(".lpb-preview-status-tag").text()).toBe("未看");
    expect(postSpy).not.toHaveBeenCalled();

    // Plain 0-KP deck hides KP line in hover preview card
    const plainDeck = buildLongDeck(false, false);
    const plainWrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 104,
        currentSlidePage: 1,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: plainDeck.flowGroups,
        flowItems: plainDeck.flowItems,
        activeFlowKey: "slide:1",
        hasPrev: false,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(plainWrapper);
    mockTrackWidth(plainWrapper, 1000);

    dispatchPointer(plainWrapper.get(".lpb-seg-track-wrap").element, "pointermove", {
      clientX: 12 + 255,
    });
    await flushPromises();

    const plainPreview = plainWrapper.get(".lpb-hover-preview");
    expect(plainPreview.text()).toContain("普通课件第 26 页标题");
    expect(plainPreview.get(".lpb-preview-stamp").text()).toBe("第 26 / 100 页");
    expect(plainPreview.get(".lpb-preview-status-tag").text()).toBe("待同步");
    expect(plainPreview.find(".lpb-preview-kp-line").exists()).toBe(false);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it("enforces D+C+E flush micro-capsule states: hidden at rest, reveals only incomplete/required/summary on track hover, keeps completed denoised until direct ±2.5px sweep, and highlights current exercise", async () => {
    const deck = buildLongDeck(true, true);
    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 105,
        currentSlidePage: 10,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:10",
        hasSummary: true,
        hasPrev: true,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    mockTrackWidth(wrapper, 1000);

    // 1) At rest (C): ALL capsules hidden (data-cap-visible="false")
    const capsAtRest = wrapper.findAll(".lpb-flush-cap");
    expect(capsAtRest.length).toBe(15); // 14 exercises + 1 summary
    expect(
      capsAtRest.every((c) => c.attributes("data-cap-visible") === "false"),
    ).toBe(true);

    // 2) Track hover over a slide area (D + E): pending/required/summary appear, completed (done) stay denoised (hidden)
    const wrapEl = wrapper.get(".lpb-seg-track-wrap").element;
    dispatchPointer(wrapEl, "pointermove", { clientX: 12 + 100 }); // slide 10, away from boundaries
    await flushPromises();

    const doneCaps = wrapper.findAll('.lpb-flush-cap[data-cap-state="done"]');
    const requiredCaps = wrapper.findAll('.lpb-flush-cap[data-cap-state="required"]');
    const pendingCaps = wrapper.findAll('.lpb-flush-cap[data-cap-state="pending"]');
    const summaryCap = wrapper.get('.lpb-flush-cap[data-cap-state="summary"]');

    expect(doneCaps).toHaveLength(4);
    expect(requiredCaps).toHaveLength(2);
    expect(pendingCaps).toHaveLength(8);
    expect(doneCaps.every((c) => c.attributes("data-cap-visible") === "false")).toBe(true);
    expect(requiredCaps.every((c) => c.attributes("data-cap-visible") === "true")).toBe(true);
    expect(pendingCaps.every((c) => c.attributes("data-cap-visible") === "true")).toBe(true);
    expect(summaryCap.attributes("data-cap-visible")).toBe("true");

    // 3) Sweeping precisely over denoised ex_1 (after page 6 -> 6% of 1000 = 60, adjusted -2 => 58, clientX = 12 + 58 = 70)
    // At 4px away (clientX = 74), denoised capsule MUST NOT snap (stays slide preview)
    dispatchPointer(wrapEl, "pointermove", { clientX: 74 });
    await flushPromises();
    expect(wrapper.find(".lpb-flush-cap.is-hovered").exists()).toBe(false);

    // Within ±2.5px (clientX = 70), denoised capsule gently appears & previews!
    dispatchPointer(wrapEl, "pointermove", { clientX: 70 });
    await flushPromises();
    const hoveredDone = wrapper.get('.lpb-flush-cap[data-cap-id="exercise:100"]');
    expect(hoveredDone.classes()).toContain("is-hovered");
    expect(hoveredDone.attributes("data-cap-visible")).toBe("true");
    expect(wrapper.get(".lpb-hover-preview").text()).toContain("随堂练 1");
    expect(wrapper.get(".lpb-preview-status-tag").text()).toBe("已掌握");

    // 4) Leaving track hides all again, EXCEPT when currently on an exercise page -> is-current stays visible!
    dispatchPointer(wrapEl, "pointerleave");
    await flushPromises();
    await wrapper.setProps({
      exerciseActive: true,
      activeFlowKey: "exercise:104",
    });
    const currentReqCap = wrapper.get('.lpb-flush-cap[data-cap-id="exercise:104"]');
    expect(currentReqCap.classes()).toContain("is-current");
    expect(currentReqCap.attributes("data-cap-visible")).toBe("true");
  });

  it("degrades cleanly in silent mode (hides audio controls, keeps page jump input, collapsible KP directory with denoised exercises, and fullscreen fallback with Escape exit)", async () => {
    const deck = buildLongDeck(true, true);
    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 106,
        currentSlidePage: 8,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:8",
        hasSummary: true,
        hasPrev: true,
        hasNext: true,
        visitedPages: new Set([1, 2, 3, 4, 5, 6]),
        hasServerReadEvidence: true,
        audioState: createEmptyLectureState(),
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    // Audio-only controls hidden in silent mode
    expect(wrapper.find('[aria-label="播放讲解"]').exists()).toBe(false);
    expect(wrapper.find(".lpb-clock").exists()).toBe(false);
    expect(wrapper.find(".lpb-speed-btn").exists()).toBe(false);
    expect(wrapper.find(".lpb-sub-btn").exists()).toBe(false);
    expect(wrapper.find(".lpb-vol-btn").exists()).toBe(false);
    expect(wrapper.find(".lpb-subtitle").exists()).toBe(false);

    // Click page-jump pill -> enter 42 + Enter -> emits selectSlide(42)
    expect(wrapper.get(".lpb-page-jump-pill").text()).toContain("第 8 / 100 页");
    expect(wrapper.find(".lpb-meta-sep").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill").attributes("title")).toBe("可点击输入跳页");
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    const input = wrapper.get(".lpb-page-jump-input");
    await input.setValue("42");
    await input.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("selectSlide")?.at(-1)).toEqual([42]);

    // Open collapsible KP directory -> expand chapter 1 -> denoised completed exercise is clickable!
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    expect(wrapper.find(".lpb-kp-popover").exists()).toBe(true);
    expect(wrapper.get(".lpb-kp-popover").text()).toContain("P1-P6 · 已看 6/6");
    await wrapper.findAll(".lpb-kp-expand-btn")[0]!.trigger("click");
    const exBtn = wrapper
      .findAll(".lpb-kp-sub-row.is-exercise")
      .find((b) => b.text().includes("随堂练 1"))!;
    expect(exBtn.text()).toContain("已掌握");
    await exBtn.trigger("click");
    expect(wrapper.emitted("selectExercise")?.at(-1)).toEqual([100]);
    expect(wrapper.find(".lpb-kp-popover").exists()).toBe(false);

    // Re-open directory and click summary button
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await wrapper.get(".lpb-kp-summary-btn").trigger("click");
    expect(wrapper.emitted("selectSummary")).toHaveLength(1);

    // Fullscreen fallback (no requestFullscreen in jsdom) toggles and exits on Escape
    await wrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();
    expect(wrapper.emitted("fullscreenFallbackChange")?.at(-1)).toEqual([true]);
    expect(wrapper.get(".lpb-full-btn").attributes("aria-pressed")).toBe("true");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted("fullscreenFallbackChange")?.at(-1)).toEqual([false]);
    expect(wrapper.get(".lpb-full-btn").attributes("aria-pressed")).toBe("false");
  });

  it("caches offscreen PDF thumbnails with LRU eviction, cancels on clear, and falls back gracefully when canvas cannot encode", async () => {
    const cancelSpy = vi.fn();
    let renderCount = 0;
    const fakeDoc = {
      numPages: 5,
      getPage: vi.fn(async (pageNo: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 400 * scale,
          height: 225 * scale,
        }),
        render: vi.fn(() => {
          renderCount += 1;
          return { promise: Promise.resolve(), cancel: cancelSpy };
        }),
        _pageNo: pageNo,
      })),
    } as unknown as PDFDocumentProxy;

    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockImplementation(() => `data:image/jpeg;base64,${"A".repeat(48)}`);

    let activeDoc: PDFDocumentProxy | undefined = fakeDoc;
    const thumbs = usePdfThumbnails(() => activeDoc, { maxEntries: 2 });

    const t1 = await thumbs.requestThumbnail(1);
    const t2 = await thumbs.requestThumbnail(2);
    expect(t1).toContain("data:image/jpeg;base64,");
    expect(t2).toContain("data:image/jpeg;base64,");
    expect(renderCount).toBe(2);

    // Cache hit refreshes page 1 recency without re-rendering
    expect(await thumbs.requestThumbnail(1)).toBe(t1);
    expect(renderCount).toBe(2);

    // Adding page 3 evicts LRU page 2 (page 1 stays cached!)
    await thumbs.requestThumbnail(3);
    expect(thumbs.getCached(1)).toBe(t1);
    expect(thumbs.getCached(2)).toBeNull();
    expect(thumbs.getCached(3)).not.toBeNull();

    // Clear resets cache
    thumbs.clear();
    expect(thumbs.getCached(1)).toBeNull();
    expect(thumbs.getCached(3)).toBeNull();

    // Graceful null fallback when canvas returns empty data URL (jsdom default)
    toDataUrlSpy.mockReturnValue("data:,");
    expect(await thumbs.requestThumbnail(1)).toBeNull();

    // Graceful null fallback when doc is undefined
    activeDoc = undefined;
    expect(await thumbs.requestThumbnail(1)).toBeNull();
  });

  it("limits usePdfThumbnails in-flight concurrent RenderTask count to at most 1 and cancels superseded pages immediately", async () => {
    const cancelledPages: number[] = [];
    let inFlightRenders = 0;
    let maxConcurrentRenders = 0;
    const renderResolvers = new Map<number, () => void>();
    const renderRejectors = new Map<number, (err: Error) => void>();
    const renderedPages: number[] = [];

    const fakeDoc = {
      numPages: 100,
      getPage: vi.fn(async (pageNo: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 400 * scale,
          height: 225 * scale,
        }),
        render: vi.fn(() => {
          renderedPages.push(pageNo);
          inFlightRenders += 1;
          maxConcurrentRenders = Math.max(maxConcurrentRenders, inFlightRenders);
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            inFlightRenders -= 1;
          };
          const promise = new Promise<void>((resolve, reject) => {
            renderResolvers.set(pageNo, () => {
              finish();
              resolve();
            });
            renderRejectors.set(pageNo, (err) => {
              finish();
              reject(err);
            });
          });
          return {
            promise,
            cancel: vi.fn(() => {
              cancelledPages.push(pageNo);
              renderRejectors.get(pageNo)?.(new Error("RenderingCancelledException"));
            }),
          };
        }),
      })),
    } as unknown as PDFDocumentProxy;

    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
      () => `data:image/jpeg;base64,${"B".repeat(48)}`,
    );

    const thumbs = usePdfThumbnails(() => fakeDoc);

    // Start page 1 and let it enter page.render()
    const p1 = thumbs.requestThumbnail(1);
    await flushPromises();
    expect(renderedPages).toEqual([1]);
    expect(inFlightRenders).toBe(1);

    // Rapidly scrub across pages 2..50 while page 1 is rendering
    const burst: Promise<string | null>[] = [];
    for (let p = 2; p <= 50; p += 1) {
      burst.push(thumbs.requestThumbnail(p));
    }

    // Page 1 RenderTask MUST be cancelled immediately
    expect(cancelledPages).toEqual([1]);
    await flushPromises();

    // Intermediate pages 2..49 were superseded before rendering; ONLY page 50 enters page.render()!
    expect(renderedPages).toEqual([1, 50]);
    expect(maxConcurrentRenders).toBe(1);
    expect(inFlightRenders).toBe(1);

    // Resolve page 50
    renderResolvers.get(50)?.();
    const results = await Promise.all([p1, ...burst]);
    expect(results[0]).toBeNull();
    expect(results.slice(1, -1).every((r) => r === null)).toBe(true);
    expect(results.at(-1)).toContain("data:image/jpeg;base64,");
    expect(thumbs.getCached(50)).toContain("data:image/jpeg;base64,");
    expect(thumbs.getCached(1)).toBeNull();
  });

  it("updates only preview state during track drag, commits once at final pointerup coordinate, and discards on pointercancel", async () => {
    const deck = buildLongDeck(true, true);
    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 107,
        currentSlidePage: 1,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:1",
        hasSummary: true,
        hasPrev: false,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    mockTrackWidth(wrapper, 1000);

    const wrapEl = wrapper.get(".lpb-seg-track-wrap").element;

    // 1) pointerdown + multiple pointermoves MUST NOT emit any navigation!
    dispatchPointer(wrapEl, "pointerdown", { clientX: 12 + 105 }); // page 11
    await flushPromises();
    expect(wrapper.get(".lpb-hover-preview").text()).toContain("第 11 页要点");
    expect((wrapper.get(".lpb-playhead").element as HTMLElement).style.left).toBe("105px");
    expect(wrapper.emitted("selectSlide")).toBeUndefined();
    expect(wrapper.emitted("selectExercise")).toBeUndefined();
    expect(wrapper.emitted("selectSummary")).toBeUndefined();

    dispatchPointer(wrapEl, "pointermove", { clientX: 12 + 305 }); // page 31
    await flushPromises();
    expect(wrapper.get(".lpb-hover-preview").text()).toContain("第 31 页要点");
    expect((wrapper.get(".lpb-playhead").element as HTMLElement).style.left).toBe("305px");

    // Dragging right over a required exercise capsule (Ex 7 after page 51 => x = 510 - 2 = 508) previews it WITHOUT emitting selectExercise!
    dispatchPointer(wrapEl, "pointermove", { clientX: 12 + 508 });
    await flushPromises();
    expect(wrapper.get(".lpb-hover-preview").text()).toContain("随堂练 7");
    expect((wrapper.get(".lpb-playhead").element as HTMLElement).style.left).toBe("508px");
    expect(wrapper.emitted("selectSlide")).toBeUndefined();
    expect(wrapper.emitted("selectExercise")).toBeUndefined();
    expect(wrapper.emitted("selectSummary")).toBeUndefined();

    // 2) pointerup at a NEW final coordinate (x = 12 + 625 => page 63, well clear of capsules) commits EXACTLY ONE navigation for that final coordinate!
    dispatchPointer(wrapEl, "pointerup", { clientX: 12 + 625 });
    await flushPromises();
    expect(wrapper.emitted("selectSlide")).toHaveLength(1);
    expect(wrapper.emitted("selectSlide")![0]).toEqual([63, undefined]);

    // 3) pointercancel cancels drag, discards preview, and emits ZERO navigation!
    dispatchPointer(wrapEl, "pointerdown", { clientX: 12 + 200 });
    dispatchPointer(wrapEl, "pointermove", { clientX: 12 + 750 });
    await flushPromises();
    expect(wrapper.find(".lpb-hover-preview").exists()).toBe(true);

    dispatchPointer(wrapEl, "pointercancel", { clientX: 12 + 750 });
    await flushPromises();
    expect(wrapper.find(".lpb-hover-preview").exists()).toBe(false);
    expect(wrapper.emitted("selectSlide")).toHaveLength(1);
    expect(wrapper.emitted("selectExercise")).toBeUndefined();
    expect(wrapper.emitted("selectSummary")).toBeUndefined();
  });

  it("keeps consecutive same-KP slides in one unbroken track segment even with a cross-KP exercise in between, and places that exercise in its own KP directory group", async () => {
    const slidesA12: LessonFlowSlideItem[] = [1, 2].map((pageNo) => ({
      key: `slide:${pageNo}` as const,
      kind: "slide",
      pageNo,
      pageIndex: pageNo - 1,
      title: `变量第 ${pageNo} 页`,
      knowledgePointId: 11,
      knowledgePointTitle: "变量与赋值",
      sectionTitle: "1.1",
    }));
    const slidesA34: LessonFlowSlideItem[] = [3, 4].map((pageNo) => ({
      key: `slide:${pageNo}` as const,
      kind: "slide",
      pageNo,
      pageIndex: pageNo - 1,
      title: `变量第 ${pageNo} 页`,
      knowledgePointId: 11,
      knowledgePointTitle: "变量与赋值",
      sectionTitle: "1.1",
    }));
    // Exercise belonging to a DIFFERENT KP (KP 12 "条件分支") inserted after page 2!
    const crossKpEx = makeExerciseItem(801, 2, 12, "条件分支", {
      title: "条件分支前置热身",
      required: false,
      completed: false,
    });
    // Simulate useLessonFlow's linear flowGroups which split KP 11 around KP 12's exercise
    const flowItems: LessonFlowItem[] = [
      ...slidesA12,
      crossKpEx,
      ...slidesA34,
    ];
    const flowGroups: LessonFlowGroup[] = [
      {
        key: "kp:11#0",
        knowledgePointId: 11,
        title: "变量与赋值",
        section: "1.1",
        startPage: 1,
        endPage: 2,
        slidePages: [1, 2],
        slideCount: 2,
        exerciseCount: 0,
        completedExerciseCount: 0,
        totalQuestions: 0,
        answeredQuestions: 0,
        correctQuestions: 0,
        items: slidesA12,
      },
      {
        key: "kp:12#1",
        knowledgePointId: 12,
        title: "条件分支",
        section: null,
        startPage: null,
        endPage: null,
        slidePages: [],
        slideCount: 0,
        exerciseCount: 1,
        completedExerciseCount: 0,
        totalQuestions: 2,
        answeredQuestions: 0,
        correctQuestions: 0,
        items: [crossKpEx],
      },
      {
        key: "kp:11#2",
        knowledgePointId: 11,
        title: "变量与赋值",
        section: "1.1",
        startPage: 3,
        endPage: 4,
        slidePages: [3, 4],
        slideCount: 2,
        exerciseCount: 0,
        completedExerciseCount: 0,
        totalQuestions: 0,
        answeredQuestions: 0,
        correctQuestions: 0,
        items: slidesA34,
      },
    ];

    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 108,
        currentSlidePage: 1,
        totalSlides: 4,
        hasFlow: true,
        flowGroups,
        flowItems,
        activeFlowKey: "slide:1",
        hasPrev: false,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    // Track MUST merge consecutive KP 11 slides [1, 2, 3, 4] into ONE single unbroken segment (NO 3px break!)
    const segs = wrapper.findAll(".lpb-kp-seg");
    expect(segs).toHaveLength(1);
    expect(segs[0]!.attributes("data-kp-id")).toBe("11");
    expect(segs[0]!.attributes("data-start-page")).toBe("1");
    expect(segs[0]!.attributes("data-end-page")).toBe("4");

    // Micro-capsule for Ex 801 is independently positioned at the end of page 2 (50% of 4 slides)
    const cap = wrapper.get('.lpb-flush-cap[data-cap-id="exercise:801"]');
    expect((cap.element as HTMLElement).style.left).toBe("50%");

    // KP directory keeps KP 11 as one unified P1-P4 chapter WITHOUT Ex 801, and places Ex 801 under its own KP 12 chapter!
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    const chapterBlocks = wrapper.findAll(".lpb-kp-chapter-block");
    expect(chapterBlocks).toHaveLength(2);
    expect(chapterBlocks[0]!.get(".lpb-kp-chapter-title").text()).toBe("变量与赋值");
    expect(chapterBlocks[0]!.get(".lpb-kp-chapter-meta").text()).toContain("P1-P4");
    expect(chapterBlocks[1]!.get(".lpb-kp-chapter-title").text()).toBe("条件分支");

    // Expanding KP 11 has only slides 1..4 and ZERO exercises
    await chapterBlocks[0]!.get(".lpb-kp-expand-btn").trigger("click");
    expect(chapterBlocks[0]!.findAll(".lpb-kp-sub-row.is-exercise")).toHaveLength(0);

    // Expanding KP 12 shows Ex 801, and clicking KP 12 main header navigates directly to Ex 801
    await chapterBlocks[1]!.get(".lpb-kp-expand-btn").trigger("click");
    expect(chapterBlocks[1]!.findAll(".lpb-kp-sub-row.is-exercise")).toHaveLength(1);
    expect(chapterBlocks[1]!.get(".lpb-kp-sub-row.is-exercise").text()).toContain("条件分支前置热身");

    await chapterBlocks[1]!.get(".lpb-kp-chapter-main").trigger("click");
    expect(wrapper.emitted("selectExercise")?.at(-1)).toEqual([801]);
  });

  it("sets data-escape-layer in native fullscreen so first Escape exits fullscreen without closing workspace modal, and second Escape closes workspace", async () => {
    const closeWorkspace = vi.fn();
    const open = ref(true);
    let fullscreenEl: Element | null = null;
    const exitFullscreenMock = vi.fn(async () => {
      fullscreenEl = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenEl,
    });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreenMock,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(null, {
          status: 206,
          headers: { "Content-Range": "bytes 0-0/2048" },
        }),
      ),
    );
    vi.spyOn(api, "get").mockResolvedValue({ pages: [] } as never);

    const Host = defineComponent({
      setup() {
        const panel = ref<HTMLElement>();
        useModalFocus(panel, () => open.value, closeWorkspace);
        return () =>
          h("div", { ref: panel, role: "dialog", "aria-modal": "true" }, [
            h(PdfReader, {
              url: "/materials/201/file",
              materialId: 201,
              page: 1,
              title: "原生全屏测试",
            }),
          ]);
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    const surface = wrapper.get(".pdf-page-surface").element as HTMLElement;
    const requestFullscreenMock = vi.fn(async () => {
      fullscreenEl = surface;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    surface.requestFullscreen = requestFullscreenMock;

    // Enter native fullscreen
    await wrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();

    expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".pdf-page-surface").attributes("data-escape-layer")).toBe("true");
    expect(wrapper.get(".lesson-player-bar").attributes("data-escape-layer")).toBe("true");

    // 1st Escape exits native fullscreen ONLY; modalFocus MUST NOT close workspace!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(exitFullscreenMock).toHaveBeenCalledTimes(1);
    expect(closeWorkspace).not.toHaveBeenCalled();
    expect(wrapper.get(".pdf-page-surface").attributes("data-escape-layer")).toBeUndefined();
    expect(wrapper.get(".lesson-player-bar").attributes("data-escape-layer")).toBeUndefined();

    // 2nd Escape now closes the workspace modal
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(closeWorkspace).toHaveBeenCalledTimes(1);

    // Also verify LessonMaterial non-PDF reading card exposes data-escape-layer in native fullscreen
    const textMaterial = {
      id: 301,
      title: "文本资料",
      kind: "text",
      status: "ready",
      media_url: null,
      pages: [{ id: 1, page_no: 1, title: "第一页", text: "正文" }],
    };
    const TextHost = defineComponent({
      setup() {
        const video = useLessonVideo({
          readingKey: ref("read:9:4:material-301"),
          initialTime: () => undefined,
        });
        return () =>
          h(LessonMaterial, {
            material: textMaterial,
            fileUrl: "",
            usesPdfReader: false,
            pdfPage: 1,
            pageIndex: 0,
            mediaBlob: "",
            mediaError: "",
            video,
          });
      },
    });
    const textWrapper = mount(TextHost, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(textWrapper);
    await flushPromises();

    const card = textWrapper.get(".lesson-reading-card").element as HTMLElement;
    card.requestFullscreen = vi.fn(async () => {
      fullscreenEl = card;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    await textWrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();
    expect(textWrapper.get(".lesson-reading-card").attributes("data-escape-layer")).toBe("true");
  });

  it("supports keyboard-accessible volume popover (focusin open, Tab to rail + arrow keys, Escape closes & restores focus to button, focusout closes)", async () => {
    const audioState: LectureAudioState = {
      ...createEmptyLectureState(),
      hasNarration: true,
      hasPlayableAudio: true,
      canPlay: true,
      hasClip: true,
      volume: 70,
      muted: false,
    };

    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 109,
        currentSlidePage: 1,
        totalSlides: 4,
        audioState,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    const volAnchor = wrapper.get(".lpb-vol-anchor");
    const volBtn = wrapper.get(".lpb-vol-btn");

    // 1) Keyboard focus onto volume button opens the vertical volume popover
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(false);
    (volBtn.element as HTMLButtonElement).focus();
    await volAnchor.trigger("focusin");
    await flushPromises();
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(true);
    expect(volBtn.attributes("aria-expanded")).toBe("true");

    // 2) Tabbing from volume button into the vertical slider keeps popover open & arrow keys adjust volume
    const volRail = wrapper.get(".lpb-vol-rail");
    await volAnchor.trigger("focusout", { relatedTarget: volRail.element });
    (volRail.element as HTMLElement).focus();
    await volAnchor.trigger("focusin");
    await flushPromises();
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(true);

    await volRail.trigger("keydown", { key: "ArrowUp" });
    await volRail.trigger("keydown", { key: "ArrowDown" });
    expect(wrapper.emitted("setVolume")).toEqual([[75], [65]]);

    // 3) Pressing Escape on slider closes popover AND returns focus to volume button without re-opening!
    await volRail.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(false);
    expect(document.activeElement).toBe(volBtn.element);

    // 4) Re-opening via focusin, then moving focus outside volume container closes automatically
    await volAnchor.trigger("focusin");
    await flushPromises();
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(true);
    const fullBtn = wrapper.get(".lpb-full-btn");
    await volAnchor.trigger("focusout", { relatedTarget: fullBtn.element });
    await flushPromises();
    expect(wrapper.find(".lpb-vol-popover").exists()).toBe(false);
  });

  it("enforces strict positive integer page-jump validation and preserves exercise/summary overlay on unchanged blur", async () => {
    const deck = buildLongDeck(true, true);
    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 110,
        currentSlidePage: 6,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "exercise:100",
        exerciseActive: true,
        summaryActive: false,
        hasSummary: true,
        hasPrev: true,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    // 1) On exercise page: click pill -> blur without modifying -> closes input and stays on exercise (NO selectSlide)
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    let input = wrapper.get(".lpb-page-jump-input");
    expect((input.element as HTMLInputElement).value).toBe("6");
    await input.trigger("blur");
    await flushPromises();
    expect(wrapper.find(".lpb-page-jump-input").exists()).toBe(false);
    expect(wrapper.emitted("selectSlide")).toBeUndefined();

    // 2) On summary page: click pill -> blur without modifying -> stays on summary (NO selectSlide)
    await wrapper.setProps({
      exerciseActive: false,
      summaryActive: true,
      activeFlowKey: "summary",
    });
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    input = wrapper.get(".lpb-page-jump-input");
    await input.trigger("blur");
    await flushPromises();
    expect(wrapper.emitted("selectSlide")).toBeUndefined();

    // 3) Reject decimals ("2.9"), zero ("0"), negatives ("-5"), and mixed strings ("2px")
    for (const invalid of ["2.9", "0", "-5", "2px"]) {
      await wrapper.get(".lpb-page-jump-pill").trigger("click");
      input = wrapper.get(".lpb-page-jump-input");
      await input.setValue(invalid);
      await input.trigger("keydown", { key: "Enter" });
      await flushPromises();
    }
    expect(wrapper.emitted("selectSlide")).toBeUndefined();

    // 4) Out-of-range positive integer ("999") clamps to max slide (100) and emits selectSlide(100)
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    input = wrapper.get(".lpb-page-jump-input");
    await input.setValue("999");
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(wrapper.emitted("selectSlide")).toEqual([[100]]);

    // 5) Pressing Enter explicitly without modifying value DOES jump to the displayed slide
    await wrapper.setProps({
      exerciseActive: true,
      summaryActive: false,
      activeFlowKey: "exercise:100",
    });
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    await wrapper.get(".lpb-page-jump-input").trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(wrapper.emitted("selectSlide")?.at(-1)).toEqual([6]);
  });

  it("clamps knowledge-point directory popover horizontally inside narrow 320-390px player bars", async () => {
    const deck = buildLongDeck(true, true);
    const wrapper = mount(LessonPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 111,
        currentSlidePage: 1,
        totalSlides: 100,
        hasFlow: true,
        flowGroups: deck.flowGroups,
        flowItems: deck.flowItems,
        activeFlowKey: "slide:1",
        hasSummary: true,
        hasPrev: false,
        hasNext: true,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);

    const shellEl = wrapper.get(".lpb-shell").element as HTMLElement;
    const triggerEl = wrapper.get(".lpb-kp-trigger").element as HTMLElement;

    // Simulate 360px mobile player bar with trigger sitting at x = 210px
    vi.spyOn(shellEl, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 360,
      top: 0,
      bottom: 60,
      width: 360,
      height: 60,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(triggerEl, "getBoundingClientRect").mockReturnValue({
      left: 210,
      right: 310,
      top: 24,
      bottom: 52,
      width: 100,
      height: 28,
      x: 210,
      y: 24,
      toJSON: () => ({}),
    });

    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await flushPromises();

    const pop360 = wrapper.get(".lpb-kp-popover").element as HTMLElement;
    const left360 = Number.parseFloat(pop360.style.left);
    expect(left360).toBeGreaterThanOrEqual(8);
    expect(left360 + 296).toBeLessThanOrEqual(360 - 8);
    expect(wrapper.findAll(".lpb-kp-expand-btn").length).toBeGreaterThan(0);

    // Close and re-test at 320px narrow viewport
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    vi.spyOn(shellEl, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 320,
      top: 0,
      bottom: 60,
      width: 320,
      height: 60,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await flushPromises();

    const pop320 = wrapper.get(".lpb-kp-popover").element as HTMLElement;
    const left320 = Number.parseFloat(pop320.style.left);
    expect(left320).toBeGreaterThanOrEqual(8);
    expect(left320 + 296).toBeLessThanOrEqual(320 - 8);
  });
});

describe("LessonWorkspace unified player bar integration", () => {
  function setupWorkspaceMocks(options: {
    insertedPages: StudentInsertedPage[];
    narrated?: boolean;
  }) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(null, {
          status: 206,
          headers: { "Content-Range": "bytes 0-0/2048" },
        }),
      ),
    );
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) {
        return {
          id: 201,
          title: "Python 核心课程",
          kind: "presentation",
          status: "ready",
          media_url: "/materials/201/file",
          pages: [
            { id: 1001, page_no: 1, title: "第一页导言", text: "导言" },
            { id: 1002, page_no: 2, title: "第二页变量", text: "变量" },
            { id: 1003, page_no: 3, title: "第三页循环", text: "循环" },
            { id: 1004, page_no: 4, title: "第四页函数", text: "函数" },
          ],
        } as never;
      }
      if (path.startsWith("/materials/201/inserted-pages")) {
        return {
          material_id: 201,
          knowledge_segments: [
            {
              knowledge_point_id: 11,
              title: "基础变量",
              section: "1.1",
              pages: [1, 2],
              start_page: 1,
              end_page: 2,
            },
            {
              knowledge_point_id: 12,
              title: "循环与函数",
              section: "1.2",
              pages: [3, 4],
              start_page: 3,
              end_page: 4,
            },
          ],
          items: options.insertedPages,
        } satisfies StudentInsertedPagesPayload as never;
      }
      if (path.startsWith("/materials/201/narrations")) {
        return {
          pages: options.narrated
            ? [
                { page_no: 1, text: "第一页字幕内容", audio: true, audio_seconds: 20 },
                { page_no: 2, text: "第二页字幕内容", audio: true, audio_seconds: 20 },
                { page_no: 3, text: "第三页字幕内容", audio: true, audio_seconds: 20 },
                { page_no: 4, text: "第四页字幕内容", audio: true, audio_seconds: 20 },
              ]
            : [],
        } as never;
      }
      if (path.startsWith("/assistant/status")) {
        return { available: true, reason: "" } as never;
      }
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["audio"]));
    vi.spyOn(api, "post").mockResolvedValue({ id: "ok" } as never);
  }

  async function mountWithSidebar(props: { materialId: number; initialPage?: number }) {
    const sidebar = createWorkspaceSidebar();
    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        return () => h(LessonWorkspace, props);
      },
    });
    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".pdf-reader").exists()).toBe(true);
      expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
    });
    await flushPromises();
    return { wrapper, sidebar };
  }

  it("prevents bypassing required inline exercise gate via progress track drag, page-jump input, and KP directory menu", async () => {
    const requiredEx = makeExerciseItem(601, 1, 11, "基础变量", {
      title: "第一页后必答门禁",
      required: true,
      completed: false,
    }).insertedPage;
    setupWorkspaceMocks({ insertedPages: [requiredEx], narrated: false });

    const { wrapper } = await mountWithSidebar({ materialId: 201, initialPage: 1 });
    mockTrackWidth(wrapper, 400);

    // 1) Drag/click track to Slide 4 (near right edge) -> intercepted by Required Exercise 601!
    const wrapEl = wrapper.get(".lpb-seg-track-wrap").element;
    dispatchPointer(wrapEl, "pointerdown", { clientX: 12 + 360 });
    dispatchPointer(wrapEl, "pointerup", { clientX: 12 + 360 });
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    });
    expect(wrapper.get(".inline-exercise-card").text()).toContain("第一页后必答门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);

    // Return to Slide 1
    await wrapper.get('[aria-label="上一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("1");

    // 2) Type page 4 into page-jump input -> still intercepted by Required Exercise 601!
    await wrapper.get(".lpb-page-jump-pill").trigger("click");
    await wrapper.get(".lpb-page-jump-input").setValue("4");
    await wrapper.get(".lpb-page-jump-input").trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("第一页后必答门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);

    // 3) Jump to KP 2 via KP directory menu -> still intercepted!
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    const kp2Btn = wrapper
      .findAll(".lpb-kp-chapter-main")
      .find((b) => b.text().includes("循环与函数"))!;
    await kp2Btn.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("第一页后必答门禁");
  });

  it("controls playback, speed, volume/mute, subtitles toggle, and links widescreen button to useWorkspaceSidebar", async () => {
    const completedEx = makeExerciseItem(701, 1, 11, "基础变量", {
      title: "已完成练习",
      required: false,
      completed: true,
      allCorrect: true,
    }).insertedPage;
    setupWorkspaceMocks({ insertedPages: [completedEx], narrated: true });

    const { wrapper, sidebar } = await mountWithSidebar({
      materialId: 201,
      initialPage: 1,
    });

    // Subtitle row shows Slide 1 narration text and toggles on click
    expect(wrapper.get(".lpb-subtitle").text()).toContain("第一页字幕内容");
    await wrapper.get(".lpb-sub-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find(".lpb-subtitle").exists()).toBe(false);
    expect(localStorage.getItem("narration-subtitles")).toBe("false");
    await wrapper.get(".lpb-sub-btn").trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-subtitle").text()).toContain("第一页字幕内容");

    // Speed popover applies playbackRate to <audio>
    const audioEl = wrapper.get(".lecture-audio-engine audio").element as HTMLAudioElement;
    await wrapper.get(".lpb-speed-btn").trigger("click");
    const speed15 = wrapper
      .findAll(".lpb-speed-opt")
      .find((b) => b.text() === "1.5×")!;
    await speed15.trigger("click");
    await flushPromises();
    expect(audioEl.playbackRate).toBe(1.5);
    expect(wrapper.get(".lpb-speed-btn").text()).toBe("1.5×");

    // Volume slider & mute button update <audio>
    dispatchPointer(wrapper.get(".lpb-vol-anchor").element, "pointerenter");
    await flushPromises();
    const volRail = wrapper.get(".lpb-vol-rail");
    await volRail.trigger("keydown", { key: "ArrowDown" });
    await flushPromises();
    expect(audioEl.volume).toBeCloseTo(0.75);
    expect(wrapper.get(".lpb-vol-num").text()).toBe("75");

    await wrapper.get(".lpb-vol-btn").trigger("click");
    await flushPromises();
    expect(audioEl.muted).toBe(true);
    expect(wrapper.get(".lpb-vol-num").text()).toBe("0");

    // Widescreen button toggles useWorkspaceSidebar collapsed state directly
    expect(sidebar.collapsed.value).toBe(false);
    expect(wrapper.get(".learning-layout").classes()).not.toContain("is-sidebar-collapsed");
    await wrapper.get(".lpb-wide-btn").trigger("click");
    await flushPromises();
    expect(sidebar.collapsed.value).toBe(true);
    expect(wrapper.get(".learning-layout").classes()).toContain("is-sidebar-collapsed");

    await wrapper.get(".lpb-wide-btn").trigger("click");
    await flushPromises();
    expect(sidebar.collapsed.value).toBe(false);
    expect(wrapper.get(".learning-layout").classes()).not.toContain("is-sidebar-collapsed");

    // Audio playback ending on Slide 1 automatically skips completed Ex 701 to Slide 2!
    Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    await wrapper.get(".lecture-audio-engine audio").trigger("ended");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");
  });

  it("renders borderless page readout with dot separator, inner scrollable .lpb-kp-pop-body, PowerPoint floating subtitle with error state, and full-workspace fullscreen with right support sidebar toggle & layered Escape", async () => {
    const completedEx = makeExerciseItem(702, 2, 11, "基础变量", {
      title: "巩固小测",
      required: false,
      completed: true,
      allCorrect: true,
    }).insertedPage;
    setupWorkspaceMocks({ insertedPages: [completedEx], narrated: true });

    const closeWorkspace = vi.fn();
    const open = ref(true);
    let fullscreenEl: Element | null = null;
    const exitFullscreenMock = vi.fn(async () => {
      fullscreenEl = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenEl,
    });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreenMock,
    });

    const sidebar = createWorkspaceSidebar();
    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        const panel = ref<HTMLElement>();
        useModalFocus(panel, () => open.value, closeWorkspace);
        return () =>
          h(
            "div",
            { ref: panel, class: "game-workspace", role: "dialog", "aria-modal": "true" },
            [h(LessonWorkspace, { materialId: 201, initialPage: 1 })],
          );
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".pdf-reader").exists()).toBe(true);
      expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
    });
    await flushPromises();

    // 1) Item 4: Borderless page readout ("1 / 4") separated from clock by "·"
    expect(wrapper.get(".lpb-meta-sep").text()).toBe("·");
    expect(wrapper.get(".lpb-page-jump-pill").text().replace(/\s+/g, " ").trim()).toBe("1 / 4");
    expect(wrapper.get(".lpb-page-jump-pill").attributes("title")).toBe("可点击输入跳页");

    // 2) Item 5: KP directory popover keeps header fixed outside .lpb-kp-pop-body and scrolls chapters/summary inside .lpb-kp-pop-body
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await flushPromises();
    const kpPopover = wrapper.get(".lpb-kp-popover");
    expect(kpPopover.find(".lpb-kp-pop-header").exists()).toBe(true);
    const kpBody = kpPopover.get(".lpb-kp-pop-body");
    expect(kpBody.find(".lpb-kp-pop-header").exists()).toBe(false);
    expect(kpBody.findAll(".lpb-kp-chapter-block").length).toBeGreaterThan(0);
    expect(kpBody.find(".lpb-kp-summary-btn").exists()).toBe(true);
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await flushPromises();

    // 3) Item 6: PowerPoint floating subtitle respects subtitleSize and surfaces distinct alert on audioError
    const subtitle = wrapper.get(".lpb-subtitle");
    expect(subtitle.text()).toContain("第一页字幕内容");
    expect(subtitle.attributes("role")).toBe("status");
    await wrapper.get(".lecture-audio-engine audio").trigger("error");
    await flushPromises();
    expect(wrapper.get(".lpb-subtitle").classes()).toContain("is-error");
    expect(wrapper.get(".lpb-subtitle").attributes("role")).toBe("alert");

    // 4) Item 7: Fullscreen targets the whole .lesson-workspace container (covering main card + right support sidebar)
    const workspaceRoot = wrapper.get(".lesson-workspace").element as HTMLElement;
    const requestFullscreenMock = vi.fn(async () => {
      fullscreenEl = workspaceRoot;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    workspaceRoot.requestFullscreen = requestFullscreenMock;

    // Start playing narration at 17s before toggling sidebar in fullscreen
    const audioEl = wrapper.get(".lecture-audio-engine audio").element as HTMLAudioElement;
    Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    audioEl.currentTime = 17;
    Object.defineProperty(audioEl, "paused", { configurable: true, value: false });
    await wrapper.get(".lecture-audio-engine audio").trigger("play");
    await wrapper.get(".lecture-audio-engine audio").trigger("timeupdate");

    await wrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();
    expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBe("true");
    expect(wrapper.get(".lesson-workspace").element.contains(wrapper.get(".learning-support").element)).toBe(true);

    // Collapse right support sidebar inside fullscreen via bottom player bar button -> floating expand button appears!
    expect(wrapper.find(".lesson-fullscreen-sidebar-expand").exists()).toBe(false);
    await wrapper.get(".lpb-wide-btn").trigger("click");
    await flushPromises();
    expect(sidebar.collapsed.value).toBe(true);
    expect(wrapper.get(".lesson-workspace").classes()).toContain("is-sidebar-collapsed");
    expect(wrapper.find(".lesson-fullscreen-sidebar-expand").exists()).toBe(true);
    expect(audioEl.currentTime).toBe(17);

    // Re-expand right support sidebar inside fullscreen via the right-edge floating button!
    await wrapper.get(".lesson-fullscreen-sidebar-expand").trigger("click");
    await flushPromises();
    expect(sidebar.collapsed.value).toBe(false);
    expect(wrapper.get(".lesson-workspace").classes()).not.toContain("is-sidebar-collapsed");
    expect(wrapper.find(".lesson-fullscreen-sidebar-expand").exists()).toBe(false);
    expect(audioEl.currentTime).toBe(17);

    // Layered Escape: 1st Escape exits fullscreen ONLY; 2nd Escape closes workspace!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(exitFullscreenMock).toHaveBeenCalledTimes(1);
    expect(closeWorkspace).not.toHaveBeenCalled();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(closeWorkspace).toHaveBeenCalledTimes(1);
  });

  it("restores focus to kpTriggerRef on Escape from KP directory popover and respects 3-layer Escape inside fullscreen", async () => {
    setupWorkspaceMocks({ insertedPages: [], narrated: false });
    const closeWorkspace = vi.fn();
    const open = ref(true);

    const sidebar = createWorkspaceSidebar();
    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        const panel = ref<HTMLElement>();
        useModalFocus(panel, () => open.value, closeWorkspace);
        return () =>
          h(
            "div",
            { ref: panel, class: "game-workspace", role: "dialog", "aria-modal": "true" },
            [h(LessonWorkspace, { materialId: 201, initialPage: 1 })],
          );
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".pdf-reader").exists()).toBe(true);
      expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
    });
    await flushPromises();

    // Enter fallback fullscreen (jsdom has no requestFullscreen)
    await wrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBe("true");
    expect(wrapper.get(".lesson-workspace").attributes("data-fullscreen-active")).toBe("true");

    // Open KP directory popover and focus an item inside it
    const kpTrigger = wrapper.get(".lpb-kp-trigger");
    await kpTrigger.trigger("click");
    await flushPromises();
    const chapterMain = wrapper.get(".lpb-kp-chapter-main");
    (chapterMain.element as HTMLButtonElement).focus();

    // 1st Escape: closes KP directory popover ONLY, restores focus to kpTriggerRef, stays in fullscreen!
    await chapterMain.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(wrapper.find(".lpb-kp-popover").exists()).toBe(false);
    expect(document.activeElement).toBe(kpTrigger.element);
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBe("true");
    expect(closeWorkspace).not.toHaveBeenCalled();

    // 2nd Escape: exits workspace fullscreen and restores focus to .lpb-full-btn!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBeUndefined();
    expect(wrapper.get(".lesson-workspace").attributes("data-fullscreen-active")).toBeUndefined();
    expect(document.activeElement).toBe(wrapper.get(".lpb-full-btn").element);
    expect(closeWorkspace).not.toHaveBeenCalled();

    // 3rd Escape: closes workspace modal!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(closeWorkspace).toHaveBeenCalledTimes(1);
  });

  it("keeps data-escape-layer synced across cited material switches in fullscreen and traps sidebar focus + Tab inside fallback fullscreen", async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/file")) {
          return new Response(null, {
            status: 206,
            headers: { "Content-Range": "bytes 0-0/2048" },
          });
        }
        if (url.includes("/api/assistant/sessions/sess-fs/messages")) {
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-fs","revision":1}\n\nevent: token\ndata: {"text":"参考补充资料。"}\n\nevent: references\ndata: {"items":[{"material_id":202,"page_no":1,"title":"补充文本资料 B"}]}\n\n',
                  ),
                );
                controller.close();
              },
            }),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) {
        return {
          id: 201,
          title: "主课件 A",
          kind: "presentation",
          status: "ready",
          media_url: "/materials/201/file",
          pages: [
            { id: 1001, page_no: 1, title: "第一页", text: "一" },
            { id: 1002, page_no: 2, title: "第二页", text: "二" },
          ],
        } as never;
      }
      if (path.startsWith("/materials/202?")) {
        return {
          id: 202,
          title: "补充文本资料 B",
          kind: "text",
          status: "ready",
          media_url: null,
          pages: [{ id: 2001, page_no: 1, title: "补充页", text: "补充正文" }],
        } as never;
      }
      if (path.includes("/inserted-pages")) {
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.includes("/narrations")) {
        return { pages: [] } as never;
      }
      if (path === "/assistant/status") {
        return { available: true, reason: "" } as never;
      }
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") return { id: "sess-fs" } as never;
      return { id: "ok" } as never;
    });

    const closeWorkspace = vi.fn();
    const open = ref(true);
    const panelRef = ref<HTMLElement>();
    const sidebar = createWorkspaceSidebar(() => panelRef.value);

    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        useModalFocus(panelRef, () => open.value, closeWorkspace);
        return () =>
          h(
            "section",
            {
              ref: panelRef,
              class: "workspace-shell game-workspace",
              role: "dialog",
              "aria-modal": "true",
              tabindex: -1,
            },
            [
              h("header", { class: "workspace-topbar" }, [
                sidebar.collapsed.value
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "workspace-sidebar-expand",
                        onClick: sidebar.expand,
                      },
                      "顶栏展开侧边栏",
                    )
                  : null,
                h(
                  "button",
                  { type: "button", class: "return-to-town", onClick: closeWorkspace },
                  "回到小镇",
                ),
              ]),
              h(LessonWorkspace, { materialId: 201, initialPage: 1 }),
            ],
          );
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".pdf-reader").exists()).toBe(true);
      expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
    });
    await flushPromises();

    // 1) Enter CSS fallback fullscreen (no requestFullscreen in jsdom)
    await wrapper.get(".lpb-full-btn").trigger("click");
    await flushPromises();
    const fsRoot = wrapper.get(".lesson-workspace").element as HTMLElement;
    expect(fsRoot.getAttribute("data-escape-layer")).toBe("true");
    expect(fsRoot.getAttribute("data-fullscreen-active")).toBe("true");

    // 2) Collapse sidebar in fallback fullscreen -> focus MUST land on .lesson-fullscreen-sidebar-expand inside fsRoot, NOT occluded topbar .workspace-sidebar-expand!
    await wrapper.get(".lpb-wide-btn").trigger("click");
    await flushPromises();
    const fsExpandBtn = wrapper.get(".lesson-fullscreen-sidebar-expand").element as HTMLElement;
    const topbarExpandBtn = wrapper.get(".workspace-sidebar-expand").element as HTMLElement;
    expect(document.activeElement).toBe(fsExpandBtn);
    expect(document.activeElement).not.toBe(topbarExpandBtn);

    // 3) Shift+Tab from the FIRST focusable control inside fallback fullscreen wraps to the LAST control inside fsRoot, never penetrating to occluded topbar!
    const topbarReturnBtn = wrapper.get(".return-to-town").element as HTMLElement;
    fsExpandBtn.focus();
    const shiftTabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    fsExpandBtn.dispatchEvent(shiftTabEvent);
    await flushPromises();
    expect(shiftTabEvent.defaultPrevented).toBe(true);
    expect(fsRoot.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(topbarExpandBtn);
    expect(document.activeElement).not.toBe(topbarReturnBtn);

    // Tab forward from the last control inside fsRoot wraps back to the first control inside fsRoot!
    const lastInside = document.activeElement as HTMLElement;
    const forwardTabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    lastInside.dispatchEvent(forwardTabEvent);
    await flushPromises();
    expect(forwardTabEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(fsExpandBtn);

    // 4) Re-expand sidebar, switch to cited Material B (destroys old LessonMaterial & mounts new one!)
    await wrapper.get(".lesson-fullscreen-sidebar-expand").trigger("click");
    await flushPromises();
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("图书管理员"))!
      .trigger("click");
    await wrapper.get(".assistant-composer textarea").setValue("查看补充资料");
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();
    await wrapper.get(".assistant-references summary").trigger("click");
    await wrapper.get(".citation").trigger("click");
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.get(".lesson-reading-card").text()).toContain("补充文本资料 B");
    });

    // Fullscreen state, data-escape-layer, and new player bar's aria-pressed remain synchronized!
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBe("true");
    expect(wrapper.get(".lesson-workspace").attributes("data-fullscreen-active")).toBe("true");
    expect(wrapper.get(".lpb-full-btn").attributes("aria-pressed")).toBe("true");

    // 1st Escape exits fullscreen cleanly and restores focus to Material B's fullscreen button!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.get(".lesson-workspace").attributes("data-escape-layer")).toBeUndefined();
    expect(wrapper.get(".lesson-workspace").attributes("data-fullscreen-active")).toBeUndefined();
    expect(wrapper.get(".lpb-full-btn").attributes("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(wrapper.get(".lpb-full-btn").element);
    expect(closeWorkspace).not.toHaveBeenCalled();

    // 2nd Escape closes workspace!
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(closeWorkspace).toHaveBeenCalledTimes(1);
  });

  it("supports Spacebar play/pause on narrated slides while ignoring typing, buttons, overlays, and hidden panes", async () => {
    const audioState: LectureAudioState = {
      ...createEmptyLectureState(),
      hasNarration: true,
      hasPlayableAudio: true,
      canPlay: true,
      hasClip: true,
      playing: false,
      playablePages: [1, 2],
      durations: { 1: 15, 2: 20 },
      timeline: [
        { pageNo: 1, start: 0, seconds: 15 },
        { pageNo: 2, start: 15, seconds: 20 },
      ],
      totalDuration: 35,
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const externalTextarea = document.createElement("textarea");
    document.body.appendChild(externalTextarea);

    const wrapper = mount(LessonPlayerBar, {
      attachTo: host,
      props: {
        materialId: 101,
        title: "第一章讲义",
        currentSlidePage: 1,
        totalSlides: 2,
        pageReady: true,
        audioState,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.get(".lpb-play-btn").attributes("title")).toBe("播放讲解（空格）");

    // 1) Pressing Space when focus is on body toggles play/pause and prevents scroll
    const playEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(playEvent);
    expect(playEvent.defaultPrevented).toBe(true);
    expect(wrapper.emitted("togglePlay")).toHaveLength(1);

    // 2) Key repeat prevents scroll without double-toggling
    const repeatEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(repeatEvent);
    expect(repeatEvent.defaultPrevented).toBe(true);
    expect(wrapper.emitted("togglePlay")).toHaveLength(1);

    // 3) Pressing Space while focused on the progress track slider still toggles play/pause
    const trackEl = wrapper.get(".lpb-seg-track-wrap").element as HTMLElement;
    trackEl.focus();
    const trackSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    trackEl.dispatchEvent(trackSpace);
    expect(trackSpace.defaultPrevented).toBe(true);
    expect(wrapper.emitted("togglePlay")).toHaveLength(2);

    // 4) Pressing Space while focused on a button (including play button) lets native button handling run without double-emitting
    const playBtnEl = wrapper.get(".lpb-play-btn").element as HTMLButtonElement;
    playBtnEl.focus();
    const buttonSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    playBtnEl.dispatchEvent(buttonSpace);
    expect(buttonSpace.defaultPrevented).toBe(false);
    expect(wrapper.emitted("togglePlay")).toHaveLength(2);

    // 5) Typing Space in a textarea (e.g., AI assistant input) is never intercepted
    externalTextarea.focus();
    const inputSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    externalTextarea.dispatchEvent(inputSpace);
    expect(inputSpace.defaultPrevented).toBe(false);
    expect(wrapper.emitted("togglePlay")).toHaveLength(2);
    externalTextarea.blur();

    // 6) Inline exercise overlay blocks Spacebar playback shortcut
    await wrapper.setProps({ exerciseActive: true });
    const exerciseSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(exerciseSpace);
    expect(exerciseSpace.defaultPrevented).toBe(false);
    expect(wrapper.emitted("togglePlay")).toHaveLength(2);

    // 7) Hidden reading pane (compact tab switch) blocks Spacebar playback shortcut
    await wrapper.setProps({ exerciseActive: false });
    host.setAttribute("hidden", "");
    const hiddenSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(hiddenSpace);
    expect(hiddenSpace.defaultPrevented).toBe(false);
    expect(wrapper.emitted("togglePlay")).toHaveLength(2);

    host.removeAttribute("hidden");
    await wrapper.setProps({
      audioState: { ...audioState, playing: true },
    });
    expect(wrapper.get(".lpb-play-btn").attributes("title")).toBe("暂停讲解（空格）");

    externalTextarea.remove();
    host.remove();
  });

  it("supports Spacebar play/pause for video materials in LessonMaterial when focus is outside interactive controls", async () => {
    const videoRef = ref<HTMLVideoElement | undefined>(undefined);
    const playSpy = vi.fn(() => Promise.resolve());
    const pauseSpy = vi.fn();
    let paused = true;

    const wrapper = mount(LessonMaterial, {
      attachTo: document.body,
      props: {
        material: {
          id: 505,
          title: "演示视频",
          kind: "video",
          status: "ready",
          pages: [],
        } as never,
        fileUrl: "",
        usesPdfReader: false,
        pdfPage: 1,
        pageIndex: 0,
        mediaBlob: "blob:demo-video",
        mediaError: "",
        video: {
          videoElement: videoRef,
          updateTime: vi.fn(),
          restoreVideoPosition: vi.fn(),
        } as unknown as ReturnType<typeof useLessonVideo>,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    const videoEl = wrapper.get("video.course-video").element as HTMLVideoElement;
    Object.defineProperty(videoEl, "paused", { get: () => paused, configurable: true });
    videoEl.play = playSpy as unknown as HTMLVideoElement["play"];
    videoEl.pause = pauseSpy;
    videoRef.value = videoEl;

    const startEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(startEvent);
    expect(startEvent.defaultPrevented).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(1);

    paused = false;
    const pauseEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(pauseEvent);
    expect(pauseEvent.defaultPrevented).toBe(true);
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    // When focus is directly on <video>, let native browser controls handle Space without double-toggling
    videoEl.tabIndex = 0;
    videoEl.focus();
    const nativeSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    videoEl.dispatchEvent(nativeSpace);
    expect(nativeSpace.defaultPrevented).toBe(false);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
  });
});
