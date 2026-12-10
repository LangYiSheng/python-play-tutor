import { computed, inject, ref } from "vue";
import { notify } from "../../shared/api";
import { chapterRequirements } from "../../shared/chapterTasks";
import type { MarketOverview, MarketTravelResponse } from "../../shared/marketTypes";
import { useSession } from "../../shared/session";
import { isMarketMap } from "../../game/config/worldConfig";

export type MarketTravelFn = (
  direction: "enter" | "return",
  options?: { chapterId?: number },
) => Promise<MarketTravelResponse | null>;

export function resolveMarketUnlocked(
  session: ReturnType<typeof useSession>,
): boolean {
  if (isMarketMap(session.world?.player.map_key) || session.demoPass) return true;
  const info: MarketOverview | null | undefined = session.world?.market;
  if (typeof info?.unlocked === "boolean") return info.unlocked;
  if (typeof info?.enabled === "boolean") return info.enabled;
  const firstChapter = session.orderedChapters[0];
  if (!firstChapter) return false;
  const firstTask = session.taskChapters.find((ch) => ch.id === firstChapter.id);
  return Boolean(
    firstTask && (firstTask.chapter_cleared || chapterRequirements(firstTask).completed),
  );
}

export function showsPineconeBalance(session: ReturnType<typeof useSession>): boolean {
  return Boolean(session.world && (resolveMarketUnlocked(session) || (session.wallet?.balance ?? 0) > 0));
}

export function useMarketTravel() {
  const session = useSession();
  const busy = ref(false);
  const injectedMarketTravel = inject<MarketTravelFn | null>("marketTravel", null);

  const marketMeta = computed<MarketOverview | null | undefined>(
    () => session.world?.market,
  );

  const inMarket = computed(() => isMarketMap(session.world?.player.map_key));

  const marketUnlocked = computed(() => resolveMarketUnlocked(session));

  const marketLockedReason = computed(() => {
    if (marketUnlocked.value) return "";
    return marketMeta.value?.locked_reason || "通关第 1 章后开放";
  });

  const returnChapterId = computed<number | null>(() => {
    const rawId = marketMeta.value?.return_chapter_id ?? session.currentChapterId ?? null;
    if (rawId != null && session.orderedChapters.some((ch) => ch.id === rawId)) {
      return rawId;
    }
    return session.orderedChapters[0]?.id ?? rawId;
  });

  const returnChapter = computed(
    () => session.orderedChapters.find((ch) => ch.id === returnChapterId.value) ?? null,
  );

  const returnChapterLabel = computed(() =>
    returnChapter.value ? `第 ${returnChapter.value.order_index} 章` : "原章节",
  );

  async function travel(
    direction: "enter" | "return",
    options?: { chapterId?: number },
  ): Promise<MarketTravelResponse | null> {
    if (busy.value) return null;
    if (direction === "enter" && !marketUnlocked.value) return null;
    if (!injectedMarketTravel) {
      notify(
        direction === "enter"
          ? "当前页面尚未就绪，暂时无法前往松荫集。"
          : "当前页面尚未就绪，暂时无法返回章节小镇。",
      );
      return null;
    }
    busy.value = true;
    try {
      return await injectedMarketTravel(direction, options);
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : direction === "enter"
            ? "暂时无法前往松荫集，请重试。"
            : "暂时无法返回章节小镇，请重试。",
      );
      return null;
    } finally {
      busy.value = false;
    }
  }

  function enterMarket(options?: { chapterId?: number }) {
    return travel("enter", options);
  }

  function leaveMarket(chapterId?: number) {
    return travel("return", chapterId != null ? { chapterId } : undefined);
  }

  return {
    busy,
    inMarket,
    marketUnlocked,
    marketLockedReason,
    returnChapterId,
    returnChapter,
    returnChapterLabel,
    enterMarket,
    leaveMarket,
  };
}
