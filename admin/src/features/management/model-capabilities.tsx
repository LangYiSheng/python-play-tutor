import { Brain, Check, Image, Mic, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { efforts, type Catalog, type Model, type Provider } from "./models";

export function Capabilities({ model, data, update, provider, suggestion }: {
  model: Model; data: Catalog; update: (patch: Partial<Model>) => void; provider: Provider; suggestion?: Pick<Model,"context"|"vision"|"efforts">;
}) {
  const audio = model.kind === "tts";
  const changes: Partial<Model> = {};
  const advice = [];
  if (suggestion?.context && suggestion.context !== model.context) {
    changes.context = suggestion.context;
    advice.push(suggestion.context.toLocaleString() + " Token");
  }
  if (suggestion?.vision != null && suggestion.vision !== model.vision) {
    changes.vision = suggestion.vision;
    advice.push(suggestion.vision ? "支持识图" : "仅文字");
  }
  if (suggestion?.efforts && [...suggestion.efforts].sort().join() !== [...model.efforts || []].sort().join()) {
    changes.efforts = suggestion.efforts;
    advice.push(suggestion.efforts.map(v => efforts[v]).join(" / ") || "无思考等级");
  }
  return <div key={model.id} className="mc-properties tab-panel-enter">
    <h3 className="break-all">{model.id}</h3>
    {model.kind === "chat" ? <>
      {!!advice.length && <div className="mc-advice">
        <div><strong>建议参数</strong><small>{advice.join(" · ")}</small></div>
        <Button type="button" variant="outline" size="sm" onClick={() => update(changes)}>采用建议</Button>
      </div>}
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
          {data.efforts.filter(e => provider.protocol !== "anthropic" || !["minimal","none"].includes(e)).map(e => {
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
