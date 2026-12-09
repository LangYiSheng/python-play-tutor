<template>
  <section
    class="map-workspace"
    :style="{ '--stage-fallback': stageFallbackHex }"
    :aria-label="workspaceAriaLabel"
  >
    <div v-if="isEmptyTeleport" class="map-empty-region">
      <GameIcon name="compass" />
      <p>当前班级暂无开放章节，请等待老师开放课程章节。</p>
    </div>

    <div v-else class="map-layout">
      <div class="map-main">
        <MapToolbar
          :view="view"
          :chapters="regionChapters"
          :current-chapter-id="currentChapterId"
          :selected-target="regionSelected"
          :in-market="inMarket"
          :market-unlocked="marketUnlocked"
          :is-viewing-market="isViewingMarket"
          :can-open-region="canOpenRegion"
          :town-breadcrumb-title="townBreadcrumbTitle"
          :is-preview="isPreviewMode"
          :is-outdoor="isOutdoor"
          :town-star-chip="townStarChip"
          :zoom-label="zoomLabel"
          :can-zoom-out="canZoomOut"
          :can-zoom-in="canZoomIn"
          :has-player="Boolean(playerPosition)"
          @open-region="openRegionView"
          @select-chapter="handleToolbarSelectChapter"
          @select-market="handleSelectMarket"
          @zoom="handleZoomStep"
          @fit-all="handleFitAll"
          @focus-here="handleFocusHere"
        />

        <div
          ref="stageEl"
          class="map-stage"
          :class="{ 'is-dragging': isDragging }"
          :aria-busy="loading"
          @pointerdown="onStagePointerDown"
          @pointermove="onStagePointerMove"
          @pointerup="onStagePointerUp"
          @pointercancel="onStagePointerCancel"
          @wheel.prevent="onStageWheel"
          @dblclick="onStageDblClick"
        >
          <canvas
            ref="canvasEl"
            class="map-canvas"
            :aria-label="view === 'region' ? '青松郡地区地图预览' : '地图预览'"
            role="img"
          />

          <div class="map-label-layer">
            <template v-if="view === 'region'">
              <template v-for="item in regionLabelItems" :key="item.key">
                <button
                  v-if="item.kind === 'market'"
                  type="button"
                  class="region-marker region-marker--market"
                  :class="{
                    'is-current': inMarket,
                    'is-selected': regionSelected?.kind === 'market',
                    'is-locked': !marketUnlocked,
                    'is-compact': item.compact,
                  }"
                  :style="{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }"
                  data-target="market"
                  title="松荫集 · 生活区"
                  aria-label="松荫集"
                  :aria-pressed="regionSelected?.kind === 'market'"
                  @click.stop="onRegionMarketClick"
                  @dblclick.stop="onRegionMarketDblClick"
                >
                  <span
                    class="rm-num rm-num--market"
                    :style="{ backgroundColor: item.badgeColor }"
                  >
                    集
                  </span>
                  <template v-if="!item.compact">
                    <span class="rm-name">松荫集</span>
                    <span v-if="inMarket" class="rm-here">你在这里</span>
                    <span v-else-if="!marketUnlocked" class="rm-status">
                      <GameIcon name="lock" />
                      <span>第 1 章通关后开放</span>
                    </span>
                    <span v-else class="rm-status rm-market-tag">生活区</span>
                  </template>
                </button>

                <button
                  v-else
                  type="button"
                  class="region-marker"
                  :class="{
                    'is-current': !inMarket && item.chapter.id === currentChapterId,
                    'is-selected':
                      regionSelected?.kind === 'chapter' && regionSelected.id === item.chapter.id,
                    'is-locked': !item.chapter.unlocked,
                    'is-compact': item.compact,
                  }"
                  :style="{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }"
                  :data-chapter-id="item.chapter.id"
                  :title="`第 ${item.chapter.order} 章 · ${item.chapter.title}`"
                  :aria-label="`第 ${item.chapter.order} 章 ${item.chapter.title}`"
                  :aria-pressed="
                    regionSelected?.kind === 'chapter' && regionSelected.id === item.chapter.id
                  "
                  @click.stop="onRegionMarkerClick(item.chapter)"
                  @dblclick.stop="onRegionMarkerDblClick(item.chapter)"
                >
                  <span
                    class="rm-num"
                    :style="{ backgroundColor: item.badgeColor }"
                  >
                    {{ item.chapter.order }}
                  </span>
                  <template v-if="!item.compact">
                    <span class="rm-name">{{ item.chapter.shortTitle }}</span>
                    <span v-if="!inMarket && item.chapter.id === currentChapterId" class="rm-here">
                      当前所在
                    </span>
                    <span v-if="!item.chapter.unlocked" class="rm-status">
                      <GameIcon name="lock" />
                    </span>
                    <span v-else-if="item.chapter.pendingRetry" class="rm-retry">待补答</span>
                    <span v-else-if="item.chapter.completed" class="rm-status">
                      <GameIcon name="check" />
                    </span>
                    <span
                      v-else-if="item.chapter.stars && item.chapter.stars.threshold > 0"
                      class="rm-status"
                    >
                      {{ item.chapter.stars.earned }}/{{ item.chapter.stars.threshold }}★
                    </span>
                  </template>
                </button>
              </template>
            </template>

            <template v-else>
              <template v-for="item in townLabelItems" :key="item.place.key">
                <div
                  v-if="item.place.kind === 'gate'"
                  class="town-marker-t2"
                  :class="{
                    'is-locked': item.place.gateState?.mode === 'locked',
                    'is-selected': selectedPlaceKey === item.place.key,
                  }"
                  :style="{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }"
                  :data-target="item.place.id"
                  :data-exit-state="
                    item.place.id === 'chapter_exit'
                      ? item.place.gateState?.mode === 'open'
                        ? 'unlocked'
                        : 'locked'
                      : undefined
                  "
                >
                  <button
                    type="button"
                    class="t2-main-btn"
                    :aria-label="`地图标记：${item.place.label}`"
                    :aria-pressed="selectedPlaceKey === item.place.key"
                    @click.stop="selectTownPlace(item.place.key, false)"
                  >
                    <GameIcon :name="item.place.icon" />
                    <span>{{ item.place.label }}</span>
                  </button>
                  <button
                    v-if="
                      item.place.gateState?.mode === 'open' &&
                      item.place.gateState.neighbor &&
                      item.place.gateKind
                    "
                    type="button"
                    class="t2-quick-btn"
                    :title="`预览第 ${item.place.gateState.neighbor.order} 章小镇`"
                    :aria-label="`预览第 ${item.place.gateState.neighbor.order} 章小镇`"
                    @click.stop="
                      previewNeighborChapter(
                        item.place.gateState.neighbor.id,
                        item.place.gateKind,
                      )
                    "
                  >
                    <GameIcon name="chevron" />
                  </button>
                </div>

                <button
                  v-else-if="item.place.kind === 'person'"
                  type="button"
                  class="town-marker-npc"
                  :class="{ 'is-selected': selectedPlaceKey === item.place.key }"
                  :style="{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }"
                  :data-target="item.place.id"
                  :aria-label="`地图标记：${item.place.label}`"
                  :aria-pressed="selectedPlaceKey === item.place.key"
                  @click.stop="selectTownPlace(item.place.key, false)"
                >
                  <GameIcon name="people" />
                  <span>{{ item.place.label }}</span>
                </button>

                <button
                  v-else
                  type="button"
                  class="town-marker-t1"
                  :class="{
                    'is-shrine': item.place.kind === 'shrine',
                    'is-landmark': item.place.kind === 'landmark',
                    'is-main': Boolean(item.place.isMainQuest),
                    'is-selected': selectedPlaceKey === item.place.key,
                    'is-icon-only': item.compact,
                  }"
                  :style="{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }"
                  :data-target="item.place.id"
                  :title="`${item.place.label} · ${item.place.subtitle}`"
                  :aria-label="`地图标记：${item.place.label}`"
                  :aria-pressed="selectedPlaceKey === item.place.key"
                  @click.stop="selectTownPlace(item.place.key, false)"
                >
                  <span v-if="item.place.isMainQuest && !item.compact" class="t1-main-ribbon">
                    主线
                  </span>
                  <span
                    class="t1-icon-box"
                    :style="iconBoxStyle(item.place)"
                  >
                    <GameIcon :name="item.place.icon" />
                    <span
                      v-if="item.place.status === 'retry'"
                      class="t1-amber-dot"
                      :class="{ 'is-dim': !reducedMotion && animHalfSec === 1 }"
                    />
                  </span>
                  <template v-if="!item.compact">
                    <span class="t1-text">
                      <span class="t1-name">{{ item.place.label }}</span>
                      <span v-if="showVenueSubtitle && item.place.shortSub" class="t1-sub">
                        {{ item.place.shortSub }}
                      </span>
                    </span>
                    <span v-if="item.place.badgeText || item.place.badgeIcon" class="t1-badge">
                      <span v-if="item.place.badgeText">{{ item.place.badgeText }}</span>
                      <GameIcon v-if="item.place.badgeIcon" :name="item.place.badgeIcon" />
                    </span>
                  </template>
                </button>
              </template>
            </template>
          </div>

          <div
            v-if="view === 'town' && playerMarker"
            class="map-player"
            :class="{
              'label-left': playerMarker.labelLeft,
              'label-below': playerMarker.labelBelow,
            }"
            :style="{ left: `${playerMarker.x}px`, top: `${playerMarker.y}px` }"
            role="img"
            aria-label="玩家当前位置"
          >
            <span class="map-player-dot" aria-hidden="true" /><span
              class="map-player-label"
              aria-hidden="true"
              >你在这里</span
            >
          </div>

          <div v-if="loading && view === 'town'" class="map-load-overlay">
            <div class="map-load-message" role="status">
              <p>正在展开地图…</p>
            </div>
          </div>

          <div v-if="loadError && view === 'town'" class="map-load-overlay">
            <div class="map-load-message" role="alert">
              <h4>地图暂时无法展开</h4>
              <p>{{ loadError }}</p>
              <button type="button" class="town-secondary" @click="retryLoadTown">
                重新加载地图
              </button>
            </div>
          </div>
        </div>
      </div>

      <RegionSidebar
        v-if="view === 'region'"
        :chapters="regionChapters"
        :current-chapter-id="currentChapterId"
        :selected-target="regionSelected"
        :market-unlocked="marketUnlocked"
        :in-market="inMarket"
        :market-busy="marketBusy"
        :market-locked-reason="marketLockedReason"
        :return-chapter-label="returnChapterLabel"
        @select-chapter="handleSidebarSelectChapter"
        @select-market="handleSelectMarket"
        @teleport="handleTeleportChapter"
        @view-town="openTownForChapter"
        @view-market="openMarketPreview"
        @enter-market="handleEnterMarket"
        @leave-market="handleLeaveMarket"
      />

      <TownSidebar
        v-else
        :places="townPlaces"
        :filter="filter"
        :selected-key="selectedPlaceKey"
        :main-goal="mainGoal"
        :is-outdoor="isOutdoor"
        :other-chapter="otherChapter || (inMarket && !isViewingMarket)"
        :viewing-chapter-id="viewingChapterId"
        :viewing-chapter-unlocked="viewingChapterUnlocked"
        :viewing-chapter-lock-reason="viewingChapterLockReason"
        :can-open-region="canOpenRegion"
        :loading="loading"
        :is-market-view="isViewingMarket"
        :in-market="inMarket"
        :market-unlocked="marketUnlocked"
        :market-busy="marketBusy"
        :return-chapter-label="returnChapterLabel"
        @update:filter="filter = $event"
        @select-place="selectTownPlace($event, true)"
        @locate-place="locateTownPlace($event)"
        @go-place="handleGoPlace"
        @open-region="openRegionView"
        @preview-neighbor="previewNeighborChapter"
        @teleport-viewing="handleTeleportChapter"
        @enter-market="handleEnterMarket"
        @enter-market-and-go="handleEnterMarketAndGo"
        @leave-market="handleLeaveMarket"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import {
  decodeBlockedBitset,
  type ChapterCompiledMap,
} from "../../../../shared/world/chapterMap";
import GameIcon from "../../shared/GameIcon.vue";
import { useSession } from "../../shared/session";
import {
  getWorldMap,
  stageContextFor,
  worldConfig,
} from "../../game/config/worldConfig";
import { useMarketTravel } from "../market/useMarketTravel";
import type { MapFilterKind } from "../mapTargets";
import MapToolbar from "./MapToolbar.vue";
import RegionSidebar from "./RegionSidebar.vue";
import TownSidebar from "./TownSidebar.vue";
import {
  bakeFarFieldF,
  bakeNearApronN,
  buildGateConfigs,
  computeApronPadding,
  ensureAerialMip,
} from "./apronBaker";
import {
  buildRegionChapters,
  buildTownPlaceItems,
  resolveTownGatePoints,
  resolveTownGateStates,
  resolveTownMainGoal,
} from "./chapterState";
import { sampleIndoorFallbackHex, sampleTownEdges } from "./edgeSampler";
import { placeLabelsGreedy, type LabelPlacementInput, type LabelRect } from "./labelLayout";
import {
  REGION_TILE,
  buildRouteGeometry,
  clampRegionCamera,
  computeBakingBox,
  getAllowedRegionStops,
  pickRegionDefaultStop,
  solveRegionLayout,
} from "./layoutSolver";
import {
  BAYER4,
  INDOOR_FALLBACK_HEX,
  REGION_FALLBACK_HEX,
  TOWN_THEME_PALETTES,
  hashStr,
} from "./palette";
import { bakeRegionStatusLayer, renderRegionOverlays } from "./regionBaker";
import {
  classifyTerrainGrid,
  createRegionFeatures,
  rasterizeTerrainToBuf,
  updateWaterFrameB,
  type RegionFeatures,
  type TerrainFieldResult,
} from "./terrainField";
import {
  cancelPendingTownLoad,
  getCachedTownEntry,
  isOutdoorMapKey,
  isTownLoadCurrent,
  loadTownPreviewEntry,
  syncMapCacheOwner,
} from "./townCache";
import {
  buildWalkGridFromEntry,
  clampTownCamera,
  findTownPreviewPath,
  getAllowedTownStops,
  pickDefaultIndoorCssPerTile,
  renderTownOverlays,
  sampleRouteDots,
} from "./townCamera";
import type {
  GateKind,
  MapEntryMode,
  MapTarget,
  MapViewKind,
  RegionCameraState,
  RegionChapterItem,
  RegionLayout,
  RegionRoute,
  RegionThemeId,
  RouteDotPhases,
  SubviewBackAction,
  TileBox,
  TownCacheEntry,
  TownCameraState,
  TownPlaceItem,
} from "./types";
import "./mapWorkspace.css";

interface RegionBakeState {
  worldKey: string;
  layout: RegionLayout;
  route: RegionRoute;
  features: RegionFeatures;
  B: TileBox;
  field: TerrainFieldResult;
  bufA: Uint32Array | null;
  bufB: Uint32Array | null;
  waterIndices: Int32Array | null;
  terrainCanvasA: HTMLCanvasElement | null;
  terrainCanvasB: HTMLCanvasElement | null;
  frameBReady: boolean;
  statusSig: string;
  statusBuf: Uint32Array | null;
  statusCanvas: HTMLCanvasElement | null;
}

function coversBox(outer: TileBox, inner: TileBox): boolean {
  return (
    outer.x0 <= inner.x0 &&
    outer.x1 >= inner.x1 &&
    outer.y0 <= inner.y0 &&
    outer.y1 >= inner.y1
  );
}

function unionBox(a: TileBox, b: TileBox): TileBox {
  const x0 = Math.min(a.x0, b.x0);
  const x1 = Math.max(a.x1, b.x1);
  const y0 = Math.min(a.y0, b.y0);
  const y1 = Math.max(a.y1, b.y1);
  return {
    x0,
    x1,
    y0,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
  };
}

let moduleRegionBake: RegionBakeState | null = null;

function disposeRegionBake(bake: RegionBakeState | null) {
  if (!bake) return;
  for (const c of [bake.terrainCanvasA, bake.terrainCanvasB, bake.statusCanvas]) {
    if (c) {
      c.width = 0;
      c.height = 0;
    }
  }
  bake.terrainCanvasA = null;
  bake.terrainCanvasB = null;
  bake.statusCanvas = null;
  bake.bufA = null;
  bake.bufB = null;
  bake.statusBuf = null;
  bake.waterIndices = null;
}

const props = defineProps<{
  entryMode: MapEntryMode;
}>();

const emit = defineEmits<{
  "subview-back": [action: SubviewBackAction | null];
}>();

const session = useSession();
const {
  busy: marketBusy,
  inMarket,
  marketUnlocked,
  marketLockedReason,
  returnChapterLabel,
  enterMarket,
  leaveMarket,
} = useMarketTravel();

// Keep cache isolated per user & classroom
const cacheOwner = computed(() => `${session.user?.id ?? "anon"}:${session.classroomId ?? "none"}`);
watch(
  cacheOwner,
  (ownerKey) => {
    if (syncMapCacheOwner(ownerKey)) {
      disposeRegionBake(moduleRegionBake);
      moduleRegionBake = null;
    }
  },
  { immediate: true },
);

const regionChapters = computed<RegionChapterItem[]>(() =>
  buildRegionChapters({
    orderedChapters: session.orderedChapters,
    taskChapters: session.taskChapters,
    world: session.world,
    isChapterUnlocked: (id) => session.isChapterUnlocked(id),
    chapterLockReason: (id) => session.chapterLockReason(id),
  }),
);

const currentChapterId = computed<number | null>(() => session.currentChapterId ?? null);
const currentOrder = computed<number>(
  () => regionChapters.value.find((ch) => ch.id === currentChapterId.value)?.order ?? 0,
);
const canOpenRegion = computed(() => regionChapters.value.length > 0);
const isEmptyTeleport = computed(
  () => props.entryMode === "teleport" && regionChapters.value.length === 0,
);
const workspaceAriaLabel = computed(() =>
  props.entryMode === "teleport" ? "开放章节" : "小镇地图",
);

function makeInitialTarget(): MapTarget | null {
  if (inMarket.value) return { kind: "market" };
  const cid = session.currentChapterId ?? regionChapters.value[0]?.id ?? null;
  return cid != null ? { kind: "chapter", id: cid } : null;
}

const view = ref<MapViewKind>(props.entryMode === "teleport" ? "region" : "town");
const viewingTarget = ref<MapTarget | null>(makeInitialTarget());
const regionSelected = ref<MapTarget | null>(makeInitialTarget());
const previewMarketHubOnly = ref(false);
const filter = ref<MapFilterKind>("all");
const selectedPlaceKey = ref("");
const loading = ref(false);
const loadError = ref("");

const stageEl = ref<HTMLElement>();
const canvasEl = ref<HTMLCanvasElement>();

const DEFAULT_STAGE_W = 960;
const DEFAULT_STAGE_H = 600;
const stageWidth = ref(DEFAULT_STAGE_W);
const stageHeight = ref(DEFAULT_STAGE_H);
const dprState = ref(
  typeof window !== "undefined" && window.devicePixelRatio >= 1.5 ? 2 : 1,
);

const regionCam = ref<RegionCameraState>({ cx: 0, cy: 0, s: 4 });
const townCam = ref<TownCameraState>({ cx: 28, cy: 22, cssPerTile: 16 });
const camRevision = ref(0);
const bakeRevision = ref(0);

const loadedEntry = shallowRef<TownCacheEntry | null>(null);
const routeDots = shallowRef<RouteDotPhases | null>(null);

const animHalfSec = ref(0);
const animQuarterSec = ref(0);
const reducedMotion = ref(false);
const isDragging = ref(false);

const isViewingMarket = computed(() => viewingTarget.value?.kind === "market");
const viewingChapterId = computed<number | null>(() =>
  viewingTarget.value?.kind === "chapter" ? viewingTarget.value.id : null,
);

const otherChapter = computed(
  () =>
    !isViewingMarket.value &&
    viewingChapterId.value != null &&
    (inMarket.value ||
      (session.currentChapterId != null &&
        viewingChapterId.value !== session.currentChapterId)),
);

const isPreviewMode = computed(() => {
  if (isViewingMarket.value) {
    return (
      !inMarket.value ||
      (previewMarketHubOnly.value && session.world?.player.map_key !== "market_hub")
    );
  }
  return inMarket.value || otherChapter.value;
});

const viewingChapter = computed(
  () => regionChapters.value.find((ch) => ch.id === viewingChapterId.value) ?? null,
);
const viewingTaskChapter = computed(() =>
  session.taskChapters.find((ch) => ch.id === viewingChapterId.value),
);
const viewingChapterUnlocked = computed(() =>
  isViewingMarket.value
    ? marketUnlocked.value
    : viewingChapterId.value == null || session.isChapterUnlocked(viewingChapterId.value),
);
const viewingChapterLockReason = computed(() =>
  isViewingMarket.value
    ? marketLockedReason.value
    : session.chapterLockReason(viewingChapterId.value),
);

const previewMap = computed(() => {
  if (isViewingMarket.value) {
    if (inMarket.value && !previewMarketHubOnly.value) {
      return session.world?.player.map_key ?? "market_hub";
    }
    return "market_hub";
  }
  return inMarket.value || otherChapter.value
    ? "town_hub"
    : (session.world?.player.map_key ?? worldConfig.default_spawn.map_key);
});
const isOutdoor = computed(() => isOutdoorMapKey(previewMap.value));

const previewProceduralSpec = computed(() => {
  if (previewMap.value !== "town_hub") return null;
  if (!otherChapter.value && !inMarket.value) {
    const cm = session.world?.chapter_map;
    if (cm?.map_mode === "procedural" && cm.map_config) {
      return {
        chapterId: cm.chapter_id,
        mapRevision: cm.map_revision,
        orderIndex: viewingChapter.value?.order ?? 2,
        chapterTitle: viewingChapter.value?.title ?? "",
        config: cm.map_config,
        serverCompiled: cm.map_compiled ?? null,
      };
    }
    return null;
  }
  const ch = viewingChapter.value;
  if (ch?.mapMode === "procedural" && ch.mapConfig) {
    return {
      chapterId: ch.id,
      mapRevision: ch.mapRevision,
      orderIndex: ch.order,
      chapterTitle: ch.title,
      config: ch.mapConfig,
      serverCompiled: null,
    };
  }
  return null;
});

const viewingTheme = computed<RegionThemeId>(() => {
  if (isViewingMarket.value) return "fixed_hub";
  if (previewProceduralSpec.value) return previewProceduralSpec.value.config.theme;
  if (viewingChapter.value) return viewingChapter.value.theme;
  return "fixed_hub";
});

const townCacheKey = computed(() => {
  if (previewMap.value === "market_hub") return "fixed:market_hub";
  if (!isOutdoorMapKey(previewMap.value)) return `indoor:${previewMap.value}`;
  const spec = previewProceduralSpec.value;
  if (spec) {
    return `proc:${spec.chapterId ?? "none"}:${spec.mapRevision}:${spec.config.theme}:${spec.config.scale_mode}:${spec.config.seed}`;
  }
  return "fixed:town_hub";
});

const activeEntry = computed<TownCacheEntry | null>(() =>
  loadedEntry.value && loadedEntry.value.key === townCacheKey.value ? loadedEntry.value : null,
);

const effectiveCompiledMap = computed<ChapterCompiledMap | null>(() =>
  previewProceduralSpec.value
    ? (previewProceduralSpec.value.serverCompiled ?? activeEntry.value?.compiled ?? null)
    : null,
);

const previewStage = computed(() =>
  stageContextFor(
    viewingChapterId.value,
    session.orderedChapters,
    viewingTaskChapter.value,
    effectiveCompiledMap.value,
    session.demoPass,
  ),
);

const currentWorldMap = computed(() =>
  getWorldMap(previewMap.value, {
    building_access: session.world?.building_access,
    stageContext: previewStage.value,
    compiledMap: effectiveCompiledMap.value,
  }),
);

const townBounds = computed(() => {
  if (activeEntry.value) {
    return { width: activeEntry.value.W, height: activeEntry.value.H };
  }
  return { width: currentWorldMap.value.width, height: currentWorldMap.value.height };
});

const gateStates = computed(() =>
  resolveTownGateStates({
    viewingChapterId: viewingChapterId.value,
    currentOrder: currentOrder.value,
    regionChapters: regionChapters.value,
    stageContext: previewStage.value,
  }),
);

const mainGoal = computed(() =>
  isOutdoor.value && !isViewingMarket.value && viewingChapterUnlocked.value
    ? resolveTownMainGoal(viewingTaskChapter.value, session.world, session.trackedQuest)
    : null,
);

const proceduralPending = computed(() =>
  Boolean(previewProceduralSpec.value && !effectiveCompiledMap.value),
);

const townPlaces = computed<TownPlaceItem[]>(() =>
  proceduralPending.value
    ? []
    : buildTownPlaceItems({
        mapKey: previewMap.value,
        world: session.world,
        stageContext: previewStage.value,
        compiled: effectiveCompiledMap.value,
        taskChapter: viewingTaskChapter.value,
        chapterUnlocked: viewingChapterUnlocked.value,
        chapterLockReason: viewingChapterLockReason.value,
        otherChapter: otherChapter.value,
        mainGoal: mainGoal.value,
        gateStates: gateStates.value,
      }),
);

const visibleTownPlaces = computed(() =>
  townPlaces.value.filter((place) => {
    if (filter.value === "all") return true;
    if (filter.value === "people") return place.kind === "person";
    return place.kind !== "person";
  }),
);

const selectedTownPlace = computed(
  () => visibleTownPlaces.value.find((p) => p.key === selectedPlaceKey.value) ?? null,
);

const playerPosition = computed(() => {
  if (isViewingMarket.value) {
    return inMarket.value && session.mapPosition?.map_key === previewMap.value
      ? session.mapPosition
      : null;
  }
  return !inMarket.value && !otherChapter.value && session.mapPosition?.map_key === previewMap.value
    ? session.mapPosition
    : null;
});

// Requirement #3: ZERO procedural theme names in any UI copy
const townBreadcrumbTitle = computed(() => {
  if (isViewingMarket.value) {
    return isOutdoor.value ? "松荫集" : `松荫集 · ${currentWorldMap.value.label}`;
  }
  const ch = viewingChapter.value;
  if (!isOutdoor.value) {
    const indoorLabel = currentWorldMap.value.label;
    return ch ? `第 ${ch.order} 章 · ${indoorLabel}` : indoorLabel;
  }
  return ch ? `第 ${ch.order} 章 · ${ch.title}` : "青松小镇";
});

const townStarChip = computed(() => {
  if (isViewingMarket.value) return "";
  const s = viewingChapter.value?.stars;
  if (!s) return "";
  if (s.threshold > 0) return `${s.earned}/${s.threshold} ★`;
  if (s.totalMax > 0) return `${s.earned}/${s.totalMax} ★`;
  return "";
});

const stageFallbackHex = computed(() => {
  void bakeRevision.value;
  if (view.value === "region") return REGION_FALLBACK_HEX;
  if (!isOutdoor.value) {
    return activeEntry.value?.indoorFallbackHex ?? INDOOR_FALLBACK_HEX;
  }
  if (activeEntry.value?.edgeSample?.fallbackGrassHex) {
    return activeEntry.value.edgeSample.fallbackGrassHex;
  }
  const palette = TOWN_THEME_PALETTES[viewingTheme.value] ?? TOWN_THEME_PALETTES.spring_academy;
  return palette.grassHex[1];
});

const showVenueSubtitle = computed(() => townCam.value.cssPerTile >= 24);

// Subview-back coordination with OverlayHost Escape priority
function returnToInitialView() {
  if (props.entryMode === "teleport") {
    openRegionView();
  } else {
    previewMarketHubOnly.value = false;
    viewingTarget.value = makeInitialTarget();
    selectedPlaceKey.value = "";
    filter.value = "all";
    if (view.value !== "town") {
      startTransitionSnapshot();
      view.value = "town";
    }
  }
}

watch(
  () => [props.entryMode, view.value, isPreviewMode.value] as const,
  ([mode, currentView, isPreview]) => {
    if (mode === "teleport") {
      emit(
        "subview-back",
        currentView === "town" ? { label: "青松郡", back: returnToInitialView } : null,
      );
    } else {
      emit(
        "subview-back",
        currentView === "region" || isPreview
          ? { label: "当前地图", back: returnToInitialView }
          : null,
      );
    }
  },
  { immediate: true },
);

// Region layout & baking
const regionSeedStr = computed(() => `qingsong-${session.classroomId ?? "default"}`);
let regionUserZoomed = false;
let regionUserPanned = false;

function ensureRegionBake(): RegionBakeState | null {
  if (!regionChapters.value.length) return null;
  const w = Math.max(240, stageWidth.value);
  const h = Math.max(200, stageHeight.value);
  const dpr = dprState.value;
  const qW = Math.ceil(w / 120) * 120;
  const qH = Math.ceil(h / 120) * 120;
  const chTerrainSig = regionChapters.value
    .map((c) => `${c.id}:${c.order}:${c.theme}:${c.unlocked ? 1 : 0}`)
    .join("|");
  const worldKey = `${regionSeedStr.value}|${chTerrainSig}`;

  const sameWorld = Boolean(moduleRegionBake && moduleRegionBake.worldKey === worldKey);
  const layout = sameWorld
    ? moduleRegionBake!.layout
    : solveRegionLayout(regionChapters.value, w, h, dpr, regionSeedStr.value);
  const route = sameWorld ? moduleRegionBake!.route : buildRouteGeometry(layout);
  const features = sameWorld
    ? moduleRegionBake!.features
    : createRegionFeatures(layout, route, regionChapters.value);
  const reqB = computeBakingBox(layout.RWithMarket, Math.round(qW * dpr), Math.round(qH * dpr), dpr);
  const needsRebake = !sameWorld || !coversBox(moduleRegionBake!.B, reqB);
  const defaultS = pickRegionDefaultStop(layout.RWithMarket, w, h, dpr);
  const allowedStops = getAllowedRegionStops(defaultS, dpr);

  if (needsRebake) {
    const B = sameWorld ? unionBox(moduleRegionBake!.B, reqB) : reqB;
    disposeRegionBake(moduleRegionBake);
    const field = classifyTerrainGrid(B, layout.RWithMarket, {
      mode: "region",
      seedHash: layout.seedHash,
      rotDeg: features.rotDeg,
      features,
      themeBias: null,
    });

    let terrainCanvasA: HTMLCanvasElement | null = null;
    let terrainCanvasB: HTMLCanvasElement | null = null;
    let statusCanvas: HTMLCanvasElement | null = null;
    let bufA: Uint32Array | null = null;
    let bufB: Uint32Array | null = null;
    let statusBuf: Uint32Array | null = null;
    let waterIndices: Int32Array | null = null;

    if (typeof document !== "undefined") {
      const pw = field.Bw * REGION_TILE;
      const ph = field.Bh * REGION_TILE;
      const cA = document.createElement("canvas");
      cA.width = pw;
      cA.height = ph;
      const ctxA = cA.getContext("2d");
      if (ctxA && typeof ctxA.createImageData === "function") {
        const imgA = ctxA.createImageData(pw, ph);
        bufA = new Uint32Array(imgA.data.buffer);
        waterIndices = rasterizeTerrainToBuf(field, bufA, 0, { d1: 6, d2: 11, baseTier: 0 });
        ctxA.putImageData(imgA, 0, 0);
        terrainCanvasA = cA;

        const cB = document.createElement("canvas");
        cB.width = pw;
        cB.height = ph;
        terrainCanvasB = cB;

        const cS = document.createElement("canvas");
        cS.width = pw;
        cS.height = ph;
        statusCanvas = cS;
      }
    }

    moduleRegionBake = {
      worldKey,
      layout,
      route,
      features,
      B,
      field,
      bufA,
      bufB,
      waterIndices,
      terrainCanvasA,
      terrainCanvasB,
      frameBReady: false,
      statusSig: "",
      statusBuf,
      statusCanvas,
    };

    if (!sameWorld) {
      regionUserZoomed = false;
      regionUserPanned = false;
      regionCam.value = {
        cx: layout.nodeCentroid.x * REGION_TILE,
        cy: layout.nodeCentroid.y * REGION_TILE,
        s: defaultS,
      };
    }

    scheduleRegionFrameB(moduleRegionBake);
  }

  if ((!regionUserZoomed || !allowedStops.includes(regionCam.value.s)) && regionCam.value.s !== defaultS) {
    regionCam.value.s = defaultS;
  }
  if (!regionUserPanned) {
    const targetCx = layout.nodeCentroid.x * REGION_TILE;
    const targetCy = layout.nodeCentroid.y * REGION_TILE;
    if (regionCam.value.cx !== targetCx) regionCam.value.cx = targetCx;
    if (regionCam.value.cy !== targetCy) regionCam.value.cy = targetCy;
  }

  const bake = moduleRegionBake!;
  const statusSig = `${currentChapterId.value ?? "none"}:${currentOrder.value}:${marketUnlocked.value ? 1 : 0}:${inMarket.value ? 1 : 0}:${regionChapters.value
    .map((c) => `${c.id}:${c.unlocked ? 1 : 0}:${c.completed ? 1 : 0}:${c.pendingRetry ? 1 : 0}`)
    .join(",")}`;
  if (bake.statusSig !== statusSig && bake.statusCanvas) {
    const ctxS = bake.statusCanvas.getContext("2d");
    if (ctxS && typeof ctxS.createImageData === "function") {
      const imgS = ctxS.createImageData(bake.statusCanvas.width, bake.statusCanvas.height);
      const sBuf = new Uint32Array(imgS.data.buffer);
      bakeRegionStatusLayer(
        bake.field,
        bake.layout,
        bake.route,
        regionChapters.value,
        {
          currentChapterId: currentChapterId.value,
          currentOrder: currentOrder.value,
          marketUnlocked: marketUnlocked.value,
          inMarket: inMarket.value,
        },
        sBuf,
      );
      ctxS.putImageData(imgS, 0, 0);
      bake.statusBuf = sBuf;
    }
    bake.statusSig = statusSig;
  }

  return bake;
}

const currentRegionBake = computed(() => {
  void bakeRevision.value;
  if (view.value !== "region") return null;
  return ensureRegionBake();
});

const regionDefaultS = computed(() => {
  const bake = currentRegionBake.value;
  if (!bake) return dprState.value >= 1.5 ? 6 : 4;
  return pickRegionDefaultStop(
    bake.layout.RWithMarket,
    stageWidth.value,
    stageHeight.value,
    dprState.value,
  );
});

const regionAllowedStops = computed(() =>
  getAllowedRegionStops(regionDefaultS.value, dprState.value),
);

const townAllowedStops = computed(() =>
  getAllowedTownStops(
    townBounds.value.width,
    townBounds.value.height,
    stageWidth.value,
    stageHeight.value,
    dprState.value,
    isOutdoor.value,
  ),
);

const canZoomOut = computed(() => {
  if (view.value === "region") {
    const stops = regionAllowedStops.value;
    return regionCam.value.s > (stops[0] ?? 2);
  }
  const stops = townAllowedStops.value;
  return townCam.value.cssPerTile > (stops[0] ?? 8);
});

const canZoomIn = computed(() => {
  if (view.value === "region") {
    const stops = regionAllowedStops.value;
    return regionCam.value.s < (stops[stops.length - 1] ?? 8);
  }
  const stops = townAllowedStops.value;
  return townCam.value.cssPerTile < (stops[stops.length - 1] ?? 48);
});

const zoomLabel = computed(() => {
  if (view.value === "region") {
    const css = regionCam.value.s / dprState.value;
    return Number.isInteger(css) ? `${css}x` : `${css.toFixed(1)}x`;
  }
  const scale = townCam.value.cssPerTile / 16;
  return scale < 1 ? `${scale.toFixed(1)}x` : Number.isInteger(scale) ? `${scale}x` : `${scale.toFixed(1)}x`;
});

type RegionLabelRenderItem =
  | {
      kind: "chapter";
      key: string;
      chapter: RegionChapterItem;
      x: number;
      y: number;
      compact: boolean;
      badgeColor: string;
    }
  | {
      kind: "market";
      key: "market";
      x: number;
      y: number;
      compact: boolean;
      badgeColor: string;
    };

// Compute region DOM marker placements (chapters + detached market island participate together in greedy avoidance)
const regionLabelItems = computed<RegionLabelRenderItem[]>(() => {
  void camRevision.value;
  const bake = currentRegionBake.value;
  if (!bake || view.value !== "region") return [];
  const dpr = dprState.value;
  const devW = Math.round(stageWidth.value * dpr);
  const devH = Math.round(stageHeight.value * dpr);
  const camCopy: RegionCameraState = { ...regionCam.value };
  const tf = clampRegionCamera(camCopy, bake.layout.RWithMarket, bake.B, devW, devH);
  const s = camCopy.s;
  const gap = Math.round((10 * s) / dpr) + 4;
  const inputs: LabelPlacementInput[] = [];
  const byId = new Map<string, RegionChapterItem>();

  for (let i = 0; i < bake.layout.nodes.length; i++) {
    const nd = bake.layout.nodes[i]!;
    const ch = regionChapters.value[i];
    if (!ch) continue;
    const ax = (tf.ox + ((nd.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
    const ay = (tf.oy + ((nd.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
    if (ax < -48 || ax > stageWidth.value + 48 || ay < -48 || ay > stageHeight.value + 48) {
      continue;
    }
    const isCurrent = !inMarket.value && ch.id === currentChapterId.value;
    const isSelected = regionSelected.value?.kind === "chapter" && regionSelected.value.id === ch.id;
    const nameChars = Math.min(7, ch.shortTitle.length);
    const extraW =
      (isCurrent ? 52 : 0) +
      (!ch.unlocked ? 20 : ch.pendingRetry ? 44 : ch.completed ? 20 : ch.stars?.threshold ? 40 : 0);
    const fullW = Math.round(34 + nameChars * 13 + extraW);
    const id = `ch:${ch.id}`;
    byId.set(id, ch);
    inputs.push({
      id,
      ax,
      ay,
      w: fullW,
      h: 26,
      compactW: 26,
      compactH: 26,
      prio: isCurrent ? 300 : isSelected ? 260 : ch.pendingRetry ? 220 : ch.unlocked ? 180 : 120,
      prefOrder: ["down", "up", "right", "left"],
      gap,
      canHide: false,
    });
  }

  if (bake.layout.marketNode) {
    const mn = bake.layout.marketNode;
    const ax = (tf.ox + ((mn.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
    const ay = (tf.oy + ((mn.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
    if (ax >= -48 && ax <= stageWidth.value + 48 && ay >= -48 && ay <= stageHeight.value + 48) {
      const isSelected = regionSelected.value?.kind === "market";
      const statusW = inMarket.value ? 52 : !marketUnlocked.value ? 104 : 40;
      const fullW = Math.round(34 + 3 * 13 + statusW);
      inputs.push({
        id: "market",
        ax,
        ay,
        w: fullW,
        h: 26,
        compactW: 26,
        compactH: 26,
        prio: inMarket.value ? 300 : isSelected ? 260 : marketUnlocked.value ? 195 : 135,
        prefOrder: ["down", "up", "right", "left"],
        gap: gap + 1,
        canHide: false,
      });
    }
  }

  const { placements } = placeLabelsGreedy(inputs, stageWidth.value, stageHeight.value);
  const out: RegionLabelRenderItem[] = [];

  for (const inp of inputs) {
    const pl = placements.get(inp.id);
    if (!pl || !pl.visible) continue;
    if (inp.id === "market") {
      out.push({
        kind: "market",
        key: "market",
        x: pl.x,
        y: pl.y,
        compact: pl.compact,
        badgeColor: marketUnlocked.value ? "#c98a3a" : "#9e907b",
      });
      continue;
    }
    const ch = byId.get(inp.id);
    if (!ch) continue;
    const badgeColor = ch.unlocked
      ? (TOWN_THEME_PALETTES[ch.theme] ?? TOWN_THEME_PALETTES.spring_academy).badgeColor
      : "#9e907b";
    out.push({
      kind: "chapter",
      key: `ch:${ch.id}`,
      chapter: ch,
      x: pl.x,
      y: pl.y,
      compact: pl.compact,
      badgeColor,
    });
  }
  return out;
});

// Compute town camera transform & warm-gold player marker (Requirement #1: NO blue ring / avatar)
const townTransform = computed(() => {
  void camRevision.value;
  void bakeRevision.value;
  const camCopy: TownCameraState = { ...townCam.value };
  return clampTownCamera(
    camCopy,
    townBounds.value.width,
    townBounds.value.height,
    stageWidth.value,
    stageHeight.value,
    dprState.value,
    activeEntry.value?.apron ?? null,
    isOutdoor.value,
  );
});

const playerMarker = computed(() => {
  const pos = playerPosition.value;
  if (!pos || view.value !== "town") return null;
  const tf = townTransform.value;
  const dpr = dprState.value;
  const x = Math.round((tf.oxTown + (pos.tile_x + 0.5) * tf.devTile) / dpr);
  const y = Math.round((tf.oyTown + (pos.tile_y + 0.5) * tf.devTile) / dpr);
  if (x < 0 || y < 0 || x >= stageWidth.value || y >= stageHeight.value) return null;
  return {
    x,
    y,
    labelLeft: x > stageWidth.value * 0.72 || pos.tile_x > townBounds.value.width * 0.76,
    labelBelow: y < 44 || pos.tile_y < 3,
  };
});

// Compute town DOM marker placements (Tier 1 core venues + shrine + indoor exits, Tier 2 gates, real NPCs; ZERO cottages)
const townLabelItems = computed(() => {
  void camRevision.value;
  void bakeRevision.value;
  if (view.value !== "town" || loading.value) return [];
  const tf = townTransform.value;
  const dpr = dprState.value;
  const signposts = activeEntry.value?.apron?.signposts ?? [];
  const aerial = townCam.value.cssPerTile <= 8;
  const showSub = showVenueSubtitle.value;

  const reserved: LabelRect[] = [];
  if (
    playerMarker.value &&
    playerMarker.value.x >= 0 &&
    playerMarker.value.x <= stageWidth.value &&
    playerMarker.value.y >= 0 &&
    playerMarker.value.y <= stageHeight.value
  ) {
    reserved.push({
      x: playerMarker.value.x - 14,
      y: playerMarker.value.y - 14,
      w: 28,
      h: 28,
    });
  }

  const inputs: LabelPlacementInput[] = [];
  const byKey = new Map<string, TownPlaceItem>();

  for (const place of visibleTownPlaces.value) {
    let anchorX = place.anchor.x;
    let anchorY = place.anchor.y;
    if (place.kind === "gate" && place.gateKind) {
      const sp = signposts.find((s) => s.kind === place.gateKind);
      if (sp) {
        anchorX = sp.x;
        anchorY = sp.y;
      }
    }
    const ax = (tf.oxTown + (anchorX + 0.5) * tf.devTile) / dpr;
    const ay = (tf.oyTown + (anchorY + 0.5) * tf.devTile) / dpr;
    if (ax < -60 || ax > stageWidth.value + 60 || ay < -60 || ay > stageHeight.value + 60) {
      continue;
    }

    const isSelected = selectedPlaceKey.value === place.key;
    byKey.set(place.key, place);

    if (place.kind === "gate") {
      const estW = Math.round(30 + place.label.length * 10 + (place.gateState?.mode === "open" ? 22 : 0));
      inputs.push({
        id: place.key,
        ax,
        ay,
        w: Math.min(200, estW),
        h: 26,
        prio: isSelected ? 255 : 170,
        prefOrder: ["up", "down", "right", "left"],
        gap: 10,
        canHide: false,
      });
    } else if (place.kind === "person") {
      const estW = Math.round(28 + place.label.length * 12);
      inputs.push({
        id: place.key,
        ax,
        ay,
        w: Math.min(150, estW),
        h: 24,
        prio: isSelected ? 255 : 190,
        prefOrder: ["up", "down", "right", "left"],
        gap: 10,
        canHide: false,
      });
    } else {
      const badgeW = place.badgeText ? 36 : place.badgeIcon ? 18 : 0;
      const estW = Math.round(38 + place.label.length * 13 + badgeW);
      const estH = showSub && place.shortSub ? 38 : 30;
      inputs.push({
        id: place.key,
        ax,
        ay,
        w: Math.min(196, estW),
        h: estH,
        compactW: aerial ? 28 : undefined,
        compactH: aerial ? 28 : undefined,
        prio: place.isMainQuest
          ? 300
          : isSelected
            ? 260
            : place.kind === "shrine"
              ? 210
              : 200,
        prefOrder: ["up", "down", "right", "left"],
        gap: 12,
        topMargin: place.isMainQuest ? 20 : 6,
        canHide: false,
      });
    }
  }

  const { placements } = placeLabelsGreedy(inputs, stageWidth.value, stageHeight.value, reserved);
  const out: { place: TownPlaceItem; x: number; y: number; compact: boolean }[] = [];
  for (const inp of inputs) {
    const pl = placements.get(inp.id);
    const place = byKey.get(inp.id);
    if (!pl || !pl.visible || !place) continue;
    out.push({ place, x: pl.x, y: pl.y, compact: pl.compact });
  }
  return out;
});

function iconBoxStyle(place: TownPlaceItem): { backgroundColor: string; color: string } {
  if (place.kind === "shrine") return { backgroundColor: "#35808b", color: "#fbf5e9" };
  if (place.kind === "landmark") return { backgroundColor: "#c98a3a", color: "#fbf5e9" };
  if (place.status === "done") return { backgroundColor: "#3a7d52", color: "#fbf5e9" };
  if (place.status === "retry") return { backgroundColor: "#f2b33d", color: "#513b28" };
  if (place.status === "locked") return { backgroundColor: "#8b7e6b", color: "#fbf5e9" };
  if (place.isMainQuest) return { backgroundColor: "#e6be76", color: "#513b28" };
  return { backgroundColor: "#2f6a56", color: "#fbf5e9" };
}

// ============================================================
// Idle slicing, transition Bayer dissolve, smooth pan & discrete clock
// ============================================================
let idleTaskId: number | null = null;
let idleTaskIsRic = false;
let regionFrameBTaskId: number | null = null;
let regionFrameBIsRic = false;
let clockTimer: ReturnType<typeof setTimeout> | null = null;
let animRafId: number | null = null;
let measureRafId: number | null = null;
let clockTicks = 0;

let panAnim: {
  view: MapViewKind;
  startCx: number;
  startCy: number;
  endCx: number;
  endCy: number;
  startTime: number;
  duration: number;
} | null = null;

let transitionSnapshot: HTMLCanvasElement | null = null;
let transitionMaskStage = -1;
let transitionStart = 0;
const TRANSITION_DURATION_MS = 180;

function cancelTownIdleSlice() {
  if (idleTaskId === null) return;
  if (idleTaskIsRic && typeof cancelIdleCallback === "function") {
    cancelIdleCallback(idleTaskId);
  } else {
    clearTimeout(idleTaskId);
  }
  idleTaskId = null;
  idleTaskIsRic = false;
}

function scheduleTownIdleSlice(fn: () => void) {
  cancelTownIdleSlice();
  if (typeof requestIdleCallback === "function") {
    idleTaskIsRic = true;
    idleTaskId = requestIdleCallback(() => {
      idleTaskId = null;
      idleTaskIsRic = false;
      fn();
    }, { timeout: 120 });
  } else {
    idleTaskIsRic = false;
    idleTaskId = window.setTimeout(() => {
      idleTaskId = null;
      fn();
    }, 16);
  }
}

function cancelRegionFrameBTask() {
  if (regionFrameBTaskId === null) return;
  if (regionFrameBIsRic && typeof cancelIdleCallback === "function") {
    cancelIdleCallback(regionFrameBTaskId);
  } else {
    clearTimeout(regionFrameBTaskId);
  }
  regionFrameBTaskId = null;
  regionFrameBIsRic = false;
}

function scheduleRegionFrameB(bake: RegionBakeState) {
  cancelRegionFrameBTask();
  const run = () => {
    regionFrameBTaskId = null;
    if (
      moduleRegionBake !== bake ||
      !bake.bufA ||
      !bake.waterIndices ||
      !bake.terrainCanvasB
    ) {
      return;
    }
    const ctxB = bake.terrainCanvasB.getContext("2d");
    if (!ctxB || typeof ctxB.createImageData !== "function") return;
    const imgB = ctxB.createImageData(bake.terrainCanvasB.width, bake.terrainCanvasB.height);
    const bufB = new Uint32Array(imgB.data.buffer);
    updateWaterFrameB(bake.field, bake.bufA, bufB, bake.waterIndices, {
      d1: 6,
      d2: 11,
      baseTier: 0,
    });
    ctxB.putImageData(imgB, 0, 0);
    bake.bufB = bufB;
    bake.frameBReady = true;
  };

  if (typeof requestIdleCallback === "function") {
    regionFrameBIsRic = true;
    regionFrameBTaskId = requestIdleCallback(run, { timeout: 240 });
  } else {
    regionFrameBIsRic = false;
    regionFrameBTaskId = window.setTimeout(run, 32);
  }
}

function startTransitionSnapshot() {
  if (reducedMotion.value || !canvasEl.value) return;
  const src = canvasEl.value;
  if (src.width <= 0 || src.height <= 0) return;
  const snap = document.createElement("canvas");
  snap.width = src.width;
  snap.height = src.height;
  const sctx = snap.getContext("2d");
  if (!sctx) return;
  sctx.imageSmoothingEnabled = false;
  sctx.drawImage(src, 0, 0);
  if (transitionSnapshot) {
    transitionSnapshot.width = 0;
    transitionSnapshot.height = 0;
  }
  transitionSnapshot = snap;
  transitionMaskStage = -1;
  transitionStart = performance.now();
  ensureAnimRaf();
}

function clearTransitionSnapshot() {
  if (transitionSnapshot) {
    transitionSnapshot.width = 0;
    transitionSnapshot.height = 0;
    transitionSnapshot = null;
  }
}

function drawTransitionOverlay(ctx: CanvasRenderingContext2D) {
  const snap = transitionSnapshot;
  if (!snap) return;
  const elapsed = performance.now() - transitionStart;
  const stage = Math.floor((elapsed / TRANSITION_DURATION_MS) * 4);
  if (stage >= 3 || reducedMotion.value) {
    clearTransitionSnapshot();
    return;
  }

  if (stage !== transitionMaskStage) {
    // Each Bayer stage only removes pixels, so mask the snapshot once per stage.
    const block = 4 * dprState.value;
    const tile = document.createElement("canvas");
    tile.width = tile.height = 4 * block;
    const tileCtx = tile.getContext("2d");
    const snapCtx = snap.getContext("2d");
    if (!tileCtx || !snapCtx) return;
    for (let i = 0; i < BAYER4.length; i++) {
      if (BAYER4[i]! < (stage + 1) * 4) {
        tileCtx.fillRect((i % 4) * block, Math.floor(i / 4) * block, block, block);
      }
    }
    const mask = snapCtx.createPattern(tile, "repeat");
    if (!mask) return;
    snapCtx.save();
    snapCtx.globalCompositeOperation = "destination-out";
    snapCtx.fillStyle = mask;
    snapCtx.fillRect(0, 0, snap.width, snap.height);
    snapCtx.restore();
    transitionMaskStage = stage;
  }
  ctx.drawImage(snap, 0, 0);
}

function startCameraPan(targetView: MapViewKind, targetCx: number, targetCy: number) {
  if (reducedMotion.value) {
    panAnim = null;
    if (targetView === "region") {
      regionCam.value.cx = targetCx;
      regionCam.value.cy = targetCy;
    } else {
      townCam.value.cx = targetCx;
      townCam.value.cy = targetCy;
    }
    camRevision.value++;
    renderCurrentFrame();
    return;
  }
  const cur = targetView === "region" ? regionCam.value : townCam.value;
  panAnim = {
    view: targetView,
    startCx: cur.cx,
    startCy: cur.cy,
    endCx: targetCx,
    endCy: targetCy,
    startTime: performance.now(),
    duration: 200,
  };
  ensureAnimRaf();
}

function ensureAnimRaf() {
  if (animRafId !== null) return;
  if (typeof requestAnimationFrame !== "function") {
    stepAnimations(performance.now() + 9999);
    return;
  }
  animRafId = requestAnimationFrame(stepAnimations);
}

function cancelAnimRaf() {
  if (animRafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(animRafId);
  }
  animRafId = null;
}

function stepAnimations(now: number) {
  animRafId = null;
  let needsMore = false;

  if (panAnim) {
    if (panAnim.view !== view.value) {
      panAnim = null;
    } else {
      const t = Math.min(1, (now - panAnim.startTime) / panAnim.duration);
      const ease = 1 - (1 - t) * (1 - t) * (1 - t);
      const cx = panAnim.startCx + (panAnim.endCx - panAnim.startCx) * ease;
      const cy = panAnim.startCy + (panAnim.endCy - panAnim.startCy) * ease;
      if (panAnim.view === "region") {
        regionCam.value.cx = cx;
        regionCam.value.cy = cy;
      } else {
        townCam.value.cx = cx;
        townCam.value.cy = cy;
      }
      camRevision.value++;
      if (t >= 1) {
        panAnim = null;
      } else {
        needsMore = true;
      }
    }
  }

  if (transitionSnapshot) {
    if (now - transitionStart >= TRANSITION_DURATION_MS) {
      clearTransitionSnapshot();
    } else {
      needsMore = true;
    }
  }

  renderCurrentFrame();

  if (needsMore) {
    ensureAnimRaf();
  }
}

// ============================================================
// Canvas Rendering
// ============================================================
function syncCanvasSize(canvas: HTMLCanvasElement, devW: number, devH: number) {
  if (canvas.width !== devW) canvas.width = devW;
  if (canvas.height !== devH) canvas.height = devH;
}

function renderRegionCanvas(canvas: HTMLCanvasElement) {
  const bake = ensureRegionBake();
  const dpr = dprState.value;
  const devW = Math.round(stageWidth.value * dpr);
  const devH = Math.round(stageHeight.value * dpr);
  syncCanvasSize(canvas, devW, devH);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = REGION_FALLBACK_HEX;
  ctx.fillRect(0, 0, devW, devH);

  if (!bake) return;

  const tf = clampRegionCamera(regionCam.value, bake.layout.RWithMarket, bake.B, devW, devH);
  const waterFrame = !reducedMotion.value && bake.frameBReady && animHalfSec.value === 1 ? 1 : 0;
  const terrainCanvas = waterFrame === 1 ? bake.terrainCanvasB : bake.terrainCanvasA;
  if (terrainCanvas) {
    ctx.drawImage(terrainCanvas, tf.ox, tf.oy, tf.drawW, tf.drawH);
  }
  if (bake.statusCanvas) {
    ctx.drawImage(bake.statusCanvas, tf.ox, tf.oy, tf.drawW, tf.drawH);
  }

  renderRegionOverlays(
    ctx,
    bake.layout,
    bake.B,
    regionCam.value,
    tf.ox,
    tf.oy,
    regionChapters.value,
    {
      selectedTarget: regionSelected.value,
      animHalfSec: animHalfSec.value,
      reducedMotion: reducedMotion.value,
    },
  );

  drawTransitionOverlay(ctx);
}

function buildGateSigForApron(isolated = false): string {
  if (isolated) return "isolated";
  const gs = gateStates.value;
  return `${gs.entry.mode}:${gs.entry.passed ? 1 : 0}|${gs.exit.mode}:${gs.exit.passed ? 1 : 0}`;
}

function ensureTownApronCoversViewport(entry: TownCacheEntry, tf: ReturnType<typeof clampTownCamera>) {
  if (!entry.isOutdoor || !entry.edgeSample || tf.invariantOk) return;
  const isolated = entry.mapKey === "market_hub";
  const minCss = townAllowedStops.value[0] ?? 8;
  const { Ax, Ay } = computeApronPadding(
    entry.W,
    entry.H,
    stageWidth.value,
    stageHeight.value,
    Math.min(minCss, townCam.value.cssPerTile),
  );
  const gateSig = buildGateSigForApron(isolated);
  const gateConfigs = isolated
    ? []
    : buildGateConfigs(entry.W, entry.H, entry.edgeSample, gateStates.value);
  const far = bakeFarFieldF({
    W: entry.W,
    H: entry.H,
    theme: entry.theme,
    cacheKey: entry.key,
    Ax,
    Ay,
    gateConfigs,
    seedHash: hashStr(regionSeedStr.value),
    isolated,
  });
  if (entry.apron?.fCanvas) {
    entry.apron.fCanvas.width = 0;
    entry.apron.fCanvas.height = 0;
  }
  entry.apron = {
    gateSig,
    Ax,
    Ay,
    BF: far.BF,
    fCanvas: far.fCanvas,
    nStrips: entry.apron?.nStrips ?? null,
    signposts: entry.apron?.signposts ?? [],
    fireflies: far.fireflies,
    gateConfigs,
  };
  bakeRevision.value++;
}

function renderTownCanvas(canvas: HTMLCanvasElement) {
  const dpr = dprState.value;
  const devW = Math.round(stageWidth.value * dpr);
  const devH = Math.round(stageHeight.value * dpr);
  syncCanvasSize(canvas, devW, devH);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = stageFallbackHex.value;
  ctx.fillRect(0, 0, devW, devH);

  const entry = activeEntry.value;
  if (!entry) {
    drawTransitionOverlay(ctx);
    return;
  }

  let tf = clampTownCamera(
    townCam.value,
    entry.W,
    entry.H,
    stageWidth.value,
    stageHeight.value,
    dpr,
    entry.apron,
    entry.isOutdoor,
  );
  if (entry.isOutdoor && entry.apron && !tf.invariantOk) {
    ensureTownApronCoversViewport(entry, tf);
    tf = clampTownCamera(
      townCam.value,
      entry.W,
      entry.H,
      stageWidth.value,
      stageHeight.value,
      dpr,
      entry.apron,
      entry.isOutdoor,
    );
  }

  if (entry.isOutdoor && entry.apron) {
    if (entry.apron.fCanvas) {
      const bf = entry.apron.BF;
      ctx.drawImage(
        entry.apron.fCanvas,
        tf.oxTown + bf.x0 * tf.devTile,
        tf.oyTown + bf.y0 * tf.devTile,
        (bf.x1 - bf.x0) * tf.devTile,
        (bf.y1 - bf.y0) * tf.devTile,
      );
    }
    if (entry.apron.nStrips) {
      const strips = entry.apron.nStrips;
      for (const s of [strips.top, strips.bottom, strips.left, strips.right]) {
        ctx.drawImage(
          s.canvas,
          tf.oxTown + s.tx0 * tf.devTile,
          tf.oyTown + s.ty0 * tf.devTile,
          s.tw * tf.devTile,
          s.th * tf.devTile,
        );
      }
    }
  }

  let townSource: HTMLCanvasElement = entry.canvas;
  if (dpr === 1 && townCam.value.cssPerTile === 8) {
    if (!entry.mipCanvas) {
      entry.mipCanvas = ensureAerialMip(entry.canvas);
    }
    if (entry.mipCanvas) townSource = entry.mipCanvas;
  }
  ctx.drawImage(
    townSource,
    tf.oxTown,
    tf.oyTown,
    entry.W * tf.devTile,
    entry.H * tf.devTile,
  );

  const mainPlace = mainGoal.value
    ? townPlaces.value.find((p) => p.kind === "building" && p.id === mainGoal.value!.buildingId)
    : null;

  renderTownOverlays(ctx, entry, tf, {
    showRoute: Boolean(playerPosition.value && selectedTownPlace.value),
    mainQuestAnchor: mainPlace?.anchor ?? null,
    selectedPlace: selectedTownPlace.value,
    routeDots: routeDots.value,
    animHalfSec: animHalfSec.value,
    animQuarterSec: animQuarterSec.value,
    reducedMotion: reducedMotion.value,
  });

  drawTransitionOverlay(ctx);
}

function renderCurrentFrame() {
  if (isEmptyTeleport.value) return;
  const canvas = canvasEl.value;
  if (!canvas) return;
  if (view.value === "region") {
    renderRegionCanvas(canvas);
  } else {
    renderTownCanvas(canvas);
  }
}

// ============================================================
// Town loading & progressive idle apron baking
// ============================================================
function updateRoutePreview() {
  const entry = activeEntry.value;
  const player = playerPosition.value;
  const sel = selectedTownPlace.value;
  if (!entry || !player || !sel || view.value !== "town") {
    routeDots.value = null;
    return;
  }
  const grid = buildWalkGridFromEntry(
    entry,
    entry.edgeSample,
    townPlaces.value.map((p) => p.anchor),
  );
  const path = findTownPreviewPath(
    { x: player.tile_x, y: player.tile_y },
    sel.anchor,
    entry.W,
    entry.H,
    grid,
  );
  routeDots.value = sampleRouteDots(path);
}

function scheduleTownApronSlices(
  entry: TownCacheEntry,
  loadSeq: number,
  options: { isolated?: boolean } = {},
) {
  if (!entry.isOutdoor) {
    if (!entry.indoorFallbackHex) {
      entry.indoorFallbackHex = sampleIndoorFallbackHex(entry.canvas);
      bakeRevision.value++;
      renderCurrentFrame();
    }
    return;
  }

  const isolated = Boolean(options.isolated);
  const gateSig = buildGateSigForApron(isolated);
  const minCss = townAllowedStops.value[0] ?? 8;
  const { Ax, Ay } = computeApronPadding(
    entry.W,
    entry.H,
    stageWidth.value,
    stageHeight.value,
    minCss,
  );

  // Slice 1: Edge sampling
  const runSlice1 = () => {
    if (!isTownLoadCurrent(loadSeq) || view.value !== "town" || activeEntry.value !== entry) return;
    if (!entry.edgeSample) {
      const gatePoints = isolated ? {} : resolveTownGatePoints(entry.compiled);
      const blockedBitset = entry.compiled?.blocked_b64
        ? decodeBlockedBitset(entry.compiled.blocked_b64, entry.W, entry.H)
        : null;
      entry.edgeSample = sampleTownEdges(
        entry.canvas,
        entry.W,
        entry.H,
        entry.theme,
        gatePoints,
        blockedBitset,
      );
      bakeRevision.value++;
      renderCurrentFrame();
    }
    scheduleTownIdleSlice(runSlice2);
  };

  // Slice 2: Far-Field F
  const runSlice2 = () => {
    if (
      !isTownLoadCurrent(loadSeq) ||
      view.value !== "town" ||
      activeEntry.value !== entry ||
      !entry.edgeSample
    ) {
      return;
    }
    const needsRebuild =
      !entry.apron ||
      entry.apron.gateSig !== gateSig ||
      entry.apron.Ax < Ax ||
      entry.apron.Ay < Ay;
    if (needsRebuild) {
      const gateConfigs = isolated
        ? []
        : buildGateConfigs(entry.W, entry.H, entry.edgeSample, gateStates.value);
      const far = bakeFarFieldF({
        W: entry.W,
        H: entry.H,
        theme: entry.theme,
        cacheKey: entry.key,
        Ax,
        Ay,
        gateConfigs,
        seedHash: hashStr(regionSeedStr.value),
        isolated,
      });
      if (entry.apron?.fCanvas) {
        entry.apron.fCanvas.width = 0;
        entry.apron.fCanvas.height = 0;
      }
      entry.apron = {
        gateSig,
        Ax,
        Ay,
        BF: far.BF,
        fCanvas: far.fCanvas,
        nStrips: entry.apron?.gateSig === gateSig ? (entry.apron.nStrips ?? null) : null,
        signposts: entry.apron?.gateSig === gateSig ? entry.apron.signposts : [],
        fireflies: far.fireflies,
        gateConfigs,
      };
      bakeRevision.value++;
      renderCurrentFrame();
    }
    scheduleTownIdleSlice(runSlice3);
  };

  // Slice 3: Near-Apron N + WalkGrid
  const runSlice3 = () => {
    if (
      !isTownLoadCurrent(loadSeq) ||
      view.value !== "town" ||
      activeEntry.value !== entry ||
      !entry.edgeSample ||
      !entry.apron
    ) {
      return;
    }
    if (!entry.apron.nStrips) {
      const near = bakeNearApronN({
        W: entry.W,
        H: entry.H,
        theme: entry.theme,
        edgeSample: entry.edgeSample,
        gateConfigs: entry.apron.gateConfigs,
        seedHash: hashStr(regionSeedStr.value),
        isolated,
      });
      entry.apron.nStrips = near.nStrips;
      entry.apron.signposts = near.signposts;
      bakeRevision.value++;
    }
    buildWalkGridFromEntry(
      entry,
      entry.edgeSample,
      townPlaces.value.map((p) => p.anchor),
    );
    updateRoutePreview();
    renderCurrentFrame();
  };

  scheduleTownIdleSlice(runSlice1);
}

let townRequest = 0;
let pendingLandingGate: GateKind | null = null;

async function loadActiveTown() {
  if (view.value !== "town" || isEmptyTeleport.value) return;
  cancelTownIdleSlice();
  const request = ++townRequest;
  const hasCacheHit = Boolean(getCachedTownEntry(townCacheKey.value));
  if (!hasCacheHit) {
    loading.value = true;
  }
  loadError.value = "";
  routeDots.value = null;

  const req = {
    cacheKey: townCacheKey.value,
    mapKey: previewMap.value,
    chapterId: viewingChapterId.value,
    theme: viewingTheme.value,
    stageContext: previewStage.value,
    proceduralSpec: previewProceduralSpec.value,
  };

  try {
    const { entry, seq } = await loadTownPreviewEntry(req, {
      inRegionView: view.value !== "town",
    });
    if (!isTownLoadCurrent(seq) || view.value !== "town") return;
    loadedEntry.value = entry;

    // Position town camera cleanly
    const defaultCss = entry.isOutdoor
      ? 16
      : pickDefaultIndoorCssPerTile(
          entry.W,
          entry.H,
          stageWidth.value,
          stageHeight.value,
          dprState.value,
        );
    let initCx = entry.W * 0.5;
    let initCy = entry.H * 0.5;

    if (pendingLandingGate && entry.isOutdoor && entry.mapKey === "town_hub") {
      const gp = resolveTownGatePoints(entry.compiled)[pendingLandingGate];
      initCx = gp.spawnX;
      initCy = gp.spawnY;
      pendingLandingGate = null;
    } else if (playerPosition.value) {
      initCx = playerPosition.value.tile_x + 0.5;
      initCy = playerPosition.value.tile_y + 0.5;
    }

    townCam.value = { cx: initCx, cy: initCy, cssPerTile: defaultCss };
    clampTownCamera(
      townCam.value,
      entry.W,
      entry.H,
      stageWidth.value,
      stageHeight.value,
      dprState.value,
      entry.apron,
      entry.isOutdoor,
    );
    camRevision.value++;
    loading.value = false;
    renderCurrentFrame();
    scheduleTownApronSlices(entry, seq, { isolated: entry.mapKey === "market_hub" });
  } catch (err) {
    if (request !== townRequest || view.value !== "town" || (err instanceof DOMException && err.name === "AbortError")) return;
    loading.value = false;
    loadError.value = err instanceof Error ? err.message : "地图暂时无法展开，请重试。";
  }
}

function retryLoadTown() {
  void loadActiveTown();
}

// ============================================================
// View Switching & User Actions
// ============================================================
function openRegionView() {
  if (!canOpenRegion.value) return;
  townRequest++;
  pendingLandingGate = null;
  cancelPendingTownLoad();
  cancelTownIdleSlice();
  panAnim = null;
  loading.value = false;
  loadError.value = "";
  startTransitionSnapshot();
  if (viewingTarget.value) {
    regionSelected.value = { ...viewingTarget.value };
  }
  view.value = "region";
  ensureRegionBake();
  camRevision.value++;
  renderCurrentFrame();
}

function openTownForChapter(chapterId: number) {
  const ch = regionChapters.value.find((c) => c.id === chapterId);
  if (ch && !ch.unlocked) return;
  panAnim = null;
  startTransitionSnapshot();
  previewMarketHubOnly.value = false;
  viewingTarget.value = { kind: "chapter", id: chapterId };
  regionSelected.value = { kind: "chapter", id: chapterId };
  selectedPlaceKey.value = "";
  filter.value = "all";
  view.value = "town";
}

function openMarketPreview() {
  if (!marketUnlocked.value) return;
  panAnim = null;
  startTransitionSnapshot();
  previewMarketHubOnly.value = true;
  viewingTarget.value = { kind: "market" };
  regionSelected.value = { kind: "market" };
  selectedPlaceKey.value = "";
  filter.value = "all";
  view.value = "town";
}

function previewNeighborChapter(neighborId: number, exitedGate: GateKind) {
  const ch = regionChapters.value.find((c) => c.id === neighborId);
  if (!ch || !ch.unlocked) return;
  pendingLandingGate = exitedGate === "exit" ? "entry" : "exit";
  openTownForChapter(neighborId);
}

function panToRegionChapter(chapterId: number) {
  const bake = currentRegionBake.value;
  if (!bake) return;
  const nd = bake.layout.nodes.find((n) => n.chapterId === chapterId);
  if (!nd) return;
  regionUserPanned = true;
  startCameraPan("region", nd.x * REGION_TILE + 4, nd.y * REGION_TILE + 4);
}

function panToRegionMarket() {
  const bake = currentRegionBake.value;
  if (!bake?.layout.marketNode) return;
  regionUserPanned = true;
  startCameraPan(
    "region",
    bake.layout.marketNode.x * REGION_TILE + 4,
    bake.layout.marketNode.y * REGION_TILE + 4,
  );
}

function handleToolbarSelectChapter(chapterId: number) {
  regionSelected.value = { kind: "chapter", id: chapterId };
  panToRegionChapter(chapterId);
}

function handleSidebarSelectChapter(chapterId: number) {
  regionSelected.value = { kind: "chapter", id: chapterId };
  panToRegionChapter(chapterId);
}

function handleSelectMarket() {
  regionSelected.value = { kind: "market" };
  panToRegionMarket();
}

function onRegionMarkerClick(ch: RegionChapterItem) {
  if (
    regionSelected.value?.kind === "chapter" &&
    regionSelected.value.id === ch.id &&
    ch.unlocked
  ) {
    openTownForChapter(ch.id);
    return;
  }
  regionSelected.value = { kind: "chapter", id: ch.id };
  panToRegionChapter(ch.id);
}

function onRegionMarkerDblClick(ch: RegionChapterItem) {
  if (ch.unlocked) openTownForChapter(ch.id);
}

function onRegionMarketClick() {
  if (regionSelected.value?.kind === "market" && marketUnlocked.value) {
    openMarketPreview();
    return;
  }
  regionSelected.value = { kind: "market" };
  panToRegionMarket();
}

function onRegionMarketDblClick() {
  if (marketUnlocked.value) {
    openMarketPreview();
    return;
  }
  regionSelected.value = { kind: "market" };
  panToRegionMarket();
}

async function handleEnterMarket() {
  await enterMarket();
}

async function handleLeaveMarket() {
  await leaveMarket();
}

async function handleEnterMarketAndGo(place: TownPlaceItem) {
  if (loading.value || marketBusy.value || !marketUnlocked.value) return;
  const res = await enterMarket();
  if (!res) return;
  session.guideTo(place.targetId);
}

async function handleTeleportChapter(chapterId: number) {
  if (!session.isChapterUnlocked(chapterId)) return;
  const mode = props.entryMode === "teleport" ? "statue" : "map_teleport";
  if (inMarket.value) {
    const result = await leaveMarket(chapterId);
    if (!result) return;
    if (!result.relocated && result.world.current_chapter_id !== chapterId) {
      session.teleportToChapter(chapterId, "map_teleport");
    }
    return;
  }
  session.teleportToChapter(chapterId, mode);
}

function selectTownPlace(key: string, autoPan: boolean) {
  selectedPlaceKey.value = key;
  updateRoutePreview();
  if (autoPan) {
    const place = visibleTownPlaces.value.find((p) => p.key === key);
    if (place) {
      const tf = townTransform.value;
      const dpr = dprState.value;
      const sx = (tf.oxTown + (place.anchor.x + 0.5) * tf.devTile) / dpr;
      const sy = (tf.oyTown + (place.anchor.y + 0.5) * tf.devTile) / dpr;
      const pad = 72;
      if (
        sx < pad ||
        sx > stageWidth.value - pad ||
        sy < pad ||
        sy > stageHeight.value - pad
      ) {
        startCameraPan("town", place.anchor.x + 0.5, place.anchor.y + 0.5);
        return;
      }
    }
  }
  renderCurrentFrame();
}

function locateTownPlace(key: string) {
  selectedPlaceKey.value = key;
  updateRoutePreview();
  const place = townPlaces.value.find((p) => p.key === key);
  if (place) {
    startCameraPan("town", place.anchor.x + 0.5, place.anchor.y + 0.5);
  } else {
    renderCurrentFrame();
  }
}

async function handleGoPlace(place: TownPlaceItem) {
  if (loading.value || place.navigationBlock) return;
  if (isViewingMarket.value) {
    if (!inMarket.value) {
      await handleEnterMarketAndGo(place);
      return;
    }
    session.guideTo(place.targetId);
    return;
  }
  if (inMarket.value && viewingChapterId.value != null) {
    const res = await leaveMarket(viewingChapterId.value);
    if (!res || res.relocated) return;
    session.guideTo(
      res.world.current_chapter_id !== viewingChapterId.value
        ? { target: place.targetId, chapterId: viewingChapterId.value }
        : place.targetId,
    );
    return;
  }
  session.guideTo(
    otherChapter.value && viewingChapterId.value != null
      ? { target: place.targetId, chapterId: viewingChapterId.value }
      : place.targetId,
  );
}

function handleZoomStep(delta: -1 | 1) {
  panAnim = null;
  if (view.value === "region") {
    const stops = regionAllowedStops.value;
    const idx = Math.max(0, stops.indexOf(regionCam.value.s));
    const nextIdx = Math.max(0, Math.min(stops.length - 1, idx + delta));
    const nextS = stops[nextIdx];
    if (nextS != null && nextS !== regionCam.value.s) {
      regionUserZoomed = true;
      regionCam.value.s = nextS;
      camRevision.value++;
      renderCurrentFrame();
    }
  } else {
    const stops = townAllowedStops.value;
    const idx = Math.max(0, stops.indexOf(townCam.value.cssPerTile));
    const nextIdx = Math.max(0, Math.min(stops.length - 1, idx + delta));
    const nextCss = stops[nextIdx];
    if (nextCss != null && nextCss !== townCam.value.cssPerTile) {
      townCam.value.cssPerTile = nextCss;
      camRevision.value++;
      renderCurrentFrame();
    }
  }
}

function handleFitAll() {
  if (view.value === "region") {
    const bake = currentRegionBake.value;
    if (!bake) return;
    regionUserZoomed = false;
    regionUserPanned = false;
    regionCam.value.s = regionDefaultS.value;
    startCameraPan(
      "region",
      bake.layout.nodeCentroid.x * REGION_TILE,
      bake.layout.nodeCentroid.y * REGION_TILE,
    );
  } else {
    const stops = townAllowedStops.value;
    townCam.value.cssPerTile = stops[0] ?? 8;
    startCameraPan("town", townBounds.value.width * 0.5, townBounds.value.height * 0.5);
  }
}

function handleFocusHere() {
  if (view.value === "region") {
    if (inMarket.value) {
      regionSelected.value = { kind: "market" };
      panToRegionMarket();
      return;
    }
    if (currentChapterId.value == null) return;
    regionSelected.value = { kind: "chapter", id: currentChapterId.value };
    panToRegionChapter(currentChapterId.value);
  } else if (playerPosition.value) {
    startCameraPan("town", playerPosition.value.tile_x + 0.5, playerPosition.value.tile_y + 0.5);
  }
}

// ============================================================
// Pointer Drag, Wheel Zoom & Canvas Hit-Testing
// ============================================================
let activePointerId: number | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragOriginCx = 0;
let dragOriginCy = 0;
let dragMoved = false;

function onStagePointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button")) return;
  panAnim = null;
  activePointerId = e.pointerId;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragMoved = false;
  if (view.value === "region") {
    dragOriginCx = regionCam.value.cx;
    dragOriginCy = regionCam.value.cy;
  } else {
    dragOriginCx = townCam.value.cx;
    dragOriginCy = townCam.value.cy;
  }
  stageEl.value?.setPointerCapture?.(e.pointerId);
}

function onStagePointerMove(e: PointerEvent) {
  if (activePointerId !== e.pointerId) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (!dragMoved && Math.hypot(dx, dy) > 5) {
    dragMoved = true;
    isDragging.value = true;
  }
  if (!dragMoved) return;

  if (view.value === "region") {
    const cssScale = regionCam.value.s / dprState.value;
    regionUserPanned = true;
    regionCam.value.cx = dragOriginCx - dx / cssScale;
    regionCam.value.cy = dragOriginCy - dy / cssScale;
  } else {
    const css = townCam.value.cssPerTile;
    townCam.value.cx = dragOriginCx - dx / css;
    townCam.value.cy = dragOriginCy - dy / css;
  }
  camRevision.value++;
  renderCurrentFrame();
}

function hitTestCanvasClick(clientX: number, clientY: number) {
  const el = stageEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const lx = clientX - rect.left;
  const ly = clientY - rect.top;
  const dpr = dprState.value;

  if (view.value === "region") {
    const bake = currentRegionBake.value;
    if (!bake) return;
    const tf = clampRegionCamera(
      { ...regionCam.value },
      bake.layout.RWithMarket,
      bake.B,
      Math.round(stageWidth.value * dpr),
      Math.round(stageHeight.value * dpr),
    );
    const s = regionCam.value.s;
    const hitR = Math.max(18, (12 * s) / dpr);
    for (let i = 0; i < bake.layout.nodes.length; i++) {
      const nd = bake.layout.nodes[i]!;
      const ch = regionChapters.value[i];
      if (!ch) continue;
      const nx = (tf.ox + ((nd.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
      const ny = (tf.oy + ((nd.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
      if (Math.hypot(lx - nx, ly - ny) <= hitR) {
        onRegionMarkerClick(ch);
        return;
      }
    }
    if (bake.layout.marketNode) {
      const mn = bake.layout.marketNode;
      const mx = (tf.ox + ((mn.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
      const my = (tf.oy + ((mn.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
      const marketHitR = Math.max(20, (13 * s) / dpr);
      if (Math.hypot(lx - mx, ly - my) <= marketHitR) {
        onRegionMarketClick();
        return;
      }
    }
  } else {
    const tf = townTransform.value;
    let best: TownPlaceItem | null = null;
    let bestDist = 26;
    for (const place of visibleTownPlaces.value) {
      const px = (tf.oxTown + (place.anchor.x + 0.5) * tf.devTile) / dpr;
      const py = (tf.oyTown + (place.anchor.y + 0.5) * tf.devTile) / dpr;
      const d = Math.hypot(lx - px, ly - py);
      if (d <= bestDist) {
        bestDist = d;
        best = place;
      }
    }
    if (best) {
      selectTownPlace(best.key, false);
    } else if (selectedPlaceKey.value) {
      selectedPlaceKey.value = "";
      routeDots.value = null;
      renderCurrentFrame();
    }
  }
}

function onStagePointerUp(e: PointerEvent) {
  if (activePointerId !== e.pointerId) return;
  const wasDrag = dragMoved;
  activePointerId = null;
  dragMoved = false;
  isDragging.value = false;
  stageEl.value?.releasePointerCapture?.(e.pointerId);
  if (!wasDrag) {
    hitTestCanvasClick(e.clientX, e.clientY);
  }
}

function onStagePointerCancel(e: PointerEvent) {
  if (activePointerId !== e.pointerId) return;
  activePointerId = null;
  dragMoved = false;
  isDragging.value = false;
  stageEl.value?.releasePointerCapture?.(e.pointerId);
}

function onStageDblClick(e: MouseEvent) {
  if (view.value !== "region") return;
  const el = stageEl.value;
  const bake = currentRegionBake.value;
  if (!el || !bake) return;
  const rect = el.getBoundingClientRect();
  const lx = e.clientX - rect.left;
  const ly = e.clientY - rect.top;
  const dpr = dprState.value;
  const tf = clampRegionCamera(
    { ...regionCam.value },
    bake.layout.RWithMarket,
    bake.B,
    Math.round(stageWidth.value * dpr),
    Math.round(stageHeight.value * dpr),
  );
  const s = regionCam.value.s;
  const hitR = Math.max(18, (12 * s) / dpr);
  for (let i = 0; i < bake.layout.nodes.length; i++) {
    const nd = bake.layout.nodes[i]!;
    const ch = regionChapters.value[i];
    if (!ch || !ch.unlocked) continue;
    const nx = (tf.ox + ((nd.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
    const ny = (tf.oy + ((nd.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
    if (Math.hypot(lx - nx, ly - ny) <= hitR) {
      openTownForChapter(ch.id);
      return;
    }
  }
  if (bake.layout.marketNode) {
    const mn = bake.layout.marketNode;
    const mx = (tf.ox + ((mn.x - bake.B.x0) * REGION_TILE + 4) * s) / dpr;
    const my = (tf.oy + ((mn.y - bake.B.y0) * REGION_TILE + 4) * s) / dpr;
    const marketHitR = Math.max(20, (13 * s) / dpr);
    if (Math.hypot(lx - mx, ly - my) <= marketHitR) {
      onRegionMarketDblClick();
      return;
    }
  }
}

function onStageWheel(e: WheelEvent) {
  if (e.deltaY === 0) return;
  const delta: -1 | 1 = e.deltaY < 0 ? 1 : -1;
  const el = stageEl.value;
  if (!el) {
    handleZoomStep(delta);
    return;
  }
  const rect = el.getBoundingClientRect();
  const offX = e.clientX - rect.left - stageWidth.value * 0.5;
  const offY = e.clientY - rect.top - stageHeight.value * 0.5;
  panAnim = null;

  if (view.value === "region") {
    const stops = regionAllowedStops.value;
    const oldS = regionCam.value.s;
    const idx = Math.max(0, stops.indexOf(oldS));
    const nextS = stops[Math.max(0, Math.min(stops.length - 1, idx + delta))];
    if (nextS == null || nextS === oldS) return;
    const oldCss = oldS / dprState.value;
    const nextCss = nextS / dprState.value;
    const worldX = regionCam.value.cx + offX / oldCss;
    const worldY = regionCam.value.cy + offY / oldCss;
    regionUserZoomed = true;
    regionUserPanned = true;
    regionCam.value.s = nextS;
    regionCam.value.cx = worldX - offX / nextCss;
    regionCam.value.cy = worldY - offY / nextCss;
  } else {
    const stops = townAllowedStops.value;
    const oldCss = townCam.value.cssPerTile;
    const idx = Math.max(0, stops.indexOf(oldCss));
    const nextCss = stops[Math.max(0, Math.min(stops.length - 1, idx + delta))];
    if (nextCss == null || nextCss === oldCss) return;
    const worldX = townCam.value.cx + offX / oldCss;
    const worldY = townCam.value.cy + offY / oldCss;
    townCam.value.cssPerTile = nextCss;
    townCam.value.cx = worldX - offX / nextCss;
    townCam.value.cy = worldY - offY / nextCss;
  }
  camRevision.value++;
  renderCurrentFrame();
}

// ============================================================
// Discrete low-frequency clock (stops completely on reducedMotion / hidden / unmount)
// ============================================================
function stopDiscreteClock() {
  if (clockTimer !== null) {
    clearTimeout(clockTimer);
    clockTimer = null;
  }
}

function scheduleDiscreteClock() {
  stopDiscreteClock();
  if (
    reducedMotion.value ||
    isEmptyTeleport.value ||
    (typeof document !== "undefined" && document.hidden)
  ) {
    return;
  }
  clockTimer = setTimeout(() => {
    clockTimer = null;
    if (
      reducedMotion.value ||
      isEmptyTeleport.value ||
      (typeof document !== "undefined" && document.hidden)
    ) {
      return;
    }
    clockTicks = (clockTicks + 1) & 1023;
    const nextHalf = (clockTicks >> 2) & 1;
    const nextQuarter = (clockTicks >> 1) & 1;
    const halfChanged = nextHalf !== animHalfSec.value;
    const quarterChanged = nextQuarter !== animQuarterSec.value;
    animHalfSec.value = nextHalf;
    animQuarterSec.value = nextQuarter;

    if (view.value === "region") {
      if (halfChanged) renderCurrentFrame();
    } else if (activeEntry.value) {
      const hasRoute = Boolean(
        playerPosition.value &&
          selectedTownPlace.value &&
          routeDots.value &&
          routeDots.value.phase0.length > 0,
      );
      const hasHalfAnim = Boolean(
        mainGoal.value ||
          selectedTownPlace.value ||
          (activeEntry.value.apron?.fireflies.length ?? 0) > 0,
      );
      if ((hasRoute && quarterChanged) || (hasHalfAnim && halfChanged)) {
        renderCurrentFrame();
      }
    }
    scheduleDiscreteClock();
  }, 125);
}

// ============================================================
// ResizeObserver coalesced via rAF & Reduced Motion listeners
// ============================================================
let resizeObserver: ResizeObserver | undefined;
let rmMediaQuery: MediaQueryList | undefined;
let rmMutationObserver: MutationObserver | undefined;

function cancelScheduledMeasure() {
  if (measureRafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(measureRafId);
  }
  measureRafId = null;
}

function measureStage() {
  const el = stageEl.value;
  if (!el) return;
  const rawW = Math.floor(el.clientWidth);
  const rawH = Math.floor(el.clientHeight);
  const nextW = rawW > 0 ? rawW : DEFAULT_STAGE_W;
  const nextH = rawH > 0 ? rawH : DEFAULT_STAGE_H;
  const nextDpr =
    typeof window !== "undefined" && window.devicePixelRatio >= 1.5 ? 2 : 1;

  if (
    stageWidth.value === nextW &&
    stageHeight.value === nextH &&
    dprState.value === nextDpr
  ) {
    return;
  }

  stageWidth.value = nextW;
  stageHeight.value = nextH;
  dprState.value = nextDpr;
  if (view.value === "region") {
    ensureRegionBake();
  }
  camRevision.value++;
  renderCurrentFrame();
}

function scheduleMeasureStage() {
  if (measureRafId !== null) return;
  if (typeof requestAnimationFrame !== "function") {
    measureStage();
    return;
  }
  measureRafId = requestAnimationFrame(() => {
    measureRafId = null;
    measureStage();
  });
}

watch(stageEl, (el, previous) => {
  if (previous) resizeObserver?.unobserve(previous);
  if (el && resizeObserver) {
    resizeObserver.observe(el);
    measureStage();
    renderCurrentFrame();
  }
});

function syncReducedMotion() {
  const mediaReduced = Boolean(rmMediaQuery?.matches);
  const attrReduced =
    typeof document !== "undefined" &&
    document.documentElement.dataset.reducedMotion === "true";
  const next = mediaReduced || attrReduced;
  if (reducedMotion.value !== next) {
    reducedMotion.value = next;
    if (next) {
      stopDiscreteClock();
      clearTransitionSnapshot();
      panAnim = null;
      animHalfSec.value = 0;
      animQuarterSec.value = 0;
      renderCurrentFrame();
    } else {
      scheduleDiscreteClock();
    }
  }
}

function onVisibilityChange() {
  if (typeof document !== "undefined" && document.hidden) {
    stopDiscreteClock();
  } else {
    scheduleDiscreteClock();
  }
}

// ============================================================
// Reactive Watchers & Lifecycle
// ============================================================
watch(
  () => session.currentChapterId,
  (nextId, prevId) => {
    if (inMarket.value) return;
    if (
      nextId !== prevId &&
      viewingTarget.value?.kind === "chapter" &&
      viewingTarget.value.id === prevId
    ) {
      const cid = nextId ?? regionChapters.value[0]?.id ?? null;
      viewingTarget.value = cid != null ? { kind: "chapter", id: cid } : null;
    }
    if (
      nextId !== prevId &&
      regionSelected.value?.kind === "chapter" &&
      regionSelected.value.id === prevId
    ) {
      const cid = nextId ?? regionChapters.value[0]?.id ?? null;
      regionSelected.value = cid != null ? { kind: "chapter", id: cid } : null;
    }
  },
);

watch(regionChapters, (list) => {
  if (!list.length) {
    if (regionSelected.value?.kind === "chapter") regionSelected.value = null;
    return;
  }
  const fallbackId = currentChapterId.value ?? list[0]!.id;
  const curSel = regionSelected.value;
  if (curSel == null || (curSel.kind === "chapter" && !list.some((c) => c.id === curSel.id))) {
    regionSelected.value = inMarket.value
      ? { kind: "market" }
      : { kind: "chapter", id: fallbackId };
  }
  const curView = viewingTarget.value;
  if (curView == null || (curView.kind === "chapter" && !list.some((c) => c.id === curView.id))) {
    viewingTarget.value = inMarket.value
      ? { kind: "market" }
      : { kind: "chapter", id: fallbackId };
  }
  if (view.value === "region") {
    ensureRegionBake();
    renderCurrentFrame();
  }
});

watch(
  [view, townCacheKey, viewingTarget, cacheOwner],
  ([nextView], [, , , previousOwner]) => {
    if (cacheOwner.value !== previousOwner) loadedEntry.value = null;
    if (nextView === "town") {
      selectedPlaceKey.value = "";
      void loadActiveTown();
    } else {
      cancelPendingTownLoad();
      cancelTownIdleSlice();
      loading.value = false;
      loadError.value = "";
      ensureRegionBake();
      renderCurrentFrame();
    }
  },
);

watch(filter, () => {
  if (
    selectedPlaceKey.value &&
    !visibleTownPlaces.value.some((p) => p.key === selectedPlaceKey.value)
  ) {
    selectedPlaceKey.value = "";
    routeDots.value = null;
    renderCurrentFrame();
  }
});

watch(
  () => [playerPosition.value?.tile_x, playerPosition.value?.tile_y, selectedPlaceKey.value],
  () => {
    if (view.value === "town") {
      updateRoutePreview();
      renderCurrentFrame();
    }
  },
);

watch(
  () => [regionSelected.value, currentChapterId.value, marketUnlocked.value, inMarket.value],
  () => {
    if (view.value === "region") {
      ensureRegionBake();
      renderCurrentFrame();
    }
  },
);

onMounted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    rmMediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    rmMediaQuery.addEventListener?.("change", syncReducedMotion);
  }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    rmMutationObserver = new MutationObserver(syncReducedMotion);
    rmMutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-reduced-motion"],
    });
  }
  syncReducedMotion();

  measureStage();
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(scheduleMeasureStage);
    if (stageEl.value) resizeObserver.observe(stageEl.value);
  }
  window.addEventListener("resize", scheduleMeasureStage);
  document.addEventListener("visibilitychange", onVisibilityChange);

  if (view.value === "town") {
    void loadActiveTown();
  } else if (!isEmptyTeleport.value) {
    ensureRegionBake();
    renderCurrentFrame();
  }
  scheduleDiscreteClock();
});

onBeforeUnmount(() => {
  emit("subview-back", null);
  townRequest++;
  disposeRegionBake(moduleRegionBake);
  cancelPendingTownLoad();
  cancelTownIdleSlice();
  cancelRegionFrameBTask();
  cancelScheduledMeasure();
  cancelAnimRaf();
  stopDiscreteClock();
  clearTransitionSnapshot();
  resizeObserver?.disconnect();
  rmMutationObserver?.disconnect();
  rmMediaQuery?.removeEventListener?.("change", syncReducedMotion);
  window.removeEventListener("resize", scheduleMeasureStage);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});
</script>
