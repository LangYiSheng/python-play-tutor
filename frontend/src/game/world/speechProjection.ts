import type { WorldSpeechBubble, WorldSpeechKind } from "./types";

export interface SpeechAnchorInput {
  id: string;
  speaker?: string;
  text: string;
  kind: WorldSpeechKind;
  wx: number;
  wy: number;
}

export interface CameraProjection {
  viewX: number;
  viewY: number;
  zoom: number;
  width: number;
  height: number;
}

/** Estimate comfortable reading duration (ms) for an in-world speech bubble. */
export function speechDurationMs(text: string): number {
  const len = Array.from(text.trim()).length;
  return Math.min(8200, Math.max(4800, 2600 + len * 95));
}

/** Project a world-space speech anchor into clamped viewport coordinates with tail offset. */
export function projectSpeechBubble(
  anchor: SpeechAnchorInput,
  camera: CameraProjection,
): WorldSpeechBubble | null {
  if (camera.width <= 0 || camera.height <= 0 || camera.zoom <= 0) return null;
  const rawX = (anchor.wx - camera.viewX) * camera.zoom;
  const rawY = (anchor.wy - camera.viewY) * camera.zoom;

  // Hide when far outside the viewport so off-screen speech doesn't stick to the edge.
  if (
    rawX < -120 ||
    rawX > camera.width + 120 ||
    rawY < -80 ||
    rawY > camera.height + 100
  ) {
    return null;
  }

  const halfBubble = Math.min(156, Math.max(104, camera.width * 0.16));
  const minX = Math.min(camera.width / 2, halfBubble + 14);
  const maxX = Math.max(camera.width / 2, camera.width - halfBubble - 14);
  const clampedX = Math.min(maxX, Math.max(minX, rawX));
  const minY = Math.min(136, Math.max(88, Math.round(camera.height * 0.24)));
  const maxY = Math.max(minY, camera.height - 84);
  const clampedY = Math.min(maxY, Math.max(minY, rawY));
  const maxTail = Math.min(68, Math.max(16, halfBubble - 44));
  const tailOffsetX = Math.round(
    Math.min(maxTail, Math.max(-maxTail, rawX - clampedX)),
  );

  return {
    id: anchor.id,
    speaker: anchor.speaker,
    text: anchor.text,
    kind: anchor.kind,
    screenX: Math.round(clampedX * 2) / 2,
    screenY: Math.round(clampedY * 2) / 2,
    tailOffsetX,
  };
}
