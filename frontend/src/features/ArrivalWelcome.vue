<template>
  <Teleport to="body">
    <div
      ref="panel"
      class="arrival-welcome"
      role="dialog"
      aria-modal="true"
      aria-label="欢迎回到小镇"
      tabindex="-1"
      @click="proceed"
    >
      <footer class="welcome-footer" :class="{ 'is-loading': !ready }">
        <div class="arrival-brand">
          <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
          <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
        </div>
        <section class="welcome-panel">
          <template v-if="ready">
            <h1>{{ welcomeHeading }}</h1>
            <button type="button" @click.stop="proceed">按任意键继续</button>
          </template>
          <div v-else-if="backdropError" class="welcome-backdrop-error" role="alert">
            <p class="welcome-error-title">远景地图绘制失败</p>
            <p class="welcome-error-detail">{{ backdropError }}</p>
            <div class="welcome-error-actions">
              <button type="button" class="welcome-retry-btn" @click.stop="emit('retry')">重试</button>
              <button type="button" class="welcome-enter-btn" @click.stop="emit('enterDirect')">进入小镇</button>
            </div>
          </div>
          <div v-else class="welcome-loading" role="status" aria-live="polite">
            <div class="welcome-loading-head">
              <span class="welcome-loading-stage">{{ resolvedStageLabel }}</span>
              <span class="welcome-loading-pct">{{ percentValue }}%</span>
            </div>
            <div
              class="welcome-progress-track"
              role="progressbar"
              aria-label="青松学镇加载进度"
              :aria-valuemin="0"
              :aria-valuemax="100"
              :aria-valuenow="percentValue"
            >
              <div
                class="welcome-progress-fill"
                :style="{ width: `${percentValue}%` }"
              />
            </div>
          </div>
        </section>
      </footer>
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { formatStudentAddress } from "../shared/dialogueCopy";

const props = withDefaults(
  defineProps<{
    ready: boolean;
    name: string;
    progress?: number;
    stageLabel?: string;
    backdropError?: string;
  }>(),
  {
    progress: 0,
    stageLabel: "正在载入青松学镇地图与场景…",
    backdropError: "",
  },
);
const emit = defineEmits<{ continue: []; retry: []; enterDirect: [] }>();
const panel = ref<HTMLElement>();

const welcomeHeading = computed(() => {
  const address = formatStudentAddress(props.name);
  return address ? `欢迎回到小镇，${address}。` : "欢迎回到小镇。";
});

const percentValue = computed(() => {
  const raw = Number.isFinite(props.progress) ? props.progress : 0;
  return Math.round(Math.max(0, Math.min(1, raw)) * 100);
});

const resolvedStageLabel = computed(
  () => props.stageLabel?.trim() || "正在载入青松学镇地图与场景…",
);

function proceed() {
  if (props.ready) emit("continue");
}
function keydown(event: KeyboardEvent) {
  if (props.backdropError && !props.ready) return;
  if (
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    ["Tab", "Shift", "Control", "Alt", "Meta"].includes(event.key)
  )
    return;
  event.preventDefault();
  event.stopImmediatePropagation();
  proceed();
}
onMounted(() => {
  panel.value?.focus();
  window.addEventListener("keydown", keydown, true);
});
onBeforeUnmount(() => window.removeEventListener("keydown", keydown, true));
</script>
<style scoped>
.arrival-welcome {
  position: fixed;
  inset: 0;
  z-index: 60;
  outline: none;
  box-shadow: none;
}
.welcome-footer {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 64px max(6vw, var(--safe-right)) max(26px, var(--safe-bottom)) max(6vw, var(--safe-left));
  background: linear-gradient(
    0deg,
    rgba(12, 29, 23, 0.9) 0%,
    rgba(15, 35, 28, 0.54) 58%,
    transparent 100%
  );
  color: #fff6e2;
  animation: welcome-rise 0.5s both;
}
.welcome-footer .arrival-brand {
  position: static;
  flex-shrink: 0;
  max-width: 52%;
  margin: 0 0 6px;
  gap: 4px;
  text-shadow:
    0 2px 8px rgba(6, 18, 13, 0.78),
    0 1px 2px rgba(6, 18, 13, 0.62);
}
.welcome-footer .arrival-brand-title {
  font-size: clamp(0.95rem, 1.7vw, 1.4rem);
  letter-spacing: 0.06em;
}
.welcome-footer .arrival-brand-subtitle {
  font-size: clamp(0.78rem, 1.05vw, 0.95rem);
  letter-spacing: 0.05em;
  color: #ebd29a;
}
.welcome-panel {
  min-width: 0;
  max-width: 48%;
  text-align: right;
}
.welcome-panel h1 {
  font-family: var(--font-heading);
  font-size: clamp(1.02rem, 1.45vw, 1.24rem);
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.5;
  margin: 0;
  color: #fff7e2;
  text-shadow: 0 1px 4px rgba(6, 18, 13, 0.78);
  overflow-wrap: anywhere;
}
.welcome-panel > button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  margin-top: 10px;
  padding: 8px 18px;
  border: 1px solid rgba(226, 188, 114, 0.52);
  border-radius: 8px;
  background: linear-gradient(
    180deg,
    rgba(21, 47, 37, 0.86) 0%,
    rgba(13, 31, 24, 0.92) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 6px 18px rgba(6, 18, 13, 0.34),
    inset 0 1px 0 rgba(255, 246, 224, 0.14);
  color: #f6db9a;
  font-size: 0.9375rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-decoration: none;
  transition:
    background 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}
.welcome-panel > button:hover,
.welcome-panel > button:focus-visible {
  background:
    linear-gradient(
      180deg,
      rgba(230, 190, 118, 0.22) 0%,
      rgba(230, 190, 118, 0.08) 100%
    ),
    linear-gradient(
      180deg,
      rgba(24, 54, 43, 0.9) 0%,
      rgba(15, 36, 28, 0.94) 100%
    );
  border-color: rgba(244, 213, 145, 0.8);
  color: #fff6dc;
  text-decoration: none;
  outline: none;
  box-shadow:
    0 8px 20px rgba(6, 18, 13, 0.4),
    inset 0 0 0 1px rgba(244, 213, 145, 0.42);
}
.welcome-panel > button:active:not(:disabled) {
  background: linear-gradient(
    180deg,
    rgba(17, 39, 31, 0.94) 0%,
    rgba(11, 27, 21, 0.96) 100%
  );
  box-shadow: inset 0 1px 2px rgba(6, 18, 13, 0.3);
}
.welcome-loading {
  width: min(368px, 44vw);
  margin: 0 0 4px auto;
  padding: 11px 14px;
  border: 1px solid rgba(214, 177, 102, 0.36);
  border-radius: 10px;
  background: linear-gradient(
    180deg,
    rgba(20, 44, 35, 0.84) 0%,
    rgba(13, 31, 24, 0.9) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 8px 22px rgba(6, 18, 13, 0.34),
    inset 0 1px 0 rgba(255, 245, 222, 0.1);
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
}
.welcome-backdrop-error {
  width: min(388px, 46vw);
  margin: 0 0 4px auto;
  padding: 13px 16px;
  border: 1px solid rgba(214, 177, 102, 0.4);
  border-radius: 10px;
  background: linear-gradient(
    180deg,
    rgba(20, 44, 35, 0.88) 0%,
    rgba(13, 31, 24, 0.93) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 10px 26px rgba(6, 18, 13, 0.38),
    inset 0 1px 0 rgba(255, 245, 222, 0.1);
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: right;
}
.welcome-error-title {
  margin: 0;
  font-size: clamp(0.92rem, 1.25vw, 1.04rem);
  font-weight: 700;
  color: #f6db9a;
}
.welcome-error-detail {
  margin: 0;
  font-size: clamp(0.82rem, 1vw, 0.88rem);
  line-height: 1.5;
  color: #e8dec5;
}
.welcome-error-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}
.welcome-error-actions button {
  min-height: 44px;
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid rgba(226, 188, 114, 0.48);
  background: rgba(230, 190, 118, 0.14);
  color: #f7dc9b;
  font-size: 0.875rem;
  font-weight: 600;
  text-decoration: none;
  box-shadow: none;
}
.welcome-error-actions button:hover,
.welcome-error-actions button:focus-visible {
  background: rgba(230, 190, 118, 0.25);
  border-color: rgba(244, 213, 145, 0.78);
  color: #fff6dc;
  text-decoration: none;
  outline: none;
}
.welcome-error-actions button.welcome-enter-btn {
  background: linear-gradient(180deg, #e9cb8b 0%, #dab670 100%);
  border-color: #efd59a;
  color: #193126;
  font-weight: 700;
}
.welcome-error-actions button.welcome-enter-btn:hover,
.welcome-error-actions button.welcome-enter-btn:focus-visible {
  background: linear-gradient(180deg, #f2d9a0 0%, #e4c27f 100%);
  border-color: #fae8ba;
  color: #12261d;
}
.welcome-loading-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: clamp(0.84rem, 1.05vw, 0.9rem);
  line-height: 1.4;
  color: #fff6e2;
  text-shadow: none;
}
.welcome-loading-stage {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.welcome-loading-pct {
  flex-shrink: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #f0cf86;
}
.welcome-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 243, 213, 0.14);
  border: 1px solid rgba(230, 190, 118, 0.36);
  box-shadow: inset 0 1px 2px rgba(8, 22, 17, 0.45);
  overflow: hidden;
}
.welcome-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #c99c4a, #e6be76 62%, #f6e0a8);
  transition: width 0.22s ease;
}
@keyframes welcome-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@media (max-width: 560px) {
  .welcome-footer {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding-inline: var(--safe-left) var(--safe-right);
  }
  .welcome-footer .arrival-brand {
    max-width: 100%;
    margin-bottom: 0;
    gap: 2px;
  }
  .welcome-footer .arrival-brand-title {
    font-size: 0.85rem;
    letter-spacing: 0.03em;
  }
  .welcome-footer .arrival-brand-subtitle {
    font-size: 0.72rem;
    letter-spacing: 0.03em;
  }
  .welcome-panel {
    max-width: 100%;
    text-align: left;
  }
  .welcome-panel h1,
  .welcome-panel > button {
    font-size: 0.88rem;
  }
  .welcome-loading {
    width: 100%;
    margin: 0;
  }
  .welcome-backdrop-error {
    width: 100%;
    margin: 0;
    text-align: left;
  }
  .welcome-error-actions {
    justify-content: flex-start;
  }
}
@media (prefers-reduced-motion: reduce) {
  .welcome-footer {
    animation: none;
  }
  .welcome-progress-fill,
  .welcome-panel > button {
    transition: none;
  }
}
</style>
<style>
html[data-reduced-motion="true"] .arrival-welcome .welcome-footer {
  animation: none;
}
html[data-reduced-motion="true"] .arrival-welcome .welcome-progress-fill,
html[data-reduced-motion="true"] .arrival-welcome .welcome-panel > button {
  transition: none;
}
</style>
