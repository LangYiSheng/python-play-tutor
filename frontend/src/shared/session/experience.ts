import { nextTick, ref } from "vue";
import type { Ref } from "vue";
import { api, notify } from "../api";
import {
  clearChapterCaches,
  clearClassroomCaches,
  type ClearedChapterScope,
  type ExperienceClientState,
} from "../devTools";
import type { Classroom, User, World } from "../types";
import type { StudentPreferencesSnapshot, useStudentPreferences } from "../studentPreferences";

interface ExperienceContext {
  user: Ref<User | null>;
  classes: Ref<Classroom[]>;
  classroomId: Ref<number | null>;
  world: Ref<World | null>;
  invalidateRequests: () => void;
  resetClientState: () => void;
  preferences: Pick<ReturnType<typeof useStudentPreferences>, "pauseForTutorialReset" | "applyTutorialReset">;
}

export function createExperienceCoordinator({
  user,
  classes,
  classroomId,
  world,
  invalidateRequests,
  resetClientState,
  preferences,
}: ExperienceContext) {
  let restartGeneration = 0;
  const restartPreparations = new Set<() => Promise<void>>();
  const resetBusy = ref(false),
    restartCompleted = ref(0);
  function registerRestartPreparation(prepare: () => Promise<void>) {
    restartPreparations.add(prepare);
    return () => {
      restartPreparations.delete(prepare);
    };
  }
  async function prepareExperience() {
    await Promise.all([...restartPreparations].map((prepare) => prepare()));
  }
  async function restartCurrentClassroom(experience?: {
    path: string;
    body: Record<string, unknown>;
    restore?: boolean;
  }) {
    if (resetBusy.value) return false;
    if (!user.value?.dev_tools_enabled || user.value.role !== "student")
      throw new Error("开发工具不可用。");
    const owner = user.value.id,
      classroom = classroomId.value,
      token = api.token();
    const path =
      experience?.path ??
      (user.value.town_preview
        ? "/teacher-town/progress/reset"
        : "/dev/progress/reset");
    if (!classroom || !classes.value.some((item) => item.id === classroom))
      throw new Error("请先选择已加入的班级。");
    const generation = ++restartGeneration,
      previousWorld = world.value;
    const current = () =>
      generation === restartGeneration &&
      user.value?.id === owner &&
      classroomId.value === classroom &&
      api.token() === token;
    resetBusy.value = true;
    const fullReset = path === "/dev/progress/reset" || path === "/teacher-town/progress/reset";
    const prefSync = fullReset ? preferences.pauseForTutorialReset() : null;
    try {
      await Promise.all([prefSync?.settled, ...[...restartPreparations].map((prepare) => prepare())]);
      if (!current()) return false;
      invalidateRequests();
      world.value = null;
      await nextTick();
      const result = await api.post<{
        ok: boolean;
        user_id: number;
        classroom_id: number;
        cleared_scope?: ClearedChapterScope;
        client_state?: ExperienceClientState;
        preferences?: StudentPreferencesSnapshot;
      }>(
        path,
        experience?.body ?? { classroom_id: classroom, confirmed: true },
      );
      if (!current()) return false;
      if (
        !result.ok ||
        result.user_id !== owner ||
        result.classroom_id !== classroom
      )
        throw new Error("重新开始的结果与当前账号或班级不一致，请刷新后核对。");
      try {
        const cleanup = result.cleared_scope
          ? clearChapterCaches(owner, classroom, result.cleared_scope)
          : fullReset ? clearClassroomCaches(owner, classroom) : undefined;
        if (cleanup?.failedStorage)
          notify(
            "学习记录已重置，本机缓存未能完全清除；请清除本站缓存后重新进入。",
          );
      } catch {
        notify(
          "学习记录已重置，本机缓存未能完全清除；请清除本站缓存后重新进入。",
        );
      }
      if (fullReset && result.preferences) preferences.applyTutorialReset(result.preferences);
      resetClientState();
      restartCompleted.value++;
      return true;
    } catch (error) {
      if (!current()) return false;
      world.value = previousWorld;
      throw error;
    } finally {
      prefSync?.resume();
      if (current()) resetBusy.value = false;
    }
  }

  function invalidate() {
    restartGeneration++;
    resetBusy.value = false;
  }
  return {
    resetBusy,
    restartCompleted,
    registerRestartPreparation,
    prepareExperience,
    restartCurrentClassroom,
    invalidate,
    get generation() {
      return restartGeneration;
    },
  };
}
