import { useEffect, useRef, useState } from "react";
import { Play, RotateCcw, Shuffle, Square } from "lucide-react";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage, scoped } from "@/lib/api";
import { runStructuredTests } from "../../../../shared/pythonRunner";
import { flatIndents, inputExamples, parseProbe, type ComparisonAnswer, type OrderAnswer, type InputDraft } from "../../../../shared/structuredQuestions";
import { ComparisonPrograms, InputBoundsFields } from "./code-compare-fields";
import { shuffleOrder } from "./code-order";
import { ReferenceBlocks, TrialBlocks } from "./code-order-fields";
import { IndentTrial, toggleIndent } from "./indent-order";
import { InputGoalFields } from "./input-goal-fields";
import { casebookPayload, type Casebook, type OrderCasebook, type Verification } from "./casebook";
import { CaseFields } from "./case-fields";
import { CaseResults, trialReport } from "./case-results";

type Action = "verify" | "trial";

function OrderSetup({ draft, change }: { draft: OrderCasebook; change: (value: OrderCasebook) => void }) {
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <Label>运行方式</Label>
      <SelectField aria-label="运行方式" value={draft.mode} disabled={!!draft.indents}
        onValueChange={mode => change({ ...draft, mode: mode as OrderCasebook["mode"] })}>
        <option value="body">函数体</option>
        <option value="module">完整模块</option>
        <option value="stdio">标准输入输出</option>
      </SelectField>
      {draft.mode === "body" && <>
        <Label htmlFor="solve-parameter">参数名</Label>
        <Input className="h-8 w-28 font-mono" id="solve-parameter" value={draft.parameter}
          onChange={e => change({ ...draft, parameter: e.target.value })}/>
      </>}
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">
      {draft.mode === "body" ? <>系统固定 <code>def solve({draft.parameter}):</code>，自动为每行加一级缩进。只填写函数体，用 return 返回结果。</>
        : draft.mode === "stdio" ? "直接排列完整脚本，用 input() 读取标准输入，用 print() 输出文本。"
          : "代码块拼接成完整模块。请包含单参数 solve 函数，可在模块中定义辅助函数和类。"}
    </p>
  </>;
}

export function CasebookEditor({ draft, courseId, onChange, onRunning }: {
  draft: Casebook; courseId: number; onChange: (value: Casebook) => void; onRunning: (value: boolean) => void;
}) {
  const [trial, setTrial] = useState<OrderAnswer>();
  const [program, setProgram] = useState<"A" | "B" | null>(null);
  const [text, setText] = useState("");
  const [report, setReport] = useState<ReturnType<typeof trialReport>>();
  const [operation, setOperation] = useState<Action>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<{ action: Action; message: string }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    onRunning(false);
  }, [courseId, onRunning]);

  function resetResult() {
    setReport(undefined);
    setError(undefined);
  }
  function change(next: Casebook) {
    resetResult();
    onChange({ ...next, verification: undefined });
  }
  function stop() {
    request.current?.abort();
    request.current = null;
    setOperation(undefined);
    onRunning(false);
  }

  async function run(action: Action) {
    if (request.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    onRunning(true);
    setOperation(action);
    setProgress("");
    setError(undefined);
    if (action === "trial") setReport(undefined);
    try {
      const { structure, answer } = casebookPayload(draft, { forRun: true });
      if (action === "verify") {
        const result = await api.post<Verification & { verified: boolean }>(
          scoped("/teacher/questions/verify-cases", courseId), { kind: draft.kind, structure, answer }, signal,
        );
        signal.throwIfAborted();
        if (!result.verified || !result.answer?.verification) throw new Error("未收到完整的验题结果，请重新验证");
        const checked = draft.kind === "code_order" ? { ...draft, missingReference: false } : draft;
        onChange({ ...checked, verification: { answer: result.answer, rows: result.rows } });
      } else {
        let selection: OrderAnswer | ComparisonAnswer | InputDraft;
        if (draft.kind === "code_order") {
          selection = trial ?? { order: draft.initial, ...(draft.indents && {indents: flatIndents(draft.initial)}) };
        } else {
          if (draft.kind === "code_compare" && !program) throw new Error("请在试答区选择程序");
          if (structure.input.type === "stdin") throw new Error("请输入函数参数");
          const input = parseProbe(text, structure.input);
          if (input === null) throw new Error("请检查试答输入的格式和范围");
          selection = draft.kind === "code_input" ? { input } : { program, input };
        }
        const result = await runStructuredTests(structure, 1, selection, signal, (current, total) => {
          if (!signal.aborted) setProgress(current + " / " + total);
        });
        signal.throwIfAborted();
        if ("compile_error" in result) throw new Error("当前排列无法编译，请检查语法和缩进（" + result.compile_error + "）");
        setReport(trialReport(structure, result, draft.kind === "code_compare" ? draft.program : undefined));
      }
    } catch (cause) {
      if (!signal.aborted) setError({ action, message: errorMessage(cause) });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setOperation(undefined);
        onRunning(false);
      }
    }
  }

  const running = !!operation;
  const stopButton = <Button type="button" size="sm" variant="outline" onClick={stop}><Square/>停止运行</Button>;
  const errorText = error && <p role="alert" className="break-all text-sm text-destructive">{error.message}</p>;
  const current = draft.kind === "code_order" ? trial?.order ?? draft.initial : [];
  const stdio = draft.kind === "code_order" && draft.mode === "stdio";
  return <div className="space-y-3">
    <fieldset className="min-w-0 space-y-3" disabled={running}>
      {draft.setup !== undefined ? <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Label htmlFor="input-name">输入变量</Label>
          <Input className="h-8 w-28 font-mono" id="input-name" value={draft.parameter}
            onChange={e => change({ ...draft, parameter: e.target.value })}/>
          <span className="text-xs text-muted-foreground">运行后检查 result 的值，无需写函数头或 return。</span>
        </div>
        <Label htmlFor="given-code">已给代码（可留空，学生可见）</Label>
        <Textarea id="given-code" rows={3} maxLength={2000} spellCheck={false} className="font-mono"
          value={draft.setup} onChange={e => change({ ...draft, setup: e.target.value })}/>
      </div> : draft.kind === "code_order" && <OrderSetup draft={draft} change={change}/>}
      {draft.kind === "code_order" && draft.missingReference &&
        <p className="text-xs text-muted-foreground">草稿还没有参考顺序。下方暂按题面显示，请排好后验证用例。</p>}
      {!stdio && <InputBoundsFields data={draft.domain} update={delta => {
        const domain = { ...draft.domain, ...delta };
        change(draft.kind === "code_input" && domain.type !== draft.domain.type
          ? { ...draft, domain, witness: "" } : { ...draft, domain });
      }}/>}
      {draft.kind === "code_order" && draft.mode === "body" && <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={()=>{
          try {
            const next = toggleIndent(draft);
            setTrial(undefined);
            change(next);
          } catch (cause) { setError({action:'verify',message:errorMessage(cause)}); }
        }}>{draft.indents ? '合并为普通排序' : '拆成单行，让学生调整缩进'}</Button>
        <span className="text-xs text-muted-foreground">{draft.indents ? '合并后循环和分支将整块移动。' : '可先粘贴完整代码，再按行拆分，保留参考缩进。'}</span>
      </div>}
      {draft.kind === "code_input" ? <InputGoalFields draft={draft} change={change}/> : draft.kind === "code_order" ? <ReferenceBlocks blocks={draft.blocks}
        indents={draft.indents} setDepth={(id,n)=>change({...draft,missingReference:false,indents:{...draft.indents,[id]:n}})} update={(blocks, resized) => {
        const ids = blocks.map(block => block.id);
        if (resized) setTrial(undefined);
        const indents = draft.indents && Object.fromEntries(ids.map(id => [id, draft.indents?.[id] ?? 0]));
        change({ ...draft, blocks, indents, missingReference: false, initial: resized ? shuffleOrder(ids, [ids]) : draft.initial });
      }}/> : <>
        {draft.setup === undefined && <p className="text-xs text-muted-foreground">每段程序都须包含一个单参数 solve 函数，用 return 返回结果。可定义辅助函数和类。</p>}
        <ComparisonPrograms statements={draft.setup !== undefined} programs={draft.programs} maxLength={12000}
          onChange={delta => change({ ...draft, programs: { ...draft.programs, ...delta } })}/>
      </>}
      <CaseFields draft={draft} change={change}/>
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      {operation === "verify" ? stopButton : <Button type="button" size="sm" variant="secondary"
        disabled={running} onClick={() => void run("verify")}><Play/>{draft.kind === "code_input" ? "验证参考输入" : draft.kind === "code_compare" ? "验证参考反例" : "一键验证全部用例"}</Button>}
      <span role="status" className="min-w-40 flex-1 text-xs text-muted-foreground">
        {operation === "verify" ? "正在隔离环境验证…" : draft.verification && error?.action !== "verify"
          ? draft.kind === "code_compare" ? "反例有效，请核对所选程序是否符合题意。" : "验题通过。运行结果符合预期，请核对题意。"
          : "设为可用时会自动验证。"}
      </span>
    </div>
    {error?.action === "verify" && errorText}
    <section aria-label="学生视角试答" className="space-y-2 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">学生视角试答</strong>
        {draft.kind === "code_order" && <Button type="button" size="sm" variant="outline" disabled={running} onClick={() => {
          setTrial(undefined);
          const ids = draft.blocks.map(block => block.id);
          change({ ...draft, initial: shuffleOrder(ids, [ids]) });
        }}><Shuffle/>重新打乱题面</Button>}
      </div>
      {draft.setup && <pre className="whitespace-pre-wrap font-mono">{draft.setup}</pre>}
      {draft.setup === undefined && draft.kind === "code_order" && draft.mode === "body" && <code className="text-sm">def solve({draft.parameter}):</code>}
      <fieldset className="min-w-0 space-y-2" disabled={running}
        onChange={e => e.stopPropagation()} onKeyDown={e => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            void run("trial");
          }
        }}>
        {draft.kind === "code_input" ? <>
          <pre className="whitespace-pre-wrap break-words font-mono">{draft.code}</pre>
          <label className="flex items-center gap-2"><code>{draft.parameter} = </code>
            <Input aria-label="试答输入" className="font-mono" value={text} maxLength={1024}
              placeholder={inputExamples[draft.domain.type]} onChange={e => {setText(e.target.value); resetResult();}}/>
          </label>
        </> : draft.kind === "code_order" && draft.indents ? <IndentTrial blocks={draft.blocks} order={current} indents={trial?.indents}
          update={next=>{setTrial(next);resetResult();}}/> : draft.kind === "code_order" ? <TrialBlocks blocks={draft.blocks} current={current} onMove={ids => {
          setTrial({order:ids});
          resetResult();
        }}/> : <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            选择符合题意的程序
            {(["A", "B"] as const).map(key => <label key={key} className="flex items-center gap-1.5">
              <input type="radio" name="trial-program" aria-label={"试答选择程序 " + key} checked={program === key}
                onChange={() => { setProgram(key); resetResult(); }}/>程序 {key}
            </label>)}
          </div>
          <Input aria-label="试答反例输入" className="font-mono" placeholder={"输入一个反例，例如 " + inputExamples[draft.domain.type]}
            value={text} maxLength={1024} onChange={e => { setText(e.target.value); resetResult(); }}/>
        </>}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        {operation === "trial" ? stopButton : <Button type="button" size="sm" disabled={running}
          onClick={() => void run("trial")}><Play/>运行试答</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={running} onClick={() => {
          setTrial(undefined); setText(""); setProgram(null); resetResult();
        }}><RotateCcw/>重置试答</Button>
        <span className="text-xs text-muted-foreground">{operation === "trial"
          ? "浏览器运行中 " + progress : "在浏览器运行，不记录成绩。"}</span>
      </div>
      {error?.action === "trial" && errorText}
      {report && <>
        <p role="status" className={"text-sm " + (report.success ? "text-emerald-700 dark:text-emerald-300" : "text-destructive")}>
          {report.success ? "试答通过" : "试答未通过"} · {report.summary}
        </p>
        <CaseResults label="试答结果" rows={report.rows}/>
      </>}
    </section>
  </div>;
}
