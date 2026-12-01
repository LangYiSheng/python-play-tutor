import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { getDocument, type PDFDocumentLoadingTask } from "pdfjs-dist";
import PdfReader from "../src/features/learning/PdfReader.vue";
import { api } from "../src/shared/api";
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { createPinia, setActivePinia } from "pinia";

vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: "" } }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "worker-url" }));
vi.mock("../src/shared/api", () => ({
  api: {
    token: vi.fn(() => "test-token"),
    get: vi.fn(async () => ({ pages: [] })),
    blob: vi.fn(async () => new Blob(["audio"])),
  },
}));
vi.mock("../src/shared/session", () => ({ useSession: () => ({ classroomId: 7 }) }));

const mounted: VueWrapper[] = [];
let width = 800, height = 500, resizeCallback: ResizeObserverCallback;
const renderPage = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
const page = { getViewport: ({ scale }: { scale: number }) => ({ width: 1200 * scale, height: 675 * scale }), render: renderPage };
const document = { numPages: 45, getPage: vi.fn(async () => page), destroy: vi.fn(async () => undefined) };

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  width = 800; height = 500;
  vi.mocked(getDocument).mockReturnValue({ promise: Promise.resolve(document), destroy: vi.fn(async () => undefined) } as unknown as PDFDocumentLoadingTask);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 206, headers: { "Content-Range": "bytes 0-0/1000" } })));
  document.getPage.mockResolvedValue(page);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("pdf-page-stage") ? width : 0; });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("pdf-page-stage") ? height : 0; });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { resizeCallback = callback; }
    observe() { /* Resize notifications are explicitly driven below. */ }
    disconnect() { /* Nothing to detach in jsdom. */ }
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  pdfCache.clear();
  mediaCache.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function reader() {
  const wrapper = mount(PdfReader, { props: { url: "/materials/186/file", page: 34, title: "Python 语言基础" } });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}
async function resize(nextWidth: number, nextHeight: number) {
  width = nextWidth; height = nextHeight;
  resizeCallback([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
  await flushPromises();
}

it("keeps rendering the PDF canvas when narration is unavailable on the current page", async () => {
  const wrapper = mount(PdfReader, { props: { url: "/materials/186/file", materialId: 186, page: 2 } });
  mounted.push(wrapper);
  await flushPromises();
  expect(document.getPage).toHaveBeenCalledWith(2);
  expect(renderPage).toHaveBeenCalled();
  expect(wrapper.get("canvas").isVisible()).toBe(true);
  expect(wrapper.find(".lecture-audio-engine").exists()).toBe(false);
  expect(wrapper.find('[aria-label="播放讲解"]').exists()).toBe(false);
  expect(wrapper.get(".pdf-page-surface").classes()).not.toContain("with-narration");
  expect(getDocument).toHaveBeenCalledWith(expect.objectContaining({
    url: "/api/materials/186/file",
    httpHeaders: { Authorization: "Bearer test-token" },
    disableAutoFetch: true,
    disableStream: true,
  }));
});

describe("PDF reading surface", () => {
  it("fits both dimensions, rerenders on height-only changes and recovers after being hidden", async () => {
    const wrapper = await reader(), canvas = wrapper.get("canvas").element as HTMLCanvasElement;
    expect(canvas.style.width).toBe("800px");
    expect(canvas.style.height).toBe("450px");
    expect(wrapper.get(".game-panel-header-detail").text()).toContain("Python 语言基础");
    expect(wrapper.get(".lpb-page-jump-pill strong").text()).toBe("34");
    expect(wrapper.get(".lpb-page-jump-pill").text()).toContain("第 34 / 45 页");
    expect(wrapper.find(".pdf-pagination").exists()).toBe(false);
    expect(wrapper.find(".lesson-progress-bar").exists()).toBe(false);
    expect(wrapper.findAll(".lpb-kp-seg")).toHaveLength(1);
    expect(wrapper.text()).not.toContain("提取文本");
    await resize(800, 270);
    expect(canvas.style.width).toBe("480px");
    expect(canvas.style.height).toBe("270px");
    const previousRenders = renderPage.mock.calls.length;
    await resize(0, 0);
    expect(renderPage).toHaveBeenCalledTimes(previousRenders);
    await resize(800, 500);
    expect(canvas.style.height).toBe("450px");
    expect(renderPage).toHaveBeenCalledTimes(previousRenders + 1);
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    expect(wrapper.emitted("page")).toEqual([[35]]);
  });
  it("destroys the previous loading task before opening another material", async () => {
    let finish!: (value: typeof document) => void;
    const first = { promise: new Promise<typeof document>(resolve => { finish = resolve; }), destroy: vi.fn(async () => undefined) };
    vi.mocked(getDocument).mockReturnValueOnce(first as unknown as PDFDocumentLoadingTask);
    const wrapper = await reader();
    await wrapper.setProps({ url: "/materials/187/file", page: 1, title: "第二章" });
    await flushPromises();
    expect(first.destroy).toHaveBeenCalled();
    expect(getDocument).toHaveBeenCalledTimes(2);
    finish(document); await flushPromises();
    expect(document.destroy).not.toHaveBeenCalled();
    expect(wrapper.get(".game-panel-header-detail").text()).toContain("第二章");
    expect(wrapper.attributes("aria-busy")).toBe("false");
  });
  it("reuses a recently opened PDF document after remounting the reader", async () => {
    const first = await reader();
    first.unmount();
    mounted.splice(mounted.indexOf(first), 1);
    const second = await reader();
    expect(getDocument).toHaveBeenCalledTimes(1);
    expect(second.get("canvas").isVisible()).toBe(true);
  });
  it("shows page rendering failures and reloads through the visible retry action", async () => {
    document.getPage.mockRejectedValueOnce(new Error("课件无法读取"));
    const wrapper = await reader();
    expect(wrapper.get('[role="alert"]').text()).toContain("课件无法读取");
    expect(wrapper.get("canvas").isVisible()).toBe(false);
    await wrapper.get('[role="alert"] button').trigger("click");
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.attributes("aria-busy")).toBe("false");
    });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.display).not.toBe("none");
    expect((wrapper.get("canvas").element as HTMLCanvasElement).width).toBeGreaterThan(0);
    expect(wrapper.attributes("aria-busy")).toBe("false");
  });
  it("emits ready(null) immediately on page transition or render failure and only emits ready(page) once target page finishes rendering", async () => {
    const wrapper = await reader();
    expect(wrapper.emitted("ready")).toEqual([[null], [null], [34]]);

    let resolveNextPage!: (value: typeof page) => void;
    document.getPage.mockImplementationOnce(
      () =>
        new Promise<typeof page>((resolve) => {
          resolveNextPage = resolve;
        }),
    );

    await wrapper.setProps({ page: 35 });
    expect(wrapper.emitted("ready")?.at(-1)).toEqual([null]);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.display).toBe("none");

    await flushPromises();
    // Still rendering page 35: ready(35) MUST NOT have been emitted yet
    expect(wrapper.emitted("ready")?.at(-1)).toEqual([null]);

    resolveNextPage(page);
    await flushPromises();
    expect(wrapper.emitted("ready")?.at(-1)).toEqual([35]);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.display).not.toBe("none");

    // Subsequent page render failure leaves last emitted state at ready(null)
    document.getPage.mockRejectedValueOnce(new Error("第 36 页损坏"));
    await wrapper.setProps({ page: 36 });
    await flushPromises();
    expect(wrapper.emitted("ready")?.at(-1)).toEqual([null]);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.display).toBe("none");
  });

  it("keeps narration audio mounted and continues playback at 23s during same-page resize rerenders (widescreen/fullscreen)", async () => {
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:narration-resize"),
      revokeObjectURL: vi.fn(),
    });
    vi.mocked(api.get).mockResolvedValueOnce({
      pages: [
        { page_no: 2, text: "第二页讲解", audio: true, audio_seconds: 60 },
        { page_no: 3, text: "第三页讲解", audio: true, audio_seconds: 40 },
      ],
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);

    const wrapper = mount(PdfReader, {
      props: { url: "/materials/186/file", materialId: 186, page: 2 },
    });
    mounted.push(wrapper);
    await flushPromises();

    const audioEl = wrapper.get(".lecture-audio-engine audio").element as HTMLAudioElement;
    Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
    await wrapper.get('[aria-label="播放讲解"]').trigger("click");
    audioEl.currentTime = 23;
    Object.defineProperty(audioEl, "paused", { configurable: true, value: false });
    await wrapper.get(".lecture-audio-engine audio").trigger("play");
    await wrapper.get(".lecture-audio-engine audio").trigger("timeupdate");

    const pausesBefore = pauseSpy.mock.calls.length;
    const readyCountBefore = wrapper.emitted("ready")?.length ?? 0;

    // Hold same-page resize render in-flight so we inspect mid-render state
    let finishResizeRender!: () => void;
    renderPage.mockImplementationOnce(() => ({
      promise: new Promise<void>((resolve) => {
        finishResizeRender = resolve;
      }),
      cancel: vi.fn(),
    }));

    width = 1040;
    height = 640;
    resizeCallback(
      [{ contentRect: { width, height } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
    await flushPromises();

    // Mid-resize: <audio> is NOT unmounted, currentTime stays 23s, pause not called, ready(null) NOT emitted!
    expect(wrapper.get(".lecture-audio-engine audio").element).toBe(audioEl);
    expect(audioEl.currentTime).toBe(23);
    expect(pauseSpy.mock.calls.length).toBe(pausesBefore);
    expect(wrapper.emitted("ready")?.length).toBe(readyCountBefore);
    expect(wrapper.get("canvas").isVisible()).toBe(true);

    finishResizeRender();
    await flushPromises();

    expect(wrapper.get(".lecture-audio-engine audio").element).toBe(audioEl);
    expect(audioEl.currentTime).toBe(23);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.width).toBe("1040px");

    // Switching to page 3 with a render failure still emits ready(null) and hides canvas immediately
    document.getPage.mockRejectedValueOnce(new Error("第 3 页损坏"));
    await wrapper.setProps({ page: 3 });
    await flushPromises();
    expect(wrapper.emitted("ready")?.at(-1)).toEqual([null]);
    expect((wrapper.get("canvas").element as HTMLCanvasElement).style.display).toBe("none");
  });
});
