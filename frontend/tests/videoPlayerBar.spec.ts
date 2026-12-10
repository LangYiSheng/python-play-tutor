import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { computed, defineComponent, h, ref } from "vue";
import LessonMaterial from "../src/features/learning/LessonMaterial.vue";
import VideoPlayerBar from "../src/features/learning/VideoPlayerBar.vue";
import type { useLessonVideo } from "../src/features/learning/useLessonVideo";
import {
  createWorkspaceSidebar,
  provideWorkspaceSidebar,
} from "../src/shared/workspaceSidebar";
import { provideWorkspaceFullscreen } from "../src/features/learning/workspaceFullscreen";

const mounted: VueWrapper[] = [];
let pinia: Pinia;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  localStorage.clear();
});

afterEach(() => {
  while (mounted.length) {
    mounted.pop()?.unmount();
  }
  vi.restoreAllMocks();
});

describe("VideoPlayerBar & unified LessonMaterial video controls", () => {
  it("renders custom warm-paper video progress bar instead of native controls, supports play/pause, seeking, speed, volume, widescreen, and workspace fullscreen", async () => {
    const videoRef = ref<HTMLVideoElement | undefined>(undefined);
    const playSpy = vi.fn(() => Promise.resolve());
    const pauseSpy = vi.fn();
    const seekSpy = vi.fn();
    const updateTimeSpy = vi.fn();
    const restoreSpy = vi.fn();
    const sidebar = createWorkspaceSidebar();
    const fsActive = ref(false);
    const toggleFullscreen = vi.fn(async () => {
      fsActive.value = !fsActive.value;
    });
    const exitFullscreen = vi.fn(async () => {
      fsActive.value = false;
    });

    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        provideWorkspaceFullscreen({
          isFullscreen: computed(() => fsActive.value),
          isFallbackFullscreen: ref(false),
          toggleFullscreen,
          exitFullscreen,
        });
        return () =>
          h(LessonMaterial, {
            material: {
              id: 707,
              title: "循环与街灯演示",
              kind: "video",
              status: "ready",
              duration_seconds: 120,
              pages: [],
            } as never,
            fileUrl: "",
            usesPdfReader: false,
            pdfPage: 1,
            pageIndex: 0,
            mediaBlob: "blob:demo-video-707",
            mediaError: "",
            video: {
              videoElement: videoRef,
              videoTime: ref(0),
              resetVideo: vi.fn(),
              updateTime: updateTimeSpy,
              seekVideo: seekSpy,
              restoreVideoPosition: restoreSpy,
            } as unknown as ReturnType<typeof useLessonVideo>,
          });
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // 1) Native browser controls attribute is removed; custom warm-paper bar is mounted
    const videoEl = wrapper.get("video.course-video").element as HTMLVideoElement;
    expect(videoEl.hasAttribute("controls")).toBe(false);
    expect(wrapper.find(".lesson-player-bar.is-video-player").exists()).toBe(true);
    expect(wrapper.get(".lpb-clock").text()).toBe("00:00 / 02:00");

    let paused = true;
    Object.defineProperty(videoEl, "paused", { get: () => paused, configurable: true });
    Object.defineProperty(videoEl, "duration", { get: () => 120, configurable: true });
    videoEl.play = playSpy as unknown as HTMLVideoElement["play"];
    videoEl.pause = pauseSpy;
    videoRef.value = videoEl;

    // 2) Unified click window: single-click toggles playback; fast double-click toggles fullscreen only; slow double-click (300ms) never triggers both
    vi.useFakeTimers();
    try {
      await wrapper.get(".course-video-stage").trigger("click");
      expect(playSpy).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(260);
      expect(playSpy).toHaveBeenCalledTimes(1);
      paused = false;
      videoEl.dispatchEvent(new Event("play"));
      await flushPromises();
      expect(wrapper.find(".course-video-center-badge").exists()).toBe(false);
      expect(wrapper.get(".lpb-play-btn").attributes("aria-label")).toBe("暂停视频");

      // Fast double-click (120ms apart) cancels pending single-click and toggles fullscreen only
      await wrapper.get(".course-video-stage").trigger("click");
      vi.advanceTimersByTime(120);
      await wrapper.get(".course-video-stage").trigger("click");
      await wrapper.get(".course-video-stage").trigger("dblclick");
      vi.advanceTimersByTime(300);
      expect(pauseSpy).toHaveBeenCalledTimes(0);
      expect(toggleFullscreen).toHaveBeenCalledTimes(1);
      // Exit fullscreen back for remaining checks
      await toggleFullscreen();
      toggleFullscreen.mockClear();

      // Slow double-click (300ms apart + native dblclick) must never trigger both play/pause AND fullscreen
      await wrapper.get(".course-video-stage").trigger("click");
      vi.advanceTimersByTime(300);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      paused = true;
      await wrapper.get(".course-video-stage").trigger("click");
      await wrapper.get(".course-video-stage").trigger("dblclick");
      expect(toggleFullscreen).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(300);
      expect(toggleFullscreen).toHaveBeenCalledTimes(0);
      expect(playSpy).toHaveBeenCalledTimes(2);
      paused = false;
    } finally {
      vi.useRealTimers();
    }

    // 3) Keyboard seeking on progress slider invokes video.seekVideo cleanly
    const slider = wrapper.get('.lpb-seg-track-wrap[role="slider"]');
    await slider.trigger("keydown", { key: "ArrowRight" });
    expect(seekSpy).toHaveBeenLastCalledWith(5);
    await slider.trigger("keydown", { key: "End" });
    expect(seekSpy).toHaveBeenLastCalledWith(120);
    await slider.trigger("keydown", { key: "Home" });
    expect(seekSpy).toHaveBeenLastCalledWith(0);

    // 4) Speed menu updates playbackRate, closes, and returns focus to speed trigger button
    await wrapper.get(".lpb-speed-btn").trigger("click");
    expect(wrapper.get(".lesson-player-bar").attributes("data-escape-layer")).toBe("true");
    const opt15 = wrapper
      .findAll(".lpb-speed-opt")
      .find((b) => b.text().trim() === "1.5x");
    expect(opt15).toBeTruthy();
    await opt15!.trigger("click");
    expect(videoEl.playbackRate).toBe(1.5);
    expect(wrapper.get(".lpb-speed-btn").text().trim()).toBe("1.5x");
    expect(localStorage.getItem("video-speed")).toBe("1.5");
    expect(document.activeElement).toBe(wrapper.get(".lpb-speed-btn").element);

    // 5) Volume mute toggle updates video.muted & icon state
    await wrapper.get(".lpb-vol-btn").trigger("click");
    expect(videoEl.muted).toBe(true);
    expect(wrapper.get(".lpb-vol-btn").attributes("aria-label")).toBe("取消静音");
    await wrapper.get(".lpb-vol-btn").trigger("click");
    expect(videoEl.muted).toBe(false);

    // 6) Widescreen button collapses/expands workspace sidebar; fullscreen delegates to workspace fullscreen
    expect(sidebar.collapsed.value).toBe(false);
    await wrapper.get(".lpb-wide-btn").trigger("click");
    expect(sidebar.collapsed.value).toBe(true);
    await wrapper.get(".lpb-full-btn").trigger("click");
    expect(toggleFullscreen).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".lpb-full-btn").attributes("aria-pressed")).toBe("true");

    // 7) Fatal MediaError (decode/src not supported) disables playback and reports truthful message
    Object.defineProperty(videoEl, "error", {
      value: { code: 4 },
      configurable: true,
    });
    videoEl.dispatchEvent(new Event("error"));
    await flushPromises();
    expect(wrapper.get(".lpb-subtitle.is-error").text()).toContain("不支持此视频格式");
    expect((wrapper.get(".lpb-play-btn").element as HTMLButtonElement).disabled).toBe(true);
  });

  it("handles Escape to close speed popover cleanly and Spacebar play/pause without intercepting typing", async () => {
    const wrapper = mount(VideoPlayerBar, {
      attachTo: document.body,
      props: {
        materialId: 88,
        currentTime: 10,
        duration: 60,
        playing: false,
        ready: true,
        speed: 1,
        volume: 80,
        muted: false,
      },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Spacebar emits togglePlay when focus is neutral
    const spaceEvt = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(spaceEvt);
    expect(spaceEvt.defaultPrevented).toBe(true);
    expect(wrapper.emitted("togglePlay")).toHaveLength(1);

    // Open speed menu -> Spacebar does not toggle play; Escape closes menu and restores trigger focus
    await wrapper.get(".lpb-speed-btn").trigger("click");
    expect(wrapper.find(".lpb-speed-popover").exists()).toBe(true);
    const spaceWhileMenu = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(spaceWhileMenu);
    expect(spaceWhileMenu.defaultPrevented).toBe(false);
    expect(wrapper.emitted("togglePlay")).toHaveLength(1);

    const escEvt = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(escEvt);
    await flushPromises();
    expect(escEvt.defaultPrevented).toBe(true);
    expect(wrapper.find(".lpb-speed-popover").exists()).toBe(false);
  });

  it("offers an in-place retry action when video blob download fails", async () => {
    const sidebar = createWorkspaceSidebar();
    const mediaBlob = ref("");
    const mediaError = ref("网络连接中断，视频加载失败");
    const mediaLoading = ref(false);
    const onRetryMedia = vi.fn();
    const Host = defineComponent({
      setup() {
        provideWorkspaceSidebar(sidebar);
        return () =>
          h(LessonMaterial, {
            material: {
              id: 707,
              title: "循环与街灯演示",
              kind: "video",
              status: "ready",
              duration_seconds: 120,
              pages: [],
            } as never,
            fileUrl: "/api/materials/707/file?classroom_id=1",
            usesPdfReader: false,
            pdfPage: 1,
            pageIndex: 0,
            mediaBlob: mediaBlob.value,
            mediaError: mediaError.value,
            mediaLoading: mediaLoading.value,
            video: {
              videoElement: ref<HTMLVideoElement>(),
              videoTime: ref(0),
              videoDuration: ref(120),
              restoreVideoPosition: vi.fn(),
              updateTime: vi.fn(),
              seekVideo: vi.fn(),
              flushVideoProgress: vi.fn(),
              resetVideo: vi.fn(),
            } as unknown as ReturnType<typeof useLessonVideo>,
            onRetryMedia,
          });
      },
    });
    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.get(".video-load-notice").text()).toContain("网络连接中断");
    const retryBtn = wrapper.get(".video-retry-btn");
    expect((retryBtn.element as HTMLButtonElement).disabled).toBe(false);
    await retryBtn.trigger("click");
    expect(onRetryMedia).toHaveBeenCalledTimes(1);

    mediaLoading.value = true;
    await flushPromises();
    expect((wrapper.get(".video-retry-btn").element as HTMLButtonElement).disabled).toBe(true);

    mediaLoading.value = false;
    mediaError.value = "";
    mediaBlob.value = "blob:http://localhost/recovered-video";
    await flushPromises();
    expect(wrapper.find(".video-load-notice").exists()).toBe(false);
    expect(wrapper.find("video.course-video").exists()).toBe(true);
  });
});
