import { useState } from "react";
import { ArrowRight, AudioLines, Brain, Cable, ChevronRight, Image, KeyRound, Mic, Plus, ScanText, Search, Settings2, SlidersHorizontal, Sparkles, Volume2 } from "lucide-react";
import { ErrorNotice, Loading, PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useResource } from "@/lib/use-resource";
import { Assignment } from "./model-assignment";
import { ProviderMark } from "./provider-mark";
import { ProviderDialog, type Editor } from "./provider-dialog";
import { ConnectionTest } from "./service-options";
import { efforts, endpoint, kinds, matches, modelUsage, providersByBrand, vendor, type Catalog, type Model, type Provider } from "./models";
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
    <Button size="icon-sm" variant="ghost" aria-label={"编辑 " + model.id} title="设置模型能力" onClick={edit}><Settings2 /></Button>
  </div>;
}

function ProviderPanel({data, provider, open}: { data: Catalog; provider: Provider; open: (editor: Editor) => void }) {
  const [query, search] = useState("");
  const [filter, setFilter] = useState("all");
  const list = provider.models.filter(m => (!query || matches(query, m.id)) && (filter === "all" || filter === m.kind));
  const ready = provider.key_configured && provider.base_url;
  return <div className="tab-panel-enter">
    <div className="mc-connection">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2>{provider.name}</h2>
          <span className="mc-status" data-ready={!!ready}>{ready ? "已配置" : "待配置"}</span>
        </div>
        {provider.base_url && <div className="mc-address"><Cable />{provider.base_url}</div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {ready && <ConnectionTest provider={provider}/>}
        <Button size="sm" variant="outline" onClick={() => open({ provider, settings: true })}><KeyRound/>连接设置</Button>
        <Button size="sm" onClick={() => open({provider})}><Plus/>管理模型</Button>
      </div>
    </div>
    <div className="mc-tools">
      <div className="mc-scopes" role="group" aria-label="模型类型">
        {Object.entries({all: "全部模型", ...kinds}).map(([k, title]) => {
          const count = provider.models.filter(m => k === "all" || m.kind === k).length;
          if (k !== "all" && (!count || count === provider.models.length)) return null;
          return <button type="button" key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{title} <small>{count}</small></button>;
        })}
      </div>
      <div className="mc-search"><Search/><Input type="search" aria-label="搜索已选模型" placeholder="搜索模型" value={query}
        onChange={e => search(e.target.value)}/></div>
    </div>
    {list.map(model => <ModelRow key={model.id} provider={provider} model={model} data={data}
      edit={() => open({provider, id: model.id})}/>)}
    {!list.length && <div className="mc-empty">{query ? "没有匹配的模型" : "暂未选择模型"}
      <Button size="sm" variant="outline" onClick={() => open({provider})}>选择模型</Button></div>}
  </div>;
}

type ViewProps = { data: Catalog; reload: () => void; onSwitch: () => void };
function Library({data, reload, onSwitch}: ViewProps) {
  const [current, choose] = useState("");
  const [editor, open] = useState<Editor>();
  const grouped = providersByBrand(data.providers);
  const group = grouped.find(g => g.some(p => p.id === current)) || grouped[0] || [];
  const provider = group.find(p => p.id === current) || group[0];
  return <div className="mc-page">
    <PageHeader title="模型库">
      <Button variant="outline" onClick={onSwitch}>功能用模<ArrowRight/></Button>
      <Button onClick={() => open({settings:true})}><Plus/>添加服务商</Button>
    </PageHeader>
    <div className="mc-workspace">
      <nav className="mc-nav" aria-label="服务商">
        <h3>服务商<small>{grouped.length}</small></h3>
        {grouped.map(list => {
          const [first] = list;
          const name = vendor(first) || first.name;
          const count = new Set(list.flatMap(p => p.models.map(m => m.id))).size;
          return <button key={first.id} aria-pressed={group === list} onClick={() => choose(first.id)}>
            <ProviderMark provider={first}/>
            <span className="min-w-0 truncate">{name}</span><small>{count}</small>
          </button>;
        })}
      </nav>
      <section className="mc-content">
        {group.length > 1 && <div className="mc-scopes mc-accounts" role="group" aria-label="同一服务商的连接">
          {group.map(p => <button aria-pressed={provider.id === p.id} key={p.id} onClick={() => choose(p.id)}>
            <KeyRound/>{p.name}
          </button>)}
        </div>}
        {provider ? <ProviderPanel key={provider.id} data={data} provider={provider} open={open}/> :
          <div className="mc-empty"><Cable/>添加服务商后选择模型</div>}
      </section>
    </div>
    {editor && <ProviderDialog editor={editor} data={data} close={() => open(undefined)} saved={id => {
      open(undefined); choose(id); reload();
    }}/>}
  </div>;
}

export function ModelCenter({ assignment, onSwitch }: { assignment: boolean; onSwitch: () => void }) {
  const {data, loading, error, reload} = useResource<Catalog>(endpoint);
  if (loading) return <Loading />;
  return <>
    {error && <div className="space-y-2"><ErrorNotice message={error}/><Button variant="outline" onClick={reload}>重试</Button></div>}
    {data && (assignment
      ? <Assignment key={data.revision} data={data} reload={reload} onSwitch={onSwitch}/>
      : <Library data={data} reload={reload} onSwitch={onSwitch}/>)}
  </>;
}
