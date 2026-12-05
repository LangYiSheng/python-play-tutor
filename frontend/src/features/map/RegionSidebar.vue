<template>
  <aside class="map-sidebar" aria-label="开放章节列表与详情">
    <div class="sidebar-top-header">
      <h3>章节</h3>
      <span class="sidebar-count">已开放 {{ unlockedCount }} / {{ chapters.length }}</span>
    </div>

    <div class="sidebar-list" aria-label="章节列表">
      <button
        v-for="ch in chapters"
        :key="ch.id"
        type="button"
        class="chapter-row"
        :class="{
          'is-current': ch.id === currentChapterId,
          'is-selected': ch.id === selectedChapterId,
          'is-locked': !ch.unlocked,
        }"
        :title="`第 ${ch.order} 章 · ${ch.title}`"
        :aria-label="`选择第 ${ch.order} 章 ${ch.title}`"
        :aria-pressed="ch.id === selectedChapterId"
        @click="$emit('select-chapter', ch.id)"
      >
        <div class="ch-row-top">
          <div class="ch-row-left">
            <span class="ch-status-icon" :class="statusToneClass(ch)">
              <GameIcon :name="statusIcon(ch)" />
            </span>
            <span class="ch-pill">
              <span
                class="ch-color-dot"
                :style="{ backgroundColor: chapterBadgeColor(ch) }"
                aria-hidden="true"
              />
              <span>第 {{ ch.order }} 章</span>
            </span>
            <span v-if="ch.id === currentChapterId" class="ch-here-tag">当前所在</span>
          </div>
          <span class="ch-row-stars">
            <template v-if="!ch.unlocked">
              <GameIcon name="lock" />
            </template>
            <template v-else-if="ch.stars && ch.stars.threshold > 0">
              <span>{{ ch.stars.earned }}/{{ ch.stars.threshold }}</span>
              <GameIcon name="star" class="star-accent" />
            </template>
            <template v-else-if="ch.completed">
              <GameIcon name="check" class="done-accent" />
            </template>
          </span>
        </div>
        <div class="ch-row-title">{{ ch.title }}</div>
      </button>
    </div>

    <section v-if="selected" class="sidebar-detail" aria-label="所选章节详情">
      <h3 class="detail-title" :title="`第 ${selected.order} 章 · ${selected.title}`">
        第 {{ selected.order }} 章 · {{ selected.title }}
      </h3>

      <div class="detail-tags">
        <span v-if="selected.id === currentChapterId" class="detail-tag is-current">当前所在</span>
        <span v-if="!selected.unlocked" class="detail-tag is-locked">
          <GameIcon name="lock" />未解锁
        </span>
        <span v-else-if="selected.pendingRetry" class="detail-tag is-amber">
          <GameIcon name="alertCircle" />测验待补答
        </span>
        <span v-else-if="selected.completed" class="detail-tag is-done">
          <GameIcon name="check" />已通关
        </span>
        <span v-else class="detail-tag">探索中</span>
      </div>

      <template v-if="selected.stars">
        <div class="region-progress-block" :class="{ 'is-complete': selected.completed }">
          <div class="region-progress-head">
            <span class="region-progress-text">{{ starSummaryText(selected) }}</span>
            <span v-if="selected.stars.threshold > 0" class="region-progress-pct">
              {{ Math.min(100, Math.floor((selected.stars.earned / selected.stars.threshold) * 100)) }}%
            </span>
          </div>
          <progress
            v-if="selected.stars.threshold > 0"
            class="support-progress-bar"
            :max="selected.stars.threshold"
            :value="Math.min(selected.stars.earned, selected.stars.threshold)"
            :aria-label="`${selected.title}星数进度`"
          />
        </div>

        <dl class="detail-tasks">
          <div
            v-for="row in selected.details"
            :key="row.kind"
            class="task-row"
            :data-tone="row.tone"
          >
            <dt>
              <GameIcon :name="row.tone === 'done' ? 'check' : row.icon" />
              <span>{{ row.label }}</span>
            </dt>
            <dd>
              <span>{{ row.status }}</span>
              <span v-if="row.hasBar" class="task-bar" aria-hidden="true">
                <span
                  class="task-bar-fill"
                  :class="{ 'is-full': row.done >= row.total }"
                  :style="{ width: `${Math.min(100, Math.round((row.done / row.total) * 100))}%` }"
                />
              </span>
            </dd>
          </div>
        </dl>
      </template>
      <p v-else class="detail-empty-progress">尚未取得本章任务进度</p>

      <p v-if="!selected.unlocked && selected.lockReason" class="lock-reason">
        {{ selected.lockReason }}
      </p>

      <div class="detail-actions">
        <template v-if="!selected.unlocked">
          <button
            type="button"
            class="primary"
            disabled
            :title="selected.lockReason || undefined"
          >
            <GameIcon name="lock" />
            <span>尚未解锁</span>
          </button>
          <button type="button" class="town-secondary" disabled>
            <GameIcon name="map" />
            <span>查看小镇</span>
          </button>
        </template>
        <template v-else-if="selected.id === currentChapterId">
          <button
            type="button"
            class="primary"
            @click="$emit('view-town', selected.id)"
          >
            <GameIcon name="map" />
            <span>查看小镇</span>
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="primary"
            @click="$emit('teleport', selected.id)"
          >
            <GameIcon name="sparkles" />
            <span>传送至此章</span>
          </button>
          <button
            type="button"
            class="town-secondary"
            @click="$emit('view-town', selected.id)"
          >
            <GameIcon name="map" />
            <span>查看小镇</span>
          </button>
        </template>
      </div>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { TOWN_THEME_PALETTES } from "./palette";
import type { RegionChapterItem } from "./types";

const props = defineProps<{
  chapters: readonly RegionChapterItem[];
  currentChapterId: number | null;
  selectedChapterId: number | null;
}>();

defineEmits<{
  "select-chapter": [chapterId: number];
  teleport: [chapterId: number];
  "view-town": [chapterId: number];
}>();

const unlockedCount = computed(() => props.chapters.filter((ch) => ch.unlocked).length);
const selected = computed(
  () => props.chapters.find((ch) => ch.id === props.selectedChapterId) ?? props.chapters[0] ?? null,
);

function chapterBadgeColor(ch: RegionChapterItem): string {
  if (!ch.unlocked) return "#9e907b";
  return (TOWN_THEME_PALETTES[ch.theme] ?? TOWN_THEME_PALETTES.spring_academy).badgeColor;
}

function statusIcon(
  ch: RegionChapterItem,
): "lock" | "alertCircle" | "compass" | "check" | "flag" {
  if (!ch.unlocked) return "lock";
  if (ch.pendingRetry) return "alertCircle";
  if (ch.id === props.currentChapterId) return "compass";
  if (ch.completed) return "check";
  return "flag";
}

function statusToneClass(ch: RegionChapterItem): string {
  if (!ch.unlocked) return "is-locked";
  if (ch.pendingRetry) return "is-amber";
  if (ch.id === props.currentChapterId) return "is-current";
  if (ch.completed) return "is-done";
  return "is-open";
}

function starSummaryText(ch: RegionChapterItem): string {
  const s = ch.stars;
  if (!s) return "尚未取得本章任务进度";
  if (s.bossReopened > 0) return `测验有更新待补答 · 已获 ${s.earned}★`;
  if (s.threshold > 0) {
    return `本章星数 ${s.earned} / ${s.threshold} ★`;
  }
  if (s.totalMax > 0) return `已获 ${s.earned} / ${s.totalMax} ★`;
  return "本章暂未布置星级任务";
}
</script>
