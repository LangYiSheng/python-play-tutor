import { useState } from "react";
import { ArrowRight, BookOpen, Bot, Check, ChevronDown, Files, AudioLines, ListChecks, PencilRuler, Link2, Save, Search, WandSparkles } from "lucide-react";
import { ErrorNotice, PageHeader } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { ServiceOptions } from "./service-options";
import { ProviderMark } from "./provider-mark";
import { efforts, endpoint, matches, providerLabel, recommended, vendor, type Bindings, type Catalog, type Target } from "./models";

const icons: Record<string, typeof Bot> = { authoring:PencilRuler, courseware:BookOpen, student:Bot, moderation:ListChecks, special:AudioLines };
const authoringLevels: Record<string, string> = {
  plan: "none", basic: "none", code_order: "low", code_compare: "low", code_input: "low", coding: "low",
};

function assignmentKey(target: Target) { return target.provider + "/" + target.model; }
function sameTarget(a: Target, b: Target) {
  return assignmentKey(a) === assignmentKey(b) && a.effort === b.effort;
}
function availableModels(data: Catalog, id: string) {
  return data.providers.filter(p => p.key_configured && p.base_url).flatMap(p =>
    p.models.filter(m => id === "vision" ? m.kind === "chat" && m.vision :
      m.kind === (id === "asr" || id === "tts" ? id : "chat"))
      .map(m => ({ id: p.id + "/" + m.id, provider: p, model: m,
        name: [providerLabel(p), m.id].join(" · ") })));
}

function effortOptions(data: Catalog, selected?: ReturnType<typeof availableModels>[number]) {
  if (!selected) return [];
  // Imported settings can contain Responses-only levels unsupported by the chat endpoint.
  const supported = vendor(selected.provider) === "OpenAI" ? recommended(data, selected.model.id)?.efforts : undefined;
  return (selected.model.efforts || []).filter(level => !supported || supported.includes(level));
}

function AssignmentRow({ data, id, title, parent, draft, update }: {
  data: Catalog; id: string; title: string; parent?: string; draft: Bindings;
  update: (id: string, target?: Target) => void;
}) {
  const [open, show] = useState(false);
  const [query, search] = useState("");
  const group = data.groups.find(g => g.id === parent);
  const groupSetting = parent ? draft[parent] || data.defaults[parent] : undefined;
  const current = draft[id] || (parent && draft[parent]) || data.defaults[id];
  const available = availableModels(data, id);
  const selected = available.find(o => o.id === assignmentKey(current));
  const visible = available.filter(o => matches(query, o.name));
  const model = selected?.model;
  const levels = effortOptions(data, selected);
  const status = group && groupSetting && (current.follow_model || (!draft[id] && sameTarget(groupSetting, current))) ?
    "跟随" + group.title : "";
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
          {selected ? <small>{providerLabel(selected.provider)}</small> :
            <small>{id === "vision" ? "请选择支持识图的模型" : current.ready === false ? "连接待配置" : "暂不可用"}</small>}
        </span>
        <ChevronDown/>
      </PopoverTrigger>
      <PopoverContent align="start" className="mc-pick-menu">
        <div className="mc-search"><Search/><Input type="search" value={query} placeholder="搜索模型或服务商"
          aria-label="搜索可用模型" onChange={e => search(e.target.value)}/></div>
        <div role="listbox" aria-label={title + "可用模型"} className="mc-picker-list">
          {!query && group && groupSetting && groupSetting.ready !== false && <button role="option"
            aria-selected={!!status} onClick={() => choose()}>
            <Link2/><span className="mc-id"><strong>跟随{group.title}</strong>
              <small>{[groupSetting.model,efforts[groupSetting.effort]].filter(Boolean).join(" · ")}</small></span>
            {status && <Check/>}
          </button>}
          {visible.map(opt => <button key={opt.id} role="option" aria-label={opt.name}
            aria-selected={!status && opt.id === selected?.id}
            onClick={() => choose({provider:opt.provider.id, model:opt.model.id, effort:opt.id === selected?.id && levels.includes(current.effort) ? current.effort : ""})}>
            <ProviderMark provider={opt.provider}/>
            <span className="mc-id"><strong>{opt.model.id}</strong><small>{opt.provider.name}</small></span>
            {!status && opt.id === selected?.id && <Check/>}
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
        onValueChange={v => update(id, {provider:current.provider, model:current.model, effort: v === "default" ? "" : v,
          ...(status && parent === "authoring" && v !== "default" ? {follow_model:true} : {})})}>
        <option value="default">模型默认</option>
        {[...new Set([...levels, current.effort].filter(Boolean))].map(e =>
          <option key={e} value={e} disabled={!levels.includes(e)}>{efforts[e] || e}</option>)}
      </SelectField>}

  </div>;
}

export function Assignment({ data, reload, onSwitch }: { data: Catalog; reload: () => void; onSwitch: () => void }) {
  const [draft, setDraft] = useState<Bindings>(data.bindings);
  const [saved, setSaved] = useState<Bindings>(data.bindings);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { vision, ...speech } = data.special;
  const groups = [...data.groups.map(g => g.id === "courseware" && vision ?
    {...g,tasks:{...g.tasks,vision}} : g), {id:"special",title:"语音服务",tasks:speech}];
  const [active, setActive] = useState(groups[0].id);
  const group = groups.find(g => g.id === active) || groups[0];
  const changes = Object.keys(data.defaults).filter(id => JSON.stringify(saved[id]) !== JSON.stringify(draft[id]));
  const labels = Object.assign({}, ...groups.map(g => ({[g.id]:g.title + "默认", ...g.tasks})));
  useDraft(changes.length > 0);
  function applyRecommended() {
    const next = { ...draft };
    const skipped: string[] = [];
    const models = availableModels(data, "authoring");
    let count = 0;
    for (const [id, level] of Object.entries(authoringLevels)) {
      if (!(id in group.tasks)) continue;
      const current = draft[id] || draft.authoring || data.defaults[id];
      if (current.effort === level) continue;
      const selected = models.find(item => item.id === assignmentKey(current));
      if (!effortOptions(data, selected).includes(level)) { skipped.push(group.tasks[id]); continue; }
      next[id] = {provider:current.provider, model:current.model, effort:level,
        ...(!draft[id] || draft[id].follow_model ? {follow_model:true} : {})};
      count++;
    }
    setDraft(next); setError("");
    toast.add({
      title: count ? `已填入 ${count} 项推荐，保存后生效` : skipped.length ? "没有可调整的思考等级" : "已是推荐等级",
      description: skipped.length ? `以下功能暂不能使用推荐等级，已保留原设置：${skipped.join("、")}` : undefined,
      type: skipped.length ? "warning" : "success",
    });
  }
  function update(id: string, value?: Target) {
    const next = { ...draft };
    if (value) {
      next[id] = value;
      if (id === "authoring") {
        const selected = availableModels(data, id).find(item => item.id === assignmentKey(value));
        const levels = effortOptions(data, selected);
        const reset: string[] = [];
        for (const [child, item] of Object.entries(next)) {
          if (!item.follow_model) continue;
          if (levels.includes(item.effort)) next[child] = {...item, provider:value.provider, model:value.model};
          else { delete next[child]; reset.push(labels[child]); }
        }
        if (reset.length) toast.add({title:"新模型不支持部分等级", type:"warning",
          description:reset.join("、") + "将改为跟随教师命题的思考等级。"});
      }
    }
    else {
      const parent = data.groups.find(g => id in g.tasks);
      if (parent && !next[parent.id] && !sameTarget(data.defaults[id],data.defaults[parent.id])) {
        // Legacy per-task effort settings can differ even without an explicit binding.
        // Make the group default explicit without changing its other independent tasks.
        const base = data.defaults[parent.id];
        const target = (t: Target) => ({provider:t.provider, model:t.model, effort:t.effort});
        next[parent.id] = target(base);
        for (const child of Object.keys(parent.tasks)) {
          if (!next[child] && !sameTarget(data.defaults[child], base)) next[child] = target(data.defaults[child]);
        }
      }
      delete next[id];
    }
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
      {changes.length > 0 ? <div className="mc-save tab-panel-enter" role="region" aria-label="未保存修改操作">
        <small aria-live="polite">已改 {changes.length} 项</small>
        <Button variant="ghost" disabled={busy} onClick={() => {setDraft(saved); setError("");}}>取消编辑</Button>
        <Button disabled={busy} onClick={() => setConfirm(true)}><Save/>保存设置</Button>
      </div> : <Button variant="outline" onClick={onSwitch}>模型库<ArrowRight /></Button>}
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
            <div className="flex flex-wrap items-center gap-2">
              {active === "authoring" && <Button size="sm" variant="outline" disabled={busy} onClick={applyRecommended}
                title="关闭智能配题和基础客观题的思考，代码排序、代码辨析、输入构造和编程题使用低档">
                <WandSparkles/>应用出题推荐
              </Button>}
              <ServiceOptions service={special ? "speech" : "authoring"} reload={reload}/>
            </div>}
        </div>
        <div className="mc-rule mc-columns" aria-hidden="true">
          <span>功能</span><span>使用模型</span><span>{special ? "参数" : "思考等级"}</span>
        </div>
        {!special && <div className="mc-default">
          <AssignmentRow {...{data,draft,update}} id={group.id} title={group.title + "默认"}/>
        </div>}
        {Object.entries(group.tasks).map(([key,title]) =>
          <AssignmentRow key={key} {...{data,draft,update}} id={key} title={title} parent={special || key === "vision" ? undefined : group.id}/>)}
      </section>
    </div>
    <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>保存 {changes.length} 项用模设置？</DialogTitle>
          <DialogDescription>新请求会使用调整后的模型。组默认设置同时应用到跟随该组的功能。</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[40dvh] space-y-2 overflow-y-auto">
          {changes.map(id => {
            const parent = data.groups.find(g => id in g.tasks);
            const target = draft[id] || (parent && draft[parent.id]) || data.defaults[id];
            const provider = data.providers.find(p => p.id === target.provider);
            return <li key={id} className="flex justify-between gap-4">
              <strong className="shrink-0">{labels[id]}</strong>
              <span className="min-w-0 break-all text-right">
                {[!draft[id] && parent && ("跟随" + parent.title), provider?.name, target.model, efforts[target.effort]].filter(Boolean).join(" · ")}
              </span>
            </li>;
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>取消</Button>
          <Button disabled={busy} onClick={() => void save()}>确认保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
