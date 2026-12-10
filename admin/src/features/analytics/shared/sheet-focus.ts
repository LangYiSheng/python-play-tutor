import type { RefObject } from "react";

/**
 * Stabilize initial Sheet focus on the top-right close button (or sheet popup)
 * so opening a drawer never auto-focuses a bottom action button and scrolls
 * the header out of view.
 */
export function resolveSheetTopFocus(
  headerRef: RefObject<HTMLElement | null>,
): HTMLElement | null {
  const header = headerRef.current;
  if (!header) return null;
  const popup = header.closest<HTMLElement>('[data-slot="sheet-content"]');
  const closeBtn = popup?.querySelector<HTMLElement>('[data-slot="sheet-close"]');
  if (closeBtn) return closeBtn;
  return popup ?? header;
}
