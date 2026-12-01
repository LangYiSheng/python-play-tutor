import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export interface PdfThumbnailOptions {
  maxEntries?: number;
  targetWidth?: number;
}

export interface PdfThumbnailCache {
  getCached: (pageNo: number) => string | null;
  requestThumbnail: (pageNo: number) => Promise<string | null>;
  clear: () => void;
}

function isValidImageDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("data:image/") &&
    value.length > 32
  );
}

/**
 * On-demand offscreen PDF page thumbnail renderer with a bounded LRU cache.
 * Never interferes with the primary canvas or ready(page) reading evidence.
 */
export function usePdfThumbnails(
  getDoc: () => PDFDocumentProxy | undefined,
  options: PdfThumbnailOptions = {},
): PdfThumbnailCache {
  const maxEntries = Math.max(1, options.maxEntries ?? 30);
  const targetWidth = Math.max(64, options.targetWidth ?? 204);

  const cache = new Map<number, string>();
  let generation = 0;
  let requestSeq = 0;
  let activePageNo: number | null = null;
  let activeTask: RenderTask | undefined;
  let activePromise: Promise<string | null> | null = null;

  function cancelActiveTask() {
    if (!activeTask) return;
    const taskToCancel = activeTask;
    activeTask = undefined;
    try {
      taskToCancel.cancel();
    } catch {
      /* Cancellation of finished tasks is harmless. */
    }
  }

  function setCached(pageNo: number, dataUrl: string) {
    if (cache.has(pageNo)) {
      cache.delete(pageNo);
    } else if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(pageNo, dataUrl);
  }

  function getCached(pageNo: number): string | null {
    const hit = cache.get(pageNo);
    if (!hit) return null;
    // Refresh LRU recency.
    cache.delete(pageNo);
    cache.set(pageNo, hit);
    return hit;
  }

  function clear() {
    generation += 1;
    requestSeq += 1;
    cancelActiveTask();
    activePageNo = null;
    activePromise = null;
    cache.clear();
  }

  function requestThumbnail(pageNo: number): Promise<string | null> {
    if (!Number.isInteger(pageNo) || pageNo < 1) {
      return Promise.resolve(null);
    }
    const existing = getCached(pageNo);
    if (existing) {
      if (activePageNo !== null && activePageNo !== pageNo) {
        requestSeq += 1;
        cancelActiveTask();
        activePageNo = null;
        activePromise = null;
      }
      return Promise.resolve(existing);
    }
    const doc = getDoc();
    if (!doc || pageNo > doc.numPages || typeof document === "undefined") {
      return Promise.resolve(null);
    }
    if (activePageNo === pageNo && activePromise) {
      return activePromise;
    }

    // Cancel any in-flight render for a different page so at most one RenderTask runs at once.
    cancelActiveTask();
    const ticket = generation;
    const seq = ++requestSeq;
    activePageNo = pageNo;

    const job = (async (): Promise<string | null> => {
      let renderTask: RenderTask | undefined;
      try {
        const page = await doc.getPage(pageNo);
        if (seq !== requestSeq || ticket !== generation || getDoc() !== doc) {
          return null;
        }
        const baseViewport = page.getViewport({ scale: 1 });
        if (
          !baseViewport ||
          !Number.isFinite(baseViewport.width) ||
          baseViewport.width <= 0 ||
          !Number.isFinite(baseViewport.height) ||
          baseViewport.height <= 0
        ) {
          return null;
        }
        const scale = targetWidth / baseViewport.width;
        const viewport = page.getViewport({ scale });
        const offscreen = document.createElement("canvas");
        offscreen.width = Math.max(1, Math.round(viewport.width));
        offscreen.height = Math.max(1, Math.round(viewport.height));
        const context = offscreen.getContext("2d");
        if (!context) return null;

        if (seq !== requestSeq || ticket !== generation || getDoc() !== doc) {
          return null;
        }
        renderTask = page.render({ canvasContext: context, viewport });
        activeTask = renderTask;
        await renderTask.promise;

        if (seq !== requestSeq || ticket !== generation || getDoc() !== doc) {
          return null;
        }

        let dataUrl = "";
        try {
          dataUrl = offscreen.toDataURL("image/jpeg", 0.78);
        } catch {
          dataUrl = "";
        }
        if (!isValidImageDataUrl(dataUrl)) {
          try {
            dataUrl = offscreen.toDataURL("image/png");
          } catch {
            dataUrl = "";
          }
        }
        if (!isValidImageDataUrl(dataUrl)) return null;

        setCached(pageNo, dataUrl);
        return dataUrl;
      } catch {
        return null;
      } finally {
        if (renderTask && activeTask === renderTask) {
          activeTask = undefined;
        }
        if (seq === requestSeq) {
          activePageNo = null;
          activePromise = null;
        }
      }
    })();

    activePromise = job;
    return job;
  }

  return {
    getCached,
    requestThumbnail,
    clear,
  };
}
