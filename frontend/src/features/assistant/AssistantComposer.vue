<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from "vue";
import { ArrowUp, Plus, CornerDownLeft, Square, X, Eraser, Undo2, Sparkles, ArrowUpRight, Play } from "@lucide/vue";
import { useLessonReader } from "../learning/lessonReader";
import { notify } from "../../shared/api";
import I from "../../shared/GameIcon.vue";
import { display, plain, glyph, mentionKey, quoteLabels, type Catalog, type Mention, type Part } from "./conversation";
const props = defineProps<{
  text: string;
  inputId: string;
  role: string;
  busy: boolean;
  disabled: boolean;
  retrying: boolean;
  here?: Mention;
  catalog: Catalog;
  extras: Mention[];
  shortcut?: Mention;
  canSuggest: boolean;
  canUndo: boolean;
  showMore: boolean;
  sources: Mention[];
  loading: boolean;
  practice: boolean;
}>();
const emit = defineEmits<{
  change: [parts: Part[], removed?: boolean];
  attach: [items: Mention[]];
  clear: [];
  undo: [];
  more: [];
  navigate: [item: Mention];
  load: [];
  send: [];
  stop: [];
}>();
const hover = ref(false),
  focused = ref(false),
  rich = ref(false);
const expanded = computed(() => hover.value || focused.value || !!props.text || !!menu.value || !!props.canUndo);
const length = computed(() => Array.from(props.text).length);
const box = ref<HTMLElement>(),
  area = ref<HTMLTextAreaElement>(),
  root = ref<HTMLElement>(),
  filter = ref<HTMLInputElement>();
const menu = ref(""),
  query = ref(""),
  cursor = ref(0),
  listbox = ref<HTMLElement>();
const items = computed(() => {
  const type = menu.value,
    search = query.value.toLowerCase().replaceAll(" ", "");
  const { questions, topics, pages, quotes } = props.catalog;
  const all =
    type === "page"
      ? pages
      : type === "topic"
        ? topics
        : type === "quote"
          ? quotes
          : type === "question"
            ? questions
            : [
                props.here,
                ...props.extras,
                ...topics.filter((t) => props.here?.page_no && t.pages?.includes(props.here.page_no)),
                ...quotes.slice(0, 2),
                ...topics,
                ...pages,
                ...questions,
              ];
  const seen = new Set<string>();
  return all.filter((x): x is Mention => {
    if (!x) return false;
    const key = mentionKey(x);
    if (seen.has(key)) return false;
    seen.add(key);
    return !search || (x.label + x.detail).replaceAll(" ", "").toLowerCase().includes(search);
  });
});
const types = computed<[string, string][]>(() => [
  ["all", "常用"],
  ["topic", "知识点"],
  ["page", "课件页"],
  ...(props.practice ? [["question", "题目"] as [string, string]] : []),
  ["quote", props.practice ? "题目原文" : "本页原文"],
]);
const reader = useLessonReader();
const peek = ref<Mention>();
const origin = computed(() => {
  const x = peek.value;
  if (!x) return "";
  if (x.quote) return "第 " + x.quote.page_no + " 页 · " + quoteLabels[x.quote.source];
  return x.label;
});
const replay = computed(() => {
  const quote = peek.value?.quote;
  return quote?.narration_time != null && reader?.playable.includes(quote.page_no) && (!reader.continuous || quote.source === "subtitle");
});
function inspect(x: Mention) {
  menu.value = "";
  peek.value = peek.value && mentionKey(peek.value) === mentionKey(x) ? undefined : x;
}
function revisit() {
  const item = peek.value;
  if (!item) return;
  if (replay.value && item.quote) reader?.listen(item.quote.page_no, item.quote.narration_time);
  else emit("navigate", item);
  peek.value = undefined;
}
let mark: Range | null = null;
const composing = ref(false);
function paste(event: ClipboardEvent) {
  if (!props.disabled && !props.busy)
    atCaret(document.createTextNode(event.clipboardData?.getData("text/plain") ?? ""));
}
const parts = new WeakMap<Node, Mention>();
function within(e: FocusEvent) {
  focused.value = !!root.value?.contains(e.relatedTarget as Node);
}
function focusBox() {
  if (rich.value && box.value) focusRich();
  else area.value?.focus({ preventScroll: true });
}
function caret() {
  const s = getSelection();
  if (!box.value || !s?.rangeCount) return;
  const r = s.getRangeAt(0);
  if (box.value.contains(r.commonAncestorContainer)) mark = r.cloneRange();
}
function position() {
  const el = box.value!;
  if (mark && el.contains(mark.commonAncestorContainer)) return mark;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  return r;
}
function focusRich(r = position()) {
  box.value!.focus({ preventScroll: true });
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
  mark = r.cloneRange();
}
function token(x: Mention) {
  const node = document.createElement("span");
  node.className = "ref-block " + x.type;
  node.contentEditable = "false";
  node.title = x.label + " · " + x.detail;
  parts.set(node, x);
  const caption = document.createElement("span");
  caption.textContent = display(x);
  const del = document.createElement("button");
  del.type = "button";
  del.className = "remove-token";
  del.setAttribute("aria-label", "移除" + display(x));
  for (const type of ["mousedown", "pointerdown"]) del.addEventListener(type, (e) => e.preventDefault());
  del.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (props.disabled || props.busy) return;
    const r = document.createRange();
    r.setStartBefore(node);
    r.collapse(true);
    node.remove();
    focusRich(r);
    sync(true);
  };
  node.tabIndex = 0;
  node.setAttribute("aria-label", "查看引用 " + display(x));
  node.onkeydown = (e) => {
    if (e.target !== node || !["Enter", " "].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    inspect(x);
  };
  node.onclick = (e) => {
    e.stopPropagation();
    inspect(x);
  };
  node.append(caption, del);
  return node;
}
function read() {
  const arr: Part[] = [];
  function add(item: Part) {
    if (typeof item === "string" && typeof arr.at(-1) === "string") arr[arr.length - 1] = String(arr.at(-1)) + item;
    else if (item) arr.push(item);
  }
  function walk(el: Node) {
    const part = parts.get(el);
    if (part) {
      add(part);
      return;
    }
    if (el.nodeType === 3) {
      add((el.nodeValue ?? "").replaceAll("\u200b", ""));
      return;
    }
    if (el.nodeName === "BR") {
      add("\n");
      return;
    }
    if (el.nodeName === "DIV" && arr.length) add("\n");
    el.childNodes.forEach(walk);
  }
  box.value!.childNodes.forEach(walk);
  return arr;
}

function sync(removed = false) {
  peek.value = undefined;
  if (!box.value) return;
  const a = read();
  if (!plain(a) && !composing.value) {
    rich.value = false;
    mark = null;
    void nextTick(focusBox);
  }
  emit("change", a, removed);
  caret();
}
function replace(a: Part[]) {
  peek.value = undefined;
  menu.value = "";
  mark = null;
  rich.value = a.some((x) => typeof x !== "string");
  if (rich.value)
    void nextTick(() =>
      box.value?.replaceChildren(...a.map((x) => (typeof x === "string" ? document.createTextNode(x) : token(x)))),
    );
}
function atCaret(node: Text | HTMLElement) {
  if (!box.value) return;
  const r = position();
  r.deleteContents();
  r.insertNode(node);
  const last = node.nodeType === 1 ? document.createTextNode("\u200b") : node;
  if (last !== node) node.after(last);
  r.setStartAfter(last);
  r.collapse(true);
  focusRich(r);
  box.value.scrollTop = box.value.scrollHeight;
  sync();
}
async function insert(x: Mention) {
  menu.value = "";
  if (props.busy || props.disabled) return;
  if (props.canSuggest) {
    emit("attach", [x]);
    return;
  }
  if (props.sources.length >= 12) {
    notify("每条消息最多引用 12 处，请先移除部分引用。");
    return;
  }
  if (!rich.value) {
    const from = area.value?.selectionStart ?? props.text.length,
      to = area.value?.selectionEnd ?? from;
    const before = props.text.slice(0, from),
      after = props.text.slice(to);
    rich.value = true;
    await nextTick();
    if (!box.value) return;
    const start = document.createTextNode(before);
    box.value.replaceChildren(start, document.createTextNode(after));
    mark = document.createRange();
    mark.setStartAfter(start);
    mark.collapse(true);
  }
  atCaret(token(x));
}
function open(t: string) {
  if (menu.value === t) {
    close();
    return;
  }
  peek.value = undefined;
  caret();
  menu.value = t;
  query.value = "";
  cursor.value = 0;
  emit("load");
  void nextTick(() => filter.value?.focus({ preventScroll: true }));
}
function close() {
  peek.value = undefined;
  menu.value = "";
  focusBox();
}
function closeOuter(e: Event) {
  if (!root.value?.contains(e.target as Node)) {
    peek.value = undefined;
    menu.value = "";
  }
}
function onInput(e: Event) {
  const event = e as InputEvent;
  if (box.value) sync();
  else if (area.value) emit("change", [area.value.value]);
  if (composing.value || event.isComposing || !["@", "＠"].includes(event.data ?? "")) return;
  if (area.value) {
    const el = area.value;
    el.setRangeText("", Math.max(0, el.selectionStart - 1), el.selectionStart, "end");
    emit("change", [el.value]);
  } else {
    const r = position();
    if (r.collapsed && r.startContainer.nodeType === 3 && r.startOffset > 0) {
      r.setStart(r.startContainer, r.startOffset - 1);
      r.deleteContents();
      focusRich(r);
      sync();
    }
  }
  open("all");
}
function onKey(e: KeyboardEvent) {
  if (e.isComposing || composing.value || e.keyCode === 229) return;
  if (e.key === "@" || e.key === "＠") {
    e.preventDefault();
    open("all");
    return;
  }
  if (e.key === "Enter") {
    if (e.shiftKey && !rich.value) return;
    e.preventDefault();
    if (e.shiftKey) atCaret(document.createTextNode("\n"));
    else emit("send");
    return;
  }
  if (rich.value && (e.key === "Backspace" || e.key === "Delete")) {
    const r = position();
    if (!r.collapsed) return;
    const back = e.key === "Backspace",
      c = r.startContainer,
      i = r.startOffset;
    let neighbor: Node | undefined | null;
    if (c === box.value) neighbor = c.childNodes[back ? i - 1 : i];
    else if (
      c.nodeType === 3 &&
      !(back ? c.textContent?.slice(0, i) : c.textContent?.slice(i))?.replaceAll("\u200b", "")
    )
      neighbor = back ? c.previousSibling : c.nextSibling;
    while (neighbor?.nodeType === 3 && !neighbor.textContent?.replaceAll("\u200b", ""))
      neighbor = back ? neighbor.previousSibling : neighbor.nextSibling;
    if (neighbor && parts.has(neighbor)) {
      e.preventDefault();
      neighbor.parentNode?.removeChild(neighbor);
      sync(true);
    }
  }
}
function closeOnEscape(e: KeyboardEvent) {
  if ((menu.value || peek.value) && e.key === "Escape" && !e.isComposing && !e.defaultPrevented) {
    e.preventDefault();
    e.stopPropagation();
    close();
  }
}
function popupKey(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter") {
    e.preventDefault();
    const x = items.value[cursor.value];
    if (x) void insert(x);
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    cursor.value =
      (cursor.value + (e.key === "ArrowDown" ? 1 : -1) + items.value.length) % Math.max(items.value.length, 1);
    void nextTick(() => listbox.value?.children[cursor.value]?.scrollIntoView?.({ block: "nearest" }));
  }
}
watch([query, menu], () => {
  cursor.value = 0;
  void nextTick(() => {
    if (listbox.value) listbox.value.scrollTop = 0;
  });
});
watch(
  () => props.text,
  (value) => {
    if (!value && rich.value && !composing.value) replace([]);
  },
);
onMounted(() => {
  document.addEventListener("keydown", closeOnEscape, true);
  document.addEventListener("selectionchange", caret);
  document.addEventListener("pointerdown", closeOuter);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", closeOnEscape, true);
  document.removeEventListener("selectionchange", caret);
  document.removeEventListener("pointerdown", closeOuter);
});
defineExpose({ replace, inspect, focus: focusBox });
</script>
<template>
  <div
    class="composer-wrap"
    ref="root"
    @focusin="focused = true"
    @focusout="within"
    @pointerenter="hover = $event.pointerType === 'mouse'"
    @pointerleave="hover = false"
  >
    <div v-if="menu" class="picker" data-escape-layer="true" role="dialog" aria-label="插入引用" @keydown.stop="popupKey">
      <div class="picker-search">
        <I name="search" />
        <input
          ref="filter"
          v-model="query"
          :placeholder="menu === 'quote' ? '查找可引用的原文' : '搜索知识点、页码或标题'"
          aria-label="搜索引用"
        />
        <button type="button" title="关闭" @click="close"><X /></button>
      </div>
      <div class="categories">
        <button
          type="button"
          v-for="[id, t] in types"
          :key="id"
          :aria-pressed="id === menu"
          @click="id === menu ? filter?.focus() : open(id)"
        >
          {{ t }}
        </button>
      </div>
      <div class="pick-list" ref="listbox" role="listbox">
        <button
          type="button"
          v-for="(x, i) of items"
          :key="i"
          role="option"
          :aria-selected="i === cursor"
          @pointermove="cursor = i"
          @click="insert(x)"
        >
          <I :name="glyph[x.type]" />
          <span>
            <b>{{ x.label }}</b>
            <small>{{ x.detail }}</small>
          </span>
          <CornerDownLeft v-if="i === cursor" />
        </button>
        <p v-if="loading">正在读取引用…</p>
        <p v-else-if="!items.length">没有找到相关内容，试试页码或关键词。</p>
      </div>
    </div>
    <section v-if="peek" class="mention-preview" role="dialog" data-escape-layer="true" aria-label="引用详情">
      <header>
        <I :name="glyph[peek.type]" /><b>{{ origin }}</b>
        <button type="button" aria-label="关闭引用详情" @click="close"><X /></button>
      </header>
      <p :class="{ mono: peek.type === 'code' || peek.type === 'error' }">{{ peek.quote?.text || peek.text || peek.detail }}</p>
      <button v-if="peek.quote || peek.material_id || (peek.question_id && peek.type === 'question' && !peek.inline)"
        class="revisit" type="button" @click="revisit">
        <Play v-if="replay" /><ArrowUpRight v-else />
        {{ replay ? "重听原句" : peek.type === "question" ? "查看题目" : "定位原文" }}
      </button>
    </section>
    <form
      class="write assistant-composer"
      @submit.prevent="emit('send')"
      :class="{ expanded }"
      @mousedown.self.prevent="focusBox"
    >
      <textarea
        v-if="!rich"
        ref="area"
        :id="inputId"
        rows="1"
        class="rich"
        aria-label="向助教提问"
        :placeholder="expanded ? '输入问题，@ 引用资料' : '向' + role + '提问'"
        :value="text"
        :disabled="disabled || busy"
        :aria-invalid="length > 2000 ? 'true' : undefined"
        :aria-describedby="length > 2000 ? inputId + '-error' : undefined"
        @keydown="onKey"
        @input="onInput"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      ></textarea>
      <div
        v-else
        ref="box"
        :contenteditable="!disabled && !busy"
        role="textbox"
        aria-multiline="true"
        class="rich"
        aria-label="向助教提问"
        :data-placeholder="expanded ? '输入问题，@ 引用资料' : '向' + role + '提问'"
        spellcheck="false"
        @keydown.stop="onKey"
        @input="onInput"
        @compositionstart="composing = true"
        @compositionend="
          composing = false;
          sync();
        "
        @paste.prevent="paste"
        @drop.prevent
      ></div>
      <div class="compose-row">
        <button
          type="button"
          class="add-ref"
          :disabled="disabled || busy"
          title="引用知识点、课件页或原文"
          aria-label="插入引用"
          :aria-expanded="!!menu"
          @mousedown.prevent
          @click="open('all')"
        >
          <Plus />
        </button>
        <button
          type="button"
          v-if="shortcut"
          class="current-ref"
          :disabled="disabled || busy"
          :title="'引用' + shortcut.label + ' · ' + shortcut.detail"
          :aria-label="'引用' + shortcut.label"
          :tabindex="expanded ? 0 : -1"
          @mousedown.prevent
          @click="insert(shortcut)"
        >
          <Plus />
          <span>{{ shortcut.label }}</span>
        </button>
        <button v-if="showMore" type="button" class="show-suggestions" @mousedown.prevent @click="emit('more')">
          <Sparkles />推荐问法
        </button>
        <small v-if="length > 1800" class="counter" :class="{ over: length > 2000 }">{{ length }} / 2000</small>
        <button v-if="text" type="button" class="clear-draft" aria-label="清空输入框" title="清空文字和引用"
          :disabled="busy" @mousedown.prevent @click="emit('clear')"><Eraser /><span>清空</span></button>
        <button v-else-if="canUndo" type="button" class="clear-draft undo-clear" aria-label="撤销清空"
          :disabled="busy" @mousedown.prevent @click="emit('undo')"><Undo2 /><span>撤销清空</span></button>
        <button
          type="button"
          v-if="!busy"
          class="submit-chat"
          title="发送消息 · Enter，Shift + Enter 换行"
          aria-label="发送"
          :disabled="disabled || !text.trim() || length > 2000"
          @mousedown.prevent
          @click="emit('send')"
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          v-else
          class="submit-chat"
          aria-label="停止回复"
          :title="retrying ? '停止生成并恢复上一版' : '停止生成'"
          @mousedown.prevent
          @click="emit('stop')"
        >
          <Square fill="currentColor" />
        </button>
      </div>
    </form>
    <p v-if="length > 2000" :id="inputId + '-error'" class="assistant-input-error" role="alert">
      问题最多 2000 字，请删减 {{ length - 2000 }} 字后发送。
    </p>
  </div>
</template>
