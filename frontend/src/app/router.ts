import { createRouter, createWebHistory } from "vue-router";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import type { User } from "../shared/types";
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/change-password", redirect: "/login" },
    { path: "/login", name: "login", component: () => import("../features/EntryPage.vue") },
    { path: "/world", component: () => import("../features/WorldPage.vue") },
    {
      path: "/teacher/:pathMatch(.*)*",
      component: { render: () => null },
      beforeEnter: (to) => { window.location.assign(to.fullPath === "/teacher" ? "/teacher/" : to.fullPath); return false; },
    },
    {
      path: "/credits", name: "credits",
      component: () => import("../features/CreditsPage.vue"),
    },
    { path: "/:pathMatch(.*)*", redirect: "/world" },
  ],
});
let navGuardSeq = 0;
router.beforeEach(async (to) => {
  const guardSeq = ++navGuardSeq;
  if (to.name === "credits") return undefined;
  const isLogin = to.name === "login";

  while (guardSeq === navGuardSeq) {
    const capturedToken = api.token();
    if (!capturedToken) {
      return isLogin ? undefined : "/login";
    }

    const session = useSession();
    const capturedAuthEpoch = session.getAuthEpoch();
    const isStillCurrentAuth = () =>
      guardSeq === navGuardSeq &&
      api.token() === capturedToken &&
      session.getAuthEpoch() === capturedAuthEpoch;

    const reused = session.consumeNavigationAuth();
    if (reused) {
      if (!isStillCurrentAuth()) {
        if (guardSeq !== navGuardSeq) return false;
        continue;
      }
      session.user = reused;
    } else {
      try {
        const verified = await api.get<User>("/auth/me");
        if (!isStillCurrentAuth()) {
          if (guardSeq !== navGuardSeq) return false;
          continue;
        }
        session.user = verified;
      } catch {
        if (!isStillCurrentAuth()) {
          if (guardSeq !== navGuardSeq) return false;
          continue;
        }
        session.reset();
        return isLogin ? undefined : "/login";
      }
    }
    const user = session.user;
    if (user.must_change_password) return isLogin ? undefined : "/login";
    const resume = isLogin && user.role === "student";
    if (resume || (to.path === "/world" && !session.world)) {
      session.acceptNavigationAuth(user, capturedToken, session.getAuthEpoch());
    }
    return resume ? "/world" : undefined;
  }
  return false;
});
