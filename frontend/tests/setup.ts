import { afterEach, vi } from "vitest";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  vi.useRealTimers();
});
