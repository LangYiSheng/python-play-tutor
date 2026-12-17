import { useState } from "react";
import { request } from "../../lib/api";
import { Button } from "../../components/ui/button";

type Entry = {
  id: string;
  state: string;
  featured: boolean;
  data: {
    title: string;
    prompt: string;
    options: string;
    answer: string;
    explanation: string;
    citation: number;
  };
};
type Row = {
  title: string;
  question: string;
  status: string;
  revision: number;
  vote: number;
  report: boolean;
  resolved: boolean;
  reason: string;
  note: string;
};
export function PracticeRatings({
  cid,
  roomName,
}: {
  cid: number;
  roomName: string;
}) {
  const [entries, review] = useState<Entry[]>([]);
  const [stats, report] = useState<Record<string, string | number>[]>([]);
  function download() {
    const escape = (x: unknown) =>
      '"' +
      String(x)
        .replace(/^[=+@\-\s]/, "'$&")
        .replaceAll('"', '""') +
      '"';
    const csv = [
      Object.keys(stats[0] || {}),
      ...stats.map((r) => Object.values(r)),
    ]
      .map((row) => row.map(escape).join(","))
      .join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    );
    link.download = "班级创作统计-" + cid + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  async function decide(w: Entry, action: string) {
    try {
      await request(`/creation/${cid}/review/${w.id}?action=${action}`, {
        method: "POST",
      });
      await load();
    } catch (e) {
      show(String(e));
    }
  }
  const [rows, set] = useState<Row[]>([]);
  const [error, show] = useState("");
  async function load(row?: Row, action?: string) {
    try {
      if (row)
        await request(
          `/creation/${cid}/moderate?qid=${encodeURIComponent(row.question)}&action=${action}`,
          { method: "POST" },
        );
      report(
        await request<Record<string, string | number>[]>(
          `/creation/${cid}/statistics`,
        ),
      );
      review(await request<Entry[]>(`/creation/${cid}/reviews`));
      set(await request<Row[]>(`/creation/${cid}/feedback`));
      show("");
    } catch (e) {
      show(String(e));
    }
  }
  return (
    <details
      className="rounded-lg border p-3"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary className="cursor-pointer">
        {roomName} · 本班练习反馈与学生投稿
      </summary>
      <p className="text-sm text-muted-foreground">
        请在题库修正后复核。暂停课程题目会影响同课程各班，并结束相关在途轮次。
      </p>
      {error}
      <h3>本班学生投稿 · {stats.length} 份</h3>
      <Button disabled={!stats.length} onClick={download}>
        导出创作统计
      </Button>
      {stats.map((r, i) => (
        <p key={i}>
          {Object.entries(r)
            .map(([k, v]) => k + " " + v)
            .join(" · ")}
        </p>
      ))}
      {entries.map((w) => (
        <article key={w.id} className="space-y-2 border-t py-3">
          <strong>
            {w.data.title} · 课件第 {w.data.citation} 页
          </strong>
          <p>{w.data.prompt}</p>
          <p className="whitespace-pre-line">{w.data.options}</p>
          <p>
            答案 {w.data.answer} · {w.data.explanation}
          </p>
          <Button
            onClick={() =>
              void decide(w, w.state === "accepted" ? "pause" : "accept")
            }
          >
            {w.state === "accepted"
              ? "暂停投放"
              : w.state === "paused"
                ? "复核并恢复"
                : "采纳"}
          </Button>
          {w.state === "accepted" && (
            <Button variant="outline" onClick={() => void decide(w, "error")}>
              确认错误并暂停
            </Button>
          )}
          {w.state === "review" && (
            <Button variant="outline" onClick={() => void decide(w, "return")}>
              退回修改
            </Button>
          )}
          {w.state === "accepted" && (
            <Button
              variant="outline"
              onClick={() =>
                void decide(w, w.featured ? "unfeature" : "feature")
              }
            >
              {w.featured ? "取消精选" : "教师精选"}
            </Button>
          )}
        </article>
      ))}
      {rows.map((r, i) => (
        <div
          key={i}
          className="flex flex-wrap items-center gap-3 border-t py-2"
        >
          <strong>
            {r.title} · v{r.revision}
          </strong>
          {r.report ? "问题报告" : ""}{" "}
          {r.vote === 1 ? "有帮助" : r.vote === -1 ? "没帮助" : ""} {r.reason}{" "}
          {r.note}
          <Button
            variant="outline"
            onClick={() =>
              void load(r, r.status === "ready" ? "pause" : "resume")
            }
          >
            {r.status === "ready" ? "暂停" : "恢复"}
          </Button>
          {!r.resolved && (
            <Button onClick={() => void load(r, "resolve")}>
              本题复核完成
            </Button>
          )}
        </div>
      ))}
    </details>
  );
}
