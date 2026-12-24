<template>
  <section class="study-report lesson-summary-card" aria-label="本节总结">
    <header class="report-heading">
      <h2><GameIcon name="target"/>本节总结</h2>
      <button v-if="readTrackingReady && firstUnvisitedPage" class="report-link unread-start lesson-summary-jump-unread" @click="emit('selectSlide',firstUnvisitedPage)">
        <GameIcon name="book"/>补看第 {{firstUnvisitedPage}} 页<GameIcon name="arrowRight"/>
      </button>
      <span v-else-if="readTrackingReady && totalSlideCount" class="read-done"><GameIcon name="check"/>课件已读完</span>
    </header>
    <p v-if="!readTrackingReady" class="read-pending">阅读进度待同步
      <button v-if="firstSlidePage" class="report-link lesson-summary-jump-unread" @click="emit('selectSlide',firstSlidePage)">从第 {{ firstSlidePage }} 页回顾</button>
    </p>
    <dl class="report-facts" aria-label="学习总览">
      <div v-for="[label,value,total,unit] in facts" :key="label" class="report-fact">
        <dt>{{label}}</dt><dd><b>{{value ?? "—"}}</b> / {{total}} {{unit}}</dd>
        <progress v-if="value != null" :value="value" :max="total||1" :aria-label="label"></progress>
      </div>
    </dl>
    <p v-if="!totalQuestionCount" class="read-pending">本节没有随堂练习。</p>
    <div v-if="allCorrect" class="report-clear lesson-summary-mastered" role="status">
      <h3><GameIcon name="award"/>{{!readTrackingReady || firstUnvisitedPage?'随堂练习全部答对':'本节课件已读完，随堂练习全部答对'}}</h3>
      <p v-if="readTrackingReady && firstUnvisitedPage">还有 {{totalSlideCount-visitedSlideCount}} 页课件未读。</p>
      <button v-if="firstSlidePage" class="report-link" @click="emit('selectSlide',firstSlidePage)"><GameIcon name="book"/>从第 {{ firstSlidePage }} 页回顾</button>
      <button v-if="firstExercise" class="report-link" @click="emit('redoExercise',firstExercise)"><GameIcon name="practice"/>查看随堂练习解析</button>
    </div>

    <section v-for="section in sections" :key="section.key" class="report-section"
      :data-kind="section.key" :aria-label="section.name">
      <h3 v-if="section.key!=='corrected'" class="report-subhead">
        <GameIcon :name="section.icon"/>{{section.name}}<small>{{section.count}} 题</small>
      </h3>
      <button v-else class="history-toggle" :aria-expanded="correctionsOpen"
        @click="correctionsOpen=!correctionsOpen">
        <GameIcon name="check"/>订正记录<span>{{section.count}} 题</span><GameIcon name="chevronDown"/>
      </button>
      <ul v-if="section.key!=='corrected'||correctionsOpen" class="report-topics">
        <li v-for="g in section.topics" :key="g.exercisePageId" class="report-topic lesson-summary-weak-item">
          <h4>{{g.title}}</h4>
          <div v-for="item in g.items" :key="item.id" class="report-line" :data-item="item.id">
            <span class="report-badge" :title="item.note">第 {{item.index+1}} 题</span>
            <span class="report-query">{{item.title}}</span>
            <div class="report-actions">
              <button v-if="item.source" class="report-link source lesson-summary-review-ppt" @click="emit('selectSlide',item.source.pageNo)"
                :title="item.source.title" :aria-label="'回看第 '+item.source.pageNo+' 页，'+item.source.title">
                <GameIcon name="book"/>第 {{item.source.pageNo}} 页
              </button>
              <button class="report-link act lesson-summary-redo-exercise" @click="emit('redoExercise',{pageId:g.exercisePageId,questionId:item.id})"
                :aria-label="section.action+'，'+g.title+'第 '+(item.index+1)+' 题'">
                {{section.action}}<GameIcon name="chevron"/>
              </button>
            </div>
          </div>
        </li>
      </ul>
    </section>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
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
  knowledgePointTitle: string;
  exercisePageId: number;
  reviewPageNo: number;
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
    for (const q of ex.questions) {
      const qSourcePage =
        typeof q.source_page_no === "number" &&
        Number.isInteger(q.source_page_no) &&
        q.source_page_no >= 1
          ? q.source_page_no
          : null;
      if (!q.latest_attempt) {
        issues.push({
          questionId: q.id,
          questionTitle: q.title,
          sourcePageNo: qSourcePage,
          kind: "unanswered",
          tagLabel: "尚未作答",
        });
      } else if (!isQuestionCurrentlyCorrect(q)) {
        issues.push({
          questionId: q.id,
          questionTitle: q.title,
          sourcePageNo: qSourcePage,
          kind: "wrong",
          tagLabel: "待重做",
        });
      } else if (hasConfirmedWrongHistory(q)) {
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

    results.push({
      knowledgePointTitle: kpTitle,
      exercisePageId: ex.id,
      reviewPageNo: ex.review_page_no ?? fallbackSeg?.start_page ?? ex.after_page_no,
      issues,
    });
  }
  return results;
});

const correctionsOpen = ref(false);
const facts = computed(() => [
  ["已读课件", props.readTrackingReady ? visitedSlideCount.value : null, totalSlideCount.value, "页"],
  ["已完成练习", completedExerciseCount.value, props.exercises.length, "组"],
  ["当前答对", currentCorrectCount.value, totalQuestionCount.value, "题"],
  ["首次答对", firstAttemptCorrectCount.value, totalQuestionCount.value, "题"],
] as const);
const firstExercise = computed(() => {
  const first = props.exercises.find(ex => ex.questions.length);
  return first ? { pageId: first.id, questionId: first.questions[0]!.id } : null;
});
const allCorrect = computed(() => totalQuestionCount.value > 0 && currentCorrectCount.value === totalQuestionCount.value);

// A single exercise may contain both a mistake and a question still to answer.
const sections = computed(() => {
  const lists = [
    {key:"wrong", name:"待重做", icon:"alertCircle", action:"重做本题"},
    {key:"unanswered", name:"未作答", icon:"circle", action:"去作答"},
    {key:"corrected", name:"已订正", icon:"check", action:"查看解析"},
  ] as const;
  const exercises = new Map(props.exercises.map(ex => [ex.id, ex]));
  const slides = new Map(props.slides.map(slide => [slide.pageNo, slide]));
  return lists.map(section => {
    let count = 0;
    const topics = weakDiagnostics.value.flatMap(group => {
      const task = exercises.get(group.exercisePageId)!;
      const items = group.issues.filter(issue => issue.kind === section.key).map(issue => ({
        id: issue.questionId,
        index: task.questions.findIndex(q => q.id === issue.questionId),
        title: issue.questionTitle,
        note: issue.tagLabel,
        source: slides.get(issue.sourcePageNo ?? group.reviewPageNo),
      }));
      count += items.length;
      return items.length ? [{exercisePageId: task.id, title: group.knowledgePointTitle, items}] : [];
    });
    return {...section, topics, count};
  }).filter(section => section.count);
});
</script>
