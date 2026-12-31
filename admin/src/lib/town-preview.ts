import { api, token, TOKEN_KEY } from "@/lib/api";

export const TOWN_WORLD_PATH = "/world";

export function townWorldUrl(): string {
  return new URL(TOWN_WORLD_PATH, window.location.origin).href;
}

export class TownPopupBlockedError extends Error {
  readonly code = "POPUP_BLOCKED";

  constructor(
    message = "浏览器拦截了小镇标签页，请允许打开新标签页后重试",
  ) {
    super(message);
    this.name = "TownPopupBlockedError";
  }
}

export function isTownPopupBlockedError(error: unknown): boolean {
  return error instanceof TownPopupBlockedError;
}

export type TownTarget = number | { courseId: number };

async function createTownSessionToken(
  target: TownTarget,
  options?: { chapterId?: number },
): Promise<string> {
  const teacherToken = token();
  const body =
    options?.chapterId != null ? { chapter_id: options.chapterId } : {};
  const result = await api.post<{ access_token: string }>(
    typeof target === "number"
      ? `/teacher/classrooms/${target}/town-session`
      : `/teacher/courses/${target.courseId}/town-session`,
    body,
  );
  if (teacherToken !== token()) {
    throw new Error("教师账号已切换，请重新进入小镇");
  }
  return result.access_token;
}

export async function openTownPreview(
  target: TownTarget,
  options?: { chapterId?: number },
) {
  const tab = window.open("about:blank", "_blank");
  if (!tab) throw new TownPopupBlockedError();

  try {
    tab.opener = null;
    tab.sessionStorage.removeItem(TOKEN_KEY);
    tab.document.title = "教师体验 · Python游戏化教学智能体";
    tab.document.body.textContent = "正在进入小镇体验存档…";
    const accessToken = await createTownSessionToken(target, options);
    if (tab.closed) return;
    if (tab.location.href !== "about:blank") {
      throw new Error("小镇标签页已跳转，请重新进入小镇");
    }
    tab.sessionStorage.setItem(TOKEN_KEY, accessToken);
    tab.location.replace(townWorldUrl());
  } catch (error) {
    tab.close();
    throw error;
  }
}

export async function openTownPreviewInCurrentTab(
  target: TownTarget,
  options?: { chapterId?: number; navigate?: (url: string) => void },
) {
  const accessToken = await createTownSessionToken(target, options);
  sessionStorage.setItem(TOKEN_KEY, accessToken);
  const navigate = options?.navigate ?? ((url: string) => window.location.assign(url));
  navigate(townWorldUrl());
}
