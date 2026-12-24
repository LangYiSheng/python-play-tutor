<template>
  <div
    v-if="session.workspace"
    class="overlay-host game-workspace"
    :class="{ 'is-cottage-editor': isCottageEditor }"
    role="dialog"
    :aria-modal="isCottageEditor ? 'false' : 'true'"
    :aria-label="
      session.workspace.kind === 'map'
        ? '地图工作区'
        : isCottageEditor
          ? '小屋装修模式'
          : '游戏工作区'
    "
  >
    <section
      ref="panel"
      class="workspace-shell"
      :class="[
        `workspace-${session.workspace.kind}`,
        {
          'workspace-compact': ![
            'material',
            'practice',
            'arena',
            'map',
            'teleport',
            'marketCottage',
          ].includes(session.workspace.kind),
        },
      ]"
      tabindex="-1"
    >
      <header v-if="!isCottageEditor" class="workspace-topbar">
        <div class="game-workspace-title"><GameIcon :name="icon"/><h2>{{ title }}</h2></div>
        <div v-if="session.workspace.kind === 'material'" id="lesson-toolbar"></div>
        <div v-if="session.workspace.kind === 'practice'" id="practice-toolbar" class="practice-toolbar"></div>
        <div class="workspace-actions">
          <div v-if="session.workspace.kind === 'creation'" id="creation-toolbar" style="display:flex;gap:8px"></div>
          <button
            v-if="subviewBack"
            class="workspace-back"
            :disabled="session.resetBusy"
            @click="subviewBack.back()"
          >
            <GameIcon name="arrowLeft"/> 返回{{ subviewBack.label }} <kbd>Esc</kbd></button
          >
          <button
            v-else-if="session.canGoBack"
            class="workspace-back"
            :disabled="session.resetBusy"
            @click="back"
          >
            <GameIcon name="arrowLeft"/> 返回{{ previousTitle }} <kbd>Esc</kbd></button
          >
          <button v-if="sidebarCollapsed && hasSidebar" class="workspace-sidebar-expand" data-tutorial-target="sidebar-expand" type="button" :disabled="session.resetBusy" aria-expanded="false" @click="sidebar.expand()"><GameIcon name="panelOpen" />展开侧边栏</button>
          <div v-if="session.workspace.kind === 'practice'" id="assessment-mode-toolbar"></div>
        <button
          class="return-to-town"
          :class="{ 'is-goal-completed': currentGoalCompleted }"
          :data-tutorial-target="currentGoalCompleted ? 'goal-completed-btn' : undefined"
          :aria-label="currentGoalCompleted ? '目标已完成，返回小镇' : '关闭当前工作区'"
          :disabled="session.resetBusy"
          @click="close"
        >
          <GameIcon :name="currentGoalCompleted ? 'check' : 'close'" />
          <span>{{ currentGoalCompleted ? "目标已完成，返回小镇" : "回到小镇" }}</span>
          <kbd v-if="!subviewBack && !session.canGoBack">Esc</kbd>
        </button>
        </div>
      </header>
      <LessonWorkspace
        v-if="session.workspace.kind === 'material'"
        :key="`material-${session.workspace.material_id}`"
        :material-id="session.workspace.material_id"
        :chapter-id="session.workspace.chapter_id"
        :initial-page="session.workspace.page_no"
        :initial-video-time="session.workspace.video_time"
        @active-material="activeMaterialState = $event"
      />
      <PracticeWorkspace
        v-else-if="session.workspace.kind === 'practice'"
        :key="`practice-${session.workspace.activity_id}`"
        toolbar-target="#practice-toolbar"
        mode-target="#assessment-mode-toolbar"
        :activity-id="session.workspace.activity_id"
        :initial-question="session.workspace.question_no"
        @activity-kind="practiceKind = $event"
        @complete="$emit('complete')"
      /><TrainingArenaWorkspace
        v-else-if="session.workspace.kind === 'arena'"
        :key="`arena-${session.classroomId ?? ''}-${session.workspace.chapter_id ?? session.currentChapterId ?? ''}-${(session.workspace.knowledge_point_ids ?? []).join(',')}-${session.workspace.difficulty ?? ''}`"
        :default-chapter-id="session.workspace.chapter_id ?? session.currentChapterId ?? undefined"
        :initial-chapter-id="session.workspace.chapter_id ?? session.currentChapterId ?? undefined"
        :initial-knowledge-point-ids="session.workspace.knowledge_point_ids"
        :initial-difficulty="session.workspace.difficulty"
      /><QuestJournal
        v-else-if="session.workspace.kind === 'journal'"
        :initial-chapter-id="session.workspace.chapter_id"
      /><LibraryWorkspace
        v-else-if="session.workspace.kind === 'library'" :scope="session.workspace.scope" :chapter-id="session.workspace.chapter_id"
      /><ChapterActivityList v-else-if="session.workspace.kind === 'taskList'" :category="session.workspace.category" :chapter-id="session.workspace.chapter_id" />
      <TeleportWorkspace
        v-else-if="session.workspace.kind === 'teleport'"
        @subview-back="subviewBack = $event"
      /><MapWorkspace
        v-else-if="session.workspace.kind === 'map'"
        @subview-back="subviewBack = $event"
      /><CreationWorkspace v-else-if="session.workspace.kind==='creation'" :key="String(session.classroomId)+'-'+String(session.workspace.center)+'-'+session.workspace.draft" :target="session.workspace" /><ClassroomPanel
        v-else-if="session.workspace.kind === 'classroom'"
      /><SettingsPanel v-else-if="session.workspace.kind === 'settings'" />
      <DeveloperWorkspace v-else-if="session.workspace.kind === 'developer' && canUseDevTools(session.user)" />
      <MarketTailorWorkspace
        v-else-if="session.workspace.kind === 'marketTailor'"
        @market-changed="emit('marketChanged', $event)"
      />
      <MarketPetsWorkspace
        v-else-if="session.workspace.kind === 'marketPets'"
        @market-changed="emit('marketChanged', $event)"
      />
      <MarketCottageWorkspace
        v-else-if="session.workspace.kind === 'marketCottage'"
        @market-changed="emit('marketChanged', $event)"
        @close="close"
      />
      <MarketGalleryWorkspace
        v-else-if="session.workspace.kind === 'marketGallery'"
        :initial-tab="session.workspace.initialTab"
        @market-changed="emit('marketChanged', $event)"
      />
      <MarketZenWorkspace
        v-else-if="session.workspace.kind === 'marketZen'"
        @market-changed="emit('marketChanged', $event)"
      />
      <MarketPlazaWorkspace
        v-else-if="session.workspace.kind === 'marketPlaza'"
        :initial-tab="session.workspace.initialTab"
        @market-changed="emit('marketChanged', $event)"
        @navigate-chapter="emit('navigateChapter', $event)"
        @open-arena="emit('openArena')"
      />
      <p v-else class="town-section" role="alert">当前功能不可用。</p>
      <div class="tutorial-portal" data-tutorial-portal></div>
    </section>
    <TutorialSpotlight
      v-if="goalDoneModuleId"
      :module-id="goalDoneModuleId"
      target='[data-tutorial-target="goal-completed-btn"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="currentGoalCompleted"
    />
  </div>
</template>
<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch, type Component } from "vue";
import { useSession } from "../shared/session";
import { useModalFocus } from "../shared/modalFocus";
import {notify} from "../shared/api";
import { assertNever } from "../shared/assertNever";
import ChapterActivityList from "./ChapterActivityList.vue";
import { taskRoles, type TaskKind } from "../shared/chapterTasks";
import GameIcon from "../shared/GameIcon.vue";
import WorkspaceLoadState from "../shared/WorkspaceLoadState.vue";
import TutorialSpotlight from "./tutorial/TutorialSpotlight.vue";
import { useTutorialGuide, type TutorialModuleId } from "../shared/tutorialGuide";
import "./townWorkspaces.css";
import "./gameDesign.css";
import QuestJournal from "./QuestJournal.vue";
import type { Workspace } from "../shared/types";
import type { SubviewBackAction } from "./map/types";
import TeleportWorkspace from "./TeleportWorkspace.vue";
import LibraryWorkspace from "./LibraryWorkspace.vue";
import ClassroomPanel from "./ClassroomPanel.vue";
import SettingsPanel from "./SettingsPanel.vue";
import MarketTailorWorkspace from "./market/MarketTailorWorkspace.vue";
import MarketPetsWorkspace from "./market/MarketPetsWorkspace.vue";
import MarketCottageWorkspace from "./market/MarketCottageWorkspace.vue";
import CreationWorkspace from "./CreationWorkspace.vue";
import MarketGalleryWorkspace from "./market/MarketGalleryWorkspace.vue";
import MarketZenWorkspace from "./market/MarketZenWorkspace.vue";
import MarketPlazaWorkspace from "./market/MarketPlazaWorkspace.vue";
import type {
  CottageDecorState,
  MarketAppearance,
  MarketWallet,
} from "../shared/marketTypes";
import { canUseDevTools } from "../shared/devTools";
import { createWorkspaceSidebar, provideWorkspaceSidebar } from "../shared/workspaceSidebar";
function lazyWorkspace(loader: () => Promise<{ default: Component }>) {
  return defineAsyncComponent({loader, loadingComponent: WorkspaceLoadState, errorComponent: WorkspaceLoadState, delay: 0, timeout: 20000});
}
const LessonWorkspace = lazyWorkspace(() => import("./learning/LessonWorkspace.vue"));
const PracticeWorkspace = lazyWorkspace(() => import("./practice/PracticeWorkspace.vue"));
const TrainingArenaWorkspace = lazyWorkspace(() => import("./practice/TrainingArenaWorkspace.vue"));
const MapWorkspace = lazyWorkspace(() => import("./MapWorkspace.vue"));
const DeveloperWorkspace = lazyWorkspace(() => import("./developer/DeveloperWorkspace.vue"));
const session = useSession(),
  tutorialGuide = useTutorialGuide(),
  emit = defineEmits<{
    close: [];
    complete: [];
    marketChanged: [payload: { wallet?: MarketWallet; appearance?: MarketAppearance; cottageDecor?: CottageDecorState }];
    navigateChapter: [chapterId: number];
    openArena: [];
  }>(),
  panel = ref<HTMLElement>();
const sidebar = createWorkspaceSidebar(() => panel.value), sidebarCollapsed = sidebar.collapsed;
const practiceKind = ref("practice");
const subviewBack = ref<SubviewBackAction | null>(null);
const activeMaterialState = ref<{ materialId: number; chapterId?: number } | null>(null);
watch(() => session.workspace?.kind === "practice" ? session.workspace.activity_id : "", () => { practiceKind.value = "practice"; }, { flush: "sync" });
watch(
  () =>
    session.workspace?.kind === "material"
      ? `${session.workspace.material_id}:${session.workspace.chapter_id ?? ""}`
      : "",
  () => {
    activeMaterialState.value = null;
  },
  { flush: "sync" },
);
provideWorkspaceSidebar(sidebar);
const hasSidebar = computed(() => session.workspace && ["material", "practice"].includes(session.workspace.kind));
const isCottageEditor = computed(() => session.workspace?.kind === "marketCottage");
watch(() => session.workspace?.kind, () => { sidebarCollapsed.value = false; subviewBack.value = null; }, { flush: "sync" });
const titles = {
    material: "资料阅读",
    practice: "练习",
    arena: "无限训练场",
    journal: "任务日志", taskList:"章节活动",
    library: "资料总览", teleport: "章节传送",
    map: "小镇地图",
    creation: "学生创作工坊", classroom: "我的班级",
    settings: "设置",
    developer: "开发工具",
    marketTailor: "松荫衣装铺",
    marketPets: "伴宠小院",
    marketCottage: "小屋装修",
    marketGallery: "学子展馆",
    marketZen: "Python 之禅收藏馆",
    marketPlaza: "松荫集广场看板",
  };
function workspaceTitle(workspace?: Workspace) {
  if (!workspace) return "";
  if (workspace.kind === "creation" && workspace.center) return "我的创作";
  if (workspace.kind === "taskList") return workspace.category === "assessment" ? taskRoles.assessment.label : "章节练习";
  if (workspace.kind === "library" && workspace.scope === "chapter") return "学习资料";
  return titles[workspace.kind];
}
const title = computed(() => session.workspace?.kind === "practice" && practiceKind.value === "assessment"
  ? "章节考试" : workspaceTitle(session.workspace));
const icons = { creation: "book", teleport: "compass", taskList: "practice", material: "book", practice: "practice", arena: "infinity", journal: "journal", library: "book", map: "compass", classroom: "people", settings: "settings", developer: "settings", marketTailor: "sparkles", marketPets: "leaf", marketCottage: "building", marketGallery: "award", marketZen: "book", marketPlaza: "trophy" } as const;
const icon = computed(() => icons[session.workspace!.kind]);
const previousTitle = computed(() =>
  workspaceTitle(session.previousWorkspace),
);
const currentGoalTaskKind = computed<TaskKind | null>(() => {
  const ws = session.workspace;
  if (!ws) return null;
  if (ws.kind === "material") {
    const activeMaterialId = activeMaterialState.value?.materialId ?? ws.material_id;
    const activeChapterId = activeMaterialState.value
      ? activeMaterialState.value.chapterId
      : ws.chapter_id;
    if (activeMaterialState.value && activeChapterId === undefined) {
      return null;
    }
    const chapters =
      activeChapterId !== undefined
        ? session.taskChapters.filter((chapter) => chapter.id === activeChapterId)
        : session.taskChapters;
    for (const chapter of chapters) {
      const task = chapter.tasks.find(
        (item) => item.kind === "reading" && item.material_id === activeMaterialId,
      );
      if (task) return task.completed ? "reading" : null;
    }
    return null;
  }
  if (ws.kind === "practice") {
    for (const chapter of session.taskChapters) {
      const task = chapter.tasks.find((item) => item.activity_id === ws.activity_id);
      if (task) {
        if (!task.completed || task.reopened) return null;
        if (practiceKind.value === "assessment" || task.kind === "assessment") {
          return "assessment";
        }
        return task.kind;
      }
    }
    return null;
  }
  return null;
});
const currentGoalCompleted = computed(() => currentGoalTaskKind.value !== null);
const goalDoneModuleId = computed<TutorialModuleId | null>(() => {
  const kind = currentGoalTaskKind.value;
  if (kind === null) return null;
  switch (kind) {
    case "reading":
      return "goal_done_reading";
    case "objective":
      return "goal_done_exercise";
    case "programming":
      return "goal_done_coding";
    case "assessment":
      return "goal_done_assessment";
    default:
      return assertNever(kind);
  }
});
async function back() {
  try { await session.flushParticipation(); session.back(); await session.refreshTasks(); }
  catch (e) { notify(e instanceof Error ? e.message : "进度读取失败，请重试。"); }
}
function close() {
  if (session.resetBusy) return;
  if (
    goalDoneModuleId.value &&
    tutorialGuide.activeModuleId === goalDoneModuleId.value
  ) {
    tutorialGuide.completeModule(goalDoneModuleId.value);
  }
  emit("close");
}
useModalFocus(
  panel,
  () => session.workspace,
  () => {
    if (session.resetBusy) return;
    if (subviewBack.value) {
      subviewBack.value.back();
      return;
    }
    if (session.canGoBack) void back();
    else close();
  },
  () =>
    session.workspace?.kind !== "map" &&
    session.workspace?.kind !== "marketCottage",
);
</script>

<style scoped>
.overlay-host.is-cottage-editor {
  padding: 0;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: none;
}

.overlay-host.is-cottage-editor > .workspace-shell.workspace-marketCottage {
  max-width: none;
  max-height: none;
  overflow: visible;
  pointer-events: none;
}
</style>
