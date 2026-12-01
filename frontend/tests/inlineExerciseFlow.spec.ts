import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { getDocument, type PDFDocumentLoadingTask } from "pdfjs-dist";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import { api, ApiError } from "../src/shared/api";
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { useSession } from "../src/shared/session";
import type {
  StudentInsertedPage,
  StudentInsertedPagesPayload,
  SubmitInsertedPageResult,
} from "../src/features/learning/insertedPagesApi";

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
    required: false,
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position").text()).toContain("变量与赋值");
    expect(wrapper.get(".reader-position strong").text()).toBe("2");

    // Next item in unified flow after Slide 2 is Exercise 501
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();

    expect(wrapper.find(".inline-exercise-card").exists()).toBe(true);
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
      .filter(([path]) => String(path).includes("/participation"))
      .map(([, body]) => (body as { page_id?: number; visible: boolean }).page_id);
    expect(participationPageIds.every((id) => id === 1001 || id === 1002)).toBe(
      true,
    );
    expect(participationPageIds).not.toContain(501);

    // Return to Slide 2: exact same canvas instance restored immediately
    await wrapper.get('[aria-label="上一页 PDF"]').trigger("click");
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
    expect(wrapper.get(".reader-position strong").text()).toBe("1");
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
    const audio = wrapper.get(".lecture-stage audio");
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
      (wrapper.get(".lecture-stage").element as HTMLElement).style.display,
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

    // Now on Slide 3: exercise hidden, LectureStage visible again, audio NOT auto-playing behind user's back
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".reader-position strong").text()).toBe("3");
    expect(
      (wrapper.get(".lecture-stage").element as HTMLElement).style.display,
    ).not.toBe("none");
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it("blocks forward navigation on incomplete required exercises while allowing backward review, and marks skipped optional exercises as incomplete", async () => {
    setupDefaultFetch();
    const requiredEx = createInsertedPage({
      id: 601,
      after_page_no: 1,
      title: "必答导言检测",
      required: true,
    });
    const optionalEx = createInsertedPage({
      id: 602,
      after_page_no: 3,
      title: "选答巩固练习",
      required: false,
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([requiredEx, optionalEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });

    const wrapper = await mountWorkspace({ materialId: 201 });

    // Advance from Slide 1 -> Required Exercise 601
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言检测");
    expect(wrapper.get(".inline-exercise-required-badge").text()).toBe("必答");
    expect(wrapper.find(".inline-skip-next").exists()).toBe(false);

    // Attempt to click "下一页 PDF" without completing -> blocked with warm guidance
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言检测");
    expect(wrapper.get(".inline-exercise-gate-notice").text()).toContain(
      "本页为必答随堂练习，请完成所有题目提交后继续学习下一页",
    );

    // Attempt to bypass via Quick Jump outline to Slide 3 -> still blocked on Exercise 601!
    const outlineTab = wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!;
    await outlineTab.trigger("click");
    const slide3Btn = wrapper
      .findAll(".support-outline-slide-btn")
      .find((b) => b.text().includes("赋值语句"))!;
    await slide3Btn.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言检测");

    // Backward navigation to Slide 1 IS allowed
    await wrapper.get('[aria-label="上一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".reader-position strong").text()).toBe("1");

    // Now simulate starting at Slide 3 and skipping Optional Exercise 602
    wrapper.unmount();
    mounted.pop();

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([optionalEx]) as never;
      if (path.startsWith("/materials/201/narrations"))
        return { pages: [] } as never;
      if (path.startsWith("/assistant/status"))
        return { available: true, reason: "" } as never;
      throw new Error(`Unexpected api.get: ${path}`);
    });
    const optionalOnlyWrapper = await mountWorkspace({
      materialId: 201,
      initialPage: 3,
    });

    // Advance Slide 3 -> Optional Exercise 602
    await optionalOnlyWrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(optionalOnlyWrapper.get(".inline-exercise-card").text()).toContain(
      "选答巩固练习",
    );

    // Skip via secondary button "暂不作答，继续下一页" -> enters Slide 4
    await optionalOnlyWrapper.get(".inline-skip-next").trigger("click");
    await flushPromises();
    expect(optionalOnlyWrapper.find(".inline-exercise-card").exists()).toBe(
      false,
    );
    expect(optionalOnlyWrapper.get(".reader-position strong").text()).toBe("4");

    // Outline and progress bar mark skipped optional exercise as incomplete ("未完成")
    await optionalOnlyWrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    expect(
      optionalOnlyWrapper.get(".support-outline-exercise-btn").text(),
    ).toContain("未完成");
    const exNode = optionalOnlyWrapper.get(
      '.lesson-progress-node.is-exercise[data-incomplete="true"]',
    );
    expect(exNode.attributes("title")).toContain("未完成");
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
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
    expect(wrapper.get(".reader-position strong").text()).toBe("2");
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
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
        inserted_page_id: 501,
        question_id: "q-ask-1",
      },
    });
    expect(wrapper.get(".chat-history").text()).toContain(
      "请观察第 2 页的变量首字符说明。",
    );

    // Switch back to a normal PPT slide -> inline_exercise context is automatically cleared!
    await wrapper.get('[aria-label="上一页 PDF"]').trigger("click");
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

    // Segmented LessonProgressBar has 3 groups (Intro [p1], KP1 [p2, ex701, p3], KP2 [p4, ex702])
    const segments = wrapper.findAll(".lesson-progress-segment");
    expect(segments).toHaveLength(3);
    const exerciseNodes = wrapper.findAll(".lesson-progress-node.is-exercise");
    expect(exerciseNodes).toHaveLength(2);
    expect(exerciseNodes[0]!.attributes("data-state")).toBe("correct");
    expect(exerciseNodes[1]!.attributes("data-state")).toBe("wrong");

    // Click exercise node 702 in LessonProgressBar -> jumps directly to Exercise 702
    await exerciseNodes[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain(
      "分支随堂练（有错题）",
    );
    expect(wrapper.get(".lesson-progress-meta").text()).toContain("随堂练习");
    expect(wrapper.get(".lesson-progress-meta").text()).toContain("条件分支");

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

    // Timestamp rendered on narrated Slide 2 (starts at 00:15)
    expect(outlineGroups[1]!.text()).toContain("00:15");

    // Click Slide 3 in structured outline -> jumps directly to Slide 3
    const slide3Row = outlineGroups[1]!
      .findAll(".support-outline-slide-btn")
      .find((b) => b.text().includes("赋值语句"))!;
    await slide3Row.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".reader-position strong").text()).toBe("3");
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("选答热身练习");

    await wrapper.get('input[value="true"]').setValue();
    await wrapper
      .findAll(".inline-question-submit-bar button")[0]!
      .trigger("click");
    await flushPromises();

    // Switch directly to Required Exercise 502 via progress bar BEFORE 501's submit resolves
    const exerciseNodes = wrapper.findAll(".lesson-progress-node.is-exercise");
    expect(exerciseNodes).toHaveLength(2);
    await exerciseNodes[1]!.trigger("click");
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

    // Required Exercise 502 MUST remain incomplete & locked!
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答核心门禁");
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "0 / 1 题已完成",
    );
    expect(wrapper.find(".inline-continue-next").exists()).toBe(false);

    // Clicking Next is still blocked by Required Exercise 502's gate
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答核心门禁");
    expect(wrapper.find(".inline-exercise-gate-notice").exists()).toBe(true);

    // Meanwhile Optional Exercise 501 WAS accurately updated to "correct"
    const updatedNodes = wrapper.findAll(".lesson-progress-node.is-exercise");
    expect(updatedNodes[0]!.attributes("data-state")).toBe("correct");
    expect(updatedNodes[1]!.attributes("data-state")).toBe("unanswered");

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
    expect(wrapper.get(".reader-position strong").text()).toBe("1");
    expect(
      wrapper.get('[aria-label="下一页 PDF"]').attributes("disabled"),
    ).toBeDefined();
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position strong").text()).toBe("1");

    // Retry succeeds -> error banner clears and target Slide 3 is intercepted by Required Exercise 601!
    fail503 = false;
    await retryBtn.trigger("click");
    await flushPromises();

    expect(wrapper.find(".inserted-pages-error-banner").exists()).toBe(false);
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").text()).toContain(
      "本页为必答随堂练习",
    );

    wrapper.unmount();
    mounted.pop();

    // Part B: Late-arriving /inserted-pages response auto-calibrates position back to incomplete required exercise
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

    const lateWrapper = await mountWorkspace({ materialId: 201, initialPage: 3 });
    // While /inserted-pages is still loading, forward navigation is disabled
    expect(
      lateWrapper.get('[aria-label="下一页 PDF"]').attributes("disabled"),
    ).toBeDefined();

    // Late response arrives with incomplete required exercise after Slide 1
    resolveLateInserted(createInsertedPayload([requiredEx]));
    await flushPromises();

    expect(lateWrapper.get(".inline-exercise-card").text()).toContain(
      "必答导言门禁",
    );
    expect(lateWrapper.get(".inline-exercise-gate-notice").text()).toContain(
      "本页为必答随堂练习",
    );
  });

  it("enforces required exercise gates across citations, restored positions, and forward review_page_no backtracks", async () => {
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

    const requiredEx = createInsertedPage({
      id: 601,
      after_page_no: 1,
      review_page_no: 3, // Forward review_page_no AFTER after_page_no (1)!
      title: "必答导言门禁",
      required: true,
      questions: [
        {
          id: "q-gate-1",
          title: "导言必答题",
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
        {
          id: "q-gate-2",
          title: "导言第二题",
          kind: "boolean",
          prompt: "请判断",
          options: [],
          latest_attempt: null,
          attempt_count: 0,
          ever_correct: false,
        },
      ],
      progress: {
        total_questions: 2,
        answered_questions: 1,
        correct_questions: 0,
        completed: false,
        all_correct: false,
        has_wrong: true,
      },
    });

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) return createMaterial(201) as never;
      if (path.startsWith("/materials/201/inserted-pages"))
        return createInsertedPayload([requiredEx]) as never;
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

    // 1) Saved local position at Slide 4 cannot bypass incomplete Required Exercise 601
    sessionStorage.setItem("read:9:4:material-201", "3");
    sessionStorage.setItem("read:9:4:material-201:pdf", "4");

    const wrapper = await mountWorkspace({ materialId: 201 });
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);

    // 2) Forward review_page_no (Slide 3 > Exercise 601 after Slide 1) allows single-page temporary review ONLY
    await wrapper.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-exercise-card").exists()).toBe(false);
    expect(wrapper.get(".reader-position strong").text()).toBe("3");
    expect(wrapper.get(".review-backtrack-banner").text()).toContain(
      "返回刚才的练习页重做",
    );

    // Clicking "下一页 PDF" (toward Slide 4) from temporary forward review is intercepted back to Required Exercise 601!
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);

    // Re-enter forward review on Slide 3 and dismiss banner -> also calibrated back to Required Exercise 601!
    await wrapper.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position strong").text()).toBe("3");
    await wrapper.get(".review-backtrack-close").trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);

    // 3) Go back to Slide 1 and click same-material assistant citation to Slide 4 -> intercepted by Required Exercise 601!
    await wrapper.get('[aria-label="上一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position strong").text()).toBe("1");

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

    expect(wrapper.get(".inline-exercise-card").text()).toContain("必答导言门禁");
    expect(wrapper.get(".inline-exercise-gate-notice").exists()).toBe(true);
  });

  it("deterministically recomputes page progress on idempotent replay or out-of-order receipts without regressing 2/2 or inflating attempt_count", async () => {
    setupDefaultFetch();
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();

    const articles = wrapper.findAll(".inline-question-item");
    await articles[0]!.get('input[value="user_name"]').setValue();
    await articles[0]!.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "1 / 2 题已完成",
    );

    await articles[1]!.get('input[value="false"]').setValue();
    await articles[1]!.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-progress-pill").text()).toContain(
      "2 / 2 题已完成",
    );
    expect(wrapper.find(".inline-continue-next").exists()).toBe(true);

    // Re-submit q-var-1 with the SAME answer -> backend replays cached 1/2 page_progress!
    await articles[0]!.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();
    expect(q1Submits).toBe(2);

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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".inline-exercise-card").text()).toContain("草稿恢复小测");

    // Enter unsubmitted answers on both questions
    const items = wrapper.findAll(".inline-question-item");
    await items[0]!.get('input[value="2fast"]').setValue();
    await items[1]!.get('input[value="false"]').setValue();
    await flushPromises();

    expect(sessionStorage.getItem("read:9:4:material-201:insertedPage")).toBe(
      "501",
    );
    expect(sessionStorage.getItem("read:9:4:material-201:draft:501")).toContain(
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
    const restoredItems = restoredWrapper.findAll(".inline-question-item");
    expect(
      (restoredItems[0]!.get('input[value="2fast"]').element as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (restoredItems[1]!.get('input[value="false"]').element as HTMLInputElement)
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
    expect(sparseWrapper.get(".reader-position strong").text()).toBe("2");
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
    expect(wrapper.get(".reader-position").text()).toContain("首尾跳跃知识点");

    // Page 2 MUST NOT be swallowed into "首尾跳跃知识点"
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position strong").text()).toBe("2");
    expect(wrapper.get(".reader-position").text()).not.toContain(
      "首尾跳跃知识点",
    );

    // Page 3 belongs to "首尾跳跃知识点"
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".reader-position strong").text()).toBe("3");
    expect(wrapper.get(".reader-position").text()).toContain("首尾跳跃知识点");

    // Outline separates Page 2 into "其他页"
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const groups = wrapper.findAll(".support-outline-group");
    expect(groups.map((g) => g.get(".support-outline-group-title").text())).toEqual([
      "首尾跳跃知识点",
      "其他页",
      "首尾跳跃知识点",
      "其他页",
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
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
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
    const exNode = wrapper.get(".lesson-progress-node.is-exercise");
    expect(exNode.attributes("data-state")).toBe("in_progress");
    expect(exNode.attributes("title")).toContain("作答中（1/2 题）");

    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("快速跳转"))!
      .trigger("click");
    const badge = wrapper.get(".support-outline-state-badge");
    expect(badge.attributes("data-state")).toBe("in_progress");
    expect(badge.text()).toBe("作答中");

    // Enter Exercise 501, verify meta bar shows （作答中）
    await wrapper.get('[aria-label="下一页 PDF"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lesson-progress-meta").text()).toContain("（作答中）");

    // Submit wrong answer on Question 2 ("q-part-2"), click review, then return to exercise
    const q2Before = wrapper.get('[data-question-id="q-part-2"]');
    await q2Before.get('input[value="true"]').setValue();
    await q2Before.get(".inline-question-submit-bar button").trigger("click");
    await flushPromises();

    scrollIntoViewMock.mockClear();
    await q2Before.get(".inline-action-review").trigger("click");
    await flushPromises();
    expect(wrapper.find(".review-backtrack-banner").exists()).toBe(true);

    await wrapper.get(".review-backtrack-return").trigger("click");
    await flushPromises();

    const q2After = wrapper.get('[data-question-id="q-part-2"]');
    expect(q2After.classes()).toContain("is-focused-target");
    expect(q2After.attributes("data-focused-question")).toBe("true");
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewMock.mock.instances[0]).toBe(q2After.element);
    expect(q2After.element.contains(document.activeElement)).toBe(true);
  });
});
