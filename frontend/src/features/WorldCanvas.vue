<template>
  <div ref="root" class="world-canvas" tabindex="-1" aria-label="青松学镇">
    <div v-if="progress < 1" class="world-loading" role="status" aria-live="polite">
      <div class="world-loading-card">
        <div class="world-loading-head">
          <span class="world-loading-stage">{{ stageLabel }}</span>
          <span class="world-loading-pct">{{ Math.round(progress * 100) }}%</span>
        </div>
        <div
          class="world-loading-track"
          role="progressbar"
          aria-label="小镇场景加载进度"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="Math.round(progress * 100)"
        >
          <div
            class="world-loading-fill"
            :style="{ width: `${Math.round(progress * 100)}%` }"
          />
        </div>
      </div>
    </div>
  </div>
  <div
    v-if="!paused && progress >= 1 && worldLabels.length"
    class="world-labels"
    aria-label="小镇地标"
  >
    <button
      v-for="item in worldLabels"
      :key="item.id"
      type="button"
      class="world-label"
      :data-landmark="item.targetKey"
      :data-locked="
        item.targetKey === 'chapter_exit'
          ? !stageContext.exitUnlocked
            ? 'true'
            : 'false'
          : undefined
      "
      :class="[`world-label--${item.kind}`, { 'is-near': item.near }]"
      :style="labelStyle(item)"
      :disabled="!item.targetKey"
      @click="onLabelClick(item)"
    >
      <span v-if="item.accent" class="world-label-dot" aria-hidden="true"></span>
      <span>{{ item.text }}</span>
    </button>
  </div>
  <Transition name="world-speech">
    <div
      v-if="!paused && progress >= 1 && worldSpeech"
      class="world-speech-layer"
      aria-live="polite"
    >
      <button
        :key="worldSpeech.id"
        type="button"
        class="world-speech"
        :class="`world-speech--${worldSpeech.kind}`"
        :style="speechStyle(worldSpeech)"
        aria-label="关闭对话气泡"
        @click="dismissSpeech"
      >
        <span v-if="worldSpeech.speaker" class="world-speech-head">
          <span class="world-speech-dot" aria-hidden="true"></span>
          <span class="world-speech-speaker">{{ worldSpeech.speaker }}</span>
        </span>
        <span class="world-speech-text">{{ formatWorldText(worldSpeech.text) }}</span>
      </button>
    </div>
  </Transition>
  <aside
    v-if="showDebugBadge && mapDebug.telemetry"
    class="world-debug-badge"
    aria-label="地图调试状态"
  >
    <div class="world-debug-row">
      <strong class="world-debug-title">{{ mapDebug.telemetry.district }}</strong>
      <span class="world-debug-key">F2</span>
    </div>
    <p class="world-debug-metrics">
      格 ({{ mapDebug.telemetry.tileX }}, {{ mapDebug.telemetry.tileY }}) ·
      {{ mapDebug.telemetry.phaseLabel }}{{ mapDebug.telemetry.raining ? " · 细雨" : "" }} ·
      {{ mapDebug.telemetry.zoom }}x
    </p>
  </aside>
  <Transition name="world-location">
    <p v-if="locationLabel" class="world-location" aria-hidden="true">
      <span class="world-location-main"
        ><img
          v-if="locationIcon"
          class="world-location-icon"
          :src="locationIcon"
          alt=""
          width="16"
          height="16"
        /><span>{{ locationLabel }}</span></span
      >
      <small v-if="locationSubtitle" class="world-location-sub">{{ locationSubtitle }}</small>
    </p>
  </Transition>
  <div
    v-if="travelStatus"
    class="world-travel-status"
    :class="`is-${travelStatus.level}`"
    role="status"
    aria-live="polite"
  >
    <div v-if="travelStatus.level === 'stalled'" class="world-travel-track" aria-hidden="true">
      <img
        v-if="travelSourceIcon"
        class="world-travel-icon"
        :src="travelSourceIcon"
        alt=""
        width="16"
        height="16"
      />
      <span class="world-travel-dots"><span class="world-travel-dot" /></span>
      <img
        v-if="travelTargetIcon"
        class="world-travel-icon"
        :src="travelTargetIcon"
        alt=""
        width="16"
        height="16"
      />
    </div>
    <span class="world-travel-text">{{ travelStatusText }}</span>
  </div>
  <div v-show="!paused" class="touch-controls" aria-label="小镇触摸控制">
    <button
      aria-label="向上"
      @pointerdown="direction('__touch:move.up', true)"
      @pointerup="direction('__touch:move.up', false)"
      @pointerleave="direction('__touch:move.up', false)"
      @pointercancel="direction('__touch:move.up', false)"
      @lostpointercapture="direction('__touch:move.up', false)"
    >
      <GameIcon name="arrowUp"/>
    </button>
    <div>
      <button
        aria-label="向左"
        @pointerdown="direction('__touch:move.left', true)"
        @pointerup="direction('__touch:move.left', false)"
        @pointerleave="direction('__touch:move.left', false)"
        @pointercancel="direction('__touch:move.left', false)"
        @lostpointercapture="direction('__touch:move.left', false)"
      >
        <GameIcon name="arrowLeft"/></button
      ><button
        class="touch-interact"
        aria-label="互动"
        @click="game?.interact()"
      >
        互动</button
      ><button
        aria-label="向右"
        @pointerdown="direction('__touch:move.right', true)"
        @pointerup="direction('__touch:move.right', false)"
        @pointerleave="direction('__touch:move.right', false)"
        @pointercancel="direction('__touch:move.right', false)"
        @lostpointercapture="direction('__touch:move.right', false)"
      >
        <GameIcon name="arrowRight"/>
      </button>
    </div>
    <button
      aria-label="向下"
      @pointerdown="direction('__touch:move.down', true)"
      @pointerup="direction('__touch:move.down', false)"
      @pointerleave="direction('__touch:move.down', false)"
      @pointercancel="direction('__touch:move.down', false)"
      @lostpointercapture="direction('__touch:move.down', false)"
    >
      <GameIcon name="arrowDown"/>
    </button>
  </div>
  <Transition name="world-hint">
    <p
      v-if="!paused && parsedHint"
      class="world-hint"
      :class="{ 'has-key': Boolean(parsedHint.key) }"
      role="status"
      aria-live="polite"
    >
      <kbd v-if="parsedHint.key" class="world-hint-key">{{ parsedHint.key }}</kbd
      ><span v-if="parsedHint.key" class="sr-only"> · </span
      ><span class="world-hint-label">{{ parsedHint.label }}</span>
    </p>
  </Transition>
</template>
<script setup lang="ts">
import { formatKeyCode, formatKeyText } from "../../../shared/input/actions";
import { useStudentPreferences } from "../shared/studentPreferences";
import { useUiPreferences } from "../shared/uiPreferences";
import GameIcon from "../shared/GameIcon.vue";
import { computed, onMounted, onBeforeUnmount, ref, toRaw, watch } from "vue";
import type {
  ChapterTravel,
  NavigationRequest,
  Player,
  World,
  WorldChapterTravelResponse,
  WorldPositionResponse,
  WorldTransitionResponse,
} from "../shared/types";
import { useSession } from "../shared/session";
import { api, ApiError, notify } from "../shared/api";
import { canUseDevTools } from "../shared/devTools";
import { getWorldMap, isMarketMap, stageContextFor } from "../game/config/worldConfig";
import { chapterMapSignature } from "../game/world/chapterMapRuntime";
import { seasonForChapter } from "../game/world/transition/seasons";
import type { TravelStatus } from "../game/world/transition/seasonalWindTransition";
import { seasonIconDataUrl } from "../game/world/transition/sprites";
import { isTextFocus } from "../game/pathfinding";
import type {
  ChapterArrivalInfo,
  WorldHandle,
  WorldLabelItem,
  WorldSpeechBubble,
} from "../game/world/types";
import { isFirstVisit, prewarmFor } from "./world/travelPresentation";
import {
  currentMapDebugConfig,
  mapDebug,
  resetMapDebug,
  setMapDebugTelemetry,
  toggleMapDebug,
} from "./developer/mapDebug";
const props = defineProps<{ paused: boolean; welcomeDrift?: boolean }>(),
  emit = defineEmits<{
    interact: [target: string, type: "npc" | "object"];
    anyInteract: [];
    position: [player: Player];
    traveling: [active: boolean];
    ready: [view: { x: number; y: number; zoom: number; map: string }];
    loadProgress: [value: number, stage: string];
  }>();
const preferences = useUiPreferences();
const studentPrefs = useStudentPreferences();
const session = useSession(),
  root = ref<HTMLElement>(),
  progress = ref(0),
  stageLabel = ref("正在载入青松学镇地图与场景…"),
  hint = ref(""),
  worldLabels = ref<WorldLabelItem[]>([]),
  worldSpeech = ref<WorldSpeechBubble | null>(null);
let lastSpeechId: string | null = null;

function reportLoadProgress(value: number, stage?: string) {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  progress.value = Math.max(progress.value, safe);
  if (stage) stageLabel.value = stage;
  emit("loadProgress", progress.value, stageLabel.value);
}
const showDebugBadge = computed(
  () =>
    !props.paused &&
    canUseDevTools(session.user) &&
    mapDebug.enabled &&
    Boolean(mapDebug.telemetry),
);
function labelStyle(item: WorldLabelItem) {
  return {
    left: `${item.screenX}px`,
    top: `${item.screenY}px`,
    ...(item.accent ? { "--label-accent": item.accent } : {}),
  };
}
function onLabelClick(item: WorldLabelItem) {
  if (props.paused || !item.targetKey) return;
  game?.guide(item.targetKey);
}
function speechStyle(item: WorldSpeechBubble) {
  return {
    left: `${item.screenX}px`,
    top: `${item.screenY}px`,
    "--speech-tail-x": `${item.tailOffsetX}px`,
  };
}
function dismissSpeech() {
  worldSpeech.value = null;
  game?.dismissSpeech?.();
}
const touchInput = ref(false);
let pointerMedia: MediaQueryList | undefined;
function updatePointer() {
  touchInput.value = pointerMedia?.matches ?? false;
}
function formatWorldText(text: string): string {
  return formatKeyText(text, studentPrefs.resolvedKeybindings);
}
const interactHintKey = computed(() => {
  if (touchInput.value) return "互动";
  const binding = studentPrefs.resolvedKeybindings.interact;
  const code = binding.primary ?? binding.secondary;
  return code ? formatKeyCode(code) : "点击";
});
const parsedHint = computed(() => {
  const text = hint.value.trim();
  if (!text) return null;
  const placeholderMatch = /^\{key:interact\}\s*·\s*(.+)$/.exec(text);
  if (placeholderMatch) {
    return {
      key: interactHintKey.value,
      label: formatWorldText(placeholderMatch[1]!),
    };
  }
  const legacyMatch = /^(E|互动)\s*·\s*(.+)$/.exec(text);
  if (legacyMatch) {
    return {
      key: legacyMatch[1] === "互动" ? "互动" : interactHintKey.value,
      label: formatWorldText(legacyMatch[2]!),
    };
  }
  return { key: "", label: formatWorldText(text) };
});
const locationLabel = ref("");
const locationIcon = ref("");
const locationSubtitle = ref("");
const travelStatus = ref<TravelStatus | null>(null);
const travelLabel = ref("");
const travelMode = ref<ChapterTravel["mode"]>("next_chapter");
const chapterTraveling = ref(false);
const seenArrivals = new Set<number>();
const travelSourceIcon = computed(() =>
  travelStatus.value ? seasonIconDataUrl(travelStatus.value.sourceSeason) : "",
);
const travelTargetIcon = computed(() =>
  travelStatus.value?.targetSeason
    ? seasonIconDataUrl(travelStatus.value.targetSeason)
    : "",
);
const travelStatusText = computed(() => {
  const status = travelStatus.value;
  if (!status) return "";
  if (status.level === "stalled") return "网络较慢，仍在连接…";
  if (travelMode.value === "statue") {
    return travelLabel.value ? `晶柱连通中 · ${travelLabel.value}…` : "晶柱连通中…";
  }
  return travelLabel.value ? `正在前往 ${travelLabel.value}…` : "正在前往下一站…";
});
let locationTimer: ReturnType<typeof setTimeout> | undefined;
const activeCompiledMap = computed(() =>
  session.world?.chapter_map?.map_mode === "procedural"
    ? (session.world.chapter_map.map_compiled ?? null)
    : null,
);
const stageContext = computed(() =>
  stageContextFor(
    session.currentChapterId,
    session.orderedChapters,
    session.currentTaskChapter,
    activeCompiledMap.value,
    session.demoPass,
  ),
);
function currentMapRevision(): number | undefined {
  return (
    session.world?.chapter_map?.map_revision ?? session.world?.player.map_revision
  );
}
function currentChapterSyncMeta(): { chapter_id?: number; map_revision?: number } {
  const mapRevision = currentMapRevision();
  const chapterId = session.world?.current_chapter_id;
  return {
    ...(chapterId != null ? { chapter_id: chapterId } : {}),
    ...(mapRevision !== undefined ? { map_revision: mapRevision } : {}),
  };
}
function showLocation(label: string, info?: ChapterArrivalInfo) {
  locationLabel.value = label;
  locationIcon.value = info ? seasonIconDataUrl(info.season) : "";
  locationSubtitle.value = info?.firstVisit && info.subtitle ? info.subtitle : "";
  if (locationTimer) clearTimeout(locationTimer);
  locationTimer = setTimeout(() => {
    locationLabel.value = "";
    locationIcon.value = "";
    locationSubtitle.value = "";
  }, info?.firstVisit ? 2600 : 2200);
}
watch(() => session.world?.player.map_key, (key, previous) => {
  if (key && previous && key !== previous && !chapterTraveling.value) {
    showLocation(
      getWorldMap(key, {
        chapterMap: session.world?.chapter_map ?? null,
        compiledMap: activeCompiledMap.value,
      }).label,
    );
  }
}, { flush: "post" });
function normalizePlayer(player: Player): Player {
  return {
    map_key: player.map_key,
    tile_x: player.tile_x,
    tile_y: player.tile_y,
    direction: player.direction,
  };
}
let game: WorldHandle | undefined,
  skipNextWorldSync: World | null = null,
  worldEpoch = 0,
  lastConfirmedKey = session.world ? JSON.stringify(normalizePlayer(session.world.player)) : "",
  lastConfirmedEpoch = session.world ? 0 : -1,
  lastRelocatedFromEpoch = -1,
  rejectedSaveKey = "",
  rejectedSaveEpoch = -1,
  inFlightKey = "",
  lastSaveError = "";
interface PendingSaveEntry {
  key: string;
  player: Player;
  epoch: number;
}
let latestPendingPlayer: PendingSaveEntry | null = null;
let unconfirmedLatest: PendingSaveEntry | null = null;
let pumpingSaves = false;
let drainSaveLoop: Promise<void> = Promise.resolve();
function direction(key: string, down: boolean) {
  if (props.paused) return;
  game?.direction(key, down);
}
let transitionTask: Promise<Player | null> = Promise.resolve(null);
let activeRelocation: Promise<void> | null = null;
async function drainSaves() {
  while (pumpingSaves || latestPendingPlayer) {
    const saving = drainSaveLoop;
    await saving;
    if (saving === drainSaveLoop && !pumpingSaves && !latestPendingPlayer) break;
  }
}
type ConfirmStatus = "confirmed" | "relocated" | "aborted";
async function confirmLatestPosition(): Promise<ConfirmStatus> {
  if (!currentContext()) return "aborted";
  const expectedEpoch = worldEpoch;
  const expectedMap = session.world?.player.map_key;
  await drainSaves();
  if (!currentContext()) return "aborted";
  if (lastRelocatedFromEpoch === expectedEpoch) return "relocated";
  if (worldEpoch !== expectedEpoch) return "aborted";
  if (
    unconfirmedLatest &&
    unconfirmedLatest.epoch === expectedEpoch &&
    (!expectedMap || unconfirmedLatest.player.map_key === expectedMap)
  ) {
    const targetKey = unconfirmedLatest.key;
    latestPendingPlayer = unconfirmedLatest;
    startSavePump();
    await drainSaves();
    if (!currentContext()) return "aborted";
    if (lastRelocatedFromEpoch === expectedEpoch) return "relocated";
    return worldEpoch === expectedEpoch &&
      unconfirmedLatest === null &&
      lastConfirmedEpoch === expectedEpoch &&
      lastConfirmedKey === targetKey
      ? "confirmed"
      : "aborted";
  }
  return worldEpoch === expectedEpoch &&
    unconfirmedLatest === null &&
    (!expectedMap || (lastConfirmedEpoch === expectedEpoch && lastConfirmedKey !== ""))
    ? "confirmed"
    : "aborted";
}
async function flushSaves() {
  game?.setPaused(true);
  for (;;) {
    const saving = drainSaves(),
      transition = transitionTask;
    await Promise.all([saving, transition]);
    if (!pumpingSaves && !latestPendingPlayer && transition === transitionTask) break;
  }
  if (!currentContext()) return;
  if (unconfirmedLatest && unconfirmedLatest.epoch === worldEpoch) {
    const status = await confirmLatestPosition();
    if (status === "aborted" && currentContext()) {
      throw new Error(lastSaveError || "位置保存失败，请重试。");
    }
  }
}
const contextClassroomId = session.classroomId,
  contextUserId = session.user?.id,
  contextToken = api.token(),
  saveController = new AbortController();
let disposed = false,
  interactionGeneration = 0;
let contextGeneration = 0;
watch([() => session.classroomId, () => session.user?.id], () => {
  contextGeneration++;
  worldEpoch++;
  latestPendingPlayer = null;
  unconfirmedLatest = null;
  lastConfirmedKey = "";
  lastConfirmedEpoch = -1;
  seenArrivals.clear();
  chapterTraveling.value = false;
  travelStatus.value = null;
  travelLabel.value = "";
  locationLabel.value = "";
  locationIcon.value = "";
  locationSubtitle.value = "";
}, { flush: "sync" });
function currentContext() {
  return (
    !disposed &&
    contextGeneration === 0 && api.token() === contextToken &&
    session.classroomId === contextClassroomId &&
    session.user?.id === contextUserId
  );
}
function startSavePump() {
  if (pumpingSaves) return;
  pumpingSaves = true;
  drainSaveLoop = (async () => {
    try {
      while (latestPendingPlayer && currentContext()) {
        const next = latestPendingPlayer;
        latestPendingPlayer = null;
        if (
          next.epoch !== worldEpoch ||
          (session.world && next.player.map_key !== session.world.player.map_key)
        ) {
          if (
            unconfirmedLatest?.epoch === next.epoch &&
            unconfirmedLatest.key === next.key
          ) {
            unconfirmedLatest = null;
          }
          continue;
        }
        if (
          unconfirmedLatest === null &&
          lastConfirmedEpoch === worldEpoch &&
          next.key === lastConfirmedKey
        ) {
          continue;
        }
        inFlightKey = next.key;
        try {
          const result = await api.request<WorldPositionResponse | undefined>(
            "/world/position",
            {
              method: "PUT",
              signal: saveController.signal,
              body: JSON.stringify({
                classroom_id: contextClassroomId,
                ...next.player,
                ...currentChapterSyncMeta(),
              }),
            },
          );
          if (currentContext() && next.epoch === worldEpoch) {
            if (result?.relocated && result.world) {
              const authoritative: World = {
                ...result.world,
                player: {
                  ...result.world.player,
                  map_key: result.map_key ?? result.world.player.map_key,
                  tile_x: result.tile_x ?? result.world.player.tile_x,
                  tile_y: result.tile_y ?? result.world.player.tile_y,
                  direction: result.direction ?? result.world.player.direction,
                  map_revision:
                    result.map_revision ?? result.world.player.map_revision,
                },
              };
              lastRelocatedFromEpoch = next.epoch;
              skipNextWorldSync = authoritative;
              worldEpoch++;
              latestPendingPlayer = null;
              unconfirmedLatest = null;
              lastSaveError = "";
              lastConfirmedKey = JSON.stringify(
                normalizePlayer(authoritative.player),
              );
              lastConfirmedEpoch = worldEpoch;
              session.world = authoritative;
              session.setMapPosition(authoritative.player);
              emit("position", authoritative.player);
              game?.setStageContext(stageContext.value);
              const reason =
                result.relocated_reason ??
                authoritative.relocated_reason ??
                authoritative.chapter_map?.relocated_reason;
              if (reason === "assessment_amended") {
                session.amendmentRelocated = true;
              } else {
                notify(
                  reason === "chapter_changed"
                    ? "章节状态已同步更新，已为你定位至当前章节位置。"
                    : "老师更新了本章学镇地图，已将你护送至中心广场。",
                );
              }
              if (game?.relocateWorld) {
                await game.relocateWorld(authoritative);
              } else {
                game?.setRuntime({
                  building_access: authoritative.building_access,
                  chapterMap: authoritative.chapter_map ?? null,
                });
                game?.setPlayer(authoritative.player);
              }
              continue;
            }
            rejectedSaveKey = "";
            lastConfirmedKey = next.key;
            lastConfirmedEpoch = worldEpoch;
            lastSaveError = "";
            if (
              unconfirmedLatest?.epoch === worldEpoch &&
              unconfirmedLatest.key === next.key
            ) {
              unconfirmedLatest = null;
            }
            emit("position", next.player);
          }
        } catch (e) {
          if (!currentContext() || next.epoch !== worldEpoch) continue;
          if (e instanceof ApiError && (e.status === 409 || e.status === 422)) {
            rejectedSaveKey = next.key;
            rejectedSaveEpoch = next.epoch;
            if (unconfirmedLatest?.key === next.key) unconfirmedLatest = null;
            notify(e.message);
            continue;
          }
          lastConfirmedKey = "";
          lastConfirmedEpoch = -1;
          if (currentContext() && !saveController.signal.aborted) {
            lastSaveError = e instanceof Error ? e.message : "位置保存失败";
            notify(lastSaveError);
          }
        } finally {
          inFlightKey = "";
        }
      }
    } finally {
      pumpingSaves = false;
    }
  })();
}
function save(player: Player) {
  if (!currentContext()) return drainSaveLoop;
  if (session.world && player.map_key !== session.world.player.map_key) {
    return drainSaveLoop;
  }
  const snapshot = normalizePlayer(player);
  const key = JSON.stringify(snapshot);
  if (rejectedSaveEpoch === worldEpoch && rejectedSaveKey === key) return drainSaveLoop;
  if (
    !pumpingSaves &&
    !latestPendingPlayer &&
    unconfirmedLatest === null &&
    lastConfirmedEpoch === worldEpoch &&
    key === lastConfirmedKey
  ) {
    return drainSaveLoop;
  }
  if (
    pumpingSaves &&
    !latestPendingPlayer &&
    inFlightKey === key &&
    unconfirmedLatest?.epoch === worldEpoch &&
    unconfirmedLatest.key === key
  ) {
    return drainSaveLoop;
  }
  const entry: PendingSaveEntry = { key, player: snapshot, epoch: worldEpoch };
  unconfirmedLatest = entry;
  latestPendingPlayer = entry;
  startSavePump();
  return drainSaveLoop;
}
async function confirmSourcePosition(source: Player): Promise<ConfirmStatus> {
  if (!currentContext()) return "aborted";
  const targetEpoch = worldEpoch;
  if (session.world && source.map_key !== session.world.player.map_key) {
    return "aborted";
  }
  const snapshot = normalizePlayer(source);
  const key = JSON.stringify(snapshot);
  if (rejectedSaveEpoch === worldEpoch && rejectedSaveKey === key) return "aborted";
  if (
    !pumpingSaves &&
    !latestPendingPlayer &&
    unconfirmedLatest === null &&
    lastConfirmedEpoch === targetEpoch &&
    lastConfirmedKey === key
  ) {
    return "confirmed";
  }
  const entry: PendingSaveEntry = { key, player: snapshot, epoch: targetEpoch };
  unconfirmedLatest = entry;
  latestPendingPlayer = entry;
  startSavePump();
  await drainSaves();
  if (!currentContext()) return "aborted";
  if (lastRelocatedFromEpoch === targetEpoch) return "relocated";
  return worldEpoch === targetEpoch &&
    unconfirmedLatest === null &&
    lastConfirmedEpoch === targetEpoch &&
    lastConfirmedKey === key
    ? "confirmed"
    : "aborted";
}
async function moveChapter(options: ChapterTravel, source: Player): Promise<Player | null> {
  if (!currentContext() || session.resetBusy) return null;
  const sourceChapter = session.currentChapterId;
  const targetId = options.chapterId ?? (options.mode === "prev_chapter" ? session.prevChapter?.id : session.nextChapter?.id);
  if (options.mode === "map_teleport") {
    const status = await confirmLatestPosition();
    if (status === "relocated") {
      return session.world ? { ...session.world.player, relocated: true } : null;
    }
    if (status !== "confirmed") {
      throw new Error(lastSaveError || "当前位置尚未同步，请重试。");
    }
  } else {
    const status = await confirmSourcePosition(source);
    if (status === "relocated") {
      return session.world ? { ...session.world.player, relocated: true } : null;
    }
    if (status !== "confirmed") return null;
  }
  if (!currentContext() || session.resetBusy || sourceChapter !== session.currentChapterId) return null;
  const requestEpoch = worldEpoch;
  let destination: World;
  let relocated = false;
  try {
    const result = await api.post<WorldChapterTravelResponse>("/world/chapter-travel", {
      classroom_id: contextClassroomId,
      mode: options.mode,
      target_chapter_id: options.chapterId,
      ...currentChapterSyncMeta(),
    });
    destination = {
      ...result.world,
      player: result.player,
      current_chapter_id:
        result.current_chapter_id !== undefined
          ? result.current_chapter_id
          : result.world.current_chapter_id,
    };
    relocated = Boolean(
      result.relocated || destination.relocated || result.player.relocated ||
        destination.chapter_map?.relocated_reason === "map_regenerated" ||
        destination.chapter_map?.relocated_reason === "chapter_changed",
    );
  } catch (error) {
    if (!currentContext()) return null;
    if (error instanceof ApiError && error.status < 500) {
      if (error.status === 403 || error.status === 409) {
        void session.refresh().then(() => session.refreshTasks({ force: true })).catch(() => undefined);
      }
      throw error;
    }
    // A lost response can follow a committed move. Reconcile once without replaying the POST.
    destination = await api.get<World>(`/world?classroom_id=${contextClassroomId}`);
    if (destination.current_chapter_id !== targetId || (targetId === sourceChapter && destination.player.map_key === source.map_key
      && destination.player.tile_x === source.tile_x && destination.player.tile_y === source.tile_y)) throw error;
    relocated = Boolean(
      destination.relocated ||
        destination.chapter_map?.relocated_reason === "map_regenerated" ||
        destination.chapter_map?.relocated_reason === "chapter_changed",
    );
  }
  if (!currentContext() || session.resetBusy || worldEpoch !== requestEpoch) return null;
  worldEpoch++;
  latestPendingPlayer = null;
  unconfirmedLatest = null;
  lastSaveError = "";
  lastConfirmedKey = JSON.stringify(normalizePlayer(destination.player));
  lastConfirmedEpoch = worldEpoch;
  skipNextWorldSync = destination;
  session.world = destination;
  session.setMapPosition(destination.player);
  game?.setRuntime({
    building_access: destination.building_access,
    chapterMap: destination.chapter_map ?? null,
  });
  game?.setStageContext(stageContext.value);
  emit("position", destination.player);
  if (relocated) {
    notify(
      destination.chapter_map?.relocated_reason === "chapter_changed"
        ? "章节状态已同步更新，已为你定位至当前章节位置。"
        : "老师更新了本章学镇地图，已将你护送至中心广场。",
    );
    return { ...destination.player, relocated: true };
  }
  return destination.player;
}

function snapshotMapPosition() {
  const player = game?.getMapPosition?.();
  if (player && currentContext()) session.setMapPosition(player);
}
watch(() => session.workspace, workspace => {
  if (workspace?.kind === "map") snapshotMapPosition();
}, { flush: "sync" });
function syncEnvironmentOverrides() {
  game?.setEnvironmentOverrides?.({
    timeOverride: preferences.townTimeOverride,
    weatherOverride: preferences.townWeatherOverride,
  });
}
function syncDebugConfig() {
  game?.setDebugConfig?.(currentMapDebugConfig(session.user));
}
function onDebugHotkey(event: KeyboardEvent) {
  if (
    event.key !== "F2" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    props.paused ||
    !currentContext() ||
    !session.world ||
    isTextFocus(document.activeElement)
  ) {
    return;
  }
  if (!canUseDevTools(session.user)) return;
  event.preventDefault();
  toggleMapDebug(session.user);
  syncDebugConfig();
}
onMounted(async () => {
  pointerMedia = window.matchMedia("(pointer: coarse)");
  updatePointer();
  pointerMedia.addEventListener("change", updatePointer);
  window.addEventListener("keydown", onDebugHotkey);
  if (!session.world || !root.value) return;
  reportLoadProgress(0.03, "正在启动小镇场景引擎…");
  const { createWorld } = await import("../game/adapters/world");
  if (!root.value || !currentContext() || !session.world) return;
  game = createWorld(
    root.value,
    session.world.player,
    session.world.npcs,
    session.world.flags,
    {
      position: save,
      chapterTravel: (options, source) => {
        const task = moveChapter(options, source);
        transitionTask = task.catch(() => null);
        return task;
      },
      traveling: active => {
        chapterTraveling.value = active;
        if (active) {
          if (locationTimer) clearTimeout(locationTimer);
          locationLabel.value = "";
        } else travelStatus.value = null;
        if (currentContext()) emit("traveling", active);
      },
      travelPreview: (options) => {
        if (!currentContext()) return null;
        const targetId =
          options.chapterId ??
          (options.mode === "prev_chapter"
            ? session.prevChapter?.id
            : session.nextChapter?.id) ??
          null;
        const targetChapter =
          targetId != null
            ? session.orderedChapters.find((ch) => ch.id === targetId)
            : undefined;
        const task =
          targetId != null
            ? session.taskChapters.find((ch) => ch.id === targetId) ?? null
            : null;
        const label = targetChapter
          ? `第 ${targetChapter.order_index} 章 · ${targetChapter.title}`
          : "";
        travelLabel.value = label;
        travelMode.value = options.mode;
        return {
          targetChapterId: targetId,
          label,
          predictedSeason: seasonForChapter(targetChapter),
          firstVisit: isFirstVisit({
            mode: options.mode,
            targetId,
            currentId: session.currentChapterId,
            seen: seenArrivals,
            task,
          }),
          prewarm: prewarmFor(targetChapter),
        };
      },
      travelStatus: (status) => {
        if (currentContext()) travelStatus.value = status;
      },
      arrived: (info) => {
        if (!currentContext()) return;
        if (stageContext.value.chapterId != null) {
          seenArrivals.add(stageContext.value.chapterId);
        }
        showLocation(
          `第 ${stageContext.value.orderIndex} 章 · ${stageContext.value.title}`,
          info,
        );
      },
      mapPosition: player => { if (currentContext()) session.setMapPosition(player); },
      transition: (portalId, source) => {
        const task = (async () => {
        if (!currentContext()) return null;
        const sourceSnapshot = normalizePlayer(source);
        const sourceKey = JSON.stringify(sourceSnapshot);
        const inlineMarketSource =
          isMarketMap(sourceSnapshot.map_key) &&
          (!session.world || sourceSnapshot.map_key === session.world.player.map_key) &&
          !lastSaveError &&
          !pumpingSaves;
        if (inlineMarketSource) {
          if (rejectedSaveEpoch === worldEpoch && rejectedSaveKey === sourceKey) {
            return null;
          }
        } else {
          const confirmStatus = await confirmSourcePosition(source);
          if (confirmStatus === "relocated") {
            return session.world ? { ...session.world.player, relocated: true } : null;
          }
          if (confirmStatus !== "confirmed") return null;
        }
        try {
          const result = await api.post<WorldTransitionResponse>("/world/transition", {
            classroom_id: contextClassroomId,
            portal_id: portalId,
            ...currentChapterSyncMeta(),
            ...(inlineMarketSource
              ? {
                  source_map_key: sourceSnapshot.map_key,
                  source_tile_x: sourceSnapshot.tile_x,
                  source_tile_y: sourceSnapshot.tile_y,
                  source_direction: sourceSnapshot.direction,
                }
              : {}),
          });
          if (!currentContext()) return null;
          worldEpoch++;
          latestPendingPlayer = null;
          unconfirmedLatest = null;
          lastSaveError = "";
          lastConfirmedKey = JSON.stringify(normalizePlayer(result.player));
          lastConfirmedEpoch = worldEpoch;
          skipNextWorldSync = result.world;
          session.world = result.world;
          session.setMapPosition(result.player);
          game?.setRuntime({
            building_access: result.world.building_access,
            chapterMap: result.world.chapter_map ?? null,
          });
          game?.setStageContext(stageContext.value);
          emit("position", result.player);
          const reason = result.world.chapter_map?.relocated_reason;
          const wasRelocated = Boolean(
            result.relocated ||
              reason === "map_regenerated" ||
              reason === "chapter_changed",
          );
          if (wasRelocated) {
            notify(
              reason === "chapter_changed"
                ? "章节状态已同步更新，已为你定位至当前章节位置。"
                : "老师更新了本章学镇地图，已将你护送至中心广场。",
            );
            return { ...result.player, relocated: true };
          }
          if (reason === "outdoor_map_updated_on_exit") {
            notify("本章学镇风貌已更新。");
          }
          return result.player;
        } catch (error) {
          if (!currentContext()) return null;
          if (!(error instanceof ApiError && error.status >= 400 && error.status < 500)) {
            try {
              const authoritative = await api.get<World>(`/world?classroom_id=${contextClassroomId}`);
              if (!currentContext()) return null;
              if (authoritative.player.map_key !== source.map_key) {
                worldEpoch++;
                latestPendingPlayer = null;
                unconfirmedLatest = null;
                lastSaveError = "";
                lastConfirmedKey = JSON.stringify(normalizePlayer(authoritative.player));
                lastConfirmedEpoch = worldEpoch;
                skipNextWorldSync = authoritative;
                session.world = authoritative;
                session.setMapPosition(authoritative.player);
                game?.setRuntime({
                  building_access: authoritative.building_access,
                  chapterMap: authoritative.chapter_map ?? null,
                });
                game?.setStageContext(stageContext.value);
                emit("position", authoritative.player);
                const reason = authoritative.chapter_map?.relocated_reason;
                if (reason === "map_regenerated" || reason === "chapter_changed") {
                  notify(
                    reason === "chapter_changed"
                      ? "章节状态已同步更新，已为你定位至当前章节位置。"
                      : "老师更新了本章学镇地图，已将你护送至中心广场。",
                  );
                  return { ...authoritative.player, relocated: true };
                } else if (reason === "outdoor_map_updated_on_exit") {
                  notify("本章学镇风貌已更新。");
                }
                return authoritative.player;
              }
            } catch { /* Never replay an uncertain transition; a reload can restore the saved map. */ }
          }
          if (currentContext()) notify(error instanceof Error ? error.message : "地图同步中断，请刷新后继续。");
          return null;
        }
        })();
        transitionTask = task;
        return task;
      },
      interact: async (id, type) => {
        const generation = interactionGeneration;
        if (!currentContext() || props.paused || session.workspace) return;
        if ((await confirmLatestPosition()) !== "confirmed") return;
        if (
          !currentContext() ||
          props.paused ||
          session.workspace ||
          generation !== interactionGeneration
        )
          return;
        interactionGeneration++;
        emit("anyInteract");
        emit("interact", id, type);
      },
      hint: (value) => (hint.value = value),
      notice: (text) => { if (currentContext()) notify(formatWorldText(text)); },
      speech: (bubble) => {
        if (!currentContext()) return;
        worldSpeech.value = bubble;
        const nextId = bubble?.id ?? null;
        if (nextId !== null && nextId !== lastSpeechId) {
          emit("anyInteract");
        }
        lastSpeechId = nextId;
      },
      labels: (items) => { if (currentContext()) worldLabels.value = items; },
      debugState: (snapshot) => {
        if (!currentContext()) return;
        setMapDebugTelemetry(
          canUseDevTools(session.user) && mapDebug.enabled ? snapshot : null,
        );
      },
      progress: (value, stage) => {
        reportLoadProgress(value, stage);
      },
      cameraReady: (view) => emit("ready", view),
      error: text => { if (currentContext()) notify(text); },
    },
    {
      building_access: session.world.building_access,
      chapterMap: session.world.chapter_map ?? null,
    },
    preferences.reducedMotion,
    stageContext.value,
    {
      appearance: session.world.appearance ?? session.world.market?.appearance ?? null,
      cottageDecor: session.world.cottage_decor ?? session.world.market?.cottage_decor ?? null,
    },
  );
  game.setPaused(props.paused);
  game.setAutoRun?.(preferences.autoRun);
  game.setVolume(preferences.musicVolume);
  game.mute(!session.audioEnabled);
  syncEnvironmentOverrides();
  syncDebugConfig();
  game.setWelcomeDrift?.(Boolean(props.welcomeDrift) && !preferences.reducedMotion);
});
watch(stageContext, stage => { if (currentContext()) game?.setStageContext(stage); }, { flush: "sync" });
watch(() => preferences.reducedMotion, value => game?.setReducedMotion?.(value));
watch(() => preferences.autoRun, value => game?.setAutoRun?.(value));
watch(
  [() => preferences.townTimeOverride, () => preferences.townWeatherOverride],
  () => syncEnvironmentOverrides(),
);
watch(
  [() => canUseDevTools(session.user), () => session.user?.id],
  ([allowed, userId], [, prevUserId]) => {
    if (!allowed || (prevUserId !== undefined && userId !== prevUserId)) {
      resetMapDebug();
    }
    syncDebugConfig();
  },
  { immediate: true, flush: "sync" },
);
watch(
  [
    () => mapDebug.enabled,
    () => mapDebug.colliders,
    () => mapDebug.routes,
    () => mapDebug.anchors,
  ],
  () => {
    if (!canUseDevTools(session.user)) resetMapDebug();
    syncDebugConfig();
  },
);
watch(
  () => session.audioEnabled,
  (v) => game?.mute(!v),
);
watch(() => preferences.musicVolume, volume => game?.setVolume(volume));
watch(() => session.world, (world, prev) => {
  if (!world || !currentContext()) return;
  if (toRaw(world) === toRaw(skipNextWorldSync)) {
    skipNextWorldSync = null;
    return;
  }
  skipNextWorldSync = null;
  const live = game?.getMapPosition?.() ?? prev?.player;
  const playerChanged = live && (live.map_key !== world.player.map_key || Math.round(live.tile_x) !== world.player.tile_x
    || Math.round(live.tile_y) !== world.player.tile_y || live.direction !== world.player.direction);
  const mapChanged =
    chapterMapSignature(world.chapter_map) !==
    chapterMapSignature(prev?.chapter_map);
  if (
    prev &&
    (playerChanged || world.player.map_key !== prev.player.map_key ||
      world.current_chapter_id !== prev.current_chapter_id ||
      mapChanged)
  ) {
    worldEpoch++;
    latestPendingPlayer = null;
    unconfirmedLatest = null;
    lastSaveError = "";
    lastConfirmedKey = JSON.stringify(normalizePlayer(world.player));
    lastConfirmedEpoch = worldEpoch;
    session.setMapPosition(world.player);
    if (game?.relocateWorld) {
      game.setStageContext(stageContext.value);
      const reloc = Promise.resolve(game.relocateWorld(world)).finally(() => {
        if (activeRelocation === reloc) activeRelocation = null;
      });
      activeRelocation = reloc;
      return;
    }
  }
  game?.setRuntime({
    building_access: world.building_access,
    chapterMap: world.chapter_map ?? null,
  });
  game?.setPlayer(world.player);
});
watch(
  () => session.world?.npcs,
  (v) => {
    if (v) game?.setNpcs(v);
  },
);
watch(
  () => props.paused,
  (v) => {
    if (v) {
      worldLabels.value = [];
      worldSpeech.value = null;
      lastSpeechId = null;
    }
    snapshotMapPosition();
    game?.setPaused(v);
  },
);
watch(
  [
    () => props.paused,
    () => session.workspace,
    () => session.classroomId,
    () => session.user?.id,
  ],
  () => {
    interactionGeneration++;
  },
  { flush: "sync" },
);
watch(
  () => session.world?.flags,
  (v) => {
    if (v) game?.setFlags(v);
  },
);
onBeforeUnmount(() => {
  if (locationTimer) clearTimeout(locationTimer);
  seenArrivals.clear();
  chapterTraveling.value = false;
  travelStatus.value = null;
  travelLabel.value = "";
  locationLabel.value = "";
  locationIcon.value = "";
  locationSubtitle.value = "";
  if (currentContext()) session.clearMapPosition();
  pointerMedia?.removeEventListener("change", updatePointer);
  window.removeEventListener("keydown", onDebugHotkey);
  worldLabels.value = [];
  worldSpeech.value = null;
  lastSpeechId = null;
  setMapDebugTelemetry(null);
  if (!canUseDevTools(session.user)) resetMapDebug();
  disposed = true;
  latestPendingPlayer = null;
  unconfirmedLatest = null;
  saveController.abort();
  game?.destroy();
  game = undefined;
});
watch(() => Boolean(props.welcomeDrift) && !preferences.reducedMotion, value => game?.setWelcomeDrift?.(value));
function guide(request: NavigationRequest) {
  if (!currentContext() || props.paused || session.resetBusy) return;
  const expectedEpoch = worldEpoch;
  const expectedMap = session.world?.player.map_key;
  const runGuide = () => {
    if (
      !currentContext() ||
      props.paused ||
      session.resetBusy ||
      worldEpoch !== expectedEpoch ||
      (expectedMap && session.world?.player.map_key !== expectedMap)
    ) {
      return;
    }
    root.value?.focus({ preventScroll: true });
    game?.guide(request);
  };
  if (activeRelocation) {
    void activeRelocation.then(runGuide);
    return;
  }
  runGuide();
}
defineExpose({ guide, travelChapter: (options: ChapterTravel) => game?.travelChapter(options), flushSaves });
</script>
