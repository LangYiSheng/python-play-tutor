<template>
  <div
    ref="panel"
    class="dialogue-layer"
    role="dialog"
    aria-modal="true"
    aria-label="角色对白"
    tabindex="-1"
    @keydown="navigateResponses"
  >
    <div class="dialogue-stage" aria-hidden="true">
    <img
      v-if="portrait"
      class="portrait"
      :src="portrait"
      alt=""
      @error="imageError = true"
    />
    </div>
    <section class="dialogue-box" tabindex="0" aria-label="对白内容，点击或按回车继续" @click="clickDialogue" @keydown.enter.self.prevent="continueDialogue" @keydown.space.self.prevent="continueDialogue">
      <div class="dialogue-heading">
        <p class="eyebrow">{{ speaker }}</p>
      </div>
      <p class="dialogue-text" :aria-label="formattedText">
        {{ displayed }}
      </p>
      <div v-if="!typing && line.choices?.length" class="dialogue-actions">
        <button
          v-for="(choice, index) in line.choices"
          :key="choice.id"
          class="dialogue-response"
          :data-tutorial-target="index === 0 && choice.id === 'open' ? 'dialogue-first-choice' : undefined"
          @click="advance(choice.id)"
        >
          <span class="response-number" aria-hidden="true">{{ index + 1 }}.</span>
          <span>{{ formatText(choice.label) }}</span>
        </button>
        <button class="dialogue-response" aria-keyshortcuts="Escape" @click="close">
          <span class="response-number" aria-hidden="true">{{ line.choices.length + 1 }}.</span>
          <span>离开</span>
          <kbd aria-hidden="true">Esc</kbd>
        </button>
      </div>
      <footer class="dialogue-footer">
        <span>{{ footerHint }}</span>
        <button v-if="typing || !line.choices?.length" class="text-button" @click="close">结束交谈 <kbd>Esc</kbd></button>
      </footer>
    </section>
    <TutorialSpotlight
      module-id="dialogue_choice"
      target='[data-tutorial-target="dialogue-first-choice"]'
      placement="top"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="!typing && line.choices?.[0]?.id === 'open'"
    />
    <div class="tutorial-portal" data-tutorial-portal></div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import type { StoryDialogue } from "../shared/types";
import { useCharacterImage } from "../shared/characterImage";
import { useModalFocus } from "../shared/modalFocus";
import {
  formatKeyText,
  getActionPrimaryLabel,
  matchesAction,
} from "../../../shared/input/actions";
import { useStudentPreferences } from "../shared/studentPreferences";
import { useTutorialGuide } from "../shared/tutorialGuide";
import { useUiPreferences } from "../shared/uiPreferences";
import TutorialSpotlight from "./tutorial/TutorialSpotlight.vue";
const props = defineProps<{ line: StoryDialogue }>();
const emit = defineEmits<{ close: []; advance: [choice?: string] }>();
const displayed = ref(""), typing = ref(false), imageError = ref(false);
const panel = ref<HTMLElement>();
const preferences = useUiPreferences();
const studentPrefs = useStudentPreferences();
const tutorialGuide = useTutorialGuide();
useModalFocus(panel, () => props.line.id, close);
const line = computed(() => props.line);
const speaker = computed(() => line.value?.speaker ?? "小镇互动");
const portrait = useCharacterImage(computed(() => imageError.value ? undefined : line.value?.portrait));
function formatText(text: string): string {
  return formatKeyText(text, studentPrefs.resolvedKeybindings);
}
const formattedText = computed(() => formatText(line.value?.text ?? ""));
const interactKeyLabel = computed(() =>
  getActionPrimaryLabel(studentPrefs.resolvedKeybindings, "interact", ""),
);
const footerHint = computed(() => {
  if (typing.value) return "点击显示全文";
  if (line.value?.choices?.length) return "↑ ↓ 选择 · Enter 确认";
  return interactKeyLabel.value
    ? `点击继续 · Enter / ${interactKeyLabel.value}`
    : "点击继续 · Enter";
});
let timer: ReturnType<typeof setInterval> | undefined;
function close() { emit("close"); }
function continueDialogue() {
  if (typing.value) reveal();
  else if (!line.value?.choices?.length) void advance();
}
function clickDialogue(event: MouseEvent) {
  if ((event.target as HTMLElement).closest("button")) return;
  continueDialogue();
}
function reveal() {
  clearInterval(timer);
  displayed.value = formattedText.value;
  typing.value = false;
}
function type() {
  clearInterval(timer);
  imageError.value = false;
  displayed.value = "";
  typing.value = true;
  let i = 0;
  const text = formattedText.value;
  if (preferences.reducedMotion) {
    reveal();
    return;
  }
  timer = setInterval(() => {
    displayed.value = text.slice(0, ++i);
    if (i >= text.length) reveal();
  }, 20);
}
function navigateResponses(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.key === "Process" ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    return;
  }
  if (
    !event.repeat &&
    event.code &&
    matchesAction(studentPrefs.resolvedKeybindings, "interact", event.code)
  ) {
    if (typing.value || !line.value?.choices?.length) {
      event.preventDefault();
      event.stopPropagation();
      continueDialogue();
      return;
    }
  }
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const buttons = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('.dialogue-actions button:not(:disabled)') ?? []);
  if (!buttons.length) return;
  event.preventDefault();
  event.stopPropagation();
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = index < 0 ? 0 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}
async function advance(choice?: string) {
  if (typing.value) { reveal(); return; }
  if (choice !== undefined && tutorialGuide.activeModuleId === "dialogue_choice") {
    tutorialGuide.completeModule("dialogue_choice");
  }
  emit("advance", choice);
}
// Start after the complete prop update, including a new round on the same node.
watch(
  [() => line.value?.id, () => line.value?.text],
  type,
  { immediate: true },
);
watch(formattedText, (nextText) => {
  if (!typing.value) {
    displayed.value = nextText;
  }
});
onBeforeUnmount(() => {
  clearInterval(timer);
});
</script>

<style scoped src="./world/dialogueUi.css"></style>
<style>
.dialogue-layer > .tutorial-portal {
  position: fixed;
  width: 0;
  height: 0;
  overflow: visible;
  pointer-events: none;
}

html[data-reduced-motion="true"] .dialogue-layer .dialogue-actions {
  animation: none;
}
</style>
