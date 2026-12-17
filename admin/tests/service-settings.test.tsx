import { useState } from "react";
import { render } from "./render-with-toasts";
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { SettingsGroup } from '../src/components/settings-layout';
import { GlobalSettings } from '../src/features/management/settings';
import { ServiceSettings } from '../src/components/service-settings';
import { api } from '../src/lib/api';
import { SPEECH_INSTRUCTION_PRESETS } from '../src/lib/voice-api';

vi.mock('../src/lib/drafts', () => ({ useDraft: vi.fn() }));
vi.mock('../src/lib/api', () => ({ api: { get: vi.fn(), put: vi.fn(), post: vi.fn() }, errorMessage: (e: Error) => e.message }));
const config = { revision: 0, base_url: 'https://example.invalid', model: 'writer', vision_model: 'vision', effort: 'none', max_tokens: 8000, timeout: 120, daily_pages: 300, key_configured: true, source: 'environment' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async path => path.includes('/course/settings') ? { revision: 1, assistant: { enabled: true }, roles: [] } : config);
});
it('retains service drafts across icon tabs', async () => {
  const w = render(<GlobalSettings />);
  await screen.findByRole('button', { name: '测试已保存连接' });
  const tab = screen.getByRole('tab', { name: '讲稿与出题' });
  expect(tab.querySelector('svg')).not.toBeNull();
  fireEvent.click(tab);
  const input = await screen.findByLabelText('页面图像模型');
  fireEvent.change(input, { target: { value: 'unsaved-vision' } });
  fireEvent.click(screen.getByRole('tab', { name: '学生助教' }));
  fireEvent.click(tab);
  expect(screen.getByLabelText('页面图像模型')).toHaveValue('unsaved-vision');
  expect(tab).toHaveAccessibleDescription('未保存');
  expect(api.put).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
  w.unmount();
});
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
it('preserves keys after a conflict and clears transient key text only after save', async () => {
  vi.mocked(api.put).mockRejectedValueOnce(new Error('版本冲突')).mockResolvedValueOnce({ ...config, revision: 1 });
  render(<ServiceSettings service="authoring" />);
  const key = await screen.findByLabelText('API Key');
  expect(key).toHaveValue('');
  expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull();
  fireEvent.change(key, { target: { value: 'fixture-key' } });
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await screen.findByText('版本冲突');
  expect(key).toHaveValue('fixture-key');
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(key).toHaveValue(''));
  expect(await screen.findByText('设置已保存')).toBeVisible();
  expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it('keeps primary settings visible and collapses advanced fields by default', async () => {
  render(<ServiceSettings service="authoring" />);
  expect(await screen.findByLabelText('API 地址')).toBeVisible();
  expect(screen.getByLabelText('页面图像模型')).toBeVisible();
  expect(screen.queryByRole('spinbutton', { name: '每次回复上限（tokens）' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /高级设置/ }));
  expect(screen.getByRole('spinbutton', { name: '每次回复上限（tokens）' })).toHaveValue(8000);
});

it('shows the sticky bottom action bar only while editing the active tab and saves only that tab', async () => {
  vi.mocked(api.put).mockResolvedValue({ ...config, revision: 2 });
  render(<GlobalSettings />);
  await screen.findByRole('button', { name: '测试已保存连接' });
  expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '讲稿与出题' }));
  expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull();
  fireEvent.change(within(screen.getByRole('tabpanel', { name: '讲稿与出题' })).getByLabelText('模型名称'), { target: { value: 'draft-writer' } });
  const save = screen.getByRole('button', { name: '保存设置' });
  expect(save.closest('.settings-sticky-bar')).not.toBeNull();
  expect(screen.getAllByRole('button', { name: '取消编辑' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('tab', { name: '学生助教' }));
  expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '讲稿与出题' }));
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(vi.mocked(api.put).mock.calls[0][0]).toBe('/teacher/services/authoring');
});

it.each([['https://example.invalid', 'https://example.invalid'], ['https://api.openai.com/v1/', 'https://api.deepseek.com']])('fills protocol defaults from %s without changing credentials', async (baseUrl, expectedUrl) => {
  vi.mocked(api.get).mockResolvedValue({ ...config, base_url: baseUrl, protocol: 'openai', voice: 'custom-voice', format: 'mp3', speed: 1.5 });
  render(<ServiceSettings service="speech" />);
  const key = await screen.findByLabelText('API Key');
  fireEvent.change(key, { target: { value: 'unsaved-key' } });
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('语音接口协议'));
  await user.click(await screen.findByRole('option', { name: 'DeepSeek 工具语音接口' }));
  expect(screen.queryByLabelText('模型名称')).toBeNull();
  expect(screen.queryByLabelText('合成语速')).toBeNull();
  expect(screen.getByLabelText('API 地址')).toHaveValue(expectedUrl);
  expect(screen.getByLabelText('音色名称 / ID')).toHaveTextContent('Stella');
  expect(key).toHaveValue('unsaved-key');
  expect(api.put).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled();
});

it('lets dashscope speech settings apply an instruction preset and saves it', async () => {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path.includes('/speech/catalog')) {
      return { models: [{ id: 'qwen-audio-3.1-tts-flash', name: 'qwen-audio-3.1-tts-flash' }], voices: [], model_source: 'builtin', voice_source: 'builtin' };
    }
    return {
      revision: 3,
      protocol: 'dashscope',
      base_url: 'https://ws123.cn-beijing.maas.aliyuncs.com',
      model: 'qwen-audio-3.1-tts-flash',
      voice: 'longanhuan_v3.1',
      format: 'mp3',
      speed: 1,
      instruction: '',
      timeout: 60,
      key_configured: true,
      source: 'database',
    };
  });
  const fluentText = SPEECH_INSTRUCTION_PRESETS.find((p) => p.id === 'fluent')!.text;
  vi.mocked(api.put).mockResolvedValue({
    revision: 4,
    protocol: 'dashscope',
    base_url: 'https://ws123.cn-beijing.maas.aliyuncs.com',
    model: 'qwen-audio-3.1-tts-flash',
    voice: 'longanhuan_v3.1',
    format: 'mp3',
    speed: 1,
    instruction: fluentText,
    timeout: 60,
    key_configured: true,
    source: 'database',
  });

  render(<ServiceSettings service="speech" />);
  const user = userEvent.setup();
  const presetBtn = await screen.findByRole('button', { name: '流畅明快' });
  await user.click(presetBtn);
  const input = screen.getByLabelText(/默认朗读风格指令/);
  expect(input).toHaveValue(fluentText);

  await user.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(vi.mocked(api.put).mock.calls[0][1]).toMatchObject({
    instruction: fluentText,
  });
});

it('unifies ready status badges to 已就绪 and API Key placeholders to 已保存，留空保持不变 across GlobalSettings tabs', async () => {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/teacher/assistant/model') {
      return {
        enabled: true,
        revision: 1,
        base_url: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        reasoning_effort: '',
        context_window: 32768,
        compression_threshold: 24576,
        output_tokens: 2048,
        model_calls: 6,
        tool_calls: 12,
        timeout_seconds: 120,
        request_tokens: 262144,
        user_daily_requests: 20,
        key_configured: true,
        key_mask: 'sk-••••1234',
        source: 'database',
        token_counting: '保守估算',
      };
    }
    if (path === '/teacher/services/speech') {
      return {
        revision: 1,
        protocol: 'openai',
        base_url: 'https://api.openai.com',
        model: 'tts-1',
        voice: 'alloy',
        format: 'mp3',
        speed: 1,
        timeout: 60,
        key_configured: true,
        source: 'database',
      };
    }
    if (path === '/teacher/services/speech/catalog') {
      return { models: [], voices: [], model_source: 'builtin', voice_source: 'builtin' };
    }
    return config;
  });

  render(<GlobalSettings />);
  const studentPanel = screen.getByRole('tabpanel', { name: '学生助教' });
  const studentKey = await within(studentPanel).findByLabelText('API Key');
  await waitFor(() => expect(studentKey).toHaveAttribute('placeholder', '已保存，留空保持不变'));

  await waitFor(() => {
    expect(screen.getByRole('tab', { name: '学生助教' })).toHaveAccessibleDescription('已就绪');
    expect(screen.getByRole('tab', { name: '讲稿与出题' })).toHaveAccessibleDescription('已就绪');
    expect(screen.getByRole('tab', { name: '语音合成' })).toHaveAccessibleDescription('已就绪');
  });

  fireEvent.click(screen.getByRole('tab', { name: '讲稿与出题' }));
  const authoringPanel = screen.getByRole('tabpanel', { name: '讲稿与出题' });
  expect(within(authoringPanel).getByLabelText('API Key')).toHaveAttribute('placeholder', '已保存，留空保持不变');

  fireEvent.click(screen.getByRole('tab', { name: '语音合成' }));
  const speechPanel = screen.getByRole('tabpanel', { name: '语音合成' });
  expect(within(speechPanel).getByLabelText('API Key')).toHaveAttribute('placeholder', '已保存，留空保持不变');
});

it('applies the question preset locally, permits individual changes and resets overrides', async () => {
  const user = userEvent.setup();
  const saved = { ...config, effort: 'high', task_efforts: { knowledge: 'medium' } };
  vi.mocked(api.get).mockResolvedValueOnce(saved);
  vi.mocked(api.put).mockImplementationOnce(async (_, body) => ({ ...saved, ...(body as object), revision: 1 }));
  render(<ServiceSettings service="authoring" />);
  await user.click(await screen.findByRole('button', { name: '应用出题推荐' }));
  expect(screen.getByLabelText('AI 智能配题')).toHaveTextContent('关闭');
  expect(screen.getByLabelText('代码排序题')).toHaveTextContent('低');
  expect(screen.getByLabelText('提取知识点')).toHaveTextContent('中');
  expect(screen.getByLabelText('改题与解析')).toHaveTextContent('跟随默认（高）');
  expect(api.put).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText('输入构造题'));
  await user.click(await screen.findByRole('option', { name: '高' }));
  await user.click(screen.getByRole('button', { name: '保存设置' }));
  expect(api.put).toHaveBeenCalledWith('/teacher/services/authoring', expect.objectContaining({
    effort: 'high', expected_revision: 0, task_efforts: { plan: 'none', basic: 'none', code_order: 'low',
      code_compare: 'low', code_input: 'high', coding: 'low', knowledge: 'medium' },
  }));
  await user.click(screen.getByRole('button', { name: '全部跟随默认' }));
  expect(screen.getByLabelText('代码排序题')).toHaveTextContent('跟随默认（高）');
  expect(api.post).not.toHaveBeenCalled();
});
