import type Phaser from "phaser";

// Extra sorting depth keeps flying birds above trees. It is not flight height.
export const BIRD_FLIGHT_DEPTH = 40;

type Actor = Phaser.GameObjects.Sprite;

/** Stable foot line for a whole animation, including wing beats and tool swings. */
export function footInset(actor: Actor): number {
  const name = actor.frame.name;
  // Packed frames are named "sheet#index". Loose sprites use their texture key.
  const sheet = typeof name === "string" && name.includes("#") ? name : actor.texture?.key;
  if (sheet?.startsWith("bird")) return 4;
  if (sheet?.startsWith("farm_")) return 8;
  return 0;
}

/** Signed distance from the bottom of the frame to the ground under its feet. */
export function groundOffset(actor: Actor, inset = footInset(actor)): number {
  const rise = actor.depth - actor.y;
  const lift = rise >= BIRD_FLIGHT_DEPTH ? rise - BIRD_FLIGHT_DEPTH : rise > 0 ? rise : 0;
  return lift - inset;
}
