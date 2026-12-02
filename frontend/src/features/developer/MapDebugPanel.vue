<template>
  <div class="developer-panel">
    <section class="developer-section" aria-labelledby="developer-map-debug-overlay">
      <h4 id="developer-map-debug-overlay" class="game-card-title">
        <GameIcon name="grid" />调试叠加层
      </h4>
      <p class="developer-help">
        仅在开发工具权限开启时可用；在小镇画面中可按 <kbd>F2</kbd> 快捷切换叠加层与实时坐标。
      </p>
      <div class="developer-switch-list">
        <div class="developer-switch-row">
          <label for="developer-debug-enabled" class="developer-switch-copy">
            <strong>启用地图调试叠加层</strong>
            <span>在画面上显示调试图层并在右上角展示实时格坐标与街区状态（快捷键 F2）。</span>
          </label>
          <span class="game-switch">
            <input
              id="developer-debug-enabled"
              v-model="mapDebug.enabled"
              type="checkbox"
              role="switch"
            />
            <span class="game-switch-track" aria-hidden="true"></span>
          </span>
        </div>
        <div class="developer-switch-row">
          <label for="developer-debug-colliders" class="developer-switch-copy">
            <strong>碰撞体与屋檐/树冠穿透区</strong>
            <span>红色为实体碰撞箱，蓝色为水域岸线，青色为屋檐与树冠半透明遮挡区。</span>
          </label>
          <span class="game-switch">
            <input
              id="developer-debug-colliders"
              v-model="mapDebug.colliders"
              type="checkbox"
              role="switch"
              :disabled="!mapDebug.enabled"
            />
            <span class="game-switch-track" aria-hidden="true"></span>
          </span>
        </div>
        <div class="developer-switch-row">
          <label for="developer-debug-routes" class="developer-switch-copy">
            <strong>路网骨架与寻路格</strong>
            <span>展示主干石板路、广场寻路加权格与道路骨架折线。</span>
          </label>
          <span class="game-switch">
            <input
              id="developer-debug-routes"
              v-model="mapDebug.routes"
              type="checkbox"
              role="switch"
              :disabled="!mapDebug.enabled"
            />
            <span class="game-switch-track" aria-hidden="true"></span>
          </span>
        </div>
        <div class="developer-switch-row">
          <label for="developer-debug-anchors" class="developer-switch-copy">
            <strong>交互锚点与触发半径</strong>
            <span>标注建筑传送入口、关闭民居锚点及户外轻互动点触发圈。</span>
          </label>
          <span class="game-switch">
            <input
              id="developer-debug-anchors"
              v-model="mapDebug.anchors"
              type="checkbox"
              role="switch"
              :disabled="!mapDebug.enabled"
            />
            <span class="game-switch-track" aria-hidden="true"></span>
          </span>
        </div>
        <div class="developer-switch-row">
          <label for="developer-debug-autorun" class="developer-switch-copy">
            <strong>默认自动奔跑</strong>
            <span>与「设置 → 操作」联动；开启后移动默认奔跑，自动寻路始终保持加速。</span>
          </label>
          <span class="game-switch">
            <input
              id="developer-debug-autorun"
              v-model="preferences.autoRun"
              type="checkbox"
              role="switch"
            />
            <span class="game-switch-track" aria-hidden="true"></span>
          </span>
        </div>
      </div>
      <div v-if="mapDebug.enabled && mapDebug.telemetry" class="developer-telemetry">
        <span>坐标 {{ mapDebug.telemetry.tileX }}, {{ mapDebug.telemetry.tileY }}</span>
        <span>街区 {{ mapDebug.telemetry.district }}</span>
        <span>缩放 {{ mapDebug.telemetry.zoom }}x</span>
        <span>天色 {{ mapDebug.telemetry.phaseLabel }}{{ mapDebug.telemetry.raining ? " · 细雨" : "" }}</span>
      </div>
    </section>

    <section class="developer-section developer-debug-atmosphere" aria-labelledby="developer-map-debug-atmosphere">
      <h4 id="developer-map-debug-atmosphere" class="game-card-title">
        <GameIcon name="compass" />小镇时辰与天气快捷预览
      </h4>
      <p class="developer-help">
        与「设置 → 界面」中的时辰与天气偏好联动，仅影响本机室外渲染，不写入服务端学习记录。
      </p>
      <div class="developer-columns">
        <label class="town-field" for="developer-debug-time">
          小镇时辰
          <GameSelect
            id="developer-debug-time"
            v-model="preferences.townTimeOverride"
            aria-label="调试预览小镇时辰"
            :options="[...townTimeOptions]"
          />
        </label>
        <label class="town-field" for="developer-debug-weather">
          小镇天气
          <GameSelect
            id="developer-debug-weather"
            v-model="preferences.townWeatherOverride"
            aria-label="调试预览小镇天气"
            :options="[...townWeatherOptions]"
          />
        </label>
      </div>
      <div class="developer-actions developer-debug-actions">
        <button
          type="button"
          class="town-secondary"
          :disabled="isDefaultAtmosphere"
          @click="restoreAutoAtmosphere"
        >
          <GameIcon name="refresh" />恢复跟随现实
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GameSelect from "../../shared/GameSelect.vue";
import {
  townTimeOptions,
  townWeatherOptions,
  useUiPreferences,
} from "../../shared/uiPreferences";
import { mapDebug } from "./mapDebug";

const preferences = useUiPreferences();
const isDefaultAtmosphere = computed(
  () =>
    preferences.townTimeOverride === "auto" &&
    preferences.townWeatherOverride === "auto",
);

function restoreAutoAtmosphere() {
  preferences.townTimeOverride = "auto";
  preferences.townWeatherOverride = "auto";
}
</script>
