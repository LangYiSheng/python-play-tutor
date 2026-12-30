import { useState } from "react";
import { Activity, CalendarDays, ChevronRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/select-field";
import { dayKey, format, lanes, seconds, type Lane, type Live, type Metric, type Report, type Series, type StudentSettings } from "./usage-data";

function points(rows: Series[], start: string, end: string, metric: Metric) {
  const hour = start === end;
  const first = Date.parse(start);
  const count = hour ? 24 : 1 + (Date.parse(end) - first) / 86400000;
  const batch = count > 120 ? 14 : count > 40 ? 7 : 1;
  const data = new Map(rows.map(row => [row.date, row[metric]]));
  const label = (i: number) => hour ? String(i).padStart(2, "0") : dayKey(first + 86400000 * i);
  const short = (i: number) => hour ? label(i) + ":00" : label(i).slice(5).replace("-", "/");
  const result = [];
  for (let i = 0; i < count; i += batch) {
    const last = Math.min(count, i + batch) - 1;
    let total = 0, unknown = false;
    for (let day = i; day <= last; day++) {
      const value = data.get(label(day));
      total += value ?? 0;
      unknown ||= value === null;
    }
    result.push({ label: short(i), range: short(i) + (last > i ? " 至 " + short(last) : ""), total, unknown });
  }
  return result;
}

const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
function Trend({ report, start, end }: { report: Report; start: string; end: string }) {
  const [selection, setSelection] = useState<Metric | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const metric = selection ?? (report.summary.tokens === null ? "requests" : "tokens");
  const bars = points(report.trend, start, end, metric);
  const peak = Math.max(1, ...bars.map(row => row.total));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const top = Math.max(2, Math.ceil(peak / magnitude) * magnitude);
  const interval = Math.ceil(bars.length / 7);
  const missing = metric === "tokens" && report.summary.tokens === null;
  return <section className="usage-trend" aria-label="用量趋势">
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <h2>用量趋势</h2>
      <span className="text-xs text-muted-foreground">{start === end ? "每小时" : bars.length < report.trend.length || Date.parse(end) - Date.parse(start) >= 40 * 86400000 ? "按时段汇总" : "每日"}</span>
      <SelectField aria-label="趋势指标" value={metric} className="ml-auto h-7 text-xs"
        onValueChange={value => setSelection(value as Metric)}>
        <option value="tokens">已回传 Token</option><option value="budget">预算占用</option><option value="requests">请求次数</option>
      </SelectField>
    </div>
    <div className="usage-chart">
      {missing || !report.summary.requests ? <div className="flex h-full flex-1 flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
        <CalendarDays size={19} /><p>{report.summary.requests ? "服务商未回传本时段的 Token" : "暂无请求"}</p>
      </div> : <>
        {[1, 0.5, 0].map(ratio => <div className="usage-axis" key={ratio} style={{ bottom: ratio * 100 + "%" }}>
          <span>{compact.format(ratio * top)}</span>
        </div>)}
        {bars.map((bar, i) => <button key={bar.range} type="button"
          aria-label={bar.range + " " + (bar.unknown && !bar.total ? "未回传" : format(bar.total))}
          onFocus={() => setFocus(i)} onBlur={() => setFocus(null)}
          onMouseEnter={() => setFocus(i)} onMouseLeave={() => setFocus(null)}
          className="usage-bar">
          <span className="usage-fill" style={{ height: bar.total ? Math.max(1.5, bar.total * 100 / top) + "%" : "0%" }} />
          {(i % interval === 0 && i + interval < bars.length || i === bars.length - 1) &&
            <span className="usage-tick">{bar.label}</span>}
          {focus === i && <span className="usage-tip" style={{
            bottom: Math.min(90, bar.total * 100 / top + 6) + "%",
            ...(i < bars.length / 4 ? { left: 0 } : i >= bars.length * 0.75 ? { right: 0 } : {}),
          }}>{bar.range} · {bar.unknown && !bar.total ? "未回传" : format(bar.total)}</span>}
        </button>)}
      </>}
    </div>
  </section>;
}

function CurrentLoad({ live }: { live: Live }) {
  const active = Object.values(live.active).reduce((n, count) => n + count, 0);
  const waiting = Object.values(live.waiting).reduce((n, count) => n + count, 0);
  return <section className="usage-side">
    <div className="flex items-center gap-2">
      <h2>当前并发</h2>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400"><Activity size={14} />{active} / {live.parallel}</span>
      <span className="ml-auto text-xs text-muted-foreground">{waiting ? format(waiting) + " 题排队中" : "暂无排队"}</span>
    </div>
    <div className="usage-rates">{(Object.keys(lanes) as Lane[]).map(key => {
      const value = live.active[key] ?? 0;
      return <div key={key} className="flex items-center gap-3 text-xs">
        <span className="w-[7.5em] shrink-0">{lanes[key]}</span>
        <div className="flex h-2 min-w-0 flex-1 gap-0.5 overflow-hidden rounded-sm" aria-hidden>
          {Array.from({ length: live.lanes[key] }, (_, i) => <span key={i}
            className={"flex-1 " + (i < value ? "bg-teal-600" : "bg-muted")} />)}
        </div>
        <span className="w-12 text-right text-muted-foreground"><b className="font-medium text-foreground">{value}</b> / {live.lanes[key]}</span>
      </div>;
    })}</div>
  </section>;
}

function Daily({ student, open }: { student: StudentSettings; open: () => void }) {
  return <section className="usage-side">
    <div className="flex items-center gap-2">
      <h2>助教每日额度</h2>
      {!student.limits.enabled && <span className="text-xs text-amber-700">已停用</span>}
      <Button className="ml-auto" size="sm" variant="ghost" onClick={open}><SlidersHorizontal />调整</Button>
    </div>
    <div className="grid grid-cols-3 gap-y-3 py-4 text-right text-sm">
      <span /><span className="text-xs text-muted-foreground">提问次数</span><span className="text-xs text-muted-foreground">Token</span>
      <span className="text-left">每名学生</span><span>{format(student.limits.user_daily_requests)}</span><span>{format(student.daily.user_daily_tokens)}</span>
      <span className="text-left">每个班级</span><span>{format(student.daily.class_daily_requests)}</span><span>{format(student.daily.class_daily_tokens)}</span>
    </div>
    <p className="text-xs text-muted-foreground">个人额度跨班累计，每天 08:00 重置</p>
  </section>;
}

export function UsageOverview({ data, start, end, student, open }: {
  data: Report; start: string; end: string; student: StudentSettings | null; open: () => void;
}) {
  const n = data.summary;
  const metrics = [
    { label: "已回传 Token", value: format(n.tokens), detail: n.input == null || n.input + (n.output ?? 0) !== n.tokens ? "预算占用 " + format(n.budget)
      : "输入 " + format(n.input) + " · 输出 " + format(n.output) },
    { label: data.live ? "请求次数" : "提问次数", value: format(n.requests), detail: data.live
      ? (n.untracked ? "已记录重试 " : "重试 ") + format(n.retries) + " 次" : "模型调用 " + format(n.model_calls) + " 次" },
    data.live ? { label: "平均耗时", value: seconds(n.avg_ms), detail: n.cached == null ? "仅计有耗时记录的请求" : "命中缓存 " + format(n.cached) + " Token" }
      : { label: "提问学生", value: format(n.students), detail: "涉及 " + format(n.classes) + " 个班级" },
    { label: data.live ? "请求失败" : "失败或中断", value: format(n.failed), detail: n.requests
      ? "占比 " + (n.failed * 100 / n.requests).toFixed(1) + "%" : "暂无请求" },
  ];
  return <div className="usage-overview">
    <div className="usage-metrics">{metrics.map(item => <div key={item.label}>
      <span>{item.label}</span><strong>{item.value}</strong><span>{item.detail}</span>
    </div>)}</div>
    <div className="usage-charts">
      <Trend report={data} start={start} end={end} />
      {data.live ? <CurrentLoad live={data.live} /> : student ? <Daily student={student} open={open} /> :
        <section className="usage-side text-sm text-muted-foreground">
          <h2>助教每日额度</h2><Button className="mt-4" variant="outline" onClick={open}>查看设置<ChevronRight /></Button>
        </section>}
    </div>
  </div>;
}
