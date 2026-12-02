import { afterEach, describe, expect, it, vi } from "vitest";
import { guideChapter, travelChapter } from "../src/game/world/chapterTravel";
import { WorldInteractions } from "../src/game/world/interactions";
import type { WorldCallbacks, WorldSceneSurface, WorldState } from "../src/game/world/types";

function setup() {
  const player = { map_key: "town_hub", tile_x: 28, tile_y: 25, direction: "down" };
  const scene = { player: {}, position: () => player, approach: vi.fn(), travelChapter: vi.fn(),
    changeMap: vi.fn(), clearSpeech: vi.fn(), refreshHint: vi.fn(), emitLabels: vi.fn(),
    cameras: { main: { fadeIn: vi.fn(), fadeOut: vi.fn() } }, townHub: {clearPath: vi.fn()} };
  const state = { reducedMotion:true, paused:false, destroyed:false, pressed:new Set(), sfx:{playChime:vi.fn()},
    runtime: { stageContext:{chapterId:1, hasNext:true, exitUnlocked:false, exitBlockedMessage:"还差必读资料。"} } };
  const callbacks = {chapterTravel:vi.fn(async () => player), arrived:vi.fn(), traveling:vi.fn(), notice:vi.fn(), error:vi.fn()};
  const surface = scene as unknown as WorldSceneSurface, runtime = state as unknown as WorldState;
  const travel = () => travelChapter(surface, runtime, callbacks as unknown as WorldCallbacks,
    {mode:"map_teleport", chapterId:2, followUpTarget:"professor"});
  return {scene,state,callbacks,surface,runtime,travel};
}
afterEach(() => vi.useRealTimers());
describe("chapter travel and onward walking", () => {
  it("preserves same-chapter walking and routes other chapter targets through the shrine", () => {
    const {surface,runtime,scene} = setup();
    guideChapter(surface,runtime,"library");
    guideChapter(surface,runtime,{target:"coach",chapterId:1});
    expect(scene.approach.mock.calls).toEqual([["library"],["coach"]]);
    guideChapter(surface,runtime,{target:"coach",chapterId:2});
    expect(scene.travelChapter).toHaveBeenCalledWith({mode:"map_teleport",chapterId:2,followUpTarget:"coach"});
  });
  it("rebuilds even the same outdoor map, fades in and then starts the follow-up once", async () => {
    vi.useFakeTimers();
    const {travel, scene,callbacks} = setup();
    const first = travel();
    await travel();
    expect(scene.approach).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    await first;
    expect(callbacks.chapterTravel).toHaveBeenCalledOnce();
    expect(scene.changeMap).toHaveBeenCalledExactlyOnceWith({map_key:"town_hub",tile_x:28,tile_y:25,direction:"down"});
    expect(callbacks.arrived).toHaveBeenCalledOnce();
    expect(scene.approach).toHaveBeenCalledExactlyOnceWith("professor");
    expect(callbacks.traveling.mock.calls).toEqual([[true],[false]]);
  });
  it("restores input and the source view after rejection without starting a path", async () => {
    vi.useFakeTimers();
    const {travel,scene,callbacks} = setup();
    callbacks.chapterTravel.mockRejectedValueOnce(new Error("未完成"));
    const pending = travel();
    await vi.runAllTimersAsync();
    await pending;
    expect(scene.cameras.main.fadeIn).toHaveBeenCalledOnce();
    expect(scene.changeMap).not.toHaveBeenCalled();
    expect(scene.approach).not.toHaveBeenCalled();
    expect(callbacks.error).toHaveBeenCalledWith("未完成");
  });
  it("shows the outstanding requirement at the locked gate without sending travel", async () => {
    const {surface, runtime,scene,callbacks} = setup();
    surface.nearbyTarget = () => ({ id:"chapter_exit", map_key:"town_hub", x:54, y:27, radius:2, kind:"object", label:"东门出口" });
    await new WorldInteractions(surface,runtime,callbacks as unknown as WorldCallbacks).interact();
    expect(callbacks.notice).toHaveBeenCalledWith("还差必读资料。");
    expect(scene.travelChapter).not.toHaveBeenCalled();
  });
});
