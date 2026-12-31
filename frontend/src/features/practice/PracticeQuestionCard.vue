<template>
  <component
    :is="view.paper"
    v-if="paperMode && view.paper"
    :question="question"
    :index="index"
    :code="code"
    :read-only="readOnly"
    :amendment-tag="amendmentTag"
    :result="result"
    :feedback="assistantFeedback"
    @open="$emit('openSingle')"
  />
  <component
    :is="view.input"
    v-else-if="view.standalone"
    v-bind="$props"
    @running-change="$emit('runningChange', $event)"
    @assistant-feedback="$emit('assistantFeedback', $event)"
    @update:code="$emit('update:code', $event)"
    @submit="(mode: 'submit', runSample?: RunPythonSample) => $emit('submit', mode, runSample)"
  >
    <template v-if="$slots.rating" #rating><slot name="rating" /></template>
    <template v-if="$slots.next" #next><slot name="next" /></template>
    <template v-if="canAsk" #ask>
      <button type="button" class="town-secondary submission-review-btn" @click="ask">
        <GameIcon name="message" />再问问 AI 助教
      </button>
    </template>
    <template v-if="$slots.metadata" #metadata><slot name="metadata" /></template>
  </component>
  <article v-else class="practice-question-card objective-card" :data-question-id="question.id"
    :data-outcome="readOnly ? result?.status : undefined" :aria-labelledby="headingId">
    <header class="practice-question-heading">
      <div class="question-heading-badges">
        <span class="question-kind">{{ questionTypeLabel(question.kind) }}</span>
        <span
          v-if="amendmentTag"
          class="amendment-tag"
          :data-amendment="amendmentTag"
        >
          {{ amendmentTag === 'added' ? '新增' : amendmentTag === 'modified' ? '已更新' : '已锁定保留' }}
        </span>
        <slot name="metadata" />
      </div>
      <h3 :id="headingId" :data-excerpt-source="question.title"><template v-if="!hideIndex">{{ index + 1 }}. </template><QuestionText inline :text="question.title" /></h3>
    </header>
    <section v-if="displayPrompt" class="problem-description"><QuestionText class="question-prompt" :data-excerpt-source="question.prompt" :text="displayPrompt" /></section>
    <p v-if="unknownStructure(question.structure)" role="alert">当前版本暂不支持这道题，请刷新页面后重试。</p>
    <StructuredCases v-else-if="multi && !result && 'blocks' in multi" :structure="multi" />
    <component
      :is="view.input"
      :question="question"
      :answer="answer"
      :disabled="readOnly || busy || Boolean(pendingMode)"
      :heading-id="headingId"
      @dragging="dragging = $event"
      @update:answer="$emit('update:answer', $event)"
    />
    <div v-if="question.hints?.length" class="question-hints">
      <details v-for="(hint, i) in question.hints" :key="i" class="question-hint">
        <summary>
          <GameIcon name="hint" class="hint-bulb" />
          <span>{{ question.hints.length === 1 ? "查看提示" : `提示 ${i + 1}` }}</span>
          <GameIcon name="chevronDown" class="hint-chevron" />
        </summary>
        <QuestionText class="question-hint-body" :text="hint" />
      </details>
    </div>
    <div v-if="(!readOnly && showSubmit) || $slots['footer-prev'] || $slots['footer-next']" class="question-footer-actions" :class="{ 'comparison-actions': runsCode }">
      <slot name="footer-prev" />
      <div v-if="!readOnly && showSubmit" class="submission-actions">
        <button class="primary" :disabled="busy || running || !canSubmit"
          :aria-busy="busy || running" @click="submitAnswer">
          <template v-if="runsCode && (running || busy)">
            <GameIcon name="spinner" class="is-spinning" aria-hidden="true" />
            {{ running ? ("运行中 " + progress).trim() : "提交中" }}
          </template>
          <template v-else>{{ busy ? "正在提交…" : pendingMode === 'submit' ? '重试提交' : runsCode ? "提交" : "提交本题" }}</template>
        </button>
        <button v-if="running" type="button" class="town-secondary" @click="stop">停止运行</button>
      </div>
      <slot name="footer-next" />
    </div>
    <slot name="footer-note" />
    <div v-if="result" class="submission-result" :data-status="result.status">
      <header class="submission-result-heading">
        <GameIcon :name="result.status === 'accepted' ? 'check' : pendingSubmissionStates.includes(result.status) ? 'refresh' : 'close'" class="result-symbol" />
        <strong role="status">{{ result.mode === 'run' ? `公开样例 · ${submissionStatusName[result.status]}` : submissionStatusName[result.status] }}</strong>
        <slot v-if="!$slots['footer-next'] && result.status === 'accepted' && result.mode === 'submit'" name="next" />
      </header>
      <InputOutcome v-if="multi && 'goal' in multi" :structure="multi" :answer="answer" :feedback="result.feedback" />
      <StructuredCases v-else-if="multi" :structure="multi" :answer="answer" :feedback="result.feedback" />
      <ComparisonResult v-else-if="question.kind === 'code_compare'" :answer="answer" />
      <p v-if="resultDetail"><QuestionText inline :text="resultDetail" /></p>
      <section v-if="resultCorrectAnswer || resultExplanation" class="submission-explanation" :data-submission-id="canAsk ? result.id : undefined" aria-label="答案解析">
        <div v-if="resultCorrectAnswer" class="submission-correct-answer">
          <strong>{{ multi && ['code_order', 'code_input'].includes(question.kind) ? '一种参考解' : '正确答案' }}：</strong>
          <PythonCode v-if="question.kind === 'code_order'" class="solution-code" :code="resultCorrectAnswer" />
          <QuestionText v-else :text="resultCorrectAnswer" />
        </div>
        <template v-if="resultExplanation">
          <h4>答案解析</h4>
          <QuestionText class="answer-explanation" :data-excerpt-source="resultExplanation" :text="resultExplanation" />
        </template>
      </section>
      <div v-if="canAsk || canReviewMaterial" class="submission-review-actions">
        <button v-if="canAsk" type="button" class="town-secondary submission-review-btn" @click="ask">
          <GameIcon name="message" />再问问 AI 助教
        </button>
        <button v-if="canReviewMaterial"
          type="button"
          class="town-secondary submission-review-btn"
          @click="$emit('reviewMaterial', resolvedSourceMaterialId!, resolvedSourcePageNo!)"
        >
          <GameIcon name="book" />
          <span>回看第 {{ resolvedSourcePageNo }} 页课件</span>
        </button>
      </div>
      <section v-for="(sample, sampleIndex) in result.feedback.samples ?? []" :key="sampleIndex" class="public-sample-feedback" aria-label="公开样例反馈">
        <h4>公开样例 {{ sampleIndex + 1 }} · {{ publicStatusName(sample.status) }}</h4>
        <h5>标准输出</h5><pre tabindex="0">{{ sample.stdout || "（无输出）" }}</pre>
        <template v-if="sample.stderr"><h5>错误输出</h5><pre tabindex="0">{{ sample.stderr }}</pre></template>
        <template v-if="sample.compile_output"><h5>编译反馈</h5><pre tabindex="0">{{ sample.compile_output }}</pre></template>
      </section>
    </div>
  </article>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { questionBody } from "./questionText";
import QuestionText from "./QuestionText.vue";
import PythonCode from "./PythonCode.vue";
import ComparisonResult from "./ComparisonResult.vue";
import InputOutcome from "./InputOutcome.vue";
import StructuredCases from "./StructuredCases.vue";
import { useStructuredRun, type RunStructured } from "./useStructuredRun";
import { displayOrderSolution, needsStructuredRun, isStructuredV2, unknownStructure } from "../../../../shared/structuredQuestions";
import { questionViews } from "./questions/registry";
import { questionType, questionTypeLabel, type AnswerValue } from "../../../../shared/questions";
import GameIcon from "../../shared/GameIcon.vue";
import type { RunPythonSample } from "./browserSubmission";
import type { PracticeReview } from "../assistant/conversation";
import type { AssistantFeedback } from "../../shared/assistantState";
import type { Question, Submission, SubmissionStatus } from "../../shared/types";
import { pendingSubmissionStates, submissionStatusName } from "./practicePresentation";

const props = withDefaults(
  defineProps<{
    question: Question;
    index: number;
    hideIndex?: boolean;
    answer: AnswerValue;
    code: string;
    paperMode?: boolean;
    readOnly?: boolean;
    busy?: boolean;
    showSubmit?: boolean;
    pendingMode?: "submit";
    toolbarTarget?: string;
    result?: Submission;
    assistantFeedback?: AssistantFeedback;
    isAssessment?: boolean;
    assistantAllowed?: boolean;
    showTrialStarHint?: boolean;
    amendmentTag?: "added" | "modified" | "locked" | null;
    sourceMaterialId?: number | null;
    sourcePageNo?: number | null;
  }>(),
  {
    readOnly: false,
    hideIndex: false,
    busy: false,
    showSubmit: true,
    isAssessment: false,
    showTrialStarHint: false,
    amendmentTag: null,
    sourceMaterialId: null,
    sourcePageNo: null,
  },
);

const emit = defineEmits<{
  openSingle: [];
  askAssistant: [review: PracticeReview];
  runningChange: [running: boolean];
  "update:answer": [value: AnswerValue];
  "update:code": [value: string];
  submit: [
    mode: "submit",
    runSample?: RunPythonSample,
    runStructured?: RunStructured,
  ];
  assistantFeedback: [feedback: AssistantFeedback];
  reviewMaterial: [materialId: number, pageNo: number];
}>();

const canAsk = computed(() => props.assistantAllowed && !props.isAssessment && props.result?.mode === "submit"
  && ["accepted", "wrong_answer", "compile_error", "runtime_error", "time_limit", "memory_limit"].includes(props.result.status));

function ask() {
  if (!canAsk.value || !props.result) return;
  const { status, feedback } = props.result;
  emit("askAssistant", {
    id: props.question.id,
    title: props.question.title,
    programming: props.question.kind === "python",
    correct: status === "accepted",
    submissionId: props.result.id,
    wrongOutput: status === "wrong_answer",
    feedback: feedback.detail || submissionStatusName[status],
    page: resolvedSourcePageNo.value ?? undefined,
    materialId: resolvedSourceMaterialId.value ?? undefined,
  });
}

const multi = computed(() => isStructuredV2(props.question.structure) ? props.question.structure : null);
const runsCode = computed(() => needsStructuredRun(props.question));
const dragging = ref(false);
const { running, progress, stop, run } = useStructuredRun(props);
function submitAnswer() {
  if (dragging.value) return;
  if (runsCode.value) emit("submit", "submit", undefined, run);
  else emit("submit", "submit");
}

const headingId = computed(() => `practice-question-${props.question.id}`);
const displayPrompt = computed(() => questionBody(props.question));
const view = computed(() => questionViews[props.question.kind]);
const canSubmit = computed(() => !dragging.value && questionType(props.question.kind).complete(props, props.question));
const resultDetail = computed(() => {
  const detail = props.result?.feedback.detail?.trim() ?? "";
  if (!props.result || detail === submissionStatusName[props.result.status]) return "";
  if (props.readOnly && props.result.status === "wrong_answer" && (detail === "请结合课件重新思考" || detail === "请重新思考")) return "";
  return detail;
});
const resultExplanation = computed(() => {
  if (props.isAssessment) return "";
  return props.result?.feedback.explanation?.trim() ?? "";
});
const resultCorrectAnswer = computed(() => {
  if (props.isAssessment) return "";
  return displayOrderSolution(multi.value, props.result?.feedback.correct_answer?.trim() ?? "");
});
const resolvedSourceMaterialId = computed(() => {
  const id = props.result?.feedback.source_material_id ?? props.sourceMaterialId;
  return typeof id === "number" && id > 0 ? id : null;
});
const resolvedSourcePageNo = computed(() => {
  const page = props.result?.feedback.source_page_no ?? props.sourcePageNo;
  return typeof page === "number" && page > 0 ? page : null;
});
const canReviewMaterial = computed(
  () =>
    !props.isAssessment &&
    Boolean(props.result) &&
    props.result?.status !== "accepted" &&
    resolvedSourceMaterialId.value !== null &&
    resolvedSourcePageNo.value !== null,
);
function publicStatusName(status: SubmissionStatus) {
  return status === "accepted"
    ? "通过"
    : status === "wrong_answer"
      ? "答案未通过"
      : submissionStatusName[status];
}
</script>
