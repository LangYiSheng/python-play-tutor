import type {
  CottageDecorState,
  MarketAppearance,
} from "../../shared/marketTypes";
import type { PetCelebrationEvent } from "./petCopy";

export interface ActiveSceneSyncTarget {
  setPlayerAppearance?: (appearance: MarketAppearance | null) => void;
  refreshCottageDecor?: (decor: CottageDecorState | null) => void;
  triggerPetCelebration?: (event: PetCelebrationEvent) => void;
}

let activeTarget: ActiveSceneSyncTarget | null = null;
let pendingAppearance: MarketAppearance | null | undefined;
let pendingCottageDecor: CottageDecorState | null | undefined;
let pendingPetCelebration: PetCelebrationEvent | null = null;

export function registerActiveSceneSync(
  target: ActiveSceneSyncTarget | null,
): {
  appearance: MarketAppearance | null | undefined;
  cottageDecor: CottageDecorState | null | undefined;
  petCelebration: PetCelebrationEvent | null;
} {
  activeTarget = target;
  const celebration = pendingPetCelebration;
  pendingPetCelebration = null;
  return {
    appearance: pendingAppearance,
    cottageDecor: pendingCottageDecor,
    petCelebration: celebration,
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
  pendingPetCelebration = null;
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

export function triggerActivePetCelebration(event: PetCelebrationEvent): void {
  if (activeTarget?.triggerPetCelebration) {
    activeTarget.triggerPetCelebration(event);
    return;
  }
  pendingPetCelebration = event;
}
