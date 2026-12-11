import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { fileBlob } from "@/lib/api";
import { narrationApi, type NarrationPage } from "./api";

const THUMB_MAX_CACHE = 48;
const thumbUrlCache = new Map<string, string>();
const thumbRefCount = new Map<string, number>();

function cacheKeyOf(courseId: number, materialId: number, pageNo: number): string {
  return `${courseId}:${materialId}:${pageNo}`;
}

function retainThumb(key: string): string | null {
  const existing = thumbUrlCache.get(key);
  if (!existing) return null;
  thumbRefCount.set(key, (thumbRefCount.get(key) ?? 0) + 1);
  // Refresh LRU position
  thumbUrlCache.delete(key);
  thumbUrlCache.set(key, existing);
  return existing;
}

function storeThumb(key: string, url: string): void {
  const prev = thumbUrlCache.get(key);
  if (prev && prev !== url) {
    URL.revokeObjectURL(prev);
  }
  thumbUrlCache.set(key, url);
  thumbRefCount.set(key, (thumbRefCount.get(key) ?? 0) + 1);
  // Evict oldest unreferenced entries if cache exceeds bound
  if (thumbUrlCache.size > THUMB_MAX_CACHE) {
    for (const [entryKey, entryUrl] of thumbUrlCache) {
      if (thumbUrlCache.size <= THUMB_MAX_CACHE) break;
      if ((thumbRefCount.get(entryKey) ?? 0) <= 0) {
        URL.revokeObjectURL(entryUrl);
        thumbUrlCache.delete(entryKey);
        thumbRefCount.delete(entryKey);
      }
    }
  }
}

function releaseThumb(key: string): void {
  const next = Math.max(0, (thumbRefCount.get(key) ?? 1) - 1);
  thumbRefCount.set(key, next);
}

export function SlidePageThumbnail({
  courseId,
  materialId,
  page,
  activePageImage,
  className,
  compact = false,
}: {
  courseId: number;
  materialId: number;
  page: NarrationPage;
  /** Optional already-loaded object URL when this page is currently active in usePageMedia. */
  activePageImage?: string;
  className?: string;
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [thumbUrl, setThumbUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (activePageImage) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [activePageImage]);

  useEffect(() => {
    if (activePageImage) {
      setFailed(false);
      return;
    }
    if (!visible) return;
    const key = cacheKeyOf(courseId, materialId, page.page_no);
    const cached = retainThumb(key);
    if (cached) {
      setThumbUrl(cached);
      setFailed(false);
      return () => releaseThumb(key);
    }

    const controller = new AbortController();
    let retained = false;
    setFailed(false);
    void fileBlob(narrationApi.pageImage(courseId, materialId, page.page_no), controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith("image/")) {
          setFailed(true);
          return;
        }
        const url = URL.createObjectURL(blob);
        storeThumb(key, url);
        retained = true;
        setThumbUrl(url);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });

    return () => {
      controller.abort();
      if (retained) releaseThumb(key);
    };
  }, [activePageImage, courseId, materialId, page.page_no, visible]);

  const imgSrc = activePageImage || thumbUrl;
  const snippet = (page.digest?.text || page.source_text || page.raw_text || "").trim();

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative aspect-[16/10] w-full overflow-hidden rounded-md border border-border/75 bg-muted/35 select-none",
        className,
      )}
    >
      {imgSrc && !failed ? (
        <img
          src={imgSrc}
          alt={`第 ${page.page_no} 页：${page.title || "课件画面"}`}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full bg-white object-contain"
        />
      ) : (
        <div
          className={cn(
            "flex h-full w-full flex-col justify-between bg-background/95 text-left",
            compact ? "p-2" : "p-3.5",
          )}
        >
          <div className="space-y-1 overflow-hidden">
            <div
              className={cn(
                "truncate font-semibold text-foreground",
                compact ? "text-[10px] leading-snug" : "text-xs leading-snug",
              )}
            >
              {page.title || `第 ${page.page_no} 页`}
            </div>
            {snippet && (
              <p
                className={cn(
                  "text-muted-foreground",
                  compact ? "line-clamp-3 text-[9px] leading-tight" : "line-clamp-5 text-[11px] leading-relaxed",
                )}
              >
                {snippet}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between text-[9px] text-muted-foreground/75 tabular-nums">
            <span>P{page.page_no}</span>
            {page.source_chars > 0 && !compact && <span>{page.source_chars} 字</span>}
          </div>
        </div>
      )}
    </div>
  );
}
