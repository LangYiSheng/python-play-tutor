import { useContext, useId, useState } from "react";
import { BookOpen, Check, ChevronRight, Ellipsis, Eye, Pencil, Sparkles, Trash2 } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { QuestionUsageBadges, type QuestionUsageEntry } from "@/components/question-usage-badges";
import { SelectTableRow, type useTableDelete } from "@/components/table-delete";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import { QuestionInlineMarkdown, stripInlineMarkdown } from "@/features/questions/question-markdown";
import type { QuestionRow } from "@/features/questions/questions-page";
import { statuses } from "@/features/questions/types";
import { scoped } from "@/lib/api";
import type { Question } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { QuestionView } from "../question";
import { InventoryContext, type CatalogFilter } from "./catalog";
import { kindColor, kindName } from "./distribution";

interface Props {
  courseId: number;
  rows: QuestionRow[];
  catalog: CatalogFilter;
  selection: ReturnType<typeof useTableDelete<QuestionRow>>;
  selecting: boolean;
  selectedId: string | null;
  edit: (q: QuestionRow) => void;
  approve: (q: QuestionRow) => void;
  busy: boolean;
  onUsageClick?: (ref: QuestionUsageEntry) => void;
  onOpenCourseware: (material: number, page: number) => void;
  describe: (q: QuestionRow) => string;
}

function Expanded({ q, options }: { q: QuestionRow; options: Props }) {
  const path = scoped("/teacher/questions/" + encodeURIComponent(q.id) + "?bank=true", options.courseId);
  const { data, error, loading, reload } = useResource<Question>(path, options.catalog.revision);
  if (loading) return <p className="wf-meta" role="status">正在读取题目…</p>;
  if (!data) return <div className="flex gap-2"><ErrorNotice message={error} /><Button variant="outline" size="sm" onClick={reload}>重试</Button></div>;
  const material = data.source?.material_id;
  const page = data.source?.page_no;
  return (
    <>
      <QuestionView question={data} hideType />
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {q.origin === "student" ? <span>{q.student_work?.classroom} · {q.student_work?.author} · 已发表版本</span>
          : <QuestionUsageBadges source={q} onUsageClick={options.onUsageClick} />}
        {typeof material === "number" && material > 0 && typeof page === "number" && page > 0 && (
          <Button variant="ghost" size="xs" onClick={() => options.onOpenCourseware(material, page)}>
            <BookOpen />参考 P{page}
          </Button>
        )}
      </div>
    </>
  );
}

function Row({ q, options, expanded, toggle }: { q: QuestionRow; options: Props; expanded: boolean; toggle: () => void }) {
  const detailId = useId();
  const student = q.origin === "student";
  const kind = q.kind === "python" && q.coding_type ? q.coding_type : q.kind;
  const used = q.used_in_assessment || q.used_in_practice || q.used_in_inserted_page || q.used_in_dynamic_practice;
  const usage = student ? "本班练习" : q.usage === "assessment" ? "测验专用"
    : q.kind.startsWith("code_") ? "仅练习" : "通用";
  const preview = q.prompt_plain || q.prompt_preview || "";
  const title = q.title || preview;
  const cue = preview.startsWith(stripInlineMarkdown(title)) ? preview.slice(stripInlineMarkdown(title).length).trim() : preview;
  return (
    <article className="qb-entry" data-open={expanded}>
      <div className="qb-line" data-selected={options.selection.isSelected(q) || options.selectedId === q.id}>
        {options.selecting && <SelectTableRow row={q} actions={options.selection} />}
        <button type="button" className="qb-hit" onClick={toggle} title={expanded ? "收起题目" : preview || title}
          aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}>
          <ChevronRight aria-hidden size={14} className="qb-arrow" />
          <span className="qb-topic">
            <span className="qb-kind"><i style={{ background: kindColor(kind) }} />{kindName(kind)}</span>
            <span className="qb-ln-stem">
              <strong><QuestionInlineMarkdown text={title} /></strong>
              {!expanded && !!cue && <code>{cue}</code>}
            </span>
          </span>
        </button>
        {q.status !== "ready" && <Badge variant={q.status === "draft" ? "warning" : "secondary"}>{statuses[q.status]}</Badge>}
        <div className="qb-attributes">
          <span>{q.difficulty || "—"}</span>
          <span title={usage} className={q.usage === "assessment" ? "qb-exam" : ""}>{!student && used ? "已使用" : usage}</span>
        </div>
        <div className="qb-line-tools">
          {!student && q.status !== "ready" && (
            <Button size="xs" variant="outline" onClick={() => options.approve(q)} disabled={options.busy} aria-label={"通过" + q.title}>
              <Check />{q.needs_example_run ? "验证并通过" : "通过"}
            </Button>
          )}
          <Button variant="ghost" size={expanded ? "sm" : "icon-sm"} aria-label={(student ? "查看" : "编辑") + q.title}
            title={student ? "查看题目" : "编辑题目"} onClick={() => options.edit(q)}>
            {student ? <Eye /> : <Pencil />}{expanded && (student ? "查看题目" : "编辑题目")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={"更多操作 " + q.id} />}>
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="qb-menu max-w-xs">
              <p className="max-w-64 space-y-1 px-3 py-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                {options.describe(q)}<br />{usage}
                {!!q.knowledge_point_titles?.length && " · " + q.knowledge_point_titles.join("、")}
              </p>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => options.selection.ask([q])}><Trash2 />删除题目</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {expanded && <section id={detailId} className="qb-inline" aria-label={"题目详情 " + q.id} data-coding={q.kind === "python"}>
        <Expanded q={q} options={options} />
      </section>}
    </article>
  );
}

export function BankRows(props: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const inventory = useContext(InventoryContext);
  const flow = useAuthoringFlow();
  const byTopic = new Map(inventory.topics.map((topic) => [topic.point, topic]));
  const groups = new Map<number, QuestionRow[]>();
  for (const q of props.rows) {
    const topic = props.catalog.point ?? q.knowledge_point_ids?.find((id) => byTopic.has(id)
      && (!props.catalog.chapter || byTopic.get(id)?.chapter === props.catalog.chapter)) ?? 0;
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic)!.push(q);
  }
  return (
    <div className="qb-notebook">
      {Array.from(groups, ([id, rows]) => {
        const topic = byTopic.get(id);
        const tally = inventory.points.get(id);
        return (
          <section className="qb-section" key={id}>
            <header>
              <h3>{topic ? topic.number + " " + topic.label : "未关联知识点"}</h3>
              <span>{tally?.total === rows.length ? "共" : "本页"} {rows.length} 道</span>
              {topic && <Button variant="ghost" size="sm" aria-label={"为" + topic.label + "出题"}
                onClick={() => flow?.launch("bank", topic.point, { chapterId: topic.chapter, kind: props.catalog.kind })}>
                <Sparkles />补题
              </Button>}
            </header>
            {rows.map((q) => (
              <Row key={q.id} q={q} options={props} expanded={open === q.id} toggle={() => setOpen(open === q.id ? null : q.id)} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
