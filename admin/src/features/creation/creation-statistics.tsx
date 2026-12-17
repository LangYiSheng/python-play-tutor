import { useState, useEffect } from "react";
import { Download, Settings2 } from "lucide-react";
import { request, errorMessage } from "@/lib/api";
import { SelectField } from "@/components/select-field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
type Row = Record<string, string | number>;
const columns = ["投稿", "采纳", "触达", "评价样本", "认可", "精选", "确认错误"];
type Stats = { items: Row[]; sums: Row; authors: number; enrolled: number; total: number };
type StudentWork = { title: string; accepted: boolean; likes: number; reach: number; featured: boolean };
export function CreationStatistics({ cid }: { cid: number }) {
  const [data, set] = useState<Stats>(),
    [search, find] = useState(""),
    [scope, filter] = useState("all"),
    [student, select] = useState<Row>(),
    [works, show] = useState<StudentWork[]>(),
    [workError, setWorkError] = useState(""),
    [workPage, flip] = useState(1),
    [error, fail] = useState(""),
    [hidden, hide] = useState<string[]>([]),
    [open, toggle] = useState(false),
    [page, move] = useState(0);
  const url = "/creation/" + cid + "/statistics?" + new URLSearchParams({ search, scope });
  useEffect(() => {
    const c = new AbortController();
    fail("");
    const timer = setTimeout(() => {
      request<Stats>(url + "&page=" + (page + 1), { signal: c.signal })
        .then((r) => {
          if (!c.signal.aborted) set(r);
        })
        .catch((e) => {
          if (!c.signal.aborted) fail(errorMessage(e));
        });
    }, 160);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [url, page]);
  useEffect(() => {
    if (!student) return;
    const c = new AbortController();
    show(undefined);
    setWorkError("");
    request<{ items: StudentWork[] }>(
      url + "&student=" + encodeURIComponent(student.学号!) + "&page=" + workPage,
      { signal: c.signal },
    )
      .then((r) => {
        if (!c.signal.aborted) show(r.items);
      })
      .catch((e) => {
        if (!c.signal.aborted) setWorkError(errorMessage(e));
      });
    return () => c.abort();
  }, [student, workPage, url]);
  const visible = data?.items ?? [],
    total = data?.total ?? 0,
    cols = columns.filter((c) => !hidden.includes(c));
  async function download() {
    let records: Row[];
    try {
      records = (await request<Stats>(url + "&export=true")).items;
    } catch (e) {
      fail(errorMessage(e));
      return;
    }
    const keys = ["作者", "学号", ...cols];
    const quote = (x: unknown) =>
      '"' +
      String(x ?? "")
        .replace(/^[=+@\-\s]/, "'$&")
        .replaceAll('"', '""') +
      '"';
    const csv = [keys, ...records.map((r) => keys.map((c) => r[c]))]
      .map((r) => r.map(quote).join(","))
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    a.download = "班级创作统计-" + cid + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }

  return (
    <div className="space-y-4">
      {error && <p role="alert">{error}</p>}
      <p className="text-sm text-muted-foreground">
        {data ? data.authors + " / " + data.enrolled + " 人已投稿" : "正在统计…"}　·　匹配 {total} 人
      </p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {["投稿", "采纳", "认可", "确认错误"].map((c) => (
          <div key={c} className="rounded-xl border p-4">
            <p className="text-muted-foreground text-sm">{c}</p>
            <b className="text-2xl">{data?.sums[c] ?? 0}</b>
          </div>
        ))}
      </div>
      <div className="border rounded-xl">
        <div className="p-3 flex gap-2 flex-wrap">
          <Input
            className="max-w-xs mr-auto"
            type="search"
            placeholder="搜索昵称或学号"
            value={search}
            onChange={(e) => {
              find(e.target.value);
              move(0);
            }}
          />
          <SelectField
            aria-label="投稿状态"
            value={scope}
            onValueChange={(v) => {
              filter(String(v));
              move(0);
            }}
          >
            <option value="all">全班学生</option>
            <option value="submitted">已投稿</option>
            <option value="none">未投稿</option>
          </SelectField>
          <Button variant="outline" onClick={() => toggle(true)}>
            <Settings2 />
            列设置
          </Button>
          <Button onClick={download} disabled={!visible.length}>
            <Download />
            导出统计
          </Button>
        </div>
        {visible.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>学生</TableHead>
                {cols.map((c) => (
                  <TableHead key={c}>{c === "触达" ? "触达人次" : c}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={String(r.学号 ?? r.作者)}>
                  <TableCell>
                    {Number(r.投稿) > 0 ? (
                      <button
                        className="font-medium underline underline-offset-4"
                        onClick={() => {
                          show(undefined);
                          setWorkError("");
                          select(r);
                          flip(1);
                        }}
                      >
                        {r.作者}
                      </button>
                    ) : (
                      r.作者
                    )}
                    <p className="text-muted-foreground text-xs">{r.学号}</p>
                  </TableCell>
                  {cols.map((c) => (
                    <TableCell key={c}>{r[c]}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="p-8 text-center text-muted-foreground">暂无符合条件的学生</p>
        )}
      </div>
      {total > 10 && (
        <div className="flex justify-end items-center gap-2">
          <Button variant="outline" disabled={!page} onClick={() => move(page - 1)}>
            上一页
          </Button>
          {page + 1} / {Math.ceil(total / 10)}
          <Button variant="outline" disabled={(page + 1) * 10 >= total} onClick={() => move(page + 1)}>
            下一页
          </Button>
        </div>
      )}
      <Dialog
        open={!!student}
        onOpenChange={(v) => {
          if (!v) select(undefined);
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-md">
          <DialogTitle className="pr-8 [overflow-wrap:anywhere]">
            {student?.作者} · 投稿作品
            <span className="ml-2 text-sm font-normal text-muted-foreground">{student?.投稿} 件</span>
          </DialogTitle>
          <div key={workPage} className="min-h-0 max-h-[60dvh] overflow-y-auto overscroll-contain divide-y">
            {workError ? (
              <p role="alert" className="text-destructive">
                {workError}
              </p>
            ) : !works ? (
              <p role="status">正在读取作品…</p>
            ) : !works.length ? (
              <p>本页暂无作品</p>
            ) : (
              works.map((w, i) => (
                <div key={i} className="py-2 pr-2 [overflow-wrap:anywhere]">
                  <b>{w.title}</b>
                  <p className="text-sm text-muted-foreground">
                    {w.accepted ? "已采纳" : "未采纳"}　触达 {w.reach} 人　认可 {w.likes} 人{" "}
                    {w.featured ? " · 教师精选" : ""}
                  </p>
                </div>
              ))
            )}
          </div>
          {Number(student?.投稿) > 10 && (
            <div className="flex items-center justify-end gap-2 border-t pt-3">
              <Button
                size="sm"
                variant="outline"
                disabled={workPage === 1}
                onClick={() => flip(workPage - 1)}
              >
                上一页
              </Button>
              <span className="tabular-nums">
                {workPage} / {Math.ceil(Number(student?.投稿) / 10)}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={workPage * 10 >= Number(student?.投稿)}
                onClick={() => flip(workPage + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent>
          <DialogTitle>显示列</DialogTitle>
          {columns.map((c) => (
            <label key={c} className="flex gap-2">
              <input
                type="checkbox"
                checked={!hidden.includes(c)}
                onChange={(e) => hide(e.target.checked ? hidden.filter((x) => x !== c) : [...hidden, c])}
              />
              {c}
            </label>
          ))}
        </DialogContent>
      </Dialog>
    </div>
  );
}
