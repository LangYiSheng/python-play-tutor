<template>
  <section
    class="library-chapter"
    :class="{
      'library-chapter--single': single,
      'is-complete': Boolean(progress?.completed),
    }"
    :aria-labelledby="headingId"
  >
    <header class="library-chapter-heading">
      <h3 :id="headingId" class="game-card-title">
        <ChapterNumber v-if="number != null" :number="number" /><GameIcon
          v-else
          name="book"
        />
        <span>{{ title }}</span>
      </h3>
      <div
        v-if="progress"
        class="chapter-group-progress"
        :class="{ 'is-complete': progress.completed }"
      >
        <span class="chapter-group-progress-label"
          ><GameIcon v-if="progress.completed" name="check" />{{ summary }}</span
        >
        <progress
          class="support-progress-bar"
          :value="progress.value"
          :max="progress.max"
          :aria-label="progress.label"
        />
      </div>
      <span v-else-if="summary" class="chapter-group-summary">{{ summary }}</span>
    </header>
    <div class="library-list"><slot /></div>
  </section>
</template>
<script setup lang="ts">
import ChapterNumber from "../shared/ChapterNumber.vue";
import GameIcon from "../shared/GameIcon.vue";
export interface ChapterGroupProgress {
  value: number;
  max: number;
  label: string;
  completed?: boolean;
}
defineProps<{
  title: string;
  number?: number;
  headingId: string;
  summary?: string;
  progress?: ChapterGroupProgress;
  single?: boolean;
}>();
</script>
<style scoped>
.library-chapter {
  margin-bottom: 24px;
}

.library-chapter:last-child {
  margin-bottom: 0;
}

.library-chapter-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid #d9c9ad;
}

.library-chapter .library-chapter-heading > h3.game-card-title {
  margin: 0;
  min-width: 0;
  flex: 1 1 12rem;
  color: var(--game-forest);
  font-size: 0.9375rem;
  line-height: 1.5;
}

.library-chapter-heading h3 > span:last-child {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* Single-chapter role visit stage banner: unifies chapter number, serif title, and progress */
.library-chapter--single > .library-chapter-heading {
  padding: 12px 15px;
  margin-bottom: 14px;
  border: 1px solid #d7c6a7;
  border-radius: var(--game-control-radius);
  background: linear-gradient(180deg, #fffdf6 0%, #f5ede0 100%);
}

.library-chapter--single.is-complete > .library-chapter-heading {
  --chapter-badge-bg: var(--game-forest);
  --chapter-badge-border: var(--game-forest);
  --chapter-badge-color: var(--game-paper-raised);
  border-color: #bdceb0;
  background: linear-gradient(180deg, #eff4e9 0%, #e6eee0 100%);
}

.library-chapter--single > .library-chapter-heading h3 {
  font-size: 1.0625rem;
  line-height: 1.45;
}

.library-chapter--single > .library-chapter-heading h3 > span:last-child {
  font-family: var(--font-heading);
  font-weight: 700;
}

.chapter-group-summary {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid #e0d3ba;
  background: var(--game-paper-raised);
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.4;
}

.chapter-group-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  flex-shrink: 0;
  max-width: 100%;
}

.chapter-group-progress-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.chapter-group-progress-label .game-icon {
  width: 14px;
  height: 14px;
  color: var(--game-forest);
}

.chapter-group-progress.is-complete .chapter-group-progress-label {
  color: var(--game-forest);
  font-weight: 600;
}

.chapter-group-progress .support-progress-bar {
  width: 112px;
  max-width: 100%;
  --support-bar-height: 7px;
  --support-bar-track: #dfd3ba;
}

.library-chapter--single .chapter-group-progress .support-progress-bar {
  width: 136px;
}

.library-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
  gap: 12px;
}

.library-chapter--single > .library-list {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 21.5rem), 1fr));
  gap: 12px;
}

@media (max-width: 700px) {
  .library-list,
  .library-chapter--single > .library-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .chapter-group-progress .support-progress-bar,
  .library-chapter--single .chapter-group-progress .support-progress-bar {
    width: 92px;
  }
}
</style>
