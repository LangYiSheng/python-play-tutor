import { useLayoutEffect, useRef } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { AuthoringSlot } from "@/lib/authoring-api";
import { retryLabel } from "./use-question-list";

export function generating(slot: AuthoringSlot) {
  return (slot.status === "running" || slot.status === "queued") &&
    !slot.reviewing && (!slot.revising || (slot.replacement && !slot.suggestion));
}

// The pane is keyed by slot. A finished question opened from the list should
// appear immediately, even when a different question just finished generating.
export function useQuestionArrival(slot: AuthoringSlot) {
  const panel = useRef<HTMLDivElement>(null);
  const writing = generating(slot);
  const wasWriting = useRef(writing);
  const ready = slot.status === "review" && !slot.error;
  useLayoutEffect(() => {
    const arrived = wasWriting.current && ready;
    wasWriting.current = writing;
    if (!arrived) return;
    const question = panel.current?.querySelector<HTMLElement>(".wf-question");
    if (!question) return;
    question.dataset.arriving = "";
    const finish = () => { delete question.dataset.arriving; };
    const id = window.setTimeout(finish, 1100);
    return () => { window.clearTimeout(id); finish(); };
  }, [ready, writing]);
  return panel;
}

export function WorkingLabel({ slot }: { slot: AuthoringSlot }) {
  const text = slot.retrying ? retryLabel(slot) : slot.status === "queued" ? "排队中" :
    !generating(slot) ? "正在改题并重新验题" : slot.replacement ? "正在生成新题并验题" : "正在生成并验题";
  return <span className="wf-working" role="status">
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path d="M9 2.2C9.9 8 11 9.4 17 10.3 11 11.2 9.9 12.6 9 18.4 8.1 12.6 7 11.2 1 10.3 7 9.4 8.1 8 9 2.2Z" />
      <path d="M16 0Q16.4 3.1 20 3.8Q16.4 4.3 16 7.6Q15.4 4.3 12 3.8Q15.4 3.1 16 0Z" />
    </svg>
    {text}
  </span>;
}

export function QuestionOutline({ kind }: Pick<AuthoringSlot, "kind">) {
  const count = kind === "boolean" ? 2 : kind === "single_choice" || kind === "multiple_choice" ? 4 : 0;
  const code = <div className="wf-outline-code">
    {[48, 42, 72, 48, 38].map((width, i) => <Skeleton key={i} style={{ width: width + "%" }} />)}
  </div>;
  return <div className="wf-outline" aria-hidden="true">
    <Skeleton /><Skeleton />
    {kind !== "boolean" && code}
    {kind === "code_compare" && code}
    {kind === "fill" && <Skeleton style={{ width: "22%" }} />}
    {kind === "python" && <><Skeleton style={{ width: "68%" }} /><Skeleton style={{ width: "39%" }} /></>}
    {[18, 25, 52, 38].slice(0, count).map((width, i) =>
      <div className="wf-outline-option" key={i}>
        <b>{String.fromCharCode(i + 65)}</b><Skeleton style={{ width: width + "%" }} />
      </div>)}
  </div>;
}
