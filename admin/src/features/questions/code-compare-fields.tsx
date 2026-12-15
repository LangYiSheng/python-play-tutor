import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage, scoped } from "@/lib/api";
import { programText } from "../../../../shared/structuredQuestions";
import { comparisonPayload, type ComparisonDraft } from "./code-compare";

interface Preview { A: number | boolean; B: number | boolean; expected: number | boolean; program: "A" | "B"; count: number; is_witness: boolean }
const pythonValue = (n: number | boolean) => typeof n === "boolean" ? (n ? "True" : "False") : String(n);

export function CodeCompareFields({ courseId, comparison, setComparison, setDirty }: {
  courseId: number; comparison?: ComparisonDraft; setComparison: (draft: ComparisonDraft) => void; setDirty: (dirty: boolean) => void;
}) {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [courseId]);
  if (!comparison) return null;
  function invalidate() {
    request.current?.abort();
    setStatus("");
    setBusy(false);
  }
  function update(change: Partial<ComparisonDraft>) {
    invalidate();
    setComparison({ ...comparison!, ...change });
    setDirty(true);
  }
  async function verify() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const { structure, answer } = comparisonPayload(comparison);
      if (!input.trim() || !Number.isInteger(Number(input))) throw new Error("请填写一个整数试答");
      const res = await api.post<Preview>(scoped("/teacher/questions/preview-comparison", courseId),
        { structure, reference: answer.reference, input: Number(input) }, controller.signal);
      if (!controller.signal.aborted) setStatus(
        "A 返回 " + pythonValue(res.A) + "，B 返回 " + pythonValue(res.B) + "，预期 " + pythonValue(res.expected) +
        "。该输入" + (res.is_witness ? "能" : "不能") + "区分两段程序。程序 " + res.program +
        " 在整个范围内符合要求，共有 " + res.count + " 个有效反例。"
      );
    } catch (error) {
      if (!controller.signal.aborted) setStatus(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="space-y-3">
    <Label>输入范围（含两端）</Label>
    <div className="flex flex-wrap items-center gap-2">
      {(["min", "max"] as const).map(key => <label key={key} className="flex items-center gap-2 text-sm">
        {key === "min" ? "最小值" : "最大值"}
        <Input type="number" className="w-28" min={-10000} max={10000} step={1} value={comparison[key]}
          onChange={e => update({ [key]: e.target.value })}/>
      </label>)}
      <span className="text-xs text-muted-foreground">最多 201 个连续整数</span>
    </div>
    <p className="text-xs text-muted-foreground">填写以 x 为变量的单行返回表达式。支持整数加减乘、整除、取余、比较、逻辑与条件表达式。</p>
    {(["A", "B", "reference"] as const).map(key => <div key={key} className="space-y-1.5">
      <Label htmlFor={"compare-" + key}>{key === "reference" ? "标准表达式（仅教师可见）" : "程序 " + key}</Label>
      <Input id={"compare-" + key} spellCheck={false} className="font-mono" value={comparison[key]} maxLength={240}
        placeholder={key === "reference" ? "例如 0 if x >= 60 else 6" : "填写 return 后的表达式"}
        onChange={e => update({ [key]: e.target.value })}/>
      {key !== "reference" && <pre className="whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-sm">{programText(comparison[key] || "…")}</pre>}
    </div>)}
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="compare-probe">试答 x</Label>
        <Input id="compare-probe" type="number" className="w-28" value={input} step={1}
          onChange={e => { invalidate(); setInput(e.target.value); }}/>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void verify()}>
          {busy ? "校验中…" : "验证反例与答案"}
        </Button>
      </div>
      <p role="status" className="text-sm">{status}</p>
    </div>
  </div>;
}
