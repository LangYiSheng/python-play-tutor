/**
 * Unified input action registry and keybinding pure logic (zero DOM dependency).
 */

export type RebindableActionId =
  | "move.up"
  | "move.down"
  | "move.left"
  | "move.right"
  | "move.pace"
  | "interact"
  | "journal"
  | "map"
  | "materials"
  | "class";

export type FixedActionId = "system.back";
export type ActionId = RebindableActionId | FixedActionId;
export type KeybindingSlot = "primary" | "secondary";
export type PaceMode = "hold" | "toggle";
export type ActionGroup = "movement" | "interaction" | "shortcut" | "system";

export interface ActionBinding {
  primary: string | null;
  secondary: string | null;
}

export type ResolvedKeybindings = Record<RebindableActionId, ActionBinding>;

export interface KeybindingConfig {
  schema: 1;
  bindings: Partial<Record<RebindableActionId, ActionBinding>>;
  pace_mode: PaceMode;
}

export interface RebindableActionDefinition {
  id: RebindableActionId;
  label: string;
  description: string;
  group: Exclude<ActionGroup, "system">;
  defaultPrimary: string | null;
  defaultSecondary: string | null;
  allowEmptyPrimary: boolean;
  readonly: false;
}

export interface FixedActionDefinition {
  id: FixedActionId;
  label: string;
  description: string;
  group: "system";
  fixedCode: string;
  readonly: true;
}

export type ActionDefinition = RebindableActionDefinition | FixedActionDefinition;

export interface SwapInfo {
  actionId: RebindableActionId;
  label: string;
  slot: KeybindingSlot;
}

export type RebindFailureReason =
  | "forbidden"
  | "primary_required"
  | "conflict_primary_required";

export type RebindResult =
  | {
      ok: true;
      config: KeybindingConfig;
      swappedWith?: SwapInfo;
    }
  | {
      ok: false;
      reason: RebindFailureReason;
      conflictWith?: SwapInfo;
    };

export const REBINDABLE_ACTION_IDS: readonly RebindableActionId[] = [
  "move.up",
  "move.down",
  "move.left",
  "move.right",
  "move.pace",
  "interact",
  "journal",
  "map",
  "materials",
  "class",
] as const;

export const ACTION_DEFINITIONS: readonly ActionDefinition[] = [
  {
    id: "move.up",
    label: "向上移动",
    description: "控制角色向北行走",
    group: "movement",
    defaultPrimary: "KeyW",
    defaultSecondary: "ArrowUp",
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "move.down",
    label: "向下移动",
    description: "控制角色向南行走",
    group: "movement",
    defaultPrimary: "KeyS",
    defaultSecondary: "ArrowDown",
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "move.left",
    label: "向左移动",
    description: "控制角色向西行走",
    group: "movement",
    defaultPrimary: "KeyA",
    defaultSecondary: "ArrowLeft",
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "move.right",
    label: "向右移动",
    description: "控制角色向东行走",
    group: "movement",
    defaultPrimary: "KeyD",
    defaultSecondary: "ArrowRight",
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "move.pace",
    label: "奔跑 / 慢步",
    description: "按住或点按切换步行与奔跑速度",
    group: "movement",
    defaultPrimary: "ShiftLeft",
    defaultSecondary: "ShiftRight",
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "interact",
    label: "互动 / 对话",
    description: "与人物交谈、进入建筑或推进对白",
    group: "interaction",
    defaultPrimary: "KeyE",
    defaultSecondary: null,
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "journal",
    label: "任务日志",
    description: "随时查看和追踪当前章节任务",
    group: "shortcut",
    defaultPrimary: "KeyJ",
    defaultSecondary: null,
    allowEmptyPrimary: false,
    readonly: false,
  },
  {
    id: "map",
    label: "小镇地图",
    description: "快速打开当前章节小镇地图",
    group: "shortcut",
    defaultPrimary: null,
    defaultSecondary: null,
    allowEmptyPrimary: true,
    readonly: false,
  },
  {
    id: "materials",
    label: "资料总览",
    description: "快速打开已开放课程资料总览",
    group: "shortcut",
    defaultPrimary: null,
    defaultSecondary: null,
    allowEmptyPrimary: true,
    readonly: false,
  },
  {
    id: "class",
    label: "我的班级",
    description: "查看当前班级与个人学习进度",
    group: "shortcut",
    defaultPrimary: null,
    defaultSecondary: null,
    allowEmptyPrimary: true,
    readonly: false,
  },
  {
    id: "system.back",
    label: "返回 / 设置",
    description: "返回上一级；在小镇中打开设置",
    group: "system",
    fixedCode: "Escape",
    readonly: true,
  },
] as const;

export const ACTION_REGISTRY: Readonly<Record<ActionId, ActionDefinition>> =
  ACTION_DEFINITIONS.reduce(
    (acc, def) => {
      acc[def.id] = def;
      return acc;
    },
    {} as Record<ActionId, ActionDefinition>,
  );

export const REBINDABLE_ACTION_REGISTRY: Readonly<
  Record<RebindableActionId, RebindableActionDefinition>
> = ACTION_DEFINITIONS.reduce(
  (acc, def) => {
    if (!def.readonly) {
      acc[def.id] = def;
    }
    return acc;
  },
  {} as Record<RebindableActionId, RebindableActionDefinition>,
);

export const DEFAULT_KEYBINDINGS: Readonly<ResolvedKeybindings> =
  REBINDABLE_ACTION_IDS.reduce((acc, id) => {
    const def = REBINDABLE_ACTION_REGISTRY[id];
    acc[id] = {
      primary: def.defaultPrimary,
      secondary: def.defaultSecondary,
    };
    return acc;
  }, {} as ResolvedKeybindings);

export const FORBIDDEN_KEY_CODES: ReadonlySet<string> = new Set([
  "Escape",
  "Tab",
  "Enter",
  "Space",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "PrintScreen",
  "CapsLock",
  "ContextMenu",
  "NumLock",
  "ScrollLock",
  "Pause",
  "Backspace",
]);

const ALLOWED_BINDABLE_CODES: ReadonlySet<string> = new Set([
  ...Array.from({ length: 26 }, (_, i) => `Key${String.fromCharCode(65 + i)}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
  ...Array.from({ length: 12 }, (_, i) => `F${i + 13}`),
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
  "Backquote",
  "Backslash",
  "BracketLeft",
  "BracketRight",
  "Comma",
  "Equal",
  "IntlBackslash",
  "IntlRo",
  "IntlYen",
  "Minus",
  "Period",
  "Quote",
  "Semicolon",
  "Slash",
  "Delete",
  "End",
  "Help",
  "Home",
  "Insert",
  "PageDown",
  "PageUp",
  "NumpadAdd",
  "NumpadComma",
  "NumpadDecimal",
  "NumpadDivide",
  "NumpadEnter",
  "NumpadEqual",
  "NumpadMultiply",
  "NumpadSubtract",
]);

export function createDefaultKeybindingConfig(): KeybindingConfig {
  return {
    schema: 1,
    bindings: {},
    pace_mode: "hold",
  };
}

export function isRebindableActionId(value: string): value is RebindableActionId {
  return Object.prototype.hasOwnProperty.call(REBINDABLE_ACTION_REGISTRY, value);
}

export function isActionId(value: string): value is ActionId {
  return Object.prototype.hasOwnProperty.call(ACTION_REGISTRY, value);
}

export function isForbiddenKeyCode(code: string): boolean {
  if (!code || code === "Unidentified") return true;
  if (FORBIDDEN_KEY_CODES.has(code)) return true;
  return !ALLOWED_BINDABLE_CODES.has(code);
}

export function isValidBindableKeyCode(code: string): boolean {
  return !isForbiddenKeyCode(code);
}

function isKeybindingConfig(
  value: ResolvedKeybindings | KeybindingConfig,
): value is KeybindingConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "schema" in value &&
    "bindings" in value
  );
}

function ensureResolved(
  input: ResolvedKeybindings | KeybindingConfig,
): ResolvedKeybindings {
  return isKeybindingConfig(input) ? resolveKeybindings(input) : input;
}

function cloneResolved(source: ResolvedKeybindings): ResolvedKeybindings {
  const result = {} as ResolvedKeybindings;
  for (const id of REBINDABLE_ACTION_IDS) {
    result[id] = {
      primary: source[id].primary,
      secondary: source[id].secondary,
    };
  }
  return result;
}

function toSparseConfig(
  resolved: ResolvedKeybindings,
  paceMode: PaceMode,
): KeybindingConfig {
  const bindings: Partial<Record<RebindableActionId, ActionBinding>> = {};
  for (const id of REBINDABLE_ACTION_IDS) {
    const def = DEFAULT_KEYBINDINGS[id];
    const cur = resolved[id];
    if (cur.primary !== def.primary || cur.secondary !== def.secondary) {
      bindings[id] = {
        primary: cur.primary,
        secondary: cur.secondary,
      };
    }
  }
  return {
    schema: 1,
    bindings,
    pace_mode: paceMode === "toggle" ? "toggle" : "hold",
  };
}

export function resolveKeybindings(
  config?: Partial<KeybindingConfig> | null,
): ResolvedKeybindings {
  const result: ResolvedKeybindings = {} as ResolvedKeybindings;
  const rawBindings = config?.bindings;

  // First apply raw valid overrides per action.
  const used = new Set<string>();
  const explicitlyOverridden = new Set<RebindableActionId>();

  for (const id of REBINDABLE_ACTION_IDS) {
    const def = REBINDABLE_ACTION_REGISTRY[id];
    const override = rawBindings?.[id];
    if (!override) {
      result[id] = {
        primary: def.defaultPrimary,
        secondary: def.defaultSecondary,
      };
      continue;
    }

    explicitlyOverridden.add(id);
    const nextPrimary =
      typeof override.primary === "string" && isValidBindableKeyCode(override.primary)
        ? override.primary
        : override.primary === null && def.allowEmptyPrimary
          ? null
          : def.defaultPrimary;

    const nextSecondary =
      typeof override.secondary === "string" &&
      isValidBindableKeyCode(override.secondary) &&
      override.secondary !== nextPrimary
        ? override.secondary
        : null;

    result[id] = {
      primary: nextPrimary,
      secondary: nextSecondary,
    };
  }

  // Deduplicate codes: required actions always keep priority over optional shortcuts so
  // incompatible/sparse overrides can never leave a required action without a primary key.
  const orderedIds: RebindableActionId[] = [
    ...REBINDABLE_ACTION_IDS.filter(
      (id) => explicitlyOverridden.has(id) && !REBINDABLE_ACTION_REGISTRY[id].allowEmptyPrimary,
    ),
    ...REBINDABLE_ACTION_IDS.filter(
      (id) => !explicitlyOverridden.has(id) && !REBINDABLE_ACTION_REGISTRY[id].allowEmptyPrimary,
    ),
    ...REBINDABLE_ACTION_IDS.filter(
      (id) => explicitlyOverridden.has(id) && REBINDABLE_ACTION_REGISTRY[id].allowEmptyPrimary,
    ),
    ...REBINDABLE_ACTION_IDS.filter(
      (id) => !explicitlyOverridden.has(id) && REBINDABLE_ACTION_REGISTRY[id].allowEmptyPrimary,
    ),
  ];

  for (const id of orderedIds) {
    const def = REBINDABLE_ACTION_REGISTRY[id];
    const binding = result[id];
    if (binding.primary !== null) {
      if (used.has(binding.primary)) {
        if (binding.secondary !== null && !used.has(binding.secondary)) {
          binding.primary = binding.secondary;
          binding.secondary = null;
          used.add(binding.primary);
        } else if (def.allowEmptyPrimary) {
          binding.primary = null;
        } else if (def.defaultPrimary !== null && !used.has(def.defaultPrimary)) {
          binding.primary = def.defaultPrimary;
          used.add(binding.primary);
        } else {
          // Last-resort keep non-empty only if available; otherwise null.
          binding.primary = null;
        }
      } else {
        used.add(binding.primary);
      }
    }
    if (binding.secondary !== null) {
      if (used.has(binding.secondary)) {
        binding.secondary = null;
      } else {
        used.add(binding.secondary);
      }
    }
  }

  return result;
}

export function normalizeKeybindingConfig(
  config?: Partial<KeybindingConfig> | null,
): KeybindingConfig {
  const paceMode: PaceMode = config?.pace_mode === "toggle" ? "toggle" : "hold";
  const resolved = resolveKeybindings(config);
  return toSparseConfig(resolved, paceMode);
}

export function isActionBindingDefault(
  input: ResolvedKeybindings | KeybindingConfig,
  actionId: RebindableActionId,
): boolean {
  const resolved = ensureResolved(input);
  const def = DEFAULT_KEYBINDINGS[actionId];
  const cur = resolved[actionId];
  return cur.primary === def.primary && cur.secondary === def.secondary;
}

export function hasCustomKeybindings(config: KeybindingConfig): boolean {
  const resolved = resolveKeybindings(config);
  return REBINDABLE_ACTION_IDS.some((id) => !isActionBindingDefault(resolved, id));
}

const KEY_CODE_LABELS: Readonly<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  ControlLeft: "Ctrl",
  ControlRight: "Ctrl",
  AltLeft: "Alt",
  AltRight: "Alt",
  MetaLeft: "Meta",
  MetaRight: "Meta",
  Escape: "Esc",
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  IntlBackslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Insert: "Ins",
  Delete: "Del",
  Home: "Home",
  End: "End",
  PageUp: "PgUp",
  PageDown: "PgDn",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
  NumpadEnter: "Num ↵",
  NumpadEqual: "Num =",
  NumpadComma: "Num ,",
};

export function formatKeyCode(code: string | null): string {
  if (code === null || code === "") return "未设置";
  const mapped = KEY_CODE_LABELS[code];
  if (mapped !== undefined) return mapped;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`;
  return code;
}

export function getActionPrimaryLabel(
  bindings: ResolvedKeybindings | KeybindingConfig,
  actionId: ActionId,
  emptyFallback = "未设置",
): string {
  if (actionId === "system.back") return "Esc";
  const resolved = ensureResolved(bindings);
  const binding = resolved[actionId];
  const code = binding.primary ?? binding.secondary;
  return code !== null ? formatKeyCode(code) : emptyFallback;
}

const KEY_PLACEHOLDER_PATTERN = /\{key:([a-z0-9._-]+)\}/gi;

const LEGACY_SYSTEM_KEY_HINTS: Readonly<Record<string, string>> = {
  "快捷键小抄：WASD 或点击道路即可漫步，按 E 与人物和景物互动，按 J 查看任务日志，按 Esc 打开设置。":
    "快捷键小抄：{key:move.up}/{key:move.left}/{key:move.down}/{key:move.right} 或点击道路即可漫步，按 {key:interact} 与人物和景物互动，按 {key:journal} 查看任务日志，按 {key:system.back} 打开设置。",
  "欢迎来到青松学镇！沿石板大道向北即是星松广场与四大场馆，按 E 可与路牌、入口、镇民和小动物互动。":
    "欢迎来到青松学镇！沿石板大道向北即是星松广场与四大场馆，按 {key:interact} 可与路牌、入口、镇民和小动物互动。",
  "偷偷告诉你，按住 Shift 可以小跑起来，不过别在镇长门口跑太猛，他老爱顺手拉人聊两句天。":
    "偷偷告诉你，按住 {key:move.pace} 可以小跑起来，不过别在镇长门口跑太猛，他老爱顺手拉人聊两句天。",
  "有时候逛小镇逛忘了下一步该干嘛，按一下 J 打开任务日志，该找谁、差哪项一眼就清清楚楚。":
    "有时候逛小镇逛忘了下一步该干嘛，按一下 {key:journal} 打开任务日志，该找谁、差哪项一眼就清清楚楚。",
  "镇长门口那个蓝色信箱里塞满了镇民写的感谢卡和怪点子，路过按 E 偷看两眼还挺乐的。":
    "镇长门口那个蓝色信箱里塞满了镇民写的感谢卡和怪点子，路过按 {key:interact} 偷看两眼还挺乐的。",
};

export function formatKeyText(
  text: string,
  bindings: ResolvedKeybindings | KeybindingConfig,
): string {
  if (!text) return text;
  const source = LEGACY_SYSTEM_KEY_HINTS[text] ?? text;
  if (!source.includes("{key:")) return source;
  const resolved = ensureResolved(bindings);
  return source.replace(KEY_PLACEHOLDER_PATTERN, (match, rawId: string) => {
    if (!isActionId(rawId)) return match;
    return getActionPrimaryLabel(resolved, rawId, "（未设置）");
  });
}

export function matchesAction(
  bindings: ResolvedKeybindings | KeybindingConfig,
  actionId: ActionId,
  code: string,
): boolean {
  if (!code) return false;
  if (actionId === "system.back") return code === "Escape";
  const resolved = ensureResolved(bindings);
  const binding = resolved[actionId];
  return binding.primary === code || binding.secondary === code;
}

export function findActionForCode(
  bindings: ResolvedKeybindings | KeybindingConfig,
  code: string,
): RebindableActionId | null {
  if (!code) return null;
  const resolved = ensureResolved(bindings);
  for (const id of REBINDABLE_ACTION_IDS) {
    const binding = resolved[id];
    if (binding.primary === code || binding.secondary === code) {
      return id;
    }
  }
  return null;
}

function findBindingOwner(
  resolved: ResolvedKeybindings,
  code: string,
): { actionId: RebindableActionId; slot: KeybindingSlot } | null {
  for (const id of REBINDABLE_ACTION_IDS) {
    if (resolved[id].primary === code) return { actionId: id, slot: "primary" };
    if (resolved[id].secondary === code) return { actionId: id, slot: "secondary" };
  }
  return null;
}

export function rebindAction(
  config: KeybindingConfig,
  actionId: RebindableActionId,
  slot: KeybindingSlot,
  newCode: string | null,
): RebindResult {
  const def = REBINDABLE_ACTION_REGISTRY[actionId];
  const paceMode: PaceMode = config.pace_mode === "toggle" ? "toggle" : "hold";
  const resolved = cloneResolved(resolveKeybindings(config));

  if (newCode === null) {
    if (slot === "primary" && !def.allowEmptyPrimary) {
      return { ok: false, reason: "primary_required" };
    }
    resolved[actionId][slot] = null;
    return {
      ok: true,
      config: toSparseConfig(resolved, paceMode),
    };
  }

  if (isForbiddenKeyCode(newCode)) {
    return { ok: false, reason: "forbidden" };
  }

  const previousCode = resolved[actionId][slot];
  if (previousCode === newCode) {
    return {
      ok: true,
      config: toSparseConfig(resolved, paceMode),
    };
  }

  const owner = findBindingOwner(resolved, newCode);

  if (!owner) {
    resolved[actionId][slot] = newCode;
    return {
      ok: true,
      config: toSparseConfig(resolved, paceMode),
    };
  }

  // Same action, opposite slot.
  if (owner.actionId === actionId) {
    if (owner.slot === "primary" && previousCode === null && !def.allowEmptyPrimary) {
      // Avoid clearing required primary when user sets secondary to current primary.
      return { ok: false, reason: "primary_required" };
    }
    resolved[actionId][owner.slot] = previousCode;
    resolved[actionId][slot] = newCode;
    return {
      ok: true,
      config: toSparseConfig(resolved, paceMode),
    };
  }

  // Cross-action conflict: swap safely without violating primary_required.
  const otherDef = REBINDABLE_ACTION_REGISTRY[owner.actionId];
  const otherBinding = resolved[owner.actionId];

  if (owner.slot === "secondary") {
    otherBinding.secondary = previousCode;
    resolved[actionId][slot] = newCode;
  } else {
    // owner.slot === "primary"
    if (previousCode !== null) {
      otherBinding.primary = previousCode;
      resolved[actionId][slot] = newCode;
    } else if (otherDef.allowEmptyPrimary) {
      otherBinding.primary = null;
      resolved[actionId][slot] = newCode;
    } else if (otherBinding.secondary !== null) {
      // Promote other action's secondary to primary so it never loses a required primary key.
      otherBinding.primary = otherBinding.secondary;
      otherBinding.secondary = null;
      resolved[actionId][slot] = newCode;
    } else {
      return {
        ok: false,
        reason: "conflict_primary_required",
        conflictWith: {
          actionId: owner.actionId,
          label: otherDef.label,
          slot: "primary",
        },
      };
    }
  }

  return {
    ok: true,
    config: toSparseConfig(resolved, paceMode),
    swappedWith: {
      actionId: owner.actionId,
      label: otherDef.label,
      slot: owner.slot,
    },
  };
}

export function tryResetActionBinding(
  config: KeybindingConfig,
  actionId: RebindableActionId,
): RebindResult {
  const def = REBINDABLE_ACTION_REGISTRY[actionId];
  const base = normalizeKeybindingConfig(config);

  const tryOrder = (
    firstSlot: KeybindingSlot,
    firstCode: string | null,
    secondSlot: KeybindingSlot,
    secondCode: string | null,
  ): RebindResult => {
    const firstRes = rebindAction(base, actionId, firstSlot, firstCode);
    if (!firstRes.ok) return firstRes;
    const secondRes = rebindAction(firstRes.config, actionId, secondSlot, secondCode);
    if (!secondRes.ok) return secondRes;
    const finalBinding = resolveKeybindings(secondRes.config)[actionId];
    if (
      finalBinding.primary === def.defaultPrimary &&
      finalBinding.secondary === def.defaultSecondary
    ) {
      return { ok: true, config: secondRes.config };
    }
    return { ok: false, reason: "conflict_primary_required" };
  };

  const primaryFirst = tryOrder(
    "primary",
    def.defaultPrimary,
    "secondary",
    def.defaultSecondary,
  );
  if (primaryFirst.ok) return primaryFirst;

  const secondaryFirst = tryOrder(
    "secondary",
    def.defaultSecondary,
    "primary",
    def.defaultPrimary,
  );
  if (secondaryFirst.ok) return secondaryFirst;

  return primaryFirst;
}

export function resetActionBinding(
  config: KeybindingConfig,
  actionId: RebindableActionId,
): KeybindingConfig {
  const result = tryResetActionBinding(config, actionId);
  return result.ok ? result.config : normalizeKeybindingConfig(config);
}

export function resetAllBindings(config?: KeybindingConfig): KeybindingConfig {
  return {
    schema: 1,
    bindings: {},
    pace_mode: config?.pace_mode === "toggle" ? "toggle" : "hold",
  };
}
