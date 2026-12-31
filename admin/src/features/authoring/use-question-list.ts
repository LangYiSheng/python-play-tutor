import { useState } from "react";
import type { AuthoringJob, AuthoringSlot, AuthoringSlotInput } from "@/lib/authoring-api";
import { canApprove, canGenerate } from "./plan";

type Filter = { name: string; rows: AuthoringSlotInput[]; warning?: boolean };

export function retryLabel(slot: AuthoringSlot) {
  const n = Math.max(1, (slot.attempts ?? 1) - (slot.status === "running" ? 1 : 0));
  return slot.status === "queued" ? "等待第 " + n + " 次重试" : "第 " + n + " 次重试中";
}

function awaitingReview(slot: AuthoringSlot) {
  return slot.status === "review" && !slot.skipped && (!slot.checked || !!slot.blocked_reason);
}

function initialSelection(job?: AuthoringJob) {
  if (!job || job.status === "draft") return;
  const slots = job.slots;
  return (slots.find(s => s.status === "review" && s.suggestion)
    ?? slots.find(awaitingReview) ?? slots.find(s => s.status !== "approved") ?? slots[0])?.id;
}

export type QuestionList = ReturnType<typeof useQuestionList>;

export function useQuestionList(all: AuthoringSlotInput[], job?: AuthoringJob) {
  // Keep the teacher's position even when a different slot finishes first.
  // An empty selection is the batch editor, not a request to pick the first result.
  const [id, choose] = useState(() => initialSelection(job));
  const [filter, setFilter] = useState("");
  const slots = job?.slots ?? [];
  const byId = new Map(slots.map(s => [s.id, s]));
  const current = all.find(s => s.id === id);
  const slot = id ? byId.get(id) : undefined;
  const running = slots.filter(s => s.status === "queued" || s.status === "running");
  const ready = slots.filter(awaitingReview);
  const failed = slots.filter(s => s.status === "failed" || s.status === "cancelled");
  const pending = all.filter(s => (byId.get(s.id)?.status ?? "pending") === "pending");
  const eligible = slots.filter(canApprove);
  const passed = eligible.filter(s => s.checked);
  const flagged = slots.filter(s => s.status === "review" && s.duplicate && !s.suggestion);
  const problems = ready.filter(s => !s.suggestion && !s.duplicate &&
    (s.error || s.blocked_reason || s.ai_review?.status === "attention"));
  const filters: Filter[] = [
    { name: "未生成", rows: pending },
    { name: "处理中", rows: running },
    { name: "待审", rows: ready },
    { name: "已通过", rows: passed },
    { name: "已入库", rows: slots.filter(s => s.status === "approved") },
    { name: "重试中", rows: running.filter(s => s.retrying) },
    { name: "未完成", rows: failed, warning: true },
    { name: "需处理", rows: problems, warning: true },
    { name: "疑似重复", rows: flagged, warning: true },
    { name: "修改稿", rows: slots.filter(s => s.status === "review" && s.suggestion) },
    { name: "暂留", rows: slots.filter(s => s.status === "review" && s.skipped) },
  ].filter(f => f.rows.length > 0);
  // When the selected item leaves a filter (e.g. generating -> ready),
  // return to the full list rather than jumping to a different question.
  const selected = filters.find(f => f.name === filter && f.rows.some(s => s.id === id));
  const list = selected?.rows ?? all;
  function select(next?: string) {
    if (!selected?.rows.some(s => s.id === next)) setFilter("");
    choose(next);
  }
  function changeFilter(next: string) {
    const rows = filters.find(f => f.name === next)?.rows ?? all;
    setFilter(next);
    choose(rows.some(s => s.id === id) ? id : rows[0]?.id);
  }
  function advance(updated: AuthoringJob) {
    const index = updated.slots.findIndex(s => s.id === id);
    const rest = [...updated.slots.slice(index + 1), ...updated.slots.slice(0, index)];
    const candidate = rest.find(awaitingReview) ?? rest.find(s => s.status === "pending")
      ?? rest.find(canGenerate) ?? rest.find(s => s.status === "queued" || s.status === "running");
    if (candidate) select(candidate.id);
  }
  return {
    all, slots, byId, current, slot, list, filters, selected, select, changeFilter, advance,
    running, ready, failed, pending, eligible, passed, flagged,
  };
}
