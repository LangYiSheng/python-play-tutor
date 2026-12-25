<template>
  <LearningSplitLayout
    class="arena-split-layout"
    :has-support="Boolean(arenaSession && assistantOpen)"
    :compact="compact"
  >
    <SelectionAction v-if="arenaSession && currentQuestion" practice @excerpt="askAbout({ sources: [$event] })" />
    <nav
      v-if="compact && arenaSession && assistantOpen"
      class="workspace-view-switch game-segmented"
      aria-label="训练场与助教视图"
    >
      <button
        type="button"
        :aria-pressed="!showAssistant"
        aria-controls="arena-main-region"
        @click="switchView(false)"
      >
        训练题目
      </button>
      <button
        type="button"
        :aria-pressed="showAssistant"
        aria-controls="arena-assistant-region"
        @click="switchView(true)"
      >
        {{ professorRoleName }}助教
      </button>
    </nav>
    <section
      id="arena-main-region"
      ref="workspaceRef"
      class="arena-workspace"
      tabindex="-1"
      aria-label="无限训练场"
      :hidden="mainPanelHidden"
      :inert="mainPanelHidden"
    >
      <div class="arena-layout">
        <aside
          class="arena-filters-panel"
          :class="{ 'is-collapsed': !filtersOpen }"
          aria-label="训练筛选器"
        >
          <GamePanelHeader icon="filter" title="抽题筛选">
            <template #actions>
              <div class="arena-header-actions">
                <button
                  v-if="canToggleFilters"
                  type="button"
                  class="arena-header-btn"
                  :aria-expanded="filtersOpen"
                  aria-controls="arena-filters-body"
                  @click="filtersOpen = !filtersOpen"
                >
                  <GameIcon name="chevronDown" :class="{ 'is-flipped': filtersOpen }" />
                  <span>{{ filtersOpen ? "收起" : "修改筛选" }}</span>
                </button>
                <button
                  type="button"
                  class="arena-header-btn"
                  :disabled="loadingOptions || !chapterOptions.length || isDefaultFilters"
                  @click="resetFiltersToDefault()"
                >
                  <GameIcon name="reset" />
                  <span>重置</span>
                </button>
              </div>
            </template>
          </GamePanelHeader>

          <div id="arena-filters-body" class="arena-filters-body" :hidden="!filtersOpen">
            <!-- 1. Difficulty Filter -->
            <section class="arena-filter-group" aria-labelledby="arena-f-diff">
              <h4 id="arena-f-diff">难度</h4>
              <div class="game-segmented arena-difficulty-group" role="group" aria-label="难度筛选">
                <button
                  type="button"
                  :aria-pressed="selectedDifficulty === null"
                  @click="selectedDifficulty = null"
                >
                  全部
                </button>
                <button
                  v-for="diff in difficultyOptions"
                  :key="diff"
                  type="button"
                  :aria-pressed="selectedDifficulty === diff"
                  @click="selectedDifficulty = diff"
                >
                  {{ diff }}
                </button>
              </div>
            </section>

            <!-- 2. Question Kind Filter -->
            <section v-if="kindOptions.length" class="arena-filter-group" aria-labelledby="arena-f-kind">
              <h4 id="arena-f-kind">题型</h4>
              <div class="arena-chip-row" role="group" aria-label="题型筛选">
                <button
                  type="button"
                  class="arena-chip"
                  :aria-pressed="selectedKinds.length === 0"
                  @click="selectedKinds = []"
                >
                  全部
                </button>
                <button
                  v-for="kind in kindOptions"
                  :key="kind"
                  type="button"
                  class="arena-chip"
                  :aria-pressed="selectedKinds.includes(kind)"
                  @click="toggleKind(kind)"
                >
                  <GameIcon v-if="selectedKinds.includes(kind)" name="check" />
                  <span>{{ questionKindLabels[kind] }}</span>
                </button>
              </div>
            </section>

            <!-- 3. Chapter & Knowledge Point Linked Tree -->
            <section class="arena-filter-group" aria-labelledby="arena-f-scope">
              <div class="arena-filter-head">
                <h4 id="arena-f-scope">章节与知识点</h4>
                <span class="arena-filter-count">{{ scopeCountLabel }}</span>
              </div>
              <div
                v-if="chapterOptions.length"
                class="game-segmented arena-scope-presets"
                role="group"
                aria-label="章节范围快捷选择"
              >
                <button
                  v-if="defaultChapterOption"
                  type="button"
                  :aria-pressed="isOnlyDefaultChapter"
                  @click="selectOnlyDefaultChapter"
                >
                  仅本章
                </button>
                <button
                  type="button"
                  :aria-pressed="isAllChaptersSelected"
                  @click="selectAllChapters"
                >
                  全部已解锁
                </button>
              </div>
              <label v-if="showKpSearch" class="arena-kp-search">
                <GameIcon name="search" class="arena-kp-search-icon" />
                <input
                  v-model="kpSearch"
                  type="search"
                  aria-label="搜索知识点"
                  placeholder="搜索知识点…"
                  autocomplete="off"
                />
              </label>

              <ul v-if="treeChapters.length" class="arena-scope-tree" aria-label="章节范围筛选">
                <li
                  v-for="ch in treeChapters"
                  :key="ch.id"
                  class="arena-scope-chapter"
                  :data-selected="selectedChapterIds.includes(ch.id) || undefined"
                >
                  <div class="arena-scope-row">
                    <button
                      type="button"
                      class="arena-scope-toggle"
                      :aria-pressed="selectedChapterIds.includes(ch.id)"
                      :title="chapterDisplayTitle(ch)"
                      @click="toggleChapter(ch.id)"
                    >
                      <span class="arena-check-box" aria-hidden="true">
                        <GameIcon v-if="selectedChapterIds.includes(ch.id)" name="check" />
                      </span>
                      <span v-if="ch.order_index != null" class="arena-chapter-order">
                        第{{ ch.order_index }}章
                      </span>
                      <span class="arena-check-label">{{ ch.title }}</span>
                    </button>
                    <button
                      v-if="kpsOfChapter(ch.id).length"
                      type="button"
                      class="arena-scope-disclosure"
                      :aria-expanded="isExpanded(ch.id)"
                      :aria-controls="`arena-kps-${ch.id}`"
                      :aria-label="`${isExpanded(ch.id) ? '收起' : '展开'}${chapterDisplayTitle(ch)}的知识点`"
                      :title="chapterKpBadgeTitle(ch.id)"
                      @click="toggleExpanded(ch.id)"
                    >
                      <span
                        v-if="chapterKpBadge(ch.id)"
                        class="arena-scope-kp-count"
                        :class="{ 'is-dimmed': isChapterKpDimmed(ch.id) }"
                      >
                        {{ chapterKpBadge(ch.id) }}
                      </span>
                      <GameIcon name="chevronDown" :class="{ 'is-flipped': isExpanded(ch.id) }" />
                    </button>
                  </div>
                  <div
                    v-if="isExpanded(ch.id) && kpsOfChapter(ch.id).length"
                    :id="`arena-kps-${ch.id}`"
                    class="arena-kp-chips"
                    role="group"
                    :aria-label="`${chapterDisplayTitle(ch)}知识点筛选`"
                  >
                    <button
                      v-for="kp in filteredKpsOfChapter(ch.id)"
                      :key="kp.id"
                      type="button"
                      class="arena-chip arena-kp-chip"
                      :aria-pressed="selectedKpIds.includes(kp.id)"
                      :title="kp.title"
                      @click="toggleKpWithChapter(kp)"
                    >
                      <GameIcon v-if="selectedKpIds.includes(kp.id)" name="check" />
                      <span>{{ kp.title }}</span>
                    </button>
                    <button
                      v-if="filteredKpsOfChapter(ch.id).length > 1"
                      type="button"
                      class="arena-kp-batch-btn"
                      @click="toggleAllKpsInChapter(ch.id)"
                    >
                      {{ allFilteredKpsInChapterSelected(ch.id) ? "清空本章" : "全选本章" }}
                    </button>
                    <p v-if="!filteredKpsOfChapter(ch.id).length" class="arena-filter-hint">
                      没有匹配的知识点
                    </p>
                  </div>
                </li>
              </ul>
              <p v-else-if="chapterOptions.length" class="arena-filter-hint">没有匹配的知识点</p>
              <p v-else-if="loadingOptions" class="arena-filter-hint">正在加载章节…</p>
              <p v-else class="arena-filter-hint">暂无已解锁章节</p>
            </section>
          </div>

          <footer class="arena-filters-footer">
            <p class="arena-filter-summary" aria-live="polite" :title="filterSummary">
              {{ filterSummary }}
            </p>
            <button
              type="button"
              class="primary arena-start-btn"
              data-tutorial-target="arena-start-btn"
              :disabled="loadingOptions || !chapterOptions.length || drawing || submitting || clearing"
              @click="startNewSession"
            >
              <GameIcon :name="drawing ? 'spinner' : 'sparkles'" :class="{ 'is-spinning': drawing }" />
              <span>{{ drawing ? "正在抽题…" : arenaSession ? "按筛选重新抽题" : "开始抽题" }}</span>
              <span class="arena-start-meta">每批 5 题</span>
            </button>
          </footer>
        </aside>

        <section class="arena-stage-panel" aria-label="训练题目作答区">
          <GamePanelHeader
            icon="practice"
            title="训练题目"
            detail="自由练习 · 不计星"
          >
            <template v-if="arenaSession" #actions>
              <div class="arena-stage-header-actions">
                <button
                  type="button"
                  class="town-secondary arena-assistant-toggle"
                  :aria-expanded="assistantOpen"
                  aria-controls="arena-assistant-region"
                  @click="toggleAssistant"
                >
                  <GameIcon name="message" />
                  <span>{{ assistantOpen ? `收起${professorRoleName}` : `问${professorRoleName}` }}</span>
                </button>
                <button
                  type="button"
                  class="town-secondary arena-header-next-btn"
                  data-tutorial-target="arena-continue-btn"
                  :disabled="drawing || submitting || clearing"
                  @click="drawNextBatch"
                >
                  <GameIcon :name="drawing ? 'spinner' : 'plus'" :class="{ 'is-spinning': drawing }" />
                  <span>继续抽下一批</span>
                </button>
              </div>
            </template>
          </GamePanelHeader>

          <div class="arena-stage-body">
            <p v-if="error" class="error arena-message" role="alert">
              {{ error }}
              <button v-if="!options && !loadingOptions" type="button" class="town-secondary" @click="loadOptions">
                重试
              </button>
            </p>
            <p v-if="loadingOptions" class="town-empty" role="status">正在加载无限训练场选项…</p>

            <template v-else-if="arenaSession && sessionItems.length > 0">
              <div class="arena-nav-bar">
                <div class="arena-nav-summary">
                  <span class="arena-nav-step">
                    第 {{ currentIndex + 1 }} / {{ sessionItems.length }} 题
                  </span>
                  <span class="arena-nav-stats">
                    已答 {{ arenaSession.answered_count }} / {{ arenaSession.total_count }} · 答对 {{ arenaSession.correct_count }}
                  </span>
                  <div class="arena-nav-arrows" role="group" aria-label="快捷切题">
                    <button
                      type="button"
                      class="arena-nav-arrow-btn"
                      aria-label="上一题"
                      title="上一题"
                      :disabled="currentIndex <= 0 || submitting || clearing"
                      @click="currentIndex = Math.max(0, currentIndex - 1)"
                    >
                      <GameIcon name="arrowLeft" />
                    </button>
                    <button
                      type="button"
                      class="arena-nav-arrow-btn"
                      aria-label="下一题"
                      title="下一题"
                      :disabled="currentIndex >= sessionItems.length - 1 || submitting || clearing"
                      @click="currentIndex = Math.min(sessionItems.length - 1, currentIndex + 1)"
                    >
                      <GameIcon name="arrowRight" />
                    </button>
                  </div>
                </div>

                <nav ref="pillStripRef" class="arena-item-pills" aria-label="本场题目列表">
                  <button
                    v-for="(item, idx) in sessionItems"
                    :key="item.id"
                    type="button"
                    class="arena-item-pill"
                    :data-pill-index="idx"
                    :data-state="item.status"
                    :data-unavailable="!isItemQuestionAvailable(item) ? 'true' : undefined"
                    :title="!isItemQuestionAvailable(item) ? '该历史题已失效' : `第 ${idx + 1} 题`"
                    :aria-current="idx === currentIndex ? 'step' : undefined"
                    @click="selectItemIndex(idx)"
                  >
                    <GameIcon v-if="item.status === 'accepted'" name="check" />
                    <GameIcon v-else-if="item.status === 'wrong'" name="circleX" />
                    <GameIcon v-else-if="!isItemQuestionAvailable(item)" name="alertCircle" />
                    <span>{{ idx + 1 }}</span>
                  </button>
                </nav>

                <div class="arena-nav-actions">
                  <button
                    v-if="sessionItems.length > 8"
                    type="button"
                    class="town-secondary arena-all-pills-btn"
                    :aria-expanded="showAllPills"
                    @click="showAllPills = !showAllPills"
                  >
                    <GameIcon name="grid" />
                    <span>{{ showAllPills ? "收起题号" : "全部题号" }}</span>
                  </button>
                  <button
                    type="button"
                    class="town-secondary arena-clear-session-btn"
                    :disabled="clearing || drawing || submitting"
                    @click="clearSession"
                  >
                    <GameIcon :name="clearing ? 'spinner' : 'reset'" :class="{ 'is-spinning': clearing }" />
                    <span>{{ clearing ? "清空中…" : "清空题单" }}</span>
                  </button>
                </div>
              </div>

              <div
                v-if="showAllPills && sessionItems.length > 8"
                class="arena-jump-drawer"
                role="region"
                aria-label="全部题号速跳"
              >
                <div class="arena-jump-grid">
                  <button
                    v-for="(item, idx) in sessionItems"
                    :key="`jump-${item.id}`"
                    type="button"
                    class="arena-item-pill arena-jump-pill"
                    :data-state="item.status"
                    :data-unavailable="!isItemQuestionAvailable(item) ? 'true' : undefined"
                    :aria-current="idx === currentIndex ? 'step' : undefined"
                    @click="jumpFromDrawer(idx)"
                  >
                    <GameIcon v-if="item.status === 'accepted'" name="check" />
                    <GameIcon v-else-if="item.status === 'wrong'" name="circleX" />
                    <GameIcon v-else-if="!isItemQuestionAvailable(item)" name="alertCircle" />
                    <span>{{ idx + 1 }}</span>
                  </button>
                </div>
              </div>

              <p v-if="unavailableNotice" class="arena-unavailable-notice" role="status">
                <GameIcon name="alertCircle" />
                <span>{{ unavailableNotice }}</span>
              </p>

              <p v-if="exhaustedNotice" class="arena-exhausted-notice" role="status">
                <GameIcon name="alertCircle" />
                <span>{{ exhaustedNotice }}</span>
              </p>

              <div v-if="currentItem && currentQuestion" class="arena-question-wrap">
                <PracticeQuestionCard
                  :key="`${arenaSession.id}:${currentItem.id}`"
                  :question="currentQuestion"
                  :index="currentIndex"
                  :answer="draftAnswer(currentItem.id, currentQuestion)"
                  code=""
                  :read-only="currentItem.status !== 'unanswered'"
                  :busy="drawing || clearing || (submitting && submittingItemId === currentItem.id)"
                  :show-submit="currentItem.status === 'unanswered'"
                  :result="itemResult(currentItem)"
                  assistant-allowed
                  @ask-assistant="askAbout({review: $event})"
                  :source-material-id="currentItem.source_material_id"
                  :source-page-no="currentItem.source_page_no"
                  @update:answer="updateDraft(currentItem.id, $event)"
                  :pending-mode="pendingReceipts[currentItem.id] ? 'submit' : undefined"
                  @submit="(_mode, _run, runTests) => currentItem && currentQuestion && submitCurrentItem(currentItem, currentQuestion, runTests)"
                  @review-material="openMaterialPage"
                >
                  <template #footer-prev>
                    <button
                      type="button"
                      class="town-secondary question-nav-button"
                      :disabled="currentIndex <= 0 || submitting || clearing"
                      @click="currentIndex = Math.max(0, currentIndex - 1)"
                    >
                      <GameIcon name="arrowLeft" /><span>上一题</span>
                    </button>
                  </template>
                  <template #footer-next>
                    <button
                      v-if="currentIndex < sessionItems.length - 1"
                      type="button"
                      class="town-secondary question-nav-button"
                      :disabled="submitting || clearing"
                      @click="currentIndex = Math.min(sessionItems.length - 1, currentIndex + 1)"
                    >
                      <span>下一题</span><GameIcon name="arrowRight" />
                    </button>
                    <button
                      v-else
                      type="button"
                      class="primary question-nav-button"
                      :disabled="drawing || submitting || clearing"
                      @click="drawNextBatch"
                    >
                      <GameIcon :name="drawing ? 'spinner' : 'plus'" :class="{ 'is-spinning': drawing }" />
                      <span>{{ drawing ? "抽题中…" : "继续抽下一批" }}</span>
                    </button>
                  </template>
                </PracticeQuestionCard>
                <PracticeRating
                  v-if="itemResult(currentItem)"
                  :key="itemResult(currentItem)!.id"
                  :sid="itemResult(currentItem)!.id"
                  :cid="contextClassroomId"
                  :author="itemResult(currentItem)!.feedback.author_nickname"
                />
              </div>
              <div v-else class="town-empty arena-empty-state">
                <GameIcon :name="availableItemCount > 0 ? 'alertCircle' : 'infinity'" />
                <p v-if="availableItemCount > 0">
                  第 {{ currentIndex + 1 }} 题的历史题目已失效或已移出题库，可跳过本题继续作答其他题目，或继续抽下一批。
                </p>
                <p v-else>
                  已恢复上次自由训练场进度（已答 {{ arenaSession.answered_count }} / {{ arenaSession.total_count }} 题），可继续抽下一批题或按新筛选重新抽题。
                </p>
                <div class="arena-resume-actions">
                  <button
                    v-if="availableItemCount > 0"
                    type="button"
                    class="primary arena-skip-unavailable-btn"
                    @click="jumpToNextAvailableItem"
                  >
                    <GameIcon name="arrowRight" />
                    <span>跳到下一道可用题</span>
                  </button>
                  <button
                    type="button"
                    :class="availableItemCount > 0 ? 'town-secondary' : 'primary'"
                    :disabled="drawing || clearing"
                    @click="drawNextBatch"
                  >
                    <GameIcon :name="drawing ? 'spinner' : 'plus'" :class="{ 'is-spinning': drawing }" />
                    <span>继续抽下一批</span>
                  </button>
                  <button type="button" class="town-secondary" :disabled="drawing || clearing" @click="startNewSession">
                    <span>按筛选重新抽题</span>
                  </button>
                </div>
              </div>
            </template>

            <div v-else class="town-empty arena-empty-state">
              <GameIcon name="infinity" />
              <p v-if="exhaustedNotice">{{ exhaustedNotice }}</p>
              <p v-else>在左侧选择章节、知识点、难度或题型，点击「开始抽题」即可无限练习。</p>
              <button v-if="arenaSession" type="button" class="town-secondary arena-clear-session-btn" :disabled="drawing || clearing" @click="clearSession">清空题单</button>
              <button
                type="button"
                class="primary"
                :disabled="loadingOptions || !chapterOptions.length || drawing || clearing || submitting"
                @click="startNewSession"
              >
                <GameIcon name="sparkles" />
                <span>立即抽一批题</span>
              </button>
            </div>
          </div>
        </section>
      </div>
      <TutorialSpotlight
        module-id="arena_start"
        target='[data-tutorial-target="arena-start-btn"]'
        placement="top"
        action-label="知道了"
        :complete-on-target-click="true"
        :active="!mainPanelHidden && !loadingOptions && !drawing && !sessionItems.length && chapterOptions.length > 0"
      />
      <TutorialSpotlight
        module-id="arena_continue"
        target='[data-tutorial-target="arena-continue-btn"]'
        placement="bottom"
        action-label="知道了"
        :complete-on-target-click="true"
        :active="!mainPanelHidden && !loadingOptions && !drawing && Boolean(arenaSession && sessionItems.length)"
      />
    </section>
    <aside
      v-if="arenaSession"
      id="arena-assistant-region"
      v-show="assistantOpen && (!compact || showAssistant)"
      class="learning-support arena-assistant-panel"
      tabindex="-1"
      :aria-label="`${professorRoleName}助教`"
      :hidden="!assistantOpen || (compact && !showAssistant)"
      :inert="!assistantOpen || (compact && !showAssistant)"
    >
      <GamePanelHeader icon="message" :title="professorRoleName">
        <template #actions>
          <button
            type="button"
            class="sidebar-toggle"
            aria-label="收起助教侧栏"
            title="收起助教侧栏"
            @click="closeAssistant"
          >
            <GameIcon name="panelClose" />
          </button>
        </template>
      </GamePanelHeader>
      <section class="support-chat">
        <AssistantPanel
          ref="assistantPanel"
          :active="assistantOpen"
          :round-id="arenaSession.id"
          :round-item-id="currentItem?.id"
          :allowed="Boolean(currentItem && currentQuestion)"
          :role-name="professorRoleName"
          :portrait-url="professorNpc?.portrait"
          :sprite="professorNpc?.sprite"
          :state="arenaAssistantState"
          :question-number="currentIndex + 1"
          @cite="openMaterialPage"
        />
      </section>
    </aside>
  </LearningSplitLayout>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  arenaKinds,
  questionKindLabels,
  questionType,
  type AnswerValue,
  type QuestionKind,
} from "../../../../shared/questions";
import { practiceResponse } from "../../../../shared/questionDefinition";
import { api, ApiError, isAbortError, withGetSignal } from "../../shared/api";
import type { DraftRequest } from "../assistant/conversation";
import SelectionAction from "../learning/SelectionAction.vue";
import type { AssistantState } from "../../shared/assistantState";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import { useSession } from "../../shared/session";
import { clearStarCelebration } from "../../shared/starCelebration";
import { useTutorialGuide } from "../../shared/tutorialGuide";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import { randomUUID } from "../../shared/uuid";
import type {
  ArenaBatchResponse,
  ArenaDifficulty,
  ArenaOptionsResponse,
  ArenaSessionPayload,
  ArenaSubmitResponse,
  PracticeRoundItemPayload,
  Question,
  Submission,
} from "../../shared/types";
import AssistantPanel from "../assistant/AssistantPanel.vue";
import LearningSplitLayout from "../support/LearningSplitLayout.vue";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import "../support/learningUi.css";
import "../support/supportUi.css";
import type { RunStructured } from "./useStructuredRun";
import { needsStructuredRun, isStructuredV2, isStructuredReceipt } from "../../../../shared/structuredQuestions";
import PracticeRating from "./PracticeRating.vue";
import PracticeQuestionCard from "./PracticeQuestionCard.vue";
import "./practiceUi.css";

function sanitizeArenaKinds(kinds: readonly QuestionKind[] | undefined): QuestionKind[] {
  return (kinds ?? []).filter((kind) => arenaKinds.some(value => kind === value));
}

const props = defineProps<{
  defaultChapterId?: number;
  initialChapterId?: number;
  initialKnowledgePointIds?: number[];
  initialDifficulty?: ArenaDifficulty | null;
}>();

const session = useSession();
const tutorialGuide = useTutorialGuide();
const contextUserId = session.user?.id;
const contextClassroomId = session.classroomId;
const sidebar = useWorkspaceSidebar();
const assistantOpen = ref(false);
const showAssistant = ref(false);
const compact = ref(false);
const mainPanelHidden = computed(() => compact.value && assistantOpen.value && showAssistant.value);
const narrowLayout = ref(false);
const filtersOpen = ref(true);
const showAllPills = ref(false);
const kpSearch = ref("");
const expandedChapterIds = ref<Set<number>>(new Set());
const workspaceRef = ref<HTMLElement>();
const pillStripRef = ref<HTMLElement>();
let compactMedia: MediaQueryList | undefined;
let layoutObserver: ResizeObserver | undefined;

const professorNpc = computed(
  () => session.world?.npcs.find((npc) => npc.key === "professor") ?? null,
);
const professorRoleName = computed(() => professorNpc.value?.name || "教授");

watch(sidebar.collapsed, (collapsed) => {
  if (collapsed) {
    assistantOpen.value = false;
    showAssistant.value = false;
    sidebar.collapsed.value = false;
  }
});

function updateCompact() {
  if (!compactMedia) return;
  if (compactMedia.matches && !compact.value) {
    showAssistant.value =
      assistantOpen.value &&
      Boolean(
        document
          .getElementById("arena-assistant-region")
          ?.contains(document.activeElement),
      );
  }
  compact.value = compactMedia.matches;
}

async function switchView(assistant: boolean) {
  showAssistant.value = assistant;
  if (assistant) assistantOpen.value = true;
  await nextTick();
  document
    .getElementById(assistant ? "arena-assistant-region" : "arena-main-region")
    ?.focus({ preventScroll: true });
}

const assistantPanel = ref<InstanceType<typeof AssistantPanel>>();
async function askAbout(request: DraftRequest) {
  if (!arenaSession.value || !currentItem.value) return;
  sidebar.collapsed.value = false;
  await switchView(true);
  await assistantPanel.value?.setComposerDraft(request);
}

async function toggleAssistant() {
  if (!arenaSession.value) return;
  assistantOpen.value = !assistantOpen.value;
  if (assistantOpen.value) {
    sidebar.collapsed.value = false;
    showAssistant.value = true;
    await nextTick();
    if (compact.value) {
      document
        .getElementById("arena-assistant-region")
        ?.focus({ preventScroll: true });
    }
  } else {
    showAssistant.value = false;
  }
}

function closeAssistant() {
  assistantOpen.value = false;
  showAssistant.value = false;
}

const options = ref<ArenaOptionsResponse | null>(null);
const loadingOptions = ref(true);
const drawing = ref(false);
const clearing = ref(false);
const submitting = ref(false);
const submittingItemId = ref<number | null>(null);
const error = ref("");
const exhaustedNotice = ref("");

const selectedChapterIds = ref<number[]>(
  props.defaultChapterId != null
    ? [props.defaultChapterId]
    : props.initialChapterId != null
      ? [props.initialChapterId]
      : [],
);
const selectedKpIds = ref<number[]>(
  props.initialKnowledgePointIds ? [...props.initialKnowledgePointIds] : [],
);
const selectedDifficulty = ref<ArenaDifficulty | null>(
  props.initialDifficulty ?? null,
);
const selectedKinds = ref<QuestionKind[]>([]);

const arenaSession = ref<ArenaSessionPayload | null>(null);
const questionMap = ref<Record<string, Question>>({});
const submissionMap = ref<Record<number, Submission>>({});
const itemDrafts = ref<Record<number, AnswerValue>>({});
const pendingReceipts = ref<Record<number, AnswerValue>>({});
const itemKeys = ref<Record<number, string>>({});
const currentIndex = ref(0);

let controller: AbortController | undefined;
let disposed = false;

const currentOwner = () =>
  !disposed &&
  session.user?.id === contextUserId &&
  session.classroomId === contextClassroomId;

// The options endpoint includes the learner's single-chapter development override.
const chapterOptions = computed(() => options.value?.chapters ?? []);

const accessibleChapterIds = computed(
  () => new Set(chapterOptions.value.map((c) => c.id)),
);

const accessibleKnowledgePoints = computed(() =>
  (options.value?.knowledge_points ?? []).filter((kp) =>
    accessibleChapterIds.value.has(kp.chapter_id),
  ),
);

function chapterDisplayTitle(ch: { id: number; title: string; order_index?: number }): string {
  return ch.order_index != null ? `第 ${ch.order_index} 章 ${ch.title}` : ch.title;
}

function resolveDefaultChapterId(
  chapters: readonly { id: number }[] = chapterOptions.value,
): number | null {
  const candidates = [
    props.defaultChapterId,
    props.initialChapterId,
    session.currentChapterId,
  ];
  for (const candidate of candidates) {
    if (candidate != null && chapters.some((c) => c.id === candidate)) {
      return candidate;
    }
  }
  return chapters[0]?.id ?? null;
}

function defaultChapterSelection(
  chapters: readonly { id: number }[] = chapterOptions.value,
): number[] {
  const id = resolveDefaultChapterId(chapters);
  return id != null ? [id] : [];
}

const defaultChapterOption = computed(() => {
  const id = resolveDefaultChapterId();
  return id != null ? chapterOptions.value.find((c) => c.id === id) ?? null : null;
});

const isOnlyDefaultChapter = computed(() => {
  const target = defaultChapterOption.value;
  return Boolean(
    target &&
      selectedChapterIds.value.length === 1 &&
      selectedChapterIds.value[0] === target.id,
  );
});

const isAllChaptersSelected = computed(
  () =>
    chapterOptions.value.length > 0 &&
    chapterOptions.value.every((c) => selectedChapterIds.value.includes(c.id)),
);

const selectedVisibleChapterCount = computed(
  () =>
    chapterOptions.value.filter((c) => selectedChapterIds.value.includes(c.id))
      .length,
);

const selectedVisibleKpCount = computed(() => {
  const valid = new Set(accessibleKnowledgePoints.value.map((kp) => kp.id));
  return selectedKpIds.value.filter((id) => valid.has(id)).length;
});

const scopeCountLabel = computed(() => {
  const total = chapterOptions.value.length;
  if (total === 0) return loadingOptions.value ? "" : "暂无";
  const chapterPart =
    selectedVisibleChapterCount.value === 0
      ? `全部 ${total} 章`
      : `已选 ${selectedVisibleChapterCount.value}/${total} 章`;
  return selectedVisibleKpCount.value > 0
    ? `${chapterPart} · ${selectedVisibleKpCount.value} 点`
    : chapterPart;
});

const difficultyOptions = computed<ArenaDifficulty[]>(
  () => options.value?.difficulties ?? ["易", "中", "难"],
);
const kindOptions = computed<QuestionKind[]>(() =>
  sanitizeArenaKinds(options.value?.kinds ?? arenaKinds),
);

const visibleKnowledgePoints = computed(() => {
  if (selectedChapterIds.value.length === 0) return [];
  const set = new Set(selectedChapterIds.value);
  return accessibleKnowledgePoints.value.filter((kp) => set.has(kp.chapter_id));
});

const kpsByChapter = computed(() => {
  const map = new Map<number, typeof accessibleKnowledgePoints.value>();
  for (const kp of accessibleKnowledgePoints.value) {
    const list = map.get(kp.chapter_id);
    if (list) list.push(kp);
    else map.set(kp.chapter_id, [kp]);
  }
  return map;
});

const showKpSearch = computed(() => accessibleKnowledgePoints.value.length > 12);

watch(showKpSearch, (visible) => {
  if (!visible && kpSearch.value) kpSearch.value = "";
});

function kpsOfChapter(chapterId: number) {
  return kpsByChapter.value.get(chapterId) ?? [];
}

function filteredKpsOfChapter(chapterId: number) {
  const list = kpsOfChapter(chapterId);
  const q = kpSearch.value.trim().toLocaleLowerCase();
  if (!q) return list;
  return list.filter((kp) => kp.title.toLocaleLowerCase().includes(q));
}

const treeChapters = computed(() => {
  const q = kpSearch.value.trim().toLocaleLowerCase();
  if (!q) return chapterOptions.value;
  return chapterOptions.value.filter((ch) => filteredKpsOfChapter(ch.id).length > 0);
});

function isExpanded(chapterId: number): boolean {
  if (kpSearch.value.trim()) {
    return filteredKpsOfChapter(chapterId).length > 0;
  }
  return expandedChapterIds.value.has(chapterId);
}

function toggleExpanded(chapterId: number) {
  if (kpSearch.value.trim()) return;
  const next = new Set(expandedChapterIds.value);
  if (next.has(chapterId)) next.delete(chapterId);
  else next.add(chapterId);
  expandedChapterIds.value = next;
}

function chapterKpCountSelected(chapterId: number): number {
  const selectedSet = new Set(selectedKpIds.value);
  return kpsOfChapter(chapterId).filter((kp) => selectedSet.has(kp.id)).length;
}

function chapterKpBadge(chapterId: number): string {
  const total = kpsOfChapter(chapterId).length;
  if (total === 0 || !selectedChapterIds.value.includes(chapterId)) return "";
  if (selectedVisibleKpCount.value === 0) return "全部";
  return `${chapterKpCountSelected(chapterId)}/${total}`;
}

function isChapterKpDimmed(chapterId: number): boolean {
  return (
    selectedChapterIds.value.includes(chapterId) &&
    selectedVisibleKpCount.value > 0 &&
    chapterKpCountSelected(chapterId) === 0
  );
}

function chapterKpBadgeTitle(chapterId: number): string | undefined {
  return isChapterKpDimmed(chapterId)
    ? "已在其他章节限定知识点，本章仅抽与所选知识点关联的题"
    : undefined;
}

function allFilteredKpsInChapterSelected(chapterId: number): boolean {
  const kps = filteredKpsOfChapter(chapterId);
  if (!kps.length) return false;
  const selected = new Set(selectedKpIds.value);
  return kps.every((kp) => selected.has(kp.id));
}

const isCompactFilters = computed(() => compact.value || narrowLayout.value);
const canToggleFilters = computed(() => Boolean(arenaSession.value));

const isDefaultFilters = computed(() => {
  const defaultChapters = defaultChapterSelection();
  const sameChapters =
    selectedChapterIds.value.length === defaultChapters.length &&
    defaultChapters.every((id) => selectedChapterIds.value.includes(id));
  return (
    sameChapters &&
    selectedKpIds.value.length === 0 &&
    selectedDifficulty.value === null &&
    selectedKinds.value.length === 0 &&
    kpSearch.value.trim() === ""
  );
});

const filterSummary = computed(() => {
  if (loadingOptions.value) return "正在加载抽题选项…";
  const totalChapters = chapterOptions.value.length;
  if (totalChapters === 0) return "暂无已解锁章节";
  const selectedChapters = chapterOptions.value.filter((ch) =>
    selectedChapterIds.value.includes(ch.id),
  );
  let scopePart: string;
  if (
    selectedChapters.length === 0 ||
    (selectedChapters.length === totalChapters && totalChapters > 1)
  ) {
    scopePart = `全部已解锁 ${totalChapters} 章`;
  } else if (selectedChapters.length === 1) {
    const ch = selectedChapters[0]!;
    scopePart = ch.order_index != null ? `第${ch.order_index}章` : ch.title;
  } else {
    scopePart = `${selectedChapters.length} 章`;
  }
  const kpPart =
    selectedVisibleKpCount.value > 0
      ? `${selectedVisibleKpCount.value} 个知识点`
      : "全部知识点";
  const diffPart = selectedDifficulty.value
    ? `难度${selectedDifficulty.value}`
    : "难度不限";
  const chosenKinds = kindOptions.value.filter((k) =>
    selectedKinds.value.includes(k),
  );
  const kindPart =
    chosenKinds.length > 0
      ? chosenKinds.map((k) => questionKindLabels[k]).join("/")
      : "全部题型";
  return `${scopePart} · ${kpPart} · ${diffPart} · ${kindPart}`;
});

const sessionItems = computed<PracticeRoundItemPayload[]>(() =>
  [...(arenaSession.value?.items ?? [])].sort((a, b) => a.position - b.position),
);
const currentItem = computed<PracticeRoundItemPayload | null>(
  () => sessionItems.value[currentIndex.value] ?? null,
);
const currentQuestion = computed<Question | null>(() =>
  currentItem.value ? (questionMap.value[currentItem.value.question_id] ?? null) : null,
);

function isItemQuestionAvailable(item: PracticeRoundItemPayload): boolean {
  return Boolean(questionMap.value[item.question_id]);
}

const availableItemCount = computed(() =>
  sessionItems.value.filter(isItemQuestionAvailable).length,
);

const missingItemCount = computed(
  () => sessionItems.value.length - availableItemCount.value,
);

const unavailableNotice = computed(() => {
  if (!arenaSession.value || missingItemCount.value <= 0 || availableItemCount.value <= 0) {
    return "";
  }
  return `本场有 ${missingItemCount.value} 道历史题目已调整或失效，已自动跳过，可继续作答其余题目或抽下一批。`;
});

function pickInitialItemIndex(items: PracticeRoundItemPayload[]): number {
  const firstUnansweredAvailable = items.findIndex(
    (item) => item.status === "unanswered" && isItemQuestionAvailable(item),
  );
  if (firstUnansweredAvailable >= 0) return firstUnansweredAvailable;
  const firstAvailable = items.findIndex(isItemQuestionAvailable);
  if (firstAvailable >= 0) return firstAvailable;
  const firstUnanswered = items.findIndex((item) => item.status === "unanswered");
  return firstUnanswered >= 0 ? firstUnanswered : 0;
}

function selectItemIndex(idx: number) {
  currentIndex.value = Math.max(0, Math.min(sessionItems.value.length - 1, idx));
}

async function jumpFromDrawer(idx: number) {
  selectItemIndex(idx);
  showAllPills.value = false;
  await nextTick();
  pillStripRef.value?.querySelector<HTMLButtonElement>('[aria-current="step"]')?.focus({ preventScroll: true });
}

function jumpToNextAvailableItem() {
  const items = sessionItems.value;
  if (!items.length) return;
  for (let offset = 1; offset <= items.length; offset++) {
    const idx = (currentIndex.value + offset) % items.length;
    if (items[idx]!.status === "unanswered" && isItemQuestionAvailable(items[idx]!)) {
      currentIndex.value = idx;
      return;
    }
  }
  for (let offset = 1; offset <= items.length; offset++) {
    const idx = (currentIndex.value + offset) % items.length;
    if (isItemQuestionAvailable(items[idx]!)) {
      currentIndex.value = idx;
      return;
    }
  }
}

function syncDefaultExpandedChapters(validChapters = accessibleChapterIds.value) {
  const next = new Set<number>();
  for (const kpId of selectedKpIds.value) {
    const kp = accessibleKnowledgePoints.value.find((item) => item.id === kpId);
    if (kp && validChapters.has(kp.chapter_id)) next.add(kp.chapter_id);
  }
  if (next.size === 0) {
    const firstSelected = selectedChapterIds.value.find((id) => validChapters.has(id));
    const fallback = firstSelected ?? chapterOptions.value[0]?.id;
    if (fallback != null) next.add(fallback);
  }
  expandedChapterIds.value = next;
}

function pruneSelectedKps() {
  const allowedKps = new Set(visibleKnowledgePoints.value.map((kp) => kp.id));
  selectedKpIds.value = selectedKpIds.value.filter((kpId) => allowedKps.has(kpId));
}

function toggleChapter(id: number) {
  if (selectedChapterIds.value.includes(id)) {
    selectedChapterIds.value = selectedChapterIds.value.filter((v) => v !== id);
  } else {
    selectedChapterIds.value = [...selectedChapterIds.value, id];
  }
  pruneSelectedKps();
}

function selectOnlyDefaultChapter() {
  selectedChapterIds.value = defaultChapterSelection();
  pruneSelectedKps();
  expandedChapterIds.value = new Set(selectedChapterIds.value.slice(0, 1));
}

function selectAllChapters() {
  selectedChapterIds.value = chapterOptions.value.map((c) => c.id);
  pruneSelectedKps();
}

function toggleKpWithChapter(kp: { id: number; chapter_id: number }) {
  if (selectedKpIds.value.includes(kp.id)) {
    selectedKpIds.value = selectedKpIds.value.filter((v) => v !== kp.id);
    return;
  }
  if (!selectedChapterIds.value.includes(kp.chapter_id)) {
    selectedChapterIds.value = [...selectedChapterIds.value, kp.chapter_id];
  }
  selectedKpIds.value = [...selectedKpIds.value, kp.id];
}

function toggleAllKpsInChapter(chapterId: number) {
  const kps = filteredKpsOfChapter(chapterId);
  if (!kps.length) return;
  if (allFilteredKpsInChapterSelected(chapterId)) {
    const drop = new Set(kps.map((kp) => kp.id));
    selectedKpIds.value = selectedKpIds.value.filter((id) => !drop.has(id));
    return;
  }
  if (!selectedChapterIds.value.includes(chapterId)) {
    selectedChapterIds.value = [...selectedChapterIds.value, chapterId];
  }
  const next = new Set(selectedKpIds.value);
  for (const kp of kps) {
    next.add(kp.id);
  }
  selectedKpIds.value = [...next];
}

function toggleKind(kind: QuestionKind) {
  if (kind === "python") return;
  if (selectedKinds.value.includes(kind)) {
    selectedKinds.value = selectedKinds.value.filter((v) => v !== kind);
  } else {
    selectedKinds.value = [...selectedKinds.value, kind];
  }
}

function resetFiltersToDefault(chapters = chapterOptions.value) {
  selectedChapterIds.value = defaultChapterSelection(chapters);
  selectedKpIds.value = [];
  selectedDifficulty.value = null;
  selectedKinds.value = [];
  kpSearch.value = "";
  expandedChapterIds.value = new Set(selectedChapterIds.value.slice(0, 1));
}

function draftAnswer(itemId: number, question: Question): AnswerValue {
  if (itemDrafts.value[itemId] !== undefined) return itemDrafts.value[itemId]!;
  return questionType(question.kind).restore(null);
}

// Only keep the active round's unsent answers in this tab. Repeated questions have distinct slots.
const draftKey = `draft:${contextUserId}:${contextClassroomId}:arena`;
function persistDrafts() {
  if (!currentOwner()) return;
  try {
    const round = arenaSession.value;
    const pending = round?.items.flatMap(item =>
      item.status === "unanswered" && (itemDrafts.value[item.id] !== undefined || pendingReceipts.value[item.id])
        ? [{ id: item.id, question: item.question_id, answer: itemDrafts.value[item.id],
            revision: questionMap.value[item.question_id]?.content_revision, pending: pendingReceipts.value[item.id], key: itemKeys.value[item.id] }]
        : [],
    );
    if (round && pending?.length) {
      sessionStorage.setItem(draftKey, JSON.stringify({ round: round.id, pending }));
    } else {
      sessionStorage.removeItem(draftKey);
    }
  } catch { /* Storage is optional. Keep the in-memory answers. */ }
}

function restoreDrafts(round: ArenaSessionPayload) {
  try {
    const stored = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
    if (stored?.round !== round.id || !Array.isArray(stored.pending)) return;
    const slots = new Map(round.items.map(item => [item.id, item]));
    for (const draft of stored.pending) {
      const item = slots.get(draft?.id);
      if (!item || item.status !== "unanswered" || item.question_id !== draft.question) continue;
      const question = questionMap.value[item.question_id];
      if (!question) continue;
      const multi = isStructuredV2(question.structure);
      if (multi && draft.revision !== question.content_revision) continue;
      itemDrafts.value[item.id] = questionType(question.kind).restore(draft.answer);
      if (needsStructuredRun(question) && draft.pending && typeof draft.key === "string") {
        if (multi && (!isStructuredReceipt(draft.pending) || draft.pending.revision !== question.content_revision)) continue;
        pendingReceipts.value[item.id] = questionType(question.kind).restore(draft.pending);
        itemKeys.value[item.id] = draft.key;
      }
    }
  } catch { /* Ignore malformed or inaccessible session storage. */ }
}

function updateDraft(itemId: number, value: AnswerValue) {
  itemDrafts.value[itemId] = value;
  itemKeys.value[itemId] = randomUUID();
  persistDrafts();
}

function itemResult(item: PracticeRoundItemPayload): Submission | undefined {
  if (submissionMap.value[item.id]) return submissionMap.value[item.id];
  if (item.status === "unanswered") return undefined;
  return {
    id: item.submission_id ?? `arena-item-${item.id}`,
    activity_id: "",
    question_id: item.question_id,
    mode: "submit",
    status: item.status === "accepted" ? "accepted" : (item.feedback?.status ?? "wrong_answer"),
    feedback: {
      ...item.feedback,
      source_material_id: item.feedback?.source_material_id ?? item.source_material_id,
      source_page_no: item.feedback?.source_page_no ?? item.source_page_no,
    },
    created_at: "",
  };
}

function registerQuestions(questions: Question[]) {
  const next = { ...questionMap.value };
  for (const q of questions) next[q.id] = q;
  questionMap.value = next;
  for (const item of arenaSession.value?.items ?? []) {
    const question = next[item.question_id];
    if (question && item.status !== "unanswered" && item.submitted_answer != null) {
      itemDrafts.value[item.id] = questionType(question.kind).restore(item.submitted_answer);
      delete itemKeys.value[item.id];
      delete pendingReceipts.value[item.id];
    }
  }
}

function openMaterialPage(materialId: number, pageNo: number) {
  const chapterId = session.taskChapters.find((c) =>
    c.tasks.some((t) => t.material_id === materialId),
  )?.id;
  session.navigate({
    kind: "material",
    material_id: materialId,
    chapter_id: chapterId,
    page_no: pageNo,
  });
}

function scrollActivePillIntoView() {
  const strip = pillStripRef.value;
  if (!strip) return;
  const active = strip.querySelector<HTMLElement>('[aria-current="step"]');
  if (!active || typeof active.scrollIntoView !== "function") return;
  const reducedMotion =
    document.documentElement.dataset.reducedMotion === "true" ||
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  active.scrollIntoView({
    block: "nearest",
    inline: "center",
    behavior: reducedMotion ? "auto" : "smooth",
  });
}

watch([currentIndex, pillStripRef], scrollActivePillIntoView, { flush: "post" });

watch(
  [() => Boolean(arenaSession.value), isCompactFilters],
  ([hasSession, isNarrow], [prevHasSession, prevIsNarrow]) => {
    if (!hasSession) {
      filtersOpen.value = true;
      return;
    }
    if (isNarrow && (!prevHasSession || !prevIsNarrow)) {
      filtersOpen.value = false;
    } else if (!isNarrow && prevIsNarrow) {
      filtersOpen.value = true;
    }
  },
);

watch(
  [() => props.defaultChapterId, () => props.initialChapterId, () => session.currentChapterId],
  () => {
    if (!arenaSession.value && !loadingOptions.value && options.value) {
      selectedChapterIds.value = defaultChapterSelection(chapterOptions.value);
      pruneSelectedKps();
      syncDefaultExpandedChapters();
    }
  },
);

watch(
  [() => session.demoPass, () => session.unlockedChapterIds.join(","), () => session.currentChapterId],
  () => { if (currentOwner()) void loadOptions(); },
);

async function loadOptions() {
  if (contextClassroomId == null) {
    loadingOptions.value = false;
    return;
  }
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loadingOptions.value = true;
  error.value = "";
  try {
    const res = await withGetSignal(request.signal, () =>
      api.get<ArenaOptionsResponse>(
        `/training-arena/options?classroom_id=${contextClassroomId}`,
      ),
    );
    if (!currentOwner() || request.signal.aborted) return;
    const firstLoad = !options.value;
    options.value = res;
    const visibleChapters = res.chapters;
    const validChapters = new Set(visibleChapters.map((c) => c.id));
    const visibleKps = res.knowledge_points.filter((k) =>
      validChapters.has(k.chapter_id),
    );
    const validKps = new Set(visibleKps.map((k) => k.id));
    const validKinds = new Set(sanitizeArenaKinds(res.kinds));

    const hasExplicitReviewFilters = Boolean(
      (props.initialKnowledgePointIds && props.initialKnowledgePointIds.length > 0) ||
        props.initialDifficulty,
    );

    if (firstLoad && hasExplicitReviewFilters) {
      const validSelectedChapters = selectedChapterIds.value.filter((id) =>
        validChapters.has(id),
      );
      selectedChapterIds.value =
        validSelectedChapters.length > 0
          ? validSelectedChapters
          : defaultChapterSelection(visibleChapters);
      const selectedChapterSet = new Set(selectedChapterIds.value);
      selectedKpIds.value = selectedKpIds.value.filter(
        (id) =>
          validKps.has(id) &&
          visibleKps.some(
            (kp) => kp.id === id && selectedChapterSet.has(kp.chapter_id),
          ),
      );
      selectedKinds.value = sanitizeArenaKinds(selectedKinds.value).filter((k) =>
        validKinds.has(k),
      );
      syncDefaultExpandedChapters(validChapters);
      loadingOptions.value = false;
      await startNewSession();
    } else if (res.active_session) {
      const sameRound = arenaSession.value?.id === res.active_session.id;
      const previousItemId = sameRound ? currentItem.value?.id : undefined;
      if (!sameRound) resetRound();
      arenaSession.value = res.active_session;
      questionMap.value = {};
      submissionMap.value = {};
      const savedFilters = res.active_session.filters;
      if (savedFilters) {
        const rawChapterIds = savedFilters.chapter_ids ?? [];
        const restoredChapters = [...new Set(rawChapterIds)].filter((id) =>
          validChapters.has(id),
        );
        selectedChapterIds.value =
          rawChapterIds.length === 0
            ? visibleChapters.map((c) => c.id)
            : restoredChapters.length > 0
              ? restoredChapters
              : defaultChapterSelection(visibleChapters);
        const chapterSet = new Set(selectedChapterIds.value);
        selectedKpIds.value = (savedFilters.knowledge_point_ids ?? []).filter(
          (id) =>
            validKps.has(id) &&
            visibleKps.some(
              (kp) => kp.id === id && chapterSet.has(kp.chapter_id),
            ),
        );
        selectedDifficulty.value = savedFilters.difficulty ?? null;
        selectedKinds.value = sanitizeArenaKinds(savedFilters.kinds).filter((k) =>
          validKinds.has(k),
        );
        syncDefaultExpandedChapters(validChapters);
      } else {
        resetFiltersToDefault(visibleChapters);
      }
      if (Array.isArray(res.active_questions)) {
        registerQuestions(res.active_questions);
        if (!sameRound) restoreDrafts(res.active_session);
      }
      const previousIndex = sessionItems.value.findIndex(item => item.id === previousItemId);
      currentIndex.value = previousIndex >= 0 ? previousIndex : pickInitialItemIndex(sessionItems.value);
    } else {
      resetRound();
      resetFiltersToDefault(visibleChapters);
    }
  } catch (cause) {
    if (!request.signal.aborted && !isAbortError(cause) && currentOwner()) {
      options.value = null;
      resetRound();
      error.value = cause instanceof Error ? cause.message : "无法加载无限训练场选项";
    }
  } finally {
    if (currentOwner() && !request.signal.aborted) loadingOptions.value = false;
  }
}

async function startNewSession() {
  if (contextClassroomId == null || loadingOptions.value || drawing.value || clearing.value || submitting.value) return;
  if (tutorialGuide.activeModuleId === "arena_start") {
    tutorialGuide.completeModule("arena_start");
  }
  const request = controller;
  drawing.value = true;
  error.value = "";
  exhaustedNotice.value = "";
  showAllPills.value = false;
  try {
    const safeKinds = sanitizeArenaKinds(selectedKinds.value);
    const effectiveChapterIds =
      selectedChapterIds.value.length > 0
        ? selectedChapterIds.value.filter((id) =>
            accessibleChapterIds.value.has(id),
          )
        : chapterOptions.value.map((c) => c.id);
    if (!effectiveChapterIds.length) return;
    const effectiveChapterSet = new Set(effectiveChapterIds);
    const effectiveKpIds = selectedKpIds.value.filter((id) =>
      accessibleKnowledgePoints.value.some(
        (kp) => kp.id === id && effectiveChapterSet.has(kp.chapter_id),
      ),
    );
    const res = await api.post<ArenaBatchResponse>("/training-arena/sessions", {
      classroom_id: contextClassroomId,
      chapter_ids: effectiveChapterIds,
      ...(effectiveKpIds.length ? { knowledge_point_ids: effectiveKpIds } : {}),
      difficulty: selectedDifficulty.value,
      ...(safeKinds.length ? { kinds: safeKinds } : {}),
      batch_size: 5,
    });
    if (!currentOwner() || request !== controller) return;
    if (selectedChapterIds.value.length === 0 && effectiveChapterIds.length > 0) {
      selectedChapterIds.value = effectiveChapterIds;
    }
    arenaSession.value = res.session;
    questionMap.value = {};
    submissionMap.value = {};
    itemDrafts.value = {};
    pendingReceipts.value = {};
    itemKeys.value = {};
    persistDrafts();
    registerQuestions(res.questions);
    currentIndex.value = 0;
    if (res.session.items.length === 0) {
      exhaustedNotice.value = "当前筛选条件下暂无可用题目，请尝试放宽筛选条件。";
    } else {
      if (isCompactFilters.value) {
        filtersOpen.value = false;
      }
      if (res.exhausted) {
        exhaustedNotice.value = "当前筛选范围内的未见题已全部抽出，继续抽下一批将进入循环复习。";
      }
    }
  } catch (cause) {
    if (currentOwner()) {
      error.value = cause instanceof Error ? cause.message : "抽题失败，请重试";
    }
  } finally {
    if (currentOwner()) drawing.value = false;
  }
}

function resetRound() {
  arenaSession.value = null;
  questionMap.value = {};
  submissionMap.value = {};
  itemDrafts.value = {};
  pendingReceipts.value = {};
  itemKeys.value = {};
  currentIndex.value = 0;
  exhaustedNotice.value = "";
  showAllPills.value = false;
  assistantOpen.value = false;
  showAssistant.value = false;
}

async function clearSession() {
  if (
    !arenaSession.value ||
    contextClassroomId == null ||
    clearing.value ||
    drawing.value ||
    submitting.value
  ) {
    return;
  }
  clearing.value = true;
  error.value = "";
  try {
    const request = controller;
    const roundId = arenaSession.value.id;
    await api.post<{ cleared: boolean; round_id: string }>(
      `/training-arena/sessions/${roundId}/clear`,
      { classroom_id: contextClassroomId },
    );
    if (!currentOwner() || request !== controller) return;
    try {
      const key = `assistant:${contextUserId}:${contextClassroomId}:round:${roundId}`;
      sessionStorage.removeItem(key);
      for (const item of arenaSession.value.items) sessionStorage.removeItem(`${key}:${item.id}`);
    } catch { /* Optional local storage may be unavailable. */ }
    resetRound();
    persistDrafts();
    resetFiltersToDefault();
  } catch (cause) {
    if (currentOwner()) {
      error.value = cause instanceof Error ? cause.message : "清空题单失败，请重试";
    }
  } finally {
    if (currentOwner()) clearing.value = false;
  }
}

async function drawNextBatch() {
  if (!arenaSession.value || contextClassroomId == null || drawing.value || clearing.value || submitting.value) return;
  if (tutorialGuide.activeModuleId === "arena_continue") {
    tutorialGuide.completeModule("arena_continue");
  }
  const request = controller;
  const prevLen = sessionItems.value.length;
  drawing.value = true;
  error.value = "";
  try {
    const res = await api.post<ArenaBatchResponse>(
      `/training-arena/sessions/${arenaSession.value.id}/next`,
      {
        classroom_id: contextClassroomId,
        batch_size: 5,
      },
    );
    if (!currentOwner() || request !== controller) return;
    arenaSession.value = res.session;
    registerQuestions(res.questions);
    if (res.session.items.length > prevLen) {
      currentIndex.value = prevLen;
    }
    exhaustedNotice.value = res.exhausted
      ? "当前筛选范围内的未见题已全部抽出，后续将按薄弱与历史题目循环复习。"
      : "";
  } catch (cause) {
    if (!currentOwner() || request !== controller) return;
    if (cause instanceof ApiError && [403, 404, 409, 422].includes(cause.status)) {
      await loadOptions();
    }
    if (currentOwner()) error.value = cause instanceof Error ? cause.message : "抽取下一批题目失败，请重试";
  } finally {
    if (currentOwner()) drawing.value = false;
  }
}

async function submitCurrentItem(
  item: PracticeRoundItemPayload,
  question: Question,
  runTests?: RunStructured,
) {
  if (
    !arenaSession.value ||
    contextClassroomId == null ||
    submitting.value ||
    drawing.value ||
    clearing.value ||
    item.status !== "unanswered"
  ) {
    return;
  }
  const request = controller;
  submitting.value = true;
  submittingItemId.value = item.id;
  error.value = "";
  try {
    let serializedAnswer = questionType(question.kind).serialize(draftAnswer(item.id, question));
    if (needsStructuredRun(question)) {
      if (!runTests) throw new Error("请重新打开题目后运行程序");
      serializedAnswer = pendingReceipts.value[item.id] ?? await runTests(request?.signal);
    }
    if (!currentOwner() || request !== controller || request?.signal.aborted) return;
    const idempotencyKey = itemKeys.value[item.id] ?? randomUUID();
    itemKeys.value[item.id] = idempotencyKey;
    if (needsStructuredRun(question)) {
      pendingReceipts.value[item.id] = serializedAnswer;
      persistDrafts();
    }
    const res = await api.post<ArenaSubmitResponse>(
      `/training-arena/sessions/${arenaSession.value.id}/submit`,
      {
        classroom_id: contextClassroomId,
        round_item_id: item.id,
        answer: practiceResponse(question, serializedAnswer),
        idempotency_key: idempotencyKey,
      },
    );
    if (!currentOwner() || request !== controller) return;
    if (needsStructuredRun(question)) {
      itemDrafts.value[item.id] = serializedAnswer;
      delete pendingReceipts.value[item.id];
    }
    const submission: Submission = res.submission ?? res;
    submissionMap.value = {
      ...submissionMap.value,
      [item.id]: submission,
    };
    if (res.session) {
      arenaSession.value = res.session;
    } else if (arenaSession.value) {
      const nextStatus: PracticeRoundItemPayload["status"] =
        res.item?.status ?? (submission.status === "accepted" ? "accepted" : "wrong");
      const updatedItems = arenaSession.value.items.map((it) =>
        it.id === item.id
          ? res.item ?? {
              ...it,
              status: nextStatus,
              submission_id: submission.id,
              feedback: {
                status: submission.status,
                ...submission.feedback,
                source_material_id:
                  submission.feedback?.source_material_id ?? it.source_material_id,
                source_page_no:
                  submission.feedback?.source_page_no ?? it.source_page_no,
              },
            }
          : it,
      );
      arenaSession.value = {
        ...arenaSession.value,
        items: updatedItems,
        answered_count: updatedItems.filter((it) => it.status !== "unanswered").length,
        correct_count: updatedItems.filter((it) => it.status === "accepted").length,
      };
    }
    persistDrafts();
  } catch (cause) {
    // A lost response or another tab may have already settled this exact slot.
    if (currentOwner() && request === controller && cause instanceof ApiError && [403, 404, 409, 422].includes(cause.status)) {
      delete pendingReceipts.value[item.id];
      persistDrafts();
      try {
        const saved = await api.get<ArenaOptionsResponse>(`/training-arena/options?classroom_id=${contextClassroomId}`);
        if (!currentOwner() || request !== controller) return;
        const restored = saved.active_session;
        if (currentOwner() && !restored) {
          options.value = saved;
          resetRound();
          resetFiltersToDefault();
        }
        if (currentOwner() && restored && restored.id === arenaSession.value?.id &&
          restored.items.some((slot) => slot.id === item.id && slot.status !== "unanswered")) {
          arenaSession.value = restored;
          delete itemDrafts.value[item.id];
          delete itemKeys.value[item.id];
          registerQuestions(saved.active_questions ?? []);
          persistDrafts();
          return;
        }
      } catch { /* Keep the original submission error when reconciliation fails. */ }
    }
    if (currentOwner()) {
      error.value = cause instanceof Error ? cause.message : "提交失败，请重试";
    }
  } finally {
    if (currentOwner()) {
      submitting.value = false;
      submittingItemId.value = null;
    }
  }
}

const arenaAssistantState = computed<AssistantState>(() => {
  const sessionPayload = arenaSession.value;
  const item = currentItem.value;
  const question = currentQuestion.value;
  if (!sessionPayload || !item || !question) return {};
  const base: AssistantState = {
    question_id: question.id,
    round_id: sessionPayload.id,
    round_item_id: item.id,
  };
  const serialized = questionType(question.kind).serialize(
    draftAnswer(item.id, question),
  );
  return {
    ...base,
    ...(serialized !== null
      ? { answer: serialized }
      : {}),
  };
});

onMounted(() => {
  // A celebration carried over from a graded round could look like an arena reward.
  clearStarCelebration();
  compactMedia = window.matchMedia?.("(max-width: 900px), (max-height: 540px)");
  updateCompact();
  compactMedia?.addEventListener("change", updateCompact);
  if (typeof ResizeObserver === "function" && workspaceRef.value) {
    layoutObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0) return;
      const rootFontSize =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      narrowLayout.value = width <= 52 * rootFontSize;
    });
    layoutObserver.observe(workspaceRef.value);
  }
  void loadOptions();
});

onBeforeUnmount(() => {
  disposed = true;
  controller?.abort();
  compactMedia?.removeEventListener("change", updateCompact);
  layoutObserver?.disconnect();
});
</script>

<style scoped>
.arena-split-layout > .arena-workspace {
  grid-column: 1;
  grid-row: 1;
}

.arena-split-layout.is-compact > .arena-workspace {
  grid-column: 1;
  grid-row: 2;
}

.arena-split-layout.is-compact.reading-only > .arena-workspace {
  grid-row: 1;
}

.arena-workspace {
  container: arena / inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--game-gap);
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.arena-layout {
  display: grid;
  grid-template-columns: minmax(min(17.25rem, 42%), 27%) minmax(0, 1fr);
  gap: var(--game-gap);
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.arena-filters-panel,
.arena-stage-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
}

.arena-filters-panel.is-collapsed {
  align-self: start;
}

.arena-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.arena-header-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 26px;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}

.arena-header-btn:hover:not(:disabled) {
  background: #dfd8c8;
}

.arena-header-btn:disabled {
  color: var(--game-muted);
}

.arena-filters-panel .arena-header-btn > .game-icon {
  width: 14px;
  height: 14px;
  flex: none;
  transition: transform 0.16s ease;
}

.arena-filters-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.arena-filters-body[hidden] {
  display: none;
}

.arena-filters-body > * {
  flex: none;
}

.arena-filters-footer {
  flex: none;
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-top: 1px solid var(--game-line);
  background: var(--game-paper);
}

.arena-filter-summary {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.arena-stage-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--game-panel-padding);
}

.arena-filter-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.arena-filter-group > h4,
.arena-filter-head h4 {
  margin: 0;
  font-size: var(--game-label-size);
  font-weight: 600;
  color: var(--game-forest);
}

.arena-filter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.arena-filter-count {
  font-size: var(--game-caption-size);
  color: var(--game-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.arena-difficulty-group button,
.arena-scope-presets button {
  flex: 1;
  min-height: 30px;
  padding: 3px 8px;
  font-size: var(--game-caption-size);
}

/* Wrapping chips shared by question kinds and knowledge points */
.arena-chip-row,
.arena-kp-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.arena-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--game-line);
  border-radius: 6px;
  background: var(--game-paper-raised);
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  line-height: 1.35;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}

.arena-chip:hover {
  background: #f5efdf;
}

.arena-chip[aria-pressed="true"] {
  border-color: var(--game-forest);
  background: #e4ede0;
  color: var(--game-forest);
  font-weight: 600;
}

.arena-chip > .game-icon {
  width: 12px;
  height: 12px;
  flex: none;
}

.arena-kp-search {
  position: relative;
  display: block;
  min-width: 0;
}

.arena-kp-search-icon {
  position: absolute;
  left: 8px;
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
  color: var(--game-muted);
  pointer-events: none;
}

.arena-kp-search > input {
  --game-field-padding-start: 28px;
  --game-field-padding-end: 8px;
  width: 100%;
  background-color: var(--game-paper-raised);
}

/* Linked chapter/KP tree uses block layout (never flex-column) to prevent child shrinking */
.arena-scope-tree {
  display: block;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.arena-scope-chapter + .arena-scope-chapter {
  border-top: 1px solid #ede4d1;
}

.arena-scope-row {
  display: flex;
  align-items: stretch;
  min-height: 36px;
}

.arena-scope-toggle {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 4px 6px 9px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  line-height: 1.35;
  text-align: left;
}

.arena-scope-toggle:hover,
.arena-scope-disclosure:hover {
  background: #f5efdf;
}

.arena-scope-chapter[data-selected] > .arena-scope-row {
  background: #e8f0e3;
}

.arena-scope-chapter[data-selected] .arena-scope-toggle {
  color: var(--game-forest-deep);
  font-weight: 600;
}

.arena-scope-chapter[data-selected] .arena-scope-toggle:hover,
.arena-scope-chapter[data-selected] .arena-scope-disclosure:hover {
  background: #dce8d5;
}

.arena-scope-disclosure {
  flex: none;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--game-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}

.arena-scope-disclosure > .game-icon {
  width: 14px;
  height: 14px;
  flex: none;
  transition: transform 0.16s ease;
}

.arena-scope-kp-count.is-dimmed {
  opacity: 0.58;
}

.arena-scope-disclosure .is-flipped,
.arena-header-btn .is-flipped {
  transform: rotate(180deg);
}

.arena-kp-chips {
  padding: 6px 9px 9px 31px;
  border-top: 1px solid #f0e7d6;
}

.arena-kp-batch-btn {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 2px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  line-height: 1.35;
}

.arena-kp-batch-btn:hover {
  background: #eef3e8;
}

.arena-check-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  border: 1.5px solid #b5a382;
  border-radius: 4px;
  background: #fffdf7;
  color: #fff8e8;
}

.arena-scope-chapter[data-selected] .arena-check-box {
  border-color: var(--game-forest);
  background: var(--game-forest);
}

.arena-check-box > .game-icon {
  width: 11px;
  height: 11px;
}

.arena-chapter-order {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  background: #ece3cf;
  color: var(--game-forest);
  font-size: 0.72rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.arena-scope-chapter[data-selected] .arena-chapter-order {
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.arena-check-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.arena-filter-hint {
  margin: 0;
  padding: 8px 10px;
  border: 1px dashed #d8c9ac;
  border-radius: var(--game-control-radius);
  background: #f8f2e4;
  color: var(--game-muted);
  font-size: 0.75rem;
  line-height: 1.45;
}

.arena-start-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  width: 100%;
}

.arena-start-meta {
  margin-left: auto;
  font-size: 0.75rem;
  font-weight: 500;
  opacity: 0.85;
}

.arena-stage-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.arena-assistant-toggle,
.arena-header-next-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px !important;
  padding: 2px 10px !important;
  font-size: var(--game-caption-size) !important;
}

.arena-assistant-toggle[aria-expanded="true"] {
  border-color: var(--game-forest);
  background: #e4ede0;
  color: var(--game-forest);
}

/* Compact single-row question navigation bar */
.arena-nav-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  padding: 6px 10px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  min-width: 0;
}

.arena-nav-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.arena-nav-step {
  font-size: var(--game-caption-size);
  font-weight: 700;
  color: var(--game-forest);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.arena-nav-stats {
  font-size: 0.75rem;
  color: var(--game-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.arena-nav-arrows {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.arena-nav-arrow-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  min-height: 28px !important;
  padding: 0 !important;
  border: 1px solid var(--game-line);
  border-radius: 6px !important;
  background: var(--game-paper);
  color: var(--game-ink);
}

.arena-nav-arrow-btn > .game-icon {
  width: 14px;
  height: 14px;
}

.arena-item-pills {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 5px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  padding: 2px 0;
}

.arena-item-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  gap: 3px;
  min-width: 32px;
  min-height: 28px !important;
  padding: 2px 7px !important;
  border: 1px solid var(--game-line);
  border-radius: 6px !important;
  background: var(--game-paper);
  color: var(--game-ink);
  font-size: var(--game-caption-size) !important;
  font-variant-numeric: tabular-nums;
}

.arena-item-pill > .game-icon {
  width: 12px;
  height: 12px;
}

.arena-item-pill[data-state="accepted"] {
  border-color: #a9c09b;
  background: #e3eddc;
  color: var(--game-forest);
}

.arena-item-pill[data-state="wrong"] {
  border-color: #d6a994;
  background: #f8e9e1;
  color: #8c402c;
}

.arena-item-pill[data-unavailable="true"] {
  border-style: dashed;
  border-color: #c9b998;
  background: #f5efe2;
  color: var(--game-muted);
}

.arena-item-pill[aria-current="step"] {
  border-color: var(--game-forest);
  box-shadow: inset 0 0 0 1px var(--game-forest);
  font-weight: 700;
}

.arena-nav-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.arena-all-pills-btn,
.arena-clear-session-btn {
  min-height: 28px !important;
  padding: 2px 9px !important;
  font-size: var(--game-caption-size) !important;
}

.arena-all-pills-btn[aria-expanded="true"] {
  border-color: var(--game-forest);
  background: #e4ede0;
  color: var(--game-forest);
}

.arena-jump-drawer {
  margin-bottom: 12px;
  padding: 10px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: #faf3e4;
  max-height: 200px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.arena-jump-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
  gap: 6px;
}

.arena-jump-pill {
  width: 100%;
  min-height: 30px !important;
}

.arena-unavailable-notice,
.arena-exhausted-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  padding: 8px 12px;
  border: 1px solid #d9c394;
  border-radius: var(--game-control-radius);
  background: #faf2df;
  color: #745526;
  font-size: var(--game-caption-size);
}

.arena-unavailable-notice > .game-icon,
.arena-exhausted-notice > .game-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.arena-question-wrap {
  max-width: 52rem;
}

.arena-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 48px 16px;
}

.arena-empty-state > .game-icon {
  width: 32px;
  height: 32px;
  color: #9b8868;
}

.arena-empty-state p {
  margin: 0;
}

.arena-empty-state button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.arena-resume-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.arena-message {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin: 0 0 12px;
}

@container arena (max-width: 52rem) {
  .arena-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 62%) minmax(0, 1fr);
  }
  .arena-layout:has(.arena-filters-panel.is-collapsed) {
    grid-template-rows: auto minmax(0, 1fr);
  }
}

@media (max-width: 960px) {
  .arena-nav-bar {
    flex-wrap: wrap;
  }
  .arena-nav-actions {
    margin-left: auto;
  }
}

@media (pointer: coarse) {
  .arena-chip,
  .arena-kp-batch-btn,
  .arena-scope-row,
  .arena-scope-toggle,
  .arena-scope-disclosure,
  .arena-header-btn,
  .arena-difficulty-group button,
  .arena-scope-presets button {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .arena-scope-disclosure > .game-icon,
  .arena-filters-panel .arena-header-btn > .game-icon {
    transition: none;
  }
}

:global(html[data-reduced-motion="true"]) .arena-scope-disclosure > .game-icon,
:global(html[data-reduced-motion="true"]) .arena-filters-panel .arena-header-btn > .game-icon {
  transition: none;
}
</style>
