import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { nextTick } from "vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import { useStudentPreferences } from "../src/shared/studentPreferences";
import { TUTORIAL_MODULE_MAP, useTutorialGuide, type TutorialModuleId } from "../src/shared/tutorialGuide";
import type { MarketStateResponse, ZenScrollItem } from "../src/shared/marketTypes";
import MarketPlazaWorkspace from "../src/features/market/MarketPlazaWorkspace.vue";
import MarketPetsWorkspace from "../src/features/market/MarketPetsWorkspace.vue";
import MarketZenWorkspace from "../src/features/market/MarketZenWorkspace.vue";
import MarketTailorWorkspace from "../src/features/market/MarketTailorWorkspace.vue";
import MarketGalleryWorkspace from "../src/features/market/MarketGalleryWorkspace.vue";

const mounted: VueWrapper[] = [];
let pinia: Pinia;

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

function makeMarketState(): MarketStateResponse {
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

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  useTutorialGuide().resetSession();
  useStudentPreferences().resetForLogout();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Market workspace contextual tutorials", () => {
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

  it("MarketPetsWorkspace shows market_pets after load, hides on error, and does not repeat after dismiss", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("伴宠小院加载失败"));
    const errorWrapper = mount(MarketPetsWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(errorWrapper);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_pets")).toBeNull();
    errorWrapper.unmount();
    mounted.pop();

    const state = makeMarketState();
    vi.spyOn(api, "get").mockResolvedValue(state as never);

    const prefs = useStudentPreferences();
    const wrapper = mount(MarketPetsWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-tutorial-target="market-pets-stage"]').exists()).toBe(true);
    expectSpotlightVisible("market_pets");

    await dismissSpotlight("market_pets");
    expect(prefs.tutorialVersions.market_pets).toBe(1);
    expect(getSpotlight("market_pets")).toBeNull();

    wrapper.unmount();
    mounted.pop();

    const remounted = mount(MarketPetsWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(remounted);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_pets")).toBeNull();
  });

  it("MarketZenWorkspace shows market_zen after load, hides on error, and does not repeat after dismiss", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("禅卷书摊加载失败"));
    const errorWrapper = mount(MarketZenWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(errorWrapper);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_zen")).toBeNull();
    errorWrapper.unmount();
    mounted.pop();

    const state = makeMarketState();
    vi.spyOn(api, "get").mockResolvedValue(state as never);

    const prefs = useStudentPreferences();
    const wrapper = mount(MarketZenWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-tutorial-target="market-zen-stage"]').exists()).toBe(true);
    expectSpotlightVisible("market_zen");

    await dismissSpotlight("market_zen");
    expect(prefs.tutorialVersions.market_zen).toBe(1);
    expect(getSpotlight("market_zen")).toBeNull();

    wrapper.unmount();
    mounted.pop();

    const remounted = mount(MarketZenWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(remounted);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_zen")).toBeNull();
  });

  it("MarketTailorWorkspace shows market_tailor after load, hides on error, and does not repeat after dismiss", async () => {
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("松荫衣装铺加载失败"));
    const errorWrapper = mount(MarketTailorWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(errorWrapper);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_tailor")).toBeNull();
    errorWrapper.unmount();
    mounted.pop();

    const state = makeMarketState();
    vi.spyOn(api, "get").mockResolvedValue(state as never);

    const prefs = useStudentPreferences();
    const wrapper = mount(MarketTailorWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-tutorial-target="market-tailor-stage"]').exists()).toBe(true);
    expectSpotlightVisible("market_tailor");

    await dismissSpotlight("market_tailor");
    expect(prefs.tutorialVersions.market_tailor).toBe(1);
    expect(getSpotlight("market_tailor")).toBeNull();

    wrapper.unmount();
    mounted.pop();

    const remounted = mount(MarketTailorWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(remounted);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_tailor")).toBeNull();
  });

  it("MarketGalleryWorkspace shows market_gallery after load, hides on error, and does not repeat after dismiss", async () => {
    const getSpy = vi.spyOn(api, "get").mockRejectedValue(new Error("学子展馆加载失败"));
    const errorWrapper = mount(MarketGalleryWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(errorWrapper);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_gallery")).toBeNull();
    errorWrapper.unmount();
    mounted.pop();

    const state = makeMarketState();
    getSpy.mockImplementation(async (path: string) => {
      if (path.startsWith("/market/state")) return state as never;
      if (path.startsWith("/market/cottage/eligible-codes")) {
        return { items: [], total: 0, page: 1, page_size: 10, total_pages: 1 } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const prefs = useStudentPreferences();
    const wrapper = mount(MarketGalleryWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-tutorial-target="market-gallery-tabs"]').exists()).toBe(true);
    expectSpotlightVisible("market_gallery");

    await dismissSpotlight("market_gallery");
    expect(prefs.tutorialVersions.market_gallery).toBe(1);
    expect(getSpotlight("market_gallery")).toBeNull();

    wrapper.unmount();
    mounted.pop();

    const remounted = mount(MarketGalleryWorkspace, {
      global: { plugins: [pinia] },
      attachTo: document.body,
    });
    mounted.push(remounted);
    await flushPromises();
    await nextTick();
    expect(getSpotlight("market_gallery")).toBeNull();
  });
});
