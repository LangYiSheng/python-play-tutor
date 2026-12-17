import { useState, useEffect } from "react";
import { Download, Settings2 } from "lucide-react";
import { request, errorMessage } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
type Row = Record<string, string | number>;
const columns = [
  "投稿",
  "采纳",
  "触达",
  "评价样本",
  "认可",
  "精选",
  "确认错误",
];
function group(rows: Row[]) {
  const result = new Map<string, Row>();
  for (const r of rows) {
    const id = String(r.学号 ?? r.作者);
    const current = result.get(id) ?? { 作者: r.作者, 学号: r.学号 };
    for (const c of columns)
      current[c] = Number(current[c] || 0) + Number(r[c]);
    result.set(id, current);
  }
  return Array.from(result.values());
}
export function CreationStatistics({ cid }: { cid: number }) {
  const [rows, set] = useState<Row[]>([]),
    [search, find] = useState(""),
    [error, fail] = useState(""),
    [hidden, hide] = useState<string[]>([]),
    [open, toggle] = useState(false),
    [page, move] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    request<Row[]>("/creation/" + cid + "/statistics", { signal: c.signal })
      .then((data) => set(group(data)))
      .catch((e) => {
        if (!c.signal.aborted) fail(errorMessage(e));
      });
    return () => c.abort();
  }, [cid]);
  const visible = rows.filter((r) =>
      (r.作者 + " " + r.学号).includes(search.trim()),
    ),
    cols = columns.filter((c) => !hidden.includes(c));
  function download() {
    const keys = ["作者", "学号", ...cols];
    const quote = (x: unknown) =>
      '"' +
      String(x ?? "")
        .replace(/^[=+@\-\s]/, "'$&")
        .replaceAll('"', '""') +
      '"';
    const csv = [keys, ...visible.map((r) => keys.map((c) => r[c]))]
      .map((r) => r.map(quote).join(","))
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    );
    a.download = "班级创作统计-" + cid + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  if (error) return <p role="alert">{error}</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {["投稿", "采纳", "认可", "确认错误"].map((c) => (
          <div key={c} className="rounded-xl border p-4">
            <p className="text-muted-foreground text-sm">{c}</p>
            <b className="text-2xl">
              {visible.reduce((n, r) => n + Number(r[c]), 0)}
            </b>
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
              {visible.slice(page * 10, page * 10 + 10).map((r) => (
                <TableRow key={String(r.学号 ?? r.作者)}>
                  <TableCell>
                    {r.作者}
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
          <p className="p-8 text-center text-muted-foreground">
            暂无符合条件的学生
          </p>
        )}
      </div>
      {visible.length > 10 && (
        <div className="flex justify-end items-center gap-2">
          <Button
            variant="outline"
            disabled={!page}
            onClick={() => move(page - 1)}
          >
            上一页
          </Button>
          {page + 1} / {Math.ceil(visible.length / 10)}
          <Button
            variant="outline"
            disabled={(page + 1) * 10 >= visible.length}
            onClick={() => move(page + 1)}
          >
            下一页
          </Button>
        </div>
      )}
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent>
          <DialogTitle>显示列</DialogTitle>
          {columns.map((c) => (
            <label key={c} className="flex gap-2">
              <input
                type="checkbox"
                checked={!hidden.includes(c)}
                onChange={(e) =>
                  hide(
                    e.target.checked
                      ? hidden.filter((x) => x !== c)
                      : [...hidden, c],
                  )
                }
              />
              {c}
            </label>
          ))}
        </DialogContent>
      </Dialog>
    </div>
  );
}
