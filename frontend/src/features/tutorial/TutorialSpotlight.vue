<template>
  <Teleport :key="teleportTargetKey" :to="teleportTarget">
    <Transition name="tutorial-spotlight">
      <div
        v-if="visible && activeDisplay"
        class="tutorial-spotlight-layer"
        :data-tutorial-module="moduleId"
      >
        <div
          v-if="ringStyle"
          class="tutorial-spotlight-ring"
          :style="ringStyle"
          aria-hidden="true"
        />
        <aside
          ref="popoverEl"
          class="tutorial-spotlight-popover"
          :data-side="resolvedPlacement.side"
          :style="popoverStyle"
          role="region"
          :aria-label="`${activeDisplay.title}操作指引`"
        >
          <span
            v-if="ringStyle"
            class="tutorial-spotlight-arrow"
            :style="arrowStyle"
            aria-hidden="true"
          />
          <div class="tutorial-spotlight-head">
            <GameIcon name="sparkles" class="tutorial-spotlight-icon" />
            <strong>{{ activeDisplay.title }}</strong>
            <span v-if="activeDisplay.isUpdateNotice" class="tutorial-spotlight-update">
              {{ activeDisplay.badgeLabel ?? "操作有更新" }}
            </span>
          </div>
          <p class="tutorial-spotlight-body">{{ formattedBody }}</p>
          <p v-if="formattedHint" class="tutorial-spotlight-hint">{{ formattedHint }}</p>
          <div class="tutorial-spotlight-actions">
            <button
              type="button"
              class="tutorial-spotlight-dismiss"
              @click="dismiss"
            >
              {{ actionLabel }}
            </button>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { formatKeyText } from "../../../../shared/input/actions";
import GameIcon from "../../shared/GameIcon.vue";
import { useStudentPreferences } from "../../shared/studentPreferences";
import {
  useTutorialGuide,
  type TutorialModuleId,
} from "../../shared/tutorialGuide";

type Side = "bottom" | "top" | "right" | "left";

interface TargetSnapshot {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  borderRadius: string;
}

const props = withDefaults(
  defineProps<{
    moduleId: TutorialModuleId;
    target: string | readonly string[];
    variant?: string;
    priority?: number;
    active?: boolean;
    placement?: "auto" | Side;
    actionLabel?: string;
    completeOnTargetClick?: boolean;
  }>(),
  {
    variant: undefined,
    priority: undefined,
    active: true,
    placement: "auto",
    actionLabel: "知道了",
    completeOnTargetClick: false,
  },
);

const tutorialGuide = useTutorialGuide();
const studentPrefs = useStudentPreferences();

const myToken = ref<string | null>(null);
const popoverEl = ref<HTMLElement | null>(null);
const teleportTarget = ref<string | HTMLElement>("body");
const targetFound = ref(false);
const targetRect = ref<TargetSnapshot | null>(null);
const bubbleSize = ref({ width: 324, height: 132 });

const portalElementKeys = new WeakMap<HTMLElement, number>();
let nextPortalElementKey = 1;

function getTeleportTargetKey(target: string | HTMLElement): string {
  if (typeof target === "string") return `selector:${target}`;
  let id = portalElementKeys.get(target);
  if (id === undefined) {
    id = nextPortalElementKey++;
    portalElementKeys.set(target, id);
  }
  return `el:${id}`;
}

const teleportTargetKey = computed(() => getTeleportTargetKey(teleportTarget.value));

function getActiveFullscreenRoot(): HTMLElement | null {
  if (typeof document === "undefined" || typeof HTMLElement === "undefined") return null;
  if (
    document.fullscreenElement instanceof HTMLElement &&
    document.fullscreenElement.isConnected
  ) {
    return document.fullscreenElement;
  }
  const fallback = document.querySelector<HTMLElement>('[data-fullscreen-active="true"]');
  return fallback && fallback.isConnected ? fallback : null;
}

function findDirectPortal(container: HTMLElement | null): HTMLElement | null {
  if (!container || !container.isConnected || typeof HTMLElement === "undefined") return null;
  for (const child of Array.from(container.children)) {
    if (child instanceof HTMLElement && child.hasAttribute("data-tutorial-portal")) {
      return child;
    }
  }
  return null;
}

function resolveTeleportTarget(targetEl: HTMLElement | null): string | HTMLElement {
  if (typeof document === "undefined" || typeof HTMLElement === "undefined") return "body";
  const fullscreenRoot = getActiveFullscreenRoot();
  if (fullscreenRoot) {
    const portal = findDirectPortal(fullscreenRoot);
    if (portal) return portal;
    if (
      document.fullscreenElement instanceof HTMLElement &&
      document.fullscreenElement === fullscreenRoot
    ) {
      return fullscreenRoot;
    }
  }
  let node: HTMLElement | null = targetEl;
  while (node) {
    if (
      node.matches?.('[data-fullscreen-active="true"], .workspace-shell, [aria-modal="true"]')
    ) {
      const portal = findDirectPortal(node);
      if (portal) return portal;
    }
    node = node.parentElement;
  }
  return "body";
}

let unregister: (() => void) | null = null;
let targetResizeObserver: ResizeObserver | null = null;
let bubbleResizeObserver: ResizeObserver | null = null;
let mutationObserver: MutationObserver | null = null;
let fullscreenScopeObserver: MutationObserver | null = null;
let observedTargetEl: HTMLElement | null = null;
let boundClickTargetEl: HTMLElement | null = null;
let rafId = 0;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
let pollTicks = 0;
let measureGeneration = 0;
let isUnmounted = false;

const targetSelectors = computed<string[]>(() =>
  Array.isArray(props.target)
    ? props.target.filter((item): item is string => Boolean(item))
    : typeof props.target === "string" && props.target
      ? [props.target]
      : [],
);

function isJsdomEnvironment(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.userAgent === "string" &&
    /jsdom/i.test(navigator.userAgent)
  );
}

function isBlockedByFullscreenScope(): boolean {
  const fullscreenRoot = getActiveFullscreenRoot();
  if (!fullscreenRoot || targetSelectors.value.length === 0) return false;
  return !targetSelectors.value.some((selector) =>
    Boolean(fullscreenRoot.querySelector(selector)),
  );
}

function syncRegistration() {
  if (isUnmounted) return;
  const blocked = !props.active || isBlockedByFullscreenScope();
  if (blocked) {
    unregister?.();
    unregister = null;
    myToken.value = null;
    return;
  }
  unregister?.();
  unregister = null;
  myToken.value = null;

  const reg = tutorialGuide.registerCandidate(props.moduleId, {
    priority: props.priority,
    variant: props.variant,
  });
  myToken.value = reg.token;
  unregister = reg.unregister;
}

function onFullscreenScopeChange() {
  if (isUnmounted) return;
  const shouldBeBlocked = !props.active || isBlockedByFullscreenScope();
  const isRegistered = myToken.value !== null;
  if (shouldBeBlocked === isRegistered) {
    syncRegistration();
  }
  if (isActiveSlot.value) {
    scheduleMeasure();
  }
}

watch(
  [
    () => props.moduleId,
    () => props.variant,
    () => props.priority,
    () => props.active,
    () => targetSelectors.value.join("\0"),
  ],
  syncRegistration,
  { immediate: true, flush: "sync" },
);

onMounted(() => {
  if (typeof document !== "undefined") {
    document.addEventListener("fullscreenchange", onFullscreenScopeChange);
  }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    fullscreenScopeObserver = new MutationObserver(onFullscreenScopeChange);
    fullscreenScopeObserver.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-fullscreen-active"],
    });
  }
  onFullscreenScopeChange();
});

const isActiveSlot = computed(
  () =>
    props.active &&
    myToken.value !== null &&
    tutorialGuide.activeToken === myToken.value,
);

const activeDisplay = computed(() =>
  isActiveSlot.value ? tutorialGuide.activeDisplay : null,
);

const visible = computed(
  () => Boolean(isActiveSlot.value && activeDisplay.value && targetFound.value),
);

const formattedBody = computed(() =>
  activeDisplay.value
    ? formatKeyText(activeDisplay.value.body, studentPrefs.resolvedKeybindings)
    : "",
);

const formattedHint = computed(() =>
  activeDisplay.value?.hint
    ? formatKeyText(activeDisplay.value.hint, studentPrefs.resolvedKeybindings)
    : "",
);

function clearPollTimer() {
  if (pollTimer !== undefined) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
  pollTicks = 0;
}

function clearSettleTimer() {
  if (settleTimer !== undefined) {
    clearTimeout(settleTimer);
    settleTimer = undefined;
  }
}

function detachTargetClick() {
  if (boundClickTargetEl) {
    boundClickTargetEl.removeEventListener("click", onTargetClick, true);
    boundClickTargetEl = null;
  }
}

function onTargetClick() {
  if (!props.completeOnTargetClick || !isActiveSlot.value) return;
  if (
    boundClickTargetEl &&
    boundClickTargetEl instanceof HTMLButtonElement &&
    boundClickTargetEl.disabled
  ) {
    return;
  }
  tutorialGuide.completeModule(props.moduleId);
}

function syncTargetClickListener(el: HTMLElement | null) {
  if (!props.completeOnTargetClick || !isActiveSlot.value || !el) {
    detachTargetClick();
    return;
  }
  if (boundClickTargetEl === el) return;
  detachTargetClick();
  boundClickTargetEl = el;
  el.addEventListener("click", onTargetClick, { capture: true, passive: true });
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  let details = el.parentElement?.closest<HTMLDetailsElement>("details:not([open])");
  while (details) {
    const summary = Array.from(details.children).find(
      (child) => child.tagName === "SUMMARY",
    );
    if (!summary?.contains(el)) return false;
    details = details.parentElement?.closest<HTMLDetailsElement>("details:not([open])");
  }
  let node: HTMLElement | null = el;
  while (node && node !== document.documentElement) {
    if (node.hasAttribute("hidden") && node.getAttribute("hidden") !== "false") {
      return false;
    }
    if (node.hasAttribute("inert") && node.getAttribute("inert") !== "false") {
      return false;
    }
    if (typeof window !== "undefined") {
      const cs = window.getComputedStyle(node);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    }
    node = node.parentElement;
  }
  return true;
}

function findVisibleTarget(): { el: HTMLElement; rect: TargetSnapshot | null } | null {
  if (typeof document === "undefined" || targetSelectors.value.length === 0) return null;
  const jsdom = isJsdomEnvironment();
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const searchRoot: Document | HTMLElement = getActiveFullscreenRoot() ?? document;

  for (const selector of targetSelectors.value) {
    const el = searchRoot.querySelector<HTMLElement>(selector);
    if (!el || !isElementVisible(el)) continue;

    const raw = el.getBoundingClientRect();
    const cs = typeof window !== "undefined" ? window.getComputedStyle(el) : null;
    const borderRadius =
      cs?.borderRadius && cs.borderRadius !== "0px" ? cs.borderRadius : "10px";

    if (raw.width > 0 && raw.height > 0) {
      const visLeft = Math.max(6, raw.left);
      const visTop = Math.max(6, raw.top);
      const visRight = Math.min(vw - 6, raw.right);
      const visBottom = Math.min(vh - 6, raw.bottom);
      if (visRight <= visLeft || visBottom <= visTop) continue;
      return {
        el,
        rect: {
          top: visTop,
          left: visLeft,
          right: visRight,
          bottom: visBottom,
          width: visRight - visLeft,
          height: visBottom - visTop,
          borderRadius,
        },
      };
    }

    if (jsdom) {
      return { el, rect: null };
    }
  }
  return null;
}

function measureBubble() {
  const el = popoverEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    bubbleSize.value = {
      width: Math.ceil(rect.width),
      height: Math.ceil(rect.height),
    };
  }
}

function startMissingTargetPoll() {
  if (pollTimer !== undefined || isUnmounted || !isActiveSlot.value) return;
  pollTicks = 0;
  pollTimer = setInterval(() => {
    if (isUnmounted || !isActiveSlot.value || targetFound.value || ++pollTicks > 25) {
      clearPollTimer();
      return;
    }
    measureNow();
  }, 180);
}

function measureNow() {
  rafId = 0;
  if (!isActiveSlot.value) {
    clearPollTimer();
    clearSettleTimer();
    detachTargetClick();
    targetFound.value = false;
    targetRect.value = null;
    return;
  }

  const found = findVisibleTarget();
  if (!found) {
    if (observedTargetEl) {
      targetResizeObserver?.disconnect();
      targetResizeObserver = null;
      observedTargetEl = null;
    }
    detachTargetClick();
    targetFound.value = false;
    targetRect.value = null;
    if (
      typeof HTMLElement !== "undefined" &&
      teleportTarget.value instanceof HTMLElement &&
      !teleportTarget.value.isConnected
    ) {
      teleportTarget.value = "body";
    }
    startMissingTargetPoll();
    return;
  }

  const wasFound = targetFound.value;
  clearPollTimer();

  if (found.el !== observedTargetEl) {
    targetResizeObserver?.disconnect();
    targetResizeObserver = null;
    observedTargetEl = found.el;
    if (typeof ResizeObserver !== "undefined") {
      targetResizeObserver = new ResizeObserver(scheduleMeasure);
      targetResizeObserver.observe(found.el);
    }
  }
  syncTargetClickListener(found.el);
  const nextHost = resolveTeleportTarget(found.el);
  if (teleportTarget.value !== nextHost) {
    teleportTarget.value = nextHost;
  }

  targetRect.value = found.rect;
  targetFound.value = true;
  if (found.rect) {
    void nextTick(measureBubble);
  }
  if (!wasFound && !isJsdomEnvironment()) {
    clearSettleTimer();
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      if (!isUnmounted && isActiveSlot.value) {
        scheduleMeasure();
      }
    }, 260);
  }
}

function scheduleMeasure() {
  if (typeof window === "undefined") {
    measureNow();
    return;
  }
  if (rafId) return;
  rafId = window.requestAnimationFrame(measureNow);
}

function detachObservers() {
  if (rafId && typeof window !== "undefined") {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  clearPollTimer();
  clearSettleTimer();
  detachTargetClick();
  targetResizeObserver?.disconnect();
  targetResizeObserver = null;
  bubbleResizeObserver?.disconnect();
  bubbleResizeObserver = null;
  mutationObserver?.disconnect();
  mutationObserver = null;
  observedTargetEl = null;
  if (typeof window !== "undefined") {
    window.removeEventListener("resize", scheduleMeasure);
    window.removeEventListener("scroll", scheduleMeasure, true);
  }
  if (typeof document !== "undefined") {
    document.removeEventListener("fullscreenchange", scheduleMeasure);
  }
}

watch(
  [isActiveSlot, () => targetSelectors.value.join("\0"), () => props.completeOnTargetClick],
  async ([active]) => {
    const gen = ++measureGeneration;
    detachObservers();
    if (!active) {
      targetFound.value = false;
      targetRect.value = null;
      teleportTarget.value = "body";
      return;
    }
    measureNow();
    await nextTick();
    if (isUnmounted || gen !== measureGeneration || !isActiveSlot.value) return;
    measureNow();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", scheduleMeasure, { passive: true });
      window.addEventListener("scroll", scheduleMeasure, {
        capture: true,
        passive: true,
      });
    }
    if (typeof document !== "undefined") {
      document.addEventListener("fullscreenchange", scheduleMeasure);
    }
    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
      mutationObserver = new MutationObserver(scheduleMeasure);
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "data-tutorial-target",
          "data-fullscreen-active",
          "hidden",
          "inert",
          "style",
          "class",
          "open",
        ],
      });
    }
  },
  { immediate: true, flush: "post" },
);

watch(popoverEl, (el) => {
  bubbleResizeObserver?.disconnect();
  bubbleResizeObserver = null;
  if (!el) return;
  measureBubble();
  if (typeof ResizeObserver !== "undefined") {
    bubbleResizeObserver = new ResizeObserver(measureBubble);
    bubbleResizeObserver.observe(el);
  }
});

const MARGIN = 14;
const GAP = 14;
const ARROW_PAD = 20;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

const resolvedPlacement = computed<{
  side: Side;
  top: number;
  left: number;
  arrowOffset: number;
}>(() => {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const bw = Math.min(bubbleSize.value.width || 324, Math.max(220, vw - MARGIN * 2));
  const bh = bubbleSize.value.height || 132;
  const r = targetRect.value;

  if (!r) {
    return {
      side: "bottom",
      top: 84,
      left: clamp(24, MARGIN, vw - bw - MARGIN),
      arrowOffset: 28,
    };
  }

  const orderMap: Record<"auto" | Side, Side[]> = {
    auto: ["bottom", "right", "top", "left"],
    bottom: ["bottom", "top", "right", "left"],
    top: ["top", "bottom", "right", "left"],
    right: ["right", "bottom", "left", "top"],
    left: ["left", "bottom", "right", "top"],
  };
  const candidates = orderMap[props.placement];

  const availableSpace: Record<Side, number> = {
    bottom: vh - r.bottom - MARGIN,
    top: r.top - MARGIN,
    right: vw - r.right - MARGIN,
    left: r.left - MARGIN,
  };

  const fits = (side: Side): boolean => {
    if (side === "bottom" || side === "top") {
      return availableSpace[side] >= bh + GAP;
    }
    return availableSpace[side] >= bw + GAP;
  };

  let side: Side | undefined = candidates.find(fits);
  if (!side) {
    side = [...candidates].sort((a, b) => availableSpace[b] - availableSpace[a])[0] ?? "bottom";
  }

  const anchorX = r.left + r.width / 2;
  const anchorY = r.top + Math.min(r.height / 2, 110);

  if (side === "bottom") {
    const top = clamp(r.bottom + GAP, MARGIN, vh - bh - MARGIN);
    const left = clamp(anchorX - bw / 2, MARGIN, vw - bw - MARGIN);
    const arrowOffset = clamp(anchorX - left, ARROW_PAD, bw - ARROW_PAD);
    return { side, top, left, arrowOffset };
  }

  if (side === "top") {
    const top = clamp(r.top - GAP - bh, MARGIN, vh - bh - MARGIN);
    const left = clamp(anchorX - bw / 2, MARGIN, vw - bw - MARGIN);
    const arrowOffset = clamp(anchorX - left, ARROW_PAD, bw - ARROW_PAD);
    return { side, top, left, arrowOffset };
  }

  if (side === "right") {
    const left = clamp(r.right + GAP, MARGIN, vw - bw - MARGIN);
    const top = clamp(anchorY - bh / 2, MARGIN, vh - bh - MARGIN);
    const arrowOffset = clamp(anchorY - top, ARROW_PAD, bh - ARROW_PAD);
    return { side, top, left, arrowOffset };
  }

  const left = clamp(r.left - GAP - bw, MARGIN, vw - bw - MARGIN);
  const top = clamp(anchorY - bh / 2, MARGIN, vh - bh - MARGIN);
  const arrowOffset = clamp(anchorY - top, ARROW_PAD, bh - ARROW_PAD);
  return { side: "left", top, left, arrowOffset };
});

const ringStyle = computed(() => {
  const r = targetRect.value;
  if (!r) return null;
  return {
    top: `${Math.max(2, r.top - 3)}px`,
    left: `${Math.max(2, r.left - 3)}px`,
    width: `${r.width + 6}px`,
    height: `${r.height + 6}px`,
    borderRadius: r.borderRadius,
  };
});

const popoverStyle = computed(() => ({
  top: `${Math.round(resolvedPlacement.value.top)}px`,
  left: `${Math.round(resolvedPlacement.value.left)}px`,
}));

const arrowStyle = computed(() => {
  const { side, arrowOffset } = resolvedPlacement.value;
  if (side === "bottom" || side === "top") {
    return { left: `${Math.round(arrowOffset)}px` };
  }
  return { top: `${Math.round(arrowOffset)}px` };
});

function dismiss() {
  const activeWasInside =
    typeof document !== "undefined" &&
    Boolean(popoverEl.value && document.activeElement && popoverEl.value.contains(document.activeElement));
  const restoreHost =
    getActiveFullscreenRoot() ??
    observedTargetEl?.closest<HTMLElement>(
      '[data-fullscreen-active="true"], .workspace-shell, [aria-modal="true"]',
    ) ??
    null;
  tutorialGuide.completeModule(props.moduleId);
  if (activeWasInside) {
    void nextTick(() => {
      if (restoreHost && restoreHost.isConnected) {
        restoreHost.focus({ preventScroll: true });
      }
    });
  }
}

onBeforeUnmount(() => {
  isUnmounted = true;
  measureGeneration++;
  if (typeof document !== "undefined") {
    document.removeEventListener("fullscreenchange", onFullscreenScopeChange);
  }
  fullscreenScopeObserver?.disconnect();
  fullscreenScopeObserver = null;
  unregister?.();
  detachObservers();
});
</script>

<style scoped>
.tutorial-spotlight-layer {
  position: fixed;
  inset: 0;
  z-index: 75;
  pointer-events: none;
}

.tutorial-spotlight-ring {
  position: fixed;
  border: 2px solid rgba(40, 75, 67, 0.86);
  box-shadow:
    0 0 0 3px rgba(93, 166, 132, 0.28),
    0 0 14px rgba(40, 75, 67, 0.22);
  pointer-events: none;
  animation: tutorial-spotlight-pulse 2s ease-in-out infinite;
}

@keyframes tutorial-spotlight-pulse {
  0%,
  100% {
    box-shadow:
      0 0 0 2px rgba(93, 166, 132, 0.24),
      0 0 10px rgba(40, 75, 67, 0.18);
  }
  50% {
    box-shadow:
      0 0 0 5px rgba(93, 166, 132, 0.34),
      0 0 18px rgba(214, 178, 108, 0.34);
  }
}

.tutorial-spotlight-popover {
  position: fixed;
  width: min(21rem, calc(100vw - 28px));
  padding: 13px 15px;
  border: 1.5px solid #284b43;
  border-radius: 11px;
  background: #fffaf0;
  color: #513b28;
  box-shadow:
    0 12px 28px rgba(14, 34, 27, 0.24),
    0 2px 6px rgba(40, 75, 67, 0.14);
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tutorial-spotlight-arrow {
  position: absolute;
  width: 12px;
  height: 12px;
  background: #fffaf0;
  transform: rotate(45deg);
  pointer-events: none;
}

.tutorial-spotlight-popover[data-side="bottom"] .tutorial-spotlight-arrow {
  top: -7px;
  margin-left: -6px;
  border-top: 1.5px solid #284b43;
  border-left: 1.5px solid #284b43;
}

.tutorial-spotlight-popover[data-side="top"] .tutorial-spotlight-arrow {
  bottom: -7px;
  margin-left: -6px;
  border-bottom: 1.5px solid #284b43;
  border-right: 1.5px solid #284b43;
}

.tutorial-spotlight-popover[data-side="right"] .tutorial-spotlight-arrow {
  left: -7px;
  margin-top: -6px;
  border-bottom: 1.5px solid #284b43;
  border-left: 1.5px solid #284b43;
}

.tutorial-spotlight-popover[data-side="left"] .tutorial-spotlight-arrow {
  right: -7px;
  margin-top: -6px;
  border-top: 1.5px solid #284b43;
  border-right: 1.5px solid #284b43;
}

.tutorial-spotlight-head {
  display: flex;
  align-items: center;
  gap: 7px;
}

.tutorial-spotlight-icon {
  width: 16px;
  height: 16px;
  color: #284b43;
  flex-shrink: 0;
}

.tutorial-spotlight-head strong {
  color: #284b43;
  font-size: 0.9375rem;
  font-weight: 700;
  line-height: 1.35;
}

.tutorial-spotlight-update {
  padding: 0 7px;
  border: 1px solid #d7b162;
  border-radius: 999px;
  background: #f8e9c4;
  color: #70490f;
  font-size: 0.72rem;
  font-weight: 700;
  line-height: 1.45;
}

.tutorial-spotlight-body {
  margin: 0;
  color: #513b28;
  font-size: 0.875rem;
  line-height: 1.6;
}

.tutorial-spotlight-hint {
  margin: 0;
  color: #7c6b55;
  font-size: 0.78rem;
  line-height: 1.45;
}

.tutorial-spotlight-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.tutorial-spotlight-dismiss {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 4px 14px;
  border: 1px solid #284b43;
  border-radius: 7px;
  background: #284b43;
  color: #fff6e2;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}

.tutorial-spotlight-dismiss:hover {
  background: #335c52;
}

.tutorial-spotlight-enter-active,
.tutorial-spotlight-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.tutorial-spotlight-enter-from,
.tutorial-spotlight-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

@media (prefers-reduced-motion: reduce) {
  .tutorial-spotlight-ring {
    animation: none;
  }
  .tutorial-spotlight-enter-active,
  .tutorial-spotlight-leave-active {
    transition: none;
  }
}
</style>

<style>
html[data-reduced-motion="true"] .tutorial-spotlight-ring {
  animation: none;
}
html[data-reduced-motion="true"] .tutorial-spotlight-enter-active,
html[data-reduced-motion="true"] .tutorial-spotlight-leave-active {
  transition: none;
}
</style>
