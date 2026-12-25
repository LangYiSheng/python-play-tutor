<template>
  <section ref="cardRoot" class="inline-exercise-card" aria-label="随堂练习">
    <header class="inline-exercise-header">
      <div class="inline-exercise-badges">
        <span class="inline-exercise-tag">
          <GameIcon name="practice" />
          <span>随堂练习</span>
        </span>
        <span v-if="resolvedKpTitle" class="inline-exercise-kp-badge">
          <GameIcon name="book" />
          <span>{{ resolvedKpTitle }}</span>
        </span>
        <span class="inline-exercise-progress-pill" aria-live="polite">
          <span>{{ page.progress.answered_questions }} / {{ page.progress.total_questions }} 题已完成</span>
          <span
            v-if="page.progress.completed && page.progress.all_correct"
            class="inline-exercise-all-correct"
          >
            <GameIcon name="check" />
            <span>全部答对</span>
          </span>
        </span>
      </div>
      <div class="inline-exercise-title-row">
        <h3>{{ page.title || "随堂巩固练习" }}</h3>
      </div>

      <nav
        v-if="page.questions.length > 1"
        class="inline-question-switcher"
        aria-label="随堂练习题目切换"
      >
        <button
          type="button"
          class="town-secondary inline-question-prev"
          :disabled="safeQuestionIndex <= 0"
          aria-label="上一题"
          @click="selectQuestionIndex(safeQuestionIndex - 1)"
        >
          ← 上一题
        </button>
        <div
          class="inline-question-pills"
          role="group"
          aria-label="题号列表"
          @keydown="onPillKeydown"
        >
          <button
            v-for="(q, idx) in page.questions"
            :key="q.id"
            ref="pillButtons"
            type="button"
            class="inline-question-pill"
            :data-pill-index="idx"
            :data-q-state="questionPillState(q)"
            :tabindex="idx === safeQuestionIndex ? 0 : -1"
            :aria-current="idx === safeQuestionIndex ? 'step' : undefined"
            :aria-label="`第 ${idx + 1} 题：${q.title}（${questionPillStateLabel(q)}）`"
            :title="`第 ${idx + 1} 题：${q.title}（${questionPillStateLabel(q)}）`"
            @click="selectQuestionIndex(idx)"
          >
            <GameIcon
              v-if="questionPillState(q) === 'correct'"
              name="check"
              class="inline-pill-icon"
            />
            <GameIcon
              v-else-if="questionPillState(q) === 'wrong'"
              name="alertCircle"
              class="inline-pill-icon"
            />
            <span v-else class="inline-pill-dot" aria-hidden="true" />
            <span>第 {{ idx + 1 }} 题</span>
          </button>
        </div>
        <button
          type="button"
          class="town-secondary inline-question-next"
          :disabled="safeQuestionIndex >= page.questions.length - 1"
          aria-label="下一题"
          @click="selectQuestionIndex(safeQuestionIndex + 1)"
        >
          下一题 →
        </button>
      </nav>
    </header>

    <div v-if="activeQuestion" class="inline-question-stage">
      <article
        :key="`${chapterKeyPart()}:${activeQuestion.id}`"
        ref="activeQuestionEl"
        class="inline-question-item"
        :class="{ 'is-focused-target': highlightedQuestionId === activeQuestion.id }"
        :data-question-id="activeQuestion.id"
        :data-focused-question="highlightedQuestionId === activeQuestion.id ? 'true' : undefined"
        :aria-labelledby="headingId(activeQuestion.id)"
      >
        <div class="inline-question-top">
          <span class="inline-question-kind">{{ kindLabels[activeQuestion.kind] }}</span>
          <span v-if="page.questions.length > 1" class="inline-question-step">
            第 {{ safeQuestionIndex + 1 }} / {{ page.questions.length }} 题
          </span>
          <span
            v-if="activeQuestion.latest_attempt"
            class="inline-question-status"
            :data-status="isAttemptCorrect(activeQuestion) ? 'accepted' : 'wrong_answer'"
          >
            <GameIcon :name="isAttemptCorrect(activeQuestion) ? 'check' : 'circleX'" />
            <span>{{ isAttemptCorrect(activeQuestion) ? "已答对" : "待重做" }}</span>
          </span>
        </div>

        <h4
          :id="headingId(activeQuestion.id)"
          class="inline-question-heading"
          tabindex="-1"
        >
          {{ safeQuestionIndex + 1 }}. {{ activeQuestion.title }}
        </h4>

        <p v-if="displayPrompt(activeQuestion)" class="inline-question-prompt">
          {{ displayPrompt(activeQuestion) }}
        </p>

        <ChoiceAnswer
          v-if="activeQuestion.kind === 'single_choice' || activeQuestion.kind === 'boolean'"
          :question="toQuestionShape(activeQuestion)"
          :answer="draftAnswer(activeQuestion)"
          :disabled="isSubmitting(activeQuestion)"
          :heading-id="headingId(activeQuestion.id)"
          @update:answer="updateAnswer(activeQuestion, $event)"
        />
        <MultipleChoiceAnswer
          v-else-if="activeQuestion.kind === 'multiple_choice'"
          :question="toQuestionShape(activeQuestion)"
          :answer="draftAnswer(activeQuestion)"
          :disabled="isSubmitting(activeQuestion)"
          :heading-id="headingId(activeQuestion.id)"
          @update:answer="updateAnswer(activeQuestion, $event)"
        />
        <FillAnswer
          v-else
          :question="toQuestionShape(activeQuestion)"
          :answer="draftAnswer(activeQuestion)"
          :disabled="isSubmitting(activeQuestion)"
          @update:answer="updateAnswer(activeQuestion, $event)"
        />

        <div v-if="activeQuestion.hints?.length" class="question-hints">
          <details
            v-for="(hint, hintIdx) in activeQuestion.hints"
            :key="hintIdx"
            class="question-hint"
          >
            <summary>
              <GameIcon name="hint" class="hint-bulb" />
              <span>{{ activeQuestion.hints.length === 1 ? "查看提示" : `提示 ${hintIdx + 1}` }}</span>
              <GameIcon name="chevronDown" class="hint-chevron" />
            </summary>
            <p class="question-hint-body">{{ hint }}</p>
          </details>
        </div>

        <div class="inline-question-submit-bar">
          <button
            type="button"
            class="primary"
            :disabled="isSubmitting(activeQuestion) || !canSubmit(activeQuestion)"
            @click="submitQuestion(activeQuestion)"
          >
            {{
              isSubmitting(activeQuestion)
                ? "等待判定…"
                : questionError(activeQuestion)
                  ? "重试提交"
                  : activeQuestion.latest_attempt
                    ? "重新提交"
                    : "提交本题"
            }}
          </button>
          <button
            v-if="hasNextQuestion"
            type="button"
            class="town-secondary inline-submit-next-btn"
            @click="selectQuestionIndex(safeQuestionIndex + 1)"
          >
            下一题 →
          </button>
          <button v-if="!activeQuestion.latest_attempt" type="button" class="town-secondary inline-action-ask"
            @click="emitAskAssistant(activeQuestion)">
            <GameIcon name="message" />问 AI 助教
          </button>
        </div>

        <p
          v-if="questionError(activeQuestion)"
          class="inline-question-error"
          role="alert"
        >
          {{ questionError(activeQuestion) }}
        </p>

        <div
          v-if="activeQuestion.latest_attempt"
          class="inline-question-feedback"
          :data-status="isAttemptCorrect(activeQuestion) ? 'accepted' : 'wrong_answer'"
        >
          <div class="inline-feedback-head">
            <GameIcon
              :name="isAttemptCorrect(activeQuestion) ? 'check' : 'circleX'"
              class="inline-result-icon"
            />
            <strong role="status">
              {{ isAttemptCorrect(activeQuestion) ? "回答正确" : "回答错误" }}
            </strong>
            <span v-if="attemptDetail(activeQuestion)" class="inline-feedback-detail">
              {{ attemptDetail(activeQuestion) }}
            </span>
          </div>

          <div
            v-if="activeQuestion.latest_attempt.feedback?.explanation"
            class="inline-feedback-explanation"
          >
            <h4>解析</h4>
            <p>{{ activeQuestion.latest_attempt.feedback.explanation }}</p>
          </div>

          <div class="inline-wrong-actions">
            <button v-if="!isAttemptCorrect(activeQuestion)"
              type="button"
              class="town-secondary inline-action-review"
              @click="emitReviewSlide(activeQuestion)"
            >
              <GameIcon name="book" />
              <span>回看对应知识点 PPT（第 {{ targetReviewPage }} 页）</span>
            </button>
            <button
              type="button"
              class="town-secondary inline-action-ask"
              @click="emitAskAssistant(activeQuestion)"
            >
              <GameIcon name="message" />
              <span>问 AI 助教</span>
            </button>
          </div>
        </div>
      </article>
    </div>

    <footer v-if="!embedded" class="inline-exercise-footer">
      <template v-if="page.progress.completed">
        <button
          v-if="hasNext !== false"
          type="button"
          class="primary inline-continue-next"
          @click="emit('continueNext')"
        >
          继续学习下一页 →
        </button>
        <span v-else class="inline-complete-end">
          <GameIcon name="check" />
          <span>已完成本节随堂练习</span>
        </span>
      </template>
      <template v-else>
        <button
          v-if="hasNext !== false"
          type="button"
          class="town-secondary inline-skip-next"
          @click="emit('skipNext')"
        >
          暂不作答，继续下一页
        </button>
      </template>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import {
  questionKindLabels,
  questionType,
  type AnswerValue,
} from "../../../../shared/questions";
import GameIcon from "../../shared/GameIcon.vue";
import type { Question } from "../../shared/types";
import { useLessonReader } from "./lessonReader";
import { useUiPreferences } from "../../shared/uiPreferences";
import { randomUUID } from "../../shared/uuid";
import ChoiceAnswer from "../practice/questions/ChoiceAnswer.vue";
import FillAnswer from "../practice/questions/FillAnswer.vue";
import MultipleChoiceAnswer from "../practice/questions/MultipleChoiceAnswer.vue";
import "../practice/practiceUi.css";
import "./inlineExerciseUi.css";
import {
  submitInsertedPageAnswer,
  type StudentInlineQuestion,
  type StudentInsertedPage,
  type SubmitInsertedPageResult,
} from "./insertedPagesApi";

export interface InlineDraftRecord {
  answer: AnswerValue;
  idempotencyKey: string;
}

const props = withDefaults(
  defineProps<{
    materialId: number;
    classroomId: number | null;
    chapterId?: number | null;
    page: StudentInsertedPage;
    knowledgePointTitle?: string | null;
    hasNext?: boolean;
    draftCache?: Map<string, InlineDraftRecord>;
    storageKeyPrefix?: string;
    canPersistDraft?: () => boolean;
    embedded?: boolean;
    focusQuestionId?: string | null;
    focusQuestionSeq?: number;
    commitResult?: (
      pageId: number,
      questionId: string,
      result: SubmitInsertedPageResult,
      chapterId?: number | null,
    ) => void;
  }>(),
  {
    chapterId: null,
    knowledgePointTitle: null,
    hasNext: true,
    draftCache: undefined,
    storageKeyPrefix: undefined,
    canPersistDraft: undefined,
    focusQuestionId: null,
    focusQuestionSeq: 0,
    commitResult: undefined,
  },
);

const emit = defineEmits<{
  submitted: [
    pageId: number,
    questionId: string,
    result: SubmitInsertedPageResult,
    chapterId?: number | null,
  ];
  continueNext: [];
  skipNext: [];
  reviewSlide: [
    payload: {
      pageId: number;
      pageTitle: string;
      questionId: string;
      targetPageNo: number;
      knowledgePointTitle: string | null;
    },
  ];
  askAssistant: [
    payload: {
      pageId: number;
      questionId: string;
      questionTitle: string;
      targetPageNo: number;
      number: number;
      answer: AnswerValue;
      correct?: boolean;
      attemptId?: string;
    },
  ];
  activeQuestionPageChange: [pageNo: number];
}>();

const kindLabels = questionKindLabels;
const preferences = useUiPreferences();
const cardRoot = ref<HTMLElement>();
const activeQuestionEl = ref<HTMLElement>();
const pillButtons = ref<HTMLButtonElement[]>([]);
const reader = useLessonReader();
function startingQuestion() {
  const questions = props.page.questions;
  const saved = reader?.questionIndices.get(props.page.id);
  if (saved !== undefined && saved < questions.length) return saved;
  if (!props.embedded) return 0;
  const wrong = questions.findIndex(q => q.latest_attempt && !isAttemptCorrect(q));
  return wrong >= 0 ? wrong : Math.max(0, questions.findIndex(q => !q.latest_attempt));
}
const activeQuestionIndex = ref(startingQuestion());
watch([() => props.page.id, activeQuestionIndex], ([id, index]) => {
  reader?.questionIndices.set(id, index);
}, { immediate: true });
const highlightedQuestionId = ref<string | null>(null);
const localDrafts = ref<Record<string, AnswerValue>>({});
const localKeys = ref<Record<string, string>>({});
const submitting = ref<Record<string, boolean>>({});
const errors = ref<Record<string, string>>({});
let unmounted = false;
let navigationSeq = 0;
let autoAdvanceTimer: ReturnType<typeof setTimeout> | undefined;

function clearAutoAdvanceTimer() {
  if (autoAdvanceTimer !== undefined) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = undefined;
  }
}

onBeforeUnmount(() => {
  unmounted = true;
  clearAutoAdvanceTimer();
});

const safeQuestionIndex = computed(() => {
  const total = props.page.questions.length;
  if (total <= 0) return 0;
  return Math.min(Math.max(0, activeQuestionIndex.value), total - 1);
});

const hasNextQuestion = computed(
  () => safeQuestionIndex.value < props.page.questions.length - 1,
);

const activeQuestion = computed<StudentInlineQuestion | null>(
  () => props.page.questions[safeQuestionIndex.value] ?? null,
);

const resolvedKpTitle = computed(
  () => props.page.knowledge_point_title || props.knowledgePointTitle || null,
);
function resolveQuestionReviewPage(
  question: StudentInlineQuestion | null | undefined,
): number {
  const qPage = question?.source_page_no;
  if (typeof qPage === "number" && Number.isInteger(qPage) && qPage >= 1) {
    return qPage;
  }
  return props.page.review_page_no ?? props.page.after_page_no;
}
const targetReviewPage = computed(() =>
  resolveQuestionReviewPage(activeQuestion.value),
);
watch(
  targetReviewPage,
  (nextPageNo) => {
    emit("activeQuestionPageChange", nextPageNo);
  },
  { immediate: true },
);

function selectQuestionIndex(nextIdx: number) {
  clearAutoAdvanceTimer();
  const total = props.page.questions.length;
  if (nextIdx < 0 || nextIdx >= total) return;
  navigationSeq += 1;
  activeQuestionIndex.value = nextIdx;
  if (
    highlightedQuestionId.value &&
    props.page.questions[nextIdx]?.id !== highlightedQuestionId.value
  ) {
    highlightedQuestionId.value = null;
  }
}

async function onPillKeydown(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const total = props.page.questions.length;
  if (total <= 1) return;
  event.preventDefault();
  const targetEl = (
    event.target as HTMLElement | null
  )?.closest<HTMLButtonElement>(".inline-question-pill");
  const domIdx = targetEl ? Number(targetEl.dataset.pillIndex) : NaN;
  const base =
    Number.isInteger(domIdx) && domIdx >= 0 && domIdx < total
      ? domIdx
      : safeQuestionIndex.value;
  let next = base;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = total - 1;
  else if (event.key === "ArrowRight") next = (base + 1) % total;
  else next = (base - 1 + total) % total;
  selectQuestionIndex(next);
  await nextTick();
  const buttons = cardRoot.value
    ? Array.from(
        cardRoot.value.querySelectorAll<HTMLButtonElement>(
          ".inline-question-pill",
        ),
      )
    : pillButtons.value;
  buttons[next]?.focus();
}

function questionPillState(
  question: StudentInlineQuestion,
): "correct" | "wrong" | "draft" | "unanswered" {
  if (question.latest_attempt) {
    return isAttemptCorrect(question) ? "correct" : "wrong";
  }
  return canSubmit(question) ? "draft" : "unanswered";
}

function questionPillStateLabel(question: StudentInlineQuestion): string {
  const state = questionPillState(question);
  if (state === "correct") return "已答对";
  if (state === "wrong") return "待重做";
  if (state === "draft") return "已填写待提交";
  return "未作答";
}

function chapterKeyPart(chapterId: number | null | undefined = props.chapterId) {
  return typeof chapterId === "number" && Number.isInteger(chapterId) && chapterId > 0
    ? String(chapterId)
    : "none";
}

function stateKey(
  pageId: number,
  questionId: string,
  chapterId: number | null | undefined = props.chapterId,
) {
  return `${chapterKeyPart(chapterId)}:${pageId}:${questionId}`;
}

function draftStorageKey(
  pageId: number,
  chapterId: number | null | undefined = props.chapterId,
) {
  return props.storageKeyPrefix
    ? `${props.storageKeyPrefix}:draft:${chapterKeyPart(chapterId)}:${pageId}`
    : "";
}

function readPersistedPageDrafts(
  pageId: number,
  chapterId: number | null | undefined = props.chapterId,
): Record<string, { answer: unknown; idempotencyKey?: string }> {
  const storageKey = draftStorageKey(pageId, chapterId);
  if (!storageKey) return {};
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<
      string,
      { answer: unknown; idempotencyKey?: string }
    >;
  } catch {
    return {};
  }
}

function writePersistedQuestionDraft(
  pageId: number,
  questionId: string,
  record: InlineDraftRecord,
  chapterId: number | null | undefined = props.chapterId,
) {
  const storageKey = draftStorageKey(pageId, chapterId);
  if (!storageKey || (props.canPersistDraft && !props.canPersistDraft())) {
    return;
  }
  try {
    const existing = readPersistedPageDrafts(pageId, chapterId);
    existing[questionId] = {
      answer: record.answer,
      idempotencyKey: record.idempotencyKey,
    };
    sessionStorage.setItem(storageKey, JSON.stringify(existing));
  } catch {
    // Ignore quota or storage restriction failures.
  }
}

function clearPersistedQuestionDraft(
  pageId: number,
  questionId: string,
  expectedIdempotencyKey: string,
  chapterId: number | null | undefined = props.chapterId,
) {
  const storageKey = draftStorageKey(pageId, chapterId);
  if (!storageKey || (props.canPersistDraft && !props.canPersistDraft())) {
    return;
  }
  try {
    const existing = readPersistedPageDrafts(pageId, chapterId);
    const saved = existing[questionId];
    if (!saved || saved.idempotencyKey !== expectedIdempotencyKey) return;
    delete existing[questionId];
    if (Object.keys(existing).length === 0) {
      sessionStorage.removeItem(storageKey);
    } else {
      sessionStorage.setItem(storageKey, JSON.stringify(existing));
    }
  } catch {
    // Ignore storage errors.
  }
}

function syncDraftsFromPage(
  page: StudentInsertedPage,
  chapterId: number | null | undefined = props.chapterId,
) {
  const persisted = readPersistedPageDrafts(page.id, chapterId);
  for (const q of page.questions) {
    const key = stateKey(page.id, q.id, chapterId);
    const cached = props.draftCache?.get(key);
    if (cached) {
      localDrafts.value[key] = cached.answer;
      localKeys.value[key] = cached.idempotencyKey;
      continue;
    }
    const saved = persisted[q.id];
    if (saved) {
      const restored = questionType(q.kind).restore(saved.answer);
      const restoredKey =
        typeof saved.idempotencyKey === "string" && saved.idempotencyKey
          ? saved.idempotencyKey
          : randomUUID();
      localDrafts.value[key] = restored;
      localKeys.value[key] = restoredKey;
      props.draftCache?.set(key, {
        answer: restored,
        idempotencyKey: restoredKey,
      });
      continue;
    }
    if (localDrafts.value[key] === undefined) {
      const restored = questionType(q.kind).restore(q.latest_attempt?.answer);
      localDrafts.value[key] = restored;
      const generatedKey = randomUUID();
      localKeys.value[key] = generatedKey;
      props.draftCache?.set(key, {
        answer: restored,
        idempotencyKey: generatedKey,
      });
    }
  }
}

watch(
  () => preferences.autoAdvancePractice,
  (enabled) => {
    if (!enabled) clearAutoAdvanceTimer();
  },
);

watch(
  () => props.materialId,
  () => {
    navigationSeq += 1;
    clearAutoAdvanceTimer();
    localDrafts.value = {};
    localKeys.value = {};
    submitting.value = {};
    errors.value = {};
    activeQuestionIndex.value = 0;
    highlightedQuestionId.value = null;
  },
);

watch(
  [() => props.page, () => props.chapterId],
  ([nextPage, nextChapterId], [prevPage, prevChapterId] = [undefined, undefined]) => {
    const pageChanged = Boolean(prevPage && prevPage.id !== nextPage.id);
    const chapterChanged =
      prevChapterId !== undefined && prevChapterId !== nextChapterId;
    if (pageChanged || chapterChanged) {
      navigationSeq += 1;
      clearAutoAdvanceTimer();
      if (!props.focusQuestionId) {
        activeQuestionIndex.value = startingQuestion();
        highlightedQuestionId.value = null;
      }
    } else if (activeQuestionIndex.value >= nextPage.questions.length) {
      activeQuestionIndex.value = Math.max(0, nextPage.questions.length - 1);
    }
    syncDraftsFromPage(nextPage, nextChapterId);
  },
  { immediate: true },
);

watch(
  [() => props.focusQuestionId, () => props.focusQuestionSeq, () => props.page.id],
  async ([targetQuestionId]) => {
    if (!targetQuestionId) return;
    clearAutoAdvanceTimer();
    const targetIdx = props.page.questions.findIndex(
      (q) => q.id === targetQuestionId,
    );
    if (targetIdx < 0) return;
    navigationSeq += 1;
    activeQuestionIndex.value = targetIdx;
    highlightedQuestionId.value = targetQuestionId;
    await nextTick();
    if (unmounted || !cardRoot.value) return;
    const article =
      activeQuestionEl.value ??
      Array.from(
        cardRoot.value.querySelectorAll<HTMLElement>("[data-question-id]"),
      ).find((el) => el.dataset.questionId === targetQuestionId);
    if (!article) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === "true" ||
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    // The document stream positions the whole exercise, including its header.
    // A second scroll here would select the preceding slide in the outline.
    if (!props.embedded) {
      article.scrollIntoView?.({
        block: "center",
        behavior: reducedMotion ? "auto" : "smooth",
      });
    }
    const focusTarget =
      article.querySelector<HTMLElement>("input:checked:not(:disabled)") ??
      article.querySelector<HTMLElement>(
        "input:not(:disabled), textarea:not(:disabled)",
      ) ??
      article.querySelector<HTMLElement>(".inline-question-heading");
    focusTarget?.focus({ preventScroll: true });
  },
  { immediate: true },
);

function headingId(questionId: string) {
  return `inline-exercise-${chapterKeyPart()}-${props.page.id}-q-${questionId}`;
}

function isSubmitting(question: StudentInlineQuestion): boolean {
  return Boolean(submitting.value[stateKey(props.page.id, question.id)]);
}

function questionError(question: StudentInlineQuestion): string {
  return errors.value[stateKey(props.page.id, question.id)] ?? "";
}

function toQuestionShape(question: StudentInlineQuestion): Question {
  return {
    id: `inline-${chapterKeyPart()}-${props.page.id}-${question.id}`,
    title: question.title,
    kind: question.kind,
    prompt: question.prompt,
    options: question.options,
    hints: question.hints,
    samples: [],
  };
}

function displayPrompt(question: StudentInlineQuestion): string {
  const prompt = question.prompt.trim();
  const title = question.title.trim();
  if (!prompt || prompt === title) return "";
  if (title && prompt.startsWith(title)) {
    const rest = prompt.slice(title.length);
    if (rest.startsWith("\n") || rest.startsWith("\r\n")) {
      return rest.replace(/^\r?\n+/, "");
    }
  }
  return prompt;
}

function draftAnswer(question: StudentInlineQuestion): AnswerValue {
  const key = stateKey(props.page.id, question.id);
  if (localDrafts.value[key] !== undefined) {
    return localDrafts.value[key]!;
  }
  return questionType(question.kind).restore(question.latest_attempt?.answer);
}

function updateAnswer(question: StudentInlineQuestion, value: AnswerValue) {
  clearAutoAdvanceTimer();
  const pageId = props.page.id;
  const chapterId = props.chapterId;
  const key = stateKey(pageId, question.id, chapterId);
  localDrafts.value[key] = value;
  const freshKey = randomUUID();
  localKeys.value[key] = freshKey;
  errors.value[key] = "";
  const record: InlineDraftRecord = {
    answer: value,
    idempotencyKey: freshKey,
  };
  props.draftCache?.set(key, record);
  writePersistedQuestionDraft(pageId, question.id, record, chapterId);
}

function canSubmit(question: StudentInlineQuestion): boolean {
  const answer = draftAnswer(question);
  return questionType(question.kind).complete({ answer, code: "" }, question);
}

function isAttemptCorrect(question: StudentInlineQuestion): boolean {
  const attempt = question.latest_attempt;
  if (!attempt) return false;
  if (attempt.status === "accepted") return true;
  if (attempt.status === "wrong_answer") return false;
  return Boolean(attempt.is_correct);
}

function attemptDetail(question: StudentInlineQuestion): string {
  const detail = question.latest_attempt?.feedback?.detail?.trim() ?? "";
  if (!detail) return "";
  const label = isAttemptCorrect(question) ? "回答正确" : "回答错误";
  return detail === label ? "" : detail;
}

async function submitQuestion(question: StudentInlineQuestion) {
  const targetMaterialId = props.materialId;
  const targetChapterId = props.chapterId;
  const targetPageId = props.page.id;
  const targetQuestionId = question.id;
  const key = stateKey(targetPageId, targetQuestionId, targetChapterId);

  if (
    submitting.value[key] ||
    !canSubmit(question) ||
    props.classroomId === null ||
    targetChapterId === null ||
    targetChapterId === undefined
  ) {
    return;
  }
  clearAutoAdvanceTimer();
  const submittedNavSeq = navigationSeq;
  const currentAnswer = draftAnswer(question);
  const serialized = questionType(question.kind).serialize(currentAnswer);
  if (
    typeof serialized !== "string" &&
    typeof serialized !== "boolean" &&
    !Array.isArray(serialized)
  ) {
    return;
  }
  const idempotencyKey = localKeys.value[key] || randomUUID();
  localKeys.value[key] = idempotencyKey;
  props.draftCache?.set(key, {
    answer: currentAnswer,
    idempotencyKey,
  });

  submitting.value[key] = true;
  errors.value[key] = "";
  try {
    const result = await submitInsertedPageAnswer(
      targetMaterialId,
      targetPageId,
      {
        classroom_id: props.classroomId,
        chapter_id: targetChapterId,
        question_id: targetQuestionId,
        answer: serialized,
        idempotency_key: idempotencyKey,
      },
    );
    if (
      (props.materialId !== targetMaterialId || props.chapterId !== targetChapterId) &&
      !unmounted
    ) {
      if (result.attempt.is_correct) {
        clearPersistedQuestionDraft(
          targetPageId,
          targetQuestionId,
          idempotencyKey,
          targetChapterId,
        );
      }
      return;
    }
    const receiptPageId = result.attempt.inserted_page_id ?? targetPageId;
    if (receiptPageId !== targetPageId) {
      errors.value[key] = "提交回执与当前练习页不一致，请重试";
      return;
    }
    if (result.attempt.is_correct) {
      clearPersistedQuestionDraft(
        targetPageId,
        targetQuestionId,
        idempotencyKey,
        targetChapterId,
      );
    }
    const normalizedResult: SubmitInsertedPageResult = {
      ...result,
      attempt: {
        ...result.attempt,
        inserted_page_id: receiptPageId,
        question_id: result.attempt.question_id ?? targetQuestionId,
      },
    };
    if (!unmounted) {
      emit(
        "submitted",
        targetPageId,
        targetQuestionId,
        normalizedResult,
        targetChapterId,
      );
      if (
        normalizedResult.attempt.is_correct === true &&
        preferences.autoAdvancePractice &&
        navigationSeq === submittedNavSeq &&
        props.chapterId === targetChapterId &&
        props.page.id === targetPageId &&
        activeQuestion.value?.id === targetQuestionId
      ) {
        const currentIdx = props.page.questions.findIndex(
          (q) => q.id === targetQuestionId,
        );
        if (currentIdx >= 0 && currentIdx < props.page.questions.length - 1) {
          clearAutoAdvanceTimer();
          autoAdvanceTimer = setTimeout(() => {
            autoAdvanceTimer = undefined;
            if (
              unmounted ||
              !preferences.autoAdvancePractice ||
              navigationSeq !== submittedNavSeq ||
              props.chapterId !== targetChapterId ||
              props.page.id !== targetPageId ||
              activeQuestion.value?.id !== targetQuestionId
            ) {
              return;
            }
            const idx = props.page.questions.findIndex(
              (q) => q.id === targetQuestionId,
            );
            if (idx >= 0 && idx < props.page.questions.length - 1) {
              selectQuestionIndex(idx + 1);
            }
          }, 650);
        }
      }
    } else {
      props.commitResult?.(
        targetPageId,
        targetQuestionId,
        normalizedResult,
        targetChapterId,
      );
    }
  } catch (cause) {
    if (!unmounted && props.materialId === targetMaterialId) {
      errors.value[key] =
        cause instanceof Error ? cause.message : "提交失败，请重试";
    }
  } finally {
    if (!unmounted && props.materialId === targetMaterialId) {
      submitting.value[key] = false;
    }
  }
}

function emitReviewSlide(question: StudentInlineQuestion) {
  emit("reviewSlide", {
    pageId: props.page.id,
    pageTitle: props.page.title || "随堂练习",
    questionId: question.id,
    targetPageNo: resolveQuestionReviewPage(question),
    knowledgePointTitle: resolvedKpTitle.value,
  });
}

function emitAskAssistant(question: StudentInlineQuestion) {
  emit("askAssistant", {
    pageId: props.page.id,
    questionId: question.id,
    questionTitle: question.title,
    targetPageNo: resolveQuestionReviewPage(question),
    number: safeQuestionIndex.value + 1,
    answer: question.latest_attempt?.answer ?? null,
    attemptId: question.latest_attempt?.id,
    correct: question.latest_attempt ? isAttemptCorrect(question) : undefined,
  });
}
</script>
