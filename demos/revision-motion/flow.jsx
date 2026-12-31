import React, { useState } from "react";
import {
  ArrowRight, Check, ChevronLeft, CircleCheck, Pause, Play, RotateCcw,
  Sparkles, Square, Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { mount } from "./effects/sweep.js";
import { Pager, Paper, Studio } from "./studio.jsx";
import { cases } from "./cases.js";
import { Results } from "./results.jsx";

const wave = { id: "sweep", mount };
const writingWave = {
  id: "sweep",
  mount(context) {
    const remove = mount(context);
    context.question.inert = true;
    return () => {
      context.question.inert = false;
      remove();
    };
  },
};
const stages = [["generate", "生成题目"], ["revise", "逐行改题"], ["review", "改后对照"]];
const writing = [["shape", "轮廓成题"], ["ink", "逐行写入"]];
const labels = {
  generate: "生成中", ready: "已生成", revise: "改题中", review: "待确认", stopped: "已停止",
};

function Switcher({ options, label, value, select }) {
  return <div className="rm-states rf-options" role="group" aria-label={label}>
    {options.map(([id, text]) => <button key={id} aria-pressed={value === id}
      onClick={() => select(id)}>{text}</button>)}
  </div>;
}

function Outline({ slot }) {
  return <div className="rf-outline" aria-hidden="true">
    <Skeleton /><Skeleton />
    {slot.code && <div className="rf-code-ghost">
      {slot.code.before.split("\n").map((line, i) => <Skeleton key={i} style={{width: Math.min(94, line.length * 2) + "%"}} />)}
    </div>}
    {slot.options.map(({key}, i) => <div key={key}><b>{key}</b>
      <Skeleton style={{width: [18, 25, 52, 38][i] + "%"}} /></div>)}
    {!slot.options.length && <Skeleton className="rf-fill-ghost" />}
  </div>;
}

function Request({ slot }) {
  return <div className="rf-request"><Sparkles size={14} aria-hidden="true" /><span>{slot.request}</span></div>;
}

function Working({ slot, phase, style, reduced, sample, selectSample, go, stop }) {
  const generating = phase === "generate";
  const revising = phase === "revise";
  const active = generating || revising;
  const path = generating ? style : "lines";
  if (phase === "stopped") return <section className="wf-scroll"><div className="wf-editor">
    <Pager sample={sample} selectSample={selectSample} />
    <div className="rf-idle">已停止生成
      <Button size="sm" variant="outline" onClick={() => go("generate")}><RotateCcw />重新生成</Button>
    </div>
  </div></section>;
  return <section className="wf-scroll rf-working" data-writing={generating && !reduced ? style : undefined}>
    <Paper variant={generating ? writingWave : wave} sample={sample} stopped={!active} reduced={reduced} path={path}
      statusText={generating ? "正在生成题目" : "AI 改题中"} writing={!revising}
      instruction={revising ? <Request slot={slot} /> : generating && style === "shape" && !reduced ? <Outline slot={slot} /> : null}>
      {{title: <Pager sample={sample} selectSample={selectSample} />,
        action: active ? <Button size="sm" variant="outline" onClick={stop}><Square />停止本题</Button> :
          <><span className="rf-finished"><CircleCheck size={15} />已生成</span>
            <Button size="sm" variant="outline" onClick={() => go("revise")}><Sparkles />AI 改题</Button></>}}
    </Paper>
  </section>;
}

export function Flow({ entry, reduced, exit }) {
  const [sample, setSample] = useState(1);
  const [phase, setPhase] = useState(entry === "flow" ? "generate" : entry);
  const [continuous, setContinuous] = useState(entry === "flow");
  const [style, setStyle] = useState("shape");
  const [paused, pause] = useState(false);
  const [serial, repeat] = useState(0);
  const [view, setView] = useState("rows");
  const [decision, decide] = useState(null);
  const review = phase === "review";
  const current = review ? "review" : phase === "revise" ? "revise" : "generate";
  const slot = cases[sample];
  const pending = phase === "revise" || phase === "generate";
  const running = pending || (continuous && phase === "ready");
  function go(next, play = false) {
    setPhase(next);
    setContinuous(play);
    pause(false);
    decide(null);
    repeat(n => n + 1);
  }
  function selectSample(n) {
    if (sample !== n) {
      setSample(n);
      go(current, continuous);
    }
  }
  function advance() {
    if (phase === "generate") go("ready", continuous);
    else if (phase === "ready") go("revise", continuous);
    else go("review");
  }
  const duration = reduced ? 900 : { generate: style === "ink" ? 1780 : 1970, ready: 1450, revise: 6550 }[phase];
  const status = decision === "after" ? "已采用" : decision === "before" ? "已保留" : labels[phase];
  const foot = review && <div className="wf-footer rf-actions">
    {decision ? <>
      <span role="status"><Check size={15} />{decision === "after" ? "已采用修改" : "已保留原题"} · 仅本次演示</span>
      <Button size="sm" variant="outline" onClick={() => decide(null)}><Undo2 />撤销选择</Button>
    </> : <>
      <Button variant="ghost" size="sm" className="rf-restart" onClick={() => go("revise")}><RotateCcw />重播改题</Button>
      <Button variant="outline" size="sm" onClick={() => decide("before")}>保留原题</Button>
      <Button size="sm" onClick={() => decide("after")}><Check />采用修改</Button>
    </>}
  </div>;

  return <div className="rm-lab rf-flow" data-paused={paused} data-stage={current}>
    <header className="rm-toolbar">
      <h1><span className="rm-brand"><Sparkles size={17} /></span>AI 出题<span className="rm-sub">交互预览</span></h1>
      <div className="rm-tabs" role="group" aria-label="预览阶段">
        {stages.map(([id, text], i) => <button key={id} aria-pressed={current === id} onClick={() => go(id)}>
          <span>0{i + 1}</span>{text}
        </button>)}
      </div>
      <div className="rm-playback">
        {running && <Button variant="ghost" size="sm" aria-label={paused ? "继续" : "暂停"} onClick={() => pause(!paused)}>
          {paused ? <Play /> : <Pause />}<span>{paused ? "继续" : "暂停"}</span>
        </Button>}
        <Button size="sm" variant="outline" onClick={() => go("generate", true)}><Play />从头连播</Button>
      </div>
    </header>
    <div className="rm-stage">
      {!review && <div className="rm-controls rf-controls">
          {current === "generate" ? <Switcher label="生成方式" options={writing} value={style}
            select={id => {setStyle(id); go("generate", continuous);}} /> :
            <button className="rf-next" onClick={() => go("revise", continuous)}><RotateCcw size={14} />重播逐行扫过</button>}
          <button className="rf-next" onClick={() => go(phase === "generate" || phase === "stopped" ? "ready" : current === "generate" ? "revise" : "review")}>
            {phase === "generate" || phase === "stopped" ? "看生成结果" : current === "generate" ? "演示改题" : "看改后对照"}
            <ArrowRight size={14} />
          </button>
      </div>}
      <Studio sample={sample} selectSample={selectSample} status={status} footer={foot}>
        {review ? <Results key={serial} {...{ sample, selectSample, slot, view, setView, decision }}
          instruction={<Request slot={slot} />} /> :
          <Working key={serial} {...{ slot, phase, style, reduced, sample, selectSample, go }}
            stop={() => go(phase === "generate" ? "stopped" : "ready")} />}
      </Studio>
      <footer className="rm-footer rf-foot">
        <button className="rf-next" onClick={exit}><ChevronLeft size={13} />动效对比</button>
        <span>离线演示 · 不调用模型，不修改题库</span>
      </footer>
    </div>
    {running && <i key={serial} className="rf-clock" aria-hidden="true" onAnimationEnd={advance}
      style={{ animationDuration: duration + "ms", animationPlayState: paused ? "paused" : "running" }} />}
  </div>;
}
