import React, { useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, CircleCheck, Columns2, Maximize2, PanelRightClose, Presentation, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuestionView } from "@/features/authoring/question";

export const samples = [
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
const slides = __PREVIEW_SLIDES__;

// Only attach the motion to the active original question. Replaying or
// switching the effect leaves the scroll position and answer visibility intact.
export function Paper({ variant, sample, compact, retry, stopped, replay, reduced, path, statusText, instruction, writing, children }) {
  const view = useRef(null);
  const data = samples[sample];
  const label = statusText || (retry ? "第 2 次重试中" : "AI 改题中");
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
    {instruction}
    {compact ? <div className="wf-question"><p data-rm-stem>{data.stem}</p></div> :
      <QuestionView key={sample} question={{
        title: data.title, kind: data.kind, prompt, options: data.options, answer: data.answer,
        source: { explanation: data.explanation },
      }} meta={<>
        {!writing && "原题 · "}中 · 顺序结构执行流程
        <span className="rm-link">课件第 {data.page} 页</span>
        {!writing && <span className="rm-verified"><CircleCheck size={13} />AI 复审一致</span>}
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

export function Pager({ sample, selectSample }) {
  return <div className="wf-line">
    <Button size="icon-sm" variant="ghost" disabled={!sample} aria-label="上一题"
      onClick={() => selectSample(sample - 1)}><ChevronLeft /></Button>
    <h3>第 {sample + 1} 题</h3>
    <Button size="icon-sm" variant="ghost" disabled={sample === samples.length - 1} aria-label="下一题"
      onClick={() => selectSample(sample + 1)}><ChevronRight /></Button>
  </div>;
}

export function Studio({ sample, selectSample, status, children, footer }) {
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
                  {n === sample && <span className="wf-meta ml-auto shrink-0">{status}</span>}
                </span>
                <small>{s.title}</small>
              </span>
            </button>
          </div>)}
        </div>
      </aside>
      {children}
      <SlideRail active={samples[sample].page} />
    </div>
    {footer}
  </main>;
}
