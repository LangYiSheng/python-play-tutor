<template>
  <button
    ref="anchor"
    class="cr-icon"
    title="管理作品"
    :aria-label="'管理作品 ' + work.data.title"
    :aria-expanded="opened"
    aria-haspopup="menu"
    :popovertarget="id"
    :disabled="busy"
  >
    •••
  </button>
  <div
    :id="id"
    ref="menu"
    class="work-menu"
    role="menu"
    aria-label="管理作品"
    popover="auto"
    :data-escape-layer="opened || undefined"
    @toggle="toggle"
    @keydown.esc.stop.prevent="close"
    @keydown.down.prevent="move(1)"
    @keydown.up.prevent="move(-1)"
    @focusout="onBlur"
  >
    <button
      v-for="action in workActions(work)"
      :key="action"
      type="button"
      role="menuitem"
      :class="{ destructive: action === 'delete' || action === 'purge' }"
      @click="choose(action)"
    >
      {{ label(action) }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, useId } from "vue";
import { api, notify } from "../../shared/api";
import { actions, workActions, type Work, type AuthorAction } from "./model";

const props = defineProps<{ work: Work; base: string }>();
const emit = defineEmits<{ confirm: [action: AuthorAction]; changed: [] }>();
const id = useId();
const anchor = ref<HTMLButtonElement>(),
  menu = ref<HTMLElement>();
const opened = ref(false),
  busy = ref(false);

function label(action: AuthorAction) {
  if (action === "delete" && props.work.returned) return "放弃投稿";
  if (action === "withdraw" && props.work.published) return "撤回修订";
  return actions[action];
}

function position() {
  if (!menu.value || !anchor.value) return;
  const box = anchor.value.getBoundingClientRect();
  const { offsetHeight: height, offsetWidth: width } = menu.value;
  const top = box.bottom + height + 12 > window.innerHeight ? box.top - height - 4 : box.bottom + 4;
  menu.value.style.top = Math.max(8, top) + "px";
  menu.value.style.left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + "px";
}

function close() {
  menu.value?.hidePopover();
  anchor.value?.focus({ preventScroll: true });
}

function onBlur(event: FocusEvent) {
  if (
    event.relatedTarget instanceof Node &&
    !menu.value?.contains(event.relatedTarget) &&
    event.relatedTarget !== anchor.value
  )
    menu.value?.hidePopover();
}

function move(delta: number) {
  const items = Array.from(menu.value?.querySelectorAll("button") ?? []);
  const index = items.findIndex((item) => item === document.activeElement);
  items[(index + delta + items.length) % items.length]?.focus({ preventScroll: true });
}

function stopTracking() {
  window.removeEventListener("resize", position);
  window.removeEventListener("scroll", position, true);
}

function toggle() {
  opened.value = !!menu.value?.matches(":popover-open");
  if (!opened.value) return stopTracking();
  position();
  move(1);
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, true);
}
onBeforeUnmount(stopTracking);

async function choose(action: AuthorAction) {
  if (busy.value) return;
  close();
  if (!["withdraw", "restore", "archive", "unarchive", "cancel"].includes(action)) {
    emit("confirm", action);
    return;
  }
  busy.value = true;
  try {
    await api.post(props.base + "/works/" + props.work.id, { action, version: props.work.version });
    notify(
      action === "withdraw"
        ? props.work.published
          ? "修订已撤回，原题仍暂停投放"
          : "已撤回到草稿"
        : label(action) + "成功",
    );
    emit("changed");
  } catch (e) {
    notify(String(e));
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.work-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 4px;
  min-width: 8rem;
  max-width: calc(100vw - 16px);
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  color: var(--game-forest);
  box-shadow: 0 4px 14px #13291f26;
}
.work-menu button {
  display: block;
  width: 100%;
  min-height: var(--game-control-height, 34px);
  padding: 6px 12px;
  color: inherit;
  background: transparent;
  font-size: var(--game-label-size, 0.875rem);
  text-align: left;
  border: none;
  border-radius: 5px;
  cursor: pointer;
}
.work-menu button:hover,
.work-menu button:focus-visible {
  background: #284b4312;
}
.work-menu button.destructive {
  color: #953b28;
}
@media (pointer: coarse) {
  .work-menu button {
    min-height: 44px;
  }
}
</style>
