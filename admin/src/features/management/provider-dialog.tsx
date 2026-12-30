import { useState } from "react";
import { Check, CloudDownload, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { SettingsField } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import type { Catalog, Model, Provider } from "./model-center";

export const protocols = { openai: "OpenAI 兼容", deepseek: "DeepSeek", dashscope: "阿里云百炼 · 北京" };
export const kinds = { chat: "大语言模型", tts: "语音合成", asr: "语音识别" };
export const efforts: Record<string, string> = {
  none: "关闭", minimal: "最少", low: "低", medium: "中", high: "高", max: "最大", xhigh: "超高",
};
const defaults = { openai: "https://api.openai.com/v1", deepseek: "https://api.deepseek.com", dashscope: "https://dashscope.aliyuncs.com" };
const fresh = (): Model => ({ id: "", kind: "chat", efforts: null, context: null, vision: null });

function CapabilityEditor({ model, update, provider, data }: {
  model: Model; update: (m: Model) => void; provider: Provider; data: Catalog;
}) {
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
      <SettingsField id="entry-kind" label="模型类型">
        <SelectField id="entry-kind" value={model.kind} onValueChange={kind => update({
          ...fresh(), kind: kind as Model["kind"], id: kind === "asr" ? data.asr_models[0] : model.id,
        })}>
          <option value="chat">大语言模型</option>{!provider.builtin && <option value="tts">语音合成</option>}
          {provider.protocol === "dashscope" && <option value="asr">语音识别</option>}
        </SelectField>
      </SettingsField>
      <SettingsField id="entry-id" label="模型 ID">
        {model.kind === "asr"
          ? <SelectField id="entry-id" value={model.id} onValueChange={id => update({ ...model, id })}>
              {data.asr_models.map(id => <option key={id} value={id}>{id}</option>)}
            </SelectField>
          : <Input id="entry-id" value={model.id} placeholder="填写服务商提供的模型名称"
              onChange={e => update({ ...model, id: e.target.value })} />}
      </SettingsField>
    </div>
    {model.kind === "asr" && model.id !== data.asr_models[0] &&
      <p className="text-xs text-amber-700">实时型号需要在百炼单独开通权限。未开通时请选择短语音型号。</p>}
    {model.kind === "tts" && <SettingsField id="entry-voice" label="默认音色 ID">
      <Input id="entry-voice" value={model.voice || ""} onChange={e => update({ ...model, voice: e.target.value })} />
    </SettingsField>}
    {model.kind === "chat" && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <SettingsField id="entry-context" label="上下文长度（tokens）">
          <Input id="entry-context" type="number" min={1} max={100000000} placeholder="未确认" value={model.context ?? ""}
            onChange={e => update({ ...model, context: e.target.value ? e.target.valueAsNumber : null })} />
        </SettingsField>
        <SettingsField id="entry-vision" label="图片输入">
          <SelectField id="entry-vision" value={String(model.vision ?? "unknown")}
            onValueChange={v => update({ ...model, vision: v === "unknown" ? null : v === "true" })}>
            <option value="unknown">未确认</option><option value="true">支持</option><option value="false">不支持</option>
          </SelectField>
        </SettingsField>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">支持的思考等级</p>
        <div className="flex flex-wrap gap-1">
          {data.efforts.map(e => {
            const active = model.efforts?.includes(e) ?? false;
            return <Button key={e} size="sm" variant={active ? "default" : "outline"} aria-pressed={active} title={e}
              onClick={() => update({ ...model, efforts: active ? model.efforts!.filter(k => k !== e) : [...(model.efforts || []), e] })}>
              {active && <Check />}{efforts[e]}
            </Button>;
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">仅勾选服务商明确支持的等级。留空时使用模型默认设置。</p>
      </div>
    </>}
  </div>;
}

export function ProviderDialog({ value, data, close, saved }: {
  value: Provider | null; data: Catalog; close: () => void; saved: () => void;
}) {
  const [draft, setDraft] = useState<Provider>(value || {
    id: "", name: "", protocol: "openai", base_url: "", models: [fresh()],
  });
  const [selected, setSelected] = useState(0);
  const [found, setFound] = useState<Model[]>([]);
  const [filter, setFilter] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [changed, setChanged] = useState(false);
  useDraft(changed);
  const model = draft.models[selected];
  const preserve = !!value && value.protocol === draft.protocol && value.base_url === draft.base_url.trim();
  const connection = { id: draft.id, base_url: draft.base_url.trim(), protocol: draft.protocol, api_key: secret.trim() };
  function edit(change: Partial<Provider>) {
    setDraft({ ...draft, ...change }); setChanged(true);
    if (change.base_url !== undefined || change.protocol) setFound([]);
  }
  function add(entry: Model) {
    const list = draft.models.filter(m => m.id.trim());
    const present = list.findIndex(m => m.id === entry.id);
    if (present >= 0) { setSelected(draft.models.indexOf(list[present])); return; }
    edit({ models: [...list, entry] }); setSelected(list.length);
  }
  async function submit(action: "list" | "save" | "delete") {
    if (busy) return;
    setError(""); setBusy(action);
    try {
      if (action === "list") {
        const result = await api.post<{models: Model[]}>("/admin/model-catalog/discover", connection);
        setFound(result.models); setFilter("");
        return;
      }
      if (action === "delete") {
        await api.delete("/admin/model-catalog/provider/" + draft.id + "?expected_revision=" + data.revision);
      } else {
        await api.put("/admin/model-catalog/provider", {
          ...connection, expected_revision: data.revision, name: draft.name.trim(), models: draft.models,
        });
      }
      setSecret("");
      toast.add({ title: action === "delete" ? "已移除连接" : "模型库已更新", type: "success" });
      saved();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(""); }
  }
  const complete = draft.base_url.trim() && (secret.trim() || preserve);
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto_auto] sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{value?.builtin ? value.name + " · 管理模型" : value ? "管理连接与模型" : "添加服务商"}</DialogTitle>
        <DialogDescription>同一连接可登记多个模型。保存后在「功能用模」指定用途。</DialogDescription>
      </DialogHeader>
      <fieldset disabled={!!busy} className="min-w-0 space-y-4 overflow-y-auto px-1 pb-2">
        {value?.builtin ? <p className="text-xs text-muted-foreground">{value.base_url} · 使用已保存的基础连接</p>
          : <div className="grid gap-3 sm:grid-cols-2">
          <SettingsField id="entry-provider" label="连接名称">
            <Input id="entry-provider" placeholder="例如 百炼 · 教师端" value={draft.name} onChange={e => edit({name: e.target.value})} />
          </SettingsField>
          <SettingsField id="entry-protocol" label="接口协议">
            <SelectField id="entry-protocol" value={draft.protocol} onValueChange={v => {
              const protocol = v as Provider["protocol"];
              const auto = !draft.base_url || Object.values(defaults).includes(draft.base_url);
              edit({ protocol, base_url: auto ? defaults[protocol] : draft.base_url });
              setSecret("");
            }}>
              {Object.entries(protocols).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField>
          </SettingsField>
          <SettingsField id="entry-url" label="API 地址">
            <Input id="entry-url" value={draft.base_url} placeholder={defaults[draft.protocol]} onChange={e => {
              edit({base_url: e.target.value}); setSecret("");
            }} />
          </SettingsField>
          <SettingsField id="entry-secret" label="API Key">
            <Input id="entry-secret" type="password" autoComplete="new-password" value={secret}
              placeholder={preserve ? "已保存，留空保持不变" : "请输入密钥"} onChange={e => {
                setSecret(e.target.value); setChanged(true); setFound([]);
              }} />
          </SettingsField>
        </div>}
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <strong className="mr-auto">模型</strong>
          {draft.protocol === "dashscope" && <Button variant="outline" size="sm" onClick={() => add({id:data.asr_models[0],kind:"asr"})}>
            <Plus/>千问语音识别
          </Button>}
          <Button variant="outline" size="sm" disabled={!complete} onClick={() => void submit("list")}>
            {busy === "list" ? <LoaderCircle className="animate-spin" /> : <CloudDownload />}获取模型列表
          </Button>
          <Button variant="outline" size="sm" onClick={() => add(fresh())}><Plus/>手动添加</Button>
        </div>
        {found.length > 0 && <div className="rounded-lg border p-2">
          <Input aria-label="搜索获取的模型" value={filter} onChange={e => setFilter(e.target.value)} placeholder={"搜索 " + found.length + " 个模型"} />
          <div className="mt-2 flex max-h-36 flex-wrap gap-1 overflow-y-auto">
            {found.filter(m => m.id.toLowerCase().includes(filter.toLowerCase())).map(m => {
              const exists = draft.models.some(x => m.id === x.id);
              return <Button key={m.id} size="sm" variant="ghost" onClick={() => add(m)}>
                {exists ? <Check/> : <Plus/>}{m.id}
              </Button>;
            })}
          </div>
        </div>}
        <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {draft.models.map((m, i) => <div className="flex gap-1" key={i}>
              <Button size="sm" variant={selected === i ? "secondary" : "ghost"} aria-pressed={selected === i}
                className="min-w-0 flex-1 justify-start" onClick={() => setSelected(i)}>
                <span className="truncate">{m.id || "新模型"}</span>
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label={"移除模型 " + m.id} disabled={draft.models.length === 1}
                onClick={() => { edit({ models: draft.models.filter((_, index) => index !== i) }); setSelected(Math.max(0, selected - Number(i <= selected))); }}>
                <Trash2 />
              </Button>
            </div>)}
          </div>
          <CapabilityEditor model={model} data={data} provider={draft}
            update={next => edit({models: draft.models.map((m, i) => i === selected ? next : m)})} />
        </div>
      </fieldset>
      <ErrorNotice message={error} />
      <DialogFooter>
        {value && !value.builtin && <Button variant="ghost" className="mr-auto text-destructive" disabled={!!busy}
          onClick={() => deleting ? void submit("delete") : setDeleting(true)}>{deleting ? "确认移除此连接及密钥" : "移除连接"}</Button>}
        <Button variant="outline" disabled={!!busy} onClick={() => deleting ? setDeleting(false) : close()}>取消</Button>
        <Button disabled={!!busy || deleting || !complete || !draft.name.trim() || draft.models.some(m => !m.id.trim() || (m.kind === "tts" && !m.voice?.trim()))}
          onClick={() => void submit("save")}>{value?.builtin ? "保存模型" : "保存连接"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
