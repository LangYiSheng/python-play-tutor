export const protocols = { openai: "OpenAI 兼容", deepseek: "DeepSeek", dashscope: "阿里云百炼 · 北京" };
export const kinds = { chat: "大语言模型", tts: "语音合成", asr: "语音识别" };
export const efforts: Record<string, string> = {
  none: "关闭", minimal: "最少", low: "低", medium: "中", high: "高", max: "最大", xhigh: "超高",
};
export type Model = {
  id: string; kind: keyof typeof kinds; context?: number | null;
  vision?: boolean | null; efforts?: string[] | null; voice?: string;
};
export type Provider = {
  id: string; name: string; base_url: string; protocol: keyof typeof protocols;
  models: Model[]; builtin?: boolean; key_configured?: boolean; connection_revision?: number; default_model?: string;
};
export type Target = { provider: string; model: string; effort: string; ready?: boolean };
export type Bindings = Record<string, Target>;
export type Catalog = {
  revision: number; providers: Provider[]; bindings: Bindings; defaults: Bindings;
  groups: { id: string; title: string; tasks: Record<string, string> }[];
  special: Record<string, string>; efforts: string[]; asr_models: string[];
  voices?: {id: string; name: string}[];
};
export const endpoint = "/admin/model-catalog";
export function vendor(provider: Provider) {
  if (!URL.canParse(provider.base_url)) return "";
  const host = new URL(provider.base_url).hostname;
  if (host === "api.deepseek.com") return "DeepSeek";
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

export const providersByBrand = (providers: Provider[]) => {
  const grouped = new Map<string, Provider[]>();
  for (const item of [...providers].sort((a, b) => Number(!!b.key_configured) - Number(!!a.key_configured))) {
    const key = vendor(item) || item.id;
    grouped.set(key, [...(grouped.get(key) || []), item]);
  }
  return Array.from(grouped.values());
};
