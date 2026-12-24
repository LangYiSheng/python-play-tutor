<template>
  <div
    ref="rootRef"
    class="lesson-player-bar"
    :class="{
      'has-audio': showAudioControls,
      'is-overlay-active': stageOverlayActive,
    }"
    :data-escape-layer="hasActiveEscapeLayer ? 'true' : undefined"
  >
    <span
      :id="positionAnchorId || undefined"
      class="lpb-sr-only"
      aria-live="polite"
    >
      {{ srPositionText }}
    </span>

    <!-- Warm-paper subtitle / honest audio error row (above segmented track, never covers slides) -->
    <p
      v-if="showSubtitleRow"
      class="lpb-subtitle"
      :class="{
        'is-error': Boolean(effectiveAudio.audioError),
        'is-muted': !effectiveAudio.audioError && !effectiveAudio.currentLine,
      }"
      :style="
        effectiveAudio.audioError
          ? undefined
          : { fontSize: `${preferences.subtitleSize}rem` }
      "
      :role="effectiveAudio.audioError ? 'alert' : 'status'"
      aria-live="polite"
    >
      {{
        effectiveAudio.audioError ||
        effectiveAudio.currentLine ||
        effectiveAudio.emptyHint
      }}
    </p>

    <div ref="shellRef" class="lpb-shell">
      <!-- Bilibili-style hover preview card (clamped horizontally, never triggers AI) -->
      <div
        v-if="hoverHit"
        class="lpb-hover-preview visible"
        :style="{ left: `${previewCardLeft}px` }"
        aria-hidden="true"
      >
        <div class="lpb-preview-thumb-box">
          <template v-if="hoverHit.kind === 'slide'">
            <img
              v-if="hoveredThumbUrl"
              class="lpb-preview-thumb-img"
              :src="hoveredThumbUrl"
              alt=""
            />
            <div v-else class="lpb-preview-thumb-fallback is-slide">
              <div class="lpb-fallback-bar">
                <span>P{{ hoverHit.slide.pageNo }}</span>
                <span v-if="hasKnowledgePoints && hoverHit.slide.knowledgePointTitle">
                  知识点
                </span>
              </div>
              <div class="lpb-fallback-body">
                <p class="lpb-fallback-title">
                  {{ hoverHit.slide.title || `第 ${hoverHit.slide.pageNo} 页` }}
                </p>
                <div class="lpb-fallback-lines">
                  <span class="lpb-fallback-line is-long" />
                  <span class="lpb-fallback-line is-mid" />
                  <span class="lpb-fallback-line is-short" />
                </div>
              </div>
            </div>
          </template>

          <template v-else-if="hoverHit.kind === 'exercise'">
            <div
              class="lpb-preview-thumb-fallback is-exercise"
              :class="hoverHit.capsule.statusClass"
            >
              <div class="lpb-fallback-bar">
                <span>{{ exercisePreviewBanner(hoverHit.exercise) }}</span>
              </div>
              <div class="lpb-fallback-body">
                <span class="lpb-ex-mock-stem" />
                <span class="lpb-ex-mock-opt" />
                <span
                  class="lpb-ex-mock-opt"
                  :class="{ 'is-checked': hoverHit.exercise.progress.completed }"
                />
                <span class="lpb-ex-mock-opt is-short" />
              </div>
            </div>
          </template>

          <template v-else>
            <div class="lpb-preview-thumb-fallback is-summary">
              <div class="lpb-fallback-bar">
                <span>★ 本节总结与薄弱点</span>
              </div>
              <div class="lpb-fallback-summary-grid">
                <span class="lpb-summary-mock-card" />
                <span class="lpb-summary-mock-card" />
                <span class="lpb-summary-mock-card" />
              </div>
              <div class="lpb-summary-mock-bar" />
            </div>
          </template>

          <div class="lpb-preview-stamp">{{ previewStampText }}</div>
        </div>

        <div class="lpb-preview-meta">
          <div class="lpb-preview-title-row">
            <span class="lpb-preview-page-title">{{ previewTitleText }}</span>
            <span
              class="lpb-preview-status-tag"
              :class="previewStatusTone"
            >
              {{ previewStatusText }}
            </span>
          </div>
          <div v-if="previewKpText" class="lpb-preview-kp-line">
            <span class="lpb-preview-kp-dot" />
            <span class="lpb-preview-kp-text">{{ previewKpText }}</span>
          </div>
        </div>
      </div>

      <!-- Segmented knowledge-point progress track + D/C/E flush micro-capsules -->
      <div
        ref="trackWrapRef"
        class="lpb-seg-track-wrap"
        :class="{
          'is-track-hovered': isTrackHovered,
          'is-dragging': isDraggingTrack,
        }"
        role="slider"
        tabindex="0"
        aria-label="课件学习进度"
        :aria-valuemin="1"
        :aria-valuemax="sliderMax"
        :aria-valuenow="sliderNow"
        :aria-valuetext="sliderValueText"
        @pointerenter="onTrackPointerEnter"
        @pointermove="onTrackPointerMove"
        @pointerleave="onTrackPointerLeave"
        @pointerdown="onTrackPointerDown"
        @pointerup="onTrackPointerUp"
        @pointercancel="onTrackPointerCancel"
        @keydown="onTrackKeydown"
      >
        <div ref="segTrackRef" class="lpb-seg-track">
          <div
            v-for="seg in trackSegments"
            :key="seg.key"
            class="lpb-kp-seg"
            :class="{
              'is-current': isSegmentCurrent(seg),
              'is-hovered': hoverHit?.kind === 'slide' && hoverHit.segIdx === seg.index,
            }"
            :style="{ flex: `${seg.weight} 1 0%` }"
            :data-segment-key="seg.key"
            :data-kp-id="seg.knowledgePointId ?? ''"
            :data-start-page="seg.firstPageNo"
            :data-end-page="seg.lastPageNo"
          >
            <div class="lpb-kp-visited-strip" aria-hidden="true">
              <div
                v-for="(run, rIdx) in seg.visitedRuns"
                :key="rIdx"
                class="lpb-kp-visited-cell"
                :class="{ 'is-visited': run.visited }"
                :style="{ flex: `${run.weight} 0 0%` }"
              />
            </div>
            <div
              class="lpb-kp-fill"
              :style="{ width: `${segmentFillPct(seg)}%` }"
              aria-hidden="true"
            />
          </div>

          <!-- D+C+E flush micro-capsule overlay (same 4px plane, zero flex jitter) -->
          <div class="lpb-cap-layer" aria-hidden="true">
            <div
              v-for="cap in capsules"
              :key="cap.id"
              class="lpb-flush-cap"
              :class="[
                cap.statusClass,
                {
                  'is-current': cap.isCurrent,
                  'is-hovered': hoveredCapsuleId === cap.id,
                },
              ]"
              :data-cap-id="cap.id"
              :data-cap-kind="cap.kind"
              :data-cap-state="cap.stateTag"
              :data-cap-visible="isCapsuleVisible(cap) ? 'true' : 'false'"
              :style="{ left: cap.styleLeft }"
            />
          </div>

          <div
            class="lpb-playhead"
            :style="{ left: playheadStyleLeft }"
            aria-hidden="true"
          />

          <div
            class="lpb-hover-pointers"
            :class="{ visible: Boolean(hoverHit) }"
            :style="{ left: `${hoverPointerLeft}px` }"
            aria-hidden="true"
          />
        </div>
      </div>

      <!-- Single-row bottom control bar -->
      <nav class="lpb-ctrl-row" aria-label="课件播放与分页控制">
        <div class="lpb-ctrl-left">
          <button
            type="button"
            class="lpb-ctrl-btn"
            aria-label="上一页"
            title="上一页"
            :disabled="loading || !effectiveHasPrev"
            @click="emit('turnPrev')"
          >
            <GameIcon name="skipBack" />
          </button>

          <button
            v-if="showAudioControls"
            type="button"
            class="lpb-ctrl-btn lpb-play-btn"
            :aria-label="effectiveAudio.playing ? '暂停讲解' : '播放讲解'"
            :title="effectiveAudio.playing ? '暂停讲解（空格）' : '播放讲解（空格）'"
            :disabled="!canToggleAudioPlay"
            @click="emit('togglePlay')"
          >
            <GameIcon :name="effectiveAudio.playing ? 'pause' : 'play'" />
          </button>

          <button
            type="button"
            class="lpb-ctrl-btn"
            aria-label="下一页"
            title="下一页"
            :disabled="loading || !effectiveHasNext"
            @click="emit('turnNext')"
          >
            <GameIcon name="skipForward" />
          </button>

          <span v-if="showAudioControls" class="lpb-clock">
            {{ clockText }}
          </span>

          <span
            v-if="showAudioControls"
            class="lpb-meta-sep"
            aria-hidden="true"
          >·</span>

          <!-- Clickable borderless page readout / compact numeric input -->
          <span class="lpb-page-jump-slot">
            <input
              v-if="editingPageJump"
              ref="pageJumpInputRef"
              v-model="pageJumpDraft"
              type="text"
              inputmode="numeric"
              class="lpb-page-jump-input"
              aria-label="输入页码跳转"
              @keydown.enter.prevent="commitPageJump('enter')"
              @keydown.escape.prevent.stop="cancelPageJump"
              @blur="commitPageJump('blur')"
            />
            <button
              v-else
              type="button"
              class="lpb-page-jump-pill"
              :aria-label="`当前位置：${pagePillAriaLabel}，点击输入页码跳转`"
              title="可点击输入跳页"
              @click="startPageJump"
            >
              <template v-if="summaryActive">总结</template>
              <template v-else-if="exerciseActive">随堂练</template>
              <template v-else-if="showAudioControls">
                <strong>{{ currentSlidePage }}</strong> / {{ totalDisplayLabel }}
              </template>
              <template v-else>
                第 <strong>{{ currentSlidePage }}</strong> / {{ totalDisplayLabel }} 页
              </template>
            </button>
          </span>

          <!-- Knowledge-point directory trigger (hidden automatically when 0 knowledge points) -->
          <div
            v-if="hasKnowledgePoints"
            ref="kpAnchorRef"
            class="lpb-popover-anchor lpb-kp-anchor"
            @keydown="onKpKeydown"
          >
            <button
              ref="kpTriggerRef"
              type="button"
              class="lpb-ctrl-btn lpb-kp-trigger"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'kp'"
              :title="currentKpLabel"
              @click.stop="toggleMenu('kp')"
            >
              <span class="lpb-kp-dot" aria-hidden="true" />
              <span class="lpb-kp-trigger-text">{{ currentKpLabel }}</span>
              <GameIcon name="chevron" class="lpb-kp-chevron" />
            </button>

            <div
              v-if="openMenu === 'kp'"
              class="lpb-up-popover lpb-kp-popover open"
              :style="{ left: `${kpPopoverLeft}px` }"
              role="menu"
              aria-label="知识点目录"
              @click.stop
            >
              <div class="lpb-kp-pop-header">
                <span>{{ kpChapterCount }} 知识点 · {{ slideCount }} 页</span>
                <span v-if="allExercises.length > 0">含全部随堂练习</span>
              </div>

              <div class="lpb-kp-pop-body">
                <div
                  v-for="chapter in directoryChapters"
                  :key="chapter.key"
                  class="lpb-kp-chapter-block"
                >
                  <div
                    class="lpb-kp-chapter-row"
                    :class="{ 'is-active': isChapterActive(chapter) }"
                  >
                    <button
                      type="button"
                      class="lpb-kp-chapter-main"
                      role="menuitem"
                      @click="onSelectChapter(chapter)"
                    >
                      <span class="lpb-kp-chapter-title">{{ chapter.title }}</span>
                      <span
                        class="lpb-kp-chapter-meta"
                        :class="{ 'is-done': chapter.allVisited }"
                      >
                        {{ chapter.metaLabel }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="lpb-kp-expand-btn"
                      :aria-expanded="expandedKpIds.has(chapter.key)"
                      :aria-label="`展开或折叠 ${chapter.title}`"
                      @click.stop="toggleChapterExpand(chapter.key)"
                    >
                      <GameIcon
                        name="chevron"
                        class="lpb-kp-expand-icon"
                        :class="{ 'is-expanded': expandedKpIds.has(chapter.key) }"
                      />
                    </button>
                  </div>

                  <div
                    v-if="expandedKpIds.has(chapter.key)"
                    class="lpb-kp-sub-list"
                  >
                    <button
                      v-for="slide in chapter.slides"
                      :key="`sub-slide-${slide.pageNo}`"
                      type="button"
                      class="lpb-kp-sub-row"
                      :class="{
                        'is-active':
                          !stageOverlayActive && currentSlidePage === slide.pageNo,
                      }"
                      role="menuitem"
                      @click="onSelectDirectorySlide(slide.pageNo)"
                    >
                      <span class="lpb-kp-chapter-title">
                        P{{ slide.pageNo }} {{ slide.title || `第 ${slide.pageNo} 页` }}
                      </span>
                      <span
                        class="lpb-kp-chapter-meta"
                        :class="{ 'is-done': slideReadStatus(slide.pageNo) === '已看' }"
                      >
                        {{ slideReadStatus(slide.pageNo) }}
                      </span>
                    </button>

                    <button
                      v-for="ex in chapter.exercises"
                      :key="`sub-ex-${ex.pageId}`"
                      type="button"
                      class="lpb-kp-sub-row is-exercise"
                      :class="{ 'is-active': activeFlowKey === ex.key }"
                      role="menuitem"
                      @click="onSelectDirectoryExercise(ex.pageId)"
                    >
                      <span class="lpb-kp-chapter-title lpb-kp-ex-label">
                        <GameIcon name="practice" class="lpb-kp-sub-icon" />
                        <span>{{ ex.title }}</span>
                      </span>
                      <span
                        class="lpb-kp-chapter-meta"
                        :class="{
                          'is-done': ex.progress.completed && ex.progress.all_correct,
                        }"
                      >
                        {{ exerciseShortStatus(ex) }}
                      </span>
                    </button>
                  </div>
                </div>

                <button
                  v-if="hasSummary"
                  type="button"
                  class="lpb-kp-summary-btn"
                  :class="{ 'is-active': summaryActive }"
                  role="menuitem"
                  @click="onSelectDirectorySummary"
                >
                  <GameIcon name="star" class="lpb-kp-sub-icon" />
                  <span>★ 本节总结</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="lpb-ctrl-right">
          <button v-if="reader && !stageOverlayActive && effectiveAudio.canPlay && effectiveAudio.currentLine && !effectiveAudio.audioError"
            class="lpb-ctrl-btn ask-current" type="button" title="引用当前讲解向助教提问"
            @click="reader.askCurrent()"><GameIcon name="sparkles" />问这句</button>
          <!-- Speed menu (hidden when no audio) -->
          <div v-if="showAudioControls" class="lpb-popover-anchor">
            <button
              type="button"
              class="lpb-ctrl-btn lpb-speed-btn"
              :class="{ 'is-active': effectiveAudio.speed !== 1 }"
              aria-label="讲解倍速"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'speed'"
              @click.stop="toggleMenu('speed')"
            >
              {{ speedButtonLabel }}
            </button>

            <div
              v-if="openMenu === 'speed'"
              class="lpb-up-popover lpb-speed-popover open"
              role="menu"
              aria-label="选择倍速"
              @click.stop
            >
              <button
                v-for="opt in LECTURE_SPEEDS"
                :key="opt"
                type="button"
                class="lpb-speed-opt"
                :class="{ 'is-active': Math.abs(effectiveAudio.speed - opt) < 0.01 }"
                role="menuitemradio"
                :aria-checked="Math.abs(effectiveAudio.speed - opt) < 0.01"
                @click="onSelectSpeed(opt)"
              >
                {{ formatSpeedOption(opt) }}
              </button>
            </div>
          </div>

          <!-- Subtitles toggle (hidden when no audio) -->
          <button
            v-if="showAudioControls"
            type="button"
            class="lpb-ctrl-btn lpb-sub-btn"
            :class="{ 'is-active': effectiveAudio.subtitlesVisible }"
            aria-label="字幕开关"
            :aria-pressed="effectiveAudio.subtitlesVisible"
            title="切换字幕显示"
            @click="emit('toggleSubtitles')"
          >
            字幕
          </button>

          <!-- Volume + upward vertical slider (hidden when no audio) -->
          <div
            v-if="showAudioControls"
            ref="volAnchorRef"
            class="lpb-popover-anchor lpb-vol-anchor"
            @pointerenter="onVolPointerEnter"
            @pointerleave="onVolPointerLeave"
            @focusin="onVolFocusIn"
            @focusout="onVolFocusOut"
            @keydown="onVolKeydown"
          >
            <button
              ref="volBtnRef"
              type="button"
              class="lpb-ctrl-btn lpb-vol-btn"
              :aria-label="effectiveVolume === 0 ? '取消静音' : '静音'"
              :aria-expanded="openMenu === 'vol'"
              :title="effectiveVolume === 0 ? '取消静音' : `音量 ${effectiveVolume}%（点击静音）`"
              @click.stop="onVolumeButtonClick"
            >
              <GameIcon :name="volumeIconName" />
            </button>

            <div
              v-if="openMenu === 'vol'"
              class="lpb-up-popover lpb-vol-popover open"
              @click.stop
            >
              <span class="lpb-vol-num">{{ effectiveVolume }}</span>
              <div
                ref="volRailRef"
                class="lpb-vol-rail"
                role="slider"
                tabindex="0"
                aria-label="讲解音量"
                aria-orientation="vertical"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="effectiveVolume"
                @pointerdown="onVolRailPointerDown"
                @pointermove="onVolRailPointerMove"
                @pointerup="onVolRailPointerUp"
                @pointercancel="onVolRailPointerUp"
                @keydown="onVolRailKeydown"
              >
                <div
                  class="lpb-vol-fill"
                  :style="{ height: `${effectiveVolume}%` }"
                />
                <div
                  class="lpb-vol-thumb"
                  :style="{ bottom: `${effectiveVolume}%` }"
                />
              </div>
            </div>
          </div>

          <!-- Widescreen mode (linked directly to useWorkspaceSidebar, hidden on compact/mobile) -->
          <button
            v-if="showWidescreenBtn"
            type="button"
            class="lpb-ctrl-btn lpb-wide-btn"
            :class="{ 'is-active': isWidescreen }"
            :aria-pressed="isWidescreen"
            :aria-label="isWidescreen ? '展开侧边栏（退出宽屏模式）' : '宽屏模式（收起侧边栏）'"
            :title="isWidescreen ? '展开右侧学习支持栏' : '宽屏模式（收起右侧栏）'"
            @click="toggleWidescreen"
          >
            <GameIcon :name="isWidescreen ? 'panelOpen' : 'wide'" />
          </button>

          <!-- Fullscreen reading button -->
          <button
            type="button"
            class="lpb-ctrl-btn lpb-full-btn"
            :class="{ 'is-active': isFullscreen }"
            :aria-pressed="isFullscreen"
            :aria-label="isFullscreen ? '退出全屏阅读' : '全屏阅读'"
            :title="isFullscreen ? '退出全屏阅读' : '全屏阅读'"
            @click="toggleFullscreen"
          >
            <GameIcon :name="isFullscreen ? 'minimize' : 'maximize'" />
          </button>
        </div>
      </nav>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { lectureStamp } from "../../shared/lectureTimeline";
import { useUiPreferences } from "../../shared/uiPreferences";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import {
  LECTURE_SPEEDS,
  createEmptyLectureState,
  type LectureAudioState,
} from "./LectureStage.vue";
import {
  resolveExerciseState,
  type FlowKey,
  type LessonFlowExerciseItem,
  type LessonFlowGroup,
  type LessonFlowItem,
  type LessonFlowSlideItem,
} from "./useLessonFlow";
import { useWorkspaceFullscreen } from "./workspaceFullscreen";
import { isSpaceKey, isSpaceShortcutBlocked } from "./playbackShortcut";
import "./lessonPlayerBar.css";

interface TrackSlideEntry {
  pageNo: number;
  title: string;
  knowledgePointId: number | null;
  knowledgePointTitle: string | null;
  weight: number;
  audioStart: number | null;
  audioSeconds: number;
  orderIndex: number;
}

interface TrackVisitedRun {
  visited: boolean;
  weight: number;
}

interface TrackSegment {
  index: number;
  key: string;
  knowledgePointId: number | null;
  title: string;
  slides: TrackSlideEntry[];
  firstPageNo: number;
  lastPageNo: number;
  firstOrder: number;
  lastOrder: number;
  weight: number;
  startWeight: number;
  visitedRuns: TrackVisitedRun[];
}

interface TrackCapsule {
  id: string;
  kind: "exercise" | "summary";
  statusClass: "is-done" | "is-pending" | "is-summary";
  stateTag: "done" | "pending" | "summary";
  isCurrent: boolean;
  afterPageNo: number;
  stackShiftPx: number;
  px: number | null;
  pct: number;
  styleLeft: string;
  exercise?: LessonFlowExerciseItem;
}

interface DirectoryChapter {
  key: string;
  knowledgePointId: number | null;
  title: string;
  firstPageNo: number | null;
  firstExerciseId: number | null;
  startPage: number | null;
  endPage: number | null;
  slides: TrackSlideEntry[];
  exercises: LessonFlowExerciseItem[];
  metaLabel: string;
  allVisited: boolean;
}

type HoverHit =
  | {
      kind: "slide";
      slide: TrackSlideEntry;
      ratioInPage: number;
      offsetSeconds?: number;
      segIdx: number;
      relX: number;
      trackWidth: number;
    }
  | {
      kind: "exercise";
      exercise: LessonFlowExerciseItem;
      capsule: TrackCapsule;
      relX: number;
      trackWidth: number;
      segIdx: -1;
    }
  | {
      kind: "summary";
      capsule: TrackCapsule;
      relX: number;
      trackWidth: number;
      segIdx: -1;
    };

const PREVIEW_CARD_WIDTH = 204;
const KP_POPOVER_MAX_WIDTH = 296;
const KP_POPOVER_GUTTER = 8;

const props = withDefaults(
  defineProps<{
    materialId?: number;
    title?: string;
    currentSlidePage: number;
    totalSlides: number;
    loading?: boolean;
    pageReady?: boolean;
    hasFlow?: boolean;
    flowGroups?: LessonFlowGroup[];
    flowItems?: LessonFlowItem[];
    activeFlowKey?: FlowKey;
    hasSummary?: boolean;
    exerciseActive?: boolean;
    summaryActive?: boolean;
    hasPrev?: boolean;
    hasNext?: boolean;
    visitedPages?: ReadonlySet<number>;
    hasServerReadEvidence?: boolean;
    audioState?: LectureAudioState;
    requestThumbnail?: (pageNo: number) => Promise<string | null>;
    getCachedThumbnail?: (pageNo: number) => string | null;
    compact?: boolean;
    allowWidescreen?: boolean;
    fullscreenTarget?: () => HTMLElement | undefined;
    positionAnchorId?: string;
  }>(),
  {
    materialId: undefined,
    title: "",
    loading: false,
    pageReady: true,
    hasFlow: false,
    flowGroups: undefined,
    flowItems: undefined,
    activeFlowKey: undefined,
    hasSummary: false,
    exerciseActive: false,
    summaryActive: false,
    hasPrev: false,
    hasNext: false,
    visitedPages: undefined,
    hasServerReadEvidence: false,
    audioState: undefined,
    requestThumbnail: undefined,
    getCachedThumbnail: undefined,
    compact: false,
    allowWidescreen: true,
    fullscreenTarget: undefined,
    positionAnchorId: "",
  },
);

const emit = defineEmits<{
  turnPrev: [];
  turnNext: [];
  selectSlide: [pageNo: number, offsetSeconds?: number];
  selectExercise: [pageId: number];
  selectSummary: [];
  togglePlay: [];
  setSpeed: [speed: number];
  setVolume: [volume: number];
  toggleMute: [];
  toggleSubtitles: [];
  fullscreenFallbackChange: [active: boolean];
  fullscreenChange: [active: boolean];
}>();

const preferences = useUiPreferences();
const sidebar = useWorkspaceSidebar();
const workspaceFullscreen = useWorkspaceFullscreen();

const rootRef = ref<HTMLElement>();
const shellRef = ref<HTMLElement>();
const trackWrapRef = ref<HTMLElement>();
const segTrackRef = ref<HTMLElement>();
const pageJumpInputRef = ref<HTMLInputElement>();
const kpAnchorRef = ref<HTMLElement>();
const kpTriggerRef = ref<HTMLButtonElement>();
const volAnchorRef = ref<HTMLElement>();
const volBtnRef = ref<HTMLButtonElement>();
const volRailRef = ref<HTMLElement>();

const openMenu = ref<"kp" | "speed" | "vol" | null>(null);
const kpPopoverLeft = ref(KP_POPOVER_GUTTER);
const expandedKpIds = ref<Set<string>>(new Set());
const editingPageJump = ref(false);
const pageJumpDraft = ref("");
let pageJumpInitialDraft = "";

const isTrackHovered = ref(false);
const isDraggingTrack = ref(false);
const isDraggingVol = ref(false);
const hoverHit = ref<HoverHit | null>(null);
const hoveredThumbUrl = ref<string | null>(null);
const hoveredThumbPageNo = ref<number | null>(null);
let thumbDebounceTimer: number | undefined;
let thumbRequestSeq = 0;
let volCloseTimer: number | undefined;
let suppressNextVolFocusOpen = false;

const nativeFullscreen = ref(false);
const fallbackFullscreen = ref(false);
const isFullscreen = computed(() =>
  workspaceFullscreen
    ? workspaceFullscreen.isFullscreen.value
    : nativeFullscreen.value || fallbackFullscreen.value,
);
watch(isFullscreen, (active) => {
  if (!workspaceFullscreen) {
    emit("fullscreenChange", active);
  }
});

const trackWidth = ref(0);
const segRects = ref<Array<{ left: number; width: number }>>([]);
let trackResizeObserver: ResizeObserver | undefined;

import { useLessonReader } from "./lessonReader";
const reader = useLessonReader();
const effectiveAudio = computed<LectureAudioState>(
  () => props.audioState ?? createEmptyLectureState(),
);

const stageOverlayActive = computed(
  () => Boolean(props.exerciseActive || props.summaryActive),
);

const showAudioControls = computed(() => effectiveAudio.value.hasPlayableAudio);

const canToggleAudioPlay = computed(
  () =>
    showAudioControls.value &&
    !stageOverlayActive.value &&
    effectiveAudio.value.canPlay &&
    effectiveAudio.value.hasClip &&
    props.pageReady !== false,
);

const showSubtitleRow = computed(() => {
  if (stageOverlayActive.value) return false;
  if (effectiveAudio.value.audioError) return true;
  return showAudioControls.value && effectiveAudio.value.subtitlesVisible;
});

const hasKnowledgePoints = computed(() =>
  Boolean(
    props.flowGroups?.some((group) => group.knowledgePointId !== null) ||
      rawSlideItems.value.some((slide) => slide.knowledgePointId !== null) ||
      allExercises.value.some((ex) => ex.knowledgePointId !== null),
  ),
);

const timelineByPage = computed(() => {
  const map = new Map<number, { start: number; seconds: number }>();
  for (const seg of effectiveAudio.value.timeline) {
    map.set(seg.pageNo, { start: seg.start, seconds: seg.seconds });
  }
  return map;
});

const hasAudioWeights = computed(
  () => showAudioControls.value && effectiveAudio.value.timeline.length > 0,
);

const fallbackSilentWeight = computed(() => {
  const timeline = effectiveAudio.value.timeline;
  if (!timeline.length) return 1;
  const avg =
    timeline.reduce((sum, item) => sum + item.seconds, 0) / timeline.length;
  return Math.max(4, Math.min(8, Math.round(avg * 0.35) || 6));
});

function slideWeight(pageNo: number): number {
  if (!hasAudioWeights.value) return 1;
  const seg = timelineByPage.value.get(pageNo);
  if (seg && seg.seconds > 0) return Math.max(1, seg.seconds);
  return fallbackSilentWeight.value;
}

const rawSlideItems = computed<LessonFlowSlideItem[]>(() => {
  if (props.flowItems?.length) {
    return props.flowItems.filter(
      (item): item is LessonFlowSlideItem => item.kind === "slide",
    );
  }
  if (props.flowGroups?.length) {
    return props.flowGroups.flatMap((group) =>
      group.items.filter(
        (item): item is LessonFlowSlideItem => item.kind === "slide",
      ),
    );
  }
  const total = Math.max(1, props.totalSlides || 1);
  const list: LessonFlowSlideItem[] = [];
  for (let pageNo = 1; pageNo <= total; pageNo += 1) {
    list.push({
      key: `slide:${pageNo}`,
      kind: "slide",
      pageNo,
      pageIndex: pageNo - 1,
      title: `第 ${pageNo} 页`,
      knowledgePointId: null,
      knowledgePointTitle: null,
      sectionTitle: null,
    });
  }
  return list;
});

const allExercises = computed<LessonFlowExerciseItem[]>(() => {
  if (props.flowItems?.length) {
    return props.flowItems.filter(
      (item): item is LessonFlowExerciseItem => item.kind === "exercise",
    );
  }
  if (props.flowGroups?.length) {
    return props.flowGroups.flatMap((group) =>
      group.items.filter(
        (item): item is LessonFlowExerciseItem => item.kind === "exercise",
      ),
    );
  }
  return [];
});

const allSlides = computed<TrackSlideEntry[]>(() =>
  rawSlideItems.value.map((slide, orderIndex) => {
    const timelineEntry = timelineByPage.value.get(slide.pageNo);
    return {
      pageNo: slide.pageNo,
      title: slide.title,
      knowledgePointId: slide.knowledgePointId,
      knowledgePointTitle: slide.knowledgePointTitle,
      weight: slideWeight(slide.pageNo),
      audioStart: timelineEntry ? timelineEntry.start : null,
      audioSeconds: timelineEntry ? timelineEntry.seconds : 0,
      orderIndex,
    };
  }),
);

const slideByPageNo = computed(() => {
  const map = new Map<number, TrackSlideEntry>();
  for (const slide of allSlides.value) {
    map.set(slide.pageNo, slide);
  }
  return map;
});

const slideCount = computed(() =>
  Math.max(allSlides.value.length, props.totalSlides || 1),
);

const totalDisplayLabel = computed(() =>
  props.loading ? "…" : String(Math.max(1, props.totalSlides || allSlides.value.length)),
);

const minSlidePageNo = computed(() => allSlides.value[0]?.pageNo ?? 1);
const maxSlidePageNo = computed(
  () => allSlides.value.at(-1)?.pageNo ?? Math.max(1, props.totalSlides || 1),
);

function buildVisitedRuns(slides: TrackSlideEntry[]): TrackVisitedRun[] {
  const visitedSet = props.hasServerReadEvidence
    ? props.visitedPages
    : undefined;
  const runs: TrackVisitedRun[] = [];
  for (const slide of slides) {
    const visited = Boolean(visitedSet?.has(slide.pageNo));
    const prev = runs.at(-1);
    if (prev && prev.visited === visited) {
      prev.weight += slide.weight;
    } else {
      runs.push({ visited, weight: slide.weight });
    }
  }
  return runs;
}

const trackSegments = computed<TrackSegment[]>(() => {
  const slides = allSlides.value;
  if (!slides.length) return [];

  if (!hasKnowledgePoints.value) {
    const totalW = slides.reduce((sum, s) => sum + s.weight, 0);
    return [
      {
        index: 0,
        key: "all",
        knowledgePointId: null,
        title: "",
        slides,
        firstPageNo: slides[0]!.pageNo,
        lastPageNo: slides.at(-1)!.pageNo,
        firstOrder: slides[0]!.orderIndex,
        lastOrder: slides.at(-1)!.orderIndex,
        weight: totalW,
        startWeight: 0,
        visitedRuns: buildVisitedRuns(slides),
      },
    ];
  }

  const segments: TrackSegment[] = [];
  let seenKnowledgePoint = false;
  let cursorWeight = 0;
  let lastKnowledgePointIndex = -1;
  for (let i = slides.length - 1; i >= 0; i--) {
    if (slides[i]!.knowledgePointId !== null) {
      lastKnowledgePointIndex = i;
      break;
    }
  }

  for (let idx = 0; idx < slides.length; idx++) {
    const slide = slides[idx]!;
    let groupKey: string;
    let groupTitle: string;
    if (slide.knowledgePointId !== null) {
      seenKnowledgePoint = true;
      groupKey = `kp:${slide.knowledgePointId}`;
      groupTitle =
        slide.knowledgePointTitle || `知识点 ${slide.knowledgePointId}`;
    } else if (!seenKnowledgePoint) {
      groupKey = "unassigned:intro";
      groupTitle = "导言 / 课件页";
    } else if (idx < lastKnowledgePointIndex) {
      groupKey = "unassigned:transition";
      groupTitle = "章节过渡";
    } else {
      groupKey = "unassigned:outro";
      groupTitle = "小结 / 结语";
    }

    const previous = segments.at(-1);
    if (previous && previous.key.startsWith(`${groupKey}#`)) {
      previous.slides.push(slide);
      previous.lastPageNo = slide.pageNo;
      previous.lastOrder = slide.orderIndex;
      previous.weight += slide.weight;
      cursorWeight += slide.weight;
    } else {
      segments.push({
        index: segments.length,
        key: `${groupKey}#${segments.length}`,
        knowledgePointId: slide.knowledgePointId,
        title: groupTitle,
        slides: [slide],
        firstPageNo: slide.pageNo,
        lastPageNo: slide.pageNo,
        firstOrder: slide.orderIndex,
        lastOrder: slide.orderIndex,
        weight: slide.weight,
        startWeight: cursorWeight,
        visitedRuns: [],
      });
      cursorWeight += slide.weight;
    }
  }

  for (const seg of segments) {
    seg.visitedRuns = buildVisitedRuns(seg.slides);
  }

  return segments;
});

const totalTrackWeight = computed(() =>
  trackSegments.value.reduce((sum, seg) => sum + seg.weight, 0),
);

const activeExercise = computed<LessonFlowExerciseItem | null>(() => {
  if (!props.exerciseActive) return null;
  return (
    allExercises.value.find((item) => item.key === props.activeFlowKey) ?? null
  );
});

const activePositionAnchor = computed(() => {
  if (props.summaryActive) {
    const last = allSlides.value.at(-1);
    return {
      pageNo: last?.pageNo ?? props.currentSlidePage,
      orderIndex: last?.orderIndex ?? Math.max(0, allSlides.value.length - 1),
      fracInPage: 1,
    };
  }
  if (activeExercise.value) {
    const targetSlide = findAnchorSlideForPage(activeExercise.value.afterPageNo);
    return {
      pageNo: targetSlide?.pageNo ?? activeExercise.value.afterPageNo,
      orderIndex: targetSlide?.orderIndex ?? 0,
      fracInPage: 1,
    };
  }
  const slide = slideByPageNo.value.get(props.currentSlidePage);
  const audioDur =
    slide?.audioSeconds ||
    (effectiveAudio.value.canPlay ? effectiveAudio.value.pageDuration : 0);
  const fracInPage =
    showAudioControls.value && effectiveAudio.value.canPlay && audioDur > 0
      ? Math.max(0, Math.min(1, effectiveAudio.value.positionInPage / audioDur))
      : 1;
  return {
    pageNo: slide?.pageNo ?? props.currentSlidePage,
    orderIndex: slide?.orderIndex ?? 0,
    fracInPage,
  };
});

function findAnchorSlideForPage(pageNo: number): TrackSlideEntry | undefined {
  const direct = slideByPageNo.value.get(pageNo);
  if (direct) return direct;
  const slides = allSlides.value;
  if (!slides.length) return undefined;
  let fallback = slides[0]!;
  for (const slide of slides) {
    if (slide.pageNo <= pageNo) fallback = slide;
    else break;
  }
  return fallback;
}

const dragPreviewAnchor = computed(() => {
  if (!isDraggingTrack.value || !hoverHit.value) return null;
  const hit = hoverHit.value;
  if (hit.kind === "summary") {
    const last = allSlides.value.at(-1);
    return {
      pageNo: last?.pageNo ?? props.currentSlidePage,
      orderIndex: last?.orderIndex ?? Math.max(0, allSlides.value.length - 1),
      fracInPage: 1,
      isSummary: true,
    };
  }
  if (hit.kind === "exercise") {
    const targetSlide = findAnchorSlideForPage(hit.exercise.afterPageNo);
    return {
      pageNo: targetSlide?.pageNo ?? hit.exercise.afterPageNo,
      orderIndex: targetSlide?.orderIndex ?? 0,
      fracInPage: 1,
      isSummary: false,
    };
  }
  return {
    pageNo: hit.slide.pageNo,
    orderIndex: hit.slide.orderIndex,
    fracInPage: hit.ratioInPage,
    isSummary: false,
  };
});

function isSegmentCurrent(seg: TrackSegment): boolean {
  if (stageOverlayActive.value) return false;
  const curOrder = activePositionAnchor.value.orderIndex;
  return curOrder >= seg.firstOrder && curOrder <= seg.lastOrder;
}

function segmentFillPct(seg: TrackSegment): number {
  const preview = dragPreviewAnchor.value;
  if (preview) {
    if (preview.isSummary) return 100;
    if (preview.orderIndex > seg.lastOrder) return 100;
    if (preview.orderIndex < seg.firstOrder) return 0;
    let filledWeight = 0;
    for (const slide of seg.slides) {
      if (slide.orderIndex < preview.orderIndex) {
        filledWeight += slide.weight;
      } else if (slide.orderIndex === preview.orderIndex) {
        filledWeight += slide.weight * preview.fracInPage;
        break;
      }
    }
    return seg.weight > 0 ? Math.min(100, (filledWeight / seg.weight) * 100) : 0;
  }
  if (props.summaryActive) return 100;
  const anchor = activePositionAnchor.value;
  if (anchor.orderIndex > seg.lastOrder) return 100;
  if (anchor.orderIndex < seg.firstOrder) return 0;
  let filledWeight = 0;
  for (const slide of seg.slides) {
    if (slide.orderIndex < anchor.orderIndex) {
      filledWeight += slide.weight;
    } else if (slide.orderIndex === anchor.orderIndex) {
      filledWeight += slide.weight * anchor.fracInPage;
      break;
    }
  }
  return seg.weight > 0 ? Math.min(100, (filledWeight / seg.weight) * 100) : 0;
}

function resolvePagePosition(
  pageNo: number,
  ratioInPage: number,
  rects: Array<{ left: number; width: number }> = segRects.value,
  measuredTrackWidth: number = trackWidth.value,
): { px: number | null; pct: number } {
  const anchor = findAnchorSlideForPage(pageNo);
  const segs = trackSegments.value;
  if (!anchor || !segs.length) {
    return { px: measuredTrackWidth > 0 ? 0 : null, pct: 0 };
  }

  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]!;
    const idx = seg.slides.findIndex((s) => s.pageNo === anchor.pageNo);
    if (idx < 0) continue;
    let beforeWeight = 0;
    let pageWeight = 0;
    for (let j = 0; j < seg.slides.length; j += 1) {
      if (j < idx) beforeWeight += seg.slides[j]!.weight;
      else if (j === idx) pageWeight = seg.slides[j]!.weight;
    }
    const fracInSeg =
      seg.weight > 0
        ? Math.max(
            0,
            Math.min(1, (beforeWeight + pageWeight * ratioInPage) / seg.weight),
          )
        : 0;
    const pct =
      totalTrackWeight.value > 0
        ? ((seg.startWeight + seg.weight * fracInSeg) / totalTrackWeight.value) *
          100
        : 0;
    const rect = rects[i];
    const px =
      measuredTrackWidth > 0 && rect && rect.width > 0
        ? rect.left + rect.width * fracInSeg
        : null;
    return { px, pct };
  }

  return { px: measuredTrackWidth > 0 ? 0 : null, pct: 0 };
}

const capsules = computed<TrackCapsule[]>(() => {
  const list: TrackCapsule[] = [];
  const groupedCount = new Map<number, number>();
  for (const ex of allExercises.value) {
    groupedCount.set(ex.afterPageNo, (groupedCount.get(ex.afterPageNo) ?? 0) + 1);
  }
  const seenAtPage = new Map<number, number>();

  for (const ex of allExercises.value) {
    const pos = resolvePagePosition(ex.afterPageNo, 1);
    const totalAtPage = groupedCount.get(ex.afterPageNo) ?? 1;
    const idxAtPage = seenAtPage.get(ex.afterPageNo) ?? 0;
    seenAtPage.set(ex.afterPageNo, idxAtPage + 1);
    const stackShiftPx = (totalAtPage - 1 - idxAtPage) * 9;

    const statusClass: TrackCapsule["statusClass"] = ex.progress.completed
      ? "is-done"
      : "is-pending";
    const stateTag: TrackCapsule["stateTag"] = ex.progress.completed
      ? "done"
      : "pending";
    const px =
      pos.px !== null ? Math.max(4, pos.px - 2 - stackShiftPx) : null;
    const pct = Math.max(0, Math.min(100, pos.pct));

    list.push({
      id: ex.key,
      kind: "exercise",
      statusClass,
      stateTag,
      isCurrent: props.activeFlowKey === ex.key,
      afterPageNo: ex.afterPageNo,
      stackShiftPx,
      px,
      pct,
      styleLeft: px !== null ? `${px}px` : `${pct}%`,
      exercise: ex,
    });
  }

  if (props.hasSummary) {
    const lastSlide = allSlides.value.at(-1);
    const pos = lastSlide
      ? resolvePagePosition(lastSlide.pageNo, 1)
      : { px: trackWidth.value > 0 ? trackWidth.value : null, pct: 100 };
    const px =
      pos.px !== null
        ? Math.min(Math.max(4, trackWidth.value - 3), pos.px)
        : null;
    list.push({
      id: "summary",
      kind: "summary",
      statusClass: "is-summary",
      stateTag: "summary",
      isCurrent: Boolean(props.summaryActive),
      afterPageNo: lastSlide?.pageNo ?? maxSlidePageNo.value,
      stackShiftPx: 0,
      px,
      pct: 100,
      styleLeft: px !== null ? `${px}px` : "100%",
    });
  }

  return list;
});

const hoveredCapsuleId = computed(() =>
  hoverHit.value && hoverHit.value.kind !== "slide"
    ? hoverHit.value.capsule.id
    : null,
);

function isCapsuleVisible(cap: TrackCapsule): boolean {
  if (cap.isCurrent || hoveredCapsuleId.value === cap.id) return true;
  if (cap.stateTag === "done") return false;
  return isTrackHovered.value || isDraggingTrack.value;
}

const playheadStyleLeft = computed(() => {
  if (isDraggingTrack.value && hoverHit.value) {
    const hit = hoverHit.value;
    if (hit.trackWidth > 0) return `${hit.relX}px`;
    if (hit.kind === "slide") {
      const pos = resolvePagePosition(hit.slide.pageNo, hit.ratioInPage);
      return pos.px !== null ? `${pos.px}px` : `${pos.pct}%`;
    }
    return hit.capsule.styleLeft;
  }
  if (props.summaryActive) {
    const summaryCap = capsules.value.find((c) => c.kind === "summary");
    if (summaryCap) return summaryCap.styleLeft;
    return "100%";
  }
  if (activeExercise.value) {
    const exCap = capsules.value.find((c) => c.id === activeExercise.value?.key);
    if (exCap) return exCap.styleLeft;
  }
  const anchor = activePositionAnchor.value;
  const pos = resolvePagePosition(anchor.pageNo, anchor.fracInPage);
  return pos.px !== null ? `${pos.px}px` : `${pos.pct}%`;
});

const hoverPointerLeft = computed(() => hoverHit.value?.relX ?? 0);

const previewCardLeft = computed(() => {
  const hit = hoverHit.value;
  if (!hit) return 8;
  const wrapWidth =
    trackWrapRef.value?.getBoundingClientRect().width ||
    hit.trackWidth + 24 ||
    PREVIEW_CARD_WIDTH + 16;
  // Convert track-relative x into wrap-relative x (track has 12px left padding inside wrap).
  const wrapRelX = hit.relX + 12;
  const maxLeft = Math.max(8, wrapWidth - PREVIEW_CARD_WIDTH - 8);
  return Math.max(8, Math.min(maxLeft, wrapRelX - PREVIEW_CARD_WIDTH / 2));
});

const previewStampText = computed(() => {
  const hit = hoverHit.value;
  if (!hit) return "";
  if (hit.kind === "summary") return "★ 本节复盘";
  if (hit.kind === "exercise") {
    return `第 ${hit.exercise.afterPageNo} 页后 · ${hit.exercise.progress.total_questions} 题`;
  }
  const s = hit.slide;
  if (showAudioControls.value && s.audioStart !== null && s.audioSeconds > 0) {
    const t = s.audioStart + s.audioSeconds * hit.ratioInPage;
    return `${lectureStamp(t)} · 第 ${s.pageNo} 页`;
  }
  return `第 ${s.pageNo} / ${slideCount.value} 页`;
});

const previewTitleText = computed(() => {
  const hit = hoverHit.value;
  if (!hit) return "";
  if (hit.kind === "summary") return "本节总结与薄弱点";
  if (hit.kind === "exercise") return hit.exercise.title;
  return hit.slide.title || `第 ${hit.slide.pageNo} 页`;
});

function slideReadStatus(pageNo: number): "已看" | "未看" | "待同步" {
  if (!props.hasServerReadEvidence) return "待同步";
  return props.visitedPages?.has(pageNo) ? "已看" : "未看";
}

function exerciseShortStatus(ex: LessonFlowExerciseItem): string {
  if (ex.progress.completed) {
    return ex.progress.all_correct ? "已掌握" : "待重做";
  }
  return "随堂练";
}

function exercisePreviewBanner(ex: LessonFlowExerciseItem): string {
  if (ex.progress.completed) {
    return ex.progress.all_correct
      ? "✓ 已掌握 · 轨道已消噪"
      : "已提交 · 含错题待重做";
  }
  return "随堂巩固练习";
}

const previewStatusText = computed(() => {
  const hit = hoverHit.value;
  if (!hit) return "";
  if (hit.kind === "summary") return "总结";
  if (hit.kind === "exercise") return exerciseShortStatus(hit.exercise);
  return slideReadStatus(hit.slide.pageNo);
});

const previewStatusTone = computed(() => {
  const hit = hoverHit.value;
  if (!hit) return "";
  if (hit.kind === "summary") return "is-done";
  if (hit.kind === "exercise") {
    if (hit.exercise.progress.completed && hit.exercise.progress.all_correct) {
      return "is-done";
    }
    return "is-req";
  }
  return slideReadStatus(hit.slide.pageNo) === "已看" ? "is-done" : "";
});

const previewKpText = computed(() => {
  if (!hasKnowledgePoints.value) return "";
  const hit = hoverHit.value;
  if (!hit || hit.kind === "summary") return "";
  if (hit.kind === "exercise") {
    return hit.exercise.knowledgePointTitle
      ? `知识点 · ${hit.exercise.knowledgePointTitle}`
      : "";
  }
  return hit.slide.knowledgePointTitle
    ? `知识点 · ${hit.slide.knowledgePointTitle}`
    : "";
});

const directoryChapters = computed<DirectoryChapter[]>(() => {
  if (!hasKnowledgePoints.value) return [];
  const chapters: DirectoryChapter[] = trackSegments.value.map((seg) => {
    const startPage = seg.firstPageNo;
    const endPage = seg.lastPageNo;
    const rangeLabel =
      startPage === endPage ? `P${startPage}` : `P${startPage}-P${endPage}`;
    const visitedCount = props.hasServerReadEvidence
      ? seg.slides.filter((s) => props.visitedPages?.has(s.pageNo)).length
      : 0;
    const metaLabel = props.hasServerReadEvidence
      ? `${rangeLabel} · 已看 ${visitedCount}/${seg.slides.length}`
      : rangeLabel;
    const allVisited =
      Boolean(props.hasServerReadEvidence) &&
      seg.slides.length > 0 &&
      visitedCount === seg.slides.length;

    return {
      key: seg.key,
      knowledgePointId: seg.knowledgePointId,
      title: seg.title || "导言 / 课件页",
      firstPageNo: startPage,
      firstExerciseId: null,
      startPage,
      endPage,
      slides: seg.slides,
      exercises: [],
      metaLabel,
      allVisited,
    };
  });

  const standaloneByKey = new Map<
    string,
    { chapter: DirectoryChapter; afterChapterIndex: number }
  >();

  for (const ex of allExercises.value) {
    const anchorChapterIdx = chapters.findIndex((c) =>
      c.slides.some((s) => s.pageNo === ex.afterPageNo),
    );
    const fallbackAnchorIdx =
      anchorChapterIdx >= 0
        ? anchorChapterIdx
        : chapters.reduce(
            (best, c, idx) =>
              c.startPage !== null && c.startPage <= ex.afterPageNo ? idx : best,
            -1,
          );

    if (ex.knowledgePointId !== null) {
      const matchingSlideChapters = chapters.filter(
        (c) => c.knowledgePointId === ex.knowledgePointId,
      );
      if (matchingSlideChapters.length > 0) {
        let target = matchingSlideChapters[0]!;
        for (const candidate of matchingSlideChapters) {
          if (
            candidate.startPage !== null &&
            candidate.startPage <= ex.afterPageNo
          ) {
            target = candidate;
          }
        }
        target.exercises.push(ex);
        continue;
      }

      const standaloneKey = `kp:${ex.knowledgePointId}#ex`;
      let entry = standaloneByKey.get(standaloneKey);
      if (!entry) {
        entry = {
          afterChapterIndex: fallbackAnchorIdx,
          chapter: {
            key: standaloneKey,
            knowledgePointId: ex.knowledgePointId,
            title: ex.knowledgePointTitle || `知识点 ${ex.knowledgePointId}`,
            firstPageNo: null,
            firstExerciseId: ex.pageId,
            startPage: null,
            endPage: null,
            slides: [],
            exercises: [],
            metaLabel: "",
            allVisited: false,
          },
        };
        standaloneByKey.set(standaloneKey, entry);
      }
      entry.chapter.exercises.push(ex);
      continue;
    }

    const anchorChapter =
      fallbackAnchorIdx >= 0 ? chapters[fallbackAnchorIdx] : undefined;
    if (anchorChapter && anchorChapter.knowledgePointId === null) {
      anchorChapter.exercises.push(ex);
      continue;
    }

    const standaloneKey = `unassigned:exercise#${fallbackAnchorIdx}`;
    let entry = standaloneByKey.get(standaloneKey);
    if (!entry) {
      entry = {
        afterChapterIndex: fallbackAnchorIdx,
        chapter: {
          key: standaloneKey,
          knowledgePointId: null,
          title: ex.title || "随堂练习",
          firstPageNo: null,
          firstExerciseId: ex.pageId,
          startPage: null,
          endPage: null,
          slides: [],
          exercises: [],
          metaLabel: "",
          allVisited: false,
        },
      };
      standaloneByKey.set(standaloneKey, entry);
    }
    entry.chapter.exercises.push(ex);
  }

  if (standaloneByKey.size === 0) {
    return chapters;
  }

  const standaloneEntries = Array.from(standaloneByKey.values());
  for (const entry of standaloneEntries) {
    const ch = entry.chapter;
    ch.allVisited =
      ch.exercises.length > 0 &&
      ch.exercises.every(
        (item) => item.progress.completed && item.progress.all_correct,
      );
    if (ch.exercises.length === 1) {
      const only = ch.exercises[0]!;
      ch.metaLabel = `P${only.afterPageNo} 后 · ${exerciseShortStatus(only)}`;
    } else {
      ch.metaLabel = `随堂练习 · ${ch.exercises.length} 组`;
    }
  }

  const merged: DirectoryChapter[] = [];
  for (const entry of standaloneEntries) {
    if (entry.afterChapterIndex < 0) {
      merged.push(entry.chapter);
    }
  }
  chapters.forEach((chapter, idx) => {
    merged.push(chapter);
    for (const entry of standaloneEntries) {
      if (entry.afterChapterIndex === idx) {
        merged.push(entry.chapter);
      }
    }
  });
  return merged;
});

const kpChapterCount = computed(() => {
  const realIds = new Set(
    directoryChapters.value
      .map((c) => c.knowledgePointId)
      .filter((id): id is number => id !== null),
  );
  return realIds.size || directoryChapters.value.length;
});

const currentKpLabel = computed(() => {
  if (props.summaryActive) return "本节总结";
  if (activeExercise.value) {
    return (
      activeExercise.value.knowledgePointTitle ||
      activeExercise.value.title ||
      "随堂练习"
    );
  }
  const activeSlide = slideByPageNo.value.get(props.currentSlidePage);
  if (activeSlide?.knowledgePointTitle) return activeSlide.knowledgePointTitle;
  const activeSeg = trackSegments.value.find((seg) => isSegmentCurrent(seg));
  return activeSeg?.title || "知识点";
});

function isChapterActive(chapter: DirectoryChapter): boolean {
  if (props.summaryActive) return false;
  if (activeExercise.value) {
    return chapter.exercises.some((ex) => ex.key === activeExercise.value?.key);
  }
  return chapter.slides.some((s) => s.pageNo === props.currentSlidePage);
}

const clockText = computed(() =>
  effectiveAudio.value.timeline.length > 0
    ? `${lectureStamp(effectiveAudio.value.globalPosition)} / ${lectureStamp(effectiveAudio.value.totalDuration)}`
    : "时长待加载",
);

const effectiveHasPrev = computed(() =>
  props.hasFlow ? props.hasPrev : props.currentSlidePage > minSlidePageNo.value,
);

const effectiveHasNext = computed(() =>
  props.hasFlow ? props.hasNext : props.currentSlidePage < maxSlidePageNo.value,
);

const pagePillAriaLabel = computed(() => {
  if (props.summaryActive) return "本节总结";
  if (props.exerciseActive) return "随堂练习";
  return `第 ${props.currentSlidePage} / ${totalDisplayLabel.value} 页`;
});

const srPositionText = computed(() => {
  const parts: string[] = [];
  if (props.title) parts.push(props.title);
  if (props.summaryActive) {
    parts.push("本节总结");
  } else if (activeExercise.value) {
    const exState = resolveExerciseState(activeExercise.value.progress);
    const stateNote =
      exState === "in_progress"
        ? "（作答中）"
        : !activeExercise.value.progress.completed
          ? "（未完成）"
          : "";
    parts.push("随堂练习");
    if (activeExercise.value.knowledgePointTitle) {
      parts.push(activeExercise.value.knowledgePointTitle);
    }
    parts.push(
      `${activeExercise.value.progress.answered_questions}/${activeExercise.value.progress.total_questions} 题${stateNote}`,
    );
  } else {
    const activeSlide = slideByPageNo.value.get(props.currentSlidePage);
    if (activeSlide?.knowledgePointTitle) {
      parts.push(activeSlide.knowledgePointTitle);
    }
    parts.push(`第 ${props.currentSlidePage} / ${totalDisplayLabel.value} 页`);
  }
  return parts.join(" · ");
});

const sliderMax = computed(() =>
  Math.max(1, props.flowItems?.length || allSlides.value.length),
);

const sliderNow = computed(() => {
  if (props.flowItems?.length && props.activeFlowKey) {
    const idx = props.flowItems.findIndex(
      (item) => item.key === props.activeFlowKey,
    );
    if (idx >= 0) return idx + 1;
  }
  return Math.min(sliderMax.value, Math.max(1, activePositionAnchor.value.orderIndex + 1));
});

const sliderValueText = computed(() => srPositionText.value);

function formatSpeedOption(value: number): string {
  return Number.isInteger(value) ? `${value}.0×` : `${value}×`;
}

const speedButtonLabel = computed(() =>
  Math.abs(effectiveAudio.value.speed - 1) < 0.01
    ? "倍速"
    : `${effectiveAudio.value.speed}×`,
);

const effectiveVolume = computed(() =>
  effectiveAudio.value.muted ? 0 : effectiveAudio.value.volume,
);

const volumeIconName = computed<"volumeMute" | "volumeLow" | "volume">(() => {
  if (effectiveVolume.value <= 0) return "volumeMute";
  if (effectiveVolume.value < 50) return "volumeLow";
  return "volume";
});

const isWidescreen = computed(() => sidebar.collapsed.value);
const showWidescreenBtn = computed(
  () => props.allowWidescreen && !props.compact,
);

const hasActiveEscapeLayer = computed(
  () =>
    openMenu.value !== null ||
    editingPageJump.value ||
    (!workspaceFullscreen && isFullscreen.value),
);

function updateKpPopoverPosition() {
  const shell = shellRef.value;
  if (!shell) {
    kpPopoverLeft.value = KP_POPOVER_GUTTER;
    return;
  }
  const shellRect = shell.getBoundingClientRect();
  if (shellRect.width <= 0) {
    kpPopoverLeft.value = KP_POPOVER_GUTTER;
    return;
  }
  const maxAvailable = Math.max(0, shellRect.width - KP_POPOVER_GUTTER * 2);
  const popoverWidth = Math.min(KP_POPOVER_MAX_WIDTH, maxAvailable);
  const maxLeft = Math.max(
    KP_POPOVER_GUTTER,
    shellRect.width - popoverWidth - KP_POPOVER_GUTTER,
  );
  const trigger = kpTriggerRef.value;
  if (!trigger) {
    kpPopoverLeft.value = KP_POPOVER_GUTTER;
    return;
  }
  const triggerRect = trigger.getBoundingClientRect();
  const desiredLeft = triggerRect.left - shellRect.left;
  kpPopoverLeft.value = Math.max(
    KP_POPOVER_GUTTER,
    Math.min(maxLeft, desiredLeft),
  );
}

function measureTrack() {
  const trackEl = segTrackRef.value;
  if (!trackEl) return;
  const tr = trackEl.getBoundingClientRect();
  if (tr.width <= 0) {
    trackWidth.value = 0;
    segRects.value = [];
    if (openMenu.value === "kp") updateKpPopoverPosition();
    return;
  }
  const segEls = Array.from(
    trackEl.querySelectorAll<HTMLElement>(".lpb-kp-seg"),
  );
  const measured = segEls.map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left - tr.left, width: r.width };
  });
  trackWidth.value = tr.width;
  segRects.value = measured;
  if (openMenu.value === "kp") updateKpPopoverPosition();
}

function hitTestTrack(clientX: number): HoverHit | null {
  const trackEl = segTrackRef.value;
  const segs = trackSegments.value;
  if (!trackEl || !segs.length) return null;

  const tr = trackEl.getBoundingClientRect();
  const wrapRect = trackWrapRef.value?.getBoundingClientRect();
  const effectiveLeft = tr.width > 0 ? tr.left : (wrapRect?.left ?? 0) + 12;
  const effectiveWidth =
    tr.width > 0 ? tr.width : Math.max(0, (wrapRect?.width ?? 0) - 24);
  const relX =
    effectiveWidth > 0
      ? Math.max(0, Math.min(effectiveWidth, clientX - effectiveLeft))
      : 0;

  const segEls = Array.from(
    trackEl.querySelectorAll<HTMLElement>(".lpb-kp-seg"),
  );
  const freshRects = segEls.map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left - effectiveLeft, width: r.width };
  });
  const hasMeasuredSegs =
    effectiveWidth > 0 &&
    freshRects.length === segs.length &&
    freshRects.every((r) => r.width > 0);

  // Check D+C+E micro-capsules first (wider ±5.2px for pending/required/summary, narrow ±2.5px for denoised done).
  if (effectiveWidth > 0) {
    let bestCap: TrackCapsule | null = null;
    let bestCapX = 0;
    let bestDist = Infinity;
    for (const cap of capsules.value) {
      const capX =
        hasMeasuredSegs
          ? (resolvePagePosition(cap.afterPageNo, 1, freshRects, effectiveWidth).px ??
              (effectiveWidth * cap.pct) / 100)
          : (effectiveWidth * cap.pct) / 100;
      const adjustedCapX =
        cap.kind === "summary"
          ? Math.min(Math.max(4, effectiveWidth - 3), capX)
          : Math.max(4, capX - 2 - cap.stackShiftPx);
      const snapLimit = cap.stateTag === "done" ? 2.5 : 5.2;
      const dist = Math.abs(relX - adjustedCapX);
      if (dist <= snapLimit && dist < bestDist) {
        bestDist = dist;
        bestCap = cap;
        bestCapX = adjustedCapX;
      }
    }
    if (bestCap) {
      if (bestCap.kind === "summary") {
        return {
          kind: "summary",
          capsule: bestCap,
          relX: bestCapX,
          trackWidth: effectiveWidth,
          segIdx: -1,
        };
      }
      if (bestCap.exercise) {
        return {
          kind: "exercise",
          exercise: bestCap.exercise,
          capsule: bestCap,
          relX: bestCapX,
          trackWidth: effectiveWidth,
          segIdx: -1,
        };
      }
    }
  }

  let segIdx = 0;
  let segRatio = 0;
  if (hasMeasuredSegs) {
    for (let i = 0; i < freshRects.length; i += 1) {
      const r = freshRects[i]!;
      if (relX <= r.left + r.width || i === freshRects.length - 1) {
        segIdx = i;
        segRatio = Math.max(0, Math.min(1, (relX - r.left) / r.width));
        break;
      }
    }
  } else {
    const overall =
      effectiveWidth > 0 ? Math.max(0, Math.min(1, relX / effectiveWidth)) : 0;
    const targetWeight = overall * totalTrackWeight.value;
    for (let i = 0; i < segs.length; i += 1) {
      const s = segs[i]!;
      if (
        targetWeight <= s.startWeight + s.weight ||
        i === segs.length - 1
      ) {
        segIdx = i;
        segRatio =
          s.weight > 0
            ? Math.max(0, Math.min(1, (targetWeight - s.startWeight) / s.weight))
            : 0;
        break;
      }
    }
  }

  const seg = segs[segIdx]!;
  const targetSegWeight = segRatio * seg.weight;
  let acc = 0;
  let hitSlide = seg.slides.at(-1)!;
  let ratioInPage = 1;
  for (const slide of seg.slides) {
    if (
      targetSegWeight <= acc + slide.weight ||
      slide === seg.slides.at(-1)
    ) {
      hitSlide = slide;
      ratioInPage =
        slide.weight > 0
          ? Math.max(0, Math.min(1, (targetSegWeight - acc) / slide.weight))
          : 0;
      break;
    }
    acc += slide.weight;
  }

  const offsetSeconds =
    showAudioControls.value && hitSlide.audioSeconds > 0
      ? hitSlide.audioSeconds * ratioInPage
      : undefined;

  return {
    kind: "slide",
    slide: hitSlide,
    ratioInPage,
    offsetSeconds,
    segIdx,
    relX,
    trackWidth: effectiveWidth,
  };
}

function clearThumbnailRequest() {
  if (thumbDebounceTimer !== undefined) {
    window.clearTimeout(thumbDebounceTimer);
    thumbDebounceTimer = undefined;
  }
  thumbRequestSeq += 1;
  hoveredThumbPageNo.value = null;
  hoveredThumbUrl.value = null;
}

function syncHoveredThumbnail(hit: HoverHit | null) {
  if (!hit || hit.kind !== "slide") {
    clearThumbnailRequest();
    return;
  }
  const pageNo = hit.slide.pageNo;
  if (hoveredThumbPageNo.value === pageNo) return;

  if (thumbDebounceTimer !== undefined) {
    window.clearTimeout(thumbDebounceTimer);
    thumbDebounceTimer = undefined;
  }
  thumbRequestSeq += 1;
  hoveredThumbPageNo.value = pageNo;

  const cached = props.getCachedThumbnail?.(pageNo) ?? null;
  if (cached) {
    hoveredThumbUrl.value = cached;
    return;
  }
  hoveredThumbUrl.value = null;

  if (!props.requestThumbnail) return;
  const seq = thumbRequestSeq;
  thumbDebounceTimer = window.setTimeout(() => {
    thumbDebounceTimer = undefined;
    void props.requestThumbnail?.(pageNo).then((url) => {
      if (seq === thumbRequestSeq && hoveredThumbPageNo.value === pageNo) {
        hoveredThumbUrl.value = url;
      }
    });
  }, 50);
}

function updateHoverFromClientX(clientX: number): HoverHit | null {
  const hit = hitTestTrack(clientX);
  hoverHit.value = hit;
  syncHoveredThumbnail(hit);
  return hit;
}

function jumpToHit(hit: HoverHit | null) {
  if (!hit) return;
  if (hit.kind === "slide") {
    emit("selectSlide", hit.slide.pageNo, hit.offsetSeconds);
  } else if (hit.kind === "exercise") {
    emit("selectExercise", hit.exercise.pageId);
  } else {
    emit("selectSummary");
  }
}

function onTrackPointerEnter(event: PointerEvent) {
  isTrackHovered.value = true;
  measureTrack();
  updateHoverFromClientX(event.clientX);
}

function onTrackPointerMove(event: PointerEvent) {
  isTrackHovered.value = true;
  updateHoverFromClientX(event.clientX);
}

function onTrackPointerLeave() {
  if (isDraggingTrack.value) return;
  isTrackHovered.value = false;
  hoverHit.value = null;
  clearThumbnailRequest();
}

function onTrackPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  isDraggingTrack.value = true;
  isTrackHovered.value = true;
  openMenu.value = null;
  (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
  measureTrack();
  updateHoverFromClientX(event.clientX);
}

function onTrackPointerUp(event: PointerEvent) {
  if (!isDraggingTrack.value) return;
  isDraggingTrack.value = false;
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
  measureTrack();
  const finalHit = updateHoverFromClientX(event.clientX);
  jumpToHit(finalHit);
}

function onTrackPointerCancel(event: PointerEvent) {
  if (!isDraggingTrack.value) return;
  isDraggingTrack.value = false;
  isTrackHovered.value = false;
  hoverHit.value = null;
  clearThumbnailRequest();
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
}

function onTrackKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
    event.preventDefault();
    if (effectiveHasPrev.value) emit("turnPrev");
  } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
    event.preventDefault();
    if (effectiveHasNext.value) emit("turnNext");
  } else if (event.key === "Home") {
    event.preventDefault();
    emit("selectSlide", minSlidePageNo.value);
  } else if (event.key === "End") {
    event.preventDefault();
    if (props.hasSummary) emit("selectSummary");
    else emit("selectSlide", maxSlidePageNo.value);
  }
}

async function startPageJump() {
  openMenu.value = null;
  const defaultPage = activeExercise.value
    ? activeExercise.value.afterPageNo
    : props.summaryActive
      ? maxSlidePageNo.value
      : props.currentSlidePage;
  const initial = String(defaultPage);
  pageJumpInitialDraft = initial;
  pageJumpDraft.value = initial;
  editingPageJump.value = true;
  await nextTick();
  pageJumpInputRef.value?.focus();
  pageJumpInputRef.value?.select();
}

function commitPageJump(trigger: "enter" | "blur") {
  if (!editingPageJump.value) return;
  editingPageJump.value = false;
  const raw = String(pageJumpDraft.value).trim();
  if (trigger === "blur" && raw === pageJumpInitialDraft) return;
  if (!/^\d+$/.test(raw)) return;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return;
  const clamped = Math.max(
    minSlidePageNo.value,
    Math.min(maxSlidePageNo.value, parsed),
  );
  const exact = slideByPageNo.value.get(clamped);
  const targetPageNo = exact ? exact.pageNo : clamped;
  emit("selectSlide", targetPageNo);
}

function cancelPageJump() {
  editingPageJump.value = false;
}

function toggleMenu(menu: "kp" | "speed" | "vol") {
  const next = openMenu.value === menu ? null : menu;
  openMenu.value = next;
  if (next === "kp") {
    updateKpPopoverPosition();
    void nextTick(updateKpPopoverPosition);
  }
}

function toggleChapterExpand(key: string) {
  const next = new Set(expandedKpIds.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedKpIds.value = next;
}

function onSelectChapter(chapter: DirectoryChapter) {
  openMenu.value = null;
  if (chapter.firstPageNo !== null) {
    emit("selectSlide", chapter.firstPageNo);
  } else if (chapter.firstExerciseId !== null) {
    emit("selectExercise", chapter.firstExerciseId);
  }
}

function onSelectDirectorySlide(pageNo: number) {
  openMenu.value = null;
  emit("selectSlide", pageNo);
}

function onSelectDirectoryExercise(pageId: number) {
  openMenu.value = null;
  emit("selectExercise", pageId);
}

function onSelectDirectorySummary() {
  openMenu.value = null;
  emit("selectSummary");
}

function onSelectSpeed(speed: number) {
  openMenu.value = null;
  emit("setSpeed", speed);
}

function isFocusInsideKp(): boolean {
  return Boolean(
    kpAnchorRef.value &&
      typeof document !== "undefined" &&
      document.activeElement &&
      kpAnchorRef.value.contains(document.activeElement),
  );
}

function closeKpAndFocusButton() {
  openMenu.value = null;
  kpTriggerRef.value?.focus();
}

function onKpKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || openMenu.value !== "kp") {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  closeKpAndFocusButton();
}

function isFocusInsideVol(): boolean {
  return Boolean(
    volAnchorRef.value &&
      typeof document !== "undefined" &&
      document.activeElement &&
      volAnchorRef.value.contains(document.activeElement),
  );
}

function clearVolCloseTimer() {
  if (volCloseTimer !== undefined) {
    window.clearTimeout(volCloseTimer);
    volCloseTimer = undefined;
  }
}

function closeVolAndFocusButton() {
  clearVolCloseTimer();
  openMenu.value = null;
  suppressNextVolFocusOpen = true;
  volBtnRef.value?.focus();
  suppressNextVolFocusOpen = false;
}

function onVolPointerEnter() {
  clearVolCloseTimer();
  openMenu.value = "vol";
}

function onVolPointerLeave() {
  if (isDraggingVol.value || isFocusInsideVol()) return;
  volCloseTimer = window.setTimeout(() => {
    volCloseTimer = undefined;
    if (openMenu.value === "vol" && !isFocusInsideVol()) {
      openMenu.value = null;
    }
  }, 180);
}

function onVolFocusIn() {
  clearVolCloseTimer();
  if (suppressNextVolFocusOpen) return;
  openMenu.value = "vol";
}

function onVolFocusOut(event: FocusEvent) {
  if (isDraggingVol.value) return;
  const nextTarget = event.relatedTarget as Node | null;
  if (nextTarget && volAnchorRef.value?.contains(nextTarget)) {
    return;
  }
  clearVolCloseTimer();
  if (openMenu.value === "vol") {
    openMenu.value = null;
  }
}

function onVolKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || openMenu.value !== "vol") {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  closeVolAndFocusButton();
}

function onVolumeButtonClick() {
  emit("toggleMute");
}

function setVolumeFromClientY(clientY: number) {
  const rail = volRailRef.value;
  if (!rail) return;
  const rect = rail.getBoundingClientRect();
  if (rect.height <= 0) return;
  const ratio = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
  emit("setVolume", Math.round(ratio * 100));
}

function onVolRailPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  isDraggingVol.value = true;
  (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
  setVolumeFromClientY(event.clientY);
}

function onVolRailPointerMove(event: PointerEvent) {
  if (!isDraggingVol.value) return;
  setVolumeFromClientY(event.clientY);
}

function onVolRailPointerUp(event: PointerEvent) {
  if (!isDraggingVol.value) return;
  isDraggingVol.value = false;
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
}

function onVolRailKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowUp" || event.key === "ArrowRight") {
    event.preventDefault();
    emit("setVolume", Math.min(100, effectiveVolume.value + 5));
  } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
    event.preventDefault();
    emit("setVolume", Math.max(0, effectiveVolume.value - 5));
  } else if (event.key === "Home") {
    event.preventDefault();
    emit("setVolume", 0);
  } else if (event.key === "End") {
    event.preventDefault();
    emit("setVolume", 100);
  }
}

function toggleWidescreen() {
  if (sidebar.collapsed.value) sidebar.expand();
  else sidebar.collapse();
}

function setFallbackFullscreen(active: boolean) {
  if (fallbackFullscreen.value === active) return;
  fallbackFullscreen.value = active;
  emit("fullscreenFallbackChange", active);
}

async function exitFullscreen() {
  if (workspaceFullscreen) {
    await workspaceFullscreen.exitFullscreen();
    return;
  }
  if (typeof document !== "undefined" && document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      /* Ignore fullscreen exit rejections. */
    }
  }
  nativeFullscreen.value = false;
  setFallbackFullscreen(false);
}

async function toggleFullscreen() {
  if (workspaceFullscreen) {
    await workspaceFullscreen.toggleFullscreen();
    return;
  }
  if (isFullscreen.value) {
    await exitFullscreen();
    return;
  }
  const target = props.fullscreenTarget?.();
  if (target && typeof target.requestFullscreen === "function") {
    try {
      await target.requestFullscreen();
      nativeFullscreen.value = document.fullscreenElement === target;
      if (!nativeFullscreen.value) {
        setFallbackFullscreen(true);
      }
      return;
    } catch {
      setFallbackFullscreen(true);
      return;
    }
  }
  setFallbackFullscreen(true);
}

function onFullscreenChange() {
  const target = props.fullscreenTarget?.();
  nativeFullscreen.value = Boolean(
    target && typeof document !== "undefined" && document.fullscreenElement === target,
  );
  void nextTick(measureTrack);
}

function onDocumentClick(event: MouseEvent) {
  if (!openMenu.value) return;
  const target = event.target as HTMLElement | null;
  if (target && rootRef.value?.contains(target) && target.closest(".lpb-popover-anchor")) {
    return;
  }
  openMenu.value = null;
}

function onWindowKeydown(event: KeyboardEvent) {
  if (isSpaceKey(event)) {
    if (
      !canToggleAudioPlay.value ||
      editingPageJump.value ||
      openMenu.value === "kp" ||
      openMenu.value === "speed" ||
      isSpaceShortcutBlocked(event, rootRef.value)
    ) {
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      emit("togglePlay");
    }
    return;
  }
  if (event.key !== "Escape" || event.isComposing) return;
  if (openMenu.value !== null) {
    const restoreVolFocus = openMenu.value === "vol" && isFocusInsideVol();
    const restoreKpFocus = openMenu.value === "kp" && isFocusInsideKp();
    event.preventDefault();
    event.stopPropagation();
    if (restoreVolFocus) {
      closeVolAndFocusButton();
    } else if (restoreKpFocus) {
      closeKpAndFocusButton();
    } else {
      openMenu.value = null;
    }
    return;
  }
  if (editingPageJump.value) {
    event.preventDefault();
    event.stopPropagation();
    cancelPageJump();
    return;
  }
  if (!workspaceFullscreen && isFullscreen.value) {
    event.preventDefault();
    event.stopPropagation();
    void exitFullscreen();
  }
}

watch(
  () => props.materialId,
  () => {
    openMenu.value = null;
    editingPageJump.value = false;
    expandedKpIds.value = new Set();
    isTrackHovered.value = false;
    isDraggingTrack.value = false;
    hoverHit.value = null;
    clearThumbnailRequest();
    void nextTick(measureTrack);
  },
);

watch(
  [trackSegments, () => props.compact, isWidescreen, isFullscreen],
  () => {
    void nextTick(measureTrack);
  },
);

onMounted(() => {
  measureTrack();
  if (typeof ResizeObserver !== "undefined" && segTrackRef.value) {
    trackResizeObserver = new ResizeObserver(() => measureTrack());
    trackResizeObserver.observe(segTrackRef.value);
  }
  document.addEventListener("click", onDocumentClick);
  if (!workspaceFullscreen) {
    document.addEventListener("fullscreenchange", onFullscreenChange);
  }
  window.addEventListener("keydown", onWindowKeydown);
});

onBeforeUnmount(() => {
  clearThumbnailRequest();
  clearVolCloseTimer();
  trackResizeObserver?.disconnect();
  document.removeEventListener("click", onDocumentClick);
  if (!workspaceFullscreen) {
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    if (isFullscreen.value) {
      void exitFullscreen();
    }
  }
  window.removeEventListener("keydown", onWindowKeydown);
});
</script>
