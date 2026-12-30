import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, LoaderCircle, Mic, Square, X } from "lucide-react";
import { token } from "@/lib/api";
import captureUrl from "./capture.worklet.js?url";
import "./dictation.css";

type Phase = "connecting" | "listening" | "finishing";
interface Result { text: string; send: boolean; error?: string }
interface Listener {
  phase: (phase: Phase) => void;
  text: (text: string) => void;
  volume: (level: number) => void;
  complete: (result: Result) => void;
}

function record(listener: Listener) {
  const session = token();
  let stopped = false, finishing = false, send = false, text = "";
  let mic: MediaStream | undefined, audio: AudioContext | undefined, processor: AudioWorkletNode | undefined;
  let ws: WebSocket | undefined, timer: number, lastUpdate = 0;
  let source: MediaStreamAudioSourceNode | undefined;
  function release() {
    source?.disconnect();
    source = undefined;
    mic?.getTracks().forEach(track => track.stop());
    mic = undefined;
    processor?.disconnect();
    processor = undefined;
    if (audio && audio.state !== "closed") void audio.close();
    audio = undefined;
  }
  function cancel() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    release();
    ws?.close();
  }
  function end(error?: string) {
    if (stopped) return;
    cancel();
    if (session !== token()) return listener.complete({ text: "", send: false, error: "登录已变更。" });
    listener.complete({ text, send: send && !error, error });
  }
  function stop(autoSend: boolean) {
    if (stopped || finishing || !processor) return;
    finishing = true;
    send = autoSend;
    listener.phase("finishing");
    clearTimeout(timer);
    timer = window.setTimeout(() => end("最后一段未转写完成，请核对后再发送。"), 18000);
    processor.port.postMessage("flush");
  }
  async function begin() {
    if (stopped) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode)
      return end("请用支持麦克风的浏览器，通过 HTTPS 或 localhost 访问。");
    if (!session) return end("登录已过期，请先登录。");
    audio = new AudioContext({ sampleRate: 16000 });
    await audio.resume();
    if (stopped) return;
    mic = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true}});
    if (stopped) return release();
    const track = mic.getAudioTracks()[0];
    track.onended = () => end("麦克风已断开。");
    await audio.audioWorklet.addModule(captureUrl);
    if (stopped) return;
    const path = new URL("/api/teacher/dictation", location.href);
    path.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = ws = new WebSocket(path);
    timer = window.setTimeout(() => end("连接语音服务超时，请重试。"), 16000);
    socket.onopen = () => { if (!stopped) socket.send(session); };
    socket.onclose = () => end("转写中断，已保留识别到的文字。");
    socket.onerror = () => end("未能连接语音服务，请稍后再试。");
    socket.onmessage = event => {
      if (stopped) return;
      if (token() !== session) return end();
      const msg = JSON.parse(event.data);
      if (msg.type === "error") return end(msg.message);
      if (msg.type === "ready" && audio && mic && !processor) {
        clearTimeout(timer);
        timer = window.setTimeout(() => stop(false), 119000);
        processor = new AudioWorkletNode(audio, "teacher-dictation");
        processor.port.onmessage = ({data}: {data: Int16Array<ArrayBuffer> | null}) => {
          if (stopped || socket.readyState !== WebSocket.OPEN) return;
          if (data === null) {
            release();
            socket.send("stop");
            return;
          }
          let energy = 0;
          for (const value of data) energy += value * value;
          listener.volume(Math.min(1, Math.sqrt(energy / data.length) / 4500));
          socket.send(data);
        };
        processor.onprocessorerror = () => end("录音处理已中断，请刷新页面后重试。");
        source = audio.createMediaStreamSource(mic);
        source.connect(processor).connect(audio.destination);
        listener.phase("listening");
      }
      if (msg.type === "text" || msg.type === "done") {
        if (text !== msg.text) lastUpdate = Date.now();
        text = msg.text;
        listener.text(text);
        if (msg.type === "done") {
          clearTimeout(timer);
          socket.onclose = socket.onerror = null;
          if (!text.trim()) return end("没听清，请靠近麦克风再试。");
          // Let even a short utterance appear before handing back the editable prompt.
          timer = window.setTimeout(() => end(), Math.max(0, lastUpdate + 680 - Date.now()));
        }
      }
    };
  }
  // Register the handle before a synchronous permission or session failure can clear it.
  void Promise.resolve().then(begin).catch(e => end(e.name === "NotAllowedError" ? "未获得麦克风权限，请在浏览器中允许录音。" : "无法启用麦克风，请检查输入设备。"));
  return { stop, cancel };
}

export function useDictation(complete: Listener["complete"], disabled?: boolean) {
  const [phase, setPhase] = useState<Phase>();
  const [text, setText] = useState("");
  const [levels, setLevels] = useState<number[]>([]);
  const input = useRef<ReturnType<typeof record> | null>(null);
  const finish = useRef(complete);
  useLayoutEffect(() => { finish.current = complete; });
  function cancel() {
    input.current?.cancel();
    input.current = null;
    setPhase(undefined);
  }
  useEffect(() => {
    window.addEventListener("pagehide", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      input.current?.cancel();
      input.current = null;
    };
  }, []);
  useEffect(() => {
    if (disabled && input.current) cancel();
  }, [disabled]);
  function start() {
    if (input.current || disabled) return;
    setText("");
    setLevels(Array(52).fill(0));
    setPhase("connecting");
    input.current = record({
      phase: setPhase, text: setText, volume: value => setLevels(previous => [...previous.slice(1), value]),
      complete: result => { cancel(); finish.current(result); },
    });
  }
  return {phase, text, levels, cancel, start, stop: (send = false) => input.current?.stop(send)};
}

export function Transcript({text}: {text: string}) {
  const last = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (last.current?.parentElement) last.current.parentElement.scrollTop = last.current.parentElement.scrollHeight;
  }, [text]);
  return <span ref={last} className="dictated" aria-live="polite">{Array.from(text, (letter, i) =>
    <span key={i + letter} style={{animationDelay: Math.min(i, 18) * 22 + "ms"}}>{letter}</span>)}</span>;
}

export function DictationControls({voice, disabled, send, canSend, sendLabel = "发送"}: {
  voice: ReturnType<typeof useDictation>; disabled?: boolean; send?: () => void; canSend?: boolean; sendLabel?: string;
}) {
  const {phase} = voice;
  return <div className={"dictate" + (phase ? " is-live" : "")}>
    {phase ? <>
      <button type="button" aria-label="放弃本次语音" title="放弃本次语音" onClick={voice.cancel}><X /></button>
      <div role="status" className="dictate-meter">
        {phase === "listening" ? <><span className="sr-only">正在听写</span>{voice.levels.map((n,i) =>
          <i key={i} style={{height: 3 + 21 * n}} />)}</> : <><LoaderCircle className="animate-spin" />{phase === "connecting" ? "连接中…" : "正在收尾…"}</>}
      </div>
      <button type="button" aria-label="停止并保留文字" title="停止并保留文字" disabled={phase !== "listening"}
        onClick={() => voice.stop()}><Square fill="currentColor" /></button>
    </> : <button type="button" aria-label="语音输入" title="语音输入" disabled={disabled} onClick={voice.start}><Mic /></button>}
    {send && <button type="button" className="dictate-send" aria-label={sendLabel} title={phase ? "停止并发送" : sendLabel}
      disabled={disabled || (phase ? phase !== "listening" : !canSend)}
      onClick={() => phase ? voice.stop(true) : send()}><ArrowUp /></button>}
  </div>;
}

export function DictatedInput({value, change, limit, label, placeholder}: {
  value: string; change: (value: string) => void; limit: number; label: string; placeholder: string;
}) {
  const [error, warn] = useState("");
  const voice = useDictation(result => {
    const full = value + result.text;
    if (result.text) change(full.slice(0, limit).replace(/[\uD800-\uDBFF]$/, ""));
    warn(result.error || (full.length > limit ? "已达输入上限。" : ""));
  });
  return <div className="dictate-inline">
    {voice.phase ? <div className="dictate-draft">{value}<Transcript text={voice.text}/></div> :
      <input aria-label={label} placeholder={placeholder} maxLength={limit} value={value}
        onChange={e => { warn(""); change(e.target.value); }} />}
    <DictationControls voice={voice} />
    {error && !voice.phase && <small role="alert">{error}</small>}
  </div>;
}
