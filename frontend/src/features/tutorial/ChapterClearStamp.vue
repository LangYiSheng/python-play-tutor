<template>
  <Transition name="stamp-fade">
    <div
      v-if="visible && display"
      class="chapter-clear-layer"
      role="status"
      aria-live="polite"
      data-tutorial-module="chapter_clear"
    >
      <div
        class="chapter-clear-card"
        tabindex="0"
        aria-label="本章已通关提示，点击可收起"
        @click="dismiss"
        @keydown.enter.prevent="dismiss"
        @keydown.space.prevent="dismiss"
      >
        <div class="chapter-clear-stamp" aria-hidden="true">
          <span class="chapter-clear-stamp-inner">本章已通关</span>
        </div>
        <div class="chapter-clear-copy">
          <strong>{{ headingText }}</strong>
          <p>{{ bodyText }}</p>
        </div>
        <button
          type="button"
          class="chapter-clear-close"
          aria-label="收起通关提示"
          @click.stop="dismiss"
        >
          <GameIcon name="close" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { useTutorialGuide } from "../../shared/tutorialGuide";

const props = defineProps<{
  worldIdle: boolean;
}>();

const tutorialGuide = useTutorialGuide();

const token = ref<string | null>(null);
let unregister: (() => void) | null = null;
let autoCloseTimer: ReturnType<typeof setTimeout> | undefined;

function clearAutoCloseTimer() {
  if (autoCloseTimer !== undefined) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = undefined;
  }
}

function syncRegistration() {
  unregister?.();
  unregister = null;
  token.value = null;

  if (!props.worldIdle || !tutorialGuide.chapterClearPayload) return;
  const reg = tutorialGuide.registerCandidate("chapter_clear");
  token.value = reg.token;
  unregister = reg.unregister;
}

watch(
  [() => props.worldIdle, () => tutorialGuide.chapterClearPayload],
  syncRegistration,
  { immediate: true },
);

const visible = computed(
  () => token.value !== null && tutorialGuide.activeToken === token.value,
);

const display = computed(() =>
  visible.value ? tutorialGuide.activeDisplay : null,
);

const headingText = computed(() => {
  const title = tutorialGuide.chapterClearPayload?.chapterTitle?.trim();
  return title ? `「${title}」已通关` : "本章已通关";
});

const bodyText = computed(() => {
  const payload = tutorialGuide.chapterClearPayload;
  const nextTitle = payload?.nextChapterTitle?.trim();
  if (nextTitle) {
    return `下一章「${nextTitle}」已解锁，可从左上角指引或地图前往。`;
  }
  if (payload?.hasNextChapter === false) {
    return "当前已开放章节均已通关，随时可以重温课件或继续挑战练习。";
  }
  return display.value?.body ?? "下一章已解锁，可从左上角指引或地图前往。";
});

function dismiss() {
  clearAutoCloseTimer();
  tutorialGuide.completeModule("chapter_clear");
}

watch(
  visible,
  (active) => {
    clearAutoCloseTimer();
    if (!active) return;
    // 1.5s pixel stamp-in animation + readable hold duration before auto-dismiss.
    autoCloseTimer = setTimeout(() => {
      autoCloseTimer = undefined;
      tutorialGuide.completeModule("chapter_clear");
    }, 4200);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  clearAutoCloseTimer();
  unregister?.();
  unregister = null;
  token.value = null;
});
</script>

<style scoped>
.chapter-clear-layer {
  position: absolute;
  top: max(76px, calc(var(--safe-top, 0px) + 58px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 26;
  pointer-events: none;
  max-width: calc(100% - 32px);
}

.chapter-clear-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 16px;
  border: 2px solid #284b43;
  border-radius: 10px;
  background: linear-gradient(135deg, #fbf5e9 0%, #f6ebd1 100%);
  color: #513b28;
  box-shadow:
    0 12px 28px rgba(10, 26, 20, 0.36),
    inset 0 0 0 2px rgba(230, 190, 118, 0.55);
  pointer-events: auto;
  cursor: pointer;
}

.chapter-clear-stamp {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
  border: 2px solid #b8422d;
  border-radius: 4px;
  background: rgba(184, 66, 45, 0.08);
  transform: rotate(-4deg);
  flex-shrink: 0;
  animation: pixel-stamp-drop 1.5s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.chapter-clear-stamp-inner {
  display: inline-block;
  padding: 3px 8px;
  border: 1.5px dashed #b8422d;
  border-radius: 2px;
  color: #9e3220;
  font-family: var(--font-heading, inherit);
  font-size: 0.875rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  line-height: 1.2;
  white-space: nowrap;
}

@keyframes pixel-stamp-drop {
  0% {
    opacity: 0;
    transform: scale(1.75) rotate(-12deg);
  }
  26% {
    opacity: 1;
    transform: scale(0.92) rotate(-3deg);
  }
  40% {
    transform: scale(1.04) rotate(-5deg);
  }
  58% {
    transform: scale(1) rotate(-4deg);
  }
  100% {
    opacity: 1;
    transform: scale(1) rotate(-4deg);
  }
}

.chapter-clear-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chapter-clear-copy strong {
  color: #284b43;
  font-size: 0.95rem;
  font-weight: 700;
  line-height: 1.35;
}

.chapter-clear-copy p {
  margin: 0;
  color: #5e4b35;
  font-size: 0.8125rem;
  line-height: 1.5;
}

.chapter-clear-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #7c6b55;
  cursor: pointer;
  flex-shrink: 0;
}

.chapter-clear-close:hover {
  background: #ede0c4;
  color: #513b28;
}

.chapter-clear-close > .game-icon {
  width: 15px;
  height: 15px;
}

.stamp-fade-enter-active,
.stamp-fade-leave-active {
  transition: opacity 0.22s ease;
}

.stamp-fade-enter-from,
.stamp-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .chapter-clear-stamp {
    animation: none;
    transform: rotate(-3deg);
  }
  .stamp-fade-enter-active,
  .stamp-fade-leave-active {
    transition: opacity 0.16s ease;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .chapter-clear-stamp {
  animation: none;
  transform: rotate(-3deg);
}
</style>
