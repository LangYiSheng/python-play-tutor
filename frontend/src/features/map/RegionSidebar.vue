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
          'is-current': !inMarket && ch.id === currentChapterId,
          'is-selected': selectedTarget?.kind === 'chapter' && selectedTarget.id === ch.id,
          'is-locked': !ch.unlocked,
        }"
        :title="`第 ${ch.order} 章 · ${ch.title}`"
        :aria-label="`选择第 ${ch.order} 章 ${ch.title}`"
        :aria-pressed="selectedTarget?.kind === 'chapter' && selectedTarget.id === ch.id"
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
            <span v-if="!inMarket && ch.id === currentChapterId" class="ch-here-tag">当前所在</span>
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

      <template v-if="chapters.length">
        <div class="sidebar-list-divider" aria-hidden="true">生活区</div>
        <button
          type="button"
          class="chapter-row chapter-row--market"
          :class="{
            'is-current': inMarket,
            'is-selected': selectedTarget?.kind === 'market',
            'is-locked': !marketUnlocked,
          }"
          title="松荫集 · 生活区"
          aria-label="选择松荫集"
          :aria-pressed="selectedTarget?.kind === 'market'"
          @click="$emit('select-market')"
        >
          <div class="ch-row-top">
            <div class="ch-row-left">
              <span class="ch-status-icon" :class="marketStatusToneClass">
                <GameIcon :name="marketUnlocked ? (inMarket ? 'compass' : 'sparkles') : 'lock'" />
              </span>
              <span class="ch-pill ch-pill--market">
                <span
                  class="ch-color-dot"
                  :style="{ backgroundColor: marketUnlocked ? '#c98a3a' : '#9e907b' }"
                  aria-hidden="true"
                />
                <span>生活区</span>
              </span>
              <span v-if="inMarket" class="ch-here-tag">你在这里</span>
            </div>
            <span class="ch-row-stars">
              <GameIcon v-if="!marketUnlocked" name="lock" />
              <span v-else class="market-row-badge">集市</span>
            </span>
          </div>
          <div class="ch-row-title">松荫集</div>
        </button>
      </template>
    </div>

    <section
      v-if="selectedTarget?.kind === 'market'"
      class="sidebar-detail sidebar-detail--market"
      aria-label="松荫集详情"
    >
      <div class="market-detail-head">
        <span
          class="market-lantern-badge"
          :class="{ 'is-locked': !marketUnlocked, 'is-current': inMarket }"
          aria-hidden="true"
        >
          <GameIcon :name="marketUnlocked ? 'sparkles' : 'lock'" />
        </span>
        <div class="market-detail-titles">
          <h3 class="detail-title">松荫集</h3>
          <span class="market-detail-sub">生活区 · 不计入章节进度</span>
        </div>
      </div>

      <div class="detail-tags">
        <span v-if="inMarket" class="detail-tag is-current">你在这里</span>
        <span v-if="!marketUnlocked" class="detail-tag is-locked">
          <GameIcon name="lock" />未解锁
        </span>
        <span v-else class="detail-tag is-market">林间集市</span>
      </div>

      <p class="detail-purpose">
        青松郡松林深处的常驻生活集市，可购置装束、探望伴宠、布置小屋与查阅全课资料。
      </p>

      <div class="market-facility-grid" aria-label="松荫集主要设施">
        <span v-for="fac in MARKET_FACILITIES" :key="fac.id" class="market-facility-cell">
          <GameIcon :name="fac.icon" />
          <span>{{ fac.label }}</span>
        </span>
      </div>

      <template v-if="!marketUnlocked">
        <p class="lock-reason">{{ marketLockedReason || "通关第 1 章后开放" }}</p>
        <div v-if="firstChapterProgress" class="region-progress-block">
          <div class="region-progress-head">
            <span class="region-progress-text">{{ firstChapterProgress.label }}</span>
            <span class="region-progress-pct">{{ firstChapterProgress.pct }}%</span>
          </div>
          <progress
            class="support-progress-bar"
            :max="firstChapterProgress.max"
            :value="firstChapterProgress.value"
            :aria-label="firstChapterProgress.ariaLabel"
          />
        </div>
      </template>

      <div class="detail-actions">
        <template v-if="!marketUnlocked">
          <button
            type="button"
            class="primary"
            disabled
            :title="marketLockedReason || '通关第 1 章后开放'"
          >
            <GameIcon name="lock" />
            <span>查看松荫集</span>
          </button>
          <button
            type="button"
            class="town-secondary"
            disabled
            :title="marketLockedReason || '通关第 1 章后开放'"
          >
            <GameIcon name="lock" />
            <span>前往松荫集</span>
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="primary"
            @click="$emit('view-market')"
          >
            <GameIcon name="map" />
            <span>查看松荫集</span>
          </button>
          <button
            v-if="inMarket"
            type="button"
            class="town-secondary"
            :disabled="marketBusy"
            @click="$emit('leave-market')"
          >
            <GameIcon name="arrowLeft" />
            <span>{{ marketBusy ? "返回中…" : `返回${returnChapterLabel}` }}</span>
          </button>
          <button
            v-else
            type="button"
            class="town-secondary"
            :disabled="marketBusy"
            @click="$emit('enter-market')"
          >
            <GameIcon name="sparkles" />
            <span>{{ marketBusy ? "前往中…" : "前往松荫集" }}</span>
          </button>
        </template>
      </div>
    </section>

    <section v-else-if="selected" class="sidebar-detail" aria-label="所选章节详情">
      <h3 class="detail-title" :title="`第 ${selected.order} 章 · ${selected.title}`">
        第 {{ selected.order }} 章 · {{ selected.title }}
      </h3>

      <div class="detail-tags">
        <span v-if="!inMarket && selected.id === currentChapterId" class="detail-tag is-current">当前所在</span>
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
        <template v-else-if="!inMarket && selected.id === currentChapterId">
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
import type { MapTarget, RegionChapterItem } from "./types";

const MARKET_FACILITIES = [
  { id: "academy", label: "松荫书院", icon: "book" },
  { id: "tailor", label: "衣装染坊", icon: "sparkles" },
  { id: "cottage", label: "学子小屋", icon: "building" },
  { id: "pets", label: "伴宠小院", icon: "leaf" },
  { id: "zen", label: "禅卷书摊", icon: "journal" },
  { id: "plaza", label: "星榜合影墙", icon: "trophy" },
] as const;

const props = defineProps<{
  chapters: readonly RegionChapterItem[];
  currentChapterId: number | null;
  selectedTarget: MapTarget | null;
  marketUnlocked: boolean;
  inMarket: boolean;
  marketBusy: boolean;
  marketLockedReason: string;
  returnChapterLabel: string;
}>();

defineEmits<{
  "select-chapter": [chapterId: number];
  "select-market": [];
  teleport: [chapterId: number];
  "view-town": [chapterId: number];
  "view-market": [];
  "enter-market": [];
  "leave-market": [];
}>();

const unlockedCount = computed(() => props.chapters.filter((ch) => ch.unlocked).length);

const selected = computed(() => {
  const target = props.selectedTarget;
  if (target?.kind === "chapter") {
    return props.chapters.find((ch) => ch.id === target.id) ?? props.chapters[0] ?? null;
  }
  return props.chapters[0] ?? null;
});

const marketStatusToneClass = computed(() => {
  if (!props.marketUnlocked) return "is-locked";
  if (props.inMarket) return "is-current";
  return "is-market";
});

const firstChapterProgress = computed(() => {
  const ch1 = props.chapters[0];
  if (!ch1) return null;
  const s = ch1.stars;
  if (s && s.threshold > 0) {
    return {
      label: `第 ${ch1.order} 章星数 ${s.earned} / ${s.threshold} ★`,
      value: Math.min(s.earned, s.threshold),
      max: s.threshold,
      pct: Math.min(100, Math.floor((s.earned / s.threshold) * 100)),
      ariaLabel: `第 ${ch1.order} 章通关进度`,
    };
  }
  if (s && s.totalMax > 0) {
    return {
      label: `第 ${ch1.order} 章星数 ${s.earned} / ${s.totalMax} ★`,
      value: Math.min(s.earned, s.totalMax),
      max: s.totalMax,
      pct: Math.min(100, Math.floor((s.earned / s.totalMax) * 100)),
      ariaLabel: `第 ${ch1.order} 章通关进度`,
    };
  }
  const done = ch1.completed ? 1 : 0;
  return {
    label: `第 ${ch1.order} 章「${ch1.title}」${ch1.completed ? "已通关" : "进行中"}`,
    value: done,
    max: 1,
    pct: done * 100,
    ariaLabel: `第 ${ch1.order} 章通关进度`,
  };
});

function chapterBadgeColor(ch: RegionChapterItem): string {
  if (!ch.unlocked) return "#9e907b";
  return (TOWN_THEME_PALETTES[ch.theme] ?? TOWN_THEME_PALETTES.spring_academy).badgeColor;
}

function statusIcon(
  ch: RegionChapterItem,
): "lock" | "alertCircle" | "compass" | "check" | "flag" {
  if (!ch.unlocked) return "lock";
  if (ch.pendingRetry) return "alertCircle";
  if (!props.inMarket && ch.id === props.currentChapterId) return "compass";
  if (ch.completed) return "check";
  return "flag";
}

function statusToneClass(ch: RegionChapterItem): string {
  if (!ch.unlocked) return "is-locked";
  if (ch.pendingRetry) return "is-amber";
  if (!props.inMarket && ch.id === props.currentChapterId) return "is-current";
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
