import {
  matchesAction,
  type RebindableActionId,
} from "../../../../shared/input/actions";
import { getActiveKeybindings } from "../../shared/studentPreferences";
import { isTextFocus } from "../pathfinding";
import type { WorldState } from "./types";

type MoveDirectionAction =
  | "move.up"
  | "move.down"
  | "move.left"
  | "move.right";

const MOVE_ACTIONS: readonly MoveDirectionAction[] = [
  "move.up",
  "move.down",
  "move.left",
  "move.right",
];

const SCROLL_PREVENTION_CODES = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);

const LEGACY_ARROW_CODES: Readonly<Record<string, string>> = {
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

const paceToggledStates = new WeakMap<WorldState, boolean>();

function normalizePressedToken(token: string): string {
  if (/^[a-z]$/.test(token)) return `Key${token.toUpperCase()}`;
  const arrow = LEGACY_ARROW_CODES[token];
  if (arrow !== undefined) return arrow;
  return token;
}

export function isMoveDirectionPressed(
  state: WorldState,
  action: MoveDirectionAction,
): boolean {
  if (state.pressed.has(`__touch:${action}`)) return true;
  const { bindings } = getActiveKeybindings();
  for (const token of state.pressed) {
    if (token.startsWith("__touch:")) continue;
    if (matchesAction(bindings, action, normalizePressedToken(token))) {
      return true;
    }
  }
  return false;
}

export function isMoveUpPressed(state: WorldState): boolean {
  return isMoveDirectionPressed(state, "move.up");
}

export function isMoveDownPressed(state: WorldState): boolean {
  return isMoveDirectionPressed(state, "move.down");
}

export function isMoveLeftPressed(state: WorldState): boolean {
  return isMoveDirectionPressed(state, "move.left");
}

export function isMoveRightPressed(state: WorldState): boolean {
  return isMoveDirectionPressed(state, "move.right");
}

export function isPaceModified(state: WorldState): boolean {
  const { bindings, paceMode } = getActiveKeybindings();
  if (paceMode === "toggle") {
    return Boolean(paceToggledStates.get(state));
  }
  for (const token of state.pressed) {
    if (token === "shift") {
      if (
        matchesAction(bindings, "move.pace", "ShiftLeft") ||
        matchesAction(bindings, "move.pace", "ShiftRight")
      ) {
        return true;
      }
      continue;
    }
    if (token.startsWith("__touch:")) continue;
    if (matchesAction(bindings, "move.pace", normalizePressedToken(token))) {
      return true;
    }
  }
  return false;
}

function isMoveCode(
  bindings: ReturnType<typeof getActiveKeybindings>["bindings"],
  code: string,
): boolean {
  return MOVE_ACTIONS.some((action: RebindableActionId) =>
    matchesAction(bindings, action, code),
  );
}

export function bindWorldKeyboard(
  root: HTMLElement,
  state: WorldState,
  interact: () => void,
) {
  const keyDown = (e: KeyboardEvent) => {
    if (
      state.paused ||
      e.isComposing ||
      e.key === "Process" ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      isTextFocus(document.activeElement)
    ) {
      return;
    }
    const code = e.code;
    if (!code) return;

    const { bindings, paceMode } = getActiveKeybindings();

    // Movement returns focus to the world after closing a keyboard-accessible menu.
    if (isMoveCode(bindings, code) && document.activeElement?.closest(".world-ui")) {
      root.focus({ preventScroll: true });
    }
    if (SCROLL_PREVENTION_CODES.has(code) || e.key === " ") {
      e.preventDefault();
    }

    state.pressed.add(code);

    if (
      paceMode === "toggle" &&
      !e.repeat &&
      matchesAction(bindings, "move.pace", code)
    ) {
      paceToggledStates.set(state, !paceToggledStates.get(state));
    }

    if (!e.repeat && matchesAction(bindings, "interact", code)) {
      interact();
    }
  };

  const keyUp = (e: KeyboardEvent) => {
    if (e.code) state.pressed.delete(e.code);
  };

  const blur = () => {
    state.pressed.clear();
  };

  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", blur);

  return () => {
    state.pressed.clear();
    paceToggledStates.delete(state);
    window.removeEventListener("keydown", keyDown);
    window.removeEventListener("keyup", keyUp);
    window.removeEventListener("blur", blur);
  };
}
