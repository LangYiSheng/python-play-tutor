export const protocols = { openai: "OpenAI 兼容", anthropic: "Anthropic", deepseek: "DeepSeek", dashscope: "阿里云百炼 · 北京" };
export const kinds = { chat: "大语言模型", tts: "语音合成", asr: "语音识别" };
export const efforts: Record<string, string> = {
  none: "关闭", minimal: "最少", low: "低", medium: "中", high: "高", max: "最大", xhigh: "超高",
};
export type Model = {
  id: string; kind: keyof typeof kinds; context?: number | null;
  vision?: boolean | null; efforts?: string[] | null; voice?: string;
};
export type LibraryScope = "chat" | "speech";
export type Provider = {
  id: string; name: string; base_url: string; protocol: keyof typeof protocols;
  models: Model[]; builtin?: boolean; key_configured?: boolean; connection_revision?: number; peer_revision?: number; default_model?: string;
};
export type Target = { provider: string; model: string; effort: string; ready?: boolean; follow_model?: boolean };
export type Bindings = Record<string, Target>;
export type Catalog = {
  revision: number; providers: Provider[]; bindings: Bindings; defaults: Bindings;
  groups: { id: string; title: string; tasks: Record<string, string> }[];
  special: Record<string, string>; efforts: string[]; asr_models: string[];
  recommendations?: Record<string, Pick<Model, "vision" | "efforts" | "context">>;
  voices?: {id: string; name: string}[];
};
export const endpoint = "/admin/model-catalog";
export function vendor(provider: Provider) {
  if (!URL.canParse(provider.base_url)) return "";
  const host = new URL(provider.base_url).hostname;
  if (host === "api.deepseek.com") return "DeepSeek";
  if (host === "api.anthropic.com") return "Anthropic";
  if (host === "api.openai.com") return "OpenAI";
  if (host === "dashscope.aliyuncs.com" || host.endsWith(".maas.aliyuncs.com")) return "阿里云百炼";
  return "";
}

export function matches(search: string, value: string) {
  const simplify = (s: string) => s.replace(/[\s./_-]/g, "").toLowerCase();
  return simplify(value).includes(simplify(search));
}

export function modelUsage(data: Catalog, provider: Provider, id: string) {
  const uses = (t?: Target) => t?.provider === provider.id && t.model === id && t.ready !== false;
  return [...data.groups.flatMap(g => Object.entries(g.tasks)
    .filter(([k]) => uses(data.bindings[k] || data.bindings[g.id] || data.defaults[k])).map(([,title]) => title)),
    ...Object.entries(data.special).filter(([k]) => uses(data.bindings[k] || data.defaults[k])).map(([,title]) => title)];
}

export function inScope(model: Model, scope: LibraryScope) {
  return (model.kind === "chat") === (scope === "chat");
}

export function providerLabel(p: Provider) {
  const brand = vendor(p);
  return !brand || p.name.startsWith(brand) ? p.name : brand + " · " + p.name;
}

export function libraryCatalog(data: Catalog): Catalog {
  const providers = data.providers.map(p => {
    if (!p.builtin || !["学生助教", "讲稿与出题", "语音服务"].includes(p.name)) return p;
    const name = vendor(p) || (URL.canParse(p.base_url) && new URL(p.base_url).hostname) || protocols[p.protocol];
    return {...p, name};
  });
  const named = new Set<string>();
  return {...data, providers: providers.map(p => {
    let name = p.name;
    let index = 1;
    while (named.has(name)) name = p.name + " " + ++index;
    named.add(name);
    return {...p, name};
  })};
}

export function recommended(data: Catalog, id: string) {
  return data.recommendations?.[id.replace(/-\d{4}-\d{2}-\d{2}$/, "")];
}
