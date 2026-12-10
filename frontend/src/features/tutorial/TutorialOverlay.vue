<template>
  <div class="tutorial-overlay-layer" aria-live="polite">
    <!-- Step 1: 欢迎来到青松学镇（轻量悬浮卡，无全屏暗罩、不压底栏） -->
    <Transition name="tutorial-card">
      <aside
        v-if="showWorldWelcome && activeDisplay"
        class="tutorial-welcome-card"
        role="region"
        aria-label="欢迎来到青松学镇"
        data-tutorial-module="world_welcome"
      >
        <div class="tutorial-world-head">
          <span class="tutorial-world-emblem" aria-hidden="true">
            <GameIcon name="sparkles" />
          </span>
          <div class="tutorial-world-title-row">
            <strong>欢迎来到青松学镇</strong>
            <span v-if="activeDisplay.isUpdateNotice" class="tutorial-pill-update">
              {{ activeDisplay.badgeLabel ?? "操作有更新" }}
            </span>
          </div>
        </div>

        <p class="tutorial-world-body">{{ welcomeBody }}</p>

        <div class="tutorial-welcome-actions">
          <button
            type="button"
            class="tutorial-btn-ok"
            @click="tutorialGuide.completeModule('world_welcome')"
          >
            开始探索
          </button>
        </div>
      </aside>
    </Transition>

    <!-- Step 2: 移动与互动（底部防遮挡操作卡，无遮罩、无跳过按钮） -->
    <Transition name="tutorial-card">
      <aside
        v-if="showWorldIntro && activeDisplay"
        class="tutorial-world-card"
        role="region"
        aria-label="移动与互动操作指引"
        data-tutorial-module="world_intro"
      >
        <div class="tutorial-world-head">
          <span class="tutorial-world-emblem" aria-hidden="true">
            <GameIcon name="compass" />
          </span>
          <div class="tutorial-world-title-row">
            <strong>{{ activeDisplay.title }}</strong>
            <span v-if="activeDisplay.isUpdateNotice" class="tutorial-pill-update">
              {{ activeDisplay.badgeLabel ?? "操作有更新" }}
            </span>
          </div>
          <div class="tutorial-world-keys" aria-hidden="true">
            <span class="tutorial-key-group">
              <KeyCap action="move.up" size="sm" />
              <KeyCap action="move.left" size="sm" />
              <KeyCap action="move.down" size="sm" />
              <KeyCap action="move.right" size="sm" />
              <small>移动</small>
            </span>
            <span class="tutorial-key-group">
              <KeyCap action="interact" size="sm" />
              <small>互动</small>
            </span>
          </div>
        </div>

        <p class="tutorial-world-body">{{ formattedIntroBody }}</p>

        <div class="tutorial-world-footer">
          <ul class="tutorial-checklist" aria-label="试一试">
            <li :class="{ 'is-done': tutorialGuide.worldIntroSteps.moved }">
              <span class="tutorial-check-dot" aria-hidden="true">
                <GameIcon v-if="tutorialGuide.worldIntroSteps.moved" name="check" />
              </span>
              <span>走动几步</span>
            </li>
            <li :class="{ 'is-done': tutorialGuide.worldIntroSteps.interacted }">
              <span class="tutorial-check-dot" aria-hidden="true">
                <GameIcon v-if="tutorialGuide.worldIntroSteps.interacted" name="check" />
              </span>
              <span>靠近角色互动一次</span>
            </li>
          </ul>

          <div class="tutorial-world-actions">
            <button
              type="button"
              class="tutorial-btn-ok"
              @click="tutorialGuide.completeModule('world_intro')"
            >
              知道了
            </button>
          </div>
        </div>
      </aside>
    </Transition>

    <!-- Step 3: 左上角任务指引（形态 A 浮动指向气泡） -->
    <TutorialSpotlight
      module-id="hud_tracker"
      target='[data-tutorial-target="hud-tracker"]'
      placement="bottom"
      :action-label="hudTrackerActionLabel"
      :complete-on-target-click="true"
      :active="worldIdle && !inMarket && hudTrackerEligible"
    />

    <!-- Step 4: 左下角任务日志入口（形态 A 浮动指向气泡） -->
    <TutorialSpotlight
      module-id="hud_journal_entry"
      target='[data-tutorial-target="hud-dock-journal"]'
      placement="top"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="worldIdle && !inMarket && hudJournalEligible"
    />

    <!-- Step 5: 首次获得松果指引（形态 A 浮动指向气泡） -->
    <TutorialSpotlight
      module-id="hud_pinecone_intro"
      target='[data-tutorial-target="hud-pinecone"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="worldIdle && !inMarket && showsPineconeBalance(session)"
    />

    <!-- 首次进入松荫集欢迎卡（轻量悬浮卡，无全屏暗罩、与 world_welcome 风格统一） -->
    <Transition name="tutorial-card">
      <aside
        v-if="showMarketWelcome && activeDisplay"
        class="tutorial-welcome-card"
        role="region"
        aria-label="欢迎来到松荫集"
        data-tutorial-module="market_welcome"
      >
        <div class="tutorial-world-head">
          <span class="tutorial-world-emblem" aria-hidden="true">
            <GameIcon name="sparkles" />
          </span>
          <div class="tutorial-world-title-row">
            <strong>欢迎来到松荫集</strong>
            <span v-if="activeDisplay.isUpdateNotice" class="tutorial-pill-update">
              {{ activeDisplay.badgeLabel ?? "操作有更新" }}
            </span>
          </div>
        </div>

        <p class="tutorial-world-body">{{ activeDisplay.body }}</p>

        <div class="tutorial-welcome-actions">
          <button
            type="button"
            class="tutorial-btn-ok"
            @click="tutorialGuide.completeModule('market_welcome')"
          >
            开始逛松荫集
          </button>
        </div>
      </aside>
    </Transition>

    <!-- 进入学子小屋入口指引（形态 A 浮动指向气泡） -->
    <TutorialSpotlight
      module-id="market_cottage_entry"
      target='[data-tutorial-target="hud-cottage-decor"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="worldIdle && inCottage"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatKeyText } from "../../../../shared/input/actions";
import { isMarketMap } from "../../game/config/worldConfig";
import { showsPineconeBalance } from "../market/useMarketTravel";
import GameIcon from "../../shared/GameIcon.vue";
import KeyCap from "../../shared/KeyCap.vue";
import { useSession } from "../../shared/session";
import { useStudentPreferences } from "../../shared/studentPreferences";
import { useTutorialGuide, type TutorialModuleId } from "../../shared/tutorialGuide";
import TutorialSpotlight from "./TutorialSpotlight.vue";

const props = defineProps<{
  worldIdle: boolean;
  hudTrackerEligible: boolean;
}>();

const session = useSession();
const tutorialGuide = useTutorialGuide();
const studentPrefs = useStudentPreferences();

const inMarket = computed(() => isMarketMap(session.world?.player.map_key));
const inCottage = computed(
  () => session.world?.player.map_key === "market_cottage",
);

function useIdleCandidate(
  moduleId: TutorialModuleId,
  eligible: () => boolean = () => props.worldIdle,
) {
  const token = ref<string | null>(null);
  let unregister: (() => void) | null = null;
  watch(
    eligible,
    (active) => {
      unregister?.();
      unregister = null;
      token.value = null;
      if (!active) return;
      const reg = tutorialGuide.registerCandidate(moduleId);
      token.value = reg.token;
      unregister = reg.unregister;
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    unregister?.();
    unregister = null;
  });
  return computed(
    () => token.value !== null && tutorialGuide.activeToken === token.value,
  );
}

const showWorldWelcome = useIdleCandidate(
  "world_welcome",
  () => props.worldIdle && !inMarket.value,
);
const showWorldIntro = useIdleCandidate(
  "world_intro",
  () => props.worldIdle && !inMarket.value,
);
const showMarketWelcome = useIdleCandidate(
  "market_welcome",
  () => props.worldIdle && inMarket.value,
);

const activeDisplay = computed(() =>
  showWorldWelcome.value || showWorldIntro.value || showMarketWelcome.value
    ? tutorialGuide.activeDisplay
    : null,
);

const currentCourseName = computed(
  () => session.currentClassroom?.course_name?.trim() || "",
);

const welcomeBody = computed(() => {
  if (activeDisplay.value?.isUpdateNotice) {
    return activeDisplay.value.body;
  }
  return currentCourseName.value
    ? `欢迎来到青松学镇！接下来我们会带你一起学习《${currentCourseName.value}》。`
    : "欢迎来到青松学镇！接下来我们会带你一起开启这门 Python 课程的学习。";
});

const formattedIntroBody = computed(() =>
  activeDisplay.value
    ? formatKeyText(activeDisplay.value.body, studentPrefs.resolvedKeybindings)
    : "",
);

const hudTrackerActionLabel = computed(() =>
  tutorialGuide.resolveModule("hud_journal_entry") !== null ? "下一步" : "知道了",
);

const hudJournalEligible = computed(() => {
  if (tutorialGuide.forcedModuleId === "hud_journal_entry") return true;
  return tutorialGuide.getModuleStatus("hud_tracker").seen;
});
</script>

<style scoped>
.tutorial-overlay-layer {
  position: absolute;
  inset: 0;
  z-index: 23;
  pointer-events: none;
}

/* Step 1 & Step 2: 底部居中轻悬浮卡（避让左下 Dock 与底部中央 .world-hint 交互条） */
.tutorial-welcome-card,
.tutorial-world-card {
  position: absolute;
  left: 50%;
  bottom: max(186px, calc(var(--safe-bottom, 0px) + 186px));
  transform: translateX(-50%);
  padding: 13px 16px;
  border: 1.5px solid #d5ba86;
  border-radius: 12px;
  background: rgba(251, 245, 233, 0.96);
  color: #513b28;
  box-shadow:
    0 12px 28px rgba(10, 26, 20, 0.34),
    0 0 0 2px rgba(40, 75, 67, 0.14);
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.tutorial-welcome-card {
  width: min(29rem, calc(100% - 32px));
}

.tutorial-world-card {
  width: min(36rem, calc(100% - 32px));
}

.tutorial-world-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.tutorial-world-emblem {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: #284b43;
  color: #f4d68c;
  flex-shrink: 0;
}

.tutorial-world-emblem > .game-icon {
  width: 16px;
  height: 16px;
}

.tutorial-world-title-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.tutorial-world-title-row strong {
  color: #284b43;
  font-size: 0.95rem;
  font-weight: 700;
}

.tutorial-world-keys {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.tutorial-key-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.tutorial-key-group small {
  color: #7c6b55;
  font-size: 0.75rem;
  font-weight: 600;
  margin-left: 2px;
}

.tutorial-world-body {
  margin: 0;
  color: #513b28;
  font-size: 0.875rem;
  line-height: 1.6;
}

.tutorial-welcome-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: 6px;
}

.tutorial-world-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding-top: 8px;
  border-top: 1px dashed #dfcfa9;
}

.tutorial-checklist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.tutorial-checklist li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #736149;
  font-size: 0.8125rem;
  font-weight: 600;
}

.tutorial-checklist li.is-done {
  color: #284b43;
}

.tutorial-check-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  border: 1.5px solid #bfa984;
  background: #fffdf8;
  color: #fff8e8;
  flex-shrink: 0;
}

.tutorial-checklist li.is-done .tutorial-check-dot {
  border-color: #284b43;
  background: #284b43;
}

.tutorial-check-dot > .game-icon {
  width: 11px;
  height: 11px;
}

.tutorial-world-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.tutorial-btn-ok {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 5px 14px;
  border: 1px solid #284b43;
  border-radius: 8px;
  background: #284b43;
  color: #fff6e2;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}

.tutorial-btn-ok:hover {
  background: #335c52;
}

.tutorial-pill-update {
  padding: 0 7px;
  border: 1px solid #d7b162;
  border-radius: 999px;
  background: #f8e9c4;
  color: #70490f;
  font-size: 0.72rem;
  font-weight: 700;
  line-height: 1.45;
}

.tutorial-card-enter-active,
.tutorial-card-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.tutorial-welcome-card.tutorial-card-enter-from,
.tutorial-welcome-card.tutorial-card-leave-to,
.tutorial-world-card.tutorial-card-enter-from,
.tutorial-world-card.tutorial-card-leave-to {
  opacity: 0;
  transform: translate(-50%, 6px);
}

@media (max-width: 700px) {
  .tutorial-welcome-card,
  .tutorial-world-card {
    bottom: max(226px, calc(var(--safe-bottom, 0px) + 226px));
    padding: 11px 13px;
  }
  .tutorial-world-keys {
    display: none;
  }
}

@media (max-height: 540px) {
  .tutorial-welcome-card,
  .tutorial-world-card {
    bottom: max(136px, calc(var(--safe-bottom, 0px) + 136px));
    padding: 10px 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tutorial-card-enter-active,
  .tutorial-card-leave-active {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .tutorial-card-enter-active,
html[data-reduced-motion="true"] .tutorial-card-leave-active {
  transition: none;
}
</style>
