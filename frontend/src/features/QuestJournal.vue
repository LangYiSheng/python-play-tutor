<template>
  <section class="story-journal">
    <div v-if="session.taskChapters.length" class="journal-book">
      <aside class="journal-index" data-tutorial-target="journal-tasks">
        <GamePanelHeader icon="journal" title="章节任务" />
        <nav class="quest-directory" aria-label="章节任务">
          <section
            v-for="chapter in session.taskChapters"
            :key="chapter.id"
            class="quest-card"
            :class="{
              'is-current': chapter.id === selected?.id,
              'is-locked': !session.isChapterUnlocked(chapter.id),
            }"
          >
            <button class="chapter-title" :aria-pressed="chapter.id === selected?.id" @click="chapterId = chapter.id">
              <ChapterNumber :number="chapter.order_index"/>
              <strong>{{ chapter.title }}</strong>
              <span v-if="chapterStars(chapter) && session.isChapterUnlocked(chapter.id)" class="journal-chapter-stars">
                <GameIcon name="star" class="journal-star-mini" />
                <span>{{ chapterStars(chapter)!.earned }}/{{ chapterStars(chapter)!.threshold }}</span>
              </span>
              <GameIcon :name="!session.isChapterUnlocked(chapter.id) ? 'lock' : chapterStars(chapter)?.bossReopened ? 'alertCircle' : chapterStars(chapter)?.chapterCleared ? 'check' : 'chevron'"/>
            </button>
            <template v-if="session.isChapterUnlocked(chapter.id)">
              <button v-for="goal in goals.filter(g => g.chapter.id === chapter.id)" :key="goal.id" class="journal-goal" :aria-pressed="session.trackedQuest === goal.id" @click="track(goal)">
                <GameIcon :name="goal.priority === 'amendment' ? 'alertCircle' : goal.priority === 'boss' ? 'shield' : 'compass'"/>
                <span>{{ goal.title }}</span>
              </button>
            </template>
            <p v-else class="journal-locked-caption">需先通关前置章节</p>
          </section>
        </nav>
      </aside>
      <section v-if="selected" class="journal-detail-panel">
        <GamePanelHeader
          icon="target"
          title="章节详情"
          :detail="!selectedUnlocked ? '尚未解锁' : selectedSummary?.bossReopened ? '待补答更新题' : selectedSummary?.chapterCleared ? '本章已通关' : '本章探索中'"
        />
        <main class="quest-detail journal-entry">
          <header class="journal-detail-head">
            <h3><ChapterNumber :number="selected.order_index"/> <span>{{ selected.title }}</span></h3>
            <div v-if="selectedUnlocked && selected.tasks.length" class="game-segmented journal-filter" role="group" aria-label="筛选章节任务">
              <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">全部</button>
              <button type="button" :aria-pressed="filter === 'not_max'" @click="filter = 'not_max'">未满星</button>
              <button type="button" :aria-pressed="filter === 'recoverable'" @click="filter = 'recoverable'">可补星</button>
            </div>
          </header>
          <p v-if="selectedLockReason" class="journal-lock-notice" role="status">
            <GameIcon name="lock" />
            <span>{{ selectedLockReason }}</span>
          </p>
          <section v-if="selectedSummary && (selectedSummary.threshold > 0 || selectedSummary.totalMax > 0)" class="journal-objectives">
            <div>
              <h4 class="game-card-title">
                <GameIcon name="star" class="journal-gold-star" />
                <span>本章星数进度</span>
              </h4>
              <span class="journal-stars-summary">
                <strong>{{ selectedSummary.earned }} / {{ selectedSummary.threshold }} ★</strong>
                <template v-if="selectedSummary.totalMax > selectedSummary.threshold"> · 总上限 {{ selectedSummary.totalMax }}★</template>
              </span>
            </div>
            <progress
              class="support-progress-bar"
              aria-label="本章星数进度"
              :value="Math.min(selectedSummary.earned, Math.max(1, selectedSummary.threshold))"
              :max="Math.max(1, selectedSummary.threshold)"
            />
            <p class="journal-threshold-note">
              <template v-if="selectedSummary.bossReopened > 0">
                <GameIcon name="alertCircle" />
                <span>教师更新了本章考试部分题目，请前往镇长考场补答新增/已更新题目。</span>
              </template>
              <template v-else-if="selectedSummary.bossUnlocked && selectedSummary.bossTotal > 0 && !selectedSummary.bossCompleted">
                <GameIcon name="shield" />
                <span>星数已达标，镇长在考场等你参加本章考试！</span>
              </template>
              <template v-else-if="!selectedSummary.bossUnlocked && selectedSummary.threshold > selectedSummary.earned">
                <GameIcon name="target" />
                <span>再集 {{ selectedSummary.threshold - selectedSummary.earned }} 颗星即可解锁{{ selectedSummary.bossTotal > 0 ? "章节考试" : "下一章" }}（主线与支线任务均可计星）。</span>
              </template>
              <template v-else-if="selectedSummary.chapterCleared">
                <GameIcon name="check" />
                <span>本章已通关！还可继续冲刺未满星任务。</span>
              </template>
            </p>
          </section>

          <section v-if="nextStarLine && selectedUnlocked" class="journal-next-star" aria-label="寻找下一颗星">
            <GameIcon name="sparkles" class="journal-next-star-icon" />
            <div class="journal-next-star-copy">
              <strong>寻找下一颗星</strong>
              <span>{{ nextStarLine.text }}</span>
            </div>
            <button
              type="button"
              class="town-secondary"
              data-tutorial-target="journal-guide-btn"
              @click="guideToNextStar"
            >
              <span>自动带路</span><GameIcon name="compass" />
            </button>
          </section>

          <section v-if="filteredMainline.length" class="journal-checklist">
            <h4 class="game-card-title"><GameIcon name="target"/>主线<small class="section-sub">{{ filteredMainline.length }} 项</small></h4>
            <ol>
              <li
                v-for="task in filteredMainline"
                :key="task.id"
                :class="{ complete: taskStars(task) >= (task.max_stars ?? 3), ready: selectedUnlocked && taskStars(task) < (task.max_stars ?? 3) }"
              >
                <span class="node-icon" aria-hidden="true">
                  <GameIcon :name="task.kind === 'reading' ? 'book' : task.kind === 'programming' ? 'code' : 'practice'" />
                </span>
                <div class="task-summary">
                  <div class="task-summary-head">
                    <strong>{{ task.title }}</strong>
                    <StarRating :stars="taskStars(task)" :max="task.max_stars ?? 3" />
                  </div>
                  <small>{{ taskRoles[task.kind].label }} · {{ taskProgress(task) }}</small>
                </div>
                <button
                  class="town-secondary"
                  :disabled="!selectedUnlocked"
                  :title="selectedLockReason || undefined"
                  @click="session.guideTo({ target: taskRoles[task.kind].key, chapterId: selected.id })"
                >
                  <span>{{ selectedUnlocked ? taskRoles[task.kind].actionLabel : "尚未解锁" }}</span><GameIcon :name="selectedUnlocked ? 'compass' : 'lock'"/>
                </button>
              </li>
            </ol>
          </section>

          <section v-if="filteredSide.length" class="journal-checklist">
            <h4 class="game-card-title"><GameIcon name="sparkles"/>支线<small class="section-sub">{{ filteredSide.length }} 项</small></h4>
            <ol>
              <li
                v-for="task in filteredSide"
                :key="task.id"
                :class="{ complete: taskStars(task) >= (task.max_stars ?? 3), ready: selectedUnlocked && taskStars(task) < (task.max_stars ?? 3) }"
              >
                <span class="node-icon" aria-hidden="true">
                  <GameIcon :name="task.kind === 'reading' ? 'book' : task.kind === 'programming' ? 'code' : 'practice'" />
                </span>
                <div class="task-summary">
                  <div class="task-summary-head">
                    <strong>{{ task.title }}</strong>
                    <StarRating :stars="taskStars(task)" :max="task.max_stars ?? 3" />
                  </div>
                  <small>支线 · {{ taskRoles[task.kind].label }} · {{ taskProgress(task) }}</small>
                </div>
                <button
                  class="town-secondary"
                  :disabled="!selectedUnlocked"
                  :title="selectedLockReason || undefined"
                  @click="session.guideTo({ target: taskRoles[task.kind].key, chapterId: selected.id })"
                >
                  <span>{{ selectedUnlocked ? taskRoles[task.kind].actionLabel : "尚未解锁" }}</span><GameIcon :name="selectedUnlocked ? 'compass' : 'lock'"/>
                </button>
              </li>
            </ol>
          </section>

          <section v-if="filteredBoss.length" class="journal-checklist journal-checklist--boss">
            <h4 class="game-card-title"><GameIcon name="shield"/>章节考试</h4>
            <ol>
              <li
                v-for="task in filteredBoss"
                :key="task.id"
                :class="{
                  complete: task.completed && !task.reopened,
                  reopened: Boolean(task.reopened),
                  ready: selectedUnlocked && (!task.locked || task.reopened) && !task.completed,
                }"
              >
                <span class="node-icon" aria-hidden="true">
                  <GameIcon :name="task.reopened ? 'alertCircle' : task.completed ? 'check' : task.locked ? 'lock' : 'shield'" />
                </span>
                <div class="task-summary">
                  <div class="task-summary-head">
                    <strong>{{ task.title }}</strong>
                    <span v-if="task.reopened" class="boss-state-pill is-reopened">待补答</span>
                    <span v-else-if="task.completed" class="boss-state-pill is-done">{{ typeof task.score === 'number' ? `${task.score} 分` : '已完成' }}</span>
                    <span v-else-if="task.locked" class="boss-state-pill is-locked">未达门槛</span>
                    <span v-else class="boss-state-pill is-ready">已解锁</span>
                  </div>
                  <small>{{ taskProgress(task) }}</small>
                </div>
                <button
                  class="town-secondary"
                  :disabled="!selectedUnlocked"
                  :title="selectedLockReason || undefined"
                  @click="session.guideTo({ target: taskRoles.assessment.key, chapterId: selected.id })"
                >
                  <span>{{ selectedUnlocked ? (task.reopened ? "去补答" : taskRoles.assessment.actionLabel) : "尚未解锁" }}</span><GameIcon :name="selectedUnlocked ? 'compass' : 'lock'"/>
                </button>
              </li>
            </ol>
          </section>

          <p v-if="!selected.tasks.length" class="town-empty">本章暂无任务点。</p>
          <p v-else-if="!filteredMainline.length && !filteredSide.length && !filteredBoss.length" class="town-empty">当前筛选条件下没有匹配的任务。</p>
        </main>
      </section>
    </div>
    <p v-else class="town-empty">当前班级还没有开放章节。</p>
    <TutorialSpotlight
      module-id="journal"
      target='[data-tutorial-target="journal-tasks"]'
      placement="right"
      :action-label="hasJournalGuideNext ? '下一步' : '知道了'"
      :active="session.taskChapters.length > 0"
    />
    <TutorialSpotlight
      module-id="journal_guide"
      target='[data-tutorial-target="journal-guide-btn"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="showJournalGuide"
    />
  </section>
</template>
<script setup lang="ts">
import ChapterNumber from "../shared/ChapterNumber.vue";
import GamePanelHeader from "../shared/GamePanelHeader.vue";
import StarRating from "../shared/StarRating.vue";
import { computed, ref } from "vue";
import GameIcon from "../shared/GameIcon.vue";
import TutorialSpotlight from "./tutorial/TutorialSpotlight.vue";
import { useSession } from "../shared/session";
import { useTutorialGuide } from "../shared/tutorialGuide";
import {
  chapterGoals,
  chapterStarSummary,
  companionRoleName,
  hasInlineReadingRetry,
  isBossTask,
  isMainlineTask,
  isSideTask,
  npcKeyToTaskKind,
  taskProgress,
  taskRoles,
  taskStars,
  type ChapterStarSummary,
  type ChapterTask,
  type TaskChapter,
  type TaskKind,
} from "../shared/chapterTasks";

type JournalFilter = "all" | "not_max" | "recoverable";

const props = defineProps<{ initialChapterId?: number }>();
const session = useSession();
const tutorialGuide = useTutorialGuide();
const filter = ref<JournalFilter>("all");
const goals = computed(() => chapterGoals(session.taskChapters, session.world?.npcs));
const chapterId = ref(
  props.initialChapterId ?? goals.value.find(g => g.id === session.trackedQuest && session.isChapterUnlocked(g.chapter.id))?.chapter.id
    ?? session.currentChapterId
    ?? undefined,
);
const selected = computed(() => session.taskChapters.find(c => c.id === chapterId.value) ?? session.taskChapters[0]);
const selectedUnlocked = computed(() => Boolean(selected.value && session.isChapterUnlocked(selected.value.id)));
const selectedLockReason = computed(() => selected.value ? session.chapterLockReason(selected.value.id) : "");
const selectedSummary = computed(() => chapterStarSummary(selected.value));

function chapterStars(chapter: TaskChapter) {
  return chapterStarSummary(chapter);
}

function matchesFilter(task: ChapterTask): boolean {
  if (filter.value === "all") return true;
  if (isBossTask(task)) {
    return filter.value === "not_max" && (!task.completed || Boolean(task.reopened));
  }
  const stars = taskStars(task);
  const maxStars = task.max_stars ?? 3;
  if (filter.value === "not_max") {
    return stars < maxStars;
  }
  // recoverable: weak recovery available OR already started / partial stars < max
  return Boolean(
    task.round_summary?.can_weak_recovery ||
      (stars < maxStars &&
        (stars > 0 ||
          (task.inline_exercise_answered ?? 0) > (task.inline_exercise_correct ?? 0) ||
          (task.round_summary?.wrong_count ?? 0) > 0 ||
          task.current > 0)),
  );
}

const filteredMainline = computed(() =>
  (selected.value?.tasks ?? []).filter(t => isMainlineTask(t) && matchesFilter(t)),
);
const filteredSide = computed(() =>
  (selected.value?.tasks ?? []).filter(t => isSideTask(t) && matchesFilter(t)),
);
const filteredBoss = computed(() =>
  (selected.value?.tasks ?? []).filter(t => isBossTask(t) && matchesFilter(t)),
);

function formatNextStarGuidance(
  kind: TaskKind,
  task: ChapterTask | undefined,
  summary: ChapterStarSummary | null,
): string {
  const who = companionRoleName(kind, session.world?.npcs);
  const title = task?.title?.trim();

  if (kind === "reading") {
    if (task && title) {
      const inlineTotal = task.inline_exercise_total ?? 0;
      const readingComplete = task.total > 0 && task.current >= task.total;
      if (readingComplete && inlineTotal > 0) {
        if ((task.inline_exercise_answered ?? 0) < inlineTotal) {
          return `自动带你去图书馆找${who}，完成《${title}》剩余的随堂小测就能升星`;
        }
        if (hasInlineReadingRetry(task)) {
          return `自动带你去图书馆找${who}，改正《${title}》的随堂错题即可满星`;
        }
      }
      return `自动带你去图书馆找${who}，阅读《${title}》即可拿星`;
    }
    return `自动带你去图书馆找${who}，阅读课件即可拿星`;
  }

  if (kind === "objective") {
    return title
      ? `自动带你去练习屋找${who}，刷「${title}」即可拿星`
      : `自动带你去练习屋找${who}，刷客观题即可拿星`;
  }

  if (kind === "programming") {
    return title
      ? `自动带你去编程实验室找${who}，完成「${title}」即可拿星`
      : `自动带你去编程实验室找${who}，完成编程题即可拿星`;
  }

  if (kind === "assessment") {
    const placeAndRole = who === "镇长" ? "镇长考场" : `镇长考场找${who}`;
    if (task?.reopened || (summary?.bossReopened ?? 0) > 0) {
      return `考试有题目更新，自动带你去${placeAndRole}补答`;
    }
    if (summary && summary.threshold > 0 && summary.earned >= summary.threshold) {
      return `星星已集齐，自动带你去${placeAndRole}开启章节考试`;
    }
    return `自动带你去${placeAndRole}开启章节考试`;
  }

  return "自动为你定位可拿星的任务去处，一键直达";
}

const nextStarLine = computed<{ text: string; npcKey: string } | null>(() => {
  const ch = selected.value;
  if (!ch) return null;
  const summary = selectedSummary.value;

  const reopenedBoss = ch.tasks.find(t => isBossTask(t) && t.reopened);
  if (reopenedBoss) {
    return {
      text: formatNextStarGuidance("assessment", reopenedBoss, summary),
      npcKey: taskRoles.assessment.key,
    };
  }

  const readyBoss = ch.tasks.find(
    t =>
      isBossTask(t) &&
      !t.completed &&
      !t.handed_in &&
      (!t.locked || Boolean(summary?.bossUnlocked)),
  );
  if (readyBoss && (summary?.bossUnlocked || readyBoss.demo_bypassed)) {
    return {
      text: formatNextStarGuidance("assessment", readyBoss, summary),
      npcKey: taskRoles.assessment.key,
    };
  }

  const available = ch.tasks.filter(t =>
    !isBossTask(t) && !t.locked && !t.draft_preview && taskStars(t) < (t.max_stars ?? 3),
  );
  const rec = ch.next_star_recommendation;
  if (rec && !npcKeyToTaskKind(rec.npc_key)) return null;
  const candidate = available.find(t => t.id === rec?.task_id && taskRoles[t.kind].key === rec.npc_key)
    ?? available.find(t => isMainlineTask(t) && taskStars(t) < 2)
    ?? available[0];
  if (!candidate) return null;
  return {
    text: formatNextStarGuidance(candidate.kind, candidate, summary),
    npcKey: taskRoles[candidate.kind].key,
  };
});

const hasJournalGuideNext = computed(() =>
  Boolean(
    nextStarLine.value &&
      selectedUnlocked.value &&
      tutorialGuide.resolveModule("journal_guide") !== null,
  ),
);

const showJournalGuide = computed(() =>
  Boolean(
    nextStarLine.value &&
      selectedUnlocked.value &&
      (tutorialGuide.getModuleStatus("journal").seen ||
        tutorialGuide.forcedModuleId === "journal_guide"),
  ),
);

function guideToNextStar() {
  if (!nextStarLine.value || !selected.value) return;
  if (tutorialGuide.activeModuleId === "journal_guide") {
    tutorialGuide.completeModule("journal_guide");
  }
  session.guideTo({ target: nextStarLine.value.npcKey, chapterId: selected.value.id });
}

function track(goal: ReturnType<typeof chapterGoals>[number]) {
  if (!session.isChapterUnlocked(goal.chapter.id)) return;
  chapterId.value = goal.chapter.id;
  session.trackedQuest = goal.id;
}
</script>
<style scoped>
.story-journal { display:flex; flex-direction:column; gap:10px; flex:1; min-width:0; min-height:0; color:var(--game-ink); }
.journal-book { display:grid; grid-template-columns:minmax(290px,28%) minmax(0,1fr); gap:var(--game-gap); flex:1; min-width:0; min-height:0; }
.journal-index,.journal-detail-panel { display:flex; flex-direction:column; min-width:0; min-height:0; overflow:hidden; border:1px solid var(--game-line); border-radius:var(--game-radius); background:var(--game-paper); }
.quest-directory,.quest-detail { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; }
.quest-directory { padding:10px; }
.quest-card { padding:4px; margin-bottom:8px; border:1px solid var(--game-line); border-radius:var(--game-control-radius); background:var(--game-paper-raised); }
.quest-card.is-current { --chapter-badge-bg:var(--game-forest); --chapter-badge-border:var(--game-forest); --chapter-badge-color:var(--game-paper-raised); background:#e8eddf; border-color:#b8c7ab; }
.quest-card.is-locked:not(.is-current) { background:#f3eee3; border-color:#ddd2bc; }
.quest-card.is-locked .chapter-title { color:var(--game-muted); }
.journal-locked-caption { margin:0 8px 6px; color:var(--game-muted); font-size:var(--game-caption-size); line-height:1.4; }
.journal-lock-notice { display:flex; align-items:center; gap:8px; margin:0 0 14px; padding:10px 12px; border:1px solid #d5c199; border-radius:var(--game-control-radius); background:#f8efd8; color:#6b4f1f; font-size:var(--game-label-size); line-height:1.5; }
.journal-lock-notice > .game-icon { flex:none; width:16px; height:16px; color:#9a6f28; }
.quest-card button { display:flex; align-items:center; gap:8px; width:100%; padding:8px; margin:0; border:0; box-shadow:none; background:transparent; text-align:left; overflow-wrap:anywhere; }
.chapter-title { color:var(--game-forest); }
.chapter-title > strong { flex:1; min-width:0; }
.journal-chapter-stars { display:inline-flex; align-items:center; gap:3px; font-size:var(--game-caption-size); font-variant-numeric:tabular-nums; color:#8d6015; font-weight:600; white-space:nowrap; }
.journal-star-mini { width:13px; height:13px; color:#c98a1c; fill:#e8b548; }
.quest-card .journal-goal { color:var(--game-muted); font-size:var(--game-caption-size); line-height:1.5; }
.quest-card button:hover,.quest-card .journal-goal[aria-pressed=true] { background:var(--game-paper); color:var(--game-forest); }
.quest-card .game-icon,.town-secondary .game-icon { flex:none; width:16px; height:16px; }
.quest-detail { padding:var(--game-panel-padding); }
.journal-detail-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:14px; }
.quest-detail h3 { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:0; color:var(--game-forest); font-size:1.25rem; overflow-wrap:anywhere; }
.quest-detail small,.journal-objectives span { color:var(--game-muted); font-size:var(--game-caption-size); }
.journal-objectives { margin-bottom:14px; padding:12px 14px; border:1px solid #d9c8a8; border-radius:var(--game-control-radius); background:var(--game-paper-raised); }
.journal-objectives > div { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px; }
.journal-gold-star { color:#c98a1c; fill:#e8b548; }
.journal-stars-summary { display:inline-flex; align-items:center; gap:6px; font-variant-numeric:tabular-nums; }
.journal-stars-summary strong { color:var(--game-forest); font-size:0.9375rem; }
.journal-threshold-note { display:flex; align-items:center; gap:6px; margin:8px 0 0; font-size:var(--game-caption-size); color:var(--game-ink); line-height:1.5; }
.journal-threshold-note > .game-icon { width:15px; height:15px; color:var(--game-forest); flex-shrink:0; }
.journal-next-star { display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:16px; padding:10px 12px; border:1px solid #d7be8c; border-radius:var(--game-control-radius); background:#fbf3df; }
.journal-next-star > .town-secondary { flex-shrink:0; }
.journal-next-star-icon { width:18px; height:18px; color:#b87815; flex-shrink:0; }
.journal-next-star-copy { display:flex; flex-direction:column; gap:2px; flex:1 1 12rem; min-width:0; }
.journal-next-star-copy strong { font-size:var(--game-caption-size); color:#8a5a12; }
.journal-next-star-copy span { font-size:var(--game-label-size); color:var(--game-ink); line-height:1.45; }
.quest-detail h4 { margin:0; }
.section-sub { font-weight:400; color:var(--game-muted); margin-left:4px; }
.support-progress-bar { display:block; }
.journal-checklist ol { display:grid; gap:8px; margin:10px 0 18px; padding:0; list-style:none; }
.journal-checklist li { display:flex; align-items:center; flex-wrap:wrap; gap:12px; padding:12px; border:1px solid var(--game-line); border-radius:var(--game-control-radius); background:#eee9dd; }
.journal-checklist li.ready { background:#fbf5e6; border-color:#d4be90; }
.journal-checklist li.complete { background:#e8eddf; border-color:#c5d0bb; }
.journal-checklist li.reopened { background:#fbf0d9; border-color:#d5a34d; }
.node-icon { display:grid; place-items:center; width:28px; height:28px; border:1px solid var(--game-line); border-radius:7px; background:var(--game-paper-raised); color:var(--game-forest); font-size:var(--game-caption-size); flex-shrink:0; }
.complete .node-icon { background:var(--game-forest); border-color:var(--game-forest); color:var(--game-paper); }
.reopened .node-icon { background:#b8741e; border-color:#b8741e; color:#fff8eb; }
.node-icon svg { width:16px; height:16px; }
.task-summary { display:grid; flex:1 1 140px; min-width:0; gap:4px; overflow-wrap:anywhere; }
.task-summary-head { display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; }
.boss-state-pill { padding:1px 7px; border-radius:999px; font-size:var(--game-caption-size); font-weight:600; }
.boss-state-pill.is-done { background:#dbe8d0; color:var(--game-forest); }
.boss-state-pill.is-ready { background:#f5e4bc; color:#865610; }
.boss-state-pill.is-locked { background:#ebe3d2; color:#776449; }
.boss-state-pill.is-reopened { background:#f3d299; color:#8a4f0a; }
.journal-checklist button { display:inline-flex; align-items:center; gap:6px; }
@media(max-width:760px) {
  .journal-book { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,35%) minmax(0,1fr); }
  .quest-detail { padding:12px; }
}
</style>
