import { useState, type FormEvent, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { ErrorNotice, Loading } from "@/components/common";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { lanes, root, type Lane, type Provider, type StudentSettings, type TeacherCap, type TeacherSettings } from "./usage-data";

type Controls = { close: (saved: boolean) => void; busy: (value: boolean) => void };
function Quantity({ label, value, change, min = 1, max = 32 }: {
  label: string; value: number; change: (value: number) => void; min?: number; max?: number;
}) {
  return <label className="grid min-w-0 gap-1.5">
    <span className="text-xs font-medium">{label}</span>
    <Input type="number" required min={min} max={max} value={Number.isFinite(value) ? value : ""}
      className="tabular-nums" onChange={event => change(event.currentTarget.valueAsNumber)} />
  </label>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3">
    <h3 className="font-medium">{title}</h3>
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">{children}</div>
  </section>;
}

function Editor({ close, busy, body, url, warning, changed, children }: Controls & {
  body: unknown; url: string; warning?: string; changed: boolean; children: ReactNode;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !changed || warning) return;
    busy(true);
    setSaving(true);
    setError("");
    try {
      await api.put(url, body);
      toast.add({ title: "限额已更新，下次请求生效", type: "success" });
      close(true);
    } catch (e) { setError(errorMessage(e)); }
    finally { busy(false); setSaving(false); }
  }
  return <form onSubmit={save} className="min-h-0">
    <fieldset disabled={saving} className="grid max-h-[min(61dvh,620px)] gap-6 overflow-auto px-1 py-1">
      {children}
    </fieldset>
    <div className="mt-3"><ErrorNotice message={warning || error} /></div>
    <DialogFooter className="mt-4">
      <Button type="button" variant="ghost" disabled={saving} onClick={() => close(false)}>取消</Button>
      <Button type="submit" disabled={saving || !changed || !!warning}>{saving ? "保存中…" : "保存限额"}</Button>
    </DialogFooter>
  </form>;
}

function TeacherForm({ original, ...controls }: Controls & { original: TeacherSettings }) {
  const [draft, setDraft] = useState(original.limits);
  function field(key: Exclude<keyof TeacherCap, "providers">, label: string, max?: number, min?: number) {
    return <Quantity key={key} label={label} value={draft[key]} max={max} min={min}
      change={value => setDraft({ ...draft, [key]: value })} />;
  }
  return <Editor {...controls} body={{ revision: original.revision, limits: draft }} url={root}
    warning={draft.interactive_reserve >= draft.parallel ? "请为生成和复审至少留出 1 个并发位置。" : ""}
    changed={JSON.stringify(draft) !== JSON.stringify(original.limits)}>
    <Section title="并发上限">
      {field("parallel", "全站命题")}{field("teacher", "每位教师")}{field("job", "每批题目")}
      {field("interactive_reserve", "为改题和配题预留", 31, 0)}
      {(Object.keys(lanes) as Lane[]).map(key => field(key, lanes[key]))}
    </Section>
    <Section title="调用额度">
      {field("rpm", "每分钟请求", 10000)}{field("tpm", "每分钟 Token", 100000000)}
      {field("teacher_day", "每位教师每日 Token", 100000000)}{field("course_day", "每门课每日 Token", 500000000)}
    </Section>
    <details className="space-y-4">
      <summary className="cursor-pointer select-none font-medium">服务商限额</summary>
      {Object.entries(original.providers).map(([id, name]) => {
        const own = draft.providers[id];
        function providerField(key: keyof Provider, label: string, max?: number) {
          return <Quantity label={label} max={max} value={own?.[key] ?? draft[key]} change={value => {
            const initial = own ?? { parallel: draft.parallel, rpm: draft.rpm, tpm: draft.tpm };
            setDraft({ ...draft, providers: { ...draft.providers, [id]: { ...initial, [key]: value } } });
          }} />;
        }
        return <fieldset className="grid grid-cols-2 items-end gap-4 sm:grid-cols-4" key={id}>
          <div className="min-w-0">
            <p className="truncate font-medium" title={name}>{name}</p>
            {own ? <Button type="button" size="sm" variant="ghost" onClick={() => {
              const next = { ...draft.providers };
              delete next[id];
              setDraft({ ...draft, providers: next });
            }}><RotateCcw />恢复跟随</Button> : <span className="text-xs text-muted-foreground">跟随全站</span>}
          </div>
          {providerField("parallel", "并发上限")}{providerField("rpm", "每分钟请求", 10000)}{providerField("tpm", "每分钟 Token", 100000000)}
        </fieldset>;
      })}
      <p className="text-xs text-muted-foreground">同一服务商的多个模型共用限额，仍受全站上限约束。</p>
    </details>
  </Editor>;
}

function StudentForm({ original, ...controls }: Controls & { original: StudentSettings }) {
  const [draft, setDraft] = useState(original);
  const { limits, daily } = draft;
  function field(key: Exclude<keyof StudentSettings["limits"], "enabled">, label: string, min: number, max: number) {
    return <Quantity label={label} min={min} max={max} value={limits[key]}
      change={value => setDraft({ ...draft, limits: { ...limits, [key]: value } })} />;
  }
  function perDay(key: keyof StudentSettings["daily"], label: string) {
    return <Quantity label={label} min={0} max={key === "class_daily_requests" ? 10000000 : 1000000000} value={daily[key]}
      change={value => setDraft({ ...draft, daily: { ...daily, [key]: value } })} />;
  }
  const warning = limits.compression_threshold + limits.output_tokens + 2048 >= limits.context_window
    ? "压缩阈值与输出上限之和须比上下文上限少 2048 Token 以上。"
    : limits.request_tokens < limits.context_window ? "每次提问的 Token 预算不得小于上下文上限。" : "";
  return <Editor {...controls} warning={warning} url={root + "/assistant"}
    body={draft} changed={JSON.stringify(draft) !== JSON.stringify(original)}>
    <label className="flex items-center gap-2 font-medium">
      <Switch checked={limits.enabled} onCheckedChange={enabled => setDraft({ ...draft, limits: { ...limits, enabled } })} />
      开放学生答疑
    </label>
    <Section title="每日额度">
      {field("user_daily_requests", "每人提问次数", 0, Number.MAX_SAFE_INTEGER)}
      {perDay("user_daily_tokens", "每人 Token")}{perDay("class_daily_requests", "每班提问次数")}{perDay("class_daily_tokens", "每班 Token")}
    </Section>
    <details className="space-y-4" open={warning ? true : undefined}>
      <summary className="cursor-pointer select-none font-medium">单次请求与上下文</summary>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {field("context_window", "上下文 Token", 8192, 2000000)}{field("compression_threshold", "压缩阈值 Token", 4096, 1900000)}
        {field("output_tokens", "回复上限 Token", 128, 8192)}{field("request_tokens", "提问预算 Token", 8192, 2000000)}
        {field("model_calls", "模型调用次数", 1, 20)}{field("tool_calls", "工具调用次数", 0, 40)}
        {field("timeout_seconds", "超时时间（秒）", 10, 300)}
      </div>
    </details>
  </Editor>;
}

export function LimitDialog({ student, ...controls }: Controls & { student: boolean }) {
  const teacherConfig = useResource<TeacherSettings>(student ? null : root);
  const studentConfig = useResource<StudentSettings>(student ? root + "/assistant" : null);
  const { error, loading, reload } = student ? studentConfig : teacherConfig;
  return <DialogContent className="sm:max-w-3xl">
    <DialogHeader>
      <DialogTitle>{student ? "助教额度" : "命题并发与额度"}</DialogTitle>
      <DialogDescription>
        {student ? "个人额度跨班共用，任一项设为 0 将暂停提问。" : "各项上限同时生效。预留 2 个位置时，改题和配题各保留 1 个。"}每日额度于北京时间 08:00 重置。
      </DialogDescription>
    </DialogHeader>
    {loading && <Loading rows={4} />}
    {error && <><ErrorNotice message={error} /><Button variant="outline" onClick={reload}>重试</Button></>}
    {studentConfig.data && <StudentForm original={studentConfig.data} {...controls} />}
    {teacherConfig.data && <TeacherForm original={teacherConfig.data} {...controls} />}
  </DialogContent>;
}
