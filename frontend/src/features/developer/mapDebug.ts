import { reactive } from "vue";
import { canUseDevTools } from "../../shared/devTools";
import type { User } from "../../shared/types";
import type { TownDebugConfig, TownDebugSnapshot } from "../../game/world/types";

export interface MapDebugStore extends TownDebugConfig {
  telemetry: TownDebugSnapshot | null;
}

export const mapDebug = reactive<MapDebugStore>({
  enabled: false,
  colliders: true,
  routes: true,
  anchors: true,
  telemetry: null,
});

export function resetMapDebug() {
  mapDebug.enabled = false;
  mapDebug.colliders = true;
  mapDebug.routes = true;
  mapDebug.anchors = true;
  mapDebug.telemetry = null;
}

export function setMapDebugTelemetry(snapshot: TownDebugSnapshot | null) {
  mapDebug.telemetry = snapshot;
}

export function toggleMapDebug(
  user: Pick<User, "role" | "dev_tools_enabled"> | null | undefined,
): boolean {
  if (!canUseDevTools(user)) {
    resetMapDebug();
    return false;
  }
  mapDebug.enabled = !mapDebug.enabled;
  if (!mapDebug.enabled) mapDebug.telemetry = null;
  return mapDebug.enabled;
}

export function currentMapDebugConfig(
  user: Pick<User, "role" | "dev_tools_enabled"> | null | undefined,
): TownDebugConfig {
  const allowed = canUseDevTools(user);
  return {
    enabled: allowed && mapDebug.enabled,
    colliders: mapDebug.colliders,
    routes: mapDebug.routes,
    anchors: mapDebug.anchors,
  };
}
