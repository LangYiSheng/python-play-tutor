import { useState } from "react";
import { render } from "./render-with-toasts";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { SettingsGroup } from "../src/components/settings-layout";
import { ServiceOptions } from "../src/features/management/service-options";
import { api } from "../src/lib/api";
import { SPEECH_INSTRUCTION_PRESETS } from "../src/lib/voice-api";

vi.mock("../src/lib/api", () => ({api:{get:vi.fn(),put:vi.fn()},errorMessage:(e:Error)=>e.message}));
beforeEach(() => vi.clearAllMocks());

it('respects forceOpen on collapsible SettingsGroup', async () => {
  const user = userEvent.setup();
  function ForcedDemo() {
    const [force, setForce] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setForce(false)}>
          解除强制展开
        </button>
        <SettingsGroup title="高级参数" collapsible forceOpen={force}>
          <label>
            最大并发
            <input type="number" defaultValue={4} />
          </label>
        </SettingsGroup>
      </>
    );
  }
  render(<ForcedDemo />);
  const groupToggle = screen.getByRole('button', { name: '高级参数' });
  expect(groupToggle.closest('.settings-group')).toHaveAttribute('data-collapsible', 'true');
  expect(groupToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('spinbutton', { name: '最大并发' })).toBeVisible();

  await user.click(screen.getByRole('button', { name: '解除强制展开' }));
  expect(groupToggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('spinbutton', { name: '最大并发' })).toBeNull();
});

it("saves a dashscope instruction preset while leaving the voice and connection intact", async () => {
  vi.mocked(api.get).mockResolvedValue({revision:2, base_url:"https://dashscope.aliyuncs.com",
    protocol:"dashscope", model:"voice", format:"mp3", voice:"Meilin", speed:1, timeout:60, instruction:""});
  const preset = SPEECH_INSTRUCTION_PRESETS[0];
  render(<ServiceOptions service="speech" reload={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"配音参数"}));
  fireEvent.click(await screen.findByRole("button",{name:preset.label}));
  expect(screen.getByLabelText("朗读风格")).toHaveValue(preset.text);
  fireEvent.click(screen.getByRole("button",{name:"保存参数"}));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/teacher/services/speech",{
    expected_revision:2,base_url:"https://dashscope.aliyuncs.com",protocol:"dashscope",model:"voice",
    format:"mp3",voice:"Meilin",speed:1,timeout:60,instruction:preset.text,
  }));
});

it("only updates generation options and retains existing per-task efforts", async () => {
  const config = {revision:3, base_url:"https://example.invalid", model:"writer", vision_model:"viewer",
    effort:"none", task_efforts:{coding:"low"}, daily_pages:120, max_tokens:8000,timeout:60};
  vi.mocked(api.get).mockResolvedValue(config);
  render(<ServiceOptions service="authoring" reload={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"生成参数"}));
  fireEvent.change(await screen.findByLabelText("每门课每日讲稿页数"), {target:{value:330}});
  expect(screen.queryByLabelText("API Key")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"保存参数"}));
  const {revision,...rest} = config;
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/teacher/services/authoring",{
    ...rest,expected_revision:revision,daily_pages:330,
  }));
});
