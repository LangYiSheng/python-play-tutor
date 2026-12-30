import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { DictationControls, Transcript, useDictation } from "../src/features/dictation/dictation";
import { setToken } from "../src/lib/api";

type Result = { text: string; send: boolean; error?: string };

function Input({ complete }: { complete: (result: Result) => void }) {
  const voice = useDictation(complete);
  return <>
    {voice.phase && <Transcript text={voice.text} />}
    <DictationControls voice={voice} send={() => { throw Error("Unexpected text submission"); }} />
  </>;
}

async function listen() {
  const complete = vi.fn();
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const port = {
    postMessage: vi.fn(),
    onmessage: (_e: { data: Int16Array | null }) => {},
  };
  const connect = vi.fn().mockReturnThis();
  const disconnect = vi.fn();
  const sent = vi.fn();
  const connections: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = Socket.OPEN;
    onopen = () => {};
    onclose: (() => void) | null = null;
    onmessage = (_e: { data: string }) => {};
    close = vi.fn();
    send = sent;
    constructor() { connections.push(this); }
  }
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  vi.stubGlobal("AudioContext", class {
    audioWorklet = { addModule: async () => {} };
    createMediaStreamSource = () => ({ connect, disconnect });
    resume = vi.fn();
    close = vi.fn();
  });
  vi.stubGlobal("AudioWorkletNode", class { port = port; disconnect = vi.fn(); });
  vi.stubGlobal("WebSocket", Socket);
  setToken("teacher-test");
  render(<Input complete={complete} />);
  function click(name: string) { fireEvent.click(screen.getByRole("button", { name })); }
  await act(async () => { click("语音输入"); });
  const [socket] = connections;
  function message(type: string, text?: string, error?: string) {
    act(() => socket.onmessage({ data: JSON.stringify({ type, text, message: error }) }));
  }
  socket.onopen();
  expect(sent).toHaveBeenCalledWith("teacher-test");
  message("ready");
  expect(screen.getByRole("button", { name: "停止并保留文字" })).toBeEnabled();
  function finish(name: string) {
    click(name);
    expect(port.postMessage).toHaveBeenCalledWith("flush");
    const tail = new Int16Array([1, 2, 3]);
    act(() => {
      port.onmessage({ data: tail });
      port.onmessage({ data: null });
    });
    expect(sent.mock.calls.slice(-2)).toEqual([[tail], ["stop"]]);
    expect(track.stop).toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  }
  return { complete, track, socket, click, message, finish };
}

it.each([["发送", true], ["停止并保留文字", false]] as const)("听写中点%s会等整句识别结束，最终稿只写入一次", async (label, send) => {
  const { complete, track, message, finish } = await listen();
  message("text", "开发。发环境");
  expect(document.querySelector(".dictated")).toHaveTextContent("开发。发环境");
  finish(label);
  message("done", "开发环境和基本语法。");
  act(() => vi.advanceTimersByTime(800));
  expect(complete).toHaveBeenCalledExactlyOnceWith({ text: "开发环境和基本语法。", send, error: undefined });
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it("已点发送，转写中断时保留可核对的草稿", async () => {
  const { complete, message, finish, socket } = await listen();
  message("text", "先保留这句话");
  finish("发送");
  act(() => socket.onclose?.());
  act(() => vi.runOnlyPendingTimers());
  expect(complete).toHaveBeenCalledExactlyOnceWith({ text: "先保留这句话", send: false, error: expect.stringContaining("已保留") });
});

it("只听到环境音时不发送空白，允许再次开启", async () => {
  const { complete, message, finish } = await listen();
  finish("发送");
  message("done", "");
  expect(complete).toHaveBeenCalledExactlyOnceWith({ text: "", send: false, error: expect.stringContaining("没听清") });
  expect(screen.getByRole("button", { name: "语音输入" })).toBeEnabled();
});

it("放弃听写会立即释放录音并忽略后续消息", async () => {
  const { complete, track, click, message } = await listen();
  message("text", "不会发送");
  click("放弃本次语音");
  message("done", "不会发送");
  act(() => vi.runOnlyPendingTimers());
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
});

it("最后一段超时仍保留文字，迟到的识别结果不会触发发送", async () => {
  const { complete, message, finish } = await listen();
  message("text", "讲解一下");
  finish("发送");
  act(() => vi.advanceTimersByTime(18100));
  message("done", "讲解一下字典。");
  act(() => vi.runOnlyPendingTimers());
  expect(complete).toHaveBeenCalledExactlyOnceWith({ text: "讲解一下", send: false, error: expect.stringContaining("核对") });
});

it("最终稿即将提交时更换登录账号，原录音不能写入新账号", async () => {
  const { complete, message, finish } = await listen();
  finish("发送");
  message("done", "只给第一个人");
  setToken("other-teacher");
  act(() => vi.advanceTimersByTime(800));
  expect(complete).toHaveBeenCalledExactlyOnceWith({ text: "", send: false, error: "登录已变更。" });
});
