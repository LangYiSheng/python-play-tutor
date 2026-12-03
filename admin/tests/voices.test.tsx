import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MyVoicesDialog } from "../src/features/voices/my-voices-dialog";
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

  await user.click(await screen.findByRole("button", { name: /开始复刻我的声音/ }));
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

it("polls 4 processing voices serially with concurrency <= 2 without overlapping slow rounds, and only reloads when status changes", async () => {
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
          // Each request takes 2000ms -> 4 voices at concurrency 2 take 4000ms (> 3000ms poll interval)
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
    });
    expect(listFetches).toBe(1);

    // Advance 3000ms -> Round 1 starts first batch of 2 voices (21, 22)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(refreshCalls).toEqual([21, 22]);
    expect(activeRefresh).toBe(2);
    expect(maxConcurrentRefresh).toBe(2);

    // Advance 1500ms (total 4500ms, >3s since Round 1 began): Round 1 still in-flight, NO Round 2 overlap!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(refreshCalls).toEqual([21, 22]);
    expect(maxConcurrentRefresh).toBe(2);

    // Advance 500ms -> first pair finishes at t=5000ms, second pair (23, 24) starts
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(refreshCalls).toEqual([21, 22, 23, 24]);
    expect(activeRefresh).toBe(2);
    expect(maxConcurrentRefresh).toBe(2);

    // Advance 2000ms -> Round 1 settles at t=7000ms; status stayed "processing", so no list reload or onChanged
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(activeRefresh).toBe(0);
    expect(listFetches).toBe(1);
    expect(onChanged).not.toHaveBeenCalled();

    // Round 2 scheduled 3000ms after Round 1 settled: voice 21 transitions to "ready"
    roundTwoReady = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000 + 4000);
    });
    expect(maxConcurrentRefresh).toBe(2);
    expect(listFetches).toBe(2);
    expect(onChanged).toHaveBeenCalledTimes(1);

    // Closing dialog mid-round cancels further writebacks
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    view.rerender(<MyVoicesDialog open={false} onOpenChange={() => {}} onChanged={onChanged} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("caps global voice refresh concurrency at <= 2 across close/reopen epochs and stops unstarted items on close", async () => {
  vi.useFakeTimers();
  try {
    const processingVoices = [31, 32, 33, 34].map((id) => ({
      ...sampleVoice,
      id,
      name: `跨代复刻-${id}`,
      status: "processing" as const,
      is_default: false,
    }));

    let activeRefresh = 0;
    let peakRefresh = 0;
    const startedIds: number[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        const method = init.method ?? "GET";
        if (url.endsWith("/teacher/voices") && method === "GET") {
          return Promise.resolve(json({ capabilities: sampleCapabilities, voices: processingVoices }));
        }
        const match = /\/teacher\/voices\/(\d+)\/refresh$/.exec(url);
        if (match && method === "POST") {
          const id = Number(match[1]);
          startedIds.push(id);
          activeRefresh += 1;
          peakRefresh = Math.max(peakRefresh, activeRefresh);
          // Each request takes 5000ms (> 3000ms reopen poll)
          return new Promise<Response>((resolve) => {
            setTimeout(() => {
              activeRefresh -= 1;
              resolve(json(processingVoices.find((v) => v.id === id)!));
            }, 5000);
          });
        }
        return Promise.resolve(json({}));
      }),
    );

    const view = render(<MyVoicesDialog open onOpenChange={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });

    // t=3000ms: Epoch 1 starts first 2 refreshes (31, 32)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(startedIds).toEqual([31, 32]);
    expect(activeRefresh).toBe(2);

    // Close and immediately reopen while 31 & 32 are STILL in-flight (remaining 4000ms)
    view.rerender(<MyVoicesDialog open={false} onOpenChange={() => {}} />);
    view.rerender(<MyVoicesDialog open onOpenChange={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });

    // Advance 3500ms (t=6500ms): Epoch 2's 3000ms poll fires while Epoch 1's 31 & 32 still have 1500ms left!
    // Shared 2-slot gate MUST hold Epoch 2 queued so peakRefresh never exceeds 2!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(peakRefresh).toBeLessThanOrEqual(2);
    expect(activeRefresh).toBeLessThanOrEqual(2);
    // Epoch 1's unstarted 33 & 34 must NOT be dispatched after Epoch 1 closed!
    expect(startedIds).toEqual([31, 32]);

    // Advance 1500ms (t=8000ms): 31 & 32 finish -> Epoch 2 acquires the freed 2 slots!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(peakRefresh).toBe(2);
    expect(activeRefresh).toBe(2);
    expect(startedIds).toEqual([31, 32, 31, 32]);

    // Close dialog before Epoch 2 finishes -> remaining 33 & 34 of Epoch 2 are NEVER dispatched!
    view.rerender(<MyVoicesDialog open={false} onOpenChange={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(peakRefresh).toBe(2);
    expect(startedIds).toEqual([31, 32, 31, 32]);
  } finally {
    vi.useRealTimers();
  }
});

it("resets busy preview state when closing and reopening dialog while voice preview audio is still loading", async () => {
  let resolvePreview!: (res: Response) => void;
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
  const view = render(<MyVoicesDialog open onOpenChange={onOpenChange} />);

  await user.click(await screen.findByRole("button", { name: /试听样音/ }));
  expect(screen.getByRole("button", { name: /复刻新声音/ })).toBeDisabled();

  // Close via footer button and reopen while preview request is still pending
  await user.click(screen.getAllByRole("button", { name: "关闭" })[0]);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  view.rerender(<MyVoicesDialog open={false} onOpenChange={onOpenChange} />);
  view.rerender(<MyVoicesDialog open onOpenChange={onOpenChange} />);

  // Action buttons MUST be immediately enabled in the reopened dialog!
  const cloneBtn = await screen.findByRole("button", { name: /复刻新声音/ });
  const previewBtn = await screen.findByRole("button", { name: /试听样音/ });
  expect(cloneBtn).not.toBeDisabled();
  expect(previewBtn).not.toBeDisabled();

  // Late preview response from the previous open epoch is ignored cleanly
  await act(async () => {
    resolvePreview(new Response("ID3", { status: 200, headers: { "Content-Type": "audio/mpeg" } }));
    await Promise.resolve();
  });
  expect(screen.queryByLabelText("张老师-课堂原声试听音频")).toBeNull();
});

it("queues manual 刷新状态 behind the shared 2-slot refresh gate alongside auto-polling", async () => {
  vi.useFakeTimers();
  try {
    const processingVoices = [41, 42, 43].map((id) => ({
      ...sampleVoice,
      id,
      name: `门控复刻-${id}`,
      status: "processing" as const,
      is_default: false,
    }));

    let activeRefresh = 0;
    let peakRefresh = 0;
    const startedIds: number[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        const method = init.method ?? "GET";
        if (url.endsWith("/teacher/voices") && method === "GET") {
          return Promise.resolve(json({ capabilities: sampleCapabilities, voices: processingVoices }));
        }
        const match = /\/teacher\/voices\/(\d+)\/refresh$/.exec(url);
        if (match && method === "POST") {
          const id = Number(match[1]);
          startedIds.push(id);
          activeRefresh += 1;
          peakRefresh = Math.max(peakRefresh, activeRefresh);
          return new Promise<Response>((resolve) => {
            setTimeout(() => {
              activeRefresh -= 1;
              const base = processingVoices.find((v) => v.id === id)!;
              resolve(json({ ...base, status: id === 43 ? ("ready" as const) : ("processing" as const) }));
            }, 4000);
          });
        }
        return Promise.resolve(json({}));
      }),
    );

    const view = render(<MyVoicesDialog open onOpenChange={() => {}} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // t=3000ms: Auto-poll fills both shared refresh slots with 41 & 42
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(startedIds).toEqual([41, 42]);
    expect(activeRefresh).toBe(2);
    expect(peakRefresh).toBe(2);

    // Click manual 刷新状态 on voice 43 while 41 & 42 are still in-flight -> MUST wait in shared gate!
    const refreshBtns = screen.getAllByRole("button", { name: /刷新状态/ });
    await act(async () => {
      fireEvent.click(refreshBtns[2]);
      await Promise.resolve();
    });
    expect(startedIds).toEqual([41, 42]);
    expect(peakRefresh).toBe(2);

    // Advance 4000ms -> 41 & 42 finish, freeing slots for queued auto-poll 43 + manual 43 (still <= 2 concurrent!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(peakRefresh).toBe(2);
    expect(activeRefresh).toBeLessThanOrEqual(2);
    expect(startedIds.filter((id) => id === 43).length).toBeGreaterThanOrEqual(1);

    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(peakRefresh).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it("blocks UI close during apply and ignores stale onApplyVoice completion if reopened in a new epoch", async () => {
  let resolveApply!: () => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("/teacher/voices")) {
        return Promise.resolve(json({ capabilities: sampleCapabilities, voices: [sampleVoice] }));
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

  await user.click(await screen.findByRole("button", { name: "应用到此课件" }));
  expect(onApplyVoice).toHaveBeenCalledTimes(1);

  // 1) Footer 关闭 button is disabled while apply is in-flight so UI click cannot close prematurely
  const closeBtns = screen.getAllByRole("button", { name: "关闭" });
  const footerCloseBtn = closeBtns.find((btn) => btn.hasAttribute("disabled"));
  expect(footerCloseBtn).toBeDefined();
  expect(onOpenChange).not.toHaveBeenCalled();

  // 2) Parent externally closes and reopens dialog in a new epoch; late resolveApply() MUST NOT close the new dialog!
  view.rerender(
    <MyVoicesDialog open={false} onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />,
  );
  view.rerender(
    <MyVoicesDialog open onOpenChange={onOpenChange} onApplyVoice={onApplyVoice} />,
  );
  expect(await screen.findByRole("button", { name: "应用到此课件" })).not.toBeDisabled();

  await act(async () => {
    resolveApply();
    await Promise.resolve();
  });
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});
