<template>
  <Teleport defer :to="toolbarTarget || 'body'" :disabled="!toolbarTarget">
    <nav v-if="questions.length && viewMode === 'single' && (!isAssessment || paperHydrated)" class="practice-navigation" aria-label="答题翻页">
      <button :disabled="questionIndex <= 0 || requestBusy" aria-label="上一题" title="上一题" @click="selectQuestion(questions[questionIndex - 1]!.id)"><GameIcon name="arrowLeft" /><span class="navigation-label">上一题</span></button>
      <div id="practice-question-actions" class="practice-question-actions">
        <span v-if="!isCodeQuestion" class="practice-question-location" :title="`${questionIndex + 1}/${questions.length} ${current?.title ?? ''}`"><span>{{ questionIndex + 1 }}/{{ questions.length }}</span><span class="practice-question-name">{{ current?.title }}</span></span>
      </div>
      <button :disabled="questionIndex >= questions.length - 1 || requestBusy" aria-label="下一题" title="下一题" @click="selectQuestion(questions[questionIndex + 1]!.id)"><span class="navigation-label">下一题</span><GameIcon name="arrowRight" /></button>
    </nav>
  </Teleport>
  <LearningSplitLayout class="practice-workspace" :has-support="Boolean(activity)" :compact="compact">
    <nav v-if="activity && compact" class="workspace-view-switch game-segmented" aria-label="练习与助教视图">
      <button :aria-pressed="!showAssistant" aria-controls="practice-content-region" @click="switchView(false)">题目与代码</button>
      <button :aria-pressed="showAssistant" aria-controls="practice-assistant-region" @click="switchView(true)">目标与目录</button>
    </nav>
    <section id="practice-content-region" class="practice-content" :class="{ 'coding-content': isCodeQuestion && viewMode === 'single' }" tabindex="-1" aria-label="题目与代码" :hidden="compact && showAssistant" :inert="compact && showAssistant" :aria-busy="loading">
      <GamePanelHeader class="practice-heading" :class="{ 'assessment-heading': isAssessment && !modeTarget }" :title="activity?.title ?? '正在读取题目'" icon="practice" heading>
        <Teleport defer :to="modeTarget || 'body'" :disabled="!modeTarget">
          <button v-if="isAssessment && paperHydrated" class="assessment-mode-toggle" type="button" :title="viewMode === 'single' ? '切换到试卷模式' : '切换到单题模式'" @click="setViewMode(viewMode === 'single' ? 'paper' : 'single')">
            <GameIcon :name="viewMode === 'single' ? 'list' : 'practice'" /><span>{{ viewMode === 'single' ? '试卷模式' : '单题模式' }}</span>
          </button>
        </Teleport>
      </GamePanelHeader>
      <p v-if="error" class="error" role="alert">{{ error }}
        <button v-if="practiceRefreshFailed" type="button" :disabled="requestBusy" @click="refreshPractice(generation)">刷新题单</button>
        <button v-else-if="isAssessment && !paperHydrated && !loading" type="button" :disabled="requestBusy" @click="load">重试</button>
      </p>
      <p v-if="draftError" class="error" role="alert">{{ draftError }} <button v-if="draftConflict" @click="load">重新载入试卷</button><button v-else-if="!paper?.locked" @click="retryDraft">重试保存</button></p>
      <p v-if="loading" class="learning-empty" role="status">正在读取题目…</p>
      <div v-else-if="questions.length && (!isAssessment || paperHydrated)" ref="questionRegion" class="question-body" :data-coding="current?.kind === 'python' && viewMode === 'single'" :class="{ 'question-paper': isAssessment && viewMode === 'paper' }" @scroll.passive="syncPaperSelection">
        <PracticeQuestionCard ref="questionCards" v-for="question in visibleQuestions" :key="question.id" :question="question" :paper-mode="isAssessment && viewMode === 'paper'" @open-single="openSingleQuestion(question.id)" :toolbar-target="actionTarget" :index="questions.findIndex(item => item.id === question.id)" :answer="drafts[question.id]?.answer ?? ''" :code="drafts[question.id]?.code ?? ''" :read-only="Boolean(isAssessment && (paper?.locked || paperSubmissionPending))" :busy="questionBusy(question.id)" :show-submit="!isAssessment && !submissionBlocked(question.id)" :pending-mode="drafts[question.id]?.pending?.mode" :interactive-reset-key="interactiveResetKey" :can-reset-interactive="canResetInteractive" @reset-interactive="resetInteractive(question.id)" :result="questionResult(question.id)" :assistant-feedback="assistantFeedback[question.id]" @assistant-feedback="assistantFeedback[question.id] = $event" @running-change="localRunning[question.id] = $event" @update:answer="updateAnswer(question.id, $event)" @update:code="updateCode(question.id, $event)" @submit="(mode, runSample, checkInteractive) => submitQuestion(question.id, mode, runSample, checkInteractive)">
          <template v-if="showObjectiveFooter" #footer-prev>
            <button class="town-secondary question-nav-button" type="button" :disabled="!prevQuestion || requestBusy" @click="prevQuestion && selectQuestion(prevQuestion.id)">
              <GameIcon name="arrowLeft" /><span>上一题</span>
            </button>
          </template>
          <template v-if="showObjectiveFooter" #footer-next>
            <button v-if="isAssessment && isLastQuestion" class="primary question-nav-button question-nav-submit" type="button" :disabled="!allAnswered || requestBusy || publicRunBusy || loading" @click="submitPaper">
              <GameIcon name="check" /><span>{{ requestBusy ? '正在交卷…' : paperSubmissionPending ? '重试交卷' : '提交试卷' }}</span>
            </button>
            <button v-else class="town-secondary question-nav-button" type="button" :disabled="!nextQuestion || requestBusy" @click="nextQuestion && selectQuestion(nextQuestion.id)">
              <span>下一题</span><GameIcon name="arrowRight" />
            </button>
          </template>
          <template v-if="showObjectiveFooter && isAssessment && isLastQuestion && !allAnswered" #footer-note>
            <p class="question-unanswered-hint" role="status">
              <GameIcon name="alertCircle" />
              <span>还有 {{ unansweredQuestions.length }} 题未作答，完成全部题目后可提交试卷。</span>
              <button v-if="unansweredQuestions[0]" class="question-jump-unanswered" type="button" :disabled="requestBusy" @click="selectQuestion(unansweredQuestions[0]!.question.id)">
                前往第 {{ unansweredQuestions[0]!.index + 1 }} 题
              </button>
            </p>
          </template>
          <template v-if="!isAssessment && nextQuestion" #next>
            <button class="town-secondary" type="button" :disabled="requestBusy" @click="selectQuestion(nextQuestion.id)">下一题 <GameIcon name="arrowRight"/></button>
          </template>
          <template v-if="currentItem?.status === 'accepted'" #metadata>
            <span class="practice-passed">已通过</span>
          </template>
        </PracticeQuestionCard>
      </div>
      <p v-else-if="isAssessment && !paperHydrated && !loading" class="learning-empty assessment-load-failed" role="status">
        试卷尚未加载成功，请点击重试重新获取试卷。
        <button v-if="!error" type="button" :disabled="requestBusy" @click="load">重试</button>
      </p>
      <p v-else-if="!loading && activity" class="learning-empty">这个活动还没有可作答的题目，请联系老师。</p>

    </section>
    <LearningSupportPanel v-if="activity" :key="activity.id" id="practice-assistant-region" tabindex="-1" :hidden="compact && !showAssistant" :inert="compact && !showAssistant" :aria-hidden="compact && !showAssistant" :activity-id="activity.id" :allowed="activity.assistant_allowed" :code="assistantState.code ?? ''" :assistant-state="assistantState" :read-interactive-state="current?.kind === 'interactive' ? readInteractiveState : undefined" :role-name="roleName" :portrait-url="rolePortrait" :sprite="role?.sprite" :goals="learningGoals" :goals-label="personalPractice ? '知识点目标' : undefined" :question-outline="questionOutline" @cite="cite" @select-question="selectQuestion">
      <template #goals>
        <section v-if="!isAssessment" class="practice-goal-summary" aria-label="活动进度">
          <div class="practice-goal-heading">
            <strong>{{ activity.title }}</strong>
          </div>
          <div class="support-goal-progress">
            <span>已通过 {{ passedCount }} / {{ questions.length }} 题</span>
            <progress class="support-progress-bar" :value="passedCount" :max="Math.max(1, questions.length)" aria-label="活动总进度" />
          </div>
        </section>
      </template>
      <template v-if="personalPractice" #question-list>
        <PracticeQuestionGroups :goals="personalPractice.goals" :names="pointNames" :questions="questionOutline" @select-question="selectQuestion" />
      </template>
      <template #question-actions>
        <div v-if="isAssessment && paperHydrated && (paper?.locked || allAnswered)" class="assessment-actions">
          <template v-if="paper?.locked">
            <template v-if="paper.status === 'graded' && paper.score !== null">
              <strong class="assessment-score" role="status">{{ paper.score }} / {{ paper.max_score }} 分</strong>
              <span class="assessment-answer-count">答对 {{ paper.correct_count }} / {{ paper.total }} 题</span>
            </template>
            <p v-else class="assessment-status" role="status">{{ paper.status === 'attention' ? '试卷需要老师核查' : '正在批改试卷…' }}</p>
            <p class="assessment-lock-state"><GameIcon name="check" /> 已交卷，答案已锁定</p>
          </template>
          <template v-else>
              <button class="primary" :disabled="requestBusy || publicRunBusy || loading" @click="submitPaper">{{ requestBusy ? '正在交卷…' : paperSubmissionPending ? '重试交卷' : '提交试卷' }}</button>
              <p class="assessment-submit-note">交卷后不可修改</p>
          </template>
        </div>
      </template>
    </LearningSupportPanel>
  </LearningSplitLayout>
</template>
<script setup lang="ts">
import { questionType, restoreDraft, submissionAnswer, type AnswerValue, type QuestionDraft } from "../../../../shared/questions";
import { parseFillTemplate, readCodingType, validateFillSubmission } from "../../../../shared/codingQuestions";
import type { InteractiveResult } from '../../../../shared/interactivePractice';
import { randomUUID } from "../../shared/uuid";
import type { AssistantFeedback, AssistantState } from '../../shared/assistantState';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { api, ApiError, isAbortError, withGetSignal } from "../../shared/api";
import { useUiPreferences } from '../../shared/uiPreferences';
import { useSession } from "../../shared/session";
import type { Activity, ActivityProgress, AssessmentAnswer, AssessmentAttempt, Question, QuestionOutlineState, Submission } from "../../shared/types";
import { pendingSubmissionStates } from "./practicePresentation";
import { createAssessmentDraftQueue } from "./assessmentDraft";
import { evaluateBrowserSubmission, type BrowserCase, type RunPythonSample } from './browserSubmission';
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import LearningSupportPanel from "../support/LearningSupportPanel.vue";
import LearningSplitLayout from "../support/LearningSplitLayout.vue";
import PracticeQuestionGroups from "./PracticeQuestionGroups.vue";
import PracticeQuestionCard from "./PracticeQuestionCard.vue";
import "../support/learningUi.css";
import "./practiceUi.css";
import "./programmingUi.css";
interface Draft extends QuestionDraft { submission_id?: string; pending?: { key: string; mode: 'submit'; answer: AnswerValue | InteractiveResult; code: string; browser_cases?: BrowserCase[] } }
interface AssessmentStatusResponse {
  id: string | null;
  status: AssessmentAttempt["status"];
  revision: number;
  locked: boolean;
  completed: boolean;
  graded_count: number;
  total: number;
  status_signature: string;
}
const props = defineProps<{ activityId: string; toolbarTarget?: string; modeTarget?: string; initialQuestion?: number }>();
const emit = defineEmits<{ complete: []; activityKind: [kind: string] }>();
const session = useSession(), { collapsed: sidebarCollapsed } = useWorkspaceSidebar();
const preferences = useUiPreferences();
const activity = shallowRef<Activity>(), activityProgress = ref<ActivityProgress>(), paper = shallowRef<AssessmentAttempt>();
const drafts = ref<Record<string, Draft>>({}), results = ref<Record<string, Submission>>({});
const assistantFeedback = ref<Record<string, AssistantFeedback>>({});
const chapterTask = computed(() => session.taskChapters.find(c => c.id === activity.value?.chapter_id)?.tasks.find(t => t.activity_id === props.activityId));
const questionIndex = ref(0), viewMode = ref<'single' | 'paper'>('single'), questionRegion = ref<HTMLElement>();
const loading = ref(true), error = ref(''), draftError = ref(''), draftConflict = ref(false), requestBusy = ref(false), busyQuestionId = ref('');
const compact = ref(false), showAssistant = ref(false), paperSubmissionPending = ref(false);
const contextUserId = session.user?.id, contextClassroomId = session.classroomId, contextToken = api.token(), contextRestartGen = session.restartCompleted;
const polls = new Map<string, ReturnType<typeof setTimeout>>();
interface QueuedQuestionPoll { id: string; submissionId: string; ticket: number; restoring: boolean }
const MAX_QUESTION_POLL_CONCURRENCY = 2;
const questionPollQueue: QueuedQuestionPoll[] = [];
const queuedQuestionPollIds = new Set<string>();
const inFlightQuestionPollIds = new Set<string>();
let activeQuestionPollWorkers = 0;
const paperHydrated = ref(false);
let closed = false, generation = 0, saveTimer: ReturnType<typeof setTimeout> | undefined, localSaveTimer: ReturnType<typeof setTimeout> | undefined, paperPoll: ReturnType<typeof setTimeout> | undefined;
let lastStatusSignature = '', pendingStatusSignature = '', pendingFullPaperRefresh = false, paperPollFailures = 0, lastPaperPollError = '', statusEndpointUnsupported = false, paperPollInFlight = false, paperPollQueued = false;
let readController: AbortController | undefined;
let compactMedia: MediaQueryList | undefined, draftQueue: ReturnType<typeof createAssessmentDraftQueue> | undefined;
const draftTasks = new Set<Promise<void>>();
const mutationTasks = new Set<Promise<unknown>>();
function trackMutation<T>(task: Promise<T>) { mutationTasks.add(task); void task.then(() => mutationTasks.delete(task), () => mutationTasks.delete(task)); return task; }
let unregisterPreparation: (() => void) | undefined;
let browserSubmission: AbortController | undefined;
const resetInvalidated = () => session.restartCompleted !== contextRestartGen;
const ownerActive = () => !resetInvalidated() && session.user?.id === contextUserId && session.classroomId === contextClassroomId && api.token() === contextToken;
const currentOwner = () => !closed && ownerActive();
const isAssessment = computed(() => activity.value?.kind === 'assessment');
const questions = computed(() => {
  if (!isAssessment.value || !paper.value) return activity.value?.questions ?? [];
  const available = activity.value?.questions ?? [];
  if (!paper.value.locked) return paper.value.question_ids.map(id => available.find(question => question.id === id)).filter((question): question is Question => Boolean(question));
  return paper.value.question_ids.map(id => {
    const known = available.find(question => question.id === id);
    if (known) return known;
    const submitted = paper.value?.answers.find(answer => answer.question_id === id);
    return { id, title: '题目已调整', kind: submitted?.code ? 'python' : typeof submitted?.answer === 'boolean' ? 'boolean' : Array.isArray(submitted?.answer) ? 'multiple_choice' : 'fill', prompt: '题目已更改。你仍可查看交卷时的答案和批改结果。', options: Array.isArray(submitted?.answer) ? submitted.answer : [], samples: [] } as Question;
  });
});
const actionTarget = computed(() => viewMode.value === 'single' && props.toolbarTarget ? '#practice-question-actions' : undefined);
const localRunning = ref<Record<string, boolean>>({});
const publicRunBusy = computed(() => Object.values(localRunning.value).some(Boolean));
const current = computed(() => questions.value[questionIndex.value]);
const prevQuestion = computed(() => questions.value[questionIndex.value - 1]);
const nextQuestion = computed(() => questions.value[questionIndex.value + 1]);
const isLastQuestion = computed(() => questions.value.length > 0 && questionIndex.value === questions.value.length - 1);
const unansweredQuestions = computed(() => questions.value
  .map((question, index) => ({ question, index }))
  .filter(({ question }) => !hasAnswer(question)));
const showObjectiveFooter = computed(() => viewMode.value === 'single' && (!isAssessment.value || !paper.value?.locked));
const practiceRefreshFailed = ref(false);
const personalPractice = computed(() => activityProgress.value?.practice);
const passedCount = computed(() => activityProgress.value?.accepted_question_ids?.length ?? 0);
const practiceItems = computed(() => new Map(personalPractice.value?.items.map(item => [item.question_id, item])));
const pointNames = computed(() => new Map(activity.value?.knowledge_points?.map(point => [point.id, point.title])));
const currentItem = computed(() => practiceItems.value.get(current.value?.id ?? ''));
const interactiveResetKey = ref(0);
const canResetInteractive = computed(() => {
  const question = current.value;
  if (!question || question.kind !== 'interactive' || activity.value?.kind !== 'practice' || !currentOwner()) return false;
  const id = question.id, draft = drafts.value[id];
  return Boolean(draft) && !draft?.pending && !questionBusy(id) && !submissionBlocked(id)
    && results.value[id]?.status !== 'submission_unknown';
});
function resetInteractive(id: string) {
  if (current.value?.id !== id || !canResetInteractive.value) return;
  drafts.value[id]!.answer = null;
  persistLocal(id);
  interactiveResetKey.value++;
}
function submissionBlocked(id: string) {
  if (practiceRefreshFailed.value) return true;
  if (drafts.value[id]?.pending) return false;
  return practiceItems.value.get(id)?.status === 'accepted';
}
const isCodeQuestion = computed(() => current.value && questionType(current.value.kind).execution === 'python');
const questionCards = ref<InstanceType<typeof PracticeQuestionCard>[]>([]);
function readInteractiveState(id: string) {
  const card = questionCards.value.find(instance => instance.$props.question.id === id);
  if (!currentOwner() || current.value?.id !== id || !card) throw new Error('当前交互练习已关闭');
  return card.getInteractiveState();
}
const assistantState = computed<AssistantState>(() => {
  const id = current.value?.id;
  if (!id || current.value?.kind === 'interactive') return { question_id: id };
  return { question_id: id, answer: drafts.value[id]?.answer ?? '', code: drafts.value[id]?.code ?? '', ...assistantFeedback.value[id] };
});
const visibleQuestions = computed(() => isAssessment.value && viewMode.value === 'paper' ? questions.value : current.value ? [current.value] : []);
const role = computed(() => activity.value?.role);
const roleName = computed(() => role.value?.name ?? '练习助教'), rolePortrait = computed(() => role.value?.portrait);
const containerKey = computed(() => `draft:${contextUserId}:${contextClassroomId}:assessment-${props.activityId}`);
const draftPrefix = `draft:${contextUserId}:${contextClassroomId}:`;
const questionKey = (id: string) => `${draftPrefix}practice:${props.activityId}:${id}`;
const questionPositionKey = () => `read:${contextUserId}:${contextClassroomId}:question:${props.activityId}`;
watch(questionIndex, value => { if (currentOwner() && !loading.value) sessionStorage.setItem(questionPositionKey(), String(value + 1)); });
const answeredCount = computed(() => questions.value.filter(question => hasAnswer(question)).length);
const allAnswered = computed(() => questions.value.length > 0 && answeredCount.value === questions.value.length);
const questionOutline = computed(() => (isAssessment.value && !paperHydrated.value) ? [] : questions.value.map((question, index) => {
  return { id: question.id, index: index + 1, title: question.title, kind: question.kind,
    pointId: practiceItems.value.get(question.id)?.knowledge_point_id,
    current: index === questionIndex.value, state: outlineState(question) };
}));
function outlineState(question: Question): QuestionOutlineState {
  const assigned = practiceItems.value.get(question.id);
  if (assigned?.status === 'accepted' || assigned?.status === 'wrong') return assigned.status;
  const result = questionResult(question.id);
  if (result && (isAssessment.value ? paper.value?.locked : result.mode === 'submit')) {
    if (result.status === 'accepted') return 'accepted';
    return [...pendingSubmissionStates, 'infrastructure_error', 'submission_unknown'].includes(result.status) ? 'pending' : 'wrong';
  }
  if (!isAssessment.value && activityProgress.value?.accepted_question_ids?.includes(question.id)) return 'accepted';
  if (assigned && question.kind === 'python' && drafts.value[question.id]?.code === question.starter_code) return 'unanswered';
  return hasAnswer(question) ? 'answered' : 'unanswered';
}
const markedCount = computed(() => paper.value?.results.filter(result => ['accepted', 'wrong_answer', 'compile_error', 'runtime_error', 'time_limit', 'memory_limit'].includes(result.status)).length ?? 0);
const learningGoals = computed(() => {
  const total = questions.value.length;
  if (isAssessment.value) return [{ title: '完成测验', completed: paper.value?.completed ?? false,
    progress: { value: paper.value?.locked ? markedCount.value : answeredCount.value, max: total,
      label: paper.value?.locked ? `已判定 ${markedCount.value} / ${total} 题` : `已作答 ${answeredCount.value} / ${total} 题` } }];
  const passed = questions.value.filter(question => activityProgress.value?.accepted_question_ids?.includes(question.id));
  return [{ title: '完成练习', completed: activityProgress.value?.completed ?? false, progress: { value: passed.length, max: total, label: `已完成 ${passed.length} / ${total} 题` } }];
});
function hasAnswer(question: Question) {
  const draft = drafts.value[question.id];
  if (isAssessment.value && question.kind === 'python' && draft?.code.trim() === (question.starter_code ?? '').trim()) return false;
  return Boolean(draft && questionType(question.kind).complete(draft, question));
}
function questionResult(id: string) { return isAssessment.value && paper.value?.locked ? paper.value.results.find(result => result.question_id === id) : results.value[id]; }
function questionBusy(id: string) { const result = results.value[id]; return isAssessment.value && requestBusy.value || requestBusy.value && busyQuestionId.value === id || !isAssessment.value && Boolean(result && pendingSubmissionStates.includes(result.status)); }
function normalizeAnswer(question: Question): AssessmentAnswer { const draft = drafts.value[question.id] ?? restoreDraft(question, null); return { question_id: question.id, ...submissionAnswer(question, draft) }; }
function allAnswers() { return questions.value.map(normalizeAnswer); }
function applyAnswers(answers: AssessmentAnswer[]) {
  for (const answer of answers) {
    const draft = drafts.value[answer.question_id], question = questions.value.find(item => item.id === answer.question_id);
    if (draft && question) Object.assign(draft, restoreDraft(question, answer.answer, answer.code ?? ''));
  }
}
function localJson(key: string) { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } }
let pendingPaper: { key: string; answers: AssessmentAnswer[] } | undefined;
let pendingLocalDraft: {
  key: string;
  resetGen: number;
  revision: number;
  answers: AssessmentAnswer[];
  mode: 'single' | 'paper';
  submission: typeof pendingPaper;
} | undefined;
function flushLocalAssessmentDraft() {
  if (localSaveTimer !== undefined) {
    clearTimeout(localSaveTimer);
    localSaveTimer = undefined;
  }
  const snapshot = pendingLocalDraft;
  pendingLocalDraft = undefined;
  if (!snapshot || snapshot.resetGen !== session.restartCompleted || session.resetBusy && !ownerActive()) return;
  try {
    localStorage.setItem(
      snapshot.key,
      JSON.stringify({
        revision: snapshot.revision,
        answers: snapshot.answers,
        mode: snapshot.mode,
        submission: snapshot.submission,
      }),
    );
  } catch {
    if (currentOwner()) draftError.value = '本机草稿保存失败，请保持页面打开并重试。';
  }
}
function scheduleLocalAssessmentDraft(answersSnapshot: AssessmentAnswer[]) {
  if (!ownerActive() || !paperHydrated.value) return;
  pendingLocalDraft = {
    key: containerKey.value,
    resetGen: contextRestartGen,
    revision: draftQueue?.revision() ?? paper.value?.revision ?? 0,
    answers: answersSnapshot,
    mode: viewMode.value,
    submission: pendingPaper,
  };
  if (localSaveTimer !== undefined) clearTimeout(localSaveTimer);
  localSaveTimer = setTimeout(() => {
    localSaveTimer = undefined;
    flushLocalAssessmentDraft();
  }, 120);
}
function persistLocal(questionId?: string, answersSnapshot?: AssessmentAnswer[]) {
  if (!ownerActive()) return;
  if (isAssessment.value) {
    if (!paperHydrated.value) return;
    pendingLocalDraft = {
      key: containerKey.value,
      resetGen: contextRestartGen,
      revision: draftQueue?.revision() ?? paper.value?.revision ?? 0,
      answers: answersSnapshot ?? pendingLocalDraft?.answers ?? allAnswers(),
      mode: viewMode.value,
      submission: pendingPaper,
    };
    flushLocalAssessmentDraft();
    return;
  }
  try {
    for (const id of questionId ? [questionId] : Object.keys(drafts.value)) {
      if (drafts.value[id]) {
        localStorage.setItem(questionKey(id), JSON.stringify(drafts.value[id]));
      }
    }
  } catch { draftError.value = '本机草稿保存失败，请保持页面打开并重试。'; }
}
function edit(id: string, change: Partial<QuestionDraft>) {
  if (!currentOwner() || (isAssessment.value && !paperHydrated.value) || drafts.value[id]?.pending || isAssessment.value && (paper.value?.locked || paperSubmissionPending.value || requestBusy.value) || !drafts.value[id]) return;
  Object.assign(drafts.value[id]!, change);
  if (isAssessment.value) {
    const snapshot = allAnswers();
    scheduleLocalAssessmentDraft(snapshot);
    draftQueue?.set(snapshot);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flushDrafts(), 450);
  } else {
    persistLocal(id);
  }
}
function updateAnswer(id: string, value: AnswerValue) { edit(id, { answer: value }); }
function updateCode(id: string, value: string) { edit(id, { code: value }); }
function trackDraftTask(task: Promise<void>) { draftTasks.add(task); void task.finally(() => draftTasks.delete(task)); return task; }
async function flushDrafts() { clearTimeout(saveTimer); if (pendingLocalDraft) flushLocalAssessmentDraft(); if (draftQueue) await trackDraftTask(draftQueue.flush()); }
async function retryDraft() {
  draftError.value = '';
  if (isAssessment.value) await flushDrafts();
  else persistLocal();
}
async function prepareRestart() { browserSubmission?.abort(); clearTimeout(saveTimer); if (pendingLocalDraft) flushLocalAssessmentDraft(); await flushDrafts(); await Promise.all([...draftTasks]); await Promise.allSettled([...mutationTasks]); if (draftQueue?.hasPending()) throw new Error(draftError.value || '试卷草稿尚未保存，请重试。'); }
function updateCompact() { if (!compactMedia) return; if (compactMedia.matches && !compact.value) showAssistant.value = Boolean(document.getElementById('practice-assistant-region')?.contains(document.activeElement)); compact.value = compactMedia.matches; }
async function switchView(support: boolean) { if (pendingLocalDraft) flushLocalAssessmentDraft(); if (support) sidebarCollapsed.value = false; showAssistant.value = support; await nextTick(); document.getElementById(support ? 'practice-assistant-region' : 'practice-content-region')?.focus({ preventScroll: true }); }
async function selectQuestion(id: string) {
  if (requestBusy.value) return;
  if (pendingLocalDraft) flushLocalAssessmentDraft();
  const index = questions.value.findIndex(question => question.id === id);
  if (index < 0) return;
  questionIndex.value = index;
  if (compact.value) await switchView(false);
  await nextTick();
  if (viewMode.value === 'paper' && isAssessment.value) Array.from(questionRegion.value?.querySelectorAll<HTMLElement>('.practice-question-card') ?? []).find(element => element.dataset.questionId === id)?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  else if (questionRegion.value) questionRegion.value.scrollTop = 0;
}
async function openSingleQuestion(id: string) {
  viewMode.value = 'single';
  await selectQuestion(id);
  persistLocal();
  document.getElementById('practice-content-region')?.focus({ preventScroll: true });
}
function syncPaperSelection() { if (!isAssessment.value || viewMode.value !== 'paper' || !questionRegion.value) return; const top = questionRegion.value.getBoundingClientRect().top; const cards = Array.from(questionRegion.value.querySelectorAll<HTMLElement>('.practice-question-card')); const selected = cards.find(card => card.getBoundingClientRect().bottom > top + 36); if (selected) questionIndex.value = Math.max(0, questions.value.findIndex(question => question.id === selected.dataset.questionId)); }
async function setViewMode(mode: 'single' | 'paper') { if (!isAssessment.value || !paperHydrated.value) return; viewMode.value = mode; persistLocal(); await nextTick(); await selectQuestion(current.value?.id ?? ''); }
function configureDraftQueue(saved: AssessmentAttempt, ticket: number, activityId: string) {
  if (!currentOwner() || ticket !== generation || saved.locked) return;
  draftQueue = createAssessmentDraftQueue({ revision: saved.revision, initial: saved.answers, active: ownerActive,
    send: (revision, answers) => api.put<AssessmentAttempt>(`/activities/${activityId}/assessment`, { classroom_id: contextClassroomId, revision, answers }),
    saved: next => { if (currentOwner() && ticket === generation) { paper.value = next; draftError.value = ''; persistLocal(); } },
    failed: cause => { if (currentOwner() && ticket === generation) { draftError.value = cause instanceof Error ? cause.message : '试卷草稿保存失败，请重试。'; draftConflict.value = cause instanceof ApiError && cause.status === 409; } } });
  draftQueue.set(allAnswers());
}
function restoreQuestion(question: Question) {
  let old = isAssessment.value ? undefined : localJson(questionKey(question.id));
  if (!isAssessment.value && !old && !activityProgress.value?.practice && question.kind !== "interactive"
      && !localJson(`${draftPrefix}skip-legacy:${props.activityId}`)) {
    old = localJson(draftPrefix + question.id);
  }
  drafts.value[question.id] = {
    ...restoreDraft(question, old?.answer, old?.code ?? question.starter_code ?? ''),
    submission_id: old?.submission_id, pending: old?.pending,
  };
}
function validateActivityQuestions(loaded: Activity) {
  if (loaded.kind !== 'practice' && loaded.questions.some(question => question.kind === 'interactive')) {
    throw new Error('交互练习题仅可用于练习，请联系教师调整此活动。');
  }
}
let refreshSequence = 0;
async function refreshPractice(ticket: number) {
  const sequence = ++refreshSequence;
  let updated: Activity;
  try {
    updated = await session.activity(props.activityId);
    validateActivityQuestions(updated);
  } catch (cause) {
    if (currentOwner() && ticket === generation && sequence === refreshSequence) {
      practiceRefreshFailed.value = true;
      error.value = cause instanceof Error ? `题单刷新失败：${cause.message}` : '题单刷新失败';
    }
    return;
  }
  if (!currentOwner() || ticket !== generation || sequence !== refreshSequence) return;
  if (practiceRefreshFailed.value) error.value = '';
  practiceRefreshFailed.value = false;
  activityProgress.value = updated.progress;
  for (const question of updated.questions) {
    if (!drafts.value[question.id]) restoreQuestion(question);
  }
  activity.value = updated;
  if (updated.progress?.completed) await advanceTask();
  return updated.progress;
}
function pumpQuestionPollWorkers() {
  while (
    activeQuestionPollWorkers < MAX_QUESTION_POLL_CONCURRENCY &&
    questionPollQueue.length > 0 &&
    currentOwner()
  ) {
    activeQuestionPollWorkers++;
    void (async () => {
      try {
        while (questionPollQueue.length > 0 && currentOwner()) {
          const preferredId = current.value?.id;
          let idx = preferredId
            ? questionPollQueue.findIndex((item) => item.id === preferredId)
            : -1;
          if (idx < 0) idx = 0;
          const next = questionPollQueue.splice(idx, 1)[0]!;
          queuedQuestionPollIds.delete(next.id);
          if (next.ticket !== generation || !currentOwner()) continue;
          if (drafts.value[next.id]?.submission_id !== next.submissionId) continue;
          inFlightQuestionPollIds.add(next.id);
          try {
            await pollQuestion(next.id, next.submissionId, next.ticket, next.restoring);
          } finally {
            inFlightQuestionPollIds.delete(next.id);
          }
        }
      } finally {
        activeQuestionPollWorkers = Math.max(0, activeQuestionPollWorkers - 1);
      }
    })();
  }
}
function enqueueQuestionPoll(task: QueuedQuestionPoll) {
  if (!currentOwner() || task.ticket !== generation) return;
  const existingTimer = polls.get(task.id);
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer);
    polls.delete(task.id);
  }
  if (inFlightQuestionPollIds.has(task.id)) return;
  if (queuedQuestionPollIds.has(task.id)) {
    const existingIdx = questionPollQueue.findIndex((item) => item.id === task.id);
    if (existingIdx >= 0) {
      questionPollQueue[existingIdx] = task;
    }
    return;
  }
  queuedQuestionPollIds.add(task.id);
  if (task.id === current.value?.id) {
    questionPollQueue.unshift(task);
  } else {
    questionPollQueue.push(task);
  }
  pumpQuestionPollWorkers();
}
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function sha256Hex16(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!, w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return (h0 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
function computeLockedPaperSignature(saved: AssessmentAttempt): string {
  if (!saved.locked) return '';
  const extraQuestions = (
    saved as AssessmentAttempt & {
      questions?: { id?: string; submission?: { status?: string | null } | null }[];
    }
  ).questions;
  const statusByQid = new Map<string, string>();
  if (Array.isArray(saved.results)) {
    for (const r of saved.results) {
      if (r?.question_id && r?.status) statusByQid.set(r.question_id, r.status);
    }
  }
  if (Array.isArray(extraQuestions)) {
    for (const q of extraQuestions) {
      if (q?.id && !statusByQid.has(q.id) && q.submission?.status) {
        statusByQid.set(q.id, q.submission.status);
      }
    }
  }
  const qids =
    Array.isArray(saved.question_ids) && saved.question_ids.length > 0
      ? saved.question_ids
      : Array.isArray(extraQuestions) && extraQuestions.length > 0
        ? extraQuestions
            .map((q) => q?.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
  if (qids.length === 0) return '';
  return sha256Hex16(
    qids.map((qid) => `${qid}:${statusByQid.get(qid) ?? 'missing'}`).join('\n'),
  );
}
async function load() {
  if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value)) flushLocalAssessmentDraft();
  else {
    if (localSaveTimer !== undefined) { clearTimeout(localSaveTimer); localSaveTimer = undefined; }
    pendingLocalDraft = undefined;
  }
  browserSubmission?.abort(); readController?.abort(); readController = new AbortController();
  requestBusy.value = false; busyQuestionId.value = '';
  const ticket = ++generation;
  const signal = readController.signal;
  paperHydrated.value = false;
  practiceRefreshFailed.value = false;
  lastStatusSignature = ''; pendingStatusSignature = ''; pendingFullPaperRefresh = false; paperPollFailures = 0; lastPaperPollError = ''; statusEndpointUnsupported = false; paperPollInFlight = false; paperPollQueued = false;
  questionPollQueue.length = 0; queuedQuestionPollIds.clear(); inFlightQuestionPollIds.clear();
  activity.value = undefined; activityProgress.value = undefined;
  clearTimeout(saveTimer); clearTimeout(paperPoll); paperPoll = undefined;
  for (const timer of polls.values()) clearTimeout(timer); polls.clear();
  if (draftQueue) trackDraftTask(draftQueue.flush());
  draftQueue = undefined; pendingPaper = undefined; paperSubmissionPending.value = false; paper.value = undefined; loading.value = true; error.value = ''; draftError.value = ''; draftConflict.value = false; results.value = {}; drafts.value = {};
  try {
    const loaded = await withGetSignal(signal, () => session.activity(props.activityId));
    if (!currentOwner() || ticket !== generation) return;
    validateActivityQuestions(loaded);
    const savedQuestion = Number(sessionStorage.getItem(questionPositionKey())) || 1;
    activity.value = loaded; emit('activityKind', loaded.kind); activityProgress.value = loaded.progress; questionIndex.value = Math.max(0, Math.min((props.initialQuestion ?? savedQuestion) - 1, loaded.questions.length - 1)); viewMode.value = 'single';
    for (const question of loaded.questions) { restoreQuestion(question); }
    if (loaded.kind === 'assessment') {
      const saved = await withGetSignal(signal, () => api.get<AssessmentAttempt>(`/activities/${loaded.id}/assessment?classroom_id=${contextClassroomId}`));
      if (!currentOwner() || ticket !== generation) return;
      paper.value = saved; for (const id of saved.question_ids) drafts.value[id] ??= { answer: '', code: '' }; applyAnswers(saved.answers);
      const local = localJson(containerKey.value);
      if (!saved.locked && local?.revision === saved.revision && Array.isArray(local.answers)) { applyAnswers(local.answers); pendingPaper = local.submission; paperSubmissionPending.value = Boolean(pendingPaper); }
      if (local?.mode === 'paper') viewMode.value = 'paper';
      paperHydrated.value = true;
      if (saved.locked) { lastStatusSignature = computeLockedPaperSignature(saved); persistLocal(); schedulePaperPoll(); if (saved.completed && saved.results.length) await advanceTask(); }
      else {
        configureDraftQueue(saved, ticket, loaded.id);
        if (pendingPaper) error.value = '上次交卷结果尚未确认，请重试交卷。';
      }
    } else {
      const currentQuestionId = current.value?.id;
      const restoreTargets = Object.entries(drafts.value)
        .filter((entry): entry is [string, Draft & { submission_id: string }] => Boolean(entry[1].submission_id))
        .sort(([leftId], [rightId]) => (leftId === currentQuestionId ? -1 : rightId === currentQuestionId ? 1 : 0));
      for (const [id, draft] of restoreTargets) {
        enqueueQuestionPoll({ id, submissionId: draft.submission_id, ticket, restoring: true });
      }
      if (loaded.progress?.practice && loaded.progress.completed) await advanceTask();
    }
  } catch (cause) { if (!isAbortError(cause) && currentOwner() && ticket === generation) error.value = cause instanceof Error ? cause.message : '题目加载失败'; }
  finally { if (currentOwner() && ticket === generation) { loading.value = false; if (activity.value && (!isAssessment.value || paperHydrated.value)) sessionStorage.setItem(questionPositionKey(), String(questionIndex.value + 1)); } }
}
async function submitQuestion(id: string, mode: 'submit', runSample?: RunPythonSample, checkInteractive?: () => Promise<InteractiveResult>) {
  const question = questions.value.find(item => item.id === id), draft = drafts.value[id];
  if (!currentOwner() || !question || !draft || !activity.value || submissionBlocked(id) || requestBusy.value || publicRunBusy.value || isAssessment.value) return;
  if (question.kind === 'interactive' ? activity.value.kind !== 'practice' || !draft.pending && !checkInteractive : !hasAnswer(question)) return;
  const ticket = generation; requestBusy.value = true; busyQuestionId.value = id; error.value = '';
  const pending: NonNullable<Draft['pending']> = draft.pending ?? {
    answer: questionType(question.kind).serialize(draft.answer), code: question.kind === 'interactive' ? '' : draft.code, mode, key: randomUUID(),
  };
  try {
    // An older saved request may already have reached the server judge. Resolve
    // its original key first; a missing receipt returns 422 and allows a fresh run.
    if (questionType(question.kind).execution === 'python' && !draft.pending) {
      const controller = new AbortController(); browserSubmission = controller;
      pending.browser_cases = await evaluateBrowserSubmission(pending.code, question.samples, controller.signal, runSample);
      if (!currentOwner() || ticket !== generation || controller.signal.aborted) return;
    } else if (question.kind === 'interactive' && !draft.pending && checkInteractive) {
      const controller = new AbortController(); browserSubmission = controller;
      pending.answer = await checkInteractive();
      if (!currentOwner() || ticket !== generation || controller.signal.aborted) return;
    }
    draft.pending = pending; persistLocal(id);
    const received = await trackMutation(api.post<Submission>('/submissions', { classroom_id: contextClassroomId, activity_id: activity.value.id, question_id: id, idempotency_key: pending.key, answer: pending.answer, code: pending.code, mode: pending.mode, browser_cases: pending.browser_cases }));
    if (!currentOwner() || ticket !== generation) return;
    results.value[id] = received; draft.submission_id = received.id; draft.pending = undefined; persistLocal(id);
    await handleQuestionResult(id, received, ticket);
    if (currentOwner() && ticket === generation) {
      requestBusy.value = false;
      advanceAfterCorrect(id, received);
    }
  } catch (cause) { if (currentOwner() && ticket === generation) { error.value = cause instanceof Error ? cause.message : '提交失败，请重试。'; if (cause instanceof ApiError && (cause.status === 422 || cause.status === 409)) { draft.pending = undefined; persistLocal(id); if (activityProgress.value?.practice) await refreshPractice(ticket); } } }
  finally { if (currentOwner() && ticket === generation) { requestBusy.value = false; busyQuestionId.value = ''; } }
}
function advanceAfterCorrect(id: string, result: Submission) {
  if (preferences.autoAdvancePractice && !isAssessment.value && !practiceRefreshFailed.value &&
      result.status === 'accepted' && result.mode === 'submit' && current.value?.id === id && nextQuestion.value) {
    void selectQuestion(nextQuestion.value.id);
  }
}
async function handleQuestionResult(id: string, result: Submission, ticket: number, restoring = false) {
  if (!currentOwner() || ticket !== generation) return;
  if (pendingSubmissionStates.includes(result.status)) {
    const prevTimer = polls.get(id);
    if (prevTimer !== undefined) clearTimeout(prevTimer);
    polls.set(
      id,
      setTimeout(() => {
        polls.delete(id);
        enqueueQuestionPoll({ id, submissionId: result.id, ticket, restoring });
      }, 1500),
    );
    return;
  }
  if (isAssessment.value || result.mode !== 'submit') return;
  if (activityProgress.value?.practice) {
    await refreshPractice(ticket);
  } else if (result.status === 'accepted') {
    const progress = await api.get<ActivityProgress>(`/activities/${props.activityId}/progress?classroom_id=${contextClassroomId}`);
    if (!currentOwner() || ticket !== generation) return;
    activityProgress.value = progress;
    if (progress.completed) await advanceTask();
  }
}
async function pollQuestion(id: string, submissionId: string, ticket: number, restoring = false) {
  try {
    const received = await withGetSignal(readController?.signal, () =>
      api.get<Submission>(`/submissions/${submissionId}?classroom_id=${contextClassroomId}`),
    );
    if (!currentOwner() || ticket !== generation || received.question_id !== id || received.activity_id !== props.activityId) return;
    if (drafts.value[id]?.submission_id !== submissionId) return;
    results.value[id] = received;
    if (!(restoring && activityProgress.value?.practice && !pendingSubmissionStates.includes(received.status))) {
      await handleQuestionResult(id, received, ticket, restoring);
      if (!restoring && currentOwner() && ticket === generation) advanceAfterCorrect(id, received);
    }
  } catch (cause) {
    if (!isAbortError(cause) && currentOwner() && ticket === generation) error.value = cause instanceof Error ? cause.message : '结果读取失败';
  }
}
async function advanceTask() {
  if (currentOwner() && chapterTask.value) await session.refreshTasks({ force: true });
}
async function submitPaper() {
  if (!activity.value || !isAssessment.value || !paperHydrated.value || paper.value?.locked || requestBusy.value || !allAnswered.value) return;
  for (const [idx, question] of questions.value.entries()) {
    if (
      question.kind === 'python'
      && readCodingType(question.source) === 'fill_code'
      && question.starter_code?.trim()
      && !parseFillTemplate(question.starter_code).error
    ) {
      const fillErrs = validateFillSubmission(question.starter_code, drafts.value[question.id]?.code ?? '');
      if (fillErrs.length) {
        error.value = `第 ${idx + 1} 题「${question.title}」未按填空区要求作答：${fillErrs.join('；')}`;
        return;
      }
    }
  }
  const ticket = generation; requestBusy.value = true; error.value = '';
  try {
    await flushDrafts();
    if (!currentOwner() || ticket !== generation) return;
    pendingPaper ??= { key: randomUUID(), answers: allAnswers() }; paperSubmissionPending.value = true; applyAnswers(pendingPaper.answers); persistLocal(undefined, pendingPaper.answers);
    const saved = await trackMutation(api.post<AssessmentAttempt>(`/activities/${activity.value.id}/assessment/submit`, { classroom_id: contextClassroomId, idempotency_key: pendingPaper.key, answers: pendingPaper.answers }));
    if (!currentOwner() || ticket !== generation) return;
    lastStatusSignature = computeLockedPaperSignature(saved);
    pendingStatusSignature = '';
    pendingFullPaperRefresh = false;
    paperPollFailures = 0;
    lastPaperPollError = '';
    paperHydrated.value = true;
    paper.value = saved; pendingPaper = undefined; paperSubmissionPending.value = false; draftQueue = undefined; applyAnswers(saved.answers); persistLocal();
    if (saved.question_ids.some(id => !activity.value?.questions.some(question => question.id === id))) error.value = '试卷中的部分题目已调整，请联系教师查看。';
    if (saved.completed && saved.results.length) await advanceTask();
    schedulePaperPoll();
  } catch (cause) { if (currentOwner() && ticket === generation) { error.value = cause instanceof Error ? cause.message : '交卷失败，请重试。'; if (cause instanceof ApiError && cause.status === 422) { pendingPaper = undefined; paperSubmissionPending.value = false; persistLocal(); } if (cause instanceof ApiError && cause.status === 409 || cause instanceof Error && /锁定|已提交|已交卷/.test(cause.message)) await refreshPaper(ticket); } }
  finally { if (currentOwner() && ticket === generation) requestBusy.value = false; }
}
function isDocumentHidden() {
  return document.visibilityState === 'hidden' || document.hidden;
}
function handlePaperPollFailure(cause: unknown, ticket: number) {
  if (isAbortError(cause) || !currentOwner() || ticket !== generation) return;
  paperPollFailures++;
  const msg = cause instanceof Error ? cause.message : '试卷结果读取失败';
  lastPaperPollError = msg;
  error.value = msg;
  if (paper.value?.locked && paper.value.status === 'grading') {
    schedulePaperPoll();
  }
}
function clearTransientPaperPollError() {
  paperPollFailures = 0;
  if (lastPaperPollError && error.value === lastPaperPollError) {
    error.value = '';
  }
  lastPaperPollError = '';
}
function schedulePaperPoll() {
  clearTimeout(paperPoll);
  paperPoll = undefined;
  if (!currentOwner() || !paper.value?.locked || paper.value.status !== 'grading') return;
  const jitter = Math.floor(Math.random() * 300);
  const base = isDocumentHidden() ? 5000 : 1500;
  const scaled = paperPollFailures > 0
    ? Math.min(15000, Math.round(base * Math.pow(1.6, Math.min(paperPollFailures, 4))))
    : base;
  const delay = scaled + jitter;
  paperPoll = setTimeout(() => {
    paperPoll = undefined;
    void pollPaperGrading(generation);
  }, delay);
}
async function applyLoadedPaper(saved: AssessmentAttempt, ticket: number, committedSignature?: string) {
  if (!currentOwner() || ticket !== generation) return;
  const wasCompleted = paper.value?.completed, wasLocked = paper.value?.locked;
  paperHydrated.value = true;
  paper.value = saved;
  if (saved.locked) {
    draftQueue = undefined;
    lastStatusSignature = committedSignature || computeLockedPaperSignature(saved) || lastStatusSignature;
    applyAnswers(saved.answers);
    persistLocal();
  } else if (wasLocked) {
    lastStatusSignature = '';
    pendingStatusSignature = '';
    pendingFullPaperRefresh = false;
    for (const id of saved.question_ids) drafts.value[id] ??= { answer: '', code: '' };
    applyAnswers(saved.answers);
    configureDraftQueue(saved, ticket, props.activityId);
    persistLocal();
  }
  if (saved.completed && !wasCompleted && saved.results.length) await advanceTask();
  schedulePaperPoll();
}
async function refreshPaper(ticket: number, committedSignature?: string) {
  try {
    const saved = await withGetSignal(readController?.signal, () =>
      api.get<AssessmentAttempt>(`/activities/${props.activityId}/assessment?classroom_id=${contextClassroomId}`),
    );
    if (!currentOwner() || ticket !== generation) return;
    clearTransientPaperPollError();
    pendingFullPaperRefresh = false;
    pendingStatusSignature = '';
    await applyLoadedPaper(saved, ticket, committedSignature);
  } catch (cause) {
    handlePaperPollFailure(cause, ticket);
  }
}
async function pollPaperGrading(ticket: number) {
  if (!currentOwner() || ticket !== generation || !paper.value?.locked || paper.value.status !== 'grading') return;
  if (paperPollInFlight) {
    paperPollQueued = true;
    return;
  }
  paperPollInFlight = true;
  try {
    if (statusEndpointUnsupported || pendingFullPaperRefresh) {
      await refreshPaper(ticket, pendingStatusSignature || undefined);
      return;
    }
    try {
      const statusRes = await withGetSignal(readController?.signal, () =>
        api.get<AssessmentStatusResponse | AssessmentAttempt>(
          `/activities/${props.activityId}/assessment/status?classroom_id=${contextClassroomId}`,
        ),
      );
      if (!currentOwner() || ticket !== generation || !paper.value) return;
      if ('answers' in statusRes && Array.isArray(statusRes.answers) && 'results' in statusRes && Array.isArray(statusRes.results)) {
        clearTransientPaperPollError();
        pendingFullPaperRefresh = false;
        pendingStatusSignature = '';
        await applyLoadedPaper(statusRes, ticket);
        return;
      }
      const light = statusRes as AssessmentStatusResponse;
      const missingBaselineWithSignature = Boolean(
        !lastStatusSignature && light.status_signature,
      );
      const sigChanged = Boolean(
        lastStatusSignature &&
          light.status_signature &&
          light.status_signature !== lastStatusSignature,
      );
      const needsFullRefresh =
        light.status !== 'grading' ||
        light.locked !== paper.value.locked ||
        light.graded_count !== markedCount.value ||
        light.revision !== paper.value.revision ||
        missingBaselineWithSignature ||
        sigChanged;
      if (needsFullRefresh) {
        pendingFullPaperRefresh = true;
        pendingStatusSignature = light.status_signature || '';
        await refreshPaper(ticket, pendingStatusSignature || undefined);
      } else {
        clearTransientPaperPollError();
        if (light.status_signature) {
          lastStatusSignature = light.status_signature;
        }
        schedulePaperPoll();
      }
    } catch (cause) {
      if (isAbortError(cause) || !currentOwner() || ticket !== generation) return;
      if (
        (cause instanceof ApiError && cause.status === 404) ||
        (cause && typeof cause === 'object' && 'status' in cause && (cause as { status?: unknown }).status === 404)
      ) {
        statusEndpointUnsupported = true;
        await refreshPaper(ticket);
        return;
      }
      handlePaperPollFailure(cause, ticket);
    }
  } finally {
    paperPollInFlight = false;
    if (paperPollQueued && currentOwner() && ticket === generation && paper.value?.locked && paper.value.status === 'grading') {
      paperPollQueued = false;
      clearTimeout(paperPoll);
      paperPoll = undefined;
      void pollPaperGrading(ticket);
    } else {
      paperPollQueued = false;
    }
  }
}
function onVisibilityChange() {
  if (!currentOwner() || !paper.value?.locked || paper.value.status !== 'grading') return;
  if (isDocumentHidden()) {
    if (!paperPollInFlight) schedulePaperPoll();
  } else {
    clearTimeout(paperPoll);
    paperPoll = undefined;
    void pollPaperGrading(generation);
  }
}
function onBeforeUnload() {
  if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value)) flushLocalAssessmentDraft();
}
function cite(id: number, page: number) { session.navigate({ kind: 'material', material_id: id, chapter_id:session.taskChapters.find(c => c.id === activity.value?.chapter_id && c.tasks.some(t => t.material_id === id))?.id, page_no: page }); }
watch(() => props.activityId, load);
watch(ownerActive, active => {
  if (!active) {
    if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value) && !resetInvalidated()) {
      flushLocalAssessmentDraft();
    } else {
      if (localSaveTimer !== undefined) { clearTimeout(localSaveTimer); localSaveTimer = undefined; }
      pendingLocalDraft = undefined;
    }
    clearTimeout(saveTimer);
    browserSubmission?.abort();
    readController?.abort();
  }
}, { flush: 'sync' });
watch(sidebarCollapsed, value => { if (value) showAssistant.value = false; });
onMounted(() => { compactMedia = window.matchMedia?.('(max-width: 900px), (max-height: 540px)'); updateCompact(); compactMedia?.addEventListener('change', updateCompact); document.addEventListener('visibilitychange', onVisibilityChange); window.addEventListener('beforeunload', onBeforeUnload); unregisterPreparation = session.registerRestartPreparation(prepareRestart); void load(); });
onBeforeUnmount(() => {
  browserSubmission?.abort();
  readController?.abort();
  clearTimeout(saveTimer);
  if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value) && !resetInvalidated()) {
    flushLocalAssessmentDraft();
  } else {
    if (localSaveTimer !== undefined) { clearTimeout(localSaveTimer); localSaveTimer = undefined; }
    pendingLocalDraft = undefined;
  }
  const finalSave = draftQueue ? trackDraftTask(draftQueue.flush()) : Promise.resolve();
  closed = true;
  clearTimeout(paperPoll);
  for (const timer of polls.values()) clearTimeout(timer);
  polls.clear();
  questionPollQueue.length = 0;
  queuedQuestionPollIds.clear();
  compactMedia?.removeEventListener('change', updateCompact);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('beforeunload', onBeforeUnload);
  void Promise.allSettled([finalSave, ...draftTasks, ...mutationTasks]).finally(() => unregisterPreparation?.());
});
defineExpose({ edit, submitPaper });
</script>
