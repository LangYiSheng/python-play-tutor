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
import type { AssistantStatsReport } from "./types";
import { clampAssistantPage, type AssistantUrlState } from "./use-assistant-url-state";

export function buildAssistantViewPath(
  courseId: number,
  scope: AnalyticsScope,
  url: AssistantUrlState,
  committedSearch: string,
  pageSize: number,
): string {
  const params = new URLSearchParams(analyticsScopeQuery(scope));
  params.set("view", url.tab);
  if (url.scene !== "all") params.set("scene", url.scene);
  if (url.chapterId !== null) params.set("chapter_id", String(url.chapterId));

  if (url.tab === "overview") {
    params.set("trend", url.trend);
  } else if (url.tab === "pages") {
    if (url.pMaterial !== null) params.set("material_id", String(url.pMaterial));
    if (url.pMaterial !== null && url.pPageNo !== null) {
      params.set("page_no", String(url.pPageNo));
    }
    params.set("sort", url.pSort);
    if (committedSearch.trim()) params.set("search", committedSearch.trim());
    params.set("page", String(clampAssistantPage(url.pPage)));
    params.set("size", String(pageSize));
  } else if (url.tab === "questions") {
    if (url.qSource !== "all") params.set("question_source", url.qSource);
    params.set("sort", url.qSort);
    if (committedSearch.trim()) params.set("search", committedSearch.trim());
    params.set("page", String(clampAssistantPage(url.qPage)));
    params.set("size", String(pageSize));
  } else if (url.tab === "students") {
    params.set("sort", url.sSort);
    if (committedSearch.trim()) params.set("search", committedSearch.trim());
    params.set("page", String(clampAssistantPage(url.sPage)));
    params.set("size", String(pageSize));
  } else {
    if (url.mStudent !== null) params.set("student_id", String(url.mStudent));
    if (url.mMaterial !== null) params.set("material_id", String(url.mMaterial));
    if (url.mPageNo !== null) params.set("page_no", String(url.mPageNo));
    if (url.mQuestion) params.set("question_id", url.mQuestion);
    if (url.mQSource) params.set("question_source", url.mQSource);
    if (url.mDateFrom) params.set("date_from", url.mDateFrom);
    if (url.mDateTo) params.set("date_to", url.mDateTo);
    if (committedSearch.trim()) params.set("search", committedSearch.trim());
    params.set("page", String(clampAssistantPage(url.mPage)));
    params.set("size", String(pageSize));
  }
  return `/teacher/courses/${courseId}/analytics/assistant?${params}`;
}

export function useAssistantView({
  courseId,
  scope,
  urlState,
  committedSearch,
  pageSize,
}: {
  courseId: number;
  scope: AnalyticsScope;
  urlState: AssistantUrlState;
  committedSearch: string;
  pageSize: number;
}) {
  const scopeKey = analyticsScopeKey(scope);
  const fullScopeKey = `${courseId}::${scopeKey}`;
  const cacheRef = useRef<Map<string, AssistantStatsReport>>(new Map());
  const prevScopeRef = useRef(fullScopeKey);
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const [lastSnapshot, setLastSnapshot] = useState<{
    scope: string;
    report: AssistantStatsReport;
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

  if (prevScopeRef.current !== fullScopeKey) {
    prevScopeRef.current = fullScopeKey;
    cacheRef.current.clear();
  }

  const requestPath = useMemo(
    () => buildAssistantViewPath(courseId, scope, urlState, committedSearch, pageSize),
    [courseId, scope, urlState, committedSearch, pageSize],
  );

  const cachedData = cacheRef.current.get(requestPath) ?? null;
  const resource = useResource<AssistantStatsReport>(
    cachedData ? null : requestPath,
    cacheEpoch,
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
    if (!validFetched) return;
    const cache = cacheRef.current;
    if (cache.size >= 32 && !cache.has(requestPath)) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(requestPath, validFetched);
    setLastSnapshot({ scope: fullScopeKey, report: validFetched });
    setMeta({
      courseId,
      loaded: true,
      classrooms: validFetched.classrooms ?? [],
      chapters: validFetched.chapter_options ?? [],
    });
  }, [validFetched, requestPath, fullScopeKey, courseId]);

  useEffect(() => {
    setLastSnapshot((prev) => (prev && prev.scope !== fullScopeKey ? null : prev));
  }, [fullScopeKey]);

  const reloadResource = resource.reload;
  const reload = useCallback(() => {
    cacheRef.current.clear();
    setCacheEpoch((v) => v + 1);
    reloadResource();
  }, [reloadResource]);

  const sameScopeFallback =
    lastSnapshot?.scope === fullScopeKey ? lastSnapshot.report : null;
  const activeData =
    cachedData ?? validFetched ?? (resource.loading ? sameScopeFallback : null);
  return {
    data: activeData,
    loading: cachedData ? false : resource.loading,
    error: cachedData
      ? ""
      : scopeMismatch
        ? "统计范围与返回数据不一致，请重试。"
        : resource.error,
    reload,
    hasLoadedMeta: Boolean(activeData) || (meta.courseId === courseId && meta.loaded),
    classrooms:
      activeData?.classrooms ?? (meta.courseId === courseId ? meta.classrooms : []),
    chapters:
      activeData?.chapter_options ?? (meta.courseId === courseId ? meta.chapters : []),
  };
}
