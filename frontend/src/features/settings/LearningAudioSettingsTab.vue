<template>
  <div class="settings-tab-stack">
    <!-- 练习自动进入下一题 -->
    <section class="settings-block" aria-labelledby="heading-auto-advance">
      <div class="settings-switch-row">
        <label for="settings-auto-advance" class="setting-copy">
          <strong id="heading-auto-advance">练习答对后自动进入下一题</strong>
          <span class="setting-description">选择客观题答对后的跳转节奏，随时可切回手动翻题。</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-auto-advance"
            v-model="preferences.autoAdvancePractice"
            type="checkbox"
            role="switch"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <div class="advance-flow-grid" role="radiogroup" aria-label="练习翻题方式">
        <button
          type="button"
          class="advance-flow-card"
          :class="{ 'is-selected': preferences.autoAdvancePractice }"
          role="radio"
          :aria-checked="preferences.autoAdvancePractice"
          :tabindex="preferences.autoAdvancePractice ? 0 : -1"
          @keydown="onModeKeydown($event, 0)"
          @click="preferences.autoAdvancePractice = true"
        >
          <div class="flow-diagram" aria-hidden="true">
            <span class="flow-chip is-done"><GameIcon name="check" />第 1 题</span>
            <span class="flow-arrow">
              <span class="flow-arrow-label">自动跳转</span>
              <GameIcon name="arrowRight" />
            </span>
            <span class="flow-chip is-next">第 2 题</span>
          </div>
          <small>答对后顺滑衔接下一题，连续刷题更连贯</small>
        </button>

        <button
          type="button"
          class="advance-flow-card"
          :class="{ 'is-selected': !preferences.autoAdvancePractice }"
          role="radio"
          :aria-checked="!preferences.autoAdvancePractice"
          :tabindex="!preferences.autoAdvancePractice ? 0 : -1"
          @keydown="onModeKeydown($event, 1)"
          @click="preferences.autoAdvancePractice = false"
        >
          <div class="flow-diagram" aria-hidden="true">
            <span class="flow-chip is-done"><GameIcon name="check" />第 1 题</span>
            <span class="flow-dot">·</span>
            <span class="flow-chip is-stay"><GameIcon name="book" />停留查看解析</span>
          </div>
          <small>答对后停留在当前题，看完解析再手动点下一题</small>
        </button>
      </div>
    </section>

    <section class="settings-block settings-block--divider" aria-labelledby="heading-auto-transcript">
      <div class="settings-switch-row">
        <label for="settings-auto-transcript" class="setting-copy">
          <strong id="heading-auto-transcript">播放讲解时自动展开当页讲义</strong>
          <span class="setting-description">选择播放到新一页时，课件目录里的讲义如何显示。</span>
        </label>
        <span class="game-switch">
          <input id="settings-auto-transcript" v-model="preferences.autoExpandTranscript" type="checkbox" role="switch" />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>
      <div class="advance-flow-grid" role="radiogroup" aria-label="当页讲义展开方式">
        <button
          v-for="(automatic, index) in transcriptModes"
          :key="String(automatic)"
          type="button"
          class="advance-flow-card transcript-card"
          :class="{ 'is-selected': preferences.autoExpandTranscript === automatic }"
          role="radio"
          :aria-checked="preferences.autoExpandTranscript === automatic"
          :tabindex="preferences.autoExpandTranscript === automatic ? 0 : -1"
          @keydown="onTranscriptKeydown($event, index)"
          @click="preferences.autoExpandTranscript = automatic"
        >
          <span class="transcript-preview" aria-hidden="true">
            <span class="preview-page is-playing">
              <GameIcon name="play" /><span>00:41</span>
              <strong>结绳计数与实物计数</strong>
              <GameIcon :name="automatic ? 'chevronDown' : 'chevron'" />
            </span>
            <span v-if="automatic" class="preview-line">
              <mark>在绳子上打一个结，</mark>就能记下一件事。
            </span>
            <span v-else class="preview-page">
              <span>6</span><span>01:11</span>
              <strong>中国算盘与珠算口诀</strong>
              <GameIcon name="chevron" />
            </span>
          </span>
          <small>{{ automatic ? "自动展开，跟随讲解高亮当前句" : "默认收起，点击箭头查看讲义" }}</small>
        </button>
      </div>
    </section>

    <!-- 讲解字幕大小 -->
    <section class="settings-block settings-block--divider" aria-labelledby="heading-subtitle-size">
      <div class="settings-block-head">
        <div>
          <h4 id="heading-subtitle-size">讲解字幕大小</h4>
          <p class="setting-description">仅调整资料讲解时的悬浮字幕字号，不影响正文字体。</p>
        </div>
        <span class="settings-value-pill">{{ currentSubtitleLabel }}</span>
      </div>

      <div class="subtitle-stage" aria-label="讲解字幕效果预览">
        <div class="subtitle-stage-slide" aria-hidden="true">
          <span class="stage-bar stage-bar--title"></span>
          <span class="stage-bar stage-bar--line"></span>
          <span class="stage-bar stage-bar--short"></span>
        </div>
        <div class="subtitle-capsule">
          <p class="subtitle-preview" :style="{ fontSize: `${preferences.subtitleSize}rem` }">
            从计算工具出发，一起理解计算思维。
          </p>
        </div>
      </div>

      <div
        id="settings-subtitle-size"
        class="subtitle-scale-group"
        role="radiogroup"
        aria-label="讲解字幕大小"
      >
        <button
          v-for="(option, index) in subtitleOptions"
          :key="option.value"
          type="button"
          role="radio"
          class="subtitle-scale-btn"
          :class="{ 'is-selected': preferences.subtitleSize === option.value }"
          :aria-checked="preferences.subtitleSize === option.value"
          :tabindex="preferences.subtitleSize === option.value ? 0 : -1"
          :data-value="option.value"
          @click="preferences.subtitleSize = option.value"
          @keydown="onSubtitleKeydown($event, index)"
        >
          <span class="subtitle-scale-sample" :style="{ fontSize: option.sampleSize }" aria-hidden="true">A</span>
          <span>{{ option.label }}</span>
        </button>
      </div>
    </section>

    <!-- 小镇环境音乐 -->
    <section class="settings-block settings-block--divider" aria-labelledby="heading-town-music">
      <div class="settings-switch-row">
        <label for="settings-music-enabled" class="setting-copy">
          <strong id="heading-town-music">播放小镇环境音乐</strong>
          <span class="setting-description">在青松学镇漫步时播放轻柔的背景音乐。</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-music-enabled"
            v-model="session.audioEnabled"
            type="checkbox"
            role="switch"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <div class="audio-visualizer-panel" :class="{ 'is-muted': !session.audioEnabled || volumePercent === 0 }">
        <div class="audio-wave-header">
          <span class="audio-speaker-badge" aria-hidden="true">
            <GameIcon
              :name="
                !session.audioEnabled || volumePercent === 0
                  ? 'volumeMute'
                  : volumePercent < 50
                    ? 'volumeLow'
                    : 'volume'
              "
            />
          </span>

          <div class="audio-equalizer" aria-hidden="true">
            <span
              v-for="(bar, idx) in equalizerBars"
              :key="idx"
              class="eq-bar"
              :class="{ 'is-active': bar.active, 'is-peak': bar.peak }"
              :style="{
                height: `${bar.heightPercent}%`,
                animationDelay: `${idx * 65}ms`,
              }"
            ></span>
          </div>

          <output class="audio-volume-readout" for="settings-music-volume">{{ volumePercent }}%</output>
        </div>

        <div class="audio-slider-row">
          <label for="settings-music-volume" class="audio-slider-label">
            <strong>音乐音量</strong>
            <span class="setting-description">
              {{ session.audioEnabled ? "拖动滑块实时调节环境音乐的播放音量。" : "开启环境音乐后可调整音量。" }}
            </span>
          </label>
          <div class="volume-control">
            <input
              id="settings-music-volume"
              v-model.number="preferences.musicVolume"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :disabled="!session.audioEnabled"
              :aria-valuetext="`${volumePercent}%`"
            />
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { useSession } from "../../shared/session";
import { subtitleSizes, useUiPreferences } from "../../shared/uiPreferences";
import { handleRadioGroupKeydown } from "./radioKeyNav";

const session = useSession();
const preferences = useUiPreferences();

const subtitleLabels = ["小", "标准", "中", "大", "特大"] as const;
const subtitleSamples = ["0.78rem", "0.9rem", "1.02rem", "1.14rem", "1.28rem"] as const;

const subtitleOptions = subtitleSizes.map((value, index) => ({
  value,
  label: subtitleLabels[index]!,
  sampleSize: subtitleSamples[index]!,
}));

const currentSubtitleLabel = computed(
  () => subtitleOptions.find((item) => item.value === preferences.subtitleSize)?.label ?? "标准",
);

const volumePercent = computed(() => Math.round(preferences.musicVolume * 100));

const barEnvelope = [
  0.34, 0.56, 0.78, 0.62, 0.94, 0.74, 0.88, 1.0,
  0.84, 0.92, 0.68, 0.82, 0.58, 0.72, 0.48, 0.36,
];

const equalizerBars = computed(() => {
  const level = session.audioEnabled ? preferences.musicVolume : 0;
  return barEnvelope.map((shape, idx) => {
    const threshold = (idx + 1) / barEnvelope.length;
    const active = level > 0 && level >= threshold * 0.55;
    const heightPercent =
      level <= 0 ? 18 : Math.max(20, Math.min(100, Math.round(18 + shape * level * 82)));
    const peak = active && heightPercent >= 74;
    return { heightPercent, active, peak };
  });
});

function onSubtitleKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(
    event,
    subtitleOptions.map((item) => item.value),
    index,
    (value) => {
      preferences.subtitleSize = value;
    },
  );
}
const transcriptModes = [true, false] as const;
function onTranscriptKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(event, transcriptModes, index, value => {
    preferences.autoExpandTranscript = value;
  });
}

function onModeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(event, [true, false], index, value => {
    preferences.autoAdvancePractice = value;
  });
}
</script>

<style scoped>
.settings-tab-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.settings-block--divider {
  padding-top: 18px;
  border-top: 1px solid #e3d6be;
}

.settings-block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.settings-block-head h4 {
  margin: 0 0 3px;
  color: var(--game-forest);
  font-size: 0.9375rem;
  font-weight: 700;
}

.settings-value-pill {
  padding: 2px 10px;
  border-radius: 999px;
  background: #e8efe1;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.settings-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  cursor: pointer;
}

.setting-copy > strong {
  color: var(--game-forest);
  font-size: 0.9375rem;
  font-weight: 700;
}

.setting-description {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.5;
}

/* 自动翻题流程示意图 */
.advance-flow-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.advance-flow-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 12px 14px;
  border: 1.5px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  color: var(--game-ink);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.advance-flow-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.advance-flow-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.flow-diagram {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.flow-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  white-space: nowrap;
}

.flow-chip > .game-icon {
  width: 13px;
  height: 13px;
}

.flow-chip.is-done {
  background: var(--game-forest);
  color: #fff6e2;
}

.flow-chip.is-next {
  border: 1px solid #b5c6a7;
  background: #fffaf0;
  color: var(--game-forest);
}

.flow-chip.is-stay {
  border: 1px solid #d9c8a7;
  background: #f6eedc;
  color: #6b563a;
}

.flow-arrow {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--game-forest);
  font-size: 0.75rem;
  font-weight: 600;
}

.flow-arrow > .game-icon {
  width: 14px;
  height: 14px;
}

.flow-dot {
  color: var(--game-muted);
  font-weight: 700;
}

.advance-flow-card small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.transcript-card {
  min-width: 0;
  gap: 7px;
  padding: 10px 12px;
}

.transcript-preview {
  overflow: hidden;
  border: 1px solid var(--game-line);
  border-radius: 6px;
  background: var(--game-paper-raised);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.preview-page, .preview-line {
  display: grid;
  grid-template-columns: 1rem auto minmax(0, 1fr) 1rem;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  color: var(--game-muted);
  font-variant-numeric: tabular-nums;
}

.preview-page strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--game-ink);
  font-weight: 500;
}

.preview-page .game-icon {
  width: 14px;
  height: 14px;
  color: var(--game-forest);
}

.preview-page.is-playing {
  background: #e8eddf;
  border-bottom: 1px solid var(--game-line);
}

.preview-line {
  display: block;
  color: var(--game-ink);
  font-weight: 400;
}

.preview-line mark {
  background: #f6e0a6;
  color: #293e30;
  border-radius: 2px;
}

/* 讲台字幕实时预览 */
.subtitle-stage {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 16px;
  border: 1px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: linear-gradient(180deg, #f5edd9 0%, #ebe1c9 100%);
}

.subtitle-stage-slide {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 18rem;
  opacity: 0.52;
}

.stage-bar {
  display: block;
  height: 7px;
  border-radius: 999px;
  background: #cbbca0;
}

.stage-bar--title {
  width: 58%;
  height: 9px;
  background: #b5a383;
}

.stage-bar--line {
  width: 100%;
}

.stage-bar--short {
  width: 72%;
}

.subtitle-capsule {
  align-self: center;
  max-width: 100%;
  padding: 8px 18px;
  border-radius: 10px;
  background: rgba(27, 51, 43, 0.92);
  color: #fff6e1;
}

.subtitle-preview {
  margin: 0;
  text-align: center;
  line-height: 1.5;
  color: #fff6e1;
  overflow-wrap: anywhere;
}

.subtitle-scale-group {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.subtitle-scale-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 6px;
  border: 1.5px solid #dfd2b9;
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.subtitle-scale-btn:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.subtitle-scale-btn.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
  color: var(--game-forest);
}

.subtitle-scale-sample {
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-weight: 700;
  line-height: 1;
}

/* 可视化声波音量面板 */
.audio-visualizer-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid #d8cab0;
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
}

.audio-visualizer-panel.is-muted {
  background: #f5efe2;
}

.audio-wave-header {
  display: flex;
  align-items: center;
  gap: 14px;
}

.audio-speaker-badge {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: 9px;
  background: #e5eee0;
  color: var(--game-forest);
}

.audio-visualizer-panel.is-muted .audio-speaker-badge {
  background: #eae2d1;
  color: var(--game-muted);
}

.audio-speaker-badge > .game-icon {
  width: 19px;
  height: 19px;
}

.audio-equalizer {
  display: flex;
  align-items: flex-end;
  gap: min(5px, 2%);
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 2px 4px;
}

.eq-bar {
  flex: 1;
  min-width: 0;
  border-radius: 999px;
  background: #d7ccb6;
  transition:
    height 0.18s ease,
    background-color 0.18s ease;
}

.eq-bar.is-active {
  background: var(--game-forest);
  animation: eq-breathe 1.8s ease-in-out infinite alternate;
}

.eq-bar.is-peak {
  background: linear-gradient(180deg, #d8a344 0%, var(--game-forest) 65%);
}

@keyframes eq-breathe {
  from {
    transform: scaleY(0.84);
    transform-origin: bottom;
  }
  to {
    transform: scaleY(1);
    transform-origin: bottom;
  }
}

.audio-volume-readout {
  min-width: 3.4rem;
  text-align: right;
  color: var(--game-forest);
  font-size: 0.95rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.audio-visualizer-panel.is-muted .audio-volume-readout {
  color: var(--game-muted);
}

.audio-slider-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding-top: 10px;
  border-top: 1px solid #ece1cc;
}

.audio-slider-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 13rem;
  min-width: 0;
}

.audio-slider-label strong {
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-weight: 600;
}

.volume-control {
  display: flex;
  align-items: center;
  flex: 1 1 11rem;
  max-width: 17rem;
}

.volume-control input {
  width: 100%;
}

.volume-control input:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .advance-flow-grid {
    grid-template-columns: 1fr;
  }
  .subtitle-scale-group {
    grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
  }
  .volume-control {
    max-width: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .advance-flow-card,
  .subtitle-scale-btn,
  .eq-bar.is-active {
    transition: none;
    animation: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .advance-flow-card,
html[data-reduced-motion="true"] .game-workspace .subtitle-scale-btn,
html[data-reduced-motion="true"] .game-workspace .eq-bar {
  transition: none;
  animation: none;
}
</style>
