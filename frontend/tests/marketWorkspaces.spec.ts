import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import OverlayHost from "../src/features/OverlayHost.vue";
import GameHUD from "../src/features/GameHUD.vue";
import { makeTaskChapter } from "./chapterTaskFixtures";
import { ApiError, api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import {
  clearCottageCodeFrame,
  fetchCottageLayout,
  fetchEligibleCodes,
  fetchMarketBounties,
  fetchMarketState,
  fetchPhotoWall,
  fetchStarRanking,
  frameCottageCode,
  purchaseMarketBatch,
  purchaseMarketItem,
  saveCottageLayout,
  travelMarket,
  updateMarketAppearance,
} from "../src/shared/marketApi";
import type {
  CottageDecorState,
  CottageLayoutResponse,
  MarketStateResponse,
  ZenScrollItem,
} from "../src/shared/marketTypes";
import {
  DEFAULT_COTTAGE_FURNITURE_CATALOG,
  buildCatalogMap,
  cottageDraftStorageKey,
  cottageEditorBridge,
  saveCottageDraft,
  validatePlacement,
} from "../src/game/world/cottageEditorBridge";
import {
  PRESET_DYES,
  applyDyeToImageData,
  clearDyedSpriteCache,
  getCachedDyedSpriteCanvas,
  renderDyedSpriteCanvas,
  resolveOutfitSpriteUrl,
  resolvePetSpriteUrl,
} from "../src/features/market/pixelPreview";
import { validatePetNameAssignment } from "../src/features/market/petNameValidator";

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
      en_line: owned
        ? order === 1
          ? "Beautiful is better than ugly."
          : `Zen aphorism #${order}.`
        : "",
      zh_line: owned
        ? order === 1
          ? "优美胜于丑陋。"
          : `第 ${order} 条禅语中文版。`
        : "",
      explanation: owned ? `第 ${order} 卷中文释义：保持代码清晰易读。` : "",
      bad_code: owned ? `x=1;y=2;print(x+y) # before ${order}` : "",
      good_code: owned ? `x = 1\ny = 2\nprint(x + y)  # after ${order}` : "",
      price: 15,
      owned,
    };
  });
}

function makeMarketState(overrides: Partial<MarketStateResponse> = {}): MarketStateResponse {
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
      {
        id: "chara_3",
        category: "outfit",
        name: "星夜披风装",
        description: "观星台限定款",
        price: 60,
        owned: false,
        sprite_key: "chara_3",
      },
    ],
    dyes: [
      { id: "dye_default", name: "原色", price: 0, owned: true, hue: 0, sat: 0, light: 0 },
      { id: "dye_pine", name: "青松翠", price: 30, owned: true, hue: 110, sat: 12, light: -4 },
      { id: "dye_amber", name: "暖琥珀", price: 45, owned: false, hue: 34, sat: 18, light: 4 },
    ],
    titles: [
      {
        id: "title_starter",
        name: "青松新芽",
        description: "初入青松学镇",
        unlocked: true,
      },
      {
        id: "title_pythonista",
        name: "Pythonista",
        description: "集齐 19 卷 Python 之禅",
        unlocked: false,
        unlock_condition: "集齐全部 19 卷《Python 之禅》",
      },
    ],
    pets: [
      { id: "pet_cat1", name: "橘猫小橘", description: "爱打盹的小橘猫", price: 0, owned: true, sprite_key: "cat1" },
      { id: "pet_fox1", name: "赤尾小狐", description: "机敏好学", price: 50, owned: false, sprite_key: "fox1" },
      { id: "pet_bunny1", name: "垂耳白兔", description: "爱吃胡萝卜", price: 40, owned: false, sprite_key: "bunny1" },
      { id: "pet_bunny2", name: "灰毛小兔", description: "蹦蹦跳跳", price: 40, owned: false, sprite_key: "bunny2" },
      { id: "pet_cat3", name: "三花猫", description: "喜欢晒太阳", price: 45, owned: false, sprite_key: "cat3" },
      { id: "pet_bird1", name: "青羽雀", description: "清脆鸣叫", price: 35, owned: false, sprite_key: "bird1" },
      { id: "pet_bird2", name: "金翅雀", description: "闪闪发光", price: 35, owned: false, sprite_key: "bird2" },
      { id: "pet_bird4", name: "蓝尾雀", description: "爱听代码声", price: 35, owned: false, sprite_key: "bird4" },
    ],
    furniture: [
      {
        id: "furn_plant_01",
        category: "furniture",
        name: "青松小盆栽",
        description: "给书桌添一抹绿意",
        price: 25,
        owned: true,
        sprite_key: "potted_plant_01",
      },
      {
        id: "furn_lamp_02",
        category: "furniture",
        name: "暖金小台灯",
        description: "深夜刷题的好伙伴",
        price: 40,
        owned: false,
        sprite_key: "lamp_02",
      },
    ],
    zen_scrolls: makeZenScrolls(1),
    cottage_decor: {
      placements: {
        slot_1: "furn_plant_01",
        slot_2: null,
        slot_3: null,
        slot_4: null,
        slot_5: null,
        slot_6: null,
      },
      code_frames: [
        {
          slot: "frame_1",
          title: "九九乘法表",
          submission_id: "sub-001",
          question_title: "打印九九乘法表",
          chapter_title: "第 2 章 循环结构",
          code: "for i in range(1, 10):\n    print(i)",
          note: "第一次独立写通嵌套循环！",
          submitted_at: "2026-12-01T10:00:00Z",
        },
      ],
      trophies: [
        {
          id: "trophy_ch1",
          name: "启程徽章",
          description: "完成第 1 章全部主线任务",
          unlocked: true,
          unlocked_at: "2026-11-28T08:00:00Z",
        },
        {
          id: "trophy_zen",
          name: "禅卷收藏家",
          description: "集齐全部 19 卷 Python 之禅",
          unlocked: false,
          progress_text: "1 / 19 卷",
        },
      ],
    },
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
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
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  expect(cottageEditorBridge.isActive()).toBe(false);
  cottageEditorBridge.reset();
  if (originalScrollToDescriptor) {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollToDescriptor);
  } else {
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("pixelPreview utilities", () => {
  it("shifts colored pixels in-place while keeping transparent pixels and dark outlines intact", () => {
    const pixels = new Uint8ClampedArray([
      0, 0, 0, 0, // transparent
      10, 10, 10, 255, // dark outline
      210, 70, 70, 255, // red-ish cloth pixel
    ]);
    applyDyeToImageData(pixels, { hue: 120, sat: 0, light: 0 });

    // Transparent unchanged
    expect(Array.from(pixels.slice(0, 4))).toEqual([0, 0, 0, 0]);
    // Dark outline unchanged
    expect(Array.from(pixels.slice(4, 8))).toEqual([10, 10, 10, 255]);
    // Red shifted +120 deg -> green dominant, alpha preserved
    expect(pixels[9]).toBeGreaterThan(pixels[8]!);
    expect(pixels[9]).toBeGreaterThan(pixels[10]!);
    expect(pixels[11]).toBe(255);
  });

  it("keeps pixels untouched for neutral dye, supports multiplier dye preserving skin tones, and builds a canvas safely", () => {
    const original = new Uint8ClampedArray([120, 180, 90, 255]);
    applyDyeToImageData(original, { hue: 0, sat: 0, light: 0 });
    expect(Array.from(original)).toEqual([120, 180, 90, 255]);

    const originalMul = new Uint8ClampedArray([120, 180, 90, 255]);
    applyDyeToImageData(originalMul, { hue: 0, sat: 1.0, light: 1.0 });
    expect(Array.from(originalMul)).toEqual([120, 180, 90, 255]);

    // Multiplier mode (matches catalog.py DYES): keeps warm skin untouched, dyes blue shirt to green
    const spritePixels = new Uint8ClampedArray([
      235, 190, 150, 255, // warm skin
      55, 105, 200, 255, // blue clothing
    ]);
    applyDyeToImageData(spritePixels, { hue: 145, sat: 0.95, light: 1.04 });
    expect(Array.from(spritePixels.slice(0, 4))).toEqual([235, 190, 150, 255]);
    expect(spritePixels[5]).toBeGreaterThan(spritePixels[4]!);

    const src = document.createElement("canvas");
    src.width = 48;
    src.height = 80;
    const out = renderDyedSpriteCanvas(src, { hue: 90, sat: 1.05, light: 1.0 });
    expect(out.width).toBe(48);
    expect(out.height).toBe(80);

    expect(resolveOutfitSpriteUrl("chara_3")).toContain("/characters/chara_3.png");
    expect(resolvePetSpriteUrl("pet_fox1")).toContain("/animals/fox1.png");
  });

  it("exports all 12 locked preset dyes, handles moon_silver in multiplier mode, and caches dyed canvases by (spriteUrl, dyeId)", () => {
    clearDyedSpriteCache();
    expect(PRESET_DYES).toHaveLength(12);
    expect(PRESET_DYES.map((d) => d.id)).toEqual([
      "original",
      "bamboo_mist",
      "autumn_maple",
      "starry_indigo",
      "golden_pine",
      "sakura_blush",
      "moon_silver",
      "turquoise_jade",
      "twilight_plum",
      "amber_tea",
      "ink_celadon",
      "apricot_coral",
    ]);

    const moonSilver = PRESET_DYES.find((d) => d.id === "moon_silver")!;
    expect(moonSilver).toMatchObject({
      name: "月白银",
      price: 50,
      hue: 205,
      sat: 0.35,
      light: 1.14,
      swatch: "#b8c4cf",
    });

    // moon_silver (sat=0.35) must preserve warm skin in multiplier mode while desaturating clothing
    const moonPixels = new Uint8ClampedArray([
      235, 190, 150, 255, // warm skin
      200, 70, 70, 255, // red clothing
    ]);
    applyDyeToImageData(moonPixels, moonSilver);
    expect(Array.from(moonPixels.slice(0, 4))).toEqual([235, 190, 150, 255]);
    expect(moonPixels[6]).toBeGreaterThan(moonPixels[4]!);

    const src = document.createElement("canvas");
    src.width = 48;
    src.height = 80;
    const bamboo = PRESET_DYES.find((d) => d.id === "bamboo_mist")!;
    const first = getCachedDyedSpriteCanvas("/sprites/chara_0.png", src, bamboo, bamboo.id);
    const second = getCachedDyedSpriteCanvas("/sprites/chara_0.png", src, bamboo, bamboo.id);
    const otherDye = getCachedDyedSpriteCanvas("/sprites/chara_0.png", src, moonSilver, moonSilver.id);
    expect(second).toBe(first);
    expect(otherDye).not.toBe(first);
  });
});

describe("petNameValidator", () => {
  it("accepts valid single- and double-quoted Python assignments", () => {
    const res1 = validatePetNameAssignment('name = "团子"');
    expect(res1.valid).toBe(true);
    expect(res1.petName).toBe("团子");

    const res2 = validatePetNameAssignment("  name='小橘_01'  ");
    expect(res2.valid).toBe(true);
    expect(res2.petName).toBe("小橘_01");
  });

  it("gives targeted Python syntax guidance for common beginner mistakes", () => {
    expect(validatePetNameAssignment('name == "团子"').code).toBe("double_equals");
    expect(validatePetNameAssignment('name ＝ "团子"').code).toBe("chinese_equals");
    expect(validatePetNameAssignment('Name = "团子"').code).toBe("wrong_variable_case");
    expect(validatePetNameAssignment('pet = "团子"').code).toBe("wrong_variable");
    expect(validatePetNameAssignment("name = 团子").code).toBe("missing_quotes");
    expect(validatePetNameAssignment("name = “团子”").code).toBe("chinese_quotes");
    expect(validatePetNameAssignment('name = "团子').code).toBe("unclosed_quotes");
    expect(validatePetNameAssignment("name = \"团子'").code).toBe("mismatched_quotes");
    expect(validatePetNameAssignment('name = "团子"; import os').code).toBe("multiline_or_extra");
    expect(validatePetNameAssignment('name = ""').code).toBe("empty_name");
    expect(validatePetNameAssignment('name = "一二三四五六七八九十十一十二"').code).toBe("too_long");
  });
});

describe("marketApi client contracts", () => {
  it("calls all 12 locked endpoints with expected methods, paths, and idempotency keys", async () => {
    const getSpy = vi.spyOn(api, "get").mockResolvedValue({} as never);
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({} as never);
    const reqSpy = vi.spyOn(api, "request").mockResolvedValue({} as never);

    await travelMarket(4, "enter", { map_revision: 2, chapter_id: 10 });
    expect(postSpy).toHaveBeenCalledWith("/world/market-travel", {
      classroom_id: 4,
      direction: "enter",
      map_revision: 2,
      chapter_id: 10,
    });

    await fetchMarketState(4);
    expect(getSpy).toHaveBeenCalledWith("/market/state?classroom_id=4");

    await purchaseMarketItem(4, "chara_3");
    const purchaseCall = postSpy.mock.calls.find(([p]) => p === "/market/purchase");
    expect(purchaseCall?.[1]).toMatchObject({
      classroom_id: 4,
      item_id: "chara_3",
    });
    expect((purchaseCall?.[1] as { idempotency_key: string }).idempotency_key.length).toBeGreaterThanOrEqual(8);

    await updateMarketAppearance({ classroom_id: 4, pet_name_statement: 'name = "团子"' });
    expect(postSpy).toHaveBeenCalledWith("/market/appearance", {
      classroom_id: 4,
      pet_name_statement: 'name = "团子"',
    });

    await fetchEligibleCodes(4);
    expect(getSpy).toHaveBeenCalledWith("/market/cottage/eligible-codes?classroom_id=4");

    await frameCottageCode({
      classroom_id: 4,
      slot: "frame_1",
      submission_id: "sub-1",
      title: "我的代码",
      note: "很简洁",
    });
    const frameCall = postSpy.mock.calls.find(([p]) => p === "/market/cottage/frame-code");
    expect(frameCall?.[1]).toMatchObject({
      classroom_id: 4,
      slot: "frame_1",
      submission_id: "sub-1",
      title: "我的代码",
    });
    expect((frameCall?.[1] as { idempotency_key: string }).idempotency_key.length).toBeGreaterThanOrEqual(8);

    await clearCottageCodeFrame(4, "frame_1");
    expect(reqSpy).toHaveBeenCalledWith(
      "/market/cottage/frame-code?classroom_id=4&slot=frame_1",
      { method: "DELETE" },
    );

    await fetchMarketBounties(4);
    expect(getSpy).toHaveBeenCalledWith("/market/bounties?classroom_id=4");

    await fetchStarRanking(4);
    expect(getSpy).toHaveBeenCalledWith("/market/star-ranking?classroom_id=4");

    await fetchStarRanking(4, { page: 2, page_size: 20, q: "小松" });
    expect(getSpy).toHaveBeenCalledWith(
      "/market/star-ranking?classroom_id=4&page=2&page_size=20&q=%E5%B0%8F%E6%9D%BE",
    );

    await fetchPhotoWall(4);
    expect(getSpy).toHaveBeenCalledWith("/market/photo-wall?classroom_id=4");

    await fetchPhotoWall(4, { page: 2, page_size: 16, q: "林", filter: "with_pet", seed: "77" });
    expect(getSpy).toHaveBeenCalledWith(
      "/market/photo-wall?classroom_id=4&page=2&page_size=16&q=%E6%9E%97&filter=with_pet&seed=77",
    );

    const putSpy = vi.spyOn(api, "put").mockResolvedValue({} as never);
    await fetchCottageLayout(4);
    expect(getSpy).toHaveBeenCalledWith("/market/cottage/layout?classroom_id=4");

    await saveCottageLayout({
      classroom_id: 4,
      version: 2,
      preset_key: "minimal_warm",
      items: [{ item_id: "furn_desk_walnut", variant: null, x: 3, y: 7 }],
    });
    expect(putSpy).toHaveBeenCalledWith("/market/cottage/layout", {
      classroom_id: 4,
      version: 2,
      preset_key: "minimal_warm",
      items: [{ item_id: "furn_desk_walnut", variant: null, x: 3, y: 7 }],
    });

    await purchaseMarketBatch(4, [{ item_id: "furn_rug_warm", count: 1 }]);
    const batchCall = postSpy.mock.calls.find(([p]) => p === "/market/purchase-batch");
    expect(batchCall?.[1]).toMatchObject({
      classroom_id: 4,
      items: [{ item_id: "furn_rug_warm", count: 1 }],
    });
    expect((batchCall?.[1] as { idempotency_key: string }).idempotency_key.length).toBeGreaterThanOrEqual(8);
  });
});

describe("Market workspaces mounted in OverlayHost", () => {
  it("MarketTailorWorkspace previews, purchases outfits, applies dyes, equips titles, and emits marketChanged", async () => {
    const state = makeMarketState();
    vi.spyOn(api, "get").mockResolvedValue(state as never);
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path === "/market/purchase") {
        return {
          item_id: (body as { item_id: string }).item_id,
          wallet: { balance: 60, total_earned: 200, total_spent: 140 },
        } as never;
      }
      if (path === "/market/appearance") {
        const patch = body as Record<string, unknown>;
        return {
          appearance: {
            ...state.appearance,
            ...(patch.outfit_id !== undefined ? { outfit_id: patch.outfit_id } : {}),
            ...(patch.dye_id !== undefined ? { dye_id: patch.dye_id } : {}),
            ...(patch.title_id !== undefined ? { title_id: patch.title_id } : {}),
          },
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const session = useSession();
    session.open({ kind: "marketTailor" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.get("h2").text()).toBe("松荫衣装铺");
    expect(host.text()).toContain("120 松果");
    expect(host.text()).toContain("星夜披风装");

    // Buy unowned outfit
    const buyBtn = host
      .findAll("button")
      .find((b) => b.text().includes("购买 · 60 松果"));
    expect(buyBtn).toBeTruthy();
    await buyBtn!.trigger("click");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith(
      "/market/purchase",
      expect.objectContaining({ classroom_id: 4, item_id: "chara_3" }),
    );
    expect(host.emitted("marketChanged")?.[0]?.[0]).toMatchObject({
      wallet: { balance: 60 },
    });

    // Switch to titles tab and equip unlocked title
    const titleTab = host.findAll('[role="tab"]').find((t) => t.text().includes("学习称号"));
    await titleTab!.trigger("click");
    const equipTitleBtn = host.findAll("button").find((b) => b.text().includes("佩戴称号"));
    await equipTitleBtn!.trigger("click");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith(
      "/market/appearance",
      expect.objectContaining({ classroom_id: 4, title_id: "title_starter" }),
    );
  });

  it("MarketPetsWorkspace validates Python assignment syntax live and submits pet_name_statement", async () => {
    const state = makeMarketState();
    vi.spyOn(api, "get").mockResolvedValue(state as never);
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path === "/market/appearance") {
        const patch = body as { pet_id?: string | null; pet_name_statement?: string | null };
        return {
          appearance: {
            ...state.appearance,
            pet_id: patch.pet_id !== undefined ? patch.pet_id : state.appearance.pet_id,
            pet_name: patch.pet_name_statement ? "可可" : state.appearance.pet_name,
          },
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const session = useSession();
    session.open({ kind: "marketPets" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.get("h2").text()).toBe("伴宠小院");
    expect(host.findAll(".pet-card")).toHaveLength(8);

    // Invalid Python assignment (== instead of =) disables submit & shows guidance
    const input = host.get("#pet-name-code-input");
    await input.setValue('name == "可可"');
    expect(host.text()).toContain("注意区分 = 和 ==");
    expect(host.get(".terminal-run-btn").attributes("disabled")).toBeDefined();

    // Clicking empty area in terminal focuses the REPL input
    const focusSpy = vi.spyOn(input.element as HTMLInputElement, "focus");
    await host.get(".terminal-screen").trigger("click");
    expect(focusSpy).toHaveBeenCalled();

    // Valid Python assignment shows REPL output preview and submits pet_name_statement
    await input.setValue('name = "可可"');
    expect(host.text()).toContain("# 输出：伴宠将被命名为「可可」");
    expect(host.get(".terminal-run-btn").text()).toContain("运行并起名");
    expect(host.get(".terminal-run-btn").attributes("disabled")).toBeUndefined();
    await host.get("form.py-naming-terminal").trigger("submit");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith("/market/appearance", {
      classroom_id: 4,
      pet_id: "pet_cat1",
      pet_name_statement: 'name = "可可"',
    });
    expect(host.emitted("marketChanged")).toBeTruthy();
  });

  it("MarketGalleryWorkspace frames eligible code with non-empty title, reuses idempotency_key on retry, and excludes furniture UI", async () => {
    const state = makeMarketState();
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/state")) return state as never;
      if (path.startsWith("/market/cottage/eligible-codes")) {
        return {
          items: [
            {
              submission_id: "sub-999",
              question_id: "q-999",
              question_title: "斐波那契数列",
              chapter_title: "第 3 章 函数与递归",
              code: "def fib(n):\n    return n if n < 2 else fib(n-1)+fib(n-2)",
              submitted_at: "2026-12-06T09:00:00Z",
              passed_count: 5,
              total_count: 5,
            },
          ],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const seenKeys: string[] = [];
    let attempt = 0;
    vi.spyOn(api, "post").mockImplementation(async (path: string, body: unknown) => {
      if (path === "/market/cottage/frame-code") {
        const payload = body as {
          slot: string;
          title: string;
          submission_id: string;
          idempotency_key: string;
        };
        seenKeys.push(payload.idempotency_key);
        attempt++;
        if (attempt === 1) throw new Error("网络波动，请重试");
        const nextDecor: CottageDecorState = {
          ...state.cottage_decor,
          wallet: { balance: 75, total_earned: 200, total_spent: 125 },
          code_frames: [
            ...state.cottage_decor.code_frames,
            {
              slot: payload.slot,
              title: payload.title,
              submission_id: payload.submission_id,
              question_title: "斐波那契数列",
              code: "def fib(n):\n    return n if n < 2 else fib(n-1)+fib(n-2)",
              note: "递归写通了！",
              submitted_at: "2026-12-06T09:00:00Z",
            },
          ],
        };
        return nextDecor as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const session = useSession();
    session.open({ kind: "marketGallery", initialTab: "frames" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.get("h2").text()).toBe("学子展馆");
    expect(host.text()).toContain("九九乘法表");
    expect(host.text()).toContain("斐波那契数列");
    expect(host.text()).not.toContain("家具商店");
    expect(host.text()).not.toContain("家具布置");

    // Pick frame_2 and submit twice (first fails, retry must reuse idempotency_key)
    const frame2Btn = host
      .findAll(".frame-slot-picker button")
      .find((b) => b.text().includes("2 号相框"));
    await frame2Btn!.trigger("click");
    await host.get(".frame-form textarea").setValue("递归写通了！");

    await host.get("form.frame-form").trigger("submit");
    await flushPromises();
    expect(host.text()).toContain("网络波动，请重试");

    await host.get("form.frame-form").trigger("submit");
    await flushPromises();
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[0]).toBe(seenKeys[1]);
    expect(host.emitted("marketChanged")?.[0]?.[0]).toMatchObject({
      wallet: { balance: 75 },
      cottageDecor: expect.objectContaining({ code_frames: expect.any(Array) }),
    });
    expect(host.text()).toContain("75 松果");

    // Switch to trophies tab
    const trophyTab = host.findAll('[role="tab"]').find((t) => t.text().includes("学习纪念物"));
    await trophyTab!.trigger("click");
    expect(host.text()).toContain("启程徽章");
    expect(host.text()).toContain("禅卷收藏家");
  });

  it("MarketZenWorkspace purchases a scroll from redacted state, respects empty filter, and celebrates Pythonista", async () => {
    const state = makeMarketState({ zen_scrolls: makeZenScrolls(18) });
    vi.spyOn(api, "get").mockResolvedValue(state as never);
    vi.spyOn(api, "post").mockResolvedValue({
      item_id: "zen_19",
      wallet: { balance: 105, total_earned: 200, total_spent: 95 },
      zen_scrolls: makeZenScrolls(19),
      pythonista_unlocked: true,
    } as never);

    const session = useSession();
    session.open({ kind: "marketZen" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.get("h2").text()).toBe("Python 之禅收藏馆");
    // Auto-selects the unowned 19th scroll without leaking its English aphorism before unlock
    expect(host.text()).toContain("第 19 卷");
    expect(host.text()).toContain("还差 1 卷");
    expect(host.text()).not.toContain("Zen aphorism #19.");

    await host.get(".zen-buy-btn").trigger("click");
    await flushPromises();

    // Unlocked text arrives from purchase response zen_scrolls payload
    expect(host.text()).toContain("Zen aphorism #19.");
    expect(host.text()).toContain("恭喜集齐全部 19 卷");
    expect(host.text()).toContain("Pythonista");
    expect(host.text()).toContain("重构前 · 不够 Pythonic");
    expect(host.text()).toContain("重构后 · 更 Pythonic");

    // Switching to "未收藏" filter when all 19 are owned shows empty reader (no stale scroll)
    const lockedBtn = host.findAll(".zen-filter button").find((b) => b.text() === "未收藏")!;
    await lockedBtn.trigger("click");
    await flushPromises();
    expect(host.find(".zen-buy-btn").exists()).toBe(false);
    expect(host.text()).toContain("均已收藏");
  });

  it("MarketPlazaWorkspace handles bounties, star ranking (no pinecones), and photo wall (zero score/rank/balance)", async () => {
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/bounties")) {
        return {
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
              hint: "订正 2 道错题即可升星",
            },
          ],
        } as never;
      }
      if (path.startsWith("/market/star-ranking")) {
        return {
          classroom_id: 4,
          my_entry: {
            rank: 2,
            user_id: 9,
            student_name: "小松",
            is_me: true,
            total_stars: 18,
            max_star_tasks: 5,
            appearance: { outfit_id: "chara_0", dye_id: "dye_pine", pet_id: null, pet_name: null, title_id: "title_starter", title_label: "青松新芽" },
          },
          entries: [
            {
              rank: 1,
              user_id: 12,
              student_name: "林同学",
              total_stars: 24,
              max_star_tasks: 8,
              appearance: { outfit_id: "chara_3", dye_id: null, pet_id: null, pet_name: null, title_id: "title_pythonista", title_label: "Pythonista" },
            },
            {
              rank: 2,
              user_id: 9,
              student_name: "小松",
              is_me: true,
              total_stars: 18,
              max_star_tasks: 5,
              appearance: { outfit_id: "chara_0", dye_id: "dye_pine", pet_id: null, pet_name: null, title_id: "title_starter", title_label: "青松新芽" },
            },
          ],
        } as never;
      }
      if (path.startsWith("/market/photo-wall")) {
        return {
          classroom_id: 4,
          classroom_enabled: true,
          my_enabled: true,
          cards: [
            {
              user_id: 9,
              student_name: "小松",
              is_me: true,
              pet_name: "团子",
              title_label: "青松新芽",
              appearance: { outfit_id: "chara_0", dye_id: "dye_pine", pet_id: "pet_cat1", pet_name: "团子", title_id: "title_starter" },
            },
          ],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const postSpy = vi.spyOn(api, "post").mockResolvedValue({
      appearance: {
        outfit_id: "chara_0",
        dye_id: "dye_pine",
        pet_id: "pet_cat1",
        pet_name: "团子",
        title_id: "title_starter",
        photo_wall_visible: false,
      },
    } as never);

    const session = useSession();
    session.open({ kind: "marketPlaza", initialTab: "bounty" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    // 1) Bounty tab
    expect(host.get("h2").text()).toBe("松荫集广场看板");
    expect(host.text()).toContain("补满可升星获 +20 松果");
    expect(host.text()).toContain("不产松果");

    await host.findAll("button").find((b) => b.text().includes("前往该章"))!.trigger("click");
    expect(host.emitted("navigateChapter")).toEqual([[10]]);

    await host.get(".arena-warmup-btn").trigger("click");
    expect(host.emitted("openArena")).toHaveLength(1);

    // 2) Star ranking tab: pinned "我的排名", NO pinecones anywhere
    const rankTab = host.findAll('[role="tab"]').find((t) => t.text().includes("星星排行榜"));
    await rankTab!.trigger("click");
    await flushPromises();

    expect(host.get(".my-rank-highlight").text()).toContain("我的排名");
    expect(host.get(".my-rank-highlight").text()).toContain("第 2 名");
    expect(host.get(".my-rank-highlight").text()).toContain("18");
    expect(host.text()).not.toContain("松果");

    // 3) Photo wall tab: zero score, zero rank, zero balance; toggle calls appearance.photo_wall_visible
    const wallTab = host.findAll('[role="tab"]').find((t) => t.text().includes("班级合影墙"));
    await wallTab!.trigger("click");
    await flushPromises();

    const wallPanelText = host.get('[role="tabpanel"]').text();
    expect(wallPanelText).toContain("小松");
    expect(wallPanelText).toContain("团子");
    expect(wallPanelText).toContain("青松新芽");
    expect(wallPanelText).not.toContain("松果");
    expect(wallPanelText).not.toContain("总星数");
    expect(wallPanelText).not.toContain("排名");

    const toggle = host.get('input[type="checkbox"][role="switch"]');
    await toggle.setValue(false);
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith("/market/appearance", {
      classroom_id: 4,
      photo_wall_visible: false,
    });
  });

  it("MarketPlazaWorkspace shows friendly notices for teacher preview in ranking and photo wall", async () => {
    const session = useSession();
    session.user = {
      id: 1,
      student_id: "T001",
      name: "王老师（体验）",
      role: "student",
      town_preview: true,
    };

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/star-ranking")) {
        return {
          classroom_id: 4,
          is_teacher_preview: true,
          my_rank: null,
          entries: [],
        } as never;
      }
      if (path.startsWith("/market/photo-wall")) {
        return {
          classroom_id: 4,
          classroom_enabled: true,
          my_enabled: false,
          can_toggle: false,
          cards: [],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    session.open({ kind: "marketPlaza", initialTab: "ranking" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.text()).toContain("教师体验");

    const wallTab = host.findAll('[role="tab"]').find((t) => t.text().includes("班级合影墙"));
    await wallTab!.trigger("click");
    await flushPromises();

    expect(host.text()).toContain("当前账号暂不参与班级合影墙上墙展示");
  });

  it("GameHUD pinecone pill opens hover/toggle info card instead of opening map", async () => {
    const session = useSession();
    session.open(null);
    session.world = {
      default_role: null,
      player: { map_key: "town_square", tile_x: 10, tile_y: 10, direction: "down" },
      npcs: [],
      chapters: [{ id: 10, order_index: 1, title: "变量与表达式", available: true }],
      flags: [],
      wallet: { balance: 140, total_earned: 220, total_spent: 80 },
      market: { unlocked: true, enabled: true },
    };

    const hud = mount(GameHUD, { global: { plugins: [pinia] }, attachTo: document.body });
    mounted.push(hud);
    await flushPromises();

    const pill = hud.get(".hud-pinecone-pill");
    expect(pill.attributes("aria-expanded")).toBe("false");

    await pill.trigger("click");
    expect(session.workspace).toBeNull();
    expect(pill.attributes("aria-expanded")).toBe("true");
    expect(hud.get(".hud-pinecone-wrap").classes()).toContain("is-open");

    const cardText = hud.get("#hud-pinecone-popover").text();
    expect(cardText).toContain("你当前有 140 个松果！");
    expect(cardText).toContain("累计已得 220 · 已花 80");
    expect(cardText).toContain("+20 松果");
    expect(cardText).toContain("无限训练场不增加松果");
    expect(cardText).toContain("兑换装束、伴宠与小屋家具");

    // Second click toggles closed
    await pill.trigger("click");
    expect(pill.attributes("aria-expanded")).toBe("false");

    // Locked market shows chapter-1 guidance on hover
    session.world = {
      ...session.world,
      market: { unlocked: false, enabled: false },
    };
    await flushPromises();
    await hud.get(".hud-pinecone-wrap").trigger("mouseenter");
    expect(hud.get(".hud-pinecone-wrap").classes()).toContain("is-open");
    expect(hud.get("#hud-pinecone-popover").text()).toContain(
      "通关第 1 章后，在青松郡大地图进入松荫集使用",
    );
  });

  it("MarketTailorWorkspace renders all 12 preset dyes cleanly in the palette grid", async () => {
    const state = makeMarketState({
      dyes: PRESET_DYES.map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        owned: d.id === "original" || d.id === "moon_silver",
        hue: d.hue,
        sat: d.sat,
        light: d.light,
        swatch: d.swatch,
      })),
    });
    vi.spyOn(api, "get").mockResolvedValue(state as never);

    const session = useSession();
    session.open({ kind: "marketTailor" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    const dyeTab = host.findAll('[role="tab"]').find((t) => t.text().includes("染色调色板"));
    await dyeTab!.trigger("click");
    await flushPromises();

    expect(host.findAll(".dye-card")).toHaveLength(12);
    expect(host.text()).toContain("月白银");
    expect(host.text()).toContain("杏桃橘");
  });

  it("MarketPlazaWorkspace supports 100-student server pagination, search, locate-my-page, photo wall filters, and shuffle", async () => {
    const getSpy = vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/star-ranking")) {
        const url = new URL(`http://local${path}`);
        const page = Number(url.searchParams.get("page") ?? 1);
        const q = url.searchParams.get("q") ?? "";
        return {
          classroom_id: 4,
          page,
          page_size: 20,
          total: q ? 2 : 100,
          total_students: 100,
          total_pages: q ? 1 : 5,
          my_page: 3,
          my_entry: {
            rank: 45,
            user_id: 9,
            student_name: "小松",
            is_me: true,
            total_stars: 18,
            max_star_tasks: 5,
            appearance: { outfit_id: "chara_0", dye_id: "bamboo_mist", pet_id: null, pet_name: null, title_id: null },
          },
          entries: [
            {
              rank: (page - 1) * 20 + 1,
              user_id: page * 100 + 1,
              student_name: q ? `${q}同学` : `同学${(page - 1) * 20 + 1}`,
              total_stars: 40 - page,
              max_star_tasks: 9,
              appearance: { outfit_id: "chara_3", dye_id: "moon_silver", pet_id: null, pet_name: null, title_id: null },
            },
          ],
        } as never;
      }
      if (path.startsWith("/market/photo-wall")) {
        const url = new URL(`http://local${path}`);
        const page = Number(url.searchParams.get("page") ?? 1);
        return {
          classroom_id: 4,
          classroom_enabled: true,
          my_enabled: true,
          page,
          page_size: 16,
          total: 48,
          total_visible: 86,
          total_pages: 3,
          cards: [
            {
              user_id: page * 10 + 1,
              student_name: `合影同学${page}`,
              pet_name: "团子",
              title_label: "青松新芽",
              appearance: { outfit_id: "chara_0", dye_id: "bamboo_mist", pet_id: "pet_cat1", pet_name: "团子", title_id: "title_starter" },
            },
          ],
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const session = useSession();
    session.open({ kind: "marketPlaza", initialTab: "ranking" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    // Ranking pagination, full count, locate-my-page button, and zero pinecones
    expect(host.text()).toContain("全班共 100 人");
    expect(host.text()).toContain("第 1 / 5 页");
    expect(host.text()).not.toContain("松果");
    expect(host.find(".rank-badge.rank-1 .rank-medal-star").exists()).toBe(true);

    const locateBtn = host.get(".my-rank-locate-btn");
    expect(locateBtn.text()).toContain("定位到我所在页");
    await locateBtn.trigger("click");
    await flushPromises();
    expect(getSpy).toHaveBeenCalledWith("/market/star-ranking?classroom_id=4&page=3&page_size=20");
    expect(host.text()).toContain("第 3 / 5 页");

    // Search student in ranking
    const rankSearch = host.get('input[aria-label="搜索排行榜中的同学姓名"]');
    await rankSearch.setValue("林");
    await host.get(".plaza-search-form").trigger("submit");
    await flushPromises();
    expect(getSpy).toHaveBeenCalledWith(
      "/market/star-ranking?classroom_id=4&page=1&page_size=20&q=%E6%9E%97",
    );
    expect(host.text()).toContain("筛选结果 2 人");

    // Switch to photo wall tab
    const wallTab = host.findAll('[role="tab"]').find((t) => t.text().includes("班级合影墙"));
    await wallTab!.trigger("click");
    await flushPromises();

    const wallText = host.get('[role="tabpanel"]').text();
    expect(wallText).toContain("全班已上墙 86 人");
    expect(wallText).toContain("第 1 / 3 页");
    expect(wallText).not.toContain("松果");
    expect(wallText).not.toContain("总星数");
    expect(wallText).not.toContain("排名");

    // Filter pill "带伴宠"
    const petFilterBtn = host.findAll(".wall-filter-pill").find((b) => b.text() === "带伴宠");
    await petFilterBtn!.trigger("click");
    await flushPromises();
    expect(getSpy).toHaveBeenCalledWith(
      "/market/photo-wall?classroom_id=4&page=1&page_size=16&filter=with_pet",
    );

    // Shuffle button sends random seed
    await host.get(".wall-shuffle-btn").trigger("click");
    await flushPromises();
    const lastWallCall = [...getSpy.mock.calls]
      .reverse()
      .find(([p]) => p.startsWith("/market/photo-wall"))?.[0];
    expect(lastWallCall).toContain("seed=");

    // Next page button
    const nextBtn = host.findAll(".page-nav-btn").find((b) => b.text().includes("下一页"));
    await nextBtn!.trigger("click");
    await flushPromises();
    expect(host.text()).toContain("第 2 / 3 页");
  });

  it("cottageEditorBridge validates footprints, reserved cells, wall bounds, tabletop surfaces, and walkway BFS", () => {
    const catalog = buildCatalogMap();
    // Valid desk at (3,7) covers x=3..5, y=6..7
    expect(validatePlacement({ item_id: "furn_desk_walnut", x: 3, y: 7 }, [], catalog).valid).toBe(true);
    // Blocking chair on doorway (9,11) rejected
    expect(validatePlacement({ item_id: "furn_wood_chair", x: 9, y: 11 }, [], catalog).valid).toBe(false);
    // Wall clock on gallery wall (6,2) rejected; (4,2) accepted
    expect(validatePlacement({ item_id: "furn_wall_clock", x: 6, y: 2 }, [], catalog).valid).toBe(false);
    expect(validatePlacement({ item_id: "furn_wall_clock", x: 4, y: 2 }, [], catalog).valid).toBe(true);
    // Tabletop book_stack requires a surface underneath
    expect(validatePlacement({ item_id: "furn_book_stack", x: 4, y: 6 }, [], catalog).valid).toBe(false);
    expect(
      validatePlacement(
        { item_id: "furn_book_stack", x: 4, y: 6 },
        [{ instanceId: "d1", item_id: "furn_desk_walnut", variant: null, x: 3, y: 7 }],
        catalog,
      ).valid,
    ).toBe(true);
    // Blocking the entire row y=5 across x=1..16 cuts off (9,4) from (9,12)
    const wallRow = Array.from({ length: 15 }, (_, idx) => ({
      instanceId: `c${idx}`,
      item_id: "furn_wood_chair",
      variant: null,
      x: idx + 1,
      y: 5,
    }));
    const finalBlocker = validatePlacement({ item_id: "furn_wood_chair", x: 16, y: 5 }, wallRow, catalog);
    expect(finalBlocker.valid).toBe(false);
    expect(finalBlocker.reason).toContain("通道");
    // Enclosing (9,4) and (9,3) from sides & south leaves no walkable detour across north wall y=2
    const galleryArch = [
      { instanceId: "r1", item_id: "furn_wood_chair", variant: null, x: 8, y: 3 },
      { instanceId: "r2", item_id: "furn_wood_chair", variant: null, x: 8, y: 4 },
      { instanceId: "r3", item_id: "furn_wood_chair", variant: null, x: 10, y: 3 },
      { instanceId: "r4", item_id: "furn_wood_chair", variant: null, x: 10, y: 4 },
    ];
    expect(validatePlacement({ item_id: "furn_wood_chair", x: 9, y: 5 }, galleryArch, catalog).valid).toBe(false);
  });

  it("MarketCottageWorkspace runs click-through live decoration mode, undo/redo, variant cycle, presets with confirmation, and 409/422 handling", async () => {
    const layoutResponse: CottageLayoutResponse = {
      version: 3,
      preset_key: null,
      items: [
        { instance_id: "furn_desk_walnut:1", item_id: "furn_desk_walnut", variant: null, x: 3, y: 7, layer: "furniture" },
      ],
      owned_quantities: {
        furn_desk_walnut: 1,
        furn_book_stack: 1,
        furn_plant_pine_l: 1,
      },
      furniture_catalog: [...DEFAULT_COTTAGE_FURNITURE_CATALOG],
      presets: [
        {
          key: "minimal_warm",
          name: "极简暖木",
          items: [
            { item_id: "furn_desk_walnut", x: 3, y: 7 },
            { item_id: "furn_rug_warm", x: 3, y: 8 },
            { item_id: "furn_book_stack", x: 4, y: 6 },
          ],
        },
      ],
    };

    const state = makeMarketState({ wallet: { balance: 240, total_earned: 300, total_spent: 60 } });
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/cottage/layout")) return layoutResponse as never;
      if (path.startsWith("/market/state")) return state as never;
      throw new Error(`Unexpected GET ${path}`);
    });

    const hostSpy = {
      enterEditMode: vi.fn(),
      updateEditMode: vi.fn(),
      exitEditMode: vi.fn(),
      playPlaceJuice: vi.fn(),
    };
    const unbindHost = cottageEditorBridge.bindHost(hostSpy);

    const session = useSession();
    session.open({ kind: "marketCottage" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] }, attachTo: document.body });
    mounted.push(host);
    await flushPromises();

    // Click-through overlay shell with no standard workspace topbar and no code frames / trophies tabs
    expect(host.get(".overlay-host").classes()).toContain("is-cottage-editor");
    expect(host.find(".workspace-topbar").exists()).toBe(false);
    expect(host.text()).toContain("小屋装修模式");
    expect(host.text()).not.toContain("代码装裱");
    expect(host.text()).not.toContain("学习纪念物");
    expect(hostSpy.enterEditMode).toHaveBeenCalledTimes(1);

    // Renders farming_source.png frame-cropped sprites and footprint / owned badges
    expect(host.find(".drawer-frame-sprite").exists()).toBe(true);
    expect(host.text()).toContain("已摆 1 / 已有 1");
    expect(host.text()).toContain("3×2");

    // Place a book_stack via bridge event, cycle its variant, undo and redo
    cottageEditorBridge.emitEvent({
      type: "place",
      item_id: "furn_book_stack",
      variant: "book_01",
      x: 4,
      y: 6,
    });
    await flushPromises();
    expect(hostSpy.playPlaceJuice).toHaveBeenCalled();
    expect(host.get(".editor-count-pill").text()).toContain("2/40");
    expect(localStorage.getItem(cottageDraftStorageKey(9, 4))).toBeTruthy();

    // Cycle book_stack variant from book_01 -> book_02
    const cycleBtn = host.findAll(".selection-btn").find((b) => b.text().includes("换款"));
    expect(cycleBtn).toBeTruthy();
    await cycleBtn!.trigger("click");
    await flushPromises();
    expect(host.text()).toContain("书封 02");

    // Undo restores book_01, second undo removes the book_stack
    await host.get('button[aria-label="撤销 (Ctrl+Z)"]').trigger("click");
    await flushPromises();
    expect(host.text()).toContain("书封 01");
    await host.get('button[aria-label="重做 (Ctrl+Y)"]').trigger("click");
    await flushPromises();
    expect(host.text()).toContain("书封 02");

    // Save 422 preserves draft and displays honest message
    const putSpy = vi.spyOn(api, "put").mockRejectedValueOnce(new ApiError(422, "家具摆放挡住了通道"));
    await host.get(".editor-save-btn").trigger("click");
    await flushPromises();
    expect(host.text()).toContain("家具摆放挡住了通道");
    expect(host.get(".editor-count-pill").text()).toContain("2/40");

    // Save 409 opens optimistic lock conflict dialog and resubmits on user confirmation
    putSpy
      .mockRejectedValueOnce(new ApiError(409, "布局已在其他窗口更新"))
      .mockResolvedValueOnce({
        ...layoutResponse,
        version: 4,
        items: [
          { instance_id: "furn_desk_walnut:1", item_id: "furn_desk_walnut", variant: null, x: 3, y: 7 },
          { instance_id: "furn_book_stack:1", item_id: "furn_book_stack", variant: "book_02", x: 4, y: 6 },
        ],
      } as never);

    await host.get(".editor-save-btn").trigger("click");
    await flushPromises();
    expect(host.text()).toContain("载入最新布局");
    expect(host.text()).toContain("保留我的草稿重新提交");

    await host.get(".conflict-resubmit-btn").trigger("click");
    await flushPromises();
    expect(localStorage.getItem(cottageDraftStorageKey(9, 4))).toBeNull();
    expect(host.emitted("marketChanged")).toBeTruthy();

    // Theme preset preview shows missing furniture banner & requires confirmation before batch purchase
    const postSpy = vi.spyOn(api, "post").mockResolvedValue({
      ...state,
      wallet: { balance: 180, total_earned: 300, total_spent: 120 },
      owned_quantities: { ...layoutResponse.owned_quantities, furn_rug_warm: 1 },
    } as never);
    putSpy.mockResolvedValueOnce({
      ...layoutResponse,
      version: 5,
      preset_key: "minimal_warm",
      owned_quantities: { ...layoutResponse.owned_quantities, furn_rug_warm: 1 },
      items: [
        { item_id: "furn_desk_walnut", variant: null, x: 3, y: 7 },
        { item_id: "furn_rug_warm", variant: null, x: 3, y: 8 },
        { item_id: "furn_book_stack", variant: "book_01", x: 4, y: 6 },
      ],
    } as never);

    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
      new DOMRect(20, 20, 140, 34),
    ] as unknown as DOMRectList);
    await host.get(".editor-preset-picker .game-select-trigger").trigger("click");
    await flushPromises();
    const presetOpt = host.findAll('[role="option"]').find((o) => o.text().includes("极简暖木"));
    await presetOpt!.trigger("click");
    await flushPromises();

    expect(host.text()).toContain("还差");
    expect(host.text()).toContain("60 松果");
    expect(postSpy).not.toHaveBeenCalled();

    await host.get(".preset-buy-btn").trigger("click");
    await flushPromises();
    expect(host.text()).toContain("确认补齐「极简暖木」缺失家具");
    expect(host.text()).toContain("暖红大织毯");
    expect(postSpy).not.toHaveBeenCalled();

    await host.get(".batch-confirm-submit").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith(
      "/market/purchase-batch",
      expect.objectContaining({
        classroom_id: 4,
        items: [{ item_id: "furn_rug_warm", count: 1 }],
      }),
    );

    unbindHost();
  });

  it("GameHUD hides the chapter quest tracker and clears currentChapterId inside market maps, while showing the cottage shortcut only in market_cottage", async () => {
    const session = useSession();
    session.open(null);
    session.taskChapters = [
      makeTaskChapter({
        id: 10,
        title: "变量与表达式",
        order_index: 1,
        completed: false,
        earned_stars: 1,
        threshold_stars: 3,
        tasks: [
          {
            id: "t-read",
            title: "课件阅读",
            kind: "reading",
            stars: 1,
            max_stars: 3,
            required: true,
            completed: false,
            locked: false,
            lock_reason: null,
            current: 1,
            total: 3,
            unit: "页",
          },
        ],
      }),
    ];
    session.world = {
      default_role: null,
      current_chapter_id: null,
      player: { map_key: "market_hub", tile_x: 20, tile_y: 12, direction: "down" },
      npcs: [],
      chapters: [{ id: 10, order_index: 1, title: "变量与表达式", available: true }],
      flags: [],
      wallet: { balance: 140, total_earned: 220, total_spent: 80 },
      market: { unlocked: true, enabled: true },
    };

    const hud = mount(GameHUD, { global: { plugins: [pinia] } });
    mounted.push(hud);
    await flushPromises();
    expect(session.currentChapterId).toBeNull();
    expect(hud.find(".quest-tracker").exists()).toBe(false);
    expect(hud.find(".hud-cottage-decor-btn").exists()).toBe(false);

    session.world = {
      ...session.world,
      player: { map_key: "market_cottage", tile_x: 9, tile_y: 10, direction: "up" },
      appearance: {
        outfit_id: "outfit_default",
        dye_id: "original",
        pet_id: null,
        pet_name: null,
        title_id: "pine_freshman",
        title_label: "青松行者",
        photo_wall_visible: true,
      },
    };
    await flushPromises();
    expect(session.currentChapterId).toBeNull();
    expect(hud.find(".quest-tracker").exists()).toBe(false);
    const btn = hud.get(".hud-stage-corner .hud-cottage-decor-btn");
    expect(btn.text()).toContain("装修小屋");
    expect(hud.get(".resident-badge .resident-title-pill").text()).toContain("青松行者");

    await btn.trigger("click");
    expect(session.workspace).toEqual({ kind: "marketCottage" });

    // Leaving market back to a chapter town restores currentChapterId and top-left quest tracker
    session.open(null);
    session.world = {
      ...session.world,
      current_chapter_id: 10,
      player: { map_key: "town_hub", tile_x: 20, tile_y: 20, direction: "down" },
    };
    await flushPromises();
    expect(session.currentChapterId).toBe(10);
    expect(hud.find(".quest-tracker").exists()).toBe(true);
  });

  it("MarketGalleryWorkspace paginates and searches by title while always requesting latest passed submission per question", async () => {
    const state = makeMarketState();
    const seenUrls: string[] = [];
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/state")) return state as never;
      if (path.startsWith("/market/cottage/eligible-codes")) {
        seenUrls.push(path);
        const isPage2 = path.includes("page=2");
        return {
          items: [
            {
              submission_id: isPage2 ? "sub-11" : "sub-01",
              question_id: isPage2 ? "q-11" : "q-01",
              question_title: isPage2 ? "递归阶乘" : "青松问候语",
              chapter_id: isPage2 ? 2 : 1,
              chapter_order_index: isPage2 ? 2 : 1,
              chapter_title: isPage2 ? "循环与函数" : "变量与输出",
              code: isPage2 ? "def fact(n): return 1 if n < 2 else n * fact(n-1)" : "print('hi')",
              submitted_at: "2026-12-08T10:00:00Z",
              attempt_count: 3,
            },
          ],
          total: 24,
          total_submissions: 112,
          unique_questions: 24,
          page: isPage2 ? 2 : 1,
          page_size: 10,
          total_pages: 3,
        } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const session = useSession();
    session.open({ kind: "marketGallery" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] } });
    mounted.push(host);
    await flushPromises();

    expect(host.text()).toContain("共 24 题");
    expect(host.text()).not.toContain("次通过");
    expect(host.text()).not.toContain("通过 3 次");
    expect(host.text()).toContain("第 1 / 3 页");
    expect(host.find("select.eligible-chapter-select").exists()).toBe(false);
    expect(host.find(".eligible-dedup-toggle").exists()).toBe(false);
    expect(seenUrls[0]).not.toContain("latest_per_question=");

    await host.findAll(".eligible-pagination button")[1]!.trigger("click");
    await flushPromises();
    expect(seenUrls.some((u) => u.includes("page=2"))).toBe(true);
    expect(host.text()).toContain("递归阶乘");

    await host.get(".eligible-search-input").setValue("递归");
    await host.get(".eligible-search-form").trigger("submit");
    await flushPromises();
    expect(seenUrls.some((u) => u.includes("q=%E9%80%92%E5%BD%92") && u.includes("page=1"))).toBe(true);

    // Refresh error while list already populated still shows inline alert and disables framing submit
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("列表拉取超时"));
    const refreshBtn = host.findAll("button").find((b) => b.text().includes("刷新列表"))!;
    await refreshBtn.trigger("click");
    await flushPromises();
    expect(host.text()).toContain("列表拉取超时");
    expect(host.get(".frame-submit-btn").attributes("disabled")).toBeDefined();
  });

  it("MarketCottageWorkspace preserves draft baseVersion for 409 conflict and reuses single-item purchase idempotency_key on network retry", async () => {
    saveCottageDraft(9, 4, {
      baseVersion: 2,
      presetKey: null,
      items: [{ item_id: "furn_desk_walnut", variant: null, x: 4, y: 7 }],
      updatedAt: Date.now(),
    });
    const layoutResponse: CottageLayoutResponse = {
      version: 3,
      preset_key: null,
      items: [{ instance_id: "furn_desk_walnut:1", item_id: "furn_desk_walnut", variant: null, x: 3, y: 7, layer: "furniture" }],
      owned_quantities: { furn_desk_walnut: 1 },
      furniture_catalog: [...DEFAULT_COTTAGE_FURNITURE_CATALOG],
      presets: [],
    };
    const state = makeMarketState({ wallet: { balance: 240, total_earned: 300, total_spent: 60 } });
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/market/cottage/layout")) return layoutResponse as never;
      if (path.startsWith("/market/state")) return state as never;
      throw new Error(`Unexpected GET ${path}`);
    });
    const putSpy = vi.spyOn(api, "put").mockRejectedValueOnce(new ApiError(409, "布局版本已过期"));

    const session = useSession();
    session.open({ kind: "marketCottage" });
    const host = mount(OverlayHost, { global: { plugins: [pinia] }, attachTo: document.body });
    mounted.push(host);
    await flushPromises();

    // Restored draft submits its saved baseVersion (2), not the newer serverVersion (3)
    await host.get(".editor-save-btn").trigger("click");
    await flushPromises();
    expect(putSpy).toHaveBeenCalledWith(
      "/market/cottage/layout",
      expect.objectContaining({ version: 2 }),
    );
    expect(host.text()).toContain("载入最新布局");
    await host.get(".conflict-reload-btn").trigger("click");
    await flushPromises();

    // Single-item purchase network failure + immediate retry must reuse identical idempotency_key
    const keys: string[] = [];
    vi.spyOn(api, "post")
      .mockImplementationOnce(async (_path: string, body: unknown) => {
        keys.push((body as { idempotency_key: string }).idempotency_key);
        throw new Error("连接中断");
      })
      .mockImplementationOnce(async (_path: string, body: unknown) => {
        keys.push((body as { idempotency_key: string }).idempotency_key);
        return {
          item_id: (body as { item_id: string }).item_id,
          wallet: { balance: 180, total_earned: 300, total_spent: 120 },
          owned_quantities: { furn_desk_walnut: 1, furn_rug_warm: 1 },
        } as never;
      });
    const buyBtn = host.findAll(".drawer-action-btn.is-buy")[0]!;
    await buyBtn.trigger("click");
    await flushPromises();
    expect(host.text()).toContain("连接中断");
    await buyBtn.trigger("click");
    await flushPromises();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});
