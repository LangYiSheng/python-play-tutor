<template>
  <div class="settings-tab-stack">
    <!-- 小镇时辰 -->
    <section class="settings-block" aria-labelledby="heading-town-time">
      <div class="settings-block-head">
        <div>
          <h4 id="heading-town-time">小镇时辰</h4>
          <p class="setting-description">默认跟随本机时间，也可固定室外小镇的晨昼暮夜光影。</p>
        </div>
      </div>

      <div
        id="settings-town-time"
        class="visual-card-grid visual-card-grid--five"
        role="radiogroup"
        aria-label="小镇时辰"
      >
        <button
          v-for="(option, index) in timeCards"
          :key="option.value"
          type="button"
          role="radio"
          class="visual-choice-card"
          :class="{ 'is-selected': preferences.townTimeOverride === option.value }"
          :aria-checked="preferences.townTimeOverride === option.value"
          :tabindex="preferences.townTimeOverride === option.value ? 0 : -1"
          :data-value="option.value"
          @click="preferences.townTimeOverride = option.value"
          @keydown="onTimeKeydown($event, index)"
        >
          <span class="visual-scene" aria-hidden="true">
            <svg v-if="option.value === 'auto'" viewBox="0 0 96 52" fill="none">
              <defs>
                <linearGradient :id="`${uid}-auto-l`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#a8d5e5" />
                  <stop offset="100%" stop-color="#f7e3b6" />
                </linearGradient>
                <linearGradient :id="`${uid}-auto-r`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#203747" />
                  <stop offset="100%" stop-color="#3e5f6b" />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="48" height="52" :fill="`url(#${uid}-auto-l)`" />
              <rect x="48" y="0" width="48" height="52" :fill="`url(#${uid}-auto-r)`" />
              <circle cx="24" cy="18" r="7" fill="#f7c860" />
              <path d="M72 13a7.5 7.5 0 1 0 6.8 10.6A6 6 0 1 1 72 13Z" fill="#f7df9d" />
              <circle cx="60" cy="11" r="1.2" fill="#fff5d4" />
              <circle cx="84" cy="14" r="1" fill="#fff5d4" />
              <path d="M0 40 L12 28 L23 40 L34 30 L48 42 L48 52 L0 52 Z" fill="#3a6856" />
              <path d="M48 42 L61 29 L73 41 L84 31 L96 42 L96 52 L48 52 Z" fill="#1e3c35" />
              <circle cx="48" cy="24" r="8.5" fill="#fffaf0" stroke="#284b43" stroke-width="1.5" />
              <path d="M48 19.5 V24 L51.5 26" stroke="#284b43" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>

            <svg v-else-if="option.value === 'dawn'" viewBox="0 0 96 52" fill="none">
              <defs>
                <linearGradient :id="`${uid}-dawn`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#d7c9df" />
                  <stop offset="52%" stop-color="#f7c8a6" />
                  <stop offset="100%" stop-color="#fbe7be" />
                </linearGradient>
              </defs>
              <rect width="96" height="52" :fill="`url(#${uid}-dawn)`" />
              <circle cx="48" cy="34" r="12" fill="#ffe5a3" opacity="0.55" />
              <circle cx="48" cy="34" r="7.5" fill="#f8be64" />
              <ellipse cx="22" cy="17" rx="10" ry="3.2" fill="#fff4e3" opacity="0.7" />
              <ellipse cx="75" cy="14" rx="9" ry="2.8" fill="#fff4e3" opacity="0.6" />
              <path d="M0 41 Q24 31 48 38 T96 36 V52 H0 Z" fill="#527c69" />
              <path d="M8 43 L15 31 L22 43 Z M71 42 L78 29 L85 42 Z" fill="#355b4e" />
            </svg>

            <svg v-else-if="option.value === 'day'" viewBox="0 0 96 52" fill="none">
              <defs>
                <linearGradient :id="`${uid}-day`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#8ecae0" />
                  <stop offset="68%" stop-color="#d4edf0" />
                  <stop offset="100%" stop-color="#edf4e4" />
                </linearGradient>
              </defs>
              <rect width="96" height="52" :fill="`url(#${uid}-day)`" />
              <circle cx="72" cy="15" r="7.5" fill="#f6c74f" />
              <g stroke="#f6c74f" stroke-width="1.4" stroke-linecap="round">
                <line x1="72" y1="4" x2="72" y2="6" />
                <line x1="72" y1="24" x2="72" y2="26" />
                <line x1="61" y1="15" x2="63" y2="15" />
                <line x1="81" y1="15" x2="83" y2="15" />
              </g>
              <path d="M18 22a5 5 0 0 1 9.4-1.8A4 4 0 0 1 34 23H17a3.2 3.2 0 0 1 1-1Z" fill="#ffffff" opacity="0.88" />
              <path d="M0 40 Q28 33 54 39 T96 37 V52 H0 Z" fill="#4f8364" />
              <path d="M14 42 L22 27 L30 42 Z M28 43 L35 31 L42 43 Z M76 43 L83 30 L90 43 Z" fill="#2d5948" />
            </svg>

            <svg v-else-if="option.value === 'dusk'" viewBox="0 0 96 52" fill="none">
              <defs>
                <linearGradient :id="`${uid}-dusk`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#5d506b" />
                  <stop offset="48%" stop-color="#cb7b5d" />
                  <stop offset="100%" stop-color="#f2bd76" />
                </linearGradient>
              </defs>
              <rect width="96" height="52" :fill="`url(#${uid}-dusk)`" />
              <circle cx="32" cy="32" r="11" fill="#f8cb7d" opacity="0.4" />
              <circle cx="32" cy="32" r="7" fill="#f5b858" />
              <ellipse cx="66" cy="18" rx="14" ry="3.2" fill="#e8a17d" opacity="0.55" />
              <path d="M0 39 Q32 32 58 38 T96 36 V52 H0 Z" fill="#3a4c45" />
              <path d="M56 42 L64 27 L72 42 Z M73 43 L80 31 L87 43 Z" fill="#253933" />
              <rect x="40" y="34" width="10" height="8" rx="1" fill="#283c36" />
              <rect x="43" y="36.5" width="4" height="3.2" rx="0.5" fill="#f9d277" />
            </svg>

            <svg v-else viewBox="0 0 96 52" fill="none">
              <defs>
                <linearGradient :id="`${uid}-night`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#142330" />
                  <stop offset="100%" stop-color="#28444c" />
                </linearGradient>
              </defs>
              <rect width="96" height="52" :fill="`url(#${uid}-night)`" />
              <path d="M70 11a8 8 0 1 0 7.4 11.1A6.5 6.5 0 1 1 70 11Z" fill="#f7e2a0" />
              <circle cx="18" cy="12" r="1.4" fill="#fff4cf" />
              <circle cx="34" cy="18" r="1.1" fill="#fff4cf" />
              <circle cx="50" cy="10" r="1.3" fill="#fff4cf" />
              <circle cx="84" cy="19" r="1" fill="#fff4cf" />
              <path d="M0 40 Q28 34 56 39 T96 37 V52 H0 Z" fill="#18302b" />
              <path d="M10 42 L18 28 L26 42 Z M76 42 L83 29 L90 42 Z" fill="#102320" />
              <path d="M38 35 L46 29 L54 35 V44 H38 Z" fill="#1d3530" />
              <rect x="43" y="36" width="6" height="4.5" rx="0.8" fill="#f6c762" />
            </svg>
          </span>
          <span class="visual-choice-copy">
            <strong>{{ option.label }}</strong>
            <small>{{ option.caption }}</small>
          </span>
          <span v-if="preferences.townTimeOverride === option.value" class="visual-check" aria-hidden="true">
            <GameIcon name="check" />
          </span>
        </button>
      </div>
    </section>

    <!-- 小镇天气 -->
    <section class="settings-block settings-block--divider" aria-labelledby="heading-town-weather">
      <div class="settings-block-head">
        <div>
          <h4 id="heading-town-weather">小镇天气</h4>
          <p class="setting-description">默认按日期变化，仅调整室外小镇的晴雨氛围。</p>
        </div>
      </div>

      <div
        id="settings-town-weather"
        class="visual-card-grid visual-card-grid--three"
        role="radiogroup"
        aria-label="小镇天气"
      >
        <button
          v-for="(option, index) in weatherCards"
          :key="option.value"
          type="button"
          role="radio"
          class="visual-choice-card visual-choice-card--horizontal"
          :class="{ 'is-selected': preferences.townWeatherOverride === option.value }"
          :aria-checked="preferences.townWeatherOverride === option.value"
          :tabindex="preferences.townWeatherOverride === option.value ? 0 : -1"
          :data-value="option.value"
          @click="preferences.townWeatherOverride = option.value"
          @keydown="onWeatherKeydown($event, index)"
        >
          <span class="visual-scene visual-scene--weather" aria-hidden="true">
            <svg v-if="option.value === 'auto'" viewBox="0 0 76 48" fill="none">
              <defs>
                <linearGradient :id="`${uid}-w-auto`" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#c9e6ea" />
                  <stop offset="100%" stop-color="#dce7db" />
                </linearGradient>
              </defs>
              <rect width="76" height="48" :fill="`url(#${uid}-w-auto)`" />
              <circle cx="24" cy="18" r="7.5" fill="#f5c555" />
              <path d="M31 28a6.5 6.5 0 0 1 12.2-2.2A5 5 0 0 1 52 29.5H30a4 4 0 0 1 1-1.5Z" fill="#ffffff" />
              <path d="M16 37 Q28 33 40 37 T62 36" stroke="#538073" stroke-width="1.6" stroke-linecap="round" />
            </svg>

            <svg v-else-if="option.value === 'clear'" viewBox="0 0 76 48" fill="none">
              <defs>
                <linearGradient :id="`${uid}-w-clear`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#9ad0e5" />
                  <stop offset="100%" stop-color="#e9f4e2" />
                </linearGradient>
              </defs>
              <rect width="76" height="48" :fill="`url(#${uid}-w-clear)`" />
              <circle cx="38" cy="19" r="8.5" fill="#f5c44d" />
              <g stroke="#f5c44d" stroke-width="1.6" stroke-linecap="round">
                <line x1="38" y1="6" x2="38" y2="8.5" />
                <line x1="38" y1="29.5" x2="38" y2="32" />
                <line x1="25" y1="19" x2="27.5" y2="19" />
                <line x1="48.5" y1="19" x2="51" y2="19" />
                <line x1="29" y1="10" x2="30.8" y2="11.8" />
                <line x1="45.2" y1="26.2" x2="47" y2="28" />
                <line x1="47" y1="10" x2="45.2" y2="11.8" />
                <line x1="30.8" y1="26.2" x2="29" y2="28" />
              </g>
              <path d="M0 39 Q22 33 44 38 T76 37 V48 H0 Z" fill="#46795f" />
            </svg>

            <svg v-else viewBox="0 0 76 48" fill="none">
              <defs>
                <linearGradient :id="`${uid}-w-rain`" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#5a7682" />
                  <stop offset="100%" stop-color="#93adb3" />
                </linearGradient>
              </defs>
              <rect width="76" height="48" :fill="`url(#${uid}-w-rain)`" />
              <path d="M20 22a7.5 7.5 0 0 1 14-3.1A5.8 5.8 0 0 1 46 21a4.8 4.8 0 0 1 10 2.5H19a4 4 0 0 1 1-1.5Z" fill="#e5edf0" />
              <g stroke="#d5edf7" stroke-width="1.6" stroke-linecap="round">
                <line x1="25" y1="28" x2="22" y2="36" />
                <line x1="36" y1="29" x2="33" y2="37" />
                <line x1="47" y1="28" x2="44" y2="36" />
                <line x1="56" y1="30" x2="53" y2="38" />
              </g>
              <ellipse cx="30" cy="42" rx="7" ry="1.8" stroke="#dceff6" stroke-width="1.1" opacity="0.7" />
            </svg>
          </span>
          <span class="visual-choice-copy">
            <strong>{{ option.label }}</strong>
            <small>{{ option.caption }}</small>
          </span>
          <span v-if="preferences.townWeatherOverride === option.value" class="visual-check" aria-hidden="true">
            <GameIcon name="check" />
          </span>
        </button>
      </div>
    </section>

    <!-- 文字大小 -->
    <section class="settings-block settings-block--divider" aria-labelledby="heading-text-scale">
      <div class="settings-block-head">
        <div>
          <h4 id="heading-text-scale">文字大小</h4>
          <p class="setting-description">调整学习内容与菜单界面的整体文字比例。</p>
        </div>
        <span class="settings-value-pill">{{ Math.round(preferences.textScale * 100) }}%</span>
      </div>

      <div
        id="settings-text-scale"
        class="text-scale-grid"
        role="radiogroup"
        aria-label="文字大小"
      >
        <button
          v-for="(scale, index) in scaleCards"
          :key="scale.value"
          type="button"
          role="radio"
          class="text-scale-card"
          :class="{ 'is-selected': preferences.textScale === scale.value }"
          :aria-checked="preferences.textScale === scale.value"
          :tabindex="preferences.textScale === scale.value ? 0 : -1"
          :data-value="scale.value"
          @click="preferences.textScale = scale.value"
          @keydown="onScaleKeydown($event, index)"
        >
          <span class="text-scale-glyph" :style="{ fontSize: scale.glyphSize }" aria-hidden="true">Aa</span>
          <span class="text-scale-meta">
            <strong>{{ scale.percent }}</strong>
            <small>{{ scale.tag }}</small>
          </span>
        </button>
      </div>

      <div class="text-scale-preview" aria-label="文字大小示例">
        <span class="preview-tag">实时示例</span>
        <p class="text-scale-sample">
          在青松学镇用 Python 解决真实问题。
        </p>
      </div>
    </section>

    <!-- 减少界面动效 -->
    <section class="settings-block settings-block--divider" aria-labelledby="heading-reduce-motion">
      <div class="settings-switch-row">
        <label for="settings-reduce-motion" class="setting-copy">
          <strong id="heading-reduce-motion">减少界面动效</strong>
          <span id="settings-motion-description" class="setting-description">
            减少过渡动画与光影粒子，对话直接显示全文。
          </span>
          <span v-if="systemMotionOnly" class="setting-status">设备已启用减少动态效果</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-reduce-motion"
            v-model="preferences.reduceMotion"
            type="checkbox"
            role="switch"
            aria-describedby="settings-motion-description"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <div class="motion-compare-grid" role="radiogroup" aria-label="界面动效">
        <button
          type="button"
          class="motion-mode-card"
          :class="{ 'is-selected': !preferences.reduceMotion }"
          role="radio"
          :aria-checked="!preferences.reduceMotion"
          :tabindex="!preferences.reduceMotion ? 0 : -1"
          @keydown="onModeKeydown($event, 0)"
          @click="preferences.reduceMotion = false"
        >
          <span class="motion-diagram" aria-hidden="true">
            <svg viewBox="0 0 80 46" fill="none">
              <rect x="2" y="2" width="76" height="42" rx="7" fill="#fffaf0" stroke="#d5c7ab" />
              <circle cx="26" cy="23" r="12" stroke="#99b694" stroke-width="1.2" stroke-dasharray="3 2" />
              <circle cx="26" cy="23" r="6" fill="#284b43" opacity="0.88" />
              <path d="M44 16 H68 M44 23 H63 M44 30 H57" stroke="#8aa385" stroke-width="2.4" stroke-linecap="round" />
              <circle cx="66" cy="11" r="2" fill="#e6be76" />
              <circle cx="59" cy="35" r="1.6" fill="#e6be76" />
            </svg>
          </span>
          <span class="motion-mode-copy">
            <strong>标准流光动效</strong>
            <small>保留淡入淡出、点击涟漪与浮尘光效</small>
          </span>
        </button>

        <button
          type="button"
          class="motion-mode-card"
          :class="{ 'is-selected': preferences.reduceMotion }"
          role="radio"
          :aria-checked="preferences.reduceMotion"
          :tabindex="preferences.reduceMotion ? 0 : -1"
          @keydown="onModeKeydown($event, 1)"
          @click="preferences.reduceMotion = true"
        >
          <span class="motion-diagram" aria-hidden="true">
            <svg viewBox="0 0 80 46" fill="none">
              <rect x="2" y="2" width="76" height="42" rx="7" fill="#fffaf0" stroke="#c5d3b8" />
              <rect x="12" y="12" width="56" height="22" rx="4" fill="#e9f0e2" stroke="#9eb592" />
              <path d="M20 20 H60 M20 27 H50" stroke="#284b43" stroke-width="2.4" stroke-linecap="round" />
            </svg>
          </span>
          <span class="motion-mode-copy">
            <strong>静谧直显模式</strong>
            <small>关闭过渡与装饰粒子，对话立即呈现全文</small>
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import {
  textScales,
  townTimeOptions,
  townWeatherOptions,
  useUiPreferences,
  type TownTimeOverride,
  type TownWeatherOverride,
} from "../../shared/uiPreferences";
import { handleRadioGroupKeydown } from "./radioKeyNav";

const preferences = useUiPreferences();
const uid = useId();

const timeCaptions: Record<TownTimeOverride, string> = {
  auto: "随本机时间",
  dawn: "晨曦初升",
  day: "晴朗正午",
  dusk: "暖金黄昏",
  night: "星空静夜",
};

const weatherCaptions: Record<TownWeatherOverride, string> = {
  auto: "按日期变化",
  clear: "晴空微风",
  rain: "细雨青松",
};

const timeCards = townTimeOptions.map((option) => ({
  ...option,
  caption: timeCaptions[option.value],
}));

const weatherCards = townWeatherOptions.map((option) => ({
  ...option,
  caption: weatherCaptions[option.value],
}));

const scaleMeta: Record<(typeof textScales)[number], { tag: string; glyphSize: string }> = {
  1: { tag: "标准", glyphSize: "0.95rem" },
  1.25: { tag: "舒适", glyphSize: "1.15rem" },
  1.5: { tag: "较大", glyphSize: "1.35rem" },
  2: { tag: "超大", glyphSize: "1.6rem" },
};

const scaleCards = textScales.map((value) => ({
  value,
  percent: `${Math.round(value * 100)}%`,
  tag: scaleMeta[value].tag,
  glyphSize: scaleMeta[value].glyphSize,
}));

const systemMotionOnly = computed(() => preferences.reducedMotion && !preferences.reduceMotion);

function onTimeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(
    event,
    timeCards.map((item) => item.value),
    index,
    (value) => {
      preferences.townTimeOverride = value;
    },
  );
}

function onWeatherKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(
    event,
    weatherCards.map((item) => item.value),
    index,
    (value) => {
      preferences.townWeatherOverride = value;
    },
  );
}

function onScaleKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(
    event,
    scaleCards.map((item) => item.value),
    index,
    (value) => {
      preferences.textScale = value;
    },
  );
}
function onModeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(event, [false, true], index, value => {
    preferences.reduceMotion = value;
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

.setting-description {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.settings-value-pill {
  padding: 2px 10px;
  border-radius: 999px;
  background: #e8efe1;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* 图形选择卡 */
.visual-card-grid {
  display: grid;
  gap: 10px;
}

.visual-card-grid--five {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.4rem), 1fr));
}

.visual-card-grid--three {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 11.5rem), 1fr));
}

.visual-choice-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 8px;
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

.visual-choice-card--horizontal {
  flex-direction: row;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
}

.visual-choice-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.visual-choice-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.visual-scene {
  display: block;
  width: 100%;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid #d7c7a980;
  line-height: 0;
}

.visual-scene svg {
  display: block;
  width: 100%;
  height: auto;
}

.visual-scene--weather {
  width: 68px;
  flex-shrink: 0;
}

.visual-choice-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.visual-choice-copy strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
  line-height: 1.35;
}

.visual-choice-copy small {
  color: var(--game-muted);
  font-size: 0.75rem;
  line-height: 1.35;
}

.visual-check {
  position: absolute;
  top: 6px;
  right: 6px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--game-forest);
  color: #fff8e8;
}

.visual-check > .game-icon {
  width: 12px;
  height: 12px;
}

/* 文字大小阶梯选择卡 */
.text-scale-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr));
  gap: 10px;
}

.text-scale-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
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

.text-scale-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.text-scale-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.text-scale-glyph {
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-weight: 700;
  line-height: 1;
}

.text-scale-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.text-scale-meta strong {
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-variant-numeric: tabular-nums;
}

.text-scale-meta small {
  color: var(--game-muted);
  font-size: 0.75rem;
}

.text-scale-preview {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 14px;
  border-radius: var(--game-control-radius);
  background: #f4ecdc;
}

.preview-tag {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 5px;
  background: #e5dac3;
  color: #6b5b43;
  font-size: 0.75rem;
  font-weight: 600;
}

.text-scale-sample {
  font-size: 0.9375rem;
  margin: 0;
  color: var(--game-ink);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* 减少界面动效双态对照 */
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

.setting-status {
  color: #2f5c4a;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.motion-compare-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.motion-mode-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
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

.motion-mode-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.motion-mode-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.motion-diagram {
  width: 72px;
  flex-shrink: 0;
  line-height: 0;
}

.motion-diagram svg {
  display: block;
  width: 100%;
  height: auto;
}

.motion-mode-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.motion-mode-copy strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.motion-mode-copy small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

@media (max-width: 720px) {
  .motion-compare-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .visual-choice-card,
  .text-scale-card,
  .motion-mode-card {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .visual-choice-card,
html[data-reduced-motion="true"] .game-workspace .text-scale-card,
html[data-reduced-motion="true"] .game-workspace .motion-mode-card {
  transition: none;
}
</style>
