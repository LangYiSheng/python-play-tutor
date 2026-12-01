import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import LectureStage from "../src/features/learning/LectureStage.vue";
import { mediaCache } from "../src/shared/mediaCache";
import { createPinia, setActivePinia } from "pinia";
import { api } from "../src/shared/api";

vi.mock("../src/shared/api", () => ({ api: { get: vi.fn(), blob: vi.fn() } }));
vi.mock("../src/shared/session", () => ({ useSession: () => ({ classroomId: 7 }) }));

type LectureVm = InstanceType<typeof LectureStage>;

const wrappers: VueWrapper<LectureVm>[] = [];
const pages = [
  { page_no: 1, text: "for i in range(3):", audio: true, audio_seconds: 20 },
  { page_no: 3, text: "第三页", audio: true, audio_seconds: 30 },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  vi.mocked(api.get).mockResolvedValue({ pages });
  vi.mocked(api.blob).mockResolvedValue(new Blob(["audio"]));
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:current"),
    revokeObjectURL: vi.fn(),
  });
  mediaCache.clear();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount());
  mediaCache.clear();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function player(pageNo = 1) {
  const w = mount(LectureStage, {
    props: { materialId: 3, pageNo, totalPages: 3 },
  });
  wrappers.push(w);
  return w;
}

it("hides an entirely silent material and restores narration engine when switching to narrated material", async () => {
  vi.mocked(api.get).mockResolvedValueOnce({
    pages: [{ page_no: 1, text: "仅文字", audio: false }],
  });
  const w = player();
  await flushPromises();
  expect(w.find(".lecture-audio-engine").exists()).toBe(false);
  expect(w.vm.hasPlayableAudio).toBe(false);
  expect(w.emitted("availability")?.at(-1)).toEqual([false]);
  expect(api.blob).not.toHaveBeenCalled();

  await w.setProps({ materialId: 8 });
  await flushPromises();
  expect(w.find(".lecture-audio-engine").exists()).toBe(true);
  expect(w.vm.hasPlayableAudio).toBe(true);
  expect(w.emitted("availability")?.at(-1)).toEqual([true]);
});

it("shows an honest load failure instead of claiming the document is silent", async () => {
  vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"));
  const w = player();
  await flushPromises();
  expect(w.vm.audioError).toContain("讲解暂时无法加载");
  expect(w.vm.hasNarration).toBe(true);
  expect(w.vm.hasPlayableAudio).toBe(false);
});

it("seeks across the full narrated document and applies the offset after page audio loads", async () => {
  const w = player();
  await flushPromises();
  expect(w.vm.totalDuration).toBe(50);
  expect(w.vm.globalPosition).toBe(0);

  w.vm.seekGlobal(25);
  expect(w.emitted("page")?.at(-1)).toEqual([3]);

  await w.setProps({ pageNo: 3 });
  await flushPromises();
  const element = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(element, "duration", { value: 30 });
  await w.get("audio").trigger("loadedmetadata");
  expect(element.currentTime).toBe(5);
  expect(w.vm.globalPosition).toBe(25);
  expect(w.emitted("timeline")?.at(-1)).toEqual([
    [
      { pageNo: 1, start: 0, seconds: 20 },
      { pageNo: 3, start: 20, seconds: 30 },
    ],
  ]);
});

it("does not request server-rendered page images, even between narrated pages", async () => {
  const w = player(2);
  await flushPromises();
  expect(api.blob).not.toHaveBeenCalled();
  expect(w.vm.canPlay).toBe(false);
  expect(w.vm.emptyHint).toContain("这一页还没有");
});

it("drops an old page's delayed audio and preserves Python whitespace", async () => {
  let finish!: (blob: Blob) => void;
  vi.mocked(api.blob).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const w = player();
  await flushPromises();
  expect(w.vm.currentLine).toContain("for i in range(3):");

  await w.setProps({ pageNo: 3 });
  await flushPromises();
  finish(new Blob(["old"]));
  await flushPromises();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(w.get("audio").attributes("src")).toBe("blob:current");

  await w.setProps({ pageNo: 2 });
  expect(w.find("audio").exists()).toBe(false);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  w.unmount();
  wrappers.splice(wrappers.indexOf(w), 1);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:current");
});

it("reuses cached audio when returning to a narrated page", async () => {
  const w = player();
  await flushPromises();
  expect(api.blob).toHaveBeenCalledTimes(1);
  await w.setProps({ pageNo: 3 });
  await flushPromises();
  expect(api.blob).toHaveBeenCalledTimes(2);
  await w.setProps({ pageNo: 1 });
  await flushPromises();
  expect(api.blob).toHaveBeenCalledTimes(2);
  expect(w.get("audio").attributes("src")).toBe("blob:current");
});

it("ignores a material response arriving after a switch or unmount", async () => {
  let finish!: (data: unknown) => void;
  vi.mocked(api.get).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const w = player();
  await w.setProps({ materialId: 9 });
  await flushPromises();
  finish({ pages: [{ page_no: 1, text: "旧资料", audio: true }] });
  await flushPromises();
  expect(w.vm.currentLine).not.toContain("旧资料");
  expect(api.blob).toHaveBeenCalledTimes(1);
  w.unmount();
  wrappers.splice(wrappers.indexOf(w), 1);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:current");
});

it("applies speed, volume, mute, and subtitle toggles to audio and persists preferences", async () => {
  const w = player();
  await flushPromises();
  const audioEl = w.get("audio").element as HTMLAudioElement;

  w.vm.setSpeed(1.5);
  await flushPromises();
  expect(audioEl.playbackRate).toBe(1.5);
  expect(localStorage.getItem("narration-speed")).toBe("1.5");

  w.vm.setVolume(45);
  await flushPromises();
  expect(audioEl.volume).toBeCloseTo(0.45);
  expect(audioEl.muted).toBe(false);
  expect(localStorage.getItem("narration-volume")).toBe("45");

  w.vm.toggleMute();
  await flushPromises();
  expect(audioEl.muted).toBe(true);
  expect(localStorage.getItem("narration-muted")).toBe("true");

  w.vm.toggleMute();
  await flushPromises();
  expect(audioEl.muted).toBe(false);
  expect(w.vm.volume).toBe(45);

  expect(w.vm.subtitlesVisible).toBe(true);
  w.vm.toggleSubtitles();
  await flushPromises();
  expect(w.vm.subtitlesVisible).toBe(false);
  expect(localStorage.getItem("narration-subtitles")).toBe("false");
});

it("preserves manifest load error across page flips and clears it only when switching materials", async () => {
  vi.mocked(api.get).mockRejectedValueOnce(new Error("manifest offline"));
  const w = player(1);
  await flushPromises();
  expect(w.vm.audioError).toContain("讲解暂时无法加载");
  expect(w.vm.hasNarration).toBe(true);

  // Flipping pages must NOT wipe manifestError or drop hasNarration to false
  await w.setProps({ pageNo: 2 });
  await flushPromises();
  expect(w.vm.audioError).toContain("讲解暂时无法加载");
  expect(w.vm.hasNarration).toBe(true);

  await w.setProps({ pageNo: 3 });
  await flushPromises();
  expect(w.vm.audioError).toContain("讲解暂时无法加载");
  expect(w.vm.hasNarration).toBe(true);

  // Switching to another material whose manifest loads succeeds and clears manifestError
  await w.setProps({ materialId: 9, pageNo: 1 });
  await flushPromises();
  expect(w.vm.audioError).toBe("");
  expect(w.vm.hasPlayableAudio).toBe(true);
});

it("surfaces readable mediaError and clears wantsPlay when audio.play() rejects on manual play or auto-resume", async () => {
  const playSpy = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(new DOMException("Autoplay blocked", "NotAllowedError"));

  const w = player(1);
  await flushPromises();
  const audioEl = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });

  // 1) Manual play rejection clears wantsPlay & playing and exposes readable error
  w.vm.togglePlay();
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(1);
  expect(w.vm.playing).toBe(false);
  expect(w.vm.audioError).toContain("音频无法播放");

  // Flipping to page 3 and firing canplay must NOT auto-resume because wantsPlay was reset
  playSpy.mockResolvedValueOnce(undefined);
  await w.setProps({ pageNo: 3 });
  await flushPromises();
  expect(w.vm.audioError).toBe("");
  await w.get("audio").trigger("canplay");
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(1);

  // 2) Auto-resume rejection on next page after successful manual play on page 1
  await w.setProps({ pageNo: 1 });
  await flushPromises();
  const page1Audio = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(page1Audio, "paused", { configurable: true, value: true });
  w.vm.togglePlay();
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(2);
  expect(w.vm.audioError).toBe("");

  playSpy.mockRejectedValueOnce(new DOMException("Blocked", "NotAllowedError"));
  await w.setProps({ pageNo: 3 });
  await flushPromises();
  await w.get("audio").trigger("canplay");
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(3);
  expect(w.vm.playing).toBe(false);
  expect(w.vm.audioError).toContain("音频无法播放");

  // Subsequent canplay must not keep retrying automatically
  playSpy.mockResolvedValueOnce(undefined);
  await w.get("audio").trigger("canplay");
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(3);
});

it("keeps the same audio element and currentTime intact when pageReady flickers on the same page", async () => {
  const playSpy = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);
  const pauseSpy = vi.mocked(HTMLMediaElement.prototype.pause);

  const w = mount(LectureStage, {
    props: { materialId: 3, pageNo: 1, totalPages: 3, pageReady: true },
  });
  wrappers.push(w);
  await flushPromises();

  const audioEl = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  w.vm.togglePlay();
  await flushPromises();
  audioEl.currentTime = 23;
  Object.defineProperty(audioEl, "paused", { configurable: true, value: false });
  await w.get("audio").trigger("play");
  await w.get("audio").trigger("timeupdate");

  const pausesBefore = pauseSpy.mock.calls.length;
  await w.setProps({ pageReady: false });
  await flushPromises();
  expect(w.get("audio").element).toBe(audioEl);
  expect((w.get("audio").element as HTMLAudioElement).currentTime).toBe(23);
  expect(w.vm.playing).toBe(true);

  await w.setProps({ pageReady: true });
  await flushPromises();
  expect(w.get("audio").element).toBe(audioEl);
  expect((w.get("audio").element as HTMLAudioElement).currentTime).toBe(23);
  expect(pauseSpy.mock.calls.length).toBe(pausesBefore);
  expect(playSpy).toHaveBeenCalledTimes(1);
});

it("emits pausedByBlockActive only when active playback is interrupted by a block, emits manualPause on user pause, and auto-resumes via autoResumeSeq only on playable slides", async () => {
  const playSpy = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);

  const w = mount(LectureStage, {
    props: {
      materialId: 3,
      pageNo: 1,
      totalPages: 3,
      pageReady: true,
      pausedByBlock: false,
      autoResumeSeq: 0,
    },
  });
  wrappers.push(w);
  await flushPromises();

  // Entering block while silent does NOT emit pausedByBlockActive
  await w.setProps({ pausedByBlock: true });
  await flushPromises();
  expect(w.emitted("pausedByBlockActive")).toBeUndefined();

  // Return to slide 1, start playing, then user manually pauses -> emits manualPause
  await w.setProps({ pausedByBlock: false });
  await flushPromises();
  const audioEl = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  w.vm.togglePlay();
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(1);
  expect(w.vm.playing).toBe(true);

  w.vm.togglePlay();
  await flushPromises();
  expect(w.vm.playing).toBe(false);
  expect(w.emitted("manualPause")).toHaveLength(1);

  // Start playing again, then enter exercise block -> emits pausedByBlockActive
  w.vm.togglePlay();
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(2);
  await w.setProps({ pausedByBlock: true });
  await flushPromises();
  expect(w.emitted("pausedByBlockActive")).toHaveLength(1);
  expect(w.vm.playing).toBe(false);

  // Exiting block onto silent page 2 with autoResumeSeq does NOT play
  await w.setProps({ pausedByBlock: false, pageNo: 2, autoResumeSeq: 1 });
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(2);

  // Exiting block onto playable page 3 with autoResumeSeq DOES auto-resume (and surfaces mediaError if blocked)
  await w.setProps({ pageNo: 3, autoResumeSeq: 2 });
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(3);
  expect(w.vm.playing).toBe(true);
});

it("clears wantsPlay on audio fetch failure and <audio @error>, and never marks failed/unstarted audio as pausedByBlockActive", async () => {
  const playSpy = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);

  // 1) Audio fetch failure during auto-resume onto page 1 clears wantsPlay so flipping to page 3 stays silent!
  vi.mocked(api.blob)
    .mockRejectedValueOnce(new Error("audio fetch failed"))
    .mockResolvedValue(new Blob(["audio-page-3"]));

  const w = mount(LectureStage, {
    props: {
      materialId: 3,
      pageNo: 1,
      totalPages: 3,
      pageReady: true,
      pausedByBlock: false,
      autoResumeSeq: 1,
    },
  });
  wrappers.push(w);
  await flushPromises();

  expect(w.vm.audioError).toContain("音频暂时无法播放");
  expect(w.vm.playing).toBe(false);
  expect(playSpy).not.toHaveBeenCalled();

  // Entering an exercise block from this failed state MUST NOT emit pausedByBlockActive
  await w.setProps({ pausedByBlock: true });
  await flushPromises();
  expect(w.emitted("pausedByBlockActive")).toBeUndefined();

  // Returning to page 3 whose audio loads fine MUST NOT auto-play (wantsPlay was cleared on failure)
  await w.setProps({ pausedByBlock: false, pageNo: 3 });
  await flushPromises();
  await w.get("audio").trigger("canplay");
  await flushPromises();
  expect(playSpy).not.toHaveBeenCalled();

  // 2) <audio @error> clears wantsPlay & playing so flipping to another page does NOT suddenly start playing
  const audioPage3 = w.get("audio").element as HTMLAudioElement;
  Object.defineProperty(audioPage3, "paused", { configurable: true, value: true });
  w.vm.togglePlay();
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(1);
  expect(w.vm.playing).toBe(true);

  await w.get("audio").trigger("error");
  await flushPromises();
  expect(w.vm.playing).toBe(false);
  expect(w.vm.audioError).toContain("音频无法播放");

  // Entering block after <audio @error> does NOT emit pausedByBlockActive
  await w.setProps({ pausedByBlock: true });
  await flushPromises();
  expect(w.emitted("pausedByBlockActive")).toBeUndefined();

  // Flipping back to page 1 (now succeeding) and firing canplay MUST stay silent!
  await w.setProps({ pausedByBlock: false, pageNo: 1 });
  await flushPromises();
  await w.get("audio").trigger("canplay");
  await flushPromises();
  expect(playSpy).toHaveBeenCalledTimes(1);

  // 3) Cold unstarted auto-resume (audio blob still pending, never started playing) entering block does NOT emit pausedByBlockActive
  let resolveSlowBlob!: (blob: Blob) => void;
  mediaCache.clear();
  vi.mocked(api.blob).mockImplementationOnce(
    () =>
      new Promise<Blob>((resolve) => {
        resolveSlowBlob = resolve;
      }),
  );
  await w.setProps({ pageNo: 3, autoResumeSeq: 2 });
  await flushPromises();
  expect(w.vm.playing).toBe(false);

  await w.setProps({ pausedByBlock: true });
  await flushPromises();
  expect(w.emitted("pausedByBlockActive")).toBeUndefined();
  resolveSlowBlob(new Blob(["late"]));
  await flushPromises();
});
