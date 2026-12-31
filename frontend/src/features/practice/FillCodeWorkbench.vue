<template>
  <div class="fill-workbench" :style="workbenchScaleStyle">
    <div v-if="pasteNotice" class="fill-paste-notice" role="status" aria-live="polite">
      <div class="fill-paste-notice-text">
        <GameIcon name="check" />
        <span>{{ pasteNotice }}</span>
      </div>
      <button
        type="button"
        class="fill-notice-close"
        aria-label="关闭提示"
        @click="clearPasteNotice"
      >
        <GameIcon name="close" />
      </button>
    </div>

    <template v-if="compatMode">
      <div class="fill-compat-bar">
        <span class="fill-compat-summary">{{ compatSummary }}</span>
        <div v-if="!readOnly" class="fill-compat-actions">
          <button type="button" class="fill-bar-btn" @click="restoreStarter">
            <GameIcon name="refresh" /><span>恢复初始代码</span>
          </button>
          <button
            v-if="!isCorrupted && isLosslessDraft"
            type="button"
            class="fill-bar-btn fill-bar-btn--primary"
            @click="exitCompatMode"
          >
            <GameIcon name="practice" /><span>返回代码槽</span>
          </button>
        </div>
      </div>
      <div class="fill-compat-editor">
        <CodeEditor
          :model-value="modelValue"
          :read-only="readOnly"
          :highlight-fill-slots="true"
          @update:model-value="onCompatUpdate"
        />
      </div>
    </template>

    <template v-else-if="isCorrupted">
      <div class="fill-workbench-body">
        <div class="fill-corrupted-card" role="alert">
          <div class="fill-corrupted-head">
            <GameIcon name="alertCircle" />
            <p v-if="readOnly">无法按代码槽展示，以下为已提交的代码。</p>
            <p v-else>检测到旧草稿中的填空区标记已损坏，可恢复初始模板或在兼容模式中手动修复。</p>
          </div>
          <div v-if="!readOnly" class="fill-corrupted-actions">
            <button type="button" class="fill-bar-btn fill-bar-btn--primary" @click="restoreStarter">
              <GameIcon name="refresh" /><span>恢复初始代码</span>
            </button>
            <button type="button" class="fill-bar-btn" @click="enterCompatMode">
              <GameIcon name="code" /><span>在兼容模式中修复</span>
            </button>
          </div>
        </div>
        <div v-if="modelValue.trim()" class="fill-skeleton-block fill-corrupted-preview">
          <div class="fill-skeleton-header">
            <GameIcon name="description" />
            <span>{{ readOnly ? "已提交的代码" : "当前损坏草稿内容（只读备份）" }}</span>
          </div>
          <pre class="fill-plain-pre">{{ modelValue }}</pre>
        </div>
      </div>
    </template>

    <div v-show="!compatMode && !isCorrupted" class="fill-workbench-body">
      <div v-if="previewMode" class="fill-full-preview">
        <div class="fill-skeleton-block fill-preview-block">
          <div class="fill-skeleton-header fill-preview-header">
            <span class="fill-skeleton-header-title">
              <GameIcon name="code" />
              <span>完整 Python 程序</span>
            </span>
            <button
              type="button"
              class="fill-bar-btn fill-preview-copy"
              @click="copyFullCode"
            >
              <GameIcon :name="copied ? 'check' : 'copy'" />
              <span>{{ copied ? "已复制" : "复制完整代码" }}</span>
            </button>
          </div>
          <div v-if="previewHtmlLines.length === previewLines.length && previewLines.length > 0" class="fill-code-table">
            <div v-for="(lineHtml, lineIdx) in previewHtmlLines" :key="lineIdx" class="fill-code-row">
              <span class="fill-line-no" aria-hidden="true">{{ lineIdx + 1 }}</span>
              <span class="fill-code-cell" v-html="lineHtml || '&nbsp;'"></span>
            </div>
          </div>
          <pre v-else class="fill-plain-pre">{{ previewSource }}</pre>
        </div>
      </div>

      <div v-show="!previewMode" class="fill-slots-flow">
        <template v-for="(slot, idx) in descriptors" :key="`${starterKey}-${slot.id}`">
          <section
            v-if="slot.skeletonBeforeLines.length > 0"
            class="fill-skeleton-block"
            aria-label="锁定框架代码"
          >
            <div class="fill-skeleton-header">
              <GameIcon name="lock" />
              <span>框架代码（锁定）</span>
            </div>
            <div
              v-if="colorizedBefore[idx]?.length === slot.skeletonBeforeLines.length"
              class="fill-code-table"
            >
              <div
                v-for="(lineHtml, lineIdx) in colorizedBefore[idx]"
                :key="lineIdx"
                class="fill-code-row"
              >
                <span class="fill-line-no" aria-hidden="true">{{
                  skeletonBeforeDisplayNumbers[idx]?.[lineIdx] ?? slot.skeletonBeforeLineNumbers[lineIdx]
                }}</span>
                <span class="fill-code-cell" v-html="lineHtml || '&nbsp;'"></span>
              </div>
            </div>
            <div v-else class="fill-code-table">
              <div
                v-for="(rawLine, lineIdx) in slot.skeletonBeforeLines"
                :key="lineIdx"
                class="fill-code-row"
              >
                <span class="fill-line-no" aria-hidden="true">{{
                  skeletonBeforeDisplayNumbers[idx]?.[lineIdx] ?? slot.skeletonBeforeLineNumbers[lineIdx]
                }}</span>
                <span class="fill-code-cell">{{ rawLine || "\u00a0" }}</span>
              </div>
            </div>
          </section>

          <section
            class="fill-slot-card"
            :class="{ 'is-focused': focusedSlot === idx }"
            :data-tutorial-target="idx === 0 ? 'coding-first-slot' : undefined"
            :style="slotIndentStyle(slot.baseIndent)"
            :aria-label="`填空 ${slot.id}`"
          >
            <header class="fill-slot-header">
              <span class="fill-slot-badge">
                <GameIcon :name="readOnly ? 'lock' : 'practice'" />
                <span>填空 {{ slot.id }}</span>
              </span>
              <span v-if="slotIndentCols(slot.baseIndent) > 0" class="fill-slot-indent-tag">
                自动缩进 {{ slotIndentCols(slot.baseIndent) }} 格
              </span>
              <span v-if="readOnly" class="fill-slot-status">{{ slotDisplayText(idx).trim() ? "只读" : "未填写" }}</span>
              <span v-else-if="!slotDisplayText(idx).trim()" class="fill-slot-status">待填写</span>
            </header>

            <div
              class="fill-slot-editor-wrap"
              @paste.capture="onSlotPaste(idx, $event)"
            >
              <template v-if="monacoFailed">
                <textarea
                  class="fill-slot-fallback"
                  :value="slotDisplayText(idx)"
                  :rows="fallbackRows(idx)"
                  :aria-label="`填空区 ${slot.id} 代码输入`"
                  :readonly="readOnly"
                  :placeholder="readOnly ? '' : '在此输入你的 Python 代码…'"
                  spellcheck="false"
                  @focus="focusedSlot = idx"
                  @blur="onSlotBlur(idx)"
                  @input="onFallbackInput(idx, $event)"
                  @keydown="onFallbackKeydown(idx, $event)"
                ></textarea>
              </template>
              <template v-else>
                <div
                  :ref="(el) => setSlotHost(idx, el)"
                  class="fill-slot-monaco"
                  :style="{ height: `${slotHeights[idx] ?? defaultSlotHeight}px` }"
                ></div>
                <span
                  v-if="!readOnly && !slotDisplayText(idx)"
                  class="fill-slot-placeholder"
                  :style="{ left: `${slotContentLeft[idx] ?? 44}px` }"
                  aria-hidden="true"
                >在此输入你的 Python 代码…</span>
              </template>
            </div>
          </section>
        </template>

        <section
          v-if="lastSlot && lastSlot.skeletonAfterLastLines.length > 0"
          class="fill-skeleton-block"
          aria-label="锁定框架代码"
        >
          <div class="fill-skeleton-header">
            <GameIcon name="lock" />
            <span>框架代码（锁定）</span>
          </div>
          <div
            v-if="colorizedAfterLast.length === lastSlot.skeletonAfterLastLines.length"
            class="fill-code-table"
          >
            <div
              v-for="(lineHtml, lineIdx) in colorizedAfterLast"
              :key="lineIdx"
              class="fill-code-row"
            >
              <span class="fill-line-no" aria-hidden="true">{{
                skeletonAfterDisplayNumbers[lineIdx] ?? lastSlot.skeletonAfterLastLineNumbers[lineIdx]
              }}</span>
              <span class="fill-code-cell" v-html="lineHtml || '&nbsp;'"></span>
            </div>
          </div>
          <div v-else class="fill-code-table">
            <div
              v-for="(rawLine, lineIdx) in lastSlot.skeletonAfterLastLines"
              :key="lineIdx"
              class="fill-code-row"
            >
              <span class="fill-line-no" aria-hidden="true">{{
                skeletonAfterDisplayNumbers[lineIdx] ?? lastSlot.skeletonAfterLastLineNumbers[lineIdx]
              }}</span>
              <span class="fill-code-cell">{{ rawLine || "\u00a0" }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  getCurrentInstance,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import type { editor, IDisposable } from "monaco-editor";
import {
  FILL_END_RE,
  FILL_START_RE,
  assembleFillSource,
  extractFillSlots,
  extractSlotValuesFromCode,
  normalizeSlotPaste,
  stripFillMarkers,
} from "../../../../shared/codingQuestions";
import GameIcon from "../../shared/GameIcon.vue";
import { useUiPreferences } from "../../shared/uiPreferences";

const CodeEditor = defineAsyncComponent(() => import("./CodeEditor.vue"));

const props = withDefaults(
  defineProps<{
    starterCode: string;
    modelValue: string;
    previewOpen?: boolean;
    readOnly?: boolean;
  }>(),
  {
    previewOpen: undefined,
    readOnly: false,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:previewOpen": [value: boolean];
}>();

const hasPinia = Boolean(getCurrentInstance()?.appContext.config.globalProperties.$pinia);
const preferences = hasPinia ? useUiPreferences() : null;
const textScale = computed(() => preferences?.textScale ?? 1);
const editorFontSize = computed(() => Math.round(14 * textScale.value));
const editorLineHeight = computed(() => Math.round(22 * textScale.value));
const defaultSlotHeight = computed(() => Math.max(48, Math.ceil(editorLineHeight.value * 1.6 + 16)));
const workbenchScaleStyle = computed(() => ({
  "--fill-code-font-size": `${editorFontSize.value}px`,
  "--fill-code-line-height": `${editorLineHeight.value}px`,
}));

const descriptors = computed(() => extractFillSlots(props.starterCode));
const lastSlot = computed(() => descriptors.value[descriptors.value.length - 1] ?? null);
const starterKey = ref(0);

const slotDrafts = ref<string[]>([]);
const pristinePlaceholders = ref<boolean[]>([]);
const rawSlotLines = ref<Array<string[] | null>>([]);
const isCorrupted = ref(false);
const isLosslessDraft = ref(true);
const internalPreviewOpen = ref(false);
const previewMode = computed<boolean>({
  get: () => (props.previewOpen !== undefined ? props.previewOpen : internalPreviewOpen.value),
  set: (value) => {
    internalPreviewOpen.value = value;
    emit("update:previewOpen", value);
  },
});
const compatMode = ref(false);
const compatSummary = computed(() =>
  !isCorrupted.value && !isLosslessDraft.value
    ? "兼容源码模式（检测到历史草稿含跨层级缩进，已原样保留）"
    : "兼容源码模式（历史草稿修复）",
);
const focusedSlot = ref<number | null>(null);
const pasteNotice = ref("");
const copied = ref(false);
const monacoFailed = ref(false);

const slotHosts = ref<Array<HTMLElement | null>>([]);
const slotHeights = ref<number[]>([]);
const slotContentLeft = ref<number[]>([]);

const colorizedBefore = ref<string[][]>([]);
const colorizedAfterLast = ref<string[]>([]);
const previewHtmlLines = ref<string[]>([]);

type MonacoModule = typeof import("./monaco")["monaco"];
interface SlotEditorEntry {
  view: editor.IStandaloneCodeEditor;
  model: editor.ITextModel;
  disposables: IDisposable[];
}

let monacoApi: MonacoModule | null = null;
let editors: Array<SlotEditorEntry | null> = [];
let disposed = false;
let syncingExternal = false;
let lastEmittedCode: string | null = null;
let colorizeSeq = 0;
let previewColorizeSeq = 0;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let copyTimer: ReturnType<typeof setTimeout> | undefined;

function slotIndentCols(indent: string): number {
  let cols = 0;
  for (const ch of indent) {
    cols += ch === "\t" ? 4 : 1;
  }
  return cols;
}

function slotIndentStyle(indent: string): Record<string, string> {
  const cols = slotIndentCols(indent);
  if (cols <= 0) return {};
  const offsetPx = Math.min(cols * 4, 44);
  return {
    marginLeft: `${offsetPx}px`,
  };
}

function slotDisplayText(index: number): string {
  return slotDrafts.value[index] ?? "";
}

function fallbackRows(index: number): number {
  const lines = slotDisplayText(index).split("\n").length;
  return Math.max(2, Math.min(18, lines));
}

function setSlotHost(index: number, el: Element | ComponentPublicInstance | null) {
  slotHosts.value[index] = el instanceof HTMLElement ? el : null;
}

function currentSlotAssembledLineCount(index: number): number {
  const desc = descriptors.value[index];
  if (!desc) return 1;
  const preservedRaw = rawSlotLines.value[index];
  if (preservedRaw) return preservedRaw.length;
  const origLines = Math.max(0, desc.endMarkerLine - desc.startMarkerLine - 1);
  if (pristinePlaceholders.value[index]) {
    return origLines;
  }
  const text = slotDrafts.value[index] ?? "";
  if (text === desc.placeholderText) {
    return origLines;
  }
  return text.split("\n").length;
}

const lineLayout = computed(() => {
  const slotStarts: number[] = [];
  const beforeNumbers: number[][] = [];
  let delta = 0;
  for (let i = 0; i < descriptors.value.length; i += 1) {
    const desc = descriptors.value[i]!;
    beforeNumbers.push(desc.skeletonBeforeLineNumbers.map((lineNo) => lineNo + delta));
    slotStarts.push(desc.startMarkerLine + 1 + delta);
    const origLines = Math.max(0, desc.endMarkerLine - desc.startMarkerLine - 1);
    delta += currentSlotAssembledLineCount(i) - origLines;
  }
  const last = lastSlot.value;
  const afterNumbers = last
    ? last.skeletonAfterLastLineNumbers.map((lineNo) => lineNo + delta)
    : [];
  return { slotStarts, beforeNumbers, afterNumbers };
});

const slotStartLines = computed<number[]>(() => lineLayout.value.slotStarts);
const skeletonBeforeDisplayNumbers = computed<number[][]>(() => lineLayout.value.beforeNumbers);
const skeletonAfterDisplayNumbers = computed<number[]>(() => lineLayout.value.afterNumbers);

const previewSource = computed(() => {
  const clean = stripFillMarkers(props.modelValue);
  return clean.endsWith("\n") ? clean.slice(0, -1) : clean;
});

const previewLines = computed(() => (previewSource.value ? previewSource.value.split("\n") : []));

function clearPasteNotice() {
  pasteNotice.value = "";
  if (noticeTimer !== undefined) {
    clearTimeout(noticeTimer);
    noticeTimer = undefined;
  }
}

function showPasteNotice(message: string) {
  clearPasteNotice();
  pasteNotice.value = message;
  noticeTimer = setTimeout(() => {
    pasteNotice.value = "";
    noticeTimer = undefined;
  }, 5000);
}

function applyExtractedSlotValues(
  values: string[],
  preservedRawSlots?: ReadonlyArray<readonly string[] | null>,
) {
  const slots = descriptors.value;
  const nextDrafts: string[] = [];
  const nextPristine: boolean[] = [];
  const nextRaw: Array<string[] | null> = [];
  for (let i = 0; i < slots.length; i += 1) {
    const desc = slots[i]!;
    const val = values[i] ?? "";
    const isPristine = desc.isDefaultPlaceholder && val === desc.placeholderText;
    nextPristine.push(isPristine);
    nextDrafts.push(isPristine ? "" : val);
    const raw = preservedRawSlots?.[i];
    nextRaw.push(raw ? [...raw] : null);
  }
  slotDrafts.value = nextDrafts;
  pristinePlaceholders.value = nextPristine;
  rawSlotLines.value = nextRaw;
}

function syncStateFromProps() {
  const extracted = extractSlotValuesFromCode(props.starterCode, props.modelValue);
  if (!extracted.ok || extracted.values.length !== descriptors.value.length) {
    isCorrupted.value = true;
    isLosslessDraft.value = false;
    rawSlotLines.value = [];
    return;
  }
  isCorrupted.value = false;
  isLosslessDraft.value = extracted.lossless !== false;
  applyExtractedSlotValues(extracted.values, extracted.rawSlots);
  if (!isLosslessDraft.value) {
    disposeAllEditors();
    previewMode.value = false;
    compatMode.value = true;
  }
  if (slotHeights.value.length !== descriptors.value.length) {
    slotHeights.value = descriptors.value.map(() => defaultSlotHeight.value);
    slotContentLeft.value = descriptors.value.map(() => 44);
  }
}

function assembleCurrentSlots(): string {
  const values = descriptors.value.map((desc, idx) =>
    pristinePlaceholders.value[idx] ? desc.placeholderText : (slotDrafts.value[idx] ?? ""),
  );
  return assembleFillSource(props.starterCode, values, rawSlotLines.value);
}

function emitAssembled() {
  if (props.readOnly) return;
  const assembled = assembleCurrentSlots();
  lastEmittedCode = assembled;
  if (assembled !== props.modelValue) {
    emit("update:modelValue", assembled);
  }
}

function splitColorizedLines(html: string, expectedCount: number): string[] {
  if (expectedCount <= 0) return [];
  const parts = html.split(/<br\s*\/?>/i);
  if (parts.length > expectedCount && parts[parts.length - 1] === "") {
    parts.pop();
  }
  return parts.slice(0, expectedCount);
}

async function colorizeLines(lines: string[]): Promise<string[]> {
  if (!monacoApi || lines.length === 0) return [];
  try {
    const html = await monacoApi.editor.colorize(lines.join("\n"), "python", { tabSize: 4 });
    return splitColorizedLines(html, lines.length);
  } catch {
    return [];
  }
}

async function refreshSkeletonHighlighting() {
  if (!monacoApi || disposed) return;
  const seq = ++colorizeSeq;
  const slots = descriptors.value;
  const beforeResults = await Promise.all(
    slots.map((slot) => colorizeLines(slot.skeletonBeforeLines)),
  );
  const afterResult = lastSlot.value
    ? await colorizeLines(lastSlot.value.skeletonAfterLastLines)
    : [];
  if (disposed || seq !== colorizeSeq) return;
  colorizedBefore.value = beforeResults;
  colorizedAfterLast.value = afterResult;
}

async function refreshPreviewHighlighting() {
  if (!monacoApi || disposed || !previewMode.value) return;
  const seq = ++previewColorizeSeq;
  const lines = previewLines.value;
  if (!lines.length) {
    previewHtmlLines.value = [];
    return;
  }
  const highlighted = await colorizeLines(lines);
  if (disposed || seq !== previewColorizeSeq) return;
  previewHtmlLines.value = highlighted;
}

function disposeAllEditors() {
  for (const entry of editors) {
    if (!entry) continue;
    for (const d of entry.disposables) d.dispose();
    entry.view.dispose();
    entry.model.dispose();
  }
  editors = [];
}

function updateSlotEditorHeight(index: number) {
  const entry = editors[index];
  if (!entry) return;
  const contentHeight = entry.view.getContentHeight();
  const nextHeight = Math.max(defaultSlotHeight.value, Math.ceil(contentHeight));
  if (slotHeights.value[index] !== nextHeight) {
    slotHeights.value[index] = nextHeight;
  }
  const host = slotHosts.value[index];
  const width = host?.clientWidth ?? 0;
  if (width > 0) {
    entry.view.layout({ width, height: nextHeight });
  } else {
    entry.view.layout();
  }
}

function relayoutAllEditors() {
  for (let i = 0; i < editors.length; i += 1) {
    const entry = editors[i];
    if (!entry) continue;
    const layoutInfo = entry.view.getLayoutInfo();
    if (layoutInfo.contentLeft > 0) {
      slotContentLeft.value[i] = layoutInfo.contentLeft;
    }
    updateSlotEditorHeight(i);
  }
}

function mountSlotEditors() {
  if (!monacoApi || disposed || monacoFailed.value || isCorrupted.value || compatMode.value) return;
  disposeAllEditors();
  const slots = descriptors.value;
  editors = new Array<SlotEditorEntry | null>(slots.length).fill(null);

  try {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i]!;
      const host = slotHosts.value[i];
      if (!host) continue;
      const model = monacoApi.editor.createModel(slotDisplayText(i), "python");
      model.updateOptions({ tabSize: 4, insertSpaces: true });

      const view = monacoApi.editor.create(host, {
        model,
        theme: "town-python",
        readOnly: props.readOnly,
        domReadOnly: props.readOnly,
        automaticLayout: true,
        ariaLabel: `填空区 ${slot.id} 代码编辑器`,
        fontSize: editorFontSize.value,
        lineHeight: editorLineHeight.value,
        fontFamily:
          '"JetBrains Mono", Consolas, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", monospace',
        minimap: { enabled: false },
        glyphMargin: false,
        folding: false,
        lineNumbers: (n) => String((slotStartLines.value[i] ?? slot.startMarkerLine + 1) + n - 1),
        lineNumbersMinChars: 3,
        lineDecorationsWidth: 8,
        wordWrap: "on",
        scrollBeyondLastLine: false,
        padding: { top: 8, bottom: 8 },
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
        overviewRulerLanes: 0,
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        renderLineHighlight: "line",
        quickSuggestions: { other: true, comments: false, strings: false },
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: "currentDocument",
        snippetSuggestions: "inline",
        fixedOverflowWidgets: true,
        scrollbar: {
          vertical: "hidden",
          horizontal: "auto",
          horizontalScrollbarSize: 6,
          alwaysConsumeMouseWheel: false,
        },
        unicodeHighlight: { ambiguousCharacters: false, nonBasicASCII: false },
      });

      const disposables: IDisposable[] = [];
      disposables.push(
        view.onDidChangeModelContent(() => {
          if (syncingExternal || props.readOnly) return;
          const val = model.getValue();
          pristinePlaceholders.value[i] = false;
          rawSlotLines.value[i] = null;
          slotDrafts.value[i] = val;
          emitAssembled();
        }),
      );
      disposables.push(
        view.onDidContentSizeChange(() => {
          updateSlotEditorHeight(i);
        }),
      );
      disposables.push(
        view.onDidLayoutChange((info) => {
          if (info.contentLeft > 0) {
            slotContentLeft.value[i] = info.contentLeft;
          }
        }),
      );
      disposables.push(
        view.onDidFocusEditorText(() => {
          focusedSlot.value = i;
        }),
      );
      disposables.push(
        view.onDidBlurEditorText(() => {
          if (focusedSlot.value === i) focusedSlot.value = null;
        }),
      );

      editors[i] = { view, model, disposables };
      const info = view.getLayoutInfo();
      if (info.contentLeft > 0) {
        slotContentLeft.value[i] = info.contentLeft;
      }
      updateSlotEditorHeight(i);
    }
  } catch {
    disposeAllEditors();
    monacoFailed.value = true;
  }
}

function syncModelsToDrafts() {
  syncingExternal = true;
  try {
    for (let i = 0; i < editors.length; i += 1) {
      const entry = editors[i];
      if (!entry) continue;
      const target = slotDisplayText(i);
      if (entry.model.getValue() !== target) {
        if (props.readOnly) entry.model.setValue(target);
        else entry.view.executeEdits("fill-sync", [
          { range: entry.model.getFullModelRange(), text: target },
        ]);
        updateSlotEditorHeight(i);
      }
    }
  } finally {
    syncingExternal = false;
  }
}

function applyMultiSlotValues(values: string[]) {
  applyExtractedSlotValues(values);
  syncModelsToDrafts();
  emitAssembled();
}

function insertTextIntoSlot(index: number, text: string, target?: EventTarget | null) {
  const entry = editors[index];
  if (entry) {
    const sel = entry.view.getSelection() ?? entry.model.getFullModelRange();
    pristinePlaceholders.value[index] = false;
    rawSlotLines.value[index] = null;
    entry.view.pushUndoStop();
    entry.view.executeEdits("fill-paste", [
      { range: sel, text, forceMoveMarkers: true },
    ]);
    entry.view.pushUndoStop();
    entry.view.focus();
    return;
  }
  const current = slotDisplayText(index);
  let nextVal = text;
  if (target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? current.length;
    const end = target.selectionEnd ?? current.length;
    nextVal = current.slice(0, start) + text + current.slice(end);
  }
  pristinePlaceholders.value[index] = false;
  rawSlotLines.value[index] = null;
  slotDrafts.value[index] = nextVal;
  emitAssembled();
}

function onSlotPaste(index: number, event: ClipboardEvent) {
  if (props.readOnly) {
    event.preventDefault();
    return;
  }
  const raw = event.clipboardData?.getData("text/plain");
  if (!raw) return;
  const normalized = normalizeSlotPaste(raw, props.starterCode, index);

  if (normalized.mode === "multi" && normalized.slots) {
    event.preventDefault();
    event.stopPropagation();
    applyMultiSlotValues(normalized.slots);
    if (normalized.notice) showPasteNotice(normalized.notice);
    return;
  }

  const targetText = normalized.text ?? raw;
  const normalizedRaw = raw.replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (targetText === normalizedRaw) {
    return;
  }

  const hasMarkers = normalizedRaw
    .split("\n")
    .some((line) => FILL_START_RE.test(line) || FILL_END_RE.test(line));
  if (!hasMarkers) {
    const entry = editors[index];
    if (entry) {
      const sel = entry.view.getSelection();
      if (sel && sel.startColumn > 1) {
        const beforeCursor = entry.model
          .getLineContent(sel.startLineNumber)
          .slice(0, sel.startColumn - 1);
        if (beforeCursor.trim().length > 0) return;
      }
    } else if (event.target instanceof HTMLTextAreaElement) {
      const start = event.target.selectionStart ?? 0;
      const before = event.target.value.slice(0, start);
      const lineStart = before.lastIndexOf("\n") + 1;
      if (before.slice(lineStart).trim().length > 0) return;
    }
  }

  event.preventDefault();
  event.stopPropagation();
  insertTextIntoSlot(index, targetText, event.target);
  if (normalized.notice) showPasteNotice(normalized.notice);
}

function onSlotBlur(index: number) {
  if (focusedSlot.value === index) focusedSlot.value = null;
}

function onFallbackInput(index: number, event: Event) {
  if (props.readOnly) return;
  const el = event.target as HTMLTextAreaElement | null;
  if (!el) return;
  pristinePlaceholders.value[index] = false;
  rawSlotLines.value[index] = null;
  slotDrafts.value[index] = el.value;
  emitAssembled();
}

function onFallbackKeydown(index: number, event: KeyboardEvent) {
  if (props.readOnly || event.key !== "Tab") return;
  const el = event.target as HTMLTextAreaElement | null;
  if (!el) return;
  event.preventDefault();
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  const val = el.value;
  const next = `${val.slice(0, start)}    ${val.slice(end)}`;
  pristinePlaceholders.value[index] = false;
  rawSlotLines.value[index] = null;
  slotDrafts.value[index] = next;
  emitAssembled();
  void nextTick(() => {
    el.selectionStart = start + 4;
    el.selectionEnd = start + 4;
  });
}

async function copyFullCode() {
  const text = previewSource.value;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const helper = document.createElement("textarea");
      helper.value = text;
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.select();
      document.execCommand("copy");
      helper.remove();
    }
    copied.value = true;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
      copyTimer = undefined;
    }, 2000);
  } catch {
    showPasteNotice("复制失败，请手动选中完整代码后复制");
  }
}

function restoreStarter() {
  clearPasteNotice();
  const wasCompat = compatMode.value;
  compatMode.value = false;
  previewMode.value = false;
  lastEmittedCode = null;
  if (props.modelValue === props.starterCode) {
    syncStateFromProps();
    if (wasCompat) {
      void nextTick(() => {
        if (!disposed) {
          mountSlotEditors();
          relayoutAllEditors();
        }
      });
    }
    return;
  }
  emit("update:modelValue", props.starterCode);
}

function enterCompatMode() {
  disposeAllEditors();
  previewMode.value = false;
  compatMode.value = true;
}

function exitCompatMode() {
  if (isCorrupted.value || !isLosslessDraft.value) return;
  compatMode.value = false;
  void nextTick(() => {
    mountSlotEditors();
    relayoutAllEditors();
  });
}

function onCompatUpdate(value: string) {
  lastEmittedCode = null;
  emit("update:modelValue", value);
}

async function ensureMonacoLoaded() {
  if (monacoApi || monacoFailed.value) return;
  try {
    const mod = await import("./monaco");
    if (disposed) return;
    monacoApi = mod.monaco;
    monacoApi.editor.setTheme("town-python");
    void document.fonts?.ready.then(() => {
      if (!disposed) monacoApi?.editor.remeasureFonts();
    });
  } catch {
    if (!disposed) monacoFailed.value = true;
  }
}

syncStateFromProps();

onMounted(async () => {
  await ensureMonacoLoaded();
  if (disposed) return;
  await nextTick();
  if (disposed) return;
  if (!isCorrupted.value && !compatMode.value) {
    mountSlotEditors();
  }
  await refreshSkeletonHighlighting();
  if (previewMode.value) {
    await refreshPreviewHighlighting();
  }
});

watch(
  () => props.starterCode,
  async () => {
    disposeAllEditors();
    starterKey.value += 1;
    slotHosts.value = [];
    slotHeights.value = [];
    slotContentLeft.value = [];
    colorizedBefore.value = [];
    colorizedAfterLast.value = [];
    previewHtmlLines.value = [];
    previewMode.value = false;
    compatMode.value = false;
    focusedSlot.value = null;
    lastEmittedCode = null;
    clearPasteNotice();
    syncStateFromProps();
    await nextTick();
    if (disposed) return;
    if (!isCorrupted.value && !compatMode.value) {
      mountSlotEditors();
    }
    await refreshSkeletonHighlighting();
  },
);

watch(
  () => props.modelValue,
  async (nextVal) => {
    if (nextVal === lastEmittedCode) {
      if (previewMode.value) void refreshPreviewHighlighting();
      return;
    }
    lastEmittedCode = null;
    const wasCorrupted = isCorrupted.value;
    syncStateFromProps();
    if (isCorrupted.value) {
      disposeAllEditors();
      return;
    }
    if (wasCorrupted && !compatMode.value) {
      await nextTick();
      if (!disposed) {
        mountSlotEditors();
        await refreshSkeletonHighlighting();
      }
      return;
    }
    if (!compatMode.value) {
      if (editors.length !== descriptors.value.length && monacoApi && !monacoFailed.value) {
        await nextTick();
        if (!disposed) mountSlotEditors();
      } else {
        syncModelsToDrafts();
      }
    }
    if (previewMode.value) {
      void refreshPreviewHighlighting();
    }
  },
);

watch(() => props.readOnly, readOnly => {
  for (const entry of editors) entry?.view.updateOptions({ readOnly, domReadOnly: readOnly });
});

watch(slotStartLines, (lines) => {
  for (let i = 0; i < editors.length; i += 1) {
    const entry = editors[i];
    const startLine = lines[i];
    if (!entry || startLine === undefined) continue;
    entry.view.updateOptions({
      lineNumbers: (n) => String(startLine + n - 1),
    });
  }
});

watch(previewMode, (open) => {
  if (open) {
    void refreshPreviewHighlighting();
  } else if (!compatMode.value && !isCorrupted.value) {
    void nextTick(() => relayoutAllEditors());
  }
});

watch(textScale, () => {
  for (let i = 0; i < editors.length; i += 1) {
    const entry = editors[i];
    if (!entry) continue;
    entry.view.updateOptions({
      fontSize: editorFontSize.value,
      lineHeight: editorLineHeight.value,
    });
    updateSlotEditorHeight(i);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  clearPasteNotice();
  if (copyTimer !== undefined) {
    clearTimeout(copyTimer);
    copyTimer = undefined;
  }
  disposeAllEditors();
});
</script>

<style scoped>
.fill-workbench {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--game-paper, #fbf5e9);
  color: var(--game-ink, #513b28);
}

.fill-compat-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--game-line, #d7c7a9);
  background: #f2ece0;
}

.fill-compat-summary {
  font-size: 0.78rem;
  color: var(--game-muted, #7c6b55);
  line-height: 1.4;
}

.fill-compat-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.fill-bar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 0;
  padding: 3px 9px;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: 6px;
  background: var(--game-paper-raised, #fffaf0);
  color: var(--game-forest, #284b43);
  font-size: 0.76rem;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
}

.fill-bar-btn:hover {
  background: #f5efe1;
  border-color: var(--game-forest, #284b43);
}

.fill-bar-btn[aria-pressed="true"] {
  background: #e5efe8;
  border-color: var(--game-forest, #284b43);
}

.fill-bar-btn--primary {
  background: var(--game-forest, #284b43);
  border-color: var(--game-forest-deep, #203b32);
  color: #fff4da;
}

.fill-bar-btn--primary:hover {
  background: #355b4e;
  color: #fffaf0;
}

.fill-bar-btn :deep(.game-icon) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.fill-paste-notice {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid #c6dacb;
  background: #eaf4ec;
  color: var(--game-forest, #284b43);
  font-size: 0.78rem;
  line-height: 1.45;
}

.fill-paste-notice-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.fill-paste-notice-text :deep(.game-icon) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.fill-notice-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--game-forest, #284b43);
  cursor: pointer;
}

.fill-notice-close:hover {
  background: #d7e8dc;
}

.fill-notice-close :deep(.game-icon) {
  width: 14px;
  height: 14px;
}

.fill-compat-editor {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.fill-compat-editor :deep(.code-editor) {
  flex: 1;
  min-height: 0;
}

.fill-workbench-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px 12px 14px;
}

.fill-slots-flow {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fill-skeleton-block {
  border: 1px solid #dfd4be;
  border-radius: 8px;
  background: #efeae0;
  overflow: hidden;
}

.fill-skeleton-header {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-bottom: 1px solid #e3d9c6;
  background: #e8e1d3;
  color: var(--game-muted, #7c6b55);
  font-size: 0.74rem;
  font-weight: 600;
  line-height: 1.35;
  user-select: none;
}

.fill-skeleton-header :deep(.game-icon) {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.fill-preview-header {
  justify-content: space-between;
  gap: 8px;
}

.fill-skeleton-header-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.fill-preview-copy {
  padding: 2px 8px;
  font-size: 0.72rem;
}

.fill-code-table {
  overflow-x: auto;
  padding: 6px 0;
  font-family: "JetBrains Mono", Consolas, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", monospace;
  font-size: var(--fill-code-font-size, 14px);
  line-height: var(--fill-code-line-height, 22px);
}

.fill-code-row {
  display: flex;
  align-items: baseline;
  min-width: max-content;
  padding-right: 12px;
}

.fill-line-no {
  flex: 0 0 3.2em;
  padding: 0 10px 0 6px;
  text-align: right;
  color: #9b8b70;
  font-size: 0.85em;
  user-select: none;
}

.fill-code-cell {
  flex: 1;
  white-space: pre;
  color: var(--game-ink, #513b28);
}

.fill-plain-pre {
  margin: 0 !important;
  padding: 8px 12px !important;
  border-radius: 0 !important;
  background: transparent !important;
  white-space: pre !important;
  overflow-x: auto;
  font-family: "JetBrains Mono", Consolas, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", monospace !important;
  font-size: var(--fill-code-font-size, 14px) !important;
  line-height: var(--fill-code-line-height, 22px) !important;
  color: var(--game-ink, #513b28);
}

.fill-slot-card {
  border: 1px solid #b9cebe;
  border-left: 4px solid var(--game-forest, #284b43);
  border-radius: 8px;
  background: var(--game-paper-raised, #fffaf0);
  overflow: hidden;
  transition: border-color 0.14s ease;
}

.fill-slot-card.is-focused {
  border-color: var(--game-forest, #284b43);
}

.fill-slot-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 5px 10px;
  border-bottom: 1px solid #e4dccb;
  background: #f4f7f1;
}

.fill-slot-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--game-forest, #284b43);
  font-size: 0.78rem;
  font-weight: 700;
  line-height: 1.35;
}

.fill-slot-badge :deep(.game-icon) {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

.fill-slot-indent-tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: #e6efe8;
  color: var(--game-forest, #284b43);
  font-size: 0.72rem;
  font-weight: 600;
  line-height: 1.45;
}

.fill-slot-status {
  margin-left: auto;
  font-size: 0.72rem;
  color: var(--game-muted, #7c6b55);
}

.fill-slot-editor-wrap {
  position: relative;
  background: var(--game-paper-raised, #fffaf0);
}

.fill-slot-monaco {
  width: 100%;
  min-height: 44px;
}

.fill-slot-placeholder {
  position: absolute;
  top: 8px;
  right: 12px;
  pointer-events: none;
  user-select: none;
  color: var(--game-muted, #7c6b55);
  opacity: 0.72;
  font-family: "JetBrains Mono", Consolas, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", monospace;
  font-size: var(--fill-code-font-size, 14px);
  line-height: var(--fill-code-line-height, 22px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fill-slot-fallback {
  display: block;
  width: 100%;
  min-height: 54px;
  padding: 8px 12px;
  border: 0 !important;
  border-radius: 0 !important;
  background: var(--game-paper-raised, #fffaf0);
  color: var(--game-ink, #513b28);
  font-family: "JetBrains Mono", Consolas, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", monospace;
  font-size: var(--fill-code-font-size, 14px);
  line-height: var(--fill-code-line-height, 22px);
  resize: vertical;
  tab-size: 4;
}

.fill-corrupted-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  margin-bottom: 10px;
  border: 1px solid #d9be95;
  border-radius: 8px;
  background: #fbf2e1;
  color: #6b4b1e;
}

.fill-corrupted-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 0.84rem;
  line-height: 1.55;
}

.fill-corrupted-head p {
  margin: 0;
}

.fill-corrupted-head :deep(.game-icon) {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  flex-shrink: 0;
  color: #9b6b23;
}

.fill-corrupted-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.fill-preview-block {
  background: var(--game-paper-raised, #fffaf0);
}

@media (pointer: coarse) {
  .fill-bar-btn {
    min-height: 36px;
    padding: 5px 11px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fill-slot-card {
    transition: none;
  }
}

:global(html[data-reduced-motion="true"]) .fill-slot-card {
  transition: none;
}
</style>
