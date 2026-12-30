import { Atom, Boxes, Cloud, Sun, Waves } from "lucide-react";
import { vendor, type Provider } from "./models";

export function ProviderMark({provider}: {provider:Provider}) {
  const brand = vendor(provider);
  const Icon = brand === "DeepSeek" ? Waves : brand === "阿里云百炼" ? Boxes :
    brand === "OpenAI" ? Atom : brand === "Anthropic" ? Sun : Cloud;
  return <span className="mc-mark" data-brand={brand}><Icon aria-hidden="true"/></span>;
}
