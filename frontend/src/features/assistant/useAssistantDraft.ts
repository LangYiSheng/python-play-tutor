import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { notify } from "../../shared/api";
import { useLessonReader } from "../learning/lessonReader";
import type AssistantComposer from "./AssistantComposer.vue";
import { mentionKey, mentions, plain, type Mention, type Part } from "./conversation";
import { suggestions } from "./suggestions";

export type Draft = { parts: Part[]; choice: number | null; hidden: boolean };
export function useAssistantDraft(
  editor: Ref<InstanceType<typeof AssistantComposer> | undefined>,
  practiceKey: Ref<string>,
) {
  const reader = useLessonReader();
  const parts = ref<Part[]>([]);
  const choice = ref<number | null>(null);
  const hidden = ref(false);
  const cleared = ref<Draft>();
  const sources = computed(() => mentions(parts.value));
  const inline = computed(() => sources.value.find(x => x.inline));
  const question = computed(() => plain(parts.value));
  const generating = computed(() => choice.value !== null);
  const options = computed(() => generating.value ? suggestions(sources.value) : []);
  const canSuggest = computed(() => generating.value || !question.value.trim());
  let expiry: ReturnType<typeof setTimeout> | undefined;

  function snapshot(): Draft {
    return { parts: parts.value.slice(), choice: choice.value, hidden: hidden.value };
  }
  function forget() {
    clearTimeout(expiry);
    cleared.value = undefined;
  }
  function set(value: Part[], index: number | null = null, hide = false) {
    forget();
    choice.value = index;
    hidden.value = hide;
    parts.value = value;
  }
  function edit(value: Part[], index: number | null = null, hide = false) {
    set(value, index, hide);
    editor.value?.replace(value);
  }
  function focus() {
    void nextTick(() => editor.value?.focus());
  }
  function apply(items: Mention[], index = 0) {
    const tip = suggestions(items)[index];
    edit(tip?.body ?? [], tip ? index : null);
    focus();
  }
  function change(value: Part[], removed = false) {
    if (removed && generating.value) apply(mentions(value));
    else set(value);
  }
  function attach(items: Mention[]) {
    const linked = items.find(x => x.inline)?.inline;
    // One turn can refer to only one inline exercise. Keep the student's prose.
    const incoming = new Map(items.map(x => [mentionKey(x), x]));
    const review = items.find(x => x.type === "question" && x.practiceKey);
    const base = parts.value.filter(x => {
      if (typeof x === "string") return true;
      if (review && x.type === "error" && x.practiceKey === review.practiceKey && !incoming.has(mentionKey(x))) return false;
      return !linked || !x.inline ||
        (x.inline.inserted_page_id === linked.inserted_page_id && x.inline.question_id === linked.question_id);
    }).map(x => {
      // A new review replaces the same token in place, including an updated attempt or error.
      if (typeof x === "string") return x;
      const updated = incoming.get(mentionKey(x));
      return updated && (review || updated.attempt_id) ? updated : x;
    });
    const before = mentions(base);
    const seen = new Set(before.map(mentionKey));
    const additions = items.filter(x => {
      const key = mentionKey(x);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (before.length + additions.length > 12) {
      notify("每条消息最多引用 12 处，请先移除部分引用。");
      return;
    }
    if (canSuggest.value) apply([...before, ...additions]);
    else {
      const next: Part[] = [];
      for (const part of [...base, ...additions.flatMap<Part>(x => [" ", x])]) {
        if (typeof part === "string" && typeof next.at(-1) === "string") next[next.length - 1] = String(next.at(-1)) + part;
        else next.push(part);
      }
      edit(next);
      focus();
    }
  }
  function clear() {
    if (!parts.value.length) return;
    const saved = snapshot();
    edit([]);
    cleared.value = saved;
    expiry = setTimeout(forget, 5000);
    focus();
  }
  function restore(saved?: Draft) {
    if (!saved) { edit([]); return; }
    // Answers, program text and run feedback are bound to the active practice item.
    const valid = saved.parts.filter(x => typeof x === "string" || !x.practiceKey || x.practiceKey === practiceKey.value);
    if (valid.length !== saved.parts.length) edit(saved.choice === null ? valid : []);
    else edit(valid, saved.choice, saved.hidden);
  }
  function undo() {
    if (!cleared.value || question.value) return;
    restore(cleared.value);
    focus();
  }
  watch(practiceKey, () => {
    forget();
    if (sources.value.some(x => x.practiceKey && x.practiceKey !== practiceKey.value)) restore(snapshot());
  });
  if (reader) {
    watch(sources, items => {
      reader.draftQuotes = items.flatMap(x => x.quote ? [x.quote] : []);
    }, { flush: "sync" });
  }
  onBeforeUnmount(() => {
    forget();
    if (reader) reader.draftQuotes = [];
  });
  return { parts, question, sources, inline, choice, hidden, options, canSuggest, cleared,
    apply, edit, change, attach, clear, undo, restore, snapshot };
}
