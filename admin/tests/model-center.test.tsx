import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "./render-with-toasts";
import { ModelCenter, type Catalog } from "../src/features/management/model-center";
import { api } from "../src/lib/api";

vi.mock("../src/lib/drafts", () => ({ useDraft: vi.fn() }));
vi.mock("../src/lib/api", () => ({
  api: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() },
  errorMessage: (error: Error) => error.message,
}));

const base = { provider: "old", model: "writer", effort: "none", ready: true };
const data: Catalog = {
  revision: 4, providers: [
    {id: "old", name: "文本服务", protocol: "deepseek", key_configured: true, base_url: "https://example.invalid",
      models: [{id:"writer", kind:"chat", efforts:["high"]}]},
    {id: "speech", name: "百炼语音", protocol: "dashscope", key_configured: true, base_url: "https://dashscope.aliyuncs.com",
      models: [{id:"qwen-audio-3.1-asr-flash", kind:"asr"}, {id:"tts-test", kind:"tts", voice:"alice"},
        {id:"qwen-audio-3.1-asr-flash-streaming", kind:"asr"}]},
  ],
  bindings: {}, defaults: { authoring: base, plan: base, asr: { provider:"speech", model:"qwen-audio-3.1-asr-flash", effort:"" },
    tts: { provider:"speech", model:"tts-test", effort:"" } },
  groups: [{ id:"authoring", title:"教师命题", tasks:{plan:"智能配题"} }],
  special: { asr:"教师语音输入", tts:"讲稿配音" }, efforts:["none","high"], asr_models:["qwen-audio-3.1-asr-flash"],
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockResolvedValue(data);
  vi.mocked(api.put).mockResolvedValue(data);
});

it("registers a discovered model without touching feature selection", async () => {
  vi.mocked(api.post).mockResolvedValue({ models:[{id:"fresh", kind:"chat", vision:true, context:8192}] });
  render(<ModelCenter assignment={false} onSwitch={vi.fn()} />);
  await screen.findByText("文本服务");
  expect(screen.getByText("阿里云百炼")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"添加服务商"}));
  fireEvent.change(await screen.findByLabelText("连接名称"), { target: {value:"连接二"} });
  fireEvent.change(screen.getByLabelText("API 地址"), {target:{value:"https://second.invalid"}});
  fireEvent.change(screen.getByLabelText("API Key"), {target:{value:"test-secret"}});
  fireEvent.click(screen.getByRole("button", {name:"获取模型列表"}));
  fireEvent.click(await screen.findByRole("button", {name:"fresh"}));
  expect(screen.getByLabelText("模型 ID")).toHaveValue("fresh");
  fireEvent.click(screen.getByRole("button", {name:"保存连接"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",
    expect.objectContaining({ expected_revision:4, name:"连接二", models:[expect.objectContaining({id:"fresh", vision:true})] })));
  expect(api.put).toHaveBeenCalledTimes(1);
});

it("assigns a text model only to one feature and confirms before saving", async () => {
  const user = userEvent.setup();
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  await user.click(await screen.findByText(/单独指定 1 项功能/));
  await user.click(screen.getByLabelText("智能配题模型"));
  expect(screen.queryByRole("option", {name:/qwen-audio/})).toBeNull();
  await user.click(await screen.findByRole("option", {name:"文本服务 · writer"}));
  await user.click(screen.getByLabelText("智能配题思考等级"));
  await user.click(await screen.findByRole("option", {name:"高"}));
  await user.click(screen.getByRole("button", {name:"保存设置"}));
  expect(api.put).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button", {name:"确认保存"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/bindings", {
    expected_revision:4, bindings:{plan:{provider:"old", model:"writer", effort:"high"}},
  }));
});

it("separates dictation from synthesis and identifies streaming permission requirements", async () => {
  const user = userEvent.setup();
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  await user.click(await screen.findByLabelText("教师语音输入模型"));
  expect(screen.queryByRole("option", {name:/tts-test|writer/})).toBeNull();
  await user.click(await screen.findByRole("option", {name:/flash-streaming/}));
  expect(screen.getByText("实时转写需另行开通权限")).toBeVisible();
  await user.click(screen.getByLabelText("讲稿配音模型"));
  expect(screen.queryByRole("option", {name:/asr-flash|writer/})).toBeNull();
  expect(await screen.findByRole("option", {name:"阿里云百炼 · 百炼语音 · tts-test"})).toBeVisible();
});

it("shows a shared vendor/model once while preserving both credential choices", async () => {
  const base = { base_url:"https://api.deepseek.com", builtin:true, protocol:"openai" as const,
    key_configured:true, models:[{kind:"chat" as const, id:"deepseek-flash"}] };
  vi.mocked(api.get).mockResolvedValue({ ...data, providers:[
    {...base, id:"student", name:"学生助教"}, {...base, id:"legacy", name:"讲稿与出题"},
  ]});
  const {unmount} = render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  await screen.findByText("DeepSeek");
  expect(screen.getAllByText("deepseek-flash")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", {name:/管理连接/}));
  expect(screen.getByRole("button", {name:"配置 学生助教"})).toBeVisible();
  expect(screen.getByRole("button", {name:"配置 讲稿与出题"})).toBeVisible();
  unmount();
  render(<ModelCenter assignment onSwitch={vi.fn()}/>);
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText("教师命题默认模型"));
  expect(await screen.findByRole("option", {name:"DeepSeek · 学生助教 · deepseek-flash"})).toBeVisible();
  expect(screen.getByRole("option", {name:"DeepSeek · 讲稿与出题 · deepseek-flash"})).toBeVisible();
});
