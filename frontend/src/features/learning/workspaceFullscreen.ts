import {
  inject,
  provide,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from "vue";

export interface WorkspaceFullscreenController {
  isFullscreen: ComputedRef<boolean>;
  isFallbackFullscreen: Ref<boolean>;
  toggleFullscreen: () => Promise<void>;
  exitFullscreen: () => Promise<void>;
}

const workspaceFullscreenKey: InjectionKey<WorkspaceFullscreenController> =
  Symbol("workspace-fullscreen");

export function provideWorkspaceFullscreen(
  controller: WorkspaceFullscreenController,
) {
  provide(workspaceFullscreenKey, controller);
}

export function useWorkspaceFullscreen(): WorkspaceFullscreenController | undefined {
  return inject(workspaceFullscreenKey, undefined);
}
