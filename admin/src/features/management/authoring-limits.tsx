import { Fragment, useState, type FormEvent } from "react";
import { ChevronDown, RefreshCw, RotateCcw } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SettingsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useResource } from "@/lib/use-resource";

const path = "/teacher/authoring-limits";
const lanes = { generate: "生成题目", revise: "改题与换题", plan: "智能配题", review: "复审与独立求解" };
const providerFields = { parallel: "并发上限", rpm: "每分钟请求数", tpm: "每分钟令牌数" };
const globalFields = {
  parallel: "全站并发", teacher: "每位教师并发", job: "每批并发", interactive_reserve: "为改题与配题预留",
  rpm: "每分钟请求数", tpm: "每分钟令牌数", teacher_day: "每位教师每日令牌", course_day: "每门课程每日令牌",
};
const maximum = { rpm: 10000, tpm: 100000000, teacher_day: 100000000, course_day: 500000000, interactive_reserve: 31 };
type Lane = keyof typeof lanes;
type Provider = Record<keyof typeof providerFields, number>;
type Limits = Record<Lane | keyof typeof globalFields, number> & { providers: Record<string, Provider> };
type Usage = {
  provider_id: string; model: string; lane: Lane | "legacy"; running: number; requests: number; failed: number;
  tokens: number; reserved: number; cached: number | null; retry_calls: number; cooldown: string | null;
  elapsed_ms: number; timed: number; untracked: number;
};
type Snapshot = {
  revision: number; limits: Limits; providers: Record<string, string>;
  usage: Usage[]; waiting: Partial<Record<Lane, number>>;
};

function sum(rows: Usage[], key: Exclude<keyof Usage, "provider_id" | "model" | "lane" | "cooldown">) {
  return rows.reduce((total, row) => total + (row[key] ?? 0), 0);
}

function UsageCells({ rows, waiting }: { rows: Usage[]; waiting?: number }) {
  const count = sum(rows, "requests");
  const timed = sum(rows, "timed");
  const untracked = sum(rows, "untracked");
  return <>
    <TableCell>{sum(rows, "running")}</TableCell>
    <TableCell>{waiting ?? "—"}</TableCell>
    <TableCell>{count}</TableCell>
    <TableCell>{untracked > 0 && count === untracked ? "—" : (untracked ? "≥ " : "") + sum(rows, "retry_calls")}</TableCell>
    <TableCell>{sum(rows, "failed")}</TableCell>
    <TableCell>{timed ? (sum(rows, "elapsed_ms") / timed / 1000).toFixed(2) + " 秒" : "—"}</TableCell>
    <TableCell>{sum(rows, "tokens").toLocaleString()}</TableCell>
  </>;
}

function cooldownLabel(rows: Usage[]) {
  const until = rows.flatMap(row => row.cooldown ? [row.cooldown] : []).sort().at(-1);
  if (!until) return null;
  return <span className="text-xs text-amber-700">
    限流至 {new Date(until).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
  </span>;
}

function LimitsForm({ snapshot, reload }: { snapshot: Snapshot; reload: () => void }) {
  const [draft, setDraft] = useState(snapshot.limits);
  const [saving, setSaving] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [error, setError] = useState("");
  const { usage, providers, waiting } = snapshot;
  const groups: Usage["lane"][] = Object.keys(lanes) as Lane[];
  if (usage.some(row => row.lane === "legacy")) groups.push("legacy");
  const changed = JSON.stringify(draft) !== JSON.stringify(snapshot.limits);
  function quantity(key: Lane | keyof typeof globalFields, label: string, value: number, change: (n: number) => void) {
    return <Input aria-label={label} type="number" required disabled={saving} min={key === "interactive_reserve" ? 0 : 1}
      max={key in maximum ? maximum[key as keyof typeof maximum] : 32} value={Number.isFinite(value) ? value : ""}
      className="tabular-nums" onChange={event => change(event.currentTarget.valueAsNumber)} />;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (draft.interactive_reserve >= draft.parallel) {
      setError("请至少为生成和复审留出 1 个并发位置。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.put<Snapshot>(path, { revision: snapshot.revision, limits: draft });
      toast.add({ title: "已保存，新请求将使用更新后的限额", type: "success" });
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return <form onSubmit={save} className="max-w-6xl space-y-6 text-sm">
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">今日命题用量</h2>
        <span className="text-muted-foreground tabular-nums">
          正在调用 {sum(usage, "running")} / {snapshot.limits.parallel} · 已用 {sum(usage, "tokens").toLocaleString()} 令牌
        </span>
        <Button type="button" variant="outline" size="sm" className="ml-auto" aria-expanded={showModels}
          disabled={!usage.length} onClick={() => setShowModels(!showModels)}>
          {showModels ? "收起模型" : "按模型展开"}<ChevronDown className={showModels ? "rotate-180" : ""} />
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={reload}>
          <RefreshCw />刷新用量
        </Button>
      </div>
      <div className="overflow-hidden rounded-xl border">
        <Table className="tabular-nums">
          <TableHeader><TableRow>
            {["功能", "进行中", "排队题数", "今日调用", "其中重试", "请求失败", "平均耗时", "令牌用量", "并发上限"].map(label =>
              <TableHead key={label}>{label}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{groups.map(key => {
            const rows = usage.filter(row => row.lane === key);
            return <Fragment key={key}>
              <TableRow>
                <TableCell className="font-medium">{key === "legacy" ? "早期记录" : lanes[key]}</TableCell>
                <UsageCells rows={rows} waiting={key === "plan" || key === "legacy" ? undefined : waiting[key] || 0} />
                <TableCell><div className="w-20">
                  {key === "legacy" ? "—" : quantity(key, lanes[key] + "并发上限", draft[key], value => setDraft({ ...draft, [key]: value }))}
                </div></TableCell>
              </TableRow>
              {showModels && rows.map(row => <TableRow key={JSON.stringify([row.provider_id, row.model])}
                className="bg-muted/25 text-xs text-muted-foreground">
                <TableCell>
                  <div className="max-w-56 whitespace-normal break-all text-foreground">{row.model || "未记录模型"}</div>
                  <div>{providers[row.provider_id] ?? "原服务商已移除"}</div>
                </TableCell>
                <UsageCells rows={[row]} />
                <TableCell>{cooldownLabel([row]) ?? "—"}</TableCell>
              </TableRow>)}
            </Fragment>;
          })}</TableBody>
        </Table>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        每天北京时间 08:00 重置。一次调用可生成多道题。平均耗时仅统计已记录用时的请求。
        {sum(usage, "reserved") > 0 && <>未返回用量的请求暂计 {sum(usage, "reserved").toLocaleString()} 令牌。</>}
        {usage.some(row => row.cached !== null) && <>已报告缓存命中 {sum(usage, "cached").toLocaleString()} 令牌。</>}
        {sum(usage, "untracked") > 0 && "早期请求缺少重试次数，重试仅展示已记录的部分。"}
      </p>
    </section>
    <section className="space-y-3">
      <h2 className="font-semibold">全站命题限额</h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {(Object.keys(globalFields) as (keyof typeof globalFields)[]).map(key =>
          <label className="space-y-2" key={key}>
            <span>{globalFields[key]}</span>
            {quantity(key, globalFields[key], draft[key], value => setDraft({ ...draft, [key]: value }))}
          </label>)}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        各项上限同时生效。预留 2 个位置时，批量生成和复审会为配题、改题各留 1 个位置。超出并发的请求会等待，已开始的调用不受调整影响。
      </p>
    </section>
    <section className="space-y-3">
      <h2 className="font-semibold">服务商限额</h2>
      <div className="overflow-hidden rounded-xl border">
        <Table className="tabular-nums">
          <TableHeader><TableRow>
            <TableHead>命题服务商</TableHead><TableHead>正在调用</TableHead>
            {Object.values(providerFields).map(name => <TableHead key={name}>{name}</TableHead>)}
            <TableHead>限额来源</TableHead>
          </TableRow></TableHeader>
          <TableBody>{Object.entries(providers).map(([id, name]) => {
            const rows = usage.filter(row => row.provider_id === id);
            const own = draft.providers[id];
            return <TableRow key={id}>
              <TableCell className="font-medium">
                {name}
                <div>{cooldownLabel(rows)}</div>
              </TableCell>
              <TableCell>{sum(rows, "running")}</TableCell>
              {(Object.keys(providerFields) as (keyof Provider)[]).map(key => <TableCell key={key}>
                <div className="min-w-24">
                  {quantity(key, name + providerFields[key], own?.[key] ?? draft[key], value => {
                    const next = own ?? { parallel: draft.parallel, rpm: draft.rpm, tpm: draft.tpm };
                    setDraft({ ...draft, providers: { ...draft.providers, [id]: { ...next, [key]: value } } });
                  })}
                </div>
              </TableCell>)}
              <TableCell>{own
                ? <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => {
                  const next = { ...draft.providers };
                  delete next[id];
                  setDraft({ ...draft, providers: next });
                }}><RotateCcw />恢复跟随</Button>
                : <span className="text-xs text-muted-foreground">跟随全站</span>}
              </TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>
      </div>
    </section>
    <ErrorNotice message={error} />
    <div className="flex justify-end gap-2">
      <Button type="button" disabled={saving || !changed} variant="ghost"
        onClick={() => { setDraft(snapshot.limits); setError(""); }}>撤销改动</Button>
      <Button type="submit" disabled={saving || !changed}>{saving ? "保存中" : "保存限额"}</Button>
    </div>
  </form>;
}

export function AuthoringLimits() {
  const { data, error, loading, reload } = useResource<Snapshot>(path);
  return <>
    <ErrorNotice message={error} />
    {loading && <SettingsSkeleton />}
    {data && <LimitsForm key={data.revision} snapshot={data} reload={reload} />}
    {!data && error && <Button onClick={reload} variant="outline">重新加载</Button>}
  </>;
}
