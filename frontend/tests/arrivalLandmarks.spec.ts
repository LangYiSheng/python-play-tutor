import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import ArrivalWelcome from "../src/features/ArrivalWelcome.vue";
import {
  projectBackdropTile,
  registerBackdropCanvas,
} from "../src/app/arrival";
import {
  ARRIVAL_LANDMARKS,
  buildArrivalLandmarkQueue,
  findNextVisibleLandmarkIndex,
  isWithinSafeViewport,
  pickInitialVisibleLandmarkIndex,
  resolveLandmarkPosition,
  shouldFlipLandmarkLeft,
} from "../src/shared/arrivalLandmarks";

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: height,
  });
}

describe("arrivalLandmarks projection, filtering, and ArrivalWelcome Variant 5", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    registerBackdropCanvas(null, null);
    setViewport(1280, 720);
    document.documentElement.dataset.reducedMotion = "false";
    document.body.innerHTML = "";
  });

  afterEach(() => {
    registerBackdropCanvas(null, null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("defines 4 core learning buildings and 6 ambient town spots with concise notes", () => {
    expect(ARRIVAL_LANDMARKS.length).toBeGreaterThanOrEqual(9);
    expect(ARRIVAL_LANDMARKS.length).toBeLessThanOrEqual(10);

    const core = ARRIVAL_LANDMARKS.filter((item) => item.priority === "core");
    const ambient = ARRIVAL_LANDMARKS.filter(
      (item) => item.priority === "ambient",
    );
    expect(core.map((item) => item.id).sort()).toEqual([
      "arena",
      "library",
      "mayor_hall",
      "workshop",
    ]);
    expect(ambient.length).toBeGreaterThanOrEqual(5);

    for (const lm of ARRIVAL_LANDMARKS) {
      expect(lm.note.length).toBeGreaterThan(0);
      expect(lm.note.length).toBeLessThanOrEqual(16);
      expect(lm.fallbackX).toBeGreaterThanOrEqual(10);
      expect(lm.fallbackX).toBeLessThanOrEqual(90);
      expect(lm.fallbackY).toBeGreaterThanOrEqual(16);
      expect(lm.fallbackY).toBeLessThanOrEqual(62);
    }

    const queue = buildArrivalLandmarkQueue(ARRIVAL_LANDMARKS, () => 0.35);
    expect(queue[0]?.priority).toBe("core");
    expect(queue[1]?.priority).toBe("ambient");
    expect(queue[2]?.priority).toBe("core");
  });

  it("projects backdrop tile coordinates from canvas rect and bounds, and falls back safely when unregistered", () => {
    expect(projectBackdropTile(28.5, 11.4)).toBeNull();

    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: -100,
      top: -80,
      width: 1680,
      height: 1360,
      right: 1580,
      bottom: 1280,
      x: -100,
      y: -80,
      toJSON: () => ({}),
    } as DOMRect);

    registerBackdropCanvas(canvas, { x: -14, y: -12, width: 84, height: 68 });
    const projected = projectBackdropTile(28, 22);
    // (28 - (-14)) / 84 = 0.5 -> -100 + 840 = 740
    // (22 - (-12)) / 68 = 0.5 -> -80 + 680 = 600
    expect(projected).toEqual({
      x: 740,
      y: 600,
      width: 1680,
      height: 1360,
    });

    registerBackdropCanvas(null, null);
    expect(projectBackdropTile(28, 22)).toBeNull();

    const fallbackPos = resolveLandmarkPosition(
      ARRIVAL_LANDMARKS[0]!,
      1000,
      800,
    );
    expect(fallbackPos.usingFallback).toBe(true);
    expect(fallbackPos.x).toBeCloseTo(ARRIVAL_LANDMARKS[0]!.fallbackX * 10);
    expect(fallbackPos.y).toBeCloseTo(ARRIVAL_LANDMARKS[0]!.fallbackY * 8);
    expect(fallbackPos.inSafeViewport).toBe(true);
  });

  it("filters out points outside safe viewport (10%..90% x, 16%..62% y, top >= 64px) and flips left when x > 66%", () => {
    expect(isWithinSafeViewport(500, 300, 1000, 800)).toBe(true);
    expect(isWithinSafeViewport(95, 300, 1000, 800)).toBe(false); // 9.5% < 10%
    expect(isWithinSafeViewport(910, 300, 1000, 800)).toBe(false); // 91% > 90%
    expect(isWithinSafeViewport(500, 120, 1000, 800)).toBe(false); // 15% < 16%
    expect(isWithinSafeViewport(500, 504, 1000, 800)).toBe(false); // 63% > 62%
    expect(isWithinSafeViewport(500, 60, 1000, 370)).toBe(false); // < 64px top clearance

    expect(shouldFlipLandmarkLeft(66)).toBe(false);
    expect(shouldFlipLandmarkLeft(66.1)).toBe(true);
    expect(shouldFlipLandmarkLeft(78)).toBe(true);

    // Custom projector where only mayor_hall (core) and workshop (core, right edge) are in safe viewport
    const customProjector = (tileX: number, tileY: number) => {
      if (tileX === 28.5 && tileY === 11.4) {
        return { x: 400, y: 280, width: 1000, height: 800 };
      }
      if (tileX === 43.5 && tileY === 18.8) {
        return { x: 760, y: 300, width: 1000, height: 800 }; // 76% -> flipLeft
      }
      return { x: 500, y: 740, width: 1000, height: 800 }; // 92.5% y -> outside safe viewport
    };

    const queue = [...ARRIVAL_LANDMARKS];
    const initial = pickInitialVisibleLandmarkIndex(
      queue,
      1000,
      800,
      customProjector,
    );
    expect(queue[initial]?.id).toBe("mayor_hall");

    const next = findNextVisibleLandmarkIndex(
      queue,
      initial,
      1,
      1000,
      800,
      customProjector,
    );
    expect(queue[next]?.id).toBe("workshop");

    const workshopPos = resolveLandmarkPosition(
      queue[next]!,
      1000,
      800,
      customProjector,
    );
    expect(workshopPos.inSafeViewport).toBe(true);
    expect(workshopPos.flipLeft).toBe(true);
  });

  it("never renders landmarks or twinkle if ready arrives before 600ms", async () => {
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.4 },
      attachTo: document.body,
    });
    try {
      vi.advanceTimersByTime(450);
      await nextTick();
      expect(document.body.querySelector(".landmark-callout")).toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")).toBeNull();

      await wrapper.setProps({ ready: true, progress: 1 });
      vi.advanceTimersByTime(1000);
      await nextTick();

      expect(document.body.querySelector(".landmark-callout")).toBeNull();
      expect(document.body.querySelector(".landmark-twinkle-dot")).toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });

  it("mounts landmark callout after delay, steps with ArrowRight without continuing while loading, twinkles on ready, and continues on ArrowRight when ready", async () => {
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.25 },
      attachTo: document.body,
    });
    try {
      vi.advanceTimersByTime(400);
      await nextTick();
      expect(document.body.querySelector(".landmark-callout")).toBeNull();

      // Advance past the initial reveal threshold and settle animation
      vi.advanceTimersByTime(800);
      await nextTick();

      const callout = document.body.querySelector(".landmark-callout");
      expect(callout).not.toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")?.textContent).toBe(
        "← → 看看别处",
      );

      const firstPlace =
        document.body.querySelector(".landmark-place")?.textContent ?? "";
      expect(firstPlace.length).toBeGreaterThan(0);

      // ArrowRight while loading switches landmark and MUST NOT emit continue
      const navEvent = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        cancelable: true,
      });
      window.dispatchEvent(navEvent);
      await nextTick();
      expect(navEvent.defaultPrevented).toBe(true);
      expect(wrapper.emitted("continue")).toBeUndefined();

      const secondPlace =
        document.body.querySelector(".landmark-place")?.textContent ?? "";
      expect(secondPlace).not.toBe(firstPlace);

      // Transition to ready: callout exits, twinkle dots flash once, then unmount completely
      await wrapper.setProps({ ready: true, progress: 1 });
      await nextTick();
      expect(document.body.querySelector(".landmark-callout")).toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")).toBeNull();
      expect(
        document.body.querySelectorAll(".landmark-twinkle-dot").length,
      ).toBeGreaterThan(0);

      vi.advanceTimersByTime(500);
      await nextTick();
      expect(document.body.querySelector(".landmark-twinkle-dot")).toBeNull();
      expect(document.body.querySelector(".landmark-layer")).toBeNull();

      // ArrowRight once ready MUST trigger continue
      const continueEvent = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        cancelable: true,
      });
      window.dispatchEvent(continueEvent);
      expect(wrapper.emitted("continue")).toHaveLength(1);
    } finally {
      wrapper.unmount();
    }
  });

  it("stops pending timers and animation callbacks after unmount", async () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.25 },
      attachTo: document.body,
    });
    vi.advanceTimersByTime(800);
    await nextTick();
    expect(document.body.querySelector(".landmark-callout")).not.toBeNull();

    wrapper.unmount();
    const callsAfterUnmount = rafSpy.mock.calls.length;
    vi.advanceTimersByTime(5000);
    await nextTick();
    expect(document.body.querySelector(".landmark-callout")).toBeNull();
    expect(rafSpy.mock.calls.length).toBe(callsAfterUnmount);
  });

  it("hides all landmark annotations immediately when backdropError appears", async () => {
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.5 },
      attachTo: document.body,
    });
    try {
      vi.advanceTimersByTime(650);
      await nextTick();
      expect(document.body.querySelector(".landmark-callout")).not.toBeNull();

      await wrapper.setProps({
        backdropError: "地图资源加载失败，请刷新重试。",
      });
      await nextTick();
      expect(document.body.querySelector(".landmark-layer")).toBeNull();
      expect(document.body.querySelector(".landmark-callout")).toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });

  it("degrades to a single-line footnote on narrow screens (420..640px) and hides below 420px", async () => {
    setViewport(520, 800);
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.3 },
      attachTo: document.body,
    });
    try {
      vi.advanceTimersByTime(650);
      await nextTick();
      expect(document.body.querySelector(".landmark-layer")).toBeNull();
      expect(document.body.querySelector(".landmark-key-hint")).toBeNull();
      const footnote = document.body.querySelector(".landmark-narrow-footnote");
      expect(footnote).not.toBeNull();
      expect(footnote?.textContent).toContain("·");

      setViewport(390, 800);
      window.dispatchEvent(new Event("resize"));
      await nextTick();
      expect(
        document.body.querySelector(".landmark-narrow-footnote"),
      ).toBeNull();
    } finally {
      wrapper.unmount();
    }
  });

  it("samples static coordinates without running requestAnimationFrame under reduced motion", async () => {
    document.documentElement.dataset.reducedMotion = "true";
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const wrapper = mount(ArrivalWelcome, {
      props: { ready: false, name: "小松", progress: 0.35 },
      attachTo: document.body,
    });
    try {
      vi.advanceTimersByTime(650);
      await nextTick();

      const callout = document.body.querySelector(".landmark-callout");
      expect(callout).not.toBeNull();
      expect((document.body.querySelector(".landmark-place")?.textContent ?? "").length).toBeGreaterThan(0);
      expect(rafSpy).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });
});
