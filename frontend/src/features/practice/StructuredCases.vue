<template>
  <section v-if="!comparison || feedback" class="casebook" :aria-label="feedback ? '逐例运行结果' : '公开示例'">
    <template v-if="!feedback && 'blocks' in structure && structure.layout === 'body' && structure.setup !== undefined">
      <strong>示例</strong>
      <div><code>{{ structure.parameter }} = {{ rows[0]?.cells[0] }} → result = {{ rows[0]?.cells[1] }}</code></div>
      <details>
        <summary>其余 {{ rows.length - 1 }} 组测试数据</summary>
        <div v-for="row in rows.slice(1)" :key="row.id">
          <code>{{ structure.parameter }} = {{ row.cells[0] }} → result = {{ row.cells[1] }}</code>
        </div>
      </details>
    </template>
    <strong v-else-if="!feedback">公开示例</strong>
    <strong v-else-if="compileError" role="status">编译失败（{{ compileError }}），请检查代码顺序与缩进。未执行用例。</strong>
    <strong v-else-if="!comparison">通过 {{ passed }} / {{ rows.length }} 个用例</strong>
    <strong v-else-if="feedback.program_correct !== undefined">
      {{ feedback.program_correct ? "程序选择正确" : "程序选择错误" }} · {{ validCounterexample ? "两段结果不同" : "两段结果相同" }}
    </strong>
    <table v-if="!comparison && !compileError && (feedback || !('setup' in structure))" :aria-label="feedback ? '运行结果' : '输入和预期'">
      <thead><tr><th v-for="label in headings" :key="label">{{ label }}</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td v-for="(cell, i) in row.cells" :key="i" :data-label="headings[i]"
            :class="{ failed: row.failed && i === row.cells.length - 1 }">
            <code>{{ cell }}</code>
          </td>
        </tr>
      </tbody>
    </table>
    <section v-if="probe" class="case-probe" aria-label="你的输入">
      <strong>你的输入</strong>
      <p>输入 <code>{{ inputText(probe.input) }}</code>，{{ validCounterexample ? "两段程序返回不同结果" : "两段程序返回相同结果" }}。</p>
      <div class="probe-pair">
        <span v-for="side in sides" :key="side">程序 {{ side }} 返回 <code>{{ displayReturn(probe[side]) }}</code></span>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { sameOutput } from "./pythonRunner";
import {
  differentOutputs, displayProbe, displayReturn, isStructuredReceipt,
  type Probe, type ReturnValue, type StructuredV2,
} from "../../../../shared/structuredQuestions";
import type { StructuredFeedback } from "../../shared/types";

const props = defineProps<{ structure: StructuredV2; answer?: unknown; feedback?: StructuredFeedback }>();
const comparison = computed(() => "programs" in props.structure);
const receipt = computed(() => props.feedback && isStructuredReceipt(props.answer) ? props.answer : null);
const compileError = computed(() => receipt.value && "compile_error" in receipt.value ? receipt.value.compile_error : null);
const probe = computed(() => receipt.value && "probe" in receipt.value ? receipt.value.probe : null);
const validCounterexample = computed(() => props.feedback?.probe_valid ?? (probe.value && differentOutputs(probe.value)));
const sides = ["A", "B"] as const;
const headings = computed(() => ["输入", "预期", ...(props.feedback ? ["实际", "结果"] : [])]);
function inputText(value: Probe) {
  const spec = props.structure.input;
  return spec.type === "stdin" ? String(value) || "（空输入）" : displayProbe(value, spec);
}
function outputText(value: ReturnValue | undefined) {
  if (value === undefined) return "—";
  return props.structure.runner === "stdio" ? String(value) || "（空输出）" : displayReturn(value);
}
const rows = computed(() => ("blocks" in props.structure ? props.structure.tests : []).map(test => {
  const cells = [inputText(test.input), outputText(test.expected)];
  const saved = props.feedback?.cases?.find(row => row.id === test.id);
  const result = receipt.value?.results?.find(row => row.id === test.id);
  let failed = false;
  if (props.feedback) {
    const values = saved ?? (result && "status" in result ? result : undefined);
    const error = values && "error_type" in values ? values.error_type : undefined;
    const actual = values && "actual" in values ? values.actual : undefined;
    const matches = props.structure.runner === "stdio"
      ? typeof actual === "string" && sameOutput(actual, String(test.expected))
      : JSON.stringify(actual) === JSON.stringify(test.expected);
    failed = saved ? saved.status !== "accepted" : Boolean(error) || !matches;
    cells.push(error ?? outputText(actual), error ? "运行错误" : failed ? "未通过" : "通过");
  }
  return { id: test.id, cells, failed };
}));
const passed = computed(() => rows.value.filter(row => !row.failed).length);
</script>

<style scoped>
.casebook { container-type: inline-size; min-width: 0; margin: 12px 0; font-size: .9rem; }
.casebook summary { cursor: pointer; color: var(--game-forest); }
.casebook table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 6px; }
.casebook th, .casebook td { text-align: left; padding: 6px 9px; border: 1px solid var(--game-line); }
.casebook th { color: var(--game-forest); background: var(--game-paper-raised); }
.casebook code { white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; font: .875rem/1.5 "JetBrains Mono", Consolas, monospace; }
.casebook td code { display: block; max-height: 8rem; overflow: auto; }
.casebook .failed { color: var(--game-danger, #983b2c); }
.case-probe { margin-top: 10px; border-left: 3px solid var(--game-forest); padding-left: 10px; }
.case-probe p { margin: 4px 0; }
.probe-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 6px; }
@container (max-width: 27rem) {
  .casebook table, .casebook tbody, .casebook tr { display: block; }
  .casebook thead { position: absolute; clip-path: inset(50%); }
  .casebook tr { border-bottom: 1px solid var(--game-line); padding: 4px 0; }
  .casebook td { display: grid; grid-template-columns: 4.4em minmax(0, 1fr); gap: 6px; padding: 2px 0; border: 0; }
  .casebook td::before { content: attr(data-label); color: var(--game-muted); }
}
</style>
