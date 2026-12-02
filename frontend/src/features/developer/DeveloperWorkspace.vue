<template>
  <section class="town-workspace developer-workspace">
    <div v-if="allowed" class="town-book developer-book">
      <aside class="town-sidebar">
        <nav class="town-directory" role="tablist" aria-label="开发工具分类" aria-orientation="vertical">
          <button
            v-for="tab in tabs" :id="`developer-tab-${tab.id}`" :key="tab.id"
            class="town-directory-item" :class="{ 'is-current': activeTab === tab.id }"
            role="tab" :aria-selected="activeTab === tab.id" :aria-controls="`developer-panel-${tab.id}`"
            :tabindex="activeTab === tab.id ? 0 : -1"
            @click="activeTab = tab.id" @keydown="moveTab($event, tab.id)"
          >
            <GameIcon :name="tab.icon" /><span>{{ tab.label }}</span><GameIcon name="chevron" />
          </button>
        </nav>
      </aside>
      <main class="town-content developer-content">
        <header class="developer-heading">
          <h3 class="game-card-title"><GameIcon :name="selected.icon" />{{ selected.label }}</h3>
        </header>
        <div :id="`developer-panel-${activeTab}`" role="tabpanel" :aria-labelledby="`developer-tab-${activeTab}`">
          <MapDebugPanel v-show="activeTab === 'map-debug'" />
          <AccountPanel v-show="activeTab === 'progress'" :key="`progress-${identity}`" />
          <template v-if="activeTab === 'stage' || activeTab === 'content'">
            <p v-if="!classroom" class="developer-help developer-unavailable">请先选择已加入的班级。</p>
            <template v-else>
              <div v-if="loading && !overview" class="town-empty" role="status">正在加载开发工具…</div>
              <div v-if="loadError" class="developer-load-error">
                <ToolFeedback :error="loadError" />
                <button type="button" class="town-secondary" :disabled="busy || loading" @click="load">重新加载</button>
              </div>
              <template v-if="overview">
                <StageControlPanel v-show="activeTab === 'stage'" :key="`stage-${identity}`" />
                <ContentPanel v-show="activeTab === 'content'" :key="`content-${identity}`" />
              </template>
            </template>
          </template>
        </div>
      </main>
    </div>
    <p v-else class="developer-unavailable" role="alert">当前账户未开放开发工具。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import AccountPanel from "./AccountPanel.vue";
import ContentPanel from "./ContentPanel.vue";
import MapDebugPanel from "./MapDebugPanel.vue";
import StageControlPanel from "./StageControlPanel.vue";
import ToolFeedback from "./ToolFeedback.vue";
import { createDeveloperTools } from "./useDeveloperTools";
import type { DeveloperTab } from "./types";
import "./developer.css";

const tabs = [
  { id: "stage", label: "关卡与传送", icon: "compass" },
  { id: "content", label: "内容直达", icon: "book" },
  { id: "progress", label: "进度与重置", icon: "refresh" },
  { id: "map-debug", label: "地图与调试", icon: "grid" },
] as const;
const { activeTab, allowed, classroom, overview, loading, loadError, busy, identity, load } = createDeveloperTools();
const selected = computed(() => tabs.find(tab => tab.id === activeTab.value)!);

async function moveTab(event: KeyboardEvent, id: DeveloperTab) {
  const index = tabs.findIndex(tab => tab.id === id);
  const offset = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1
    : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
  if (!offset && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
    : (index + offset + tabs.length) % tabs.length;
  activeTab.value = tabs[next]!.id;
  await nextTick();
  document.getElementById(`developer-tab-${activeTab.value}`)?.focus();
}
</script>
