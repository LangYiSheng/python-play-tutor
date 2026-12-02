<template>
  <div class="world-ui" :inert="blocked" :aria-hidden="blocked || undefined">
    <div
      v-if="session.currentChapter || noOpenChapters"
      class="hud-stage-corner"
      aria-label="当前所在章节"
    >
      <small
        v-if="session.currentChapter"
        class="hud-current-chapter"
        :title="`所在 · 第 ${session.currentChapter.order_index} 章 · ${session.currentChapter.title}`"
      >
        <GameIcon name="compass" class="hud-chapter-icon" />
        <span class="sr-only">所在 · </span>
        <span class="hud-chapter-index">第 {{ session.currentChapter.order_index }} 章</span>
        <span class="hud-chapter-sep" aria-hidden="true">·</span>
        <span class="hud-chapter-title">{{ session.currentChapter.title }}</span>
      </small>
      <small v-else class="hud-current-chapter is-empty" title="当前班级暂未开放章节">
        <GameIcon name="clock" class="hud-chapter-icon" />
        <span class="hud-chapter-title">暂未开放章节</span>
      </small>
    </div>
    <header class="game-hud">
      <div class="resident-badge">
        <div>
          <strong>{{ session.user?.name }}</strong
          ><small class="resident-classroom" :title="classroomName">{{ classroomName }}</small>
        </div>
      </div>
    </header>
    <aside v-if="tracked" class="quest-tracker" aria-label="当前目标">
      <div class="quest-header">
        <h2 class="quest-heading">
          <ChapterNumber :number="tracked.chapter.order_index" />
          <span class="quest-chapter-title" :title="tracked.chapter.title">{{ tracked.chapter.title }}</span>
        </h2>
      </div>
      <p class="quest-next" aria-live="polite">{{ tracked.title }}</p>
      <div class="quest-actions">
        <button type="button" class="quest-go" @click="$emit('guide', { target: tracked.target, chapterId: tracked.chapter.id })">
          <GameIcon name="compass" /><span>立即前往</span>
        </button>
        <div v-if="goals.length > 1" class="quest-pager" role="group" aria-label="追踪目标">
          <button type="button" aria-label="上一个追踪目标" title="上一个目标" @click="cycle(-1)">
            <GameIcon name="chevron" class="previous" />
          </button>
          <span>{{ goals.indexOf(tracked) + 1 }} / {{ goals.length }}</span>
          <button type="button" aria-label="切换追踪目标" title="下一个目标" @click="cycle(1)">
            <GameIcon name="chevron" />
          </button>
        </div>
      </div>
    </aside>
    <aside v-else-if="nextChapterGuidance" class="quest-tracker" aria-label="当前目标">
      <div class="quest-header">
        <h2 class="quest-heading">
          <ChapterNumber v-if="nextChapterGuidance.badgeNumber != null" :number="nextChapterGuidance.badgeNumber" />
          <GameIcon v-else name="check" />
          <span class="quest-chapter-title">{{ nextChapterGuidance.heading }}</span>
        </h2>
      </div>
      <p class="quest-next" aria-live="polite">{{ nextChapterGuidance.text }}</p>
      <div class="quest-actions">
        <button type="button" class="quest-go" @click="$emit('guide', nextChapterGuidance.request)">
          <GameIcon name="compass" /><span>{{ nextChapterGuidance.buttonLabel }}</span>
        </button>
      </div>
    </aside>
    <aside v-else-if="finished || pendingPaper || noRequired" class="quest-tracker quest-tracker--status" aria-label="当前目标">
      <h2 class="quest-heading">
        <GameIcon :name="finished ? 'check' : 'journal'" />
        <span>{{ pendingPaper ? '测验已交卷' : noRequired ? '本章暂未布置必做任务' : '任务已全部完成' }}</span>
      </h2>
      <p class="quest-next" aria-live="polite">
        {{
          finished || noRequired
            ? hasIncompleteOptional
              ? '可继续完成选做任务，或逛逛小镇。'
              : '可以逛逛小镇，等老师发布新任务。'
            : pendingPaper?.grading_status === 'attention'
              ? '等待老师核查测验结果。'
              : '正在批改，可以先逛逛小镇。'
        }}
      </p>
    </aside>
    <aside v-else-if="noOpenChapters" class="quest-tracker quest-tracker--status" aria-label="当前目标">
      <h2 class="quest-heading">
        <GameIcon name="clock" />
        <span>暂未开放章节</span>
      </h2>
      <p class="quest-next" aria-live="polite">
        老师尚未开放课程章节，可以先逛逛青松学镇，等开放后再开始学习。
      </p>
    </aside>
    <nav class="hud-dock" aria-label="小镇菜单">
      <button data-world-focus @click="session.open({ kind: 'journal' })">
        <GameIcon name="journal" /><span>任务日志</span><kbd>J</kbd>
      </button>
      <button @click="session.open({ kind: 'library', scope: 'all' })">
        <GameIcon name="book" /><span>资料总览</span>
      </button>
      <button @click="session.open({ kind: 'map' })">
        <GameIcon name="compass" /><span>地图</span>
      </button>
      <button @click="session.open({ kind: 'classroom' })">
        <GameIcon name="people" /><span>我的班级</span>
      </button>
      <button aria-label="打开设置" @click="session.open({ kind: 'settings' })">
        <GameIcon name="settings" /><span>设置</span><kbd>Esc</kbd>
      </button>
      <button v-if="canUseDevTools(session.user)" @click="session.open({ kind: 'developer' })">
        <GameIcon name="settings" /><span>开发工具</span>
      </button>
    </nav>
  </div>
</template>
<script setup lang="ts">
import ChapterNumber from "../shared/ChapterNumber.vue";
import { computed, watch } from "vue";
import { useSession } from "../shared/session";
import GameIcon from "../shared/GameIcon.vue";
import { chapterGoals, chapterRequirements } from "../shared/chapterTasks";
import { canUseDevTools } from "../shared/devTools";
import type { NavigationRequest } from "../shared/types";
const props = defineProps<{ blocked?: boolean }>();
const session = useSession();

defineEmits<{ guide: [key: NavigationRequest] }>();
const currentTaskChapter = computed(
  () => session.currentTaskChapter ?? (!session.world ? session.taskChapters[0] : undefined),
);
const goals = computed(() =>
  chapterGoals(currentTaskChapter.value ? [currentTaskChapter.value] : [], session.world?.npcs),
);
const tracked = computed(() => goals.value.find(g => g.id === session.trackedQuest) ?? goals.value[0]);
const allRequired = computed(() =>
  session.taskChapters.flatMap(chapter => chapter.tasks.filter(task => task.required)),
);
const currentRequired = computed(() =>
  currentTaskChapter.value?.tasks.filter(task => task.required) ?? [],
);
const hasIncompleteOptional = computed(() =>
  (currentTaskChapter.value?.tasks ?? []).some(task => !task.required && !task.completed),
);
const pendingPaper = computed(() => currentRequired.value.find(task => task.handed_in && !task.completed));
const allOpenComplete = computed(
  () => session.taskChapters.length > 0 && session.taskChapters.every(chapter => chapterRequirements(chapter).completed),
);
const currentChapterDone = computed(() => chapterRequirements(currentTaskChapter.value).completed);
const noRequired = computed(() => Boolean(currentTaskChapter.value && !currentRequired.value.length));
const nextChapterGuidance = computed(() => {
  if (tracked.value || pendingPaper.value || !currentChapterDone.value) return null;
  const currentId = currentTaskChapter.value?.id;
  const currentOrder = currentTaskChapter.value?.order_index ?? 0;
  const latest = session.latestUnlockedIncompleteChapter;
  const next = session.nextChapter;
  const heading = noRequired.value ? "本章暂未布置必做任务" : "本章必做已完成";
  const status = noRequired.value ? "本章暂无必做任务" : "本章已完成";
  const optionalPrefix = hasIncompleteOptional.value
    ? `${status}，可完成选做任务，或前往`
    : `${status}，可探索小镇，或前往`;
  if (latest && latest.id !== currentId) {
    if (next && latest.id === next.id && session.isChapterUnlocked(next.id)) {
      return {
        badgeNumber: currentTaskChapter.value?.order_index,
        heading,
        text: `${optionalPrefix}第 ${next.order_index} 章「${next.title}」`,
        buttonLabel: "前往下一章",
        request: "chapter_exit" as NavigationRequest,
      };
    }
    const isAhead = latest.order_index > currentOrder;
    return {
      badgeNumber: currentTaskChapter.value?.order_index,
      heading,
      text: hasIncompleteOptional.value
        ? `${status}，可完成选做任务，或前往第 ${latest.order_index} 章「${latest.title}」`
        : `${status}，${isAhead ? "可前往最新进度" : "还有未完成章节"}：第 ${latest.order_index} 章「${latest.title}」`,
      buttonLabel: isAhead ? "前往最新章节" : "前往该章",
      request: { target: "", chapterId: latest.id, travelMode: "map_teleport" } as NavigationRequest,
    };
  }
  if (next && session.isChapterUnlocked(next.id) && !allOpenComplete.value) {
    return {
      badgeNumber: currentTaskChapter.value?.order_index,
      heading,
      text: `${optionalPrefix}第 ${next.order_index} 章「${next.title}」`,
      buttonLabel: "前往下一章",
      request: "chapter_exit" as NavigationRequest,
    };
  }
  return null;
});
const finished = computed(
  () => !tracked.value && !pendingPaper.value && !nextChapterGuidance.value && allOpenComplete.value,
);
const noOpenChapters = computed(
  () => Boolean(session.world && session.tasksLoaded && !session.orderedChapters.length),
);
watch(() => !props.blocked && allRequired.value.some(task => task.grading_status === 'grading'), (pending, _, onCleanup) => {
  if (!pending) return;
  let stopped = false;
  let timer = setTimeout(refresh, 3000);
  async function refresh() {
    try { await session.refreshTasks(); }
    catch { /* The next refresh can recover a temporary connection failure. */ }
    if (!stopped) timer = setTimeout(refresh, 5000);
  }
  onCleanup(() => { stopped = true; clearTimeout(timer); });
}, { immediate: true });
function cycle(step: number) {
  if (tracked.value) session.trackedQuest = goals.value[(goals.value.indexOf(tracked.value) + step + goals.value.length) % goals.value.length]!.id;
}
const classroomName = computed(
  () =>
    session.classes.find((c) => c.id === session.classroomId)?.name ??
    "我的班级",
);
</script>

<style scoped src="./world/hud.css"></style>
<style>
html[data-reduced-motion="true"] .world-ui.is-entering .quest-tracker,
html[data-reduced-motion="true"] .world-ui.is-entering .hud-stage-corner,
html[data-reduced-motion="true"] .world-ui.is-entering .hud-dock button,
html[data-reduced-motion="true"] .world-ui.is-entering .resident-badge {
  animation: none;
}
html[data-reduced-motion="true"] .world-ui .hud-dock button,
html[data-reduced-motion="true"] .world-ui .hud-dock button > .game-icon {
  transition: none;
}
html[data-reduced-motion="true"] .world-ui .hud-dock button:hover > .game-icon,
html[data-reduced-motion="true"] .world-ui .hud-dock button:focus-visible > .game-icon {
  transform: none;
}
</style>
