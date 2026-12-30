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
  await screen.findByRole("button", {name:/文本服务/});
  expect(screen.getByText("阿里云百炼")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"添加服务商"}));
  fireEvent.change(await screen.findByLabelText("连接名称"), { target: {value:"连接二"} });
  fireEvent.change(screen.getByLabelText("API 地址"), {target:{value:"https://second.invalid"}});
  fireEvent.change(screen.getByLabelText("API Key"), {target:{value:"test-secret"}});
  fireEvent.click(screen.getByRole("button", {name:"获取模型列表"}));
  fireEvent.click(await screen.findByRole("checkbox", {name:"启用 fresh"}));
  expect(screen.getByLabelText("上下文长度")).toHaveValue(8192);
  expect(screen.getByRole("button",{name:"支持识图"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByRole("button",{name:"高"}));
  fireEvent.click(screen.getByRole("button", {name:"保存连接"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",
    expect.objectContaining({ expected_revision:4, name:"连接二", models:[expect.objectContaining({id:"fresh", vision:true, efforts:["high"]})] })));
  expect(api.put).toHaveBeenCalledTimes(1);
});

it("keeps the configured voice models selected if the provider only returns text models", async () => {
  vi.mocked(api.get).mockResolvedValue({ ...data, providers:[
    {...data.providers[1], builtin:true, connection_revision:2, default_model:"tts-test"},
  ]});
  vi.mocked(api.post).mockResolvedValue({ models:[{id:"new-chat", kind:"chat"}] });
  render(<ModelCenter assignment={false} onSwitch={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", {name:"管理模型"}));
  fireEvent.click(await screen.findByRole("button", {name:"获取模型列表"}));
  expect(await screen.findByRole("checkbox", {name:"启用 new-chat"})).not.toBeChecked();
  for (const id of ["tts-test", "qwen-audio-3.1-asr-flash"]) {
    const choice = screen.getByRole("checkbox", {name:"启用 " + id});
    expect(choice).toBeChecked();
    expect(choice).toHaveAttribute("aria-disabled", "true");
  }
  expect(api.put).not.toHaveBeenCalled();
});

it("assigns a text model only to one feature and confirms before saving", async () => {
  const user = userEvent.setup();
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  await user.click(await screen.findByLabelText("智能配题模型"));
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
  await user.click(await screen.findByRole("button", {name:/图像与语音/}));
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
  await screen.findByRole("button",{name:/DeepSeek/});
  expect(screen.getAllByText("deepseek-flash")).toHaveLength(1);
  expect(screen.getByRole("button", {name:"学生助教"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByRole("button", {name:"讲稿与出题"}));
  expect(screen.getByRole("button", {name:"讲稿与出题"})).toHaveAttribute("aria-pressed","true");
  expect(screen.queryByText(/基础连接|基础档案/)).toBeNull();
  unmount();
  render(<ModelCenter assignment onSwitch={vi.fn()}/>);
  const user = userEvent.setup();
  await user.click(await screen.findByLabelText("教师命题默认模型"));
  expect(await screen.findByRole("option", {name:"DeepSeek · 学生助教 · deepseek-flash"})).toBeVisible();
  expect(screen.getByRole("option", {name:"DeepSeek · 讲稿与出题 · deepseek-flash"})).toBeVisible();
});

it("edits an existing account without leaving the catalog and never carries the key to another address", async () => {
  vi.mocked(api.get).mockResolvedValue({...data,providers:[{...data.providers[0],id:"student",builtin:true,
    default_model:"writer", connection_revision:3}]});
  vi.mocked(api.post).mockResolvedValue({elapsed_ms:42});
  vi.mocked(api.put).mockRejectedValueOnce(new Error("设置冲突"));
  render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  const test = await screen.findByRole("button", {name:"测试连接"});
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(test);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/teacher/assistant/model/test", {}));
  fireEvent.click(screen.getByRole("button", {name:"连接设置"}));
  const key = await screen.findByLabelText("API Key");
  expect(key).toHaveAttribute("type","password");
  expect(key).toHaveValue("");
  fireEvent.change(key,{target:{value:"first-key"}});
  fireEvent.change(screen.getByLabelText("API 地址"),{target:{value:"https://other.invalid"}});
  expect(key).toHaveValue("");
  expect(screen.getByRole("button",{name:"获取模型列表"})).toBeDisabled();
  fireEvent.change(key,{target:{value:"new-key"}});
  fireEvent.click(screen.getByRole("button",{name:"保存连接"}));
  expect(await screen.findByText("设置冲突")).toBeVisible();
  expect(key).toHaveValue("new-key");
  fireEvent.click(screen.getByRole("button",{name:"保存连接"}));
  await waitFor(() => expect(screen.queryByLabelText("API Key")).toBeNull());
  expect(api.put).toHaveBeenLastCalledWith("/admin/model-catalog/provider",expect.objectContaining({
    api_key:"new-key", default_model:"writer", connection_revision:3, expected_revision:4,
  }));
});

it("adds an unlisted model, chooses capabilities and keeps active bindings protected", async () => {
  vi.mocked(api.get).mockResolvedValue({...data,bindings:{plan:{...base,effort:"high"}}});
  render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  fireEvent.click(await screen.findByRole("button",{name:"管理模型"}));
  expect(await screen.findByRole("checkbox",{name:"启用 writer"})).toHaveAttribute("aria-disabled","true");
  const search = screen.getByLabelText("搜索或添加模型");
  fireEvent.change(search,{target:{value:"deepseek-flash"}});
  fireEvent.keyDown(search,{key:"Enter"});
  fireEvent.click(screen.getByRole("button",{name:"支持识图"}));
  fireEvent.click(screen.getByRole("button",{name:"关闭",pressed:false}));
  fireEvent.click(screen.getByRole("button",{name:"高"}));
  fireEvent.click(screen.getByRole("button",{name:"保存连接"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",expect.objectContaining({
    models:[data.providers[0].models[0],{id:"deepseek-flash",kind:"chat",vision:true,efforts:["none","high"]}],
  })));
});
