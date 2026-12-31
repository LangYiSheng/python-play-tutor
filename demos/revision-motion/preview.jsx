import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight, Check, ChevronLeft, ChevronRight, Columns2, LayoutGrid, PanelRightClose,
  Pause, Play, Presentation, RotateCcw, Sparkles, Maximize2, X, CircleCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuestionView } from "@/features/authoring/question";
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

const samples = [
  {
    title: "先输入还是先计算",
    kind: "boolean", page: 4,
    stem: "Python 会先执行文件中所有的 input 语句，再执行计算语句。这种说法正确吗？",
    answer: false, explanation: "在顺序结构中，解释器按语句出现的顺序从上到下执行。",
  },
  {
    title: "先算后填表？",
    kind: "single_choice", page: 4,
    stem: "寝室里的小李想在室友面前露一手，写了个“三门课平均分计算器”。他坚持“先算后填表”的仪式感，把代码写成下面这样，运行时依次输入 80、90、100（每行一个）。程序运行的结果是？",
    code: 'chinese = float(input())\nmath = float(input())\navg = (chinese + math + english) / 3\nenglish = float(input())\nprint(f"{avg:.1f}")',
    options: ["90.0", "80.0", "程序在计算 avg 时会报错，因为 english 还没有被赋值", "程序能运行，但输出是 0.0"],
    answer: "C", explanation: "执行到 avg 这一行时，chinese 和 math 已经读入，english 还没有赋值，程序会抛出 NameError。把第三次输入移到计算之前，输出才是 90.0。",
  },
  {
    title: "交换两行代码",
    kind: "single_choice", page: 5,
    stem: "三门课的成绩已经读入。下面两行代码的执行顺序应该怎样调整？",
    code: 'print(f"{average:.1f}")\naverage = (chinese + math + english) / 3',
    options: ["先计算 average，再输出它", "保留现在的顺序", "只需要去掉格式说明符", "去掉括号即可"],
    answer: "A", explanation: "输出语句会立刻读取 average，需要先给它赋值。",
  },
  {
    title: "保留一位小数",
    kind: "fill", page: 5,
    stem: "三门课的平均分是 85。执行下面的代码会显示什么？",
    code: 'average = 85\nprint(f"{average:.1f}")',
    answer: "85.0", explanation: "格式说明符 .1f 会让结果保留一位小数。",
  },
];
const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
function watchMotion(change) {
  reducedQuery.addEventListener("change", change);
  return () => reducedQuery.removeEventListener("change", change);
}
const slides = __PREVIEW_SLIDES__;

// Only attach the motion to the active original question. Replaying or
// switching the effect leaves the scroll position and answer visibility intact.
function Paper({ variant, sample, compact, retry, stopped, replay, reduced, path, children }) {
  const view = useRef(null);
  const data = samples[sample];
  const label = retry ? "第 2 次重试中" : "AI 改题中";
  useLayoutEffect(() => {
    if (stopped) return;
    const root = view.current;
    return variant.mount({
      root, question: root.querySelector(".wf-question"),
      mark: root.querySelector(".rm-mark"), label: root.querySelector(".rm-label"), reduced, retry, path,
    });
  }, [variant, stopped, sample, retry, replay, reduced, path]);
  const prompt = data.stem + (data.code ? "\n\n~~~python\n" + data.code + "\n~~~" : "");
  return <div ref={view} className="wf-editor" data-rm={stopped ? undefined : variant.id}>
    <div className="rm-row">
      {compact && <span className="rm-number">第 {sample + 1} 题</span>}
      {children?.title}
      {!stopped && <span className="rm-status" role="status">
        <span className="rm-mark" aria-hidden="true" />
        <span className="rm-label">{label}</span>
      </span>}
      {children?.action}
    </div>
    {compact ? <div className="wf-question"><p data-rm-stem>{data.stem}</p></div> :
      <QuestionView key={sample} question={{
        title: data.title, kind: data.kind, prompt, options: data.options, answer: data.answer,
        source: { explanation: data.explanation },
      }} meta={<>
        原题 · 中 · 顺序结构执行流程
        <span className="rm-link">课件第 {data.page} 页</span>
        <span className="rm-verified"><CircleCheck size={13} />AI 复审一致</span>
      </>} />}
  </div>;
}

function SlideRail({ active }) {
  const [folded, fold] = useState(false);
  const [zoom, setZoom] = useState(0);
  const dialog = useRef(null);
  if (!slides.length) return null;
  if (folded) return <button className="wf-slide-trigger" onClick={() => fold(false)}>
    <Columns2 size={16} /><span>课件对照</span>
  </button>;
  return <aside className="wf-slide-rail">
    <div className="wf-slide-reader">
      <header>
        <h3><Presentation size={16} />课件对照</h3><span className="wf-slide-doc">第四章流程自动化</span>
        <Button size="icon-sm" variant="ghost" aria-label="收起课件" onClick={() => fold(true)}><PanelRightClose /></Button>
      </header>
      <div className="wf-slide-scroll">
        <div className="wf-slide-divider">顺序结构执行流程</div>
        {slides.map((src, n) => <article key={n} className="wf-slide-card">
          <div className="wf-card-sheet">
            <div className="wf-card-face">
              <button className="wf-slide-paper" aria-label={"放大第 " + (4 + n) + " 页"}
                onClick={() => { setZoom(n); dialog.current.showModal(); }}>
                <img src={src} alt={n ? "举例：平均成绩计算" : "顺序结构"} /><Maximize2 size={16} />
              </button>
            </div>
            {active === n + 4 && <span className="wf-card-origin">
              <svg viewBox="0 0 110 28" aria-hidden="true">
                <path d="M0 0H110V2C98 2 95 6 93 14C91 23 87 27 77 27H33C23 27 19 23 17 14C15 6 12 2 0 2Z" fill="currentColor" />
              </svg><span>本题出处</span>
            </span>}
          </div>
          <footer><span>第 {n + 4} 页</span></footer>
        </article>)}
      </div>
    </div>
    <dialog ref={dialog} aria-label="课件大图" className="rm-zoom" onClick={() => dialog.current.close()}>
      <Button size="icon-sm" variant="outline" aria-label="关闭大图"><X /></Button>
      <img src={slides[zoom]} alt={"课件第 " + (zoom + 4) + " 页"} />
    </dialog>
  </aside>;
}

function Scene({ variant, sample, selectSample, stopped, stop, retry, ...props }) {
  return <main data-authoring="steps" className="rm-scene">
    <div className="wf-aux-head">
      <b>新建客观题练习</b>
      <span>流程自动化 客观题练习</span>
    </div>
    <div className="wf-steps">
      <div className="wf-line">
        <span className="rm-step"><Check size={13} />配题</span>
        <i className="wf-connector" />
        <strong className="rm-step"><i>2</i>出题与审题</strong>
        <i className="wf-connector" />
        <span className="rm-step"><i>3</i>确认题单</span>
      </div>
      <span className="wf-meta">本地预览</span>
    </div>
    <div className="wf-grid wf-review">
      <aside className="wf-list">
        <div className="wf-pad wf-line"><h3>示例题目</h3><span className="wf-meta">{samples.length} 题</span></div>
        <div className="wf-items">
          {samples.map((s, n) => <div className="wf-task" key={n}>
            <button className="wf-item" aria-pressed={n === sample} onClick={() => selectSample(n)}>
              <span className="wf-num">0{n + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="wf-line">
                  <strong>{{single_choice:"单选",boolean:"判断",fill:"填空"}[s.kind]}</strong>
                  <span className="truncate">顺序结构执行流程</span>
                  {n === sample && <span className="wf-meta ml-auto shrink-0">{stopped ? "已停止" : retry ? "重试中" : "改题中"}</span>}
                </span>
                <small>{s.title}</small>
              </span>
            </button>
          </div>)}
        </div>
      </aside>
      <section className="wf-scroll" key={sample}>
        <Paper {...props} variant={variant} sample={sample} retry={retry} stopped={stopped}>
          {{title:<div className="wf-line">
            <Button size="icon-sm" variant="ghost" disabled={!sample} aria-label="上一题"
              onClick={() => selectSample(sample - 1)}><ChevronLeft /></Button>
            <h3>第 {sample + 1} 题</h3>
            <Button size="icon-sm" variant="ghost" disabled={sample === samples.length - 1} aria-label="下一题"
              onClick={() => selectSample(sample + 1)}><ChevronRight /></Button>
          </div>,
          action: stopped
            ? <Button size="sm" variant="outline" className="ml-auto" onClick={() => stop(false)}><Sparkles />AI 改题</Button>
            : <Button size="sm" variant="outline" onClick={() => stop(true)}>停止本题</Button>}}
        </Paper>
      </section>
      <SlideRail active={samples[sample].page} />
    </div>
  </main>;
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
      <footer className="rm-footer">离线演示 · 不调用模型，不修改题目</footer>
    </div>
  </div>;
}
createRoot(document.getElementById("root")).render(<App />);
