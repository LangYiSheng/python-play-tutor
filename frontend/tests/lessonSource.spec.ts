import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent } from "vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { api } from "../src/shared/api";
import type { Material, MaterialKind } from "../src/shared/types";
import { useLessonSource } from "../src/features/learning/useLessonSource";

const material = (id: number, kind: MaterialKind = "text"): Material => ({
  id,
  kind,
  title: `资料 ${id}`,
  status: "ready",
  pages: [{ id: id * 10, page_no: 1, title: "第一页", text: "正文" }],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const wrappers: VueWrapper[] = [];
function setup(options: { initialPage?: () => number | undefined } = {}) {
  const owner = {
    active: true,
    materialId: 1,
  };
  let source!: ReturnType<typeof useLessonSource>;
  const ready = vi.fn();
  const wrapper = mount(
    defineComponent({
      setup() {
        source = useLessonSource({
          userId: 1,
          classroomId: 2,
          currentOwner: () => owner.active,
          materialId: () => owner.materialId,
          initialPage: options.initialPage ?? (() => undefined),
          beforeLoad: vi.fn(),
          ready,
        });
        return () => null;
      },
    }),
  );
  wrappers.push(wrapper);
  return { source, owner, ready, wrapper };
}

beforeEach(() => {
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:current"),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("lesson source request ownership", () => {

  it("does not create a media URL after the reader has closed", async () => {
    const download = deferred<Blob>();
    vi.spyOn(api, "get").mockResolvedValue(material(1, "video"));
    const blob = vi.spyOn(api, "blob").mockReturnValue(download.promise);
    const { source, wrapper, ready } = setup();
    const pending = source.load();
    await flushPromises();
    const signal = blob.mock.calls[0]![1]!;
    wrapper.unmount();
    download.resolve(new Blob(["video"]));
    await pending;
    expect(signal.aborted).toBe(true);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });

  it("releases the current video URL when another source replaces it", async () => {
    vi.spyOn(api, "get")
      .mockResolvedValueOnce(material(1, "video"))
      .mockResolvedValueOnce(material(2));
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["video"]));
    const { source, owner } = setup();
    await source.load();
    expect(source.mediaBlob.value).toBe("blob:current");
    owner.materialId = 2;
    await source.load();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:current");
    expect(source.mediaBlob.value).toBe("");
    expect(source.material.value?.id).toBe(2);
  });

  it("ignores a previous account's failed source request", async () => {
    const download = deferred<Material>();
    vi.spyOn(api, "get").mockReturnValue(download.promise);
    const { source, owner, ready } = setup();
    const pending = source.load();
    owner.active = false;
    download.reject(new Error("已退出的账号"));
    await pending;
    expect(source.error.value).toBe("");
    expect(ready).not.toHaveBeenCalled();
  });

  it("keeps the last citation selected when requests complete in reverse order", async () => {
    const first = deferred<Material>();
    vi.spyOn(api, "get").mockImplementation(
      async (path) =>
        (path.startsWith("/materials/2?")
          ? first.promise
          : material(3)) as never,
    );
    const { source } = setup();
    const pending = source.showCitation(2, 1);
    expect(await source.showCitation(3, 1)).toBe(true);
    first.resolve(material(2));
    expect(await pending).toBe(false);
    expect(source.material.value?.id).toBe(3);
  });

  it("retries failed video blob download cleanly via retryMedia", async () => {
    vi.spyOn(api, "get").mockResolvedValue(material(7, "video"));
    const retryDownload = deferred<Blob>();
    const blobSpy = vi
      .spyOn(api, "blob")
      .mockRejectedValueOnce(new Error("网络断开"))
      .mockReturnValueOnce(retryDownload.promise);
    const { source } = setup();
    await source.load();
    expect(source.mediaBlob.value).toBe("");
    expect(source.mediaError.value).toBe("网络断开");
    expect(source.mediaLoading.value).toBe(false);

    const pendingRetry = source.retryMedia();
    expect(source.mediaLoading.value).toBe(true);
    expect(source.mediaError.value).toBe("");
    // Duplicate clicks while loading do not fire parallel blob requests
    await source.retryMedia();
    expect(blobSpy).toHaveBeenCalledTimes(2);

    retryDownload.resolve(new Blob(["recovered"]));
    await pendingRetry;
    expect(source.mediaLoading.value).toBe(false);
    expect(source.mediaError.value).toBe("");
    expect(source.mediaBlob.value).toBe("blob:current");
  });

  it("reconciles initialPage beyond extracted text pages once PDF totalPages arrives without prior saved :pdf state", async () => {
    const pdfMaterial: Material = {
      id: 30,
      kind: "pdf",
      title: "含纯图尾页课件",
      status: "ready",
      media_url: "/materials/30/file",
      pages: [1, 2, 3, 4, 5].map((pageNo) => ({
        id: 300 + pageNo,
        page_no: pageNo,
        title: `第 ${pageNo} 页`,
        text: `第 ${pageNo} 页正文`,
      })),
    };
    vi.spyOn(api, "get").mockResolvedValue(pdfMaterial);
    const { source, owner } = setup({ initialPage: () => 9 });
    owner.materialId = 30;

    await source.load();
    expect(source.pendingSavedPdf.value).toBeNull();
    expect(source.pdfPage.value).toBe(1);

    expect(source.reconcilePdfTotalPages(12)).toBe(9);
    // Consumed after first reconciliation
    expect(source.reconcilePdfTotalPages(12)).toBeNull();
  });

  it("drops stale initialPage reconciliation after learner manually selects another page", async () => {
    const pdfMaterial: Material = {
      id: 31,
      kind: "pdf",
      title: "含纯图尾页课件2",
      status: "ready",
      media_url: "/materials/31/file",
      pages: [1, 2, 3, 4, 5].map((pageNo) => ({
        id: 400 + pageNo,
        page_no: pageNo,
        title: `第 ${pageNo} 页`,
        text: `第 ${pageNo} 页正文`,
      })),
    };
    vi.spyOn(api, "get").mockResolvedValue(pdfMaterial);
    const { source, owner } = setup({ initialPage: () => 9 });
    owner.materialId = 31;

    await source.load();
    expect(source.pdfPage.value).toBe(1);

    source.selectPage(3);
    expect(source.pdfPage.value).toBe(3);
    expect(source.reconcilePdfTotalPages(12)).toBeNull();
    expect(source.pdfPage.value).toBe(3);
  });

  it("surfaces a readable error on unexpected non-self AbortError while keeping self-aborts silent", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(new DOMException("Network aborted", "AbortError"));
    const { source } = setup();
    await source.load();
    expect(source.loading.value).toBe(false);
    expect(source.material.value).toBeUndefined();
    expect(source.error.value).toBe("课程加载中断，请重试");

    // When superseded by a newer request, the older aborted request stays silent and does not clobber the new material.
    const first = deferred<Material>();
    vi.spyOn(api, "get")
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(material(2));
    const { source: source2, owner } = setup();
    const pendingFirst = source2.load();
    owner.materialId = 2;
    await source2.load();
    first.reject(new DOMException("Aborted by new load", "AbortError"));
    await pendingFirst;
    expect(source2.material.value?.id).toBe(2);
    expect(source2.error.value).toBe("");
  });
});
