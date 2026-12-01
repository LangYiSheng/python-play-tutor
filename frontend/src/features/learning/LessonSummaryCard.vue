<template>
  <section class="lesson-summary-card" aria-label="本节观看总结">
    <header class="lesson-summary-header">
      <div class="lesson-summary-badges">
        <span class="inline-exercise-tag">
          <GameIcon name="target" />
          <span>本节观看总结</span>
        </span>
        <span v-if="materialTitle" class="inline-exercise-kp-badge">
          <GameIcon name="book" />
          <span>{{ materialTitle }}</span>
        </span>
      </div>
      <h3>{{ materialTitle ? `「${materialTitle}」学习回顾` : "本节课件学习回顾" }}</h3>
    </header>

    <div class="lesson-summary-overview" aria-label="学习总览">
      <div class="lesson-summary-stat-block">
        <span class="lesson-summary-stat-label">课件阅读情况</span>
        <template v-if="readTrackingReady === false">
          <strong class="lesson-summary-stat-value">
            共 {{ totalSlideCount }} 页课件 · 阅读进度待同步
          </strong>
          <div class="lesson-summary-stat-foot">
            <button
              v-if="firstSlidePage !== null"
              type="button"
              class="town-secondary lesson-summary-jump-unread"
              @click="emit('selectSlide', firstSlidePage)"
            >
              <GameIcon name="book" />
              <span>从第 {{ firstSlidePage }} 页自由回顾</span>
            </button>
          </div>
        </template>
        <template v-else>
          <strong class="lesson-summary-stat-value">
            已看 {{ visitedSlideCount }} / {{ totalSlideCount }} 页
          </strong>
          <div class="lesson-summary-stat-foot">
            <button
              v-if="firstUnvisitedPage !== null"
              type="button"
              class="town-secondary lesson-summary-jump-unread"
              @click="emit('selectSlide', firstUnvisitedPage)"
            >
              <GameIcon name="book" />
              <span>补看首个未看页（第 {{ firstUnvisitedPage }} 页）</span>
            </button>
            <span v-else-if="totalSlideCount > 0" class="lesson-summary-stat-ok">
              <GameIcon name="check" />
              <span>全部课件页均已阅读</span>
            </span>
          </div>
        </template>
      </div>

      <div v-if="exercises.length > 0" class="lesson-summary-stat-block">
        <span class="lesson-summary-stat-label">随堂练习情况</span>
        <strong class="lesson-summary-stat-value">
          已完成 {{ completedExerciseCount }} / {{ exercises.length }} 页 · 当前答对 {{ currentCorrectCount }} / {{ totalQuestionCount }} 题
        </strong>
        <div class="lesson-summary-stat-foot">
          <span class="lesson-summary-stat-sub">
            首次作答一次答对 {{ firstAttemptCorrectCount }} / {{ totalQuestionCount }} 题
          </span>
        </div>
      </div>
    </div>

    <section class="lesson-summary-diagnosis" aria-label="薄弱知识点诊断">
      <header class="lesson-summary-section-head">
        <h4>薄弱知识点与巩固建议</h4>
      </header>

      <div v-if="exercises.length === 0" class="lesson-summary-empty-exercises">
        <p>本节暂未配置随堂练习，可按需自由回顾各知识点课件。</p>
        <div v-if="firstSlidePage !== null" class="lesson-summary-free-actions">
          <button
            type="button"
            class="town-secondary"
            @click="emit('selectSlide', firstSlidePage)"
          >
            <GameIcon name="arrowLeft" />
            <span>回到第 {{ firstSlidePage }} 页自由复习</span>
          </button>
        </div>
      </div>

      <div
        v-else-if="weakDiagnostics.length === 0"
        class="lesson-summary-mastered"
        role="status"
      >
        <div class="lesson-summary-mastered-head">
          <GameIcon name="check" class="lesson-summary-mastered-icon" />
          <strong>本节知识点均已掌握</strong>
        </div>
        <p>
          {{
            firstAttemptCorrectCount === totalQuestionCount
              ? "本节全部随堂练习均一次答对！你已扎实理解各个核心知识点，也可随时自由回看课件或查阅题目解析。"
              : "本节全部随堂练习均已答对！你已扎实掌握各个核心知识点，也可随时自由回看课件或查阅题目解析。"
          }}
        </p>
        <div class="lesson-summary-free-actions">
          <button
            v-if="firstSlidePage !== null"
            type="button"
            class="town-secondary"
            @click="emit('selectSlide', firstSlidePage)"
          >
            <GameIcon name="book" />
            <span>从第 {{ firstSlidePage }} 页自由复习</span>
          </button>
          <button
            type="button"
            class="town-secondary"
            @click="emit('redoExercise', { pageId: exercises[0]!.id, questionId: null })"
          >
            <GameIcon name="practice" />
            <span>查看随堂练习解析</span>
          </button>
        </div>
      </div>

      <ul v-else class="lesson-summary-weak-list">
        <li
          v-for="item in weakDiagnostics"
          :key="item.key"
          class="lesson-summary-weak-item"
          :data-weak-severity="item.severity"
        >
          <div class="lesson-summary-weak-top">
            <strong class="lesson-summary-weak-title">{{ item.knowledgePointTitle }}</strong>
            <span class="lesson-summary-weak-badge" :data-severity="item.severity">
              {{ item.badgeLabel }}
            </span>
          </div>
          <p v-if="item.exerciseTitle && item.exerciseTitle !== item.knowledgePointTitle" class="lesson-summary-weak-source">
            来源练习：{{ item.exerciseTitle }}
          </p>
          <ul class="lesson-summary-issue-list">
            <li v-for="issue in item.issues" :key="issue.questionId">
              <span class="lesson-summary-issue-tag" :data-kind="issue.kind">
                {{ issue.tagLabel }}
              </span>
              <span class="lesson-summary-issue-title">{{ issue.questionTitle }}</span>
            </li>
          </ul>
          <div class="lesson-summary-weak-actions">
            <button
              type="button"
              class="town-secondary lesson-summary-review-ppt"
              @click="emit('selectSlide', item.reviewPageNo)"
            >
              <GameIcon name="book" />
              <span>回看对应 PPT（第 {{ item.reviewPageNo }} 页）</span>
            </button>
            <button
              type="button"
              class="primary lesson-summary-redo-exercise"
              @click="
                emit('redoExercise', {
                  pageId: item.exercisePageId,
                  questionId: item.focusQuestionId,
                })
              "
            >
              <GameIcon name="practice" />
              <span>重做随堂练习</span>
            </button>
          </div>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { findSegmentForPage } from "./useLessonFlow";
import type {
  StudentInlineQuestion,
  StudentInsertedPage,
  StudentKnowledgeSegment,
} from "./insertedPagesApi";

const props = withDefaults(
  defineProps<{
    materialTitle?: string;
    slides: { pageNo: number; title: string }[];
    visitedPages: ReadonlySet<number> | number[];
    readTrackingReady?: boolean;
    knowledgeSegments: StudentKnowledgeSegment[];
    exercises: StudentInsertedPage[];
  }>(),
  {
    materialTitle: undefined,
    readTrackingReady: true,
  },
);

const emit = defineEmits<{
  selectSlide: [pageNo: number];
  redoExercise: [payload: { pageId: number; questionId: string | null }];
}>();

interface WeakQuestionIssue {
  questionId: string;
  questionTitle: string;
  sourcePageNo: number | null;
  kind: "wrong" | "unanswered" | "corrected";
  tagLabel: string;
}

interface WeakDiagnosticEntry {
  key: string;
  knowledgePointTitle: string;
  exercisePageId: number;
  exerciseTitle: string;
  reviewPageNo: number;
  focusQuestionId: string | null;
  severity: "wrong" | "unanswered" | "corrected";
  badgeLabel: string;
  issues: WeakQuestionIssue[];
}

function hasVisited(pageNo: number): boolean {
  if (props.visitedPages instanceof Set) return props.visitedPages.has(pageNo);
  if (Array.isArray(props.visitedPages)) return props.visitedPages.includes(pageNo);
  return (props.visitedPages as ReadonlySet<number>).has(pageNo);
}

const totalSlideCount = computed(() => props.slides.length);

const visitedSlideCount = computed(
  () => props.slides.filter((s) => hasVisited(s.pageNo)).length,
);

const firstUnvisitedPage = computed<number | null>(
  () => props.slides.find((s) => !hasVisited(s.pageNo))?.pageNo ?? null,
);

const firstSlidePage = computed<number | null>(
  () => props.slides[0]?.pageNo ?? null,
);

const completedExerciseCount = computed(
  () => props.exercises.filter((ex) => ex.progress.completed).length,
);

const allQuestions = computed(() =>
  props.exercises.flatMap((ex) => ex.questions),
);

const totalQuestionCount = computed(() => allQuestions.value.length);

function isQuestionCurrentlyCorrect(q: StudentInlineQuestion): boolean {
  const attempt = q.latest_attempt;
  if (!attempt) return false;
  if (attempt.status === "accepted") return true;
  if (attempt.status === "wrong_answer") return false;
  return Boolean(attempt.is_correct);
}

function isQuestionFirstAttemptCorrect(q: StudentInlineQuestion): boolean {
  if (typeof q.first_attempt_correct === "boolean") {
    return q.first_attempt_correct;
  }
  const attempt = q.latest_attempt;
  if (!attempt || !isQuestionCurrentlyCorrect(q)) return false;
  if (q.had_wrong_attempt === true) return false;
  return (
    q.attempt_count <= 1 &&
    attempt.attempt_no === 1 &&
    attempt.is_first_attempt !== false
  );
}

function hasConfirmedWrongHistory(q: StudentInlineQuestion): boolean {
  if (q.had_wrong_attempt === true) return true;
  if (q.first_attempt_correct === false) return true;
  if (!isQuestionCurrentlyCorrect(q) && q.latest_attempt !== null) return true;
  return false;
}

const currentCorrectCount = computed(
  () => allQuestions.value.filter((q) => isQuestionCurrentlyCorrect(q)).length,
);

const firstAttemptCorrectCount = computed(
  () =>
    allQuestions.value.filter((q) => isQuestionFirstAttemptCorrect(q)).length,
);

const weakDiagnostics = computed<WeakDiagnosticEntry[]>(() => {
  const segmentById = new Map(
    props.knowledgeSegments.map((seg) => [seg.knowledge_point_id, seg]),
  );
  const results: WeakDiagnosticEntry[] = [];

  for (const ex of props.exercises) {
    const issues: WeakQuestionIssue[] = [];
    let wrongCount = 0;
    let unansweredCount = 0;
    let correctedCount = 0;

    for (const q of ex.questions) {
      const qSourcePage =
        typeof q.source_page_no === "number" &&
        Number.isInteger(q.source_page_no) &&
        q.source_page_no >= 1
          ? q.source_page_no
          : null;
      if (!q.latest_attempt) {
        unansweredCount += 1;
        issues.push({
          questionId: q.id,
          questionTitle: q.title,
          sourcePageNo: qSourcePage,
          kind: "unanswered",
          tagLabel: "尚未作答",
        });
      } else if (!isQuestionCurrentlyCorrect(q)) {
        wrongCount += 1;
        issues.push({
          questionId: q.id,
          questionTitle: q.title,
          sourcePageNo: qSourcePage,
          kind: "wrong",
          tagLabel: "待重做",
        });
      } else if (hasConfirmedWrongHistory(q)) {
        correctedCount += 1;
        issues.push({
          questionId: q.id,
          questionTitle: q.title,
          sourcePageNo: qSourcePage,
          kind: "corrected",
          tagLabel:
            q.first_attempt_correct === true
              ? "曾有答错 · 已订正"
              : "曾首次答错 · 已订正",
        });
      }
    }

    if (issues.length === 0) continue;

    const fallbackSeg = findSegmentForPage(
      props.knowledgeSegments,
      ex.after_page_no,
    );
    const kpTitle =
      ex.knowledge_point_title ||
      (ex.knowledge_point_id !== null
        ? segmentById.get(ex.knowledge_point_id)?.title
        : undefined) ||
      fallbackSeg?.title ||
      ex.title ||
      "随堂巩固知识点";

    const prioritizedFocus =
      issues.find((i) => i.kind === "wrong") ??
      issues.find((i) => i.kind === "unanswered") ??
      issues[0];

    const reviewPageNo =
      prioritizedFocus?.sourcePageNo ??
      ex.review_page_no ??
      fallbackSeg?.start_page ??
      ex.after_page_no;

    let severity: "wrong" | "unanswered" | "corrected";
    let badgeLabel: string;
    if (wrongCount > 0) {
      severity = "wrong";
      badgeLabel = `待重做 ${wrongCount} 题`;
    } else if (unansweredCount > 0) {
      severity = "unanswered";
      badgeLabel = `尚未作答 ${unansweredCount} 题`;
    } else {
      severity = "corrected";
      badgeLabel = `已订正（曾答错 ${correctedCount} 题）`;
    }

    results.push({
      key: `weak-ex-${ex.id}`,
      knowledgePointTitle: kpTitle,
      exercisePageId: ex.id,
      exerciseTitle: ex.title,
      reviewPageNo,
      focusQuestionId: prioritizedFocus?.questionId ?? null,
      severity,
      badgeLabel,
      issues,
    });
  }

  return results;
});
</script>
