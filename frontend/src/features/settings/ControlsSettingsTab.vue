<template>
  <div class="settings-tab-stack">
    <!-- 自动奔跑双卡片图形对照 + 步速键切换方式 -->
    <section class="settings-block" aria-labelledby="heading-auto-run">
      <div class="settings-switch-row">
        <label for="settings-auto-run" class="setting-copy">
          <strong id="heading-auto-run">自动奔跑</strong>
          <span class="setting-description">决定按键移动的默认步速；点击道路自动赶路时始终保持加速。</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-auto-run"
            v-model="preferences.autoRun"
            type="checkbox"
            role="switch"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <div class="run-mode-grid" role="radiogroup" aria-label="移动步速">
        <button
          type="button"
          class="run-mode-card"
          :class="{ 'is-selected': preferences.autoRun }"
          role="radio"
          :aria-checked="preferences.autoRun"
          :tabindex="preferences.autoRun ? 0 : -1"
          @keydown="onModeKeydown($event, 0)"
          @click="preferences.autoRun = true"
        >
          <div class="run-mode-top">
            <span class="run-illustration" aria-hidden="true">
              <svg viewBox="0 0 64 44" fill="none">
                <rect width="64" height="44" rx="8" fill="#edf3e6" />
                <g stroke="#87a683" stroke-width="2" stroke-linecap="round">
                  <line x1="8" y1="15" x2="18" y2="15" />
                  <line x1="6" y1="22" x2="15" y2="22" />
                  <line x1="10" y1="29" x2="18" y2="29" />
                </g>
                <circle cx="40" cy="12" r="4.5" fill="#284b43" />
                <path
                  d="M37 18 L43 22 L49 18 M39 20 L35 29 L28 34 M40 25 L47 30 L52 36"
                  stroke="#284b43"
                  stroke-width="2.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <div class="run-mode-title">
              <strong>默认奔跑</strong>
              <span class="run-badge">推荐</span>
            </div>
            <span v-if="preferences.autoRun" class="run-check" aria-hidden="true">
              <GameIcon name="check" />
            </span>
          </div>
          <ul class="run-formula-list">
            <li>
              <KeyCap size="sm" :label="moveKeysSummary" />
              <span>默认<strong>奔跑</strong></span>
            </li>
            <li>
              <span>{{ paceVerb }}</span>
              <KeyCap size="sm" action="move.pace" />
              <span>{{ studentPrefs.paceMode === "toggle" ? "切换" : "临时" }}<strong>慢步</strong></span>
            </li>
          </ul>
        </button>

        <button
          type="button"
          class="run-mode-card"
          :class="{ 'is-selected': !preferences.autoRun }"
          role="radio"
          :aria-checked="!preferences.autoRun"
          :tabindex="!preferences.autoRun ? 0 : -1"
          @keydown="onModeKeydown($event, 1)"
          @click="preferences.autoRun = false"
        >
          <div class="run-mode-top">
            <span class="run-illustration" aria-hidden="true">
              <svg viewBox="0 0 64 44" fill="none">
                <rect width="64" height="44" rx="8" fill="#f6efe0" />
                <circle cx="33" cy="12" r="4.5" fill="#5e513e" />
                <path
                  d="M33 17 V27 M33 20 L27 25 M33 20 L39 24 M33 27 L28 36 M33 27 L38 36"
                  stroke="#5e513e"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                <circle cx="19" cy="36" r="1.4" fill="#b3a182" />
                <circle cx="13" cy="36" r="1.2" fill="#cbbba0" />
              </svg>
            </span>
            <div class="run-mode-title">
              <strong>默认慢步</strong>
              <span class="run-badge is-soft">悠闲</span>
            </div>
            <span v-if="!preferences.autoRun" class="run-check" aria-hidden="true">
              <GameIcon name="check" />
            </span>
          </div>
          <ul class="run-formula-list">
            <li>
              <KeyCap size="sm" :label="moveKeysSummary" />
              <span>默认<strong>慢步</strong></span>
            </li>
            <li>
              <span>{{ paceVerb }}</span>
              <KeyCap size="sm" action="move.pace" />
              <span>{{ studentPrefs.paceMode === "toggle" ? "切换" : "加速" }}<strong>奔跑</strong></span>
            </li>
          </ul>
        </button>
      </div>

      <!-- 步速键切换方式 -->
      <div class="pace-mode-bar">
        <div class="pace-mode-copy">
          <strong id="heading-pace-mode">步速键切换方式</strong>
          <span class="setting-description">选择步速键的触发手感，立即生效。</span>
        </div>
        <div
          class="pace-mode-segment"
          role="radiogroup"
          aria-labelledby="heading-pace-mode"
        >
          <button
            type="button"
            class="pace-mode-option"
            :class="{ 'is-active': studentPrefs.paceMode === 'hold' }"
            role="radio"
            :aria-checked="studentPrefs.paceMode === 'hold'"
            :tabindex="studentPrefs.paceMode === 'hold' ? 0 : -1"
            data-pace-mode="hold"
            @keydown="onPaceModeKeydown($event, 0)"
            @click="studentPrefs.setPaceMode('hold')"
          >
            按住切换（默认）
          </button>
          <button
            type="button"
            class="pace-mode-option"
            :class="{ 'is-active': studentPrefs.paceMode === 'toggle' }"
            role="radio"
            :aria-checked="studentPrefs.paceMode === 'toggle'"
            :tabindex="studentPrefs.paceMode === 'toggle' ? 0 : -1"
            data-pace-mode="toggle"
            @keydown="onPaceModeKeydown($event, 1)"
            @click="studentPrefs.setPaceMode('toggle')"
          >
            按一下切换（适合不想长按）
          </button>
        </div>
      </div>
    </section>

    <!-- 交互式按键绑定表 + 鼠标左键寻路说明 -->
    <section
      class="settings-block settings-block--divider controls-bindings"
      aria-labelledby="heading-keybindings"
    >
      <div class="keybind-head">
        <div>
          <h4 id="heading-keybindings">按键绑定</h4>
          <p class="setting-description">
            点击任意键帽即可重新录制；在备选槽或可选主键槽按 Backspace 可清空。
          </p>
        </div>
        <button
          type="button"
          class="keybind-reset-all"
          :disabled="!canResetAll"
          @click="confirmResetAll = true"
        >
          <GameIcon name="reset" />
          <span>恢复全部默认</span>
        </button>
      </div>

      <!-- 内联二次确认条（不弹 window.confirm） -->
      <div
        v-if="confirmResetAll"
        class="keybind-confirm-bar"
        role="region"
        aria-label="确认恢复全部默认按键"
      >
        <span>确定要将所有自定义按键恢复为默认配置吗？</span>
        <div class="keybind-confirm-actions">
          <button
            type="button"
            class="keybind-confirm-yes"
            @click="applyResetAll"
          >
            确认恢复
          </button>
          <button
            type="button"
            class="keybind-confirm-no"
            @click="confirmResetAll = false"
          >
            取消
          </button>
        </div>
      </div>

      <!-- 按键录制表（录制时挂 data-escape-layer 拦截 Esc 不关闭设置面板） -->
      <div
        class="keybind-table"
        :class="{ 'is-recording-active': Boolean(recording) }"
        :data-escape-layer="recording ? 'true' : undefined"
      >
        <div class="keybind-table-head" aria-hidden="true">
          <span>功能</span>
          <span class="keybind-col-center">主键</span>
          <span class="keybind-col-center">备选键</span>
          <span class="keybind-col-center">还原</span>
        </div>

        <ul class="keybind-list">
          <li
            v-for="item in rebindableActions"
            :key="item.id"
            class="keybind-row"
            :class="{
              'is-dimmed': Boolean(recording) && recording?.actionId !== item.id,
              'is-active-row': recording?.actionId === item.id,
            }"
            :data-action="item.id"
          >
            <div class="keybind-action-copy">
              <strong>{{ item.label }}</strong>
              <span class="keybind-action-desc">{{ item.description }}</span>
              <span
                v-if="rowError?.actionId === item.id"
                class="keybind-row-error"
                role="alert"
              >
                {{ rowError.message }}
              </span>
            </div>

            <div class="keybind-slot-cell">
              <button
                type="button"
                class="keybind-slot-btn"
                :class="{
                  'is-recording': isRecording(item.id, 'primary'),
                  'is-shaking': isShaking(item.id, 'primary'),
                }"
                :aria-label="`${item.label}主键：${slotDisplay(item.id, 'primary')}，点击修改`"
                :aria-pressed="isRecording(item.id, 'primary')"
                :data-slot="'primary'"
                @click="toggleRecording(item.id, 'primary')"
              >
                <span v-if="isRecording(item.id, 'primary')" class="keybind-recording-prompt">
                  <strong>按下新键…</strong>
                  <small>Esc 取消</small>
                </span>
                <KeyCap
                  v-else
                  size="md"
                  :label="slotDisplay(item.id, 'primary')"
                  empty-fallback="未设置"
                />
              </button>
            </div>

            <div class="keybind-slot-cell">
              <button
                type="button"
                class="keybind-slot-btn"
                :class="{
                  'is-recording': isRecording(item.id, 'secondary'),
                  'is-shaking': isShaking(item.id, 'secondary'),
                }"
                :aria-label="`${item.label}备选键：${slotDisplay(item.id, 'secondary')}，点击修改`"
                :aria-pressed="isRecording(item.id, 'secondary')"
                :data-slot="'secondary'"
                @click="toggleRecording(item.id, 'secondary')"
              >
                <span v-if="isRecording(item.id, 'secondary')" class="keybind-recording-prompt">
                  <strong>按下新键…</strong>
                  <small>Esc 取消</small>
                </span>
                <KeyCap
                  v-else
                  size="md"
                  :label="slotDisplay(item.id, 'secondary')"
                  empty-fallback="未设置"
                />
              </button>
            </div>

            <div class="keybind-reset-cell">
              <button
                type="button"
                class="keybind-reset-row"
                :class="{ 'is-modified': isModified(item.id) }"
                :disabled="!isModified(item.id)"
                :aria-label="`恢复「${item.label}」默认按键`"
                :title="`恢复「${item.label}」默认按键`"
                @click="resetRow(item.id)"
              >
                <GameIcon name="reset" />
              </button>
            </div>
          </li>

          <!-- 系统固定只读项 -->
          <li
            class="keybind-row is-readonly"
            :class="{ 'is-dimmed': Boolean(recording) }"
            data-action="system.back"
          >
            <div class="keybind-action-copy">
              <strong>{{ fixedBackAction.label }}</strong>
              <span class="keybind-action-desc">{{ fixedBackAction.description }}</span>
            </div>
            <div class="keybind-slot-cell">
              <KeyCap action="system.back" size="md" />
            </div>
            <div class="keybind-slot-cell">
              <span class="keybind-dash" aria-hidden="true">—</span>
            </div>
            <div class="keybind-reset-cell">
              <span class="keybind-fixed-badge">固定</span>
            </div>
          </li>
        </ul>
      </div>

      <!-- 冲突互换 5 秒撤销条 -->
      <div
        v-if="undoBanner"
        class="keybind-undo-bar"
        role="status"
        aria-live="polite"
      >
        <span>已与『{{ undoBanner.swappedLabel }}』互换按键</span>
        <button type="button" class="keybind-undo-btn" @click="undoSwap">
          撤销
        </button>
      </div>

      <!-- 鼠标左键寻路说明 -->
      <div class="mouse-guide-card">
        <svg class="mouse-svg" viewBox="0 0 42 52" fill="none" aria-hidden="true">
          <rect
            x="6"
            y="4"
            width="30"
            height="44"
            rx="15"
            fill="#fffdf8"
            stroke="#bfa982"
            stroke-width="1.8"
          />
          <path d="M21 4 V22 M6 22 H36" stroke="#cbb99a" stroke-width="1.4" />
          <path
            d="M7.2 21 V18 A13.8 13.8 0 0 1 20.2 5.2 V21 Z"
            fill="#284b43"
            opacity="0.88"
          />
          <rect x="19.2" y="10.5" width="3.6" height="7" rx="1.8" fill="#e6be76" />
        </svg>
        <div class="mouse-guide-copy">
          <strong>左键点击道路自动寻路</strong>
          <small>点击道路、地标或人物即可自动规划路线前往；打开学习内容或对话时，角色会自动暂停移动。</small>
        </div>
      </div>
    </section>

    <!-- 新手引导管理 -->
    <section
      class="settings-block settings-block--divider tutorial-settings-section"
      aria-labelledby="heading-tutorial-guide"
    >
      <div class="keybind-head">
        <div>
          <h4 id="heading-tutorial-guide">新手引导</h4>
          <p class="setting-description">
            控制小镇与学习工作区中的操作提示，也可随时重置或重看。
          </p>
        </div>
        <button
          type="button"
          class="keybind-reset-all tutorial-reset-all-btn"
          @click="resetAllTutorials"
        >
          <GameIcon name="reset" />
          <span>重置全部引导</span>
        </button>
      </div>

      <div class="settings-switch-row">
        <label for="settings-tutorials-muted" class="setting-copy">
          <strong>不再显示新手引导</strong>
          <span class="setting-description">开启后跳过所有未看提示，之后仍可随时重置或重看单个场景。</span>
        </label>
        <span class="game-switch">
          <input
            id="settings-tutorials-muted"
            :checked="studentPrefs.tutorialsMuted"
            type="checkbox"
            role="switch"
            @change="onToggleTutorialsMuted"
          />
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>

      <p
        v-if="tutorialStatusNote"
        class="tutorial-settings-status"
        role="status"
        aria-live="polite"
      >
        {{ tutorialStatusNote }}
      </p>

      <details class="tutorial-modules-details">
        <summary class="tutorial-modules-summary">
          <span class="tutorial-modules-summary-title">按场景管理与重看</span>
          <span class="tutorial-modules-summary-meta">
            <span>{{ seenTutorialCount }} / {{ TUTORIAL_MODULES.length }} 已看</span>
            <GameIcon name="chevronDown" class="tutorial-details-chevron" />
          </span>
        </summary>
        <ul class="tutorial-modules-list">
          <li
            v-for="mod in TUTORIAL_MODULES"
            :key="mod.id"
            class="tutorial-module-row"
            :data-tutorial-row="mod.id"
          >
            <div class="tutorial-module-info">
              <strong>{{ mod.title }}</strong>
              <span
                class="tutorial-module-state"
                :class="tutorialStatusClass(mod.id)"
              >
                {{ tutorialStatusText(mod.id) }}
              </span>
            </div>
            <div class="tutorial-module-actions">
              <button
                v-if="mod.replayableInWorld"
                type="button"
                class="tutorial-action-replay"
                @click="replayTutorialInWorld(mod.id)"
              >
                立即重看
              </button>
              <button
                type="button"
                class="tutorial-action-reset"
                :disabled="!tutorialGuide.getModuleStatus(mod.id).seen"
                @click="resetSingleTutorial(mod.id)"
              >
                重置
              </button>
            </div>
          </li>
        </ul>
      </details>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import {
  ACTION_DEFINITIONS,
  ACTION_REGISTRY,
  formatKeyCode,
  getActionPrimaryLabel,
  hasCustomKeybindings,
  isActionBindingDefault,
  rebindAction,
  tryResetActionBinding,
  resetAllBindings,
  type FixedActionDefinition,
  type KeybindingConfig,
  type KeybindingSlot,
  type PaceMode,
  type RebindableActionDefinition,
  type RebindableActionId,
} from "../../../../shared/input/actions";
import GameIcon from "../../shared/GameIcon.vue";
import KeyCap from "../../shared/KeyCap.vue";
import { useSession } from "../../shared/session";
import { useStudentPreferences } from "../../shared/studentPreferences";
import {
  TUTORIAL_MODULES,
  useTutorialGuide,
  type TutorialModuleId,
} from "../../shared/tutorialGuide";
import { useUiPreferences } from "../../shared/uiPreferences";
import { handleRadioGroupKeydown } from "./radioKeyNav";

const preferences = useUiPreferences();
const studentPrefs = useStudentPreferences();
const tutorialGuide = useTutorialGuide();
const session = useSession();

const rebindableActions = ACTION_DEFINITIONS.filter(
  (item): item is RebindableActionDefinition => !item.readonly,
);
const fixedBackAction = ACTION_REGISTRY["system.back"] as FixedActionDefinition;

const recording = ref<{
  actionId: RebindableActionId;
  slot: KeybindingSlot;
} | null>(null);
const rowError = ref<{ actionId: RebindableActionId; message: string } | null>(
  null,
);
const shakeTarget = ref<{
  actionId: RebindableActionId;
  slot: KeybindingSlot;
} | null>(null);
const undoBanner = ref<{
  swappedLabel: string;
  previousConfig: KeybindingConfig;
} | null>(null);
const confirmResetAll = ref(false);
const tutorialStatusNote = ref("");

let shakeTimer: ReturnType<typeof setTimeout> | undefined;
let errorTimer: ReturnType<typeof setTimeout> | undefined;
let undoTimer: ReturnType<typeof setTimeout> | undefined;
let tutorialNoteTimer: ReturnType<typeof setTimeout> | undefined;

function isTutorialSeenCurrent(moduleId: TutorialModuleId): boolean {
  const status = tutorialGuide.getModuleStatus(moduleId);
  return status.seenVersion >= status.currentVersion;
}

const seenTutorialCount = computed(
  () =>
    TUTORIAL_MODULES.filter((mod) => isTutorialSeenCurrent(mod.id))
      .length,
);

function setTutorialNote(message: string) {
  tutorialStatusNote.value = message;
  if (tutorialNoteTimer) clearTimeout(tutorialNoteTimer);
  tutorialNoteTimer = setTimeout(() => {
    tutorialStatusNote.value = "";
  }, 4000);
}

function tutorialStatusText(moduleId: TutorialModuleId): string {
  return isTutorialSeenCurrent(moduleId) ? "已看" : "未看";
}

function tutorialStatusClass(moduleId: TutorialModuleId): string {
  return isTutorialSeenCurrent(moduleId) ? "is-seen" : "is-unseen";
}

function onToggleTutorialsMuted(event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  void studentPrefs.setTutorialsMuted(checked);
  setTutorialNote(
    checked ? "已关闭后续新手引导提示。" : "已重新开启新手引导提示。",
  );
}

async function resetAllTutorials() {
  setTutorialNote("已重置全部引导记录，再次进入对应场景时会重新提示。");
  await tutorialGuide.resetAll();
}

async function resetSingleTutorial(moduleId: TutorialModuleId) {
  const mod = TUTORIAL_MODULES.find((item) => item.id === moduleId);
  setTutorialNote(`已重置「${mod?.title ?? moduleId}」，下次进入对应场景时会再次提示。`);
  await tutorialGuide.resetModule(moduleId);
}

function replayTutorialInWorld(moduleId: TutorialModuleId) {
  tutorialGuide.requestReplay(moduleId);
  session.open(null);
}

const paceVerb = computed(() =>
  studentPrefs.paceMode === "toggle" ? "按一下" : "按住",
);

const moveKeysSummary = computed(() => {
  const labels = (
    ["move.up", "move.left", "move.down", "move.right"] as const
  ).map((id) => getActionPrimaryLabel(studentPrefs.resolvedKeybindings, id, "?"));
  return labels.every((label) => label.length === 1)
    ? labels.join("")
    : labels.join("/");
});

const canResetAll = computed(() =>
  hasCustomKeybindings(studentPrefs.keybindings),
);

function onModeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown(event, [true, false], index, (value) => {
    preferences.autoRun = value;
  });
}

function onPaceModeKeydown(event: KeyboardEvent, index: number) {
  void handleRadioGroupKeydown<PaceMode>(
    event,
    ["hold", "toggle"],
    index,
    (value) => {
      studentPrefs.setPaceMode(value);
    },
  );
}

function slotDisplay(actionId: RebindableActionId, slot: KeybindingSlot): string {
  const code = studentPrefs.resolvedKeybindings[actionId][slot];
  return formatKeyCode(code);
}

function isModified(actionId: RebindableActionId): boolean {
  return !isActionBindingDefault(studentPrefs.resolvedKeybindings, actionId);
}

function isRecording(actionId: RebindableActionId, slot: KeybindingSlot): boolean {
  return (
    recording.value?.actionId === actionId && recording.value?.slot === slot
  );
}

function isShaking(actionId: RebindableActionId, slot: KeybindingSlot): boolean {
  return (
    shakeTarget.value?.actionId === actionId && shakeTarget.value?.slot === slot
  );
}

function showRowError(
  actionId: RebindableActionId,
  slot: KeybindingSlot,
  message: string,
) {
  rowError.value = { actionId, message };
  shakeTarget.value = { actionId, slot };
  if (shakeTimer) clearTimeout(shakeTimer);
  shakeTimer = setTimeout(() => {
    shakeTarget.value = null;
  }, 380);
  if (errorTimer) clearTimeout(errorTimer);
  errorTimer = setTimeout(() => {
    if (rowError.value?.actionId === actionId) {
      rowError.value = null;
    }
  }, 3200);
}

function showUndoBanner(swappedLabel: string, previousConfig: KeybindingConfig) {
  undoBanner.value = { swappedLabel, previousConfig };
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoBanner.value = null;
  }, 5000);
}

function clearUndoBanner() {
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = undefined;
  undoBanner.value = null;
}

function cloneConfig(config: KeybindingConfig): KeybindingConfig {
  const bindings: KeybindingConfig["bindings"] = {};
  for (const [key, value] of Object.entries(config.bindings)) {
    if (value) {
      bindings[key as RebindableActionId] = {
        primary: value.primary,
        secondary: value.secondary,
      };
    }
  }
  return {
    schema: 1,
    bindings,
    pace_mode: config.pace_mode,
  };
}

function stopRecording() {
  if (recording.value !== null) {
    recording.value = null;
    window.removeEventListener("keydown", onRecordKeydown, true);
  }
}

function toggleRecording(actionId: RebindableActionId, slot: KeybindingSlot) {
  confirmResetAll.value = false;
  if (isRecording(actionId, slot)) {
    stopRecording();
    return;
  }
  rowError.value = null;
  const hadRecording = recording.value !== null;
  recording.value = { actionId, slot };
  if (!hadRecording) {
    window.addEventListener("keydown", onRecordKeydown, true);
  }
}

function onRecordKeydown(event: KeyboardEvent) {
  const active = recording.value;
  if (!active) return;
  if (event.isComposing || event.key === "Process") return;

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  if (event.code === "Escape" || event.key === "Escape") {
    stopRecording();
    return;
  }

  const previousConfig = cloneConfig(studentPrefs.keybindings);

  if (event.code === "Backspace" || event.key === "Backspace") {
    const clearResult = rebindAction(
      previousConfig,
      active.actionId,
      active.slot,
      null,
    );
    if (!clearResult.ok) {
      showRowError(active.actionId, active.slot, "该功能需要保留主键，无法清空");
      return;
    }
    studentPrefs.updateKeybindings(clearResult.config);
    rowError.value = null;
    clearUndoBanner();
    stopRecording();
    return;
  }

  const result = rebindAction(
    previousConfig,
    active.actionId,
    active.slot,
    event.code,
  );
  if (!result.ok) {
    if (result.reason === "forbidden") {
      showRowError(active.actionId, active.slot, "该键为系统保留");
    } else if (result.reason === "conflict_primary_required") {
      const targetName = result.conflictWith?.label ?? "其他功能";
      showRowError(
        active.actionId,
        active.slot,
        `「${targetName}」需保留主键，请先调整该功能`,
      );
    } else {
      showRowError(active.actionId, active.slot, "无法绑定该按键");
    }
    return;
  }

  studentPrefs.updateKeybindings(result.config);
  rowError.value = null;
  stopRecording();

  if (result.swappedWith) {
    showUndoBanner(result.swappedWith.label, previousConfig);
  } else {
    clearUndoBanner();
  }
}

function undoSwap() {
  if (!undoBanner.value) return;
  studentPrefs.updateKeybindings(undoBanner.value.previousConfig);
  clearUndoBanner();
}

function resetRow(actionId: RebindableActionId) {
  stopRecording();
  confirmResetAll.value = false;
  clearUndoBanner();
  const result = tryResetActionBinding(studentPrefs.keybindings, actionId);
  if (!result.ok) {
    const targetName = result.conflictWith?.label ?? "其他功能";
    showRowError(
      actionId,
      "primary",
      `「${targetName}」需保留主键，无法自动恢复该行默认键位`,
    );
    return;
  }
  rowError.value = null;
  studentPrefs.updateKeybindings(result.config);
}

function applyResetAll() {
  stopRecording();
  confirmResetAll.value = false;
  clearUndoBanner();
  rowError.value = null;
  studentPrefs.updateKeybindings(resetAllBindings(studentPrefs.keybindings));
}

onBeforeUnmount(() => {
  stopRecording();
  if (shakeTimer) clearTimeout(shakeTimer);
  if (errorTimer) clearTimeout(errorTimer);
  if (undoTimer) clearTimeout(undoTimer);
  if (tutorialNoteTimer) clearTimeout(tutorialNoteTimer);
});
</script>

<style scoped>
.settings-tab-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.settings-block--divider {
  padding-top: 18px;
  border-top: 1px solid #e3d6be;
}

.settings-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  cursor: pointer;
}

.setting-copy > strong {
  color: var(--game-forest);
  font-size: 0.9375rem;
  font-weight: 700;
}

.setting-description {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.5;
}

/* 自动奔跑双卡片对照 */
.run-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.run-mode-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 1.5px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  color: var(--game-ink);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.run-mode-card:hover:not(.is-selected) {
  border-color: #bfa982;
  background: #fffdf7;
}

.run-mode-card.is-selected {
  border-color: var(--game-forest);
  background: #eaf1e3;
}

.run-mode-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.run-illustration {
  width: 60px;
  flex-shrink: 0;
  line-height: 0;
}

.run-illustration svg {
  display: block;
  width: 100%;
  height: auto;
}

.run-mode-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.run-mode-title strong {
  color: var(--game-forest);
  font-size: var(--game-body-size);
  font-weight: 700;
}

.run-badge {
  padding: 1px 7px;
  border-radius: 999px;
  background: #d8e7cb;
  color: var(--game-forest);
  font-size: 0.75rem;
  font-weight: 600;
}

.run-badge.is-soft {
  background: #efe6d2;
  color: #776348;
}

.run-check {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--game-forest);
  color: #fff8e8;
}

.run-check > .game-icon {
  width: 13px;
  height: 13px;
}

.run-formula-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 10px 0 0;
  border-top: 1px solid #e5d8c0;
  list-style: none;
  font-size: var(--game-label-size);
  color: var(--game-muted);
}

.run-mode-card.is-selected .run-formula-list {
  border-top-color: #c7d5ba;
}

.run-formula-list li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.run-formula-list strong {
  color: var(--game-forest);
  font-weight: 700;
}

/* 步速键切换方式 */
.pace-mode-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 12px 14px;
  border: 1px solid #e3d6be;
  border-radius: var(--game-radius);
  background: #f8f2e5;
}

.pace-mode-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pace-mode-copy strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.pace-mode-segment {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 3px;
  border: 1px solid #d7c7aa;
  border-radius: var(--game-control-radius);
  background: #efe6d4;
}

.pace-mode-option {
  padding: 6px 11px;
  border: 1px solid transparent;
  border-radius: calc(var(--game-control-radius) - 2px);
  background: transparent;
  color: #5c513e;
  font-size: var(--game-caption-size);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}

.pace-mode-option:hover:not(.is-active) {
  background: #f8f2e6;
  color: var(--game-forest);
}

.pace-mode-option.is-active {
  border-color: #b7c8a8;
  background: #fffdf8;
  color: var(--game-forest);
  box-shadow: 0 1px 2px rgba(40, 75, 67, 0.08);
}

/* 交互式按键绑定表 */
.keybind-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
}

.keybind-head h4 {
  margin: 0 0 3px;
  color: var(--game-forest);
  font-size: 0.9375rem;
  font-weight: 700;
}

.keybind-reset-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid #cfc0a2;
  border-radius: var(--game-control-radius);
  background: #fffdf8;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.keybind-reset-all:hover:not(:disabled) {
  border-color: var(--game-forest);
  background: #eef4e8;
}

.keybind-reset-all:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.keybind-reset-all > .game-icon {
  width: 14px;
  height: 14px;
}

.keybind-confirm-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 10px 14px;
  border: 1px solid #d4b077;
  border-radius: var(--game-control-radius);
  background: #fdf4e1;
  color: #5d431e;
  font-size: var(--game-label-size);
}

.keybind-confirm-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.keybind-confirm-yes,
.keybind-confirm-no {
  padding: 5px 12px;
  border-radius: var(--game-control-radius);
  font-size: var(--game-caption-size);
  font-weight: 700;
  cursor: pointer;
}

.keybind-confirm-yes {
  border: 1px solid var(--game-forest);
  background: var(--game-forest);
  color: #fff8e8;
}

.keybind-confirm-no {
  border: 1px solid #cfbda0;
  background: #fffdf8;
  color: #5c513e;
}

.keybind-table {
  display: flex;
  flex-direction: column;
  border: 1px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: #f5eee0;
  overflow: hidden;
}

.keybind-table-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 112px 112px 54px;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid #e3d6be;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.keybind-col-center {
  text-align: center;
}

.keybind-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.keybind-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 112px 112px 54px;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  background: var(--game-paper-raised);
  border-bottom: 1px solid #ebe1ce;
  transition:
    opacity 0.15s ease,
    background-color 0.15s ease;
}

.keybind-row:last-child {
  border-bottom: none;
}

.keybind-row.is-dimmed {
  opacity: 0.45;
}

.keybind-row.is-active-row {
  background: #f1f6ec;
}

.keybind-row.is-readonly {
  background: #f7f1e4;
}

.keybind-action-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.keybind-action-copy > strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.keybind-action-desc {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.4;
}

.keybind-row-error {
  margin-top: 2px;
  color: #b43c2c;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.keybind-slot-cell,
.keybind-reset-cell {
  display: flex;
  align-items: center;
  justify-content: center;
}

.keybind-slot-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 92px;
  min-height: 36px;
  padding: 2px 6px;
  border: 1.5px solid transparent;
  border-radius: 9px;
  background: transparent;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.keybind-slot-btn:hover {
  border-color: #cbb998;
  background: #faf3e4;
}

.keybind-slot-btn.is-recording {
  border-color: var(--game-forest);
  background: #e4efe0;
  box-shadow: 0 0 0 2px rgba(40, 75, 67, 0.16);
}

.keybind-recording-prompt {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  line-height: 1.2;
}

.keybind-recording-prompt > strong {
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.keybind-recording-prompt > small {
  color: var(--game-muted);
  font-size: 0.6875rem;
}

.keybind-slot-btn.is-shaking {
  animation: keycap-shake 0.34s ease;
}

@keyframes keycap-shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20% {
    transform: translateX(-4px);
  }
  45% {
    transform: translateX(4px);
  }
  70% {
    transform: translateX(-3px);
  }
  90% {
    transform: translateX(2px);
  }
}

.keybind-reset-row {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid transparent;
  border-radius: var(--game-control-radius);
  background: transparent;
  color: #a59882;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.keybind-reset-row:disabled {
  opacity: 0.35;
  cursor: default;
}

.keybind-reset-row.is-modified {
  border-color: #c5d4b7;
  background: #eef4e8;
  color: var(--game-forest);
}

.keybind-reset-row.is-modified:hover {
  border-color: var(--game-forest);
  background: #dfebd5;
}

.keybind-reset-row > .game-icon {
  width: 14px;
  height: 14px;
}

.keybind-dash {
  color: #a79a84;
  font-size: var(--game-label-size);
}

.keybind-fixed-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: #eae0cd;
  color: #776852;
  font-size: 0.75rem;
  font-weight: 600;
}

/* 冲突互换 5 秒撤销条 */
.keybind-undo-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid #b8cca9;
  border-radius: var(--game-control-radius);
  background: #eaf2e3;
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 600;
}

.keybind-undo-btn {
  padding: 4px 12px;
  border: 1px solid var(--game-forest);
  border-radius: var(--game-control-radius);
  background: #fffdf8;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 700;
  cursor: pointer;
}

.keybind-undo-btn:hover {
  background: var(--game-forest);
  color: #fff8e8;
}

/* 鼠标寻路说明 */
.mouse-guide-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 16px;
  border: 1px solid #e3d6be;
  border-radius: var(--game-radius);
  background: #f5eee0;
}

.mouse-svg {
  width: 32px;
  height: 40px;
  flex-shrink: 0;
}

.mouse-guide-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mouse-guide-copy strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
}

.mouse-guide-copy small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

/* 新手引导管理区块 */
.tutorial-settings-status {
  margin: 0;
  padding: 8px 12px;
  border: 1px solid #b8cca9;
  border-radius: var(--game-control-radius);
  background: #eaf2e3;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.tutorial-modules-details {
  border: 1px solid #dfd2b9;
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  overflow: hidden;
}

.tutorial-modules-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 40px;
  padding: 8px 14px;
  background: #f6efe1;
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 700;
  cursor: pointer;
  list-style: none;
}

.tutorial-modules-summary::-webkit-details-marker {
  display: none;
}

.tutorial-modules-summary:hover {
  background: #f0e7d4;
}

.tutorial-modules-summary-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.tutorial-details-chevron {
  width: 15px;
  height: 15px;
  transition: transform 0.16s ease;
}

.tutorial-modules-details[open] .tutorial-details-chevron {
  transform: rotate(180deg);
}

.tutorial-modules-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid #e5d8c0;
}

.tutorial-module-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 9px 14px;
  border-bottom: 1px solid #ece2cf;
}

.tutorial-module-row:last-child {
  border-bottom: none;
}

.tutorial-module-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.tutorial-module-info > strong {
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-weight: 600;
}

.tutorial-module-state {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.tutorial-module-state.is-seen {
  background: #e6efe0;
  color: var(--game-forest);
}

.tutorial-module-state.is-unseen {
  background: #efe6d4;
  color: #776449;
}

.tutorial-module-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.tutorial-action-replay,
.tutorial-action-reset {
  min-height: 28px;
  padding: 3px 10px;
  border-radius: 6px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  cursor: pointer;
}

.tutorial-action-replay {
  border: 1px solid var(--game-forest);
  background: var(--game-forest);
  color: #fff6e2;
}

.tutorial-action-replay:hover {
  background: #335c52;
}

.tutorial-action-reset {
  border: 1px solid #cfc0a2;
  background: #fffdf8;
  color: #5c513e;
}

.tutorial-action-reset:hover:not(:disabled) {
  border-color: var(--game-forest);
  color: var(--game-forest);
}

.tutorial-action-reset:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .run-mode-grid {
    grid-template-columns: 1fr;
  }

  .keybind-table-head {
    display: none;
  }

  .keybind-row {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 8px;
  }

  .keybind-action-copy {
    grid-column: 1 / -1;
  }

  .keybind-slot-cell {
    justify-content: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .run-mode-card,
  .pace-mode-option,
  .keybind-row,
  .keybind-slot-btn,
  .keybind-reset-row {
    transition: none;
  }

  .keybind-slot-btn.is-shaking {
    animation: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .game-workspace .run-mode-card,
html[data-reduced-motion="true"] .game-workspace .keybind-row,
html[data-reduced-motion="true"] .game-workspace .keybind-slot-btn {
  transition: none;
  animation: none;
}
</style>
