<template>
  <section
    class="teleport-workspace"
    :style="{ '--teleport-cols': gridCols }"
    aria-label="开放章节"
  >
    <article
      v-for="chapter in chapters"
      :key="chapter.id"
      class="teleport-chapter"
      :class="{
        'is-current': chapter.id === session.currentChapterId,
        'is-completed': chapter.cleared,
        'is-locked': !chapter.unlocked,
      }"
    >
      <header class="teleport-heading">
        <div class="teleport-title-group">
          <ChapterNumber :number="chapter.order_index" />
          <h3>{{ chapter.title }}</h3>
        </div>
        <div
          v-if="chapter.id === session.currentChapterId || chapter.cleared || !chapter.unlocked || (chapter.stars?.bossReopened ?? 0) > 0"
          class="teleport-badges"
        >
          <span v-if="chapter.id === session.currentChapterId" class="teleport-badge teleport-current">
            <GameIcon name="compass" />当前所在
          </span>
          <span v-else-if="!chapter.unlocked" class="teleport-badge teleport-locked">
            <GameIcon name="lock" />未解锁
          </span>
          <span v-if="(chapter.stars?.bossReopened ?? 0) > 0" class="teleport-badge teleport-reopened">
            <GameIcon name="alertCircle" />待补答
          </span>
          <span v-else-if="chapter.cleared" class="teleport-badge teleport-cleared">
            <GameIcon name="check" />已通关
          </span>
        </div>
      </header>

      <template v-if="chapter.stars">
        <div class="teleport-progress-block" :class="{ 'is-complete': chapter.cleared }">
          <div class="teleport-progress-head">
            <p class="teleport-progress-text">
              <GameIcon :name="chapter.stars.bossReopened > 0 ? 'alertCircle' : chapter.cleared ? 'check' : 'star'" />
              <span>{{
                chapter.stars.bossReopened > 0
                  ? `测验有更新待补答 · 已获 ${chapter.stars.earned}★`
                  : chapter.stars.threshold > 0
                    ? `本章星数 ${chapter.stars.earned} / ${chapter.stars.threshold} ★${chapter.stars.extraStars > 0 ? `（+${chapter.stars.extraStars}）` : ""}`
                    : chapter.stars.totalMax > 0
                      ? `已获 ${chapter.stars.earned} / ${chapter.stars.totalMax} ★`
                      : "本章暂未布置星级任务"
              }}</span>
            </p>
            <span v-if="chapter.stars.threshold > 0" class="teleport-progress-pct">
              {{ Math.min(100, Math.floor((chapter.stars.earned / chapter.stars.threshold) * 100)) }}%
            </span>
          </div>
          <progress
            v-if="chapter.stars.threshold > 0"
            class="support-progress-bar"
            :max="chapter.stars.threshold"
            :value="Math.min(chapter.stars.earned, chapter.stars.threshold)"
            :aria-label="chapter.title + '星数进度'"
          />
        </div>

        <dl class="teleport-task-details">
          <div
            v-for="detail in chapter.details"
            :key="detail.kind"
            class="teleport-task-row"
            :data-tone="detail.tone"
          >
            <dt>
              <span class="teleport-kind-icon" aria-hidden="true">
                <GameIcon :name="detail.tone === 'done' ? 'check' : detail.icon" />
              </span>
              <span>{{ detail.label }}</span>
            </dt>
            <dd>{{ detail.status }}</dd>
          </div>
        </dl>
      </template>
      <div v-else class="teleport-progress-empty">
        <GameIcon name="clock" />
        <p>尚未取得本章任务进度</p>
      </div>

      <button
        type="button"
        class="teleport-action"
        :class="
          chapter.id === session.currentChapterId
            ? 'town-secondary is-current-action'
            : !chapter.unlocked
              ? 'town-secondary is-locked-action'
              : 'town-primary primary'
        "
        :disabled="chapter.id === session.currentChapterId || !chapter.unlocked"
        :title="chapter.lockReason || undefined"
        @click="session.teleportToChapter(chapter.id, 'statue')"
      >
        <GameIcon
          :name="
            chapter.id === session.currentChapterId
              ? 'leaf'
              : !chapter.unlocked
                ? 'lock'
                : 'compass'
          "
        />
        <span>{{
          chapter.id === session.currentChapterId
            ? "当前章节"
            : !chapter.unlocked
              ? "尚未解锁"
              : "传送至此章"
        }}</span>
      </button>
    </article>

    <div v-if="!chapters.length" class="town-empty teleport-empty">
      <GameIcon name="compass" />
      <p>当前班级暂无开放章节，请等待老师开放课程章节。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import ChapterNumber from "../shared/ChapterNumber.vue";
import GameIcon from "../shared/GameIcon.vue";
import { useSession } from "../shared/session";
import {
  chapterStarSummary,
  isBossTask,
  taskKinds,
  taskRoles,
  taskStars,
  type TaskKind,
} from "../shared/chapterTasks";

const kindIcons: Record<TaskKind, "book" | "practice" | "code" | "shield"> = {
  reading: "book",
  objective: "practice",
  programming: "code",
  assessment: "shield",
};

const session = useSession();

const chapters = computed(() =>
  session.orderedChapters.map((chapter) => {
    const tasks = session.taskChapters.find((item) => item.id === chapter.id);
    const stars = chapterStarSummary(tasks);
    const cleared = Boolean(stars?.chapterCleared);
    const details = taskKinds.map((kind) => {
      const items = tasks?.tasks.filter((task) => task.kind === kind) ?? [];
      if (kind === "assessment") {
        const reopened = items.filter((t) => t.reopened).length;
        const done = items.filter((t) => t.completed && !t.reopened).length;
        const status = !items.length
          ? "无考核"
          : reopened > 0
            ? `有 ${reopened} 份待补答`
            : done === items.length
              ? `已完成 ${done} / ${items.length}`
              : stars?.bossUnlocked
                ? `已解锁 · ${done} / ${items.length}`
                : "未达星数门槛";
        const tone: "done" | "active" | "none" = !items.length
          ? "none"
          : done === items.length && reopened === 0
            ? "done"
            : "active";
        return {
          kind,
          icon: kindIcons[kind],
          label: taskRoles[kind].label,
          status,
          tone,
        };
      }
      const earned = items.reduce((sum, task) => sum + (isBossTask(task) ? 0 : taskStars(task)), 0);
      const max = items.reduce((sum, task) => sum + (task.max_stars ?? 3), 0);
      const status = !items.length ? "无任务" : `${earned} / ${max} ★`;
      const tone: "done" | "active" | "none" = !items.length
        ? "none"
        : earned >= max
          ? "done"
          : "active";
      return {
        kind,
        icon: kindIcons[kind],
        label: kind === "reading" ? "课件阅读" : taskRoles[kind].label,
        status,
        tone,
      };
    });
    const unlocked = session.isChapterUnlocked(chapter.id);
    const lockReason = session.chapterLockReason(chapter.id);
    return { ...chapter, stars, cleared, unlocked, lockReason, details };
  }),
);
const gridCols = computed(() => Math.min(Math.max(chapters.value.length, 1), 3));
</script>

<style scoped>
.teleport-workspace {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 20.5rem), 1fr));
  gap: var(--game-gap);
  align-content: start;
  flex: 0 1 auto;
  width: calc(var(--teleport-cols, 1) * 23.5rem + (var(--teleport-cols, 1) - 1) * var(--game-gap));
  min-width: 100%;
  max-width: 100%;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.teleport-chapter {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: var(--game-panel-padding);
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
  color: var(--game-ink);
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.teleport-chapter:hover:not(.is-current):not(.is-locked) {
  border-color: #bfa982;
  background: #fdf8ee;
}

.teleport-chapter.is-current {
  --chapter-badge-bg: var(--game-forest);
  --chapter-badge-border: var(--game-forest);
  --chapter-badge-color: var(--game-paper-raised);
  border-color: #93ac83;
  background: linear-gradient(180deg, #e8efe1 0%, #f3f6ec 48%, var(--game-paper) 100%);
}

.teleport-chapter.is-locked {
  border-color: #dcd0ba;
  background: #f5efe2;
}

.teleport-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
  min-width: 0;
}

.teleport-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex: 1 1 12rem;
  min-width: 0;
}

.teleport-title-group h3 {
  margin: 0;
  flex: 1 1 8rem;
  min-width: 0;
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-size: 1.0625rem;
  font-weight: 700;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.teleport-badges {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}

.teleport-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
}

.teleport-badge > .game-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

.teleport-current {
  border: 1px solid var(--game-forest);
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.teleport-locked {
  border: 1px solid #d4c3a4;
  background: #f0e6d2;
  color: #776348;
}

.teleport-cleared {
  border: 1px solid #b5c7a6;
  background: #e3ecda;
  color: var(--game-forest);
}

.teleport-reopened {
  border: 1px solid #d5a34d;
  background: #f9ebd0;
  color: #8f5614;
}

.teleport-chapter.is-current .teleport-cleared {
  border-color: #9fb58e;
  background: #fffaf0;
}

.teleport-progress-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px;
  border: 1px solid #e2d4b9;
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.teleport-chapter.is-current .teleport-progress-block {
  border-color: #c5d3b8;
  background: #fafcf6;
}

.teleport-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.teleport-progress-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.teleport-progress-text > .game-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--game-forest);
}

.teleport-progress-block.is-complete .teleport-progress-text {
  color: var(--game-forest);
}

.teleport-progress-pct {
  flex-shrink: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.teleport-progress-block.is-complete .teleport-progress-pct {
  color: var(--game-forest);
}

.teleport-progress-block .support-progress-bar {
  --support-bar-height: 6px;
  --support-bar-track: #dfd3ba;
}

.teleport-task-details {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 2px 12px;
  border: 1px solid #e3d6bc;
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.teleport-chapter.is-current .teleport-task-details {
  border-color: #c8d5bc;
  background: #fcfdf9;
}

.teleport-task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 7px 0;
  border-bottom: 1px solid #efe5d0;
}

.teleport-task-row:last-child {
  border-bottom: 0;
}

.teleport-task-row dt {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  font-weight: 600;
  line-height: 1.4;
}

.teleport-kind-icon {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border: 1px solid #d9cbb0;
  border-radius: 6px;
  background: #f4ecdc;
  color: var(--game-forest);
}

.teleport-kind-icon > .game-icon {
  width: 13px;
  height: 13px;
}

.teleport-task-row[data-tone="done"] .teleport-kind-icon {
  border-color: #b7c9a9;
  background: #e3ecda;
  color: var(--game-forest);
}

.teleport-task-row[data-tone="none"] .teleport-kind-icon {
  border-color: #e4dac7;
  background: #f7f2e7;
  color: var(--game-muted);
}

.teleport-task-row dd {
  margin: 0;
  margin-left: auto;
  text-align: end;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.teleport-task-row[data-tone="done"] dd {
  color: var(--game-forest);
  font-weight: 600;
}

.teleport-task-row[data-tone="none"] dt,
.teleport-task-row[data-tone="none"] dd {
  color: var(--game-muted);
  font-weight: 400;
}

.teleport-progress-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  min-height: 8.5rem;
  padding: 18px 14px;
  border: 1px dashed #d6c6a8;
  border-radius: var(--game-control-radius);
  background: #f6efe0;
  color: var(--game-muted);
  text-align: center;
}

.teleport-progress-empty > .game-icon {
  width: 20px;
  height: 20px;
  color: #9a886b;
}

.teleport-progress-empty p {
  margin: 0;
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.teleport-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  margin-top: auto;
}

.teleport-action.is-current-action:disabled {
  border-color: #c2cfb5;
  background: #e4ecdd;
  color: var(--game-forest);
  opacity: 0.82;
}

.teleport-action.is-locked-action:disabled {
  border-color: #d6c8ad;
  background: #ece3d0;
  color: #776348;
  opacity: 0.85;
}

.teleport-empty {
  grid-column: 1 / -1;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
}

@media (prefers-reduced-motion: reduce) {
  .teleport-chapter {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .teleport-chapter {
  transition: none;
}
</style>
