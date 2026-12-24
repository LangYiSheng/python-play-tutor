<template>
  <div
    v-if="visible"
    v-show="!pausedByBlock"
    class="lecture-audio-engine"
    aria-hidden="true"
  >
    <audio
      v-if="clip"
      ref="audio"
      :src="clip"
      preload="auto"
      @canplay="onCanPlay"
      @play="onAudioPlay"
      @pause="playing = false"
      @timeupdate="tick"
      @loadedmetadata="readDuration"
      @ended="advance"
      @error="onAudioError"
    ></audio>
  </div>
</template>

<script lang="ts">
import type { LectureSegment } from "../../shared/lectureTimeline";

export const LECTURE_SPEEDS = [2, 1.5, 1.25, 1, 0.75, 0.5] as const;

export interface LectureAudioState {
  hasNarration: boolean;
  hasPlayableAudio: boolean;
  loading: boolean;
  playing: boolean;
  canPlay: boolean;
  hasClip: boolean;
  playablePages: number[];
  durations: Record<number, number>;
  currentLine: string;
  audioError: string;
  emptyHint: string;
  timeline: LectureSegment[];
  positionInPage: number;
  pageDuration: number;
  globalPosition: number;
  totalDuration: number;
  speed: number;
  volume: number;
  muted: boolean;
  subtitlesVisible: boolean;
}

export function createEmptyLectureState(): LectureAudioState {
  return {
    hasNarration: false,
    hasPlayableAudio: false,
    loading: false,
    playing: false,
    canPlay: false,
    hasClip: false,
    playablePages: [],
    durations: {},
    currentLine: "",
    audioError: "",
    emptyHint: "",
    timeline: [],
    positionInPage: 0,
    pageDuration: 0,
    globalPosition: 0,
    totalDuration: 0,
    speed: 1,
    volume: 80,
    muted: false,
    subtitlesVisible: true,
  };
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { api } from "../../shared/api";
import { mediaCache } from "../../shared/mediaCache";
import { useSession } from "../../shared/session";
import {
  lectureTimeline,
  lectureTarget,
} from "../../shared/lectureTimeline";

import { scriptCues, useLessonReader } from "./lessonReader";
const reader = useLessonReader();
const SPEED_STORAGE_KEY = "narration-speed";
const VOLUME_STORAGE_KEY = "narration-volume";
const MUTED_STORAGE_KEY = "narration-muted";
const SUBTITLES_STORAGE_KEY = "narration-subtitles";

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional local playback preference. */
  }
}

function parseSavedSpeed(): number {
  const raw = readStorage(SPEED_STORAGE_KEY);
  const parsed = raw !== null ? Number(raw) : 1;
  return Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2 ? parsed : 1;
}

function parseSavedVolume(): number {
  const raw = readStorage(VOLUME_STORAGE_KEY);
  const parsed = raw !== null ? Number(raw) : 80;
  return Number.isFinite(parsed)
    ? Math.round(Math.max(0, Math.min(100, parsed)))
    : 80;
}

function parseSavedMuted(): boolean {
  return readStorage(MUTED_STORAGE_KEY) === "true";
}

function parseSavedSubtitles(): boolean {
  return readStorage(SUBTITLES_STORAGE_KEY) !== "false";
}

const props = withDefaults(
  defineProps<{
    materialId: number;
    pageNo: number;
    totalPages: number;
    pageReady?: boolean;
    pausedByBlock?: boolean;
    nextIsBlock?: boolean;
    autoResumeSeq?: number;
    shouldBlockAdvance?: (
      fromPageNo: number,
      nextPlayablePageNo: number | undefined,
    ) => boolean;
  }>(),
  {
    pageReady: true,
    pausedByBlock: false,
    nextIsBlock: false,
    autoResumeSeq: 0,
    shouldBlockAdvance: undefined,
  },
);

const emit = defineEmits<{
  page: [value: number];
  timeline: [value: LectureSegment[]];
  availability: [value: boolean];
  blockAdvance: [fromPageNo: number, nextPlayablePageNo?: number];
  pausedByBlockActive: [];
  manualPause: [];
  state: [value: LectureAudioState];
}>();

const session = useSession();

const loading = ref(true);
const playable = ref<number[]>([]);
const texts = ref<Record<number, string>>({});
const clip = ref("");
let currentAudioKey = "";
let loadedScope = "";
const playing = ref(false);
const wantsPlay = ref(false);
const audio = ref<HTMLAudioElement>();
const position = ref(0);
const duration = ref(0);
const durations = ref<Record<number, number>>({});
let pendingSeek: { pageNo: number; offset: number } | undefined;
const lineIndex = ref(0);
const speed = ref(parseSavedSpeed());
const volume = ref(parseSavedVolume());
const muted = ref(parseSavedMuted());
const subtitlesVisible = ref(parseSavedSubtitles());
let lastNonZeroVolume = volume.value > 0 ? volume.value : 80;
let generation = 0;
let audioGeneration = 0;
let playbackStartedForTicket = -1;
let pendingAutoResume = false;
let continuingAcrossPages = false;
let audioController: AbortController | undefined;
let clipCanPlay = false;
const manifestError = ref("");
const mediaError = ref("");
const audioError = computed(() => manifestError.value || mediaError.value);

const hasPlayableAudio = computed(() => playable.value.length > 0);
const visible = computed(() => hasPlayableAudio.value || !!audioError.value);
watch(visible, (value) => emit("availability", value), { immediate: true });

const canPlay = computed(() => playable.value.includes(props.pageNo));
const emptyHint = computed(() =>
  loading.value ? "正在加载讲解…" : "这一页还没有可播放的讲解。",
);

/** 讲义按句切行，播放时一行一行换，不再整段堆在画面下。 */
const lines = computed(() => scriptCues(texts.value[props.pageNo] ?? "").map(cue => cue.text));
if (reader) {
  reader.pause = pausePlayback;
  watch([texts, durations, playable, () => props.pageNo, lineIndex, playing, duration], () => {
    reader.scripts = texts.value;
    reader.durations = duration.value > 0
      ? { ...durations.value, [props.pageNo]: duration.value }
      : durations.value;
    reader.playable = playable.value;
    reader.current = props.pageNo;
    reader.line = lineIndex.value;
    reader.playing = playing.value;
  }, { immediate: true });
  watch(() => reader.seek, (request) => {
    if (!request) return;
    reader.seek = null;
    if (request.page !== props.pageNo || props.pausedByBlock) return;
    applySeekOffset(request.page, request.seconds);
    resumeAfterExercise();
  }, { flush: "post" });
}
const currentLine = computed(() => lines.value[lineIndex.value] ?? "");
const timeline = computed(() =>
  lectureTimeline(playable.value, durations.value),
);
watch(timeline, (value) => emit("timeline", value), { immediate: true });

const totalDuration = computed(() => {
  const last = timeline.value.at(-1);
  return last ? last.start + last.seconds : 0;
});

const globalPosition = computed(() => {
  const current = timeline.value.find((item) => item.pageNo === props.pageNo);
  return current
    ? current.start + Math.min(position.value, current.seconds)
    : (timeline.value.find((item) => item.pageNo > props.pageNo)?.start ??
        totalDuration.value);
});

const pageDuration = computed(() =>
  duration.value > 0 ? duration.value : (durations.value[props.pageNo] ?? 0),
);

const audioState = computed<LectureAudioState>(() => ({
  hasNarration: visible.value,
  hasPlayableAudio: hasPlayableAudio.value,
  loading: loading.value,
  playing: playing.value,
  canPlay: canPlay.value,
  hasClip: Boolean(clip.value),
  playablePages: [...playable.value],
  durations: { ...durations.value },
  currentLine: currentLine.value,
  audioError: audioError.value,
  emptyHint: emptyHint.value,
  timeline: timeline.value,
  positionInPage: position.value,
  pageDuration: pageDuration.value,
  globalPosition: globalPosition.value,
  totalDuration: totalDuration.value,
  speed: speed.value,
  volume: volume.value,
  muted: muted.value,
  subtitlesVisible: subtitlesVisible.value,
}));

watch(audioState, (value) => emit("state", value), { immediate: true });

function query() {
  return `classroom_id=${session.classroomId}`;
}

function syncAudioElement() {
  if (!audio.value) return;
  audio.value.playbackRate = speed.value;
  audio.value.volume = Math.max(0, Math.min(1, volume.value / 100));
  audio.value.muted = muted.value || volume.value === 0;
}

function clearAudio() {
  audioController?.abort();
  ++audioGeneration;
  playbackStartedForTicket = -1;
  continuingAcrossPages = false;
  clipCanPlay = false;
  audio.value?.pause();
  playing.value = false;
  if (currentAudioKey) {
    mediaCache.unpin(currentAudioKey, clip.value || undefined);
    currentAudioKey = "";
  }
  clip.value = "";
  mediaError.value = "";
  position.value = duration.value = lineIndex.value = 0;
}

function onAudioPlay() {
  playing.value = true;
  continuingAcrossPages = false;
}

function onAudioError() {
  wantsPlay.value = false;
  playing.value = false;
  pendingAutoResume = false;
  continuingAcrossPages = false;
  playbackStartedForTicket = -1;
  clipCanPlay = false;
  mediaError.value = "音频无法播放，可继续阅读或向助教提问。";
}

async function load() {
  const ticket = ++generation;
  const scope = `${session.classroomId}:${props.materialId}`;
  if (loadedScope && loadedScope !== scope)
    mediaCache.clearPrefix(`audio:${loadedScope}:`);
  loadedScope = scope;
  manifestError.value = "";
  clearAudio();
  wantsPlay.value = false;
  pendingAutoResume = false;
  pendingSeek = undefined;
  durations.value = {};
  texts.value = {};
  playable.value = [];
  loading.value = true;
  const id = props.materialId;
  try {
    const data = await api.get<{
      pages: {
        page_no: number;
        text: string;
        audio: boolean;
        audio_seconds?: number;
      }[];
    }>(`/materials/${id}/narrations?${query()}`);
    if (ticket !== generation) return;
    texts.value = Object.fromEntries(
      data.pages.map((page) => [page.page_no, page.text]),
    );
    durations.value = Object.fromEntries(
      data.pages.map((page) => [page.page_no, page.audio_seconds ?? 0]),
    );
    playable.value = data.pages
      .filter((page) => page.audio)
      .map((page) => page.page_no)
      .sort((a, b) => a - b);
  } catch {
    if (ticket === generation) {
      wantsPlay.value = false;
      playing.value = false;
      pendingAutoResume = false;
      continuingAcrossPages = false;
      manifestError.value = "讲解暂时无法加载，可以继续阅读。";
    }
  } finally {
    if (ticket === generation) {
      loading.value = false;
      if (pendingAutoResume) {
        pendingAutoResume = false;
        resumeAfterExercise();
      }
    }
  }
}

async function loadAudio() {
  const hadActivePlayback =
    playing.value || (wantsPlay.value && continuingAcrossPages);
  clearAudio();
  continuingAcrossPages = Boolean(
    hadActivePlayback && wantsPlay.value && canPlay.value,
  );
  if (pendingSeek && pendingSeek.pageNo !== props.pageNo)
    pendingSeek = undefined;
  if (!canPlay.value || reader?.continuous) return;
  const ticket = audioGeneration;
  const controller = new AbortController();
  audioController = controller;
  const key = `audio:${loadedScope}:${props.pageNo}`;
  try {
    const url = await mediaCache.load(
      key,
      "audio",
      () =>
        api.blob(
          `/materials/${props.materialId}/narrations/${props.pageNo}/audio?${query()}`,
          controller.signal,
        ),
      { pin: true, signal: controller.signal },
    );
    if (ticket !== audioGeneration || controller.signal.aborted) {
      mediaCache.unpin(key, url);
      return;
    }
    currentAudioKey = key;
    clip.value = url;
  } catch {
    if (ticket === audioGeneration && !controller.signal.aborted) {
      wantsPlay.value = false;
      playing.value = false;
      pendingAutoResume = false;
      continuingAcrossPages = false;
      playbackStartedForTicket = -1;
      clipCanPlay = false;
      mediaError.value = "音频暂时无法播放，可以继续阅读讲解文字。";
    }
  }
}

function pausePlayback() {
  wantsPlay.value = false;
  pendingAutoResume = false;
  continuingAcrossPages = false;
  playbackStartedForTicket = -1;
  pendingSeek = undefined;
  audio.value?.pause();
  playing.value = false;
}

function startPlayback() {
  const el = audio.value;
  if (!el || props.pausedByBlock || props.pageReady === false) return;
  const ticket = audioGeneration;
  if (
    playbackStartedForTicket === ticket &&
    (playing.value || wantsPlay.value)
  ) {
    return;
  }
  playbackStartedForTicket = ticket;
  mediaError.value = "";
  syncAudioElement();
  const result = el.play();
  if (result && typeof result.then === "function") {
    void result.then(
      () => {
        if (
          ticket === audioGeneration &&
          wantsPlay.value &&
          !props.pausedByBlock
        ) {
          playing.value = true;
          continuingAcrossPages = false;
        }
      },
      (cause) => {
        if (ticket !== audioGeneration) return;
        playbackStartedForTicket = -1;
        continuingAcrossPages = false;
        if (
          cause instanceof DOMException &&
          cause.name === "AbortError" &&
          !wantsPlay.value
        ) {
          playing.value = false;
          return;
        }
        wantsPlay.value = false;
        playing.value = false;
        pendingAutoResume = false;
        mediaError.value = "音频无法播放，请重新点击播放或检查浏览器声音权限。";
      },
    );
  }
}

function resumeAfterExercise(): boolean {
  if (props.pausedByBlock) return false;
  if (loading.value) {
    pendingAutoResume = true;
    return true;
  }
  if (!playable.value.includes(props.pageNo) || audioError.value) {
    wantsPlay.value = false;
    return false;
  }
  wantsPlay.value = true;
  if (audio.value && props.pageReady !== false) {
    startPlayback();
  }
  return true;
}

function onCanPlay() {
  clipCanPlay = true;
  resume();
}

/** 用户点过播放后，翻页加载完成就接着播；没点过就停在待播状态。 */
function resume() {
  if (!audio.value || props.pausedByBlock || props.pageReady === false) return;
  syncAudioElement();
  if (!wantsPlay.value) return;
  startPlayback();
}

function readDuration() {
  syncAudioElement();
  duration.value = audio.value?.duration ?? 0;
  if (duration.value > 0 && Number.isFinite(duration.value)) {
    durations.value = { ...durations.value, [props.pageNo]: duration.value };
  }
  if (audio.value && pendingSeek?.pageNo === props.pageNo) {
    const limit = duration.value > 0 ? duration.value : pendingSeek.offset;
    audio.value.currentTime = Math.min(pendingSeek.offset, limit);
    pendingSeek = undefined;
    tick();
  }
}

/** 按播放进度把字幕换到对应那一行（按字数占比估算，无逐字时间轴）。 */
function tick() {
  position.value = audio.value?.currentTime ?? 0;
  if (reader && !audio.value?.ended) reader.lastPosition.set(props.pageNo, position.value);
  duration.value = audio.value?.duration ?? duration.value;
  if (!lines.value.length || duration.value <= 0) return;
  const total = lines.value.reduce((sum, line) => sum + line.length, 0);
  const budget = (position.value / duration.value) * total;
  let passed = 0;
  let next = lines.value.length - 1;
  for (const [index, line] of lines.value.entries()) {
    passed += line.length;
    if (budget < passed) {
      next = index;
      break;
    }
  }
  lineIndex.value = next;
}

function applySeekOffset(pageNo: number, offsetSeconds = 0) {
  if (props.pausedByBlock || props.pageNo !== pageNo) return;
  if (!playable.value.includes(pageNo)) return;
  const safeOffset = Math.max(
    0,
    Number.isFinite(offsetSeconds) ? offsetSeconds : 0,
  );
  if (audio.value && (duration.value > 0 || audio.value.readyState >= 1)) {
    const maxDur =
      duration.value > 0
        ? duration.value
        : (durations.value[pageNo] ?? safeOffset);
    audio.value.currentTime = Math.min(safeOffset, maxDur);
    pendingSeek = undefined;
    tick();
  } else {
    pendingSeek = { pageNo, offset: safeOffset };
  }
}

function seekTo(pageNo: number, offsetSeconds = 0) {
  const safeOffset = Math.max(
    0,
    Number.isFinite(offsetSeconds) ? offsetSeconds : 0,
  );
  if (pageNo === props.pageNo && !props.pausedByBlock) {
    applySeekOffset(pageNo, safeOffset);
    return;
  }
  if (playable.value.includes(pageNo)) {
    pendingSeek = { pageNo, offset: safeOffset };
  }
  emit("page", pageNo);
}

function seekGlobal(timeSeconds: number) {
  const target = lectureTarget(timeline.value, timeSeconds);
  if (!target) return;
  seekTo(target.pageNo, target.offset);
}

function advance() {
  reader?.lastPosition.delete(props.pageNo);
  const wasPlaying = playing.value || wantsPlay.value;
  playbackStartedForTicket = -1;
  playing.value = false;
  const index = playable.value.indexOf(props.pageNo);
  const next = index >= 0 ? playable.value[index + 1] : undefined;
  const blocked = props.shouldBlockAdvance
    ? props.shouldBlockAdvance(props.pageNo, next)
    : props.nextIsBlock;
  if (blocked) {
    pausePlayback();
    emit("blockAdvance", props.pageNo, next);
    return;
  }
  if (next !== undefined) {
    continuingAcrossPages = wasPlaying;
    emit("page", next);
  } else {
    pausePlayback();
    emit("blockAdvance", props.pageNo, undefined);
  }
}

function togglePlay() {
  if (!audio.value || props.pausedByBlock || props.pageReady === false) return;
  if (audio.value.paused && !playing.value) {
    wantsPlay.value = true;
    playbackStartedForTicket = -1;
    startPlayback();
  } else {
    pausePlayback();
    emit("manualPause");
  }
}

function setSpeed(value: number | string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return;
  const clamped = Math.max(0.5, Math.min(2, parsed));
  speed.value = clamped;
  writeStorage(SPEED_STORAGE_KEY, String(clamped));
  syncAudioElement();
}

function setVolume(value: number) {
  if (!Number.isFinite(value)) return;
  const next = Math.round(Math.max(0, Math.min(100, value)));
  volume.value = next;
  if (next > 0) lastNonZeroVolume = next;
  muted.value = next === 0;
  writeStorage(VOLUME_STORAGE_KEY, String(next));
  writeStorage(MUTED_STORAGE_KEY, String(muted.value));
  syncAudioElement();
}

function toggleMute() {
  if (muted.value || volume.value === 0) {
    muted.value = false;
    if (volume.value === 0) {
      volume.value = lastNonZeroVolume;
      writeStorage(VOLUME_STORAGE_KEY, String(volume.value));
    }
  } else {
    muted.value = true;
  }
  writeStorage(MUTED_STORAGE_KEY, String(muted.value));
  syncAudioElement();
}

function toggleSubtitles() {
  subtitlesVisible.value = !subtitlesVisible.value;
  writeStorage(SUBTITLES_STORAGE_KEY, String(subtitlesVisible.value));
}

watch([audio, speed, volume, muted], syncAudioElement, { flush: "post" });

watch(
  [audio, () => props.pageReady, () => props.pausedByBlock, wantsPlay],
  ([el, ready, blocked, wants]) => {
    if (!el || blocked || ready === false || !wants) return;
    if (clipCanPlay || el.src) {
      resume();
    }
  },
  { flush: "post" },
);

watch(
  () => props.autoResumeSeq,
  (seq, prevSeq) => {
    if (!seq || seq === prevSeq) return;
    resumeAfterExercise();
  },
  { flush: "post" },
);

watch(
  () => props.pausedByBlock,
  (blocked) => {
    if (blocked) {
      const wasActive =
        !audioError.value &&
        (playing.value || (wantsPlay.value && continuingAcrossPages));
      pausePlayback();
      if (wasActive && !reader?.continuous) emit("pausedByBlockActive");
    }
  },
  { immediate: true },
);
watch(
  () => [props.materialId, session.classroomId],
  () => void load(),
  { immediate: true },
);
watch(
  [() => props.pageNo, playable, () => reader?.continuous],
  ([page, pages], [previousPage, previousPages]) => {
    // Keeping a paused clip across mode changes preserves the position on this page.
    if (page === previousPage && pages === previousPages && clip.value) return;
    void loadAudio();
  },
);

onBeforeUnmount(() => {
  ++generation;
  clearAudio();
  if (loadedScope) mediaCache.clearPrefix(`audio:${loadedScope}:`);
});

defineExpose({
  hasNarration: visible,
  hasPlayableAudio,
  loading,
  playing,
  canPlay,
  currentLine,
  manifestError,
  mediaError,
  audioError,
  emptyHint,
  timeline,
  globalPosition,
  totalDuration,
  speed,
  volume,
  muted,
  subtitlesVisible,
  state: audioState,
  togglePlay,
  seekTo,
  seekGlobal,
  applySeekOffset,
  setSpeed,
  setVolume,
  toggleMute,
  toggleSubtitles,
  pausePlayback,
  resumeAfterExercise,
});
</script>

<style scoped>
.lecture-audio-engine {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
  pointer-events: none;
}
</style>
