import React, { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, ArrowUpRight, LayoutGrid, Pause, Play, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pager, Paper, Studio } from "./studio.jsx";
import { Flow } from "./flow.jsx";
import { mount as drift, mountText } from "./effects/drift.js";
import { mount as quill } from "./effects/quill.js";
import { mount as orbit } from "./effects/orbit.js";
import { mount as gleam } from "./effects/gleam.js";
import { mount as sweep } from "./effects/sweep.js";
import "./preview.css";

const variants = [
  { id: "drift", name: "浮字", key: "A", mount: drift, caption: "状态文字逐字轻起，从蓝色落回墨色" },
  { id: "quill", name: "落笔", key: "B", mount: quill, caption: "在题干末尾轻划一笔，亮一下就收起" },
  { id: "orbit", name: "星点", key: "C", mount: orbit, caption: "两颗小星点聚拢，再轻轻散开" },
  { id: "gleam", name: "掠光", key: "D", mount: gleam, caption: "一束蓝光掠过题干首行" },
];

// Let the label settle before the icon moves. The retry count stays still.
const mix = {
  id: "mix", name: "浮字 + 星点", caption: "蓝字只浮起一次，之后只有星点轻轻聚散",
  mount(context) {
    const detachIcon = orbit(context);
    const detachText = context.reduced || context.retry ? null : mountText(context.label);
    return () => {
      detachText?.();
      detachIcon();
    };
  },
};

const whole = { id: "sweep", name: "浮字 + 掠光", mount: sweep };

const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
function watchMotion(change) {
  reducedQuery.addEventListener("change", change);
  return () => reducedQuery.removeEventListener("change", change);
}
function Scene({ variant, sample, selectSample, stopped, stop, retry, ...props }) {
  return <Studio sample={sample} selectSample={selectSample}
    status={stopped ? "已停止" : retry ? "重试中" : "改题中"}>
    <section className="wf-scroll" key={sample}>
      <Paper {...props} variant={variant} sample={sample} retry={retry} stopped={stopped}>
        {{title: <Pager sample={sample} selectSample={selectSample} />,
          action: stopped
            ? <Button size="sm" variant="outline" className="ml-auto" onClick={() => stop(false)}><Sparkles />AI 改题</Button>
            : <Button size="sm" variant="outline" onClick={() => stop(true)}>停止本题</Button>}}
      </Paper>
    </section>
  </Studio>;
}

function Comparison({ choose, ...props }) {
  return <main className="rm-comparison" aria-label="四版动效对比">
    {variants.map(v => <section className="rm-card" key={v.id} onClick={event => {
      if (event.target.closest("button") || window.getSelection()?.isCollapsed) choose(v.id);
    }}>
      <button className="rm-open" aria-label={v.name + "，查看审题实景"}>
        <i>{v.key}</i><strong>{v.name}</strong><span>{v.caption}</span>
        <ArrowUpRight size={17} />
      </button>
      <Paper {...props} variant={v} compact />
    </section>)}
  </main>;
}

function App() {
  const reduced = useSyncExternalStore(watchMotion, () => reducedQuery.matches);
  const [mode, setMode] = useState(document.documentElement.dataset.entry || "all");
  const [path, setPath] = useState("lines");
  const [sample, setSample] = useState(1);
  const [paused, pause] = useState(false);
  const [retry, setRetry] = useState(false);
  const [replay, tick] = useState(0);
  const [stopped, stop] = useState(false);
  const variant = mode === "sweep" ? whole : mode === "mix" ? mix : variants.find(v => v.id === mode);
  function restart() {
    tick(prev => prev + 1);
    pause(false);
    stop(false);
  }
  function choose(id) {
    setMode(id);
    restart();
  }
  function selectSample(n) {
    setSample(n);
    restart();
  }
  const props = { replay, reduced, retry, sample, selectSample, path };
  if (["review", "generate", "flow"].includes(mode)) {
    return <Flow entry={mode} reduced={reduced} exit={() => choose("sweep")} />;
  }
  return <div className="rm-lab" data-paused={paused}>
    <header className="rm-toolbar">
      <h1><span className="rm-brand"><Sparkles size={17} /></span>AI 改题<span className="rm-sub">动效预览</span></h1>
      <div className="rm-tabs" role="group" aria-label="切换动效">
        <button onClick={() => choose("all")} aria-pressed={!variant}><LayoutGrid size={15} />对比</button>
        {variants.map(v => <button key={v.id} aria-pressed={mode === v.id} onClick={() => choose(v.id)}>
          <span>{v.key}</span>{v.name}
        </button>)}
        <button aria-pressed={mode === "mix"} aria-label="浮字加星点，查看推荐组合"
          onClick={() => choose("mix")}><Sparkles size={14} />A+C</button>
        <button aria-pressed={mode === "sweep"} aria-label="浮字加掠光，查看整题动效"
          onClick={() => choose("sweep")}><Sparkles size={14} />A+D</button>
      </div>
      <div className="rm-playback">
        {reduced ? <span>系统已开启减少动效</span> : <>
          <Button variant="ghost" size="sm" aria-label={paused ? "播放" : "暂停"} disabled={stopped} onClick={() => pause(!paused)}>
            {paused ? <Play /> : <Pause />}<span>{paused ? "播放" : "暂停"}</span>
          </Button>
          <Button variant="outline" size="sm" aria-label="重播" onClick={restart}><RotateCcw /><span>重播</span></Button>
        </>}
      </div>
    </header>
    <div className="rm-stage">
      <div className="rm-controls">
        {variant === whole ? <div className="rm-paths">
          <b>浮字 + 掠光</b>
          <div role="group" className="rm-states" aria-label="扫过方式">
            {["lines", "diagonal"].map(id => <button key={id} aria-pressed={path === id}
              onClick={() => { setPath(id); restart(); }}>{id === "diagonal" ? "整题斜扫" : "逐行扫过"}</button>)}
          </div>
        </div> : variant ? <div className="rm-caption"><b>{variant.name}</b>
          {variant === mix && retry ? "重试时只动星点，次数保持清晰" : variant.caption}
        </div> :
          <div className="rm-caption"><b>并排对比</b>点选任一方案，查看完整审题页</div>}
        <div role="group" className="rm-states" aria-label="预览状态">
          {[false,true].map(v => <button key={String(v)} aria-pressed={retry === v}
            onClick={() => { setRetry(v); restart(); }}>{v ? "重试中" : "改题中"}</button>)}
        </div>
      </div>
      {variant ? <Scene {...props} variant={variant} stopped={stopped} stop={val => {stop(val);pause(false)}} /> :
        <Comparison {...props} choose={choose} />}
      <footer className="rm-footer"><button className="rf-next" onClick={() => choose("flow")}>
        连播生成与修改 <ArrowRight size={14} />
      </button></footer>
    </div>
  </div>;
}
createRoot(document.getElementById("root")).render(<App />);
