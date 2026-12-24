<template>
  <aside v-bind="attrs" v-show="!sidebarCollapsed" :hidden="sidebarCollapsed || attributeEnabled(attrs.hidden)" :inert="sidebarCollapsed || attributeEnabled(attrs.inert)" class="learning-support" :aria-label="assistantVisible ? '学习目标与助教' : '学习目标与导航'">
    <GamePanelHeader class="support-heading" tabs>
    <div class="support-tabs" :style="{ '--support-tab-count': tabs.length }" role="tablist" aria-label="学习支持" @keydown="moveTab">
      <button :id="`${panelId}-goals-tab`" ref="goalsTab" role="tab" :aria-selected="tab === 'goals'" :tabindex="tab === 'goals' ? 0 : -1" :aria-controls="`${panelId}-goals`" @click="tab = 'goals'"><GameIcon name="target" /><span class="game-panel-header-tab-label">{{ goalsLabel ?? (questionOutline?.length ? "题目列表" : "学习目标") }}</span></button>
      <button v-if="hasOutline" :id="`${panelId}-outline-tab`" ref="outlineTab" role="tab" :aria-selected="tab === 'outline'" :tabindex="tab === 'outline' ? 0 : -1" :aria-controls="`${panelId}-outline`" @click="tab = 'outline'"><GameIcon name="list" /><span class="game-panel-header-tab-label">{{ timeOutline?.length ? '快速跳转' : '课件目录' }}</span></button>
      <button v-if="questionOutline?.length" :id="`${panelId}-questions-tab`" ref="questionsTab" role="tab" :aria-selected="tab === 'questions'" :tabindex="tab === 'questions' ? 0 : -1" :aria-controls="`${panelId}-questions`" @click="tab = 'questions'"><GameIcon name="list" /><span class="game-panel-header-tab-label">快速跳转</span></button>
      <button v-if="assistantVisible" :id="`${panelId}-assistant-tab`" ref="assistantTab" role="tab" :aria-selected="tab === 'assistant'" :tabindex="tab === 'assistant' ? 0 : -1" :aria-controls="`${panelId}-assistant`" @click="tab = 'assistant'"><GameIcon name="message" /><span class="game-panel-header-tab-label" :title="roleName">{{ roleName }}</span></button>
    </div>
    <template #actions><SidebarToggle /></template>
    </GamePanelHeader>
    <section :id="`${panelId}-goals`" class="support-goals" role="tabpanel" :aria-labelledby="`${panelId}-goals-tab`" tabindex="0" :hidden="tab !== 'goals'" :inert="tab !== 'goals'">
      <slot name="goals">
      <p v-if="!goals.length" class="support-goals-empty" data-tutorial-target="support-goal-card">按照当前资料或题目，完成本次学习。</p>
      <nav v-else data-tutorial-target="support-goal-card" :aria-label="goals.some(goal => goal.pageNo) ? '本章阅读目标' : '本次学习目标'">
      <ol class="support-goal-list">
        <li v-for="(goal, index) in goals" :key="`${index}-${goal.title}`" :class="{ 'is-complete': goal.completed, 'single-goal': goals.length === 1 }">
          <span v-if="goals.length > 1" class="support-goal-marker" aria-hidden="true"><GameIcon v-if="goal.completed" name="check" /><template v-else>{{ index + 1 }}</template></span>
          <div>
            <strong>{{ goal.title }}</strong>
            <p v-if="goal.detail">{{ goal.detail }}</p>
            <div v-if="goal.progress" class="support-goal-progress">
              <span>{{ goal.progress.label }}</span>
              <progress class="support-progress-bar" :value="goal.progress.value" :max="Math.max(1, goal.progress.max)" :aria-label="goal.progress.label" />
            </div>
            <span v-if="goal.completed" class="support-goal-state">已完成</span>
            <button v-if="goal.pageNo" class="support-goal-page" @click="$emit('selectPage', goal.pageNo)"><GameIcon v-if="goal.completed" name="check" />阅读第{{ goal.pageNo }}页 <GameIcon name="arrowRight" /></button>
            <nav v-if="goal.items?.length" :aria-label="goal.items.some(item => item.pageNo) ? '本章阅读目标' : '练习题目'">
              <ol class="support-goal-items">
                <li v-for="(item, itemIndex) in goal.items" :key="`${itemIndex}-${item.title}`" :class="{ 'is-complete': item.completed }">
                  <span class="support-goal-item-state" aria-hidden="true"><GameIcon v-if="item.completed" name="check" /><template v-else>{{ itemIndex + 1 }}</template></span>
                  <div>
                    <span>{{ item.title }}</span>
                    <button v-if="item.pageNo" class="support-goal-page" :aria-current="pageNo === item.pageNo ? 'page' : undefined" @click="$emit('selectPage', item.pageNo)"><GameIcon v-if="item.completed" name="check" />阅读第{{ item.pageNo }}页 <GameIcon name="arrowRight" /></button>
                    <button v-else-if="item.timeSeconds !== undefined" class="support-goal-page" @click="$emit('selectTime', item.timeSeconds)">查看片段 <GameIcon name="arrowRight" /></button>
                    <span v-else-if="item.completed" class="support-goal-item-complete">已完成</span>
                  </div>
                </li>
              </ol>
            </nav>
          </div>
        </li>
      </ol>
      </nav>
      </slot>
      <div v-if="hasQuestionActions()" class="support-question-actions"><slot name="question-actions" /></div>
      <slot name="question-list">
        <QuestionOutlineList v-if="questionOutline" :questions="questionOutline" :current-question-id="currentQuestionId" @select-question="$emit('selectQuestion', $event)" />
      </slot>
      <slot name="goals-footer" />
    </section>
    <section v-if="hasOutline" :id="`${panelId}-outline`" class="support-outline" role="tabpanel" :aria-labelledby="`${panelId}-outline-tab`" tabindex="0" :hidden="tab !== 'outline'" :inert="tab !== 'outline'">
      <nav v-if="structuredOutline?.length" class="support-structured-outline" aria-label="文档页面目录">
        <section
          v-for="group in structuredOutline"
          :key="group.key"
          class="support-outline-group"
          :class="{ 'is-highlighted-group': highlightedGroupKey === group.key }"
          :data-outline-group-key="group.key"
          :data-kp-id="group.knowledgePointId ?? undefined"
          :data-highlighted="highlightedGroupKey === group.key ? 'true' : undefined"
        >
          <header class="support-outline-group-header">
            <h4 class="support-outline-group-title" :title="group.title">{{ group.title }}</h4>
            <div class="support-outline-group-meta">
              <span v-if="group.pageRangeLabel" class="support-outline-group-range">{{ group.pageRangeLabel }}</span>
              <span
                v-if="group.summaryLabel"
                class="support-outline-group-summary"
                :class="{ 'is-complete': group.completed }"
              >
                {{ group.summaryLabel }}
              </span>
            </div>
          </header>
          <ol class="support-outline-list">
            <li v-for="row in group.items" :key="row.key" :data-p="row.kind === 'slide' ? row.pageNo : undefined">
              <template v-if="row.kind === 'slide'">
              <div class="row-wrap" :class="{ 'is-current': isSlideRowCurrent(row) }">
              <button
                type="button"
                class="support-outline-slide-btn"
                :class="{ 'is-highlighted-slide': highlightedSlidePageNo === row.pageNo }"
                :data-page-no="row.pageNo"
                :data-highlighted="highlightedSlidePageNo === row.pageNo ? 'true' : undefined"
                :title="row.visited !== undefined ? `${row.title || `第 ${row.pageNo} 页`} · ${row.visited ? '已看' : '未看'}` : (row.title || `第 ${row.pageNo} 页`)"
                :aria-current="isSlideRowCurrent(row) ? 'page' : undefined"
                @click="clearOutlineHighlight(); $emit('selectPage', row.pageNo)"
              >
                <span class="support-outline-page">{{ row.pageNo }}</span>
                <span v-if="row.timeSeconds !== undefined" class="support-outline-time">{{ lectureStamp(row.timeSeconds) }}</span>
                <span class="support-outline-title">{{ row.title || `第 ${row.pageNo} 页` }}</span>
                <span class="support-outline-slide-tags">
                  <span v-if="row.important" class="support-outline-important">{{ row.highlightLabel || "重点" }}</span>
                  <span
                    v-if="row.visited !== undefined"
                    class="support-outline-read-state"
                    :class="row.visited ? 'is-visited' : 'is-unread'"
                    :data-visited="row.visited ? 'true' : 'false'"
                  >
                    <GameIcon v-if="row.visited" name="check" />
                    <span>{{ row.visited ? "已看" : "未看" }}</span>
                  </span>
                </span>
              </button>
              <button v-if="reader && !reader.continuous && reader.scripts[row.pageNo]?.trim()" type="button"
                class="row-expand" :aria-expanded="expanded === row.pageNo"
                :aria-label="`${expanded === row.pageNo ? '收起' : '展开'}第 ${row.pageNo} 页讲义`"
                @click="expanded = expanded === row.pageNo ? null : row.pageNo">
                <GameIcon :name="expanded === row.pageNo ? 'chevronDown' : 'chevron'" />
              </button>
              </div>
              <div v-if="reader && !reader.continuous && expanded === row.pageNo && cues.length" class="in-script"><span
                v-for="(cue, i) in cues" :key="cue.start" class="sentence"
                :class="{now: isSlideRowCurrent(row) && reader.line === i}"
                :role="cue.time != null ? 'button' : undefined" :tabindex="cue.time != null ? 0 : undefined"
                :title="cue.time != null ? '从这句开始播放' : undefined"
                @click="playSentence(row.pageNo, cue.time)"
                @keydown.enter.prevent="playSentence(row.pageNo, cue.time)"
                @keydown.space.prevent="playSentence(row.pageNo, cue.time)">{{ cue.text }}</span></div>
              </template>
              <button
                v-else
                type="button"
                class="support-outline-exercise-btn"
                :title="`${row.title} · ${exerciseStateText[row.state]}`"
                :aria-current="activeFlowKey === row.key ? 'step' : undefined"
                @click="clearOutlineHighlight(); $emit('selectExercise', row.insertedPageId)"
              >
                <span class="support-outline-exercise-icon" aria-hidden="true">
                  <GameIcon name="practice" />
                </span>
                <span class="support-outline-title">{{ row.title }}</span>
                <span class="support-outline-exercise-tags">
                  <span
                    v-if="row.skippedIncomplete && !row.completed"
                    class="support-outline-incomplete-tag"
                  >
                    未完成
                  </span>
                  <span
                    class="support-outline-state-badge"
                    :data-state="row.state"
                  >
                    {{ exerciseStateText[row.state] }}
                  </span>
                </span>
              </button>
            </li>
          </ol>
        </section>
        <div v-if="hasSummaryOutline" class="support-outline-summary-entry">
          <button
            type="button"
            class="support-outline-summary-btn"
            :aria-current="activeFlowKey === 'summary' ? 'page' : undefined"
            @click="clearOutlineHighlight(); $emit('selectSummary')"
          >
            <span class="support-outline-summary-icon" aria-hidden="true">
              <GameIcon name="target" />
            </span>
            <span class="support-outline-title">本节总结</span>
            <span class="support-outline-summary-tag">诊断与回顾</span>
          </button>
        </div>
      </nav>
      <nav v-else-if="outline?.length" aria-label="文档页面目录">
        <ol class="support-outline-list">
          <li v-for="item in outline" :key="item.pageNo">
            <button :class="{ 'is-highlighted-slide': highlightedSlidePageNo === item.pageNo }" :data-page-no="item.pageNo" :data-highlighted="highlightedSlidePageNo === item.pageNo ? 'true' : undefined" :title="item.visited !== undefined ? `${item.title || `第 ${item.pageNo} 页`} · ${item.visited ? '已看' : '未看'}` : (item.title || `第 ${item.pageNo} 页`)" :aria-current="pageNo === item.pageNo ? 'page' : undefined" @click="clearOutlineHighlight(); $emit('selectPage', item.pageNo)">
              <span class="support-outline-page">{{ item.pageNo }}</span>
              <span v-if="item.timeSeconds !== undefined" class="support-outline-time">{{ lectureStamp(item.timeSeconds) }}</span>
              <span class="support-outline-title">{{ item.title || `第 ${item.pageNo} 页` }}</span>
              <span v-if="item.important || item.visited !== undefined" class="support-outline-slide-tags">
                <span v-if="item.important" class="support-outline-important">{{ item.highlightLabel || "重点" }}</span>
                <span
                  v-if="item.visited !== undefined"
                  class="support-outline-read-state"
                  :class="item.visited ? 'is-visited' : 'is-unread'"
                  :data-visited="item.visited ? 'true' : 'false'"
                >
                  <GameIcon v-if="item.visited" name="check" />
                  <span>{{ item.visited ? "已看" : "未看" }}</span>
                </span>
              </span>
            </button>
          </li>
        </ol>
      </nav>
      <nav v-if="timeOutline?.length" aria-label="视频片段跳转"><ol class="support-outline-list"><li v-for="item in timeOutline" :key="`${item.timeSeconds}-${item.title}`"><button :title="item.title" @click="$emit('selectTime', item.timeSeconds)"><span class="support-outline-page">{{ Math.floor(item.timeSeconds / 60) }}:{{ String(Math.floor(item.timeSeconds % 60)).padStart(2, '0') }}</span><span class="support-outline-title">{{ item.title }}</span></button></li></ol></nav>
    </section>
    <section v-if="questionOutline?.length" :id="`${panelId}-questions`" class="support-questions" role="tabpanel" :aria-labelledby="`${panelId}-questions-tab`" :hidden="tab !== 'questions'" :inert="tab !== 'questions'">
      <div v-if="hasQuestionActions()" class="support-question-actions"><slot name="question-actions" /></div>
      <nav class="support-question-navigation" aria-label="题目快速跳转">
        <div class="question-status-legend"><span v-for="(label, state) in questionStateLabel" :key="state" :data-state="state">{{ label }}</span></div>
        <section v-for="group in questionGroups" :key="group.kind" class="question-jump-group"><h4>{{ questionKindLabel[group.kind] }} <span>{{ group.items.length }} 题</span></h4>
          <div class="question-jump-grid"><button v-for="question in group.items" :key="question.id" :data-state="question.state ?? 'unanswered'" :aria-label="`${question.index === null ? (question.jumpLabel ?? '巩固') : `${question.index}.`} ${question.title} · ${questionStateLabel[question.state ?? 'unanswered']}`" :title="`${question.title} · ${questionStateLabel[question.state ?? 'unanswered']}`" :aria-current="question.current || currentQuestionId === question.id ? 'step' : undefined" @click="$emit('selectQuestion', question.id)">{{ question.index === null ? (question.jumpLabel ?? '固') : question.index }}</button></div>
        </section>
      </nav>
    </section>
    <section v-if="assistantVisible" :id="`${panelId}-assistant`" class="support-chat" role="tabpanel" :aria-labelledby="`${panelId}-assistant-tab`" :hidden="tab !== 'assistant'" :inert="tab !== 'assistant'">
      <AssistantPanel
        v-if="activityId || materialId"
        ref="assistantPanel"
        :active="assistantActivated"
        :activity-id="activityId"
        :material-id="materialId"
        :allowed="allowed"
        :role-name="roleName"
        :portrait-url="portraitUrl"
        :sprite="sprite"
        :page-no="pageNo"
        :video-time="videoTime"
        :code="code"
        :state="assistantState"
        :context-label="assistantContextLabel"
        @cite="(materialId, page) => $emit('cite', materialId, page)"
        @clear-context="$emit('clearAssistantContext')"
      />
      <div v-else class="support-unlinked">
        <img v-if="characterImage" class="assistant-portrait" :src="characterImage" alt="" aria-hidden="true" />
        <p>当前资料尚未加载，可继续阅读。</p>
      </div>
    </section>
  </aside>
</template>
<script setup lang="ts">
import { questionKindLabel, questionStateLabel, type QuestionOutlineItem } from "./questionOutline";
import QuestionOutlineList from "./QuestionOutlineList.vue";
import { useCharacterImage } from "../../shared/characterImage";
import type { Npc } from "../../shared/types";
import type { AssistantState } from "../../shared/assistantState";
import type {
  ExerciseOutlineState,
  StructuredOutlineGroup,
  StructuredOutlineSlideRow,
} from "../learning/useLessonFlow";
import { Comment, Fragment, Text, computed, isVNode, nextTick, onBeforeUnmount, ref, useAttrs, useSlots, watch, type VNodeChild } from "vue";
import AssistantPanel from "../assistant/AssistantPanel.vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import { lectureStamp } from "../../shared/lectureTimeline";
import SidebarToggle from "../../shared/SidebarToggle.vue";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import "./supportUi.css";
import { useUiPreferences } from "../../shared/uiPreferences";
import { scriptCues, useLessonReader } from "../learning/lessonReader";
defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
const slots = useSlots();
function attributeEnabled(value: unknown) { return value !== undefined && value !== null && value !== false; }
function containsContent(nodes: VNodeChild[]): boolean {
  return nodes.some(node => {
    if (Array.isArray(node)) return containsContent(node);
    if (!isVNode(node)) return typeof node === "number" || typeof node === "string" && node.trim().length > 0;
    if (node.type === Comment) return false;
    if (node.type === Text) return typeof node.children === "string" && node.children.trim().length > 0;
    if (node.type === Fragment) return Array.isArray(node.children) && containsContent(node.children as VNodeChild[]);
    return true;
  });
}
function hasQuestionActions() { return containsContent(slots["question-actions"]?.({}) ?? []); }

const exerciseStateText: Record<ExerciseOutlineState, string> = {
  correct: "已答对",
  wrong: "待重做",
  in_progress: "作答中",
  unanswered: "未作答",
};

const props = withDefaults(
  defineProps<{
    goalsLabel?: string;
    activityId?: string;
    materialId?: number;
    allowed: boolean;
    showAssistant?: boolean;
    roleName: string;
    portraitUrl?: string;
    sprite?: Npc["sprite"];
    goals: {
      title: string;
      detail?: string;
      pageNo?: number;
      completed?: boolean;
      progress?: { value: number; max: number; label: string };
      items?: { title: string; pageNo?: number; timeSeconds?: number; completed?: boolean }[];
    }[];
    outline?: { pageNo: number; title: string; important?: boolean; highlightLabel?: string; timeSeconds?: number; visited?: boolean }[];
    structuredOutline?: StructuredOutlineGroup[];
    hasSummaryOutline?: boolean;
    activeFlowKey?: string;
    timeOutline?: { timeSeconds: number; title: string }[];
    questionOutline?: QuestionOutlineItem[];
    currentQuestionId?: string;
    pageNo?: number;
    videoTime?: number;
    code?: string;
    assistantState?: AssistantState;
    assistantContextLabel?: string;
  }>(),
  { showAssistant: true },
);
defineEmits<{
  cite: [materialId: number, page: number];
  selectPage: [page: number];
  selectExercise: [insertedPageId: number];
  selectSummary: [];
  selectTime: [seconds: number];
  selectQuestion: [questionId: string];
  clearAssistantContext: [];
}>();
const { collapsed: sidebarCollapsed } = useWorkspaceSidebar();
const tab = ref<"goals" | "outline" | "questions" | "assistant">("goals"),
  assistantActivated = ref(false),
  highlightedGroupKey = ref<string | null>(null),
  highlightedSlidePageNo = ref<number | null>(null),
  goalsTab = ref<HTMLButtonElement>(),
  outlineTab = ref<HTMLButtonElement>(),
  questionsTab = ref<HTMLButtonElement>(),
  assistantTab = ref<HTMLButtonElement>(),
  assistantPanel = ref<InstanceType<typeof AssistantPanel>>();

let highlightClearTimer: ReturnType<typeof setTimeout> | undefined;

function clearOutlineHighlight() {
  if (highlightClearTimer !== undefined) {
    clearTimeout(highlightClearTimer);
    highlightClearTimer = undefined;
  }
  highlightedGroupKey.value = null;
  highlightedSlidePageNo.value = null;
}

function scheduleOutlineHighlightClear() {
  if (highlightClearTimer !== undefined) clearTimeout(highlightClearTimer);
  highlightClearTimer = setTimeout(() => {
    highlightClearTimer = undefined;
    highlightedGroupKey.value = null;
    highlightedSlidePageNo.value = null;
  }, 1800);
}

const assistantVisible = computed(() => Boolean(props.showAssistant && props.allowed));

watch(
  () => `${props.activityId ?? ""}:${props.materialId ?? ""}`,
  () => {
    clearOutlineHighlight();
    assistantActivated.value = assistantVisible.value && tab.value === "assistant";
  },
);

watch(
  tab,
  (nextTab) => {
    if (nextTab === "assistant" && assistantVisible.value) {
      assistantActivated.value = true;
    }
    if (nextTab !== "outline") clearOutlineHighlight();
  },
  { immediate: true, flush: "sync" },
);

watch(assistantVisible, (visible) => {
  if (!visible) {
    if (tab.value === "assistant") tab.value = "goals";
    assistantActivated.value = false;
  }
});

onBeforeUnmount(() => {
  if (highlightClearTimer !== undefined) clearTimeout(highlightClearTimer);
});

function isSlideRowCurrent(row: StructuredOutlineSlideRow): boolean {
  if (props.activeFlowKey) return props.activeFlowKey === row.key;
  return props.pageNo === row.pageNo;
}

const questionGroups = computed(() => {
  const items = (props.questionOutline ?? []).map((question, index) => ({
    ...question,
    index: question.index === undefined ? index + 1 : question.index,
  }));
  return [...new Set(items.map(question => question.kind ?? 'unknown' as const))].map(kind => ({ kind, items: items.filter(question => (question.kind ?? 'unknown') === kind) }));
});
const reader = useLessonReader();
const preferences = useUiPreferences();
const expanded = ref<number | null>(null);
const cues = computed(() => {
  const page = expanded.value;
  if (!reader || !page) return [];
  return scriptCues(reader.scripts[page] || "", reader.playable.includes(page) ? reader.durations[page] : 0);
});
function playSentence(page: number, time?: number) {
  if (time == null || window.getSelection()?.isCollapsed === false) return;
  reader?.listen(page, time);
}
watch([() => reader?.continuous, () => props.activeFlowKey, () => preferences.autoExpandTranscript], () => {
  if (!reader || reader.continuous || !preferences.autoExpandTranscript) {
    expanded.value = null;
    return;
  }
  expanded.value = props.activeFlowKey?.startsWith("slide:") ? Number(props.activeFlowKey.slice(6)) : null;
}, { immediate: true });

const hasOutline = computed(() => Boolean(props.structuredOutline?.length || props.outline?.length || props.timeOutline?.length));
const panelId = computed(() => `learning-support-${props.activityId || 'material'}`);
watch([tab, () => props.activeFlowKey, () => reader?.line, cues, sidebarCollapsed], async () => {
  if (tab.value !== "outline" || sidebarCollapsed.value || !reader) return;
  await nextTick();
  const panel = document.getElementById(panelId.value + "-outline");
  if (!panel || !panel.clientHeight || window.getSelection()?.isCollapsed === false) return;
  const current = panel.querySelector(".sentence.now") ?? panel.querySelector("[aria-current]");
  if (!current) return;
  const box = panel.getBoundingClientRect(), target = current.getBoundingClientRect();
  if (target.top < box.top || target.bottom > box.bottom)
    panel.scrollTop += target.top - box.top - panel.clientHeight * .35;
});
const tabs = computed(() => [
  "goals",
  ...(hasOutline.value ? ["outline"] : []),
  ...(props.questionOutline?.length ? ["questions"] : []),
  ...(assistantVisible.value ? ["assistant"] : []),
]);
watch(hasOutline, value => { if (!value && tab.value === "outline") tab.value = "goals"; });
watch(() => props.questionOutline?.length, length => { if (!length && tab.value === "questions") tab.value = "goals"; });
async function moveTab(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const index = tabs.value.findIndex(item => item === tab.value),
    next = event.key === "Home" ? 0 : event.key === "End" ? tabs.value.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.value.length) % tabs.value.length;
  tab.value = tabs.value[next]! as typeof tab.value;
  await nextTick();
  (tab.value === "goals" ? goalsTab.value : tab.value === "outline" ? outlineTab.value : tab.value === "questions" ? questionsTab.value : assistantTab.value)?.focus();
}
defineExpose({
  openOutlineForGroup: async (target: {
    groupKey?: string;
    knowledgePointId?: number;
    fallbackPageNo?: number;
  }) => {
    if (!hasOutline.value) return;
    sidebarCollapsed.value = false;
    tab.value = "outline";
    highlightedSlidePageNo.value = null;
    const matchedGroup =
      (target.groupKey
        ? props.structuredOutline?.find((g) => g.key === target.groupKey)
        : undefined) ??
      (target.knowledgePointId !== undefined
        ? props.structuredOutline?.find(
            (g) =>
              g.knowledgePointId === target.knowledgePointId &&
              g.items.some(
                (item) => item.kind === "slide" && item.visited !== true,
              ),
          ) ??
          props.structuredOutline?.find(
            (g) =>
              g.knowledgePointId === target.knowledgePointId &&
              g.items.some((item) => item.kind === "slide"),
          ) ??
          props.structuredOutline?.find(
            (g) => g.knowledgePointId === target.knowledgePointId,
          )
        : undefined);
    const hasSlideInMatchedGroup = Boolean(
      matchedGroup?.items.some((item) => item.kind === "slide"),
    );
    const fallbackSlideGroup =
      !hasSlideInMatchedGroup && target.fallbackPageNo !== undefined
        ? props.structuredOutline?.find((g) =>
            g.items.some(
              (item) =>
                item.kind === "slide" && item.pageNo === target.fallbackPageNo,
            ),
          )
        : undefined;
    highlightedGroupKey.value =
      (hasSlideInMatchedGroup ? matchedGroup?.key : undefined) ??
      fallbackSlideGroup?.key ??
      matchedGroup?.key ??
      null;
    if (!hasSlideInMatchedGroup && target.fallbackPageNo !== undefined) {
      highlightedSlidePageNo.value = target.fallbackPageNo;
    }
    if (highlightedGroupKey.value !== null || highlightedSlidePageNo.value !== null) {
      scheduleOutlineHighlightClear();
    }
    await nextTick();
    const outlineRoot = document.getElementById(`${panelId.value}-outline`);
    if (!outlineRoot) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === "true" ||
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const groupEl =
      hasSlideInMatchedGroup && matchedGroup
        ? Array.from(
            outlineRoot.querySelectorAll<HTMLElement>("[data-outline-group-key]"),
          ).find((el) => el.dataset.outlineGroupKey === matchedGroup.key)
        : undefined;
    if (groupEl) {
      groupEl.scrollIntoView?.({
        block: "nearest",
        behavior: reducedMotion ? "auto" : "smooth",
      });
      const slideBtns = Array.from(
        groupEl.querySelectorAll<HTMLButtonElement>(".support-outline-slide-btn"),
      );
      const unreadBtn = slideBtns.find((btn) =>
        Boolean(btn.querySelector('[data-visited="false"]')),
      );
      const targetBtn =
        unreadBtn ??
        slideBtns[0] ??
        groupEl.querySelector<HTMLButtonElement>("button:not(:disabled)");
      targetBtn?.focus({ preventScroll: true });
      return;
    }
    if (target.fallbackPageNo !== undefined) {
      const fallbackSlideBtn = Array.from(
        outlineRoot.querySelectorAll<HTMLButtonElement>("[data-page-no]"),
      ).find((btn) => Number(btn.dataset.pageNo) === target.fallbackPageNo);
      if (fallbackSlideBtn) {
        fallbackSlideBtn.scrollIntoView?.({
          block: "nearest",
          behavior: reducedMotion ? "auto" : "smooth",
        });
        fallbackSlideBtn.focus({ preventScroll: true });
        return;
      }
    }
    const anyGroupEl = matchedGroup
      ? Array.from(
          outlineRoot.querySelectorAll<HTMLElement>("[data-outline-group-key]"),
        ).find((el) => el.dataset.outlineGroupKey === matchedGroup.key)
      : undefined;
    if (anyGroupEl) {
      anyGroupEl.scrollIntoView?.({
        block: "nearest",
        behavior: reducedMotion ? "auto" : "smooth",
      });
      anyGroupEl
        .querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
    } else {
      outlineTab.value?.focus({ preventScroll: true });
    }
  },
  openAssistant: async (options?: {
    draft?: string;
    contextLabel?: string;
    preserveExistingDraft?: boolean;
  }) => {
    if (!assistantVisible.value) return;
    sidebarCollapsed.value = false;
    assistantActivated.value = true;
    tab.value = "assistant";
    await nextTick();
    const panel = assistantPanel.value as
      | {
          setComposerDraft?: (opts?: {
            draft?: string;
            contextLabel?: string;
            preserveExistingDraft?: boolean;
          }) => Promise<void>;
        }
      | undefined;
    if (options && panel && typeof panel.setComposerDraft === "function") {
      await panel.setComposerDraft(options);
    } else {
      const textarea = document.querySelector<HTMLTextAreaElement>(
        `#${panelId.value}-assistant textarea`,
      );
      if (
        options?.draft !== undefined &&
        textarea &&
        (options.preserveExistingDraft === false || !textarea.value.trim())
      ) {
        textarea.value = options.draft;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
      textarea?.focus();
    }
  },
});
const characterImage = useCharacterImage(computed(() => props.portraitUrl));
</script>
