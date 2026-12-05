import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { getDocument, type PDFDocumentLoadingTask } from "pdfjs-dist";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import ChapterGoals from "../src/features/ChapterGoals.vue";
import { api, ApiError } from "../src/shared/api";
import { mediaCache } from "../src/shared/mediaCache";
import { activeCelebration } from "../src/shared/starCelebration";
import { pdfCache } from "../src/shared/pdfCache";
import { useSession } from "../src/shared/session";
import { useUiPreferences } from "../src/shared/uiPreferences";
import type {
  StudentInsertedPage,
  StudentInsertedPagesPayload,
  SubmitInsertedPageResult,
} from "../src/features/learning/insertedPagesApi";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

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

function createMaterial(id = 201) {
  return {
    id,
    chapter_id: 30,
    title: "Python 变量与分支课件",
    kind: "presentation",
    status: "ready",
    media_url: `/materials/${id}/file`,
    pages: [
      { id: 1001, page_no: 1, title: "课程导言", text: "欢迎来到第一章" },
      { id: 1002, page_no: 2, title: "变量命名规则", text: "变量由字母数字下划线组成" },
      { id: 1003, page_no: 3, title: "赋值语句", text: "使用等号绑定对象" },
      { id: 1004, page_no: 4, title: "if 条件判断", text: "根据布尔值选择分支" },
    ],
  };
}

function createInsertedPage(
  overrides: Partial<StudentInsertedPage> = {},
): StudentInsertedPage {
  return {
    id: 501,
    after_page_no: 2,
    sort_order: 0,
    block_type: "exercise",
    title: "变量规则随堂小测",
    knowledge_point_id: 11,
    knowledge_point_title: "变量与赋值",
    review_page_no: 2,
    questions: [
      {
        id: "q-var-1",
        title: "合法变量名判断",
        kind: "single_choice",
        prompt: "下列哪一项是合法的 Python 变量名？",
        options: ["user_name", "2fast", "class"],
        hints: ["变量名不能以数字开头，也不能使用关键字"],
        latest_attempt: null,
        attempt_count: 0,
        ever_correct: false,
      },
      {
        id: "q-var-2",
        title: "大小写敏感判断",
        kind: "boolean",
        prompt: "Python 中的变量名 count 和 Count 是同一个变量。",
        options: [],
        latest_attempt: null,
        attempt_count: 0,
        ever_correct: false,
      },
    ],
    progress: {
      total_questions: 2,
      answered_questions: 0,
      correct_questions: 0,
      completed: false,
      all_correct: false,
      has_wrong: false,
    },
    ...overrides,
  };
}

function createInsertedPayload(
  items: StudentInsertedPage[],
  materialId = 201,
): StudentInsertedPagesPayload {
  return {
    material_id: materialId,
    knowledge_segments: [
      {
        knowledge_point_id: 11,
        title: "变量与赋值",
        section: "1.1",
        pages: [2, 3],
        start_page: 2,
        end_page: 3,
      },
      {
        knowledge_point_id: 12,
        title: "条件分支",
        section: "1.2",
        pages: [4],
        start_page: 4,
        end_page: 4,
      },
    ],
    items,
  };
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
        /* Driven manually when needed */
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
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
    () => undefined,
  );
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

function setupDefaultFetch() {
  return vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/file")) {
        return new Response(null, {
          status: 206,
          headers: { "Content-Range": "bytes 0-0/2048" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

async function mountWorkspace(props: {
  materialId: number;
  chapterId?: number;
  initialPage?: number;
}) {
  const wrapper = mount(LessonWorkspace, {
    attachTo: document.body,
    props,
    global: { plugins: [pinia] },
  });
  mounted.push(wrapper);
  await vi.waitFor(async () => {
    await flushPromises();
    expect(wrapper.find(".pdf-reader").exists()).toBe(true);
    expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
  });
  await flushPromises();
  return wrapper;
}

describe("inline exercise living textbook flow", () => {
  it("merges slides and exercises in unified flow, keeps PDF canvas alive via v-show, isolates participation and degrades gracefully on 404", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage();
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      if (path.startsWith("/materials/999?")) return createMaterial(999) as never;
      if (path.startsWith("/materials/999/inserted-pages"))
        throw new ApiError(404, "Not Found");
      if (path.startsWith("/materials/999/narrations"))
        return { pages: [] } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const postSpy = vi
      .spyOn(api, "post")
      .mockResolvedValue({ id: "task-201" } as never);

    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 30 });

    // Slide 1 initially rendered
    const canvasElement = wrapper.get("canvas").element;
    expect(wrapper.get(".pdf-page-stage").isVisible()).toBe(true);
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);

    // Move to Slide 2
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get("#pdf-reading-position").text()).toContain("变量与赋值");
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");

    // Next item in unified flow after Slide 2 is Exercise 501
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    });
    expect(wrapper.get(".inline-exercise-card").text()).toContain(
      "变量规则随堂小测",
    );
    // Canvas stage is hidden via v-show (display: none), never unmounted or recreated
    expect(
      (wrapper.get(".pdf-page-stage").element as HTMLElement).style.display,
    ).toBe("none");
    expect(wrapper.get("canvas").element).toBe(canvasElement);
    expect(getDocument).toHaveBeenCalledTimes(1);

    // Participation reports only valid real slide page_ids (1001, 1002), never exercise IDs
    const participationPageIds = postSpy.mock.calls
      .filter(([path]) => String(path) === "/chapter-tasks/reading/heartbeat")
      .map(([, body]) => (body as { page_id?: number; visible: boolean }).page_id);
    expect(participationPageIds.every((id) => id === 1001 || id === 1002)).toBe(
      true,
    );
    expect(participationPageIds).not.toContain(501);

    // Return to Slide 2: exact same canvas instance restored immediately
    await wrapper.get('[aria-label="上一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(
      (wrapper.get(".pdf-page-stage").element as HTMLElement).style.display,
    ).not.toBe("none");
    expect(wrapper.get("canvas").element).toBe(canvasElement);

    // Switch to legacy material 999 whose /inserted-pages returns 404: degrades cleanly
    await wrapper.setProps({ materialId: 999 });
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.get(".pdf-reader").attributes("aria-busy")).toBe("false");
    });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("1");
  });

  it("auto-advances into inline exercise when slide narration ends, immediately pauses audio, and restores lecture stage on next slide", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      questions: [
        {
          id: "q-only",
          title: "单题速测",
          kind: "boolean",
          prompt: "Python 变量无需事先声明类型即可赋值。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "第一页讲解", audio: true, audio_seconds: 12 },
            { page_no: 2, text: "第二页变量讲解", audio: true, audio_seconds: 18 },
            { page_no: 3, text: "第三页赋值讲解", audio: true, audio_seconds: 20 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const blobSpy = vi
      .spyOn(api, "blob")
      .mockResolvedValue(new Blob(["audio-bytes"]));
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path.includes("/inserted-pages/501/submit")) {
        return {
          attempt: {
            id: "att-1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: 1,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const pauseSpy = vi.mocked(HTMLMediaElement.prototype.pause);
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Start playing narration on Slide 2
    const audio = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio.element, "paused", {
      configurable: true,
      value: true,
    });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    expect(playSpy).toHaveBeenCalledTimes(1);

    const pauseCallsBeforeEnded = pauseSpy.mock.calls.length;
    const blobCallsBeforeEnded = blobSpy.mock.calls.length;

    // Slide 2 audio finishes -> next in unified flow is Exercise 501!
    await audio.trigger("ended");
    await flushPromises();

    // Entered Exercise 501 and paused audio immediately without loading Slide 3 audio
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(pauseSpy.mock.calls.length).toBeGreaterThan(pauseCallsBeforeEnded);
    expect(
      (wrapper.get(".lecture-audio-engine").element as HTMLElement).style.display,
    ).toBe("none");
    expect(blobSpy).toHaveBeenCalledTimes(blobCallsBeforeEnded);

    // Answer the exercise and click "继续学习下一页 →"
    await wrapper.get('input[value="true"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();

    const continueBtn = wrapper.get(".inline-continue-next");
    expect(continueBtn.text()).toContain("继续学习下一页");
    await continueBtn.trigger("click");
    await flushPromises();

    // Now on Slide 3: exercise hidden, LectureStage visible again, narration auto-resumes because it was interrupted by Exercise 501!
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(
      (wrapper.get(".lecture-audio-engine").element as HTMLElement).style.display,
    ).not.toBe("none");
    expect(playSpy).toHaveBeenCalledTimes(2);
  });

  it("lets a teacher with demo pass continue past an unanswered inline exercise without submitting attempts", async () => {
    setupDefaultFetch();
    const session = useSession();
    session.user = { ...session.user!, town_preview: true };
    session.world = { ...session.world!, demo_pass: true };
    vi.spyOn(api, "get").mockImplementation(async (path) => {
      if (path.startsWith("/materials/201?")) return createMaterial() as never;
      if (path.includes("/inserted-pages"))
        return createInsertedPayload([createInsertedPage({ after_page_no: 1 })]) as never;
      if (path.includes("/narrations")) return { pages: [] } as never;
      return { available: true } as never;
    });
    const post = vi.spyOn(api, "post");
    const wrapper = await mountWorkspace({ materialId: 201 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").exists()).toBe(true);
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");
    expect(post.mock.calls.some(([path]) => path.includes("/submit") || path.includes("/attempt"))).toBe(false);
  });

  it("allows free forward navigation past incomplete inline exercises without required badges or gates, and marks skipped exercises as incomplete", async () => {
    setupDefaultFetch();
    const firstEx = createInsertedPage({
      id: 601,
      after_page_no: 1,
      title: "导言随堂检测",
    });
    const secondEx = createInsertedPage({
      id: 602,
      after_page_no: 3,
      title: "选答巩固练习",
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([firstEx, secondEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201 });

    // Advance from Slide 1 -> Exercise 601: no required badge, no gate notice, skip button available
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("导言随堂检测");
    expect(wrapper.find(".inline-exercise-required-badge").exists()).toBe(false);
    expect(wrapper.find(".inline-exercise-gate-notice").exists()).toBe(false);
    expect(wrapper.find(".inline-skip-next").exists()).toBe(true);

    // Clicking Next advances freely to Slide 2 without gate blocking
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");

    // Quick Jump outline jumps freely to Slide 3
    const outlineTab = wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!;
    await outlineTab.trigger("click");
    const slide3Btn = wrapper
      .findAll(".support-outline-slide-btn")
      .find((b) => b.text().includes("赋值语句"))!;
    await slide3Btn.trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");

    // Advance Slide 3 -> Exercise 602 and skip to Slide 4
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("选答巩固练习");
    await wrapper.get(".inline-skip-next").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");

    // Outline marks skipped exercises as incomplete ("未完成"), while bottom pagination stays free of LessonProgressBar
    expect(wrapper.find(".lesson-progress-bar").exists()).toBe(false);
    expect(
      wrapper.findAll(".support-outline-exercise-btn")[1]!.text(),
    ).toContain("未完成");
  });

  it("reuses idempotency_key on retry, regenerates on answer edit, displays explanation, and supports one-click review backtrack", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      questions: [
        {
          id: "q-fill-1",
          title: "关键字避让",
          kind: "single_choice",
          prompt: "以下哪个标识符可以作为合法变量名？",
          options: ["total_score", "1st_place", "def"],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const submittedPayloads: { answer: unknown; idempotency_key: string }[] = [];
    let shouldFailOnce = true;
    vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path.includes("/inserted-pages/501/submit")) {
        const payload = body as { answer: string; idempotency_key: string };
        submittedPayloads.push(payload);
        if (shouldFailOnce) {
          shouldFailOnce = false;
          throw new Error("网络波动，请稍后重试");
        }
        const correct = payload.answer === "total_score";
        return {
          attempt: {
            id: correct ? "att-2" : "att-1",
            attempt_no: correct ? 2 : 1,
            is_first_attempt: !correct,
            answer: payload.answer,
            is_correct: correct,
            status: correct ? "accepted" : "wrong_answer",
            feedback: {
              status: correct ? "accepted" : "wrong_answer",
              detail: correct ? "回答正确" : "再检查一下首字符规则",
              explanation: "Python 标识符不能以数字开头，也不能与 def 等关键字重名。",
            },
            created_at: "2026-12-01T00:00:00Z",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: correct ? 1 : 0,
            completed: true,
            all_correct: correct,
            has_wrong: !correct,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Enter Exercise 501
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    // Choose wrong answer "1st_place" and submit -> first attempt fails with network error
    await wrapper.get('input[value="1st_place"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-question-error").text()).toContain("网络波动");

    // Retry WITHOUT changing answer -> reuses exact same idempotency_key!
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();
    expect(submittedPayloads).toHaveLength(2);
    expect(submittedPayloads[1]!.idempotency_key).toBe(
      submittedPayloads[0]!.idempotency_key,
    );

    // Wrong feedback + explanation + review button rendered
    expect(wrapper.get(".inline-question-feedback").text()).toContain("回答错误");
    expect(wrapper.get(".inline-feedback-explanation").text()).toContain(
      "不能以数字开头",
    );
    const reviewBtn = wrapper.get(".inline-action-review");
    expect(reviewBtn.text()).toContain("回看对应知识点 PPT（第 2 页）");

    // Click review button -> jumps to Slide 2 and shows top backtrack banner!
    await reviewBtn.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");
    const banner = wrapper.get(".review-backtrack-banner");
    expect(banner.text()).toContain("正在回看知识点「变量与赋值」第 2 页");

    // One-click return to Exercise 501
    await banner.get(".review-backtrack-return").trigger("click");
    await flushPromises();
    expect(wrapper.find(".review-backtrack-banner").exists()).toBe(false);
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);

    // Edit answer to "total_score" -> generates a fresh idempotency_key and passes!
    await wrapper.get('input[value="total_score"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();
    expect(submittedPayloads).toHaveLength(3);
    expect(submittedPayloads[2]!.idempotency_key).not.toBe(
      submittedPayloads[1]!.idempotency_key,
    );
    expect(wrapper.get(".inline-question-feedback").text()).toContain("回答正确");
    expect(wrapper.find(".inline-continue-next").exists()).toBe(true);
  });

  it("opens assistant with prefilled draft and inline_exercise context on wrong answer with zero auto-send, sends context on manual submit, and cleans up on slide switch", async () => {
    const encoder = new TextEncoder();
    const sentMessages: { message: string; state: Record<string, unknown> }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/file")) {
        return new Response(null, {
          status: 206,
          headers: { "Content-Range": "bytes 0-0/2048" },
        });
      }
      if (url.includes("/api/assistant/sessions/sess-inline/messages")) {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        sentMessages.push(parsed);
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'event: meta\ndata: {"request_id":"req-1","revision":1}\n\nevent: token\ndata: {"text":"请观察第 2 页的变量首字符说明。"}\n\n',
                ),
              );
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const exercise = createInsertedPage({
      questions: [
        {
          id: "q-ask-1",
          title: "合法变量名判断",
          kind: "single_choice",
          prompt: "下列哪一项是合法的 Python 变量名？",
          options: ["user_name", "2fast"],
          latest_attempt: {
            id: "att-wrong",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "2fast",
            is_correct: false,
            status: "wrong_answer",
            feedback: {
              status: "wrong_answer",
              detail: "请结合课件重新思考",
            },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path === "/assistant/status")
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") return { id: "sess-inline" } as never;
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Navigate to Exercise 501
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    // Click "有疑问？向助教提问"
    await wrapper.get(".inline-action-ask").trigger("click");
    await flushPromises();

    // Switched to assistant tab, context chip visible, draft prefilled & focused
    const assistantTab = wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("图书管理员"))!;
    expect(assistantTab.attributes("aria-selected")).toBe("true");
    expect(wrapper.get(".assistant-context-chip").text()).toContain(
      "已关联错题：合法变量名判断（第 2 页）",
    );
    const textarea = wrapper.get(".assistant-composer textarea");
    expect((textarea.element as HTMLTextAreaElement).value).toContain(
      "随堂练习题有疑问",
    );
    expect((textarea.element as HTMLTextAreaElement).value).toContain("第 2 页");
    expect(document.activeElement).toBe(textarea.element);

    // STRICT RED LINE: ZERO automatic AI session or message requests before manual submit!
    expect(
      postSpy.mock.calls.filter(([p]) => p === "/assistant/sessions"),
    ).toHaveLength(0);
    expect(sentMessages).toHaveLength(0);
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).includes("/assistant/")),
    ).toHaveLength(0);

    // Student manually submits the question -> state carries inline_exercise + page_no
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.state).toEqual({
      material_id: 201,
      page_no: 2,
      inline_exercise: {
        chapter_id: 30,
        inserted_page_id: 501,
        question_id: "q-ask-1",
      },
    });
    expect(wrapper.get(".chat-history").text()).toContain(
      "请观察第 2 页的变量首字符说明。",
    );

    // Switch back to a normal PPT slide -> inline_exercise context is automatically cleared!
    await wrapper.get('[aria-label="上一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".assistant-context-chip").exists()).toBe(false);

    await textarea.setValue("这一页还有什么注意点？");
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[1]!.state.inline_exercise).toBeUndefined();
    expect(sentMessages[1]!.state.page_no).toBe(2);
  });

  it("renders structured knowledge-point outline and segmented progress bar states with click navigation", async () => {
    setupDefaultFetch();
    const exCorrect = createInsertedPage({
      id: 701,
      after_page_no: 2,
      title: "变量随堂练（已掌握）",
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      required: true,
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 1,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });
    const exWrong = createInsertedPage({
      id: 702,
      after_page_no: 4,
      title: "分支随堂练（有错题）",
      knowledge_point_id: 12,
      knowledge_point_title: "条件分支",
      required: false,
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exCorrect, exWrong]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "导言", audio: true, audio_seconds: 15 },
            { page_no: 2, text: "变量", audio: true, audio_seconds: 25 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201 });

    // Unified bottom player bar replaces old pdf-pagination and LessonProgressBar
    expect(wrapper.find(".pdf-pagination").exists()).toBe(false);
    expect(wrapper.find(".lesson-player-bar").exists()).toBe(true);
    expect(wrapper.find(".lesson-progress-segment").exists()).toBe(false);

    // Open Quick Jump structured outline
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const outlineGroups = wrapper.findAll(".support-outline-group");
    expect(outlineGroups).toHaveLength(3);
    expect(outlineGroups[0]!.text()).toContain("导言 / 课件页");
    expect(outlineGroups[1]!.text()).toContain("变量与赋值");
    expect(outlineGroups[1]!.text()).toContain("第 2–3 页");
    expect(outlineGroups[2]!.text()).toContain("条件分支");

    const stateBadges = wrapper.findAll(".support-outline-state-badge");
    expect(stateBadges.map((b) => b.text())).toEqual(["已答对", "待重做"]);

    // Click exercise row 702 in Quick Jump -> jumps directly to Exercise 702
    const exerciseRows = wrapper.findAll(".support-outline-exercise-btn");
    expect(exerciseRows).toHaveLength(2);
    await exerciseRows[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain(
      "分支随堂练（有错题）",
    );
    expect(wrapper.get("#pdf-reading-position").text()).toContain("随堂练习");
    expect(wrapper.get("#pdf-reading-position").text()).toContain("条件分支");

    // Timestamp rendered on narrated Slide 2 (starts at 00:15)
    expect(outlineGroups[1]!.text()).toContain("00:15");

    // Click Slide 3 in structured outline -> jumps directly to Slide 3
    const slide3Row = outlineGroups[1]!
      .findAll(".support-outline-slide-btn")
      .find((b) => b.text().includes("赋值语句"))!;
    await slide3Row.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
  });

  it("attributes delayed submission receipts strictly to their inserted_page_id and never unlocks another required exercise", async () => {
    setupDefaultFetch();
    const optionalEx = createInsertedPage({
      id: 501,
      after_page_no: 1,
      title: "选答热身练习",
      required: false,
      questions: [
        {
          id: "q-shared",
          title: "热身判断",
          kind: "boolean",
          prompt: "Python 大小写敏感。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });
    const requiredEx = createInsertedPage({
      id: 502,
      after_page_no: 2,
      title: "必答核心门禁",
      required: true,
      questions: [
        {
          id: "q-shared",
          title: "核心变量规则",
          kind: "boolean",
          prompt: "变量名可以以数字开头。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([optionalEx, requiredEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    let resolveEx501Submit!: (value: SubmitInsertedPageResult) => void;
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path.includes("/inserted-pages/501/submit")) {
        return new Promise<SubmitInsertedPageResult>((resolve) => {
          resolveEx501Submit = resolve;
        }) as never;
      }
      if (path.includes("/inserted-pages/502/submit")) {
        // Tampered/mismatched inserted_page_id should never unlock 502
        return {
          attempt: {
            id: "att-mismatch",
            attempt_no: 1,
            is_first_attempt: true,
            answer: false,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
            inserted_page_id: 999,
            question_id: "q-shared",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: 1,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201 });

    // Enter Optional Exercise 501 (after Slide 1) and start submitting
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("选答热身练习");

    await wrapper.get('input[value="true"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();

    // Switch directly to Required Exercise 502 via Quick Jump outline BEFORE 501's submit resolves
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const exerciseRows = wrapper.findAll(".support-outline-exercise-btn");
    expect(exerciseRows).toHaveLength(2);
    await exerciseRows[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答核心门禁");
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "0 / 1 题已完成",
    );

    // Delayed receipt for Exercise 501 arrives now while Required Exercise 502 is active!
    resolveEx501Submit({
      attempt: {
        id: "att-501",
        attempt_no: 1,
        is_first_attempt: true,
        answer: true,
        is_correct: true,
        status: "accepted",
        feedback: { status: "accepted", detail: "回答正确" },
        created_at: "2026-12-01T00:00:00Z",
        inserted_page_id: 501,
        question_id: "q-shared",
      },
      review_page_no: 1,
      knowledge_point_id: null,
      knowledge_point_title: null,
      page_progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 1,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });
    await flushPromises();

    // Exercise 502 MUST remain incomplete!
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答核心门禁");
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "0 / 1 题已完成",
    );
    expect(wrapper.find(".inline-continue-next").exists()).toBe(false);

    // Meanwhile Exercise 501 WAS accurately updated to "correct"
    const updatedBadges = wrapper.findAll(".support-outline-state-badge");
    expect(updatedBadges[0]!.attributes("data-state")).toBe("correct");
    expect(updatedBadges[1]!.attributes("data-state")).toBe("unanswered");

    // Also verify a mismatched receipt on 502 is rejected and does not unlock 502
    await wrapper.get('input[value="false"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-question-error").text()).toContain("不一致");
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "0 / 1 题已完成",
    );
  });

  it("shows explicit error and retry bar on 503 without silently bypassing gates, and auto-calibrates when inserted-pages arrives late", async () => {
    setupDefaultFetch();
    const requiredEx = createInsertedPage({
      id: 601,
      after_page_no: 1,
      title: "必答导言门禁",
      required: true,
    });

    let fail503 = true;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages")) {
        if (fail503) {
          throw new ApiError(503, "随堂练习服务暂不可用");
        }
        return createInsertedPayload([requiredEx]) as never;
      }
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    // Open with initialPage: 3 while /inserted-pages returns 503
    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 3 });

    const errorBanner = wrapper.get(".inserted-pages-error-banner");
    expect(errorBanner.attributes("role")).toBe("alert");
    expect(errorBanner.text()).toContain("随堂练习服务暂不可用");
    const retryBtn = errorBanner.get(".inserted-pages-retry-btn");
    expect(retryBtn.text()).toContain("重试加载随堂练习");

    // Student is held safely at Slide 1 and cannot advance past potential gate
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("1");
    expect(
      wrapper.get('[aria-label="下一页"]').attributes("disabled"),
    ).toBeDefined();
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("1");

    // Retry succeeds -> error banner clears and target Slide 3 restores cleanly (no gate block!)
    fail503 = false;
    await retryBtn.trigger("click");
    await flushPromises();

    expect(wrapper.find(".inserted-pages-error-banner").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(wrapper.find(".inline-exercise-gate-notice").exists()).toBe(false);

    wrapper.unmount();
    mounted.pop();

    // Part B: Late-arriving /inserted-pages response defers restored position and pauses participation sampling until hydrated
    vi.useFakeTimers();
    try {
      const session = useSession();
      session.taskChapters = [
        makeTaskChapter({
          id: 30,
          title: "第一章",
          order_index: 1,
          completed: false,
          tasks: [
            makeChapterTask({
              id: "reading:30:201",
              material_id: 201,
              title: "Python 变量与分支课件",
              kind: "reading",
              required: true,
              completed: false,
              current: 0,
              total: 4,
              unit: "页",
              visited_pages: [],
              visited_page_ids: [],
            }),
          ],
        }),
      ];
      sessionStorage.clear();
      sessionStorage.setItem("read:9:4:material-201", "2");
      sessionStorage.setItem("read:9:4:material-201:pdf", "3");

      let resolveLateInserted!: (payload: StudentInsertedPagesPayload) => void;
      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages")) {
          return new Promise<StudentInsertedPagesPayload>((resolve) => {
            resolveLateInserted = resolve;
          }) as never;
        }
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/assistant/status"))
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });
      const postSpy = vi
        .spyOn(api, "post")
        .mockResolvedValue({ id: "reading:30:201", material_id: 201 } as never);

      const lateWrapper = mount(LessonWorkspace, {
        attachTo: document.body,
        props: { materialId: 201, chapterId: 30 },
        global: { plugins: [pinia] },
      });
      mounted.push(lateWrapper);
      await flushPromises();
      await vi.advanceTimersByTimeAsync(2500);
      await flushPromises();

      // While /inserted-pages is still loading:
      // 1) Restored Slide 3 is deferred safely at Slide 1
      // 2) Forward navigation is disabled until hydrated
      // 3) ZERO participation heartbeats are emitted prematurely
      expect(lateWrapper.get(".lpb-page-jump-pill strong").text()).toBe("1");
      expect(
        lateWrapper.get('[aria-label="下一页"]').attributes("disabled"),
      ).toBeDefined();
      const participationCallsBeforeGate = postSpy.mock.calls.filter(([path]) =>
        String(path) === "/chapter-tasks/reading/heartbeat",
      );
      expect(participationCallsBeforeGate).toHaveLength(0);

      // Late response arrives -> deferred Slide 3 is restored and sampled!
      resolveLateInserted(createInsertedPayload([requiredEx]));
      await flushPromises();
      await vi.advanceTimersByTimeAsync(2000);
      await flushPromises();

      expect(lateWrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
      const restoredHeartbeats = postSpy.mock.calls
        .filter(([path]) => String(path) === "/chapter-tasks/reading/heartbeat")
        .map(([, body]) => (body as { page_id?: number }).page_id);
      expect(restoredHeartbeats).toContain(1003);

      lateWrapper.unmount();
      mounted.pop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports saved position restore, citations, and review_page_no backtracks freely without gate blocking", async () => {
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
        if (url.includes("/api/assistant/sessions/sess-cite/messages")) {
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-cite","revision":1}\n\nevent: token\ndata: {"text":"请参考第4页。"}\n\nevent: references\ndata: {"items":[{"material_id":201,"page_no":4,"title":"Python 变量与分支课件"}]}\n\n',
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

    const inlineEx = createInsertedPage({
      id: 601,
      after_page_no: 1,
      review_page_no: 3,
      title: "导言随堂练习",
      questions: [
        {
          id: "q-gate-1",
          title: "导言第一题",
          kind: "single_choice",
          prompt: "请选择正确项",
          options: ["A", "B"],
          latest_attempt: {
            id: "att-w1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "B",
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "回答错误" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([inlineEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path === "/assistant/status")
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") return { id: "sess-cite" } as never;
      return { id: "ok" } as never;
    });

    // 1) Saved local position at Slide 4 restores directly
    sessionStorage.setItem("read:9:4:material-201", "3");
    sessionStorage.setItem("read:9:4:material-201:pdf", "4");

    const wrapper = await mountWorkspace({ materialId: 201 });
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");
    expect(wrapper.find(".inline-exercise-gate-notice").exists()).toBe(false);

    // 2) Entering Exercise 601 and clicking review_page_no jumps to Slide 3 with backtrack banner
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    await wrapper.get(".support-outline-exercise-btn").trigger("click");
    await flushPromises();
    await wrapper.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(wrapper.get(".review-backtrack-banner").text()).toContain(
      "返回刚才的练习页重做",
    );

    // 3) Clicking assistant citation to Slide 4 jumps directly to Slide 4
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("图书管理员"))!
      .trigger("click");
    await wrapper.get(".assistant-composer textarea").setValue("第4页讲了什么？");
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();

    await wrapper.get(".assistant-references summary").trigger("click");
    await wrapper.get(".citation").trigger("click");
    await flushPromises();

    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");
    expect(wrapper.find(".inline-exercise-gate-notice").exists()).toBe(false);
  });

  it("deterministically recomputes page progress on idempotent replay or out-of-order receipts without regressing 2/2 or inflating attempt_count", async () => {
    setupDefaultFetch();
    const session = useSession();
    session.taskChapters = [makeTaskChapter({ id: 30, title: "第一章", order_index: 1, tasks: [
      makeChapterTask({ id: "reading:30:201", title: "课件", material_id: 201, kind: "reading", stars: 0 }),
    ] })];
    vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);
    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 2,
      required: true,
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    let q1Submits = 0;
    vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path.includes("/inserted-pages/501/submit")) {
        const req = body as { question_id: string; answer: string | boolean };
        if (req.question_id === "q-var-1") {
          q1Submits += 1;
          // Both initial submit and idempotent replay return the cached 1/2 snapshot!
          return {
            inline_exercise_answered: 1,
            inline_exercise_correct: 1,
            chapter_stars_earned: 1,
            reading_stars: 1,
            attempt: {
              id: "att-q1-1",
              attempt_no: 1,
              is_first_attempt: true,
              answer: req.answer,
              is_correct: true,
              status: "accepted",
              feedback: { status: "accepted", detail: "回答正确" },
              created_at: "2026-12-01T00:00:00Z",
              inserted_page_id: 501,
              question_id: "q-var-1",
            },
            review_page_no: 2,
            knowledge_point_id: 11,
            knowledge_point_title: "变量与赋值",
            page_progress: {
              total_questions: 2,
              answered_questions: 1,
              correct_questions: 1,
              completed: false,
              all_correct: false,
              has_wrong: false,
            },
          } satisfies SubmitInsertedPageResult as never;
        }
        return {
          inline_exercise_answered: 2,
          inline_exercise_correct: 2,
          chapter_stars_earned: 3,
          reading_stars: 3,
          attempt: {
            id: "att-q2-1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: req.answer,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:01Z",
            inserted_page_id: 501,
            question_id: "q-var-2",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 2,
            answered_questions: 2,
            correct_questions: 2,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    // Single-question stage renders only Question 1 initially
    expect(wrapper.findAll(".inline-question-item")).toHaveLength(1);
    await wrapper.get('input[value="user_name"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "1 / 2 题已完成",
    );

    // Switch to Question 2 via horizontal switcher button
    await wrapper.get(".inline-question-next").trigger("click");
    await flushPromises();
    await wrapper.get('input[value="false"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "2 / 2 题已完成",
    );
    expect(wrapper.find(".inline-continue-next").exists()).toBe(true);

    // Switch back to Question 1 and re-submit q-var-1 with the SAME answer -> backend replays cached 1/2 page_progress!
    await wrapper.get(".inline-question-prev").trigger("click");
    await flushPromises();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(q1Submits).toBe(2);
    expect(session.taskChapters[0]!.tasks[0]).toMatchObject({ stars: 3, inline_exercise_answered: 2, inline_exercise_correct: 2 });
    expect(session.taskChapters[0]!.earned_stars).toBe(3);

    // Must NOT regress from 2/2 to 1/2, must keep continue button unlocked, and attempt_count must remain 1!
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "2 / 2 题已完成",
    );
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "全部答对",
    );
    expect(wrapper.find(".inline-continue-next").exists()).toBe(true);
    const cardPage = wrapper
      .getComponent({ name: "InlineExerciseCard" })
      .props("page") as StudentInsertedPage;
    expect(cardPage.questions[0]!.attempt_count).toBe(1);
  });

  it("restores active inline exercise page, unsubmitted drafts, and sparse PDF pages across refresh", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 2,
      title: "草稿恢复小测",
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("草稿恢复小测");

    // Enter unsubmitted answers on both questions across single-question pages
    expect(wrapper.findAll(".inline-question-item")).toHaveLength(1);
    await wrapper.get('input[value="2fast"]').setValue();
    await wrapper.get(".inline-question-next").trigger("click");
    await flushPromises();
    await wrapper.get('input[value="false"]').setValue();
    await flushPromises();

    expect(sessionStorage.getItem("read:9:4:material-201:insertedPage")).toBe(
      "501",
    );
    expect(sessionStorage.getItem("read:9:4:material-201:draft:30:501")).toContain(
      "2fast",
    );

    // Simulate page refresh (unmount + remount without initialPage)
    wrapper.unmount();
    mounted.pop();

    const restoredWrapper = await mountWorkspace({ materialId: 201 });
    expect(restoredWrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(restoredWrapper.get(".inline-exercise-card").text()).toContain(
      "草稿恢复小测",
    );
    expect(
      (restoredWrapper.get('input[value="2fast"]').element as HTMLInputElement)
        .checked,
    ).toBe(true);
    await restoredWrapper.get(".inline-question-next").trigger("click");
    await flushPromises();
    expect(
      (restoredWrapper.get('input[value="false"]').element as HTMLInputElement)
        .checked,
    ).toBe(true);

    restoredWrapper.unmount();
    mounted.pop();

    // Part B: Sparse PDF metadata [1, 3] with 3 actual PDF pages restores page 2 cleanly
    sessionStorage.clear();
    pdfDocMock.numPages = 3;
    sessionStorage.setItem("read:9:4:material-305:pdf", "2");
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/305?")) {
        return {
          id: 305,
          title: "稀疏元数据课件",
          kind: "pdf",
          status: "ready",
          media_url: "/materials/305/file",
          pages: [
            { id: 3001, page_no: 1, title: "第一页", text: "" },
            { id: 3003, page_no: 3, title: "第三页", text: "" },
          ],
        } as never;
      }
      if (path.startsWith("/materials/305/inserted-pages"))
        return { material_id: 305, knowledge_segments: [], items: [] } as never;
      if (path.startsWith("/materials/305/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const sparseWrapper = await mountWorkspace({ materialId: 305 });
    expect(sparseWrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");
  });

  it("matches non-contiguous knowledge segment pages [1, 3] strictly without swallowing page 2", async () => {
    setupDefaultFetch();
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages")) {
        return {
          material_id: 201,
          knowledge_segments: [
            {
              knowledge_point_id: 21,
              title: "首尾跳跃知识点",
              section: "2.1",
              pages: [1, 3],
              start_page: 1,
              end_page: 3,
            },
          ],
          items: [],
        } satisfies StudentInsertedPagesPayload as never;
      }
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201 });

    // Page 1 belongs to "首尾跳跃知识点"
    expect(wrapper.get("#pdf-reading-position").text()).toContain("首尾跳跃知识点");

    // Page 2 MUST NOT be swallowed into "首尾跳跃知识点"
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");
    expect(wrapper.get("#pdf-reading-position").text()).not.toContain(
      "首尾跳跃知识点",
    );

    // Page 3 belongs to "首尾跳跃知识点"
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(wrapper.get("#pdf-reading-position").text()).toContain("首尾跳跃知识点");

    // Outline separates middle unassigned Page 2 into "章节过渡" and trailing Page 4 into "小结 / 结语"
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const groups = wrapper.findAll(".support-outline-group");
    expect(groups.map((g) => g.get(".support-outline-group-title").text())).toEqual([
      "首尾跳跃知识点",
      "章节过渡",
      "首尾跳跃知识点",
      "小结 / 结语",
    ]);
  });

  it("preserves existing student-typed assistant draft when clicking ask-assistant from a wrong question", async () => {
    const encoder = new TextEncoder();
    const sentPayloads: { message: string; state: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/file")) {
          return new Response(null, {
            status: 206,
            headers: { "Content-Range": "bytes 0-0/2048" },
          });
        }
        if (url.includes("/api/assistant/sessions/sess-keep/messages")) {
          sentPayloads.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-k","revision":1}\n\nevent: token\ndata: {"text":"收到你的草稿提问。"}\n\n',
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

    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 2,
      questions: [
        {
          id: "q-keep-draft",
          title: "标识符首字符",
          kind: "single_choice",
          prompt: "请选择合法变量名",
          options: ["_val", "9val"],
          latest_attempt: {
            id: "att-w",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "9val",
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "回答错误" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path === "/assistant/status")
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") return { id: "sess-keep" } as never;
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Student pre-types a custom draft in the assistant panel
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("图书管理员"))!
      .trigger("click");
    const textarea = wrapper.get(".assistant-composer textarea");
    await textarea.setValue("我自己写了一半的问题：为什么 9val 不合法？");

    // Navigate to Exercise 501 and click "有疑问？向助教提问"
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    await wrapper.get(".inline-action-ask").trigger("click");
    await flushPromises();

    // Student's custom draft MUST be preserved, context chip attached, and textarea focused!
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      "我自己写了一半的问题：为什么 9val 不合法？",
    );
    expect(wrapper.get(".assistant-context-chip").text()).toContain(
      "已关联错题：标识符首字符（第 2 页）",
    );
    expect(document.activeElement).toBe(textarea.element);

    // Submitting sends preserved custom draft + linked inline_exercise context
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.message).toBe(
      "我自己写了一半的问题：为什么 9val 不合法？",
    );
    expect(sentPayloads[0]!.state.inline_exercise).toEqual({
      chapter_id: 30,
      inserted_page_id: 501,
      question_id: "q-keep-draft",
    });
  });

  it("displays '作答中' for partially answered exercises and scrolls/focuses the exact wrong question when returning from review", async () => {
    setupDefaultFetch();
    const scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 2,
      review_page_no: 2,
      questions: [
        {
          id: "q-part-1",
          title: "第一题已答对",
          kind: "single_choice",
          prompt: "请选择 user_name",
          options: ["user_name", "2fast"],
          latest_attempt: {
            id: "att-p1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "user_name",
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: true,
        },
        {
          id: "q-part-2",
          title: "第二题待作答",
          kind: "boolean",
          prompt: "count 与 Count 相同。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 2,
        answered_questions: 1,
        correct_questions: 1,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path.includes("/inserted-pages/501/submit")) {
        return {
          attempt: {
            id: "att-p2-wrong",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "区分大小写" },
            created_at: "2026-12-01T00:00:02Z",
            inserted_page_id: 501,
            question_id: "q-part-2",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 2,
            answered_questions: 2,
            correct_questions: 1,
            completed: true,
            all_correct: false,
            has_wrong: true,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // 1/2 answered without wrong -> state is "in_progress" ("作答中"), NOT "未作答"
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const badge = wrapper.get(".support-outline-state-badge");
    expect(badge.attributes("data-state")).toBe("in_progress");
    expect(badge.text()).toBe("作答中");

    // Enter Exercise 501, verify pagination position shows （作答中） and only 1 question is rendered at once
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get("#pdf-reading-position").text()).toContain("（作答中）");
    expect(wrapper.findAll(".inline-question-item")).toHaveLength(1);
    expect(
      wrapper.get(".inline-question-item").attributes("data-question-id"),
    ).toBe("q-part-1");

    // Switch to Question 2 ("q-part-2"), submit wrong answer, click review, then return to exercise
    const pills = wrapper.findAll(".inline-question-pill");
    expect(pills).toHaveLength(2);
    expect(pills[0]!.attributes("data-q-state")).toBe("correct");
    expect(pills[1]!.attributes("data-q-state")).toBe("unanswered");
    await pills[1]!.trigger("click");
    await flushPromises();

    const q2Before = wrapper.get('[data-question-id="q-part-2"]');
    await q2Before.get('input[value="true"]').setValue();
    await q2Before.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(
      wrapper.findAll(".inline-question-pill")[1]!.attributes("data-q-state"),
    ).toBe("wrong");

    scrollIntoViewMock.mockClear();
    await q2Before.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.find(".review-backtrack-banner").exists()).toBe(true);

    await wrapper.get(".review-backtrack-return").trigger("click");
    await flushPromises();

    // Automatically switched straight to Question 2 index (not reset to Question 1!)
    expect(wrapper.findAll(".inline-question-item")).toHaveLength(1);
    expect(
      wrapper.findAll(".inline-question-pill")[1]!.attributes("aria-current"),
    ).toBe("step");
    const q2After = wrapper.get('[data-question-id="q-part-2"]');
    expect(q2After.classes()).toContain("is-focused-target");
    expect(q2After.attributes("data-focused-question")).toBe("true");
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewMock.mock.instances[0]).toBe(q2After.element);
    expect(q2After.element.contains(document.activeElement)).toBe(true);
  });

  it("activates participation when async taskChapters resolves, confirms slide 4 at 1.2s dwell, and syncs ChapterGoals + Quick Jump visited badges", async () => {
    vi.useFakeTimers();
    try {
      setupDefaultFetch();
      const session = useSession();
      // Start with empty taskChapters and NO chapterId prop!
      session.taskChapters = [];

      const exercise = createInsertedPage({
        id: 501,
        after_page_no: 2,
        required: false,
      });

      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?"))
          return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages"))
          return createInsertedPayload([exercise]) as never;
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/assistant/status"))
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });

      const pageNoByPageId: Record<number, number> = {
        1001: 1,
        1002: 2,
        1003: 3,
        1004: 4,
      };
      const serverVisited = new Set<number>([1, 2]);
      let lastServerPageId: number | undefined;
      let lastServerVisible = false;
      let lastServerTimestamp = 0;

      const postSpy = vi
        .spyOn(api, "post")
        .mockImplementation(async (path: string, body: unknown) => {
          if (path === "/chapter-tasks/reading/heartbeat") {
            const now = Date.now();
            const hb = body as { page_id?: number; visible: boolean };
            const elapsed = (now - lastServerTimestamp) / 1000;
            if (
              lastServerVisible &&
              lastServerPageId !== undefined &&
              elapsed >= 1
            ) {
              const pNo = pageNoByPageId[lastServerPageId];
              if (pNo) serverVisited.add(pNo);
            }
            lastServerPageId = hb.page_id;
            lastServerVisible = hb.visible;
            lastServerTimestamp = now;
            const visited_pages = [...serverVisited].sort((a, b) => a - b);
            return {
              id: "reading:30:201",
              material_id: 201,
              title: "Python 变量与分支课件",
              kind: "reading",
              required: true,
              rule: { scope: "all" },
              completed: visited_pages.length >= 4,
              locked: false,
              lock_reason: null,
              current: visited_pages.length,
              total: 4,
              unit: "页",
              visited_pages,
              visited_page_ids: visited_pages.map((p) => 1000 + p),
            } as never;
          }
          return { id: "ok" } as never;
        });

      const wrapper = mount(LessonWorkspace, {
        attachTo: document.body,
        props: { materialId: 201 }, // chapterId omitted!
        global: { plugins: [pinia] },
      });
      mounted.push(wrapper);
      await flushPromises();

      // Before taskChapters loads, no participation call yet
      expect(
        postSpy.mock.calls.filter(([p]) => String(p) === "/chapter-tasks/reading/heartbeat"),
      ).toHaveLength(0);

      // Async taskChapters arrives with pages [1, 2] already visited!
      session.taskChapters = [
        makeTaskChapter({
          id: 30,
          title: "第一章 变量与分支",
          order_index: 1,
          completed: false,
          tasks: [
            makeChapterTask({
              id: "reading:30:201",
              material_id: 201,
              title: "Python 变量与分支课件",
              kind: "reading",
              required: true,
              rule: { scope: "all" },
              completed: false,
              current: 2,
              total: 4,
              unit: "页",
              visited_pages: [1, 2],
              visited_page_ids: [1001, 1002],
            }),
          ],
        }),
      ];
      await flushPromises();

      // Immediately activated participation for chapter 30, material 201!
      expect(
        postSpy.mock.calls.filter(([p, body]) => {
          const b = body as { chapter_id?: number; material_id?: number };
          return (
            String(p) === "/chapter-tasks/reading/heartbeat" &&
            b.chapter_id === 30 &&
            b.material_id === 201
          );
        }).length,
      ).toBeGreaterThanOrEqual(1);

      // Refactored ChapterGoals shows concise header, star rating, inline requirement, and KP read statuses!
      const goalsNav = wrapper.get(".activity-reading-goals");
      expect(goalsNav.find("details").exists()).toBe(false);
      expect(goalsNav.text()).toContain("主线课件");
      expect(goalsNav.text()).toContain("范围：整份阅读");
      const kpItems = goalsNav.findAll(".chapter-goal-kp-item");
      expect(kpItems).toHaveLength(2);
      // KP 11 covers pages [2, 3]; visited_pages is [1, 2] -> "已看 1/2 页"
      expect(kpItems[0]!.text()).toContain("变量与赋值");
      expect(kpItems[0]!.text()).toContain("已看 1/2 页");
      // KP 12 covers page [4]; visited_pages is [1, 2] -> "未看"
      expect(kpItems[1]!.text()).toContain("条件分支");
      expect(kpItems[1]!.text()).toContain("未看");

      // Click KP 12 ("条件分支") in ChapterGoals -> switches to Quick Jump tab & highlights KP 12 group!
      await kpItems[1]!.trigger("click");
      await flushPromises();
      const outlineTab = wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("快速跳转"))!;
      expect(outlineTab.attributes("aria-selected")).toBe("true");
      const kp12Group = wrapper.get('.support-outline-group[data-kp-id="12"]');
      expect(kp12Group.attributes("data-highlighted")).toBe("true");

      // Quick Jump clearly labels pages 1 & 2 as "已看" and pages 3 & 4 as "未看"
      const readBadgesBefore = wrapper.findAll(".support-outline-read-state");
      expect(readBadgesBefore.map((b) => b.text())).toEqual([
        "已看",
        "已看",
        "未看",
        "未看",
      ]);

      // Jump to Slide 3, stay 1.2s -> Slide 3 confirmed!
      const slideBtns = wrapper.findAll(".support-outline-slide-btn");
      await slideBtns[2]!.trigger("click");
      await flushPromises();
      await vi.advanceTimersByTimeAsync(1200);
      await flushPromises();
      expect(session.taskChapters[0]!.tasks[0]!.visited_pages).toEqual([
        1, 2, 3,
      ]);

      // Jump to Slide 4 (last slide!) and stay 1.2s (< 5s!) -> 1200ms confirmation heartbeat records Slide 4 immediately!
      await wrapper
        .findAll(".support-outline-slide-btn")[3]!
        .trigger("click");
      await flushPromises();
      await vi.advanceTimersByTimeAsync(1200);
      await flushPromises();

      expect(session.taskChapters[0]!.tasks[0]!.visited_pages).toEqual([
        1, 2, 3, 4,
      ]);
      expect(session.taskChapters[0]!.tasks[0]!.completed).toBe(true);
      expect(wrapper.findAll(".support-outline-read-state").map((b) => b.text())).toEqual([
        "已看",
        "已看",
        "已看",
        "已看",
      ]);

      // Switch back to Learning Goals tab -> both KPs are "已看完" and chapter summary shows "必读 1 / 1 份 · 已完成"!
      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("学习目标"))!
        .trigger("click");
      expect(wrapper.get(".activity-reading-goals").text()).toContain(
        "主线课件",
      );
      expect(
        wrapper.findAll(".chapter-goal-kp-read-badge").map((b) => b.text()),
      ).toEqual(["已看完", "已看完"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-skips already-completed inline exercises during continuous narration playback while still pausing at incomplete exercises and stopping on trailing summary", async () => {
    setupDefaultFetch();
    const completedEx = createInsertedPage({
      id: 501,
      after_page_no: 1,
      title: "导言已做练习",
      questions: [
        {
          id: "q-done-1",
          title: "导言题",
          kind: "boolean",
          prompt: "Python 简洁易读。",
          options: [],
          latest_attempt: {
            id: "att-d1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: true,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 1,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });
    const incompleteEx = createInsertedPage({
      id: 502,
      after_page_no: 2,
      title: "变量未做练习",
      questions: [
        {
          id: "q-todo-1",
          title: "变量题",
          kind: "boolean",
          prompt: "变量名区分大小写。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([completedEx, incompleteEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "第一页讲解", audio: true, audio_seconds: 10 },
            { page_no: 2, text: "第二页讲解", audio: true, audio_seconds: 12 },
            { page_no: 3, text: "第三页讲解", audio: true, audio_seconds: 14 },
            { page_no: 4, text: "第四页讲解", audio: true, audio_seconds: 16 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["audio-bytes"]));

    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    const pauseSpy = vi.mocked(HTMLMediaElement.prototype.pause);

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 1 });

    // Start narration on Slide 1
    const audio1 = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio1.element, "paused", {
      configurable: true,
      value: true,
    });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Slide 1 audio ends -> Ex 501 (completed: true) is AUTOMATICALLY SKIPPED -> lands directly on Slide 2 and resumes audio!
    await audio1.trigger("ended");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");

    // Simulate browser firing canplay on Slide 2's loaded <audio>
    await wrapper.get(".lecture-audio-engine audio").trigger("canplay");
    expect(playSpy).toHaveBeenCalledTimes(2);

    // Slide 2 audio ends -> Ex 502 (completed: false) IS entered and audio pauses!
    const pauseCountBeforeEx502 = pauseSpy.mock.calls.length;
    await wrapper.get(".lecture-audio-engine audio").trigger("ended");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(wrapper.get(".inline-exercise-card").text()).toContain("变量未做练习");
    expect(pauseSpy.mock.calls.length).toBeGreaterThan(pauseCountBeforeEx502);

    // Manual Previous/Next buttons STILL enter completed Ex 501 normally for reviewing explanations!
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Slide 2
    await flushPromises();
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Completed Ex 501!
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(wrapper.get(".inline-exercise-card").text()).toContain("导言已做练习");

    // Jump to Slide 4 (last slide), start audio, and let it finish -> enters trailing LessonSummaryCard and naturally stops audio!
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    await wrapper.findAll(".support-outline-slide-btn")[3]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");

    const audio4 = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio4.element, "paused", {
      configurable: true,
      value: true,
    });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    const pauseBeforeSummary = pauseSpy.mock.calls.length;
    await audio4.trigger("ended");
    await flushPromises();

    expect(wrapper.find(".lesson-summary-card").exists()).toBe(true);
    expect(wrapper.get("#pdf-reading-position").text()).toContain("本节观看总结");
    expect(pauseSpy.mock.calls.length).toBeGreaterThan(pauseBeforeSummary);
    expect(
      (wrapper.get(".lecture-audio-engine").element as HTMLElement).style.display,
    ).toBe("none");
  });

  it("renders end-of-lesson summary page with weak knowledge point diagnostics, one-click PPT review / exercise redo, and full mastery state", async () => {
    setupDefaultFetch();
    const session = useSession();
    session.taskChapters = [
      makeTaskChapter({
        id: 30,
        title: "第一章",
        order_index: 1,
        completed: false,
        tasks: [
          makeChapterTask({
            id: "reading:30:201",
            material_id: 201,
            title: "Python 变量与分支课件",
            kind: "reading",
            required: true,
            completed: false,
            current: 3,
            total: 4,
            unit: "页",
            visited_pages: [1, 2, 3],
          }),
        ],
      }),
    ];

    // Ex 801 (KP 11): Question 1 corrected on 2nd attempt (first attempt wrong!), Question 2 currently wrong!
    const exWeakKp11 = createInsertedPage({
      id: 801,
      after_page_no: 2,
      review_page_no: 2,
      title: "变量随堂测",
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      questions: [
        {
          id: "q-corr-1",
          title: "已订正变量题",
          kind: "boolean",
          prompt: "变量无需声明类型。",
          options: [],
          latest_attempt: {
            id: "att-c2",
            attempt_no: 2,
            is_first_attempt: false,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 2,
          ever_correct: true,
          first_attempt_correct: false,
          had_wrong_attempt: true,
        },
        {
          id: "q-wrong-2",
          title: "待重做大小写题",
          kind: "boolean",
          prompt: "count 与 Count 相同。",
          options: [],
          latest_attempt: {
            id: "att-w1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "回答错误" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 2,
        answered_questions: 2,
        correct_questions: 1,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    // Ex 802 (KP 12): Unanswered optional exercise!
    const exUnansweredKp12 = createInsertedPage({
      id: 802,
      after_page_no: 4,
      review_page_no: 4,
      title: "分支随堂测",
      knowledge_point_id: 12,
      knowledge_point_title: "条件分支",
      questions: [
        {
          id: "q-unans-1",
          title: "if 缩进规则",
          kind: "boolean",
          prompt: "if 分支体依赖缩进。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exWeakKp11, exUnansweredKp12]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const postSpy = vi
      .spyOn(api, "post")
      .mockResolvedValue({ id: "reading:30:201", visited_pages: [1, 2, 3] } as never);

    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 30 });

    // Open Quick Jump and click bottom "本节观看总结" entry!
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const summaryEntryBtn = wrapper.get(".support-outline-summary-btn");
    expect(summaryEntryBtn.text()).toContain("本节观看总结");
    await summaryEntryBtn.trigger("click");
    await flushPromises();

    // Summary page active; participation does NOT report any invalid exercise/summary page_id
    const summaryCard = wrapper.get(".lesson-summary-card");
    expect(summaryCard.text()).toContain("已看 3 / 4 页");
    expect(summaryCard.text()).toContain("补看首个未看页（第 4 页）");
    expect(summaryCard.text()).toContain("首次作答一次答对 0 / 3 题");

    const weakItems = summaryCard.findAll(".lesson-summary-weak-item");
    expect(weakItems).toHaveLength(2);
    expect(weakItems[0]!.text()).toContain("变量与赋值");
    expect(weakItems[0]!.text()).toContain("待重做 1 题");
    expect(weakItems[0]!.text()).toContain("曾首次答错 · 已订正");
    expect(weakItems[0]!.text()).toContain("待重做大小写题");
    expect(weakItems[1]!.text()).toContain("条件分支");
    expect(weakItems[1]!.text()).toContain("尚未作答 1 题");

    // Participation calls only ever carried valid slide page_id (1001)
    const reportedIds = postSpy.mock.calls
      .filter(([p]) => String(p) === "/chapter-tasks/reading/heartbeat")
      .map(([, b]) => (b as { page_id?: number }).page_id);
    expect(reportedIds.every((id) => id === 1001)).toBe(true);

    // One-click "回看对应 PPT（第 2 页）" jumps straight to Slide 2
    await weakItems[0]!.get(".lesson-summary-review-ppt").trigger("click");
    await flushPromises();
    expect(wrapper.find(".lesson-summary-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");

    // Return to Summary via Quick Jump, then click "重做随堂练习" on KP 11 -> opens Ex 801 directly at Question 2 ("q-wrong-2")!
    await wrapper.get(".support-outline-summary-btn").trigger("click");
    await flushPromises();
    await wrapper
      .findAll(".lesson-summary-weak-item")[0]!
      .get(".lesson-summary-redo-exercise")
      .trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(
      wrapper.get(".inline-question-item").attributes("data-question-id"),
    ).toBe("q-wrong-2");

    wrapper.unmount();
    mounted.pop();

    // Verify full first-attempt mastery celebration when all exercises are 1st-try correct!
    const masteredEx = createInsertedPage({
      id: 899,
      after_page_no: 4,
      knowledge_point_id: 12,
      knowledge_point_title: "条件分支",
      questions: [
        {
          id: "q-m1",
          title: "满分掌握题",
          kind: "boolean",
          prompt: "if 条件为真时执行分支。",
          options: [],
          latest_attempt: {
            id: "att-m1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: true,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 1,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([masteredEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const masteredWrapper = await mountWorkspace({
      materialId: 201,
      initialPage: 4,
    });
    // Slide 4 -> Mastered Ex 899 -> LessonSummaryCard
    await masteredWrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    await masteredWrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    expect(masteredWrapper.get(".lesson-summary-mastered").text()).toContain(
      "本节知识点均已掌握",
    );
  });

  it("confirms slide 4 on 4.50s -> 5.00s -> 5.70s interleaved heartbeats, sends discard_previous on 120ms fast skim under slow network, and stops sampling immediately on ready(null)", async () => {
    vi.useFakeTimers();
    try {
      setupDefaultFetch();
      const session = useSession();
      session.taskChapters = [
        makeTaskChapter({
          id: 30,
          title: "第一章",
          order_index: 1,
          completed: false,
          tasks: [
            makeChapterTask({
              id: "reading:30:201",
              material_id: 201,
              title: "Python 变量与分支课件",
              kind: "reading",
              required: true,
              rule: { scope: "all" },
              completed: false,
              current: 3,
              total: 4,
              unit: "页",
              visited_pages: [1, 2, 3],
              visited_page_ids: [1001, 1002, 1003],
            }),
          ],
        }),
      ];

      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?"))
          return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages"))
          return createInsertedPayload([]) as never;
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/assistant/status"))
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });

      const pageNoByPageId: Record<number, number> = {
        1001: 1,
        1002: 2,
        1003: 3,
        1004: 4,
      };
      // Mirror backend router.py update_evidence (with page_since + discard_previous)
      const serverVisited = new Set<number>([1, 2, 3]);
      let srvVisible = false;
      let srvPageId: number | undefined;
      let srvPageSince: number | null = null;
      let srvReceivedAt = 0;

      const recordedHeartbeats: {
        atMs: number;
        page_id?: number;
        visible: boolean;
        discard_previous?: boolean;
      }[] = [];

      vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
        if (path === "/chapter-tasks/reading/heartbeat") {
          const now = Date.now();
          const hb = body as {
            page_id?: number;
            visible: boolean;
            discard_previous?: boolean;
          };
          recordedHeartbeats.push({
            atMs: now,
            page_id: hb.page_id,
            visible: hb.visible,
            discard_previous: hb.discard_previous,
          });
          const elapsed = srvReceivedAt ? (now - srvReceivedAt) / 1000 : 0;
          let nextPageSince = hb.visible ? now : null;
          if (srvVisible && elapsed > 0 && elapsed <= 20) {
            if (!hb.discard_previous) {
              const prevSince = srvPageSince ?? srvReceivedAt;
              if ((now - prevSince) / 1000 >= 1 && srvPageId !== undefined) {
                const pNo = pageNoByPageId[srvPageId];
                if (pNo) serverVisited.add(pNo);
              }
              if (hb.visible && srvPageId === hb.page_id) {
                nextPageSince = prevSince;
              }
            }
          }
          srvPageSince = nextPageSince;
          srvVisible = hb.visible;
          srvPageId = hb.page_id;
          srvReceivedAt = now;

          const visited_pages = [...serverVisited].sort((a, b) => a - b);
          return {
            id: "reading:30:201",
            material_id: 201,
            title: "Python 变量与分支课件",
            kind: "reading",
            required: true,
            rule: { scope: "all" },
            completed: visited_pages.length >= 4,
            locked: false,
            lock_reason: null,
            current: visited_pages.length,
            total: 4,
            unit: "页",
            visited_pages,
            visited_page_ids: visited_pages.map((p) => 1000 + p),
          } as never;
        }
        return { id: "ok" } as never;
      });

      // Part 1: 0.00s mount on Slide 1 -> 4.50s enter Slide 4 -> 5.00s 5s-interval -> 5.70s 1.2s-confirm!
      const wrapper = mount(LessonWorkspace, {
        attachTo: document.body,
        props: { materialId: 201, chapterId: 30 },
        global: { plugins: [pinia] },
      });
      mounted.push(wrapper);
      await flushPromises();

      // Advance to 4.50s and jump to Slide 4
      await vi.advanceTimersByTimeAsync(4500);
      await flushPromises();
      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("快速跳转"))!
        .trigger("click");
      await wrapper.findAll(".support-outline-slide-btn")[3]!.trigger("click");
      await flushPromises();
      expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");

      // Advance 500ms -> 5.00s periodic interval heartbeat fires (0.50s on Slide 4 < 1s)
      await vi.advanceTimersByTimeAsync(500);
      await flushPromises();
      expect(session.taskChapters[0]!.tasks[0]!.visited_pages).toEqual([
        1, 2, 3,
      ]);

      // Advance 700ms -> 5.70s 1.2s dwell confirmation heartbeat fires and credits Slide 4 immediately!
      await vi.advanceTimersByTimeAsync(700);
      await flushPromises();
      expect(session.taskChapters[0]!.tasks[0]!.visited_pages).toEqual([
        1, 2, 3, 4,
      ]);
      expect(session.taskChapters[0]!.tasks[0]!.completed).toBe(true);

      wrapper.unmount();
      mounted.pop();
      sessionStorage.clear();

      // Part 2: Slow network (1.4s delay) + only 120ms local visibility on Slide 2 sends discard_previous: true,
      // and ready(null) when Slide 3 fails/stalls rendering immediately stops old page sampling!
      serverVisited.clear();
      srvVisible = false;
      srvPageId = undefined;
      srvPageSince = null;
      srvReceivedAt = 0;
      recordedHeartbeats.length = 0;
      session.taskChapters[0]!.tasks[0]!.visited_pages = [];
      session.taskChapters[0]!.tasks[0]!.visited_page_ids = [];
      session.taskChapters[0]!.tasks[0]!.completed = false;

      let delayNextLeaveMs = 0;
      vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
        if (path === "/chapter-tasks/reading/heartbeat") {
          const hb = body as {
            page_id?: number;
            visible: boolean;
            discard_previous?: boolean;
          };
          if (delayNextLeaveMs > 0 && hb.page_id === 1002 && !hb.visible) {
            const waitMs = delayNextLeaveMs;
            delayNextLeaveMs = 0;
            await new Promise((resolve) => setTimeout(resolve, waitMs));
          }
          const now = Date.now();
          recordedHeartbeats.push({
            atMs: now,
            page_id: hb.page_id,
            visible: hb.visible,
            discard_previous: hb.discard_previous,
          });
          const elapsed = srvReceivedAt ? (now - srvReceivedAt) / 1000 : 0;
          let nextPageSince = hb.visible ? now : null;
          if (srvVisible && elapsed > 0 && elapsed <= 20) {
            if (!hb.discard_previous) {
              const prevSince = srvPageSince ?? srvReceivedAt;
              if ((now - prevSince) / 1000 >= 1 && srvPageId !== undefined) {
                const pNo = pageNoByPageId[srvPageId];
                if (pNo) serverVisited.add(pNo);
              }
              if (hb.visible && srvPageId === hb.page_id) {
                nextPageSince = prevSince;
              }
            }
          }
          srvPageSince = nextPageSince;
          srvVisible = hb.visible;
          srvPageId = hb.page_id;
          srvReceivedAt = now;
          const visited_pages = [...serverVisited].sort((a, b) => a - b);
          return {
            id: "reading:30:201",
            material_id: 201,
            title: "Python 变量与分支课件",
            kind: "reading",
            required: true,
            completed: false,
            locked: false,
            lock_reason: null,
            current: visited_pages.length,
            total: 4,
            unit: "页",
            visited_pages,
            visited_page_ids: visited_pages.map((p) => 1000 + p),
          } as never;
        }
        return { id: "ok" } as never;
      });

      const slowWrapper = mount(LessonWorkspace, {
        attachTo: document.body,
        props: { materialId: 201, chapterId: 30 },
        global: { plugins: [pinia] },
      });
      mounted.push(slowWrapper);
      await flushPromises();

      // Stay 1.5s on Slide 1 -> credited normally (discard_previous not set)
      await vi.advanceTimersByTimeAsync(1500);
      await flushPromises();
      expect([...serverVisited]).toEqual([1]);

      // Enter Slide 2, stay ONLY 120ms, then flip to Slide 3 whose getPage(3) rejects (canvas hidden via ready(null)!)
      await slowWrapper.get('[aria-label="下一页"]').trigger("click");
      await flushPromises();
      expect(slowWrapper.get(".lpb-page-jump-pill strong").text()).toBe("2");

      await vi.advanceTimersByTimeAsync(120);
      delayNextLeaveMs = 1400; // Simulate 1.4s network delay on leaving Slide 2!
      pdfDocMock.getPage.mockRejectedValueOnce(new Error("第 3 页渲染失败"));

      await slowWrapper.get('[aria-label="下一页"]').trigger("click");
      await flushPromises();

      // Advance 3000ms while Slide 3 is in failed/hidden state (ready(null))
      await vi.advanceTimersByTimeAsync(3000);
      await flushPromises();

      // Slide 2 leave heartbeat carried discard_previous: true -> Slide 2 was NEVER falsely marked as visited!
      const slide2LeaveHb = recordedHeartbeats.find(
        (h) => h.page_id === 1002 && !h.visible,
      );
      expect(slide2LeaveHb).toBeDefined();
      expect(slide2LeaveHb?.discard_previous).toBe(true);
      expect([...serverVisited]).toEqual([1]);

      // And because ready(null) stopped sampling immediately, NO visible heartbeat was sent for Slide 2 or failed Slide 3 during those 3s!
      const afterLeaveIdx = recordedHeartbeats.indexOf(slide2LeaveHb!);
      expect(recordedHeartbeats.slice(afterLeaveIdx + 1)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never fabricates local visited pages before chapter resolution and isolates visited_pages & participation when switching materials via citation", async () => {
    vi.useFakeTimers();
    try {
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
          if (url.includes("/api/assistant/sessions/sess-cite-b/messages")) {
            return new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode(
                      'event: meta\ndata: {"request_id":"req-cb","revision":1}\n\nevent: token\ndata: {"text":"请参考补充资料。"}\n\nevent: references\ndata: {"items":[{"material_id":202,"page_no":1,"title":"课外拓展讲义 B"}]}\n\n',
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

      const session = useSession();
      session.taskChapters = [];

      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?"))
          return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages"))
          return createInsertedPayload([], 201) as never;
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/materials/202?"))
          return {
            ...createMaterial(202),
            title: "课外拓展讲义 B",
            pages: [
              { id: 2001, page_no: 1, title: "拓展页一", text: "拓展一" },
              { id: 2002, page_no: 2, title: "拓展页二", text: "拓展二" },
            ],
          } as never;
        if (path.startsWith("/materials/202/inserted-pages"))
          return {
            material_id: 202,
            knowledge_segments: [
              {
                knowledge_point_id: 91,
                title: "拓展知识点",
                section: "B.1",
                pages: [1, 2],
                start_page: 1,
                end_page: 2,
              },
            ],
            items: [],
          } satisfies StudentInsertedPagesPayload as never;
        if (path.startsWith("/materials/202/narrations"))
          return { pages: [] } as never;
        if (path === "/assistant/status")
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });

      const postSpy = vi
        .spyOn(api, "post")
        .mockImplementation(async (path: string, body: unknown) => {
          if (path === "/assistant/sessions")
            return { id: "sess-cite-b" } as never;
          if (
            path === "/chapter-tasks/reading/heartbeat" &&
            (body as { chapter_id?: number; material_id?: number }).chapter_id === 30 &&
            (body as { chapter_id?: number; material_id?: number }).material_id === 201
          ) {
            return {
              id: "reading:30:201",
              material_id: 201,
              visited_pages: [1, 2],
              visited_page_ids: [1001, 1002],
            } as never;
          }
          throw new Error(`Unexpected api.post: ${path}`);
        });

      const wrapper = mount(LessonWorkspace, {
        attachTo: document.body,
        props: { materialId: 201 },
        global: { plugins: [pinia] },
      });
      mounted.push(wrapper);
      await flushPromises();

      // Stay 3 seconds on Slide 2 BEFORE chapter tasks resolve -> MUST NOT fake local "已看"!
      await wrapper.get('[aria-label="下一页"]').trigger("click");
      await flushPromises();
      await vi.advanceTimersByTimeAsync(3000);
      await flushPromises();

      expect(
        wrapper.findAll(".chapter-goal-kp-read-badge").map((b) => b.text()),
      ).toEqual(["待同步", "待同步"]);

      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("快速跳转"))!
        .trigger("click");
      expect(wrapper.findAll(".support-outline-read-state")).toHaveLength(0);

      await wrapper.get(".support-outline-summary-btn").trigger("click");
      await flushPromises();
      expect(wrapper.get(".lesson-summary-card").text()).toContain(
        "阅读进度待同步",
      );
      expect(wrapper.get(".lesson-summary-card").text()).not.toContain("已看");

      // Now chapter 30 resolves with server visited_pages: [1, 2]
      await wrapper.get(".lesson-summary-jump-unread").trigger("click");
      await flushPromises();
      session.taskChapters = [
        makeTaskChapter({
          id: 30,
          title: "第一章",
          order_index: 1,
          completed: false,
          tasks: [
            makeChapterTask({
              id: "reading:30:201",
              material_id: 201,
              title: "Python 变量与分支课件",
              kind: "reading",
              required: true,
              completed: false,
              current: 2,
              total: 4,
              unit: "页",
              visited_pages: [1, 2],
              visited_page_ids: [1001, 1002],
            }),
          ],
        }),
      ];
      await flushPromises();

      expect(
        wrapper.findAll(".support-outline-read-state").map((b) => b.text()),
      ).toEqual(["已看", "已看", "未看", "未看"]);

      // Open assistant and click cross-material citation to Material 202 (not in Chapter 30!)
      pdfDocMock.numPages = 2;
      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("图书管理员"))!
        .trigger("click");
      await wrapper.get(".assistant-composer textarea").setValue("有拓展资料吗？");
      await wrapper.get("form.assistant-composer").trigger("submit");
      await flushPromises();

      await wrapper.get(".assistant-references summary").trigger("click");
      await wrapper.get(".citation").trigger("click");
      await flushPromises();

      expect(wrapper.get(".game-panel-header-detail").text()).toBe("课外拓展讲义 B");

      // Material 202 MUST NOT inherit Material 201's [1, 2] visited badges or send participation to chapter 30!
      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("快速跳转"))!
        .trigger("click");
      expect(wrapper.findAll(".support-outline-read-state")).toHaveLength(0);
      expect(
        postSpy.mock.calls.some(([p, body]) =>
          String(p) === "/chapter-tasks/reading/heartbeat" &&
          (body as { material_id?: number }).material_id === 202,
        ),
      ).toBe(false);

      await wrapper
        .findAll('[role="tab"]')
        .find((t) => t.text().includes("学习目标"))!
        .trigger("click");
      expect(
        wrapper.findAll(".chapter-goal-kp-read-badge").map((b) => b.text()),
      ).toEqual(["待同步"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves full mastery after two consecutive correct attempts across refresh and local re-submission without mislabeling as corrected", async () => {
    setupDefaultFetch();
    const refreshedTwiceCorrectEx = createInsertedPage({
      id: 901,
      after_page_no: 2,
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      questions: [
        {
          id: "q-twice-server",
          title: "服务端双次全对题",
          kind: "boolean",
          prompt: "Python 标识符区分大小写。",
          options: [],
          latest_attempt: {
            id: "att-2",
            attempt_no: 2,
            is_first_attempt: false,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 2,
          ever_correct: true,
          first_attempt_correct: true,
          had_wrong_attempt: false,
        },
        {
          id: "q-twice-legacy",
          title: "旧回包双次全对题",
          kind: "boolean",
          prompt: "赋值号 = 用于绑定对象引用。",
          options: [],
          latest_attempt: {
            id: "att-leg-2",
            attempt_no: 2,
            is_first_attempt: false,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 2,
          ever_correct: true,
        },
      ],
      progress: {
        total_questions: 2,
        answered_questions: 2,
        correct_questions: 2,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });

    const localFreshEx = createInsertedPage({
      id: 902,
      after_page_no: 4,
      knowledge_point_id: 12,
      knowledge_point_title: "条件分支",
      questions: [
        {
          id: "q-local-twice",
          title: "本地连交两次全对题",
          kind: "single_choice",
          prompt: "哪个选项在布尔上下文中为真？",
          options: ["[0]", "[]"],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
          first_attempt_correct: null,
          had_wrong_attempt: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([
          refreshedTwiceCorrectEx,
          localFreshEx,
        ]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    let localAttemptNo = 0;
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path.includes("/inserted-pages/902/submit")) {
        localAttemptNo += 1;
        return {
          attempt: {
            id: `att-local-${localAttemptNo}`,
            attempt_no: localAttemptNo,
            is_first_attempt: localAttemptNo === 1,
            answer: "[0]",
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
            inserted_page_id: 902,
            question_id: "q-local-twice",
          },
          review_page_no: 4,
          knowledge_point_id: 12,
          knowledge_point_title: "条件分支",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: 1,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 4 });
    // Enter Ex 902 and submit correct twice consecutively
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    await wrapper.get('input[value="[0]"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    // Force a new idempotencyKey via re-selection and submit a 2nd correct attempt
    await wrapper.get('input[value="[]"]').setValue();
    await wrapper.get('input[value="[0]"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(localAttemptNo).toBe(2);

    // Advance to LessonSummaryCard
    await wrapper.get(".inline-continue-next").trigger("click");
    await flushPromises();

    const summaryCard = wrapper.get(".lesson-summary-card");
    expect(summaryCard.text()).not.toContain("曾首次答错 · 已订正");
    expect(summaryCard.findAll(".lesson-summary-weak-item")).toHaveLength(0);
    expect(summaryCard.get(".lesson-summary-mastered").text()).toContain(
      "本节知识点均已掌握",
    );
    // q-twice-server (server true) + q-local-twice (local 1st-attempt true) = 2 first-attempt correct
    expect(summaryCard.text()).toContain("首次作答一次答对 2 / 3 题");
  });

  it("keeps newly edited persisted draft B when a delayed correct receipt for draft A arrives", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 2,
      questions: [
        {
          id: "q-race-1",
          title: "迟到回执草稿保护",
          kind: "single_choice",
          prompt: "请选择合法变量名",
          options: ["user_name", "2fast", "class"],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    let submittedKeyA = "";
    let resolveDraftASubmit!: (value: SubmitInsertedPageResult) => void;
    vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path.includes("/inserted-pages/501/submit")) {
        submittedKeyA = (body as { idempotency_key: string }).idempotency_key;
        return new Promise<SubmitInsertedPageResult>((resolve) => {
          resolveDraftASubmit = resolve;
        }) as never;
      }
      return { id: "ok" } as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    // 1) Student picks "user_name" (draft A) and submits; request hangs in flight
    await wrapper.get('input[value="user_name"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(submittedKeyA).toBeTruthy();

    // 2) Student steps back to Slide 2 (unmounts card), then returns to Exercise 501 and edits to "2fast" (draft B!)
    await wrapper.get('[aria-label="上一页"]').trigger("click");
    await flushPromises();
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    await wrapper.get('input[value="2fast"]').setValue();
    await flushPromises();

    const savedBeforeReceipt = JSON.parse(
      sessionStorage.getItem("read:9:4:material-201:draft:30:501") ?? "{}",
    ) as Record<string, { answer: string; idempotencyKey: string }>;
    const keyB = savedBeforeReceipt["q-race-1"]?.idempotencyKey;
    expect(savedBeforeReceipt["q-race-1"]?.answer).toBe("2fast");
    expect(keyB).toBeTruthy();
    expect(keyB).not.toBe(submittedKeyA);

    // 3) Delayed CORRECT receipt for draft A arrives now!
    resolveDraftASubmit({
      attempt: {
        id: "att-a",
        attempt_no: 1,
        is_first_attempt: true,
        answer: "user_name",
        is_correct: true,
        status: "accepted",
        feedback: { status: "accepted", detail: "回答正确" },
        created_at: "2026-12-01T00:00:00Z",
        inserted_page_id: 501,
        question_id: "q-race-1",
      },
      review_page_no: 2,
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      page_progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 1,
        completed: true,
        all_correct: true,
        has_wrong: false,
      },
    });
    await flushPromises();

    // Persisted draft B in sessionStorage AND active radio selection MUST remain intact!
    const savedAfterReceipt = JSON.parse(
      sessionStorage.getItem("read:9:4:material-201:draft:30:501") ?? "{}",
    ) as Record<string, { answer: string; idempotencyKey: string }>;
    expect(savedAfterReceipt["q-race-1"]).toEqual({
      answer: "2fast",
      idempotencyKey: keyB,
    });
    expect(
      (wrapper.get('input[value="2fast"]').element as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("falls back to focusing and highlighting the shared slide directory button when two knowledge points share the same pages", async () => {
    setupDefaultFetch();
    const scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    const session = useSession();
    session.taskChapters = [
      makeTaskChapter({
        id: 30,
        title: "第一章",
        order_index: 1,
        completed: false,
        tasks: [
          makeChapterTask({
            id: "reading:30:201",
            material_id: 201,
            title: "Python 变量与分支课件",
            kind: "reading",
            required: true,
            completed: false,
            current: 2,
            total: 4,
            unit: "页",
            visited_pages: [1, 2],
            visited_page_ids: [1001, 1002],
          }),
        ],
      }),
    ];

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages")) {
        return {
          material_id: 201,
          knowledge_segments: [
            {
              knowledge_point_id: 31,
              title: "变量标识符",
              section: "1.1",
              pages: [2, 3],
              start_page: 2,
              end_page: 3,
            },
            {
              knowledge_point_id: 32,
              title: "引用绑定语义",
              section: "1.1",
              pages: [2, 3],
              start_page: 2,
              end_page: 3,
            },
          ],
          items: [],
        } satisfies StudentInsertedPagesPayload as never;
      }
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockResolvedValue({
      id: "reading:30:201",
      material_id: 201,
      visited_pages: [1, 2],
      visited_page_ids: [1001, 1002],
    } as never);

    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 30 });

    // Click the SECOND knowledge point (KP 32), whose pages [2, 3] are owned by KP 31's outline group!
    // Page 2 is visited, Page 3 is unread -> must focus Slide 3's actual directory button!
    const kp2GoalBtn = wrapper.get('.chapter-goal-kp-item[data-kp-id="32"]');
    await kp2GoalBtn.trigger("click");
    await flushPromises();

    const outlineTab = wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!;
    expect(outlineTab.attributes("aria-selected")).toBe("true");

    const slide3Btn = wrapper.get(
      '.support-outline-slide-btn[data-page-no="3"]',
    );
    expect(slide3Btn.attributes("data-highlighted")).toBe("true");
    expect(document.activeElement).toBe(slide3Btn.element);
    expect(scrollIntoViewMock).toHaveBeenCalled();

    // Once Page 3 is ALSO visited, clicking KP 32 falls back to its first associated page (Page 2)!
    session.taskChapters[0]!.tasks[0]!.visited_pages = [1, 2, 3];
    session.taskChapters[0]!.tasks[0]!.visited_page_ids = [1001, 1002, 1003];
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("学习目标"))!
      .trigger("click");
    await wrapper.get('.chapter-goal-kp-item[data-kp-id="32"]').trigger("click");
    await flushPromises();

    const slide2Btn = wrapper.get(
      '.support-outline-slide-btn[data-page-no="2"]',
    );
    expect(slide2Btn.attributes("data-highlighted")).toBe("true");
    expect(document.activeElement).toBe(slide2Btn.element);
  });

  it("stops continuous audio auto-advance at an incomplete optional exercise placed after an un-narrated slide, and crosses once completed", async () => {
    setupDefaultFetch();
    const optionalAfterSilentSlide = createInsertedPage({
      id: 505,
      after_page_no: 2, // Slide 2 has NO audio!
      title: "无配音页后选做小测",
      required: false,
      questions: [
        {
          id: "q-opt-silent",
          title: "静默页巩固题",
          kind: "boolean",
          prompt: "赋值语句从右向左求值。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([optionalAfterSilentSlide]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "第一页配音", audio: true, audio_seconds: 10 },
            { page_no: 2, text: "第二页无音频", audio: false },
            { page_no: 3, text: "第三页配音", audio: true, audio_seconds: 15 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const blobSpy = vi
      .spyOn(api, "blob")
      .mockResolvedValue(new Blob(["audio-bytes"]));
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path.includes("/inserted-pages/505/submit")) {
        return {
          attempt: {
            id: "att-opt-done",
            attempt_no: 1,
            is_first_attempt: true,
            answer: true,
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-01T00:00:00Z",
            inserted_page_id: 505,
            question_id: "q-opt-silent",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: 1,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
        } satisfies SubmitInsertedPageResult as never;
      }
      return { id: "ok" } as never;
    });

    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    const pauseSpy = vi.mocked(HTMLMediaElement.prototype.pause);

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 1 });
    const audio1 = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio1.element, "paused", {
      configurable: true,
      value: true,
    });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    expect(playSpy).toHaveBeenCalledTimes(1);

    const pauseBefore = pauseSpy.mock.calls.length;
    const blobBefore = blobSpy.mock.calls.length;

    // Slide 1 audio ends -> next narrated slide is Slide 3, across silent Slide 2 + incomplete Optional Ex 505!
    // MUST stop at Optional Ex 505 and pause audio!
    await audio1.trigger("ended");
    await flushPromises();

    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(wrapper.get(".inline-exercise-card").text()).toContain(
      "无配音页后选做小测",
    );
    expect(pauseSpy.mock.calls.length).toBeGreaterThan(pauseBefore);
    expect(blobSpy).toHaveBeenCalledTimes(blobBefore);

    // Complete Optional Ex 505, return to Slide 1, and replay Slide 1 audio
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();

    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Slide 2
    await flushPromises();
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Slide 1
    await flushPromises();

    const audio1Replay = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio1Replay.element, "paused", {
      configurable: true,
      value: true,
    });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    expect(playSpy).toHaveBeenCalledTimes(2);

    // Now Ex 505 is completed -> Slide 1 ended crosses silent Slide 2 + completed Ex 505 straight to Slide 3!
    await audio1Replay.trigger("ended");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    await wrapper.get(".lecture-audio-engine audio").trigger("canplay");
    expect(playSpy).toHaveBeenCalledTimes(3);
  });

  it("maintains roving tabindex on question pills and calculates arrow-key navigation from the focused pill button", async () => {
    setupDefaultFetch();
    const threeQExercise = createInsertedPage({
      id: 509,
      after_page_no: 2,
      questions: [
        {
          id: "q-pill-1",
          title: "第一题",
          kind: "boolean",
          prompt: "命题一",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
        {
          id: "q-pill-2",
          title: "第二题",
          kind: "boolean",
          prompt: "命题二",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
        {
          id: "q-pill-3",
          title: "第三题",
          kind: "boolean",
          prompt: "命题三",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 3,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([threeQExercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();

    const pills = wrapper.findAll(".inline-question-pill");
    expect(pills).toHaveLength(3);
    expect(pills.map((p) => p.attributes("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
    ]);

    // Focus pill 3 (index 2) directly while active question is still Question 1 (index 0), then press ArrowLeft!
    // Must compute target from focused pill index 2 -> 2 - 1 = 1 (Question 2), NOT 0 - 1 = 2!
    (pills[2]!.element as HTMLButtonElement).focus();
    await pills[2]!.trigger("keydown", { key: "ArrowLeft" });
    await flushPromises();

    const updatedPills = wrapper.findAll(".inline-question-pill");
    expect(updatedPills[1]!.attributes("aria-current")).toBe("step");
    expect(updatedPills.map((p) => p.attributes("tabindex"))).toEqual([
      "-1",
      "0",
      "-1",
    ]);
    expect(document.activeElement).toBe(updatedPills[1]!.element);
    expect(
      wrapper.get(".inline-question-item").attributes("data-question-id"),
    ).toBe("q-pill-2");

    // ArrowRight from focused pill 2 (index 1) -> moves to pill 3 (index 2), Home -> pill 1 (index 0), End -> pill 3 (index 2)
    await updatedPills[1]!.trigger("keydown", { key: "ArrowRight" });
    await flushPromises();
    expect(document.activeElement).toBe(
      wrapper.findAll(".inline-question-pill")[2]!.element,
    );
    expect(
      wrapper.get(".inline-question-item").attributes("data-question-id"),
    ).toBe("q-pill-3");

    await wrapper
      .findAll(".inline-question-pill")[2]!
      .trigger("keydown", { key: "Home" });
    await flushPromises();
    expect(document.activeElement).toBe(
      wrapper.findAll(".inline-question-pill")[0]!.element,
    );
    expect(
      wrapper.findAll(".inline-question-pill").map((p) => p.attributes("tabindex")),
    ).toEqual(["0", "-1", "-1"]);
  });

  it("renders submit-bar '下一题 →' button for non-final questions and honors useUiPreferences().autoAdvancePractice with safe timer cleanup", async () => {
    vi.useFakeTimers();
    try {
      setupDefaultFetch();
      const exercise = createInsertedPage();
      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages"))
          return createInsertedPayload([exercise]) as never;
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/assistant/status"))
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });

      vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
        if (path.includes("/inserted-pages/501/submit")) {
          const payload = body as { question_id: string; answer: unknown };
          const isCorrect =
            payload.question_id === "q-var-1"
              ? payload.answer === "user_name"
              : payload.answer === false;
          return {
            attempt: {
              id: `att-${payload.question_id}`,
              attempt_no: 1,
              is_first_attempt: true,
              answer: payload.answer,
              is_correct: isCorrect,
              status: isCorrect ? "accepted" : "wrong_answer",
              feedback: {
                status: isCorrect ? "accepted" : "wrong_answer",
                detail: isCorrect ? "回答正确" : "回答错误",
              },
              created_at: "2026-12-01T00:00:00Z",
              inserted_page_id: 501,
              question_id: payload.question_id,
            },
            review_page_no: 2,
            knowledge_point_id: 11,
            knowledge_point_title: "变量与赋值",
            page_progress: {
              total_questions: 2,
              answered_questions: 1,
              correct_questions: isCorrect ? 1 : 0,
              completed: false,
              all_correct: false,
              has_wrong: !isCorrect,
            },
          } satisfies SubmitInsertedPageResult as never;
        }
        return { id: "ok" } as never;
      });

      const prefs = useUiPreferences();
      prefs.autoAdvancePractice = false;

      const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
      await wrapper.get('[aria-label="下一页"]').trigger("click");
      await flushPromises();

      // 1) Question 1 shows "下一题 →" in .inline-question-submit-bar; Question 2 (last) hides it so footer continue is not duplicated
      expect(wrapper.find(".inline-submit-next-btn").exists()).toBe(true);
      expect(wrapper.get(".inline-submit-next-btn").text()).toContain("下一题");
      await wrapper.get(".inline-submit-next-btn").trigger("click");
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-2");
      expect(wrapper.find(".inline-submit-next-btn").exists()).toBe(false);

      // Return to Question 1; with autoAdvancePractice = false, answering correctly does NOT auto-advance even after 1500ms
      await wrapper.get(".inline-question-prev").trigger("click");
      await flushPromises();
      await wrapper.get('input[value="user_name"]').setValue();
      await wrapper.get(".inline-question-submit-bar button.primary").trigger("click");
      await flushPromises();
      expect(wrapper.get(".inline-question-feedback").text()).toContain("回答正确");

      vi.advanceTimersByTime(1500);
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-1");

      // 2) Turn autoAdvancePractice = true: answering correctly keeps "回答正确" visible initially, then auto-advances at ~650ms!
      prefs.autoAdvancePractice = true;
      await wrapper.get('input[value="2fast"]').setValue();
      await wrapper.get('input[value="user_name"]').setValue();
      await wrapper.get(".inline-question-submit-bar button.primary").trigger("click");
      await flushPromises();

      // At 300ms: still on Q1 showing green feedback
      vi.advanceTimersByTime(300);
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-1");

      // At 650ms+: automatically switches to Q2!
      vi.advanceTimersByTime(400);
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-2");
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-resumes narration via bottom-bar Next when interrupted by exercise, but stays silent when entering exercise from silent mode or after manual pause", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      questions: [
        {
          id: "q-only",
          title: "单题速测",
          kind: "boolean",
          prompt: "Python 支持动态类型绑定。",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "第一页讲解", audio: true, audio_seconds: 12 },
            { page_no: 2, text: "第二页讲解", audio: true, audio_seconds: 18 },
            { page_no: 3, text: "第三页讲解", audio: true, audio_seconds: 20 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["audio-bytes"]));
    vi.spyOn(api, "post").mockResolvedValue({ id: "ok" } as never);

    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Case A: Silent reading mode -> enter Exercise 501 -> click bottom-bar "下一页" -> Slide 3 MUST stay silent
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(playSpy).not.toHaveBeenCalled();

    // Case B: Return to Slide 2, play narration, then MANUALLY pause before entering Exercise 501 -> Slide 3 MUST stay silent
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Exercise 501
    await flushPromises();
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Slide 2
    await flushPromises();

    const audio2 = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio2.element, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    await flushPromises();
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Manually click pause ("暂停讲解")
    await wrapper.get('[aria-label="暂停讲解"]').trigger("click");
    await flushPromises();

    await wrapper.get('[aria-label="下一页"]').trigger("click"); // Exercise 501
    await flushPromises();
    await wrapper.get('[aria-label="下一页"]').trigger("click"); // Slide 3
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(playSpy).toHaveBeenCalledTimes(1);

    // Case C: Return to Slide 2, play narration, click Next mid-playback into Exercise 501 (auto-paused by block), then click bottom-bar "下一页" -> Slide 3 auto-resumes!
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Exercise 501
    await flushPromises();
    await wrapper.get('[aria-label="上一页"]').trigger("click"); // Slide 2
    await flushPromises();

    const audio2Again = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio2Again.element, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    await flushPromises();
    expect(playSpy).toHaveBeenCalledTimes(2);

    await wrapper.get('[aria-label="下一页"]').trigger("click"); // Exercise 501 (auto-paused!)
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);

    await wrapper.get('[aria-label="下一页"]').trigger("click"); // Slide 3 via bottom bar!
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
    expect(playSpy).toHaveBeenCalledTimes(3);
  });

  it("saves receipt without triggering stale auto-advance when switching away and back before submission resolves", async () => {
    vi.useFakeTimers();
    try {
      setupDefaultFetch();
      const exercise = createInsertedPage();
      vi.spyOn(api, "get").mockImplementation(async (path: string) => {
        if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
        if (path.startsWith("/materials/201/inserted-pages"))
          return createInsertedPayload([exercise]) as never;
        if (path.startsWith("/materials/201/narrations"))
          return { pages: [] } as never;
        if (path.startsWith("/assistant/status"))
          return { available: true, reason: "" } as never;
        throw new Error(`Unexpected api.get: ${path}`);
      });

      let resolveSubmit!: (value: SubmitInsertedPageResult) => void;
      vi.spyOn(api, "post").mockImplementation(async (path: string) => {
        if (path.includes("/inserted-pages/501/submit")) {
          return new Promise<SubmitInsertedPageResult>((resolve) => {
            resolveSubmit = resolve;
          }) as never;
        }
        return { id: "ok" } as never;
      });

      const prefs = useUiPreferences();
      prefs.autoAdvancePractice = true;

      const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });
      await wrapper.get('[aria-label="下一页"]').trigger("click");
      await flushPromises();

      // Submit Q1 while request stays in-flight
      await wrapper.get('input[value="user_name"]').setValue();
      await wrapper.get(".inline-question-submit-bar button.primary").trigger("click");
      await flushPromises();

      // Switch to Q2 and switch BACK to Q1 BEFORE Q1's receipt returns!
      await wrapper.get(".inline-question-next").trigger("click");
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-2");

      await wrapper.get(".inline-question-prev").trigger("click");
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-1");

      // Now Q1's correct receipt arrives!
      resolveSubmit({
        attempt: {
          id: "att-q1-stale-nav",
          attempt_no: 1,
          is_first_attempt: true,
          answer: "user_name",
          is_correct: true,
          status: "accepted",
          feedback: { status: "accepted", detail: "回答正确" },
          created_at: "2026-12-01T00:00:00Z",
          inserted_page_id: 501,
          question_id: "q-var-1",
        },
        review_page_no: 2,
        knowledge_point_id: 11,
        knowledge_point_title: "变量与赋值",
        page_progress: {
          total_questions: 2,
          answered_questions: 1,
          correct_questions: 1,
          completed: false,
          all_correct: false,
          has_wrong: false,
        },
      });
      await flushPromises();

      // Receipt state IS saved and rendered on Q1...
      expect(wrapper.get(".inline-question-feedback").text()).toContain("回答正确");
      expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain("1 / 2 题已完成");

      // ...but advancing past 650ms MUST NOT auto-advance to Q2 because navigationSeq changed!
      vi.advanceTimersByTime(1500);
      await flushPromises();
      expect(wrapper.get(".inline-question-item").attributes("data-question-id")).toBe("q-var-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not carry Exercise A's narration resume intent to Exercise B when jumping directly via directory", async () => {
    setupDefaultFetch();
    const exerciseA = createInsertedPage({
      id: 501,
      after_page_no: 2,
      title: "练习 A",
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      required: false,
    });
    const exerciseB = createInsertedPage({
      id: 502,
      after_page_no: 3,
      title: "练习 B",
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      required: false,
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exerciseA, exerciseB]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return {
          pages: [
            { page_no: 1, text: "第一页讲解", audio: true, audio_seconds: 10 },
            { page_no: 2, text: "第二页讲解", audio: true, audio_seconds: 12 },
            { page_no: 3, text: "第三页讲解", audio: true, audio_seconds: 14 },
            { page_no: 4, text: "第四页讲解", audio: true, audio_seconds: 16 },
          ],
        } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["audio-bytes"]));
    vi.spyOn(api, "post").mockResolvedValue({ id: "ok" } as never);

    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 2 });

    // Start playing Slide 2, then audio finishes -> auto-enters Exercise A (recording resume intent for 501)
    const audio2 = wrapper.get(".lecture-audio-engine audio");
    Object.defineProperty(audio2.element, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    await flushPromises();
    expect(playSpy).toHaveBeenCalledTimes(1);

    await audio2.trigger("ended");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("练习 A");

    // Jump directly from Exercise A to Exercise B via the KP directory popover!
    await wrapper.get(".lpb-kp-trigger").trigger("click");
    await flushPromises();
    const expandBtns = wrapper.findAll(".lpb-kp-expand-btn");
    // KP "变量与赋值" is the second chapter block (index 1, after intro Slide 1)
    await expandBtns[1]!.trigger("click");
    await flushPromises();
    const exBBtn = wrapper
      .findAll(".lpb-kp-sub-row.is-exercise")
      .find((b) => b.text().includes("练习 B"))!;
    await exBBtn.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("练习 B");

    // Advance from Exercise B onto Slide 4 -> MUST stay silent (Exercise A's resume intent was cleared)!
    await wrapper.get(".inline-skip-next").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("4");
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it("uses each question's own source_page_no for review backtrack and assistant RAG page_no instead of pinning all questions to page review_page_no", async () => {
    setupDefaultFetch();
    const exercise = createInsertedPage({
      id: 501,
      after_page_no: 3,
      review_page_no: 2,
      knowledge_point_id: 11,
      knowledge_point_title: "变量与赋值",
      questions: [
        {
          id: "q-slide-2",
          title: "命名规则判断",
          kind: "single_choice",
          prompt: "下列哪一项是合法变量名？",
          options: ["user_name", "2fast"],
          source_page_no: 2,
          latest_attempt: {
            id: "att-1",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "2fast",
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "回答错误", explanation: "不能数字开头" },
            created_at: "2026-12-01T10:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
        {
          id: "q-slide-3",
          title: "赋值绑定机制",
          kind: "single_choice",
          prompt: "Python 中等号 = 的作用是什么？",
          options: ["绑定对象引用", "判断相等"],
          source_page_no: 3,
          latest_attempt: {
            id: "att-2",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "判断相等",
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "回答错误", explanation: "= 用于赋值绑定" },
            created_at: "2026-12-01T10:01:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 2,
        answered_questions: 2,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([exercise]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      if (path.startsWith("/assistant/sessions"))
        return [] as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockResolvedValue({ id: "ok" } as never);

    const wrapper = await mountWorkspace({ materialId: 201, initialPage: 3 });

    // Advance from Slide 3 onto the inline exercise page
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect(wrapper.get(".inline-action-review").text()).toContain("第 2 页");

    // Switch to Question 2 (sourced from Slide 3 while page.review_page_no is 2!)
    const pills = wrapper.findAll(".inline-question-pill");
    await pills[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-action-review").text()).toContain("第 3 页");

    // Clicking review jumps directly to Slide 3 (not Slide 2!)
    await wrapper.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("3");
  });

  it("forwards explicit chapterId prop in inline_exercise.chapter_id when asking assistant on a multi-chapter material", async () => {
    const encoder = new TextEncoder();
    const sentMessages: Array<{ message: string; state: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/assistant/sessions/sess-ch42/messages")) {
          sentMessages.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-ch42","revision":1}\n\nevent: token\ndata: {"text":"先看首字符规则。"}\n\n',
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

    const exercise = createInsertedPage({
      questions: [
        {
          id: "q-ch42",
          title: "标识符规则",
          kind: "single_choice",
          prompt: "选出合法变量名",
          options: ["user_name", "2fast"],
          latest_attempt: {
            id: "att-42",
            attempt_no: 1,
            is_first_attempt: true,
            answer: "2fast",
            is_correct: false,
            status: "wrong_answer",
            feedback: { status: "wrong_answer", detail: "请再检查首字符" },
            created_at: "2026-12-01T00:00:00Z",
          },
          attempt_count: 1,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 1,
        correct_questions: 0,
        completed: true,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages")) {
        expect(path).toContain("chapter_id=42");
        return createInsertedPayload([exercise]) as never;
      }
      if (path.startsWith("/materials/201/narrations")) return { pages: [] } as never;
      if (path === "/assistant/status") return { available: true, reason: "" } as never;
      throw new Error(`Unexpected GET ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") return { id: "sess-ch42" } as never;
      return { id: "ok" } as never;
    });

    // Material's own chapter_id is 30, but opened under explicit chapterId 42
    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 42, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    await wrapper.get(".inline-action-ask").trigger("click");
    await flushPromises();
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.state.inline_exercise).toEqual({
      chapter_id: 42,
      inserted_page_id: 501,
      question_id: "q-ch42",
    });
  });

  it("never calls /inserted-pages or blocks page turning for text reference materials", async () => {
    const getSpy = vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/305/inserted-pages")) {
        throw new ApiError(422, "仅支持 PDF 或课件插入随堂测");
      }
      if (path.startsWith("/materials/305/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/materials/305")) {
        return {
          id: 305,
          chapter_id: 30,
          title: "Python 语法速查文本",
          kind: "text",
          status: "ready",
          media_url: null,
          pages: [
            { id: 3001, page_no: 1, title: "第一页：变量", text: "变量用于绑定对象。" },
            { id: 3002, page_no: 2, title: "第二页：分支", text: "if 语句按条件分流。" },
            { id: 3003, page_no: 3, title: "第三页：循环", text: "for 循环遍历序列。" },
          ],
        } as never;
      }
      if (path === "/assistant/status") return { available: true, reason: "" } as never;
      throw new Error(`Unexpected GET ${path}`);
    });
    vi.spyOn(api, "post").mockResolvedValue({ id: "ok" } as never);

    const wrapper = mount(LessonWorkspace, {
      props: { materialId: 305, chapterId: 30 },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(getSpy.mock.calls.some(([p]) => p.includes("/inserted-pages"))).toBe(false);
    expect(wrapper.find(".inserted-pages-error-banner").exists()).toBe(false);
    expect(wrapper.text()).toContain("变量用于绑定对象。");

    const nextBtn = wrapper.get('[aria-label="下一页"]');
    expect((nextBtn.element as HTMLButtonElement).disabled).toBe(false);
    await nextBtn.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("if 语句按条件分流。");

    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("for 循环遍历序列。");

    await wrapper.get('[aria-label="上一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("if 语句按条件分流。");
  });

  it("isolates inline exercise drafts, retry idempotency keys, and errors across chapters sharing the same material", async () => {
    setupDefaultFetch();
    const freshExercise = () =>
      createInsertedPage({
        id: 501,
        after_page_no: 2,
        questions: [
          {
            id: "q-shared-1",
            title: "共享课件随堂题",
            kind: "single_choice",
            prompt: "下列哪一项是合法变量名？",
            options: ["user_name", "2fast"],
            latest_attempt: null,
            attempt_count: 0,
            ever_correct: false,
          },
        ],
        progress: {
          total_questions: 1,
          answered_questions: 0,
          correct_questions: 0,
          completed: false,
          all_correct: false,
          has_wrong: false,
        },
      });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages")) {
        return createInsertedPayload([freshExercise()]) as never;
      }
      if (path.startsWith("/materials/201/narrations")) return { pages: [] } as never;
      if (path === "/assistant/status") return { available: true, reason: "" } as never;
      throw new Error(`Unexpected GET ${path}`);
    });

    const submitPayloads: Array<{ chapter_id?: number; answer: unknown; idempotency_key: string }> = [];
    let failFirstCh30 = true;
    vi.spyOn(api, "post").mockImplementation(async (path: string, body?: unknown) => {
      if (path === "/materials/201/inserted-pages/501/submit") {
        const payload = body as { chapter_id?: number; answer: unknown; idempotency_key: string };
        submitPayloads.push(payload);
        if (payload.chapter_id === 30 && failFirstCh30) {
          failFirstCh30 = false;
          throw new Error("网络抖动，提交失败");
        }
        return {
          attempt: {
            id: `att-${payload.chapter_id}`,
            attempt_no: 1,
            is_first_attempt: true,
            answer: payload.answer,
            is_correct: payload.answer === "user_name",
            status: payload.answer === "user_name" ? "accepted" : "wrong_answer",
            feedback: {
              status: payload.answer === "user_name" ? "accepted" : "wrong_answer",
              detail: payload.answer === "user_name" ? "回答正确" : "回答错误",
            },
            created_at: "2026-12-01T00:00:00Z",
            inserted_page_id: 501,
            question_id: "q-shared-1",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: payload.answer === "user_name" ? 1 : 0,
            completed: true,
            all_correct: payload.answer === "user_name",
            has_wrong: payload.answer !== "user_name",
          },
        } as never;
      }
      return { id: "ok" } as never;
    });

    // Open material 201 under Chapter 30, navigate to Exercise 501
    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 30, initialPage: 2 });
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);

    // Select "2fast" in Ch 30 and hit network failure -> draft & retry key stored under draft:30:501
    await wrapper.get('input[value="2fast"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("网络抖动，提交失败");
    const ch30Key = submitPayloads[0]!.idempotency_key;
    expect(sessionStorage.getItem("read:9:4:material-201:draft:30:501")).toContain("2fast");

    // Switch same material to Chapter 31 -> must NOT leak Ch 30's draft or error!
    await wrapper.setProps({ chapterId: 31 });
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
    expect((wrapper.get('input[value="2fast"]').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.text()).not.toContain("网络抖动，提交失败");

    // Answer & submit in Ch 31 -> separate idempotency key & chapter_id: 31, Ch 30 draft untouched
    await wrapper.get('input[value="user_name"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(submitPayloads[1]!.chapter_id).toBe(31);
    expect(submitPayloads[1]!.idempotency_key).not.toBe(ch30Key);
    expect(sessionStorage.getItem("read:9:4:material-201:draft:30:501")).toContain("2fast");

    // Switch back to Chapter 30 -> Ch 30's unsubmitted draft & retry key are still intact!
    await wrapper.setProps({ chapterId: 30 });
    await flushPromises();
    expect((wrapper.get('input[value="2fast"]').element as HTMLInputElement).checked).toBe(true);
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(submitPayloads[2]!.chapter_id).toBe(30);
    expect(submitPayloads[2]!.idempotency_key).toBe(ch30Key);
  });

  it("updates ChapterGoals inline quiz count immediately on submit, resists stale in-flight heartbeats, and displays clear 3-star criteria with maxed badge", async () => {
    setupDefaultFetch();
    const session = useSession();
    session.taskChapters = [
      makeTaskChapter({
        id: 30,
        title: "第一章 变量与分支",
        order_index: 1,
        earned_stars: 1,
        threshold_stars: 3,
        boss_unlocked: false,
        tasks: [
          makeChapterTask({
            id: "reading:30:201",
            material_id: 201,
            title: "Python 变量与分支课件",
            kind: "reading",
            stars: 1,
            max_stars: 3,
            current: 4,
            total: 4,
            unit: "页",
            visited_pages: [1, 2, 3, 4],
            visited_page_ids: [1001, 1002, 1003, 1004],
            inline_exercise_total: 1,
            inline_exercise_answered: 0,
            inline_exercise_correct: 0,
            next_star_hint: "再答对 1 道随堂小测升至 3★",
          }),
        ],
      }),
    ];

    const page501 = createInsertedPage({
      id: 501,
      after_page_no: 2,
      title: "随堂小测",
      questions: [
        {
          id: "q-instant-1",
          title: "变量命名",
          kind: "single_choice",
          prompt: "合法变量名是？",
          options: ["user_name", "2fast"],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 1,
        answered_questions: 0,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: false,
      },
    });

    let resolveSlowHeartbeat: ((value: unknown) => void) | undefined;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([page501]) as never;
      if (path.startsWith("/materials/201/narrations")) return { pages: [] } as never;
      if (path.startsWith("/assistant/status")) return { available: true, reason: "" } as never;
      if (path.startsWith("/chapter-tasks")) return { chapters: session.taskChapters } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation((path: string) => {
      if (path === "/chapter-tasks/reading/heartbeat") {
        // Hold the initial heartbeat in-flight so it resolves AFTER inline submit with stale 0/1 count!
        return new Promise((resolve) => {
          resolveSlowHeartbeat = resolve;
        }) as never;
      }
      if (path === "/materials/201/inserted-pages/501/submit") {
        const result: SubmitInsertedPageResult = {
          attempt: {
            id: "att-instant-1",
            attempt_no: 2,
            is_first_attempt: false,
            answer: "user_name",
            is_correct: true,
            status: "accepted",
            feedback: { status: "accepted", detail: "回答正确" },
            created_at: "2026-12-05T00:00:00Z",
            inserted_page_id: 501,
            question_id: "q-instant-1",
          },
          review_page_no: 2,
          knowledge_point_id: 11,
          knowledge_point_title: "变量与赋值",
          page_progress: {
            total_questions: 1,
            answered_questions: 1,
            correct_questions: 1,
            completed: true,
            all_correct: true,
            has_wrong: false,
          },
          reading_stars: 3,
          chapter_stars_earned: 3,
          boss_unlocked: true,
          inline_exercise_total: 1,
          inline_exercise_answered: 1,
          inline_exercise_correct: 1,
          reading_next_star_hint: null,
        };
        return Promise.resolve(result) as never;
      }
      return Promise.resolve({ id: "ok" }) as never;
    });

    const wrapper = await mountWorkspace({ materialId: 201, chapterId: 30, initialPage: 2 });
    // Before submit: shows 0 / 1 题答对, next_star_hint, and explicit 3-star criteria list
    const goalsNav = wrapper.get(".activity-reading-goals");
    expect(goalsNav.text()).toContain("随堂小测 0 / 1 题答对");
    expect(goalsNav.find(".chapter-goal-star-criteria").exists()).toBe(true);
    expect(goalsNav.get(".chapter-goal-star-criteria").text()).toContain("★★★");
    expect(goalsNav.get(".chapter-goal-star-criteria").text()).toContain("随堂小测全部答对");
    expect(goalsNav.text()).toContain("再答对 1 道随堂小测升至 3★");

    // Go to inline exercise and submit correct answer
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    await wrapper.get('input[value="user_name"]').setValue();
    await wrapper.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();

    // Immediately reflects 1 / 1 题答对, 3★, "已满星" badge, and NO stale next_star_hint
    expect(wrapper.get(".activity-reading-goals").text()).toContain("随堂小测 1 / 1 题答对");
    expect(wrapper.get(".chapter-goal-star-hint.is-maxed").text()).toContain("已满星");
    expect(wrapper.find(".chapter-goal-star-hint:not(.is-maxed)").exists()).toBe(false);
    expect(wrapper.get(".activity-reading-goals").text()).not.toContain("继续阅读");
    expect(session.taskChapters[0]!.earned_stars).toBe(3);
    expect(session.taskChapters[0]!.boss_unlocked).toBe(true);
    const celebrationId = activeCelebration.value!.id;
    const card = wrapper.getComponent({ name: "InlineExerciseCard" });
    const accepted = (card.props("page") as StudentInsertedPage).questions[0]!.latest_attempt!;
    card.vm.$emit("submitted", 501, "q-instant-1", {
      attempt: { ...accepted, id: "older", attempt_no: 1, is_first_attempt: true, is_correct: false, status: "wrong_answer" },
      reading_stars: 1, chapter_stars_earned: 1, boss_unlocked: false, inline_exercise_correct: 0,
    }, 30);
    await flushPromises();
    expect((card.props("page") as StudentInsertedPage).questions[0]).toMatchObject({
      latest_attempt: { attempt_no: 2, is_correct: true }, first_attempt_correct: false, had_wrong_attempt: true,
    });
    expect(session.taskChapters[0]!.earned_stars).toBe(3);

    // Even when the earlier in-flight heartbeat resolves late with stale 0/1 & hint, UI MUST stay at 1/1 & 3★!
    resolveSlowHeartbeat?.({
      ...session.taskChapters[0]!.tasks[0]!,
      stars: 1,
      inline_exercise_total: 1,
      inline_exercise_answered: 0,
      inline_exercise_correct: 0,
      next_star_hint: "继续阅读并完成剩余随堂小测可升至 3★",
    });
    await flushPromises();
    expect(wrapper.get(".activity-reading-goals").text()).toContain("随堂小测 1 / 1 题答对");
    expect(activeCelebration.value!.id).toBe(celebrationId);
    expect(wrapper.get(".chapter-goal-star-hint.is-maxed").text()).toContain("已满星");
    expect(wrapper.find(".chapter-goal-star-hint:not(.is-maxed)").exists()).toBe(false);

    // Standalone ChapterGoals check when material has 0 inline exercises -> direct 3★ wording & maxed state
    const noQuizTask = makeChapterTask({
      id: "reading:30:202",
      material_id: 202,
      title: "纯阅读讲义",
      kind: "reading",
      stars: 3,
      max_stars: 3,
      current: 5,
      total: 5,
      unit: "页",
      inline_exercise_total: 0,
      next_star_hint: "不应显示的残留提示",
    });
    const standalone = mount(ChapterGoals, {
      props: {
        chapterId: 30,
        current: "reading:30:202",
        currentTaskOverride: noQuizTask,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(standalone);
    expect(standalone.get(".chapter-goal-star-criteria").text()).toContain("完成全部阅读要求");
    expect(standalone.get(".chapter-goal-star-hint.is-maxed").text()).toContain("已满星");
    expect(standalone.find(".chapter-goal-star-hint:not(.is-maxed)").exists()).toBe(false);
    expect(standalone.text()).not.toContain("不应显示的残留提示");
  });
});
