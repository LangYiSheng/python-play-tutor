import { useState } from "react";
import { AssistantModelSettings } from "@/components/assistant-model-settings";
import { PageHeader } from "@/components/common";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import "@/components/settings-layout.css";
import { AuthoringLimits } from "./authoring-limits";

export function UsageSettings() {
  const [tab, setTab] = useState("authoring");
  return <div className="space-y-5">
    <PageHeader title="用量与并发" description="分别管理教师的出题任务和学生的答疑用量。" />
    <Tabs value={tab} onValueChange={setTab} className="gap-5">
      <TabsList aria-label="用量管理">
        <TabsTrigger value="authoring">教师命题</TabsTrigger>
        <TabsTrigger value="assistant">学生助教</TabsTrigger>
      </TabsList>
      <TabsContent value="authoring" keepMounted hidden={tab !== "authoring"}><AuthoringLimits /></TabsContent>
      <TabsContent value="assistant" keepMounted hidden={tab !== "assistant"}>
        <AssistantModelSettings limitsOnly active={tab === "assistant"} />
      </TabsContent>
    </Tabs>
  </div>;
}
