<template>
  <nav
    v-if="chapter || activeTask || knowledgePoints?.length"
    class="activity-reading-goals"
    :aria-label="chapter?.title || activeTask?.title || fallbackTitle || '学习目标'"
  >
    <header v-if="chapter" class="activity-reading-summary">
      <strong class="chapter-goals-title">
        <ChapterNumber :number="chapter.order_index" />
        <span>{{ chapter.title }}</span>
      </strong>
      <span
        class="chapter-goals-summary-badge"
        :class="{ 'is-done': required.length > 0 && completedCount === required.length }"
      >
        <template v-if="required.length">
          必读 {{ completedCount }} / {{ required.length }} 份<template v-if="completedCount === required.length"> · 已完成</template>
        </template>
        <template v-else>本章资料均为选读</template>
      </span>
    </header>

    <section
      v-if="activeTask"
      class="chapter-goal-current-card"
      aria-label="当前阅读资料"
    >
      <div class="chapter-goal-current-head">
        <span class="chapter-goal-current-title" :title="activeTask.title">
          {{ activeTask.title }}
        </span>
        <span
          v-if="activeTask.completed"
          class="chapter-goal-status-badge is-completed"
        >
          <GameIcon name="check" />
          <span>已完成</span>
        </span>
        <span
          v-else
          class="chapter-goal-status-badge"
          :class="{ 'is-optional': !activeTask.required }"
        >
          {{ activeTask.required ? "必读" : "选读" }}
        </span>
      </div>
      <progress
        v-if="activeTask.total"
        class="chapter-goal-progress-bar"
        :value="activeTask.completed ? activeTask.total : activeTask.current"
        :max="Math.max(1, activeTask.total)"
        :aria-label="`${activeTask.title}学习进度`"
      />
      <div class="chapter-goal-current-meta">
        <span class="chapter-goal-progress-text">
          {{
            activeTask.total
              ? `已读 ${activeTask.completed ? activeTask.total : activeTask.current} / ${activeTask.total} ${activeTask.unit}`
              : taskProgress(activeTask)
          }}
        </span>
        <span v-if="requirementText(activeTask)" class="chapter-goal-req-inline">
          要求：{{ requirementText(activeTask) }}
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
      aria-label="本章其他资料"
    >
      <header class="chapter-goal-section-head">
        <h4>本章其他资料</h4>
      </header>
      <ul class="chapter-goal-other-list">
        <li v-for="task in otherTasks" :key="task.id">
          <button
            type="button"
            class="chapter-goal-other-btn"
            :class="{ 'is-optional': !task.required }"
            :disabled="task.locked"
            :title="task.title"
            @click="select(task)"
          >
            <GameIcon
              :name="task.completed ? 'check' : 'description'"
              class="chapter-goal-other-icon"
              :class="{ 'is-done': task.completed }"
            />
            <span class="activity-resource-title">{{ task.title }}</span>
            <span class="chapter-goal-other-meta">
              {{
                task.completed
                  ? "已完成"
                  : task.total
                    ? `${task.current}/${task.total}${task.unit}`
                    : task.required
                      ? "必读"
                      : "选读"
              }}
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
import { notify } from "../shared/api";
import {
  readingRequirement,
  taskProgress,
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
const required = computed(() => tasks.value.filter((task) => task.required));
const completedCount = computed(
  () => required.value.filter((task) => task.completed).length,
);

const activeTask = computed<ChapterTask | null>(() => {
  const found = props.current
    ? tasks.value.find((task) => task.id === props.current)
    : undefined;
  if (found) return found;
  return props.currentTaskOverride ?? null;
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
