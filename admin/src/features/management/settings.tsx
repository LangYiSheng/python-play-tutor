import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bot, FileText, Volume2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AssistantModelSettings } from "@/components/assistant-model-settings";
import { PageHeader } from "@/components/common";
import { ServiceSettings } from "@/components/service-settings";
import type { SettingsStatus, SettingsStatusReporter } from "@/components/settings-layout";
import "@/components/settings-layout.css";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type SectionKey = "student" | "authoring" | "speech";
const sections: { key: SectionKey; label: string; icon: LucideIcon }[] = [
  { key: "student", label: "学生助教", icon: Bot },
  { key: "authoring", label: "讲稿与出题", icon: FileText },
  { key: "speech", label: "语音合成", icon: Volume2 },
];

const UNIFIED_SAVED_KEY_PLACEHOLDER = "已保存，留空保持不变";
const NON_MASK_KEY_PLACEHOLDERS = new Set([
  "",
  UNIFIED_SAVED_KEY_PLACEHOLDER,
  "填写 API Key",
  "保存后将清除密钥",
]);

function normalizeApiKeyPlaceholders(root: HTMLElement | null) {
  if (!root) return;
  const inputs = root.querySelectorAll<HTMLInputElement>(
    "#model-key, #authoring-key, #speech-key",
  );
  for (const input of inputs) {
    if (input.disabled) continue;
    if (!NON_MASK_KEY_PLACEHOLDERS.has(input.placeholder)) {
      input.placeholder = UNIFIED_SAVED_KEY_PLACEHOLDER;
    }
  }
}

export function GlobalSettings({initial = "student", onBack}: {initial?: SectionKey; onBack?: () => void} = {}) {
  const [service, setService] = useState<SectionKey>(initial);
  const [statuses, setStatuses] = useState<Partial<Record<SectionKey, SettingsStatus>>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    normalizeApiKeyPlaceholders(node);
    const observer = new MutationObserver(() => {
      normalizeApiKeyPlaceholders(node);
    });
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["placeholder", "disabled"],
    });
    return () => observer.disconnect();
  }, []);

  const reporters = useMemo(
    () =>
      Object.fromEntries(
        sections.map(({ key }) => [
          key,
          (next: SettingsStatus) =>
            setStatuses((current) => {
              const normalized: SettingsStatus =
                next.tone === "ok" ? { ...next, text: "已就绪" } : next;
              const previous = current[key];
              return previous &&
                previous.text === normalized.text &&
                previous.tone === normalized.tone &&
                previous.dirty === normalized.dirty
                ? current
                : { ...current, [key]: normalized };
            }),
        ]),
      ) as Record<SectionKey, SettingsStatusReporter>,
    [],
  );
  const props = (key: SectionKey) => ({ active: service === key, onStatus: reporters[key] });
  const panel = (key: SectionKey) => {
    switch (key) {
      case "student": return <AssistantModelSettings {...props("student")} />;
      case "authoring": return <ServiceSettings service="authoring" {...props("authoring")} />;
      case "speech": return <ServiceSettings service="speech" {...props("speech")} />;
    }
  };
  return <div ref={containerRef} className="space-y-4">
    <PageHeader
      title="基础连接"
      description="未单独分配模型的功能沿用这里的设置。"
    >
      {onBack && <Button variant="outline" onClick={() => {
        if (!Object.values(statuses).some(s => s.dirty) || window.confirm("放弃未保存的更改并返回模型库？")) onBack();
      }}><ArrowLeft />返回模型库</Button>}
    </PageHeader>
    <Tabs className="settings-layout items-start" orientation="vertical" value={service} onValueChange={value => setService(value as SectionKey)}>
      <nav className="settings-nav-wrap self-start" aria-label="设置分类">
        <TabsList variant="default" className="settings-nav" aria-label="全站设置分类">
          {sections.map(({ key, label, icon: Icon }) => {
            const status = statuses[key];
            return <TabsTrigger key={key} value={key} className="settings-nav-item" aria-describedby={`settings-status-${key}`}>
              <Icon aria-hidden="true" />
              <span className="settings-nav-label">{label}</span>
              <span id={`settings-status-${key}`} className="settings-nav-status" aria-hidden="true" data-tone={status?.tone} data-dirty={status?.dirty ? "true" : undefined}>
                {status ? (status.dirty ? "未保存" : status.text) : ""}
              </span>
            </TabsTrigger>;
          })}
        </TabsList>
      </nav>
      {sections.map(({ key }) => <TabsContent key={key} value={key} keepMounted hidden={service !== key}>
        {panel(key)}
      </TabsContent>)}
    </Tabs>
  </div>;
}
