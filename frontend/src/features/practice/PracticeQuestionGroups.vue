<template>
  <section class="practice-skills" aria-label="知识点进度">
    <p class="skill-count">
      共 {{ groups.length }} 个知识点 · 本轮答对 {{ totalCorrect }} / {{ totalItems }} 题
    </p>
    <section v-for="group in groups" :key="group.key" class="practice-skill">
      <header class="skill-heading">
        <h3>{{ group.name }}</h3>
        <progress
          class="support-progress-bar"
          :value="group.correctCount"
          :max="Math.max(1, group.totalCount)"
          :aria-label="group.name + '正确进度'"
        />
        <span>{{ group.correctCount }} / {{ group.totalCount }}</span>
      </header>
      <QuestionOutlineList
        :questions="group.questions"
        :current-question-id="currentQuestionId"
        :label="group.name + '题目列表'"
        @select-question="$emit('selectQuestion', $event)"
      />
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import QuestionOutlineList from "../support/QuestionOutlineList.vue";
import type { QuestionOutlineItem } from "../support/questionOutline";

export interface PracticeRoundGroup {
  key: string;
  id: number | null;
  name: string;
  correctCount: number;
  answeredCount: number;
  totalCount: number;
  questions: QuestionOutlineItem[];
}

const props = defineProps<{
  groups: PracticeRoundGroup[];
  currentQuestionId?: string;
}>();

defineEmits<{ selectQuestion: [id: string] }>();

const totalCorrect = computed(() =>
  props.groups.reduce((sum, g) => sum + g.correctCount, 0),
);
const totalItems = computed(() =>
  props.groups.reduce((sum, g) => sum + g.totalCount, 0),
);
</script>

<style scoped>
.practice-skills { display: grid; gap: .85rem; margin-top: .75rem; }
.skill-count { margin: 0; color: var(--game-muted); font-size: .8rem; }
.skill-heading { display: grid; grid-template-columns: minmax(0, 1fr) 20% auto; gap: .15rem .5rem; align-items: center; font-size: .85rem; }
.skill-heading h3 { margin: 0; font: inherit; font-weight: 600; overflow-wrap: anywhere; }
.skill-heading progress { --support-bar-height: 5px; }
.skill-heading span { color: var(--game-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.practice-skill .support-detailed-questions { margin-top: .3rem; }
</style>
