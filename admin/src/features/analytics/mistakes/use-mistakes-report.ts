import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  analyticsScopeKey,
  analyticsScopeQuery,
  matchesScopeEcho,
  type AnalyticsScope,
} from "@/lib/analytics-scope";
import { useResource } from "@/lib/use-resource";
import type {
  AnalyticsChapterOption,
  AnalyticsClassroomOption,
} from "../types";
import type {
  MistakeSort,
  MistakeSourceFilter,
  MistakesReport,
  MistakesTab,
} from "./types";

export function useMistakesReport({
  courseId,
  scope,
  tab,
  source,
  chapterId,
  kpFilter,
  search,
  sort,
  page,
  size,
}: {
  courseId: number;
  scope: AnalyticsScope;
  tab: MistakesTab;
  source: MistakeSourceFilter;
  chapterId: number | null;
  kpFilter: number | null;
  search: string;
  sort: MistakeSort;
  page: number;
  size: number;
}) {
  const scopeKey = analyticsScopeKey(scope);
  const pointsCacheKey = `${courseId}::${scopeKey}::${source}::${chapterId ?? "all"}`;
  const [cachedMap, setCachedMap] = useState<{
    key: string;
    report: MistakesReport;
  } | null>(null);
  const [lastSnapshot, setLastSnapshot] = useState<{
    scope: string;
    report: MistakesReport;
  } | null>(null);
  const [meta, setMeta] = useState<{
    courseId: number;
    loaded: boolean;
    classrooms: AnalyticsClassroomOption[];
    chapters: AnalyticsChapterOption[];
  }>({
    courseId,
    loaded: false,
    classrooms: [],
    chapters: [],
  });
  const [reloadVersion, setReloadVersion] = useState(0);
  const fullScopeKey = `${courseId}::${scopeKey}`;
  const prevScopeRef = useRef(fullScopeKey);

  const requestPath = useMemo(() => {
    const params = new URLSearchParams(analyticsScopeQuery(scope));
    if (source !== "all") params.set("source", source);
    if (chapterId !== null) params.set("chapter_id", String(chapterId));
    if (tab === "map") {
      params.set("include", "points");
      params.set("page", "1");
      params.set("size", String(size));
    } else {
      params.set("include", "questions");
      if (kpFilter !== null) params.set("knowledge_point_id", String(kpFilter));
      const trimmed = search.trim();
      if (trimmed) params.set("search", trimmed);
      params.set("sort", sort);
      params.set("page", String(Math.min(10000, Math.max(1, Math.trunc(page)))));
      params.set("size", String(size));
    }
    return `/teacher/courses/${courseId}/analytics/mistakes?${params}`;
  }, [courseId, scope, tab, source, chapterId, kpFilter, search, sort, page, size]);

  const mapCacheHit = tab === "map" && cachedMap?.key === pointsCacheKey;
  const resource = useResource<MistakesReport>(
    mapCacheHit ? null : requestPath,
    reloadVersion,
  );

  const scopeMismatch = Boolean(
    resource.data &&
      resource.data.course_id === courseId &&
      !matchesScopeEcho(scope, resource.data, { allowMissing: scope.kind === "active" }),
  );
  const validFetched = useMemo(() => {
    const raw = resource.data;
    if (!raw || raw.course_id !== courseId) return null;
    if (!matchesScopeEcho(scope, raw, { allowMissing: scope.kind === "active" })) return null;
    return raw;
  }, [resource.data, courseId, scope]);

  useEffect(() => {
    if (prevScopeRef.current !== fullScopeKey) {
      prevScopeRef.current = fullScopeKey;
      setCachedMap(null);
      setLastSnapshot(null);
    }
  }, [fullScopeKey]);

  useEffect(() => {
    if (!validFetched) return;
    setLastSnapshot({ scope: fullScopeKey, report: validFetched });
    setMeta({
      courseId,
      loaded: true,
      classrooms: validFetched.classrooms ?? [],
      chapters: validFetched.chapters ?? [],
    });
    if (tab === "map") {
      setCachedMap({ key: pointsCacheKey, report: validFetched });
    }
  }, [validFetched, fullScopeKey, courseId, tab, pointsCacheKey]);

  const reloadResource = resource.reload;
  const reload = useCallback(() => {
    setCachedMap(null);
    setReloadVersion((v) => v + 1);
    reloadResource();
  }, [reloadResource]);

  const sameScopeFallback =
    lastSnapshot?.scope === fullScopeKey ? lastSnapshot.report : null;
  const activeData = mapCacheHit
    ? cachedMap.report
    : (validFetched ?? (resource.loading ? sameScopeFallback : null));
  const knowledgePoints =
    cachedMap?.key === pointsCacheKey
      ? cachedMap.report.knowledge_points
      : (validFetched?.knowledge_points ?? []);

  return {
    data: activeData,
    loading: mapCacheHit ? false : resource.loading,
    error: mapCacheHit
      ? ""
      : scopeMismatch
        ? "统计范围与返回数据不一致，请重试。"
        : resource.error,
    reload,
    knowledgePoints,
    hasLoadedMeta: Boolean(activeData) || (meta.courseId === courseId && meta.loaded),
    classrooms:
      activeData?.classrooms ?? (meta.courseId === courseId ? meta.classrooms : []),
    chapters: activeData?.chapters ?? (meta.courseId === courseId ? meta.chapters : []),
  };
}
