import { describe, it, expect, vi, afterEach } from "vitest";
import { api, setToken, scoped, ApiError, fileBlob } from "../src/lib/api";
import { materialBlocksApi } from "../src/lib/material-blocks-api";
afterEach(() => vi.unstubAllGlobals());
describe("API authorization boundary", () => {
  it("rejects old-account downloads after account switching", async () => {
    setToken("old");
    let finish!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const pending = fileBlob("/teacher/courses/1/export");
    setToken("new");
    finish(new Response("private zip"));
    await expect(pending).rejects.toThrow("账号状态已改变");
  });
  it("keeps actionable export errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ detail: "课程资料文件缺失，请重新上传" }),
            { status: 422 },
          ),
        ),
    );
    await expect(
      fileBlob("/teacher/courses/1/export"),
    ).rejects.toThrow("课程资料文件缺失");
  });
  it("scopes content and preserves other query fields", () => {
    expect(scoped("/teacher/questions?status=draft", 14)).toBe(
      "/teacher/courses/14/questions?status=draft",
    );
  });
  it("sends the shared token and accepts empty responses", async () => {
    setToken("test-session");
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await api.delete(scoped("/teacher/questions/q1", 14));
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/teacher/courses/14/questions/q1");
    expect(init.headers.get("Authorization")).toBe("Bearer test-session");
  });
  it("does not clear a newer login when an older request returns unauthorized", async () => {
    setToken("old");
    let resolve!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolve = r;
          }),
      ),
    );
    const request = api.get("/auth/me");
    setToken("new");
    resolve(
      new Response(JSON.stringify({ detail: "expired" }), { status: 401 }),
    );
    await expect(request).rejects.toBeInstanceOf(ApiError);
    expect(sessionStorage.getItem("pythontopia-reborn-session")).toBe("new");
  });
  it("clears the expired current session and broadcasts invalidation", async () => {
    setToken("expired");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "请重新登录" }), {
          status: 401,
        }),
      ),
    );
    const event = vi.fn();
    window.addEventListener("session-expired", event);
    await expect(api.get("/auth/me")).rejects.toThrow("请重新登录");
    expect(event).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
    window.removeEventListener("session-expired", event);
  });

  it("attaches required chapter_id query param in materialBlocksApi.getStats and rejects invalid chapterId before fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          classroom_id: 12,
          classroom_name: "计科一班",
          classroom_status: "active",
          material_id: 34,
          material_title: "第一章课件",
          summary: {
            inserted_page_count: 1,
            question_count: 2,
            participating_students: 5,
            total_students: 10,
            total_attempts: 10,
            first_attempt_count: 10,
            first_attempt_correct_rate: 0.8,
            latest_correct_rate: 0.9,
          },
          knowledge_points: [],
          questions: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const result = await materialBlocksApi.getStats(12, 34, 56, controller.signal);
    expect(result.classroom_id).toBe(12);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/teacher/classrooms/12/materials/34/inserted-page-stats?chapter_id=56");
    expect(init.signal).toBe(controller.signal);

    await expect(materialBlocksApi.getStats(12, 34, 0)).rejects.toThrow("请先选择有效章节");
    await expect(materialBlocksApi.getStats(12, 34, Number.NaN)).rejects.toThrow("请先选择有效章节");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
