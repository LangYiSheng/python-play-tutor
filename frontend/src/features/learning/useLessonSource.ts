import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { api, isAbortError } from "../../shared/api";
import {
  migrateReadingPosition,
  pdfResumePage,
} from "../../shared/readingPosition";
import type { Material } from "../../shared/types";

interface LessonSourceContext {
  userId: number | undefined;
  classroomId: number | null;
  currentOwner: () => boolean;
  materialId: () => number;
  initialPage: () => number | undefined;
  beforeLoad?: () => void;
  ready?: () => void;
  shouldDeferRestore?: (loaded: Material) => boolean;
}

/** Owns the current reading source, resume position and private media lifetime. */
export function useLessonSource(context: LessonSourceContext) {
  const material = shallowRef<Material>();
  const loading = ref(true);
  const error = ref("");
  const pageIndex = ref(0);
  const pdfPage = ref(1);
  const pendingSavedPdf = ref<string | null>(null);
  const deferredRestorePage = ref<number | null>(null);
  const mediaBlob = ref("");
  const mediaError = ref("");
  const mediaLoading = ref(false);
  let restoredTextIndex = 0;
  let pendingInitialPdfPage: number | null = null;
  let generation = 0;
  let citationGeneration = 0;
  let disposed = false;
  let sourceController: AbortController | undefined;
  let citationController: AbortController | undefined;
  let mediaController: AbortController | undefined;
  const currentOwner = () => !disposed && context.currentOwner();
  const current = (request: number) => currentOwner() && request === generation;
  const currentPage = computed(() => material.value?.pages[pageIndex.value]);
  const usesPdfReader = computed(() => material.value?.kind === "pdf"
    || (material.value?.kind === "presentation" && material.value.media_url !== null));
  const readingKey = computed(
    () =>
      `read:${context.userId}:${context.classroomId}:${`material-${material.value?.id ?? context.materialId()}`}`,
  );
  const fileUrl = computed(() =>
    material.value
      ? `/materials/${material.value.id}/file?classroom_id=${context.classroomId}`
      : "",
  );

  function releaseMedia() {
    mediaController?.abort();
    mediaController = undefined;
    if (mediaBlob.value) URL.revokeObjectURL(mediaBlob.value);
    mediaBlob.value = "";
    mediaError.value = "";
    mediaLoading.value = false;
  }

  function selectPage(page: number) {
    pendingSavedPdf.value = null;
    pendingInitialPdfPage = null;
    const index =
      material.value?.pages.findIndex((item) => item.page_no === page) ?? -1;
    if (index >= 0) pageIndex.value = index;
    pdfPage.value = page;
  }

  function restorePosition(initial = false) {
    deferredRestorePage.value = null;
    if (
      material.value &&
      context.userId !== undefined &&
      context.classroomId !== null
    )
      migrateReadingPosition(
        sessionStorage,
        context.userId,
        context.classroomId,
        material.value.id,
      );
    const saved = Number(sessionStorage.getItem(readingKey.value) ?? 0);
    const resumePage = (initial ? context.initialPage() : undefined);
    const requested = resumePage
      ? (material.value?.pages.findIndex(
          (page) => page.page_no === resumePage,
        ) ?? 0)
      : saved;
    const clampedIndex = Math.min(
      Math.max(0, Number.isFinite(requested) ? requested : 0),
      Math.max(0, (material.value?.pages.length ?? 1) - 1),
    );
    restoredTextIndex = clampedIndex;
    const rawPdf = sessionStorage.getItem(`${readingKey.value}:pdf`);
    pendingSavedPdf.value = initial ? rawPdf : null;
    const resolvedPdfPage = pdfResumePage(
      material.value?.pages ?? [],
      resumePage,
      rawPdf,
      clampedIndex,
    );
    pendingInitialPdfPage =
      usesPdfReader.value &&
      typeof resumePage === "number" &&
      Number.isInteger(resumePage) &&
      resumePage > 0 &&
      resolvedPdfPage !== resumePage
        ? resumePage
        : null;
    const loaded = material.value;
    const firstPageNo = loaded?.pages[0]?.page_no ?? 1;
    const targetPageNo = usesPdfReader.value
      ? resolvedPdfPage
      : (loaded?.pages[clampedIndex]?.page_no ?? firstPageNo);

    if (
      loaded &&
      context.shouldDeferRestore?.(loaded) &&
      targetPageNo > firstPageNo
    ) {
      deferredRestorePage.value = targetPageNo;
      pageIndex.value = 0;
      pdfPage.value = firstPageNo;
      return;
    }

    pageIndex.value = clampedIndex;
    pdfPage.value = resolvedPdfPage;
  }

  function reconcilePdfTotalPages(totalPages: number): number | null {
    if (
      totalPages <= 0 ||
      (pendingSavedPdf.value === null && pendingInitialPdfPage === null)
    ) {
      return null;
    }
    const savedRaw = pendingSavedPdf.value;
    const requestedInitial = pendingInitialPdfPage;
    pendingSavedPdf.value = null;
    pendingInitialPdfPage = null;
    const textIndex =
      deferredRestorePage.value !== null ? restoredTextIndex : pageIndex.value;
    const desired = pdfResumePage(
      material.value?.pages ?? [],
      requestedInitial ?? context.initialPage(),
      savedRaw,
      textIndex,
      totalPages,
    );
    const baseline = deferredRestorePage.value ?? pdfPage.value;
    return desired !== baseline ? desired : null;
  }

  async function loadMedia(request: number) {
    if (material.value?.kind !== "video") return;
    mediaController?.abort();
    const controller = new AbortController();
    mediaController = controller;
    mediaLoading.value = true;
    mediaError.value = "";
    try {
      const blob = await api.blob(fileUrl.value, controller.signal);
      if (current(request) && mediaController === controller) {
        mediaBlob.value = URL.createObjectURL(blob);
      }
    } catch (cause) {
      if (
        current(request) &&
        mediaController === controller &&
        !controller.signal.aborted
      ) {
        mediaError.value =
          cause instanceof Error ? cause.message : "视频不可用";
      }
    } finally {
      if (current(request) && mediaController === controller) {
        mediaLoading.value = false;
      }
    }
  }

  async function retryMedia() {
    if (
      material.value?.kind !== "video" ||
      mediaBlob.value ||
      mediaLoading.value
    ) {
      return;
    }
    await loadMedia(generation);
  }

  async function load() {
    sourceController?.abort();
    citationController?.abort();
    citationController = undefined;
    const controller = new AbortController();
    sourceController = controller;
    const request = ++generation;
    citationGeneration++;
    deferredRestorePage.value = null;
    pendingInitialPdfPage = null;
    restoredTextIndex = 0;
    context.beforeLoad?.();
    loading.value = true;
    error.value = "";
    releaseMedia();
    try {
      const loaded = await api.get<Material>(
        `/materials/${context.materialId()}?classroom_id=${context.classroomId}`,
        controller.signal,
      );
      if (!current(request) || controller.signal.aborted) return;
      material.value = loaded;
      restorePosition(true);
      await loadMedia(request);
    } catch (cause) {
      if (current(request) && !controller.signal.aborted) {
        error.value = isAbortError(cause)
          ? "课程加载中断，请重试"
          : cause instanceof Error
            ? cause.message
            : "课程读取失败";
      }
    } finally {
      if (current(request)) {
        loading.value = false;
        context.ready?.();
      }
    }
  }

  async function showCitation(id: number, page: number) {
    const request = generation;
    const citation = ++citationGeneration;
    citationController?.abort();
    citationController = undefined;
    pendingInitialPdfPage = null;
    let switchedMaterial = false;
    if (id !== material.value?.id) {
      const controller = new AbortController();
      citationController = controller;
      let loaded: Material;
      try {
        loaded = await api.get<Material>(
          `/materials/${id}?classroom_id=${context.classroomId}`,
          controller.signal,
        );
      } catch (cause) {
        if (controller.signal.aborted || isAbortError(cause) || !current(request) || citation !== citationGeneration) {
          return false;
        }
        throw cause;
      }
      if (!current(request) || citation !== citationGeneration || controller.signal.aborted) return false;
      deferredRestorePage.value = null;
      restoredTextIndex = 0;
      context.beforeLoad?.();
      releaseMedia();
      material.value = loaded;
      switchedMaterial = true;
      await loadMedia(request);
    }
    if (!current(request) || citation !== citationGeneration) return false;
    const loaded = material.value;
    const firstPageNo = loaded?.pages[0]?.page_no ?? 1;
    if (
      switchedMaterial &&
      loaded &&
      context.shouldDeferRestore?.(loaded) &&
      page > firstPageNo
    ) {
      deferredRestorePage.value = page;
      pageIndex.value = 0;
      pdfPage.value = firstPageNo;
      return true;
    }
    selectPage(page);
    return true;
  }

  onBeforeUnmount(() => {
    disposed = true;
    generation++;
    sourceController?.abort();
    sourceController = undefined;
    citationController?.abort();
    citationController = undefined;
    releaseMedia();
  });
  return {
    material,
    loading,
    error,
    pageIndex,
    pdfPage,
    pendingSavedPdf,
    deferredRestorePage,
    mediaBlob,
    mediaError,
    mediaLoading,
    currentPage,
    usesPdfReader,
    readingKey,
    fileUrl,
    currentOwner,
    generation: () => generation,
    load,
    retryMedia,
    selectPage,
    reconcilePdfTotalPages,
    showCitation,
  };
}
