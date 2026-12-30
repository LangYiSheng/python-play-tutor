import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react";
import { ListEmpty } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { format, laneLabel, seconds, type Report, type Row, type SortKey, type View } from "./usage-data";

type Params = {
  data: Report; size: number; view: View; sort: SortKey; descending: boolean;
  filtered: boolean; reset: () => void; drill: (row: Row) => void;
  reorder: (key: SortKey) => void; page: (value: number) => void; resize: (value: number) => void;
};

const titles = { features: "命题功能", models: "模型 / 服务商", classes: "班级 / 课程", students: "学生 / 学号" };
const hint = "mt-1 truncate text-xs font-normal text-muted-foreground";
function Identity({ view, row, providers }: { view: View; row: Row; providers: Report["providers"] }) {
  const primary = view === "classes" ? row.classroom : view === "students" ? row.student
    : view === "models" ? row.model || "未记录模型" : laneLabel(row.lane);
  const secondary = view === "classes" ? row.course : view === "students" ? row.student_id
    : view === "models" ? providers?.[row.provider_id ?? ""] : null;
  return <div className="max-w-52">
    <p className="truncate font-medium" title={primary}>{primary || "—"}</p>
    {secondary && <p className={hint} title={secondary}>{secondary}</p>}
    {row.cooldown && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
      冷却至 {new Date(row.cooldown).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai" })}</p>}
  </div>;
}

export function UsageTable({ data, size, view, sort, descending, filtered, reset, drill, reorder, page, resize }: Params) {
  const teacher = !!data.live;
  const detail = view === "models" || view === "students";
  function head(key: SortKey, label: string) {
    const selected = sort === key;
    const Icon = !selected ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
    return <TableHead data-column-label={label} className="text-right" aria-sort={selected ? (descending ? "descending" : "ascending") : undefined}>
      <button type="button" className="inline-flex items-center gap-1 py-1 hover:text-foreground" onClick={() => reorder(key)}>
        {label}<Icon size={12} className={selected ? "text-foreground" : "opacity-50"} />
      </button>
    </TableHead>;
  }
  if (!data.rows.length) return <div className="rounded-xl border"><ListEmpty filtered={filtered} reset={reset}
    title="所选时段暂无记录" description="换一个日期范围，或在产生新请求后刷新。" /></div>;
  return <ManagementTable toolsId="usage-columns" className="tabular-nums"
    externalPagination={{ page: data.page, size, total: data.total, onPage: page, onSize: resize }}>
    <TableHeader><TableRow>
      <TableHead>{titles[view]}</TableHead>
      {view === "models" && <TableHead>功能</TableHead>}
      {view === "students" && <TableHead>提问时的班级</TableHead>}
      {view === "classes" && <TableHead className="text-right">提问人数</TableHead>}
      {head("tokens", "已回传 Token")}
      {head("budget", "预算占用")}
      {head("requests", teacher ? "请求" : "提问")}
      {teacher ? <TableHead className="text-right">重试</TableHead> : head("model_calls", "模型调用")}
      {head("failed", teacher ? "失败" : "失败或中断")}
      {head("avg_ms", "平均耗时")}
      {!detail && <TableHead className="text-right">操作</TableHead>}
    </TableRow></TableHeader>
    <TableBody>{data.rows.map(row => <TableRow key={JSON.stringify([row.provider_id, row.model, row.lane, row.classroom_id, row.user_id])}>
      <TableCell><Identity view={view} row={row} providers={data.providers} /></TableCell>
      {view === "models" && <TableCell>{laneLabel(row.lane)}</TableCell>}
      {view === "students" && <TableCell><Identity view="classes" row={row} providers={undefined} /></TableCell>}
      {view === "classes" && <TableCell className="text-right">{format(row.students)}</TableCell>}
      <TableCell className="text-right">
        <span className="font-medium">{format(row.tokens)}</span>
        {row.input != null && row.input + (row.output ?? 0) === row.tokens &&
          <p className={hint}>输入 {format(row.input)} · 输出 {format(row.output)}</p>}
        {!!row.missing && <p className={hint}>{format(row.missing)} 次记录不全</p>}
      </TableCell>
      <TableCell className="text-right">{format(row.budget)}</TableCell>
      <TableCell className="text-right">{format(row.requests)}</TableCell>
      <TableCell className="text-right">{teacher ? row.untracked === row.requests ? "—"
        : format(row.retries) + (row.untracked ? " *" : "") : format(row.model_calls)}</TableCell>
      <TableCell className={"text-right" + (row.failed ? " text-amber-700 dark:text-amber-400" : "")}>{format(row.failed)}</TableCell>
      <TableCell className="text-right">{seconds(row.avg_ms)}</TableCell>
      {!detail && <TableCell className="text-right">
        <Button variant="ghost" size="sm" onClick={() => drill(row)}>{teacher ? "查看模型" : "查看学生"}<ChevronRight /></Button>
      </TableCell>}
    </TableRow>)}</TableBody>
  </ManagementTable>;
}
