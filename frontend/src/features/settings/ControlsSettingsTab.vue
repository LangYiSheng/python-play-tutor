<template>
  <div class="settings-tab-stack">
    <!-- 自动奔跑双卡片图形对照 -->
    <section class="settings-block" aria-labelledby="heading-auto-run">
      <div class="settings-switch-row">
        <label for="settings-auto-run" class="setting-copy">
          <strong id="heading-auto-run">自动奔跑</strong>
          <span class="setting-description">决定按键移动的默认步速；点击道路自动赶路时始终保持加速。</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-auto-run"
            v-model="preferences.autoRun"
            type="checkbox"
            role="switch"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <div class="run-mode-grid" role="radiogroup" aria-label="移动步速">
        <button
          type="button"
          class="run-mode-card"
          :class="{ 'is-selected': preferences.autoRun }"
          role="radio"
          :aria-checked="preferences.autoRun"
          :tabindex="preferences.autoRun ? 0 : -1"
          @keydown="onModeKeydown($event, 0)"
          @click="preferences.autoRun = true"
        >
          <div class="run-mode-top">
            <span class="run-illustration" aria-hidden="true">
              <svg viewBox="0 0 64 44" fill="none">
                <rect width="64" height="44" rx="8" fill="#edf3e6" />
                <g stroke="#87a683" stroke-width="2" stroke-linecap="round">
                  <line x1="8" y1="15" x2="18" y2="15" />
                  <line x1="6" y1="22" x2="15" y2="22" />
                  <line x1="10" y1="29" x2="18" y2="29" />
                </g>
                <circle cx="40" cy="12" r="4.5" fill="#284b43" />
                <path
                  d="M37 18 L43 22 L49 18 M39 20 L35 29 L28 34 M40 25 L47 30 L52 36"
                  stroke="#284b43"
                  stroke-width="2.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <div class="run-mode-title">
              <strong>默认奔跑</strong>
              <span class="run-badge">推荐</span>
            </div>
            <span v-if="preferences.autoRun" class="run-check" aria-hidden="true">
              <GameIcon name="check" />
            </span>
          </div>
          <ul class="run-formula-list">
            <li><kbd class="keycap-mini">WASD</kbd><span>默认<strong>奔跑</strong></span></li>
            <li><span>按住</span><kbd class="keycap-mini">Shift</kbd><span>临时<strong>慢步</strong></span></li>
          </ul>
        </button>

        <button
          type="button"
          class="run-mode-card"
          :class="{ 'is-selected': !preferences.autoRun }"
          role="radio"
          :aria-checked="!preferences.autoRun"
          :tabindex="!preferences.autoRun ? 0 : -1"
          @keydown="onModeKeydown($event, 1)"
          @click="preferences.autoRun = false"
        >
          <div class="run-mode-top">
            <span class="run-illustration" aria-hidden="true">
              <svg viewBox="0 0 64 44" fill="none">
                <rect width="64" height="44" rx="8" fill="#f6efe0" />
                <circle cx="33" cy="12" r="4.5" fill="#5e513e" />
                <path
                  d="M33 17 V27 M33 20 L27 25 M33 20 L39 24 M33 27 L28 36 M33 27 L38 36"
                  stroke="#5e513e"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                <circle cx="19" cy="36" r="1.4" fill="#b3a182" />
                <circle cx="13" cy="36" r="1.2" fill="#cbbba0" />
              </svg>
            </span>
            <div class="run-mode-title">
              <strong>默认慢步</strong>
              <span class="run-badge is-soft">悠闲</span>
            </div>
            <span v-if="!preferences.autoRun" class="run-check" aria-hidden="true">
              <GameIcon name="check" />
            </span>
          </div>
          <ul class="run-formula-list">
            <li><kbd class="keycap-mini">WASD</kbd><span>默认<strong>慢步</strong></span></li>
            <li><span>按住</span><kbd class="keycap-mini">Shift</kbd><span>加速<strong>奔跑</strong></span></li>
          </ul>
        </button>
      </div>
    </section>

    <!-- 游戏风实体键帽集群操作指南 -->
    <section class="settings-block settings-block--divider controls-guide" aria-label="操作指南">
      <div class="settings-block-head">
        <div>
          <h4>操作指南</h4>
          <p class="setting-description">打开学习内容或对话时，角色会自动暂停移动。</p>
        </div>
      </div>

      <div class="controls-board">
        <!-- 左侧：WASD 倒 T 键帽簇 + 鼠标点击寻路 -->
        <div class="controls-movement-zone">
          <span class="controls-zone-label">角色移动</span>

          <div class="wasd-cluster" aria-label="WASD 移动键">
            <div class="wasd-row">
              <kbd class="keycap keycap--sq">W</kbd>
            </div>
            <div class="wasd-row">
              <kbd class="keycap keycap--sq">A</kbd>
              <kbd class="keycap keycap--sq">S</kbd>
              <kbd class="keycap keycap--sq">D</kbd>
            </div>
            <span class="wasd-alt-hint">也支持方向键 ↑ ← ↓ →</span>
          </div>

          <div class="controls-or-divider" aria-hidden="true"><span>或</span></div>

          <div class="mouse-guide">
            <svg class="mouse-svg" viewBox="0 0 42 52" fill="none" aria-hidden="true">
              <rect x="6" y="4" width="30" height="44" rx="15" fill="#fffdf8" stroke="#bfa982" stroke-width="1.8" />
              <path d="M21 4 V22 M6 22 H36" stroke="#cbb99a" stroke-width="1.4" />
              <path d="M7.2 21 V18 A13.8 13.8 0 0 1 20.2 5.2 V21 Z" fill="#284b43" opacity="0.88" />
              <rect x="19.2" y="10.5" width="3.6" height="7" rx="1.8" fill="#e6be76" />
            </svg>
            <div class="mouse-guide-copy">
              <strong>左键点击道路</strong>
              <small>自动规划路线前往目的地</small>
            </div>
          </div>
        </div>

        <!-- 右侧：常用快捷键帽标牌 -->
        <div class="controls-shortcuts-zone">
          <span class="controls-zone-label">互动与快捷入口</span>
          <dl class="shortcut-list">
            <div class="shortcut-item">
              <dt><kbd class="keycap keycap--wide">Shift</kbd></dt>
              <dd>
                <strong>奔跑 / 慢步</strong>
                <span>按住临时切换步行与奔跑速度</span>
              </dd>
            </div>
            <div class="shortcut-item">
              <dt><kbd class="keycap keycap--sq">E</kbd></dt>
              <dd>
                <strong>互动</strong>
                <span>也可点击附近人物，或使用触屏“互动”</span>
              </dd>
            </div>
            <div class="shortcut-item">
              <dt><kbd class="keycap keycap--sq">J</kbd></dt>
              <dd>
                <strong>任务日志</strong>
                <span>随时查看和追踪当前章节任务</span>
              </dd>
            </div>
            <div class="shortcut-item">
              <dt><kbd class="keycap keycap--wide">Esc</kbd></dt>
              <dd>
                <strong>返回 / 设置</strong>
                <span>返回上一级；在小镇中打开设置</span>
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { handleRadioGroupKeydown } from "./radioKeyNav";
import GameIcon from "../../shared/GameIcon.vue";
import { useUiPreferences } from "../../shared/uiPreferences";

const preferences = useUiPreferences();
function onModeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(event, [true, false], index, value => {
    preferences.autoRun = value;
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

.settings-block-head h4 {
  margin: 0 0 3px;
  color: var(--game-forest);
  font-size: 0.9375rem;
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

/* 自动奔跑双卡片对照 */
.run-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.run-mode-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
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

.run-mode-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.run-mode-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.run-mode-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.run-illustration {
  width: 60px;
  flex-shrink: 0;
  line-height: 0;
}

.run-illustration svg {
  display: block;
  width: 100%;
  height: auto;
}

.run-mode-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.run-mode-title strong {
  color: var(--game-forest);
  font-size: var(--game-body-size);
  font-weight: 700;
}

.run-badge {
  padding: 1px 7px;
  border-radius: 999px;
  background: #d8e7cb;
  color: var(--game-forest);
  font-size: 0.75rem;
  font-weight: 600;
}

.run-badge.is-soft {
  background: #efe6d2;
  color: #776348;
}

.run-check {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--game-forest);
  color: #fff8e8;
}

.run-check > .game-icon {
  width: 13px;
  height: 13px;
}

.run-formula-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 10px 0 0;
  border-top: 1px solid #e5d8c0;
  list-style: none;
  font-size: var(--game-label-size);
  color: var(--game-muted);
}

.run-mode-card.is-selected .run-formula-list {
  border-top-color: #c7d5ba;
}

.run-formula-list li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.run-formula-list strong {
  color: var(--game-forest);
  font-weight: 700;
}

.keycap-mini {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  padding: 2px 7px;
  border: 1px solid #cbbda3;
  border-bottom-width: 2px;
  border-radius: 5px;
  background: #fffdf8;
  color: var(--game-forest);
  font-family: inherit;
  font-size: var(--game-caption-size);
  font-weight: 700;
  line-height: 1.3;
}

/* 实体键帽操作板 */
.controls-board {
  display: grid;
  grid-template-columns: minmax(13.5rem, 0.9fr) minmax(0, 1.3fr);
  gap: 14px;
  align-items: stretch;
}

.controls-movement-zone,
.controls-shortcuts-zone {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--game-radius);
  background: #f5eee0;
}

.controls-zone-label {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.wasd-cluster {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
}

.wasd-row {
  display: flex;
  justify-content: center;
  gap: 6px;
}

.wasd-alt-hint {
  margin-top: 4px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #c7b699;
  border-bottom: 3px solid #bfa984;
  border-radius: 7px;
  background: linear-gradient(180deg, #fffdf8 0%, #f9f1e2 100%);
  color: var(--game-forest);
  font-family: inherit;
  font-size: var(--game-label-size);
  font-weight: 700;
  line-height: 1;
}

.keycap--sq {
  width: 40px;
  height: 38px;
}

.keycap--wide {
  min-width: 56px;
  height: 36px;
  padding: 0 10px;
}

.controls-or-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--game-muted);
  font-size: 0.75rem;
}

.controls-or-divider::before,
.controls-or-divider::after {
  content: "";
  flex: 1;
  height: 1px;
  background: #dfd2b9;
}

.mouse-guide {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.mouse-svg {
  width: 34px;
  height: 42px;
  flex-shrink: 0;
}

.mouse-guide-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mouse-guide-copy strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.mouse-guide-copy small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
}

.shortcut-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.shortcut-item dt {
  display: flex;
  justify-content: center;
  min-width: 58px;
  flex-shrink: 0;
}

.shortcut-item dd {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  min-width: 0;
}

.shortcut-item dd strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.shortcut-item dd span {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

@media (max-width: 820px) {
  .controls-board {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .run-mode-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .run-mode-card {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .run-mode-card {
  transition: none;
}
</style>
