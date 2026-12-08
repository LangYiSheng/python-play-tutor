<template>
  <nav
    v-if="chapter || activeTask || knowledgePoints?.length"
    class="activity-reading-goals"
    :data-tutorial-target="!activeTask ? 'reading-goal-card' : undefined"
    :aria-label="chapter?.title || activeTask?.title || fallbackTitle || '学习目标'"
  >
    <header v-if="chapter" class="activity-reading-summary">
      <strong class="chapter-goals-title">
        <ChapterNumber :number="chapter.order_index" />
        <span>{{ chapter.title }}</span>
      </strong>
      <span
        class="chapter-goals-summary-badge"
        :class="{ 'is-done': maxReadingStars > 0 && earnedReadingStars >= maxReadingStars }"
      >
        <template v-if="maxReadingStars > 0">
          课件星数 {{ earnedReadingStars }} / {{ maxReadingStars }} ★
        </template>
        <template v-else>参考资料阅读</template>
      </span>
    </header>

    <section
      v-if="activeTask"
      class="chapter-goal-current-card"
      data-tutorial-target="reading-goal-card"
      aria-label="当前阅读资料"
    >
      <div class="chapter-goal-current-head">
        <span class="chapter-goal-current-title" :title="activeTask.title">
          {{ activeTask.title }}
        </span>
        <span
          class="chapter-goal-status-badge"
          :class="{
            'is-completed': activeTaskIsMaxStars,
            'is-optional': !isMainlineTask(activeTask),
          }"
        >
          {{ isMainlineTask(activeTask) ? "主线课件" : "支线课件" }}
        </span>
      </div>
      <div class="chapter-goal-stars-row">
        <StarRating :stars="activeTaskStars" :max="activeTaskMaxStars" size="md" show-label />
        <span v-if="activeTaskIsMaxStars" class="chapter-goal-star-hint is-maxed">
          <GameIcon name="check" />
          <span>已满星</span>
        </span>
        <span v-else-if="activeTask.next_star_hint" class="chapter-goal-star-hint">
          {{ activeTask.next_star_hint }}
        </span>
      </div>
      <ul
        v-if="activeTaskStarCriteria.length"
        class="chapter-goal-star-criteria"
        aria-label="星级达成条件"
      >
        <li
          v-for="tier in activeTaskStarCriteria"
          :key="tier.level"
          class="chapter-goal-star-tier"
          :class="{ 'is-earned': tier.earned }"
          :data-earned="tier.earned ? 'true' : 'false'"
        >
          <span class="chapter-goal-tier-stars" aria-hidden="true">{{ tier.starsText }}</span>
          <span class="chapter-goal-tier-label">{{ tier.label }}</span>
          <GameIcon v-if="tier.earned" name="check" class="chapter-goal-tier-check" />
        </li>
      </ul>
      <progress
        v-if="activeTask.total"
        class="chapter-goal-progress-bar"
        :value="activeTask.completed && activeTask.current >= activeTask.total ? activeTask.total : activeTask.current"
        :max="Math.max(1, activeTask.total)"
        :aria-label="`${activeTask.title}学习进度`"
      />
      <div class="chapter-goal-current-meta">
        <span class="chapter-goal-progress-text">
          {{
            activeTask.total
              ? `已读 ${Math.min(activeTask.total, activeTask.current)} / ${activeTask.total} ${activeTask.unit}`
              : taskProgress(activeTask)
          }}
        </span>
        <span v-if="(activeTask.inline_exercise_total ?? 0) > 0" class="chapter-goal-req-inline">
          随堂小测 {{ activeTask.inline_exercise_correct ?? 0 }} / {{ activeTask.inline_exercise_total }} 题答对
        </span>
        <span v-else-if="requirementText(activeTask)" class="chapter-goal-req-inline">
          范围：{{ requirementText(activeTask) }}
        </span>
      </div>
    </section>
    <div v-else-if="fallbackTitle" class="chapter-goal-standalone-title">
      <strong>{{ fallbackTitle }}</strong>
    </div>

    <section
      v-if="knowledgePoints?.length"
      class="chapter-goal-kp-section"
      aria-label="本资料知识点清单"
    >
      <header class="chapter-goal-section-head">
        <h4>本资料知识点清单</h4>
        <span class="chapter-goal-section-meta">
          {{
            allPendingKp
              ? `共 ${knowledgePoints.length} 个知识点`
              : `已看完 ${completedKpCount} / ${knowledgePoints.length}`
          }}
        </span>
      </header>
      <ul class="chapter-goal-kp-list">
        <li v-for="kp in knowledgePoints" :key="kp.knowledgePointId">
          <button
            type="button"
            class="chapter-goal-kp-item"
            :data-kp-id="kp.knowledgePointId"
            :data-read-state="kp.readState"
            :title="`跳转到「${kp.title}」目录（${kp.readLabel}）`"
            @click="
              emit('selectKnowledgePoint', {
                knowledgePointId: kp.knowledgePointId,
                targetGroupKey: kp.targetGroupKey,
                targetPageNo: kp.targetPageNo,
              })
            "
          >
            <span
              class="chapter-goal-kp-icon"
              :data-read-state="kp.readState"
              aria-hidden="true"
            >
              <GameIcon v-if="kp.readState === 'done'" name="check" />
              <span v-else class="chapter-goal-kp-dot" />
            </span>
            <span class="chapter-goal-kp-title">{{ kp.title }}</span>
            <span class="chapter-goal-kp-badges">
              <span
                v-if="kp.exerciseBadge"
                class="chapter-goal-kp-ex-badge"
                :data-state="kp.exerciseState || 'unanswered'"
              >
                {{ kp.exerciseBadge }}
              </span>
              <span
                class="chapter-goal-kp-read-badge"
                :data-read-state="kp.readState"
              >
                {{ kp.readLabel }}
              </span>
            </span>
            <GameIcon name="chevron" class="chapter-goal-kp-arrow" />
          </button>
        </li>
      </ul>
    </section>

    <section
      v-if="otherTasks.length"
      class="chapter-goal-other-section"
      aria-label="本章其他课件"
    >
      <header class="chapter-goal-section-head">
        <h4>本章其他课件</h4>
      </header>
      <ul class="chapter-goal-other-list">
        <li v-for="task in otherTasks" :key="task.id">
          <button
            type="button"
            class="chapter-goal-other-btn"
            :class="{ 'is-optional': !isMainlineTask(task) }"
            :disabled="task.locked"
            :title="task.title"
            @click="select(task)"
          >
            <GameIcon
              :name="taskStars(task) >= (task.max_stars ?? 3) ? 'check' : 'description'"
              class="chapter-goal-other-icon"
              :class="{ 'is-done': taskStars(task) >= (task.max_stars ?? 3) }"
            />
            <span class="activity-resource-title">{{ task.title }}</span>
            <span class="chapter-goal-other-meta">
              <StarRating :stars="taskStars(task)" :max="task.max_stars ?? 3" />
            </span>
            <GameIcon name="arrowRight" class="chapter-goal-other-arrow" />
          </button>
        </li>
      </ul>
    </section>
  </nav>
</template>
<script setup lang="ts">
import { computed } from "vue";
import ChapterNumber from "../shared/ChapterNumber.vue";
import GameIcon from "../shared/GameIcon.vue";
import StarRating from "../shared/StarRating.vue";
import { notify } from "../shared/api";
import {
  isMainlineTask,
  readingRequirement,
  taskProgress,
  taskStars,
  type ChapterTask,
} from "../shared/chapterTasks";
import { useSession } from "../shared/session";

export interface KnowledgePointGoalItem {
  knowledgePointId: number;
  title: string;
  section?: string;
  totalPages: number;
  visitedCount: number;
  readState: "done" | "partial" | "unread" | "pending";
  readLabel: string;
  exerciseBadge?: string | null;
  exerciseState?: "correct" | "wrong" | "in_progress" | "unanswered" | null;
  targetGroupKey?: string;
  targetPageNo?: number;
}

const props = defineProps<{
  chapterId?: number;
  current?: string;
  fallbackTitle?: string;
  currentTaskOverride?: ChapterTask | null;
  knowledgePoints?: KnowledgePointGoalItem[];
}>();

const emit = defineEmits<{
  selectKnowledgePoint: [
    payload: {
      knowledgePointId: number;
      targetGroupKey?: string;
      targetPageNo?: number;
    },
  ];
}>();

const session = useSession();
const chapter = computed(() =>
  props.chapterId !== undefined
    ? session.taskChapters.find((c) => c.id === props.chapterId)
    : undefined,
);
const tasks = computed(() => {
  const base = chapter.value?.tasks.filter((t) => t.kind === "reading") ?? [];
  const override = props.currentTaskOverride;
  if (!override) return base;
  return base.map((t) => (t.id === override.id ? { ...t, ...override } : t));
});
const earnedReadingStars = computed(() =>
  tasks.value.reduce((sum, task) => sum + taskStars(task), 0),
);
const maxReadingStars = computed(() =>
  tasks.value.reduce((sum, task) => sum + (task.max_stars ?? 3), 0),
);

const activeTask = computed<ChapterTask | null>(() => {
  const found = props.current
    ? tasks.value.find((task) => task.id === props.current)
    : undefined;
  if (found) return found;
  return props.currentTaskOverride ?? null;
});

const activeTaskStars = computed(() =>
  activeTask.value ? taskStars(activeTask.value) : 0,
);
const activeTaskMaxStars = computed(() => activeTask.value?.max_stars ?? 3);
const activeTaskIsMaxStars = computed(
  () => activeTaskStars.value >= activeTaskMaxStars.value,
);
const activeTaskStarCriteria = computed(() => {
  const task = activeTask.value;
  if (!task || activeTaskMaxStars.value < 3) return [];
  const hasInline = (task.inline_exercise_total ?? 0) > 0;
  const labels = hasInline
    ? [
        "完成全部阅读要求",
        "读完阅读要求且随堂小测全部作答",
        "读完阅读要求且随堂小测全部答对（可改正）",
      ]
    : ["阅读达要求 1/3", "阅读达要求 2/3", "完成全部阅读要求"];
  return labels.map((label, idx) => {
    const level = idx + 1;
    return {
      level,
      starsText: "★".repeat(level),
      label,
      earned: activeTaskStars.value >= level,
    };
  });
});

const otherTasks = computed(() =>
  tasks.value.filter((task) => task.id !== activeTask.value?.id),
);

const completedKpCount = computed(
  () =>
    (props.knowledgePoints ?? []).filter((kp) => kp.readState === "done")
      .length,
);

const allPendingKp = computed(
  () =>
    Boolean(props.knowledgePoints?.length) &&
    (props.knowledgePoints ?? []).every((kp) => kp.readState === "pending"),
);

function requirementText(task: ChapterTask): string {
  return readingRequirement(task);
}

async function select(task: ChapterTask) {
  if (
    task.id === props.current ||
    task.locked ||
    props.chapterId === undefined
  ) {
    return;
  }
  try {
    await session.flushParticipation();
    if (task.material_id) {
      session.replace({
        kind: "material",
        material_id: task.material_id,
        chapter_id: props.chapterId,
      });
    }
  } catch (error) {
    notify(error instanceof Error ? error.message : "进度保存失败，请重试。");
  }
}
</script>
<style scoped>
.chapter-goal-stars-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin: 4px 0 2px;
}
.chapter-goal-star-hint {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.4;
}
.chapter-goal-star-hint.is-maxed {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  background: #dfeee0;
  color: var(--game-forest);
  font-weight: 600;
}
.chapter-goal-star-hint.is-maxed > .game-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}
.chapter-goal-star-criteria {
  list-style: none;
  margin: 2px 0;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid #e4d6ba;
  border-radius: 6px;
  background: #faf4e5;
}
.chapter-goal-star-tier {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.75rem;
  line-height: 1.4;
  color: var(--game-muted);
}
.chapter-goal-star-tier.is-earned {
  color: var(--game-forest-deep);
  font-weight: 500;
}
.chapter-goal-tier-stars {
  min-width: 2.4em;
  flex-shrink: 0;
  letter-spacing: 0.5px;
  color: #cab896;
}
.chapter-goal-star-tier.is-earned .chapter-goal-tier-stars {
  color: #c98a1c;
}
.chapter-goal-tier-label {
  flex: 1;
  min-width: 0;
}
.chapter-goal-tier-check {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: var(--game-forest);
}
</style>
