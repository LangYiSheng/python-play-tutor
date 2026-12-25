<template>
  <div class="settings-tab-stack">
    <section class="account-hero" aria-label="当前账户">
      <div class="account-avatar" aria-hidden="true">{{ userInitial }}</div>
      <div class="account-identity">
        <div class="account-name-row">
          <strong>{{ session.user?.name ?? "未登录" }}</strong>
          <span v-if="session.user" class="account-role">{{ roleName }}</span>
        </div>
        <p v-if="session.user?.student_id" class="account-id">
          <span>{{ isTeacher ? "工号" : "学号" }}</span>
          <code>{{ session.user.student_id }}</code>
        </p>
      </div>
      <div class="account-crest" aria-hidden="true">
        <GameIcon name="leaf" />
      </div>
    </section>

    <section class="settings-block account-security" aria-label="密码安全">
      <div class="settings-block-head">
        <h4><GameIcon name="shield" /><span>密码安全</span></h4>
      </div>
      <PasswordForm v-if="!session.user?.town_preview" compact />
      <p v-else class="account-preview-note">
        当前为体验预览账号，使用临时会话，不支持修改登录密码。
      </p>
    </section>

    <section class="settings-block account-actions" aria-label="账户操作">
      <div v-if="isTeacher" class="account-action-row">
        <div class="setting-copy">
          <strong>教师工作台</strong>
          <p class="setting-description">管理班级、课程章节与教学内容。</p>
        </div>
        <a href="/teacher/" class="town-secondary account-workbench-link">
          <span>进入工作台</span>
          <GameIcon name="arrowRight" />
        </a>
      </div>

      <div class="account-action-row">
        <div class="setting-copy">
          <strong>退出登录</strong>
          <p class="setting-description">学习进度与获得星级会保留，下次登录后可继续探索。</p>
        </div>
        <button
          type="button"
          class="settings-logout"
          :disabled="loggingOut || !session.user"
          @click="logout"
        >
          <GameIcon name="logout" />
          <span>{{ loggingOut ? "正在退出…" : "退出账号" }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import GameIcon from "../../shared/GameIcon.vue";
import PasswordForm from "../PasswordForm.vue";
import { useSession } from "../../shared/session";
import { api } from "../../shared/api";

const session = useSession();
const router = useRouter();
const loggingOut = ref(false);

const userInitial = computed(() => Array.from(session.user?.name ?? "?")[0]);
const roleName = computed(() =>
  session.user?.town_preview
    ? "体验学生"
    : ({ student: "学生", teacher: "教师", admin: "管理员" })[
        session.user?.role as "student" | "teacher" | "admin"
      ] ?? "用户",
);
const isTeacher = computed(
  () => session.user?.role === "teacher" || session.user?.role === "admin",
);

async function logout() {
  if (loggingOut.value) return;
  const owner = session.user?.id;
  const epoch = session.getAuthEpoch();
  loggingOut.value = true;
  try {
    await api.post("/auth/logout", {});
  } catch {
    /* Local sign-out still clears access when the server is unavailable. */
  } finally {
    if (session.user?.id === owner && session.getAuthEpoch() === epoch) {
      session.reset();
      await router.replace("/login");
    }
    loggingOut.value = false;
  }
}
</script>

<style scoped>
.settings-tab-stack {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.account-hero {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 18px 20px;
  border: 1px solid #c7d4b9;
  border-radius: var(--game-radius);
  background: linear-gradient(135deg, #e7efe0 0%, #f3f5ea 58%, #fbf5e9 100%);
}

.account-avatar {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  flex-shrink: 0;
  border-radius: 12px;
  background: var(--game-forest);
  color: #fff4d6;
  font-family: var(--font-heading);
  font-size: 1.35rem;
  font-weight: 700;
}

.account-identity {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.account-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.account-name-row strong {
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-size: 1.15rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.account-role {
  padding: 2px 9px;
  border: 1px solid #b5c6a5;
  border-radius: 999px;
  background: #fffaf0;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 600;
  white-space: nowrap;
}

.account-id {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.account-id code {
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  color: var(--game-ink);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.account-crest {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #dce7d3;
  color: var(--game-forest);
  opacity: 0.78;
}

.account-crest > .game-icon {
  width: 18px;
  height: 18px;
}

.settings-block {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.settings-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.settings-block-head h4 {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--game-forest);
  font-size: 0.9375rem;
  font-weight: 700;
}

.settings-block-head h4 > .game-icon {
  width: 16px;
  height: 16px;
  color: var(--game-forest);
}

.account-preview-note {
  margin: 0;
  padding: 12px 14px;
  border-radius: var(--game-control-radius);
  background: #f4ecdc;
  color: var(--game-muted);
  font-size: var(--game-label-size);
}

.account-actions {
  gap: 0;
  padding-top: 8px;
  border-top: 1px solid #e2d5bc;
}

.account-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  padding: 14px 0;
}

.account-action-row + .account-action-row {
  border-top: 1px solid #eadfcd;
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1 1 14rem;
  min-width: 0;
}

.setting-copy > strong {
  color: #3f4e3d;
  font-size: var(--game-body-size);
  font-weight: 600;
}

.setting-description {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.55;
}

.account-workbench-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-decoration: none;
}

.settings-logout {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 14px;
  border: 1px solid #d2a993;
  border-radius: var(--game-control-radius);
  background: #fff6ee;
  color: #964836;
  font-weight: 600;
  white-space: nowrap;
}

.settings-logout:hover:not(:disabled) {
  background: #f8e5d8;
  border-color: #c48f74;
}

.settings-logout:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.settings-logout > .game-icon,
.account-workbench-link > .game-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

@media (max-width: 650px) {
  .account-crest {
    display: none;
  }
}
</style>
