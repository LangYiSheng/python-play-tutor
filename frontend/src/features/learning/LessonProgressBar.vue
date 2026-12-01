<template>
  <div class="lesson-progress-bar">
    <div class="lesson-progress-meta">
      <template v-if="activeExerciseItem">
        <span class="lesson-progress-exercise-tag">随堂练习</span>
        <template v-if="activeExerciseItem.knowledgePointTitle">
          <span aria-hidden="true">·</span>
          <span class="lesson-progress-kp" :title="activeExerciseItem.knowledgePointTitle">
            {{ activeExerciseItem.knowledgePointTitle }}
          </span>
        </template>
        <span aria-hidden="true">·</span>
        <span>
          <strong>{{ activeExerciseItem.progress.answered_questions }}</strong> /
          {{ activeExerciseItem.progress.total_questions }} 题
        </span>
        <span
          v-if="activeExerciseState === 'in_progress'"
          class="lesson-progress-in-progress-tag"
        >
          （作答中）
        </span>
        <span
          v-else-if="!activeExerciseItem.progress.completed"
          class="lesson-progress-incomplete-tag"
        >
          （未完成）
        </span>
      </template>
      <template v-else>
        <template v-if="activeSlideKnowledgeTitle">
          <span class="lesson-progress-kp" :title="activeSlideKnowledgeTitle">
            {{ activeSlideKnowledgeTitle }}
          </span>
          <span aria-hidden="true">·</span>
        </template>
        <span>
          {{ slideLabelPrefix }}第 <strong>{{ currentSlidePage }}</strong> /
          {{ loading ? "…" : Math.max(1, totalSlides) }} 页
        </span>
      </template>
    </div>

    <div
      class="lesson-progress-track"
      role="progressbar"
      aria-label="阅读位置"
      :value="loading ? 0 : meterValue"
      :max="meterMax"
      :aria-valuenow="loading ? 0 : meterValue"
      :aria-valuemin="0"
      :aria-valuemax="meterMax"
      :aria-valuetext="ariaValueText"
    >
      <div
        v-for="group in displayGroups"
        :key="group.key"
        class="lesson-progress-segment"
        :class="{ 'is-active-segment': isGroupActive(group) }"
        :style="{ '--segment-weight': Math.max(1, group.items.length) }"
        :data-group-title="group.title"
      >
        <template v-for="item in group.items" :key="item.key">
          <button
            v-if="item.kind === 'slide'"
            type="button"
            class="lesson-progress-node is-slide"
            data-node-kind="slide"
            :class="{
              'is-current': isNodeCurrent(item),
              'is-visited': isSlideVisited(item.pageNo),
            }"
            :aria-current="isNodeCurrent(item) ? 'page' : undefined"
            :title="slideTooltip(item, group.title)"
            :aria-label="slideTooltip(item, group.title)"
            @click="onSelectNode(item)"
          />
          <button
            v-else
            type="button"
            class="lesson-progress-node is-exercise"
            data-node-kind="exercise"
            :data-state="exerciseState(item)"
            :data-required="item.required ? 'true' : 'false'"
            :data-incomplete="item.skippedIncomplete || !item.progress.completed ? 'true' : 'false'"
            :class="{ 'is-current': isNodeCurrent(item) }"
            :aria-current="isNodeCurrent(item) ? 'step' : undefined"
            :title="exerciseTooltip(item)"
            :aria-label="exerciseTooltip(item)"
            @click="onSelectNode(item)"
          >
            <GameIcon v-if="exerciseState(item) === 'correct'" name="check" />
            <span v-else class="lesson-progress-dot" aria-hidden="true" />
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import "./inlineExerciseUi.css";
import {
  resolveExerciseState,
  type ExerciseOutlineState,
  type FlowKey,
  type LessonFlowExerciseItem,
  type LessonFlowGroup,
  type LessonFlowItem,
  type LessonFlowSlideItem,
} from "./useLessonFlow";

const props = withDefaults(
  defineProps<{
    groups?: LessonFlowGroup[];
    activeKey?: FlowKey;
    currentSlidePage: number;
    totalSlides: number;
    visitedSlides?: Set<number> | number[];
    loading?: boolean;
    isPresentation?: boolean;
  }>(),
  {
    groups: undefined,
    activeKey: undefined,
    visitedSlides: undefined,
    loading: false,
    isPresentation: false,
  },
);

const emit = defineEmits<{
  selectItem: [key: FlowKey];
  selectSlide: [pageNo: number];
}>();

const effectiveActiveKey = computed<FlowKey>(
  () => props.activeKey ?? `slide:${props.currentSlidePage}`,
);

const displayGroups = computed<LessonFlowGroup[]>(() => {
  if (props.groups?.length) return props.groups;
  const count = Math.max(1, props.totalSlides || 1);
  const items: LessonFlowSlideItem[] = [];
  for (let pageNo = 1; pageNo <= count; pageNo++) {
    items.push({
      key: `slide:${pageNo}`,
      kind: "slide",
      pageNo,
      pageIndex: pageNo - 1,
      title: `第 ${pageNo} 页`,
      knowledgePointId: null,
      knowledgePointTitle: null,
      sectionTitle: null,
    });
  }
  return [
    {
      key: "fallback-courseware",
      knowledgePointId: null,
      title: "导言 / 课件页",
      section: null,
      startPage: 1,
      endPage: count,
      slidePages: items.map((item) => item.pageNo),
      slideCount: count,
      exerciseCount: 0,
      completedExerciseCount: 0,
      totalQuestions: 0,
      answeredQuestions: 0,
      correctQuestions: 0,
      items,
    },
  ];
});

const flatItems = computed<LessonFlowItem[]>(() =>
  displayGroups.value.flatMap((group) => group.items),
);

const hasExercises = computed(() =>
  flatItems.value.some((item) => item.kind === "exercise"),
);

const activeItem = computed<LessonFlowItem | undefined>(() =>
  flatItems.value.find((item) => item.key === effectiveActiveKey.value),
);

const activeExerciseItem = computed<LessonFlowExerciseItem | null>(() =>
  activeItem.value?.kind === "exercise" ? activeItem.value : null,
);

const activeExerciseState = computed<ExerciseOutlineState | null>(() =>
  activeExerciseItem.value ? exerciseState(activeExerciseItem.value) : null,
);

const activeSlideKnowledgeTitle = computed<string | null>(() => {
  if (activeItem.value?.kind === "slide") {
    return activeItem.value.knowledgePointTitle;
  }
  return null;
});

const slideLabelPrefix = computed(() =>
  props.isPresentation || activeSlideKnowledgeTitle.value ? "PPT " : "",
);

const meterMax = computed(() => {
  if (hasExercises.value) return Math.max(1, flatItems.value.length);
  return Math.max(1, props.totalSlides || 1);
});

const meterValue = computed(() => {
  if (hasExercises.value) {
    const idx = flatItems.value.findIndex(
      (item) => item.key === effectiveActiveKey.value,
    );
    return idx >= 0 ? idx + 1 : 1;
  }
  return Math.min(meterMax.value, Math.max(1, props.currentSlidePage || 1));
});

const ariaValueText = computed(() => {
  if (activeExerciseItem.value) {
    const ex = activeExerciseItem.value;
    return `随堂练习：${ex.title}（${ex.progress.answered_questions}/${ex.progress.total_questions} 题）`;
  }
  return `第 ${props.currentSlidePage} / ${Math.max(1, props.totalSlides)} 页`;
});

function isNodeCurrent(item: LessonFlowItem): boolean {
  return item.key === effectiveActiveKey.value;
}

function isGroupActive(group: LessonFlowGroup): boolean {
  return group.items.some((item) => item.key === effectiveActiveKey.value);
}

function isSlideVisited(pageNo: number): boolean {
  if (props.visitedSlides instanceof Set) {
    return props.visitedSlides.has(pageNo);
  }
  if (Array.isArray(props.visitedSlides)) {
    return props.visitedSlides.includes(pageNo);
  }
  return pageNo <= props.currentSlidePage;
}

function exerciseState(item: LessonFlowExerciseItem): ExerciseOutlineState {
  return resolveExerciseState(item.progress);
}

function slideTooltip(item: LessonFlowSlideItem, groupTitle: string): string {
  const kp = item.knowledgePointTitle || groupTitle;
  const pageTitle = item.title ? `：${item.title}` : "";
  return `${kp} · PPT 第 ${item.pageNo} 页${pageTitle}`;
}

function exerciseTooltip(item: LessonFlowExerciseItem): string {
  const state = exerciseState(item);
  const stateLabel =
    state === "correct"
      ? "已答对"
      : state === "wrong"
        ? "待重做"
        : state === "in_progress"
          ? item.skippedIncomplete
            ? "作答中 · 未完成"
            : "作答中"
          : item.skippedIncomplete
            ? "未完成"
            : "未作答";
  const reqLabel = item.required ? "必答 · " : "";
  return `随堂练习：${item.title} · ${reqLabel}${stateLabel}（${item.progress.answered_questions}/${item.progress.total_questions} 题）`;
}

function onSelectNode(item: LessonFlowItem) {
  if (props.groups?.length) {
    emit("selectItem", item.key);
  } else if (item.kind === "slide") {
    emit("selectSlide", item.pageNo);
  }
}
</script>
