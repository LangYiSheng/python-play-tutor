import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ArrivalWelcome from "../src/features/ArrivalWelcome.vue";
import WorldPage from "../src/features/WorldPage.vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import * as python from "../../shared/pythonRunnerPool";
import {
  arrivalActive,
  arrivalCamera,
  backdropReady,
  backdropRetrySeq,
  resourceError,
  startArrival,
} from "../src/app/arrival";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

describe("arrival input gate and town loading progress bar", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    startArrival();
    backdropReady.value = false;
    resourceError.value = "";
    document.body.innerHTML = "";
  });

  afterEach(() => {
    arrivalActive.value = false;
    arrivalCamera.value = null;
    backdropReady.value = false;
    resourceError.value = "";
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("renders warm-gold progress bar and stage copy while !ready, blocks keys, then switches to welcome & continue prompt when ready", async () => {
    const wrapper = mount(ArrivalWelcome, {
      props: {
        ready: false,
        name: "学生",
        progress: 0.68,
        stageLabel: "正在载入青松学镇地图与场景…",
      },
      attachTo: document.body,
    });
    try {
      expect(document.body.textContent).toContain("游戏化Python教学智能体");
      expect(document.body.textContent).toContain("欢迎来到 青松学镇 ！");
      expect(document.body.textContent).toContain("正在载入青松学镇地图与场景…");
      expect(document.body.textContent).toContain("68%");

      const bar = document.body.querySelector('[role="progressbar"]') as HTMLElement | null;
      expect(bar).not.toBeNull();
      expect(bar?.getAttribute("aria-valuenow")).toBe("68");
      const fill = document.body.querySelector(".welcome-progress-fill") as HTMLElement | null;
      expect(fill?.style.width).toBe("68%");
      expect(document.body.querySelector(".welcome-panel button")).toBeNull();

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
      expect(wrapper.emitted("continue")).toBeUndefined();

      await wrapper.setProps({ ready: true, progress: 1 });
      expect(document.body.querySelector('[role="progressbar"]')).toBeNull();
      expect(document.body.textContent).toContain("欢迎回到小镇，学生。");
      expect(document.body.textContent).toContain("按任意键继续");
      expect(document.body.textContent?.toLowerCase()).not.toContain("pythontopia");

      await wrapper.setProps({ name: "教师体验学生" });
      expect(document.body.textContent).toContain("欢迎回到小镇，教师体验学生。");
      expect(document.body.textContent).not.toContain("教师体验学生同学");

      await wrapper.setProps({ name: "Alice" });
      expect(document.body.textContent).toContain("欢迎回到小镇，Alice 同学。");

      await wrapper.setProps({ name: "   " });
      expect(document.body.querySelector(".welcome-panel h1")?.textContent).toBe("欢迎回到小镇。");

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "w", repeat: true, cancelable: true }));
      expect(wrapper.emitted("continue")).toBeUndefined();

      const event = new KeyboardEvent("keydown", { key: "w", cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(wrapper.emitted("continue")).toHaveLength(1);
    } finally {
      wrapper.unmount();
    }
  });

  it("does not offer the join form to a preview student with no classroom", async () => {
    const session = useSession();
    session.user = { id: 1, role: "student", town_preview: true, student_id: "9001", name: "体验学生" };
    vi.spyOn(session, "load").mockResolvedValue(undefined);
    const wrapper = mount(WorldPage);
    try {
      await flushPromises();
      expect(wrapper.text()).toContain("暂无可用班级");
      expect(wrapper.find('form').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("shows town connection progress bar during WorldPage initial loading without a pitch-black blackout, then transitions via WorldCanvas loadProgress to ready", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 1,
      student_id: "20260001",
      name: "小松",
      role: "student",
    };

    let resolveLoad!: () => void;
    vi.spyOn(session, "load").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveLoad = () => {
            session.classroomId = 7;
            session.world = {
              default_role: null,
              player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
              npcs: [],
              chapters: [],
              flags: [],
            };
            resolve();
          };
        }),
    );
    vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);
    vi.spyOn(api, "post").mockResolvedValue({} as never);

    const wrapper = mount(WorldPage, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: {
          WorldCanvas: {
            name: "WorldCanvas",
            emits: ["loadProgress", "ready", "position", "interact"],
            template: '<div class="world-canvas-stub"></div>',
          },
          GameHUD: true,
          DialogueLayer: true,
          OverlayHost: true,
        },
      },
    });

    try {
      // Initial loading stage: ArrivalWelcome shows "正在连接小镇存档…" + progress bar, NO .arrival-blackout!
      expect(wrapper.find(".arrival-blackout").exists()).toBe(false);
      expect(document.body.textContent).toContain("正在连接小镇存档…");
      expect(document.body.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("12");

      resolveLoad();
      await flushPromises();

      // WorldCanvas mounted and reports Phaser preload progress
      const canvasStub = wrapper.getComponent({ name: "WorldCanvas" });
      canvasStub.vm.$emit("loadProgress", 0.6, "正在载入青松学镇地图与场景…");
      await flushPromises();
      expect(document.body.textContent).toContain("正在载入青松学镇地图与场景…");
      expect(Number(document.body.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(60);

      // Once both WorldCanvas camera and TownBackdrop finish, switches seamlessly to welcome + continue button
      backdropReady.value = true;
      canvasStub.vm.$emit("ready", { x: 100, y: 120, zoom: 2, map: "town_hub" });
      await flushPromises();

      expect(document.body.querySelector('[role="progressbar"]')).toBeNull();
      expect(document.body.textContent).toContain("欢迎回到小镇，小松同学。");
      expect(document.body.textContent).toContain("按任意键继续");
    } finally {
      wrapper.unmount();
    }
  });

  it("unblocks welcome screen with retry and direct-enter actions when WorldCanvas is ready but backdrop painting fails", async () => {
    const leave = vi.fn();
    const warm = vi.spyOn(python, "startPythonSession").mockReturnValue(leave);
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 1,
      student_id: "20260001",
      name: "小松",
      role: "student",
    };
    session.classroomId = 7;
    session.world = {
      default_role: null,
      player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
      npcs: [],
      chapters: [],
      flags: [],
    };
    vi.spyOn(session, "load").mockResolvedValue(undefined);
    vi.spyOn(session, "refreshTasks").mockResolvedValue(undefined);

    const wrapper = mount(WorldPage, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: {
          WorldCanvas: {
            name: "WorldCanvas",
            props: ["paused"],
            emits: ["loadProgress", "ready", "position", "interact"],
            template: '<div class="world-canvas-stub" :data-paused="String(paused)"></div>',
          },
          GameHUD: { template: '<div class="game-hud-stub"></div>' },
          DialogueLayer: true,
          OverlayHost: true,
        },
      },
    });

    try {
      await flushPromises();
      const canvasStub = wrapper.getComponent({ name: "WorldCanvas" });

      // Simulate backdrop paint failure while Phaser WorldCanvas finishes loading!
      resourceError.value = "地图资源加载失败，请刷新重试。";
      canvasStub.vm.$emit("ready", { x: 100, y: 120, zoom: 2, map: "town_hub" });
      await flushPromises();

      // Must NOT stay stuck at 90% progress bar; shows alert with retry and direct enter!
      expect(document.body.querySelector('[role="progressbar"]')).toBeNull();
      const alertEl = document.body.querySelector(".welcome-backdrop-error[role='alert']");
      expect(alertEl).not.toBeNull();
      expect(alertEl?.textContent).toContain("远景地图绘制失败");

      // 1) Clicking '重试' increments backdropRetrySeq and clears resourceError
      const retrySeqBefore = backdropRetrySeq.value;
      const retryBtn = document.body.querySelector<HTMLButtonElement>(".welcome-retry-btn")!;
      expect(retryBtn.textContent).toContain("重试");
      retryBtn.click();
      await flushPromises();
      expect(backdropRetrySeq.value).toBe(retrySeqBefore + 1);
      expect(resourceError.value).toBe("");

      // Simulate retry failing again, then clicking '进入小镇' to skip failed backdrop animation cleanly
      resourceError.value = "地图资源加载失败，请刷新重试。";
      await flushPromises();
      const enterBtn = document.body.querySelector<HTMLButtonElement>(".welcome-enter-btn")!;
      expect(enterBtn.textContent).toContain("进入小镇");
      expect(warm).not.toHaveBeenCalled();
      enterBtn.click();
      await flushPromises();

      expect(arrivalActive.value).toBe(false);
      expect(document.body.querySelector(".arrival-welcome")).toBeNull();
      expect(wrapper.find(".game-hud-stub").exists()).toBe(true);
      expect(wrapper.get(".world-canvas-stub").attributes("data-paused")).toBe("false");
      expect(warm).toHaveBeenCalledTimes(1);
      session.classroomId = 8;
      expect(leave).toHaveBeenCalledTimes(1);
      expect(warm).toHaveBeenCalledTimes(2);
      session.user = null;
      expect(leave).toHaveBeenCalledTimes(2);
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps loading progress monotonic without regressing from 15% to 12% during first-time classroom join", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 1,
      student_id: "20260001",
      name: "小松",
      role: "student",
    };

    let resolveJoinWorldLoad!: () => void;
    let resolveJoinTasks!: () => void;
    const loadSpy = vi
      .spyOn(session, "load")
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveJoinWorldLoad = () => {
              session.classroomId = 9;
              session.world = {
                default_role: null,
                player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
                npcs: [],
                chapters: [],
                flags: [],
              };
              resolve();
            };
          }),
      );
    vi.spyOn(session, "refreshTasks")
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveJoinTasks = resolve;
          }),
      );
    vi.spyOn(api, "post").mockResolvedValue({ id: 9 } as never);

    let canvasMounts = 0;
    const wrapper = mount(WorldPage, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: {
          WorldCanvas: {
            name: "WorldCanvas",
            emits: ["loadProgress", "ready", "position", "interact"],
            mounted() {
              canvasMounts += 1;
            },
            template: '<div class="world-canvas-stub"></div>',
          },
          GameHUD: true,
          DialogueLayer: true,
          OverlayHost: true,
        },
      },
    });

    try {
      await flushPromises();
      // Initially no classroom -> shows join form
      expect(wrapper.find("form").exists()).toBe(true);
      expect(canvasMounts).toBe(0);

      const observed: number[] = [];
      const recordPct = () => {
        const val = document.body.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow");
        if (val !== null && val !== undefined) observed.push(Number(val));
      };

      await wrapper.get("input").setValue("JOIN-2026");
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      recordPct();
      expect(observed.at(-1)).toBe(12);
      expect(canvasMounts).toBe(0);

      // World resolves, tasks still loading: progress MUST remain 12% and canvas NOT mounted yet!
      resolveJoinWorldLoad();
      await flushPromises();
      recordPct();
      expect(observed.at(-1)).toBe(12);
      expect(canvasMounts).toBe(0);

      // Tasks resolve: single mount of WorldCanvas and monotonic progress jump 12 -> 15!
      resolveJoinTasks();
      await flushPromises();
      recordPct();
      expect(observed.at(-1)).toBe(15);
      expect(canvasMounts).toBe(1);
      expect(loadSpy).toHaveBeenCalledTimes(2);

      // Verify monotonic non-decreasing sequence
      for (let i = 1; i < observed.length; i += 1) {
        expect(observed[i]!).toBeGreaterThanOrEqual(observed[i - 1]!);
      }
    } finally {
      wrapper.unmount();
    }
  });
});
