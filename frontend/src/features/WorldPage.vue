<template>
  <main class="world-page">
    <div
      v-if="loading && !welcome"
      class="screen-message world-connect-loading"
      role="status"
      aria-live="polite"
    >
      <div class="world-loading-card">
        <div class="world-loading-head">
          <span class="world-loading-stage">{{ arrivalStageLabel }}</span>
          <span class="world-loading-pct">{{ Math.round(arrivalProgress * 100) }}%</span>
        </div>
        <div
          class="world-loading-track"
          role="progressbar"
          aria-label="连接小镇进度"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="Math.round(arrivalProgress * 100)"
        >
          <div
            class="world-loading-fill"
            :style="{ width: `${Math.round(arrivalProgress * 100)}%` }"
          />
        </div>
      </div>
    </div>
    <section v-else-if="error" class="screen-message">
      <h1>暂时无法进入小镇</h1>
      <p>{{ error }}</p>
      <button @click="load()">重试</button
      ><button @click="logout">返回入场</button>
    </section>
    <template v-else-if="!loading && session.classroomId && (session.world || session.resetBusy)"
      ><WorldCanvas
        v-if="session.world"
        :key="`${session.user?.id}:${session.classroomId}`"
        ref="canvas"
        :paused="Boolean(session.workspace || line || welcome || busy || session.resetBusy)"
        @load-progress="onCanvasLoadProgress"
        @ready="onWorldReady"
        @traveling="traveling = $event"
        @position="positionChanged"
        @interact="interact"
        @any-interact="onAnyWorldInteract" /><GameHUD
        v-if="!welcome"
        :blocked="Boolean(session.workspace || line || busy || traveling || session.resetBusy)"
        :class="{ 'is-entering': entered }"
        @guide="guide" />
      <Transition name="release-bookmark">
        <aside
          v-if="activeL2Notice"
          class="l2-release-bookmark"
          role="region"
          aria-label="版本更新提示"
        >
          <span class="l2-release-tag">更新</span>
          <span class="l2-release-title">{{ activeL2Notice.title }}</span>
          <button
            type="button"
            class="l2-release-view"
            @click="openReleaseNotice"
          >
            查看
          </button>
          <button
            type="button"
            class="l2-release-close"
            aria-label="收起更新提示"
            @click="dismissL2Notice(activeL2Notice.seq)"
          >
            <GameIcon name="close" />
          </button>
        </aside>
      </Transition>
      <aside
        v-if="entered && !welcome && !session.workspace && staleServerVersion && !staleNoticeDismissed"
        class="stale-version-pill"
        role="status"
        aria-live="polite"
      >
        <button
          type="button"
          class="stale-version-refresh"
          @click="reloadForUpdate"
        >
          <GameIcon name="refresh" />
          <span>小镇已更新（v{{ staleServerVersion }}）· 刷新生效</span>
        </button>
        <button
          type="button"
          class="stale-version-close"
          aria-label="关闭版本更新提示"
          @click="staleNoticeDismissed = true"
        >
          <GameIcon name="close" />
        </button>
      </aside>
      <TutorialOverlay
        v-if="!welcome"
        :world-idle="worldIdle"
        :hud-tracker-eligible="hudTrackerEligible"
      />
      <ChapterClearStamp
        v-if="!welcome"
        :world-idle="worldIdle"
      />
      <aside
        v-if="!welcome && showAmendmentBanner && activePendingAmendment"
        class="amendment-banner"
        role="region"
        aria-label="章节测验更新提醒"
      >
        <div class="amendment-banner-head">
          <GameIcon name="alertCircle" class="amendment-banner-icon" />
          <strong>
            {{ amendmentChapterLabel }}测验有 {{ activePendingAmendment.pending_question_count }} 道题更新
          </strong>
        </div>
        <p class="amendment-banner-body">
          {{ amendmentChapterLabel }}「{{ activePendingAmendment.chapter_title }}」测验有
          {{ activePendingAmendment.pending_question_count }} 道题更新，已为你直达该章镇长考场补答变更内容；你后续章节的星级与解锁进度均已完整保留。
        </p>
        <div class="amendment-banner-actions">
          <button type="button" class="primary" @click="goToPendingAmendment">
            <GameIcon name="shield" /><span>前往镇长考场补答</span>
          </button>
          <button type="button" class="town-secondary" @click="dismissAmendmentBanner">
            知道了
          </button>
        </div>
      </aside>
      <DialogueLayer
        v-if="line" :line="line" @advance="advanceDialogue" @close="dismissDialogue"
        />
      <OverlayHost
        @close="closeWorkspace"
        @complete="closeWorkspace"
        @market-changed="onMarketChanged"
        @navigate-chapter="onNavigateChapterFromMarket"
        @open-arena="onOpenArenaFromMarket"
    /></template>
    <section v-else-if="!loading" class="arrival-page">

      <div class="arrival-brand">
        <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
        <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
      </div>
      <div class="arrival-panel">
        <div class="arrival-heading">
          <p class="eyebrow">欢迎来到青松学镇</p>
          <h1>{{ session.canJoinClassroom ? "加入班级" : "暂无可用班级" }}</h1>
        </div>
        <p class="muted arrival-intro">{{ session.canJoinClassroom ? "向老师领取班级加入码。" : "当前账号尚未分配可进入的小镇班级。" }}</p>
        <form v-if="session.canJoinClassroom" @submit.prevent="join">
          <label>班级加入码<input v-model="joinCode" autocomplete="off" required /></label>
          <button class="primary">加入班级</button>
        </form>
        <button class="text-button" @click="logout">退出账号</button>
      </div>
    </section>
    <ArrivalWelcome
      v-if="welcome && !proceeding && !error && (loading || (session.world && session.classroomId))"
      :ready="!loading && worldReady && backdropReady"
      :progress="arrivalProgress"
      :stage-label="arrivalStageLabel"
      :backdrop-error="backdropFailureMessage"
      :name="session.user?.name ?? ''"
      @continue="finishArrival"
      @retry="retryBackdrop"
      @enter-direct="enterTownDirectly"
    />
  </main>
</template>
<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onBeforeUnmount,
  provide,
  ref,
  watch,
} from "vue";
import { useRouter } from "vue-router";
import { findActionForCode } from "../../../shared/input/actions";
import WorldCanvas from "./WorldCanvas.vue";
import GameHUD from "./GameHUD.vue";
import DialogueLayer from "./DialogueLayer.vue";
import OverlayHost from "./OverlayHost.vue";
import TutorialOverlay from "./tutorial/TutorialOverlay.vue";
import ChapterClearStamp from "./tutorial/ChapterClearStamp.vue";
import GameIcon from "../shared/GameIcon.vue";
import { useSession } from "../shared/session";
import { startPythonSession } from "../../../shared/pythonRunnerPool";
import { ApiError, api, notify } from "../shared/api";
import { travelMarket } from "../shared/marketApi";
import type { MarketChangedPayload, MarketTravelResponse } from "../shared/marketTypes";
import type { NavigationRequest, Player, StoryDialogue, World } from "../shared/types";
import { isMarketMap } from "../game/config/worldConfig";
import {
  clearActiveSceneSync,
  syncActiveCottageDecor,
  syncActivePlayerAppearance,
  triggerActivePetCelebration,
} from "../game/world/activeSceneSync";
import type { PetCelebrationEvent } from "../game/world/petCopy";
import { clearUserCottageDrafts } from "../game/world/cottageEditorBridge";
import { isTextFocus } from "../game/pathfinding";
import {
  chapterStarSummary,
  completedObjectiveTask,
  greeting,
  farewell,
  taskKinds,
  taskRoles,
  type TaskKind,
  type TaskChapter,
} from "../shared/chapterTasks";
import { resolveTimePhase, roleChatLabel, roleSmallTalk, type CopyContext } from "../shared/dialogueCopy";
import {
  checkServerVersionMismatch,
  getUnreadReleaseState,
} from "../shared/releases";
import {
  getActiveKeybindings,
  useStudentPreferences,
} from "../shared/studentPreferences";
import { useTutorialGuide } from "../shared/tutorialGuide";
import { useUiPreferences } from "../shared/uiPreferences";
import { resolveWeatherRain } from "../game/world/atmosphere";
import {
  arrivalActive,
  arrivalCamera,
  arrivalFinished,
  backdropReady,
  resourceError,
  retryBackdrop,
  startArrival,
  endArrival,
  type ArrivalCamera,
} from "../app/arrival";
import ArrivalWelcome from "./ArrivalWelcome.vue";
const welcome = ref(true);
if (!arrivalActive.value) startArrival();
const worldReady = ref(false);
const canvasProgress = ref(0);
const canvasStage = ref("正在载入青松学镇地图与场景…");
const entered = ref(false);
const proceeding = ref(false);
const playerCamera = ref<ArrivalCamera | null>(null);
function onCanvasLoadProgress(value: number, stage: string) {
  canvasProgress.value = Math.max(0, Math.min(1, value));
  if (stage) canvasStage.value = stage;
}
function onWorldReady(camera: ArrivalCamera) {
  playerCamera.value = camera;
  canvasProgress.value = 1;
  worldReady.value = true;
}
watch(arrivalFinished, value => {
  if (!value || !proceeding.value) return;
  entered.value = true;
  welcome.value = false;
  sessionStorage.removeItem("reborn-arrival");
});
function finishArrival() {
  if (proceeding.value || !playerCamera.value) return;
  if (!backdropReady.value) {
    if (resourceError.value) enterTownDirectly();
    return;
  }
  proceeding.value = true;
  arrivalCamera.value = playerCamera.value;
}
function enterTownDirectly() {
  if (proceeding.value || !playerCamera.value) return;
  proceeding.value = true;
  entered.value = true;
  welcome.value = false;
  sessionStorage.removeItem("reborn-arrival");
  endArrival();
}
const session = useSession(),
  preferences = useUiPreferences(),
  studentPrefs = useStudentPreferences(),
  tutorialGuide = useTutorialGuide(),
  router = useRouter(),
  loading = ref(true),
  error = ref(""),
  joinCode = ref(""),
  canvas = ref<InstanceType<typeof WorldCanvas>>();

// Never hold up arrival. Changing identity, leaving the town or losing the
// world tears down the old session before another workspace can borrow it.
watch(
  () => entered.value && worldReady.value && session.world && session.user && session.classroomId
    ? `${session.user.id}:${session.classroomId}` : null,
  (identity, _, onCleanup) => {
    if (identity) onCleanup(startPythonSession({
      reuseStructured: import.meta.env.VITE_PYTHON_REUSE_STRUCTURED !== "false",
    }));
  },
  { flush: "sync" },
);

const arrivalProgress = computed(() => {
  if (loading.value) return 0.12;
  if (worldReady.value && backdropReady.value) return 1;
  const combined =
    0.15 + canvasProgress.value * 0.75 + (backdropReady.value ? 0.1 : 0);
  return Math.min(0.99, Math.max(0.15, combined));
});

const backdropFailureMessage = computed(() =>
  !loading.value && worldReady.value && !backdropReady.value
    ? resourceError.value
    : "",
);

const arrivalStageLabel = computed(() => {
  if (loading.value) return "正在连接小镇存档…";
  if (worldReady.value && backdropReady.value) return "青松学镇准备就绪";
  if (backdropFailureMessage.value) return "远景地图绘制失败";
  if (canvasProgress.value < 1) {
    return canvasStage.value || "正在载入青松学镇地图与场景…";
  }
  if (!backdropReady.value) return "正在绘制青松学镇远景地图…";
  return "正在进入青松学镇…";
});

function currentCopyContext(): CopyContext {
  const now = new Date();
  const stars = chapterStarSummary(session.currentTaskChapter);
  return {
    phase: resolveTimePhase(now, preferences.townTimeOverride),
    raining: resolveWeatherRain(now, preferences.townWeatherOverride),
    studentName: session.user?.name,
    stage: {
      hasNext: !!session.nextChapter,
      nextChapterTitle: session.nextChapter?.title,
      chapterCompleted: session.currentChapterCompleted,
      remainingRequiredKinds: session.remainingRequiredKinds,
      remainingSummary: session.currentChapterRemainingSummary,
      earnedStars: stars?.earned,
      thresholdStars: stars?.threshold,
      bossUnlocked: stars?.bossUnlocked,
      bossTotal: stars?.bossTotal,
      bossCompleted: stars?.bossCompleted,
      bossReopenedCount: stars?.bossReopened,
      nextStar: session.currentTaskChapter?.next_star_recommendation ?? null,
    },
  };
}

const dismissedAmendmentKey = ref("");
const activePendingAmendment = computed(() => session.pendingAmendment);
const amendmentSignature = computed(() => {
  const item = activePendingAmendment.value;
  if (!item) return "";
  return `${session.user?.id ?? ""}:${session.classroomId ?? ""}:${item.chapter_id}:${item.pending_question_count}:${item.activity_ids.join(",")}`;
});
const amendmentChapterLabel = computed(() => {
  const item = activePendingAmendment.value;
  if (!item) return "";
  const ch =
    session.orderedChapters.find((c) => c.id === item.chapter_id) ??
    session.taskChapters.find((c) => c.id === item.chapter_id);
  return ch ? `第 ${ch.order_index} 章` : "该章";
});
const showAmendmentBanner = computed(() => {
  if (!activePendingAmendment.value) return false;
  if (session.workspace || line.value || traveling.value) return false;
  if (session.amendmentRelocated) {
    return dismissedAmendmentKey.value !== amendmentSignature.value;
  }
  return dismissedAmendmentKey.value !== amendmentSignature.value;
});
function dismissAmendmentBanner() {
  dismissedAmendmentKey.value = amendmentSignature.value;
  session.amendmentRelocated = false;
}
function goToPendingAmendment() {
  const item = activePendingAmendment.value;
  if (!item) return;
  dismissAmendmentBanner();
  if (session.currentChapterId === item.chapter_id) {
    if (item.activity_ids.length === 1) {
      session.open({ kind: "practice", activity_id: item.activity_ids[0]! });
      return;
    }
    void guide({ target: "mayor", chapterId: item.chapter_id });
    return;
  }
  void guide({ target: "mayor", chapterId: item.chapter_id, travelMode: "map_teleport" });
}

let unregisterRestart: (() => void) | undefined;
watch(() => session.restartCompleted, () => {
  loading.value = true;
  window.location.reload();
}, { flush: "sync" });
const line = ref<StoryDialogue>();
const busy = ref(false);
const traveling = ref(false);
const introOrigin = ref<{ map_key: string; tile_x: number; tile_y: number } | null>(null);
const dismissedL2Seqs = ref<number[]>([]);
const staleServerVersion = ref<string | null>(null);
const staleNoticeDismissed = ref(false);
let l2AutoHideTimer: ReturnType<typeof setTimeout> | undefined;
let versionCheckController: AbortController | undefined;
let versionChecked = false;

const worldIdle = computed(() =>
  Boolean(
    entered.value &&
      !welcome.value &&
      !loading.value &&
      !session.workspace &&
      !line.value &&
      !busy.value &&
      !traveling.value &&
      !session.resetBusy &&
      session.world,
  ),
);

const hudTrackerEligible = computed(() => {
  if (isMarketMap(session.world?.player.map_key)) return false;
  if (tutorialGuide.forcedModuleId === "hud_tracker") return true;
  return tutorialGuide.getModuleStatus("world_intro").seen;
});

const unreadReleaseState = computed(() =>
  getUnreadReleaseState(studentPrefs.lastSeenReleaseSeq),
);

const activeL2Notice = computed(() => {
  if (!worldIdle.value || !studentPrefs.loaded) return null;
  const notice = unreadReleaseState.value.latestL2Notice;
  if (!notice) return null;
  if (dismissedL2Seqs.value.includes(notice.seq)) return null;
  return notice;
});

function clearL2Timer() {
  if (l2AutoHideTimer !== undefined) {
    clearTimeout(l2AutoHideTimer);
    l2AutoHideTimer = undefined;
  }
}

function dismissL2Notice(seq: number) {
  clearL2Timer();
  if (!dismissedL2Seqs.value.includes(seq)) {
    dismissedL2Seqs.value = [...dismissedL2Seqs.value, seq];
  }
}

function openReleaseNotice() {
  if (activeL2Notice.value) {
    dismissL2Notice(activeL2Notice.value.seq);
  }
  session.open({ kind: "settings", tab: "updates" });
}

function reloadForUpdate() {
  window.location.reload();
}

watch(
  activeL2Notice,
  (notice) => {
    clearL2Timer();
    if (!notice) return;
    const targetSeq = notice.seq;
    l2AutoHideTimer = setTimeout(() => {
      l2AutoHideTimer = undefined;
      dismissL2Notice(targetSeq);
    }, 8000);
  },
  { immediate: true },
);

watch(
  () => Boolean(welcome.value || loading.value || session.resetBusy),
  (paused) => tutorialGuide.setPaused("world_loading", paused),
  { immediate: true },
);
watch(
  () => Boolean(line.value),
  (active) => {
    tutorialGuide.setPaused("dialogue", active);
  },
  { immediate: true },
);
watch(
  () => Boolean(traveling.value),
  (active) => tutorialGuide.setPaused("traveling", active),
  { immediate: true },
);
watch(
  entered,
  (isEntered) => {
    if (!isEntered || versionChecked) return;
    versionChecked = true;
    versionCheckController?.abort();
    versionCheckController = new AbortController();
    void checkServerVersionMismatch(versionCheckController.signal).then((res) => {
      if (res.stale && res.serverVersion) {
        staleServerVersion.value = res.serverVersion;
        staleNoticeDismissed.value = false;
      }
    });
  },
  { immediate: true },
);

function checkIntroMovement(player: Player | null | undefined) {
  if (!player || !worldIdle.value || tutorialGuide.worldIntroSteps.moved) return;
  if (tutorialGuide.activeModuleId !== "world_intro") return;
  if (!introOrigin.value) {
    introOrigin.value = {
      map_key: player.map_key,
      tile_x: player.tile_x,
      tile_y: player.tile_y,
    };
    return;
  }
  const movedMap = player.map_key !== introOrigin.value.map_key;
  const dist =
    Math.abs(player.tile_x - introOrigin.value.tile_x) +
    Math.abs(player.tile_y - introOrigin.value.tile_y);
  if (movedMap || dist >= 2) {
    tutorialGuide.markWorldMoved();
  }
}

watch(
  () => tutorialGuide.activeModuleId === "world_intro",
  (active) => {
    if (!active) {
      introOrigin.value = null;
      return;
    }
    const current = session.mapPosition ?? session.world?.player;
    introOrigin.value = current
      ? {
          map_key: current.map_key,
          tile_x: current.tile_x,
          tile_y: current.tile_y,
        }
      : null;
  },
  { immediate: true },
);

watch(() => session.mapPosition, (pos) => {
  checkIntroMovement(pos);
});
const chapterTasks = () => session.currentTaskChapter ? [session.currentTaskChapter] : [];
let visit: { kind: TaskKind; before: TaskChapter[] } | undefined;
let activeTalk: { kind: TaskKind; offerTasks: boolean; offerCreation: boolean } | undefined;
let visitGeneration = 0, lineSequence = 0, marketTravelGeneration = 0;
let pageUnmounted = false;
watch(
  () => session.user?.id,
  (nextId, prevId) => {
    if (prevId != null && nextId !== prevId) {
      clearUserCottageDrafts(prevId);
      clearActiveSceneSync();
    }
  },
  { flush: "sync" },
);
watch([() => session.classroomId, () => session.user?.id, () => session.currentChapterId, () => session.resetBusy], () => {
  visitGeneration++; visit = undefined; activeTalk = undefined; line.value = undefined; busy.value = false;
}, { flush: 'sync' });
watch([() => session.classroomId, () => session.user?.id, () => session.resetBusy], () => {
  marketTravelGeneration++;
  traveling.value = false;
  introOrigin.value = null;
  dismissedL2Seqs.value = [];
}, { flush: "sync" });
function say(
  kind: TaskKind,
  text: string,
  options: { offerTasks?: boolean; offerCreation?: boolean; allowChat?: boolean; chatted?: boolean } = {},
) {
  const npc = session.world?.npcs.find(n => n.key === taskRoles[kind].key);
  const choices: { id: string; label: string }[] = [];
  if (options.offerTasks) {
    choices.push({ id: "open", label: kind === "objective" || kind === "programming" ? "查看章节练习" : "查看" + taskRoles[kind].label });
  }
  if (kind === "objective" && options.offerCreation) {
    choices.push({ id: "create", label: "给同学出题" });
  }
  if (kind === "objective" && options.allowChat) {
    choices.push({ id: "arena", label: "进入无限训练场" });
  }
  if (options.allowChat) choices.push({ id: "chat", label: roleChatLabel(kind, Boolean(options.chatted)) });
  line.value = {
    id: String(++lineSequence),
    speaker: npc?.name ?? taskRoles[kind].name,
    portrait: npc?.portrait,
    text,
    choices,
  };
}
function dismissDialogue() { line.value = undefined; visit = undefined; activeTalk = undefined; }
function advanceDialogue(choice?: string) {
  if (choice === "chat" && activeTalk) {
    say(activeTalk.kind, roleSmallTalk(activeTalk.kind, currentCopyContext()), {
      ...activeTalk,
      allowChat: true,
      chatted: true,
    });
    return;
  }
  if (choice === "create" && line.value?.choices?.some((item) => item.id === "create")) {
    dismissDialogue();
    session.open({ kind: "creation", chapter: session.currentChapterId ?? undefined, draft: "new" });
    return;
  }
  if (choice === "arena") {
    line.value = undefined;
    activeTalk = undefined;
    visit = undefined;
    session.open({ kind: "arena", chapter_id: session.currentChapterId ?? undefined });
    return;
  }
  line.value = undefined;
  activeTalk = undefined;
  if (choice !== "open" || !visit) { visit = undefined; return; }
  const chapterId = session.currentChapterId;
  if (chapterId == null) return;
  session.open(visit.kind === "reading" ? { kind: "library", scope: "chapter", chapter_id: chapterId }
    : { kind: "taskList", category: visit.kind, chapter_id: chapterId });
}
let knownClearedScope = "";
const knownChapterCleared = new Map<number, boolean>();
let knownTotalEarnedStars = 0;
const pendingPetCelebration = ref<PetCelebrationEvent | null>(null);
let petCelebrationTimer: ReturnType<typeof setTimeout> | undefined;

function clearPetCelebrationTimer() {
  if (petCelebrationTimer !== undefined) {
    clearTimeout(petCelebrationTimer);
    petCelebrationTimer = undefined;
  }
}

function sumEarnedStars(chapters: readonly TaskChapter[]): number {
  let total = 0;
  for (const ch of chapters) {
    total += chapterStarSummary(ch)?.earned ?? 0;
  }
  return total;
}

watch(
  () => [session.user?.id ?? null, session.classroomId ?? null, session.tasksLoaded, session.taskChapters] as const,
  ([uid, cid, loaded, chapters]) => {
    if (uid == null || cid == null || !loaded) {
      knownClearedScope = "";
      knownChapterCleared.clear();
      knownTotalEarnedStars = 0;
      pendingPetCelebration.value = null;
      clearPetCelebrationTimer();
      return;
    }
    const scope = `${uid}:${cid}`;
    const totalStars = sumEarnedStars(chapters);
    if (knownClearedScope !== scope) {
      knownClearedScope = scope;
      knownChapterCleared.clear();
      for (const ch of chapters) {
        knownChapterCleared.set(ch.id, Boolean(chapterStarSummary(ch)?.chapterCleared));
      }
      knownTotalEarnedStars = totalStars;
      pendingPetCelebration.value = null;
      clearPetCelebrationTimer();
      return;
    }
    let newlyCleared = false;
    for (const ch of chapters) {
      const wasCleared = knownChapterCleared.get(ch.id);
      const nowCleared = Boolean(chapterStarSummary(ch)?.chapterCleared);
      if (wasCleared === false && nowCleared) {
        newlyCleared = true;
        const nextChapter = session.orderedChapters.find(
          (item) =>
            item.order_index > ch.order_index &&
            session.isChapterUnlocked(item.id),
        );
        tutorialGuide.triggerChapterClear({
          chapterTitle: ch.title,
          nextChapterTitle: nextChapter?.title,
          hasNextChapter: Boolean(nextChapter),
        });
      }
      knownChapterCleared.set(ch.id, nowCleared);
    }
    const starsDelta = totalStars - knownTotalEarnedStars;
    knownTotalEarnedStars = totalStars;
    if (newlyCleared) {
      pendingPetCelebration.value = { kind: "chapter_clear" };
    } else if (starsDelta > 0 && pendingPetCelebration.value?.kind !== "chapter_clear") {
      pendingPetCelebration.value = {
        kind: "star_gain",
        starsGained: (pendingPetCelebration.value?.starsGained ?? 0) + starsDelta,
      };
    }
  },
  { immediate: true },
);

watch(
  [worldIdle, pendingPetCelebration],
  ([idle, queued]) => {
    clearPetCelebrationTimer();
    if (!idle || !queued) return;
    const event = queued;
    petCelebrationTimer = setTimeout(() => {
      petCelebrationTimer = undefined;
      if (!worldIdle.value) return;
      pendingPetCelebration.value = null;
      triggerActivePetCelebration(event);
    }, 280);
  },
  { immediate: true },
);

async function closeWorkspace() {
  if (busy.value) return;
  const generation = visitGeneration;
  busy.value = true;
  try {
    await session.flushParticipation();
    if (generation !== visitGeneration) return;
    await session.refreshTasks();
    if (generation !== visitGeneration) return;
    const workspace = session.workspace;
    session.open(null);
    if (visit) {
      const old = visit; visit = undefined; activeTalk = undefined;
      const finished = old.kind === "objective" && (workspace?.kind === "practice" || workspace?.kind === "taskList")
        ? completedObjectiveTask(session.currentTaskChapter, {
            before: old.before,
            activityId: workspace.kind === "practice" ? workspace.activity_id : undefined,
          })
        : undefined;
      const text = farewell(old.before, chapterTasks(), old.kind, session.world?.npcs, {
        ...currentCopyContext(),
        completedObjectiveTitle: finished?.title,
      });
      say(old.kind, text, { offerCreation: !!finished });
    }
  } catch (failure) { if (generation === visitGeneration) notify(failure instanceof Error ? failure.message : "无法保存学习进度，请重试。"); }
  finally { if (generation === visitGeneration) busy.value = false; }
}
watch(() => session.navigationTarget, async target => {
  if (!target) return;
  session.navigationTarget = null;
  await guide(target);
});
async function loadWorldData(forceWorld = false) {
  loading.value = true;
  error.value = "";
  try {
    if (forceWorld || !session.world) await session.load();
    if (session.user && !studentPrefs.loaded && studentPrefs.userId !== session.user.id) {
      void studentPrefs.load(session.user.id).catch(() => undefined);
    }
    await session.refreshTasks();
    if (!session.classroomId) endArrival();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "连接失败";
  } finally {
    loading.value = false;
  }
}
async function load() {
  await loadWorldData(false);
}
async function join() {
  if (!session.canJoinClassroom) return;
  try {
    await api.post("/classrooms/join", { join_code: joinCode.value });
  } catch (e) {
    notify(e instanceof Error ? e.message : "加入失败");
    return;
  }
  worldReady.value = false;
  playerCamera.value = null;
  proceeding.value = false;
  entered.value = false;
  canvasProgress.value = 0;
  canvasStage.value = "正在载入青松学镇地图与场景…";
  loading.value = true;
  welcome.value = true;
  startArrival();
  await loadWorldData(true);
  if (error.value) {
    endArrival();
    welcome.value = false;
  }
}
async function logout() {
  const uid = session.user?.id;
  try {
    await api.post("/auth/logout", {});
  } finally {
    if (uid != null) clearUserCottageDrafts(uid);
    clearActiveSceneSync();
    sessionStorage.removeItem("reborn-arrival");
    session.reset();
    await router.replace("/login");
  }
}
async function guide(key: NavigationRequest) {
  if (
    typeof key !== "string" &&
    key.chapterId != null &&
    key.chapterId !== session.currentChapterId &&
    !session.isChapterUnlocked(key.chapterId)
  ) {
    notify(session.chapterLockReason(key.chapterId));
    return;
  }
  if (
    typeof key !== "string" &&
    key.chapterId != null &&
    isMarketMap(session.world?.player.map_key)
  ) {
    const result = await handleMarketTravel("return", { chapterId: key.chapterId });
    if (!result || result.relocated) return;
    const followTarget = key.target?.trim();
    if (!followTarget && result.world.current_chapter_id === key.chapterId) return;
    const currentCanvas = canvas.value;
    await nextTick();
    if (currentCanvas === canvas.value && !session.workspace && !session.resetBusy) {
      currentCanvas?.guide(
        result.world.current_chapter_id === key.chapterId ? followTarget : key,
      );
    }
    return;
  }
  session.open(null);
  line.value = undefined; visit = undefined;
  const currentCanvas = canvas.value;
  await nextTick();
  if (currentCanvas === canvas.value && !session.workspace && !session.resetBusy) currentCanvas?.guide(key);
}
function positionChanged(player: Player) {
  if (session.world) session.world.player = player;
  checkIntroMovement(player);
}
function onAnyWorldInteract() {
  if (tutorialGuide.activeModuleId === "world_intro") {
    tutorialGuide.markWorldInteracted();
  }
}
watch(
  () => session.world,
  (world) => {
    syncActivePlayerAppearance(
      world?.appearance ?? world?.market?.appearance ?? null,
    );
    syncActiveCottageDecor(
      world?.cottage_decor ?? world?.market?.cottage_decor ?? null,
    );
  },
  { immediate: true },
);

async function handleMarketTravel(
  direction: "enter" | "return",
  options?: { chapterId?: number },
): Promise<MarketTravelResponse | null> {
  if (busy.value || traveling.value || session.resetBusy || pageUnmounted) return null;
  const uid = session.user?.id;
  const classroomId = session.classroomId;
  if (!classroomId || !session.world) return null;
  const generation = ++marketTravelGeneration;
  const isTravelCurrent = () =>
    !pageUnmounted &&
    generation === marketTravelGeneration &&
    session.user?.id === uid &&
    session.classroomId === classroomId &&
    !session.resetBusy;
  busy.value = true;
  try {
    await canvas.value?.flushSaves();
    if (!isTravelCurrent() || !session.world) return null;
    const mapRevision =
      session.world.chapter_map?.map_revision ??
      session.world.player.map_revision;
    const chapterId =
      options?.chapterId ??
      (direction === "enter" ? (session.currentChapterId ?? undefined) : undefined);
    const result = await travelMarket(classroomId, direction, {
      ...(mapRevision !== undefined ? { map_revision: mapRevision } : {}),
      ...(chapterId !== undefined ? { chapter_id: chapterId } : {}),
    });
    if (!isTravelCurrent()) return null;
    session.open(null);
    line.value = undefined;
    visit = undefined;
    activeTalk = undefined;
    session.world = result.world;
    session.setMapPosition(result.player);
    syncActivePlayerAppearance(
      result.world.appearance ?? result.world.market?.appearance ?? null,
    );
    syncActiveCottageDecor(
      result.world.cottage_decor ?? result.world.market?.cottage_decor ?? null,
    );
    return result;
  } catch (failure) {
    if (!isTravelCurrent()) return null;
    notify(
      failure instanceof Error
        ? failure.message
        : direction === "enter"
          ? "暂时无法前往松荫集，请重试。"
          : "暂时无法返回章节小镇，请重试。",
    );
    if (!(failure instanceof ApiError && failure.status < 500)) {
      try {
        const fresh = await api.get<World>(`/world?classroom_id=${classroomId}`);
        if (isTravelCurrent()) {
          session.world = fresh;
          session.setMapPosition(fresh.player);
          syncActivePlayerAppearance(
            fresh.appearance ?? fresh.market?.appearance ?? null,
          );
          syncActiveCottageDecor(
            fresh.cottage_decor ?? fresh.market?.cottage_decor ?? null,
          );
        }
      } catch {
        // Reconciliation is best-effort after an uncertain network/5xx failure.
      }
    }
    return null;
  } finally {
    if (!pageUnmounted && generation === marketTravelGeneration) {
      busy.value = false;
    }
  }
}

provide("marketTravel", handleMarketTravel);

function onMarketChanged(payload: MarketChangedPayload) {
  if (session.world) {
    if (payload.wallet) {
      session.world.wallet = payload.wallet;
      if (session.world.market) session.world.market.wallet = payload.wallet;
    }
    if (payload.appearance) {
      session.world.appearance = payload.appearance;
      if (session.world.market) {
        session.world.market.appearance = payload.appearance;
      }
    }
    if (payload.cottageDecor) {
      session.world.cottage_decor = payload.cottageDecor;
      if (session.world.market) {
        session.world.market.cottage_decor = payload.cottageDecor;
      }
    }
  }
  if (payload.appearance !== undefined) {
    syncActivePlayerAppearance(payload.appearance);
  }
  if (payload.cottageDecor !== undefined) {
    syncActiveCottageDecor(payload.cottageDecor);
  }
}

async function onNavigateChapterFromMarket(chapterId: number) {
  if (!session.isChapterUnlocked(chapterId)) {
    notify(session.chapterLockReason(chapterId));
    return;
  }
  if (isMarketMap(session.world?.player.map_key)) {
    const result = await handleMarketTravel("return", { chapterId });
    if (!result || result.relocated) return;
    if (result.world.current_chapter_id !== chapterId) {
      await guide({ target: "", chapterId, travelMode: "map_teleport" });
    }
    return;
  }
  await guide({ target: "", chapterId, travelMode: "map_teleport" });
}

function onOpenArenaFromMarket() {
  session.open({
    kind: "arena",
    chapter_id: session.currentChapterId ?? undefined,
  });
}

async function interact(target: string, type: "npc" | "object") {
  if (busy.value || session.workspace) return;
  if (tutorialGuide.activeModuleId === "world_intro") {
    tutorialGuide.markWorldInteracted();
  }
  if (type === "object") {
    switch (target) {
      case "teleport_shrine":
      case "market_shrine":
        session.open({ kind: "teleport" });
        return;
      case "market_pet_yard":
        session.open({ kind: "marketPets" });
        return;
      case "market_zen_stall":
        session.open({ kind: "marketZen" });
        return;
      case "market_bounty_board":
        session.open({ kind: "marketPlaza", initialTab: "bounty" });
        return;
      case "market_star_ranking":
        session.open({ kind: "marketPlaza", initialTab: "ranking" });
        return;
      case "market_photo_wall":
        session.open({ kind: "marketPlaza", initialTab: "photoWall" });
        return;
      case "market_tailor_counter":
        session.open({ kind: "marketTailor" });
        return;
      case "market_academy_library":
        session.open({ kind: "library", scope: "all" });
        return;
      case "market_academy_arena":
        session.open({ kind: "arena" });
        return;
      case "market_cottage_decor":
        session.open({ kind: "marketCottage" });
        return;
      case "market_cottage_frames":
        session.open({ kind: "marketGallery", initialTab: "frames" });
        return;
      default:
        return;
    }
  }
  if(target==="professor"){
    const key="create:"+session.user?.id+":"+session.classroomId;
    const pending=sessionStorage.getItem(key);
    if(pending){sessionStorage.removeItem(key);session.open({kind:"creation",draft:pending});return}
  }
  const kind = taskKinds.find(kind => taskRoles[kind].key === target);
  if (!kind) return;
  const generation = visitGeneration;
  busy.value = true;
  try {
    await session.refreshTasks();
    if (generation !== visitGeneration) return;
    const reply = greeting(chapterTasks(), kind, currentCopyContext());
    const offerTasks = reply.open;
    const offerCreation = kind === "objective" && !!completedObjectiveTask(session.currentTaskChapter);
    visit = offerTasks ? { kind, before: JSON.parse(JSON.stringify(chapterTasks())) } : undefined;
    activeTalk = { kind, offerTasks, offerCreation };
    say(kind, reply.text, { ...activeTalk, allowChat: true });
  } catch (failure) { if (generation === visitGeneration) notify(failure instanceof Error ? failure.message : "无法加载章节任务"); }
  finally { if (generation === visitGeneration) busy.value = false; }
}
function worldShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.key === "Process" ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isTextFocus(document.activeElement) ||
    welcome.value || traveling.value ||
    session.workspace ||
    line.value ||
    busy.value ||
    session.resetBusy ||
    !session.world
  )
    return;
  if (event.code === "Escape" || event.key === "Escape") {
    event.preventDefault();
    session.open({ kind: "settings" });
    return;
  }
  const action = findActionForCode(getActiveKeybindings().bindings, event.code);
  if (action === "journal") {
    event.preventDefault();
    if (tutorialGuide.activeModuleId === "hud_journal_entry") {
      tutorialGuide.completeModule("hud_journal_entry");
    }
    session.open({ kind: "journal" });
  } else if (action === "map") {
    event.preventDefault();
    session.open({ kind: "map" });
  } else if (action === "materials") {
    event.preventDefault();
    session.open({ kind: "library", scope: "all" });
  } else if (action === "class") {
    event.preventDefault();
    session.open({ kind: "classroom" });
  }
}
onMounted(() => {
  unregisterRestart = session.registerRestartPreparation(async () => {
    await canvas.value?.flushSaves();
    await session.flushParticipation();
  });
  void load();
  window.addEventListener("keydown", worldShortcut);
});
onBeforeUnmount(() => {
  pageUnmounted = true;
  marketTravelGeneration++;
  clearPetCelebrationTimer();
  clearActiveSceneSync();
  clearL2Timer();
  versionCheckController?.abort();
  tutorialGuide.setPaused("world_loading", false);
  tutorialGuide.setPaused("dialogue", false);
  tutorialGuide.setPaused("traveling", false);
  unregisterRestart?.();
  window.removeEventListener("keydown", worldShortcut);
});
</script>

<style scoped>
.world-action-status {
  position: absolute;
  z-index: 30;
  bottom: max(24px, var(--safe-bottom));
  left: 50%;
  width: max-content;
  max-width: calc(100% - 32px);
  transform: translateX(-50%);
  padding: 12px 16px;
  border: 1px solid #af8b50;
  border-radius: 8px;
  color: #f0dfbb;
  background: #30291f;
}
.world-action-status p { margin: 0; }
.world-action-status button { min-height: 44px; margin: 8px 8px 0 0; }
.amendment-banner {
  position: absolute;
  z-index: 25;
  top: max(72px, calc(var(--safe-top, 0px) + 56px));
  left: 50%;
  transform: translateX(-50%);
  width: min(34rem, calc(100% - 32px));
  padding: 14px 16px;
  border: 1px solid #d7a64d;
  border-radius: 10px;
  background: #fbf5e9;
  color: #513b28;
  box-shadow: 0 12px 28px rgba(10, 26, 20, 0.34);
}
.amendment-banner-head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #8f5614;
  font-size: 0.95rem;
}
.amendment-banner-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: #b8741e;
}
.amendment-banner-body {
  margin: 8px 0 12px;
  font-size: 0.875rem;
  line-height: 1.65;
  color: #513b28;
}
.amendment-banner-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.amendment-banner-actions button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 0.875rem;
  font-weight: 600;
}
.amendment-banner-actions button.primary {
  background: #284b43;
  border: 1px solid #234438;
  color: #fff3d7;
}
.amendment-banner-actions button.town-secondary {
  background: #fffdf7;
  border: 1px solid #c9b18d;
  color: #624a32;
}
.amendment-banner-actions button > .game-icon {
  width: 15px;
  height: 15px;
}

/* L2 非模态顶部像素书签 */
.l2-release-bookmark {
  position: absolute;
  top: max(18px, var(--safe-top, 0px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 22;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(32rem, calc(100% - 32px));
  padding: 6px 10px 6px 8px;
  border: 2px solid #284b43;
  border-radius: 6px;
  background: #fbf5e9;
  color: #513b28;
  box-shadow:
    0 8px 20px rgba(10, 26, 20, 0.3),
    inset 0 0 0 1px rgba(230, 190, 118, 0.65);
  font-size: 0.84375rem;
}

.l2-release-tag {
  padding: 1px 7px;
  border-radius: 4px;
  background: #284b43;
  color: #f6df9e;
  font-size: 0.72rem;
  font-weight: 700;
  white-space: nowrap;
}

.l2-release-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.l2-release-view {
  min-height: 26px;
  padding: 2px 10px;
  border: 1px solid #284b43;
  border-radius: 5px;
  background: #284b43;
  color: #fff6e2;
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.l2-release-view:hover {
  background: #335c52;
}

.l2-release-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #7c6b55;
  cursor: pointer;
}

.l2-release-close:hover {
  background: #ede0c4;
  color: #513b28;
}

.l2-release-close > .game-icon {
  width: 14px;
  height: 14px;
}

.release-bookmark-enter-active,
.release-bookmark-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.release-bookmark-enter-from,
.release-bookmark-leave-to {
  opacity: 0;
  transform: translate(-50%, -10px);
}

/* 页面版本过期轻提示 */
.stale-version-pill {
  position: absolute;
  top: max(62px, calc(var(--safe-top, 0px) + 56px));
  right: max(var(--safe-right, 0px), clamp(20px, 3vw, 64px));
  z-index: 22;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px 3px 10px;
  border: 1px solid rgba(230, 190, 118, 0.75);
  border-radius: 999px;
  background: rgba(251, 245, 233, 0.96);
  color: #284b43;
  box-shadow: 0 6px 18px rgba(7, 20, 15, 0.3);
  font-size: 0.78125rem;
}

.stale-version-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: #284b43;
  font-size: inherit;
  font-weight: 700;
  cursor: pointer;
}

.stale-version-refresh:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.stale-version-refresh > .game-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

.stale-version-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #7c6b55;
  cursor: pointer;
}

.stale-version-close:hover {
  background: #ede0c4;
  color: #513b28;
}

.stale-version-close > .game-icon {
  width: 12px;
  height: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .release-bookmark-enter-active,
  .release-bookmark-leave-active {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .release-bookmark-enter-active,
html[data-reduced-motion="true"] .release-bookmark-leave-active {
  transition: none;
}
</style>
