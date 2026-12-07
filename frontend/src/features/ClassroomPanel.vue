<template>
  <section class="town-workspace classroom-workspace">
    <div class="town-book">
      <aside class="town-sidebar">
        <nav class="town-directory" aria-label="班级目录">
          <button
            v-for="item in sections"
            :key="item.key"
            type="button"
            class="town-directory-item"
            :class="{ 'is-current': section === item.key }"
            :aria-pressed="section === item.key"
            :disabled="busy"
            @click="selectSection(item.key)"
          >
            <GameIcon :name="item.icon" />
            <span>{{ item.label }}</span>
          </button>
        </nav>
        <div class="classroom-sidebar-summary">
          <GameIcon name="people" />
          <span>已加入 <strong>{{ session.classes.length }}</strong> 个班级</span>
        </div>
      </aside>

      <main class="town-content classroom-content">
        <p v-if="error" class="classroom-message is-error" role="alert">
          <GameIcon name="alertCircle" />
          <span>{{ error }}</span>
        </p>
        <p v-if="message" class="classroom-message" role="status">
          <GameIcon name="check" />
          <span>{{ message }}</span>
        </p>

        <!-- 当前班级 -->
        <template v-if="section === 'current'">
          <template v-if="currentClass">
            <section class="current-classroom" aria-label="当前班级">
              <div class="current-classroom-hero">
                <div class="current-classroom-header">
                  <div class="classroom-emblem" aria-hidden="true">
                    <GameIcon name="people" />
                  </div>
                  <div class="current-classroom-title-block">
                    <div class="current-classroom-title-row">
                      <h3>{{ currentClass.name }}</h3>
                      <span class="classroom-pill is-current">
                        <GameIcon name="compass" />当前班级
                      </span>
                      <span
                        v-if="availableChapters > 0 && completedChapters === availableChapters"
                        class="classroom-pill is-cleared"
                      >
                        <GameIcon name="check" />全部通关
                      </span>
                    </div>
                    <ul class="classroom-meta-strip">
                      <li v-if="currentClass.teacher_name">
                        <GameIcon name="people" />
                        <span>授课教师：{{ currentClass.teacher_name }}</span>
                      </li>
                      <li>
                        <GameIcon name="book" />
                        <span>课程：{{ currentClass.course_name || "尚未安排课程" }}</span>
                      </li>
                      <li v-if="session.user?.name">
                        <GameIcon name="leaf" />
                        <span>学习者：{{ session.user.name }}</span>
                      </li>
                    </ul>
                  </div>
                </div>

                <div v-if="hasProgress" class="classroom-progress-ribbon" aria-label="整体学习进度">
                  <div class="classroom-metric">
                    <div class="classroom-metric-head">
                      <span class="classroom-metric-label">
                        <GameIcon name="journal" />
                        <span>{{ availableChapters }} 章已开放 · {{ completedChapters }} 章已完成</span>
                      </span>
                      <span class="classroom-metric-value">
                        {{ chapterProgressPercent }}%
                      </span>
                    </div>
                    <progress
                      class="support-progress-bar"
                      :max="Math.max(1, availableChapters)"
                      :value="completedChapters"
                      aria-label="章节完成进度"
                    />
                  </div>

                  <div class="classroom-metric">
                    <div class="classroom-metric-head">
                      <span class="classroom-metric-label">
                        <GameIcon name="star" class="classroom-star-icon" />
                        <span>{{ overallStarLabel }}</span>
                      </span>
                      <span v-if="overallStars.totalMax > 0" class="classroom-metric-value">
                        {{ starProgressPercent }}%
                      </span>
                    </div>
                    <progress
                      class="support-progress-bar classroom-star-bar"
                      :max="Math.max(1, overallStars.totalMax)"
                      :value="Math.min(overallStars.earned, Math.max(1, overallStars.totalMax))"
                      aria-label="整体星数进度"
                    />
                  </div>
                </div>
              </div>
            </section>

            <div v-if="!hasProgress" class="town-empty">
              <p>当前班级的章节进度尚未载入。</p>
              <button type="button" class="town-secondary" :disabled="busy" @click="reloadProgress">
                {{ refreshing ? "正在载入…" : "重新载入进度" }}
              </button>
            </div>
            <section v-else class="classroom-guidance" aria-label="当前推进指引">
              <div
                class="classroom-next-goal"
                :class="{
                  'is-cleared': !nextGoal && availableChapters > 0 && completedChapters === availableChapters,
                  'is-empty': !nextGoal && availableChapters === 0,
                }"
              >
                <span class="classroom-goal-icon" aria-hidden="true">
                  <GameIcon
                    :name="
                      nextGoal
                        ? nextGoal.priority === 'amendment'
                          ? 'alertCircle'
                          : nextGoal.priority === 'boss'
                            ? 'shield'
                            : 'sparkles'
                        : availableChapters > 0 && completedChapters === availableChapters
                          ? 'trophy'
                          : 'compass'
                    "
                  />
                </span>
                <div class="classroom-goal-copy">
                  <span class="classroom-goal-eyebrow">
                    {{
                      nextGoal
                        ? nextGoal.priority === "amendment"
                          ? "优先待办"
                          : nextGoal.priority === "boss"
                            ? "考核已解锁"
                            : "当前推进"
                        : availableChapters > 0 && completedChapters === availableChapters
                          ? "阶段达成"
                          : "班级动态"
                    }}
                  </span>
                  <p v-if="nextGoal" class="classroom-goal-text">
                    <ChapterNumber :number="nextGoal.chapter.order_index" />
                    <span>{{ nextGoal.chapter.title }} · {{ nextGoal.title }}</span>
                  </p>
                  <p v-else-if="availableChapters > 0 && completedChapters === availableChapters" class="classroom-goal-text">
                    <span>当前开放的全部章节均已通关，可前往任务志回顾或挑战未满星任务。</span>
                  </p>
                  <p v-else-if="availableChapters === 0" class="classroom-goal-text">
                    <span>老师尚未开放课程章节，可以先在青松学镇四处看看。</span>
                  </p>
                  <p v-else class="classroom-goal-text">
                    <span>继续完成本章课件阅读、练习与章节考试，逐步点亮全部章节。</span>
                  </p>
                </div>
                <button
                  type="button"
                  class="town-primary classroom-journal-btn"
                  @click="session.open(nextGoal ? { kind: 'journal', chapter_id: nextGoal.chapter.id } : { kind: 'journal' })"
                >
                  <GameIcon name="journal" />
                  <span>前往任务志</span>
                </button>
              </div>
            </section>

            <section v-if="hasProgress" class="classroom-chapters" aria-label="开放章节进度">
              <div class="classroom-section-head">
                <h4 class="game-card-title">
                  <GameIcon name="chart" />
                  <span>开放章节一览</span>
                </h4>
                <span class="classroom-section-meta">
                  {{ completedChapters }} / {{ availableChapters }} 章已通关
                </span>
              </div>

              <div v-if="chapterCards.length" class="classroom-chapter-grid">
                <button
                  v-for="chapter in chapterCards"
                  :key="chapter.id"
                  type="button"
                  class="classroom-chapter-card"
                  :class="{
                    'is-current': chapter.isCurrent,
                    'is-cleared': chapter.cleared,
                    'is-locked': !chapter.unlocked,
                  }"
                  :disabled="!chapter.unlocked"
                  :aria-label="`打开任务志查看第 ${chapter.order_index} 章 ${chapter.title}`"
                  @click="openChapterInJournal(chapter.id)"
                >
                  <div class="classroom-chapter-card-head">
                    <ChapterNumber :number="chapter.order_index" />
                    <span v-if="chapter.isCurrent" class="chapter-mini-badge is-current">当前所在</span>
                    <span v-else-if="!chapter.unlocked" class="chapter-mini-badge is-locked">
                      <GameIcon name="lock" />未解锁
                    </span>
                    <span v-else-if="chapter.bossReopened > 0" class="chapter-mini-badge is-reopened">
                      待补答
                    </span>
                    <span v-else-if="chapter.cleared" class="chapter-mini-badge is-cleared">
                      <GameIcon name="check" />已通关
                    </span>
                    <span v-else class="chapter-mini-badge is-active">进行中</span>
                  </div>

                  <strong class="classroom-chapter-title">{{ chapter.title }}</strong>

                  <div class="classroom-chapter-progress">
                    <div class="classroom-chapter-progress-row">
                      <span class="classroom-chapter-stars">
                        <GameIcon name="star" class="classroom-star-icon" />
                        <span>{{ chapter.starText }}</span>
                      </span>
                      <span class="classroom-chapter-pct">{{ chapter.percentText }}</span>
                    </div>
                    <progress
                      class="support-progress-bar"
                      :max="chapter.progressMax"
                      :value="chapter.progressValue"
                      :aria-label="`第 ${chapter.order_index} 章星数进度`"
                    />
                  </div>
                </button>
              </div>

              <div v-else class="classroom-chapters-empty">
                <GameIcon name="clock" />
                <span>当前班级暂无已开放章节，开放后这里会汇总展示各章星数与通关进度。</span>
              </div>
            </section>
          </template>

          <div v-else class="town-empty classroom-no-current">
            <GameIcon name="people" />
            <h3>尚未选择班级</h3>
            <p v-if="session.user?.town_preview">当前体验会话尚未分配班级。</p>
            <p v-else-if="session.canJoinClassroom">选择已加入的班级，或使用教师提供的加入码加入新班级。</p>
            <p v-else>请选择可用班级。</p>
            <div class="classroom-actions">
              <button
                v-if="!session.user?.town_preview && session.classes.length"
                type="button"
                class="town-primary"
                @click="selectSection('switch')"
              >
                选择班级
              </button>
              <button
                v-if="session.canJoinClassroom"
                type="button"
                class="town-secondary"
                @click="selectSection('join')"
              >
                加入班级
              </button>
            </div>
          </div>
        </template>

        <!-- 切换班级（章节卡片网格风格） -->
        <section v-else-if="section === 'switch'" class="classroom-switch" aria-label="切换班级">
          <header class="classroom-view-header">
            <div class="classroom-view-title">
              <h3 class="game-card-title">
                <GameIcon name="refresh" />
                <span>切换班级</span>
              </h3>
              <p>选择要进入的班级空间，各班级的学习进度与星级记录相互独立保存。</p>
            </div>
            <span class="classroom-count-pill">已加入 {{ session.classes.length }} 个班级</span>
          </header>

          <div v-if="session.classes.length" class="classroom-card-grid">
            <article
              v-for="classroom in session.classes"
              :key="classroom.id"
              class="classroom-card"
              :class="{ 'is-current': session.classroomId === classroom.id }"
            >
              <header class="classroom-card-head">
                <div class="classroom-card-identity">
                  <span class="classroom-card-emblem" aria-hidden="true">
                    <GameIcon name="people" />
                  </span>
                  <h4>{{ classroom.name }}</h4>
                </div>
                <span
                  class="classroom-card-badge"
                  :class="session.classroomId === classroom.id ? 'is-current' : 'is-joined'"
                >
                  <GameIcon :name="session.classroomId === classroom.id ? 'compass' : 'check'" />
                  <span>{{ session.classroomId === classroom.id ? "当前所在" : "已加入" }}</span>
                </span>
              </header>

              <dl class="classroom-card-meta">
                <div class="classroom-card-meta-row">
                  <dt>
                    <span class="classroom-meta-icon" aria-hidden="true">
                      <GameIcon name="book" />
                    </span>
                    <span>所属课程</span>
                  </dt>
                  <dd>{{ classroom.course_name || "尚未安排课程" }}</dd>
                </div>
                <div class="classroom-card-meta-row">
                  <dt>
                    <span class="classroom-meta-icon" aria-hidden="true">
                      <GameIcon name="people" />
                    </span>
                    <span>授课教师</span>
                  </dt>
                  <dd>{{ classroom.teacher_name || "未设置教师" }}</dd>
                </div>
              </dl>

              <div
                v-if="session.classroomId === classroom.id && hasProgress"
                class="classroom-card-progress"
              >
                <div class="classroom-card-progress-head">
                  <span class="classroom-card-progress-label">
                    <GameIcon name="star" class="classroom-star-icon" />
                    <span>{{ overallStarLabel }}</span>
                  </span>
                  <span class="classroom-card-progress-sub">
                    {{ completedChapters }} / {{ availableChapters }} 章
                  </span>
                </div>
                <progress
                  class="support-progress-bar"
                  :max="Math.max(1, overallStars.totalMax || availableChapters)"
                  :value="overallStars.totalMax > 0 ? Math.min(overallStars.earned, overallStars.totalMax) : completedChapters"
                  :aria-label="`${classroom.name}学习进度`"
                />
              </div>
              <p v-else-if="session.classroomId !== classroom.id" class="classroom-card-hint">
                切换后将载入该班级的开放章节与个人进度。
              </p>

              <button
                type="button"
                class="classroom-card-action"
                :class="
                  session.classroomId === classroom.id
                    ? 'town-secondary is-current-action'
                    : 'town-primary primary'
                "
                :disabled="busy || session.classroomId === classroom.id"
                :aria-label="`${session.classroomId === classroom.id ? '当前班级' : '切换到'}：${classroom.name}`"
                @click="switchClass(classroom.id)"
              >
                <GameIcon
                  :name="
                    switchingId === classroom.id
                      ? 'spinner'
                      : session.classroomId === classroom.id
                        ? 'leaf'
                        : 'arrowRight'
                  "
                  :class="{ 'is-spinning': switchingId === classroom.id }"
                />
                <span>{{
                  switchingId === classroom.id
                    ? "正在切换…"
                    : session.classroomId === classroom.id
                      ? "当前班级"
                      : "切换至此班"
                }}</span>
              </button>
            </article>

            <button
              v-if="session.canJoinClassroom"
              type="button"
              class="classroom-card classroom-card--add"
              :disabled="busy"
              @click="selectSection('join')"
            >
              <span class="classroom-add-icon" aria-hidden="true">
                <GameIcon name="plus" />
              </span>
              <strong>加入新班级</strong>
              <span>输入教师提供的加入码，开启更多课程旅程</span>
            </button>
          </div>

          <div v-else class="town-empty classroom-switch-empty">
            <GameIcon name="people" />
            <p>还没有加入任何班级。</p>
            <button
              v-if="session.canJoinClassroom"
              type="button"
              class="town-primary"
              @click="selectSection('join')"
            >
              <GameIcon name="plus" />
              <span>加入班级</span>
            </button>
          </div>
        </section>

        <!-- 加入新班级（清爽无冗余嵌套框） -->
        <section v-else class="classroom-join" aria-label="加入新班级">
          <div class="classroom-join-canvas">
            <div class="classroom-join-hero">
              <div class="classroom-join-badge" aria-hidden="true">
                <GameIcon name="plus" />
              </div>
              <h3>加入新班级</h3>
              <p class="classroom-join-lead">
                输入任课教师提供的班级加入码，即可将该班级添加到你的学镇名册中。
              </p>
            </div>

            <form class="classroom-join-form" @submit.prevent="join">
              <label class="classroom-join-label" for="classroom-join-code">班级加入码</label>
              <div class="classroom-join-bar">
                <input
                  id="classroom-join-code"
                  v-model="joinCode"
                  type="text"
                  placeholder="输入教师提供的加入码"
                  autocomplete="off"
                  required
                  :disabled="busy"
                />
                <button
                  type="submit"
                  class="town-primary classroom-join-submit"
                  :disabled="busy || !joinCode.trim()"
                >
                  <GameIcon :name="joining ? 'spinner' : 'arrowRight'" :class="{ 'is-spinning': joining }" />
                  <span>{{ joining ? "正在加入…" : "加入班级" }}</span>
                </button>
              </div>
            </form>

            <ul class="classroom-join-tips" aria-label="入班提示">
              <li>
                <span class="join-tip-icon" aria-hidden="true"><GameIcon name="refresh" /></span>
                <div>
                  <strong>随时自由切换</strong>
                  <span>加入后可随时在「切换班级」中进入新班级，不会打断当前所在班级。</span>
                </div>
              </li>
              <li>
                <span class="join-tip-icon" aria-hidden="true"><GameIcon name="shield" /></span>
                <div>
                  <strong>记录完整保留</strong>
                  <span>原有班级的章节进度、获得星级与练习记录都会完整保留、互不影响。</span>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </main>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import ChapterNumber from "../shared/ChapterNumber.vue";
import GameIcon from "../shared/GameIcon.vue";
import { useSession } from "../shared/session";
import { api } from "../shared/api";
import { chapterGoals, chapterStarSummary } from "../shared/chapterTasks";

type Section = "current" | "switch" | "join";

const allSections = [
  { key: "current", label: "当前班级", icon: "people" },
  { key: "switch", label: "切换班级", icon: "refresh" },
  { key: "join", label: "加入班级", icon: "plus" },
] as const;

const session = useSession();
const section = ref<Section>("current");
const joinCode = ref("");
const switchingId = ref<number | null>(null);
const joining = ref(false);
const refreshing = ref(false);
const error = ref("");
const message = ref("");

const sections = computed(() =>
  allSections.filter(item => item.key === "current" ||
    (item.key === "join" ? session.canJoinClassroom : !session.user?.town_preview)),
);
const busy = computed(() => switchingId.value !== null || joining.value || refreshing.value);
const currentClass = computed(() =>
  session.classes.find((item) => item.id === session.classroomId),
);

const orderedTaskChapters = computed(() =>
  [...session.taskChapters].sort((a, b) => a.order_index - b.order_index || a.id - b.id),
);

const hasProgress = computed(() => session.tasksLoaded || orderedTaskChapters.value.length > 0);
const availableChapters = computed(() => orderedTaskChapters.value.length);
const completedChapters = computed(() =>
  orderedTaskChapters.value.filter((c) => {
    const summary = chapterStarSummary(c);
    return Boolean(summary?.chapterCleared || c.completed);
  }).length,
);

const overallStars = computed(() => {
  let earned = 0;
  let totalMax = 0;
  for (const chapter of orderedTaskChapters.value) {
    const summary = chapterStarSummary(chapter);
    if (!summary) continue;
    earned += summary.earned;
    totalMax += summary.totalMax;
  }
  return { earned, totalMax };
});

const overallStarLabel = computed(() => {
  if (overallStars.value.totalMax > 0) {
    return `累计星数 ${overallStars.value.earned} / ${overallStars.value.totalMax} ★`;
  }
  if (overallStars.value.earned > 0) {
    return `累计星数 ${overallStars.value.earned} ★`;
  }
  return "暂未布置星级任务";
});

const chapterProgressPercent = computed(() =>
  availableChapters.value > 0
    ? Math.min(100, Math.floor((completedChapters.value / availableChapters.value) * 100))
    : 0,
);

const starProgressPercent = computed(() =>
  overallStars.value.totalMax > 0
    ? Math.min(100, Math.floor((overallStars.value.earned / overallStars.value.totalMax) * 100))
    : 0,
);

const allGoals = computed(() => chapterGoals(orderedTaskChapters.value, session.world?.npcs));
const nextGoal = computed(() => allGoals.value.find(goal => session.isChapterUnlocked(goal.chapter.id)));

const chapterCards = computed(() =>
  orderedTaskChapters.value.map((chapter) => {
    const summary = chapterStarSummary(chapter);
    const unlocked = session.isChapterUnlocked(chapter.id);
    const cleared = Boolean(summary?.chapterCleared || chapter.completed);
    const bossReopened = summary?.bossReopened ?? 0;
    const isCurrent = chapter.id === session.currentChapterId;
    const earned = summary?.earned ?? 0;
    const totalMax = summary?.totalMax ?? 0;
    const threshold = summary?.threshold ?? 0;
    const target = threshold || totalMax;
    const progressMax = Math.max(1, target);
    const progressValue = target > 0 ? Math.min(earned, target) : cleared ? 1 : 0;
    const starText = threshold > 0
      ? `门槛 ${earned} / ${threshold} ★`
      : totalMax > 0 ? `${earned} / ${totalMax} ★` : "无星级任务";
    const percentText = target > 0 || cleared ? `${Math.floor(100 * progressValue / progressMax)}%` : "—";
    return {
      id: chapter.id,
      order_index: chapter.order_index,
      title: chapter.title,
      unlocked,
      cleared,
      bossReopened,
      isCurrent,
      starText,
      percentText,
      progressMax,
      progressValue,
    };
  }),
);

let disposed = false;
let operation = 0;
const currentOperation = (owner: number | undefined, generation: number) =>
  !disposed && session.user?.id === owner && generation === operation;

watch([() => session.user?.id, () => session.user?.town_preview], () => {
  operation++;
  section.value = "current";
  switchingId.value = null;
  joining.value = false;
  refreshing.value = false;
  joinCode.value = "";
  error.value = "";
  message.value = "";
}, { flush: "sync" });

onBeforeUnmount(() => {
  disposed = true;
  operation++;
});

function selectSection(next: Section) {
  if (busy.value || !sections.value.some(item => item.key === next)) return;
  section.value = next;
  error.value = "";
  message.value = "";
}

function openChapterInJournal(chapterId: number) {
  if (session.isChapterUnlocked(chapterId)) session.open({ kind: "journal", chapter_id: chapterId });
}

async function reloadProgress() {
  if (busy.value) return;
  const owner = session.user?.id;
  const generation = ++operation;
  refreshing.value = true;
  error.value = "";
  try {
    await session.refreshTasks({ force: true });
  } catch (cause) {
    if (currentOperation(owner, generation)) {
      error.value = cause instanceof Error ? cause.message : "章节进度载入失败，请重试。";
    }
  } finally {
    if (currentOperation(owner, generation)) refreshing.value = false;
  }
}

async function switchClass(id: number) {
  if (session.user?.town_preview || busy.value || id === session.classroomId) return;
  const owner = session.user?.id;
  const generation = ++operation;
  switchingId.value = id;
  error.value = "";
  message.value = "";
  try {
    const switched = await session.switchClassroom(id);
    if (!switched || session.classroomId !== id || !currentOperation(owner, generation)) return;
    section.value = "current";
    message.value = `已切换到${currentClass.value?.name ?? "所选班级"}。`;
  } catch (cause) {
    if (currentOperation(owner, generation)) {
      if (session.classroomId === id) section.value = "current";
      error.value = cause instanceof Error ? cause.message : "班级资料载入失败，请重试。";
    }
  } finally {
    if (currentOperation(owner, generation)) switchingId.value = null;
  }
}

async function join() {
  const code = joinCode.value.trim();
  if (!session.canJoinClassroom || busy.value || !code) return;
  const owner = session.user?.id;
  const generation = ++operation;
  joining.value = true;
  error.value = "";
  message.value = "";
  try {
    await api.post("/classrooms/join", { join_code: code });
    if (!currentOperation(owner, generation)) return;
    await session.load();
    if (!currentOperation(owner, generation)) return;
    joinCode.value = "";
    section.value = "switch";
    message.value = "已加入班级，可以在列表中选择切换。";
  } catch (cause) {
    if (currentOperation(owner, generation)) {
      error.value = cause instanceof Error ? cause.message : "加入班级失败，请重试。";
    }
  } finally {
    if (currentOperation(owner, generation)) joining.value = false;
  }
}
</script>

<style scoped>
.classroom-sidebar-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 16px 8px 0;
  padding-top: 12px;
  border-top: 1px solid #d7c7a980;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.classroom-sidebar-summary > svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--game-forest);
}

.classroom-sidebar-summary strong {
  color: var(--game-forest);
  font-variant-numeric: tabular-nums;
}

.classroom-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 20px;
}

.classroom-message {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 14px;
  border: 1px solid #b7c9a6;
  border-radius: var(--game-control-radius);
  background: #e7f0de;
  color: #2f553b;
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.classroom-message > .game-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.classroom-message.is-error {
  border-color: #d9afa0;
  background: #f9ebe4;
  color: #8f3b2a;
}

/* 当前班级横幅（无嵌套重框） */
.current-classroom-hero {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  border-radius: var(--game-radius);
  background: linear-gradient(135deg, #e7efe0 0%, #f2f4e7 52%, #faf4e6 100%);
  border: 1px solid #c7d4b9;
}

.current-classroom-header {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.classroom-emblem {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--game-forest);
  color: #f9edce;
}

.classroom-emblem > .game-icon {
  width: 24px;
  height: 24px;
}

.current-classroom-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.current-classroom-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.current-classroom h3 {
  margin: 0;
  color: var(--game-forest);
  font-size: 1.3rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.classroom-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}

.classroom-pill > .game-icon {
  width: 13px;
  height: 13px;
}

.classroom-pill.is-current {
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.classroom-pill.is-cleared {
  border: 1px solid #a9be99;
  background: #fffaf0;
  color: var(--game-forest);
}

.classroom-meta-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: #5b5241;
  font-size: var(--game-label-size);
}

.classroom-meta-strip li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.classroom-meta-strip .game-icon {
  width: 15px;
  height: 15px;
  color: var(--game-forest);
  opacity: 0.8;
  flex-shrink: 0;
}

.classroom-progress-ribbon {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  padding-top: 14px;
  border-top: 1px solid #ccd7bf;
}

.classroom-metric {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.classroom-metric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.classroom-metric-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: #3f4e3c;
  font-weight: 600;
}

.classroom-metric-label > .game-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--game-forest);
}

.classroom-metric-value {
  color: var(--game-forest);
  font-weight: 700;
  white-space: nowrap;
}

.classroom-star-icon {
  color: #c5851b;
  fill: #e8b548;
}

.classroom-progress-ribbon .support-progress-bar {
  --support-bar-height: 7px;
  --support-bar-track: #d9e1cf;
}

.classroom-star-bar {
  --support-bar-fill: #c98a1c;
}

/* 当前推进指引条 */
.classroom-next-goal {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 14px;
  padding: 14px 16px;
  border-radius: var(--game-radius);
  background: #fbf2dd;
  border: 1px solid #e1cb9e;
}

.classroom-next-goal.is-cleared {
  background: #ebf2e4;
  border-color: #bfd0b1;
}

.classroom-next-goal.is-empty {
  background: #f5efe1;
  border-color: #dfd2b9;
}

.classroom-goal-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9px;
  background: #f3e0b6;
  color: #8f5c14;
}

.classroom-next-goal.is-cleared .classroom-goal-icon {
  background: #d8e7cb;
  color: var(--game-forest);
}

.classroom-next-goal.is-empty .classroom-goal-icon {
  background: #e9dec8;
  color: var(--game-muted);
}

.classroom-goal-icon > .game-icon {
  width: 18px;
  height: 18px;
}

.classroom-goal-copy {
  flex: 1 1 14rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.classroom-goal-eyebrow {
  font-size: var(--game-caption-size);
  font-weight: 700;
  color: #8a5a12;
}

.classroom-next-goal.is-cleared .classroom-goal-eyebrow {
  color: var(--game-forest);
}

.classroom-next-goal.is-empty .classroom-goal-eyebrow {
  color: var(--game-muted);
}

.classroom-goal-text {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  color: var(--game-ink);
  font-size: var(--game-body-size);
  font-weight: 500;
  line-height: 1.45;
}

.classroom-journal-btn {
  flex-shrink: 0;
}

/* 开放章节进度一览 */
.classroom-chapters {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.classroom-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}

.classroom-section-head .game-card-title {
  color: var(--game-forest);
}

.classroom-section-meta {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.classroom-chapter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 15.5rem), 1fr));
  gap: 10px;
}

.classroom-chapter-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 14px;
  border: 1px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  color: var(--game-ink);
  text-align: left;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.classroom-chapter-card:hover {
  border-color: #bfa982;
  background: #fffdf7;
}

.classroom-chapter-card.is-current {
  --chapter-badge-bg: var(--game-forest);
  --chapter-badge-border: var(--game-forest);
  --chapter-badge-color: var(--game-paper-raised);
  border-color: #9bb38c;
  background: linear-gradient(180deg, #ecf2e5 0%, #f8f9f2 100%);
}

.classroom-chapter-card.is-locked {
  border-color: #e4d8c3;
  background: #f5efe2;
}

.classroom-chapter-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.chapter-mini-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
}

.chapter-mini-badge > .game-icon {
  width: 12px;
  height: 12px;
}

.chapter-mini-badge.is-current {
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.chapter-mini-badge.is-cleared {
  background: #e1ecd8;
  color: var(--game-forest);
}

.chapter-mini-badge.is-reopened {
  background: #f9ebd0;
  color: #8f5614;
}

.chapter-mini-badge.is-locked {
  background: #ede3cf;
  color: #7b6950;
}

.chapter-mini-badge.is-active {
  background: #f4ecda;
  color: #776347;
}

.classroom-chapter-title {
  color: var(--game-forest);
  font-size: var(--game-body-size);
  font-weight: 600;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.classroom-chapter-card.is-locked .classroom-chapter-title {
  color: var(--game-muted);
}

.classroom-chapter-progress {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.classroom-chapter-progress-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.classroom-chapter-stars {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #5e503c;
  font-weight: 600;
}

.classroom-chapter-stars > .game-icon {
  width: 13px;
  height: 13px;
}

.classroom-chapter-pct {
  color: var(--game-muted);
  font-weight: 600;
}

.classroom-chapter-progress .support-progress-bar {
  --support-bar-height: 5px;
  --support-bar-track: #e4d9c3;
}

.classroom-chapters-empty {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px;
  border-radius: var(--game-control-radius);
  background: #f4edde;
  color: var(--game-muted);
  font-size: var(--game-label-size);
}

.classroom-chapters-empty > .game-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.classroom-no-current {
  margin: auto 0;
}

.classroom-no-current > svg {
  width: 34px;
  height: 34px;
  color: #9a845c;
}

.classroom-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
}

/* 切换班级（章节卡片风格） */
.classroom-switch {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.classroom-view-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid #e1d4bc;
}

.classroom-view-title {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.classroom-view-title .game-card-title {
  color: var(--game-forest);
  font-size: 1rem;
}

.classroom-view-title p {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.classroom-count-pill {
  align-self: center;
  padding: 3px 10px;
  border-radius: 999px;
  background: #efe7d5;
  color: #6b5a42;
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.classroom-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: 12px;
  align-items: stretch;
}

.classroom-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  color: var(--game-ink);
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.classroom-card:hover:not(.is-current) {
  border-color: #bfa982;
  background: #fffdf7;
}

.classroom-card.is-current {
  border-color: #93ac83;
  background: linear-gradient(180deg, #e8efe1 0%, #f3f6ec 52%, var(--game-paper-raised) 100%);
}

.classroom-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.classroom-card-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 10rem;
  min-width: 0;
}

.classroom-card-emblem {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 8px;
  background: #efe6d2;
  color: #7c6745;
}

.classroom-card.is-current .classroom-card-emblem {
  background: var(--game-forest);
  color: #f9edce;
}

.classroom-card-emblem > .game-icon {
  width: 18px;
  height: 18px;
}

.classroom-card-identity h4 {
  margin: 0;
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-size: 1.05rem;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.classroom-card-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  white-space: nowrap;
}

.classroom-card-badge > .game-icon {
  width: 13px;
  height: 13px;
}

.classroom-card-badge.is-current {
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.classroom-card-badge.is-joined {
  border: 1px solid #d5c7ab;
  background: #f3ebda;
  color: #6d5c43;
}

.classroom-card-meta {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 2px 12px;
  border: 1px solid #e6dac2;
  border-radius: var(--game-control-radius);
  background: #fffcf5;
}

.classroom-card.is-current .classroom-card-meta {
  border-color: #c8d5bc;
  background: #fcfdf9;
}

.classroom-card-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 8px 0;
  border-bottom: 1px solid #efe5d0;
}

.classroom-card-meta-row:last-child {
  border-bottom: 0;
}

.classroom-card-meta-row dt {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.classroom-meta-icon {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: #f4ecdc;
  color: var(--game-forest);
}

.classroom-meta-icon > .game-icon {
  width: 13px;
  height: 13px;
}

.classroom-card-meta-row dd {
  margin: 0;
  margin-left: auto;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  font-weight: 600;
  text-align: end;
  overflow-wrap: anywhere;
}

.classroom-card-progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid #c5d3b8;
  border-radius: var(--game-control-radius);
  background: #fafcf6;
}

.classroom-card-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.classroom-card-progress-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--game-ink);
  font-weight: 600;
}

.classroom-card-progress-label > .game-icon {
  width: 14px;
  height: 14px;
}

.classroom-card-progress-sub {
  color: var(--game-forest);
  font-weight: 600;
}

.classroom-card-progress .support-progress-bar {
  --support-bar-height: 6px;
  --support-bar-track: #dde4d5;
}

.classroom-card-hint {
  margin: 0;
  padding: 8px 4px 2px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.classroom-card-action {
  width: 100%;
  margin-top: auto;
}

.classroom-card-action.is-current-action:disabled {
  border-color: #c2cfb5;
  background: #e4ecdd;
  color: var(--game-forest);
  opacity: 0.85;
}

.classroom-card--add {
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  min-height: 14rem;
  border: 1.5px dashed #cbb896;
  background: #f7f0e2;
  color: var(--game-muted);
  cursor: pointer;
}

.classroom-card--add:hover:not(:disabled) {
  border-color: #8ea885;
  background: #f3f6ec;
  color: var(--game-forest);
}

.classroom-add-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #ede3cd;
  color: var(--game-forest);
}

.classroom-card--add:hover:not(:disabled) .classroom-add-icon {
  background: var(--game-forest);
  color: var(--game-paper-raised);
}

.classroom-add-icon > .game-icon {
  width: 22px;
  height: 22px;
}

.classroom-card--add strong {
  color: var(--game-forest);
  font-size: var(--game-body-size);
}

.classroom-card--add span:last-child {
  max-width: 16rem;
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.classroom-switch-empty p {
  margin: 0 0 12px;
}

/* 加入新班级（清爽舒展无嵌套重框） */
.classroom-join {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 12px 0;
}

.classroom-join-canvas {
  width: 100%;
  max-width: 38rem;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.classroom-join-hero {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.classroom-join-badge {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: linear-gradient(135deg, #284b43 0%, #376457 100%);
  color: #f8eac6;
}

.classroom-join-badge > .game-icon {
  width: 24px;
  height: 24px;
}

.classroom-workspace .town-content .classroom-join-hero h3 {
  margin: 0;
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-size: 1.625rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0.01em;
}

.classroom-join-lead {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-body-size);
  line-height: 1.6;
}

.classroom-join-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.classroom-join-label {
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-weight: 600;
}

.classroom-join-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 5px 5px 14px;
  border: 1.5px solid #cbb793;
  border-radius: 10px;
  background: #fffdf7;
  transition: border-color 0.15s ease;
}

.classroom-join-bar:focus-within {
  border-color: var(--game-forest);
}

.classroom-workspace .classroom-join-form .classroom-join-bar input[type="text"] {
  flex: 1;
  min-width: 0;
  min-height: 38px;
  padding: 4px 4px;
  border: 0;
  border-radius: 0;
  background-color: transparent;
  font-size: var(--game-body-size);
}

.classroom-workspace .classroom-join-form .classroom-join-bar input[type="text"]:focus,
.classroom-workspace .classroom-join-form .classroom-join-bar input[type="text"]:focus-visible {
  border-color: transparent;
}

.classroom-join-submit {
  min-height: 38px;
  padding-inline: 18px;
  flex-shrink: 0;
}

.classroom-join-tips {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  margin: 0;
  padding: 18px 0 0;
  border-top: 1px solid #e4d7be;
  list-style: none;
}

.classroom-join-tips li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.classroom-join-tips .join-tip-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 8px;
  background: #ece4d2;
  color: var(--game-forest);
}

.classroom-join-tips .join-tip-icon > .game-icon {
  display: block;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.classroom-join-tips strong {
  display: block;
  color: var(--game-forest);
  font-size: var(--game-label-size);
  margin-bottom: 3px;
}

.classroom-join-tips li > div > span {
  display: block;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.55;
}

.is-spinning {
  animation: classroom-spin 0.9s linear infinite;
}

@keyframes classroom-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 850px) {
  .classroom-progress-ribbon,
  .classroom-join-tips {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 650px) {
  .classroom-content {
    padding: 14px;
  }
  .classroom-sidebar-summary {
    display: none;
  }
  .classroom-join-bar {
    flex-direction: column;
    align-items: stretch;
    padding: 8px;
  }
  .classroom-join-submit {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .classroom-chapter-card,
  .classroom-card,
  .classroom-join-bar {
    transition: none;
  }
  .is-spinning {
    animation: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .classroom-chapter-card,
html[data-reduced-motion="true"] .game-workspace .classroom-card,
html[data-reduced-motion="true"] .game-workspace .classroom-join-bar {
  transition: none;
}

html[data-reduced-motion="true"] .game-workspace .classroom-workspace .is-spinning {
  animation: none;
}
</style>
