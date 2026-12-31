import { useState } from "react";
import { ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/common";
import { QTypeTag } from "@/features/assessments/studio-v2-shared";
import type { AuthoringSlot, AuthoringSlotInput } from "@/lib/authoring-api";
import { hasMissing, SourceText, usePageCitation } from "./composer";
import { difficultyLabels } from "./plan";
import { CoursewareRail } from "./courseware-preview";
import { PromptPane } from "./prompt-pane";
import { useSources } from "./sources";
import type { Workflow } from "./use-workflow";

export function SlotHeading({ slot, slots = [], index, plan, choose, status }: {
  slot: AuthoringSlotInput; slots?: AuthoringSlotInput[]; index: number; status?: string;
  plan: Pick<Workflow["plan"], "requirements" | "refs" | "difficulty">; choose?: (id: string) => void;
}) {
  const [expanded, toggle] = useState(false);
  const { topic } = useSources();
  const pos = slots.findIndex(s => s.id === slot.id);
  const long = plan.requirements.length > 75 || plan.requirements.includes("\n");
  return <section className="wf-slot-heading">
    <div className="wf-line flex-wrap">
      <h3>第 {index + 1} 题{status && " · " + status}</h3>
      <QTypeTag kind={slot.coding_type ?? slot.kind} />
      <span className="wf-slot-topic">{topic(slot)}</span>
      {choose && slots.length > 1 && <div className="wf-line ml-auto">
        <Button size="sm" variant="outline" disabled={pos <= 0} onClick={() => choose(slots[pos - 1].id)}>
          <ChevronLeft />上一题
        </Button>
        <Button size="sm" variant="outline" disabled={pos >= slots.length - 1} onClick={() => choose(slots[pos + 1].id)}>
          下一题<ChevronRight />
        </Button>
      </div>}
    </div>
    <div className="wf-batch-prompt">
      <div className="wf-meta">
        <Layers />整批要求 · {difficultyLabels[plan.difficulty]}
        {long && <Button size="xs" variant="ghost" className="ml-auto" aria-expanded={expanded}
          onClick={() => toggle(!expanded)}>{expanded ? "收起" : "展开"}</Button>}
      </div>
      <p className={long && !expanded ? "line-clamp-2" : undefined}>
        <SourceText text={plan.requirements || "尚未填写整批要求"} refs={plan.refs} />
      </p>
    </div>
  </section>;
}

export function RequirementsPane({ session, current, slot, list, choose, original, remember, missing, started }: {
  session: Workflow; current?: AuthoringSlotInput; slot?: AuthoringSlot;
  list: AuthoringSlotInput[]; choose: (id: string) => void;
  original?: string; remember: (template: string) => void; missing: number; started: boolean;
}) {
  const { plan, job, change, busy } = session;
  const value = current ? { text: current.note ?? "", refs: current.refs ?? [] } :
    { text: plan.requirements, refs: plan.refs ?? [] };
  const disabled = !!busy && busy !== "autosave";
  const editor = usePageCitation(value, disabled, 500);
  const citation = current ? editor : undefined;
  const status = slot?.status === "failed" ? "生成失败" : slot?.status === "cancelled" ? "已停止" : undefined;
  return <>
    <section className="wf-scroll">
      <div className="wf-editor">
        {current && <SlotHeading slot={current} slots={list} index={plan.slots.indexOf(current)}
          status={status} plan={plan} choose={choose} />}
        {slot?.error && <ErrorNotice message={slot.error} />}
        <PromptPane slot={current} value={value} original={original} citation={citation}
          disabled={disabled} remember={remember}
          change={v => change(current ? {
            ...plan, slots: plan.slots.map(s => s.id === current.id ? { ...s, note: v.text, refs: v.refs } : s),
          } : { ...plan, requirements: v.text, refs: v.refs })}
          difficulty={plan.difficulty} setDifficulty={difficulty => change({ ...plan, difficulty })} />
        {!plan.requirements.trim() ? <p className="wf-reminder">请先填写整批命题要求。</p> :
          current && hasMissing({ text: plan.requirements, refs: plan.refs ?? [] })
            ? <p className="wf-reminder">请先补齐整批命题要求中的引用。</p> :
          !current && missing > 0 && <p className="wf-reminder">
            第 {missing} 题有未填写的引用，补齐后可批量生成。其他题可以单独生成。
          </p>}
        {!current && <p className="wf-meta">{started
          ? "修改仅用于接下来生成的题目。已发出的题目会保留原要求。"
          : "可从左侧单独生成任意一道题，出题期间可以继续生成和审题。"}</p>}
      </div>
    </section>
    {current && <CoursewareRail slot={{ ...slot, ...current }} materialId={job?.material_id} batch={plan.refs} citation={citation} />}
  </>;
}
