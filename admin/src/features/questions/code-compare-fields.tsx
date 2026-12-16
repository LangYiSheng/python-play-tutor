import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/components/select-field";
import { createComparisonRunner } from "../../../../shared/pythonRunner";
import {
  differentOutputs, displayReturn, inputExamples, inputLabels, type InputType,
} from "../../../../shared/structuredQuestions";
import { comparisonPayload, type ComparisonDraft, type InputBounds } from "./code-compare";

export function CodeCompareFields({ comparison, setComparison, setDirty }: {
  comparison?: ComparisonDraft; setComparison: (draft: ComparisonDraft) => void; setDirty: (dirty: boolean) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const runner = useRef<ReturnType<typeof createComparisonRunner> | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    runner.current?.dispose();
    runner.current = null;
  }, [comparison?.A, comparison?.B, comparison?.type]);

  if (!comparison) return null;
  const data = comparison;
  function update(change: Partial<ComparisonDraft>) {
    request.current?.abort();
    setBusy(false);
    setError("");
    setComparison({ ...data, ...change, verified: undefined });
    setDirty(true);
  }
  async function verify() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const { structure, answer } = comparisonPayload(data);
      if (!answer) throw new Error("请指定正确程序并填写示例输入");
      runner.current ??= createComparisonRunner(structure.programs, structure.input.type);
      const output = await runner.current.run(answer.example.input, controller.signal);
      if (controller.signal.aborted) return;
      if (!differentOutputs(output)) {
        throw new Error("两段程序都返回 " + displayReturn(output.A) + "，请换一个能区分它们的输入。");
      }
      setComparison({ ...data, verified: output });
      setDirty(true);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "程序对比失败，请重试");
        if (data.verified) setComparison({ ...data, verified: undefined });
      }
    } finally {
      if (request.current === controller) setBusy(false);
    }
  }

  return <div className="space-y-3">
    <InputBoundsFields data={data} update={change => update({ ...change, ...(change.type ? { example: "" } : {}) })}/>
    <p className="text-xs text-muted-foreground">每段填写一个单参数 solve 函数，用 return 返回结果。支持循环、条件、切片和常用方法，不使用 import、input 或 print。</p>
    <ComparisonPrograms programs={data} onChange={update} maxLength={4000}/>
    <div className="space-y-2 rounded-md border p-3">
      <CorrectProgram program={data.program} select={program => update({ program })}/>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="compare-probe">示例输入</Label>
        <Input id="compare-probe" className="min-w-32 flex-1 font-mono" maxLength={1024}
          value={data.example} placeholder={"例如 " + inputExamples[data.type]} onChange={event => update({ example: event.target.value })}/>
        {busy ? <Button type="button" size="sm" variant="outline" onClick={() => { request.current?.abort(); setBusy(false); }}>停止运行</Button>
          : <Button type="button" size="sm" variant="outline" onClick={() => void verify()}>运行示例</Button>}
      </div>
      {error && <p role="alert" className="break-all text-sm text-destructive">{error}</p>}
      <div role="status" className="text-xs text-muted-foreground">
        {busy ? "正在本机准备并运行两个程序…" : data.verified ?
          <div className="space-y-1">
            {(["A", "B"] as const).map(key => <p key={key} className="break-all">程序 {key} 返回 <code>{displayReturn(data.verified![key])}</code></p>)}
            <p>示例有效。请核对程序 {data.program} 是否始终符合题意。</p>
          </div>
          : "待运行示例。需确认两个返回值不同后才能设为可用。"}
      </div>
    </div>
  </div>;
}

export function InputBoundsFields({ data, update }: { data: InputBounds; update: (change: Partial<InputBounds>) => void }) {
  const lengthLimit = data.type === "string" ? 100 : 20;
  const single = data.type === "integer";
  function rangeField(name: "min" | "max" | "minLength" | "maxLength", label: string, length = false) {
    return <label className="flex items-center gap-1.5 text-xs">{label}
      <Input type="number" className="h-8 w-24" min={length ? 0 : -10000} max={length ? lengthLimit : 10000}
        step={1} value={data[name]} onChange={event => update({ [name]: event.target.value })} />
    </label>;
  }
  return <div className="flex flex-wrap items-center gap-2">
      <Label>输入类型</Label>
      <SelectField aria-label="输入类型" className="w-32" value={data.type}
        onValueChange={value => update({ type: value as InputType, minLength: "0", maxLength: value === "string" ? "100" : "20" })}>
        {Object.entries(inputLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>
      {data.type !== "string" && <>
        {rangeField("min", single ? "最小值" : "元素最小值")}
        {rangeField("max", single ? "最大值" : "元素最大值")}
      </>}
      {(data.type === "integer_list" || data.type === "string") && <>
        {rangeField("minLength", "最短长度", true)}{rangeField("maxLength", "最长长度", true)}
      </>}
  </div>;
}

export function ComparisonPrograms({ programs, onChange, maxLength, statements }: {
  statements?: boolean;
  programs: { A: string; B: string }; onChange: (change: Partial<{ A: string; B: string }>) => void; maxLength: number;
}) {
  return (["A", "B"] as const).map(key => <div key={key} className="space-y-1.5">
      <Label htmlFor={"compare-" + key}>程序 {key}</Label>
      <Textarea id={"compare-" + key} spellCheck={false} rows={4} maxLength={maxLength}
        className="min-h-24 font-mono" value={programs[key]} placeholder={statements ? "result = ..." : "def solve(x):\n    return ..."}
        onChange={event => onChange({ [key]: event.target.value })} />
    </div>);
}

export function CorrectProgram({ program, select }: {
  program: ComparisonDraft["program"]; select: (program: "A" | "B") => void;
}) {
  return <div className="flex flex-wrap items-center gap-3">
        <Label>正确程序（仅教师可见）</Label>
        {(["A", "B"] as const).map(key => <label key={key} className="flex items-center gap-1.5 text-sm">
          <input type="radio" name="compare-correct" aria-label={"程序 " + key + " 正确"} checked={program === key}
            onChange={() => select(key)}/>程序 {key}
        </label>)}
      </div>;
}
