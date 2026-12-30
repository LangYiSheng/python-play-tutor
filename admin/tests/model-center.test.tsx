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
    {id: "speech", name: "语音服务", builtin: true, protocol: "dashscope", key_configured: true, base_url: "https://dashscope.aliyuncs.com",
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
  fireEvent.change(await screen.findByLabelText("服务商名称"), { target: {value:"连接二"} });
  fireEvent.change(screen.getByLabelText("API 地址"), {target:{value:"https://second.invalid"}});
  fireEvent.change(screen.getByLabelText("API Key"), {target:{value:"test-secret"}});
  fireEvent.click(screen.getByRole("button", {name:"获取模型列表"}));
  fireEvent.click(await screen.findByRole("checkbox", {name:"启用 fresh"}));
  expect(screen.getByLabelText("上下文长度")).toHaveValue(8192);
  expect(screen.getByRole("button",{name:"支持识图"})).toHaveAttribute("aria-pressed","true");
  fireEvent.click(screen.getByRole("button",{name:"高"}));
  fireEvent.click(screen.getByRole("button", {name:"保存模型"}));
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
  const option = await screen.findByRole("checkbox", {name:"启用 new-chat"});
  expect(option).not.toBeChecked();
  expect(screen.queryByRole("checkbox", {name:"启用 tts-test"})).toBeNull();
  fireEvent.click(option);
  fireEvent.click(screen.getByRole("button",{name:"保存模型"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",expect.objectContaining({
    models:[...data.providers[1].models,{id:"new-chat",kind:"chat"}], default_model:"tts-test",
  })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button",{name:"语音服务"}));
  fireEvent.click(screen.getByRole("button",{name:"管理模型"}));
  for (const id of ["tts-test", "qwen-audio-3.1-asr-flash"]) {
    const choice = await screen.findByRole("checkbox", {name:"启用 " + id});
    expect(choice).toBeChecked();
    expect(choice).toHaveAttribute("aria-disabled", "true");
  }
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

it("previews the six authoring levels, keeps custom models and leaves review alone", async () => {
  const user = userEvent.setup();
  const group = {provider:"old",model:"writer",effort:""};
  const own = {provider:"old",model:"other",effort:"high"};
  const tasks = { plan:"智能配题", basic:"基础客观题", code_order:"代码排序", code_compare:"代码辨析",
    code_input:"输入构造", coding:"编程题", revise:"AI 改题与换题", blind_review:"独立复审", solve:"编程题独立求解" };
  vi.mocked(api.get).mockResolvedValue({...data,
    providers:[{...data.providers[0],models:["writer","other"].map(id=>({id,kind:"chat",efforts:["none","low","high"]}))}],
    groups:[{...data.groups[0],tasks}],defaults:{...data.defaults,...Object.fromEntries(Object.keys(tasks).map(k=>[k,base]))},
    bindings:{authoring:group,code_input:own,solve:own},
  });
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  await user.click(await screen.findByRole("button",{name:"应用出题推荐"}));
  expect(screen.getByLabelText("智能配题思考等级")).toHaveTextContent("关闭");
  expect(screen.getByLabelText("编程题思考等级")).toHaveTextContent("低");
  expect(screen.getByLabelText("编程题独立求解思考等级")).toHaveTextContent("高");
  expect(screen.getByLabelText("独立复审思考等级")).toHaveTextContent("模型默认");
  expect(screen.getByText("已改 6 项")).toBeVisible();
  await user.click(screen.getByRole("button",{name:"取消编辑"}));
  expect(screen.getByLabelText("智能配题思考等级")).toHaveTextContent("模型默认");
  await user.click(screen.getByRole("button",{name:"应用出题推荐"}));
  await user.click(screen.getByRole("button",{name:"保存设置"}));
  expect(api.put).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button",{name:"确认保存"}));
  const off = {...group,effort:"none",follow_model:true}, low = {...off,effort:"low"};
  expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/bindings", {
    expected_revision:4,bindings:{authoring:group,plan:off,basic:off,code_order:low,code_compare:low,
      coding:low,code_input:{...own,effort:"low"},solve:own},
  });
});

it("skips a recommendation that the selected model cannot use", async () => {
  vi.mocked(api.get).mockResolvedValue({...data,bindings:{authoring:{...base,effort:"high"}}});
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button",{name:"应用出题推荐"}));
  expect(screen.getByLabelText("智能配题思考等级")).toHaveTextContent("高");
  expect(screen.queryByRole("button",{name:"保存设置"})).toBeNull();
  expect(api.put).not.toHaveBeenCalled();
});

it("separates dictation from synthesis and identifies streaming permission requirements", async () => {
  const user = userEvent.setup();
  render(<ModelCenter assignment onSwitch={vi.fn()} />);
  await user.click(await screen.findByRole("button", {name:/语音服务/}));
  await user.click(await screen.findByLabelText("教师语音输入模型"));
  expect(screen.queryByRole("option", {name:/tts-test|writer/})).toBeNull();
  await user.click(await screen.findByRole("option", {name:/flash-streaming/}));
  expect(screen.getByText("实时转写需另行开通权限")).toBeVisible();
  await user.click(screen.getByLabelText("讲稿配音模型"));
  expect(screen.queryByRole("option", {name:/asr-flash|writer/})).toBeNull();
  expect(await screen.findByRole("option", {name:"阿里云百炼 · tts-test"})).toBeVisible();
});

it("uses one shared catalog entry and keeps independent keys distinct", async () => {
  const item = {base_url:"https://api.deepseek.com", builtin:true, protocol:"openai" as const,
    key_configured:true, models:[{kind:"chat" as const, id:"deepseek-flash"}]};
  const shared = {...item, id:"student", name:"学生助教", connection_revision:2, peer_revision:5};
  vi.mocked(api.get).mockResolvedValue({...data,providers:[shared]});
  const {unmount} = render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  await screen.findByRole("button",{name:/DeepSeek/});
  expect(screen.getAllByText("deepseek-flash")).toHaveLength(1);
  expect(screen.queryByText(/基础档案|学生助教|讲稿与出题|连接设置|测试连接/)).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"管理模型"}));
  fireEvent.click(await screen.findByRole("button",{name:"保存模型"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",expect.objectContaining({
    connection_revision:2, peer_revision:5, name:"DeepSeek",
  })));
  unmount();
  const user = userEvent.setup();
  const once = render(<ModelCenter assignment onSwitch={vi.fn()}/>);
  await user.click(await screen.findByLabelText("教师命题默认模型"));
  expect(await screen.findByRole("option",{name:"DeepSeek · deepseek-flash"})).toBeVisible();
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.queryByText("恢复默认")).toBeNull();
  once.unmount();
  vi.mocked(api.get).mockResolvedValue({...data,providers:[
    {...item,id:"student",name:"学生助教"}, {...item,id:"legacy",name:"讲稿与出题"},
  ]});
  render(<ModelCenter assignment onSwitch={vi.fn()}/>);
  await user.click(await screen.findByLabelText("教师命题默认模型"));
  expect(await screen.findByRole("option",{name:"DeepSeek · deepseek-flash"})).toBeVisible();
  expect(screen.getByRole("option",{name:/DeepSeek 2 · deepseek-flash/})).toBeVisible();
});

it("edits an existing account without leaving the catalog and never carries the key to another address", async () => {
  vi.mocked(api.get).mockResolvedValue({...data,providers:[{...data.providers[0],id:"student",builtin:true,
    default_model:"writer", connection_revision:3}]});
  vi.mocked(api.post).mockResolvedValue({elapsed_ms:42});
  vi.mocked(api.put).mockRejectedValueOnce(new Error("设置冲突"));
  render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  const test = await screen.findByRole("button", {name:"测试 writer"});
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(test);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/admin/model-catalog/test", {model:"writer",provider:"student",expected_revision:4}));
  fireEvent.click(screen.getByRole("button", {name:"管理模型"}));
  fireEvent.click(await screen.findByRole("button", {name:"编辑服务商"}));
  const key = await screen.findByLabelText("API Key");
  expect(key).toHaveAttribute("type","password");
  expect(key).toHaveValue("");
  fireEvent.change(key,{target:{value:"first-key"}});
  fireEvent.change(screen.getByLabelText("API 地址"),{target:{value:"https://other.invalid"}});
  expect(key).toHaveValue("");
  expect(screen.getByRole("button",{name:"获取模型列表"})).toBeDisabled();
  fireEvent.change(key,{target:{value:"new-key"}});
  fireEvent.click(screen.getByRole("button",{name:"保存模型"}));
  expect(await screen.findByText("设置冲突")).toBeVisible();
  expect(key).toHaveValue("new-key");
  fireEvent.click(screen.getByRole("button",{name:"保存模型"}));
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
  fireEvent.click(screen.getByRole("button",{name:"保存模型"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/provider",expect.objectContaining({
    models:[data.providers[0].models[0],{id:"deepseek-flash",kind:"chat",vision:true,efforts:["none","high"]}],
  })));
});

it("uses named group inheritance, and keeps save and discard actions in the page header", async () => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue({...data,bindings:{plan:{provider:"old",model:"writer",effort:"high"}}});
  render(<ModelCenter assignment onSwitch={vi.fn()}/>);
  await user.click(await screen.findByLabelText("智能配题模型"));
  await user.click(await screen.findByRole("option",{name:/跟随教师命题/}));
  const actions = screen.getByRole("region",{name:"未保存修改操作"});
  expect(actions.closest(".page-heading")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"保存设置"}));
  expect(await screen.findByText(/跟随教师命题.*writer/)).toBeVisible();
  await user.click(screen.getByRole("button",{name:"确认保存"}));
  expect(api.put).toHaveBeenCalledWith("/admin/model-catalog/bindings", {bindings:{},expected_revision:4});
});

it("offers exact ID metadata and preserves nonempty choices until the administrator accepts suggestions", async () => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue({...data, recommendations:{
    "gpt-6.3-astra":{context:1050000,vision:true,efforts:["high"]},
  }});
  render(<ModelCenter assignment={false} onSwitch={vi.fn()}/>);
  await user.click(await screen.findByRole("button",{name:"添加服务商"}));
  await user.click(await screen.findByRole("button",{name:"Anthropic"}));
  expect(screen.getByLabelText("API 地址")).toHaveValue("https://api.anthropic.com/v1");
  await user.click(screen.getByRole("button",{name:"OpenAI"}));
  expect(screen.getByLabelText("API 地址")).toHaveValue("https://api.openai.com/v1");
  const search = screen.getByLabelText("搜索或添加模型");
  fireEvent.change(search,{target:{value:"gpt-6.3-astra"}});
  fireEvent.keyDown(search,{key:"Enter"});
  expect(await screen.findByLabelText("上下文长度")).toHaveValue(1050000);
  const field = screen.getByLabelText("上下文长度");
  fireEvent.change(field,{target:{value:"300000"}});
  expect(field).toHaveValue(300000);
  await user.click(screen.getByRole("button",{name:"采用建议"}));
  expect(field).toHaveValue(1050000);
  expect(screen.getByRole("button",{name:"支持识图"})).toHaveAttribute("aria-pressed","true");
  expect(api.put).not.toHaveBeenCalled();
});

it("filters non-chat results and resets a new provider only after the change is confirmed", async () => {
  const user = userEvent.setup();
  vi.mocked(api.post).mockResolvedValue({models:["gpt-image-1","gpt-6.3-astra-healthcare","text-embedding-3-small","custom-image-chat"]
    .map(id => ({id,kind:"chat"}))});
  render(<ModelCenter assignment={false} onSwitch={vi.fn()} />);
  await user.click(await screen.findByRole("button",{name:"添加服务商"}));
  await user.click(await screen.findByRole("button",{name:"OpenAI"}));
  fireEvent.change(screen.getByLabelText("API Key"),{target:{value:"local-test"}});
  await user.click(screen.getByRole("button",{name:"获取模型列表"}));
  await user.click(await screen.findByRole("checkbox",{name:"启用 custom-image-chat"}));
  expect(screen.queryByRole("checkbox",{name:/embedding|gpt-image|healthcare/})).toBeNull();
  await user.click(screen.getByRole("button",{name:"Anthropic"}));
  await user.click(await screen.findByRole("button",{name:"确认"}));
  expect(await screen.findByLabelText("API Key")).toHaveValue("");
  expect(screen.getByLabelText("API 地址")).toHaveValue("https://api.anthropic.com/v1");
  expect(screen.queryByRole("checkbox",{name:"启用 custom-image-chat"})).toBeNull();
  expect(api.put).not.toHaveBeenCalled();
});
