import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PET_ATMOSPHERE_QUOTES,
  PET_SCENE_QUOTES,
  PET_SPECIES_QUOTES,
  pickPetCelebrationLine,
  pickPetEntryLine,
  pickPetIdleLine,
  pickPetTapLine,
  resetPetCopyHistory,
} from "../src/game/world/petCopy";
import {
  PET_SPRITE_MAP,
  PlayerVisualsController,
  resetPetInteractionTimers,
} from "../src/game/world/playerVisuals";
import type { WorldSceneSurface, WorldSpeechRequest, WorldState } from "../src/game/world/types";

function createMockSprite(x: number, y: number, key: string) {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const sprite = {
    x,
    y,
    depth: 0,
    alpha: 1,
    scene: {},
    texture: { key },
    anims: {
      isPlaying: false,
      play: vi.fn(),
      stop: vi.fn(),
    },
    play: vi.fn(),
    setOrigin: vi.fn().mockReturnThis(),
    setDepth: vi.fn((d: number) => {
      sprite.depth = d;
      return sprite;
    }),
    setAlpha: vi.fn((a: number) => {
      sprite.alpha = a;
      return sprite;
    }),
    setPosition: vi.fn((nx: number, ny: number) => {
      sprite.x = nx;
      sprite.y = ny;
      return sprite;
    }),
    setFrame: vi.fn().mockReturnThis(),
    setTexture: vi.fn().mockReturnThis(),
    setInteractive: vi.fn().mockReturnThis(),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      listeners.set(event, fn);
      return sprite;
    }),
    destroy: vi.fn(() => {
      (sprite as { scene: unknown }).scene = null;
    }),
    emitPointerDown(canvas: unknown) {
      listeners.get("pointerdown")?.({
        downElement: canvas,
      });
    },
  };
  return sprite;
}

function createHarness(options?: {
  mapKey?: string;
  indoor?: boolean;
  petId?: string;
  petName?: string;
  reducedMotion?: boolean;
}) {
  const canvas = {};
  const speeches: WorldSpeechRequest[] = [];
  let petSprite: ReturnType<typeof createMockSprite> | null = null;
  const player = createMockSprite(100, 100, "chara_0");
  const shadow = createMockSprite(100, 100, "shadow");
  const delayedCalls: { delay: number; cb: () => void; removed: boolean }[] = [];

  const scene = {
    mapKey: options?.mapKey ?? "town_hub",
    direction: "DOWN",
    transitioning: false,
    raining: false,
    atmosphere: { phase: "day" as const },
    player,
    game: { canvas },
    textures: {
      exists: vi.fn((k: string) => k === "chara_0" || Object.values(PET_SPRITE_MAP).includes(k)),
      get: vi.fn(),
      createCanvas: vi.fn(),
    },
    anims: {
      exists: vi.fn(() => true),
      create: vi.fn(),
    },
    add: {
      ellipse: vi.fn(() => shadow),
      sprite: vi.fn((x: number, y: number, key: string) => {
        petSprite = createMockSprite(x, y, key);
        return petSprite;
      }),
    },
    time: {
      delayedCall: vi.fn((delay: number, cb: () => void) => {
        const entry = { delay, cb, removed: false };
        delayedCalls.push(entry);
        return {
          remove: () => {
            entry.removed = true;
          },
        };
      }),
    },
    showSpeech: vi.fn((req: WorldSpeechRequest) => {
      speeches.push(req);
    }),
  } as unknown as WorldSceneSurface;

  const state = {
    destroyed: false,
    paused: false,
    reducedMotion: options?.reducedMotion ?? false,
    appearance: {
      outfit_id: "outfit_default",
      dye_id: "original",
      pet_id: options?.petId ?? "pet_fox",
      pet_name: options?.petName ?? "团子",
      title_id: null,
    },
  } as unknown as WorldState;

  const visuals = new PlayerVisualsController(scene, state, options?.indoor ?? false);
  return {
    visuals,
    scene,
    state,
    canvas,
    speeches,
    delayedCalls,
    getPetSprite: () => petSprite,
  };
}

describe("petCopy dialogue pools", () => {
  beforeEach(() => {
    resetPetCopyHistory();
  });

  it("covers all 9 playable maps and all 8 pet species with non-empty lines", () => {
    const maps = [
      "town_hub",
      "mayor_hall",
      "library",
      "workshop",
      "arena",
      "market_hub",
      "market_tailor",
      "market_academy",
      "market_cottage",
    ];
    for (const mapKey of maps) {
      expect(PET_SCENE_QUOTES[mapKey]?.length).toBeGreaterThanOrEqual(4);
      const line = pickPetEntryLine({ mapKey, petKey: "fox1", phase: "day", raining: false }, () => 0.4);
      expect(line.length).toBeGreaterThan(4);
    }

    for (const spriteKey of Object.values(PET_SPRITE_MAP)) {
      expect(PET_SPECIES_QUOTES[spriteKey]?.length).toBeGreaterThanOrEqual(4);
      expect(pickPetTapLine(spriteKey, () => 0.2).length).toBeGreaterThan(4);
    }
  });

  it("mixes outdoor atmosphere lines for night and rain without immediate repeats", () => {
    const first = pickPetEntryLine(
      { mapKey: "town_hub", petKey: "cat1", phase: "night", raining: false },
      () => 0.1,
    );
    const second = pickPetEntryLine(
      { mapKey: "town_hub", petKey: "cat1", phase: "night", raining: false },
      () => 0.1,
    );
    expect(PET_ATMOSPHERE_QUOTES.night).toContain(first);
    expect(PET_ATMOSPHERE_QUOTES.night).toContain(second);
    expect(second).not.toBe(first);

    const rainLine = pickPetEntryLine(
      { mapKey: "market_hub", petKey: "bunny1", phase: "day", raining: true },
      () => 0.05,
    );
    expect(PET_ATMOSPHERE_QUOTES.rain).toContain(rainLine);
  });

  it("formats star_gain and chapter_clear celebration lines", () => {
    const multiStar = pickPetCelebrationLine({ kind: "star_gain", starsGained: 3 }, "fox1", () => 0.2);
    expect(multiStar).toContain("+3 颗星");
    const clear = pickPetCelebrationLine({ kind: "chapter_clear" }, "bird3", () => 0.2);
    expect(clear).toContain("通关");
    expect(pickPetIdleLine({ mapKey: "town_hub", petKey: "cat3" }, () => 0.3).length).toBeGreaterThan(4);
  });
});

describe("PlayerVisualsController interactive companion behaviors", () => {
  beforeEach(() => {
    resetPetCopyHistory();
    resetPetInteractionTimers();
    vi.restoreAllMocks();
  });

  it("only creates a separate pet shadow indoors", () => {
    const outdoor = createHarness();
    outdoor.visuals.attach();
    expect(outdoor.visuals.companionSprite).toBeTruthy();
    expect(outdoor.scene.add.ellipse).not.toHaveBeenCalled();
    const indoor = createHarness({ mapKey: "library", indoor: true });
    indoor.visuals.attach();
    expect(indoor.scene.add.ellipse).toHaveBeenCalledOnce();
    outdoor.visuals.destroy();
    indoor.visuals.destroy();
  });

  it("responds to clicking the pet with a hop and speech bubble, respecting cooldown and paused guard", () => {
    let now = 100_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(Math, "random").mockReturnValue(0.9); // Skip random entry bubble

    const h = createHarness({ petId: "pet_fox", petName: "小栗子" });
    h.visuals.attach();
    const sprite = h.getPetSprite();
    expect(sprite).not.toBeNull();
    expect(sprite!.setInteractive).toHaveBeenCalledWith({ useHandCursor: true });

    // First tap responds immediately and starts a hop offset
    sprite!.emitPointerDown(h.canvas);
    expect(h.speeches).toHaveLength(1);
    expect(h.speeches[0]!.speaker).toBe("小栗子");
    expect(h.speeches[0]!.kind).toBe("animal");

    const baseY = sprite!.y;
    h.visuals.update(150);
    expect(sprite!.y).toBeLessThan(baseY);

    // Rapid second tap within 2.8s cooldown is ignored
    now += 1000;
    sprite!.emitPointerDown(h.canvas);
    expect(h.speeches).toHaveLength(1);

    // Tapping while paused (e.g. inside workspace or cottage decor mode) is ignored
    now += 4000;
    h.state.paused = true;
    sprite!.emitPointerDown(h.canvas);
    expect(h.speeches).toHaveLength(1);

    // Unpausing allows tap again
    h.state.paused = false;
    sprite!.emitPointerDown(h.canvas);
    expect(h.speeches).toHaveLength(2);
  });

  it("celebrates star_gain and chapter_clear unconditionally with custom pet name", () => {
    vi.spyOn(Date, "now").mockReturnValue(200_000);
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const h = createHarness({ mapKey: "library", petId: "pet_bird_gold", petName: "阿金" });
    h.visuals.attach();
    // Even if a room entry bubble was scheduled, celebrate cancels it and speaks immediately
    expect(h.visuals.celebrate({ kind: "chapter_clear" })).toBe(true);
    expect(h.delayedCalls[0]?.removed).toBe(true);
    expect(h.speeches).toHaveLength(1);
    expect(h.speeches[0]!.speaker).toBe("阿金");
    expect(h.speeches[0]!.text).toContain("通关");
    expect(h.speeches[0]!.durationMs).toBe(4200);
  });

  it("triggers gentle idle chatter after standing still for 28s and resets when moving", () => {
    let now = 300_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(Math, "random").mockReturnValue(0.9); // Skip entry bubble

    const h = createHarness({ mapKey: "town_hub", petId: "pet_cat_orange", petName: "橘子" });
    h.visuals.attach();
    // Stand still for 20s -> not yet
    for (let i = 0; i < 20; i += 1) {
      now += 1000;
      h.visuals.update(1000);
    }
    expect(h.speeches).toHaveLength(0);

    // Move player slightly -> resets idle counter
    h.scene.player.x += 5;
    now += 1000;
    h.visuals.update(1000);
    expect(h.speeches).toHaveLength(0);

    // Stand still for 29s -> triggers 1 gentle idle line
    for (let i = 0; i < 29; i += 1) {
      now += 1000;
      h.visuals.update(1000);
    }
    expect(h.speeches).toHaveLength(1);
    expect(h.speeches[0]!.speaker).toBe("橘子");
  });
});
