import { createRouter, createWebHistory } from "vue-router";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import type { User } from "../shared/types";
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/change-password", redirect: "/" },
    { path: "/", component: () => import("../features/EntryPage.vue") },
    { path: "/world", component: () => import("../features/WorldPage.vue") },
    {
      path: "/teacher/:pathMatch(.*)*",
      component: { render: () => null },
      beforeEnter: (to) => { window.location.assign(to.fullPath === "/teacher" ? "/teacher/" : to.fullPath); return false; },
    },
    {
      path: "/credits",
      component: () => import("../features/CreditsPage.vue"),
    },
    { path: "/:pathMatch(.*)*", redirect: "/world" },
  ],
});
let navGuardSeq = 0;
router.beforeEach(async (to) => {
  const guardSeq = ++navGuardSeq;
  if (to.path === "/credits") return undefined;

  while (guardSeq === navGuardSeq) {
    const capturedToken = api.token();
    if (!capturedToken) {
      return to.path !== "/" ? "/" : undefined;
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
        const postAssignEpoch = session.getAuthEpoch();
        if (!verified.must_change_password && to.path === "/world") {
          session.acceptNavigationAuth(verified, capturedToken, postAssignEpoch);
        }
      } catch {
        if (!isStillCurrentAuth()) {
          if (guardSeq !== navGuardSeq) return false;
          continue;
        }
        session.reset();
        return to.path === "/" ? undefined : "/";
      }
    }
    return session.user?.must_change_password && to.path !== "/" ? "/" : undefined;
  }
  return false;
});
