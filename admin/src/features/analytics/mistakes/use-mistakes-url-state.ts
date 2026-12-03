import { useCallback, useEffect, useState } from "react";
import type {
  MistakeSort,
  MistakeSourceFilter,
  MistakesTab,
  StarFocus,
} from "./types";

export interface MistakesUrlState {
  tab: MistakesTab;
  source: MistakeSourceFilter;
  chapterId: number | null;
  focus: StarFocus;
  kpFilter: number | null; // 0 means "none" (unlinked)
  sort: MistakeSort;
  questionId: string | null;
  search: string;
  onlyOpenOverride: boolean | null;
}

const VALID_TABS = new Set<MistakesTab>(["map", "questions"]);
const VALID_SOURCES = new Set<MistakeSourceFilter>(["all", "inline", "practice", "assessment"]);
const VALID_FOCUS = new Set<StarFocus>(["unresolved", "first_wrong", "first_pass", "correction"]);
const VALID_SORTS = new Set<MistakeSort>(["unresolved", "first_pass", "correction", "wrong_submissions"]);

function parsePositiveInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function readMistakesUrlState(searchStr: string): MistakesUrlState {
  const params = new URLSearchParams(searchStr);
  const rawTab = params.get("tab") as MistakesTab | null;
  const tab: MistakesTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : "map";

  const rawSource = params.get("source") as MistakeSourceFilter | null;
  const source: MistakeSourceFilter =
    rawSource && VALID_SOURCES.has(rawSource) ? rawSource : "all";

  const chapterId = parsePositiveInt(params.get("chapter"));

  const rawFocus = params.get("focus") as StarFocus | null;
  let focus: StarFocus = rawFocus && VALID_FOCUS.has(rawFocus) ? rawFocus : "unresolved";
  if (source === "assessment" && focus === "correction") focus = "unresolved";

  const rawKp = params.get("kp");
  const kpFilter = rawKp === "none" ? 0 : parsePositiveInt(rawKp);

  const rawSort = params.get("q_sort") as MistakeSort | null;
  let sort: MistakeSort = rawSort && VALID_SORTS.has(rawSort) ? rawSort : "unresolved";
  if (source === "assessment" && sort === "correction") sort = "unresolved";

  const rawQuestion = params.get("question")?.trim() || null;
  const rawSearch = (params.get("search") ?? "").slice(0, 200);
  const rawOnlyOpen = params.get("only_open");
  const onlyOpenOverride =
    rawOnlyOpen === "1" ? true : rawOnlyOpen === "0" ? false : null;

  return {
    tab,
    source,
    chapterId,
    focus,
    kpFilter,
    sort,
    questionId: rawQuestion,
    search: rawSearch,
    onlyOpenOverride,
  };
}

function writeMistakesParams(next: MistakesUrlState, push: boolean): void {
  const url = new URL(location.href);
  const params = url.searchParams;
  if (next.tab === "map") params.delete("tab");
  else params.set("tab", next.tab);

  if (next.source === "all") params.delete("source");
  else params.set("source", next.source);

  if (next.chapterId === null) params.delete("chapter");
  else params.set("chapter", String(next.chapterId));

  if (next.focus === "unresolved") params.delete("focus");
  else params.set("focus", next.focus);

  if (next.kpFilter === null) params.delete("kp");
  else if (next.kpFilter === 0) params.set("kp", "none");
  else params.set("kp", String(next.kpFilter));

  if (next.sort === "unresolved") params.delete("q_sort");
  else params.set("q_sort", next.sort);

  if (!next.questionId) params.delete("question");
  else params.set("question", next.questionId);

  if (!next.search.trim()) params.delete("search");
  else params.set("search", next.search.trim());

  if (next.onlyOpenOverride === null) params.delete("only_open");
  else params.set("only_open", next.onlyOpenOverride ? "1" : "0");

  const nextUrl = `${url.pathname}${params.toString() ? `?${params}` : ""}`;
  if (nextUrl === `${location.pathname}${location.search}`) return;
  if (push) {
    history.pushState(history.state, "", nextUrl);
  } else {
    history.replaceState(history.state, "", nextUrl);
  }
}

function clearMistakesDrilldowns(prev: MistakesUrlState): MistakesUrlState {
  if (prev.kpFilter === null && prev.questionId === null) return prev;
  return { ...prev, kpFilter: null, questionId: null };
}

export function useMistakesUrlState(resetKey = "") {
  const [state, setState] = useState<MistakesUrlState>(() =>
    readMistakesUrlState(location.search),
  );
  const [syncedKey, setSyncedKey] = useState(resetKey);
  const [popstateHref, setPopstateHref] = useState<string | null>(null);
  const [needsUrlSync, setNeedsUrlSync] = useState(false);

  useEffect(() => {
    const onPop = () => {
      setPopstateHref(location.href);
      setState(readMistakesUrlState(location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  let effectiveState = state;
  if (syncedKey !== resetKey) {
    const isPopstate = popstateHref !== null && popstateHref === location.href;
    const nextState = isPopstate
      ? readMistakesUrlState(location.search)
      : clearMistakesDrilldowns(state);
    effectiveState = nextState;
    setSyncedKey(resetKey);
    setState(nextState);
    setPopstateHref(null);
    setNeedsUrlSync(!isPopstate);
  }

  useEffect(() => {
    if (popstateHref !== null) setPopstateHref(null);
  }, [popstateHref]);

  useEffect(() => {
    if (needsUrlSync) {
      setNeedsUrlSync(false);
      writeMistakesParams(state, false);
    }
  }, [needsUrlSync, state]);

  const update = useCallback(
    (
      updater:
        | Partial<MistakesUrlState>
        | ((prev: MistakesUrlState) => MistakesUrlState),
      options?: { push?: boolean },
    ) => {
      setPopstateHref(null);
      setNeedsUrlSync(false);
      setState((prev) => {
        const next =
          typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
        writeMistakesParams(next, Boolean(options?.push));
        return next;
      });
    },
    [],
  );

  return [effectiveState, update] as const;
}
