import { api, errorMessage, scoped } from "@/lib/api";
import { verifyDraftExamples } from "./verify-drafts";

interface ApprovalResult {
  approved_ids: string[];
  errors: { id: string; detail: string }[];
}

type ApprovalTarget = { id: string; title: string; status?: string; needs_example_run?: boolean };

export async function approveDraft(courseId: number, row: ApprovalTarget, signal: AbortSignal) {
  if (row.needs_example_run) {
    const failures = await verifyDraftExamples(courseId, [row.id], signal);
    if (failures.has(row.id)) throw new Error(failures.get(row.id));
  }
  signal.throwIfAborted();
  await api.put(
    scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId),
    { status: "ready", expected_status: row.status === "disabled" ? "disabled" : "draft" },
    signal,
  );
}

export async function approveDrafts<T extends ApprovalTarget>(
  courseId: number,
  targets: readonly T[],
  signal = new AbortController().signal,
  onProgress?: (done: number, verification: string) => void,
) {
  const approved: string[] = [];
  const failed: { row: T; message: string }[] = [];
  const unique = Array.from(new Map(targets.map((row) => [row.id, row])).values());
  const totalChecks = unique.filter(row => row.needs_example_run).length;
  let checked = 0;
  const pending = unique.filter((row) => row.status !== "disabled");
  const disabled = unique.filter((row) => row.status === "disabled");
  for (const rows of [pending, disabled]) {
    for (let start = 0; start < rows.length && !signal.aborted; start += 100) {
      const batch = rows.slice(start, start + 100);
      let eligible = batch;
      try {
        const idsToVerify = batch.filter(row => row.needs_example_run).map(row => row.id);
        if (idsToVerify.length) {
          const errors = await verifyDraftExamples(courseId, idsToVerify, signal, index =>
            onProgress?.(approved.length + failed.length, `正在验题 ${checked + index} / ${totalChecks}…`));
          signal.throwIfAborted();
          checked += idsToVerify.length;
          eligible = batch.filter(row => !errors.has(row.id));
          for (const row of batch) {
            if (errors.has(row.id)) failed.push({ row, message: errors.get(row.id)! });
          }
          if (!eligible.length) continue;
        }
        const result = await api.post<ApprovalResult>(
          scoped("/teacher/questions/batch-approve", courseId),
          { question_ids: eligible.map((row) => row.id), expected_status: rows === disabled ? "disabled" : "draft" },
          signal,
        );
        const ids = new Set(result.approved_ids);
        const errors = new Map(result.errors.map((err) => [err.id, err.detail]));
        for (const row of eligible) {
          if (ids.has(row.id)) approved.push(row.id);
          else failed.push({ row, message: errors.get(row.id) ?? "请刷新后核对审核结果" });
        }
      } catch (cause) {
        if (signal.aborted) break;
        const message = errorMessage(cause);
        for (const row of eligible) failed.push({ row, message });
      } finally {
        if (!signal.aborted) onProgress?.(approved.length + failed.length, "");
      }
    }
  }
  return { approved, failed };
}
