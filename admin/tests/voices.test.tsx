import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MyVoicesDialog, MyVoicesPanel } from "../src/features/voices/my-voices-dialog";
import { NarrationReview } from "../src/features/materials/narration/review";

afterEach(() => vi.unstubAllGlobals());

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleCapabilities = {
  speech_configured: true,
  protocol: "dashscope",
  default_model: "qwen-audio-3.1-tts-flash",
  default_voice: "longanhuan_v3.1",
  default_speed: 1,
  default_instruction: "",
  instruction_supported: true,
  instruction_presets: [
    { id: "natural", label: "自然授课", text: "请用自然连贯的普通话大学课堂授课语气朗读，语流顺畅，句中不要多余停顿，吐字清晰亲切。" },
    { id: "fluent", label: "流畅明快", text: "请用流畅明快、节奏紧凑的授课语气连贯朗读，句内不断开停顿，表达生动有条理。" },
    { id: "calm", label: "温和沉稳", text: "请用温和沉稳、逻辑清晰的讲解语气平稳朗读，语句衔接顺畅自然，无突兀卡顿。" },
  ],
  clone_supported: true,
  clone_hint: "支持上传或录制 10–20 秒清晰干声，直接通过阿里百炼复刻你的专属音色。",
};

const sampleVoice = {
  id: 11,
  name: "张老师-课堂原声",
  provider: "dashscope",
  target_model: "qwen-audio-3.1-tts-flash",
  provider_voice_id: "qwen-audio-3.1-tts-flash-t1-abc",
  status: "ready" as const,
  error: "",
  has_sample: true,
  sample_seconds: 16,
  is_default: true,
  material_count: 2,
  created_at: "2026-11-26T12:00:00+00:00",
  updated_at: "2026-11-26T12:00:00+00:00",
};

it("lists teacher voices, previews audio and enrolls a new voice via file upload", async () => {
  const calls: { url: string; method: string; isForm?: boolean; body?: unknown }[] = [];
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:voice-preview"; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method !== "GET") {
        calls.push({
          url,
          method,
          isForm: init.body instanceof FormData,
          body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
        });
      }
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [sampleVoice] });
      }
      if (url.endsWith("/teacher/voices/11/preview")) {
        return new Response("ID3fake", { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      }
      if (url.endsWith("/teacher/voices/enroll")) {
        return json({ ...sampleVoice, id: 12, name: "新复刻音色", is_default: true }, 201);
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  const onChanged = vi.fn();
  render(<MyVoicesDialog open onOpenChange={() => {}} onChanged={onChanged} />);

  expect(await screen.findByText("张老师-课堂原声")).toBeTruthy();
  expect(screen.getByText(/已用于 2 份课件/)).toBeTruthy();

  // Preview voice + switch preview style & speed
  await user.click(screen.getByRole("button", { name: /试听样音/ }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith("/teacher/voices/11/preview"))).toBe(true));
  expect(await screen.findByLabelText("张老师-课堂原声试听音频")).toBeTruthy();

  await user.click(screen.getByLabelText("试听朗读语气"));
  await user.click(await screen.findByRole("option", { name: "流畅明快" }));
  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url.endsWith("/teacher/voices/11/preview") &&
          (c.body as { instruction?: string })?.instruction === sampleCapabilities.instruction_presets[1].text,
      ),
    ).toBe(true),
  );

  await user.click(screen.getByLabelText("试听语速"));
  await user.click(await screen.findByRole("option", { name: "1.1x" }));
  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url.endsWith("/teacher/voices/11/preview") &&
          (c.body as { speed?: number })?.speed === 1.1,
      ),
    ).toBe(true),
  );

  // Enroll new voice via file upload
  await user.click(screen.getByRole("button", { name: /复刻新声音/ }));
  expect(await screen.findByText("复刻我的声音")).toBeTruthy();
  const nameInput = screen.getByLabelText("1. 声音名称");
  await user.clear(nameInput);
  await user.type(nameInput, "新复刻音色");

  const fileInput = document.getElementById("enroll-voice-file") as HTMLInputElement;
  const fakeWav = new File([new Uint8Array(4096)], "teacher.wav", { type: "audio/wav" });
  await user.upload(fileInput, fakeWav);

  const submit = screen.getByRole("button", { name: /开始复刻声音/ });
  expect(submit).toBeDisabled();

  await user.click(screen.getByText(/确认该音频为本人真实声音/));
  expect(submit).not.toBeDisabled();
  await user.click(submit);

  await waitFor(() =>
    expect(calls.some((c) => c.url.endsWith("/teacher/voices/enroll") && c.isForm === true)).toBe(true),
  );
  expect(onChanged).toHaveBeenCalled();
});

it("switches material voice and offers regenerating mismatched pages in narration review", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method !== "GET") {
        calls.push({ url, method, body: init.body ? JSON.parse(init.body as string) : undefined });
      }
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [sampleVoice] });
      }
      if (url.endsWith("/quota")) return json({ used_today: 0, daily_limit: 300, available: true });
      if (url.endsWith("/audio") || url.endsWith("/voice")) {
        return json({
          available: true,
          voice: "qwen-audio-3.1-tts-flash-t1-abc",
          voice_name: "张老师-课堂原声",
          voice_source: "custom",
          voice_mode: "custom",
          selected_voice_id: 11,
          system_voice: "longanhuan_v3.1",
          mismatched_count: 1,
          model: "qwen-audio-3.1-tts-flash",
          pages: [{ page_no: 1, status: "accepted", ready: true, seconds: 12, audio_voice: "longanhuan_v3.1", voice_mismatch: true }],
        });
      }
      if (url.endsWith("/narrations")) {
        return json({
          material_id: 7,
          title: "第 1 讲",
          coverage: { pages: 1, covered: 1, missing: 0, draft: 0, accepted: 1, rejected: 0, unavailable: 0, stale: 0 },
          pages: [
            {
              page_no: 1,
              title: "变量",
              has_text: true,
              source_chars: 10,
              source_text: "变量定义",
              raw_text: "变量定义",
              digest: null,
              narration: {
                text: "这一页讲变量。",
                bridge_in: "",
                target_seconds: 60,
                status: "accepted",
                source: "ai_generated",
                model: "deepseek-flash",
                image_used: false,
                anchors: [],
                edited_by_teacher: false,
                reviewed_at: "2026-11-26T12:00:00Z",
                stale_reason: null,
              },
            },
          ],
        });
      }
      if (url.endsWith("/job")) {
        return json({ running: false, queued: false, kind: "audio", status: "done", done: 1, total: 1, message: "", failed: [] });
      }
      if (url.includes("/calibrate")) return new Response("missing", { status: 404 });
      if (url.endsWith("/audio-batch")) {
        return json({ job: { running: false, queued: false, kind: "audio", status: "done", done: 1, total: 1, message: "", failed: [] } }, 202);
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  expect(await screen.findByText("旧音色")).toBeTruthy();
  expect(screen.getByRole("button", { name: /用新音色重合成/ })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: /生成全文配音（1 页旧音色）/ }));
  expect(await screen.findByText("检测到 1 页旧音色音频")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "用当前音色重合成全部页" }));

  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url.endsWith("/audio-batch") &&
          (c.body as { regenerate_mismatch?: boolean })?.regenerate_mismatch === true,
      ),
    ).toBe(true),
  );
});

it("updates material speech instruction and forces batch resynthesis when style changes", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  let currentInstruction: string | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const parsedBody = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      if (method !== "GET") {
        calls.push({ url, method, body: parsedBody });
      }
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [sampleVoice] });
      }
      if (url.endsWith("/quota")) return json({ used_today: 0, daily_limit: 300, available: true });
      if (url.endsWith("/voice") && method === "PUT") {
        currentInstruction = parsedBody?.speech_instruction ?? null;
        return json({
          available: true,
          voice: "qwen-audio-3.1-tts-flash-t1-abc",
          voice_name: "张老师-课堂原声",
          voice_source: "custom",
          voice_mode: "custom",
          selected_voice_id: 11,
          system_voice: "longanhuan_v3.1",
          mismatched_count: 0,
          model: "qwen-audio-3.1-tts-flash",
          speech_instruction: currentInstruction,
          effective_instruction: currentInstruction ?? "",
          speech_speed: null,
          effective_speed: 1,
          instruction_supported: true,
          instruction_presets: sampleCapabilities.instruction_presets,
          pages: [{ page_no: 1, status: "accepted", ready: true, seconds: 12, audio_voice: "qwen-audio-3.1-tts-flash-t1-abc", voice_mismatch: false }],
        });
      }
      if (url.endsWith("/audio")) {
        return json({
          available: true,
          voice: "qwen-audio-3.1-tts-flash-t1-abc",
          voice_name: "张老师-课堂原声",
          voice_source: "custom",
          voice_mode: "custom",
          selected_voice_id: 11,
          system_voice: "longanhuan_v3.1",
          mismatched_count: 0,
          model: "qwen-audio-3.1-tts-flash",
          speech_instruction: currentInstruction,
          effective_instruction: currentInstruction ?? "",
          speech_speed: null,
          effective_speed: 1,
          instruction_supported: true,
          instruction_presets: sampleCapabilities.instruction_presets,
          pages: [{ page_no: 1, status: "accepted", ready: true, seconds: 12, audio_voice: "qwen-audio-3.1-tts-flash-t1-abc", voice_mismatch: false }],
        });
      }
      if (url.endsWith("/narrations")) {
        return json({
          material_id: 7,
          title: "第 1 讲",
          coverage: { pages: 1, covered: 1, missing: 0, draft: 0, accepted: 1, rejected: 0, unavailable: 0, stale: 0 },
          pages: [
            {
              page_no: 1,
              title: "变量",
              has_text: true,
              source_chars: 10,
              source_text: "变量定义",
              raw_text: "变量定义",
              digest: null,
              narration: {
                text: "这一页讲变量。",
                bridge_in: "",
                target_seconds: 60,
                status: "accepted",
                source: "ai_generated",
                model: "deepseek-flash",
                image_used: false,
                anchors: [],
                edited_by_teacher: false,
                reviewed_at: "2026-11-26T12:00:00Z",
                stale_reason: null,
              },
            },
          ],
        });
      }
      if (url.endsWith("/job")) {
        return json({ running: false, queued: false, kind: "audio", status: "done", done: 1, total: 1, message: "", failed: [] });
      }
      if (url.includes("/calibrate")) return new Response("missing", { status: 404 });
      if (url.endsWith("/audio-batch")) {
        return json({ job: { running: false, queued: false, kind: "audio", status: "done", done: 1, total: 1, message: "", failed: [] } }, 202);
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const stylePicker = await screen.findByLabelText("朗读语气");
  await user.click(stylePicker);
  await user.click(await screen.findByRole("option", { name: "流畅明快" }));

  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url.endsWith("/voice") &&
          c.method === "PUT" &&
          (c.body as { speech_instruction?: string })?.speech_instruction === sampleCapabilities.instruction_presets[1].text,
      ),
    ).toBe(true),
  );

  await user.click(screen.getByRole("button", { name: "生成全文配音" }));
  expect(await screen.findByText("已调整朗读语气或语速")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "用当前音色重合成全部页" }));

  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url.endsWith("/audio-batch") &&
          (c.body as { force?: boolean })?.force === true,
      ),
    ).toBe(true),
  );
});

it("accepts drag-and-drop audio upload and rejects non-audio files", async () => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:voice-drop"; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [] });
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  render(<MyVoicesDialog open onOpenChange={() => {}} />);

  // Empty state converges to a single primary enroll CTA without duplicating top-banner actions
  const startCloneBtn = await screen.findByRole("button", { name: /开始复刻我的声音/ });
  expect(screen.queryByRole("button", { name: /复刻新声音/ })).not.toBeInTheDocument();
  await user.click(startCloneBtn);
  const dropzone = await screen.findByTestId("voice-upload-dropzone");

  // Non-audio drop is rejected with a clear message
  const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
  fireEvent.dragOver(dropzone, { dataTransfer: { files: [badFile] } });
  fireEvent.drop(dropzone, { dataTransfer: { files: [badFile] } });
  expect(await screen.findByText(/仅支持 \.wav/)).toBeTruthy();

  // Valid audio drop populates the sample preview
  const goodFile = new File([new Uint8Array(2048)], "teacher.m4a", { type: "audio/mp4" });
  fireEvent.dragEnter(dropzone, { dataTransfer: { files: [goodFile] } });
  expect(screen.getByText("松开鼠标即可导入音频文件")).toBeTruthy();
  fireEvent.drop(dropzone, { dataTransfer: { files: [goodFile] } });
  expect(await screen.findByText(/已选择：teacher\.m4a/)).toBeTruthy();
});

it("stops late microphone tracks immediately and never starts MediaRecorder when closed while getUserMedia is pending", async () => {
  let resolveMic!: (stream: MediaStream) => void;
  const micPromise = new Promise<MediaStream>((resolve) => {
    resolveMic = resolve;
  });
  const track1Stop = vi.fn();
  const track2Stop = vi.fn();
  const fakeStream = {
    getTracks: () => [{ stop: track1Stop }, { stop: track2Stop }],
  } as unknown as MediaStream;

  const getUserMediaSpy = vi.fn(() => micPromise);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: getUserMediaSpy },
  });

  const recorderStartSpy = vi.fn();
  class FakeMediaRecorder {
    static isTypeSupported() {
      return true;
    }
    state = "inactive";
    ondataavailable: ((e: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    start = recorderStartSpy;
    stop = vi.fn();
  }
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [] });
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const view = render(<MyVoicesDialog open onOpenChange={onOpenChange} />);

  await user.click(await screen.findByRole("button", { name: /开始复刻我的声音/ }));
  const recordBtn = await screen.findByRole("button", { name: /开始录音/ });

  // Synchronous single-flight blocks duplicate getUserMedia calls on rapid clicks
  fireEvent.click(recordBtn);
  fireEvent.click(recordBtn);
  expect(getUserMediaSpy).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole("button", { name: /等待麦克风授权/ })).toBeDisabled();

  // User closes dialog BEFORE browser microphone permission resolves
  view.rerender(<MyVoicesDialog open={false} onOpenChange={onOpenChange} />);

  // Late microphone grant resolves after dialog is already closed
  await act(async () => {
    resolveMic(fakeStream);
    await Promise.resolve();
  });

  expect(track1Stop).toHaveBeenCalledTimes(1);
  expect(track2Stop).toHaveBeenCalledTimes(1);
  expect(recorderStartSpy).toHaveBeenCalledTimes(0);
});

it("caps voice refresh concurrency at <= 2 across auto-polls, manual refresh, and close/reopen epochs without reloading unchanged status", async () => {
  vi.useFakeTimers();
  try {
    const processingVoices = [21, 22, 23, 24].map((id) => ({
      ...sampleVoice,
      id,
      name: `复刻中-${id}`,
      status: "processing" as const,
      is_default: false,
    }));

    let listFetches = 0;
    let activeRefresh = 0;
    let maxConcurrentRefresh = 0;
    let roundTwoReady = false;
    const refreshCalls: number[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        const method = init.method ?? "GET";
        if (url.endsWith("/teacher/voices") && method === "GET") {
          listFetches += 1;
          return Promise.resolve(
            json({
              capabilities: sampleCapabilities,
              voices: processingVoices.map((v) =>
                roundTwoReady && v.id === 21 ? { ...v, status: "ready" as const } : v,
              ),
            }),
          );
        }
        const refreshMatch = /\/teacher\/voices\/(\d+)\/refresh$/.exec(url);
        if (refreshMatch && method === "POST") {
          const id = Number(refreshMatch[1]);
          refreshCalls.push(id);
          activeRefresh += 1;
          maxConcurrentRefresh = Math.max(maxConcurrentRefresh, activeRefresh);
          return new Promise<Response>((resolve) => {
            setTimeout(() => {
              activeRefresh -= 1;
              const base = processingVoices.find((v) => v.id === id)!;
              resolve(
                json(
                  roundTwoReady && id === 21 ? { ...base, status: "ready" as const } : base,
                ),
              );
            }, 2000);
          });
        }
        return Promise.resolve(json({}));
      }),
    );

    const onChanged = vi.fn();
    const view = render(<MyVoicesDialog open onOpenChange={() => {}} onChanged={onChanged} />);

    // Flush initial list load
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listFetches).toBe(1);

    // t=3000ms -> Round 1 starts first batch of 2 voices (21, 22)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(refreshCalls).toEqual([21, 22]);
    expect(activeRefresh).toBe(2);
    expect(maxConcurrentRefresh).toBe(2);

    // Advance 4000ms -> Round 1 finishes (21,22 then 23,24) without overlap; unchanged status skips list reload & onChanged
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(activeRefresh).toBe(0);
    expect(maxConcurrentRefresh).toBe(2);
    expect(refreshCalls).toEqual([21, 22, 23, 24]);
    expect(listFetches).toBe(1);
    expect(onChanged).not.toHaveBeenCalled();

    // Round 2: starts [21, 22]; manual 刷新状态 on voice 23 MUST wait behind the shared 2-slot gate
    roundTwoReady = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(refreshCalls).toEqual([21, 22, 23, 24, 21, 22]);
    expect(activeRefresh).toBe(2);

    const refreshBtns = screen.getAllByRole("button", { name: /刷新状态/ });
    await act(async () => {
      fireEvent.click(refreshBtns[2]);
      await Promise.resolve();
    });
    expect(refreshCalls).toEqual([21, 22, 23, 24, 21, 22]);
    expect(maxConcurrentRefresh).toBe(2);

    // Finish Round 2 + queued manual refresh -> voice 21 becomes ready, list reloads & onChanged fires
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(maxConcurrentRefresh).toBe(2);
    expect(listFetches).toBeGreaterThanOrEqual(2);
    expect(onChanged).toHaveBeenCalled();
    const changedBeforeClose = onChanged.mock.calls.length;

    // Close and immediately reopen mid-round -> shared gate still caps peak concurrency <= 2 across epochs
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    view.rerender(<MyVoicesDialog open={false} onOpenChange={() => {}} onChanged={onChanged} />);
    view.rerender(<MyVoicesDialog open onOpenChange={() => {}} onChanged={onChanged} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(maxConcurrentRefresh).toBe(2);

    // Closing dialog stops further writebacks
    view.rerender(<MyVoicesDialog open={false} onOpenChange={() => {}} onChanged={onChanged} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onChanged).toHaveBeenCalledTimes(changedBeforeClose);
    expect(maxConcurrentRefresh).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it("resets busy preview/apply state across close-reopen epochs and ignores stale completions", async () => {
  let resolvePreview!: (res: Response) => void;
  let resolveApply!: () => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return Promise.resolve(json({ capabilities: sampleCapabilities, voices: [sampleVoice] }));
      }
      if (url.endsWith("/teacher/voices/11/preview")) {
        return new Promise<Response>((resolve) => {
          resolvePreview = resolve;
        });
      }
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const onApplyVoice = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveApply = resolve;
      }),
  );
  const view = render(
    <MyVoicesDialog open onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />,
  );

  // 1) Close & reopen while preview audio is loading -> buttons re-enable and stale audio is ignored
  await user.click(await screen.findByRole("button", { name: /试听样音/ }));
  expect(screen.getByRole("button", { name: /复刻新声音/ })).toBeDisabled();

  await user.click(screen.getAllByRole("button", { name: "关闭" })[0]);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  onOpenChange.mockClear();
  view.rerender(<MyVoicesDialog open={false} onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />);
  view.rerender(<MyVoicesDialog open onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />);

  expect(await screen.findByRole("button", { name: /复刻新声音/ })).not.toBeDisabled();
  expect(screen.getByRole("button", { name: /试听样音/ })).not.toBeDisabled();
  await act(async () => {
    resolvePreview(new Response("ID3", { status: 200, headers: { "Content-Type": "audio/mpeg" } }));
    await Promise.resolve();
  });
  expect(screen.queryByLabelText("张老师-课堂原声试听音频")).toBeNull();

  // 2) Footer 关闭 is disabled during apply, and late resolveApply after reopen does not close the new epoch
  await user.click(screen.getByRole("button", { name: "应用到此课件" }));
  expect(onApplyVoice).toHaveBeenCalledTimes(1);
  const footerCloseBtn = screen.getAllByRole("button", { name: "关闭" }).find((btn) => btn.hasAttribute("disabled"));
  expect(footerCloseBtn).toBeDefined();
  expect(onOpenChange).not.toHaveBeenCalled();

  view.rerender(<MyVoicesDialog open={false} onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />);
  view.rerender(<MyVoicesDialog open onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />);
  expect(await screen.findByRole("button", { name: "应用到此课件" })).not.toBeDisabled();

  await act(async () => {
    resolveApply();
    await Promise.resolve();
  });
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it("aligns enroll form top row with items-start, caps enroll/bind subview width to max-w-3xl, and offers a top 返回音色列表 button", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [sampleVoice] });
      }
      return json({});
    }),
  );

  const user = userEvent.setup();
  const view = render(<MyVoicesPanel />);

  await screen.findByText("张老师-课堂原声");

  // Enter 「复刻我的声音」
  await user.click(screen.getByRole("button", { name: /复刻新声音/ }));
  const enrollForm = document.getElementById("enroll-voice-form")!;
  expect(enrollForm).not.toBeNull();
  expect(enrollForm.className).toContain("max-w-3xl");
  expect(view.container.firstElementChild?.className).toContain("max-w-3xl");

  // First row uses items-start with uniform label min-h-5 leading-5 (no .field vertical stretch mismatch)
  const nameInput = screen.getByLabelText("1. 声音名称");
  const modelInput = screen.getByLabelText("绑定模型");
  const topRow = nameInput.parentElement!.parentElement!;
  expect(topRow.className).toContain("items-start");
  expect(nameInput.parentElement!.className).not.toContain("field");
  expect(modelInput.parentElement!.className).not.toContain("field");
  expect(screen.getByText("1. 声音名称").className).toContain("leading-5");
  expect(screen.getByText("绑定模型").className).toContain("leading-5");

  // Lightweight top back button returns to list view
  await user.click(screen.getByRole("button", { name: "返回音色列表" }));
  expect(await screen.findByText("张老师-课堂原声")).toBeVisible();

  // Enter 「绑定已有音色 ID」 -> also capped at max-w-3xl with top back button
  await user.click(screen.getByRole("button", { name: /绑定已有音色 ID/ }));
  const bindForm = document.getElementById("bind-voice-form")!;
  expect(bindForm.className).toContain("max-w-3xl");
  expect(view.container.firstElementChild?.className).toContain("max-w-3xl");
  await user.click(screen.getByRole("button", { name: "返回音色列表" }));
  expect(await screen.findByText("张老师-课堂原声")).toBeVisible();
});

it("unifies pronoun-free copy and duration guidance across empty list, recording form (30s cap), local upload hint, and bind view", async () => {
  const prevMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const stopSpy = vi.fn();
  class FakeMediaRecorder {
    static isTypeSupported() {
      return true;
    }
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((e: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    start = vi.fn(() => {
      this.state = "recording";
    });
    stop = vi.fn(() => {
      this.state = "inactive";
      stopSpy();
      this.onstop?.();
    });
  }
  const fakeStream = {
    getTracks: () => [{ stop: vi.fn() }],
  } as unknown as MediaStream;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => fakeStream) },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return json({ capabilities: sampleCapabilities, voices: [] });
      }
      return json({});
    }),
  );

  try {
    const user = userEvent.setup();
    const view = render(<MyVoicesPanel />);

    // 1) Empty list view: pronoun-free copy + unified duration rule (no conflicting "15 秒" or "你/您")
    expect(await screen.findByText("还没有专属教学音色")).toBeVisible();
    expect(screen.getAllByText(/建议 10–20 秒，网页录音最长 30 秒/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/15 秒/)).not.toBeInTheDocument();
    expect(view.container.textContent).not.toMatch(/[你您]/);

    // 2) Enroll form -> web recording tab: unified duration rule + 00:30 upper-limit timer + auto-stop at 30s
    await user.click(screen.getByRole("button", { name: /开始复刻我的声音/ }));
    expect(await screen.findByText(/2\. 录制或上传清晰干声（建议 10–20 秒，网页录音最长 30 秒）/)).toBeVisible();
    expect(screen.getByText(/00:00 \/ 00:30/)).toBeVisible();
    expect(screen.getByText(/建议 10–20 秒，网页录音最长 30 秒，达到上限将自动停止录音。/)).toBeVisible();
    expect(view.container.textContent).not.toMatch(/[你您]/);

    // Auto-stop triggers at 30 seconds (matching / 00:30 timer limit)
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /开始录音/ }));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByRole("button", { name: /停止录音/ })).toBeVisible();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(29_000);
      });
      expect(stopSpy).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_250);
      });
      expect(stopSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    // 3) Enroll form -> local audio upload tab: unified duration rule + file size limit, no "你/您"
    await user.click(screen.getByRole("tab", { name: /上传本地音频/ }));
    expect(
      await screen.findByText(/单文件 ≤ 10 MB（建议 10–20 秒，网页录音最长 30 秒）/),
    ).toBeVisible();
    expect(view.container.textContent).not.toMatch(/[你您]/);

    // 4) Bind existing voice ID view: pronoun-free description
    await user.click(screen.getByRole("button", { name: "返回音色列表" }));
    await user.click(await screen.findByRole("button", { name: /绑定已有音色 ID/ }));
    expect(
      await screen.findByText("如已在云平台控制台创建过复刻音色，可直接粘贴音色 ID 绑定至当前账号。"),
    ).toBeVisible();
    expect(view.container.textContent).not.toMatch(/[你您]/);
  } finally {
    if (prevMediaDevices) {
      Object.defineProperty(navigator, "mediaDevices", prevMediaDevices);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  }
});
