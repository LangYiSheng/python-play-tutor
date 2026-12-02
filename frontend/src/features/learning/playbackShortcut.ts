const SPACE_BLOCKED_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "a[href]",
  "summary",
  "video",
  "audio",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[contenteditable="plaintext-only"]',
  ".monaco-editor",
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
  '[role="textbox"]',
  '[role="combobox"]',
  '[role="searchbox"]',
].join(",");

export function isSpaceKey(event: KeyboardEvent): boolean {
  return (
    event.code === "Space" ||
    event.key === " " ||
    event.key === "Spacebar"
  );
}

/**
 * Returns true when Space belongs to typing, native button/control activation,
 * modifier chords, or a hidden/inert reading container.
 */
export function isSpaceShortcutBlocked(
  event: KeyboardEvent,
  container?: Element | null,
): boolean {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  ) {
    return true;
  }

  if (container && container.closest("[hidden], [inert]")) {
    return true;
  }

  const targetEl = event.target instanceof Element ? event.target : null;
  if (targetEl?.closest(SPACE_BLOCKED_SELECTOR)) {
    return true;
  }

  const activeEl =
    typeof document !== "undefined" && document.activeElement instanceof Element
      ? document.activeElement
      : null;
  if (activeEl?.closest(SPACE_BLOCKED_SELECTOR)) {
    return true;
  }

  return false;
}
