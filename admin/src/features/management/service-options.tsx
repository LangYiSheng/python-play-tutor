import { useState } from "react";
import { LoaderCircle, PlugZap, SlidersHorizontal } from "lucide-react";
import { ErrorNotice, Loading } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { SPEECH_INSTRUCTION_PRESETS } from "@/lib/voice-api";
import { endpoint, type Provider, type Model } from "./models";

type Service = "authoring" | "speech";
type Options = {
  revision: number; base_url: string; model: string; protocol: string; voice: string;
  instruction: string; speed: number; format: string; timeout: number;
  max_tokens: number; daily_pages: number; vision_model: string; effort: string; task_efforts: Record<string,string>;
};

export function ModelTest({provider, model, revision}: {provider: Provider; model: Model; revision:number}) {
  const [busy, setBusy] = useState(false);
  const speech = model.kind === "tts" && provider.id === "speech" && model.id === provider.default_model;
  if (!provider.key_configured || (!speech && model.kind !== "chat")) return null;
  async function test() {
    setBusy(true);
    try {
      const result = speech
        ? await api.post<{elapsed_ms:number}>("/teacher/services/speech/test", {})
        : await api.post<{elapsed_ms:number}>(endpoint + "/test", {
            provider:provider.id, model:model.id, expected_revision:revision,
          });
      toast.add({title:"测试成功", description:model.id + " · " + result.elapsed_ms + " ms", type:"success"});
    } catch (e) { toast.add({title:errorMessage(e),description:model.id,type:"error"}); } finally {setBusy(false);}
  }
  return <Button size="sm" variant="ghost" aria-label={"测试 " + model.id} title="发送一次简短的测试请求"
    disabled={busy} onClick={() => void test()}>
    {busy ? <LoaderCircle className="animate-spin"/> : <PlugZap/>}<span className="mc-test-text">测试</span>
  </Button>;
}

export function ServiceOptions({ service, reload }: {service:Service; reload:()=>void}) {
  const [open, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [changes, edit] = useState<Partial<Options>>({});
  const path = "/teacher/services/" + service;
  const {data, loading, error} = useResource<Options>(open ? path : null);
  useDraft(open && !!Object.keys(changes).length);
  const isAudio = service === "speech";
  const title = isAudio ? "配音参数" : "生成参数";
  const config = data && {...data,...changes};
  const formats = config?.protocol === "deepseek" ? ["wav","pcm"] :
    config?.protocol === "dashscope" ? ["mp3","wav","pcm","opus"] : ["mp3","wav","pcm","opus","flac","aac"];
  const close = () => { if (!busy) { show(false); edit({}); setMessage(""); } };
  async function save() {
    if (!config || busy) return;
    setBusy(true); setMessage("");
    const {revision,base_url,model,timeout,voice,format,protocol,speed,instruction,max_tokens,effort,vision_model,task_efforts,daily_pages} = config;
    try {
      await api.put(path, {
        expected_revision:revision, base_url, model, timeout,
        ...(isAudio ? {protocol,voice,format,speed,instruction} : {vision_model,max_tokens,effort,daily_pages,task_efforts}),
      });
      toast.add({title:title + "已更新", type:"success"}); edit({}); show(false); reload();
    } catch (e) { setMessage(errorMessage(e)); } finally {setBusy(false);}
  }
  function field(key: "timeout" | "speed" | "max_tokens" | "daily_pages", label: string, min: number, max: number, step = 1) {
    return <label className="mc-field"><span>{label}</span>
      <Input type="number" required min={min} max={max} step={step} value={config?.[key] || ""}
        onChange={e => edit({...changes, [key]:Number(e.target.value)})}/>
    </label>;
  }
  return <>
    <Button size="sm" variant="outline" onClick={() => show(true)}><SlidersHorizontal/>{title}</Button>
    <Dialog open={open} onOpenChange={v => { if (!v) close(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{isAudio ? "音频格式与朗读风格" : "讲稿和出题的生成限制"}</DialogDescription>
        </DialogHeader>
        <ErrorNotice message={message || error}/>
        {loading && <Loading/>}
        {config && <form onSubmit={e => { e.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="grid gap-4 pb-6 sm:grid-cols-2">
            {!isAudio ? <>
              {field("daily_pages","每门课每日讲稿页数",1,10000)}
              {field("max_tokens","每次回复上限（Token）",128,65536)}
            </> : <>
              <div className="mc-field"><span>音频格式</span>
                <SelectField aria-label="音频格式" className="w-full" value={config.format} onValueChange={format => edit({...changes,format})}>
                  {formats.map(name => <option value={name} key={name}>{name.toUpperCase()}</option>)}
                </SelectField>
              </div>
              {config.protocol !== "deepseek" && field("speed","合成语速",config.protocol === "dashscope" ? 0.5 : 0.25, config.protocol === "dashscope" ? 2 : 4,0.05)}
              <div className="mc-field sm:col-span-2"><span>朗读风格</span>
                <div className="mc-options">{SPEECH_INSTRUCTION_PRESETS.map(p => <button type="button" key={p.label}
                  aria-pressed={config.instruction === p.text} onClick={() => edit({...changes,instruction:p.text})}>{p.label}</button>)}</div>
                <Input aria-label="朗读风格" maxLength={200} value={config.instruction || ""} onChange={e => edit({...changes,instruction:e.target.value})}/>
              </div>
            </>}
            {field("timeout","请求超时（秒）",10,600)}
          </fieldset>
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
            <Button type="submit" disabled={busy || !Object.keys(changes).length}>保存参数</Button>
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
  </>;
}
