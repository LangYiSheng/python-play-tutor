import { Brain, Check, Image, Mic, Volume2 } from "lucide-react";
import { SelectField } from "@/components/select-field";
import { Input } from "@/components/ui/input";
import { efforts, kinds, type Catalog, type Model, type Provider } from "./models";

export function Capabilities({ model, data, update, provider, locked }: {
  model: Model; data: Catalog; update: (patch: Partial<Model>) => void; provider: Provider; locked: boolean;
}) {
  const audio = model.kind === "tts";
  return <div key={model.id} className="mc-properties tab-panel-enter">
    <h3 className="break-all">{model.id}</h3>
    <div className="mc-field">
      <span>模型类型</span>
      <SelectField className="w-full" aria-label="模型类型" disabled={locked} value={model.kind}
        onValueChange={kind => update({ kind: kind as Model["kind"] })}>
        {Object.entries(kinds).map(([k, title]) => <option key={k} value={k}
          disabled={k === "asr" && (provider.protocol !== "dashscope" || !data.asr_models.includes(model.id))}>{title}</option>)}
      </SelectField>
    </div>
    {model.kind === "chat" ? <>
      <div className="mc-field">
        <span><Image/>图片输入</span>
        <div className="mc-options" role="group" aria-label="图片输入能力">
          {([["未确认", null], ["仅文字", false], ["支持识图", true]] as const).map(([title,v]) =>
            <button type="button" key={title} aria-pressed={(model.vision ?? null) === v}
              onClick={() => update({vision:v})}>{title}</button>)}
        </div>
      </div>
      <div className="mc-field">
        <span><Brain/>思考等级 <small>可多选</small></span>
        <div className="mc-options" role="group" aria-label="可用思考等级">
          {data.efforts.map(e => {
            const selected = !!model.efforts?.includes(e);
            return <button type="button" key={e} aria-pressed={selected} title={e}
              onClick={() => update({ efforts: data.efforts.filter(v => v === e ? !selected : model.efforts?.includes(v)) })}>
              {selected && <Check/>}{efforts[e] || e}
            </button>;
          })}
        </div>
      </div>
      <label className="mc-field"><span>上下文长度 <small>Token</small></span>
        <Input aria-label="上下文长度" placeholder="未提供" type="number" min={1} max={100000000}
          value={model.context ?? ""} onChange={e => update({context:e.target.value ? Number(e.target.value) : null})}/>
      </label>
    </> : audio ? <label className="mc-field">
      <span><Volume2/>默认音色</span>
      <Input aria-label="音色名称或 ID" list="mc-voices" placeholder="选择音色或输入音色 ID" value={model.voice || ""}
        onChange={e => update({voice:e.target.value})}/>
      <datalist id="mc-voices">
        {provider.protocol === "dashscope" ? data.voices?.map(v => <option key={v.id} value={v.id}>{v.name}</option>) :
          provider.protocol === "deepseek" ? <><option value="stella"/><option value="tide"/></> : null}
      </datalist>
    </label> : <div className="mc-field"><span><Mic/>{data.asr_models[0] === model.id ? "短语音识别" : "实时转写需另行开通权限"}</span></div>}
  </div>;
}
