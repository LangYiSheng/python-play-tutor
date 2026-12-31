<template>
  <Teleport defer :to="toolbarTarget || 'body'" :disabled="!toolbarTarget">
    <nav
      v-if="displayEntries.length && viewMode === 'single' && !showBossBriefing && !showRoundSummary && (!isAssessment || paperHydrated)"
      class="practice-navigation"
      aria-label="答题翻页"
    >
      <button :disabled="questionIndex <= 0 || requestBusy" aria-label="上一题" title="上一题" @click="selectEntryByIndex(questionIndex - 1)">
        <GameIcon name="arrowLeft" /><span class="navigation-label">上一题</span>
      </button>
      <div id="practice-question-actions" class="practice-question-actions">
        <span v-if="!isCodeQuestion || (isAssessment && paper?.locked)" class="practice-question-location" :title="`${questionIndex + 1}/${displayEntries.length} ${plainQuestionTitle(current?.title ?? '')}`">
          <span>{{ questionIndex + 1 }}/{{ displayEntries.length }}</span>
          <QuestionText v-if="current" class="practice-question-name" inline :text="current.title" />
        </span>
      </div>
      <button :disabled="questionIndex >= displayEntries.length - 1 || requestBusy" aria-label="下一题" title="下一题" @click="selectEntryByIndex(questionIndex + 1)">
        <span class="navigation-label">下一题</span><GameIcon name="arrowRight" />
      </button>
    </nav>
  </Teleport>
  <LearningSplitLayout class="practice-workspace" :has-support="Boolean(activity)" :compact="compact">
    <SelectionAction v-if="activity?.assistant_allowed && !isAssessment && !showRoundSummary" practice @excerpt="askExcerpt" />
    <nav v-if="activity && compact" class="workspace-view-switch game-segmented" :aria-label="activity.assistant_allowed && !isAssessment ? '练习与助教视图' : '题目与目录视图'">
      <button :aria-pressed="!showAssistant" aria-controls="practice-content-region" @click="switchView(false)">题目与代码</button>
      <button :aria-pressed="showAssistant" aria-controls="practice-assistant-region" @click="switchView(true)">
        {{ isGraded ? (paper?.score == null ? '成绩与目录' : `${paper.score} 分 · 目录`) : '目标与目录' }}
      </button>
    </nav>
    <section
      id="practice-content-region"
      class="practice-content"
      :class="{ 'coding-content': isCodeQuestion && viewMode === 'single' && !showBossBriefing }"
      tabindex="-1"
      aria-label="题目与代码"
      :hidden="compact && showAssistant"
      :inert="compact && showAssistant"
      :aria-busy="loading"
    >
      <GamePanelHeader class="practice-heading" :class="{ 'assessment-heading': isAssessment && !modeTarget }" :title="activity?.title ?? '正在读取题目'" :icon="isAssessment ? 'shield' : isProgrammingPractice ? 'code' : 'practice'" heading>
        <Teleport defer :to="modeTarget || 'body'" :disabled="!modeTarget">
          <button v-if="isGraded && sidebarCollapsed && !compact" class="assessment-mode-toggle" type="button" @click="switchView(true)">
            {{ paper?.score == null ? '查看成绩' : `${paper.score} 分 · 复盘` }}
          </button>
          <button
            v-if="isAssessment && paperHydrated && !showBossBriefing"
            class="assessment-mode-toggle"
            type="button"
            :title="viewMode === 'single' ? '切换到试卷模式' : '切换到单题模式'"
            @click="setViewMode(viewMode === 'single' ? 'paper' : 'single')"
          >
            <GameIcon :name="viewMode === 'single' ? 'list' : 'practice'" />
            <span>{{ viewMode === 'single' ? '试卷模式' : '单题模式' }}</span>
          </button>
        </Teleport>
      </GamePanelHeader>

      <p v-if="error" class="error" role="alert">
        {{ error }}
        <button v-if="isAssessment && !paperHydrated && !loading" type="button" :disabled="requestBusy" @click="load">重试</button>
      </p>
      <p v-if="draftError" class="error" role="alert">
        {{ draftError }}
        <button v-if="draftConflict" @click="load">重新载入试卷</button>
        <button v-else-if="!paper?.locked" @click="retryDraft">重试保存</button>
      </p>

      <div
        v-if="isAssessment && paperHydrated && paper?.status === 'reopened'"
        class="reopened-assessment-banner"
        role="status"
      >
        <GameIcon name="alertCircle" class="reopened-banner-icon" />
        <span>
          教师更新了本卷部分题目，仅需作答标注「新增/已更新」的题目（共 {{ editableQuestionIds.length }} 题），其余已作答题目已保留锁定。
        </span>
      </div>

      <div
        v-if="isObjectivePractice && roundRestartNotice && activeRound && activeRound.status === 'in_progress'"
        class="round-restart-banner"
        role="status"
      >
        <GameIcon name="sparkles" />
        <span>{{ roundRestartNotice }}</span>
      </div>

      <div
        v-if="isObjectivePractice && activeRound && activeRound.mode === 'weak_recovery' && activeRound.status === 'in_progress'"
        class="weak-recovery-banner"
        role="status"
      >
        <GameIcon name="sparkles" />
        <span>薄弱点补星轮 · 每答对 1 道新题即可修复 1 处错题缺口，刷新本题历史最高星级。</span>
      </div>

      <div
        v-if="isObjectivePractice && !showRoundSummary && isRoundSettled"
        class="round-review-bar"
        role="status"
      >
        <div class="round-review-bar-copy">
          <StarRating :stars="bestStars" :max="3" />
          <span>本轮已结算（{{ settledRoundSummaryLabel }} · 历史最高 {{ bestStars }}★）</span>
        </div>
        <button type="button" class="town-secondary" @click="showRoundSummary = true">
          查看结算 / 开启新一轮
        </button>
      </div>

      <p v-if="loading" class="learning-empty" role="status">正在读取题目…</p>

      <!-- Boss Pre-Exam Confirmation & Readiness Checklist -->
      <section
        v-else-if="isAssessment && paperHydrated && showBossBriefing"
        class="boss-briefing-card"
        aria-label="正式考核须知与备战检查"
      >
        <header class="boss-briefing-head">
          <GameIcon name="shield" class="boss-briefing-icon" />
          <div>
            <h3>正式考核须知与备战检查</h3>
            <p>即将进入「{{ activity?.title }}」章节考试，请先核对规则与备战状态。</p>
          </div>
        </header>

        <ul class="boss-rules-list">
          <li><GameIcon name="award" /><span><strong>成绩计入课程正式记录</strong>：按整数百分制（向下取整）评定，考核本身不计星。</span></li>
          <li><GameIcon name="lock" /><span><strong>仅有一次交卷机会</strong>：全部题目答完统一交卷锁卷，交卷后不可修改，不支持学生主动重考。</span></li>
          <li><GameIcon name="alertCircle" /><span><strong>考场禁用 AI 助教</strong>：请独立审题与作答，代码题由系统通过独立判题服务评测（含隐藏测试用例）。</span></li>
        </ul>

        <section class="boss-checklist-box" aria-label="备战检查">
          <div class="boss-checklist-head">
            <h4>备战检查</h4>
            <span class="boss-checklist-stars">
              本章已获 {{ bossChecklist.earned_stars }} / 门槛 {{ bossChecklist.threshold_stars }} ★
            </span>
          </div>
          <template v-if="bossChecklist.weak_tasks.length > 0">
            <p class="boss-checklist-warn">以下主线任务当前低于 2★，建议先练稳再开考（也可以直接开始考核）：</p>
            <ul class="boss-weak-tasks">
              <li v-for="task in bossChecklist.weak_tasks" :key="task.id">
                <span class="boss-weak-title">{{ task.title }}</span>
                <StarRating :stars="task.stars" :max="task.max_stars" />
                <small v-if="task.next_star_hint">{{ task.next_star_hint }}</small>
              </li>
            </ul>
          </template>
          <p v-else class="boss-checklist-ready">
            <GameIcon name="check" />
            <span>本章主线任务均已达到 2★ 及以上，备战状态稳健！</span>
          </p>
        </section>

        <label class="boss-ack-checkbox">
          <input v-model="bossAckChecked" type="checkbox" />
          <span>我已了解正式考核规则（成绩计入课程、一次机会、禁用助教）</span>
        </label>

        <div class="boss-briefing-actions">
          <button
            type="button"
            class="primary"
            :disabled="!bossAckChecked"
            @click="confirmBossBriefing"
          >
            <GameIcon name="shield" /><span>确认并进入正式考核</span>
          </button>
          <button type="button" class="town-secondary" @click="returnToPrepare">
            先回去巩固
          </button>
        </div>
      </section>

      <!-- Objective Practice Round Settlement Card -->
      <section
        v-else-if="isObjectivePractice && showRoundSummary && settledRound"
        class="round-settlement-card"
        aria-label="本轮结算"
      >
        <header class="round-settlement-head">
          <div class="round-settlement-title">
            <span class="round-settlement-badge">
              {{ settledRound.mode === "weak_recovery" ? "薄弱点补星结算" : `第 ${settledRound.round_no} 轮结算` }}
            </span>
            <h3>{{ activity?.title }}</h3>
          </div>
          <div class="round-settlement-stars">
            <div class="round-star-block">
              <small>{{ settledRound.mode === "weak_recovery" ? "修复后星级" : "本轮得星" }}</small>
              <StarRating v-if="canDisplaySettledStars" :stars="settledRound.stars_earned ?? 0" :max="3" size="lg" />
              <strong v-else class="round-stat-value">无法核算</strong>
            </div>
            <div class="round-star-block is-best">
              <small>历史最高星</small>
              <StarRating :stars="bestStars" :max="3" size="lg" />
            </div>
          </div>
        </header>

        <button
          class="town-secondary"
          @click="session.open({ kind: 'creation', chapter: activity?.chapter_id ?? session.currentChapterId ?? undefined, draft: 'new' })"
        >给同学出一道本章题</button>
        <div class="round-settlement-stats">
          <template v-if="settledRound.mode === 'weak_recovery'">
            <div class="round-stat-item">
              <span class="round-stat-label">本轮修复</span>
              <strong class="round-stat-value">{{ settledRound.correct_count }} / {{ settledRound.total_count }} 题</strong>
            </div>
            <div
              v-if="typeof settledRound.base_total_count === 'number' && settledRound.base_total_count > 0"
              class="round-stat-item"
            >
              <span class="round-stat-label">基准轮累计答对</span>
              <strong class="round-stat-value">{{ settledRound.base_effective_correct ?? 0 }} / {{ settledRound.base_total_count }} 题</strong>
            </div>
            <div v-else class="round-stat-item">
              <span class="round-stat-label">本轮正确率</span>
              <strong class="round-stat-value">{{ roundAccuracyPercent }}%</strong>
            </div>
          </template>
          <template v-else>
            <div class="round-stat-item">
              <span class="round-stat-label">本轮正确率</span>
              <strong class="round-stat-value">{{ roundAccuracyPercent }}%</strong>
            </div>
            <div class="round-stat-item">
              <span class="round-stat-label">答对题数</span>
              <strong class="round-stat-value">{{ settledRound.correct_count }} / {{ settledRound.total_count }} 题</strong>
            </div>
          </template>
          <div class="round-stat-item">
            <span class="round-stat-label">历史最佳</span>
            <strong class="round-stat-value">{{ bestStars }} / 3 ★</strong>
          </div>
        </div>

        <section v-if="roundMistakes.length" class="round-mistakes" aria-label="本轮错题">
          <strong>本轮错题</strong>
          <button
            v-for="entry in roundMistakes"
            :key="entry.key"
            type="button"
            class="town-secondary"
            :title="plainQuestionTitle(entry.question.title)"
            @click="selectEntryByKey(entry.key)"
          >第 {{ entry.index + 1 }} 题{{ entry.isInlineConsolidation ? " · 巩固" : "" }}</button>
        </section>
        <section v-if="roundSummarySyncState === 'ready' && weakKnowledgePoints.length > 0" class="round-weak-kps" aria-label="薄弱知识点清单">
          <h4>{{ settledRound.mode === "weak_recovery" ? "仍需巩固的知识点" : "薄弱知识点" }}</h4>
          <ul>
            <li v-for="kp in weakKnowledgePoints" :key="kp.id">
              <span class="round-weak-kp-name">{{ kp.title }}</span>
              <span class="round-weak-kp-count">错 {{ kp.wrong_count }} 题</span>
              <button
                type="button"
                class="town-secondary round-weak-arena-btn"
                @click="openArenaForKnowledgePoints([kp.id])"
              >
                去训练场强化
              </button>
            </li>
          </ul>
        </section>

        <p
          v-if="roundSummarySyncState === 'loading'"
          class="round-recovery-exhausted-note"
          role="status"
        >
          <GameIcon name="spinner" class="is-spinning" />
          <span>正在整理本轮练习结果…</span>
        </p>

        <p
          v-else-if="roundSummarySyncState === 'error'"
          class="round-recovery-exhausted-note"
          role="status"
        >
          <GameIcon name="alertCircle" />
          <span>结算状态同步失败，请重新同步以查看完整的练习结果。</span>
          <button type="button" class="town-secondary" @click="retryRefreshActivitySummary">
            重新同步
          </button>
        </p>

        <p
          v-else-if="activity?.practice_mode === 'knowledge' && bestStars < 3 && roundSummarySyncState === 'ready' && !canWeakRecovery && (Boolean(recoveryUnavailableReason) || settledRound.mode === 'weak_recovery' || settledRound.correct_count < settledRound.total_count)"
          class="round-recovery-exhausted-note"
          role="status"
        >
          <GameIcon name="alertCircle" />
          <span>{{ recoveryUnavailableMessage }}</span>
        </p>

        <div class="round-settlement-actions">
          <template v-if="activity?.practice_mode === 'knowledge'">
            <button
              v-if="canWeakRecovery && repairableCount > 0"
              type="button"
              class="primary"
              :disabled="startingRound"
              @click="startRound('weak_recovery')"
            >
              <GameIcon :name="startingRound ? 'spinner' : 'sparkles'" :class="{ 'is-spinning': startingRound }" />
              <span>薄弱点补星（修复 {{ repairableCount }} 道错题 → 冲更高星）</span>
            </button>
            <button
              type="button"
              :class="canWeakRecovery && repairableCount > 0 ? 'town-secondary' : 'primary'"
              :disabled="startingRound || !canRestart"
              @click="startRound('standard')"
            >
              <GameIcon :name="startingRound ? 'spinner' : 'refresh'" :class="{ 'is-spinning': startingRound }" />
              <span>重新挑战一轮</span>
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="primary"
              :disabled="startingRound || !canRestart"
              @click="startRound('standard')"
            >
              <GameIcon :name="startingRound ? 'spinner' : 'refresh'" :class="{ 'is-spinning': startingRound }" />
              <span>重新挑战一轮（选项乱序取最高星）</span>
            </button>
          </template>
          <button
            v-if="displayEntries.length > 0"
            type="button"
            class="town-secondary"
            @click="selectEntryByIndex(questionIndex)"
          >
            返回题目
          </button>
        </div>
      </section>

      <!-- Main Question Stage -->
      <div
        v-else-if="displayEntries.length && (!isAssessment || paperHydrated)"
        ref="questionRegion"
        class="question-body"
        :data-coding="current?.kind === 'python' && viewMode === 'single'"
        :class="{ 'question-paper': isAssessment && viewMode === 'paper' }"
        @scroll.passive="syncPaperSelection"
      >
        <template v-for="entry in visibleEntries" :key="entry.key">
          <PracticeQuestionCard
            :data-tutorial-target="
              isObjectivePractice && viewMode === 'single' && entry.key === currentEntry?.key
                ? 'objective-practice'
                : undefined
            "
            :question="entry.question"
            :paper-mode="isAssessment && viewMode === 'paper'"
            :toolbar-target="actionTarget"
            :index="entry.index"
            :answer="drafts[entry.draftKey]?.answer ?? null"
            :code="drafts[entry.draftKey]?.code ?? ''"
            :read-only="isEntryReadOnly(entry)"
            :busy="entryBusy(entry)"
            :show-submit="!isAssessment && !isEntrySubmissionBlocked(entry)"
            :pending-mode="drafts[entry.draftKey]?.pending?.mode"
            :result="entryResult(entry)"
            :assistant-allowed="activity.assistant_allowed && !isAssessment"
            @ask-assistant="askAbout(entry, {review: $event})"
            :assistant-feedback="assistantFeedback[entry.draftKey]"
            :is-assessment="isAssessment"
            :show-trial-star-hint="isProgrammingPractice"
            :amendment-tag="entryAmendmentTag(entry)"
            :source-material-id="entry.roundItem?.source_material_id ?? null"
            :source-page-no="entry.roundItem?.source_page_no ?? null"
            @open-single="openSingleEntry(entry.key)"
            @assistant-feedback="assistantFeedback[entry.draftKey] = $event"
            @running-change="localRunning[entry.draftKey] = $event"
            @update:answer="updateAnswer(entry.draftKey, $event)"
            @update:code="updateCode(entry.draftKey, $event)"
            @focusin="focusedAssistantDraftKey = entry.draftKey"
            @review-material="cite"
            @submit="(mode, runSample, runTests) => submitEntry(entry, mode, runSample, runTests)"
          >
            <template v-if="entry.roundItem?.depth === 1" #metadata>
              <span class="consolidation-inline-badge">
                <GameIcon name="sparkles" />
                <span>{{ consolidationBadgeText(entry.roundItem) }}</span>
              </span>
            </template>
            <template v-else-if="entryResult(entry)?.status === 'accepted' && !isAssessment" #metadata>
              <span class="practice-passed">已通过</span>
            </template>

            <template v-if="showObjectiveFooter" #footer-prev>
              <button class="town-secondary question-nav-button" type="button" :disabled="questionIndex <= 0 || requestBusy" @click="selectEntryByIndex(questionIndex - 1)">
                <GameIcon name="arrowLeft" /><span>上一题</span>
              </button>
            </template>
            <template v-if="showObjectiveFooter" #footer-next>
              <button
                v-if="isAssessment && isLastQuestion"
                class="primary question-nav-button question-nav-submit"
                type="button"
                :disabled="!allAnswered || requestBusy || publicRunBusy || loading"
                @click="submitPaper"
              >
                <GameIcon name="check" />
                <span>{{ requestBusy ? '正在交卷…' : paperSubmissionPending ? '重试交卷' : paper?.status === 'reopened' ? '提交补答试卷' : '提交试卷' }}</span>
              </button>
              <button
                v-else
                class="town-secondary question-nav-button"
                type="button"
                :disabled="!nextEntry || requestBusy"
                @click="nextEntry && selectEntryByIndex(questionIndex + 1)"
              >
                <span>下一题</span><GameIcon name="arrowRight" />
              </button>
            </template>
            <template v-if="showObjectiveFooter && isAssessment && isLastQuestion && !allAnswered" #footer-note>
              <p class="question-unanswered-hint" role="status">
                <GameIcon name="alertCircle" />
                <span>
                  {{ paper?.status === 'reopened' ? `还有 ${unansweredEditableEntries.length} 道更新题未作答，完成补答后可提交试卷。` : `还有 ${unansweredEditableEntries.length} 题未作答，完成全部题目后可提交试卷。` }}
                </span>
                <button
                  v-if="unansweredEditableEntries[0]"
                  class="question-jump-unanswered"
                  type="button"
                  :disabled="requestBusy"
                  @click="selectEntryByKey(unansweredEditableEntries[0]!.entry.key)"
                >
                  前往第 {{ unansweredEditableEntries[0]!.entry.index + 1 }} 题
                </button>
              </p>
            </template>
            <template v-if="!isAssessment && nextEntry" #next>
              <button class="town-secondary" type="button" :disabled="requestBusy" @click="selectEntryByIndex(questionIndex + 1)">
                <span>下一题</span><GameIcon name="arrowRight" />
              </button>
            </template>
            <template v-if="!isAssessment && entry.question.kind==='python' && entryResult(entry)?.mode==='submit'" #rating>
              <PracticeRating :key="entryResult(entry)!.id" :cid="contextClassroomId" :sid="entryResult(entry)!.id" />
            </template>
          </PracticeQuestionCard>
          <PracticeRating
            v-if="!isAssessment && entry.question.kind !== 'python' && entryResult(entry)?.mode === 'submit'"
            :key="entryResult(entry)!.id"
            :cid="contextClassroomId"
            :sid="entryResult(entry)!.id"
            :author="entryResult(entry)!.feedback.author_nickname"
          />

          <!-- Smooth inline Depth-1 Consolidation Follow-Up right below wrong Depth-0 parent -->
          <section
            v-if="inlineConsolidationEntry && viewMode === 'single' && entry.key === currentEntry?.key"
            ref="consolidationCardEl"
            class="consolidation-followup-card"
            data-consolidation="true"
            tabindex="-1"
            :aria-label="inlineConsolidationRelation.samePage ? '同页巩固题' : '同知识点巩固题'"
            @focusin="focusedAssistantDraftKey = inlineConsolidationEntry.draftKey"
          >
            <header class="consolidation-followup-head">
              <span class="consolidation-followup-badge">
                <GameIcon name="sparkles" />
                <span>{{ consolidationBadgeText(inlineConsolidationEntry.roundItem) }}</span>
              </span>
              <span class="consolidation-followup-prompt">
                {{ inlineConsolidationPrompt }}
              </span>
              <button
                v-if="inlineConsolidationEntry.roundItem?.status === 'unanswered'"
                type="button"
                class="town-secondary consolidation-focus-btn"
                @click="focusConsolidationCard"
              >
                继续做巩固题
              </button>
            </header>
            <PracticeQuestionCard
              :question="inlineConsolidationEntry.question"
              :index="inlineConsolidationEntry.index"
              :hide-index="true"
              :answer="drafts[inlineConsolidationEntry.draftKey]?.answer ?? null"
              :code="drafts[inlineConsolidationEntry.draftKey]?.code ?? ''"
              :read-only="isEntryReadOnly(inlineConsolidationEntry)"
              :busy="entryBusy(inlineConsolidationEntry)"
              :show-submit="!isEntrySubmissionBlocked(inlineConsolidationEntry)"
              :pending-mode="drafts[inlineConsolidationEntry.draftKey]?.pending?.mode"
              :result="entryResult(inlineConsolidationEntry)"
              :assistant-allowed="activity.assistant_allowed && !isAssessment"
              @ask-assistant="askAbout(inlineConsolidationEntry!, {review: $event})"
              :assistant-feedback="assistantFeedback[inlineConsolidationEntry.draftKey]"
              :source-material-id="inlineConsolidationEntry.roundItem?.source_material_id ?? null"
              :source-page-no="inlineConsolidationEntry.roundItem?.source_page_no ?? null"
              @assistant-feedback="assistantFeedback[inlineConsolidationEntry.draftKey] = $event"
              @update:answer="updateAnswer(inlineConsolidationEntry.draftKey, $event)"
              @update:code="updateCode(inlineConsolidationEntry.draftKey, $event)"
              @review-material="cite"
              @submit="(mode, runSample, runTests) => submitEntry(inlineConsolidationEntry!, mode, runSample, runTests)"
            >
              <template v-if="nextAfterConsolidationEntry" #next>
                <button
                  class="town-secondary"
                  type="button"
                  :disabled="requestBusy"
                  @click="selectEntryByKey(nextAfterConsolidationEntry.key)"
                >
                  <span>下一题</span><GameIcon name="arrowRight" />
                </button>
              </template>
            </PracticeQuestionCard>
            <PracticeRating
              v-if="entryResult(inlineConsolidationEntry)?.mode === 'submit'"
              :key="entryResult(inlineConsolidationEntry)!.id"
              :cid="contextClassroomId"
              :sid="entryResult(inlineConsolidationEntry)!.id"
              :author="entryResult(inlineConsolidationEntry)!.feedback.author_nickname"
            />
          </section>
        </template>
      </div>

      <p v-else-if="isAssessment && !paperHydrated && !loading" class="learning-empty assessment-load-failed" role="status">
        试卷尚未加载成功，请点击重试重新获取试卷。
        <button v-if="!error" type="button" :disabled="requestBusy" @click="load">重试</button>
      </p>
      <div v-else-if="isObjectivePractice && !loading && activity && !displayEntries.length" class="learning-empty">
        <p>
          {{
            latestRound?.status === "abandoned"
              ? "本题单已更新，原未完成轮次已关闭，请开启新一轮按最新题单作答。"
              : "准备开始本轮客观题挑战。"
          }}
        </p>
        <button v-if="canRestart" type="button" class="primary" :disabled="startingRound" @click="startRound('standard')">
          {{
            startingRound
              ? "正在出题…"
              : latestRound?.status === "abandoned"
                ? "按最新题单开始新一轮"
                : "开始挑战"
          }}
        </button>
      </div>
      <p v-else-if="!loading && activity" class="learning-empty">这个活动还没有可作答的题目，请联系老师。</p>

      <TutorialSpotlight
        module-id="exercise"
        variant="objective"
        :target="objectiveTutorialTarget"
        :placement="objectiveTutorialPlacement"
        action-label="知道了"
        :active="Boolean(isObjectivePractice && !loading && !showRoundSummary && displayEntries.length > 0)"
      />
      <TutorialSpotlight
        module-id="coding"
        target='[data-tutorial-target="coding-actions"]'
        placement="bottom"
        :action-label="codingHasFillNext ? '下一步' : '知道了'"
        :active="Boolean(isProgrammingPractice && !isAssessment && !loading && displayEntries.length > 0)"
      />
      <TutorialSpotlight
        module-id="coding_fill"
        target='[data-tutorial-target="coding-first-slot"]'
        placement="left"
        action-label="知道了"
        :active="Boolean(isProgrammingPractice && !isAssessment && !loading && displayEntries.length > 0 && isCurrentFillCodeQuestion)"
      />
    </section>

    <LearningSupportPanel
      v-if="activity"
      :key="activity.id"
      ref="supportPanel"
      id="practice-assistant-region"
      tabindex="-1"
      :hidden="compact && !showAssistant"
      :inert="compact && !showAssistant"
      :aria-hidden="compact && !showAssistant"
      :activity-id="activity.id"
      :allowed="activity.assistant_allowed && !isAssessment"
      :show-assistant="activity.assistant_allowed && !isAssessment"
      :code="assistantState.code ?? ''"
      :assistant-state="assistantState"
      :role-name="roleName"
      :portrait-url="rolePortrait"
      :sprite="role?.sprite"
      :goals="learningGoals"
      :goals-label="isGraded ? '成绩与题目' : isKnowledgeObjective ? '知识点进度' : undefined"
      :question-outline="questionOutline"
      :current-question-id="activeOutlineKey"
      @cite="cite"
      @select-question="selectEntryByKey"
    >
      <template #goals>
        <section
          v-if="!isAssessment"
          class="practice-goal-summary"
          data-tutorial-target="practice-goal-card"
          aria-label="活动星级与进度"
        >
          <div class="practice-goal-heading">
            <strong>{{ activity.title }}</strong>
            <StarRating :stars="bestStars" :max="3" size="md" show-label />
          </div>
          <template v-if="isProgrammingPractice && codingProgress">
            <div class="support-goal-progress">
              <div class="practice-coding-progress">
                <span>已通过 {{ codingProgress.accepted_count }} / {{ codingProgress.total_count }} 题</span>
                <span>公开样例综合通过率 {{ Math.round(codingProgress.passed_ratio * 100) }}%</span>
              </div>
              <progress class="support-progress-bar" :value="Math.round(codingProgress.passed_ratio * 100)" max="100" aria-label="公开样例通过进度" />
            </div>
          </template>
          <template v-else-if="isObjectivePractice && activeDisplayRound">
            <ObjectiveProgressBar
              :label="activeDisplayRound.mode === 'weak_recovery' ? '补星轮' : `第 ${activeDisplayRound.round_no} 轮`"
              :total="activeDisplayRound.total_count"
              :answered="activeDisplayRound.answered_count"
              :correct="activeDisplayRound.correct_count"
              :show-ticks="activeDisplayRound.mode === 'standard' && activeDisplayRound.grants_stars"
            />
            <ObjectiveProgressBar
              v-if="activeDisplayRound.mode === 'weak_recovery' && activeDisplayRound.base_total_count && activeDisplayRound.base_effective_correct != null"
              label="基准轮"
              :total="activeDisplayRound.base_total_count"
              :answered="activeDisplayRound.base_total_count"
              :correct="activeDisplayRound.base_effective_correct"
              show-ticks
              baseline
            />
          </template>
        </section>
        <section v-else-if="isGraded && paper" class="assessment-actions assessment-graded-summary" aria-label="考核成绩与知识点复盘">
          <header class="assessment-graded-head">
            <strong>测验成绩</strong>
            <span class="assessment-lock-state"><GameIcon name="lock" /> 已交卷，答案已锁定</span>
          </header>
          <div class="assessment-graded-stats" role="status">
            <strong v-if="paper.score != null" class="assessment-score"><b>{{ paper.score }}</b> / {{ paper.max_score }} 分</strong>
            <span class="assessment-answer-count">答对 {{ paper.correct_count }} / {{ paper.total }} 题</span>
          </div>
          <details v-if="assessmentKnowledgeScores.length" class="assessment-kp-scores">
            <summary>各知识点答题情况</summary>
            <ul class="assessment-kp-score-list">
              <li v-for="kp in assessmentKnowledgeScores" :key="kp.id">
                <span class="assessment-kp-name">{{ kp.title }}</span>
                <progress class="support-progress-bar" :value="kp.correct_count"
                  :max="Math.max(1, kp.total_count)" :aria-label="`${kp.title}答对题数`" />
                <span class="assessment-kp-ratio">{{ kp.correct_count }} / {{ kp.total_count }}</span>
              </li>
            </ul>
          </details>
          <button type="button" class="town-secondary assessment-review-arena-btn" @click="openArenaForKnowledgePoints(weakAssessmentKnowledgePointIds)">
            <GameIcon name="infinity" /><span>考后去训练场复盘</span>
          </button>
        </section>
      </template>

      <template v-if="isKnowledgeObjective && knowledgeGroups.length" #question-list>
        <PracticeQuestionGroups
          :groups="knowledgeGroups"
          :current-question-id="activeOutlineKey"
          @select-question="selectEntryByKey"
        />
      </template>

      <template #question-actions>
        <div v-if="isAssessment && paperHydrated && !isGraded && !showBossBriefing && (paper?.locked || allAnswered)" class="assessment-actions">
          <template v-if="paper?.locked">
            <p class="assessment-status" role="status">{{ paper.status === 'attention' ? '试卷需要老师核查' : '正在批改试卷…' }}</p>
            <p class="assessment-lock-state"><GameIcon name="lock" /> 已交卷，答案已锁定</p>
          </template>
          <template v-else>
            <button class="primary" :disabled="requestBusy || publicRunBusy || loading" @click="submitPaper">
              {{ requestBusy ? '正在交卷…' : paperSubmissionPending ? '重试交卷' : paper?.status === 'reopened' ? '提交补答试卷' : '提交试卷' }}
            </button>
            <p class="assessment-submit-note">
              {{ paper?.status === 'reopened' ? '仅提交标注新增/已更新的题目，其余已锁定保留' : '交卷后不可修改' }}
            </p>
          </template>
        </div>
      </template>
    </LearningSupportPanel>
  </LearningSplitLayout>
</template>

<script setup lang="ts">
import QuestionText from "./QuestionText.vue";
import { plainQuestionTitle } from "./questionText";
import {
  questionType,
  restoreDraft,
  submissionAnswer,
  isAssessmentKind,
  type AnswerValue,
  type QuestionDraft,
} from "../../../../shared/questions";
import { practiceResponse } from "../../../../shared/questionDefinition";
import {
  extractSlotValuesFromCode,
  parseFillTemplate,
  readCodingType,
  validateFillSubmission,
} from "../../../../shared/codingQuestions";
import { randomUUID } from "../../shared/uuid";
import type { DraftRequest, Mention } from "../assistant/conversation";
import SelectionAction from "../learning/SelectionAction.vue";
import type { AssistantFeedback, AssistantState } from "../../shared/assistantState";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { api, ApiError, isAbortError, notify, withGetSignal } from "../../shared/api";
import { useUiPreferences } from "../../shared/uiPreferences";
import { useSession } from "../../shared/session";
import { useTutorialGuide } from "../../shared/tutorialGuide";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import {
  chapterStarSummary,
  formatStarsText,
  isBossTask,
  isMainlineTask,
  taskStars,
  type TaskChapter,
} from "../../shared/chapterTasks";
import { celebrateStarUp } from "../../shared/starCelebration";
import type {
  Activity,
  AssessmentAnswer,
  AssessmentAttempt,
  AssessmentKnowledgeScore,
  AssessmentPreparationChecklist,
  CodingProgress,
  PracticeRoundItemPayload,
  PracticeRoundPayload,
  Question,
  QuestionOutlineState,
  StartPracticeRoundResponse,
  Submission,
  WeakKnowledgePoint,
} from "../../shared/types";
import { pendingSubmissionStates } from "./practicePresentation";
import { createAssessmentDraftQueue } from "./assessmentDraft";
import {
  evaluateBrowserSubmission,
  type BrowserCase,
  type RunPythonSample,
} from "./browserSubmission";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import StarRating from "../../shared/StarRating.vue";
import LearningSupportPanel from "../support/LearningSupportPanel.vue";
import LearningSplitLayout from "../support/LearningSplitLayout.vue";
import PracticeQuestionGroups, {
  type PracticeRoundGroup,
} from "./PracticeQuestionGroups.vue";
import ObjectiveProgressBar from "./ObjectiveProgressBar.vue";
import type { RunStructured } from "./useStructuredRun";
import {
  isStructuredV2, needsStructuredRun, isStructuredReceipt,
} from "../../../../shared/structuredQuestions";
import PracticeRating from "./PracticeRating.vue";
import PracticeQuestionCard from "./PracticeQuestionCard.vue";
import type { QuestionOutlineItem } from "../support/questionOutline";
import "../support/learningUi.css";
import "./practiceUi.css";
import "./programmingUi.css";

interface Draft extends QuestionDraft {
  revision?: number;
  question?: string;
  round?: string;
  submission_id?: string;
  pending?: {
    key: string;
    mode: "submit";
    answer: AnswerValue;
    code: string;
    browser_cases?: BrowserCase[];
  };
}

interface DisplayEntry {
  key: string;
  draftKey: string;
  index: number;
  question: Question;
  roundItem?: PracticeRoundItemPayload;
  isInlineConsolidation?: boolean;
  parentKey?: string;
  parentPrimaryNumber?: number;
}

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

const props = defineProps<{
  activityId: string;
  toolbarTarget?: string;
  modeTarget?: string;
  initialQuestion?: number;
}>();
const emit = defineEmits<{ complete: []; activityKind: [kind: string] }>();

const session = useSession();
const tutorialGuide = useTutorialGuide();
const { collapsed: sidebarCollapsed } = useWorkspaceSidebar();
const preferences = useUiPreferences();

const activity = shallowRef<Activity>();
const paper = shallowRef<AssessmentAttempt>();
const questionCatalog = ref<Record<string, Question>>({});

// Objective round & star states
const bestStars = ref(0);
const activeRound = ref<PracticeRoundPayload | null>(null);
const latestRound = ref<PracticeRoundPayload | null>(null);
const canRestart = ref(true);
const canWeakRecovery = ref(false);
const repairableCount = ref(0);
const recoveryUnavailableReason = ref<"no_unseen" | "insufficient_for_star" | null>(null);
const recoveryUnseenCount = ref(0);
const roundSummarySyncState = ref<"idle" | "loading" | "ready" | "error">("idle");
const weakKnowledgePoints = ref<WeakKnowledgePoint[]>([]);
const codingProgress = ref<CodingProgress | null>(null);
const showRoundSummary = ref(false);
const startingRound = ref(false);
const roundRestartNotice = ref("");
const ROUND_UPDATED_MESSAGE = "题单已更新，已为你开启新一轮";

// Boss pre-exam briefing state (local per mount / activity switch; never skipped via sessionStorage)
const bossBriefingAck = ref(false);
const bossAckChecked = ref(false);

const drafts = ref<Record<string, Draft>>({});
const results = ref<Record<string, Submission>>({});
const assistantFeedback = ref<Record<string, AssistantFeedback>>({});
const chapterTask = computed(() =>
  session.taskChapters
    .find((c) => c.id === activity.value?.chapter_id)
    ?.tasks.find((t) => t.activity_id === props.activityId),
);

const questionIndex = ref(0);
const viewMode = ref<"single" | "paper">("single");
const questionRegion = ref<HTMLElement>();
const consolidationCardEl = ref<HTMLElement | HTMLElement[]>();
const supportPanel = ref<InstanceType<typeof LearningSupportPanel>>();
const focusedAssistantDraftKey = ref<string | null>(null);
const loading = ref(true);
const error = ref("");
const draftError = ref("");
const draftConflict = ref(false);
const requestBusy = ref(false);
const busyEntryKey = ref("");
const compact = ref(false);
const showAssistant = ref(false);
const paperSubmissionPending = ref(false);
const paperHydrated = ref(false);
const localRunning = ref<Record<string, boolean>>({});

const contextUserId = session.user?.id;
const contextClassroomId = session.classroomId;
const contextToken = api.token();
const contextRestartGen = session.restartCompleted;

const polls = new Map<string, ReturnType<typeof setTimeout>>();
interface QueuedQuestionPoll {
  draftKey: string;
  questionId: string;
  submissionId: string;
  ticket: number;
  restoring: boolean;
}
const MAX_QUESTION_POLL_CONCURRENCY = 2;
const questionPollQueue: QueuedQuestionPoll[] = [];
const queuedQuestionPollIds = new Set<string>();
const inFlightQuestionPollIds = new Set<string>();
let activeQuestionPollWorkers = 0;

let closed = false;
let generation = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let localSaveTimer: ReturnType<typeof setTimeout> | undefined;
let paperPoll: ReturnType<typeof setTimeout> | undefined;
let lastStatusSignature = "";
let pendingStatusSignature = "";
let pendingFullPaperRefresh = false;
let paperPollFailures = 0;
let lastPaperPollError = "";
let statusEndpointUnsupported = false;
let paperPollInFlight = false;
let paperPollQueued = false;
let readController: AbortController | undefined;
let compactMedia: MediaQueryList | undefined;
let draftQueue: ReturnType<typeof createAssessmentDraftQueue> | undefined;
const draftTasks = new Set<Promise<void>>();
const mutationTasks = new Set<Promise<unknown>>();
let unregisterPreparation: (() => void) | undefined;
let browserSubmission: AbortController | undefined;

function trackMutation<T>(task: Promise<T>) {
  mutationTasks.add(task);
  void task.then(
    () => mutationTasks.delete(task),
    () => mutationTasks.delete(task),
  );
  return task;
}

const resetInvalidated = () => session.restartCompleted !== contextRestartGen;
const ownerActive = () =>
  !resetInvalidated() &&
  session.user?.id === contextUserId &&
  session.classroomId === contextClassroomId &&
  api.token() === contextToken;
const currentOwner = () => !closed && ownerActive();

const isAssessment = computed(() => activity.value?.kind === "assessment");
const isProgrammingPractice = computed(() => {
  if (isAssessment.value || !activity.value) return false;
  if (activity.value.coding_progress) return true;
  return (
    activity.value.questions.length > 0 &&
    activity.value.questions.every((q) => q.kind === "python")
  );
});
const isObjectivePractice = computed(
  () => Boolean(activity.value) && !isAssessment.value && !isProgrammingPractice.value,
);
const isKnowledgeObjective = computed(
  () => isObjectivePractice.value && activity.value?.practice_mode === "knowledge",
);

const activeDisplayRound = computed<PracticeRoundPayload | null>(() => {
  if (activeRound.value) return activeRound.value;
  if (latestRound.value?.status === "completed") return latestRound.value;
  return null;
});
const settledRound = computed<PracticeRoundPayload | null>(() => {
  if (activeRound.value?.status === "completed") return activeRound.value;
  if (latestRound.value?.status === "completed") return latestRound.value;
  return null;
});
const isRoundSettled = computed(() => Boolean(settledRound.value && !activeRound.value));

// Deterministic option shuffling for fixed objective re-challenges (round_no > 1)
function deterministicShuffle<T>(items: readonly T[], seedText: string): T[] {
  const result = [...items];
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0 || 1;
  for (let i = result.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  if (result.length > 1 && result.every((item, index) => item === items[index])) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const shift = 1 + (state % (result.length - 1));
    return [...result.slice(shift), ...result.slice(0, shift)];
  }
  return result;
}

function presentObjectiveQuestion(q: Question, round: PracticeRoundPayload | null): Question {
  if (
    activity.value?.practice_mode === "fixed" &&
    round &&
    round.round_no > 1 &&
    (q.kind === "single_choice" || q.kind === "multiple_choice") &&
    q.options.length > 1
  ) {
    return {
      ...q,
      options: deterministicShuffle(q.options, `${round.id}:${q.id}`),
    };
  }
  return q;
}

const allEntries = computed<DisplayEntry[]>(() => {
  if (!activity.value) return [];
  if (isAssessment.value) {
    if (!paper.value) return [];
    const available = activity.value.questions ?? [];
    return paper.value.question_ids
      .map((id, idx): DisplayEntry | null => {
        const known = available.find((q) => q.id === id);
        if (known) {
          return { key: id, draftKey: id, index: idx, question: known };
        }
        if (!paper.value?.locked && paper.value?.status !== "reopened") return null;
        const submitted = paper.value?.answers.find((a) => a.question_id === id);
        const fallback: Question = {
          id,
          title: "题目已调整",
          kind: submitted?.code
            ? "python"
            : typeof submitted?.answer === "boolean"
              ? "boolean"
              : Array.isArray(submitted?.answer)
                ? "multiple_choice"
                : "fill",
          prompt: "题目已更改。你仍可查看交卷时的答案和批改结果。",
          options: Array.isArray(submitted?.answer) ? submitted.answer : [],
          samples: [],
        };
        return { key: id, draftKey: id, index: idx, question: fallback };
      })
      .filter((e): e is DisplayEntry => Boolean(e));
  }

  if (isProgrammingPractice.value) {
    return (activity.value.questions ?? []).map((q, idx) => ({
      key: q.id,
      draftKey: q.id,
      index: idx,
      question: q,
    }));
  }

  const round = activeDisplayRound.value;
  if (round && round.items.length > 0) {
    const sortedItems = [...round.items].sort((a, b) => a.position - b.position);
    const resolvedItems = sortedItems
      .map((item) => {
        const rawQuestion =
          questionCatalog.value[item.question_id] ??
          activity.value?.questions.find((q) => q.id === item.question_id);
        return rawQuestion ? { item, rawQuestion } : null;
      })
      .filter(
        (pair): pair is { item: PracticeRoundItemPayload; rawQuestion: Question } =>
          Boolean(pair),
      );
    const primaryIndexByItemId = new Map<number, number>();
    let nextPrimaryIndex = 0;
    for (const { item } of resolvedItems) {
      if (item.depth !== 1) {
        primaryIndexByItemId.set(item.id, nextPrimaryIndex);
        nextPrimaryIndex += 1;
      }
    }
    return resolvedItems.map(({ item, rawQuestion }): DisplayEntry => {
      const key = `item:${item.id}`;
      const parentPrimaryIdx =
        item.depth === 1 && item.parent_item_id != null
          ? primaryIndexByItemId.get(item.parent_item_id)
          : undefined;
      if (parentPrimaryIdx !== undefined) {
        return {
          key,
          draftKey: key,
          index: parentPrimaryIdx,
          question: presentObjectiveQuestion(rawQuestion, round),
          roundItem: item,
          isInlineConsolidation: true,
          parentKey: `item:${item.parent_item_id}`,
          parentPrimaryNumber: parentPrimaryIdx + 1,
        };
      }
      const assignedIdx = primaryIndexByItemId.get(item.id) ?? nextPrimaryIndex++;
      return {
        key,
        draftKey: key,
        index: assignedIdx,
        question: presentObjectiveQuestion(rawQuestion, round),
        roundItem: item,
      };
    });
  }

  if (latestRound.value?.status === "abandoned") {
    return [];
  }

  return (activity.value.questions ?? []).map((q, idx) => ({
    key: q.id,
    draftKey: q.id,
    index: idx,
    question: q,
  }));
});

const roundMistakes = computed(() => allEntries.value.filter(entry => entry.roundItem?.status === "wrong"));

const displayEntries = computed<DisplayEntry[]>(() =>
  allEntries.value.filter((entry) => !entry.isInlineConsolidation),
);

const currentEntry = computed(() => displayEntries.value[questionIndex.value]);
const current = computed(() => currentEntry.value?.question);
const nextEntry = computed(() => displayEntries.value[questionIndex.value + 1]);
const isLastQuestion = computed(
  () =>
    displayEntries.value.length > 0 &&
    questionIndex.value === displayEntries.value.length - 1,
);

const inlineConsolidationEntry = computed<DisplayEntry | null>(() => {
  if (!isObjectivePractice.value || viewMode.value !== "single") return null;
  const entry = currentEntry.value;
  if (!entry?.roundItem || entry.roundItem.depth !== 0 || entry.roundItem.status !== "wrong") {
    return null;
  }
  return (
    allEntries.value.find(
      (candidate) =>
        candidate.isInlineConsolidation &&
        candidate.roundItem?.parent_item_id === entry.roundItem!.id,
    ) ?? null
  );
});

const nextAfterConsolidationEntry = computed<DisplayEntry | null>(() =>
  inlineConsolidationEntry.value ? (nextEntry.value ?? null) : null,
);

const activeOutlineKey = computed(() => {
  const inline = inlineConsolidationEntry.value;
  if (inline && focusedAssistantDraftKey.value === inline.draftKey) {
    return inline.key;
  }
  return currentEntry.value?.key;
});

function consolidationRelation(item: PracticeRoundItemPayload | undefined): {
  samePage: boolean;
  pageNo: number | null;
} {
  if (!item) return { samePage: false, pageNo: null };
  const parent =
    item.parent_item_id != null
      ? activeDisplayRound.value?.items.find(
          (candidate) => candidate.id === item.parent_item_id,
        )
      : undefined;
  const samePage = Boolean(
    parent &&
      item.source_material_id != null &&
      parent.source_material_id === item.source_material_id &&
      item.source_page_no != null &&
      parent.source_page_no === item.source_page_no,
  );
  return {
    samePage,
    pageNo: item.source_page_no ?? null,
  };
}

function consolidationBadgeText(item: PracticeRoundItemPayload | undefined): string {
  const { samePage, pageNo } = consolidationRelation(item);
  if (samePage) {
    return `第 ${pageNo} 页同页巩固`;
  }
  return pageNo != null ? `同知识点巩固 · 第 ${pageNo} 页` : "同知识点巩固";
}

const inlineConsolidationRelation = computed(() =>
  consolidationRelation(inlineConsolidationEntry.value?.roundItem),
);

const inlineConsolidationPrompt = computed(() => {
  const { samePage, pageNo } = inlineConsolidationRelation.value;
  if (samePage) {
    return "刚才那道题答偏了，趁热打铁做一道同页巩固题吧！";
  }
  return pageNo != null
    ? `本页暂无更多题目，换一道同知识点的关联题（第 ${pageNo} 页）巩固一下吧！`
    : "本页暂无更多题目，换一道同知识点的关联题巩固一下吧！";
});

const visibleEntries = computed(() =>
  isAssessment.value && viewMode.value === "paper"
    ? displayEntries.value
    : currentEntry.value
      ? [currentEntry.value]
      : [],
);

// Boss assessment locking & amendment helpers
const lockedQuestionIdSet = computed(
  () => new Set(paper.value?.locked_question_ids ?? []),
);
const editableQuestionIds = computed<string[]>(() => {
  if (!paper.value) return [];
  if (paper.value.status === "reopened") {
    if (Array.isArray(paper.value.editable_question_ids)) {
      return paper.value.editable_question_ids;
    }
    return paper.value.question_ids.filter((id) => !lockedQuestionIdSet.value.has(id));
  }
  return paper.value.locked ? [] : paper.value.question_ids;
});
const editableQuestionIdSet = computed(() => new Set(editableQuestionIds.value));

function isAssessmentQuestionLocked(questionId: string): boolean {
  if (!isAssessment.value || !paper.value) return false;
  if (paper.value.locked || paperSubmissionPending.value) return true;
  if (paper.value.status === "reopened") {
    if (lockedQuestionIdSet.value.has(questionId)) return true;
    return !editableQuestionIdSet.value.has(questionId);
  }
  return false;
}

function entryAmendmentTag(entry: DisplayEntry): "added" | "modified" | "locked" | null {
  if (!isAssessment.value || paper.value?.status !== "reopened") return null;
  const reason = paper.value.amended_reasons?.[entry.question.id];
  if (reason === "added" || reason === "modified") return reason;
  if (isAssessmentQuestionLocked(entry.question.id)) return "locked";
  return "modified";
}

function isEntryReadOnly(entry: DisplayEntry): boolean {
  if (isAssessment.value) return isAssessmentQuestionLocked(entry.question.id);
  if (isObjectivePractice.value && entry.roundItem) {
    return entry.roundItem.status !== "unanswered";
  }
  return false;
}

function isEntrySubmissionBlocked(entry: DisplayEntry): boolean {
  if (isAssessment.value) return true;
  if (drafts.value[entry.draftKey]?.pending) return false;
  if (isObjectivePractice.value && entry.roundItem) {
    return entry.roundItem.status !== "unanswered";
  }
  return false;
}

function entryResult(entry: DisplayEntry): Submission | undefined {
  if (isAssessment.value) {
    if (paper.value?.locked || isAssessmentQuestionLocked(entry.question.id)) {
      return paper.value?.results.find((r) => r.question_id === entry.question.id);
    }
    return results.value[entry.draftKey];
  }
  if (results.value[entry.draftKey]) return results.value[entry.draftKey];
  const item = entry.roundItem;
  if (item && item.status !== "unanswered") {
    return {
      id: item.submission_id ?? `round-item-${item.id}`,
      activity_id: activity.value?.id ?? "",
      question_id: item.question_id,
      mode: "submit",
      status: item.status === "accepted" ? "accepted" : (item.feedback?.status ?? "wrong_answer"),
      feedback: {
        ...item.feedback,
        source_material_id: item.feedback?.source_material_id ?? item.source_material_id,
        source_page_no: item.feedback?.source_page_no ?? item.source_page_no,
      },
      created_at: "",
    };
  }
  return undefined;
}

function entryBusy(entry: DisplayEntry): boolean {
  const result = results.value[entry.draftKey];
  return (
    (isAssessment.value && requestBusy.value) ||
    (requestBusy.value && busyEntryKey.value === entry.draftKey) ||
    (!isAssessment.value &&
      Boolean(result && pendingSubmissionStates.includes(result.status)))
  );
}

const showBossBriefing = computed(() => {
  if (!isAssessment.value || !paperHydrated.value || !paper.value) return false;
  if (paper.value.status !== "draft" || paper.value.locked) return false;
  return !bossBriefingAck.value;
});

const bossChecklist = computed<AssessmentPreparationChecklist>(() => {
  if (paper.value?.preparation_checklist) {
    return paper.value.preparation_checklist;
  }
  const ch = session.taskChapters.find((c) => c.id === activity.value?.chapter_id);
  const summary = chapterStarSummary(ch);
  const weakTasks = (ch?.tasks ?? [])
    .filter((t) => isMainlineTask(t) && taskStars(t) < 2)
    .map((t) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      stars: taskStars(t),
      max_stars: t.max_stars ?? 3,
      next_star_hint: t.next_star_hint ?? null,
    }));
  return {
    earned_stars: summary?.earned ?? 0,
    threshold_stars: summary?.threshold ?? 0,
    weak_tasks: weakTasks,
  };
});

function confirmBossBriefing() {
  if (!bossAckChecked.value) return;
  bossBriefingAck.value = true;
  tutorialGuide.completeModule("assessment");
}

function returnToPrepare() {
  if (session.canGoBack) {
    session.back();
  } else {
    session.open(null);
  }
}

const isGraded = computed(() => isAssessment.value && paperHydrated.value && paper.value?.status === "graded");
// Submission is available from both question tabs. Reveal the one copy of the
// result when grading finishes, without opening a collapsed sidebar or moving focus.
watch(isGraded, graded => {
  if (graded) supportPanel.value?.openGoals();
});
const assessmentKnowledgeScores = computed<AssessmentKnowledgeScore[]>(() => {
  if (!isAssessment.value || !paper.value) return [];
  if (paper.value.knowledge_point_scores?.length) {
    return paper.value.knowledge_point_scores;
  }
  const names = new Map(
    (activity.value?.knowledge_points ?? []).map((kp) => [kp.id, kp.title]),
  );
  const buckets = new Map<number, { title: string; correct: number; total: number }>();
  for (const entry of displayEntries.value) {
    const rawKpId = entry.question.source?.knowledge_point_id;
    const kpId = typeof rawKpId === "number" ? rawKpId : null;
    if (kpId === null) continue;
    const res = paper.value.results.find((r) => r.question_id === entry.question.id);
    const bucket = buckets.get(kpId) ?? {
      title: names.get(kpId) ?? `知识点 ${kpId}`,
      correct: 0,
      total: 0,
    };
    bucket.total += 1;
    if (res?.status === "accepted") bucket.correct += 1;
    buckets.set(kpId, bucket);
  }
  return [...buckets.entries()].map(([id, data]) => ({
    id,
    title: data.title,
    correct_count: data.correct,
    total_count: data.total,
  }));
});

const weakAssessmentKnowledgePointIds = computed<number[]>(() => {
  if (paper.value?.weak_knowledge_points?.length) {
    return paper.value.weak_knowledge_points.map((kp) => kp.id);
  }
  return assessmentKnowledgeScores.value
    .filter((kp) => kp.correct_count < kp.total_count)
    .map((kp) => kp.id);
});

const actionTarget = computed(() =>
  viewMode.value === "single" && !showBossBriefing.value && !showRoundSummary.value && props.toolbarTarget
    ? "#practice-question-actions"
    : undefined,
);
const publicRunBusy = computed(() => Object.values(localRunning.value).some(Boolean));
const showObjectiveFooter = computed(
  () =>
    viewMode.value === "single" &&
    (!isAssessment.value || !paper.value?.locked),
);
const isCodeQuestion = computed(
  () => current.value && questionType(current.value.kind).execution === "python",
);
const isCurrentFillCodeQuestion = computed(() => {
  const q = current.value;
  if (!q || q.kind !== "python") return false;
  if (readCodingType(q.source) !== "fill_code") return false;
  const starter = q.starter_code?.trim();
  if (!starter) return false;
  const parsed = parseFillTemplate(starter);
  return !parsed.error && Boolean(parsed.template);
});
const codingHasFillNext = computed(() =>
  Boolean(
    isCurrentFillCodeQuestion.value &&
      tutorialGuide.resolveModule("coding_fill") !== null,
  ),
);
const objectiveTutorialTarget = computed<string[]>(() =>
  sidebarCollapsed.value
    ? ['[data-tutorial-target="objective-practice"]']
    : [
        '[data-tutorial-target="practice-goal-card"]',
        '[data-tutorial-target="reading-goal-card"]',
        '[data-tutorial-target="objective-practice"]',
      ],
);
const objectiveTutorialPlacement = computed<"left" | "right">(() =>
  sidebarCollapsed.value || compact.value ? "right" : "left",
);

const activeAssistantEntry = computed<DisplayEntry | undefined>(() => {
  const primary = currentEntry.value;
  if (!primary) return undefined;
  const inline = inlineConsolidationEntry.value;
  if (
    inline &&
    viewMode.value === "single" &&
    primary.roundItem?.status === "wrong" &&
    (focusedAssistantDraftKey.value === inline.draftKey ||
      (focusedAssistantDraftKey.value === null &&
        inline.roundItem?.status === "unanswered"))
  ) {
    return inline;
  }
  return primary;
});

const assistantState = computed<AssistantState>(() => {
  const entry = activeAssistantEntry.value;
  if (!entry) return {};
  const base: AssistantState = {
    question_id: entry.question.id,
    ...(activeDisplayRound.value ? { round_id: activeDisplayRound.value.id } : {}),
    ...(entry.roundItem ? { round_item_id: entry.roundItem.id } : {}),
  };
  return {
    ...base,
    answer: needsStructuredRun(entry.question)
      ? questionType(entry.question.kind).serialize(drafts.value[entry.draftKey]?.answer ?? null)
      : drafts.value[entry.draftKey]?.answer ?? "",
    code: drafts.value[entry.draftKey]?.code ?? "",
    ...assistantFeedback.value[entry.draftKey],
  };
});

const role = computed(() => activity.value?.role);
const roleName = computed(() => role.value?.name ?? "练习助教");
const rolePortrait = computed(() => role.value?.portrait);
const containerKey = computed(
  () => `draft:${contextUserId}:${contextClassroomId}:assessment-${props.activityId}`,
);
const draftPrefix = `draft:${contextUserId}:${contextClassroomId}:`;
const questionKey = (draftKey: string) =>
  `${draftPrefix}practice:${props.activityId}:${draftKey}`;
const questionPositionKey = () =>
  `read:${contextUserId}:${contextClassroomId}:question:${props.activityId}`;

watch(questionIndex, (value) => {
  focusedAssistantDraftKey.value = null;
  if (currentOwner() && !loading.value) {
    sessionStorage.setItem(questionPositionKey(), String(value + 1));
  }
});

function hasAnswerFor(entry: DisplayEntry): boolean {
  const draft = drafts.value[entry.draftKey];
  if (
    isAssessment.value &&
    entry.question.kind === "python" &&
    draft?.code.trim() === (entry.question.starter_code ?? "").trim()
  ) {
    return false;
  }
  return Boolean(draft && questionType(entry.question.kind).complete(draft, entry.question));
}

const editableEntries = computed(() =>
  isAssessment.value && paper.value?.status === "reopened"
    ? displayEntries.value.filter((entry) => !isAssessmentQuestionLocked(entry.question.id))
    : displayEntries.value,
);

const unansweredEditableEntries = computed(() =>
  editableEntries.value
    .map((entry) => ({ entry }))
    .filter(({ entry }) => !hasAnswerFor(entry)),
);

const answeredCount = computed(
  () => displayEntries.value.filter((entry) => hasAnswerFor(entry)).length,
);
const allAnswered = computed(
  () =>
    editableEntries.value.length > 0 &&
    unansweredEditableEntries.value.length === 0,
);

function outlineState(entry: DisplayEntry): QuestionOutlineState {
  if (entry.roundItem) {
    if (entry.roundItem.status === "accepted") return "accepted";
    if (entry.roundItem.status === "wrong") return "wrong";
  }
  const result = entryResult(entry);
  if (
    result &&
    (isAssessment.value
      ? paper.value?.locked || isAssessmentQuestionLocked(entry.question.id)
      : result.mode === "submit")
  ) {
    if (result.status === "accepted") return "accepted";
    return [...pendingSubmissionStates, "infrastructure_error", "submission_unknown"].includes(
      result.status,
    )
      ? "pending"
      : "wrong";
  }
  if (
    isProgrammingPractice.value &&
    codingProgress.value?.by_question[entry.question.id]?.accepted
  ) {
    return "accepted";
  }
  if (isStructuredV2(entry.question.structure)) return "unanswered";
  return hasAnswerFor(entry) ? "answered" : "unanswered";
}

const questionOutline = computed<QuestionOutlineItem[]>(() => {
  if (isAssessment.value && !paperHydrated.value) return [];
  return allEntries.value.map((entry) => {
    let badge: string | undefined;
    let badgeTone: QuestionOutlineItem["badgeTone"];
    if (entry.roundItem?.depth === 1) {
      badge = "巩固";
      badgeTone = "consolidation";
    } else if (isAssessment.value && paper.value?.status === "reopened") {
      const tag = entryAmendmentTag(entry);
      if (tag === "added") {
        badge = "新增";
        badgeTone = "added";
      } else if (tag === "modified") {
        badge = "已更新";
        badgeTone = "modified";
      } else if (tag === "locked") {
        badge = "已锁";
        badgeTone = "locked";
      }
    } else if (isProgrammingPractice.value) {
      const cp = codingProgress.value?.by_question[entry.question.id];
      if (cp && cp.total_count > 0) {
        badge = `${cp.passed_count}/${cp.total_count}`;
        badgeTone = "samples";
      }
    }
    return {
      id: entry.key,
      questionId: entry.question.id,
      index: entry.isInlineConsolidation ? null : entry.index + 1,
      jumpLabel: entry.isInlineConsolidation
        ? entry.parentPrimaryNumber != null
          ? `${entry.parentPrimaryNumber}固`
          : "固"
        : undefined,
      title: plainQuestionTitle(entry.question.title),
      kind: entry.question.kind,
      current: activeOutlineKey.value === entry.key,
      state: outlineState(entry),
      badge,
      badgeTone,
      indented: entry.roundItem?.depth === 1,
    };
  });
});

const knowledgeGroups = computed<PracticeRoundGroup[]>(() => {
  if (!isKnowledgeObjective.value) return [];
  const names = new Map(
    (activity.value?.knowledge_points ?? []).map((kp) => [kp.id, kp.title]),
  );
  const grouped = new Map<
    string,
    {
      id: number | null;
      name: string;
      correct: number;
      answered: number;
      total: number;
      questions: QuestionOutlineItem[];
    }
  >();
  for (let i = 0; i < allEntries.value.length; i++) {
    const entry = allEntries.value[i]!;
    const outlineItem = questionOutline.value[i]!;
    const kpId = entry.roundItem?.knowledge_point_id ?? null;
    const key = kpId === null ? "kp-other" : `kp-${kpId}`;
    const existing = grouped.get(key) ?? {
      id: kpId,
      name: kpId !== null ? (names.get(kpId) ?? `知识点 ${kpId}`) : "综合练习",
      correct: 0,
      answered: 0,
      total: 0,
      questions: [],
    };
    existing.total += 1;
    if (entry.roundItem?.status === "accepted") {
      existing.correct += 1;
      existing.answered += 1;
    } else if (entry.roundItem?.status === "wrong") {
      existing.answered += 1;
    }
    existing.questions.push(outlineItem);
    grouped.set(key, existing);
  }
  return [...grouped.entries()].map(([key, g]) => ({
    key,
    id: g.id,
    name: g.name,
    correctCount: g.correct,
    answeredCount: g.answered,
    totalCount: g.total,
    questions: g.questions,
  }));
});

const markedCount = computed(
  () =>
    paper.value?.results.filter((r) =>
      [
        "accepted",
        "wrong_answer",
        "compile_error",
        "runtime_error",
        "time_limit",
        "memory_limit",
      ].includes(r.status),
    ).length ?? 0,
);

const learningGoals = computed(() => {
  const total = displayEntries.value.length;
  if (isAssessment.value) {
    return [
      {
        title: paper.value?.status === "reopened" ? "补答更新测验题" : "完成章节考试",
        completed: paper.value?.completed ?? false,
        progress: {
          value: paper.value?.locked
            ? markedCount.value
            : paper.value?.status === "reopened"
              ? editableEntries.value.length - unansweredEditableEntries.value.length
              : answeredCount.value,
          max: Math.max(
            1,
            paper.value?.status === "reopened" ? editableEntries.value.length : total,
          ),
          label: paper.value?.locked
            ? `已判定 ${markedCount.value} / ${total} 题`
            : paper.value?.status === "reopened"
              ? `已补答 ${editableEntries.value.length - unansweredEditableEntries.value.length} / ${editableEntries.value.length} 题`
              : `已作答 ${answeredCount.value} / ${total} 题`,
        },
      },
    ];
  }
  return [
    {
      title: `当前星级 ${formatStarsText(bestStars.value)}`,
      completed: bestStars.value >= 1,
    },
  ];
});

function normalizeAnswer(entry: DisplayEntry): AssessmentAnswer {
  const draft = drafts.value[entry.draftKey] ?? restoreDraft(entry.question, null);
  return {
    question_id: entry.question.id,
    ...submissionAnswer(entry.question, draft),
  };
}

function editableAnswers(): AssessmentAnswer[] {
  return editableEntries.value.map(normalizeAnswer);
}

function applyAnswers(answers: AssessmentAnswer[]) {
  for (const answer of answers) {
    const entry = displayEntries.value.find(
      (item) => item.question.id === answer.question_id,
    );
    const draft = drafts.value[answer.question_id];
    if (draft && entry) {
      Object.assign(
        draft,
        restoreDraft(entry.question, answer.answer, answer.code ?? ""),
      );
    }
  }
}

function localJson(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

let pendingPaper: { key: string; answers: AssessmentAnswer[] } | undefined;
let pendingLocalDraft:
  | {
      key: string;
      resetGen: number;
      revision: number;
      answers: AssessmentAnswer[];
      mode: "single" | "paper";
      submission: typeof pendingPaper;
    }
  | undefined;

function flushLocalAssessmentDraft() {
  if (localSaveTimer !== undefined) {
    clearTimeout(localSaveTimer);
    localSaveTimer = undefined;
  }
  const snapshot = pendingLocalDraft;
  pendingLocalDraft = undefined;
  if (
    !snapshot ||
    snapshot.resetGen !== session.restartCompleted ||
    (session.resetBusy && !ownerActive())
  ) {
    return;
  }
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
    if (currentOwner()) draftError.value = "本机草稿保存失败，请保持页面打开并重试。";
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

function persistLocal(draftKey?: string, answersSnapshot?: AssessmentAnswer[]) {
  if (!ownerActive()) return;
  if (isAssessment.value) {
    if (!paperHydrated.value) return;
    pendingLocalDraft = {
      key: containerKey.value,
      resetGen: contextRestartGen,
      revision: draftQueue?.revision() ?? paper.value?.revision ?? 0,
      answers: answersSnapshot ?? pendingLocalDraft?.answers ?? editableAnswers(),
      mode: viewMode.value,
      submission: pendingPaper,
    };
    flushLocalAssessmentDraft();
    return;
  }
  try {
    for (const id of draftKey ? [draftKey] : Object.keys(drafts.value)) {
      if (drafts.value[id]) {
        localStorage.setItem(questionKey(id), JSON.stringify(drafts.value[id]));
      }
    }
  } catch {
    draftError.value = "本机草稿保存失败，请保持页面打开并重试。";
  }
}

function edit(id: string, change: Partial<QuestionDraft>) {
  if (!currentOwner()) return;
  if (isAssessment.value) {
    if (!paperHydrated.value || isAssessmentQuestionLocked(id) || requestBusy.value) return;
  }
  const targetDraft = drafts.value[id];
  if (!targetDraft || targetDraft.pending) return;
  Object.assign(targetDraft, change);
  if (isAssessment.value) {
    const snapshot = editableAnswers();
    scheduleLocalAssessmentDraft(snapshot);
    draftQueue?.set(snapshot);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flushDrafts(), 450);
  } else {
    persistLocal(id);
  }
}

function updateAnswer(draftKey: string, value: AnswerValue) {
  focusedAssistantDraftKey.value = draftKey;
  edit(draftKey, { answer: value });
}
function updateCode(draftKey: string, value: string) {
  focusedAssistantDraftKey.value = draftKey;
  edit(draftKey, { code: value });
}

function trackDraftTask(task: Promise<void>) {
  draftTasks.add(task);
  void task.finally(() => draftTasks.delete(task));
  return task;
}

async function flushDrafts() {
  clearTimeout(saveTimer);
  if (pendingLocalDraft) flushLocalAssessmentDraft();
  if (draftQueue) await trackDraftTask(draftQueue.flush());
}

async function retryDraft() {
  draftError.value = "";
  if (isAssessment.value) await flushDrafts();
  else persistLocal();
}

async function prepareRestart() {
  browserSubmission?.abort();
  clearTimeout(saveTimer);
  if (pendingLocalDraft) flushLocalAssessmentDraft();
  await flushDrafts();
  await Promise.all([...draftTasks]);
  await Promise.allSettled([...mutationTasks]);
  if (draftQueue?.hasPending()) {
    throw new Error(draftError.value || "试卷草稿尚未保存，请重试。");
  }
}

function updateCompact() {
  if (!compactMedia) return;
  if (compactMedia.matches && !compact.value) {
    showAssistant.value = Boolean(
      document
        .getElementById("practice-assistant-region")
        ?.contains(document.activeElement),
    );
  }
  compact.value = compactMedia.matches;
}

function askExcerpt(item: Mention) {
  const entry = [currentEntry.value, inlineConsolidationEntry.value].find(x => x?.question.id === item.question_id);
  if (entry) void askAbout(entry, { sources: [item] });
}

async function askAbout(entry: DisplayEntry, request: DraftRequest) {
  if (!activity.value?.assistant_allowed || isAssessment.value) return;
  focusedAssistantDraftKey.value = entry.draftKey;
  if (compact.value) await switchView(true);
  await supportPanel.value?.openAssistant(request);
}

async function switchView(support: boolean) {
  if (pendingLocalDraft) flushLocalAssessmentDraft();
  if (support) sidebarCollapsed.value = false;
  showAssistant.value = support;
  await nextTick();
  document
    .getElementById(
      support ? "practice-assistant-region" : "practice-content-region",
    )
    ?.focus({ preventScroll: true });
}

async function selectEntryByIndex(
  index: number,
  options?: { focusPrimary?: boolean },
) {
  // A settled round is read-only even while the task list is refreshing.
  if (requestBusy.value && !isRoundSettled.value) return;
  if (index < 0 || index >= displayEntries.value.length) return;
  if (pendingLocalDraft) flushLocalAssessmentDraft();
  focusedAssistantDraftKey.value = null;
  showRoundSummary.value = false;
  questionIndex.value = index;
  const entry = displayEntries.value[index];
  if (compact.value) await switchView(false);
  await nextTick();
  if (options?.focusPrimary && entry) {
    focusedAssistantDraftKey.value = entry.draftKey;
  }
  if (viewMode.value === "paper" && isAssessment.value && entry) {
    Array.from(
      questionRegion.value?.querySelectorAll<HTMLElement>(".practice-question-card") ?? [],
    )
      .find((el) => el.dataset.questionId === entry.question.id)
      ?.scrollIntoView?.({ block: "start", behavior: "auto" });
  } else if (questionRegion.value) {
    questionRegion.value.scrollTop = 0;
  }
}

async function selectEntryByKey(key: string) {
  const matched =
    allEntries.value.find((entry) => entry.key === key) ??
    allEntries.value.find((entry) => entry.question.id === key);
  if (matched?.isInlineConsolidation && matched.parentKey) {
    if (requestBusy.value && !isRoundSettled.value) return;
    const parentIndex = displayEntries.value.findIndex(
      (entry) => entry.key === matched.parentKey,
    );
    if (parentIndex >= 0) {
      if (pendingLocalDraft) flushLocalAssessmentDraft();
      showRoundSummary.value = false;
      questionIndex.value = parentIndex;
      if (compact.value) await switchView(false);
      await nextTick();
      focusConsolidationCard();
      return;
    }
  }
  const index = displayEntries.value.findIndex(
    (entry) => entry.key === key || entry.question.id === key,
  );
  if (index >= 0) await selectEntryByIndex(index, { focusPrimary: true });
}

async function openSingleEntry(key: string) {
  viewMode.value = "single";
  await selectEntryByKey(key);
  persistLocal();
  document
    .getElementById("practice-content-region")
    ?.focus({ preventScroll: true });
}

function focusConsolidationCard() {
  if (inlineConsolidationEntry.value) {
    focusedAssistantDraftKey.value = inlineConsolidationEntry.value.draftKey;
  }
  const raw = consolidationCardEl.value;
  const el = Array.isArray(raw) ? raw[0] : raw;
  if (!el) return;
  const reducedMotion =
    document.documentElement.dataset.reducedMotion === "true" ||
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  el.scrollIntoView?.({
    block: "start",
    behavior: reducedMotion ? "auto" : "smooth",
  });
  const firstInput = el.querySelector<HTMLElement>(
    "input:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
  );
  (firstInput ?? el).focus?.({ preventScroll: true });
}

function syncPaperSelection() {
  if (!isAssessment.value || viewMode.value !== "paper" || !questionRegion.value) {
    return;
  }
  const top = questionRegion.value.getBoundingClientRect().top;
  const cards = Array.from(
    questionRegion.value.querySelectorAll<HTMLElement>(".practice-question-card"),
  );
  const selected = cards.find((card) => card.getBoundingClientRect().bottom > top + 36);
  if (selected) {
    questionIndex.value = Math.max(
      0,
      displayEntries.value.findIndex(
        (entry) => entry.question.id === selected.dataset.questionId,
      ),
    );
  }
}

async function setViewMode(mode: "single" | "paper") {
  if (!isAssessment.value || !paperHydrated.value) return;
  viewMode.value = mode;
  persistLocal();
  await nextTick();
  if (currentEntry.value) await selectEntryByKey(currentEntry.value.key);
}

const ASSESSMENT_UPDATED_MESSAGE = "试卷题目已更新，已为你刷新最新题目";
let conflictReloadPromise: Promise<void> | null = null;

function assessmentQuestionRevisionsPayload(): {
  expected_question_revisions?: Record<string, number>;
} {
  return paper.value?.expected_question_revisions !== undefined
    ? { expected_question_revisions: paper.value.expected_question_revisions }
    : {};
}

function configureDraftQueue(saved: AssessmentAttempt, ticket: number, activityId: string) {
  if (!currentOwner() || ticket !== generation || saved.locked) return;
  const initialEditable =
    saved.status === "reopened"
      ? saved.answers.filter((a) => editableQuestionIdSet.value.has(a.question_id))
      : saved.answers;
  draftQueue = createAssessmentDraftQueue({
    revision: saved.revision,
    initial: initialEditable,
    active: ownerActive,
    send: (revision, answers) =>
      api.put<AssessmentAttempt>(`/activities/${activityId}/assessment`, {
        classroom_id: contextClassroomId,
        revision,
        answers,
        ...assessmentQuestionRevisionsPayload(),
      }),
    saved: (next) => {
      if (currentOwner() && ticket === generation) {
        paper.value = next;
        draftError.value = "";
        draftConflict.value = false;
        persistLocal();
      }
    },
    failed: (cause) => {
      if (currentOwner() && ticket === generation) {
        if (cause instanceof ApiError && cause.status === 409) {
          void handleAssessmentConflict(ticket, cause);
          return;
        }
        draftError.value =
          cause instanceof Error ? cause.message : "试卷草稿保存失败，请重试。";
        draftConflict.value = false;
      }
    },
  });
  draftQueue.set(editableAnswers());
}

function restoreEntryDraft(entry: DisplayEntry) {
  const stored = isAssessment.value
    ? undefined
    : localJson(questionKey(entry.draftKey)) ??
      (isProgrammingPractice.value
        ? localJson(`draft:${contextUserId}:${contextClassroomId}:${entry.question.id}`)
        : null);
  const scope = isStructuredV2(entry.question.structure)
    ? { revision: entry.question.content_revision, question: entry.question.id, round: activeDisplayRound.value?.id }
    : null;
  const old = !scope || (stored?.revision === scope.revision && stored?.question === scope.question &&
    stored?.round === scope.round) ? stored : null;
  const pending = entry.roundItem?.submission_id ? undefined : old?.pending;
  drafts.value[entry.draftKey] = {
    ...scope,
    ...restoreDraft(
      entry.question,
      entry.roundItem?.submitted_answer ?? old?.answer,
      old?.code ?? entry.question.starter_code ?? "",
    ),
    submission_id: entry.roundItem?.submission_id ?? old?.submission_id,
    pending: scope && pending && (!isStructuredReceipt(pending.answer) ||
      pending.answer.revision !== scope.revision || typeof pending.key !== "string") ? undefined : pending,
  };
}

function ensureAllEntryDrafts() {
  for (const entry of allEntries.value) {
    const draft = drafts.value[entry.draftKey];
    if (!draft || (isStructuredV2(entry.question.structure) &&
      (draft.revision !== entry.question.content_revision || draft.question !== entry.question.id || draft.round !== activeDisplayRound.value?.id))) {
      restoreEntryDraft(entry);
    }
  }
}

function registerQuestions(list: Question[]) {
  const next = { ...questionCatalog.value };
  for (const q of list) next[q.id] = q;
  questionCatalog.value = next;
}

function validateActivityQuestions(loaded: Activity) {
  if (
    loaded.kind !== "practice" &&
    loaded.questions.some((question) => !isAssessmentKind(question.kind))
  ) {
    throw new Error("题单包含练习专用题，请联系教师调整此活动。");
  }
}

function applyActivityMeta(loaded: Activity) {
  bestStars.value = loaded.best_stars ?? 0;
  activeRound.value = loaded.active_round ?? null;
  latestRound.value = loaded.latest_round ?? null;
  canRestart.value = loaded.can_restart ?? true;
  canWeakRecovery.value = Boolean(loaded.can_weak_recovery);
  repairableCount.value = loaded.repairable_count ?? 0;
  recoveryUnavailableReason.value = loaded.recovery_unavailable_reason ?? null;
  recoveryUnseenCount.value = loaded.recovery_unseen_count ?? 0;
  roundSummarySyncState.value = "ready";
  weakKnowledgePoints.value = loaded.weak_knowledge_points ?? [];
  codingProgress.value = loaded.coding_progress ?? null;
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
          const preferredKey = currentEntry.value?.draftKey;
          let idx = preferredKey
            ? questionPollQueue.findIndex((item) => item.draftKey === preferredKey)
            : -1;
          if (idx < 0) idx = 0;
          const next = questionPollQueue.splice(idx, 1)[0]!;
          queuedQuestionPollIds.delete(next.draftKey);
          if (next.ticket !== generation || !currentOwner()) continue;
          if (drafts.value[next.draftKey]?.submission_id !== next.submissionId) continue;
          inFlightQuestionPollIds.add(next.draftKey);
          try {
            await pollQuestion(
              next.draftKey,
              next.questionId,
              next.submissionId,
              next.ticket,
              next.restoring,
            );
          } finally {
            inFlightQuestionPollIds.delete(next.draftKey);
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
  const existingTimer = polls.get(task.draftKey);
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer);
    polls.delete(task.draftKey);
  }
  if (inFlightQuestionPollIds.has(task.draftKey)) return;
  if (queuedQuestionPollIds.has(task.draftKey)) {
    const existingIdx = questionPollQueue.findIndex(
      (item) => item.draftKey === task.draftKey,
    );
    if (existingIdx >= 0) questionPollQueue[existingIdx] = task;
    return;
  }
  queuedQuestionPollIds.add(task.draftKey);
  if (task.draftKey === currentEntry.value?.draftKey) {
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
  return (h0 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

function computeLockedPaperSignature(saved: AssessmentAttempt): string {
  if (!saved.locked) return "";
  const statusByQid = new Map<string, string>();
  if (Array.isArray(saved.results)) {
    for (const r of saved.results) {
      if (r?.question_id && r?.status) statusByQid.set(r.question_id, r.status);
    }
  }
  const qids = Array.isArray(saved.question_ids) ? saved.question_ids : [];
  if (qids.length === 0) return "";
  return sha256Hex16(
    qids.map((qid) => `${qid}:${statusByQid.get(qid) ?? "missing"}`).join("\n"),
  );
}

async function startRound(mode: "standard" | "weak_recovery"): Promise<boolean> {
  if (!activity.value || contextClassroomId == null || startingRound.value) return false;
  const ticket = generation;
  startingRound.value = true;
  error.value = "";
  roundRestartNotice.value = "";
  try {
    const res = await trackMutation(
      api.post<StartPracticeRoundResponse>(
        `/activities/${activity.value.id}/rounds`,
        { classroom_id: contextClassroomId, mode },
      ),
    );
    if (!currentOwner() || ticket !== generation) return false;
    registerQuestions(res.questions);
    activeRound.value = res.round;
    latestRound.value = res.round;
    canRestart.value = false;
    canWeakRecovery.value = false;
    repairableCount.value = 0;
    recoveryUnavailableReason.value = null;
    recoveryUnseenCount.value = 0;
    roundSummarySyncState.value = "idle";
    bestStars.value = res.best_stars ?? bestStars.value;
    showRoundSummary.value = false;
    focusedAssistantDraftKey.value = null;
    results.value = {};
    ensureAllEntryDrafts();
    questionIndex.value = 0;
    if (questionRegion.value) questionRegion.value.scrollTop = 0;
    return true;
  } catch (cause) {
    if (currentOwner() && ticket === generation) {
      error.value = cause instanceof Error ? cause.message : "开启新一轮失败，请重试";
    }
    return false;
  } finally {
    if (currentOwner() && ticket === generation) startingRound.value = false;
  }
}

async function refreshActivitySummary(ticket: number) {
  if (currentOwner() && ticket === generation) {
    roundSummarySyncState.value = "loading";
  }
  try {
    const updated = await session.activity(props.activityId);
    if (!currentOwner() || ticket !== generation) return;
    registerQuestions(updated.questions);
    activity.value = updated;
    applyActivityMeta(updated);
    ensureAllEntryDrafts();
  } catch {
    if (currentOwner() && ticket === generation) {
      roundSummarySyncState.value = "error";
    }
  }
}

function retryRefreshActivitySummary() {
  void refreshActivitySummary(generation);
}

async function load() {
  if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value)) {
    flushLocalAssessmentDraft();
  } else {
    if (localSaveTimer !== undefined) {
      clearTimeout(localSaveTimer);
      localSaveTimer = undefined;
    }
    pendingLocalDraft = undefined;
  }
  browserSubmission?.abort();
  readController?.abort();
  readController = new AbortController();
  requestBusy.value = false;
  busyEntryKey.value = "";
  const ticket = ++generation;
  const signal = readController.signal;
  paperHydrated.value = false;
  showRoundSummary.value = false;
  focusedAssistantDraftKey.value = null;
  roundRestartNotice.value = "";
  bossBriefingAck.value = false;
  bossAckChecked.value = false;
  lastStatusSignature = "";
  pendingStatusSignature = "";
  pendingFullPaperRefresh = false;
  paperPollFailures = 0;
  lastPaperPollError = "";
  statusEndpointUnsupported = false;
  paperPollInFlight = false;
  paperPollQueued = false;
  questionPollQueue.length = 0;
  queuedQuestionPollIds.clear();
  inFlightQuestionPollIds.clear();
  activity.value = undefined;
  questionCatalog.value = {};
  activeRound.value = null;
  latestRound.value = null;
  canWeakRecovery.value = false;
  repairableCount.value = 0;
  recoveryUnavailableReason.value = null;
  recoveryUnseenCount.value = 0;
  roundSummarySyncState.value = "idle";
  weakKnowledgePoints.value = [];
  codingProgress.value = null;
  clearTimeout(saveTimer);
  clearTimeout(paperPoll);
  paperPoll = undefined;
  for (const timer of polls.values()) clearTimeout(timer);
  polls.clear();
  if (draftQueue) trackDraftTask(draftQueue.flush());
  draftQueue = undefined;
  conflictReloadPromise = null;
  pendingPaper = undefined;
  paperSubmissionPending.value = false;
  paper.value = undefined;
  loading.value = true;
  error.value = "";
  draftError.value = "";
  draftConflict.value = false;
  results.value = {};
  drafts.value = {};
  let focusConsolidationAfterLoad = false;

  try {
    const loaded = await withGetSignal(signal, () =>
      session.activity(props.activityId),
    );
    if (!currentOwner() || ticket !== generation) return;
    validateActivityQuestions(loaded);
    registerQuestions(loaded.questions);
    activity.value = loaded;
    emit("activityKind", loaded.kind);
    applyActivityMeta(loaded);
    viewMode.value = "single";

    if (loaded.kind === "assessment") {
      const saved = await withGetSignal(signal, () =>
        api.get<AssessmentAttempt>(
          `/activities/${loaded.id}/assessment?classroom_id=${contextClassroomId}`,
        ),
      );
      if (!currentOwner() || ticket !== generation) return;
      paper.value = saved;
      for (const id of saved.question_ids) {
        drafts.value[id] ??= { answer: "", code: "" };
      }
      ensureAllEntryDrafts();
      applyAnswers(saved.answers);
      const local = localJson(containerKey.value);
      if (
        !saved.locked &&
        local?.revision === saved.revision &&
        Array.isArray(local.answers)
      ) {
        const localAnswers =
          saved.status === "reopened"
            ? local.answers.filter((a: AssessmentAnswer) =>
                editableQuestionIdSet.value.has(a.question_id),
              )
            : local.answers;
        applyAnswers(localAnswers);
        pendingPaper = local.submission;
        paperSubmissionPending.value = Boolean(pendingPaper);
      }
      if (local?.mode === "paper") viewMode.value = "paper";

      paperHydrated.value = true;
      if (saved.status === "reopened") {
        const firstEditableIdx = displayEntries.value.findIndex(
          (entry) => !isAssessmentQuestionLocked(entry.question.id),
        );
        questionIndex.value = firstEditableIdx >= 0 ? firstEditableIdx : 0;
        configureDraftQueue(saved, ticket, loaded.id);
      } else if (saved.locked) {
        const savedQ = Number(sessionStorage.getItem(questionPositionKey())) || 1;
        questionIndex.value = Math.max(
          0,
          Math.min((props.initialQuestion ?? savedQ) - 1, Math.max(0, displayEntries.value.length - 1)),
        );
        lastStatusSignature = computeLockedPaperSignature(saved);
        persistLocal();
        schedulePaperPoll();
        if (saved.completed && saved.results.length) await advanceTask();
      } else {
        const savedQ = Number(sessionStorage.getItem(questionPositionKey())) || 1;
        questionIndex.value = Math.max(
          0,
          Math.min((props.initialQuestion ?? savedQ) - 1, Math.max(0, displayEntries.value.length - 1)),
        );
        configureDraftQueue(saved, ticket, loaded.id);
        if (pendingPaper) error.value = "上次交卷结果尚未确认，请重试交卷。";
      }
    } else if (isProgrammingPractice.value) {
      ensureAllEntryDrafts();
      const savedQ = Number(sessionStorage.getItem(questionPositionKey())) || 1;
      questionIndex.value = Math.max(
        0,
        Math.min((props.initialQuestion ?? savedQ) - 1, Math.max(0, displayEntries.value.length - 1)),
      );
      const currentKey = currentEntry.value?.draftKey;
      const restoreTargets = Object.entries(drafts.value)
        .filter((entry): entry is [string, Draft & { submission_id: string }] =>
          Boolean(entry[1].submission_id),
        )
        .sort(([leftId], [rightId]) =>
          leftId === currentKey ? -1 : rightId === currentKey ? 1 : 0,
        );
      for (const [draftKey, draft] of restoreTargets) {
        enqueueQuestionPoll({
          draftKey,
          questionId: draftKey,
          submissionId: draft.submission_id,
          ticket,
          restoring: true,
        });
      }
    } else {
      // Objective multi-round practice
      const wasAbandoned =
        !loaded.active_round && loaded.latest_round?.status === "abandoned";
      if (
        ((loaded.active_round === null && loaded.latest_round === null) ||
          wasAbandoned) &&
        session.user?.role === "student"
      ) {
        const started = await startRound("standard");
        if (!currentOwner() || ticket !== generation) return;
        if (started && wasAbandoned) {
          roundRestartNotice.value = ROUND_UPDATED_MESSAGE;
          notify(ROUND_UPDATED_MESSAGE);
        }
      }
      ensureAllEntryDrafts();
      const currentActive = activeRound.value as PracticeRoundPayload | null;
      const currentLatest = latestRound.value as PracticeRoundPayload | null;
      if (!currentActive && currentLatest?.status === "completed") {
        showRoundSummary.value = true;
        questionIndex.value = 0;
      } else if (currentActive) {
        if (props.initialQuestion != null) {
          questionIndex.value = Math.max(
            0,
            Math.min(props.initialQuestion - 1, Math.max(0, displayEntries.value.length - 1)),
          );
        } else {
          const firstUnansweredEntry = allEntries.value.find(
            (entry) => entry.roundItem?.status === "unanswered",
          );
          if (firstUnansweredEntry?.isInlineConsolidation && firstUnansweredEntry.parentKey) {
            const parentIdx = displayEntries.value.findIndex(
              (entry) => entry.key === firstUnansweredEntry.parentKey,
            );
            questionIndex.value = parentIdx >= 0 ? parentIdx : 0;
            focusConsolidationAfterLoad = parentIdx >= 0;
          } else {
            const firstUnansweredIdx = firstUnansweredEntry
              ? displayEntries.value.findIndex((entry) => entry.key === firstUnansweredEntry.key)
              : -1;
            questionIndex.value = firstUnansweredIdx >= 0 ? firstUnansweredIdx : 0;
          }
        }
      } else {
        questionIndex.value = 0;
      }
    }
  } catch (cause) {
    if (!isAbortError(cause) && currentOwner() && ticket === generation) {
      error.value = cause instanceof Error ? cause.message : "题目加载失败";
    }
  } finally {
    if (currentOwner() && ticket === generation) {
      loading.value = false;
      if (activity.value && (!isAssessment.value || paperHydrated.value)) {
        sessionStorage.setItem(questionPositionKey(), String(questionIndex.value + 1));
      }
      if (focusConsolidationAfterLoad) {
        void nextTick().then(() => {
          if (currentOwner() && ticket === generation) {
            focusConsolidationCard();
          }
        });
      }
    }
  }
}

async function submitEntry(
  entry: DisplayEntry,
  mode: "submit",
  runSample?: RunPythonSample,
  runTests?: RunStructured,
) {
  const question = entry.question;
  const draftKey = entry.draftKey;
  const draft = drafts.value[draftKey];
  if (
    !currentOwner() ||
    !draft ||
    !activity.value ||
    isEntrySubmissionBlocked(entry) ||
    requestBusy.value ||
    publicRunBusy.value ||
    isAssessment.value
  ) {
    return;
  }
  if (!hasAnswerFor(entry)) return;
  const ticket = generation;
  focusedAssistantDraftKey.value = draftKey;
  requestBusy.value = true;
  busyEntryKey.value = draftKey;
  error.value = "";
  const pending: NonNullable<Draft["pending"]> = draft.pending ?? {
    answer: questionType(question.kind).serialize(draft.answer),
    code: draft.code,
    mode,
    key: randomUUID(),
  };

  try {
    if (needsStructuredRun(question) && !draft.pending) {
      if (!runTests) throw new Error("无法启动程序，请重新打开题目");
      const controller = new AbortController();
      browserSubmission = controller;
      pending.answer = await runTests(controller.signal);
      if (!currentOwner() || ticket !== generation || controller.signal.aborted) return;
    }
    if (questionType(question.kind).execution === "python" && !draft.pending) {
      const controller = new AbortController();
      browserSubmission = controller;
      pending.browser_cases = await evaluateBrowserSubmission(
        pending.code,
        question.samples,
        controller.signal,
        runSample,
      );
      if (!currentOwner() || ticket !== generation || controller.signal.aborted) return;
    }

    draft.pending = pending;
    persistLocal(draftKey);
    const body: Record<string, unknown> = isObjectivePractice.value
      ? {
          classroom_id: contextClassroomId,
          activity_id: activity.value.id,
          question_id: question.id,
          idempotency_key: pending.key,
          answer: practiceResponse(question, pending.answer),
          mode: pending.mode,
          ...(activeDisplayRound.value && entry.roundItem
            ? {
                round_id: activeDisplayRound.value.id,
                round_item_id: entry.roundItem.id,
              }
            : {}),
        }
      : {
          classroom_id: contextClassroomId,
          activity_id: activity.value.id,
          question_id: question.id,
          idempotency_key: pending.key,
          answer: pending.answer,
          code: pending.code,
          mode: pending.mode,
          browser_cases: pending.browser_cases,
        };
    const received = await trackMutation(api.post<Submission>("/submissions", body));
    if (!currentOwner() || ticket !== generation) {
      if (ownerActive() && typeof received.best_stars === "number") {
        await session.refreshTasks({ force: true });
      }
      return;
    }

    results.value[draftKey] = received;
    if (needsStructuredRun(question)) draft.answer = pending.answer;
    draft.submission_id = received.id;
    draft.pending = undefined;
    persistLocal(draftKey);
    await handleEntryResult(entry, received, ticket);

    if (currentOwner() && ticket === generation) {
      requestBusy.value = false;
      if (received.appended_item && received.appended_question) {
        await nextTick();
        focusConsolidationCard();
      } else if (!showRoundSummary.value) {
        advanceAfterCorrect(entry, received);
      }
    }
  } catch (cause) {
    if (currentOwner() && ticket === generation) {
      error.value = cause instanceof Error ? cause.message : "提交失败，请重试。";
      if (cause instanceof ApiError && (cause.status === 422 || cause.status === 409)) {
        draft.pending = undefined;
        persistLocal(draftKey);
        if (isObjectivePractice.value) {
          await refreshActivitySummary(ticket);
          // A lost response or a submission in another tab may have settled this slot.
          const restored = allEntries.value.find(row => row.key === entry.key);
          if (currentOwner() && ticket === generation && restored?.roundItem?.submission_id) {
            restoreEntryDraft(restored);
            persistLocal(restored.draftKey);
            error.value = "";
            return;
          }
          if (
            currentOwner() &&
            ticket === generation &&
            !activeRound.value &&
            latestRound.value?.status === "abandoned" &&
            session.user?.role === "student"
          ) {
            const started = await startRound("standard");
            if (started && currentOwner() && ticket === generation) {
              error.value = "";
              roundRestartNotice.value = ROUND_UPDATED_MESSAGE;
              notify(ROUND_UPDATED_MESSAGE);
            }
          }
        }
      }
    }
  } finally {
    if (currentOwner() && ticket === generation) {
      requestBusy.value = false;
      busyEntryKey.value = "";
    }
  }
}

function advanceAfterCorrect(entry: DisplayEntry, result: Submission) {
  if (
    preferences.autoAdvancePractice &&
    !needsStructuredRun(entry.question) &&
    !isAssessment.value &&
    result.status === "accepted" &&
    result.mode === "submit" &&
    (currentEntry.value?.key === entry.key ||
      inlineConsolidationEntry.value?.key === entry.key) &&
    nextEntry.value
  ) {
    void selectEntryByIndex(questionIndex.value + 1);
  }
}

function triggerPracticeStarCelebration(options: {
  source: "programming" | "objective";
  prevStars: number;
  nextStars: number;
  starImproved: boolean;
  resultChapterStars: Submission["chapter_stars"];
  prevChapter?: TaskChapter;
  prevBossUnlocked: boolean;
  prevChapterEarned: number;
  prevThreshold: number;
  prevHasBoss: boolean;
}) {
  const updatedChapter = session.taskChapters.find(
    (c) => c.id === activity.value?.chapter_id,
  );
  const receiptObj =
    options.resultChapterStars && typeof options.resultChapterStars === "object"
      ? options.resultChapterStars
      : null;
  const receiptNum =
    typeof options.resultChapterStars === "number"
      ? options.resultChapterStars
      : null;

  const hasBoss = Boolean(
    updatedChapter
      ? (updatedChapter.boss_summary?.total ?? 0) > 0 ||
          updatedChapter.tasks.some(isBossTask)
      : options.prevHasBoss,
  );
  const threshold =
    receiptObj?.threshold_stars ??
    updatedChapter?.threshold_stars ??
    options.prevThreshold;
  const chapterEarned =
    receiptObj?.earned_stars ??
    receiptNum ??
    updatedChapter?.earned_stars ??
    (options.prevChapter
      ? options.prevChapterEarned + Math.max(0, options.nextStars - options.prevStars)
      : undefined);

  const nextBossUnlocked = receiptObj?.boss_unlocked ??
    (Boolean(updatedChapter?.boss_unlocked) || (threshold > 0 && receiptNum != null && receiptNum >= threshold));
  const bossNewlyUnlocked =
    options.prevChapter && !options.prevBossUnlocked && nextBossUnlocked && hasBoss;

  if (!options.starImproved && !bossNewlyUnlocked) return;
  if (bossNewlyUnlocked && updatedChapter) {
    updatedChapter.boss_unlocked = true;
    updatedChapter.earned_stars = Math.max(updatedChapter.earned_stars, chapterEarned ?? 0);
  }

  celebrateStarUp({
    source: options.source,
    stars: options.nextStars,
    prevStars: options.prevStars,
    maxStars: 3,
    bossUnlocked: bossNewlyUnlocked,
    chapterEarned,
    chapterThreshold: threshold > 0 ? threshold : undefined,
    hasBoss,
  });
}

async function handleEntryResult(
  entry: DisplayEntry,
  result: Submission,
  ticket: number,
  restoring = false,
) {
  if (!currentOwner() || ticket !== generation) return;
  if (pendingSubmissionStates.includes(result.status)) {
    const prevTimer = polls.get(entry.draftKey);
    if (prevTimer !== undefined) clearTimeout(prevTimer);
    polls.set(
      entry.draftKey,
      setTimeout(() => {
        polls.delete(entry.draftKey);
        enqueueQuestionPoll({
          draftKey: entry.draftKey,
          questionId: entry.question.id,
          submissionId: result.id,
          ticket,
          restoring,
        });
      }, 1500),
    );
    return;
  }
  if (isAssessment.value || result.mode !== "submit") return;

  const prevBestStars = bestStars.value;
  const prevChapter = session.taskChapters.find(
    (c) => c.id === activity.value?.chapter_id,
  );
  const prevBossUnlocked = Boolean(prevChapter?.boss_unlocked);
  const prevChapterEarned = prevChapter?.earned_stars ?? 0;
  const prevThreshold = prevChapter?.threshold_stars ?? 0;
  const prevHasBoss = Boolean(
    prevChapter &&
      ((prevChapter.boss_summary?.total ?? 0) > 0 ||
        prevChapter.tasks.some(isBossTask)),
  );

  // Programming practice star & coding progress update
  if (isProgrammingPractice.value) {
    if (result.coding_progress) {
      codingProgress.value = result.coding_progress;
    }
    let starImproved = false;
    if (typeof result.best_stars === "number") {
      bestStars.value = Math.max(bestStars.value, result.best_stars);
      starImproved = bestStars.value > prevBestStars;
    }
    try {
      await advanceTask();
    } finally {
      if (!restoring && currentOwner() && ticket === generation) {
        triggerPracticeStarCelebration({
          source: "programming",
          prevStars: prevBestStars,
          nextStars: bestStars.value,
          starImproved,
          resultChapterStars: result.chapter_stars,
          prevChapter,
          prevBossUnlocked,
          prevChapterEarned,
          prevThreshold,
          prevHasBoss,
        });
      }
    }
    return;
  }

  // Objective multi-round update
  if (result.appended_question) {
    registerQuestions([result.appended_question]);
    focusedAssistantDraftKey.value = null;
  }
  if (result.round) {
    const hydratedRound: PracticeRoundPayload = {
      ...result.round,
      ...(typeof result.base_effective_correct === "number" &&
      result.round.base_effective_correct == null
        ? { base_effective_correct: result.base_effective_correct }
        : {}),
      ...(typeof result.base_total_count === "number" &&
      result.round.base_total_count == null
        ? { base_total_count: result.base_total_count }
        : {}),
    };
    if (hydratedRound.status === "completed") {
      activeRound.value = null;
      latestRound.value = hydratedRound;
    } else {
      activeRound.value = hydratedRound;
    }
  } else if (activeRound.value && entry.roundItem) {
    const updatedItems = activeRound.value.items.map((item) => {
      if (item.id !== entry.roundItem!.id) return item;
      return {
        ...item,
        status: (result.status === "accepted" ? "accepted" : "wrong") as "accepted" | "wrong",
        submission_id: result.id,
        feedback: {
          status: result.status,
          detail: result.feedback.detail,
          correct_answer: result.feedback.correct_answer,
          explanation: result.feedback.explanation,
          author_nickname: result.feedback.author_nickname,
          source_material_id: result.feedback.source_material_id ?? item.source_material_id,
          source_page_no: result.feedback.source_page_no ?? item.source_page_no,
        },
      };
    });
    if (
      result.appended_item &&
      !updatedItems.some((item) => item.id === result.appended_item!.id)
    ) {
      for (let i = 0; i < updatedItems.length; i += 1) {
        if (updatedItems[i]!.position >= result.appended_item.position) {
          updatedItems[i] = {
            ...updatedItems[i]!,
            position: updatedItems[i]!.position + 1,
          };
        }
      }
      updatedItems.push(result.appended_item);
      updatedItems.sort((a, b) => a.position - b.position);
    }
    const answeredCountNow = updatedItems.filter((i) => i.status !== "unanswered").length;
    const correctCountNow = updatedItems.filter((i) => i.status === "accepted").length;
    const settledNow = Boolean(
      result.round_settled ||
        (updatedItems.length > 0 && answeredCountNow === updatedItems.length),
    );
    const nextRound: PracticeRoundPayload = {
      ...activeRound.value,
      items: updatedItems,
      total_count: updatedItems.length,
      answered_count: answeredCountNow,
      correct_count: correctCountNow,
      stars_earned:
        typeof result.stars_earned === "number"
          ? result.stars_earned
          : activeRound.value.stars_earned,
      ...(typeof result.base_effective_correct === "number"
        ? { base_effective_correct: result.base_effective_correct }
        : {}),
      ...(typeof result.base_total_count === "number"
        ? { base_total_count: result.base_total_count }
        : {}),
      status: settledNow ? "completed" : "in_progress",
    };
    if (settledNow) {
      activeRound.value = null;
      latestRound.value = nextRound;
    } else {
      activeRound.value = nextRound;
    }
  }

  ensureAllEntryDrafts();

  let starImproved = false;
  if (typeof result.best_stars === "number") {
    bestStars.value = Math.max(bestStars.value, result.best_stars);
    starImproved = bestStars.value > prevBestStars;
  }
  const achievedBestStars = bestStars.value;

  const settled = Boolean(
    result.round_settled ||
      result.round?.status === "completed" ||
      (!activeRound.value && latestRound.value?.status === "completed"),
  );
  try {
    if (settled) {
      roundSummarySyncState.value = "loading";
      showRoundSummary.value = true;
      await refreshActivitySummary(ticket);
      await advanceTask();
    } else if (starImproved || (typeof result.chapter_stars === "number" && result.chapter_stars !== prevChapterEarned)) {
      await advanceTask();
    }
  } finally {
    if (!restoring && currentOwner() && ticket === generation) {
      const finalBestStars = Math.max(achievedBestStars, bestStars.value);
      triggerPracticeStarCelebration({
        source: "objective",
        prevStars: prevBestStars,
        nextStars: finalBestStars,
        starImproved: starImproved || finalBestStars > prevBestStars,
        resultChapterStars: result.chapter_stars,
        prevChapter,
        prevBossUnlocked,
        prevChapterEarned,
        prevThreshold,
        prevHasBoss,
      });
    }
  }
}

async function pollQuestion(
  draftKey: string,
  questionId: string,
  submissionId: string,
  ticket: number,
  restoring = false,
) {
  try {
    const received = await withGetSignal(readController?.signal, () =>
      api.get<Submission>(`/submissions/${submissionId}?classroom_id=${contextClassroomId}`),
    );
    if (
      !currentOwner() ||
      ticket !== generation ||
      received.question_id !== questionId ||
      received.activity_id !== props.activityId
    ) {
      return;
    }
    if (drafts.value[draftKey]?.submission_id !== submissionId) return;
    results.value[draftKey] = received;
    const entry = allEntries.value.find((e) => e.draftKey === draftKey);
    if (entry) {
      await handleEntryResult(entry, received, ticket, restoring);
      if (!restoring && currentOwner() && ticket === generation) {
        advanceAfterCorrect(entry, received);
      }
    }
  } catch (cause) {
    if (!isAbortError(cause) && currentOwner() && ticket === generation) {
      error.value = cause instanceof Error ? cause.message : "结果读取失败";
    }
  }
}

const roundAccuracyPercent = computed(() => {
  const round = settledRound.value;
  if (!round || round.total_count <= 0) return 0;
  return Math.floor((round.correct_count * 100) / round.total_count);
});

const canDisplaySettledStars = computed(() => {
  const round = settledRound.value;
  if (!round || typeof round.stars_earned !== "number") return false;
  if (round.mode === "weak_recovery") {
    return typeof round.base_total_count === "number" && round.base_total_count > 0;
  }
  return true;
});

const settledRoundSummaryLabel = computed(() => {
  const round = settledRound.value;
  if (!round) return "本轮 0★";
  if (round.mode === "weak_recovery") {
    return canDisplaySettledStars.value ? `修复后 ${round.stars_earned}★` : "星级无法核算";
  }
  return `本轮 ${round.stars_earned ?? 0}★`;
});

const recoveryUnavailableMessage = computed(() => {
  if (recoveryUnavailableReason.value === "insufficient_for_star") {
    if (recoveryUnseenCount.value > 0) {
      return `当前剩余未见新题最多可修复 ${recoveryUnseenCount.value} 处错题，即使全对也无法提升当前星级，请点击「重新挑战一轮」继续冲更高星级。`;
    }
    return "当前剩余未见新题即使全对也无法提升当前星级，请点击「重新挑战一轮」继续冲更高星级。";
  }
  return "当前错题缺口已无未见过的新题可抽，可点击「重新挑战一轮」继续冲更高星级。";
});

async function advanceTask() {
  if (currentOwner() && chapterTask.value) {
    await session.refreshTasks({ force: true });
  }
}

async function submitPaper() {
  if (
    !activity.value ||
    !isAssessment.value ||
    !paperHydrated.value ||
    paper.value?.locked ||
    requestBusy.value ||
    !allAnswered.value
  ) {
    return;
  }
  for (const entry of editableEntries.value) {
    const question = entry.question;
    if (
      question.kind === "python" &&
      readCodingType(question.source) === "fill_code" &&
      question.starter_code?.trim() &&
      !parseFillTemplate(question.starter_code).error
    ) {
      const code = drafts.value[entry.draftKey]?.code ?? "";
      if (!extractSlotValuesFromCode(question.starter_code, code).ok) {
        error.value = `第 ${entry.index + 1} 题草稿异常，请进入该题点击「恢复初始代码」后重填`;
        return;
      }
      const fillErrors = validateFillSubmission(question.starter_code, code);
      if (fillErrors.length > 0) {
        error.value = `第 ${entry.index + 1} 题无法交卷：${fillErrors[0]}`;
        return;
      }
    }
  }
  const ticket = generation;
  requestBusy.value = true;
  error.value = "";
  try {
    await flushDrafts();
    if (!currentOwner() || ticket !== generation) return;
    if (conflictReloadPromise) {
      await conflictReloadPromise;
      return;
    }
    const draftFailure = draftQueue?.failure();
    if (draftFailure instanceof ApiError && draftFailure.status === 409) {
      await handleAssessmentConflict(ticket, draftFailure);
      return;
    }
    pendingPaper ??= { key: randomUUID(), answers: editableAnswers() };
    paperSubmissionPending.value = true;
    applyAnswers(pendingPaper.answers);
    persistLocal(undefined, pendingPaper.answers);
    const saved = await trackMutation(
      api.post<AssessmentAttempt>(`/activities/${activity.value.id}/assessment/submit`, {
        classroom_id: contextClassroomId,
        idempotency_key: pendingPaper.key,
        answers: pendingPaper.answers,
        ...(paper.value ? { revision: draftQueue?.revision() ?? paper.value.revision } : {}),
        ...assessmentQuestionRevisionsPayload(),
      }),
    );
    if (!currentOwner() || ticket !== generation) {
      if (ownerActive() && saved.completed) await session.refreshTasks({ force: true });
      return;
    }
    lastStatusSignature = computeLockedPaperSignature(saved);
    pendingStatusSignature = "";
    pendingFullPaperRefresh = false;
    paperPollFailures = 0;
    lastPaperPollError = "";
    paperHydrated.value = true;
    paper.value = saved;
    pendingPaper = undefined;
    paperSubmissionPending.value = false;
    draftQueue = undefined;
    applyAnswers(saved.answers);
    persistLocal();
    if (saved.completed && saved.results.length) await advanceTask();
    schedulePaperPoll();
  } catch (cause) {
    if (currentOwner() && ticket === generation) {
      if (cause instanceof ApiError && cause.status === 409) {
        await handleAssessmentConflict(ticket, cause);
      } else if (cause instanceof Error && /锁定|已提交|已交卷/.test(cause.message)) {
        error.value = cause.message;
        await refreshPaper(ticket);
      } else {
        error.value = cause instanceof Error ? cause.message : "交卷失败，请重试。";
        if (cause instanceof ApiError && cause.status === 422) {
          pendingPaper = undefined;
          paperSubmissionPending.value = false;
          persistLocal();
        }
      }
    }
  } finally {
    if (currentOwner() && ticket === generation) requestBusy.value = false;
  }
}

function isDocumentHidden() {
  return document.visibilityState === "hidden" || document.hidden;
}

function handlePaperPollFailure(cause: unknown, ticket: number) {
  if (isAbortError(cause) || !currentOwner() || ticket !== generation) return;
  paperPollFailures++;
  const msg = cause instanceof Error ? cause.message : "试卷结果读取失败";
  lastPaperPollError = msg;
  error.value = msg;
  if (paper.value?.locked && paper.value.status === "grading") {
    schedulePaperPoll();
  }
}

function clearTransientPaperPollError() {
  paperPollFailures = 0;
  if (lastPaperPollError && error.value === lastPaperPollError) {
    error.value = "";
  }
  lastPaperPollError = "";
}

function schedulePaperPoll() {
  clearTimeout(paperPoll);
  paperPoll = undefined;
  if (!currentOwner() || !paper.value?.locked || paper.value.status !== "grading") return;
  const jitter = Math.floor(Math.random() * 300);
  const base = isDocumentHidden() ? 5000 : 1500;
  const scaled =
    paperPollFailures > 0
      ? Math.min(15000, Math.round(base * Math.pow(1.6, Math.min(paperPollFailures, 4))))
      : base;
  const delay = scaled + jitter;
  paperPoll = setTimeout(() => {
    paperPoll = undefined;
    void pollPaperGrading(generation);
  }, delay);
}

async function applyLoadedPaper(
  saved: AssessmentAttempt,
  ticket: number,
  committedSignature?: string,
  options?: { forceRehydrate?: boolean },
) {
  if (!currentOwner() || ticket !== generation) return;
  const wasCompleted = paper.value?.completed;
  const wasLocked = paper.value?.locked;
  paperHydrated.value = true;
  paper.value = saved;
  if (saved.locked) {
    draftQueue = undefined;
    pendingPaper = undefined;
    paperSubmissionPending.value = false;
    lastStatusSignature =
      committedSignature || computeLockedPaperSignature(saved) || lastStatusSignature;
    applyAnswers(saved.answers);
    persistLocal();
  } else if (wasLocked || options?.forceRehydrate) {
    lastStatusSignature = "";
    pendingStatusSignature = "";
    pendingFullPaperRefresh = false;
    pendingPaper = undefined;
    paperSubmissionPending.value = false;
    const rebuiltDrafts: Record<string, Draft> = {};
    for (const entry of displayEntries.value) {
      rebuiltDrafts[entry.draftKey] = restoreDraft(
        entry.question,
        null,
        entry.question.starter_code ?? "",
      );
    }
    for (const id of saved.question_ids) {
      rebuiltDrafts[id] ??= { answer: "", code: "" };
    }
    drafts.value = rebuiltDrafts;
    applyAnswers(saved.answers);
    configureDraftQueue(saved, ticket, props.activityId);
    if (saved.status === "reopened") {
      const currentEntryNow = displayEntries.value[questionIndex.value];
      if (!currentEntryNow || isAssessmentQuestionLocked(currentEntryNow.question.id)) {
        const firstEditableIdx = displayEntries.value.findIndex(
          (entry) => !isAssessmentQuestionLocked(entry.question.id),
        );
        questionIndex.value = firstEditableIdx >= 0 ? firstEditableIdx : 0;
      }
    } else {
      questionIndex.value = Math.max(
        0,
        Math.min(questionIndex.value, Math.max(0, displayEntries.value.length - 1)),
      );
    }
    persistLocal();
  }
  if (saved.completed && !wasCompleted && saved.results.length) await advanceTask();
  schedulePaperPoll();
}

async function handleAssessmentConflict(ticket: number, cause: unknown) {
  if (!currentOwner() || ticket !== generation) return;
  if (conflictReloadPromise) {
    await conflictReloadPromise;
    return;
  }
  const run = (async () => {
    clearTimeout(saveTimer);
    draftQueue = undefined;
    pendingPaper = undefined;
    paperSubmissionPending.value = false;
    draftError.value = "";
    draftConflict.value = false;
    try {
      const updated = await withGetSignal(readController?.signal, () =>
        session.activity(props.activityId),
      );
      if (!currentOwner() || ticket !== generation) return;
      validateActivityQuestions(updated);
      registerQuestions(updated.questions);
      activity.value = updated;
      applyActivityMeta(updated);
      const saved = await withGetSignal(readController?.signal, () =>
        api.get<AssessmentAttempt>(
          `/activities/${props.activityId}/assessment?classroom_id=${contextClassroomId}`,
        ),
      );
      if (!currentOwner() || ticket !== generation) return;
      clearTransientPaperPollError();
      pendingFullPaperRefresh = false;
      pendingStatusSignature = "";
      await applyLoadedPaper(saved, ticket, undefined, { forceRehydrate: true });
      if (!currentOwner() || ticket !== generation) return;
      if (saved.locked) {
        error.value =
          cause instanceof Error && cause.message
            ? cause.message
            : "试卷已锁定，已为你刷新最新状态。";
      } else {
        error.value = ASSESSMENT_UPDATED_MESSAGE;
        notify(ASSESSMENT_UPDATED_MESSAGE);
      }
    } catch (reloadErr) {
      if (!isAbortError(reloadErr) && currentOwner() && ticket === generation) {
        draftConflict.value = true;
        draftError.value =
          cause instanceof Error && cause.message
            ? cause.message
            : "试卷状态已变更，请重新载入试卷。";
      }
    }
  })().finally(() => {
    if (conflictReloadPromise === run) {
      conflictReloadPromise = null;
    }
  });
  conflictReloadPromise = run;
  await run;
}

async function refreshPaper(ticket: number, committedSignature?: string) {
  try {
    const saved = await withGetSignal(readController?.signal, () =>
      api.get<AssessmentAttempt>(
        `/activities/${props.activityId}/assessment?classroom_id=${contextClassroomId}`,
      ),
    );
    if (!currentOwner() || ticket !== generation) return;
    clearTransientPaperPollError();
    pendingFullPaperRefresh = false;
    pendingStatusSignature = "";
    await applyLoadedPaper(saved, ticket, committedSignature);
  } catch (cause) {
    handlePaperPollFailure(cause, ticket);
  }
}

async function pollPaperGrading(ticket: number) {
  if (
    !currentOwner() ||
    ticket !== generation ||
    !paper.value?.locked ||
    paper.value.status !== "grading"
  ) {
    return;
  }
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
      if (
        "answers" in statusRes &&
        Array.isArray(statusRes.answers) &&
        "results" in statusRes &&
        Array.isArray(statusRes.results)
      ) {
        clearTransientPaperPollError();
        pendingFullPaperRefresh = false;
        pendingStatusSignature = "";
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
        light.status !== "grading" ||
        light.locked !== paper.value.locked ||
        light.graded_count !== markedCount.value ||
        light.revision !== paper.value.revision ||
        missingBaselineWithSignature ||
        sigChanged;
      if (needsFullRefresh) {
        pendingFullPaperRefresh = true;
        pendingStatusSignature = light.status_signature || "";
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
        (cause &&
          typeof cause === "object" &&
          "status" in cause &&
          (cause as { status?: unknown }).status === 404)
      ) {
        statusEndpointUnsupported = true;
        await refreshPaper(ticket);
        return;
      }
      handlePaperPollFailure(cause, ticket);
    }
  } finally {
    paperPollInFlight = false;
    if (
      paperPollQueued &&
      currentOwner() &&
      ticket === generation &&
      paper.value?.locked &&
      paper.value.status === "grading"
    ) {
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
  if (!currentOwner() || !paper.value?.locked || paper.value.status !== "grading") return;
  if (isDocumentHidden()) {
    if (!paperPollInFlight) schedulePaperPoll();
  } else {
    clearTimeout(paperPoll);
    paperPoll = undefined;
    void pollPaperGrading(generation);
  }
}

function onBeforeUnload() {
  if (pendingLocalDraft && (!isAssessment.value || paperHydrated.value)) {
    flushLocalAssessmentDraft();
  }
}

function cite(id: number, page: number) {
  session.navigate({
    kind: "material",
    material_id: id,
    chapter_id: session.taskChapters.find(
      (c) =>
        c.id === activity.value?.chapter_id &&
        c.tasks.some((t) => t.material_id === id),
    )?.id,
    page_no: page,
  });
}

function openArenaForKnowledgePoints(kpIds: number[]) {
  session.navigate({
    kind: "arena",
    chapter_id: activity.value?.chapter_id,
    knowledge_point_ids: kpIds.length ? kpIds : undefined,
  });
}

watch(() => props.activityId, load);
watch(
  ownerActive,
  (active) => {
    if (!active) {
      if (
        pendingLocalDraft &&
        (!isAssessment.value || paperHydrated.value) &&
        !resetInvalidated()
      ) {
        flushLocalAssessmentDraft();
      } else {
        if (localSaveTimer !== undefined) {
          clearTimeout(localSaveTimer);
          localSaveTimer = undefined;
        }
        pendingLocalDraft = undefined;
      }
      clearTimeout(saveTimer);
      browserSubmission?.abort();
      readController?.abort();
    }
  },
  { flush: "sync" },
);
watch(
  () =>
    Boolean(
      isAssessment.value &&
        (!paperHydrated.value || !paper.value?.locked || !paper.value?.completed),
    ),
  (examActive) => tutorialGuide.setPaused("assessment", examActive),
  { immediate: true },
);
watch(sidebarCollapsed, (value) => {
  if (value) showAssistant.value = false;
});

onMounted(() => {
  compactMedia = window.matchMedia?.("(max-width: 900px), (max-height: 540px)");
  updateCompact();
  compactMedia?.addEventListener("change", updateCompact);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("beforeunload", onBeforeUnload);
  unregisterPreparation = session.registerRestartPreparation(prepareRestart);
  void load();
});

onBeforeUnmount(() => {
  tutorialGuide.setPaused("assessment", false);
  browserSubmission?.abort();
  readController?.abort();
  clearTimeout(saveTimer);
  if (
    pendingLocalDraft &&
    (!isAssessment.value || paperHydrated.value) &&
    !resetInvalidated()
  ) {
    flushLocalAssessmentDraft();
  } else {
    if (localSaveTimer !== undefined) {
      clearTimeout(localSaveTimer);
      localSaveTimer = undefined;
    }
    pendingLocalDraft = undefined;
  }
  const finalSave = draftQueue
    ? trackDraftTask(draftQueue.flush())
    : Promise.resolve();
  closed = true;
  clearTimeout(paperPoll);
  for (const timer of polls.values()) clearTimeout(timer);
  polls.clear();
  questionPollQueue.length = 0;
  queuedQuestionPollIds.clear();
  compactMedia?.removeEventListener("change", updateCompact);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("beforeunload", onBeforeUnload);
  void Promise.allSettled([finalSave, ...draftTasks, ...mutationTasks]).finally(
    () => unregisterPreparation?.(),
  );
});

defineExpose({ edit, submitPaper, startRound, confirmBossBriefing });
</script>
