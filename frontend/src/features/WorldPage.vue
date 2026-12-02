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
        @guide="guide" /><DialogueLayer
        v-if="line" :line="line" @advance="advanceDialogue" @close="dismissDialogue"
        />
      <OverlayHost @close="closeWorkspace" @complete="closeWorkspace"
    /></template>
    <section v-else-if="!loading" class="arrival-page">

      <div class="arrival-brand">
        <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
        <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
      </div>
      <div class="arrival-panel">
        <div class="arrival-heading">
          <p class="eyebrow">欢迎来到青松学镇</p>
          <h1>加入班级</h1>
        </div>
        <p class="muted arrival-intro">向老师领取班级加入码。</p>
        <form @submit.prevent="join">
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
  ref,
  watch,
} from "vue";
import { useRouter } from "vue-router";
import WorldCanvas from "./WorldCanvas.vue";
import GameHUD from "./GameHUD.vue";
import DialogueLayer from "./DialogueLayer.vue";
import OverlayHost from "./OverlayHost.vue";
import { useSession } from "../shared/session";
import { api, notify } from "../shared/api";
import type { NavigationRequest, Player, StoryDialogue } from "../shared/types";
import { isTextFocus } from "../game/pathfinding";
import { greeting, farewell, taskKinds, taskRoles, type TaskKind, type TaskChapter } from "../shared/chapterTasks";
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
  return {
    phase: resolveTimePhase(now, preferences.townTimeOverride),
    raining: resolveWeatherRain(now, preferences.townWeatherOverride),
    studentName: session.user?.name,
    stage: { hasNext: !!session.nextChapter, nextChapterTitle: session.nextChapter?.title,
      chapterCompleted: session.currentChapterCompleted, remainingRequiredKinds: session.remainingRequiredKinds,
      remainingSummary: session.currentChapterRemainingSummary },
  };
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
let activeTalk: { kind: TaskKind; offer: boolean; chatted: boolean } | undefined;
let visitGeneration = 0, lineSequence = 0;
watch([() => session.classroomId, () => session.user?.id, () => session.currentChapterId, () => session.resetBusy], () => {
  visitGeneration++; visit = undefined; activeTalk = undefined; line.value = undefined; busy.value = false;
}, { flush: 'sync' });
watch([() => session.classroomId, () => session.user?.id, () => session.resetBusy], () => { traveling.value = false; }, { flush: "sync" });
function say(kind: TaskKind, text: string, options: { offer?: boolean; allowChat?: boolean; chatted?: boolean } = {}) {
  const npc = session.world?.npcs.find(n => n.key === taskRoles[kind].key);
  const choices: { id: string; label: string }[] = [];
  if (options.offer) choices.push({ id: "open", label: "查看" + taskRoles[kind].label });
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
      allowChat: true,
      chatted: true,
    });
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
  try {
    await api.post("/auth/logout", {});
  } finally {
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
  session.open(null);
  line.value = undefined; visit = undefined;
  const currentCanvas = canvas.value;
  await nextTick();
  if (currentCanvas === canvas.value && !session.workspace && !session.resetBusy) currentCanvas?.guide(key);
}
function positionChanged(player: Player) {
  if (session.world) session.world.player = player;
}
async function interact(target: string, type: "npc" | "object") {
  if (busy.value || session.workspace) return;
  if (type === "object") {
    if (target === "teleport_shrine") session.open({ kind: "teleport" });
    return;
  }
  const kind = taskKinds.find(kind => taskRoles[kind].key === target);
  if (!kind) return;
  const generation = visitGeneration;
  busy.value = true;
  try {
    await session.refreshTasks();
    if (generation !== visitGeneration) return;
    const reply = greeting(chapterTasks(), kind, currentCopyContext());
    visit = reply.open ? { kind, before: JSON.parse(JSON.stringify(chapterTasks())) } : undefined;
    activeTalk = { kind, offer: reply.open, chatted: false };
    say(kind, reply.text, { offer: reply.open, allowChat: true, chatted: false });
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
</style>
