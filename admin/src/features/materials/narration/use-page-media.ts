import { narrationApi } from "@/features/materials/narration/api";
import { errorMessage, fileBlob } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function usePageMedia(
  courseId: number,
  materialId: number,
  pageNo: number | null,
  _saved: string,
) {
  const [clip, setClipState] = useState("");
  const [audioLoading, setAudioLoading] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [pageImage, setPageImage] = useState("");
  const [pagePdf, setPagePdf] = useState("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const usePdfModeRef = useRef(false);
  const mountedRef = useRef(true);
  const audioGeneration = useRef(0);
  const audioAbortRef = useRef<AbortController | null>(null);
  const clipUrlRef = useRef("");

  const revokeStoredClipUrl = useCallback(() => {
    if (clipUrlRef.current) {
      URL.revokeObjectURL(clipUrlRef.current);
      clipUrlRef.current = "";
    }
  }, []);

  const setClip = useCallback((nextUrl: string) => {
    if (clipUrlRef.current && clipUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(clipUrlRef.current);
    }
    clipUrlRef.current = nextUrl;
    if (mountedRef.current) {
      setClipState(nextUrl);
    } else if (nextUrl) {
      clipUrlRef.current = "";
      URL.revokeObjectURL(nextUrl);
    }
  }, []);

  const beginAudioLoad = useCallback(() => {
    audioAbortRef.current?.abort();
    const controller = new AbortController();
    audioAbortRef.current = controller;
    const ticket = ++audioGeneration.current;
    revokeStoredClipUrl();
    if (mountedRef.current) {
      setClipState("");
      setAudioLoading(true);
    }
    return { ticket, signal: controller.signal };
  }, [revokeStoredClipUrl]);

  const invalidateAudio = useCallback(() => {
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    ++audioGeneration.current;
    revokeStoredClipUrl();
    if (mountedRef.current) {
      setClipState("");
      setAudioLoading(false);
    }
  }, [revokeStoredClipUrl]);

  const loadPageAudio = useCallback(
    async (targetPageNo: number, onError?: (msg: string) => void) => {
      const { ticket, signal } = beginAudioLoad();
      try {
        const blob = await fileBlob(
          narrationApi.audioFile(courseId, materialId, targetPageNo),
          signal,
        );
        if (!mountedRef.current || signal.aborted || ticket !== audioGeneration.current) {
          return;
        }
        const url = URL.createObjectURL(blob);
        clipUrlRef.current = url;
        if (!mountedRef.current || signal.aborted || ticket !== audioGeneration.current) {
          if (clipUrlRef.current === url) {
            clipUrlRef.current = "";
          }
          URL.revokeObjectURL(url);
          return;
        }
        setClipState(url);
      } catch (err) {
        if (
          !mountedRef.current ||
          signal.aborted ||
          isAbortError(err) ||
          ticket !== audioGeneration.current
        ) {
          return;
        }
        onError?.(errorMessage(err));
      } finally {
        if (mountedRef.current && ticket === audioGeneration.current) {
          audioAbortRef.current = null;
          setAudioLoading(false);
        }
      }
    },
    [courseId, materialId, beginAudioLoad],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      audioAbortRef.current?.abort();
      audioAbortRef.current = null;
      ++audioGeneration.current;
      revokeStoredClipUrl();
    };
  }, [revokeStoredClipUrl]);

  useEffect(() => {
    usePdfModeRef.current = false;
  }, [courseId, materialId]);

  useEffect(() => {
    // 切页必须停掉上一页并立即释放试听加载态与旧音频 URL。
    invalidateAudio();
    return () => {
      audioAbortRef.current?.abort();
      audioAbortRef.current = null;
      ++audioGeneration.current;
      revokeStoredClipUrl();
    };
  }, [courseId, materialId, pageNo, invalidateAudio, revokeStoredClipUrl]);

  useEffect(() => {
    if (pageNo === null) return;
    const controller = new AbortController();
    let createdImageUrl = "";
    let createdPdfUrl = "";
    setPageImage("");
    setPagePdf("");

    const loadPagePdf = async () => {
      if (controller.signal.aborted) return;
      setImageFailed(true);
      setPdfLoading(true);
      try {
        const blob = await fileBlob(
          narrationApi.pagePdf(courseId, materialId, pageNo),
          controller.signal,
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        if (blob.type === "application/pdf") {
          createdPdfUrl = URL.createObjectURL(blob);
          if (controller.signal.aborted || !mountedRef.current) {
            URL.revokeObjectURL(createdPdfUrl);
            createdPdfUrl = "";
            return;
          }
          setPagePdf(createdPdfUrl);
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        // Non-PDF or unavailable preview; fall back to slide text.
      } finally {
        if (!controller.signal.aborted && mountedRef.current) setPdfLoading(false);
      }
    };

    void (async () => {
      if (usePdfModeRef.current) {
        await loadPagePdf();
        return;
      }
      setImageFailed(false);
      setPdfLoading(false);
      try {
        const blob = await fileBlob(
          narrationApi.pageImage(courseId, materialId, pageNo),
          controller.signal,
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        createdImageUrl = URL.createObjectURL(blob);
        if (controller.signal.aborted || !mountedRef.current) {
          URL.revokeObjectURL(createdImageUrl);
          createdImageUrl = "";
          return;
        }
        setPageImage(createdImageUrl);
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        usePdfModeRef.current = true;
        await loadPagePdf();
      }
    })();

    return () => {
      controller.abort();
      if (createdImageUrl) {
        URL.revokeObjectURL(createdImageUrl);
        createdImageUrl = "";
      }
      if (createdPdfUrl) {
        URL.revokeObjectURL(createdPdfUrl);
        createdPdfUrl = "";
      }
    };
  }, [courseId, materialId, pageNo]);

  return {
    clip,
    setClip,
    audioLoading,
    loadPageAudio,
    imageFailed,
    setImageFailed,
    pageImage,
    setPageImage,
    pagePdf,
    pdfLoading,
    audioGeneration,
    beginAudioLoad,
    invalidateAudio,
  };
}
