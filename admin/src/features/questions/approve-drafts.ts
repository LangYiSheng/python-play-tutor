import { api, errorMessage, scoped } from "@/lib/api";

interface ApprovalResult {
  approved_ids: string[];
  errors: { id: string; detail: string }[];
}

type ApprovalTarget = { id: string; title: string; status?: string };

export async function approveDrafts<T extends ApprovalTarget>(
  courseId: number,
  targets: readonly T[],
  signal?: AbortSignal,
  onProgress?: (done: number) => void,
) {
  const approved: string[] = [];
  const failed: { row: T; message: string }[] = [];
  const unique = Array.from(new Map(targets.map((row) => [row.id, row])).values());
  const pending = unique.filter((row) => row.status !== "disabled");
  const disabled = unique.filter((row) => row.status === "disabled");
  for (const rows of [pending, disabled]) {
    for (let start = 0; start < rows.length && !signal?.aborted; start += 100) {
      const batch = rows.slice(start, start + 100);
      try {
        const result = await api.post<ApprovalResult>(
          scoped("/teacher/questions/batch-approve", courseId),
          { question_ids: batch.map((row) => row.id), expected_status: rows === disabled ? "disabled" : "draft" },
          signal,
        );
        const ids = new Set(result.approved_ids);
        const errors = new Map(result.errors.map((err) => [err.id, err.detail]));
        for (const row of batch) {
          if (ids.has(row.id)) approved.push(row.id);
          else failed.push({ row, message: `${row.title.slice(0, 18)}：${errors.get(row.id) ?? "请刷新后核对审核结果"}` });
        }
      } catch (cause) {
        if (signal?.aborted) break;
        const message = errorMessage(cause);
        for (const row of batch) failed.push({ row, message });
      }
      onProgress?.(approved.length + failed.length);
    }
  }
  return { approved, failed };
}
