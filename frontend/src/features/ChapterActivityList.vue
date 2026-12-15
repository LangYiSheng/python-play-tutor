<template>
  <section class="town-workspace">
    <div class="chapter-book" :class="{ 'chapter-book--single': chapterId != null }">
      <aside v-if="chapterId == null" class="chapter-index-panel">
        <GamePanelHeader :icon="categoryIcon" title="章节目录" />
        <div class="chapter-index-body">
          <nav class="town-directory" aria-label="章节目录">
            <button
              class="town-directory-item chapter-nav-card"
              :class="{ 'is-current': !selected }"
              :aria-pressed="!selected"
              @click="selected = 0"
            >
              <span class="chapter-nav-head">
                <GameIcon name="grid" />
                <span class="chapter-nav-title">全部章节</span>
                <small class="chapter-nav-count">{{ totalTaskCount }} 项</small>
              </span>
            </button>
            <button
              v-for="chapter in chapters"
              :key="chapter.id"
              class="town-directory-item chapter-nav-card"
              :class="{ 'is-current': selected === chapter.id }"
              :aria-pressed="selected === chapter.id"
              @click="selected = chapter.id"
            >
              <span class="chapter-nav-head">
                <ChapterNumber :number="chapter.order_index" />
                <span class="chapter-nav-title">{{ chapter.title }}</span>
                <small class="chapter-nav-count">{{ chapter.tasks.length }} 项</small>
              </span>
              <span v-if="chapter.progress" class="chapter-nav-meta">
                <span
                  class="chapter-nav-progress-text"
                  :class="{ 'is-complete': chapter.progress.completed }"
                >
                  <span>{{ chapter.summary }}</span>
                </span>
                <progress
                  class="support-progress-bar"
                  :value="chapter.progress.value"
                  :max="chapter.progress.max"
                  :aria-label="chapter.progress.label"
                />
              </span>
            </button>
          </nav>
        </div>
      </aside>
      <section class="chapter-main-panel">
        <GamePanelHeader :icon="categoryIcon" :title="category === 'assessment' ? activeChapterTitle : undefined">
          <div v-if="category !== 'assessment'" class="game-segmented practice-categories" role="group" aria-label="练习类别">
            <button
              v-for="kind in practiceCategories"
              :key="kind"
              type="button"
              :aria-pressed="category === kind"
              @click="switchPractice(kind)"
            >
              {{ taskRoles[kind].label }}
            </button>
          </div>
          <template #actions>
            <span class="chapter-panel-count">{{ visibleTaskCount }} 项</span>
          </template>
        </GamePanelHeader>
        <main :key="category" class="chapter-main-body town-content activity-list-content">
          <section
            v-if="category === 'objective'"
            class="arena-entry-banner"
            aria-label="常驻无限训练场"
          >
            <div class="arena-entry-copy">
              <div class="arena-entry-head">
                <span class="arena-entry-badge">
                  <GameIcon name="infinity" />
                  <span>常驻开放</span>
                </span>
                <h3>无限训练场</h3>
              </div>
              <p>自由训练场 · 与任务星级与主线无关 · 不含测验题。支持按章节、知识点、难度与题型无限抽题练习。</p>
            </div>
            <button
              type="button"
              class="primary arena-entry-btn"
              @click="openArena"
            >
              <GameIcon name="sparkles" />
              <span>进入无限训练场</span>
            </button>
          </section>

          <ChapterCardGroup
            v-for="chapter in visibleChapters"
            :key="chapter.id"
            :single="chapterId != null"
            :number="chapter.order_index"
            :title="chapter.title"
            :heading-id="`activities-chapter-${chapter.id}`"
            :summary="chapter.summary"
            :progress="chapter.progress"
          >
            <ChapterContentCard
              v-for="task in chapter.tasks"
              :key="task.id"
              class="task-row"
              :title="task.title"
              :icon="categoryIcon"
              :badge="task.draft_preview ? '草稿预览' : taskRoleBadge(task)"
              :badge-tone="task.draft_preview ? 'reference' : isBossTask(task) ? 'boss' : isMainlineTask(task) ? 'mainline' : 'side'"
              :completed="isBossTask(task) ? (task.completed && !task.reopened) : taskStars(task) >= (task.max_stars ?? 3)"
              :reopened="Boolean(task.reopened)"
              :stars="isBossTask(task) || (task.draft_preview && task.max_stars == null) ? undefined : taskStars(task)"
              :max-stars="isBossTask(task) || (task.draft_preview && task.max_stars == null) ? undefined : (task.max_stars ?? 3)"
              :progress="cardProgress(task)"
              :disabled="task.locked && !task.reopened"
              :action="taskActionLabel(task)"
              @click="start(task)"
            >
              {{ task.draft_preview ? "未发布 · " : "" }}{{ task.demo_bypassed ? "演示通行 · " : "" }}{{ taskProgress(task) }}
            </ChapterContentCard>
          </ChapterCardGroup>
          <div v-if="!chapters.length" class="town-empty activity-empty">
            <GameIcon :name="categoryIcon" />
            <p>
              {{
                chapterId != null
                  ? `本章暂时没有发布${taskRoles[category].label}。`
                  : `暂时没有发布${taskRoles[category].label}。`
              }}
            </p>
          </div>
        </main>
      </section>
    </div>
  </section>
</template>
<script setup lang="ts">
import ChapterNumber from "../shared/ChapterNumber.vue";
import ChapterCardGroup, { type ChapterGroupProgress } from "./ChapterCardGroup.vue";
import ChapterContentCard, { type CardProgress } from "./ChapterContentCard.vue";
import GamePanelHeader from "../shared/GamePanelHeader.vue";
import GameIcon from "../shared/GameIcon.vue";
import { computed, ref } from "vue";
import { useSession } from "../shared/session";
import {
  chapterStarSummary,
  isBossTask,
  isMainlineTask,
  taskProgress,
  taskRoleBadge,
  taskRoles,
  taskStars,
  type ChapterTask,
  type TaskKind,
} from "../shared/chapterTasks";

const props = defineProps<{ category: Exclude<TaskKind, "reading">; chapterId?: number }>();
const session = useSession(),
  selected = ref(0);
const practiceCategories = ["objective", "programming"] as const;
function switchPractice(kind: (typeof practiceCategories)[number]) {
  if (props.category === kind) return;
  selected.value = 0;
  session.replace({ kind: "taskList", category: kind, chapter_id: props.chapterId });
}
const categoryIcon = computed<"shield" | "code" | "practice">(() =>
  props.category === "assessment"
    ? "shield"
    : props.category === "programming"
      ? "code"
      : "practice",
);
const chapters = computed(() =>
  session.taskChapters
    .filter((chapter) => props.chapterId == null || props.chapterId === chapter.id)
    .map((chapter) => {
      const tasks = chapter.tasks.filter((t) => t.kind === props.category);
      const chStars = chapterStarSummary(chapter);
      let summary: string | undefined;
      let progress: ChapterGroupProgress | undefined;
      if (props.category === "assessment") {
        const done = tasks.filter((t) => t.completed && !t.reopened).length;
        const reopened = tasks.filter((t) => t.reopened).length;
        if (reopened > 0) {
          summary = `有 ${reopened} 份测验题已更新，待补答`;
        } else if (chStars && !chStars.bossUnlocked) {
          summary = session.demoPass
            ? `本章星数 ${chStars.earned} / ${chStars.threshold}★（演示通行）`
            : `本章星数 ${chStars.earned} / ${chStars.threshold}★（达标解锁）`;
        } else {
          summary = `已完成 ${done} / ${tasks.length} 份`;
        }
        progress = {
          value: done,
          max: Math.max(1, tasks.length),
          label: `${chapter.title}章节考试进度`,
          completed: tasks.length > 0 && done === tasks.length && reopened === 0,
        };
      } else {
        const earned = tasks.reduce((sum, t) => sum + taskStars(t), 0);
        const max = tasks.reduce((sum, t) => sum + (t.max_stars ?? 3), 0);
        summary = `已获 ${earned} / ${max} ★`;
        progress = {
          value: earned,
          max: Math.max(1, max),
          label: `${chapter.title}${taskRoles[props.category].label}星级`,
          completed: max > 0 && earned >= max,
        };
      }
      return { ...chapter, tasks, summary, progress };
    })
    .filter((c) => c.tasks.length),
);
const visibleChapters = computed(() =>
  props.chapterId != null
    ? chapters.value
    : chapters.value.filter((c) => !selected.value || c.id === selected.value),
);
const totalTaskCount = computed(() =>
  chapters.value.reduce((sum, chapter) => sum + chapter.tasks.length, 0),
);
const visibleTaskCount = computed(() =>
  visibleChapters.value.reduce((sum, chapter) => sum + chapter.tasks.length, 0),
);
const activeChapterTitle = computed(() =>
  props.chapterId != null
    ? `本章${taskRoles[props.category].label}`
    : !selected.value
      ? `全部${taskRoles[props.category].label}`
      : (chapters.value.find((c) => c.id === selected.value)?.title ??
        taskRoles[props.category].label),
);
function taskActionLabel(task: ChapterTask): string {
  if (isBossTask(task)) {
    if (task.reopened) return "补答更新题";
    if (task.locked) return "尚未解锁";
    if (task.completed || task.handed_in) return "查看详情";
    return task.current > 0 ? "继续考核" : "开始考核";
  }
  if (task.round_summary?.status === "in_progress") return "继续本轮";
  if (task.round_summary?.can_weak_recovery && task.round_summary.repairable_count > 0) return "去补星";
  if (taskStars(task) >= (task.max_stars ?? 3)) return "再次练习";
  return taskStars(task) > 0 || task.current > 0 ? "继续冲星" : "开始挑战";
}
function cardProgress(task: ChapterTask): CardProgress | undefined {
  if (isBossTask(task)) {
    if (task.total <= 0) return undefined;
    return {
      value: task.completed ? task.total : Math.min(task.total, Math.max(0, task.current)),
      max: task.total,
      label: `${task.title}进度`,
    };
  }
  const max = task.max_stars ?? 3;
  return {
    value: taskStars(task),
    max,
    label: `${task.title}星级进度`,
  };
}
function start(task: ChapterTask) {
  if (task.activity_id && (!task.locked || task.reopened))
    session.navigate({ kind: "practice", activity_id: task.activity_id });
}
function openArena() {
  session.navigate({
    kind: "arena",
    chapter_id: props.chapterId ?? session.currentChapterId ?? undefined,
  });
}
</script>
<style scoped>
.chapter-main-panel > .game-panel-header:has(.practice-categories) {
  height: auto;
  padding-block: 5px;
  flex-wrap: wrap;
}
.practice-categories {
  flex-wrap: wrap;
}
.activity-list-content {
  border: 0;
  border-radius: 0;
}

.arena-entry-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 18px;
  padding: 14px 16px;
  border: 1px solid #c3d1b7;
  border-radius: var(--game-radius);
  background: linear-gradient(180deg, #eff5e8 0%, #e6efe0 100%);
}

.arena-entry-copy {
  flex: 1 1 18rem;
  min-width: 0;
}

.arena-entry-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 4px;
}

.arena-entry-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--game-forest);
  color: var(--game-paper-raised);
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.arena-entry-badge > .game-icon {
  width: 13px;
  height: 13px;
}

.arena-entry-head h3 {
  margin: 0 !important;
  color: var(--game-forest) !important;
  font-size: 1rem !important;
}

.arena-entry-copy p {
  margin: 0;
  color: #4c5f53;
  font-size: var(--game-caption-size);
  line-height: 1.55;
}

.arena-entry-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.activity-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 36px 16px;
  border: 1px dashed #d8c8ab;
  border-radius: var(--game-control-radius);
  background: #f7f1e3;
}

.activity-empty > svg {
  width: 28px;
  height: 28px;
  margin-bottom: 0;
  color: #9e8b68;
}

.activity-empty p {
  margin: 12px 0 0;
  line-height: 1.5;
}
</style>
