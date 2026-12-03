import { useCallback, useEffect, useState } from "react";
import type {
  AssistantSceneFilter,
  AssistantTab,
  PageSort,
  QuestionHotspotSort,
  QuestionSourceFilter,
  StudentSort,
  TrendRange,
} from "./types";

export const ASSISTANT_MAX_PAGE = 10000;

export function clampAssistantPage(n: number): number {
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(Math.trunc(n), ASSISTANT_MAX_PAGE);
}

export interface AssistantUrlState {
  tab: AssistantTab;
  scene: AssistantSceneFilter;
  chapterId: number | null;
  trend: TrendRange;
  pMaterial: number | null;
  pPageNo: number | null;
  pSort: PageSort;
  pSearch: string;
  pPage: number;
  qSource: "all" | QuestionSourceFilter;
  qSort: QuestionHotspotSort;
  qSearch: string;
  qPage: number;
  sSort: StudentSort;
  sSearch: string;
  sPage: number;
  mStudent: number | null;
  mMaterial: number | null;
  mPageNo: number | null;
  mQuestion: string | null;
  mQSource: QuestionSourceFilter | null;
  mDateFrom: string | null;
  mDateTo: string | null;
  mSearch: string;
  mPage: number;
  from: AssistantTab | null;
}

const VALID_TABS = new Set<AssistantTab>(["overview", "pages", "questions", "students", "messages"]);
const VALID_SCENES = new Set<AssistantSceneFilter>(["all", "learning", "practice"]);
const VALID_TRENDS = new Set<TrendRange>(["7", "30", "all"]);
const VALID_P_SORTS = new Set<PageSort>(["questions", "students", "page", "recent"]);
const VALID_Q_SORTS = new Set<QuestionHotspotSort>(["questions", "students", "recent"]);
const VALID_S_SORTS = new Set<StudentSort>(["questions", "recent", "sessions"]);

function posInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function pageInt(raw: string | null): number {
  const n = posInt(raw);
  if (n === null) return 1;
  return clampAssistantPage(n);
}

function normalizeAssistantPages(s: AssistantUrlState): AssistantUrlState {
  return {
    ...s,
    pPage: clampAssistantPage(s.pPage),
    qPage: clampAssistantPage(s.qPage),
    sPage: clampAssistantPage(s.sPage),
    mPage: clampAssistantPage(s.mPage),
  };
}

function clearAssistantDrilldowns(prev: AssistantUrlState): AssistantUrlState {
  return {
    ...prev,
    pMaterial: null,
    pPageNo: null,
    pPage: 1,
    qPage: 1,
    sPage: 1,
    mStudent: null,
    mMaterial: null,
    mPageNo: null,
    mQuestion: null,
    mQSource: null,
    mDateFrom: null,
    mDateTo: null,
    mPage: 1,
    from: null,
  };
}

function isoDate(raw: string | null): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  return raw;
}

export function readAssistantUrlState(searchStr: string): AssistantUrlState {
  const p = new URLSearchParams(searchStr);
  const rawTab = p.get("tab") as AssistantTab | null;
  const tab: AssistantTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : "overview";
  const rawScene = p.get("scene") as AssistantSceneFilter | null;
  const scene: AssistantSceneFilter = rawScene && VALID_SCENES.has(rawScene) ? rawScene : "all";
  const rawTrend = p.get("trend") as TrendRange | null;
  const trend: TrendRange = rawTrend && VALID_TRENDS.has(rawTrend) ? rawTrend : "30";
  const rawPSort = p.get("p_sort") as PageSort | null;
  const pSort: PageSort = rawPSort && VALID_P_SORTS.has(rawPSort) ? rawPSort : "questions";
  const rawQSource = p.get("q_source");
  const qSource: "all" | QuestionSourceFilter =
    rawQSource === "inline" || rawQSource === "practice" ? rawQSource : "all";
  const rawQSort = p.get("q_sort") as QuestionHotspotSort | null;
  const qSort: QuestionHotspotSort =
    rawQSort && VALID_Q_SORTS.has(rawQSort) ? rawQSort : "questions";
  const rawSSort = p.get("s_sort") as StudentSort | null;
  const sSort: StudentSort = rawSSort && VALID_S_SORTS.has(rawSSort) ? rawSSort : "questions";
  const rawMQSource = p.get("m_q_source");
  const mQSource: QuestionSourceFilter | null =
    rawMQSource === "inline" || rawMQSource === "practice" ? rawMQSource : null;
  const rawFrom = p.get("from") as AssistantTab | null;
  const from: AssistantTab | null =
    rawFrom && VALID_TABS.has(rawFrom) && rawFrom !== "messages" ? rawFrom : null;

  return {
    tab,
    scene,
    chapterId: posInt(p.get("chapter")),
    trend,
    pMaterial: posInt(p.get("p_material")),
    pPageNo: posInt(p.get("p_page_no")),
    pSort,
    pSearch: (p.get("p_search") ?? "").slice(0, 200),
    pPage: pageInt(p.get("p_page")),
    qSource,
    qSort,
    qSearch: (p.get("q_search") ?? "").slice(0, 200),
    qPage: pageInt(p.get("q_page")),
    sSort,
    sSearch: (p.get("s_search") ?? "").slice(0, 200),
    sPage: pageInt(p.get("s_page")),
    mStudent: posInt(p.get("m_student")),
    mMaterial: posInt(p.get("m_material")),
    mPageNo: posInt(p.get("m_page_no")),
    mQuestion: p.get("m_question")?.trim() || null,
    mQSource,
    mDateFrom: isoDate(p.get("m_from")),
    mDateTo: isoDate(p.get("m_to")),
    mSearch: (p.get("m_search") ?? "").slice(0, 200),
    mPage: pageInt(p.get("m_page")),
    from,
  };
}

function setOrDel(params: URLSearchParams, key: string, val: string | null | undefined): void {
  if (!val) params.delete(key);
  else params.set(key, val);
}

function writeAssistantParams(s: AssistantUrlState, push: boolean): void {
  const url = new URL(location.href);
  const p = url.searchParams;
  setOrDel(p, "tab", s.tab === "overview" ? null : s.tab);
  setOrDel(p, "scene", s.scene === "all" ? null : s.scene);
  setOrDel(p, "chapter", s.chapterId ? String(s.chapterId) : null);
  setOrDel(p, "trend", s.trend === "30" ? null : s.trend);
  setOrDel(p, "p_material", s.pMaterial ? String(s.pMaterial) : null);
  setOrDel(p, "p_page_no", s.pMaterial && s.pPageNo ? String(s.pPageNo) : null);
  setOrDel(p, "p_sort", s.pSort === "questions" ? null : s.pSort);
  setOrDel(p, "p_search", s.pSearch.trim() || null);
  setOrDel(p, "p_page", s.pPage > 1 ? String(clampAssistantPage(s.pPage)) : null);
  setOrDel(p, "q_source", s.qSource === "all" ? null : s.qSource);
  setOrDel(p, "q_sort", s.qSort === "questions" ? null : s.qSort);
  setOrDel(p, "q_search", s.qSearch.trim() || null);
  setOrDel(p, "q_page", s.qPage > 1 ? String(clampAssistantPage(s.qPage)) : null);
  setOrDel(p, "s_sort", s.sSort === "questions" ? null : s.sSort);
  setOrDel(p, "s_search", s.sSearch.trim() || null);
  setOrDel(p, "s_page", s.sPage > 1 ? String(clampAssistantPage(s.sPage)) : null);
  setOrDel(p, "m_student", s.mStudent ? String(s.mStudent) : null);
  setOrDel(p, "m_material", s.mMaterial ? String(s.mMaterial) : null);
  setOrDel(p, "m_page_no", s.mPageNo ? String(s.mPageNo) : null);
  setOrDel(p, "m_question", s.mQuestion);
  setOrDel(p, "m_q_source", s.mQSource);
  setOrDel(p, "m_from", s.mDateFrom);
  setOrDel(p, "m_to", s.mDateTo);
  setOrDel(p, "m_search", s.mSearch.trim() || null);
  setOrDel(p, "m_page", s.mPage > 1 ? String(clampAssistantPage(s.mPage)) : null);
  setOrDel(p, "from", s.from);

  const nextUrl = `${url.pathname}${p.toString() ? `?${p}` : ""}`;
  if (nextUrl === `${location.pathname}${location.search}`) return;
  if (push) history.pushState(history.state, "", nextUrl);
  else history.replaceState(history.state, "", nextUrl);
}

function canonicalizeClampedPageParams(): void {
  const url = new URL(location.href);
  const p = url.searchParams;
  let changed = false;
  for (const key of ["p_page", "q_page", "s_page", "m_page"] as const) {
    const raw = p.get(key);
    if (!raw) continue;
    const parsed = posInt(raw);
    if (parsed !== null && parsed > ASSISTANT_MAX_PAGE) {
      p.set(key, String(ASSISTANT_MAX_PAGE));
      changed = true;
    }
  }
  if (!changed) return;
  const nextUrl = `${url.pathname}${p.toString() ? `?${p}` : ""}`;
  history.replaceState(history.state, "", nextUrl);
}

export function useAssistantUrlState(resetKey = "") {
  const [state, setState] = useState<AssistantUrlState>(() =>
    readAssistantUrlState(location.search),
  );
  const [syncedKey, setSyncedKey] = useState(resetKey);
  const [popstateHref, setPopstateHref] = useState<string | null>(null);
  const [needsUrlSync, setNeedsUrlSync] = useState(false);

  useEffect(() => {
    const onPop = () => {
      setPopstateHref(location.href);
      setState(readAssistantUrlState(location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  let effectiveState = state;
  if (syncedKey !== resetKey) {
    const isPopstate = popstateHref !== null && popstateHref === location.href;
    const nextState = isPopstate
      ? readAssistantUrlState(location.search)
      : clearAssistantDrilldowns(state);
    effectiveState = nextState;
    setSyncedKey(resetKey);
    setState(nextState);
    setPopstateHref(null);
    setNeedsUrlSync(!isPopstate);
  }

  useEffect(() => {
    canonicalizeClampedPageParams();
  }, [effectiveState]);

  useEffect(() => {
    if (popstateHref !== null) setPopstateHref(null);
  }, [popstateHref]);

  useEffect(() => {
    if (needsUrlSync) {
      setNeedsUrlSync(false);
      writeAssistantParams(state, false);
    }
  }, [needsUrlSync, state]);

  const update = useCallback(
    (
      updater:
        | Partial<AssistantUrlState>
        | ((prev: AssistantUrlState) => AssistantUrlState),
      options?: { push?: boolean },
    ) => {
      setPopstateHref(null);
      setNeedsUrlSync(false);
      setState((prev) => {
        const rawNext =
          typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
        const next = normalizeAssistantPages(rawNext);
        writeAssistantParams(next, Boolean(options?.push));
        return next;
      });
    },
    [],
  );

  return [effectiveState, update] as const;
}
