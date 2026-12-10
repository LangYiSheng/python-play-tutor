import { ref } from "vue";
import {
  WORLD_ATLASES,
  loadSharedWorldImage,
} from "../../../shared/world/worldAtlas";
export interface ArrivalCamera {
  x: number;
  y: number;
  zoom: number;
  map: string;
}
export interface BackdropBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface ProjectedBackdropPoint {
  x: number;
  y: number;
  width: number;
  height: number;
}
let backdropCanvas: HTMLCanvasElement | null = null;
let backdropBounds: BackdropBounds | null = null;
export function registerBackdropCanvas(
  canvas: HTMLCanvasElement | null,
  bounds: BackdropBounds | null,
) {
  if (!canvas || !bounds) {
    backdropCanvas = null;
    backdropBounds = null;
    return;
  }
  backdropCanvas = canvas;
  backdropBounds = { ...bounds };
}
export function projectBackdropTile(
  tileX: number,
  tileY: number,
): ProjectedBackdropPoint | null {
  if (
    !backdropCanvas ||
    !backdropBounds ||
    backdropBounds.width <= 0 ||
    backdropBounds.height <= 0
  ) {
    return null;
  }
  const rect = backdropCanvas.getBoundingClientRect();
  if (
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  return {
    x: rect.left + ((tileX - backdropBounds.x) / backdropBounds.width) * rect.width,
    y: rect.top + ((tileY - backdropBounds.y) / backdropBounds.height) * rect.height,
    width: rect.width,
    height: rect.height,
  };
}
export const arrivalActive = ref(false);
export const arrivalCamera = ref<ArrivalCamera | null>(null);
export const arrivalFinished = ref(false);
export const backdropReady = ref(false);
export const worldAssetsReady = ref(false);
export const resourceError = ref("");
export const backdropRetrySeq = ref(0);
export function retryBackdrop() {
  resourceError.value = "";
  backdropReady.value = false;
  backdropRetrySeq.value += 1;
}
let preload: Promise<void> | undefined;
export function preloadWorld() {
  const preloadAtlasUrls = [
    WORLD_ATLASES.atlases.world_props.url,
    WORLD_ATLASES.atlases.world_characters.url,
  ];
  return (preload ??= Promise.all([
    import("../features/WorldPage.vue"),
    import("../game/adapters/world"),
    ...preloadAtlasUrls.map((url) =>
      loadSharedWorldImage(url, { useAtlas: false }).then(
        () => undefined,
        () => {
          throw new Error("角色资源加载失败，请重试");
        },
      ),
    ),
  ])
    .then(() => {
      worldAssetsReady.value = true;
    })
    .catch((error) => {
      preload = undefined;
      throw error;
    }));
}
export function startArrival() {
  arrivalCamera.value = null;
  arrivalFinished.value = false;
  arrivalActive.value = true;
}
export function endArrival() {
  arrivalFinished.value = true;
  arrivalActive.value = false;
  arrivalCamera.value = null;
}
