import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { nextTick, type Component } from "vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import { useStudentPreferences } from "../src/shared/studentPreferences";
import { TUTORIAL_MODULE_MAP, useTutorialGuide, type TutorialModuleId } from "../src/shared/tutorialGuide";
import {
  DEFAULT_COTTAGE_FURNITURE_CATALOG,
  cottageEditorBridge,
} from "../src/game/world/cottageEditorBridge";
import type {
  CottageLayoutResponse,
  CottagePreset,
  MarketStateResponse,
  ZenScrollItem,
} from "../src/shared/marketTypes";
import type { ArenaBatchResponse, ArenaOptionsResponse, Material, Question } from "../src/shared/types";
import OverlayHost from "../src/features/OverlayHost.vue";
import MarketPlazaWorkspace from "../src/features/market/MarketPlazaWorkspace.vue";
import MarketPetsWorkspace from "../src/features/market/MarketPetsWorkspace.vue";
import MarketZenWorkspace from "../src/features/market/MarketZenWorkspace.vue";
import MarketTailorWorkspace from "../src/features/market/MarketTailorWorkspace.vue";
import MarketGalleryWorkspace from "../src/features/market/MarketGalleryWorkspace.vue";
import MarketCottageWorkspace from "../src/features/market/MarketCottageWorkspace.vue";
import LibraryWorkspace from "../src/features/LibraryWorkspace.vue";
import TrainingArenaWorkspace from "../src/features/practice/TrainingArenaWorkspace.vue";

const mounted: VueWrapper[] = [];
let pinia: Pinia;
const originalScrollToDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollTo",
);

function makeZenScrolls(ownedCount = 1): ZenScrollItem[] {
  return Array.from({ length: 19 }, (_, idx) => {
    const order = idx + 1;
    const owned = order <= ownedCount;
    return {
      id: `zen_${String(order).padStart(2, "0")}`,
      order_index: order,
      en_line: owned ? `Zen aphorism #${order}.` : "",
      zh_line: owned ? `第 ${order} 条禅语中文版。` : "",
      explanation: owned ? `第 ${order} 卷中文释义。` : "",
      bad_code: owned ? "x=1" : "",
      good_code: owned ? "x = 1" : "",
      price: 15,
      owned,
    };
  });
}

function makeMarketState(minimal = false): MarketStateResponse {
  if (minimal) {
    return {
      classroom_id: 4,
      wallet: { balance: 240, total_earned: 300, total_spent: 60 },
      appearance: {
        outfit_id: "chara_0",
        dye_id: null,
        pet_id: null,
        pet_name: null,
        title_id: null,
        photo_wall_visible: true,
      },
      outfits: [],
      dyes: [],
      titles: [],
      pets: [],
      furniture: [],
      zen_scrolls: [],
      cottage_decor: { placements: {}, code_frames: [], trophies: [] },
    };
  }
  return {
    classroom_id: 4,
    wallet: { balance: 120, total_earned: 200, total_spent: 80 },
    appearance: {
      outfit_id: "chara_0",
      dye_id: null,
      pet_id: "pet_cat1",
      pet_name: "团子",
      title_id: null,
      photo_wall_visible: true,
    },
    outfits: [
      {
        id: "chara_0",
        category: "outfit",
        name: "青松学子装",
        description: "经典青松校服",
        price: 0,
        owned: true,
        sprite_key: "chara_0",
      },
    ],
    dyes: [
      { id: "dye_default", name: "原色", price: 0, owned: true, hue: 0, sat: 0, light: 0 },
    ],
    titles: [
      {
        id: "title_starter",
        name: "青松新芽",
        description: "初入青松学镇",
        unlocked: true,
      },
    ],
    pets: [
      {
        id: "pet_cat1",
        name: "橘猫小橘",
        description: "爱打盹的小橘猫",
        price: 0,
        owned: true,
        sprite_key: "cat1",
      },
    ],
    furniture: [],
    zen_scrolls: makeZenScrolls(1),
    cottage_decor: {
      placements: {},
      code_frames: [],
      trophies: [
        {
          id: "trophy_ch1",
          name: "启程徽章",
          description: "完成第 1 章全部主线任务",
          unlocked: true,
          unlocked_at: "2026-11-28T08:00:00Z",
        },
      ],
    },
  };
}

function getSpotlight(moduleId: TutorialModuleId): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(
    `[data-tutorial-module="${moduleId}"]`,
  );
}

function expectSpotlightVisible(moduleId: TutorialModuleId): HTMLElement {
  const bubble = getSpotlight(moduleId);
  expect(bubble).not.toBeNull();
  const def = TUTORIAL_MODULE_MAP[moduleId];
  expect(bubble?.textContent).toContain(def.title);
  expect(bubble?.textContent).toContain(def.body);
  expect(bubble?.textContent).not.toContain("跳过引导");
  expect(bubble?.textContent).not.toContain("不再提示");
  const buttons = bubble?.querySelectorAll<HTMLButtonElement>(".tutorial-spotlight-actions button");
  expect(buttons).toHaveLength(1);
  expect(buttons?.[0]?.textContent?.trim()).toBe("知道了");
  return bubble!;
}

async function dismissSpotlight(moduleId: TutorialModuleId) {
  const bubble = expectSpotlightVisible(moduleId);
  const btn = bubble.querySelector<HTMLButtonElement>(".tutorial-spotlight-dismiss");
  expect(btn).not.toBeNull();
  btn!.click();
  await nextTick();
  await flushPromises();
}

const SAMPLE_PRESETS: CottagePreset[] = [
  {
    key: "minimal_warm",
    name: "极简暖木",
    items: [
      { item_id: "furn_desk_walnut", x: 3, y: 7 },
      { item_id: "furn_book_stack", x: 4, y: 6 },
    ],
  },
];

function makeCottageLayout(
  overrides: Partial<CottageLayoutResponse> = {},
): CottageLayoutResponse {
  return {
    version: 3,
    preset_key: null,
    items: [
      {
        instance_id: "furn_desk_walnut:1",
        item_id: "furn_desk_walnut",
        variant: null,
        x: 3,
        y: 7,
        layer: "furniture",
      },
    ],
    owned_quantities: {
      furn_desk_walnut: 1,
      furn_book_stack: 1,
    },
    furniture_catalog: [...DEFAULT_COTTAGE_FURNITURE_CATALOG],
    presets: [...SAMPLE_PRESETS],
    ...overrides,
  };
}

const arenaQuestion1: Question = {
  id: "q-arena-tut-1",
  title: "切片范围",
  kind: "single_choice",
  prompt: "列表 a = [10, 20, 30, 40]，a[1:3] 的值是？",
  options: ["[10, 20]", "[20, 30]", "[20, 30, 40]", "[10, 20, 30]"],
  samples: [],
};

const arenaQuestion2: Question = {
  id: "q-arena-tut-2",
  title: "布尔值判定",
  kind: "boolean",
  prompt: "bool([]) 的结果为 False。",
  options: [],
  samples: [],
};

const libraryMaterials: Material[] = [
  {
    id: 101,
    chapter_id: 1,
    title: "变量与表达式课件",
    kind: "pdf",
    status: "ready",
    pages: [],
  },
  {
    id: 102,
    chapter_id: 2,
    title: "循环结构课件",
    kind: "pdf",
    status: "ready",
    pages: [],
  },
];

function mockCottageApis(layoutOverrides: Partial<CottageLayoutResponse> = {}) {
  const layout = makeCottageLayout(layoutOverrides);
  const state = makeMarketState(true);
  vi.spyOn(api, "get").mockImplementation(async (path: string) => {
    if (path.startsWith("/market/cottage/layout")) return layout as never;
    if (path.startsWith("/market/state")) return state as never;
    throw new Error(`Unexpected GET ${path}`);
  });
  const putSpy = vi.spyOn(api, "put").mockResolvedValue({
    ...layout,
    version: layout.version + 1,
  } as never);
  return { layout, putSpy };
}

function mockArenaApis() {
  const optionsPayload: ArenaOptionsResponse = {
    chapters: [{ id: 1, title: "变量与表达式", order_index: 1 }],
    knowledge_points: [{ id: 11, chapter_id: 1, title: "列表切片" }],
    difficulties: ["易", "中", "难"],
    kinds: ["single_choice", "boolean"],
    active_session: null,
  };
  vi.spyOn(api, "get").mockImplementation(async (path: string) => {
    if (path.startsWith("/training-arena/options")) return optionsPayload as never;
    throw new Error(`Unexpected GET ${path}`);
  });
  const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
    if (path === "/training-arena/sessions") {
      return {
        session: {
          id: "arena-tut-r1",
          mode: "arena",
          round_no: 1,
          status: "in_progress",
          grants_stars: false,
          base_round_id: null,
          correct_count: 0,
          total_count: 1,
          answered_count: 0,
          stars_earned: 0,
          items: [
            {
              id: 501,
              position: 0,
              slot_index: 0,
              depth: 0,
              parent_item_id: null,
              question_id: arenaQuestion1.id,
              knowledge_point_id: 11,
              source_material_id: 101,
              source_page_no: 1,
              status: "unanswered",
              submission_id: null,
            },
          ],
        },
        questions: [arenaQuestion1],
        exhausted: false,
      } as never;
    }
    if (path === "/training-arena/sessions/arena-tut-r1/next") {
      return {
        session: {
          id: "arena-tut-r1",
          mode: "arena",
          round_no: 1,
          status: "in_progress",
          grants_stars: false,
          base_round_id: null,
          correct_count: 0,
          total_count: 2,
          answered_count: 0,
          stars_earned: 0,
          items: [
            {
              id: 501,
              position: 0,
              slot_index: 0,
              depth: 0,
              parent_item_id: null,
              question_id: arenaQuestion1.id,
              knowledge_point_id: 11,
              source_material_id: 101,
              source_page_no: 1,
              status: "unanswered",
              submission_id: null,
            },
            {
              id: 502,
              position: 1,
              slot_index: 1,
              depth: 0,
              parent_item_id: null,
              question_id: arenaQuestion2.id,
              knowledge_point_id: 11,
              source_material_id: null,
              source_page_no: null,
              status: "unanswered",
              submission_id: null,
            },
          ],
        },
        questions: [arenaQuestion2],
        exhausted: false,
      } as never;
    }
    throw new Error(`Unexpected POST ${path}`);
  });
  return { postSpy, optionsPayload };
}

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  await nextTick();
  useTutorialGuide().resetSession();
  useStudentPreferences().resetForLogout();
  cottageEditorBridge.reset();
  if (originalScrollToDescriptor) {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollToDescriptor);
  } else {
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
  }
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Market workspace contextual tutorials", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.clearAllMocks();
    pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 9,
      student_id: "20260001",
      name: "小松",
      role: "student",
    };
    session.classroomId = 4;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  it("MarketPlazaWorkspace triggers independent tutorials per tab after load, marks seen on dismiss, and does not repeat on remount", async () => {
    let resolveBounties!: (value: unknown) => void;
    let resolveRanking!: (value: unknown) => void;
    let resolveWall!: (value: unknown) => void;
    let bountiesFirstCall = true;
    let rankingFirstCall = true;
    let wallFirstCall = true;

    const bountiesPayload = {
      classroom_id: 4,
      items: [
        {
          task_id: "objective:10:act-1",
          chapter_id: 10,
          chapter_order_index: 1,
          chapter_title: "变量与表达式",
          title: "基础语法练习",
          kind: "objective",
          stars: 1,
          max_stars: 3,
          potential_coins: 20,
          hint: "订正错题即可升星",
        },
      ],
    };
    const rankingPayload = {
      classroom_id: 4,
      my_entry: null,
      entries: [
        {
          rank: 1,
          user_id: 12,
          student_name: "林同学",
          total_stars: 24,
          max_star_tasks: 8,
          appearance: { outfit_id: "chara_0", dye_id: null, pet_id: null, pet_name: null, title_id: null },
        },
      ],
    };
    const wallPayload = {
      classroom_id: 4,
      classroom_enabled: true,
      my_enabled: true,
      cards: [
        {
          user_id: 9,
          student_name: "小松",
          is_me: true,
          pet_name: "团子",
          appearance: { outfit_id: "chara_0", dye_id: null, pet_id: "pet_cat1", pet_name: "团子", title_id: null },
        },
      ],
    };

    vi.spyOn(api, "get").mockImplementation((path: string) => {
      if (path.startsWith("/market/bounties")) {
        if (bountiesFirstCall) {
          bountiesFirstCall = false;
          return new Promise((resolve) => {
            resolveBounties = resolve;
          }) as never;
        }
        return Promise.resolve(bountiesPayload) as never;
      }
      if (path.startsWith("/market/star-ranking")) {
        if (rankingFirstCall) {
          rankingFirstCall = false;
          return new Promise((resolve) => {
            resolveRanking = resolve;
          }) as never;
        }
        return Promise.resolve(rankingPayload) as never;
      }
      if (path.startsWith("/market/photo-wall")) {
        if (wallFirstCall) {
          wallFirstCall = false;
          return new Promise((resolve) => {
            resolveWall = resolve;
          }) as never;
        }
        return Promise.resolve(wallPayload) as never;
      }
      return Promise.reject(new Error(`Unexpected GET ${path}`)) as never;
    });

    const prefs = useStudentPreferences();
    const wrapper = mount(MarketPlazaWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await nextTick();

    // Still loading bounties -> no spotlight yet
    expect(getSpotlight("market_plaza_bounty")).toBeNull();
    expect(getSpotlight("market_plaza_ranking")).toBeNull();
    expect(getSpotlight("market_plaza_photo")).toBeNull();

    // 1. Bounty tab loaded
    resolveBounties(bountiesPayload);
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-tutorial-target="market-plaza-bounty"]').exists()).toBe(true);
    expectSpotlightVisible("market_plaza_bounty");
    expect(getSpotlight("market_plaza_ranking")).toBeNull();
    expect(getSpotlight("market_plaza_photo")).toBeNull();

    await dismissSpotlight("market_plaza_bounty");
    expect(prefs.tutorialVersions.market_plaza_bounty).toBe(1);
    expect(getSpotlight("market_plaza_bounty")).toBeNull();

    // 2. Switch to Star Ranking tab
    const rankTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes("星星排行榜"))!;
    await rankTab.trigger("click");
    await nextTick();
    expect(getSpotlight("market_plaza_ranking")).toBeNull();

    resolveRanking(rankingPayload);
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-tutorial-target="market-plaza-ranking"]').exists()).toBe(true);
    expectSpotlightVisible("market_plaza_ranking");

    await dismissSpotlight("market_plaza_ranking");
    expect(prefs.tutorialVersions.market_plaza_ranking).toBe(1);
    expect(getSpotlight("market_plaza_ranking")).toBeNull();

    // 3. Switch to Photo Wall tab
    const wallTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes("班级合影墙"))!;
    await wallTab.trigger("click");
    await nextTick();
    expect(getSpotlight("market_plaza_photo")).toBeNull();

    resolveWall(wallPayload);
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-tutorial-target="market-plaza-photo"]').exists()).toBe(true);
    expectSpotlightVisible("market_plaza_photo");

    await dismissSpotlight("market_plaza_photo");
    expect(prefs.tutorialVersions.market_plaza_photo).toBe(1);
    expect(getSpotlight("market_plaza_photo")).toBeNull();

    // Unmount and remount across all 3 tabs -> none should re-appear
    wrapper.unmount();
    mounted.pop();

    const remounted = mount(MarketPlazaWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(remounted);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_plaza_bounty")).toBeNull();

    const remountRankTab = remounted
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("星星排行榜"))!;
    await remountRankTab.trigger("click");
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_plaza_ranking")).toBeNull();

    const remountWallTab = remounted
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("班级合影墙"))!;
    await remountWallTab.trigger("click");
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_plaza_photo")).toBeNull();
  });

  it("MarketPlazaWorkspace still anchors tutorials when bounties or photo wall are empty and stays hidden on load error", async () => {
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/bounties")) {
        return { classroom_id: 4, items: [] } as never;
      }
      if (path.startsWith("/market/star-ranking")) {
        throw new Error("榜单暂时不可用");
      }
      if (path.startsWith("/market/photo-wall")) {
        return {
          classroom_id: 4,
          classroom_enabled: true,
          my_enabled: false,
          cards: [],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const wrapper = mount(MarketPlazaWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    await nextTick();

    // Empty bounties (all max stars) still renders target and shows spotlight
    expect(wrapper.find('[data-tutorial-target="market-plaza-bounty"]').exists()).toBe(true);
    expectSpotlightVisible("market_plaza_bounty");

    // Ranking tab fails to load -> must NOT show ranking spotlight
    const rankTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes("星星排行榜"))!;
    await rankTab.trigger("click");
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_plaza_bounty")).toBeNull();
    expect(getSpotlight("market_plaza_ranking")).toBeNull();

    // Empty photo wall still renders target and shows spotlight
    const wallTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes("班级合影墙"))!;
    await wallTab.trigger("click");
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-tutorial-target="market-plaza-photo"]').exists()).toBe(true);
    expectSpotlightVisible("market_plaza_photo");
  });

  const singleStageWorkspaces: readonly {
    name: string;
    component: Component;
    moduleId: TutorialModuleId;
    targetAttr: string;
    errorMessage: string;
    supportsEligibleCodes?: boolean;
  }[] = [
    {
      name: "MarketPetsWorkspace",
      component: MarketPetsWorkspace,
      moduleId: "market_pets",
      targetAttr: "market-pets-stage",
      errorMessage: "伴宠小院加载失败",
    },
    {
      name: "MarketZenWorkspace",
      component: MarketZenWorkspace,
      moduleId: "market_zen",
      targetAttr: "market-zen-stage",
      errorMessage: "禅卷书摊加载失败",
    },
    {
      name: "MarketTailorWorkspace",
      component: MarketTailorWorkspace,
      moduleId: "market_tailor",
      targetAttr: "market-tailor-stage",
      errorMessage: "松荫衣装铺加载失败",
    },
    {
      name: "MarketGalleryWorkspace",
      component: MarketGalleryWorkspace,
      moduleId: "market_gallery",
      targetAttr: "market-gallery-tabs",
      errorMessage: "学子展馆加载失败",
      supportsEligibleCodes: true,
    },
  ];

  it.each(singleStageWorkspaces)(
    "$name shows $moduleId after load, hides on error, and does not repeat after dismiss",
    async ({ component, moduleId, targetAttr, errorMessage, supportsEligibleCodes }) => {
      const getSpy = vi.spyOn(api, "get").mockRejectedValue(new Error(errorMessage));
      const errorWrapper = mount(component, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(errorWrapper);
      await flushPromises();
      await nextTick();
      expect(getSpotlight(moduleId)).toBeNull();
      errorWrapper.unmount();
      mounted.pop();

      const state = makeMarketState();
      if (supportsEligibleCodes) {
        getSpy.mockImplementation(async (path: string) => {
          if (path.startsWith("/market/state")) return state as never;
          if (path.startsWith("/market/cottage/eligible-codes")) {
            return { items: [], total: 0, page: 1, page_size: 10, total_pages: 1 } as never;
          }
          throw new Error(`Unexpected GET ${path}`);
        });
      } else {
        getSpy.mockResolvedValue(state as never);
      }

      const prefs = useStudentPreferences();
      const wrapper = mount(component, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      expect(wrapper.find(`[data-tutorial-target="${targetAttr}"]`).exists()).toBe(true);
      expectSpotlightVisible(moduleId);

      await dismissSpotlight(moduleId);
      expect(prefs.tutorialVersions[moduleId]).toBe(1);
      expect(getSpotlight(moduleId)).toBeNull();

      wrapper.unmount();
      mounted.pop();

      const remounted = mount(component, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(remounted);
      await flushPromises();
      await nextTick();
      expect(getSpotlight(moduleId)).toBeNull();
    },
  );
});

describe("Academy & cottage contextual tutorials", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    vi.clearAllMocks();

    pinia = createPinia();
    setActivePinia(pinia);

    const session = useSession();
    session.user = {
      id: 9,
      student_id: "20260009",
      name: "小松",
      role: "student",
    };
    session.classroomId = 4;
    session.world = {
      default_role: null,
      player: { map_key: "market_cottage", tile_x: 9, tile_y: 9, direction: "down" },
      npcs: [],
      flags: [],
      current_chapter_id: 1,
      unlocked_chapter_ids: [1, 2],
      chapters: [
        { id: 1, order_index: 1, title: "第一章：变量与表达式", available: true },
        { id: 2, order_index: 2, title: "第二章：循环结构", available: true },
      ],
    };

    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  describe("MarketCottageWorkspace tutorial chain", () => {
    it("chains market_cottage_buy -> market_cottage_preset -> market_cottage_save inside click-through OverlayHost", async () => {
      mockCottageApis();
      const session = useSession();
      const prefs = useStudentPreferences();
      session.open({ kind: "marketCottage" });

      const host = mount(OverlayHost, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(host);
      await flushPromises();
      await nextTick();

      expect(host.get(".overlay-host").classes()).toContain("is-cottage-editor");
      expect(host.find('[data-tutorial-target="cottage-drawer"]').exists()).toBe(true);
      expect(host.find('[data-tutorial-target="cottage-preset-picker"]').exists()).toBe(true);
      expect(host.find('[data-tutorial-target="cottage-save-btn"]').exists()).toBe(true);

      // Step 1: market_cottage_buy rendered in portal and dismissible
      const step1 = document.body.querySelector('[data-tutorial-module="market_cottage_buy"]');
      expect(step1).not.toBeNull();
      expect(step1?.textContent).toContain("挑选与购买家具");
      expect(step1?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");
      expect(host.get("[data-tutorial-portal]").element.contains(step1)).toBe(true);

      (step1?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_buy).toBe(1);

      // Step 2: market_cottage_preset
      const step2 = document.body.querySelector('[data-tutorial-module="market_cottage_preset"]');
      expect(step2).not.toBeNull();
      expect(step2?.textContent).toContain("一键主题预设");
      expect(step2?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");

      (step2?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_preset).toBe(1);

      // Step 3: market_cottage_save
      const step3 = document.body.querySelector('[data-tutorial-module="market_cottage_save"]');
      expect(step3).not.toBeNull();
      expect(step3?.textContent).toContain("保存布置与草稿");
      expect(step3?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("知道了");

      (step3?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_save).toBe(1);
      expect(document.body.querySelector(".tutorial-spotlight-popover")).toBeNull();
    });

    it("skips market_cottage_preset and chains market_cottage_buy directly to market_cottage_save when no presets exist", async () => {
      mockCottageApis({ presets: [] });
      const prefs = useStudentPreferences();

      const wrapper = mount(MarketCottageWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      expect(wrapper.find('[data-tutorial-target="cottage-preset-picker"]').exists()).toBe(false);
      const step1 = document.body.querySelector('[data-tutorial-module="market_cottage_buy"]');
      expect(step1).not.toBeNull();
      expect(step1?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");

      await wrapper.get(".drawer-toggle-btn").trigger("click");
      expect(wrapper.get(".editor-drawer").classes()).toContain("is-collapsed");
      expect(prefs.tutorialVersions.market_cottage_buy).toBeUndefined();
      expect(document.body.querySelector('[data-tutorial-module="market_cottage_buy"]')).not.toBeNull();
      // Selecting a category opens the drawer and advances directly to step 3.
      await wrapper.get('[data-tutorial-target="cottage-drawer"] .cat-pill').trigger("click");
      await nextTick();
      await nextTick();

      expect(prefs.tutorialVersions.market_cottage_buy).toBe(1);
      expect(prefs.tutorialVersions.market_cottage_preset).toBeUndefined();
      expect(document.body.querySelector('[data-tutorial-module="market_cottage_preset"]')).toBeNull();

      const stepSave = document.body.querySelector('[data-tutorial-module="market_cottage_save"]');
      expect(stepSave).not.toBeNull();
      expect(stepSave?.textContent).toContain("保存布置与草稿");
      expect(stepSave?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("知道了");

      (stepSave?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_save).toBe(1);
      expect(prefs.tutorialVersions.market_cottage_preset).toBeUndefined();
    });

    it("auto-completes cottage steps when operating drawer, preset picker, or save button directly without clicking dismiss", async () => {
      const { putSpy } = mockCottageApis();
      const prefs = useStudentPreferences();

      vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
        new DOMRect(20, 20, 140, 34),
      ] as unknown as DOMRectList);

      const wrapper = mount(MarketCottageWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      // 1) Directly interacting with drawer completes buy and unlocks preset tutorial
      expect(document.body.querySelector('[data-tutorial-module="market_cottage_buy"]')).not.toBeNull();
      await wrapper.get('[data-tutorial-target="cottage-drawer"] .drawer-filter-pill').trigger("click");
      await nextTick();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_buy).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="market_cottage_preset"]')).not.toBeNull();

      // 2) Directly opening preset picker and choosing a preset completes preset and unlocks save tutorial
      await wrapper.get('[data-tutorial-target="cottage-preset-picker"] .game-select-trigger').trigger("click");
      await flushPromises();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_preset).toBe(1);
      const presetOption = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
        el.textContent?.includes("极简暖木"),
      ) as HTMLElement | undefined;
      expect(presetOption).toBeTruthy();
      presetOption!.click();
      await flushPromises();
      await nextTick();
      expect(document.body.querySelector('[data-tutorial-module="market_cottage_save"]')).not.toBeNull();

      // 3) Directly clicking save completes save tutorial AND submits layout
      await wrapper.get('[data-tutorial-target="cottage-save-btn"]').trigger("click");
      await flushPromises();
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_save).toBe(1);
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector(".tutorial-spotlight-popover")).toBeNull();

      wrapper.unmount();
      mounted.pop();

      // Out-of-order direct operation: user never dismissed buy, yet directly picks preset and clicks save
      await useTutorialGuide().resetAll();
      const wrapper2 = mount(MarketCottageWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper2);
      await flushPromises();
      await nextTick();

      expect(document.body.querySelector('[data-tutorial-module="market_cottage_buy"]')).not.toBeNull();
      await wrapper2.get('[data-tutorial-target="cottage-preset-picker"] .game-select-trigger').trigger("click");
      await flushPromises();
      const presetOption2 = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
        el.textContent?.includes("极简暖木"),
      ) as HTMLElement | undefined;
      presetOption2!.click();
      await flushPromises();
      expect(prefs.tutorialVersions.market_cottage_preset).toBe(1);

      await wrapper2.get(".editor-cancel-btn").trigger("click");
      expect(wrapper2.find('[aria-label="离开装修模式确认"]').exists()).toBe(true);
      expect(document.body.querySelector("[data-tutorial-module]")).toBeNull();
      expect(prefs.tutorialVersions.market_cottage_save).toBeUndefined();
      const keepDraft = wrapper2.findAll(".editor-modal-actions button").find(button => button.text() === "暂存草稿离开");
      await keepDraft!.trigger("click");
      expect(wrapper2.emitted("close")).toHaveLength(1);
      expect(prefs.tutorialVersions.market_cottage_save).toBe(1);
    });

    it("supports forced replay of market_cottage_save even when presets are empty and prior steps are unseen", async () => {
      mockCottageApis({ presets: [] });
      const guide = useTutorialGuide();
      guide.requestReplay("market_cottage_save");

      const wrapper = mount(MarketCottageWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      const saveBubble = document.body.querySelector('[data-tutorial-module="market_cottage_save"]');
      expect(saveBubble).not.toBeNull();
      expect(saveBubble?.textContent).toContain("保存布置与草稿");
    });
  });

  describe("LibraryWorkspace overview vs chapter tutorial isolation", () => {
    it('shows library_overview when scope="all" and falls through to library_pick after dismissal', async () => {
      vi.spyOn(api, "get").mockResolvedValue(libraryMaterials as never);
      const prefs = useStudentPreferences();

      const wrapper = mount(LibraryWorkspace, {
        props: { scope: "all" },
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      expect(wrapper.find('[data-tutorial-target="library-overview-bar"]').exists()).toBe(true);
      const overviewBubble = document.body.querySelector('[data-tutorial-module="library_overview"]');
      expect(overviewBubble).not.toBeNull();
      expect(overviewBubble?.textContent).toContain("资料总览与书卷阅读角");
      expect(overviewBubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("知道了");
      expect(document.body.querySelector('[data-tutorial-module="library_pick"]')).toBeNull();

      (overviewBubble?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      await nextTick();

      expect(prefs.tutorialVersions.library_overview).toBe(1);
      const pickBubble = document.body.querySelector('[data-tutorial-module="library_pick"]');
      expect(pickBubble).not.toBeNull();
      expect(pickBubble?.textContent).toContain("点选一份课件资料");
    });

    it('does not preempt library_pick when scope="chapter" or when mounted without scope', async () => {
      vi.spyOn(api, "get").mockResolvedValue(libraryMaterials as never);
      const prefs = useStudentPreferences();
      const session = useSession();

      // 1) scope="chapter"
      const chapterWrapper = mount(LibraryWorkspace, {
        props: { scope: "chapter", chapterId: 1 },
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(chapterWrapper);
      await flushPromises();
      await nextTick();

      expect(chapterWrapper.find('[data-tutorial-target="library-overview-bar"]').exists()).toBe(false);
      expect(document.body.querySelector('[data-tutorial-module="library_overview"]')).toBeNull();
      const chapterPick = document.body.querySelector('[data-tutorial-module="library_pick"]');
      expect(chapterPick).not.toBeNull();
      expect(chapterPick?.textContent).toContain("点选一份课件资料");

      await chapterWrapper.get('[data-tutorial-target="library-first-material"]').trigger("click");
      await nextTick();
      expect(prefs.tutorialVersions.library_pick).toBe(1);
      expect(prefs.tutorialVersions.library_overview).toBeUndefined();
      expect(session.workspace).toEqual({ kind: "material", material_id: 101, chapter_id: 1 });

      chapterWrapper.unmount();
      mounted.pop();

      // 2) default mount (scope undefined)
      await useTutorialGuide().resetAll();
      session.open(null);
      const defaultWrapper = mount(LibraryWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(defaultWrapper);
      await flushPromises();
      await nextTick();

      expect(defaultWrapper.find('[data-tutorial-target="library-overview-bar"]').exists()).toBe(false);
      expect(document.body.querySelector('[data-tutorial-module="library_overview"]')).toBeNull();
      const defaultPick = document.body.querySelector('[data-tutorial-module="library_pick"]');
      expect(defaultPick).not.toBeNull();
      expect(defaultPick?.textContent).toContain("点选一份课件资料");
    });
  });

  describe("TrainingArenaWorkspace start and continue tutorials", () => {
    it("restores a previous round and releases the continue spotlight while the compact assistant is open", async () => {
      vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
      const { optionsPayload, postSpy } = mockArenaApis();
      const batch = await api.post<ArenaBatchResponse>("/training-arena/sessions", {});
      optionsPayload.active_session = batch.session;
      optionsPayload.active_questions = batch.questions;
      postSpy.mockClear();
      const wrapper = mount(TrainingArenaWorkspace, { attachTo: document.body });
      mounted.push(wrapper);
      await flushPromises();
      const guide = useTutorialGuide();
      expect(guide.activeModuleId).toBe("arena_continue");
      await wrapper.get(".arena-assistant-toggle").trigger("click");
      expect(wrapper.get("#arena-main-region").attributes()).toHaveProperty("hidden");
      expect(guide.activeModuleId).not.toBe("arena_continue");
      await wrapper.get('[aria-controls="arena-main-region"]').trigger("click");
      expect(guide.activeModuleId).toBe("arena_continue");
      expect(postSpy).not.toHaveBeenCalled();
      wrapper.unmount();
      mounted.pop();
      optionsPayload.active_session = { ...batch.session, total_count: 0, items: [] };
      const empty = mount(TrainingArenaWorkspace, { attachTo: document.body });
      mounted.push(empty);
      await flushPromises();
      expect(guide.activeModuleId).toBe("arena_start");
      expect(empty.get('[data-tutorial-target="arena-start-btn"]').text()).toContain("按筛选重新抽题");
    });

    it("shows arena_start before session begins, transitions to arena_continue after drawing, and completes on target click", async () => {
      const { postSpy } = mockArenaApis();
      const prefs = useStudentPreferences();

      const wrapper = mount(TrainingArenaWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      expect(wrapper.find('[data-tutorial-target="arena-start-btn"]').exists()).toBe(true);
      const startBubble = document.body.querySelector('[data-tutorial-module="arena_start"]');
      expect(startBubble).not.toBeNull();
      expect(startBubble?.textContent).toContain("无限训练场·开始抽题");
      expect(document.body.querySelector('[data-tutorial-module="arena_continue"]')).toBeNull();

      // Click 开始抽题 -> completes arena_start and starts arenaSession
      await wrapper.get('[data-tutorial-target="arena-start-btn"]').trigger("click");
      await flushPromises();
      await nextTick();

      expect(postSpy).toHaveBeenCalledWith(
        "/training-arena/sessions",
        expect.objectContaining({ classroom_id: 4, batch_size: 5 }),
      );
      expect(prefs.tutorialVersions.arena_start).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="arena_start"]')).toBeNull();

      // arena_continue spotlight now points to 继续抽下一批
      expect(wrapper.find('[data-tutorial-target="arena-continue-btn"]').exists()).toBe(true);
      const continueBubble = document.body.querySelector('[data-tutorial-module="arena_continue"]');
      expect(continueBubble).not.toBeNull();
      expect(continueBubble?.textContent).toContain("无限训练场·继续抽题");

      // Click 继续抽下一批 -> completes arena_continue and draws next batch
      await wrapper.get('[data-tutorial-target="arena-continue-btn"]').trigger("click");
      await flushPromises();
      await nextTick();

      expect(postSpy).toHaveBeenCalledWith("/training-arena/sessions/arena-tut-r1/next", {
        classroom_id: 4,
        batch_size: 5,
      });
      expect(prefs.tutorialVersions.arena_continue).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="arena_continue"]')).toBeNull();
    });

    it("completes arena_start and arena_continue via dismiss button or secondary trigger buttons", async () => {
      const { postSpy } = mockArenaApis();
      const prefs = useStudentPreferences();

      const wrapper = mount(TrainingArenaWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper);
      await flushPromises();
      await nextTick();

      // Dismiss arena_start with "知道了" without calling POST /sessions
      const startBubble = document.body.querySelector('[data-tutorial-module="arena_start"]');
      expect(startBubble).not.toBeNull();
      (startBubble?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();
      expect(prefs.tutorialVersions.arena_start).toBe(1);
      expect(postSpy).not.toHaveBeenCalled();
      expect(document.body.querySelector('[data-tutorial-module="arena_start"]')).toBeNull();

      // Start session via empty-state button -> shows arena_continue
      const emptyStartBtn = wrapper
        .findAll(".arena-empty-state button")
        .find((btn) => btn.text().includes("立即抽一批题"));
      expect(emptyStartBtn).toBeTruthy();
      await emptyStartBtn!.trigger("click");
      await flushPromises();
      await nextTick();

      const continueBubble = document.body.querySelector('[data-tutorial-module="arena_continue"]');
      expect(continueBubble).not.toBeNull();
      (continueBubble?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
      await nextTick();

      expect(prefs.tutorialVersions.arena_continue).toBe(1);
      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('[data-tutorial-module="arena_continue"]')).toBeNull();

      wrapper.unmount();
      mounted.pop();

      // Reset and verify calling startNewSession / drawNextBatch via secondary buttons completes active tutorials
      await useTutorialGuide().resetAll();
      const wrapper2 = mount(TrainingArenaWorkspace, {
        global: { plugins: [pinia] },
        attachTo: document.body,
      });
      mounted.push(wrapper2);
      await flushPromises();
      await nextTick();

      expect(document.body.querySelector('[data-tutorial-module="arena_start"]')).not.toBeNull();
      const emptyStartBtn2 = wrapper2
        .findAll(".arena-empty-state button")
        .find((btn) => btn.text().includes("立即抽一批题"));
      await emptyStartBtn2!.trigger("click");
      await flushPromises();
      await nextTick();

      expect(prefs.tutorialVersions.arena_start).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="arena_continue"]')).not.toBeNull();

      const footerNextBtn = wrapper2
        .findAll(".question-nav-button")
        .find((btn) => btn.text().includes("继续抽下一批"));
      expect(footerNextBtn).toBeTruthy();
      await footerNextBtn!.trigger("click");
      await flushPromises();
      await nextTick();

      expect(prefs.tutorialVersions.arena_continue).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="arena_continue"]')).toBeNull();
    });
  });
});
