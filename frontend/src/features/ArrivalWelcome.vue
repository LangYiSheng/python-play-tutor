<template>
  <Teleport to="body">
  <div class="arrival-welcome" role="dialog" aria-modal="true" aria-label="欢迎回到小镇" tabindex="-1" ref="panel" @click="proceed">

    <footer v-if="ready" class="welcome-footer">
    <div class="arrival-brand">
      <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
      <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
    </div>
    <section class="welcome-panel">
      <h1>欢迎回到小镇，{{ name }}。</h1>
      <button @click.stop="proceed">按任意键继续</button>
    </section>
    </footer>

  </div>
  </Teleport>
</template>
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
const props = defineProps<{ready: boolean; name: string}>();
const emit = defineEmits<{continue: []}>();
const panel = ref<HTMLElement>();
function proceed() { if(props.ready) emit('continue'); }
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.altKey || event.metaKey || ['Tab','Shift','Control','Alt','Meta'].includes(event.key)) return;
  event.preventDefault(); event.stopImmediatePropagation(); proceed();
}
onMounted(()=>{ panel.value?.focus(); window.addEventListener('keydown',keydown,true); });
onBeforeUnmount(()=>window.removeEventListener('keydown',keydown,true));
</script>
<style scoped>
.arrival-welcome { position: fixed; inset: 0; z-index: 60; outline: none; box-shadow: none; }
.welcome-footer {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 64px max(6vw, var(--safe-right)) max(24px, var(--safe-bottom)) max(6vw, var(--safe-left));
  background: linear-gradient(0deg, #102820b8, #10282045 55%, transparent);
  color: #fff3d5;
  animation: welcome-rise .5s both;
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
  font-size: clamp(.95rem, 1.7vw, 1.4rem);
  letter-spacing: .06em;
}
.welcome-footer .arrival-brand-subtitle {
  font-size: clamp(.78rem, 1.05vw, .95rem);
  letter-spacing: .05em;
  color: #eed39b;
}
.welcome-panel { min-width: 0; max-width: 48%; text-align: right; }
.welcome-panel h1 { font-size: clamp(1rem, 1.5vw, 1.2rem); line-height: 1.5; margin: 0; overflow-wrap: anywhere; }
.welcome-panel button { min-height: 44px; padding: 6px 0; color: #eed39b; background: none; border: 0; border-radius: 0; text-decoration: underline; text-underline-offset: 4px; font-size: 1rem; }
.welcome-panel button:hover, .welcome-panel button:focus-visible { background: transparent; color: #fff4d2; }
@keyframes welcome-rise { from {opacity: 0; transform: translateY(8px)} to {opacity: 1; transform: translateY(0)} }
@media(max-width: 560px) {
  .welcome-footer { gap: 12px; padding-inline: var(--safe-left) var(--safe-right); }
  .welcome-footer .arrival-brand { max-width: 54%; gap: 2px; }
  .welcome-footer .arrival-brand-title { font-size: .85rem; letter-spacing: .03em; }
  .welcome-footer .arrival-brand-subtitle { font-size: .72rem; letter-spacing: .03em; }
  .welcome-panel { max-width: 46%; }
  .welcome-panel h1, .welcome-panel button { font-size: .88rem; }
}
@media(prefers-reduced-motion: reduce) { .welcome-footer { animation: none; } }
:global([data-reduced-motion="true"]) .welcome-footer { animation: none; }
</style>
