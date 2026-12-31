import { useLayoutEffect, useRef } from "react";
import { Check, ChevronDown, ChevronRight, Layers, LoaderCircle, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { questionKindMeta } from "@/features/assessments/studio-v2-shared";
import type { AuthoringSlot, AuthoringSlotInput } from "@/lib/authoring-api";
import { SourceText } from "./composer";
import { canGenerate } from "./plan";
import { Pager } from "./question";
import { useSources } from "./sources";
import { VerificationSummary } from "./verification";
import { retryLabel, type QuestionList } from "./use-question-list";

function Status({ slot }: { slot: AuthoringSlot }) {
  if (slot.retrying) return <span className="wf-meta ml-auto shrink-0">{retryLabel(slot)}</span>;
  if (slot.reviewing) return <span className="wf-meta ml-auto shrink-0">复审中</span>;
  if (slot.revising) return <span className="wf-meta ml-auto shrink-0">{slot.replacement ? "换题中" : "改题中"}</span>;
  if (slot.suggestion) return <span className="wf-meta ml-auto shrink-0">{slot.replacement ? "待替换" : "修改建议"}</span>;
  if (slot.status === "review" && slot.blocked_reason) return <span className="wf-line ml-auto shrink-0 text-xs text-destructive">
    <TriangleAlert />需改题
  </span>;
  const risk = slot.status === "review" && slot.duplicate;
  if (risk || slot.status === "failed") return <span className="wf-risk-tag ml-auto shrink-0">
    <TriangleAlert />{risk ? "疑似重复" : "失败"}
  </span>;
  if (slot.status === "review" && slot.checked) return <Check aria-label="已通过" className="ml-auto wf-passed" />;
  if (slot.status === "review" && !slot.suggestion && !slot.skipped && slot.ai_review?.status === "attention") {
    return <span className="wf-risk-tag ml-auto shrink-0"><TriangleAlert />复审有分歧</span>;
  }
  if (slot.status === "review" && !slot.skipped) return <span className="wf-ready">待审</span>;
  const working = slot.status === "queued" || slot.status === "running";
  return <span className="wf-meta ml-auto shrink-0">
    {working && <LoaderCircle className="animate-spin" />}
    {slot.status === "approved" ? "已入库" : slot.status === "review" ? "暂留" : slot.status === "queued" ? "排队中" : "生成中"}
  </span>;
}

function Summary({ questions, lesson, disabled }: {
  questions: QuestionList; lesson: boolean; disabled: boolean;
}) {
  const { all, slots, selected, filters, pending, changeFilter } = questions;
  const points = new Set(all.flatMap(s => s.point_id ? [s.point_id] : [])).size;
  const untouched = pending.length === all.length;
  const priority = [selected, filters.find(f => f.warning),
    ...["处理中", "待审", "已通过", "未生成", "已入库"].map(name => filters.find(f => f.name === name))];
  const visible = [...new Set(priority.filter(f => f !== undefined))].slice(0, 2);
  const summary = untouched ? points ? points + " 个知识点" : lesson ? "按课件页出题" : "按章节出题"
    : filters[0]?.name + " " + filters[0]?.rows.length;
  return <div className="wf-pad qr-summary">
    <div className="wf-line">
      <h3>{lesson ? "随堂练习" : "本次题目"}</h3>
      <span className="wf-meta">{all.length} 题</span>
      <div className="ml-auto"><VerificationSummary slots={slots} /></div>
    </div>
    <div className="wf-line">
      {filters.length <= 1 && !selected ? <span className="wf-meta" aria-live="polite">{summary}</span> :
        <div className="qr-filters" role="group" aria-label="按题目状态筛选">
        {visible.map(f => <button key={f.name} type="button" disabled={disabled} data-warning={f.warning}
          aria-pressed={selected === f} title={selected === f ? "查看全部题目" : "只看" + f.name}
          onClick={() => changeFilter(selected === f ? "" : f.name)}>
          {f.name} {f.rows.length}{selected === f && <span aria-hidden> ×</span>}
        </button>)}
        {filters.length > 1 && <DropdownMenu>
          <DropdownMenuTrigger disabled={disabled} aria-label="切换题目状态">
            <span>筛选</span><ChevronDown size={13} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {[{name: "", rows: all}, ...filters].map(({name, rows}) =>
              <DropdownMenuItem key={name} onClick={() => changeFilter(name)}>
                <span className="size-4">{(selected?.name ?? "") === name && <Check />}</span>
                {name || "全部题目"} <span className="ml-auto tabular-nums">{rows.length}</span>
              </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
    </div>
  </div>;
}

export function WorkList({ questions, disabled, lesson, canStart, start }: {
  questions: QuestionList; disabled: boolean; lesson: boolean;
  canStart: (s: AuthoringSlotInput) => boolean; start: (s: AuthoringSlotInput) => void;
}) {
  const { topic } = useSources();
  const { current, all, byId, pending, failed, list, select } = questions;
  const indexInList = list.findIndex(s => s.id === current?.id);
  const page = Math.max(0, Math.floor(indexInList / 10));
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    const row = box?.querySelector<HTMLElement>(".wf-item[aria-pressed=true]");
    if (!box || !row) return;
    // Only move the question list, never the document or the slide reader.
    const reveal = () => {
      const area = box.getBoundingClientRect();
      const selectedRow = row.getBoundingClientRect();
      if (selectedRow.top < area.top) box.scrollTop -= area.top - selectedRow.top + 4;
      else if (selectedRow.bottom > area.bottom) box.scrollTop += selectedRow.bottom - area.bottom + 4;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(box);
    return () => observer.disconnect();
  }, [current?.id, indexInList]);
  return <aside className="wf-list">
    <Summary questions={questions} lesson={lesson} disabled={disabled} />
    {!!(pending.length || failed.length) && <button className="wf-all" disabled={disabled}
      aria-pressed={!current} onClick={() => select()}>
      <Layers />整批命题要求<ChevronRight className="ml-auto" />
    </button>}
    <div className="wf-items" key={page} ref={scroller}>
      {list.slice(page * 10, page * 10 + 10).map(entry => {
        const index = all.findIndex(s => s.id === entry.id);
        const input = all[index];
        const slot = byId.get(input.id);
        const draft = canGenerate(slot);
        const retry = slot && (slot.status === "failed" || slot.status === "cancelled");
        const label = (retry ? "重试" : "生成") + "第 " + (index + 1) + " 题";
        return <div key={input.id} className="wf-task">
          <button className="wf-item" disabled={disabled} aria-pressed={current?.id === input.id}
            onClick={() => select(input.id)}>
            <span className="wf-num">{String(index + 1).padStart(2, "0")}</span>
            <span className="min-w-0 flex-1">
              <span className="wf-line">
                <strong className="shrink-0">{questionKindMeta(input.coding_type ?? input.kind).shortLabel}</strong>
                <span className="truncate">{input.after_page_no && "第 " + input.after_page_no + " 页 · "}
                  {input.after_page_no && !input.point_id ? "本页内容" : slot?.topic || topic(input)}</span>
                {slot && !draft && <Status slot={slot} />}
              </span>
              <small>{retry ? slot.error || (slot.status === "failed" ? "生成失败" : "已停止") :
                draft && input.note ? <SourceText text={input.note} refs={input.refs} /> :
                  slot?.suggestion?.title?.trim() || slot?.question?.title?.trim() || slot?.question?.prompt ||
                  slot?.error || slot?.angle || "沿用整批要求"}</small>
            </span>
          </button>
          {draft && <button type="button" className="wf-quick-start" aria-label={label} data-retry={!!retry}
            disabled={disabled || !canStart(input)} title={canStart(input) ? label : "请先补齐命题要求和引用"}
            onClick={() => start(input)}>
            {retry ? <><RotateCcw />重试</> : <><Sparkles />生成</>}
          </button>}
        </div>;
      })}
    </div>
    <Pager page={page} count={list.length} set={n => select(list[n * 10].id)} disabled={disabled} />
  </aside>;
}
