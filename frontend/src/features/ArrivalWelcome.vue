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
  padding: 64px max(6vw, var(--safe-right)) max(24px, var(--safe-bottom)) max(6vw, var(--safe-left));
  background: linear-gradient(0deg, #102820d8, #10282066 58%, transparent);
  color: #fff3d5;
  animation: welcome-rise 0.5s both;
}
.welcome-footer .arrival-brand {
  position: static;
  flex-shrink: 0;
  max-width: 52%;
  margin: 0 0 8px;
  gap: 4px;
  text-shadow: 0 2px 6px #10282099;
}
.welcome-footer .arrival-brand-title {
  font-size: clamp(0.95rem, 1.7vw, 1.4rem);
  letter-spacing: 0.06em;
}
.welcome-footer .arrival-brand-subtitle {
  font-size: clamp(0.78rem, 1.05vw, 0.95rem);
  letter-spacing: 0.05em;
  color: #eed39b;
}
.welcome-panel {
  min-width: 0;
  max-width: 48%;
  text-align: right;
}
.welcome-panel h1 {
  font-size: clamp(1rem, 1.5vw, 1.2rem);
  line-height: 1.5;
  margin: 0;
  overflow-wrap: anywhere;
}
.welcome-panel button {
  min-height: 44px;
  padding: 6px 0;
  color: #eed39b;
  background: none;
  border: 0;
  border-radius: 0;
  text-decoration: underline;
  text-underline-offset: 4px;
  font-size: 1rem;
}
.welcome-panel button:hover,
.welcome-panel button:focus-visible {
  background: transparent;
  color: #fff4d2;
}
.welcome-loading {
  width: min(360px, 44vw);
  margin: 0 0 8px auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
}
.welcome-backdrop-error {
  width: min(380px, 46vw);
  margin: 0 0 4px auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: right;
}
.welcome-error-title {
  margin: 0;
  font-size: clamp(0.95rem, 1.3vw, 1.08rem);
  font-weight: 700;
  color: #ffd89b;
}
.welcome-error-detail {
  margin: 0;
  font-size: clamp(0.82rem, 1vw, 0.9rem);
  line-height: 1.5;
  color: #f4e6c9;
}
.welcome-error-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 16px;
  margin-top: 2px;
}
.welcome-error-actions button {
  padding: 6px 12px;
  border-radius: 6px;
  border: 1px solid rgba(230, 190, 118, 0.55);
  background: rgba(24, 52, 42, 0.85);
  text-decoration: none;
}
.welcome-error-actions button.welcome-enter-btn {
  background: #2f654e;
  border-color: #e6be76;
  color: #fff6de;
  font-weight: 600;
}
.welcome-error-actions button:hover,
.welcome-error-actions button:focus-visible {
  background: #3a755c;
  color: #fffaf0;
}
.welcome-loading-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: clamp(0.84rem, 1.1vw, 0.95rem);
  line-height: 1.4;
  color: #fff3d5;
  text-shadow: 0 1px 4px #0b1c16cc;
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
  color: #e6be76;
}
.welcome-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 243, 213, 0.16);
  border: 1px solid rgba(230, 190, 118, 0.38);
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
  }
  .welcome-panel h1,
  .welcome-panel button {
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
  .welcome-progress-fill {
    transition: none;
  }
}
:global([data-reduced-motion="true"]) .welcome-footer {
  animation: none;
}
:global([data-reduced-motion="true"]) .welcome-progress-fill {
  transition: none;
}
</style>
