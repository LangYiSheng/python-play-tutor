<template>
  <main class="arrival-page">

    <div class="arrival-brand">
      <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
      <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
    </div>
    <section class="arrival-panel" :class="{ departing }" :inert="departing">
      <template v-if="passwordSetup">
        <div class="arrival-heading">
          <p class="eyebrow">欢迎来到青松学镇</p>
          <h2>设置密码</h2>
        </div>
        <p class="muted arrival-intro">你已登录。设置自己的密码后，即可继续进入青松学镇。</p>
        <PasswordForm v-if="session.user?.must_change_password" compact initial-setup @changed="continueAfterPassword" @busy-change="passwordBusy = $event" />
        <template v-else>
          <p role="status">密码已设置，请继续进入青松学镇。</p>
          <button class="primary" :disabled="busy" @click="continueAfterPassword">{{ busy ? "正在进入…" : "继续进入小镇" }}</button>
        </template>
        <p v-if="error || resourceError" class="error" role="alert">{{ error || resourceError }}</p>
        <button class="text-button" :disabled="busy || passwordBusy" @click="logout">换个账号？退出登录</button>
      </template>
      <template v-else>
        <div class="arrival-heading">
          <p class="eyebrow">欢迎来到青松学镇</p>
          <h2>登录</h2>
        </div>
        <form @submit.prevent="submit">
          <label
            >学号<input
              v-model="student_id"
              type="text"
              inputmode="numeric"
              pattern="[0-9]{1,32}"
              maxlength="32"
              autocomplete="username"
              required /></label
          ><label
            >密码<input
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
          /></label>
          <p v-if="error || resourceError" class="error" role="alert">{{ error || resourceError }}</p>
          <button class="primary" :disabled="busy || !backdropReady || !worldAssetsReady">
            {{ !backdropReady || !worldAssetsReady ? "正在准备小镇…" : busy ? "正在进入…" : "进入小镇" }}
          </button>
        </form>
        <p class="muted arrival-note">学生账号由教师提供。</p>
      </template>
      <div class="arrival-footer">
        <nav class="entry-links" aria-label="了解青松学镇">
          <a href="/">认识青松学镇</a>
          <RouterLink to="/credits">关于与更新</RouterLink>
        </nav>
        <span class="arrival-version">v{{ APP_VERSION }}</span>
      </div>
    </section>

  </main>
</template>
<script setup lang="ts">
import { ref, onMounted } from "vue";
import { preloadWorld, startArrival, endArrival, backdropReady, worldAssetsReady, resourceError } from "../app/arrival";
import { useRouter, RouterLink } from "vue-router";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import type { User } from "../shared/types";
import { APP_VERSION } from "../shared/releases";
import PasswordForm from "./PasswordForm.vue";
const student_id = ref(""),
  password = ref(""),
  error = ref(""),
  busy = ref(false),
  departing = ref(false),
  router = useRouter(),
  session = useSession();
const passwordSetup = ref(Boolean(session.user?.must_change_password));
const passwordBusy = ref(false);
onMounted(() => { void preloadWorld().catch(() => { resourceError.value = "游戏资源加载失败，请刷新重试。"; }); });
async function enterTown() {
  if (session.user?.role === "student") {
    sessionStorage.setItem("reborn-arrival", "yes");
    await preloadWorld();
    await session.load({ handoffToNavigation: true });
    startArrival();
    departing.value = true;
    await new Promise(resolve => setTimeout(resolve, 450));
    await router.push("/world");
  } else window.location.assign("/teacher/courses");
}
async function continueAfterPassword() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try { await enterTown(); }
  catch (e) {
    endArrival();
    departing.value = false;
    error.value = e instanceof Error ? e.message : "进入失败，请重试";
  } finally { busy.value = false; }
}
async function logout() {
  if (busy.value || passwordBusy.value) return;
  busy.value = true;
  try { await api.post("/auth/logout", {}); }
  catch (e) { error.value = e instanceof Error ? e.message : "退出失败，请重试"; return; }
  finally { busy.value = false; }
  session.reset();
  passwordSetup.value = false;
  password.value = "";
  error.value = "";
}
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    session.reset();
    const result = await api.post<{ access_token: string; user: User }>(
      "/auth/login",
      { student_id: student_id.value, password: password.value },
    );
    api.setToken(result.access_token);
    session.user = result.user;
    password.value = "";
    if (result.user.must_change_password) { passwordSetup.value = true; return; }
    await enterTown();
  } catch (e) {
    endArrival();
    departing.value = false;
    error.value = e instanceof Error ? e.message : "进入失败";
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
.arrival-footer {
  justify-content: space-between;
  gap: 4px 12px;
  flex-wrap: wrap;
}

.entry-links {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.arrival-version {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: rgba(214, 222, 208, 0.6);
  font-variant-numeric: tabular-nums;
}
</style>
