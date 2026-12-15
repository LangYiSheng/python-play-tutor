<template>
  <div class="support-goal-progress objective-progress">
    <div class="legend">
      <span>{{ label }} · {{ baseline ? `共 ${total} 题` : `已答 ${answered} / ${total} 题` }}</span>
      <span class="counts">
        <span class="count correct">答对 {{ correct }}</span>
        <span class="count wrong">{{ baseline ? "未修复" : "答错" }} {{ wrong }}</span>
        <span v-if="!baseline" class="count pending">未答 {{ pending }}</span>
      </span>
    </div>
    <div class="meter" :class="{ 'with-ticks': marked }">
      <progress
        :aria-label="baseline ? '基准轮修复进度' : '本轮进度'"
        :aria-valuetext="description"
        :value="answered"
        :max="Math.max(1, total)"
      />
      <div aria-hidden="true" class="track">
        <span class="correct" :style="{ flexGrow: correct }"></span>
        <span class="wrong" :style="{ flexGrow: wrong }"></span>
        <span class="pending" :style="{ flexGrow: pending }"></span>
      </div>
      <template v-if="marked">
        <span
          v-for="(percent, index) in thresholds"
          :key="percent"
          class="tick"
          :class="{ reached: correct * 100 >= percent * total }"
          :style="{ left: percent + '%' }"
          :title="`${index + 1} 星 · 至少答对 ${Math.ceil(total * percent / 100)} 题`"
          aria-hidden="true"
        >{{ percent }}%</span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  label: string;
  total: number;
  answered: number;
  correct: number;
  showTicks: boolean;
  baseline?: boolean;
}>();

const thresholds = [30, 60, 80];
const wrong = computed(() => Math.max(0, props.answered - props.correct));
const pending = computed(() => Math.max(0, props.total - props.answered));
const marked = computed(() => props.showTicks && props.total > 0);
const description = computed(() => {
  const counts = props.baseline
    ? `累计答对 ${props.correct} 题，未修复 ${wrong.value} 题`
    : `答对 ${props.correct} 题，答错 ${wrong.value} 题，未答 ${pending.value} 题`;
  if (!marked.value) return counts;
  const cutoffs = thresholds.map((percent, index) =>
    `${index + 1} 星需答对 ${Math.ceil(props.total * percent / 100)} 题`);
  return `${counts}。${cutoffs.join("，")}`;
});
</script>

<style scoped>
.legend, .counts, .count {
  display: flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
}
.legend {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 3px 8px;
}
.counts {
  flex-wrap: wrap;
  gap: 2px .75rem;
}
.count {
  gap: .3rem;
  white-space: nowrap;
}
.count::before {
  content: "";
  width: .56rem;
  height: .56rem;
  border-radius: 2px;
  background: var(--segment);
}
.correct { --segment: var(--game-forest); }
.wrong {
  --segment: repeating-linear-gradient(125deg, #b55538 0 3px, #d78460 3px 5px);
}
.pending { --segment: var(--game-line); }

.meter {
  position: relative;
  height: .625rem;
  margin-top: 4px;
}
.with-ticks { margin-bottom: 1.5rem; }
/* Expose native completion semantics while the visible track splits answered items by result. */
progress {
  position: absolute;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
}
.track {
  display: flex;
  height: 100%;
  overflow: hidden;
  border-radius: 999px;
  background: var(--game-line);
}
.track span { background: var(--segment); }
.tick {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  padding-top: 1.04rem;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.tick::before {
  content: "";
  position: absolute;
  top: -3px;
  left: calc(50% - 1px);
  width: 2px;
  height: calc(.625rem + 6px);
  border-radius: 2px;
  background: var(--game-ink);
  box-shadow: 0 0 0 1px var(--game-paper);
}
.reached {
  font-weight: 700;
  color: #80521b;
}
.reached::before {
  background: var(--game-gold);
  box-shadow: 0 0 0 1px var(--game-forest);
}
@media (forced-colors: active) {
  .correct { --segment: Highlight; }
  .wrong { --segment: repeating-linear-gradient(125deg, CanvasText 0 3px, Canvas 3px 5px); }
  .pending { --segment: GrayText; }
  .track, .count::before, .tick::before { forced-color-adjust: none; }
  .tick::before { background: CanvasText; box-shadow: 0 0 0 1px Canvas; }
}
</style>
