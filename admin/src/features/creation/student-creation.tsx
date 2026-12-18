import { useState, useEffect, useRef } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChartColumn,
  Check,
  CircleCheck,
  Inbox,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  MessageSquare,
  NotebookPen,
  RefreshCw,
  Search,
  Star,
} from "lucide-react";
import { request, errorMessage, fileBlob } from "@/lib/api";
import { ClassPicker } from "@/components/class-picker";
import { Empty, ErrorNotice, Loading, PageHeader } from "@/components/common";
import { Skeleton } from "@/components/ui/skeleton";
import type { Classroom } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/select-field";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { ContentActionDialog } from "@/features/content-workspace/action-dialog";
import { ContentDeleteDialog } from "@/components/content-delete-dialog";
import { toast } from "@/components/ui/toast";
import { CreationStatistics } from "./creation-statistics";

type Statement = {
  title: string;
  prompt: string;
  kind: string;
  options: string[];
  answer: unknown;
  explanation: string | null;
  page: [number, number] | null;
};
type Entry = {
  id: string;
  state: string;
  published: boolean;
  request: string;
  author_note: string;
  history: { revision: number | null; action: string; note: string; time: string | null }[];
  order: number;
  audit: string;
  findings?: {
    blind: string | boolean | string[] | null;
    issues: { label: string; detail: string }[];
    evidence: string;
  } | null;
  suggestion: string;
  featured: boolean;
  author: string;
  point: string;
  note: string;
  updated: string | null;
  data: Omit<Statement, "options" | "page"> & {
    options: string;
    material: number | null;
    citation: number | null;
  };
};
type Rating = Statement & {
  question: string;
  revision: number | null;
  status: string;
  origin: string;
  course_id: number;
  editable: boolean;
  current_revision: number;
  work_id: string | null;
  pending_request: boolean;
  work_state: string | null;
  report: boolean;
  vote: number;
  note: string;
  reason: string;
  report_note: string;
  report_reason: string;
  resolved: boolean;
  decision: string;
  updated: string | null;
  confirmed: boolean;
};
type Item = {
  id: string;
  pending: boolean;
  status: string;
  meta: string;
  data: Statement;
  note: string;
  time: string | null;
  work?: Entry;
  ratings?: Rating[];
  summary?: Summary;
};
const kinds: Record<string, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  boolean: "判断题",
  fill: "填空题",
  python: "编程题",
  code_compare: "代码辨析",
  code_order: "代码排序",
};
const states: Record<string, string> = {
  review: "待复核",
  returned: "已退回",
  paused: "已暂停",
  accepted: "已采纳",
  retired: "已下架",
};
const verbs: Record<string, string> = {
  approve_removal: "同意下架",
  bank_delete: "题库删除",
  decline_removal: "驳回申请",
  respond: "回复作者",
  remove: "申请下架",
  abandon: "申请放弃修订",
  explain: "作者补充说明",
  auto_pause: "自动暂停",
  withdraw: "撤回投稿",
  cancel: "取消申请",
  error: "确认错误",
  return: "退回修改",
  accept: "采纳",
  pause: "暂停投放",
  resume: "恢复投放",
  resolve: "完成复核",
  reopen: "重新处理",
  feature: "教师精选",
  unfeature: "取消精选",
};
function submission(w: Entry): Item {
  const d = w.data;
  return {
    id: w.id,
    pending: w.state === "review" || !!w.request,
    status: w.request ? verbs[w.request] : w.published && w.state === "review" ? "修订待审" : states[w.state],
    meta: w.author + " · " + w.point,
    data: {
      ...d,
      options: d.kind === "boolean" ? ["对", "错"] : d.kind.endsWith("choice") ? d.options.split("\n") : [],
      page: d.material && d.citation ? [d.material, d.citation] : null,
    },
    work: w,
    note: w.note,
    time: w.updated,
  };
}
function groupFeedback(rows: Rating[]): Item[] {
  const map = new Map<string, Rating[]>();
  for (const r of rows) {
    const key = r.question + ":" + (r.revision ?? 1);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(r);
  }
  return Array.from(map, ([id, ratings]) => {
    const issue = (x: Rating) => !x.resolved && (x.report || x.vote < 0);
    ratings.sort(
      (a, b) =>
        Number(issue(b)) - Number(issue(a)) ||
        Number(b.report) - Number(a.report) ||
        (b.updated || "").localeCompare(a.updated || ""),
    );
    const r = ratings[0],
      pending = r.status !== "deleted" && issue(r);
    return {
      id,
      ratings,
      pending,
      status:
        r.status === "deleted"
          ? "已删除"
          : ["retired", "archived"].includes(r.work_state ?? "")
            ? "已下架"
            : r.work_state === "draft"
              ? "已退回"
              : r.work_state === "review"
                ? "修订待审"
                : r.status === "disabled"
                  ? "已暂停"
                  : pending
                    ? "待处理"
                    : ratings.every((x) => x.vote > 0 && !x.report)
                      ? "获认可"
                      : "已复核",
      data: r,
      note: r.decision,
      meta:
        (r.origin === "student" ? "学生题" : r.origin === "ai_generated" ? "AI 题" : "教师题") +
        " · v" +
        (r.revision ?? 1) +
        " · " +
        (r.report_reason || r.reason || "练习反馈"),
      time: r.updated,
    };
  }).sort((a, b) => (b.time || "").localeCompare(a.time || ""));
}
function statusBadge(item: Item) {
  return (
    <Badge
      variant="outline"
      className={
        item.pending
          ? "bg-amber-50 text-amber-800 border-amber-200"
          : item.status === "已暂停"
            ? "bg-red-50 text-red-800"
            : "bg-emerald-50 text-emerald-800 border-emerald-200"
      }
    >
      {item.status}
    </Badge>
  );
}
function SourcePage({ base, page }: { base: string; page: [number, number] }) {
  const [url, set] = useState(""),
    [failed, fail] = useState(false),
    [open, toggle] = useState(false);
  const path = base + "/review-page/" + page.join("/");
  useEffect(() => {
    const c = new AbortController();
    let href = "";
    set("");
    fail(false);
    fileBlob(path, c.signal)
      .then((b) => {
        if (!c.signal.aborted) {
          href = URL.createObjectURL(b);
          set(href);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => {
      c.abort();
      if (href) URL.revokeObjectURL(href);
    };
  }, [path]);
  const label = "引用课件 · 第 " + page[1] + " 页";
  return (
    <div>
      <div className="flex gap-2 items-center mb-3 font-medium">
        <BookOpen className="size-4" />
        {label}
      </div>
      {url ? (
        <button
          className="relative block w-full rounded-lg border overflow-hidden cursor-zoom-in"
          onClick={() => toggle(true)}
        >
          <img className="w-full" src={url} alt={label} />
          <Maximize2 className="absolute bottom-2 right-2 bg-black/60 text-white rounded p-1 size-6" />
        </button>
      ) : (
        <span className="text-muted-foreground">{failed ? "课件暂不可用" : "正在载入课件…"}</span>
      )}
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="sm:max-w-5xl">
          <DialogTitle>{label}</DialogTitle>
          {url && <img src={url} alt={label} className="max-h-[78vh] object-contain w-full" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
function renderAnswer(a: unknown): string {
  if (Array.isArray(a)) return a.map(renderAnswer).join("、");
  if (typeof a === "boolean") return a ? "对" : "错";
  return typeof a === "string" || typeof a === "number" ? String(a) : "";
}
function Reports({ rows, summary, base }: { rows: Rating[]; summary: Summary; base: string }) {
  const [page, setPage] = useState(1),
    [more, setMore] = useState<Rating[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    if (page === 1) return;
    const c = new AbortController();
    setError("");
    setMore([]);
    request<Rating[]>(feedbackUrl(base, summary, page), { signal: c.signal })
      .then((r) => {
        if (!c.signal.aborted) setMore(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e));
      });
    return () => c.abort();
  }, [page, summary, base]);
  const [open, toggle] = useState(false);
  const first = rows[0];
  return (
    <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-3 my-4">
      <div className="flex gap-2 items-center flex-wrap">
        <b>学生反馈</b>
        <span className="text-xs ml-auto">
          {summary.samples} 份　·　{summary.likes} 人认可　·　{summary.dislikes} 人点踩
        </span>
        <Button variant="ghost" size="sm" onClick={() => toggle(true)}>
          查看全部
          <ArrowUpRight />
        </Button>
      </div>
      <p className="whitespace-pre-wrap">
        {first.report_note ||
          first.note ||
          first.report_reason ||
          first.reason ||
          (first.vote > 0 ? "有帮助" : "未补充说明")}
      </p>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>全部反馈 · {summary.samples} 份</DialogTitle>
            <DialogDescription>{first.title}</DialogDescription>
          </DialogHeader>
          <div className="divide-y max-h-[65vh] overflow-auto">
            {(page === 1 ? rows : more).map((r, i) => (
              <div key={i} className="py-3 space-y-2 break-words">
                {r.vote !== 0 && <Badge variant="secondary">{r.vote === 1 ? "有帮助" : "没帮助"}</Badge>}{" "}
                {r.reason}
                <p>{r.note}</p>
                {r.report && (
                  <p className="text-amber-800">
                    问题报告 · {r.report_reason} {r.report_note}
                  </p>
                )}
              </div>
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
          <Pages page={page} size={10} total={summary.samples} move={setPage} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
function ReviewReasons({ work }: { work: Entry }) {
  const f = work.findings;
  return (
    <div
      className={
        "rounded-lg border p-3 space-y-2 text-sm " + (f ? "bg-amber-50/60 border-amber-200" : "bg-muted/30")
      }
    >
      {work.suggestion && (
        <p>
          <b className="mr-3">上次退回</b>
          {work.suggestion}
        </p>
      )}
      {work.audit && (
        <p>
          <b className="mr-3">投稿审核</b>
          {work.audit}
        </p>
      )}
      {f && (
        <>
          <div className="flex gap-x-6 gap-y-1 flex-wrap">
            <span>
              作者答案　<b>{renderAnswer(work.data.answer)}</b>
            </span>
            <span>
              AI 盲答　<b>{renderAnswer(f.blind) || "未得出答案"}</b>
            </span>
          </div>
          {f.issues.map((issue) => (
            <p key={issue.label}>
              <b className="mr-3">{issue.label}</b>
              {issue.detail}
            </p>
          ))}
          {f.evidence && (
            <blockquote className="border-l-2 border-amber-400 pl-3 text-muted-foreground">
              引用页摘录　{f.evidence}
            </blockquote>
          )}
        </>
      )}
    </div>
  );
}

function Detail({
  item,
  base,
  onChange,
  move,
  index,
  total,
}: {
  item: Item;
  base: string;
  onChange: () => void;
  move: (n: number) => void;
  index: number;
  total: number;
}) {
  const [managing, manageCurrent] = useState(false);
  const [action, setAction] = useState(""),
    [note, setNote] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirmed, confirm] = useState(false),
    [manage, setManage] = useState<"edit" | "delete" | null>(null);
  const { data: q, work: w, ratings } = item,
    r = ratings?.[0];
  const answers = (Array.isArray(q.answer) ? q.answer : [q.answer]).map(renderAnswer);
  const options = q.kind === "boolean" ? ["对", "错"] : q.options;
  const current = r && (r.revision ?? 1) === r.current_revision;
  const correcting = w?.published || !!r?.work_id;
  const canModerate =
    current &&
    !r.pending_request &&
    r.status !== "draft" &&
    (r.editable || ["accepted", "paused"].includes(r.work_state ?? ""));
  const label = (key: string) =>
    key === "accept" && w?.published ? (w.state === "review" ? "通过并恢复投放" : "复核并恢复") : verbs[key];
  function ask(key: string) {
    setAction(key);
    setError("");
    setNote("");
    confirm(false);
  }
  async function decide(verb: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    const workId = w?.id ?? (verb === "return" ? r?.work_id : null);
    const path = workId
      ? "/review/" + workId + "?action=" + verb
      : "/moderate?" +
        new URLSearchParams({
          qid: r!.question,
          revision: String(r!.revision ?? 1),
          action: verb,
        });
    try {
      await request(base + path, {
        method: "POST",
        body: JSON.stringify({
          note: verb === "accept" ? "" : note.trim(),
          share_reason: correcting && (verb === "pause" || verb === "error"),
          expected_review: w?.order,
          expected_revision: workId && r ? r.current_revision : undefined,
        }),
      });
      setAction("");
      toast.add({
        title:
          verb === "accept"
            ? w?.published
              ? "已恢复投放"
              : "已采纳"
            : verb === "return"
              ? "已退回原作者修改"
              : "处理结果已保存",
        type: "success",
      });
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const readOnly = !!item.summary?.history || (!item.pending && !managing);
  const buttons = w
    ? w.request === "remove" || w.request === "abandon"
      ? ["decline_removal", "approve_removal"]
      : w.request === "explain"
        ? ["respond", "return", "accept"]
        : w.state === "review"
          ? ["return", "accept"]
          : w.state === "accepted"
            ? ["return", "pause", w.featured ? "unfeature" : "feature"]
            : w.state === "paused"
              ? ["return", "accept"]
              : []
    : r?.status === "deleted"
      ? []
      : [
          ...(canModerate && r?.work_id ? ["return"] : []),
          ...(canModerate && r?.status === "ready" ? ["pause"] : []),
          ...(item.pending ? ["resolve"] : item.summary?.dislikes || item.summary?.reports ? ["reopen"] : []),
          ...(canModerate && r?.status === "disabled" && !item.pending ? ["resume"] : []),
        ];
  return (
    <section className="rounded-xl border min-w-0 flex flex-col overflow-hidden">
      <div className="flex-1 overflow-auto p-5 break-words space-y-4">
        <div className="flex items-center gap-2">
          {statusBadge(item)}
          <Badge variant="secondary">{kinds[q.kind] || q.kind}</Badge>
          {w?.featured && (
            <Badge variant="outline">
              <Star />
              教师精选
            </Badge>
          )}
          <span className="ml-auto text-xs text-muted-foreground">
            {index + 1} / {total}
          </span>
          {total > 1 && (
            <>
              <Button size="icon-sm" variant="outline" aria-label="上一条" onClick={() => move(-1)}>
                <ChevronLeft />
              </Button>
              <Button size="icon-sm" variant="outline" aria-label="下一条" onClick={() => move(1)}>
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
        <div>
          <h2 className="text-xl font-semibold mb-1">{q.title}</h2>
          <p className="text-muted-foreground text-xs">
            {item.meta} {item.time && " · " + new Date(item.time).toLocaleString("zh-CN")}
          </p>
        </div>
        {w?.request && (
          <div className="rounded-lg border bg-amber-50/60 p-3 space-y-1">
            <b>{verbs[w.request]}</b>
            <p className="whitespace-pre-wrap">{w.author_note || "作者未补充理由"}</p>
          </div>
        )}
        {w && (w.audit || w.suggestion) && <ReviewReasons work={w} />}
        {ratings && item.summary && <Reports rows={ratings} summary={item.summary} base={base} />}
        {r && !current && (
          <p className="text-xs text-muted-foreground">
            反馈对应旧版 v{r.revision ?? 1}，当前为 v{r.current_revision}。
            {r.editable ? "编辑和删除作用于当前版本。" : ""}
          </p>
        )}
        <div className={"grid gap-5 border-t pt-5 " + (q.page ? "xl:grid-cols-2" : "")}>
          <div className="min-w-0 space-y-2">
            <b>题目内容</b>
            <p className="whitespace-pre-wrap">{q.prompt}</p>
            {options.map((o, i) => {
              const ok = answers.includes(o);
              return (
                <div
                  className={
                    "border px-3 py-2 rounded-lg flex items-center gap-3 " +
                    (ok
                      ? w?.state === "review"
                        ? "bg-muted/50 border-muted-foreground/40"
                        : "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "")
                  }
                  key={i}
                >
                  <b className="text-xs">{String.fromCharCode(65 + i)}</b>
                  <span className="min-w-0">{o}</span>
                  {ok &&
                    (w?.state === "review" ? (
                      <Badge variant="outline" className="ml-auto">
                        作者选择
                      </Badge>
                    ) : (
                      <Check className="size-4 ml-auto shrink-0" />
                    ))}
                </div>
              );
            })}
            {(renderAnswer(q.answer) || q.explanation) && (
              <div className="rounded-lg bg-muted/60 p-3 mt-4 space-y-2">
                <b>答案与解析</b>
                <p>{renderAnswer(q.answer)}</p>
                <p className="whitespace-pre-wrap">{q.explanation}</p>
              </div>
            )}
          </div>
          {q.page && <SourcePage base={base} page={q.page} />}
        </div>
        {item.note && <p className="border-t pt-4">处理意见　{item.note}</p>}
        {!!w?.history.length && (
          <details className="border-t pt-4">
            <summary className="cursor-pointer font-medium">处理记录（{w.history.length}）</summary>
            {w.history.map((entry, i) => (
              <div key={i} className="py-2">
                <b>{verbs[entry.action] || entry.action}</b>
                {entry.revision && <span> · v{entry.revision}</span>}
                <span className="ml-3 text-xs text-muted-foreground">
                  {entry.time && new Date(entry.time).toLocaleString("zh-CN")}
                </span>
                {entry.note && <p className="whitespace-pre-wrap">{entry.note}</p>}
              </div>
            ))}
          </details>
        )}
      </div>
      <div className="border-t p-3 flex gap-2 items-center justify-end flex-wrap">
        {error && !action && (
          <p role="alert" className="mr-auto text-destructive break-all">
            {error}
          </p>
        )}
        {readOnly && !item.summary?.history && (buttons.length > 0 || r?.editable) && (
          <Button variant="outline" onClick={() => manageCurrent(true)}>
            管理当前题目
          </Button>
        )}
        {!readOnly && r?.editable && (
          <div className="mr-auto flex gap-2">
            <Button variant="outline" onClick={() => setManage("edit")}>
              编辑题目
            </Button>
            <Button variant="ghost" className="text-destructive" onClick={() => setManage("delete")}>
              删除题目
            </Button>
          </div>
        )}
        {!readOnly &&
          buttons.map((a, i) => (
            <Button
              key={a}
              variant={i === buttons.length - 1 ? "default" : "outline"}
              disabled={busy}
              onClick={() => (a === "accept" ? void decide(a) : ask(a))}
            >
              {a === "feature" ? <Star /> : a === "accept" || a === "resolve" ? <Check /> : null}
              {busy && !action && a === "accept" ? "提交中…" : label(a)}
            </Button>
          ))}
      </div>
      {r?.editable && manage === "edit" && (
        <ContentActionDialog
          courseId={r.course_id}
          action={{ kind: "question", mode: "edit", id: r.question }}
          onClose={(saved) => {
            setManage(null);
            if (saved) onChange();
          }}
        />
      )}
      {r?.editable && manage === "delete" && (
        <ContentDeleteDialog
          courseId={r.course_id}
          targets={[{ kind: "question", id: r.question }]}
          onClose={() => setManage(null)}
          onDone={() => {
            setManage(null);
            toast.add({ title: "题目已删除", type: "success" });
            onChange();
          }}
        />
      )}
      <Dialog
        open={!!action}
        onOpenChange={(o) => {
          if (!o && !busy) {
            setAction("");
            setError("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {label(action)} · {q.title}
            </DialogTitle>
            <DialogDescription>
              {action === "approve_removal"
                ? "停止抽题并撤展，结束受影响的在途练习。保留原有作答、成绩和松果流水。"
                : action === "decline_removal"
                  ? "请向作者说明原因，作品维持原状态。"
                  : action === "respond"
                    ? "回复将显示在作者的作品中心，作品继续暂停。"
                    : action === "return"
                      ? correcting
                        ? "停止投放并撤展，结束受影响的在途练习。原作者修改后须由教师复核通过才能重新投放。"
                        : "请给出具体修改建议，学生可在原稿上继续编辑。"
                      : action === "pause" || confirmed
                        ? "暂停将结束包含该题的在途练习轮次，已完成成绩保留。" +
                          (r && r.origin !== "student" ? "此操作影响同课程所有班级。" : "作品将同步撤展。")
                        : "处理结果会保存在本班记录中。"}
            </DialogDescription>
          </DialogHeader>
          {["return", "pause", "resolve", "approve_removal", "decline_removal", "respond"].includes(
            action,
          ) && (
            <Textarea
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                action === "return"
                  ? "修改建议（必填）"
                  : ["decline_removal", "respond"].includes(action)
                    ? "给作者的回复（必填）"
                    : "处理意见（可选）"
              }
            />
          )}
          {correcting && (action === "pause" || confirmed) && (
            <p className="text-sm text-amber-800">
              处理意见将展示给原作者，请勿包含反馈同学的身份或个人作答。
            </p>
          )}
          {action === "resolve" && canModerate && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
              确认错误并暂停投放
            </label>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setAction("");
                setError("");
              }}
            >
              取消
            </Button>
            <Button
              disabled={busy || (["return", "decline_removal", "respond"].includes(action) && !note.trim())}
              onClick={() => void decide(confirmed ? "error" : action)}
            >
              {busy ? "保存中…" : label(action)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
type Props = {
  initialTab: string;
  onUpdate: () => void;
  rooms: Classroom[];
  cid: number | null;
  change: (id: number) => void;
  error: string;
  loading: boolean;
};
export function StudentCreation({ rooms, cid, change, error, loading, initialTab, onUpdate }: Props) {
  const [tab, set] = useState("pending");
  const memory = useRef<Record<string, Filters>>({});
  const [tick, refresh] = useState(0);
  function refreshRecords() {
    refresh((n) => n + 1);
    onUpdate();
  }
  return (
    <div className="space-y-4">
      <PageHeader title="学生创作" description="按班级审核学生投稿、处理练习反馈，查看作品的采纳与认可情况。">
        {cid !== null && (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-sm text-muted-foreground">当前班级</span>
              <ClassPicker activeClasses={rooms} archivedClasses={[]} value={cid} onChange={change} />
            </div>
            <Button size="sm" variant="outline" onClick={refreshRecords}>
              <RefreshCw aria-hidden />
              刷新
            </Button>
          </>
        )}
      </PageHeader>
      {cid === null ? (
        error ? <ErrorNotice message={error} /> : loading ? <Loading /> : <Empty title="请先创建教学班" />
      ) : (
        <Room
          memory={memory.current}
          tick={tick}
          refresh={refreshRecords}
          initialTab={initialTab}
          onUpdate={onUpdate}
          key={cid}
          cid={cid}
          tab={tab}
          set={set}
        />
      )}
    </div>
  );
}
function Room({
  tick,
  refresh,
  memory,
  initialTab,
  onUpdate,
  cid,
  tab,
  set,
}: {
  tick: number;
  refresh: () => void;
  memory: Record<string, Filters>;
  onUpdate: () => void;
  initialTab: string;
  cid: number;
  tab: string;
  set: (s: string) => void;
}) {
  const base = "/creation/" + cid;
  const [counts, update] = useState<{ pending: number; handled: number }>();
  const key = cid + ":" + tab;
  function jump(row: Summary, current: boolean) {
    const next = current ? "pending" : tab;
    memory[cid + ":" + next] = {
      ...defaults(next),
      target: current ? row.id : "",
      related: current ? "" : row.question || "",
    };
    if (next === tab) refresh();
    else set(next);
  }
  return (
    <>
      <Tabs value={tab} onValueChange={(v) => set(String(v))}>
        <TabsList variant="line" aria-label="学生创作">
          <TabsTrigger value="pending">
            <Inbox aria-hidden />
            需要处理
            {counts && <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">{counts.pending}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="handled">
            <CircleCheck aria-hidden />
            已处理
            {counts && <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">{counts.handled}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="stats">
            <ChartColumn aria-hidden />
            创作统计
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "stats" ? (
        <CreationStatistics key={tick} cid={cid} />
      ) : (
        <Queue
          key={key + ":" + tick}
          base={base}
          tab={tab}
          initial={memory[key] ?? defaults(tab, initialTab)}
          remember={(f) => {
            memory[key] = f;
          }}
          update={update}
          onUpdate={onUpdate}
          jump={jump}
          switchTab={set}
        />
      )}
    </>
  );
}

type Summary = {
  id: string;
  type: "reviews" | "feedback";
  title: string;
  status: string;
  category: string;
  author: string;
  point: string;
  reason: string;
  time: string | null;
  history: number;
  question: string | null;
  version: number;
  samples: number;
  likes: number;
  dislikes: number;
  issues: number;
  reports: number;
  origin: string;
};
type Inbox = {
  items: Summary[];
  page: number;
  total: number;
  counts: { reviews?: number; feedback?: number };
  opposite: number;
};
type Filters = {
  search: string;
  category: string;
  scope: string;
  order: string;
  page: number;
  index: number;
  related: string;
  target: string;
};
function defaults(tab: string, initialTab = ""): Filters {
  return {
    search: "",
    category: "",
    scope: tab === "pending" && initialTab === "1" ? "feedback" : "all",
    order: tab === "pending" ? "risk" : "new",
    page: 1,
    index: 0,
    related: "",
    target: "",
  };
}
function feedbackUrl(base: string, row: Summary, page: number) {
  return (
    base +
    "/feedback?" +
    new URLSearchParams({ qid: row.id, version: String(row.version), page: String(page) })
  );
}
function Pages({
  page,
  total,
  size,
  move,
}: {
  page: number;
  total: number;
  size: number;
  move: (p: number) => void;
}) {
  if (total <= size) return null;
  return (
    <div className="flex justify-center items-center gap-3 p-2 border-t">
      <Button size="sm" variant="ghost" disabled={page === 1} onClick={() => move(page - 1)}>
        上一页
      </Button>
      <span className="text-xs">
        {page} / {Math.ceil(total / size)}
      </span>
      <Button size="sm" variant="ghost" disabled={page * size >= total} onClick={() => move(page + 1)}>
        下一页
      </Button>
    </div>
  );
}
const labels: Record<string, string> = {
  ...states,
  ...verbs,
  pending: "待处理",
  resolved: "已复核",
  liked: "获认可",
  deleted: "已删除",
};
function rowStatus(row: Summary) {
  if (row.category === "auto_pause") return "自动暂停";
  if (row.history) return "上次 · " + (labels[row.status] || "处理");
  if (row.category === "revision") return "修订待审";
  return labels[row.status] || row.status;
}
function Queue({
  base,
  tab,
  initial,
  remember,
  update,
  onUpdate,
  jump,
  switchTab,
}: {
  switchTab: (tab: string) => void;
  base: string;
  tab: string;
  initial: Filters;
  remember: (f: Filters) => void;
  update: (c: { pending: number; handled: number }) => void;
  onUpdate: () => void;
  jump: (r: Summary, current: boolean) => void;
}) {
  const [f, change] = useState(initial);
  const [data, setData] = useState<Inbox>(),
    [detail, show] = useState<Item>();
  const [tick, reload] = useState(0),
    [loading, wait] = useState(true),
    [error, fail] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({
    tab,
    scope: f.scope,
    category: f.category,
    search: f.search.trim(),
    page: String(f.page),
    order: f.order,
    related: f.related,
    target: f.target,
  }).toString();
  const total = data?.total ?? 0,
    rows = data?.items ?? [];
  const page = data?.page ?? 1,
    index = Math.min(f.index, Math.max(0, rows.length - 1)),
    current = rows[index];
  const counts = data?.counts ?? {},
    all = (counts.reviews ?? 0) + (counts.feedback ?? 0);
  useEffect(() => {
    remember(f);
  }, [f, remember]);
  useEffect(() => {
    const c = new AbortController();
    wait(true);
    fail("");
    show(undefined);
    const timer = setTimeout(
      () => {
        request<Inbox>(base + "/inbox?" + params, { signal: c.signal })
          .then((r) => {
            if (c.signal.aborted) return;
            setData(r);
            const n = (r.counts.reviews ?? 0) + (r.counts.feedback ?? 0);
            update(
              tab === "pending" ? { pending: n, handled: r.opposite } : { pending: r.opposite, handled: n },
            );
            wait(false);
          })
          .catch((e) => {
            if (!c.signal.aborted) {
              fail(errorMessage(e));
              setData(undefined);
              wait(false);
            }
          });
      },
      f.search ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [base, params, tick, tab, update]);
  useEffect(() => {
    show(undefined);
    if (!current || loading) return;
    const c = new AbortController();
    fail("");
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    async function load(row: Summary) {
      const item =
        row.type === "reviews"
          ? submission(
              await request<Entry>(
                base + "/record/" + encodeURIComponent(row.id) + "?history=" + row.history,
                { signal: c.signal },
              ),
            )
          : groupFeedback(await request<Rating[]>(feedbackUrl(base, row, 1), { signal: c.signal }))[0];
      if (!item) throw Error("记录已更新，请刷新列表");
      if (!c.signal.aborted)
        show({ ...item, summary: row, ...(row.history ? { pending: false, status: rowStatus(row) } : {}) });
    }
    load(current).catch((e) => {
      if (!c.signal.aborted) fail(errorMessage(e));
    });
    return () => c.abort();
  }, [base, current, loading]);
  function filter(patch: Partial<Filters>) {
    change({ ...f, page: 1, index: 0, ...patch });
  }
  function move(delta: number) {
    if (loading || total < 2) return;
    const pos = ((page - 1) * 20 + index + delta + total) % total;
    change({ ...f, page: Math.floor(pos / 20) + 1, index: pos % 20 });
  }
  useEffect(() => {
    if (loading || !current) return;
    function key(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"],[role="listbox"]') ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select,[contenteditable],[role="combobox"],[role="tablist"]'))
      )
        return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        move(e.key === "ArrowDown" ? 1 : -1);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const pending = tab === "pending";
  if (loading && !data) return <Loading />;
  if (data && !all && !f.related && !f.target && !f.search && !f.category) {
    return (
      <div className="rounded-xl border bg-card py-6">
        <Empty
          icon={pending ? <CircleCheck aria-hidden /> : <Inbox aria-hidden />}
          title={pending ? "当前没有待办" : "暂无处理记录"}
          description={pending ? "新的学生投稿和练习反馈会显示在这里。" : "处理过的投稿和反馈会保存在这里。"}
        >
          {data.opposite > 0 && (
            <Button size="sm" variant="outline" onClick={() => switchTab(pending ? "handled" : "pending")}>
              {pending ? "查看已处理" : "查看待办"}
              <ChevronRight aria-hidden />
            </Button>
          )}
        </Empty>
      </div>
    );
  }
  return (
    <div className={`grid gap-4 text-sm lg:grid-cols-[clamp(305px,32%,410px)_minmax(0,1fr)] ${current ? "lg:h-[max(500px,calc(100dvh-270px))]" : ""}`}>
      <section className="flex flex-col min-h-0 overflow-hidden rounded-xl border">
        <div className="space-y-2 p-3">
          <Tabs value={f.scope} onValueChange={(v) => filter({ scope: String(v), category: "" })}>
            <TabsList variant="default" className="w-full">
              <TabsTrigger value="all">全部 {all}</TabsTrigger>
              <TabsTrigger value="reviews">
                <NotebookPen />
                学生投稿 {counts.reviews ?? 0}
              </TabsTrigger>
              <TabsTrigger value="feedback">
                <MessageSquare />
                练习反馈 {counts.feedback ?? 0}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <label className="relative block">
            <Search className="absolute size-4 left-2 top-2 text-muted-foreground" />
            <Input
              className="pl-8"
              type="search"
              value={f.search}
              onChange={(e) => filter({ search: e.target.value })}
              placeholder="搜索题目、作者、原因或处理意见"
            />
          </label>
          <div className="flex gap-2">
            <SelectField
              aria-label="筛选事项"
              value={f.category || "all"}
              onValueChange={(v) => filter({ category: v === "all" ? "" : String(v) })}
            >
              <option value="all">全部事项</option>
              <option value="paused">暂停投放</option>
              {f.scope !== "reviews" && <option value="auto_pause">自动暂停</option>}
              {f.scope !== "reviews" && <option value="report">问题报告</option>}
              {tab === "pending" &&
                f.scope !== "feedback" && [
                  <option key="audit" value="audit">
                    投稿复核
                  </option>,
                  <option key="revision" value="revision">
                    修订复核
                  </option>,
                  <option key="remove" value="remove">
                    下架申请
                  </option>,
                  <option key="explain" value="explain">
                    补充说明
                  </option>,
                ]}
            </SelectField>
            <SelectField
              aria-label="排序"
              value={f.order}
              onValueChange={(v) => filter({ order: String(v) })}
            >
              <option value="risk">风险优先</option>
              <option value="old">最早优先</option>
              <option value="new">最新优先</option>
            </SelectField>
          </div>
          {(f.related || f.target || f.search || f.category || f.scope !== "all") && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              {f.related ? "关联记录" : f.target ? "当前投稿" : "匹配"} {total} /{" "}
              {f.related ? all + (data?.opposite ?? 0) : all}
              <Button size="xs" variant="ghost" onClick={() => change(defaults(tab))}>
                重置筛选
              </Button>
            </div>
          )}
        </div>
        <div ref={list} className="overflow-y-auto flex-1 border-t max-lg:max-h-56" aria-busy={loading}>
          {rows.map((x, i) => (
            <button
              key={x.type + x.id + x.version}
              type="button"
              aria-pressed={i === index}
              className="w-full p-3 border-b text-left hover:bg-muted/50 aria-pressed:bg-muted aria-pressed:shadow-[inset_3px_0_currentColor]"
              onClick={() => change({ ...f, index: i })}
            >
              <span className="flex gap-2 justify-between items-center">
                <b className="truncate">{x.title}</b>
                <Badge
                  variant="outline"
                  className={
                    ["auto_pause", "paused"].includes(x.category)
                      ? "text-destructive"
                      : tab === "pending"
                        ? "text-amber-800"
                        : "text-muted-foreground"
                  }
                >
                  {rowStatus(x)}
                </Badge>
              </span>
              <span className="block truncate mt-1" title={x.reason}>
                {x.issues > 0 && x.type === "feedback" ? x.issues + " 人反馈 · " : ""}
                {x.reason ||
                  (x.history ? "已重新提交" : x.type === "reviews" ? x.point : x.samples + " 份评价")}
              </span>
              <span className="mt-1 flex gap-2 justify-between text-xs text-muted-foreground">
                <span className="truncate">
                  {x.author
                    ? x.author + " · " + (x.point || "学生投稿")
                    : (x.origin === "student" ? "学生题" : x.origin === "ai_generated" ? "AI 题" : "教师题") +
                      " · v" +
                      x.version}
                </span>
                <span className="shrink-0">
                  {x.time &&
                    new Date(x.time).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                </span>
              </span>
            </button>
          ))}
        </div>
        <Pages page={page} total={total} size={20} move={(page) => filter({ page })} />
      </section>
      <div className="flex flex-col gap-2 min-w-0 min-h-0 [&>section]:min-h-0 [&>section]:flex-1">
        {current &&
        !loading &&
        (current.history || (current.question && (current.author || current.origin === "student"))) ? (
          <div className="flex gap-3 items-center text-xs text-muted-foreground">
            {!!current.history && (
              <>
                已有新的待办，当前显示上次处理记录。
                <Button size="sm" variant="outline" onClick={() => jump(current, true)}>
                  查看当前投稿
                </Button>
              </>
            )}
            {current.question && !f.related && (
              <Button variant="ghost" size="sm" onClick={() => jump(current, false)}>
                查看关联记录
              </Button>
            )}
          </div>
        ) : null}
        {error ? (
          <ErrorNotice message={error} />
        ) : !loading && current && detail?.summary === current ? (
          <Detail
            key={current.type + current.id + current.version}
            item={detail}
            base={base}
            index={(page - 1) * 20 + index}
            total={total}
            move={move}
            onChange={() => {
              onUpdate();
              if (f.target) {
                change(defaults(tab));
              } else if (total === 1 && f.related) {
                change(defaults(tab));
              }
              reload((t) => t + 1);
            }}
          />
        ) : (
          <div className="flex flex-1 flex-col rounded-xl border bg-card">
            {loading || current ? (
              <Skeleton className="m-4 h-36" />
            ) : (
              <Empty
                icon={<Search aria-hidden />}
                title="没有匹配的结果"
                description="调整搜索词或筛选条件后再试。"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
