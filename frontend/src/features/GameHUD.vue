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
    <aside
      v-if="showTracker"
      ref="tracker"
      class="quest-tracker hud-b-wrap"
      data-tutorial-target="hud-tracker"
      :class="[
        `st-${hudState}`,
        {
          'is-open': drawerOpen && hasDrawer,
          'is-boss-ready': hudState === 'boss_ready',
          'is-amendment': hudState === 'amendment',
          'is-cleared': hudState === 'cleared',
          'is-tutorial-focus': tutorialGuide.activeModuleId === 'hud_tracker',
          'quest-tracker--status': !primaryAction,
        },
      ]"
      aria-label="当前目标"
    >
      <div class="hud-b">
        <button
          type="button"
          class="hud-b-ring-box"
          :disabled="!hasDrawer"
          :aria-expanded="hasDrawer ? drawerOpen : undefined"
          :aria-controls="hasDrawer ? 'hud-chapter-drawer' : undefined"
          :aria-label="ringAriaLabel"
          :title="hasDrawer ? (drawerOpen ? '收起本章任务清单' : '展开本章任务清单') : eyebrowFullTitle"
          @click="toggleDrawer"
        >
          <svg class="hud-b-svg" viewBox="0 0 44 44" aria-hidden="true">
            <circle class="hud-b-track" cx="22" cy="22" r="18" />
            <circle
              class="hud-b-progress"
              cx="22"
              cy="22"
              r="18"
              :stroke-dasharray="RING_CIRCUMFERENCE"
              :stroke-dashoffset="ringDashOffset"
            />
          </svg>
          <span class="hud-b-ring-center" aria-hidden="true">
            <GameIcon
              :name="ringIconName"
              class="hud-b-ring-icon"
              :class="{ 'is-filled-star': ringIconName === 'star' }"
            />
            <span class="hud-b-ring-num">{{ ringLabel }}</span>
          </span>
        </button>

        <div class="hud-b-strip">
          <button
            type="button"
            class="hud-b-copy-btn"
            :disabled="!hasDrawer"
            :aria-expanded="hasDrawer ? drawerOpen : undefined"
            :aria-controls="hasDrawer ? 'hud-chapter-drawer' : undefined"
            :title="hasDrawer ? (drawerOpen ? '收起本章任务清单' : '展开本章任务清单') : goalText"
            @click="toggleDrawer"
          >
            <span class="hud-b-eyebrow-row">
              <span class="hud-b-eyebrow" :title="eyebrowFullTitle">{{ eyebrowText }}</span>
              <GameIcon v-if="hasDrawer" name="chevronDown" class="hud-b-chevron" />
            </span>
            <span class="hud-b-goal quest-next" aria-live="polite" :title="goalText">
              {{ goalText }}
            </span>
          </button>

          <button
            v-if="primaryAction"
            type="button"
            class="hud-b-nav-btn quest-go"
            :title="primaryAction.label"
            :aria-label="primaryAction.label"
            @click="triggerPrimaryAction"
          >
            <GameIcon name="compass" />
          </button>
        </div>
      </div>

      <div
        v-if="hasDrawer && drawerOpen"
        id="hud-chapter-drawer"
        class="hud-b-pop"
        role="region"
        aria-label="本章任务清单"
      >
        <ul v-if="checklistItems.length" class="mini-task-list">
          <li v-for="item in checklistItems" :key="item.kind">
            <button
              type="button"
              class="mini-task-item"
              :title="item.tooltip"
              @click="selectChecklistItem(item)"
            >
              <span class="mini-task-dot" :class="item.dotClass" aria-hidden="true" />
              <span class="mini-task-name">{{ item.name }}</span>
              <span class="mini-task-meta" :class="{ 'is-muted': item.muted }">{{ item.meta }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="mini-task-empty">本章暂无具体任务项</p>
        <div class="drawer-footer-link">
          <span>点击任意项可寻路</span>
          <button type="button" class="hud-b-journal-btn" @click="openFullJournal">
            查看完整任务志 →
          </button>
        </div>
      </div>
    </aside>
    <nav class="hud-dock" aria-label="小镇菜单">
      <button
        data-world-focus
        data-tutorial-target="hud-dock-journal"
        :class="{ 'is-tutorial-focus': tutorialGuide.activeModuleId === 'hud_journal_entry' }"
        :title="dockTitle('任务日志', 'journal')"
        @click="openJournalFromDock"
      >
        <GameIcon name="journal" /><span>任务日志</span>
      </button>
      <button
        :title="dockTitle('资料总览', 'materials')"
        @click="session.open({ kind: 'library', scope: 'all' })"
      >
        <GameIcon name="book" /><span>资料总览</span>
      </button>
      <button
        :title="dockTitle('地图', 'map')"
        @click="session.open({ kind: 'map' })"
      >
        <GameIcon name="compass" /><span>地图</span>
      </button>
      <button
        :title="dockTitle('我的班级', 'class')"
        @click="session.open({ kind: 'classroom' })"
      >
        <GameIcon name="people" /><span>我的班级</span>
      </button>
      <button
        :title="dockTitle(hasUnreadRelease ? '设置 · 有新版本记录' : '设置', 'system.back')"
        aria-label="打开设置"
        :aria-describedby="hasUnreadRelease ? 'hud-settings-unread-desc' : undefined"
        @click="session.open({ kind: 'settings' })"
      >
        <span
          v-if="hasUnreadRelease"
          class="hud-unread-dot"
          aria-hidden="true"
        />
        <GameIcon name="settings" /><span>设置</span>
      </button>
      <span
        v-if="hasUnreadRelease"
        id="hud-settings-unread-desc"
        class="hud-sr-only"
      >有新版本记录</span>
      <button v-if="canUseDevTools(session.user)" @click="session.open({ kind: 'developer' })">
        <GameIcon name="settings" /><span>开发工具</span>
      </button>
    </nav>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  getActionPrimaryLabel,
  type ActionId,
} from "../../../shared/input/actions";
import { useSession } from "../shared/session";
import GameIcon from "../shared/GameIcon.vue";
import { getUnreadReleaseState } from "../shared/releases";
import { useStudentPreferences } from "../shared/studentPreferences";
import { useTutorialGuide } from "../shared/tutorialGuide";
import {
  chapterGoals,
  chapterRequirements,
  chapterStarSummary,
  companionChapterClearedText,
  companionGoalText,
  companionRoleName,
  formatStarsText,
  isBossTask,
  taskRoles,
  taskStars,
  type TaskKind,
} from "../shared/chapterTasks";
import { canUseDevTools } from "../shared/devTools";
import type { NavigationRequest } from "../shared/types";

type HudVisualState =
  | "collecting"
  | "boss_ready"
  | "pending_grading"
  | "cleared"
  | "amendment"
  | "no_chapters";

interface ChecklistItem {
  kind: TaskKind;
  name: string;
  meta: string;
  dotClass: "" | "is-done" | "is-next" | "is-warn";
  muted: boolean;
  target: string;
  chapterId: number;
  tooltip: string;
}

const RING_RADIUS = 18;
const RING_CIRCUMFERENCE = Number((2 * Math.PI * RING_RADIUS).toFixed(1));

const props = defineProps<{ blocked?: boolean }>();
const session = useSession();
const studentPrefs = useStudentPreferences();
const tutorialGuide = useTutorialGuide();

function dockTitle(label: string, action: ActionId): string {
  const key = getActionPrimaryLabel(studentPrefs.resolvedKeybindings, action, "");
  return key ? `${label}（${key}）` : label;
}

const hasUnreadRelease = computed(() => {
  if (studentPrefs.userId !== null && !studentPrefs.loaded) return false;
  return getUnreadReleaseState(studentPrefs.lastSeenReleaseSeq).hasUnreadBadge;
});

const emit = defineEmits<{ guide: [key: NavigationRequest] }>();

const drawerOpen = ref(false);
const tracker = ref<HTMLElement>();
let drawerTrigger: HTMLElement | null = null;

const currentTaskChapter = computed(
  () => session.currentTaskChapter ?? (!session.world ? session.taskChapters[0] : undefined),
);
const starSlot = computed(() => {
  const summary = chapterStarSummary(currentTaskChapter.value);
  if (!summary) return null;
  if (summary.threshold === 0 && summary.totalMax === 0 && summary.bossTotal === 0) return null;
  return summary;
});
const bossReadyHighlight = computed(() =>
  Boolean(
    starSlot.value &&
      starSlot.value.bossUnlocked &&
      starSlot.value.bossTotal > 0 &&
      !starSlot.value.bossCompleted &&
      starSlot.value.bossReopened === 0 &&
      !pendingPaper.value,
  ),
);
const goals = computed(() =>
  chapterGoals(currentTaskChapter.value ? [currentTaskChapter.value] : [], session.world?.npcs),
);
const tracked = computed(
  () => goals.value.find((g) => g.id === session.trackedQuest) ?? goals.value[0],
);
const allBossTasks = computed(() =>
  session.taskChapters.flatMap((chapter) => chapter.tasks.filter(isBossTask)),
);
const currentBossTasks = computed(() =>
  currentTaskChapter.value?.tasks.filter(isBossTask) ?? [],
);
const pendingPaper = computed(() =>
  currentBossTasks.value.find((task) => task.handed_in && !task.completed && !task.reopened),
);
const allOpenComplete = computed(
  () =>
    session.taskChapters.length > 0 &&
    session.taskChapters.every((chapter) => chapterRequirements(chapter).completed),
);
const currentChapterDone = computed(() => chapterRequirements(currentTaskChapter.value).completed);
const noRequired = computed(() => {
  const summary = starSlot.value;
  return Boolean(
    currentTaskChapter.value && (!summary || (summary.threshold === 0 && summary.bossTotal === 0)),
  );
});
const nextChapterGuidance = computed(() => {
  if (tracked.value || pendingPaper.value || !currentChapterDone.value) return null;
  const currentId = currentTaskChapter.value?.id;
  const currentOrder = currentTaskChapter.value?.order_index ?? 0;
  const latest = session.latestUnlockedIncompleteChapter;
  const next = session.nextChapter;
  if (latest && latest.id !== currentId) {
    if (next && latest.id === next.id && session.isChapterUnlocked(next.id)) {
      return {
        text: companionChapterClearedText({ nextChapterOrder: next.order_index }),
        buttonLabel: `前往第 ${next.order_index} 章`,
        request: "chapter_exit" as NavigationRequest,
      };
    }
    const isAhead = latest.order_index > currentOrder;
    return {
      text: companionChapterClearedText({
        nextChapterOrder: latest.order_index,
        isEarlierChapter: !isAhead,
      }),
      buttonLabel: `前往第 ${latest.order_index} 章`,
      request: { target: "", chapterId: latest.id, travelMode: "map_teleport" } as NavigationRequest,
    };
  }
  if (next && session.isChapterUnlocked(next.id) && !allOpenComplete.value) {
    return {
      text: companionChapterClearedText({ nextChapterOrder: next.order_index }),
      buttonLabel: `前往第 ${next.order_index} 章`,
      request: "chapter_exit" as NavigationRequest,
    };
  }
  return null;
});
const finished = computed(
  () => !tracked.value && !pendingPaper.value && !nextChapterGuidance.value && allOpenComplete.value,
);
const noOpenChapters = computed(() =>
  Boolean(session.world && session.tasksLoaded && !session.orderedChapters.length),
);

const showTracker = computed(() =>
  Boolean(
    tracked.value ||
      nextChapterGuidance.value ||
      finished.value ||
      pendingPaper.value ||
      noRequired.value ||
      noOpenChapters.value,
  ),
);

const hudState = computed<HudVisualState>(() => {
  if (noOpenChapters.value) return "no_chapters";
  if (tracked.value?.priority === "amendment" || (starSlot.value?.bossReopened ?? 0) > 0) {
    return "amendment";
  }
  if (tracked.value?.priority === "boss" || bossReadyHighlight.value) return "boss_ready";
  if (pendingPaper.value) return "pending_grading";
  if (nextChapterGuidance.value || finished.value || noRequired.value) return "cleared";
  return "collecting";
});

const ringRatio = computed(() => {
  if (hudState.value === "no_chapters") return 0;
  if (
    hudState.value === "amendment" ||
    (hudState.value === "boss_ready" && starSlot.value?.bossUnlocked) ||
    hudState.value === "pending_grading" ||
    hudState.value === "cleared"
  ) {
    return 1;
  }
  const slot = starSlot.value;
  if (!slot || slot.threshold === 0) return 1;
  return Math.max(0, Math.min(1, slot.earned / slot.threshold));
});

const ringDashOffset = computed(() =>
  Number((RING_CIRCUMFERENCE * (1 - ringRatio.value)).toFixed(1)),
);

const ringIconName = computed<"star" | "shield" | "check" | "alertCircle" | "clock">(() => {
  if (hudState.value === "amendment") return "alertCircle";
  if (hudState.value === "cleared") return "check";
  if (hudState.value === "pending_grading" || hudState.value === "no_chapters") return "clock";
  if (hudState.value === "boss_ready" && (!starSlot.value || starSlot.value.threshold === 0)) {
    return "shield";
  }
  return "star";
});

const ringLabel = computed(() => {
  if (hudState.value === "no_chapters") return "待开";
  const slot = starSlot.value;
  if (slot && slot.threshold > 0) return `${slot.earned}/${slot.threshold}`;
  if (slot && slot.totalMax > 0) return `${slot.earned}/${slot.totalMax}`;
  if (hudState.value === "amendment") return "补答";
  if (hudState.value === "boss_ready") return "可考";
  if (hudState.value === "pending_grading") return "批阅";
  return noRequired.value ? "自由" : "通关";
});

const activeChapterOrder = computed(
  () => currentTaskChapter.value?.order_index ?? tracked.value?.chapter.order_index ?? null,
);

const activeChapterTitle = computed(
  () => currentTaskChapter.value?.title ?? tracked.value?.chapter.title ?? "",
);

const eyebrowStatusText = computed(() => {
  if (hudState.value === "no_chapters") return "暂未开放章节";
  if (hudState.value === "amendment") return "测验有更新";
  if (hudState.value === "boss_ready") return starSlot.value?.bossUnlocked ? "考核已开启" : "演示通行";
  if (hudState.value === "pending_grading") {
    return pendingPaper.value?.grading_status === "attention" ? "测验待核查" : "考核批阅中";
  }
  if (hudState.value === "cleared") return noRequired.value ? "自由探索" : "已通关";
  return "收集星星";
});

const eyebrowText = computed(() => {
  if (hudState.value === "no_chapters") return "暂未开放章节";
  const prefix = activeChapterOrder.value != null ? `第 ${activeChapterOrder.value} 章` : "当前章";
  return `${prefix} · ${eyebrowStatusText.value}`;
});

const eyebrowFullTitle = computed(() => {
  if (hudState.value === "no_chapters") return "当前班级暂未开放章节";
  const prefix = activeChapterOrder.value != null ? `第 ${activeChapterOrder.value} 章` : "当前章";
  return activeChapterTitle.value
    ? `${prefix} · ${activeChapterTitle.value}`
    : eyebrowText.value;
});

const goalText = computed(() => {
  if (noOpenChapters.value) {
    return companionChapterClearedText({ noOpenChapters: true });
  }
  if (tracked.value) return tracked.value.title;
  if (pendingPaper.value) {
    return companionGoalText("assessment", {
      npcs: session.world?.npcs,
      pendingGrading: true,
    });
  }
  if (nextChapterGuidance.value) return nextChapterGuidance.value.text;
  return companionChapterClearedText({ noRequired: noRequired.value });
});

const primaryAction = computed<{ request: NavigationRequest; label: string } | null>(() => {
  if (tracked.value) {
    const label =
      tracked.value.priority === "amendment"
        ? "前往补答更新题"
        : tracked.value.priority === "boss"
          ? "前往镇长考场参加考试"
          : "立即寻路前往";
    return {
      request: { target: tracked.value.target, chapterId: tracked.value.chapter.id },
      label,
    };
  }
  if (nextChapterGuidance.value) {
    return {
      request: nextChapterGuidance.value.request,
      label: nextChapterGuidance.value.buttonLabel,
    };
  }
  return null;
});

const hasDrawer = computed(() => Boolean(currentTaskChapter.value && !noOpenChapters.value));

const ringAriaLabel = computed(() => {
  if (hudState.value === "no_chapters") return "暂未开放章节";
  const orderText = activeChapterOrder.value != null ? `第 ${activeChapterOrder.value} 章` : "当前章";
  const slot = starSlot.value;
  const starText =
    slot && slot.threshold > 0
      ? `已获 ${slot.earned} / ${slot.threshold} 颗星`
      : eyebrowStatusText.value;
  const actionHint = drawerOpen.value ? "收起任务清单" : "展开任务清单";
  return `${orderText}，${starText}，${actionHint}`;
});

const CHECKLIST_LABELS: Record<TaskKind, string> = {
  reading: "课件阅读",
  objective: "客观题练习",
  programming: "编程题练习",
  assessment: "章节考试",
};

const checklistItems = computed<ChecklistItem[]>(() => {
  const chapter = currentTaskChapter.value;
  if (!chapter) return [];
  const npcs = session.world?.npcs;
  const summary = starSlot.value;
  const order: TaskKind[] =
    hudState.value === "amendment"
      ? ["assessment", "reading", "objective", "programming"]
      : ["reading", "objective", "programming", "assessment"];

  const items: ChecklistItem[] = [];
  for (const kind of order) {
    const tasks = chapter.tasks.filter((task) => task.kind === kind);
    if (!tasks.length) continue;
    const roleShort = companionRoleName(kind, npcs);
    const target = taskRoles[kind].key;

    if (kind === "assessment") {
      const reopenedTasks = tasks.filter((t) => t.reopened);
      const pendingCount = reopenedTasks.reduce(
        (sum, t) => sum + Math.max(0, t.pending_amendment_count ?? 0),
        0,
      );
      const allCompleted = tasks.every((t) => t.completed && !t.reopened);
      const anyHandedIn = tasks.some((t) => t.handed_in && !t.completed && !t.reopened);
      const unlocked = Boolean(summary?.bossUnlocked || tasks.some((t) => !t.locked));

      let name = `${CHECKLIST_LABELS.assessment} · ${roleShort}`;
      let meta = "";
      let dotClass: ChecklistItem["dotClass"] = "";
      let muted = false;

      if (reopenedTasks.length > 0) {
        name = `${CHECKLIST_LABELS.assessment} · 补答更新`;
        meta = pendingCount > 0 ? `待补 ${pendingCount} 题` : "待补答";
        dotClass = "is-warn";
      } else if (allCompleted) {
        meta = "已通过";
        dotClass = "is-done";
      } else if (anyHandedIn) {
        meta = "批阅中";
        dotClass = "is-next";
      } else if (unlocked) {
        meta = "可开始";
        dotClass = "is-next";
      } else {
        meta = summary && summary.threshold > 0 ? `${summary.threshold}★开启` : "未解锁";
        muted = true;
      }

      items.push({
        kind,
        name,
        meta,
        dotClass,
        muted,
        target,
        chapterId: chapter.id,
        tooltip: `前往${roleShort}处查看${CHECKLIST_LABELS.assessment}`,
      });
      continue;
    }

    const earnedSum = tasks.reduce((sum, t) => sum + taskStars(t), 0);
    const maxSum = tasks.reduce((sum, t) => sum + (t.max_stars ?? 3), 0);
    const meta =
      tasks.length === 1
        ? formatStarsText(taskStars(tasks[0]!), tasks[0]!.max_stars ?? 3)
        : `${earnedSum}/${maxSum}★`;
    const isCurrentNext = tracked.value?.kind === kind && tracked.value.priority === "star";
    const isMaxed = maxSum > 0 && earnedSum >= maxSum;
    const dotClass: ChecklistItem["dotClass"] = isCurrentNext
      ? "is-next"
      : isMaxed || (summary?.bossUnlocked && earnedSum > 0)
        ? "is-done"
        : "";

    items.push({
      kind,
      name: `${CHECKLIST_LABELS[kind]} · ${roleShort}`,
      meta,
      dotClass,
      muted: false,
      target,
      chapterId: chapter.id,
      tooltip: `寻路前往${roleShort}处（${CHECKLIST_LABELS[kind]}）`,
    });
  }
  return items;
});

function toggleDrawer(event: MouseEvent) {
  if (!hasDrawer.value) return;
  if (tutorialGuide.activeModuleId === "hud_tracker") {
    tutorialGuide.completeModule("hud_tracker");
  }
  drawerTrigger = event.currentTarget as HTMLElement;
  drawerOpen.value = !drawerOpen.value;
}

watch(drawerOpen, (open, _, onCleanup) => {
  if (!open) return;
  const outside = (event: PointerEvent) => {
    if (tracker.value && !event.composedPath().includes(tracker.value)) drawerOpen.value = false;
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    drawerOpen.value = false;
    drawerTrigger?.focus({ preventScroll: true });
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  onCleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
  });
});

function triggerPrimaryAction() {
  if (!primaryAction.value) return;
  if (tutorialGuide.activeModuleId === "hud_tracker") {
    tutorialGuide.completeModule("hud_tracker");
  }
  drawerOpen.value = false;
  emit("guide", primaryAction.value.request);
}

function selectChecklistItem(item: ChecklistItem) {
  const matchingGoal = goals.value.find((g) => g.kind === item.kind);
  if (matchingGoal) {
    session.trackedQuest = matchingGoal.id;
  }
  drawerOpen.value = false;
  emit("guide", { target: item.target, chapterId: item.chapterId });
}

function openFullJournal() {
  drawerOpen.value = false;
  session.open({ kind: "journal" });
}

function openJournalFromDock() {
  if (tutorialGuide.activeModuleId === "hud_journal_entry") {
    tutorialGuide.completeModule("hud_journal_entry");
  }
  session.open({ kind: "journal" });
}

watch(
  [
    () => props.blocked,
    () => session.workspace,
    () => hasDrawer.value,
    () => session.currentChapterId,
    () => session.classroomId,
    () => session.user?.id,
  ],
  () => {
    drawerOpen.value = false;
  },
);

watch(
  () => !props.blocked && allBossTasks.value.some((task) => task.grading_status === "grading"),
  (pending, _, onCleanup) => {
    if (!pending) return;
    let stopped = false;
    let timer = setTimeout(refresh, 3000);
    async function refresh() {
      try {
        await session.refreshTasks();
      } catch {
        /* The next refresh can recover a temporary connection failure. */
      }
      if (!stopped) timer = setTimeout(refresh, 5000);
    }
    onCleanup(() => {
      stopped = true;
      clearTimeout(timer);
    });
  },
  { immediate: true },
);

const classroomName = computed(
  () => session.classes.find((c) => c.id === session.classroomId)?.name ?? "我的班级",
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
html[data-reduced-motion="true"] .world-ui .hud-dock button > .game-icon,
html[data-reduced-motion="true"] .world-ui .hud-b-progress,
html[data-reduced-motion="true"] .world-ui .hud-b-chevron {
  transition: none;
}
html[data-reduced-motion="true"] .world-ui .hud-dock button:hover > .game-icon,
html[data-reduced-motion="true"] .world-ui .hud-dock button:focus-visible > .game-icon {
  transform: none;
}
</style>
