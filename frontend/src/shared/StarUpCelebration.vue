<template>
  <div
    v-if="activeCelebration"
    :key="activeCelebration.id"
    class="star-up-celebration"
    :class="[
      `tier-${activeCelebration.tier}`,
      celebrationPhase === 'leave' ? 'is-leave' : 'is-enter',
    ]"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <div class="star-crest-particles" aria-hidden="true">
      <span
        v-for="(particle, index) in PARTICLES"
        :key="index"
        class="star-crest-p"
        :style="{
          '--tx': `${particle.tx}px`,
          '--ty': `${particle.ty}px`,
          '--delay': particle.delay,
        }"
      />
    </div>

    <div
      v-if="activeCelebration.bossUnlocked"
      class="star-crest-boss-arc"
      aria-hidden="true"
    >
      <span class="arc-star is-flank">
        <span class="arc-star-inner is-new">
          <GameIcon name="star" class="st-svg is-lit" />
        </span>
      </span>
      <span class="star-crest-medallion">
        <GameIcon name="shield" class="star-crest-medallion-icon" />
      </span>
      <span class="arc-star is-flank">
        <span class="arc-star-inner is-new">
          <GameIcon name="star" class="st-svg is-lit" />
        </span>
      </span>
    </div>

    <div v-else class="star-crest-stars-arc" aria-hidden="true">
      <span
        v-for="idx in activeCelebration.maxStars"
        :key="idx"
        class="arc-star"
        :class="{ 'is-center': idx === centerStarIndex }"
      >
        <span
          class="arc-star-inner"
          :class="{
            'is-new':
              idx > activeCelebration.prevStars && idx <= activeCelebration.stars,
          }"
        >
          <GameIcon
            name="star"
            class="st-svg"
            :class="idx <= activeCelebration.stars ? 'is-lit' : 'is-empty'"
          />
        </span>
      </span>
    </div>

    <div class="star-crest-ribbon">
      <div class="star-crest-title">{{ activeCelebration.title }}</div>
      <div v-if="activeCelebration.subtitle" class="star-crest-sub">
        {{ activeCelebration.subtitle }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import GameIcon from "./GameIcon.vue";
import {
  activeCelebration,
  celebrationPhase,
  registerStarCelebrationConsumer,
} from "./starCelebration";

const PARTICLES = [
  { tx: -92, ty: -38, delay: "0.000s" },
  { tx: -74, ty: -64, delay: "0.022s" },
  { tx: -46, ty: -78, delay: "0.044s" },
  { tx: -12, ty: -84, delay: "0.066s" },
  { tx: 24, ty: -82, delay: "0.088s" },
  { tx: 58, ty: -72, delay: "0.110s" },
  { tx: 86, ty: -46, delay: "0.132s" },
  { tx: 102, ty: -8, delay: "0.154s" },
  { tx: 88, ty: 34, delay: "0.176s" },
  { tx: 54, ty: 54, delay: "0.198s" },
  { tx: -56, ty: 52, delay: "0.220s" },
  { tx: -96, ty: 26, delay: "0.242s" },
  { tx: -104, ty: -10, delay: "0.264s" },
  { tx: 4, ty: 58, delay: "0.286s" },
] as const;

const centerStarIndex = computed(() =>
  Math.ceil((activeCelebration.value?.maxStars ?? 3) / 2),
);

let unregister: (() => void) | undefined;

onMounted(() => {
  unregister = registerStarCelebrationConsumer();
});

onBeforeUnmount(() => {
  unregister?.();
  unregister = undefined;
});
</script>

<style scoped>
.star-up-celebration {
  position: fixed;
  top: max(68px, calc(env(safe-area-inset-top, 0px) + 68px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 95;
  pointer-events: none;
  user-select: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: calc(100vw - 32px);
}

.star-up-celebration * {
  pointer-events: none;
}

.star-up-celebration.is-enter {
  opacity: 1;
  animation: star-crest-in 0.48s cubic-bezier(0.22, 1.32, 0.36, 1) both;
}

.star-up-celebration.is-leave {
  opacity: 0;
  animation: star-crest-out 0.42s cubic-bezier(0.4, 0, 0.2, 1) both;
}

@keyframes star-crest-in {
  0% {
    opacity: 0;
    transform: translateX(-50%) scale(0.76) translateY(10px);
  }
  70% {
    opacity: 1;
    transform: translateX(-50%) scale(1.03) translateY(-2px);
  }
  100% {
    opacity: 1;
    transform: translateX(-50%) scale(1) translateY(0);
  }
}

@keyframes star-crest-out {
  from {
    opacity: 1;
    transform: translateX(-50%) scale(1) translateY(0);
  }
  to {
    opacity: 0;
    transform: translateX(-50%) scale(0.74) translateY(-24px);
  }
}

.star-crest-particles {
  position: absolute;
  top: 26px;
  left: 50%;
  width: 0;
  height: 0;
  pointer-events: none;
}

.star-crest-p {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  background: #f8d573;
  box-shadow: 0 0 6px rgba(248, 213, 115, 0.55);
  opacity: 0;
  transform: translate(-50%, -50%) rotate(45deg) scale(0.4);
}

.star-up-celebration.tier-boss_unlock .star-crest-p {
  background: #ffe184;
  box-shadow: 0 0 8px rgba(255, 225, 132, 0.72);
}

.star-up-celebration.is-enter .star-crest-p {
  animation: star-particle-burst 0.86s cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0s) forwards;
}

@keyframes star-particle-burst {
  0% {
    opacity: 1;
    transform: translate(-50%, -50%) rotate(45deg) scale(0.5);
  }
  55% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(calc(-50% + var(--tx)), calc(-50% + var(--ty))) rotate(185deg) scale(1.1);
  }
}

.star-crest-stars-arc,
.star-crest-boss-arc {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin-bottom: -6px;
  position: relative;
  z-index: 2;
}

.star-crest-boss-arc {
  align-items: center;
  gap: 8px;
  margin-bottom: -9px;
}

.arc-star {
  display: inline-flex;
  filter: drop-shadow(0 4px 10px rgba(7, 20, 15, 0.45));
}

.arc-star.is-center {
  transform: translateY(-7px) scale(1.22);
}

.arc-star.is-flank {
  transform: translateY(2px) scale(0.92);
}

.arc-star-inner {
  display: inline-flex;
}

.star-up-celebration.is-enter .arc-star-inner.is-new {
  animation: star-arc-pop 0.5s cubic-bezier(0.22, 1.5, 0.36, 1) 0.12s both;
}

@keyframes star-arc-pop {
  0% {
    opacity: 0;
    transform: translateY(10px) scale(0.35);
  }
  100% {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.st-svg {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
}

.st-svg.is-lit {
  color: #f4c652;
  fill: #f4c652;
  filter: drop-shadow(0 0 5px rgba(244, 198, 82, 0.55));
}

.st-svg.is-empty {
  color: rgba(255, 245, 218, 0.34);
  fill: none;
}

.star-crest-medallion {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 2px solid #f8d87b;
  background: radial-gradient(circle at 35% 28%, #2e604e 0%, #142c23 100%);
  box-shadow:
    0 6px 18px rgba(7, 20, 15, 0.52),
    0 0 18px rgba(248, 216, 123, 0.45);
  display: grid;
  place-items: center;
  color: #ffe38f;
}

.star-up-celebration.is-enter .star-crest-medallion {
  animation: star-medallion-pop 0.54s cubic-bezier(0.22, 1.45, 0.36, 1) 0.08s both;
}

@keyframes star-medallion-pop {
  0% {
    opacity: 0;
    transform: scale(0.45) rotate(-14deg);
  }
  70% {
    opacity: 1;
    transform: scale(1.12) rotate(4deg);
  }
  100% {
    opacity: 1;
    transform: scale(1) rotate(0);
  }
}

.star-crest-medallion-icon {
  width: 20px;
  height: 20px;
  color: #ffe38f;
}

.star-crest-ribbon {
  position: relative;
  padding: 15px 26px 11px;
  border-radius: 14px;
  border: 1.5px solid #f0c764;
  background: radial-gradient(circle at 50% 0%, #265041 0%, #142c23 100%);
  box-shadow:
    0 14px 34px rgba(7, 20, 15, 0.52),
    0 0 26px rgba(243, 196, 88, 0.25),
    inset 0 1px 0 rgba(255, 246, 220, 0.16);
  text-align: center;
  min-width: min(260px, calc(100vw - 32px));
}

.star-up-celebration.tier-boss_unlock .star-crest-ribbon {
  padding-top: 17px;
  border-color: #f8d87b;
  background: radial-gradient(circle at 50% 0%, #2f604d 0%, #142c23 100%);
  box-shadow:
    0 16px 38px rgba(7, 20, 15, 0.56),
    0 0 34px rgba(248, 216, 123, 0.36),
    inset 0 1px 0 rgba(255, 246, 220, 0.24);
}

.star-crest-title {
  font-family: var(--font-heading);
  font-size: 1.03125rem;
  font-weight: 700;
  color: #fff6dc;
  line-height: 1.3;
}

.star-crest-sub {
  margin-top: 3px;
  font-size: 0.75rem;
  color: #edd7a1;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 640px) {
  .star-crest-ribbon {
    padding: 13px 18px 10px;
  }
  .star-crest-title {
    font-size: 0.96875rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .star-up-celebration {
    animation: none !important;
    transition: opacity 0.16s linear;
  }
  .star-up-celebration.is-enter {
    opacity: 1;
    transform: translateX(-50%);
  }
  .star-up-celebration.is-leave {
    opacity: 0;
    transform: translateX(-50%);
  }
  .star-crest-particles {
    display: none;
  }
  .arc-star-inner,
  .star-crest-medallion {
    animation: none !important;
  }
}
</style>
<style>
html[data-reduced-motion="true"] .star-up-celebration {
  animation: none !important;
  transition: opacity 0.16s linear !important;
}
html[data-reduced-motion="true"] .star-up-celebration.is-enter {
  opacity: 1;
  transform: translateX(-50%);
}
html[data-reduced-motion="true"] .star-up-celebration.is-leave {
  opacity: 0;
  transform: translateX(-50%);
}
html[data-reduced-motion="true"] .star-crest-particles {
  display: none !important;
}
html[data-reduced-motion="true"] .star-up-celebration .arc-star-inner,
html[data-reduced-motion="true"] .star-up-celebration .star-crest-medallion {
  animation: none !important;
}
</style>
