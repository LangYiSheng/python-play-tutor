import { afterEach, expect, it, vi } from "vitest";
import { approveDraft, approveDrafts } from "@/features/questions/approve-drafts";
import { api } from "@/lib/api";
import * as pythonRunner from "../../shared/pythonRunner";

const row = { id: "compare", status: "draft", title: "辨析题", needs_example_run: true };
const sample = {
  verified_ids: [], errors: [], items: [{
    id: row.id, fingerprint: "hash", structure: { programs: { A: "A", B: "B" }, input: { type: "integer" } },
    answer: { program: "B", example: { input: 0 } },
  }],
};
afterEach(() => vi.restoreAllMocks());

it("取消批量验题后释放执行环境，不写回示例或审批状态", async () => {
  const controller = new AbortController();
  const post = vi.spyOn(api, "post").mockResolvedValue(sample);
  const dispose = vi.fn();
  vi.spyOn(pythonRunner, "createComparisonRunner").mockReturnValue({
    dispose, ready: vi.fn(),
    run: async () => { controller.abort(); return { A: 0, B: true }; },
  });
  const progress = vi.fn();
  const result = await approveDrafts(7, [row, { id: "other", title: "单选题" }], controller.signal, progress);
  expect(progress).toHaveBeenCalledExactlyOnceWith(0, "正在验题 1 / 1…");
  expect(dispose).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
  expect(result.approved).toEqual([]);
});

it("读取示例失败时只跳过相关题，保留停用题的状态校验", async () => {
  const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("网络异常"))
    .mockResolvedValueOnce({ approved_ids: ["other"], errors: [] });
  const result = await approveDrafts(7, [row, row, { id: "other", title: "判断题", status: "disabled" }]);
  expect(result.approved).toEqual(["other"]);
  expect(result.failed).toEqual([{ row, message: "网络异常" }]);
  expect(post).toHaveBeenLastCalledWith("/teacher/courses/7/questions/batch-approve",
    { question_ids: ["other"], expected_status: "disabled" }, expect.any(AbortSignal));
});

it("未获得服务端验证确认时不允许单题通过", async () => {
  vi.spyOn(api, "post").mockResolvedValueOnce(sample).mockResolvedValueOnce({ verified_ids: [], errors: [] });
  const put = vi.spyOn(api, "put").mockResolvedValue({});
  vi.spyOn(pythonRunner, "createComparisonRunner").mockReturnValue({
    dispose: vi.fn(), ready: vi.fn(), run: vi.fn().mockResolvedValue({ A: 0, B: false }),
  });
  await expect(approveDraft(7, row, new AbortController().signal)).rejects.toThrow("未收到验证结果");
  expect(put).not.toHaveBeenCalled();
});
