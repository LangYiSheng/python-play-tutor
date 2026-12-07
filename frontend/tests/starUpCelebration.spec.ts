import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import StarUpCelebration from "../src/shared/StarUpCelebration.vue";
import ToastLayer from "../src/shared/ToastLayer.vue";
import { notices } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import {
  STAR_CELEBRATION_DWELL_MS,
  STAR_CELEBRATION_LEAVE_MS,
  activeCelebration,
  celebrateStarUp,
  celebrationPhase,
  clearStarCelebration,
} from "../src/shared/starCelebration";

const mounted: VueWrapper[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  clearStarCelebration();
  notices.value = [];
});

afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount();
  clearStarCelebration();
  notices.value = [];
  vi.useRealTimers();
});

describe("Scheme D StarUpCelebration crest", () => {
  it("remounts idle after the last celebration consumer unmounts", async () => {
    const first = mount(StarUpCelebration);
    celebrateStarUp({ source: "reading", stars: 2, prevStars: 1 });
    first.unmount();
    vi.advanceTimersByTime(STAR_CELEBRATION_DWELL_MS + STAR_CELEBRATION_LEAVE_MS);
    const second = mount(StarUpCelebration);
    mounted.push(second);
    expect(second.find(".star-up-celebration").exists()).toBe(false);
    expect(celebrationPhase.value).toBe("idle");
  });
  it("renders ceremonial 3-star arc, 14 particles, serif title, and auto-dismisses cleanly", async () => {
    const wrapper = mount(StarUpCelebration);
    mounted.push(wrapper);

    expect(wrapper.find(".star-up-celebration").exists()).toBe(false);

    celebrateStarUp({
      source: "programming",
      stars: 3,
      prevStars: 2,
      chapterEarned: 5,
      chapterThreshold: 6,
      hasBoss: true,
    });
    await wrapper.vm.$nextTick();

    const crest = wrapper.get(".star-up-celebration");
    expect(crest.classes()).toContain("tier-star3");
    expect(crest.classes()).toContain("is-enter");
    expect(crest.attributes("role")).toBe("status");
    expect(crest.attributes("aria-live")).toBe("polite");
    expect(wrapper.findAll(".star-crest-p")).toHaveLength(14);
    expect(wrapper.findAll(".star-crest-stars-arc .st-svg.is-lit")).toHaveLength(3);
    expect(wrapper.findAll(".star-crest-stars-arc .arc-star-inner.is-new")).toHaveLength(1);
    expect(wrapper.get(".star-crest-title").text()).toBe("编程练习 · 升至 ★★★");
    expect(wrapper.get(".star-crest-sub").text()).toBe(
      "本章星数 5 / 6★ · 还差 1★ 开启章节考试",
    );

    // Transitions to leaving phase after dwell window
    vi.advanceTimersByTime(STAR_CELEBRATION_DWELL_MS);
    await wrapper.vm.$nextTick();
    expect(celebrationPhase.value).toBe("leave");
    expect(wrapper.get(".star-up-celebration").classes()).toContain("is-leave");

    // Unmounts cleanly after leave animation
    vi.advanceTimersByTime(STAR_CELEBRATION_LEAVE_MS);
    await wrapper.vm.$nextTick();
    expect(activeCelebration.value).toBeNull();
    expect(wrapper.find(".star-up-celebration").exists()).toBe(false);
  });

  it("replaces previous celebration without stacking layers and resets auto-dismiss timer on rapid triggers", async () => {
    const wrapper = mount(StarUpCelebration);
    mounted.push(wrapper);

    const first = celebrateStarUp({
      source: "reading",
      stars: 2,
      prevStars: 0,
      chapterEarned: 2,
      chapterThreshold: 6,
    });
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".star-crest-title").text()).toBe("课件阅读 · 获得 ★★");
    expect(wrapper.findAll(".star-crest-stars-arc .st-svg.is-lit")).toHaveLength(2);
    expect(wrapper.findAll(".star-crest-stars-arc .st-svg.is-empty")).toHaveLength(1);
    expect(wrapper.findAll(".star-crest-stars-arc .arc-star-inner.is-new")).toHaveLength(2);

    // Advance partway through first timer, then trigger a second celebration
    vi.advanceTimersByTime(2200);
    const second = celebrateStarUp({
      source: "objective",
      stars: 2,
      prevStars: 1,
      chapterEarned: 4,
      chapterThreshold: 6,
    });
    await wrapper.vm.$nextTick();

    expect(second!.id).toBeGreaterThan(first!.id);
    // Only ONE celebration node exists — never stacked!
    expect(wrapper.findAll(".star-up-celebration")).toHaveLength(1);
    expect(wrapper.get(".star-crest-title").text()).toBe("客观题练习 · 升至 ★★");
    expect(wrapper.get(".star-up-celebration").classes()).toContain("is-enter");

    // Original timer deadline passes without dismissing the new celebration
    vi.advanceTimersByTime(1500);
    await wrapper.vm.$nextTick();
    expect(activeCelebration.value?.id).toBe(second!.id);
    expect(wrapper.get(".star-up-celebration").classes()).toContain("is-enter");

    // New celebration dismisses on its own full dwell + leave schedule
    vi.advanceTimersByTime(STAR_CELEBRATION_DWELL_MS - 1500 + STAR_CELEBRATION_LEAVE_MS);
    await wrapper.vm.$nextTick();
    expect(activeCelebration.value).toBeNull();
  });

  it("switches to the golden medallion highlight state when boss_unlocked flips true", async () => {
    const wrapper = mount(StarUpCelebration);
    mounted.push(wrapper);

    celebrateStarUp({
      source: "programming",
      stars: 3,
      prevStars: 2,
      bossUnlocked: true,
      chapterEarned: 6,
      chapterThreshold: 6,
      hasBoss: true,
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll(".star-up-celebration")).toHaveLength(1);
    expect(wrapper.get(".star-up-celebration").classes()).toContain("tier-boss_unlock");
    expect(wrapper.find(".star-crest-medallion").exists()).toBe(true);
    expect(wrapper.find(".star-crest-stars-arc").exists()).toBe(false);
    expect(wrapper.get(".star-crest-title").text()).toBe("章节考试已开启");
    expect(wrapper.get(".star-crest-sub").text()).toBe(
      "编程练习升至 ★★★ · 本章星数 6 / 6★",
    );
  });

  it("ignores calls with neither star gain nor boss unlock and clears state on session reset", async () => {
    setActivePinia(createPinia());
    const session = useSession();

    expect(
      celebrateStarUp({
        source: "objective",
        stars: 2,
        prevStars: 2,
        bossUnlocked: false,
      }),
    ).toBeNull();
    expect(activeCelebration.value).toBeNull();

    celebrateStarUp({
      source: "reading",
      stars: 1,
      prevStars: 0,
    });
    expect(activeCelebration.value).not.toBeNull();

    session.reset();
    expect(activeCelebration.value).toBeNull();
    expect(celebrationPhase.value).toBe("idle");
  });

  it("mounts globally via ToastLayer and guarantees non-blocking topbar clearance & reduced-motion CSS", async () => {
    const wrapper = mount(ToastLayer);
    mounted.push(wrapper);

    celebrateStarUp({
      source: "reading",
      stars: 3,
      prevStars: 1,
      chapterEarned: 6,
      chapterThreshold: 6,
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.find(".toast-layer").exists()).toBe(true);
    expect(wrapper.find(".star-up-celebration").exists()).toBe(true);
    expect(wrapper.get(".star-crest-title").text()).toBe("课件阅读 · 升至 ★★★");

    const sfcSource = readFileSync(
      resolve(process.cwd(), "src/shared/StarUpCelebration.vue"),
      "utf8",
    );
    expect(sfcSource).toMatch(/\.star-up-celebration\s*\{[^}]*position:\s*fixed;/s);
    expect(sfcSource).toMatch(/\.star-up-celebration\s*\{[^}]*top:\s*max\(68px,/s);
    expect(sfcSource).toMatch(/\.star-up-celebration\s*\{[^}]*pointer-events:\s*none;/s);
    expect(sfcSource).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(sfcSource).toMatch(/html\[data-reduced-motion="true"\]\s*\.star-crest-particles/);
  });
});
