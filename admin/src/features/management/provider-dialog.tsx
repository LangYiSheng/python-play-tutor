import { useState } from "react";
import { ChevronDown, CirclePlus, CloudDownload, KeyRound, LoaderCircle, Search, Settings2, Trash2 } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { ProviderMark } from "./provider-mark";
import { Capabilities } from "./model-capabilities";
import { endpoint, kinds, matches, protocols, inScope, recommended, type LibraryScope, type Catalog, type Model, type Provider } from "./models";

const brands = { openai: "OpenAI", deepseek: "DeepSeek", dashscope: "阿里云百炼", anthropic: "Anthropic" };
const presets = { anthropic: "https://api.anthropic.com/v1", openai: "https://api.openai.com/v1", deepseek: "https://api.deepseek.com", dashscope: "https://dashscope.aliyuncs.com" };
export type Editor = { provider?: Provider; id?: string; scope: LibraryScope };

function candidate(item: Model, data: Catalog, protocol: Provider["protocol"]): Model {
  if (protocol === "dashscope" && data.asr_models.includes(item.id)) return { id: item.id, kind: "asr" };
  if (/^(?:cosyvoice|tts-)|-tts(?:-|$)/i.test(item.id)) return {...item, kind:"tts"};
  return item;
}

function displayCandidate(item: Model, scope: LibraryScope) {
  if (!inScope(item, scope)) return false;
  if (item.kind !== "chat") return true;
  // Exclude specialist or Responses-only models from this chat completions picker.
  if (/^(?:chat)?gpt-(?:audio|live|image|5-search-api|5\.[245]-pro|5\.3-codex|6[\w.-]*-healthcare)(?:[-.]|$)/i.test(item.id)) return false;
  return !/(?:^|[-_])(?:asr|transcribe|tts|embedding|whisper|dall-e|moderation|realtime|sora|rerank)(?:[-_.]|$)/i.test(item.id);
}

function mergeEntries(selected: Model[], results: Model[], data: Catalog, protocol: Provider["protocol"]) {
  const entries = new Map(selected.map(m => [m.id, m]));
  for (const m of results) if (!entries.has(m.id)) entries.set(m.id, candidate(m, data, protocol));
  return [...entries.values()];
}

export function ProviderDialog({ editor, data, close, saved }: {
  editor: Editor; data: Catalog; close: () => void; saved: (id: string) => void;
}) {
  const value = editor.provider;
  const scope = editor.scope;
  const audio = scope === "speech";
  const [draft, setDraft] = useState<Provider>(value || {
    id: "", name: "", protocol: audio ? "dashscope" : "openai", base_url: audio ? presets.dashscope : "", models: [],
  });
  const [settings, expand] = useState(!value?.key_configured);
  const [selected, select] = useState(editor.id || draft.models.find(m => inScope(m, scope))?.id || "");
  const [found, setFound] = useState<Model[]>([]);
  const [filter, setFilter] = useState("");
  const [secret, setSecret] = useState("");
  const [clearKey, clear] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, confirmAction] = useState<"delete" | "clear" | "discard" | "replace">();
  const [switchTo, setSwitchTo] = useState<Provider["protocol"]>();
  const [changed, setChanged] = useState(false);
  useDraft(changed);
  const model = draft.models.find(m => m.id === selected);
  const url = draft.base_url.trim().replace(/\/+$/, "");
  const preserve = !!value?.key_configured && value.protocol === draft.protocol && value.base_url === url;
  const connection = { id: draft.id, base_url: url, protocol: draft.protocol, api_key: secret.trim() };
  const available = !!url && !!(secret.trim() || preserve) && !clearKey;
  const entries = mergeEntries(draft.models, found, data, draft.protocol);
  const candidates = entries.filter(m => displayCandidate(m, scope) || draft.models.includes(m) && inScope(m, scope));
  const enabled = draft.models.filter(m => inScope(m, scope));
  const crossScope = enabled.length < draft.models.length;
  const filtered = candidates.filter(m => matches(filter, m.id));
  const defaultKind = draft.id === "speech" ? "tts" : "chat";
  const defaults = draft.models.filter(m => m.kind === defaultKind);
  const primary = defaults.find(m => m.id === draft.default_model)?.id || defaults[0]?.id;
  const pinned = new Set(Object.values(data.bindings).filter(b => b.provider === draft.id).map(b => b.model));
  if (draft.builtin && draft.protocol === "dashscope" && draft.id === "speech") pinned.add(data.asr_models[0]);
  const vision = data.defaults.vision;
  if (vision?.provider === draft.id && vision.model !== value?.default_model) pinned.add(vision.model);
  function edit(change: Partial<Provider>) {
    setDraft({ ...draft, ...change }); setChanged(true); setError("");
    if (change.base_url !== undefined || change.protocol) {
      setFound([]); setSecret(""); clear(false);
    }
  }
  function preset(protocol: Provider["protocol"]) {
    const name = brands[protocol];
    if (url === presets[protocol] && draft.protocol === protocol) {
      if (!draft.name) edit({name});
      expand(true);
      return;
    }
    if (!switchTo && draft.models.length) { setSwitchTo(protocol); return; }
    edit({ protocol, base_url:presets[protocol], models:[],
      name:!draft.name || Object.values(brands).includes(draft.name) ? name : draft.name });
    select(""); setFilter(""); expand(true); setSwitchTo(undefined);
  }
  function setProtocol(next: string) {
    const protocol = next as Provider["protocol"];
    if (!value && !draft.name) { preset(protocol); return; }
    const host = protocol === "anthropic" || !url || Object.values(presets).includes(url) ? presets[protocol] : draft.base_url;
    edit({protocol, base_url: host});
  }
  function toggle(entry: Model, checked: boolean) {
    const models = checked ? [...draft.models,entry] : draft.models.filter(m => m.id !== entry.id);
    edit({models});
    if (checked || selected === entry.id) select(checked ? entry.id : models.find(m => inScope(m,scope))?.id || "");
    if (!checked && !found.some(m => m.id === entry.id)) setFound([...found,entry]);
  }
  function add(id: string) {
    if (!id || /\s/.test(id)) return;
    const entry = candidate({id,kind:audio ? "tts" : "chat", ...recommended(data,id)}, data, draft.protocol);
    if (!inScope(entry, scope)) return;
    if (!draft.models.some(m => m.id === id)) toggle(candidates.find(m => m.id === id) || entry, true);
    else select(id);
    setFilter("");
  }
  async function submit(action: "list" | "save" | "delete") {
    if (busy) return;
    setError(""); confirmAction(undefined);
    if (action === "save") {
      const missing = draft.models.find(m => (m.kind === "tts" && !m.voice?.trim()) ||
        (m.context != null && (!Number.isInteger(m.context) || m.context < 1 || m.context > 100000000)));
      if (!draft.name.trim()) { expand(true); setError("请填写服务商名称"); return; }
      if (missing) {
        select(missing.id); setError(missing.kind === "tts" ? "请选择或填写默认音色" : "上下文长度需为 1 到 100,000,000 之间的整数");
        return;
      }
      if (draft.builtin && !primary) { setError("此连接需保留一个" + kinds[defaultKind]); return; }
    }
    setBusy(action);
    try {
      if (action === "list") {
        const result = await api.post<{models: Model[]}>(endpoint + "/discover", connection);
        setFound(result.models); setFilter(""); if (draft.name.trim()) expand(false);
        if (!result.models.some(m => displayCandidate(candidate(m,data,draft.protocol),scope)))
          setError(audio ? "清单里没有语音模型，可手动输入模型 ID" : "清单里没有大语言模型，可手动输入模型 ID");
        const models = draft.models.map(m => {
          const remote = result.models.find(r => r.id === m.id);
          if (!remote || m.kind !== "chat" || !inScope(m,scope)) return m;
          return {...m, vision: m.vision ?? remote.vision, context: m.context ?? remote.context, efforts: m.efforts ?? remote.efforts};
        });
        if (JSON.stringify(models) !== JSON.stringify(draft.models)) edit({models});
        return;
      }
      let id = "";
      if (action === "delete") {
        await api.delete(endpoint + "/provider/" + draft.id + "?expected_revision=" + data.revision);
      } else {
        const result = await api.put<Catalog>(endpoint + "/provider", {
          ...connection, expected_revision: data.revision, name: draft.name.trim(), models: draft.models,
          ...(draft.builtin ? {connection_revision: draft.connection_revision, peer_revision: draft.peer_revision, default_model: primary, clear_key: clearKey} : {}),
        });
        id = draft.id || result.providers.find(p => p.name === draft.name.trim())?.id || "";
      }
      setSecret(""); setChanged(false);
      toast.add({ title: action === "delete" ? "已移除服务商" : "模型库已更新", type: "success" });
      saved(id);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(""); }
  }
  function dismiss() { if (!busy) { if (changed) confirmAction("discard"); else close(); } }
  const manual = filter.trim();
  const canAdd = !!manual && !/\s/.test(manual) && !entries.some(m => m.id === manual) &&
    (audio || displayCandidate(candidate({id:manual,kind:"chat"},data,draft.protocol),scope));
  return <Dialog open onOpenChange={open => { if (!open) dismiss(); }}>
    <DialogContent className="mc-dialog max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>{value ? value.name + " · 管理模型" : "添加服务商"}</DialogTitle>
        <DialogDescription className="sr-only">填写连接信息，选择需要使用的模型并确认能力。</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto">
        {!value && <div className="mc-presets" role="group" aria-label="选择服务商">
          {(Object.keys(brands) as Provider["protocol"][]).filter(k => !audio || k !== "anthropic").map(k =>
            <button type="button" key={k} disabled={!!busy} aria-pressed={url === presets[k] && draft.protocol === k}
              onClick={() => preset(k)}>
              <ProviderMark provider={{...draft,base_url:presets[k]}}/>{brands[k]}
            </button>)}
        </div>}
        <div className="mc-discover">
          <Button disabled={!!busy} variant="ghost" size="sm" aria-expanded={settings} onClick={() => expand(!settings)}>
            <KeyRound/><span className="truncate">{value ? "编辑服务商" : "服务商信息"}</span>
            <ChevronDown className={settings ? "rotate-180" : ""}/>
          </Button>
          <small className="min-w-0 flex-1 truncate">{!settings && url}</small>
          <Button size="sm" variant="outline" disabled={!!busy || !available} onClick={() => void submit("list")}>
            {busy === "list" ? <LoaderCircle className="animate-spin"/> : <CloudDownload/>}获取模型列表
          </Button>
        </div>
        {settings && <fieldset className="mc-fields tab-panel-enter" disabled={!!busy}>
          <label className="mc-field"><span>服务商名称</span>
            <Input aria-label="服务商名称" placeholder="例如 DeepSeek" value={draft.name} maxLength={64}
              onChange={e => edit({ name: e.target.value })}/>
          </label>
          <div className="mc-field"><span>协议</span>
            <SelectField className="w-full" aria-label="协议" disabled={!!busy || crossScope} value={draft.protocol} onValueChange={setProtocol}>
              {Object.entries(protocols).map(([id, title]) => <option value={id} key={id}
                disabled={id === "dashscope" && draft.builtin && draft.id !== "speech" || id === "anthropic" && audio}>{title}</option>)}
            </SelectField>
          </div>
          <label className="mc-field"><span>API 地址</span>
            <Input aria-label="API 地址" type="url" value={draft.base_url} readOnly={draft.protocol === "anthropic"} maxLength={500} autoComplete="off" placeholder={presets[draft.protocol]}
              onChange={e => edit({ base_url: e.target.value })}/>
          </label>
          <div className="mc-field">
            <span>API Key{value?.builtin && preserve && <label className="ml-auto flex items-center gap-1 text-xs">
              <Checkbox disabled={!!busy} checked={clearKey} onCheckedChange={checked => { setSecret(""); clear(checked); setChanged(true); }}/>清除密钥
            </label>}</span>
            <Input aria-label="API Key" type="password" maxLength={4096} autoComplete="new-password" value={secret} disabled={clearKey}
              placeholder={preserve ? "已保存，留空保持不变" : value?.key_configured ? "地址或协议已变更，请重新输入" : "输入密钥"}
              onChange={e => { setSecret(e.target.value); setFound([]); setChanged(true); }}/>
          </div>
          {draft.builtin && defaults.length > 1 && (audio ? defaultKind === "tts" : defaultKind === "chat") && <div className="mc-field">
            <span>连接默认模型</span>
            <SelectField aria-label="连接默认模型" className="w-full" value={primary || ""} onValueChange={id => edit({default_model:id})}>
              {defaults.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
            </SelectField>
          </div>}
        </fieldset>}
        <div className="mc-chooser" inert={!!busy}>
          <section className="min-w-0">
            <div className="mc-search">
              <Search/><Input value={filter} onChange={e => setFilter(e.target.value)} aria-label="搜索或添加模型"
                maxLength={200} placeholder="搜索模型或输入完整 ID" type="search"
                onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Enter" && canAdd) add(manual); }}/>
            </div>
            <div className="mc-list" aria-label="可选模型">
              {filtered.map(entry => {
                const checked = draft.models.some(m => m.id === entry.id);
                const locked = checked && (pinned.has(entry.id) || (draft.builtin && entry.id === primary && !!value?.key_configured && entry.id === value.default_model));
                return <div key={entry.id} className="mc-choice" data-active={selected === entry.id}>
                  <Checkbox aria-label={"启用 " + entry.id} checked={checked} disabled={locked}
                    onCheckedChange={v => toggle(entry,v)}/>
                  <button onClick={() => checked ? select(entry.id) : toggle(entry,true)} title={entry.id}>
                    <span>{entry.id}</span>
                    {locked ? <small>{draft.builtin && entry.id === primary ? "默认" : "使用中"}</small> : checked ? <Settings2/> : null}
                  </button>
                </div>;
              })}
              {canAdd && <button className="mc-add" onClick={() => add(manual)}><CirclePlus/>添加「{manual}」</button>}
              {!filtered.length && !manual && <div className="mc-empty"><CloudDownload/>获取模型列表或手动输入 ID</div>}
              {audio && draft.protocol === "dashscope" && !manual && data.asr_models.some(id => !candidates.some(m => m.id === id)) &&
                <div className="pt-2"><small>千问语音识别</small>
                  {data.asr_models.filter(id => !candidates.some(m => m.id === id)).map(id =>
                    <button className="mc-add" key={id} onClick={() => add(id)}><CirclePlus/>{id}</button>)}
                </div>}
            </div>
          </section>
          {model ? <Capabilities model={model} data={data} provider={draft} suggestion={found.find(m => m.id === model.id) || recommended(data,model.id)}
            update={patch => edit({ models: draft.models.map(m => m.id === selected ? {...m,...patch} : m) })}/> :
            <div className="mc-empty"><Settings2/>选择模型后设置能力</div>}
        </div>
      </div>
      <div className="space-y-3">
        <ErrorNotice message={error}/>
        <DialogFooter>
          {value && !value.builtin && !crossScope && <Button className="mr-auto" variant="ghost" disabled={!!busy} onClick={() => confirmAction("delete")}><Trash2/>移除服务商</Button>}
          <span className="mr-auto self-center text-xs text-muted-foreground" aria-live="polite">已选 {enabled.length} / {candidates.length} 个模型</span>
          <Button variant="outline" disabled={!!busy} onClick={dismiss}>取消</Button>
          <Button disabled={!!busy || !draft.models.length || !(available || clearKey)} onClick={() => {
            if (clearKey) confirmAction("clear");
            else if (value && crossScope && secret.trim()) confirmAction("replace");
            else void submit("save");
          }}>
            {busy === "save" && <LoaderCircle className="animate-spin"/>}保存模型
          </Button>
        </DialogFooter>
      </div>
      <Dialog open={!!confirm || !!switchTo} onOpenChange={v => {if (!v) {confirmAction(undefined); setSwitchTo(undefined);}}}>
        <DialogContent>
          <DialogHeader><DialogTitle>{switchTo ? "切换到" + brands[switchTo] + "？" : confirm === "delete" ? "移除此服务商？" : confirm === "clear" ? "清除已保存的密钥？" :
            confirm === "replace" ? "更新共用的密钥？" : "放弃未保存的修改？"}</DialogTitle>
            <DialogDescription>{switchTo ? "将清除这次填写的密钥和已选模型。" : confirm === "discard" ? "本次修改的连接和模型设置会丢失。" :
              confirm === "replace" ? "此服务商的大语言模型和语音服务都会使用新密钥。" :
                "使用这组密钥的功能将无法继续调用模型。"}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => {confirmAction(undefined); setSwitchTo(undefined);}}>取消</Button>
            <Button variant={confirm === "replace" || switchTo ? "default" : "destructive"}
              onClick={() => switchTo ? preset(switchTo) : confirm === "discard" ? close() : void submit(confirm === "delete" ? "delete" : "save")}>确认</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DialogContent>
  </Dialog>;
}
