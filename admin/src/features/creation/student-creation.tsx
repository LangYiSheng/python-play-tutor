import { useState, useEffect, useRef } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChartColumn,
  Check,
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
};
const verbs: Record<string, string> = {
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
    pending: w.state === "review",
    status: w.published && w.state === "review" ? "修订待审" : states[w.state],
    meta: w.author + " · " + w.point,
    data: {
      ...d,
      options:
        d.kind === "boolean"
          ? ["对", "错"]
          : d.kind.endsWith("choice")
            ? d.options.split("\n")
            : [],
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
      pending = issue(r);
    return {
      id,
      ratings,
      pending,
      status: r.work_state === "draft" ? "已退回"
        : r.work_state === "review" ? "修订待审"
        : r.status === "disabled" ? "已暂停"
        : pending ? "待处理"
        : ratings.every(x => x.vote > 0 && !x.report) ? "获认可" : "已复核",
      data: r,
      note: r.decision,
      meta:
        (r.origin === "student"
          ? "学生题"
          : r.origin === "ai_generated"
            ? "AI 题"
            : "教师题") +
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
        <span className="text-muted-foreground">
          {failed ? "课件暂不可用" : "正在载入课件…"}
        </span>
      )}
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="sm:max-w-5xl">
          <DialogTitle>{label}</DialogTitle>
          {url && (
            <img
              src={url}
              alt={label}
              className="max-h-[78vh] object-contain w-full"
            />
          )}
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
function Reports({ rows }: { rows: Rating[] }) {
  const [open, toggle] = useState(false);
  const first = rows[0];
  return (
    <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-3 my-4">
      <div className="flex gap-2 items-center flex-wrap">
        <b>学生反馈</b>
        <span className="text-xs ml-auto">
          {rows.length} 份　·　{rows.filter((r) => r.vote > 0).length}{" "}
          人认可　·　{rows.filter((r) => r.vote < 0).length} 人点踩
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
            <DialogTitle>全部反馈 · {rows.length} 份</DialogTitle>
            <DialogDescription>{first.title}</DialogDescription>
          </DialogHeader>
          <div className="divide-y max-h-[65vh] overflow-auto">
            {rows.map((r, i) => (
              <div key={i} className="py-3 space-y-2 break-words">
                {r.vote !== 0 && (
                  <Badge variant="secondary">
                    {r.vote === 1 ? "有帮助" : "没帮助"}
                  </Badge>
                )}{" "}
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
        </DialogContent>
      </Dialog>
    </div>
  );
}
function ReviewReasons({ work }: { work: Entry }) {
  const f = work.findings;
  return (
    <div className={"rounded-lg border p-3 space-y-2 text-sm " +
      (f ? "bg-amber-50/60 border-amber-200" : "bg-muted/30")}>
      {work.suggestion && <p><b className="mr-3">上次退回</b>{work.suggestion}</p>}
      {work.audit && <p><b className="mr-3">投稿审核</b>{work.audit}</p>}
      {f && (
        <>
          <div className="flex gap-x-6 gap-y-1 flex-wrap">
            <span>作者答案　<b>{renderAnswer(work.data.answer)}</b></span>
            <span>AI 盲答　<b>{renderAnswer(f.blind) || "未得出答案"}</b></span>
          </div>
          {f.issues.map(issue => (
            <p key={issue.label}><b className="mr-3">{issue.label}</b>{issue.detail}</p>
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
  const [action, setAction] = useState(""),
    [note, setNote] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirmed, confirm] = useState(false),
    [manage, setManage] = useState<"edit" | "delete" | null>(null);
  const { data: q, work: w, ratings } = item,
    r = ratings?.[0];
  const answers = (Array.isArray(q.answer) ? q.answer : [q.answer]).map(
    renderAnswer,
  );
  const options = q.kind === "boolean" ? ["对", "错"] : q.options;
  const current = r && (r.revision ?? 1) === r.current_revision;
  const correcting = w?.published || !!r?.work_id;
  const canModerate = current && r.status !== "draft" && (r.editable || ["accepted", "paused"].includes(r.work_state ?? ""));
  const label = (key: string) =>
    key === "accept" && w?.published ? (w.state === "review" ? "通过并恢复投放" : "复核并恢复") : verbs[key];
  function ask(key: string) {
    setAction(key);
    setError("");
    setNote("");
    confirm(false);
  }
  async function decide() {
    setBusy(true);
    const verb = confirmed ? "error" : action;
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
          note: note.trim(),
          expected_review: w?.order,
          expected_revision: workId && r ? r.current_revision : undefined,
        }),
      });
      setAction("");
      toast.add({ title: action === "return" ? "已退回原作者修改" : "处理结果已保存", type: "success" });
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const buttons = w
    ? w.state === "review" ? ["return", "accept"]
      : w.state === "accepted" ? ["return", "pause", w.featured ? "unfeature" : "feature"]
      : w.state === "paused" ? ["return", "accept"] : []
    : [
        ...(canModerate && r?.work_id ? ["return"] : []),
        ...(canModerate && r?.status === "ready" ? ["pause"] : []),
        ...(item.pending ? ["resolve"] : ratings?.some(x => x.vote < 0 || x.report) ? ["reopen"] : []),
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
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="上一条"
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="下一条"
                onClick={() => move(1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
        <div>
          <h2 className="text-xl font-semibold mb-1">{q.title}</h2>
          <p className="text-muted-foreground text-xs">
            {item.meta}{" "}
            {item.time && " · " + new Date(item.time).toLocaleString("zh-CN")}
          </p>
        </div>
        {w && (w.audit || w.suggestion) && <ReviewReasons work={w} />}
        {ratings && <Reports rows={ratings} />}
        {r && !current && (
          <p className="text-xs text-muted-foreground">
            反馈对应旧版 v{r.revision ?? 1}，当前为 v{r.current_revision}。{r.editable ? "编辑和删除作用于当前版本。" : ""}
          </p>
        )}
        <div
          className={
            "grid gap-5 border-t pt-5 " + (q.page ? "xl:grid-cols-2" : "")
          }
        >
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
                      ? w?.state === "review" ? "bg-muted/50 border-muted-foreground/40" : "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "")
                  }
                  key={i}
                >
                  <b className="text-xs">{String.fromCharCode(65 + i)}</b>
                  <span className="min-w-0">{o}</span>
                  {ok && (w?.state === "review" ? <Badge variant="outline" className="ml-auto">作者选择</Badge> : <Check className="size-4 ml-auto shrink-0" />)}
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
      </div>
      <div className="border-t p-3 flex gap-2 items-center justify-end flex-wrap">
        {r?.editable && (
          <div className="mr-auto flex gap-2">
            <Button variant="outline" onClick={() => setManage("edit")}>编辑题目</Button>
            <Button variant="ghost" className="text-destructive" onClick={() => setManage("delete")}>删除题目</Button>
          </div>
        )}
        {buttons.map((a, i) => (
          <Button
            key={a}
            variant={i === buttons.length - 1 ? "default" : "outline"}
            onClick={() => ask(a)}
          >
            {a === "feature" ? (
              <Star />
            ) : a === "accept" || a === "resolve" ? (
              <Check />
            ) : null}
            {label(a)}
          </Button>
        ))}
      </div>
      {r?.editable && manage === "edit" && (
        <ContentActionDialog courseId={r.course_id} action={{ kind: "question", mode: "edit", id: r.question }}
          onClose={saved => {
            setManage(null);
            if (saved) onChange();
          }} />
      )}
      {r?.editable && manage === "delete" && (
        <ContentDeleteDialog courseId={r.course_id} targets={[{ kind: "question", id: r.question }]}
          onClose={() => setManage(null)}
          onDone={() => {
            setManage(null);
            toast.add({ title: "题目已删除", type: "success" });
            onChange();
          }} />
      )}
      <Dialog
        open={!!action}
        onOpenChange={(o) => {
          if (!o && !busy) setAction("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {label(action)} · {q.title}
            </DialogTitle>
            <DialogDescription>
              {action === "return"
                ? correcting ? "停止投放并撤展，结束受影响的在途练习。原作者修改后须由教师复核通过才能重新投放。" : "请给出具体修改建议，学生可在原稿上继续编辑。"
                : action === "pause" || confirmed
                  ? "暂停将结束包含该题的在途练习轮次，已完成成绩保留。" +
                    (r && r.origin !== "student"
                      ? "此操作影响同课程所有班级。"
                      : "作品将同步撤展。")
                  : action === "accept"
                    ? correcting ? "恢复本班投放与展示，保留原有奖励记录。" : "仅向本班其他学生投放，首次采纳奖励 10 松果。"
                    : "处理结果会保存在本班记录中。"}
            </DialogDescription>
          </DialogHeader>
          {["return", "pause", "resolve"].includes(action) && (
            <Textarea
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                action === "return" ? "修改建议（必填）" : "处理意见（可选）"
              }
            />
          )}
          {action === "resolve" && canModerate && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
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
              onClick={() => setAction("")}
            >
              取消
            </Button>
            <Button
              disabled={busy || (action === "return" && !note.trim())}
              onClick={() => void decide()}
            >
              {busy ? "保存中…" : label(action)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
function Queue({
  feed,
  items,
  base,
  reload,
}: {
  feed: boolean;
  items: Item[];
  base: string;
  reload: () => void;
}) {
  const [recent, setRecent] = useState(false),
    [search, find] = useState(""),
    [id, select] = useState("");
  const count = items.filter((x) => x.pending).length;
  const visible = items.filter(
    (x) =>
      recent !== x.pending &&
      [
        x.data.title,
        x.meta,
        ...(x.ratings || []).flatMap((r) => [
          r.reason,
          r.note,
          r.report_reason,
          r.report_note,
        ]),
      ]
        .join(" ")
        .includes(search.trim()),
  );
  const index = Math.max(
      0,
      visible.findIndex((x) => x.id === id),
    ),
    current = visible[index];
  return (
    <div className="grid gap-4 lg:grid-cols-[clamp(285px,30%,380px)_minmax(0,1fr)] lg:h-[max(490px,calc(100dvh-225px))] text-sm">
      <section className="flex flex-col min-h-0 overflow-hidden rounded-xl border">
        <div className="space-y-3 p-3">
          <Tabs
            value={recent ? "recent" : "pending"}
            onValueChange={(v) => {
              setRecent(v === "recent");
              find("");
              select("");
            }}
          >
            <TabsList variant="default" className="w-full">
              <TabsTrigger value="pending">需要处理 {count}</TabsTrigger>
              <TabsTrigger value="recent">
                最近处理 {items.length - count}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <label className="relative block">
            <Search className="absolute size-4 left-2 top-2 text-muted-foreground" />
            <Input
              className="pl-8"
              type="search"
              value={search}
              onChange={(e) => find(e.target.value)}
              placeholder={feed ? "搜索题目、原因或反馈" : "搜索题目或作者"}
            />
          </label>
        </div>
        <div className="overflow-y-auto border-t max-lg:max-h-48">
          {visible.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={x.id === current?.id}
              className="w-full p-4 border-b text-left hover:bg-muted/50 aria-pressed:bg-muted aria-pressed:shadow-[inset_3px_0_currentColor]"
              onClick={() => select(x.id)}
            >
              <span className="flex gap-2 justify-between">
                <b className="truncate">{x.data.title}</b>
                {statusBadge(x)}
              </span>
              <span className="mt-2 flex gap-2 justify-between text-xs text-muted-foreground">
                <span className="truncate">{x.meta}</span>
                <span className="shrink-0">
                  {x.ratings ? x.ratings.length + " 份" : kinds[x.data.kind]}
                </span>
              </span>
            </button>
          ))}
          {!visible.length && (
            <p className="p-8 text-center text-muted-foreground">
              {search ? "没有匹配项" : recent ? "暂无处理记录" : "当前没有待办"}
            </p>
          )}
        </div>
      </section>
      {current ? (
        <Detail
          key={current.id}
          base={base}
          item={current}
          index={index}
          total={visible.length}
          move={(n) =>
            select(visible[(index + n + visible.length) % visible.length].id)
          }
          onChange={() => {
            find("");
            select("");
            reload();
          }}
        />
      ) : (
        <div className="border rounded-xl grid place-items-center text-muted-foreground p-8">
          暂无可查看的记录
        </div>
      )}
    </div>
  );
}
type Props = {
  initialTab: string;
  onUpdate: () => void;
  rooms: { id: number; name: string }[];
  cid: number | null;
  change: (id: number) => void;
  error: string;
  loading: boolean;
};
export function StudentCreation({
  rooms,
  cid,
  change,
  error,
  loading,
  initialTab,
  onUpdate,
}: Props) {
  const [tab, set] = useState(initialTab);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold font-serif">学生创作</h1>
        {cid !== null && (
          <div className="flex items-center gap-2 text-sm">
            教学班
            <SelectField
              aria-label="教学班"
              value={cid}
              onValueChange={(v) => change(+v)}
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
          </div>
        )}
      </div>
      {cid === null ? (
        <p>{error || (loading ? "正在加载班级…" : "请先创建在教班级")}</p>
      ) : (
        <Room onUpdate={onUpdate} key={cid} cid={cid} tab={tab} set={set} />
      )}
    </div>
  );
}
function Room({
  onUpdate,
  cid,
  tab,
  set,
}: {
  onUpdate: () => void;
  cid: number;
  tab: string;
  set: (s: string) => void;
}) {
  const base = "/creation/" + cid;
  const [jobs, jobsSet] = useState<Item[]>([]),
    [reports, reportsSet] = useState<Item[]>([]),
    [err, fail] = useState(""),
    [busy, loading] = useState(true);
  const controller = useRef<AbortController | null>(null);
  function load() {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    loading(true);
    fail("");
    Promise.all([
      request<Entry[]>(base + "/reviews", { signal: c.signal }),
      request<Rating[]>(base + "/feedback", { signal: c.signal }),
    ])
      .then(([a, b]) => {
        if (!c.signal.aborted) {
          const tasks = a.map(submission),
            feedback = groupFeedback(b);
          jobsSet(tasks);
          reportsSet(feedback);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(errorMessage(e));
      })
      .finally(() => {
        if (!c.signal.aborted) loading(false);
      });
  }
  useEffect(() => {
    load();
    return () => {
      controller.current?.abort();
    };
  }, [base]);
  return (
    <>
      <div className="flex items-center gap-2">
        <Tabs
          className="min-w-0 flex-1"
          value={tab}
          onValueChange={(v) => set(String(v))}
        >
          <TabsList variant="line">
            {["学生投稿", "练习反馈", "创作统计"].map((t, i) => (
              <TabsTrigger value={String(i)} key={t}>
                {[<NotebookPen />, <MessageSquare />, <ChartColumn />][i]}
                {t}
                {i < 2 && (
                  <Badge variant="secondary">
                    {(i ? reports : jobs).filter((j) => j.pending).length}
                  </Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="刷新记录"
          onClick={load}
        >
          <RefreshCw />
        </Button>
      </div>
      {err ? (
        <p role="alert">{err}</p>
      ) : busy ? (
        <p>正在读取记录…</p>
      ) : tab === "2" ? (
        <CreationStatistics cid={cid} />
      ) : (
        <Queue
          key={tab}
          feed={tab === "1"}
          items={tab === "1" ? reports : jobs}
          base={base}
          reload={() => { onUpdate(); load(); }}
        />
      )}
    </>
  );
}
