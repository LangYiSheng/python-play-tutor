import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { router } from "../src/app/router";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";

const student = { id: 7, name: "小林", role: "student", student_id: "00007" };

beforeEach(async () => {
  setActivePinia(createPinia());
  sessionStorage.clear();
  await router.push("/credits");
});

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("resumes a signed-in student from the login link with one identity check", async () => {
  api.setToken("student-session");
  const get = vi.spyOn(api, "get").mockResolvedValue(student);
  await router.push("/login");
  expect(router.currentRoute.value.path).toBe("/world");
  expect(get).toHaveBeenCalledTimes(1);
  expect(useSession().consumeNavigationAuth()?.id).toBe(student.id);
});

it("keeps expired sessions on the login screen", async () => {
  api.setToken("expired");
  vi.spyOn(api, "get").mockRejectedValue(new Error("expired"));
  await router.push("/world");
  expect(router.currentRoute.value.path).toBe("/login");
  expect(api.token()).toBeNull();
});

it.each(["/change-password", "/world", "/login"])("restores password setup from %s", async (path) => {
  api.setToken("initial");
  vi.spyOn(api, "get").mockResolvedValue({ ...student, must_change_password: true });
  await router.push(path);
  expect(router.currentRoute.value.path).toBe("/login");
  expect(useSession().user?.must_change_password).toBe(true);
});
