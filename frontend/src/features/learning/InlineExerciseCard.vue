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
        <span v-if="page.required" class="inline-exercise-required-badge">必答</span>
        <span class="inline-exercise-progress-pill" aria-live="polite">
          <span>{{ page.progress.answered_questions }} / {{ page.progress.total_questions }} 题已完成</span>
          <span v-if="page.progress.completed && page.progress.all_correct" class="inline-exercise-all-correct">
            <GameIcon name="check" />
            <span>全部答对</span>
          </span>
        </span>
      </div>
      <div class="inline-exercise-title-row">
        <h3>{{ page.title || "随堂巩固练习" }}</h3>
      </div>
    </header>

    <div
      v-if="gateBlocked && page.required && !page.progress.completed"
      class="inline-exercise-gate-notice"
      role="alert"
    >
      <GameIcon name="alertCircle" />
      <span>本页为必答随堂练习，请完成所有题目提交后继续学习下一页</span>
    </div>

    <div class="inline-question-list">
      <article
        v-for="(question, index) in page.questions"
        :key="question.id"
        class="inline-question-item"
        :class="{ 'is-focused-target': highlightedQuestionId === question.id }"
        :data-question-id="question.id"
        :data-focused-question="highlightedQuestionId === question.id ? 'true' : undefined"
        :aria-labelledby="headingId(question.id)"
      >
        <div class="inline-question-top">
          <span class="inline-question-kind">{{ kindLabels[question.kind] }}</span>
          <span
            v-if="question.latest_attempt"
            class="inline-question-status"
            :data-status="isAttemptCorrect(question) ? 'accepted' : 'wrong_answer'"
          >
            <GameIcon :name="isAttemptCorrect(question) ? 'check' : 'circleX'" />
            <span>{{ isAttemptCorrect(question) ? "已答对" : "待重做" }}</span>
          </span>
        </div>

        <h4 :id="headingId(question.id)" class="inline-question-heading" tabindex="-1">
          {{ index + 1 }}. {{ question.title }}
        </h4>

        <p v-if="displayPrompt(question)" class="inline-question-prompt">
          {{ displayPrompt(question) }}
        </p>

        <ChoiceAnswer
          v-if="question.kind === 'single_choice' || question.kind === 'boolean'"
          :question="toQuestionShape(question)"
          :answer="draftAnswer(question)"
          :disabled="isSubmitting(question)"
          :heading-id="headingId(question.id)"
          @update:answer="updateAnswer(question, $event)"
        />
        <MultipleChoiceAnswer
          v-else-if="question.kind === 'multiple_choice'"
          :question="toQuestionShape(question)"
          :answer="draftAnswer(question)"
          :disabled="isSubmitting(question)"
          :heading-id="headingId(question.id)"
          @update:answer="updateAnswer(question, $event)"
        />
        <FillAnswer
          v-else
          :question="toQuestionShape(question)"
          :answer="draftAnswer(question)"
          :disabled="isSubmitting(question)"
          @update:answer="updateAnswer(question, $event)"
        />

        <div v-if="question.hints?.length" class="question-hints">
          <details v-for="(hint, hintIdx) in question.hints" :key="hintIdx" class="question-hint">
            <summary>
              <GameIcon name="hint" class="hint-bulb" />
              <span>{{ question.hints.length === 1 ? "查看提示" : `提示 ${hintIdx + 1}` }}</span>
              <GameIcon name="chevronDown" class="hint-chevron" />
            </summary>
            <p class="question-hint-body">{{ hint }}</p>
          </details>
        </div>

        <div class="inline-question-submit-bar">
          <button
            type="button"
            class="primary"
            :disabled="isSubmitting(question) || !canSubmit(question)"
            @click="submitQuestion(question)"
          >
            {{
              isSubmitting(question)
                ? "等待判定…"
                : questionError(question)
                  ? "重试提交"
                  : question.latest_attempt
                    ? "重新提交"
                    : "提交本题"
            }}
          </button>
        </div>

        <p v-if="questionError(question)" class="inline-question-error" role="alert">
          {{ questionError(question) }}
        </p>

        <div
          v-if="question.latest_attempt"
          class="inline-question-feedback"
          :data-status="isAttemptCorrect(question) ? 'accepted' : 'wrong_answer'"
        >
          <div class="inline-feedback-head">
            <GameIcon
              :name="isAttemptCorrect(question) ? 'check' : 'circleX'"
              class="inline-result-icon"
            />
            <strong role="status">
              {{ isAttemptCorrect(question) ? "回答正确" : "回答错误" }}
            </strong>
            <span v-if="attemptDetail(question)" class="inline-feedback-detail">
              {{ attemptDetail(question) }}
            </span>
          </div>

          <div
            v-if="question.latest_attempt.feedback?.explanation"
            class="inline-feedback-explanation"
          >
            <h4>解析</h4>
            <p>{{ question.latest_attempt.feedback.explanation }}</p>
          </div>

          <div v-if="!isAttemptCorrect(question)" class="inline-wrong-actions">
            <button
              type="button"
              class="town-secondary inline-action-review"
              @click="emitReviewSlide(question)"
            >
              <GameIcon name="book" />
              <span>回看对应知识点 PPT（第 {{ targetReviewPage }} 页）</span>
            </button>
            <button
              type="button"
              class="town-secondary inline-action-ask"
              @click="emitAskAssistant(question)"
            >
              <GameIcon name="message" />
              <span>有疑问？向助教提问</span>
            </button>
          </div>
        </div>
      </article>
    </div>

    <footer class="inline-exercise-footer">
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
      <template v-else-if="!page.required">
        <button
          v-if="hasNext !== false"
          type="button"
          class="town-secondary inline-skip-next"
          @click="emit('skipNext')"
        >
          暂不作答，继续下一页
        </button>
      </template>
      <span v-else class="inline-required-footer-hint">
        请先完成本页全部必答题提交，随后继续下一页
      </span>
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
    page: StudentInsertedPage;
    knowledgePointTitle?: string | null;
    gateBlocked?: boolean;
    hasNext?: boolean;
    draftCache?: Map<string, InlineDraftRecord>;
    storageKeyPrefix?: string;
    canPersistDraft?: () => boolean;
    focusQuestionId?: string | null;
    focusQuestionSeq?: number;
    commitResult?: (
      pageId: number,
      questionId: string,
      result: SubmitInsertedPageResult,
    ) => void;
  }>(),
  {
    knowledgePointTitle: null,
    gateBlocked: false,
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
      knowledgePointTitle: string | null;
      answer: AnswerValue;
    },
  ];
}>();

const kindLabels = questionKindLabels;
const cardRoot = ref<HTMLElement>();
const highlightedQuestionId = ref<string | null>(null);
const localDrafts = ref<Record<string, AnswerValue>>({});
const localKeys = ref<Record<string, string>>({});
const submitting = ref<Record<string, boolean>>({});
const errors = ref<Record<string, string>>({});
let unmounted = false;

onBeforeUnmount(() => {
  unmounted = true;
});

const resolvedKpTitle = computed(
  () => props.page.knowledge_point_title || props.knowledgePointTitle || null,
);
const targetReviewPage = computed(
  () => props.page.review_page_no ?? props.page.after_page_no,
);

function stateKey(pageId: number, questionId: string) {
  return `${pageId}:${questionId}`;
}

function draftStorageKey(pageId: number) {
  return props.storageKeyPrefix
    ? `${props.storageKeyPrefix}:draft:${pageId}`
    : "";
}

function readPersistedPageDrafts(
  pageId: number,
): Record<string, { answer: unknown; idempotencyKey?: string }> {
  const storageKey = draftStorageKey(pageId);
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
) {
  const storageKey = draftStorageKey(pageId);
  if (!storageKey || (props.canPersistDraft && !props.canPersistDraft())) {
    return;
  }
  try {
    const existing = readPersistedPageDrafts(pageId);
    existing[questionId] = {
      answer: record.answer,
      idempotencyKey: record.idempotencyKey,
    };
    sessionStorage.setItem(storageKey, JSON.stringify(existing));
  } catch {
    // Ignore quota or storage restriction failures.
  }
}

function clearPersistedQuestionDraft(pageId: number, questionId: string) {
  const storageKey = draftStorageKey(pageId);
  if (!storageKey || (props.canPersistDraft && !props.canPersistDraft())) {
    return;
  }
  try {
    const existing = readPersistedPageDrafts(pageId);
    if (!(questionId in existing)) return;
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

function syncDraftsFromPage(page: StudentInsertedPage) {
  const persisted = readPersistedPageDrafts(page.id);
  for (const q of page.questions) {
    const key = stateKey(page.id, q.id);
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
  () => props.materialId,
  () => {
    localDrafts.value = {};
    localKeys.value = {};
    submitting.value = {};
    errors.value = {};
    highlightedQuestionId.value = null;
  },
);

watch(
  () => props.page,
  (nextPage, prevPage) => {
    if (prevPage && prevPage.id !== nextPage.id && !props.focusQuestionId) {
      highlightedQuestionId.value = null;
    }
    syncDraftsFromPage(nextPage);
  },
  { immediate: true },
);

watch(
  [() => props.focusQuestionId, () => props.focusQuestionSeq, () => props.page.id],
  async ([targetQuestionId]) => {
    if (
      !targetQuestionId ||
      !props.page.questions.some((q) => q.id === targetQuestionId)
    ) {
      return;
    }
    highlightedQuestionId.value = targetQuestionId;
    await nextTick();
    if (unmounted || !cardRoot.value) return;
    const article = Array.from(
      cardRoot.value.querySelectorAll<HTMLElement>("[data-question-id]"),
    ).find((el) => el.dataset.questionId === targetQuestionId);
    if (!article) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === "true" ||
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    article.scrollIntoView?.({
      block: "center",
      behavior: reducedMotion ? "auto" : "smooth",
    });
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
  return `inline-exercise-${props.page.id}-q-${questionId}`;
}

function isSubmitting(question: StudentInlineQuestion): boolean {
  return Boolean(submitting.value[stateKey(props.page.id, question.id)]);
}

function questionError(question: StudentInlineQuestion): string {
  return errors.value[stateKey(props.page.id, question.id)] ?? "";
}

function toQuestionShape(question: StudentInlineQuestion): Question {
  return {
    id: `inline-${props.page.id}-${question.id}`,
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
  const pageId = props.page.id;
  const key = stateKey(pageId, question.id);
  localDrafts.value[key] = value;
  const freshKey = randomUUID();
  localKeys.value[key] = freshKey;
  errors.value[key] = "";
  const record: InlineDraftRecord = {
    answer: value,
    idempotencyKey: freshKey,
  };
  props.draftCache?.set(key, record);
  writePersistedQuestionDraft(pageId, question.id, record);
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
  const targetPageId = props.page.id;
  const targetQuestionId = question.id;
  const key = stateKey(targetPageId, targetQuestionId);

  if (
    submitting.value[key] ||
    !canSubmit(question) ||
    props.classroomId === null
  ) {
    return;
  }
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
  const submittedSnapshot = JSON.stringify(currentAnswer);

  submitting.value[key] = true;
  errors.value[key] = "";
  try {
    const result = await submitInsertedPageAnswer(
      targetMaterialId,
      targetPageId,
      {
        classroom_id: props.classroomId,
        question_id: targetQuestionId,
        answer: serialized,
        idempotency_key: idempotencyKey,
      },
    );
    if (props.materialId !== targetMaterialId && !unmounted) return;
    const receiptPageId = result.attempt.inserted_page_id ?? targetPageId;
    if (receiptPageId !== targetPageId) {
      errors.value[key] = "提交回执与当前练习页不一致，请重试";
      return;
    }
    if (JSON.stringify(localDrafts.value[key]) === submittedSnapshot) {
      clearPersistedQuestionDraft(targetPageId, targetQuestionId);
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
      emit("submitted", targetPageId, targetQuestionId, normalizedResult);
    } else {
      props.commitResult?.(targetPageId, targetQuestionId, normalizedResult);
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
    targetPageNo: targetReviewPage.value,
    knowledgePointTitle: resolvedKpTitle.value,
  });
}

function emitAskAssistant(question: StudentInlineQuestion) {
  const currentAnswer = draftAnswer(question);
  const wireAnswer = canSubmit(question)
    ? questionType(question.kind).serialize(currentAnswer)
    : null;
  emit("askAssistant", {
    pageId: props.page.id,
    questionId: question.id,
    questionTitle: question.title,
    targetPageNo: targetReviewPage.value,
    knowledgePointTitle: resolvedKpTitle.value,
    answer: wireAnswer,
  });
}
</script>
