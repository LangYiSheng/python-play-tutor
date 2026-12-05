import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import {
  useChapterParticipation,
  type ParticipationSample,
} from "../src/features/learning/useChapterParticipation";
import { api, notices } from "../src/shared/api";
import { activeCelebration, clearStarCelebration } from "../src/shared/starCelebration";
import { useSession } from "../src/shared/session";
import { makeTaskChapter } from "./chapterTaskFixtures";

let wrapper: VueWrapper | undefined;

beforeEach(() => {
  setActivePinia(createPinia());
  notices.value = [];
  clearStarCelebration();
});

afterEach(async () => {
  wrapper?.unmount();
  await flushPromises();
  clearStarCelebration();
  vi.restoreAllMocks();
});

function setup(value: ParticipationSample) {
  const session = useSession();
  session.user = { id: 1, role: "student", name: "同学", student_id: "10" };
  session.classroomId = 2;
  const sample = ref<ParticipationSample | null>(value);
  const task = {
    id: "reading:3:4",
    material_id: 4,
    title: "资料",
    kind: "reading" as const,
    task_role: "required" as const,
    stars: 0,
    max_stars: 3,
    current: 0,
    total: 2,
    unit: "页",
    required: true,
    completed: false,
    locked: false,
    lock_reason: null,
  };
  session.taskChapters = [
    makeTaskChapter({ id: 3, title: "第一章", order_index: 1, completed: false, tasks: [task] }),
  ];
  const post = vi.spyOn(api, "post").mockResolvedValue(task);
  wrapper = mount(
    defineComponent({
      setup() {
        useChapterParticipation(3, 4, sample);
        return () => h("main");
      },
    }),
  );
  return { sample, post, session };
}

it("sends displayed slide page IDs to /chapter-tasks/reading/heartbeat and stops when covered", async () => {
  const { sample, post, session } = setup({ visible: true, page_id: 82 });
  await flushPromises();
  sample.value = { visible: true, page_id: 94 };
  await flushPromises();
  sample.value = null;
  await flushPromises();
  expect(
    post.mock.calls.map(([url, body]) => {
      const payload = body as Record<string, unknown>;
      return [url, payload.classroom_id, payload.chapter_id, payload.material_id, payload.page_id, payload.visible];
    }),
  ).toEqual([
    ["/chapter-tasks/reading/heartbeat", 2, 3, 4, 82, true],
    ["/chapter-tasks/reading/heartbeat", 2, 3, 4, 94, true],
    ["/chapter-tasks/reading/heartbeat", 2, 3, 4, 94, false],
  ]);
  await session.flushParticipation();
  expect(post).toHaveBeenCalledTimes(3);
});

it("sends only slide reading fields (no video telemetry) and notifies on reading star gain", async () => {
  const { post, session } = setup({ visible: true, page_id: 82 });
  const refresh = vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);
  post.mockResolvedValueOnce({
    id: "reading:3:4",
    material_id: 4,
    title: "资料",
    kind: "reading",
    stars: 2,
    max_stars: 3,
    required: true,
    completed: true,
    locked: false,
    lock_reason: null,
    current: 2,
    total: 2,
    unit: "页",
  });
  await session.flushParticipation();
  await flushPromises();
  const lastBody = post.mock.lastCall?.[1] as Record<string, unknown>;
  expect(lastBody).not.toHaveProperty("position");
  expect(lastBody).not.toHaveProperty("playing");
  expect(lastBody).not.toHaveProperty("playback_rate");
  expect(lastBody).not.toHaveProperty("seconds");
  expect(activeCelebration.value).toMatchObject({
    source: "reading",
    tier: "star2",
    stars: 2,
    prevStars: 0,
    bossUnlocked: false,
    title: "课件阅读 · 获得 ★★",
  });
  expect(notices.value.some((n) => n.text.includes("课件阅读升星"))).toBe(false);
  expect(refresh).toHaveBeenCalledWith({ force: true });
});

it("retries the same packet before sending later evidence and isolates classroom switches", async () => {
  const { post, sample, session } = setup({ visible: true, page_id: 82 });
  post.mockRejectedValueOnce(new Error("离线"));
  await flushPromises();
  sample.value = { visible: true, page_id: 94 };
  await flushPromises();
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[2]?.[1]).toMatchObject({ page_id: 94, sequence: 2 });
  session.classroomId = 5;
  await session.flushParticipation();
  expect(post).toHaveBeenCalledTimes(3);
});

it("celebrates the first Boss unlock exactly once even when the reading task already has three stars", async () => {
  const { session, sample, post } = setup({ visible: true, page_id: 82 });
  const chapter = session.taskChapters[0]!;
  chapter.boss_summary.total = 1;
  chapter.boss_unlocked = false;
  chapter.threshold_stars = 4;
  chapter.earned_stars = 3;
  chapter.tasks[0]!.stars = 3;
  post.mockResolvedValue({ ...chapter.tasks[0], chapter_stars_earned: 4, boss_unlocked: true });
  vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);
  await flushPromises();
  expect(activeCelebration.value).toMatchObject({ tier: "boss_unlock", stars: 3, prevStars: 3 });
  const firstId = activeCelebration.value!.id;
  sample.value = { visible: true, page_id: 94 };
  await flushPromises();
  expect(activeCelebration.value!.id).toBe(firstId);
});

it("keeps the newer reader's stars when an earlier heartbeat arrives after re-entry", async () => {
  const { session, post } = setup({ visible: true, page_id: 82 });
  const before = { ...session.taskChapters[0]!.tasks[0]! };
  let release!: (value: unknown) => void;
  post.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);
  await flushPromises();
  post.mockResolvedValue({ ...before, stars: 3, completed: true });
  const reader = mount(defineComponent({
    setup() {
      useChapterParticipation(3, 4, ref({ visible: true, page_id: 94 }));
      return () => h("main");
    },
  }));
  try {
    await flushPromises();
    const firstId = activeCelebration.value!.id;
    release(before);
    await flushPromises();
    expect(session.taskChapters[0]!.tasks[0]!.stars).toBe(3);
    expect(activeCelebration.value!.id).toBe(firstId);
  } finally {
    reader.unmount();
  }
});
