import { useEffect, useState } from "react";
import { CircleHelp, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { ErrorNotice, Loading, PageHeader, TableSearch } from "@/components/common";
import { DateRangePicker } from "@/components/date-range-picker";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, errorMessage } from "@/lib/api";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { useResource } from "@/lib/use-resource";
import { LimitDialog } from "./authoring-limits";
import { UsageOverview } from "./usage-chart";
import { format, lanes, lastWeek, root, type Report, type Row, type SortKey, type StudentSettings, type View } from "./usage-data";
import { UsageTable } from "./usage-table";
import "./usage.css";

const defaults = {
  lane: "", provider: "", classroom: "", className: "", search: "", size: DEFAULT_PAGE_SIZE,
  page: 1, sort: "tokens" as SortKey, descending: true,
};
type Filters = typeof defaults & { view: View };
type Range = { start: string; end: string };

function request(scope: Filters, dates: Range, search: string) {
  const { view, lane, provider, classroom, size, page, sort, descending } = scope;
  const params = new URLSearchParams({ ...dates, view, page: String(page), size: String(size), sort, order: descending ? "desc" : "asc" });
  if (lane) params.set("lane", lane);
  if (provider) params.set("provider", provider);
  if (classroom) params.set("classroom", classroom);
  if (search.trim()) params.set("search", search.trim());
  return root + "/report?" + params;
}

function about(student: boolean) {
  return <Popover>
    <PopoverTrigger render={<Button size="sm" variant="ghost" className="text-xs text-muted-foreground" />}>
      <CircleHelp />统计口径
    </PopoverTrigger>
    <PopoverContent className="space-y-2 text-sm" align="end">
      <p>按北京时间的自然日和请求发起时间统计。预算占用包含预留或估算的 Token，实际用量只计服务商回传的部分。</p>
      {student ? <p>按提问时所在班级归属，排除教师体验账号。学生跨班时分别列出，顶部总人数去重。一次提问可能调用多次模型。</p> :
        <p>仅统计命题相关请求，包含重试和独立求解。实时并发为刷新时的全站情况，不随筛选变化。平均耗时仅计已记录耗时的请求。</p>}
    </PopoverContent>
  </Popover>;
}

function Dashboard({ student, dates, refresh, open, retry }: {
  student: boolean; dates: Range; refresh: number; open: () => void; retry: () => void;
}) {
  const [filters, setFilters] = useState<Filters>({ ...defaults, view: student ? "classes" : "features" });
  const { view, lane, provider, classroom, size, sort, descending, search } = filters;
  const query = useDebouncedQuery(search, { scopeKey: view });
  const url = request(filters, dates, query.committed);
  const [snapshot, setSnapshot] = useState<{ report: Report; dates: Range; url: string; refresh: number; view: View }>();
  const [failure, setFailure] = useState<{ url: string; refresh: number; message: string }>();
  const settings = useResource<StudentSettings>(student ? root + "/assistant" : null, refresh);
  const error = failure?.url === url && failure.refresh === refresh ? failure.message : "";
  const loading = snapshot?.url !== url || snapshot.refresh !== refresh;
  useEffect(() => {
    const controller = new AbortController();
    api.get<Report>(url, controller.signal).then(report => {
      if (!controller.signal.aborted) {
        setSnapshot({ report, dates, url, refresh, view });
        setFailure(undefined);
      }
    }).catch(e => {
      if (!controller.signal.aborted) setFailure({ url, refresh, message: errorMessage(e) });
    });
    return () => controller.abort();
  }, [dates, url, refresh, view]);
  function update(change: Partial<Filters>) {
    setFilters(prev => ({ ...prev, page: 1, ...change }));
  }
  function reset() {
    update({ ...defaults, size });
  }
  function drill(row: Row) {
    if (student) update({ view: "students", classroom: String(row.classroom_id), className: row.classroom, search: "" });
    else update({ view: "models", lane: row.lane });
  }
  const filtered = !!(search || provider || lane || classroom);
  const data = snapshot?.report;
  const providers = data?.providers ?? {};
  const summary = data?.summary;
  const searchLabel = view === "classes" ? "搜索班级或课程" : view === "students" ? "搜索姓名或学号" : "搜索模型名称";
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-2">
      <TableSearch label={searchLabel} value={search} maxLength={100} onValueChange={value => update({ search: value })} />
      {!student && <>
        <SelectField aria-label="命题功能" placeholder="全部功能" value={lane} onValueChange={value => update({ lane: value })}>
          <option value="">全部功能</option>
          {Object.entries(lanes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          <option value="legacy">早期记录</option>
        </SelectField>
        <SelectField aria-label="服务商" placeholder="全部服务商" value={provider} onValueChange={value => update({ provider: value })} className="max-w-52">
          <option value="">全部服务商</option>
          {Object.entries(providers).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          {provider && !providers[provider] && <option value={provider}>所选服务商</option>}
        </SelectField>
      </>}
      {classroom && <Button variant="outline" className="max-w-60" onClick={() => update({ classroom: "", className: "" })}>
        <span className="truncate">{filters.className}</span><X />
      </Button>}
      {filtered && <Button size="sm" variant="ghost" onClick={reset}>重置筛选</Button>}
      <div className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
        {loading && !error ? "正在更新…" : data ? new Date(data.as_of).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai" }) + " 更新" : ""}
        {about(student)}
      </div>
    </div>
    {(error || settings.error) && <div className="flex items-center gap-2">
      <ErrorNotice message={error || "助教额度未能加载，请稍后重试。"} />
      <Button variant="outline" onClick={retry}>重试</Button>
    </div>}
    {snapshot && !error ? <div aria-busy={loading} className={"space-y-5 transition-opacity" + (loading ? " opacity-60" : "")}>
      <UsageOverview data={snapshot.report} {...snapshot.dates} student={settings.data} open={open} />
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={view} onValueChange={value => update({ view: value as View, search: student ? "" : search, className: "", classroom: "" })}>
          <TabsList variant="default" aria-label="用量明细">
            <TabsTrigger value={student ? "classes" : "features"}>{student ? "按班级" : "按功能"}</TabsTrigger>
            <TabsTrigger value={student ? "students" : "models"}>{student ? "按学生" : "按模型"}</TabsTrigger>
          </TabsList>
        </Tabs>
        <span className="text-xs text-muted-foreground">共 {format(snapshot.report.total)} 项</span>
        <div className="ml-auto" id="usage-columns" />
      </div>
      {summary && (summary.missing > 0 || !!summary.untracked) && <p className="text-xs leading-relaxed text-muted-foreground">
        {summary.missing > 0 && format(summary.missing) + " 次请求缺少完整的 Token 记录。已回传用量仅统计已知部分，预算占用含预留或估算。"}
        {!!summary.untracked && "早期记录缺少重试次数，* 表示仅统计已知部分。"}
      </p>}
      <div inert={loading}>
        <UsageTable data={snapshot.report} view={snapshot.view} {...{ size, sort, descending, filtered, reset, drill }}
          reorder={key => update({ sort: key, descending: key !== sort || !descending })}
          page={page => update({ page })} resize={size => update({ size })} />
      </div>
    </div> : loading && !error && <Loading rows={7} />}
  </div>;
}

export function UsageSettings() {
  const [student, setStudent] = useState(false);
  const [dates, setDates] = useState(lastWeek);
  const [draft, setDraft] = useState<Range | null>(null);
  const [refresh, trigger] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const retry = () => trigger(v => v + 1);
  function change(start: string, end: string) {
    if (start && end && Date.parse(end) - Date.parse(start) <= 365 * 86400000) {
      setDraft(null);
      setDates({ start, end });
    } else setDraft({ start, end });
  }
  return <div className="usage-page space-y-5">
    <PageHeader title="用量与并发">
      <div><DateRangePicker {...(draft ?? dates)} change={change} /></div>
      <Button variant="outline" size="icon" aria-label="刷新用量" title="刷新用量" onClick={retry}><RefreshCw /></Button>
      <Button onClick={() => setOpen(true)}><SlidersHorizontal />{student ? "助教额度" : "并发与额度"}</Button>
    </PageHeader>
    <Tabs value={student ? "student" : "teacher"} onValueChange={value => setStudent(value === "student")}>
      <TabsList aria-label="用量管理">
        <TabsTrigger value="teacher">教师命题</TabsTrigger>
        <TabsTrigger value="student">学生助教</TabsTrigger>
      </TabsList>
    </Tabs>
    {draft && <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      {draft.end ? "请选择不超过 366 天的日期范围。" : "选好结束日期后将更新统计。"}
      <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>取消选择</Button>
    </div>}
    <Dashboard key={String(student)} {...{ dates, student, refresh, retry }} open={() => setOpen(true)} />
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      {open && <LimitDialog student={student} busy={setBusy} close={saved => { setOpen(false); if (saved) retry(); }} />}
    </Dialog>
  </div>;
}
