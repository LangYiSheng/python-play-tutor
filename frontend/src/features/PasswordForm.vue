<template>
  <form
    class="password-form"
    :class="initialSetup ? 'is-arrival' : 'is-workspace'"
    @submit.prevent="submit"
  >
    <h3 v-if="!compact" class="game-card-title"><GameIcon name="settings" />修改密码</h3>
    <p v-if="!initialSetup" class="password-hint">修改后其他设备需要重新登录。</p>
    <label v-if="!initialSetup">当前密码<input v-model="currentPassword" type="password" autocomplete="current-password" maxlength="200" required :disabled="busy" /></label>
    <div class="password-field">
      <label>新密码<input v-model="newPassword" type="password" autocomplete="new-password" required :disabled="busy"
        :aria-invalid="Boolean(passwordError)" :aria-describedby="passwordError ? passwordFeedback : undefined" /></label>
      <small :id="passwordFeedback" :class="{ error: passwordError }" aria-live="polite">{{ passwordError }}</small>
    </div>
    <div class="password-field">
      <label>确认新密码<input v-model="confirmation" type="password" autocomplete="new-password" required :disabled="busy"
        :aria-invalid="Boolean(confirmationError)" :aria-describedby="confirmationError ? confirmationFeedback : undefined" /></label>
      <small :id="confirmationFeedback" :class="{ error: confirmationError }" aria-live="polite">{{ confirmationError }}</small>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="success" role="status" class="password-success">密码已修改，其他设备的登录已失效。</p>
    <button type="submit" :class="initialSetup ? 'primary' : 'town-primary'" :disabled="busy || !ready">{{ busy ? '正在保存…' : initialSetup ? '设置密码并继续' : '保存新密码' }}</button>
  </form>
</template>
<script setup lang="ts">
import GameIcon from "../shared/GameIcon.vue";
import { computed, ref, useId } from "vue";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import type { User } from "../shared/types";
import { passwordLengthError } from "../../../shared/password-policy";
const emit = defineEmits<{ changed: []; busyChange: [busy: boolean] }>();
const props = defineProps<{ compact?: boolean; initialSetup?: boolean }>();
const session = useSession();
const currentPassword = ref(""), newPassword = ref(""), confirmation = ref(""), error = ref(""), success = ref(false), busy = ref(false);
const passwordFeedback = useId(), confirmationFeedback = useId();
const passwordError = computed(() => {
  if (!newPassword.value) return "";
  return passwordLengthError(newPassword.value) ||
    (newPassword.value === session.user?.student_id ? "新密码不能与登录账号相同" :
      newPassword.value === currentPassword.value ? "新密码不能与当前密码相同" : "");
});
const confirmationError = computed(() => confirmation.value && newPassword.value !== confirmation.value ? "两次输入的新密码不一致" : "");
const ready = computed(() => Boolean((props.initialSetup || currentPassword.value) && newPassword.value && confirmation.value &&
  !passwordError.value && !confirmationError.value));
async function submit() {
  if (busy.value || !ready.value) return;
  error.value = ""; success.value = false;
  busy.value = true;
  emit("busyChange", true);
  try {
    const result = await api.post<{ access_token: string; user: User }>("/auth/password", {
      ...(!props.initialSetup ? { current_password: currentPassword.value } : {}),
      new_password: newPassword.value,
    });
    api.setToken(result.access_token); session.user = result.user;
    currentPassword.value = ""; newPassword.value = ""; confirmation.value = "";
    success.value = true; emit("changed");
  } catch (e) { error.value = e instanceof Error ? e.message : "修改失败"; }
  finally { busy.value = false; emit("busyChange", false); }
}
</script>
<style scoped>
.password-form {
  display: grid;
  gap: 14px;
  max-width: 32rem;
  padding: 20px;
}

.password-form h3,
.password-form p {
  margin: 0;
}

.password-hint {
  color: #6b6150;
  font-size: 0.875rem;
  line-height: 1.6;
}

.password-form label {
  display: grid;
  gap: 6px;
}

.password-field {
  display: grid;
  gap: 5px;
}

.password-form input {
  width: 100%;
  min-height: 44px;
}

.password-form input[aria-invalid="true"] {
  border-color: var(--game-danger, #b43827);
}

.password-form small {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.45;
}

.password-form small.error {
  color: #b43827;
}

.password-form small:empty {
  position: absolute;
}

.password-form p.error {
  padding: 8px 12px;
  border: 1px solid #e0b4a6;
  border-radius: 8px;
  background: #fdf1ec;
  color: #9c3222;
  font-size: 0.875rem;
  line-height: 1.5;
}

.password-success {
  padding: 8px 12px;
  border: 1px solid #bed0b3;
  border-radius: 8px;
  background: #ebf2e6;
  color: #244938;
  font-size: 0.875rem;
  line-height: 1.5;
}

.password-form button {
  min-height: 44px;
}

/* Host 1: Frosted deep-pine arrival card (initial password setup). */
.password-form.is-arrival {
  padding: 0;
  max-width: none;
  gap: 16px;
}

.password-form.is-arrival .password-hint {
  color: #ced8c8;
  font-size: 0.84375rem;
}

.password-form.is-arrival input[aria-invalid="true"] {
  border-color: #e27d6b;
  background: #fff8f5;
}

.password-form.is-arrival small.error {
  color: #ffbfb2;
}

.password-form.is-arrival p.error {
  border-color: rgba(235, 134, 114, 0.44);
  background: rgba(142, 46, 33, 0.3);
  color: #ffd6ca;
  font-size: 0.84375rem;
}

.password-form.is-arrival .password-success {
  border-color: rgba(230, 190, 118, 0.34);
  background: rgba(230, 190, 118, 0.12);
  color: #f8e5b8;
}

/* Host 2: Warm-paper SettingsPanel workspace. */
.password-form.is-workspace {
  padding: 0;
  max-width: 30rem;
  gap: 12px;
}

.password-form.is-workspace h3 {
  margin-bottom: 2px;
}

.password-form.is-workspace .password-hint {
  margin-top: -6px;
  color: var(--game-muted, #6b6150);
  font-size: var(--game-label-size, 0.875rem);
}

.password-form.is-workspace label {
  font-size: var(--game-label-size, 0.875rem);
  font-weight: 600;
  color: var(--game-ink, #513b28);
}

.password-form.is-workspace :is(input, button) {
  min-height: var(--game-control-height, 34px);
}

.password-form.is-workspace .password-field input[aria-invalid="true"] {
  border-color: #b43827;
  background-color: #fffaf8;
}

.password-form.is-workspace small {
  font-size: var(--game-caption-size, 0.8125rem);
}

.password-form.is-workspace p.error,
.password-form.is-workspace .password-success {
  border-radius: var(--game-control-radius, 8px);
  font-size: var(--game-label-size, 0.875rem);
}

.password-form.is-workspace button[type="submit"] {
  justify-self: start;
  padding-inline: 16px;
}
</style>
