import { useState } from "react";
import { ArrowRight, Box, Check, ChevronRight, Mic, Plus, Volume2 } from "lucide-react";
import { ErrorNotice, Loading, PageHeader } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { SettingsActions } from "@/components/settings-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { useResource } from "@/lib/use-resource";
import { GlobalSettings } from "./settings";
import { ProviderDialog, protocols, kinds, efforts } from "./provider-dialog";

export type Model = {
  id: string; kind: keyof typeof kinds; context?: number | null;
  vision?: boolean | null; efforts?: string[] | null; voice?: string;
};
export type Provider = {
  id: string; name: string; base_url: string; protocol: keyof typeof protocols;
  models: Model[]; builtin?: boolean; key_configured?: boolean;
};
type Target = { provider: string; model: string; effort: string; ready?: boolean };
type Bindings = Record<string, Target>;
export type Catalog = {
  revision: number; providers: Provider[]; bindings: Bindings; defaults: Bindings;
  groups: { id: string; title: string; tasks: Record<string, string> }[];
  special: Record<string, string>; efforts: string[]; asr_models: string[];
};
const endpoint = "/admin/model-catalog";

function assignmentKey(target: Target) { return target.provider + "/" + target.model; }

function vendor(provider: Provider) {
  if (!URL.canParse(provider.base_url)) return "";
  const host = new URL(provider.base_url).hostname;
  if (host === "api.deepseek.com") return "DeepSeek";
  if (host === "api.openai.com") return "OpenAI";
  if (host === "dashscope.aliyuncs.com" || host.endsWith(".maas.aliyuncs.com")) return "阿里云百炼";
  return "";
}

function vendorGroups(providers: Provider[], kind: string) {
  type Entry = { model: Model; names: string[]; hints: Set<string> };
  const groups = new Map<string, { title: string; connections: Provider[]; models: Map<string, Entry> }>();
  for (const provider of providers) {
    const brand = vendor(provider);
    const key = brand || provider.id;
    const group = groups.get(key) || { title: brand || provider.name, connections: [] as Provider[], models: new Map<string, Entry>() };
    group.connections.push(provider);
    for (const model of provider.models) {
      if (kind !== "all" && model.kind !== kind) continue;
      const id = model.kind + "/" + model.id;
      const entry: Entry = group.models.get(id) || { model, names: [], hints: new Set() };
      entry.names.push(provider.name);
      entry.hints.add(modelHint(model));
      group.models.set(id, entry);
    }
    groups.set(key, group);
  }
  return [...groups.entries()];
}

function modelHint(model: Model) {
  if (model.kind === "tts") return "音色 · " + model.voice;
  if (model.kind === "asr") return "语音转文字";
  return [
    model.context && model.context.toLocaleString() + " tokens",
    model.vision != null && (model.vision ? "支持图片" : "仅文字"),
    model.efforts?.length && "思考 · " + model.efforts.map(e => efforts[e]).join(" / "),
  ].filter(Boolean).join("　") || "能力未确认";
}

function Library({ data, reload, onSwitch }: { data: Catalog; reload: () => void; onSwitch: () => void }) {
  const [editor, setEditor] = useState<Provider | null | undefined>();
  const [legacy, setLegacy] = useState<"student" | "speech" | "authoring">();
  const [kind, setKind] = useState("all");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [managing, setManaging] = useState("");
  if (legacy) return <GlobalSettings initial={legacy} onBack={() => { setLegacy(undefined); reload(); }} />;
  const providers = data.providers.filter(p => kind === "all" || p.models.some(m => m.kind === kind));
  return <div className="space-y-5">
    <PageHeader title="模型库" description="管理服务商连接和可选模型，已保存的密钥不会显示。">
      <Button variant="outline" onClick={onSwitch}>功能用模<ArrowRight /></Button>
      <Button onClick={() => setEditor(null)}><Plus />添加服务商</Button>
    </PageHeader>
    <Tabs value={kind} onValueChange={setKind}>
      <TabsList aria-label="模型类型">
        <TabsTrigger value="all">全部</TabsTrigger>
        {Object.entries(kinds).map(([k, label]) => <TabsTrigger key={k} value={k}>{label}</TabsTrigger>)}
      </TabsList>
    </Tabs>
    {!providers.length && <div className="rounded-xl border p-10 text-center text-sm text-muted-foreground">
      <p>还没有登记{kinds[kind as Model["kind"]]}</p>
      <Button size="sm" variant="outline" className="mt-3" onClick={() => setEditor(null)}><Plus/>添加服务商</Button>
    </div>}
    {vendorGroups(providers, kind).map(([id, group]) => {
      const models = [...group.models.values()];
      const showAll = expanded.includes(id);
      const ready = group.connections.filter(p => p.key_configured && p.base_url).length;
      return <section key={id} className="overflow-hidden rounded-xl border text-sm">
        <header className="flex flex-wrap items-center gap-3 bg-muted/40 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{group.title}</strong>
              <span className="text-xs text-muted-foreground">{models.length} 个模型</span>
              {ready === group.connections.length
                ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Check className="size-3"/>已配置</span>
                : <span className="text-xs text-muted-foreground">{group.connections.length - ready} 个连接待配置</span>}
            </div>
          </div>
          <Button size="sm" variant="outline" aria-expanded={managing === id} onClick={() => setManaging(managing === id ? "" : id)}>
            管理连接 · {group.connections.length}<ChevronRight className={managing === id ? "rotate-90" : ""}/>
          </Button>
        </header>
        {managing === id && group.connections.map(provider => <div className="flex flex-wrap items-center gap-3 border-t px-4 py-3" key={provider.id}>
          <div className="min-w-0 flex-1">
            <strong>{provider.name}</strong>
            <span className="ml-2 text-xs text-muted-foreground">{protocols[provider.protocol]} · {provider.key_configured ? "密钥已配置" : "待配置"}</span>
            <p className="mt-1 truncate text-xs text-muted-foreground">{provider.base_url || "尚未设置 API 地址"}</p>
          </div>
          {provider.builtin && <Button size="sm" variant="ghost" aria-label={"配置 " + provider.name}
            onClick={() => setLegacy(provider.id === "student" ? "student" : provider.id === "speech" ? "speech" : "authoring")}>
            基础连接
          </Button>}
          {(!provider.builtin || (provider.id !== "speech" && provider.key_configured && provider.base_url.startsWith("https://") && provider.models.length > 0)) &&
            <Button size="sm" variant="outline" aria-label={"管理 " + provider.name} onClick={() => setEditor(provider)}>
              管理模型<ChevronRight />
            </Button>}
        </div>)}
        {models.slice(0, showAll ? models.length : 6).map(({model, names, hints}) => {
          const Icon = model.kind === "chat" ? Box : model.kind === "asr" ? Mic : Volume2;
          return <div key={model.kind + "/" + model.id} className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-2 border-t px-4 py-3 md:grid-cols-[120px_minmax(0,1fr)_minmax(240px,1fr)]">
            <span className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="size-4"/>{kinds[model.kind]}</span>
            <div className="min-w-0 break-all">
              <span className="font-medium">{model.id}</span>
              {names.length < group.connections.length && <p className="mt-1 text-xs text-muted-foreground">{names.join("、")}</p>}
            </div>
            <span className="col-start-2 text-xs text-muted-foreground md:col-start-auto">
              {model.kind === "asr" && model.id !== data.asr_models[0] ? "实时转写 · 需另行开通权限" :
                hints.size > 1 ? "能力按连接分别设置" : modelHint(model)}
            </span>
          </div>;
        })}
        {models.length > 6 && <Button className="m-2" size="sm" variant="ghost" onClick={() =>
          setExpanded(showAll ? expanded.filter(k => k !== id) : [...expanded, id])
        }>{showAll ? "收起" : "查看全部 " + models.length + " 个模型"}</Button>}
      </section>;
    })}
    {editor !== undefined && <ProviderDialog value={editor} data={data} close={() => setEditor(undefined)}
      saved={() => { setEditor(undefined); reload(); }} />}
  </div>;
}

function Assignment({ data, reload, onSwitch }: { data: Catalog; reload: () => void; onSwitch: () => void }) {
  const [draft, setDraft] = useState<Bindings>(data.bindings);
  const [saved, setSaved] = useState<Bindings>(data.bindings);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = data.providers.filter(p => p.key_configured && p.base_url).flatMap(p =>
    p.models.map(m => ({ id: p.id + "/" + m.id, provider: p.id, model: m,
      name: [vendor(p), p.name, m.id].filter(Boolean).join(" · ") })));
  const changes = Object.keys(data.defaults).filter(id => JSON.stringify(saved[id]) !== JSON.stringify(draft[id]));
  useDraft(changes.length > 0);
  function update(id: string, value?: Target) {
    const next = { ...draft };
    if (value) next[id] = value; else delete next[id];
    setDraft(next); setError("");
  }
  function field(id: string, title: string, parent = "") {
    const base = data.defaults[id];
    const inherited = draft[parent] || base;
    const current = draft[id] || inherited;
    const available = options.filter(opt => id === "vision" ? opt.model.kind === "chat" && opt.model.vision
      : opt.model.kind === (id === "asr" || id === "tts" ? id : "chat"));
    const selected = available.find(opt => opt.id === assignmentKey(current));
    const auto = draft[parent] ? "跟随该组" : "沿用基础连接";
    const label = inherited.ready === false ? "未配置" :
      available.find(opt => opt.id === assignmentKey(inherited))?.name ?? inherited.model;
    const levels = selected?.model.efforts;
    const voice = id === "asr" || id === "tts";
    return <div className="grid grid-cols-[minmax(0,1fr)_112px] items-center gap-2 border-t py-3 sm:grid-cols-[minmax(128px,1fr)_minmax(180px,2fr)_minmax(112px,1fr)]" key={id}>
      <div className="col-span-2 text-sm sm:col-span-1">
        <span className={parent ? "" : "font-medium"}>{title}</span>
      </div>
      <SelectField className="w-full min-w-0" aria-label={title + "模型"} value={draft[id] ? assignmentKey(current) : "auto"}
        onValueChange={value => {
          const choice = available.find(opt => opt.id === value);
          update(id, choice ? { provider: choice.provider, model: choice.model.id, effort: "" } : undefined);
        }}>
        <option value="auto">{auto + " · " + label}</option>
        {draft[id] && !selected && <option disabled value={assignmentKey(current)}>原模型不可用，请更换</option>}
        {available.map(opt => <option key={opt.id} value={opt.id}>{opt.name}</option>)}
      </SelectField>
      {voice ? <span className="text-xs text-muted-foreground">{id === "asr" ?
        current.model && current.model !== data.asr_models[0] ? "实时转写需另行开通权限" : "短语音识别" : "语音合成"}</span>
      : <SelectField className="w-full" disabled={!draft[id] || !levels?.length} aria-label={title + "思考等级"}
          value={current.effort || "default"}
          onValueChange={v => update(id, { ...current, effort: v === "default" ? "" : v })}>
          <option value="default">模型默认</option>
          {[...new Set([...(levels || []), current.effort].filter(Boolean))].map(e => <option key={e} value={e}>{efforts[e] || e}</option>)}
        </SelectField>}
    </div>;
  }
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await api.put<Catalog>(endpoint + "/bindings", { bindings: draft, expected_revision: data.revision });
      setDraft(result.bindings); setSaved(result.bindings); reload();
      toast.add({ title: "功能用模已更新", type: "success" });
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); setConfirm(false); }
  }
  return <div className="space-y-4">
    <PageHeader title="功能用模" description="按组选择默认模型，也可以单独指定。思考等级以模型库登记的能力为准。">
      <Button variant="outline" onClick={onSwitch}>模型库<ArrowRight /></Button>
    </PageHeader>
    <ErrorNotice message={error}/>
    {data.groups.map(group => {
      const count = Object.keys(group.tasks).filter(k => draft[k]).length;
      return <section key={group.id} className="rounded-xl border px-4">
        <h2 className="py-3 text-sm font-semibold">{group.title}</h2>
        {field(group.id, group.title + "默认")}
        <details>
          <summary className="cursor-pointer border-t py-3 text-xs text-muted-foreground">
            单独指定 {Object.keys(group.tasks).length} 项功能{count > 0 && " · 已指定 " + count + " 项"}
          </summary>
          {Object.entries(group.tasks).map(([key, title]) => field(key, title, group.id))}
        </details>
      </section>;
    })}
    <section className="rounded-xl border px-4">
      <h2 className="py-3 text-sm font-semibold">图像与语音</h2>
      {Object.entries(data.special).map(([id, title]) => field(id, title))}
    </section>
    <SettingsActions dirty={!!changes.length} busy={busy} onCancel={() => { setDraft(saved); setError(""); }} onSave={() => setConfirm(true)} />
    <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>保存 {changes.length} 项用模设置？</DialogTitle>
          <DialogDescription>新请求会使用调整后的模型。修改组默认模型会同时影响跟随该组的功能。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>取消</Button>
          <Button disabled={busy} onClick={() => void save()}>确认保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

export function ModelCenter({ assignment, onSwitch }: { assignment: boolean; onSwitch: () => void }) {
  const {data, loading, error, reload} = useResource<Catalog>(endpoint);
  if (loading) return <Loading />;
  const View = assignment ? Assignment : Library;
  return <>
    {error && <div className="space-y-2"><ErrorNotice message={error}/><Button variant="outline" onClick={reload}>重试</Button></div>}
    {data && <View key={data.revision} data={data} reload={reload} onSwitch={onSwitch} />}
  </>;
}
