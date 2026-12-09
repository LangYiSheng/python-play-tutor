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
        @interact="interact" /><GameHUD
        v-if="!welcome"
        :blocked="Boolean(session.workspace || line || busy || traveling || session.resetBusy)"
        :class="{ 'is-entering': entered }"
        @guide="guide" />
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
import WorldCanvas from "./WorldCanvas.vue";
import GameHUD from "./GameHUD.vue";
import DialogueLayer from "./DialogueLayer.vue";
import OverlayHost from "./OverlayHost.vue";
import GameIcon from "../shared/GameIcon.vue";
import { useSession } from "../shared/session";
import { ApiError, api, notify } from "../shared/api";
import { travelMarket } from "../shared/marketApi";
import type { MarketChangedPayload, MarketTravelResponse } from "../shared/marketTypes";
import type { NavigationRequest, Player, StoryDialogue, World } from "../shared/types";
import { isMarketMap } from "../game/config/worldConfig";
import {
  clearActiveSceneSync,
  syncActiveCottageDecor,
  syncActivePlayerAppearance,
} from "../game/world/activeSceneSync";
import { clearUserCottageDrafts } from "../game/world/cottageEditorBridge";
import { isTextFocus } from "../game/pathfinding";
import {
  chapterStarSummary,
  greeting,
  farewell,
  taskKinds,
  taskRoles,
  type TaskKind,
  type TaskChapter,
} from "../shared/chapterTasks";
import { resolveTimePhase, roleChatLabel, roleSmallTalk, type CopyContext } from "../shared/dialogueCopy";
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
  router = useRouter(),
  loading = ref(true),
  error = ref(""),
  joinCode = ref(""),
  canvas = ref<InstanceType<typeof WorldCanvas>>();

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
const chapterTasks = () => session.currentTaskChapter ? [session.currentTaskChapter] : [];
let visit: { kind: TaskKind; before: TaskChapter[] } | undefined;
let activeTalk: { kind: TaskKind; offer: boolean; offerTasks: boolean; offerArena: boolean; chatted: boolean } | undefined;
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
}, { flush: "sync" });
function say(
  kind: TaskKind,
  text: string,
  options: { offer?: boolean; offerTasks?: boolean; offerArena?: boolean; allowChat?: boolean; chatted?: boolean } = {},
) {
  const npc = session.world?.npcs.find(n => n.key === taskRoles[kind].key);
  const choices: { id: string; label: string }[] = [];
  if (options.offer && options.offerTasks !== false) {
    choices.push({ id: "open", label: "查看" + taskRoles[kind].label });
  }
  if (options.offerArena) {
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
    activeTalk.chatted = true;
    say(activeTalk.kind, roleSmallTalk(activeTalk.kind, currentCopyContext()), {
      offer: activeTalk.offer,
      offerTasks: activeTalk.offerTasks,
      offerArena: activeTalk.offerArena,
      allowChat: true,
      chatted: true,
    });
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
async function closeWorkspace() {
  if (busy.value) return;
  const generation = visitGeneration;
  busy.value = true;
  try {
    await session.flushParticipation();
    if (generation !== visitGeneration) return;
    await session.refreshTasks();
    if (generation !== visitGeneration) return;
    session.open(null);
    if (visit) {
      const old = visit; visit = undefined; activeTalk = undefined;
      say(old.kind, farewell(old.before, chapterTasks(), old.kind, session.world?.npcs, currentCopyContext()));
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
    await router.push("/");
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
  const kind = taskKinds.find(kind => taskRoles[kind].key === target);
  if (!kind) return;
  const generation = visitGeneration;
  busy.value = true;
  try {
    await session.refreshTasks();
    if (generation !== visitGeneration) return;
    const reply = greeting(chapterTasks(), kind, currentCopyContext());
    const offerTasks = reply.open && (kind !== "objective" || reply.hasTasks);
    const offerArena = kind === "objective";
    visit = offerTasks ? { kind, before: JSON.parse(JSON.stringify(chapterTasks())) } : undefined;
    activeTalk = { kind, offer: reply.open, offerTasks, offerArena, chatted: false };
    say(kind, reply.text, { offer: reply.open, offerTasks, offerArena, allowChat: true, chatted: false });
  } catch (failure) { if (generation === visitGeneration) notify(failure instanceof Error ? failure.message : "无法加载章节任务"); }
  finally { if (generation === visitGeneration) busy.value = false; }
}
function worldShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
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
  if (event.key.toLowerCase() === "j" || event.key === "Escape") {
    event.preventDefault();
    session.open({ kind: event.key === "Escape" ? "settings" : "journal" });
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
  clearActiveSceneSync();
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
</style>
