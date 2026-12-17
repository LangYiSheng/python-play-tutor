<template>
  <div class="world-ui" :inert="blocked" :aria-hidden="blocked || undefined">
    <div
      v-if="session.currentChapter || noOpenChapters || inMarket || showPineconePill"
      class="hud-stage-corner"
      aria-label="当前所在区域与松果余额"
    >
      <div class="hud-corner-row">
        <div
          v-if="showPineconePill"
          ref="pineconeWrap"
          class="hud-pinecone-wrap"
          :class="{ 'is-open': pineconeOpen, 'is-dismissed': pineconeDismissed }"
          @mouseenter="onPineconeEnter"
          @mouseleave="onPineconeLeave"
          @focusin="onPineconeFocusIn"
          @focusout="onPineconeFocusOut"
        >
          <button
            ref="pineconeTrigger"
            type="button"
            class="hud-pinecone-pill"
            data-tutorial-target="hud-pinecone"
            :class="{
              'is-locked': !marketUnlocked,
              'is-open': pineconeOpen,
              'is-tutorial-focus': tutorialGuide.activeModuleId === 'hud_pinecone_intro',
            }"
            :aria-expanded="pineconeOpen"
            aria-controls="hud-pinecone-popover"
            :aria-label="`松果余额 ${pineconeBalance}，查看松果获取与使用说明`"
            @click="togglePineconeCard"
          >
            <span
              v-if="pineconePillIconStyle"
              class="hud-pinecone-icon"
              :style="pineconePillIconStyle"
              aria-hidden="true"
            />
            <img
              v-else
              :src="pineconeCoinUrl"
              alt=""
              width="16"
              height="16"
              class="hud-pinecone-icon"
            />
            <span class="hud-pinecone-num">{{ pineconeBalance }}</span>
          </button>

          <div
            id="hud-pinecone-popover"
            class="hud-pinecone-card"
            role="region"
            aria-label="松果说明"
            :aria-hidden="!pineconeOpen || undefined"
          >
            <span class="pinecone-card-arrow" aria-hidden="true" />
            <div class="pinecone-card-scroll">
              <div class="pinecone-card-hero">
                <span class="pinecone-card-coin-frame" aria-hidden="true">
                  <span
                    v-if="pineconeCardIconStyle"
                    class="pinecone-card-icon"
                    :style="pineconeCardIconStyle"
                  />
                  <img
                    v-else
                    :src="pineconeCoinUrl"
                    alt=""
                    width="24"
                    height="24"
                    class="pinecone-card-icon"
                  />
                </span>
                <div class="pinecone-card-hero-copy">
                  <p class="pinecone-card-headline">
                    你当前有 <strong class="pinecone-card-count">{{ pineconeBalance }}</strong> 个松果！
                  </p>
                  <p class="pinecone-card-ledger">
                    累计已得 {{ pineconeTotalEarned }} · 已花 {{ pineconeTotalSpent }}
                  </p>
                </div>
              </div>

              <ul class="pinecone-card-rules">
                <li>
                  完成章节课件阅读、客观题或编程练习，每新增获得 <strong>1 颗星</strong>，自动获得
                  <strong>+20 松果</strong>
                </li>
                <li>重复刷满星旧题与无限训练场不增加松果</li>
              </ul>

              <p class="pinecone-card-footer" :class="{ 'is-locked': !marketUnlocked }">
                <GameIcon :name="marketUnlocked ? 'sparkles' : 'lock'" class="pinecone-footer-icon" />
                <span>
                  {{
                    marketUnlocked
                      ? "可在青松郡大地图前往「松荫集」兑换装束、伴宠与小屋家具"
                      : "通关第 1 章后，在青松郡大地图进入松荫集使用"
                  }}
                </span>
              </p>
            </div>
          </div>
        </div>
        <template v-if="inMarket">
          <small
            class="hud-current-chapter is-market"
            :title="`当前位于 · ${marketLocationTitle}`"
          >
            <GameIcon name="sparkles" class="hud-chapter-icon" />
            <span class="hud-chapter-index">松荫集</span>
            <template v-if="marketSubLocation">
              <span class="hud-chapter-sep" aria-hidden="true">·</span>
              <span class="hud-chapter-title">{{ marketSubLocation }}</span>
            </template>
          </small>
          <button
            v-if="showCottageDecorShortcut"
            type="button"
            class="hud-cottage-decor-btn"
            data-tutorial-target="hud-cottage-decor"
            :class="{ 'is-tutorial-focus': tutorialGuide.activeModuleId === 'market_cottage_entry' }"
            aria-label="进入小屋装修模式"
            @click="openCottageDecor"
          >
            <GameIcon name="building" class="hud-cottage-decor-icon" />
            <span>装修小屋</span>
          </button>
        </template>
        <small
          v-else-if="session.currentChapter"
          class="hud-current-chapter"
          :title="`所在 · 第 ${session.currentChapter.order_index} 章 · ${session.currentChapter.title}`"
        >
          <GameIcon name="compass" class="hud-chapter-icon" />
          <span class="sr-only">所在 · </span>
          <span class="hud-chapter-index">第 {{ session.currentChapter.order_index }} 章</span>
          <span class="hud-chapter-sep" aria-hidden="true">·</span>
          <span class="hud-chapter-title">{{ session.currentChapter.title }}</span>
        </small>
        <small v-else-if="noOpenChapters" class="hud-current-chapter is-empty" title="当前班级暂未开放章节">
          <GameIcon name="clock" class="hud-chapter-icon" />
          <span class="hud-chapter-title">暂未开放章节</span>
        </small>
      </div>
    </div>
    <header class="game-hud">
      <div class="resident-badge">
        <div>
          <span class="resident-name-row">
            <span
              v-if="equippedTitleLabel"
              class="resident-title-pill"
              :title="`当前称号 · ${equippedTitleLabel}`"
            >
              <GameIcon name="award" class="resident-title-icon" />
              <span>{{ equippedTitleLabel }}</span>
            </span>
            <strong>{{ session.user?.name }}</strong>
          </span>
          <small class="resident-classroom" :title="classroomName">{{ classroomName }}</small>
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
      <button @click="session.open({kind:'creation',center:true})">
        <GameIcon name="book"/><span>我的创作</span>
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
import { getWorldMap, isMarketMap } from "../game/config/worldConfig";
import { withWorldAssetVersion } from "../game/config/srwAssets.config";
import { atlasSpriteCssStyle } from "../../../shared/world/worldAtlas";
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
import { resolveMarketUnlocked, showsPineconeBalance } from "./market/useMarketTravel";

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

const emit = defineEmits<{
  guide: [key: NavigationRequest];
}>();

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
  !inMarket.value &&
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

const TITLE_LABEL_FALLBACK: Record<string, string> = {
  pine_freshman: "青松行者",
  star_collector_15: "摘星学徒",
  star_collector_40: "星辉大师",
  perfectionist_3: "满星执着者",
  coding_artisan: "代码匠人",
  zen_pythonista: "Pythonista",
};

const equippedTitleLabel = computed(() => {
  const look = session.world?.appearance;
  if (!look) return "";
  if (look.title_label && look.title_label.trim()) return look.title_label.trim();
  if (look.title_id) return TITLE_LABEL_FALLBACK[look.title_id] ?? "";
  return "";
});

const inMarket = computed(() => isMarketMap(session.world?.player.map_key));
const inCottage = computed(() => session.world?.player.map_key === "market_cottage");
const showCottageDecorShortcut = computed(
  () => inCottage.value && !props.blocked && !session.workspace,
);
const PINECONE_COIN_ASSET = "/assets/pixel/props/market/pinecone_coin.png";
const pineconeCoinUrl = withWorldAssetVersion(PINECONE_COIN_ASSET);
const pineconePillIconStyle = atlasSpriteCssStyle(PINECONE_COIN_ASSET, { scale: 1 });
const pineconeCardIconStyle = atlasSpriteCssStyle(PINECONE_COIN_ASSET, { scale: 1.5 });
const marketSubLocation = computed(() => {
  const key = session.world?.player.map_key;
  if (!key || !isMarketMap(key) || key === "market_hub") return "";
  try {
    return getWorldMap(key).label;
  } catch {
    return "";
  }
});
const marketLocationTitle = computed(() =>
  marketSubLocation.value ? `松荫集 · ${marketSubLocation.value}` : "松荫集",
);
const pineconeWrap = ref<HTMLElement | null>(null);
const pineconeTrigger = ref<HTMLButtonElement | null>(null);
const pineconePinned = ref(false);
const pineconeHovered = ref(false);
const pineconeFocused = ref(false);
const pineconeDismissed = ref(false);

const pineconeOpen = computed(
  () =>
    !pineconeDismissed.value &&
    (pineconePinned.value || pineconeHovered.value || pineconeFocused.value),
);

const walletInfo = computed(() => session.wallet);
const pineconeBalance = computed(() => walletInfo.value?.balance ?? 0);
const pineconeTotalEarned = computed(
  () => walletInfo.value?.total_earned ?? pineconeBalance.value,
);
const pineconeTotalSpent = computed(() => walletInfo.value?.total_spent ?? 0);

const marketUnlocked = computed(() => resolveMarketUnlocked(session));
const showPineconePill = computed(() => showsPineconeBalance(session));

function closePineconeCard(dismiss = false) {
  pineconePinned.value = false;
  pineconeHovered.value = false;
  pineconeFocused.value = false;
  pineconeDismissed.value = dismiss;
}

function onPineconeEnter() {
  pineconeDismissed.value = false;
  pineconeHovered.value = true;
}

function onPineconeLeave() {
  pineconeHovered.value = false;
  pineconeDismissed.value = false;
}

function onPineconeFocusIn() {
  pineconeDismissed.value = false;
  pineconeFocused.value = true;
}

function onPineconeFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  if (next && pineconeWrap.value?.contains(next)) return;
  pineconeFocused.value = false;
  pineconeDismissed.value = false;
}

function togglePineconeCard() {
  if (tutorialGuide.activeModuleId === "hud_pinecone_intro") {
    tutorialGuide.completeModule("hud_pinecone_intro");
  }
  if (pineconePinned.value) {
    closePineconeCard(true);
    return;
  }
  pineconeDismissed.value = false;
  pineconePinned.value = true;
}

function openCottageDecor() {
  if (props.blocked || session.workspace) return;
  if (tutorialGuide.activeModuleId === "market_cottage_entry") {
    tutorialGuide.completeModule("market_cottage_entry");
  }
  drawerOpen.value = false;
  closePineconeCard(false);
  session.open({ kind: "marketCottage" });
}

watch(pineconeOpen, (open, _, onCleanup) => {
  if (!open) return;
  const outside = (event: PointerEvent) => {
    if (pineconeWrap.value && !event.composedPath().includes(pineconeWrap.value)) {
      closePineconeCard(false);
    }
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closePineconeCard(true);
    pineconeTrigger.value?.focus({ preventScroll: true });
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  onCleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
  });
});

watch(
  [
    () => props.blocked,
    () => session.workspace,
    () => session.classroomId,
    () => session.user?.id,
  ],
  () => {
    closePineconeCard(false);
  },
);
</script>

<style scoped src="./world/hud.css"></style>
<style scoped>
.hud-corner-row {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  max-width: 100%;
}

.hud-pinecone-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  z-index: 6;
}

.hud-pinecone-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 29px;
  padding: 4px 10px 4px 8px;
  border: 1px solid rgba(242, 200, 114, 0.56);
  border-radius: 999px;
  background: linear-gradient(
    180deg,
    rgba(36, 48, 30, 0.9) 0%,
    rgba(22, 34, 22, 0.94) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 6px 16px rgba(7, 20, 15, 0.34),
    inset 0 1px 0 rgba(255, 240, 198, 0.16);
  color: #ffe399;
  font-size: 0.8125rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    transform 0.14s ease;
}

.hud-pinecone-pill:hover,
.hud-pinecone-pill:focus-visible,
.hud-pinecone-pill.is-open {
  border-color: rgba(252, 220, 142, 0.9);
  color: #fff4cf;
  outline: none;
  transform: translateY(-1px);
}

.hud-pinecone-pill.is-locked {
  border-color: rgba(214, 184, 126, 0.38);
  color: #e2cfa2;
}

.hud-pinecone-icon {
  display: inline-block;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  image-rendering: pixelated;
}

.hud-pinecone-num {
  letter-spacing: 0.01em;
}

.hud-pinecone-card {
  position: absolute;
  top: calc(100% + 10px);
  right: -6px;
  width: min(21rem, calc(100vw - 2rem));
  overflow: visible;
  border: 1.5px solid #284b43;
  border-radius: 12px;
  background: linear-gradient(180deg, #fffaf0 0%, #fbf5e9 100%);
  box-shadow:
    0 14px 32px rgba(10, 26, 20, 0.34),
    0 3px 10px rgba(10, 26, 20, 0.18),
    inset 0 2px 0 #e6be76;
  color: #243b33;
  text-align: left;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(-6px);
  transition:
    opacity 0.16s ease,
    transform 0.16s ease,
    visibility 0.16s ease;
}

.pinecone-card-scroll {
  max-height: min(72dvh, 26rem);
  overflow-y: auto;
  padding: 0.875rem 1rem 0.8125rem;
}

/* Invisible hover bridge so moving pointer from pill into card never dismisses it */
.hud-pinecone-card::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: -12px;
  height: 12px;
}

.hud-pinecone-wrap.is-open .hud-pinecone-card,
.hud-pinecone-wrap:not(.is-dismissed):hover .hud-pinecone-card,
.hud-pinecone-wrap:not(.is-dismissed):focus-within .hud-pinecone-card {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translateY(0);
}

.pinecone-card-arrow {
  position: absolute;
  top: -7px;
  right: 1.35rem;
  width: 12px;
  height: 12px;
  border-top: 1.5px solid #284b43;
  border-left: 1.5px solid #284b43;
  background: #fffaf0;
  transform: rotate(45deg);
}

.pinecone-card-hero {
  display: flex;
  align-items: center;
  gap: 0.6875rem;
  padding-bottom: 0.6875rem;
  border-bottom: 1px solid rgba(230, 190, 118, 0.55);
}

.pinecone-card-coin-frame {
  display: grid;
  place-items: center;
  width: 2.375rem;
  height: 2.375rem;
  border: 1px solid #e6be76;
  border-radius: 10px;
  background: linear-gradient(180deg, #fff5dc 0%, #f7e4b6 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);
  flex-shrink: 0;
}

.pinecone-card-icon {
  display: inline-block;
  width: 1.5rem;
  height: 1.5rem;
  image-rendering: pixelated;
}

.pinecone-card-hero-copy {
  min-width: 0;
  flex: 1;
}

.pinecone-card-headline {
  margin: 0;
  color: #1f3d35;
  font-size: 0.9375rem;
  font-weight: 700;
  line-height: 1.4;
}

.pinecone-card-count {
  color: #9e6312;
  font-size: 1.1875rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.pinecone-card-ledger {
  margin: 0.1875rem 0 0;
  color: #65766c;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
}

.pinecone-card-rules {
  margin: 0.6875rem 0 0;
  padding: 0.5625rem 0.75rem 0.5625rem 1.35rem;
  border: 1px solid rgba(40, 75, 67, 0.14);
  border-radius: 8px;
  background: rgba(230, 190, 118, 0.16);
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  color: #2f463e;
  font-size: 0.8125rem;
  line-height: 1.5;
}

.pinecone-card-rules li::marker {
  color: #b77f24;
}

.pinecone-card-rules strong {
  color: #1d4239;
  font-weight: 700;
}

.pinecone-card-footer {
  display: flex;
  align-items: flex-start;
  gap: 0.375rem;
  margin: 0.625rem 0 0;
  color: #466156;
  font-size: 0.75rem;
  line-height: 1.45;
}

.pinecone-card-footer.is-locked {
  color: #7c5c26;
}

.pinecone-footer-icon {
  width: 0.875rem;
  height: 0.875rem;
  margin-top: 0.1875rem;
  flex-shrink: 0;
  color: #b88329;
}

.world-ui .hud-stage-corner {
  max-width: min(36rem, 100%);
}

.hud-cottage-decor-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 29px;
  padding: 4px 12px 4px 10px;
  border: 1px solid rgba(242, 200, 114, 0.72);
  border-radius: 999px;
  background: linear-gradient(
    180deg,
    rgba(36, 74, 58, 0.94) 0%,
    rgba(20, 46, 36, 0.96) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 6px 16px rgba(7, 20, 15, 0.34),
    inset 0 1px 0 rgba(255, 244, 214, 0.18);
  color: #ffeab3;
  font-size: 0.8125rem;
  font-weight: 700;
  line-height: 1.25;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    transform 0.14s ease,
    color 0.16s ease;
}

.hud-cottage-decor-btn:hover,
.hud-cottage-decor-btn:focus-visible {
  border-color: rgba(252, 224, 152, 0.96);
  background: linear-gradient(
    180deg,
    rgba(48, 92, 73, 0.96) 0%,
    rgba(28, 62, 49, 0.98) 100%
  );
  color: #fff8e2;
  outline: none;
  transform: translateY(-1px);
}

.hud-cottage-decor-icon {
  width: 14px;
  height: 14px;
  color: #f3ca6e;
  flex-shrink: 0;
}

.hud-pinecone-pill.is-tutorial-focus,
.hud-cottage-decor-btn.is-tutorial-focus {
  border-color: #7ee3ab;
  box-shadow:
    0 6px 18px rgba(7, 20, 15, 0.38),
    0 0 0 2px rgba(126, 227, 171, 0.34);
}

.resident-name-row {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  max-width: 100%;
  min-width: 0;
}

.resident-title-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px 2px 6px;
  border: 1px solid rgba(236, 198, 122, 0.62);
  border-radius: 999px;
  background: linear-gradient(
    180deg,
    rgba(24, 52, 41, 0.88) 0%,
    rgba(14, 33, 26, 0.94) 100%
  );
  box-shadow: 0 3px 10px rgba(7, 20, 15, 0.28);
  color: #f9df97;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.02em;
  text-shadow: none;
  white-space: nowrap;
  flex-shrink: 0;
}

.resident-title-icon {
  width: 12px;
  height: 12px;
  color: #f1c665;
  flex-shrink: 0;
}

@media (prefers-reduced-motion: reduce) {
  .hud-pinecone-pill,
  .hud-pinecone-card,
  .hud-cottage-decor-btn {
    transition: none;
  }
}

html[data-reduced-motion="true"] .hud-pinecone-pill,
html[data-reduced-motion="true"] .hud-pinecone-card,
html[data-reduced-motion="true"] .hud-cottage-decor-btn {
  transition: none;
}
</style>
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
