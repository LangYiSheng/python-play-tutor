import { ref } from "vue";

export type StarCelebrationSource = "reading" | "objective" | "programming";
export type StarCelebrationTier = "star1" | "star2" | "star3" | "boss_unlock";
export type StarCelebrationPhase = "idle" | "enter" | "leave";

export interface StarCelebrationPayload {
  source: StarCelebrationSource;
  stars: number;
  prevStars: number;
  maxStars?: number;
  bossUnlocked?: boolean;
  activityLabel?: string;
  chapterEarned?: number;
  chapterThreshold?: number;
  hasBoss?: boolean;
}

export interface ActiveStarCelebration {
  id: number;
  tier: StarCelebrationTier;
  source: StarCelebrationSource;
  stars: number;
  prevStars: number;
  maxStars: number;
  bossUnlocked: boolean;
  title: string;
  subtitle: string;
  chapterEarned?: number;
  chapterThreshold?: number;
}

export const STAR_CELEBRATION_DWELL_MS = 3000;
export const STAR_CELEBRATION_LEAVE_MS = 420;

const SOURCE_LABELS: Record<StarCelebrationSource, string> = {
  reading: "课件阅读",
  objective: "客观题练习",
  programming: "编程练习",
};

export const activeCelebration = ref<ActiveStarCelebration | null>(null);
export const celebrationPhase = ref<StarCelebrationPhase>("idle");

let sequence = 0;
let dwellTimer: ReturnType<typeof setTimeout> | undefined;
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
let mountedConsumers = 0;

function clearTimers() {
  if (dwellTimer !== undefined) {
    clearTimeout(dwellTimer);
    dwellTimer = undefined;
  }
  if (leaveTimer !== undefined) {
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
  }
}

export function registerStarCelebrationConsumer(): () => void {
  mountedConsumers += 1;
  return () => {
    mountedConsumers = Math.max(0, mountedConsumers - 1);
    if (mountedConsumers === 0) {
      clearStarCelebration();
    }
  };
}

export function clearStarCelebration() {
  clearTimers();
  activeCelebration.value = null;
  celebrationPhase.value = "idle";
}

export function dismissStarCelebration() {
  if (!activeCelebration.value) {
    clearStarCelebration();
    return;
  }
  clearTimers();
  celebrationPhase.value = "leave";
  leaveTimer = setTimeout(() => {
    leaveTimer = undefined;
    activeCelebration.value = null;
    celebrationPhase.value = "idle";
  }, STAR_CELEBRATION_LEAVE_MS);
}

export function celebrateStarUp(
  payload: StarCelebrationPayload,
): ActiveStarCelebration | null {
  const maxStars = Math.max(1, Math.min(5, Math.floor(payload.maxStars ?? 3)));
  const stars = Math.max(0, Math.min(maxStars, Math.floor(payload.stars)));
  const prevStars = Math.max(0, Math.min(stars, Math.floor(payload.prevStars)));
  const bossUnlocked = Boolean(payload.bossUnlocked);
  const starImproved = stars > prevStars;

  if (!bossUnlocked && !starImproved) {
    return null;
  }

  const activityLabel = payload.activityLabel?.trim() || SOURCE_LABELS[payload.source];
  const litText = "★".repeat(Math.max(1, stars));
  const chapterEarned =
    typeof payload.chapterEarned === "number" && Number.isFinite(payload.chapterEarned)
      ? Math.max(0, Math.floor(payload.chapterEarned))
      : undefined;
  const chapterThreshold =
    typeof payload.chapterThreshold === "number" && Number.isFinite(payload.chapterThreshold)
      ? Math.max(0, Math.floor(payload.chapterThreshold))
      : undefined;

  const tier: StarCelebrationTier = bossUnlocked
    ? "boss_unlock"
    : stars >= maxStars
      ? "star3"
      : stars === 2
        ? "star2"
        : "star1";

  let title: string;
  let subtitle: string;

  if (bossUnlocked) {
    title = "镇长考核已开启";
    if (chapterEarned !== undefined && chapterThreshold !== undefined && chapterThreshold > 0) {
      subtitle = starImproved
        ? `${activityLabel}升至 ${litText} · 本章星数 ${chapterEarned} / ${chapterThreshold}★`
        : `本章星数 ${chapterEarned} / ${chapterThreshold}★ · 可前往镇长办公室开考`;
    } else if (starImproved) {
      subtitle = `${activityLabel}升至 ${litText} · 可前往镇长办公室开考`;
    } else {
      subtitle = "本章星数已达门槛 · 可前往镇长办公室开考";
    }
  } else {
    const verb = prevStars === 0 && stars < maxStars ? "获得" : "升至";
    title = `${activityLabel} · ${verb} ${litText}`;
    if (chapterEarned !== undefined && chapterThreshold !== undefined && chapterThreshold > 0) {
      if (chapterEarned < chapterThreshold) {
        const diff = chapterThreshold - chapterEarned;
        const targetLabel = payload.hasBoss === false ? "下一章" : "镇长考核";
        subtitle = `本章星数 ${chapterEarned} / ${chapterThreshold}★ · 还差 ${diff}★ 开启${targetLabel}`;
      } else {
        subtitle = `本章星数 ${chapterEarned} / ${chapterThreshold}★${stars >= maxStars ? " · 本项已满星" : ""}`;
      }
    } else if (chapterEarned !== undefined && chapterEarned > 0) {
      subtitle = `本章已获 ${chapterEarned}★${stars >= maxStars ? " · 本项已满星" : ""}`;
    } else {
      subtitle = stars >= maxStars ? "本项已拿满全部星级" : "继续探索可冲更高星级";
    }
  }

  clearTimers();
  const next: ActiveStarCelebration = {
    id: ++sequence,
    tier,
    source: payload.source,
    stars,
    prevStars,
    maxStars,
    bossUnlocked,
    title,
    subtitle,
    chapterEarned,
    chapterThreshold,
  };
  activeCelebration.value = next;
  celebrationPhase.value = "enter";

  dwellTimer = setTimeout(() => {
    dwellTimer = undefined;
    dismissStarCelebration();
  }, STAR_CELEBRATION_DWELL_MS);

  return next;
}
