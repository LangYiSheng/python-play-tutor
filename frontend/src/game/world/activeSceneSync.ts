import type {
  CottageDecorState,
  MarketAppearance,
} from "../../shared/marketTypes";

export interface ActiveSceneSyncTarget {
  setPlayerAppearance?: (appearance: MarketAppearance | null) => void;
  refreshCottageDecor?: (decor: CottageDecorState | null) => void;
}

let activeTarget: ActiveSceneSyncTarget | null = null;
let pendingAppearance: MarketAppearance | null | undefined;
let pendingCottageDecor: CottageDecorState | null | undefined;

export function registerActiveSceneSync(
  target: ActiveSceneSyncTarget | null,
): {
  appearance: MarketAppearance | null | undefined;
  cottageDecor: CottageDecorState | null | undefined;
} {
  activeTarget = target;
  return {
    appearance: pendingAppearance,
    cottageDecor: pendingCottageDecor,
  };
}

export function unregisterActiveSceneSync(target: ActiveSceneSyncTarget): void {
  if (activeTarget === target) {
    activeTarget = null;
  }
}

export function clearActiveSceneSync(): void {
  pendingAppearance = undefined;
  pendingCottageDecor = undefined;
}

export function syncActivePlayerAppearance(
  appearance: MarketAppearance | null,
): void {
  pendingAppearance = appearance;
  activeTarget?.setPlayerAppearance?.(appearance);
}

export function syncActiveCottageDecor(decor: CottageDecorState | null): void {
  pendingCottageDecor = decor;
  activeTarget?.refreshCottageDecor?.(decor);
}
