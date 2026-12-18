<template>
  <div class="cr-mobile cr-row">
    <button
      v-for="(text, i) in ['原课件', '编辑题目']"
      :key="i"
      :class="['town-secondary', { 'cr-on': reading === (i === 0) }]"
      @click="reading = i === 0"
    >
      {{ text }}
    </button>
  </div>
  <div class="cr-layout editor" :class="{ reading }">
    <CourseReader :base="base" :chapter="chapter" :d="d" />
    <section class="cr-panel editbox">
      <GamePanelHeader title="题目编辑" icon="practice"
        ><template #actions
          ><small v-if="message" role="status"
            ><GameIcon :name="message === '已保存' ? 'check' : 'clock'" />{{
              message === "已保存" ? "草稿已保存" : message
            }}</small
          ></template
        ></GamePanelHeader
      >
      <fieldset :disabled="busy" class="form">
        <div class="cr-segments">
          <button
            v-for="(text, key) in kinds"
            :key="key"
            :aria-pressed="key === d.kind"
            @click="changeKind(key)"
          >
            {{ text }}
          </button>
        </div>
        <div v-if="note" class="cr-hint">教师建议 · {{ note }}</div>
        <div class="cr-row kp">
          <b>知识点</b
          ><select
            aria-label="知识点"
            v-model="d.point"
            @change="locatePoint(chapter, d, true)"
          >
            <option v-for="p in chapter.points" :key="p.id" :value="p.id">
              {{ p.title }}
            </option>
          </select>
          <button class="cr-icon" @click="showRef">
            <GameIcon name="bookmark" />{{
              d.citation ? "已引第 " + d.citation + " 页" : "查看课件"
            }}
          </button>
        </div>
        <label
          ><span
            >作品标题<small>{{ d.title.length }} / 80</small></span
          ><input
            maxlength="80"
            placeholder="用短标题概括考点"
            v-model="d.title"
        /></label>
        <label
          ><span
            >题干<small>{{ d.prompt.length }} / 2000</small></span
          ><textarea
            maxlength="2000"
            rows="2"
            placeholder="写下想考查的问题"
            v-model="d.prompt"
          />
        </label>
        <label v-if="d.kind === 'fill'"
          ><span>参考答案</span
          ><input v-model="d.answer" maxlength="500" placeholder="填写标准答案"
        /></label>
        <div v-else class="options">
          <div class="cr-row">
            <b>{{ d.kind === "boolean" ? "正确答案" : "选项" }}</b
            ><small>{{
              d.kind === "multiple_choice"
                ? "勾选所有正确项"
                : "点选左侧标记答案"
            }}</small>
            <button
              v-if="d.kind !== 'boolean' && items.length < 8"
              class="cr-icon"
              @click="update([...items, ''])"
            >
              <GameIcon name="plus" />添加
            </button>
          </div>
          <div
            v-for="(opt, i) in items"
            :key="i"
            :class="['cr-row', 'opt', { picked: selected.includes(i) }]"
          >
            <button
              :class="['letter', { square: d.kind === 'multiple_choice' }]"
              :aria-label="'标记答案 ' + letter(i)"
              :aria-pressed="selected.includes(i)"
              @click="pick(i)"
            >
              <GameIcon v-if="selected.includes(i)" name="check" /><template
                v-else
                >{{ letter(i) }}</template
              >
            </button>
            <input
              :aria-label="'选项 ' + letter(i)"
              :value="opt"
              :readonly="d.kind === 'boolean'"
              :placeholder="'选项 ' + letter(i)"
              @input="edit(i, ($event.target as HTMLInputElement).value)"
              @click="d.kind === 'boolean' && pick(i)"
            />
            <small v-if="selected.includes(i)">答案</small>
            <button
              v-if="items.length > 2"
              class="cr-icon"
              :aria-label="'移除选项 ' + letter(i)"
              @click="remove(i)"
            >
              <GameIcon name="close" />
            </button>
          </div>
        </div>
        <label
          ><span
            >答案解析<small>{{ d.explanation.length }} / 2000</small></span
          ><textarea
            rows="2"
            maxlength="2000"
            v-model="d.explanation"
            placeholder="说明为什么这样选，帮助同学理解"
          />
        </label>
      </fieldset>
      <div v-if="error || warning" class="cr-error" role="alert">
        {{ error || warning }}
      </div>
      <footer class="cr-foot">
        <small>{{ room }}</small
        ><button class="town-secondary" :disabled="busy" @click="open(false)">
          <GameIcon name="play" />试答</button
        ><button class="town-primary" :disabled="busy" @click="open(true)">
          <GameIcon name="publish" />{{ busy ? "审核中…" : revising ? "重新投稿" : "投稿" }}
        </button>
      </footer>
    </section>
  </div>
  <QuestionTrial v-if="preview" :preview="d" @close="preview = false" />
  <CreationDialog
    v-if="confirm"
    :title="revising ? '提交修订' : '确认投稿'"
    :busy="busy"
    @close="confirm = false"
  >
    <h3>{{ d.title }}</h3>
    <small>{{ kinds[d.kind] }}题 · 引用课件第 {{ d.citation }} 页</small>
    <p v-if="revising">教师复核通过后，这道题会重新投放到本班。</p>
    <p v-else-if="awarded">本章采纳奖已领取，仍可获得同学认可和教师精选奖励。</p>
    <p v-else>本章第一份被采纳的作品可获得 10 松果。</p>
    <p v-if="error" role="alert" class="cr-error">{{ error }}</p>
    <template #actions
      ><button class="town-secondary" :disabled="busy" @click="confirm = false">
        返回修改</button
      ><button class="town-primary" :disabled="busy" @click="emit('submit')">
        {{ busy ? "审核中…" : revising ? "提交修订" : "确认投稿" }}
      </button></template
    >
  </CreationDialog>
</template>
<script setup lang="ts">
import { ref, computed, watch } from "vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import GameIcon from "../../shared/GameIcon.vue";
import CourseReader from "./CourseReader.vue";
import CreationDialog from "./CreationDialog.vue";
import QuestionTrial from "./QuestionTrial.vue";
import {
  kinds,
  locatePoint,
  options,
  answers,
  validate,
  type Chapter,
  type Draft,
  type Kind,
} from "./model";
const props = defineProps<{
  base: string;
  chapter: Chapter;
  d: Draft;
  busy: boolean;
  room: string;
  message: string;
  note: string;
  revising: boolean;
  awarded: boolean;
  error: string;
}>();
const emit = defineEmits<{ submit: [] }>();
const d = props.d,
  reading = ref(false),
  confirm = ref(false),
  preview = ref(false),
  warning = ref("");
const items = computed(() => options(d));
const selected = ref(
  items.value.flatMap((v, i) =>
    v.trim() && answers(d).includes(v.trim()) ? [i] : [],
  ),
);
const letter = (i: number) => String.fromCharCode(i + 65);
watch(d, () => (warning.value = ""));
function showRef() {
  if (d.citation) d.page = d.citation;
  reading.value = true;
}
function update(values: string[]) {
  if (d.kind !== "boolean") d.options = values.join("\n");
  d.answer = selected.value
    .map((i) => values[i]?.trim())
    .filter(Boolean)
    .join(",");
}
function edit(i: number, value: string) {
  const list = [...items.value];
  list[i] = value;
  update(list);
}
function remove(i: number) {
  selected.value = selected.value
    .filter((n) => n !== i)
    .map((n) => (n > i ? n - 1 : n));
  update(items.value.filter((_, n) => n !== i));
}
function pick(i: number) {
  selected.value =
    d.kind === "multiple_choice"
      ? selected.value.includes(i)
        ? selected.value.filter((x) => x !== i)
        : [...selected.value, i]
      : [i];
  update(items.value);
}
function changeKind(kind: Kind) {
  if (d.kind === kind) return;
  d.kind = kind;
  selected.value = [];
  d.answer = "";
  if (kind.endsWith("choice") && !d.options) d.options = "\n\n\n";
}
function open(submit: boolean) {
  warning.value = validate(d);
  if (!warning.value && submit && !d.citation)
    warning.value = "请先在原课件中引用一页";
  if (warning.value) return;
  if (submit) confirm.value = true;
  else preview.value = true;
}
</script>
<style scoped>
.editor {
  grid-template-columns: minmax(0, 1fr) clamp(408px, 34%, 575px);
}
.form {
  display: flex;
  flex-direction: column;
  gap: 13px;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  margin: 0;
  border: none;
  padding: 14px 14px 14px 16px;
  scrollbar-gutter: stable;
  color: var(--game-forest);
  font-size: 0.875rem;
}
.form > *,
.form label > * {
  flex: none;
}
.form label {
  display: grid;
  gap: 5px;
}
.form label span {
  display: flex;
  justify-content: space-between;
  font-weight: 600;
}
.form small {
  font-size: 0.75rem;
}
.kp select {
  min-width: 0;
  flex: 1;
}
.kp button,
.options button.cr-icon {
  margin-left: auto;
}
.opt {
  margin-top: 6px;
  border: 1px solid var(--game-line);
  border-radius: 7px;
  padding: 0 6px 0 10px;
  gap: 5px;
  min-height: 38px;
  flex-wrap: nowrap;
  background: var(--game-paper-raised);
}
.opt.picked {
  background: #e8eddc;
  border-color: #aec19b;
}
.opt:focus-within {
  border-color: #54836e;
}
.creation-root .form .options .opt input {
  min-height: 28px;
  font-weight: 400;
  border: 0;
  background: none;
  flex: 1;
  width: 1px;
  padding: 5px;
}
.options .cr-icon {
  min-height: 23px;
  height: 23px;
  font-size: 0.8125rem;
  min-width: 24px;
}
.options .letter {
  min-height: 24px;
  cursor: pointer;
  display: grid;
  place-items: center;
  font-size: 0.8125rem;
  width: 24px;
  height: 24px;
  border: 1px solid var(--game-line);
  color: var(--game-ink);
  background: var(--game-paper-raised);
  border-radius: 50%;
  padding: 0;
}
.options .square {
  border-radius: 5px;
}
.picked .letter {
  background: var(--game-forest);
  border-color: var(--game-forest);
  color: white;
}
.picked small {
  color: var(--game-forest);
}
.editbox .cr-error {
  padding: 8px 14px;
}
.editbox header small {
  color: var(--game-forest);
  display: flex;
  gap: 4px;
  align-items: center;
}
.editbox header small svg {
  width: 14px;
  height: 14px;
}
.cr-mobile {
  display: none;
}
@media (max-width: 850px) {
  .editor {
    display: flex;
  }
  .cr-mobile {
    display: flex;
    margin-bottom: 6px;
  }
  .cr-mobile button {
    flex: 1;
  }
  .editor:not(.reading) .reader,
  .editor.reading .editbox {
    display: none;
  }
  .form {
    padding: 12px;
  }
  .opt {
    min-height: 42px;
  }
}
@media (max-height: 760px) and (min-width: 851px) {
  .form {
    gap: 7px;
    padding-block: 8px;
  }
  .form label {
    gap: 3px;
  }
  .opt {
    margin-top: 4px;
    min-height: 33px;
  }
  .form textarea {
    height: 52px;
  }
  .cr-foot {
    padding-block: 6px;
  }
}
</style>
