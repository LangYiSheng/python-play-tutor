import { useState } from "react";
import { ArrowRight, AudioLines, Brain, Cable, ChevronRight, Image, Mic, Plus, ScanText, Search, Settings2, SlidersHorizontal, Sparkles, Volume2 } from "lucide-react";
import { ErrorNotice, Loading, PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useResource } from "@/lib/use-resource";
import { Assignment } from "./model-assignment";
import { ProviderMark } from "./provider-mark";
import { ProviderDialog, type Editor } from "./provider-dialog";
import { ModelTest } from "./service-options";
import { efforts, endpoint, kinds, matches, modelUsage, inScope, libraryCatalog, type LibraryScope, type Catalog, type Model, type Provider } from "./models";
import "./model-center.css";

export type { Catalog, Model, Provider } from "./models";
const icons = { tts: Volume2, asr: Mic, chat: Sparkles };

function Capabilities({ model, data }: { model: Model; data: Catalog }) {
  if (model.kind === "tts") return <span><AudioLines />{model.voice}</span>;
  if (model.kind === "asr") return <span><Mic />{model.id === data.asr_models[0] ? "短语音" : "实时转写"}</span>;
  const empty = !model.context && model.vision == null && !model.efforts?.length;
  return <>
    {model.context ? <span><ScanText />{model.context.toLocaleString()} 上下文</span> : null}
    {model.vision != null && <span>{model.vision ? <><Image />识图</> : "仅文字"}</span>}
    {!!model.efforts?.length && <span><Brain />{model.efforts.map(e => efforts[e]).join(" / ")}</span>}
    {empty && <span className="mc-action"><SlidersHorizontal />设置能力</span>}
  </>;
}

function ModelRow({ data, provider, model, edit }: { data: Catalog; provider: Provider; model: Model; edit: () => void }) {
  const Icon = icons[model.kind];
  const features = modelUsage(data, provider, model.id);
  return <div className="mc-row">
    <button className="mc-model" aria-label={"设置 " + model.id + " 能力"} onClick={edit}>
      <span className="mc-icon" data-kind={model.kind}><Icon /></span>
      <span className="mc-id"><strong>{model.id}</strong><small>{kinds[model.kind]}</small></span>
      <span className="mc-capabilities"><Capabilities model={model} data={data}/></span>
    </button>
    {features.length > 0 ? <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" className="mc-uses" />}>
        {features.length} 项功能<ChevronRight/>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <strong className="break-all">{model.id}</strong>
        <div className="flex flex-wrap gap-1.5">{features.map(f =>
          <span key={f} className="rounded bg-muted px-2 py-1 text-xs">{f}</span>)}</div>
      </PopoverContent>
    </Popover> : <small>未分配</small>}
    <ModelTest provider={provider} model={model} revision={data.revision}/>
    <Button size="icon-sm" variant="ghost" aria-label={"编辑 " + model.id} title="设置模型能力" onClick={edit}><Settings2 /></Button>
  </div>;
}

function ProviderPanel({data, provider, scope, open}: {
  data: Catalog; provider: Provider; scope: LibraryScope; open: (editor: Editor) => void;
}) {
  const [query, search] = useState("");
  const [filter, setFilter] = useState("all");
  const models = provider.models.filter(m => inScope(m, scope));
  const list = models.filter(m => matches(query, m.id) && (filter === "all" || filter === m.kind));
  const ready = !!provider.key_configured && !!provider.base_url;
  const manage = () => open({provider, scope});
  return <div className="tab-panel-enter">
    <div className="mc-connection">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2>{provider.name}</h2>
          <span className="mc-status" data-ready={ready}>{ready ? "已配置" : "待配置"}</span>
        </div>
        {provider.base_url && <div className="mc-address"><Cable />{provider.base_url}</div>}
      </div>
      <Button size="sm" variant="outline" onClick={manage}><Settings2/>管理模型</Button>
    </div>
    {models.length > 0 && <div className="mc-tools">
      {scope === "chat" ? <span className="text-sm font-medium">已启用模型 <small>{models.length}</small></span> :
        <div className="mc-scopes" role="group" aria-label="语音类型">
          {Object.entries({all:"全部",tts:kinds.tts,asr:kinds.asr}).map(([k, title]) => {
            const count = models.filter(m => k === "all" || m.kind === k).length;
            return count > 0 && <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {title}<small>{count}</small>
            </button>;
          })}
        </div>}
      <div className="mc-search"><Search/><Input type="search" aria-label="搜索已选模型" placeholder="搜索模型" value={query}
        onChange={e => search(e.target.value)}/></div>
    </div>}
    {list.map(model => <ModelRow key={model.id} provider={provider} model={model} data={data}
      edit={() => open({provider, scope, id: model.id})}/>)}
    {!list.length && <div className="mc-empty">{query ? "没有匹配的模型" : "尚未启用" + (scope === "chat" ? "大语言模型" : "语音模型")}
      {query ? <Button size="sm" variant="outline" onClick={() => search("")}>清空搜索</Button> :
        <Button size="sm" onClick={manage}><Plus/>选择模型</Button>}</div>}
  </div>;
}

type ViewProps = { data: Catalog; reload: () => void; onSwitch: () => void };
function Library({data, reload, onSwitch}: ViewProps) {
  const [scope, setScope] = useState<LibraryScope>("chat");
  const [current, choose] = useState("");
  const [editor, open] = useState<Editor>();
  const providers = data.providers.filter(p => p.models.some(m => inScope(m, scope)) ||
    (scope === "chat" ? p.protocol === "dashscope" || p.builtin && p.id !== "speech" : p.id === "speech"));
  const provider = providers.find(p => p.id === current) || providers.find(p =>
    p.key_configured && p.models.some(m => inScope(m, scope))) || providers[0];
  return <div className="mc-page">
    <PageHeader title="模型库">
      <Button variant="outline" onClick={onSwitch}>功能用模<ArrowRight/></Button>
      <Button onClick={() => open({scope})}><Plus/>添加服务商</Button>
    </PageHeader>
    <div className="mc-tabs" role="group" aria-label="服务类别">
      <button aria-pressed={scope === "chat"} onClick={() => setScope("chat")}><Sparkles/>大语言模型</button>
      <button aria-pressed={scope === "speech"} onClick={() => setScope("speech")}><AudioLines/>语音服务</button>
    </div>
    <div className="mc-workspace">
      <nav className="mc-nav" aria-label="服务商">
        <h3>服务商<small>{providers.length}</small></h3>
        {providers.map(p =>
          <button key={p.id} aria-pressed={provider?.id === p.id} onClick={() => choose(p.id)}>
            <ProviderMark provider={p}/>
            <span className="min-w-0 truncate" title={p.name}>{p.name}</span>
            <small>{p.models.filter(m => inScope(m, scope)).length}</small>
          </button>)}
      </nav>
      <section className="mc-content">
        {provider ? <ProviderPanel key={scope + provider.id + data.revision} data={data} provider={provider} open={open} scope={scope}/> :
          <div className="mc-empty"><Cable/>添加服务商后选择模型</div>}
      </section>
    </div>
    {editor && <ProviderDialog editor={editor} data={data} close={() => open(undefined)} saved={id => {
      open(undefined); choose(id); reload();
    }}/>}
  </div>;
}

export function ModelCenter({ assignment, onSwitch }: { assignment: boolean; onSwitch: () => void }) {
  const {data: raw, loading, error, reload} = useResource<Catalog>(endpoint);
  if (loading) return <Loading />;
  const data = raw && libraryCatalog(raw);
  return <>
    {error && <div className="space-y-2"><ErrorNotice message={error}/><Button variant="outline" onClick={reload}>重试</Button></div>}
    {data && (assignment
      ? <Assignment data={data} reload={reload} onSwitch={onSwitch}/>
      : <Library data={data} reload={reload} onSwitch={onSwitch}/>)}
  </>;
}
