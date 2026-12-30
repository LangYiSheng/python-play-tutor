import { useState } from "react";
import { ArrowRight, BookOpen, Bot, Check, ChevronDown, Files, Image, ListChecks, PencilRuler, RotateCcw, Search } from "lucide-react";
import { ErrorNotice, PageHeader } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { SettingsActions } from "@/components/settings-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { ServiceOptions } from "./service-options";
import { ProviderMark } from "./provider-mark";
import { efforts, endpoint, matches, vendor, type Bindings, type Catalog, type Target } from "./models";

const icons: Record<string, typeof Bot> = { authoring:PencilRuler, courseware:BookOpen, student:Bot, moderation:ListChecks, special:Image };

function assignmentKey(target: Target) { return target.provider + "/" + target.model; }
function availableModels(data: Catalog, id: string) {
  return data.providers.filter(p => p.key_configured && p.base_url).flatMap(p =>
    p.models.filter(m => id === "vision" ? m.kind === "chat" && m.vision :
      m.kind === (id === "asr" || id === "tts" ? id : "chat"))
      .map(m => ({ id: p.id + "/" + m.id, provider: p, model: m,
        name: [...new Set([vendor(p), p.name, m.id].filter(Boolean))].join(" · ") })));
}

function AssignmentRow({ data, id, title, parent, draft, update }: {
  data: Catalog; id: string; title: string; parent?: string; draft: Bindings;
  update: (id: string, target?: Target) => void;
}) {
  const [open, show] = useState(false);
  const [query, search] = useState("");
  const inherited = (parent && draft[parent]) || data.defaults[id];
  const current = draft[id] || inherited;
  const available = availableModels(data, id);
  const selected = available.find(o => o.id === assignmentKey(current));
  const visible = available.filter(o => matches(query, o.name));
  const model = selected?.model;
  const levels = model?.efforts || [];
  const status = !draft[id] && parent && (draft[parent] || (data.defaults[parent]?.model === current.model &&
    data.defaults[parent]?.effort === current.effort)) ? "跟随组默认" : "";
  function choose(value?: Target) { update(id, value); show(false); }
  return <div className="mc-rule" data-follow={!!status}>
    <div className="mc-function">
      <strong>{title}</strong>
      {parent && !status && <small className="mc-custom">单独设置</small>}
    </div>
    <Popover open={open} onOpenChange={next => {show(next); search("");}}>
      <PopoverTrigger className="mc-pick" aria-label={title + "模型"}
        title={[status, selected?.name].filter(Boolean).join(" · ")}>
        {selected && <ProviderMark provider={selected.provider}/>}
        <span className="mc-id">
          <strong>{model?.id || "选择模型"}</strong>
          {selected ? <small>{[...new Set([vendor(selected.provider), selected.provider.name].filter(Boolean))].join(" · ")}</small> :
            <small>{id === "vision" ? "请选择支持识图的模型" : current.ready === false ? "连接待配置" : "暂不可用"}</small>}
        </span>
        <ChevronDown/>
      </PopoverTrigger>
      <PopoverContent align="start" className="mc-pick-menu">
        <div className="mc-search"><Search/><Input type="search" value={query} placeholder="搜索模型或服务商"
          aria-label="搜索可用模型" onChange={e => search(e.target.value)}/></div>
        <div role="listbox" aria-label={title + "可用模型"} className="mc-picker-list">
          {!query && <button role="option" aria-selected={!draft[id]} onClick={() => choose()}>
            <RotateCcw/><span className="mc-id"><strong>{parent && draft[parent] ? "跟随组默认" : "恢复默认"}</strong>
              <small>{inherited.ready === false ? "未配置" : inherited.model}</small></span>
            {!draft[id] && <Check/>}
          </button>}
          {visible.map(opt => <button key={opt.id} role="option" aria-label={opt.name}
            aria-selected={!!draft[id] && opt.id === selected?.id}
            onClick={() => choose({provider:opt.provider.id, model:opt.model.id, effort:opt.id === selected?.id && levels.includes(current.effort) ? current.effort : ""})}>
            <ProviderMark provider={opt.provider}/>
            <span className="mc-id"><strong>{opt.model.id}</strong><small>{opt.provider.name}</small></span>
            {!!draft[id] && opt.id === selected?.id && <Check/>}
          </button>)}
          {!visible.length && <p className="p-3 text-center text-xs text-muted-foreground">
            {query ? "没有匹配的模型" : "模型库暂无可用模型"}
          </p>}
        </div>
      </PopoverContent>
    </Popover>
    {id === "tts" || id === "asr" ? <small className="break-all">{id === "tts" ? model?.voice :
      current.model && current.model !== data.asr_models[0] ? "实时转写需另行开通权限" : "短语音识别"}</small>
      : <SelectField className="w-full" disabled={!selected || !levels.length} aria-label={title + "思考等级"}
        value={current.effort || "default"}
        onValueChange={v => update(id, {provider:current.provider, model:current.model, effort: v === "default" ? "" : v})}>
        <option value="default">模型默认</option>
        {[...new Set([...levels, current.effort].filter(Boolean))].map(e =>
          <option key={e} value={e} disabled={!levels.includes(e)}>{efforts[e] || e}</option>)}
      </SelectField>}
    {draft[id] && <Button variant="ghost" size="icon-sm" aria-label={"重置" + title} title={parent ? "跟随默认" : "恢复默认"}
      onClick={() => update(id)}><RotateCcw/></Button>}
  </div>;
}

export function Assignment({ data, reload, onSwitch }: { data: Catalog; reload: () => void; onSwitch: () => void }) {
  const [draft, setDraft] = useState<Bindings>(data.bindings);
  const [saved, setSaved] = useState<Bindings>(data.bindings);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = [...data.groups, {id:"special",title:"图像与语音",tasks:data.special}];
  const [active, setActive] = useState(groups[0].id);
  const group = groups.find(g => g.id === active) || groups[0];
  const changes = Object.keys(data.defaults).filter(id => JSON.stringify(saved[id]) !== JSON.stringify(draft[id]));
  const labels = Object.assign({}, ...groups.map(g => ({[g.id]:g.title + "默认", ...g.tasks})));
  useDraft(changes.length > 0);
  function update(id: string, value?: Target) {
    const next = { ...draft };
    if (value) next[id] = value; else delete next[id];
    setDraft(next); setError("");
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
  const special = group.id === "special";
  return <div className="mc-page">
    <PageHeader title="功能用模">
      <Button variant="outline" onClick={onSwitch}>模型库<ArrowRight /></Button>
    </PageHeader>
    <ErrorNotice message={error}/>
    <div className="mc-workspace">
      <nav className="mc-nav" aria-label="功能分组">
        <h3>功能分组</h3>
        {groups.map(g => {
          const Icon = icons[g.id] || Files;
          const changed = [g.id,...Object.keys(g.tasks)].some(id => changes.includes(id));
          return <button key={g.id} aria-pressed={g.id === group.id} onClick={() => setActive(g.id)}>
            <Icon/>{g.title}<small>{changed ? "待保存" : Object.keys(g.tasks).length}</small>
          </button>;
        })}
      </nav>
      <section className="mc-content tab-panel-enter" key={group.id}>
        <div className="mc-heading">
          <h2>{group.title}</h2>
          {(active === "courseware" || active === "authoring" || special) &&
            <ServiceOptions service={special ? "speech" : "authoring"} reload={reload}/>}
        </div>
        <div className="mc-rule mc-columns" aria-hidden="true">
          <span>功能</span><span>使用模型</span><span>{special ? "参数" : "思考等级"}</span>
        </div>
        {!special && <div className="mc-default">
          <AssignmentRow {...{data,draft,update}} id={group.id} title={group.title + "默认"}/>
        </div>}
        {Object.entries(group.tasks).map(([key,title]) =>
          <AssignmentRow key={key} {...{data,draft,update}} id={key} title={title} parent={special ? undefined : group.id}/>)}
      </section>
    </div>
    <SettingsActions dirty={!!changes.length} busy={busy} onCancel={() => { setDraft(saved); setError(""); }} onSave={() => setConfirm(true)} />
    <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>保存 {changes.length} 项用模设置？</DialogTitle>
          <DialogDescription>新请求会使用调整后的模型。组默认设置同时应用到跟随该组的功能。</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[40dvh] space-y-2 overflow-y-auto">
          {changes.map(id => <li key={id} className="flex justify-between gap-2">
            <strong className="shrink-0">{labels[id]}</strong>
            <span className="min-w-0 break-all text-right">{draft[id] ? [draft[id].model, efforts[draft[id].effort]].filter(Boolean).join(" · ") : "恢复默认"}</span>
          </li>)}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>取消</Button>
          <Button disabled={busy} onClick={() => void save()}>确认保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
