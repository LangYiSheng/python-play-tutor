import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent, h, nextTick, ref } from "vue";
import townMetaRaw from "../public/assets/maps/town_hub_meta.json";

const capturedWorldCallbacks = vi.hoisted(() => ({
  current: null as import("../src/game/world/types").WorldCallbacks | null,
}));

vi.mock("phaser", () => ({
  default: {
    Scene: class {},
    Math: {
      Clamp: (v: number, min: number, max: number) =>
        Math.min(max, Math.max(min, v)),
      Linear: (a: number, b: number, t: number) => a + (b - a) * t,
    },
    BlendModes: { ADD: 1 },
  },
}));

vi.mock("../src/game/adapters/world", () => ({
  createWorld: vi.fn(
    (
      _el: HTMLElement,
      _player: unknown,
      _npcs: unknown,
      _flags: unknown,
      callbacks: import("../src/game/world/types").WorldCallbacks,
    ) => {
      capturedWorldCallbacks.current = callbacks;
      return {
        setPaused: vi.fn(),
        setAutoRun: vi.fn(),
        setVolume: vi.fn(),
        mute: vi.fn(),
        direction: vi.fn(),
        setReducedMotion: vi.fn(),
        setEnvironmentOverrides: vi.fn(),
        setDebugConfig: vi.fn(),
        setRuntime: vi.fn(),
        setPlayer: vi.fn(),
        setNpcs: vi.fn(),
        setFlags: vi.fn(),
        setStageContext: vi.fn(),
        syncRuntime: vi.fn(),
        syncPlayer: vi.fn(),
        guide: vi.fn(),
        interact: vi.fn(),
        getMapPosition: vi.fn(() => null),
        dismissSpeech: vi.fn(),
        destroy: vi.fn(),
      };
    },
  ),
}));

import { api, ApiError } from "../src/shared/api";
import { PdfDocumentCache, type PdfDocumentLike } from "../src/shared/pdfCache";
import { MediaCache } from "../src/shared/mediaCache";
import { useSession } from "../src/shared/session";
import { clearMapPreviewCache, paintMapPreview } from "../../shared/world/mapRender";
import { router } from "../src/app/router";
import WorldCanvas from "../src/features/WorldCanvas.vue";
import LibraryWorkspace from "../src/features/LibraryWorkspace.vue";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import LearningSupportPanel from "../src/features/support/LearningSupportPanel.vue";
import AssistantPanel from "../src/features/assistant/AssistantPanel.vue";
import { createTownScene } from "../src/game/world/scene";
import {
  useChapterParticipation,
  type ParticipationSample,
} from "../src/features/learning/useChapterParticipation";
import { useLessonSource } from "../src/features/learning/useLessonSource";
import { fetchInsertedPages } from "../src/features/learning/insertedPagesApi";
import {
  buildChapterMapOptions,
  computeFittedMapWidth,
  computeMarkerPercentPosition,
  filterMapChoices,
  targetIcon,
} from "../src/features/mapTargets";
import {
  buildDocumentOutline,
  buildMaterialKnowledgeGoals,
  buildVideoOutline,
  collectConfirmedVisitedPages,
  mergeReadingChapterTask,
  resolveMaterialChapterId,
} from "../src/features/learning/lessonOutline";
import {
  TownHubController,
  createColliderSpatialGrid,
  hitsColliderGrid,
  hitsColliderLinear,
  stepSmoothPosition,
} from "../src/game/world/townHub";
import type { TownMeta } from "../src/game/world/townMeta";
import type {
  Activity,
  AssessmentAttempt,
  Player,
  World,
} from "../src/shared/types";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

function makeWorld(playerOverrides: Partial<Player> = {}): World {
  return {
    default_role: null,
    player: {
      map_key: "town_hub",
      tile_x: 28,
      tile_y: 38,
      direction: "down",
      ...playerOverrides,
    },
    npcs: [],
    chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
    current_chapter_id: 1,
    unlocked_chapter_ids: [1],
    flags: [],
  };
}

const DEFAULT_ASSESSMENT_QUESTIONS: Activity["questions"] = [
  {
    id: "q1",
    title: "第一题",
    kind: "boolean",
    prompt: "True?",
    options: [],
    samples: [],
  },
  {
    id: "q2",
    title: "第二题",
    kind: "boolean",
    prompt: "False?",
    options: [],
    samples: [],
  },
];

function makeAssessmentPaper(
  overrides: Partial<AssessmentAttempt> = {},
): AssessmentAttempt {
  return {
    id: "attempt-1",
    status: "grading",
    revision: 2,
    locked: true,
    legacy: false,
    score: null,
    max_score: 100,
    correct_count: 0,
    total: 2,
    completed: false,
    passed: false,
    question_ids: ["q1", "q2"],
    answers: [
      { question_id: "q1", answer: true },
      { question_id: "q2", answer: false },
    ],
    results: [
      {
        id: "sub-1",
        activity_id: "exam-1",
        question_id: "q1",
        mode: "submit",
        status: "queued",
        feedback: { detail: "判题中" },
        created_at: "2026-12-03T00:00:00Z",
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearMapPreviewCache();
  capturedWorldCallbacks.current = null;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  clearMapPreviewCache();
});

describe("Wave 2 Track 4 high-concurrency guards and equivalence", () => {
  it("FE-01: coalesces 10 rapid walking steps into 2 PUTs and waits for source confirmation before portal transition", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    session.world = makeWorld();

    const pendingPuts: {
      body: { classroom_id?: number; map_key: string; tile_x: number; tile_y: number; direction: string };
      resolve: (p: Player) => void;
    }[] = [];

    let putCallCount = 0;
    const origRequest = api.request.bind(api);
    vi.spyOn(api, "request").mockImplementation((path, init) => {
      if (path === "/world/position" && init?.method === "PUT") {
        putCallCount += 1;
        const body = JSON.parse(String(init.body)) as (typeof pendingPuts)[number]["body"];
        return new Promise<Player>((resolve) => {
          pendingPuts.push({ body, resolve });
        }) as never;
      }
      return origRequest(path, init);
    });
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path) => {
      if (path === "/world/transition") {
        const destPlayer: Player = {
          map_key: "library",
          tile_x: 8,
          tile_y: 12,
          direction: "up",
        };
        return {
          player: destPlayer,
          world: makeWorld(destPlayer),
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(WorldCanvas, {
      props: { paused: false },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(capturedWorldCallbacks.current).not.toBeNull();
    const callbacks = capturedWorldCallbacks.current!;

    for (let step = 1; step <= 10; step += 1) {
      callbacks.position({
        map_key: "town_hub",
        tile_x: 28 + step,
        tile_y: 38,
        direction: "right",
      });
    }

    await flushPromises();
    expect(putCallCount).toBe(1);
    expect(pendingPuts[0]!.body.tile_x).toBe(29);

    pendingPuts[0]!.resolve({
      map_key: "town_hub",
      tile_x: 29,
      tile_y: 38,
      direction: "right",
    });
    await flushPromises();

    // Steps 30..37 were overwritten; only the latest step (38) is sent next!
    expect(putCallCount).toBe(2);
    expect(pendingPuts[1]!.body.tile_x).toBe(38);

    // Triggering a portal transition while tile_x=38 PUT is in flight MUST wait for confirmation before POST
    const doorSource: Player = {
      map_key: "town_hub",
      tile_x: 12,
      tile_y: 23,
      direction: "up",
    };
    const transitionPromise = callbacks.transition("library_door", doorSource);
    await flushPromises();
    expect(postSpy).not.toHaveBeenCalled();

    // Finish step 38 PUT -> triggers doorSource PUT
    pendingPuts[1]!.resolve({
      map_key: "town_hub",
      tile_x: 38,
      tile_y: 38,
      direction: "right",
    });
    await flushPromises();
    expect(putCallCount).toBe(3);
    expect(pendingPuts[2]!.body.tile_x).toBe(12);
    expect(postSpy).not.toHaveBeenCalled();

    pendingPuts[2]!.resolve(doorSource);
    const landed = await transitionPromise;
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(landed).toEqual({
      map_key: "library",
      tile_x: 8,
      tile_y: 12,
      direction: "up",
    });

    wrapper.unmount();
  });

  it("FE-02: coalesces slow periodic heartbeats without sequence drift, preserves <1s discard_previous, and retries exact packet", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const inFlightPosts: {
      body: Record<string, unknown>;
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
    }[] = [];

    vi.spyOn(api, "post").mockImplementation(
      (_path, body) =>
        new Promise((resolve, reject) => {
          inFlightPosts.push({
            body: body as Record<string, unknown>,
            resolve,
            reject,
          });
        }) as never,
    );

    const chapterId = ref<number | undefined>(10);
    const materialId = ref<number | undefined>(201);
    const sample = ref<ParticipationSample | null>({
      visible: true,
      page_id: 1001,
      page_no: 1,
    });

    let exposed!: ReturnType<typeof useChapterParticipation>;
    const Harness = defineComponent({
      setup() {
        exposed = useChapterParticipation(chapterId, materialId, sample);
        return () => h("div");
      },
    });
    const wrapper = mount(Harness, { global: { plugins: [pinia] } });
    await flushPromises();

    // Initial heartbeat (seq 1)
    expect(inFlightPosts).toHaveLength(1);
    expect(inFlightPosts[0]!.body).toMatchObject({
      sequence: 1,
      page_id: 1001,
    });

    // Advance 15 seconds while seq 1 is still stuck on slow network -> zero concurrent periodic pile-up
    await vi.advanceTimersByTimeAsync(15_000);
    expect(inFlightPosts).toHaveLength(1);

    // Resolve seq 1 -> schedules next chained timer (4800..5200ms)
    inFlightPosts[0]!.resolve({ id: "reading:10:201", completed: false });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(5300);
    expect(inFlightPosts).toHaveLength(2);
    expect(inFlightPosts[1]!.body.sequence).toBe(2);
    inFlightPosts[1]!.resolve({ id: "reading:10:201", completed: false });
    await flushPromises();

    // Quick page skim (<1s): page 1 -> page 2 (seq 3) -> 200ms -> page 3 (seq 4 with discard_previous: true)
    sample.value = { visible: true, page_id: 1002, page_no: 2 };
    await flushPromises();
    expect(inFlightPosts).toHaveLength(3);
    expect(inFlightPosts[2]!.body).toMatchObject({ sequence: 3, page_id: 1002 });

    await vi.advanceTimersByTimeAsync(200);
    sample.value = { visible: true, page_id: 1003, page_no: 3 };
    await flushPromises();
    expect(inFlightPosts).toHaveLength(3); // serialized behind in-flight seq 3!

    inFlightPosts[2]!.resolve({ id: "reading:10:201", completed: false });
    await flushPromises();
    expect(inFlightPosts).toHaveLength(4);
    expect(inFlightPosts[3]!.body).toMatchObject({
      sequence: 4,
      page_id: 1003,
      discard_previous: true,
    });

    // Fail seq 4 and retry -> MUST reuse exact (session_id, sequence=4)
    const failedSessionId = inFlightPosts[3]!.body.session_id;
    inFlightPosts[3]!.reject(new Error("网络波动"));
    await flushPromises();
    expect(exposed.error.value).toContain("网络波动");

    exposed.retry();
    await flushPromises();
    expect(inFlightPosts).toHaveLength(5);
    expect(inFlightPosts[4]!.body).toMatchObject({
      session_id: failedSessionId,
      sequence: 4,
      page_id: 1003,
      discard_previous: true,
    });
    inFlightPosts[4]!.resolve({ id: "reading:10:201", completed: false });
    await flushPromises();

    wrapper.unmount();
  });

  it("FE-03: polls lightweight /assessment/status with visibility backoff, fetches full paper only on state change, and falls back on 404", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "exam-1",
      role: null,
      chapter_id: 1,
      title: "单元测试",
      kind: "assessment",
      npc_key: "mayor",
      assistant_allowed: false,
      resources: [],
      questions: DEFAULT_ASSESSMENT_QUESTIONS,
    });

    let statusStep = 0;
    const requestedPaths: string[] = [];
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      requestedPaths.push(path);
      if (path === "/activities/exam-1/assessment?classroom_id=2") {
        return statusStep >= 2
          ? (makeAssessmentPaper({
              status: "graded",
              score: 100,
              correct_count: 2,
              completed: true,
              passed: true,
              results: [
                {
                  id: "sub-1",
                  activity_id: "exam-1",
                  question_id: "q1",
                  mode: "submit",
                  status: "accepted",
                  feedback: { detail: "通过" },
                  created_at: "2026-12-03T00:00:00Z",
                },
                {
                  id: "sub-2",
                  activity_id: "exam-1",
                  question_id: "q2",
                  mode: "submit",
                  status: "accepted",
                  feedback: { detail: "通过" },
                  created_at: "2026-12-03T00:00:00Z",
                },
              ],
            }) as never)
          : (makeAssessmentPaper() as never);
      }
      if (path === "/activities/exam-1/assessment/status?classroom_id=2") {
        statusStep += 1;
        if (statusStep === 1) {
          return {
            status: "grading",
            revision: 2,
            locked: true,
            graded_count: 0,
            total: 2,
            completed: false,
            score: null,
            total_score: 100,
            correct_count: 0,
            status_signature: createHash("sha256")
              .update("q1:queued\nq2:missing", "utf8")
              .digest("hex")
              .slice(0, 16),
          } as never;
        }
        return {
          status: "graded",
          revision: 2,
          locked: true,
          graded_count: 2,
          total: 2,
          completed: true,
          score: 100,
          total_score: 100,
          correct_count: 2,
          status_signature: createHash("sha256")
            .update("q1:accepted\nq2:accepted", "utf8")
            .digest("hex")
            .slice(0, 16),
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "exam-1" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(requestedPaths).toEqual([
      "/activities/exam-1/assessment?classroom_id=2",
    ]);

    // First poll: status unchanged -> NO full paper GET!
    await vi.advanceTimersByTimeAsync(1850);
    await flushPromises();
    expect(requestedPaths).toEqual([
      "/activities/exam-1/assessment?classroom_id=2",
      "/activities/exam-1/assessment/status?classroom_id=2",
    ]);

    // Hide tab -> 2.5s should NOT poll (backed off to >=5000ms), then foregrounding checks immediately!
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(2500);
    await flushPromises();
    expect(requestedPaths).toHaveLength(2);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();

    // Foreground immediate status poll saw "graded" -> fetched full paper once!
    expect(requestedPaths).toEqual([
      "/activities/exam-1/assessment?classroom_id=2",
      "/activities/exam-1/assessment/status?classroom_id=2",
      "/activities/exam-1/assessment/status?classroom_id=2",
      "/activities/exam-1/assessment?classroom_id=2",
    ]);
    expect(wrapper.get(".assessment-score").text()).toBe("100 / 100 分");
    wrapper.unmount();

    // Verify 404 silent fallback on /assessment/status
    requestedPaths.length = 0;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      requestedPaths.push(path);
      if (path.includes("/assessment/status")) {
        throw new ApiError(404, "Not Found");
      }
      return makeAssessmentPaper({
        status: requestedPaths.length > 2 ? "graded" : "grading",
        score: 80,
        completed: true,
      }) as never;
    });
    const fallbackWrapper = mount(PracticeWorkspace, {
      props: { activityId: "exam-1" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1850);
    await flushPromises();
    expect(requestedPaths).toEqual([
      "/activities/exam-1/assessment?classroom_id=2",
      "/activities/exam-1/assessment/status?classroom_id=2",
      "/activities/exam-1/assessment?classroom_id=2",
    ]);
    expect(fallbackWrapper.find('[role="alert"].error').exists()).toBe(false);
    fallbackWrapper.unmount();
  });

  it("FE-03 & FE-10: caps practice submission restoration at concurrency 2 with current question first, and writes single-question localStorage", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const questions: Activity["questions"] = ["q1", "q2", "q3", "q4", "q5"].map(
      (id) => ({
        id,
        title: `题目 ${id}`,
        kind: "python",
        prompt: `${id}?`,
        options: [],
        samples: [{ input: "", output: "ok" }],
        starter_code: "print('ok')",
      }),
    );
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "prac-5",
      role: null,
      chapter_id: 1,
      title: "五题编程练习",
      kind: "practice",
      npc_key: "coach",
      assistant_allowed: false,
      questions,
    });

    for (const q of questions) {
      localStorage.setItem(
        `draft:1:2:practice:prac-5:${q.id}`,
        JSON.stringify({ answer: "", code: "print('ok')", submission_id: `sub-${q.id}` }),
      );
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const callOrder: string[] = [];
    const resolvers: (() => void)[] = [];

    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path.startsWith("/activities/prac-5/progress")) {
        return Promise.resolve({
          accepted_question_ids: [],
          completed: false,
        }) as never;
      }
      if (path.startsWith("/submissions/sub-")) {
        const qid = path.replace("/submissions/sub-", "").split("?")[0]!;
        callOrder.push(qid);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise((resolve) => {
          resolvers.push(() => {
            inFlight -= 1;
            resolve({
              id: `sub-${qid}`,
              submission_id: `sub-${qid}`,
              activity_id: "prac-5",
              question_id: qid,
              mode: "submit",
              status: "wrong_answer",
              passed: false,
              feedback: { summary: "再试一次" },
            });
          });
        }) as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "prac-5", initialQuestion: 3 },
      global: { plugins: [pinia], stubs: { AssistantPanel: true, ProgrammingQuestion: true } },
    });
    await flushPromises();

    // Current question q3 is prioritized first, and peak concurrency is strictly 2!
    expect(callOrder[0]).toBe("q3");
    expect(inFlight).toBe(2);
    expect(maxInFlight).toBe(2);

    while (resolvers.length > 0) {
      resolvers.shift()!();
      await flushPromises();
    }
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(callOrder).toHaveLength(5);

    // FE-10: Editing q3 in practice mode writes ONLY draft:1:2:practice:prac-5:q3 in localStorage
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    wrapper.getComponent({ name: "ProgrammingQuestion" }).vm.$emit("update:code", "print('edited')");
    await flushPromises();
    const draftWrites = setItemSpy.mock.calls.filter(([k]) =>
      k.startsWith("draft:1:2:"),
    );
    expect(draftWrites).toHaveLength(1);
    expect(draftWrites[0]![0]).toBe("draft:1:2:practice:prac-5:q3");

    wrapper.unmount();
  });

  it("FE-05: caches parsed map, decoded Image textures, and rendered preview bitmap across repeated paintMapPreview calls", async () => {
    let fetchCalls = 0;
    let imageLoads = 0;
    const rawMap = {
      width: 2,
      height: 2,
      tilewidth: 16,
      tileheight: 16,
      tilesets: [
        {
          firstgid: 1,
          name: "tiles",
          image: "../pixel/tiles.png",
          tilewidth: 16,
          tileheight: 16,
          columns: 2,
          tilecount: 4,
        },
      ],
      layers: [
        { name: "ground", type: "tilelayer", width: 2, height: 2, data: [1, 2, 3, 4] },
        { name: "collision", type: "tilelayer", width: 2, height: 2, data: [0, 0, 0, 0] },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify(rawMap), { status: 200 });
      }),
    );

    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        imageLoads += 1;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);

    const drawImageCalls = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          save: vi.fn(),
          restore: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          drawImage: drawImageCalls,
          fillStyle: "",
          imageSmoothingEnabled: true,
        }) as unknown as CanvasRenderingContext2D,
    );

    const c1 = document.createElement("canvas");
    c1.width = 64;
    c1.height = 64;
    const c2 = document.createElement("canvas");
    c2.width = 64;
    c2.height = 64;

    await paintMapPreview(c1, "library");
    expect(fetchCalls).toBe(1);
    expect(imageLoads).toBe(1);

    await paintMapPreview(c2, "library");
    expect(fetchCalls).toBe(1);
    expect(imageLoads).toBe(1);
  });

  it("FE-06: reuses verified /auth/me across single login navigation and deduplicates concurrent refreshTasks() with write invalidation", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    api.setToken("tok-1");

    let authMeCount = 0;
    let chapterTasksCount = 0;
    let resolveTasks!: (value: unknown) => void;

    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path === "/auth/me") {
        authMeCount += 1;
        return Promise.resolve({
          id: 7,
          student_id: "202607",
          name: "小青",
          role: "student",
        }) as never;
      }
      if (path === "/classrooms") {
        return Promise.resolve([
          { id: 2, name: "一班", teacher_id: 99 },
        ]) as never;
      }
      if (path === "/world?classroom_id=2") {
        return Promise.resolve(makeWorld()) as never;
      }
      if (path === "/chapter-tasks?classroom_id=2") {
        chapterTasksCount += 1;
        return new Promise((resolve) => {
          resolveTasks = resolve;
        }) as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    await session.load({ handoffToNavigation: true });
    await nextTick();
    if (resolveTasks) {
      resolveTasks({
        chapters: [makeTaskChapter({ id: 1, title: "第一章", order_index: 1, completed: false, tasks: [] })],
      });
    }
    await flushPromises();
    expect(authMeCount).toBe(1);

    // Router consumes single-use navigation handoff -> zero extra /auth/me!
    const handoffUser = session.consumeNavigationAuth();
    expect(handoffUser?.id).toBe(7);
    expect(session.consumeNavigationAuth()).toBeNull(); // single-use!
    expect(authMeCount).toBe(1);

    // Concurrent refreshTasks() singleflight coalesces 3 calls into 1 GET
    chapterTasksCount = 0;
    const p1 = session.refreshTasks();
    const p2 = session.refreshTasks();
    const p3 = session.refreshTasks();
    expect(chapterTasksCount).toBe(1);
    resolveTasks!({
      chapters: [makeTaskChapter({ id: 1, title: "第一章", order_index: 1, completed: true, chapter_cleared: true, tasks: [] })],
    });
    await Promise.all([p1, p2, p3]);
    expect(chapterTasksCount).toBe(1);

    // Write invalidation bumps epoch and forces a fresh GET even while an earlier read is in flight
    const staleRead = session.refreshTasks();
    const resolveStale = resolveTasks!;
    expect(chapterTasksCount).toBe(2);

    session.invalidateTasks();
    const freshRead = session.refreshTasks();
    const resolveFresh = resolveTasks!;
    expect(chapterTasksCount).toBe(3);

    resolveFresh({
      chapters: [makeTaskChapter({ id: 1, title: "新状态", order_index: 1, completed: true, chapter_cleared: true, tasks: [] })],
    });
    resolveStale({
      chapters: [makeTaskChapter({ id: 1, title: "旧状态", order_index: 1, completed: false, tasks: [] })],
    });
    await Promise.all([staleRead, freshRead]);
    expect(session.taskChapters[0]?.title).toBe("新状态");
  });

  it("FE-08: shares in-flight loads in PdfDocumentCache and MediaCache and destroys/revokes late arrivals after clear()", async () => {
    const pdfCache = new PdfDocumentCache<PdfDocumentLike>(2);
    let pdfLoaderCalls = 0;
    let resolvePdf!: (doc: PdfDocumentLike) => void;
    const destroySpy = vi.fn(async () => undefined);
    const sharedDoc: PdfDocumentLike = { destroy: destroySpy };

    const a1 = pdfCache.acquire("/doc-1.pdf", () => {
      pdfLoaderCalls += 1;
      return new Promise((r) => {
        resolvePdf = r;
      });
    });
    const a2 = pdfCache.acquire("/doc-1.pdf", () => {
      pdfLoaderCalls += 1;
      return Promise.resolve(sharedDoc);
    });
    expect(pdfLoaderCalls).toBe(1);
    resolvePdf(sharedDoc);
    const [d1, d2] = await Promise.all([a1, a2]);
    expect(d1).toBe(d2);
    expect(destroySpy).not.toHaveBeenCalled();

    // Clear during in-flight destroys late PDFDocumentProxy immediately
    let resolveLatePdf!: (doc: PdfDocumentLike) => void;
    const lateDestroy = vi.fn(async () => undefined);
    const lateAcquire = pdfCache.acquire(
      "/doc-late.pdf",
      () =>
        new Promise((r) => {
          resolveLatePdf = r;
        }),
    );
    pdfCache.clear();
    expect(destroySpy).not.toHaveBeenCalled();
    pdfCache.release("/doc-1.pdf");
    expect(destroySpy).not.toHaveBeenCalled();
    pdfCache.release("/doc-1.pdf");
    expect(destroySpy).toHaveBeenCalledTimes(1);
    resolveLatePdf({ destroy: lateDestroy });
    await expect(lateAcquire).rejects.toMatchObject({ name: "AbortError" });
    expect(lateDestroy).toHaveBeenCalledTimes(1);

    // MediaCache singleflight + clearPrefix revoking late ObjectURL
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const u = `blob:test-${createdUrls.length + 1}`;
      createdUrls.push(u);
      return u;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => {
      revokedUrls.push(u);
    });
    const media = new MediaCache({ maxBytes: 1024 * 1024 });

    let blobLoaderCalls = 0;
    let resolveBlob!: (b: Blob) => void;
    const m1 = media.load("1:2:/audio-1.mp3", "audio", () => {
      blobLoaderCalls += 1;
      return new Promise((r) => {
        resolveBlob = r;
      });
    });
    const m2 = media.load("1:2:/audio-1.mp3", "audio", () => {
      blobLoaderCalls += 1;
      return Promise.resolve(new Blob(["abc"]));
    });
    expect(blobLoaderCalls).toBe(1);
    resolveBlob(new Blob(["abc"]));
    expect(await m1).toBe(await m2);
    expect(createdUrls).toEqual(["blob:test-1"]);

    let resolveLateBlob!: (b: Blob) => void;
    const lateMedia = media.load(
      "1:2:/audio-late.mp3",
      "audio",
      () =>
        new Promise((r) => {
          resolveLateBlob = r;
        }),
    );
    media.clearPrefix("1:2:");
    resolveLateBlob(new Blob(["xyz"]));
    await expect(lateMedia).rejects.toMatchObject({ name: "AbortError" });
    expect(createdUrls).toEqual(["blob:test-1"]);
    expect(revokedUrls).toContain("blob:test-1");
  });

  it("FE-09 & FE-14: skips /assistant/* until assistant tab is opened, singleflights /assistant/status, and batches SSE tokens per animation frame", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "202609", name: "小青", role: "student" };
    session.classroomId = 4;

    const getSpy = vi.spyOn(api, "get").mockResolvedValue({
      available: true,
      reason: "",
    } as never);

    const panel = mount(LearningSupportPanel, {
      props: {
        materialId: 301,
        allowed: true,
        roleName: "图书管理员",
        goals: [{ title: "目标一" }],
        outline: [
          { pageNo: 1, title: "第一页" },
          { pageNo: 2, title: "第二页" },
        ],
      },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(getSpy).not.toHaveBeenCalled();

    // Switching to Quick Jump still sends ZERO /assistant/* requests!
    await panel.findAll('[role="tab"]')[1]!.trigger("click");
    await flushPromises();
    expect(getSpy).not.toHaveBeenCalled();

    // Switching to Assistant tab activates /assistant/status once!
    await panel.findAll('[role="tab"]')[2]!.trigger("click");
    await flushPromises();
    expect(getSpy).toHaveBeenCalledExactlyOnceWith("/assistant/status");
    panel.unmount();

    // Concurrent AssistantPanel mounts share singleflight /assistant/status
    getSpy.mockClear();
    let resolveStatus!: (v: { available: boolean; reason: string }) => void;
    getSpy.mockImplementation(
      () =>
        new Promise((r) => {
          resolveStatus = r;
        }) as never,
    );
    const a = mount(AssistantPanel, {
      props: { materialId: 1, allowed: true, roleName: "助教A" },
      global: { plugins: [pinia] },
    });
    const b = mount(AssistantPanel, {
      props: { materialId: 2, allowed: true, roleName: "助教B" },
      global: { plugins: [pinia] },
    });
    expect(getSpy).toHaveBeenCalledTimes(1);
    resolveStatus({ available: true, reason: "" });
    await flushPromises();
    b.unmount();

    // FE-14: 15 SSE token chunks in 1 animation frame batch into 1 scrollTo
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const scrollSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollSpy;
    vi.spyOn(api, "post").mockResolvedValue({ id: "sess-raf" } as never);

    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const encoder = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(c) {
                streamController = c;
              },
            }),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          ),
      ),
    );

    await a.get("textarea").setValue("请解释循环");
    await a.get("form").trigger("submit");
    await flushPromises();

    for (let i = 1; i <= 15; i += 1) {
      streamController.enqueue(
        encoder.encode(`event: token\ndata: {"text":"词${i}"}\n\n`),
      );
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(rafCallbacks).toHaveLength(1);
    expect(scrollSpy).toHaveBeenCalledTimes(0);

    // Run single rAF frame -> all 15 tokens committed and 1 scrollTo triggered
    const frameCb = rafCallbacks.shift()!;
    frameCb(16);
    await nextTick();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(a.text()).toContain("词1词2词3");
    expect(a.text()).toContain("词15");

    streamController.enqueue(
      encoder.encode('event: token\ndata: {"text":"。"}\n\nevent: done\ndata: {"status":"completed"}\n\n'),
    );
    streamController.close();
    await flushPromises();
    expect(a.text()).toContain("词15。");
    a.unmount();
  });

  it("FE-12: matches linear collider sweep 100% across 1,500 points and 500 wall-sliding steps on real town_hub_meta.json (425 colliders)", () => {
    const meta = townMetaRaw as unknown as TownMeta;
    expect(meta.colliders.length).toBeGreaterThanOrEqual(400);
    const worldW = meta.width * 16;
    const worldH = meta.height * 16;
    const grid = createColliderSpatialGrid(meta.colliders, worldW, worldH);

    // Deterministic LCG PRNG for reproducible exhaustive coverage
    let seed = 0x20261203;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    // 1) Exact collider corners & edges + 1,500 random fractional coordinates (including out-of-bounds)
    for (const c of meta.colliders) {
      for (const [px, py] of [
        [c.x - 5, c.y],
        [c.x, c.y + 3.5],
        [c.x + c.w + 5, c.y + c.h + 7],
        [c.x + c.w * 0.5, c.y + c.h * 0.5],
      ] as const) {
        expect(hitsColliderGrid(px, py, grid)).toBe(
          hitsColliderLinear(px, py, worldW, worldH, meta.colliders),
        );
      }
    }

    for (let i = 0; i < 1500; i += 1) {
      const px = -24 + rand() * (worldW + 48);
      const py = -24 + rand() * (worldH + 48);
      expect(hitsColliderGrid(px, py, grid)).toBe(
        hitsColliderLinear(px, py, worldW, worldH, meta.colliders),
      );
    }

    // 2) 500 smooth movement + nudge sliding steps
    for (let i = 0; i < 500; i += 1) {
      const px = rand() * worldW;
      const py = rand() * worldH;
      const mode = i % 3;
      const dx = mode === 1 ? 0 : (rand() - 0.5) * 6;
      const dy = mode === 0 ? 0 : (rand() - 0.5) * 6;
      const viaGrid = stepSmoothPosition(
        px,
        py,
        dx,
        dy,
        meta.width,
        meta.height,
        (x, y) => hitsColliderGrid(x, y, grid),
      );
      const viaLinear = stepSmoothPosition(
        px,
        py,
        dx,
        dy,
        meta.width,
        meta.height,
        (x, y) => hitsColliderLinear(x, y, worldW, worldH, meta.colliders),
      );
      expect(viaGrid).toEqual(viaLinear);
    }
  });

  it("FE-16 & FE-18: tests pure mapTargets/lessonOutline helpers and aborts read-only GETs on leaving LibraryWorkspace, useLessonSource, and fetchInsertedPages", async () => {
    // Pure mapTargets helpers
    expect(targetIcon({ id: "teleport_shrine", category: "place" })).toBe("star");
    expect(targetIcon({ id: "mayor", category: "person" })).toBe("people");
    expect(
      buildChapterMapOptions(
        [{ id: 1, order_index: 1, title: "初识 Python", available: true }],
        [makeTaskChapter({ id: 1, order_index: 1, title: "初识 Python", completed: true, chapter_cleared: true, tasks: [] })],
        1,
        () => true,
      ),
    ).toEqual([
      { value: 1, label: "第 1 章 · 初识 Python · 已通关 · 当前所在" },
    ]);
    expect(
      filterMapChoices(
        [
          { key: "b", id: "lib", label: "图书馆", mapKey: "town_hub", x: 1, y: 1, category: "building", description: "" },
          { key: "p", id: "mayor", label: "镇长", mapKey: "town_hub", x: 2, y: 2, category: "person", description: "" },
        ],
        "people",
      ).map((x) => x.id),
    ).toEqual(["mayor"]);
    expect(computeMarkerPercentPosition(9.5, 4.5, { x: 0, y: 0, width: 20, height: 10 })).toEqual({
      left: "50%",
      top: "50%",
    });
    expect(computeFittedMapWidth(false, 800, 300, { x: 0, y: 0, width: 20, height: 10 })).toBe(600);

    // Pure lessonOutline helpers
    const chapters = [
      makeTaskChapter({
        id: 10,
        order_index: 1,
        title: "第一章",
        completed: false,
        tasks: [
          makeChapterTask({
            id: "r-10",
            material_id: 201,
            title: "讲义",
            kind: "reading",
            required: true,
            completed: false,
            current: 1,
            total: 3,
            unit: "页",
            visited_pages: [1],
          }),
        ],
      }),
    ];
    expect(resolveMaterialChapterId(201, 201, undefined, chapters)).toBe(10);
    const mergedTask = mergeReadingChapterTask(10, chapters[0]!.tasks[0], {
      ...chapters[0]!.tasks[0]!,
      current: 2,
      visited_pages: [1, 2],
    });
    expect(mergedTask?.current).toBe(2);
    const visited = collectConfirmedVisitedPages(10, chapters[0]!.tasks[0], mergedTask);
    expect([...visited]).toEqual([1, 2]);
    expect(
      buildDocumentOutline(
        [{ id: 1, page_no: 1, title: "导言", text: "" }],
        true,
        visited,
        [{ pageNo: 1, start: 12, seconds: 12 }],
      ),
    ).toEqual([{ pageNo: 1, title: "导言", visited: true, timeSeconds: 12 }]);
    expect(buildVideoOutline("video")).toEqual([{ timeSeconds: 0, title: "视频开始" }]);
    expect(
      buildMaterialKnowledgeGoals({
        materialKind: "page_group",
        segments: [{ knowledge_point_id: 5, title: "变量", section: "1.1", start_page: 1, end_page: 2, pages: [1, 2] }],
        slideDescriptors: [{ pageNo: 1 }, { pageNo: 2 }],
        visitedPages: new Set([1]),
        hasServerReadEvidence: true,
        exercises: [],
        outlineGroups: [],
      })[0],
    ).toMatchObject({
      knowledgePointId: 5,
      readState: "partial",
      readLabel: "已看 1/2 页",
      targetPageNo: 2,
    });

    // FE-18: AbortSignal cancellation on leaving LibraryWorkspace, useLessonSource, and fetchInsertedPages
    const capturedSignals: { url: string; signal?: AbortSignal }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        capturedSignals.push({ url, signal: init?.signal ?? undefined });
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }),
    );

    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const libWrapper = mount(LibraryWorkspace, {
      props: { scope: "all" },
      global: { plugins: [pinia] },
    });
    await nextTick();
    expect(capturedSignals.some((s) => s.url.includes("/api/library"))).toBe(true);
    libWrapper.unmount();
    expect(
      capturedSignals.find((s) => s.url.includes("/api/library"))?.signal?.aborted,
    ).toBe(true);

    const SourceHarness = defineComponent({
      setup() {
        const src = useLessonSource({
          userId: 1,
          classroomId: 2,
          currentOwner: () => true,
          materialId: () => 501,
          initialPage: () => undefined,
        });
        void src.load();
        return () => h("div");
      },
    });
    const srcWrapper = mount(SourceHarness);
    await nextTick();
    expect(capturedSignals.some((s) => s.url.includes("/api/materials/501"))).toBe(true);
    srcWrapper.unmount();
    expect(
      capturedSignals.find((s) => s.url.includes("/api/materials/501"))?.signal?.aborted,
    ).toBe(true);

    const insertedAbort = new AbortController();
    const pendingInserted = fetchInsertedPages(501, 2, 10, insertedAbort.signal);
    insertedAbort.abort();
    await expect(pendingInserted).rejects.toThrow();
    expect(
      capturedSignals.find((s) => s.url.includes("/inserted-pages") && s.url.includes("chapter_id=10"))?.signal?.aborted,
    ).toBe(true);
  });
});

describe("Astra Round 2 concurrency & state-machine regressions", () => {
  it("P0 #1 (FE-01): re-sends PUT A after A -> B(fail) -> A and blocks all barriers when final PUT fails", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    session.world = makeWorld();

    const putBodies: { map_key: string; tile_x: number; tile_y: number; direction: string }[] = [];
    let shouldFailPut = false;
    const origRequest = api.request.bind(api);
    vi.spyOn(api, "request").mockImplementation((path, init) => {
      if (path === "/world/position" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as (typeof putBodies)[number];
        putBodies.push(body);
        if (shouldFailPut) {
          return Promise.reject(new ApiError(503, "Service Unavailable")) as never;
        }
        return Promise.resolve({
          map_key: body.map_key,
          tile_x: body.tile_x,
          tile_y: body.tile_y,
          direction: body.direction,
        }) as never;
      }
      return origRequest(path, init);
    });
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({} as never);

    const wrapper = mount(WorldCanvas, {
      props: { paused: false },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    const callbacks = capturedWorldCallbacks.current!;

    // 1) Confirm position A (tile_x = 28)
    callbacks.position({ map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "right" });
    await flushPromises();
    expect(putBodies.map((b) => b.tile_x)).toEqual([28]);

    // 2) Step to B (tile_x = 29) -> PUT fails!
    shouldFailPut = true;
    callbacks.position({ map_key: "town_hub", tile_x: 29, tile_y: 38, direction: "right" });
    await flushPromises();
    expect(putBodies.map((b) => b.tile_x)).toEqual([28, 29]);

    // 3) Step back to A (tile_x = 28) when network recovers -> MUST send PUT 28 again!
    shouldFailPut = false;
    callbacks.position({ map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "right" });
    await flushPromises();
    expect(putBodies.map((b) => b.tile_x)).toEqual([28, 29, 28]);

    // 4) Step to C (tile_x = 30) while network stays down -> all 4 barriers MUST refuse/reject!
    shouldFailPut = true;
    callbacks.position({ map_key: "town_hub", tile_x: 30, tile_y: 38, direction: "right" });
    await flushPromises();

    await callbacks.interact!("mayor", "npc");
    expect(wrapper.emitted("interact")).toBeUndefined();

    const transitionRes = await callbacks.transition("library_door", {
      map_key: "town_hub",
      tile_x: 30,
      tile_y: 38,
      direction: "right",
    });
    expect(transitionRes).toBeNull();

    await expect(
      callbacks.chapterTravel!(
        { mode: "map_teleport", chapterId: 1 },
        { map_key: "town_hub", tile_x: 30, tile_y: 38, direction: "right" },
      ),
    ).rejects.toThrow();
    const nextChapterRes = await callbacks.chapterTravel!(
      { mode: "next_chapter", chapterId: 1 },
      { map_key: "town_hub", tile_x: 30, tile_y: 38, direction: "right" },
    );
    expect(nextChapterRes).toBeNull();
    expect(postSpy).not.toHaveBeenCalled();

    await expect(
      (wrapper.vm as unknown as { flushSaves: () => Promise<void> }).flushSaves(),
    ).rejects.toThrow();

    wrapper.unmount();
  });

  it("P0 #2 (FE-02): preserves intermediate page-flip boundary packets in strict FIFO order while head retry fails", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const sentPackets: Record<string, unknown>[] = [];
    let failNetwork = true;
    vi.spyOn(api, "post").mockImplementation(async (path, body) => {
      if (path === "/chapter-tasks/reading/heartbeat") {
        if (failNetwork) {
          throw new ApiError(503, "Temporary outage");
        }
        sentPackets.push(structuredClone(body as Record<string, unknown>));
        return {
          id: "reading:10:201",
          completed: false,
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const chapterId = ref<number | undefined>(10);
    const materialId = ref<number | undefined>(201);
    const sample = ref<ParticipationSample | null>({
      visible: true,
      page_id: 1001,
      page_no: 1,
    });
    let exposed!: ReturnType<typeof useChapterParticipation>;
    const Harness = defineComponent({
      setup() {
        exposed = useChapterParticipation(chapterId, materialId, sample);
        return () => h("div");
      },
    });

    const wrapper = mount(Harness, { global: { plugins: [pinia] } });
    await flushPromises();

    // Initial heartbeat (seq 1 on page 1) failed and stays at queue[0]
    expect(sentPackets).toHaveLength(0);

    // Dwell 3s -> flip to Page 2 (enqueues seq 2 for Page 2; head retry of seq 1 fails again)
    await vi.advanceTimersByTimeAsync(3000);
    sample.value = { visible: true, page_id: 1002, page_no: 2 };
    await flushPromises();
    expect(sentPackets).toHaveLength(0);

    // Dwell 3s -> flip to Page 3 while network recovers (enqueues seq 3 for Page 3)
    await vi.advanceTimersByTimeAsync(3000);
    failNetwork = false;
    sample.value = { visible: true, page_id: 1003, page_no: 3 };
    exposed.retry();
    await flushPromises();

    expect(sentPackets.length).toBeGreaterThanOrEqual(3);
    expect(sentPackets.slice(0, 3).map((p) => ({ seq: p.sequence, pageId: p.page_id }))).toEqual([
      { seq: 1, pageId: 1001 },
      { seq: 2, pageId: 1002 },
      { seq: 3, pageId: 1003 },
    ]);
    expect(new Set(sentPackets.slice(0, 3).map((p) => p.session_id)).size).toBe(1);

    wrapper.unmount();
  });

  it("P0 #3 & P1 #6 (FE-06): isolates router /auth/me across rapid account switches and guards invalidateTasks() without a follow-up GET", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.reset();
    await router.push("/");

    let resolveAuthA!: (u: unknown) => void;
    let rejectAuthA2!: (err: unknown) => void;
    let authMode: "case1" | "case2" = "case1";

    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path === "/auth/me") {
        const tok = api.token();
        if (authMode === "case1" && tok === "tok-a") {
          return new Promise((resolve) => {
            resolveAuthA = resolve;
          }) as never;
        }
        if (authMode === "case2" && tok === "tok-a2") {
          return new Promise((_resolve, reject) => {
            rejectAuthA2 = reject;
          }) as never;
        }
        if (tok === "tok-b") {
          return Promise.resolve({
            id: 202,
            student_id: "2026202",
            name: "账号B",
            role: "student",
          }) as never;
        }
        if (tok === "tok-b2") {
          return Promise.resolve({
            id: 203,
            student_id: "2026203",
            name: "账号B2",
            role: "student",
          }) as never;
        }
      }
      if (path.startsWith("/chapter-tasks")) {
        return new Promise((resolve) => {
          resolveStaleTasks = resolve;
        }) as never;
      }
      return Promise.resolve([]) as never;
    });

    let resolveStaleTasks!: (v: unknown) => void;

    // Case 1: Account A /auth/me resolves late AFTER Account B logged in -> never contaminates Account B
    api.setToken("tok-a");
    const navA = router.push("/world?switch=a").catch(() => undefined);
    await vi.waitFor(() => expect(resolveAuthA).toBeTypeOf("function"));

    session.reset();
    api.setToken("tok-b");
    const navB = router.push("/world?switch=b");
    await navB;
    expect(session.user?.id).toBe(202);

    resolveAuthA({
      id: 101,
      student_id: "2026101",
      name: "账号A",
      role: "student",
    });
    await navA;
    await flushPromises();
    expect(session.user?.id).toBe(202);
    expect(api.token()).toBe("tok-b");

    // Case 2: Account A2 /auth/me rejects with 401 late AFTER Account B2 logged in -> never resets Account B2
    authMode = "case2";
    session.reset();
    api.setToken("tok-a2");
    const navA2 = router.push("/world?switch=a2").catch(() => undefined);
    await vi.waitFor(() => expect(rejectAuthA2).toBeTypeOf("function"));

    session.reset();
    api.setToken("tok-b2");
    const navB2 = router.push("/world?switch=b2");
    await navB2;
    expect(session.user?.id).toBe(203);

    rejectAuthA2(new ApiError(401, "Unauthorized"));
    await navA2;
    await flushPromises();
    expect(api.token()).toBe("tok-b2");
    expect(session.user?.id).toBe(203);

    // P1 #6: invalidateTasks() without a subsequent refreshTasks() still drops an in-flight stale GET
    session.classroomId = 2;
    const staleRefresh = session.refreshTasks();
    await nextTick();
    session.invalidateTasks();
    session.taskChapters = [
      makeTaskChapter({ id: 88, title: "本地最新状态", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
    ];
    resolveStaleTasks({
      chapters: [makeTaskChapter({ id: 88, title: "过期GET状态", order_index: 1, completed: false, tasks: [] })],
    });
    await staleRefresh;
    expect(session.taskChapters[0]?.title).toBe("本地最新状态");
  });

  it("P1 #4 (FE-03): defers status_signature commit until full assessment GET succeeds and retries transient 503 with backoff", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "assess-retry",
      role: null,
      chapter_id: 1,
      title: "第一章测验",
      kind: "assessment",
      npc_key: "prof",
      assistant_allowed: false,
      resources: [],
      questions: DEFAULT_ASSESSMENT_QUESTIONS,
    });

    let paperCalls = 0;
    let statusCalls = 0;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/activities/assess-retry/assessment?classroom_id=2") {
        paperCalls += 1;
        if (paperCalls === 1) {
          return makeAssessmentPaper({
            status: "grading",
            locked: true,
            completed: false,
          }) as never;
        }
        if (paperCalls === 2) {
          throw new ApiError(503, "Gateway Timeout");
        }
        return makeAssessmentPaper({
          status: "graded",
          locked: true,
          completed: true,
          passed: true,
          score: 100,
          correct_count: 2,
        }) as never;
      }
      if (path === "/activities/assess-retry/assessment/status?classroom_id=2") {
        statusCalls += 1;
        return {
          status: "graded",
          revision: 3,
          locked: true,
          graded_count: 2,
          total: 2,
          score: 100,
          total_score: 100,
          correct_count: 2,
          completed: true,
          status_signature: "sig-completed-v3",
        } as never;
      }
      if (path.startsWith("/chapter-tasks")) {
        return { chapters: [] } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "assess-retry" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(paperCalls).toBe(1);

    // First poll: /status returns sig-completed-v3 -> full paper GET #2 fails with 503!
    await vi.advanceTimersByTimeAsync(2600);
    await flushPromises();
    expect(statusCalls).toBe(1);
    expect(paperCalls).toBe(2);

    // Because sig-completed-v3 was NOT committed, backoff retry fetches full paper GET #3 and completes!
    await vi.advanceTimersByTimeAsync(6000);
    await flushPromises();
    expect(paperCalls).toBe(3);
    expect(wrapper.get(".assessment-score").text()).toBe("100 / 100 分");

    wrapper.unmount();
  });

  it("P1 #5 (FE-03): caps restoration and 1.5s follow-up submission polls at <= 2 concurrent requests across all rounds", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const questions = [1, 2, 3, 4, 5].map((n) => ({
      id: `q${n}`,
      title: `第${n}题`,
      kind: "python" as const,
      prompt: `Prompt ${n}`,
      options: [],
      samples: [{ input: "", output: "ok" }],
      starter_code: "print('ok')",
    }));
    for (let n = 1; n <= 5; n += 1) {
      localStorage.setItem(
        `draft:1:2:practice:prac-cap:q${n}`,
        JSON.stringify({ answer: "", code: "print('ok')", submission_id: `sub-${n}` }),
      );
    }
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "prac-cap",
      role: null,
      chapter_id: 1,
      title: "并发限流练习",
      kind: "practice",
      npc_key: "coach",
      assistant_allowed: false,
      questions,
    });

    let inFlight = 0;
    let peakInFlight = 0;
    const pollCounts = new Map<string, number>();

    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path.startsWith("/activities/prac-cap/progress")) {
        return Promise.resolve({
          accepted_question_ids: [],
          completed: false,
        }) as never;
      }
      if (path.startsWith("/submissions/sub-")) {
        const subId = path.split("/").pop()!.split("?")[0]!;
        const count = (pollCounts.get(subId) ?? 0) + 1;
        pollCounts.set(subId, count);
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        return new Promise((resolve) => {
          setTimeout(() => {
            inFlight -= 1;
            resolve({
              id: subId,
              submission_id: subId,
              activity_id: "prac-cap",
              question_id: `q${subId.slice(4)}`,
              mode: "submit",
              status: count === 1 ? "queued" : "accepted",
              passed: count > 1,
              feedback: { summary: count === 1 ? "排队中" : "通过" },
            });
          }, 80);
        }) as never;
      }
      if (path.startsWith("/chapter-tasks")) {
        return Promise.resolve({ chapters: [] }) as never;
      }
      return Promise.resolve({}) as never;
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "prac-cap" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true, ProgrammingQuestion: true } },
    });
    await flushPromises();

    // Advance through Round 1 (queued) + 1500ms delay + Round 2 (accepted)
    for (let step = 0; step < 35; step += 1) {
      await vi.advanceTimersByTimeAsync(100);
      await flushPromises();
    }

    expect(peakInFlight).toBeLessThanOrEqual(2);
    for (let n = 1; n <= 5; n += 1) {
      expect(pollCounts.get(`sub-${n}`)).toBe(2);
    }

    wrapper.unmount();
  });

  it("P1 #9 (FE-10): never overwrites saved assessment localStorage on unhydrated unmount and flushes pending edits on classroom switch", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const draftKey = "draft:1:2:assessment-assess-guard";
    const savedPayload = {
      revision: 4,
      answers: [{ question_id: "q1", answer: true }],
      mode: "single",
    };
    localStorage.setItem(draftKey, JSON.stringify(savedPayload));
    sessionStorage.setItem("read:1:2:question:assess-guard", "2");

    vi.spyOn(session, "activity").mockResolvedValue({
      id: "assess-guard",
      role: null,
      chapter_id: 1,
      title: "防覆盖测验",
      kind: "assessment",
      npc_key: "prof",
      assistant_allowed: false,
      resources: [],
      questions: [
        { id: "q1", title: "第一题", kind: "boolean", prompt: "True?", options: [], samples: [] },
        { id: "q2", title: "第二题", kind: "boolean", prompt: "False?", options: [], samples: [] },
      ],
    });

    let resolvePaper!: (p: AssessmentAttempt) => void;
    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path.startsWith("/activities/assess-guard/assessment")) {
        return new Promise<AssessmentAttempt>((r) => {
          resolvePaper = r;
        }) as never;
      }
      return Promise.resolve({ chapters: [] }) as never;
    });
    vi.spyOn(api, "put").mockResolvedValue({ revision: 5 } as never);

    // 1) Mount and immediately unmount BEFORE GET /assessment resolves -> saved localStorage MUST stay intact!
    const unhydrated = mount(PracticeWorkspace, {
      props: { activityId: "assess-guard" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    unhydrated.unmount();
    expect(JSON.parse(localStorage.getItem(draftKey)!)).toEqual(savedPayload);

    // 2) Mount, hydrate, edit answer, and switch classroom BEFORE 120ms debounce -> synchronously flushes to classroom 2!
    const hydrated = mount(PracticeWorkspace, {
      props: { activityId: "assess-guard", initialQuestion: 2 },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    resolvePaper(
      makeAssessmentPaper({
        status: "draft",
        locked: false,
        revision: 4,
        answers: [{ question_id: "q1", answer: true }],
        results: [],
      }),
    );
    await flushPromises();

    // Acknowledge Boss pre-exam briefing shown on draft entry
    if (hydrated.find(".boss-briefing-card").exists()) {
      await hydrated.get(".boss-ack-checkbox input").setValue(true);
      await hydrated.get(".boss-briefing-actions button.primary").trigger("click");
      await flushPromises();
    }

    // Currently on q2; check boolean False option
    await hydrated.get('input[value="false"]').setValue();

    // Switch classroom immediately before 120ms local debounce fires
    session.classroomId = 99;
    await nextTick();

    const flushed = JSON.parse(localStorage.getItem(draftKey)!);
    expect(flushed.answers).toEqual([
      { question_id: "q1", answer: true },
      { question_id: "q2", answer: false },
    ]);
    expect(localStorage.getItem("draft:1:99:assessment-assess-guard")).toBeNull();

    hydrated.unmount();
  });

  it("P1 #10 (FE-09): recovers from /assistant/status and history 503s via retry/tab-switch without overwriting savedId or losing draft", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "202609", name: "小青", role: "student" };
    session.classroomId = 4;
    sessionStorage.setItem("assistant:9:4:ch1-lesson", "saved-session-99");

    let statusShouldFail = true;
    let historyShouldFail = true;

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/assistant/status") {
        if (statusShouldFail) throw new ApiError(503, "Status Unavailable");
        return { available: true, reason: "" } as never;
      }
      if (path === "/assistant/sessions/saved-session-99") {
        if (historyShouldFail) throw new ApiError(503, "History Unavailable");
        return {
          revision: 3,
          role_changed: false,
          messages: [{ role: "assistant", content: "已成功恢复历史消息" }],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({ id: "should-not-overwrite" } as never);

    const wrapper = mount(AssistantPanel, {
      props: {
        active: true,
        activityId: "ch1-lesson",
        allowed: true,
        roleName: "图书管理员",
      },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="重试连接助教"]').exists()).toBe(true);

    // Status recovers when tab switches false -> true, while history still returns 503
    statusShouldFail = false;
    await wrapper.setProps({ active: false });
    await wrapper.setProps({ active: true });
    await flushPromises();

    expect(wrapper.find('[aria-label="重试恢复历史会话"]').exists()).toBe(true);
    await wrapper.get("textarea").setValue("保留我的提问草稿");

    // Submitting while history is still failing MUST NOT create a new session or overwrite saved-session-99
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(postSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("assistant:9:4:ch1-lesson")).toBe("saved-session-99");
    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("保留我的提问草稿");

    // Clicking retry once history recovers restores messages and keeps draft intact!
    historyShouldFail = false;
    await wrapper.get('[aria-label="重试恢复历史会话"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("已成功恢复历史消息");
    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("保留我的提问草稿");
    expect(sessionStorage.getItem("assistant:9:4:ch1-lesson")).toBe("saved-session-99");

    wrapper.unmount();
  });

  it("P1 #11 & #12 (FE-18): rethrows AbortError on aborted non-2xx body read and surfaces corrupt 200 inserted-pages in LessonWorkspace", async () => {
    // #11: Non-2xx response whose body read is aborted throws AbortError instead of ApiError(404)
    const abortCtrl = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
        ok: false,
        status: 404,
        statusText: "Not Found",
        json: () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted body", "AbortError")),
              { once: true },
            );
          }),
      })),
    );

    const abortedReq = api.request("/materials/999", { signal: abortCtrl.signal });
    await nextTick();
    abortCtrl.abort();
    await expect(abortedReq).rejects.toMatchObject({ name: "AbortError" });
    vi.unstubAllGlobals();

    // #12: fetchInsertedPages degrades ONLY on 404, throwing on corrupt 200 payload and activating LessonWorkspace banner
    let insertedCalls = 0;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/404/inserted-pages")) {
        throw new ApiError(404, "Not Found");
      }
      if (path.startsWith("/materials/201/inserted-pages")) {
        insertedCalls += 1;
        if (insertedCalls <= 2) {
          return {} as never; // HTTP 200 missing items array!
        }
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.startsWith("/materials/201/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/materials/201")) {
        return {
          id: 201,
          title: "结构校验讲义",
          kind: "presentation",
          status: "ready",
          media_url: null,
          pages: [
            { id: 1, page_no: 1, title: "第一页", text: "内容1" },
            { id: 2, page_no: 2, title: "第二页", text: "内容2" },
          ],
        } as never;
      }
      return { chapters: [] } as never;
    });
    vi.spyOn(api, "post").mockResolvedValue({ accepted: true } as never);

    await expect(fetchInsertedPages(404, 2)).resolves.toEqual({
      material_id: 404,
      knowledge_segments: [],
      items: [],
    });
    await expect(fetchInsertedPages(201, 2)).rejects.toThrow("随堂练习数据格式异常");

    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const lesson = mount(LessonWorkspace, {
      props: { materialId: 201 },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(lesson.find(".inserted-pages-error-banner").exists()).toBe(true);
    expect(lesson.text()).toContain("随堂练习数据格式异常");

    await lesson.get(".inserted-pages-retry-btn").trigger("click");
    await flushPromises();
    expect(lesson.find(".inserted-pages-error-banner").exists()).toBe(false);

    lesson.unmount();
  });

  it("P1 #13, P2 #14 & P2 #15: refreshes indoor moving NPC labels, isolates clearMapPreviewCache epochs, and redraws middle-waypoint trails", async () => {
    // #13: Indoor NPC movement updates projected labels even when player, camera, and NPC count are unchanged
    const emittedLabels: import("../src/game/world/types").WorldLabelItem[][] = [];
    const initialPlayer: Player = {
      map_key: "library",
      tile_x: 6,
      tile_y: 8,
      direction: "down",
    };
    const worldState = {
      paused: false,
      autoRun: false,
      reducedMotion: false,
      volume: 0.5,
      muted: true,
      npcs: [],
      flags: [],
      debug: { showColliders: false, showAnchors: false, showPaths: false },
      environment: {},
    } as unknown as import("../src/game/world/types").WorldState;

    const baseCallbacks: import("../src/game/world/types").WorldCallbacks = {
      position: vi.fn(),
      chapterTravel: vi.fn(),
      transition: vi.fn(),
      interact: vi.fn(),
      hint: vi.fn(),
      progress: vi.fn(),
      error: vi.fn(),
      labels: (items) => emittedLabels.push(items),
    };
    const SceneClass = createTownScene(
      initialPlayer,
      worldState,
      baseCallbacks,
      () => undefined,
    );
    const scene = new SceneClass();
    (scene as unknown as { cameras: unknown }).cameras = {
      main: {
        width: 400,
        height: 300,
        zoom: 2,
        worldView: { x: 0, y: 0 },
      },
    };
    scene.player = { x: 100, y: 100 } as never;
    const npcSprite = { x: 120, y: 100 };
    scene.activeNpcs = [
      {
        npc: { key: "librarian", name: "馆长", x: 7, y: 6 } as never,
        sprite: npcSprite as never,
        homeX: 120,
        homeY: 100,
        baseRow: 0,
        lastRow: 0,
      },
    ];

    scene.emitLabels();
    expect(emittedLabels).toHaveLength(1);
    expect(emittedLabels[0]![0]).toMatchObject({ screenX: 240, near: true });

    // Stationary frame -> skipped
    scene.emitLabels();
    expect(emittedLabels).toHaveLength(1);

    // Indoor NPC moves away while player, camera, and NPC count remain identical -> MUST emit updated label!
    npcSprite.x = 180;
    scene.emitLabels();
    expect(emittedLabels).toHaveLength(2);
    expect(emittedLabels[1]![0]).toMatchObject({ screenX: 360, near: false });

    // #14: clearMapPreviewCache() prevents in-flight fetch/Image from repopulating caches across epochs
    let mapFetchCount = 0;
    let resolveFirstFetch!: (res: Response) => void;
    const sampleMapJson = {
      width: 2,
      height: 2,
      tilewidth: 16,
      tileheight: 16,
      tilesets: [
        {
          firstgid: 1,
          name: "t",
          image: "../pixel/t.png",
          tilewidth: 16,
          tileheight: 16,
          columns: 1,
          tilecount: 1,
        },
      ],
      layers: [
        { name: "ground", type: "tilelayer", width: 2, height: 2, data: [1, 1, 1, 1] },
        { name: "collision", type: "tilelayer", width: 2, height: 2, data: [0, 0, 0, 0] },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        mapFetchCount += 1;
        if (mapFetchCount === 1) {
          return new Promise<Response>((r) => {
            resolveFirstFetch = r;
          });
        }
        return Promise.resolve(new Response(JSON.stringify(sampleMapJson), { status: 200 }));
      }),
    );
    let imageLoadCount = 0;
    class EpochFakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        imageLoadCount += 1;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", EpochFakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          save: vi.fn(),
          restore: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          drawImage: vi.fn(),
          fillStyle: "",
          imageSmoothingEnabled: true,
        }) as unknown as CanvasRenderingContext2D,
    );

    const canvasA = document.createElement("canvas");
    canvasA.width = 64;
    canvasA.height = 64;
    const firstPaint = paintMapPreview(canvasA, "library");
    await nextTick();
    expect(mapFetchCount).toBe(1);

    // Clear cache while firstPaint is in flight, then let firstPaint finish
    clearMapPreviewCache();
    resolveFirstFetch(new Response(JSON.stringify(sampleMapJson), { status: 200 }));
    await firstPaint;

    // Painting again MUST re-fetch and re-decode instead of hitting stale-epoch cache entries!
    const canvasB = document.createElement("canvas");
    canvasB.width = 64;
    canvasB.height = 64;
    await paintMapPreview(canvasB, "library");
    expect(mapFetchCount).toBe(2);
    expect(imageLoadCount).toBe(2);

    // #15: TownHubController.setTilePath redraws when middle waypoints change with identical length and endpoints
    const meta = townMetaRaw as unknown as TownMeta;
    const hub = new TownHubController(
      { player: { x: 80, y: 80 } } as never,
      worldState,
      baseCallbacks,
      meta,
      { frames: {} } as never,
    );
    const lineToSpy = vi.fn();
    const clearSpy = vi.fn();
    (hub as unknown as { pathGraphics: unknown }).pathGraphics = {
      clear: clearSpy,
      lineStyle: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: lineToSpy,
      strokePath: vi.fn(),
      fillStyle: vi.fn(),
      fillCircle: vi.fn(),
      strokeCircle: vi.fn(),
    };

    hub.setTilePath([
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      { x: 7, y: 5 },
    ]);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    lineToSpy.mockClear();
    hub.setTilePath([
      { x: 5, y: 5 },
      { x: 6, y: 6 },
      { x: 7, y: 5 },
    ]);
    expect(clearSpy).toHaveBeenCalledTimes(2);
    expect(lineToSpy).toHaveBeenCalledWith(6 * 16 + 8, 6 * 16 + 11);
  });
});

describe("Astra Round 3 boundary & regression suite", () => {
  it("P1-4: initializes SHA-256 status_signature baseline on locked GET /assessment so first poll catches detail shifts with unchanged graded_count/revision", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "assess-sig-baseline",
      role: null,
      chapter_id: 1,
      title: "签名基线测验",
      kind: "assessment",
      npc_key: "prof",
      assistant_allowed: false,
      resources: [],
      questions: DEFAULT_ASSESSMENT_QUESTIONS,
    });

    let fullPaperCalls = 0;
    const shiftedSig = createHash("sha256")
      .update("q1:wrong_answer\nq2:running", "utf8")
      .digest("hex")
      .slice(0, 16);

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/activities/assess-sig-baseline/assessment?classroom_id=2") {
        fullPaperCalls += 1;
        if (fullPaperCalls === 1) {
          // Initial locked paper: q1 is wrong_answer, q2 is queued (graded_count=1, revision=2)
          return makeAssessmentPaper({
            status: "grading",
            revision: 2,
            locked: true,
            results: [
              {
                id: "sub-1",
                activity_id: "assess-sig-baseline",
                question_id: "q1",
                mode: "submit",
                status: "wrong_answer",
                feedback: { detail: "错误" },
                created_at: "2026-12-03T00:00:00Z",
              },
              {
                id: "sub-2",
                activity_id: "assess-sig-baseline",
                question_id: "q2",
                mode: "submit",
                status: "queued",
                feedback: { detail: "排队中" },
                created_at: "2026-12-03T00:00:00Z",
              },
            ],
          }) as never;
        }
        return makeAssessmentPaper({
          status: "grading",
          revision: 2,
          locked: true,
          results: [
            {
              id: "sub-1",
              activity_id: "assess-sig-baseline",
              question_id: "q1",
              mode: "submit",
              status: "wrong_answer",
              feedback: { detail: "错误" },
              created_at: "2026-12-03T00:00:00Z",
            },
            {
              id: "sub-2",
              activity_id: "assess-sig-baseline",
              question_id: "q2",
              mode: "submit",
              status: "running",
              feedback: { detail: "运行中" },
              created_at: "2026-12-03T00:00:01Z",
            },
          ],
        }) as never;
      }
      if (path === "/activities/assess-sig-baseline/assessment/status?classroom_id=2") {
        // Before Poll #1: q2 moved queued -> running, while status="grading", graded_count=1, revision=2 ALL stayed identical!
        return {
          id: "attempt-1",
          status: "grading",
          revision: 2,
          locked: true,
          completed: false,
          graded_count: 1,
          total: 2,
          status_signature: shiftedSig,
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "assess-sig-baseline" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(fullPaperCalls).toBe(1);

    // First lightweight poll MUST detect status_signature !== baseline and immediately fetch full paper (#2)!
    await vi.advanceTimersByTimeAsync(1900);
    await flushPromises();
    expect(fullPaperCalls).toBe(2);

    // Next lightweight poll with identical shiftedSig MUST NOT re-fetch full paper!
    await vi.advanceTimersByTimeAsync(1900);
    await flushPromises();
    expect(fullPaperCalls).toBe(2);

    wrapper.unmount();
  });

  it("P1-10: validates assistant history messages before setting sessionId so corrupt 200 payload remains retryable", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "202609", name: "小青", role: "student" };
    session.classroomId = 4;
    sessionStorage.setItem("assistant:9:4:ch1-lesson", "corrupt-200-sess");

    let historyCalls = 0;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/assistant/status") {
        return { available: true, reason: "" } as never;
      }
      if (path === "/assistant/sessions/corrupt-200-sess") {
        historyCalls += 1;
        if (historyCalls === 1) {
          // HTTP 200 with corrupt messages: null!
          return { revision: 2, role_changed: false, messages: null } as never;
        }
        return {
          revision: 2,
          role_changed: false,
          messages: [{ role: "assistant", content: "第二次重试恢复成功" }],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(AssistantPanel, {
      props: {
        active: true,
        activityId: "ch1-lesson",
        allowed: true,
        roleName: "图书管理员",
      },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(historyCalls).toBe(1);
    expect(wrapper.find('[aria-label="重试恢复历史会话"]').exists()).toBe(true);

    // Clicking retry MUST re-issue GET /assistant/sessions/corrupt-200-sess because sessionId was NOT prematurely set!
    await wrapper.get('[aria-label="重试恢复历史会话"]').trigger("click");
    await flushPromises();
    expect(historyCalls).toBe(2);
    expect(wrapper.text()).toContain("第二次重试恢复成功");
    expect(wrapper.find('[aria-label="重试恢复历史会话"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it("P1-12: rejects inserted-pages responses with mismatched material_id or questions: null", async () => {
    let mode: "mismatch" | "null-questions" | "ok" = "mismatch";
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201/inserted-pages")) {
        if (mode === "mismatch") {
          return { material_id: 999, knowledge_segments: [], items: [] } as never;
        }
        if (mode === "null-questions") {
          return {
            material_id: 201,
            knowledge_segments: [],
            items: [
              {
                id: 501,
                after_page_no: 1,
                sort_order: 0,
                block_type: "exercise",
                title: "损坏练习页",
                knowledge_point_id: null,
                knowledge_point_title: null,
                review_page_no: null,
                required: true,
                questions: null,
                progress: {
                  total_questions: 1,
                  answered_questions: 0,
                  correct_questions: 0,
                  completed: false,
                  all_correct: false,
                  has_wrong: false,
                },
              },
            ],
          } as never;
        }
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.startsWith("/materials/201/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/materials/201")) {
        return {
          id: 201,
          title: "严检讲义",
          kind: "presentation",
          status: "ready",
          media_url: null,
          pages: [
            { id: 1001, page_no: 1, title: "第一页", text: "P1" },
            { id: 1002, page_no: 2, title: "第二页", text: "P2" },
          ],
        } as never;
      }
      return { chapters: [] } as never;
    });
    vi.spyOn(api, "post").mockResolvedValue({ id: "r", completed: false } as never);

    await expect(fetchInsertedPages(201, 2)).rejects.toThrow("随堂练习数据格式异常");
    mode = "null-questions";
    await expect(fetchInsertedPages(201, 2)).rejects.toThrow("随堂练习数据格式异常");

    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;

    const lesson = mount(LessonWorkspace, {
      props: { materialId: 201 },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(lesson.find(".inserted-pages-error-banner").exists()).toBe(true);

    mode = "ok";
    await lesson.get(".inserted-pages-retry-btn").trigger("click");
    await flushPromises();
    expect(lesson.find(".inserted-pages-error-banner").exists()).toBe(false);

    lesson.unmount();
  });

  it("New P1-1: same-material citation jump flushes current page without setting stopped=true so subsequent page flips keep reporting", async () => {
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    session.taskChapters = [
      makeTaskChapter({
        id: 10,
        title: "第一章",
        order_index: 1,
        completed: false,
        tasks: [
          makeChapterTask({
            id: "reading:10:201",
            material_id: 201,
            title: "引用跳页讲义",
            kind: "reading",
            required: true,
            completed: false,
            current: 0,
            total: 3,
            unit: "页",
            visited_pages: [],
          }),
        ],
      }),
    ];

    const participationPayloads: Record<string, unknown>[] = [];
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201/inserted-pages")) {
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.startsWith("/materials/201/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/materials/201")) {
        return {
          id: 201,
          title: "引用跳页讲义",
          kind: "presentation",
          status: "ready",
          media_url: null,
          pages: [
            { id: 1001, page_no: 1, title: "第一页", text: "内容一" },
            { id: 1002, page_no: 2, title: "第二页", text: "内容二" },
            { id: 1003, page_no: 3, title: "第三页", text: "内容三" },
          ],
        } as never;
      }
      if (path === "/assistant/status") {
        return { available: true, reason: "" } as never;
      }
      return { chapters: session.taskChapters } as never;
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path === "/chapter-tasks/reading/heartbeat") {
        participationPayloads.push(structuredClone(body as Record<string, unknown>));
        return {
          id: "reading:10:201",
          material_id: 201,
          kind: "reading",
          completed: false,
          visited_pages: [1],
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const lesson = mount(LessonWorkspace, {
      props: { materialId: 201, chapterId: 10 },
      global: { plugins: [pinia] },
    });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1500);

    // Emit same-material citation jump to Page 3 via LearningSupportPanel
    lesson.findComponent(LearningSupportPanel).vm.$emit("cite", 201, 3);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();

    // Every packet sent during same-material cite MUST keep visible: true (never stopped!)
    expect(participationPayloads.some((p) => p.page_id === 1003 && p.visible === true)).toBe(true);
    expect(participationPayloads.every((p) => p.visible === true)).toBe(true);

    // Now navigate to Page 2 via LearningSupportPanel selectPage -> MUST still report Page 2!
    lesson.findComponent(LearningSupportPanel).vm.$emit("selectPage", 2);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(5500);
    await flushPromises();

    const page2Reports = participationPayloads.filter(
      (p) => p.page_id === 1002 && p.visible === true,
    );
    expect(page2Reports.length).toBeGreaterThanOrEqual(1);

    lesson.unmount();
  });

  it("New P1-2: re-evaluates new must_change_password identity when token switches mid-flight without a second router.push", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.reset();
    await router.push("/");

    let resolveOldAuth!: (u: unknown) => void;
    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path === "/auth/me") {
        const tok = api.token();
        if (tok === "tok-old-flight") {
          return new Promise((resolve) => {
            resolveOldAuth = resolve;
          }) as never;
        }
        if (tok === "tok-must-change") {
          return Promise.resolve({
            id: 301,
            student_id: "2026301",
            name: "需改密新生",
            role: "student",
            must_change_password: true,
          }) as never;
        }
      }
      return Promise.resolve([]) as never;
    });

    api.setToken("tok-old-flight");
    const singleNav = router.push("/world?midflight=must-change");
    await vi.waitFor(() => expect(resolveOldAuth).toBeTypeOf("function"));

    // Switch credentials to a must_change_password account WITHOUT triggering a second router.push!
    session.reset();
    api.setToken("tok-must-change");

    resolveOldAuth({
      id: 101,
      student_id: "2026101",
      name: "旧账号",
      role: "student",
      must_change_password: false,
    });
    await singleNav;
    await flushPromises();

    expect(router.currentRoute.value.path).toBe("/");
    expect(session.user?.id).toBe(301);
    expect(session.user?.must_change_password).toBe(true);
  });

  it("New P1-3: hides editable cards and blocks edit()/submitPaper() when initial assessment GET fails, recovering on retry", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 1, student_id: "202601", name: "小松", role: "student" };
    session.classroomId = 2;
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "assess-fail-init",
      role: null,
      chapter_id: 1,
      title: "首屏失败保护测验",
      kind: "assessment",
      npc_key: "prof",
      assistant_allowed: false,
      resources: [],
      questions: DEFAULT_ASSESSMENT_QUESTIONS,
    });

    let shouldFailAssessmentGet = true;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/activities/assess-fail-init/assessment?classroom_id=2") {
        if (shouldFailAssessmentGet) {
          throw new ApiError(503, "试卷服务暂时不可用");
        }
        return makeAssessmentPaper({
          status: "draft",
          locked: false,
          revision: 1,
          answers: [],
          results: [],
        }) as never;
      }
      return { chapters: [] } as never;
    });
    const putSpy = vi.spyOn(api, "put").mockResolvedValue({ revision: 2 } as never);
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({} as never);

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "assess-fail-init" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();

    // 1) Zero editable question cards, zero submit buttons, and clear error + retry button shown!
    expect(wrapper.find(".practice-question-card").exists()).toBe(false);
    expect(wrapper.find(".question-nav-submit").exists()).toBe(false);
    expect(wrapper.find(".assessment-actions").exists()).toBe(false);
    expect(wrapper.get('[role="alert"]').text()).toContain("试卷服务暂时不可用");

    // 2) Programmatic edit() and submitPaper() are strictly blocked while !paperHydrated
    const vmRecord = wrapper.vm as Record<string, unknown>;
    expect(typeof vmRecord.edit).toBe("function");
    expect(typeof vmRecord.submitPaper).toBe("function");
    if (typeof vmRecord.edit === "function") {
      vmRecord.edit("q1", { answer: true });
      vmRecord.edit("q2", { answer: false });
    }
    if (typeof vmRecord.submitPaper === "function") {
      await vmRecord.submitPaper();
    }
    expect(putSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem("draft:1:2:assessment-assess-fail-init")).toBeNull();

    // 3) Clicking Retry once backend recovers hydrates the paper; acknowledging Boss briefing shows editable cards!
    shouldFailAssessmentGet = false;
    await wrapper.get('[role="alert"] button').trigger("click");
    await flushPromises();
    expect(wrapper.find(".boss-briefing-card").exists()).toBe(true);
    await wrapper.get(".boss-ack-checkbox input").setValue(true);
    await wrapper.get(".boss-briefing-actions button.primary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".practice-question-card").exists()).toBe(true);

    wrapper.unmount();
  });

  it("rejects corrupted inserted-page progress/questions and keeps cross-gen cache release safe when new gen releases first", async () => {
    const getSpy = vi.spyOn(api, "get");
    // Missing kind/prompt on question
    getSpy.mockResolvedValueOnce({
      material_id: 501,
      knowledge_segments: [],
      items: [
        {
          id: 1,
          after_page_no: 1,
          sort_order: 1,
          title: "随堂",
          required: true,
          questions: [{ id: "q-bad" }],
          progress: {
            total_questions: 1,
            answered_questions: 0,
            correct_questions: 0,
            completed: false,
            all_correct: false,
            has_wrong: false,
          },
        },
      ],
    } as never);
    await expect(fetchInsertedPages(501, 10)).rejects.toThrow("随堂练习数据格式异常");

    // Impossible progress counts (answered_questions: -1, correct_questions > total_questions)
    getSpy.mockResolvedValueOnce({
      material_id: 501,
      knowledge_segments: [],
      items: [
        {
          id: 2,
          after_page_no: 1,
          sort_order: 1,
          title: "随堂",
          required: true,
          questions: [{ id: "q-ok", kind: "boolean", prompt: "判断" }],
          progress: {
            total_questions: 1,
            answered_questions: -1,
            correct_questions: 2,
            completed: false,
            all_correct: false,
            has_wrong: false,
          },
        },
      ],
    } as never);
    await expect(fetchInsertedPages(501, 10)).rejects.toThrow("随堂练习数据格式异常");

    // Cross-gen release with expectedDoc / expectedUrl when new gen releases FIRST keeps old gen alive
    let oldDestroyed = 0;
    let newDestroyed = 0;
    const oldDoc: PdfDocumentLike = { numPages: 1, destroy: async () => { oldDestroyed += 1; } };
    const newDoc: PdfDocumentLike = { numPages: 1, destroy: async () => { newDestroyed += 1; } };
    const pCache = new PdfDocumentCache<PdfDocumentLike>();
    await pCache.acquire("/m.pdf", async () => oldDoc, 100);
    pCache.clear();
    await pCache.acquire("/m.pdf", async () => newDoc, 100);
    pCache.release("/m.pdf", newDoc);
    expect(oldDestroyed).toBe(0);
    pCache.release("/m.pdf", oldDoc);
    expect(oldDestroyed).toBe(1);
    pCache.clear();
    expect(newDestroyed).toBe(1);

    let urlSeq = 0;
    const revoked: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => `blob:cross-gen-${++urlSeq}`;
    URL.revokeObjectURL = (u: string) => {
      revoked.push(u);
    };
    try {
      const mCache = new MediaCache();
      const oldUrl = await mCache.load("audio:1:1", "audio", async () => new Blob(["a"]), { pin: true });
      mCache.clear();
      const newUrl = await mCache.load("audio:1:1", "audio", async () => new Blob(["b"]), { pin: true });
      mCache.unpin("audio:1:1", newUrl);
      expect(revoked).not.toContain(oldUrl);
      mCache.unpin("audio:1:1", oldUrl);
      expect(revoked).toContain(oldUrl);
      mCache.clear();
      expect(revoked).toContain(newUrl);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("keeps participation active after failed switchClassroom so subsequent page flips still report", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 11,
      student_id: "20260011",
      name: "小明",
      role: "student",
      must_change_password: false,
    };
    session.classes = [
      { id: 1, name: "甲班", course_id: 1, status: "active" } as never,
      { id: 2, name: "乙班", course_id: 1, status: "active" } as never,
    ];
    session.classroomId = 1;
    api.setToken("tok-switch-fail");

    const flushedStops: boolean[] = [];
    session.registerParticipation(async (stop) => {
      flushedStops.push(Boolean(stop));
    });
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("网络异常"));

    await expect(session.switchClassroom(2)).rejects.toThrow("网络异常");
    // Before /world succeeded, switchClassroom MUST only flush with stop=false so the student stays active on original page!
    expect(flushedStops).toEqual([false]);
    expect(session.classroomId).toBe(1);
  });
});
