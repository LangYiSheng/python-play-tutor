import { SelectField } from "@/components/select-field";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { exceptionLabels, goalLabels, inputExamples, displayReturn } from "../../../../shared/structuredQuestions";
import type { InputCasebook } from "./casebook";

export function InputGoalFields({draft, change}: {draft: InputCasebook; change: (next: InputCasebook) => void}) {
  const saved = draft.verification?.answer;
  const observed = saved && "witness" in saved ? saved.observed : null;
  return <div className="min-w-0 space-y-3">
    <Label htmlFor="student-program">题目程序</Label>
    <Textarea id="student-program" className="font-mono" rows={6} maxLength={9000} spellCheck={false}
      placeholder="使用上面的输入变量，把最终结果存入 result" value={draft.code}
      onChange={e => change({...draft, code: e.target.value})}/>
    <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <SelectField aria-label="构造目标" value={draft.mode}
        onValueChange={mode => change({...draft, mode: mode as InputCasebook["mode"], control: ""})}>
        {Object.entries(goalLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </SelectField>
      {draft.mode === "target" ? <Input aria-label="目标结果" value={draft.target} placeholder='目标值，例如 17 或 "完成"'
        onChange={e => change({...draft, target: e.target.value})}/> :
        draft.mode === "exception" ? <SelectField aria-label="目标异常" value={draft.error}
          onValueChange={error => change({...draft, error: error as InputCasebook["error"]})}>
          {Object.entries(exceptionLabels).map(([value, name]) => <option key={value} value={value}>{name} · {value}</option>)}
        </SelectField> : <span className="self-center text-xs text-muted-foreground">在题干中写清正确的计算规则。</span>}
    </div>
    {draft.mode === "bug" && <>
      <Label htmlFor="reference-program">标准程序</Label>
      <Textarea id="reference-program" className="font-mono" rows={6} maxLength={9000} spellCheck={false}
        placeholder={`从原始变量 ${draft.parameter} 独立计算正确结果，最后赋值给 result`}
        value={draft.reference} onChange={e => change({...draft, reference: e.target.value})}/>
      <p className="text-xs text-muted-foreground">标准程序独立运行，不会执行上方的已给代码。它会发送到学生浏览器，答题时不展示。
        参考输入要让两边算出不同结果，对照输入要让两边算出相同结果。</p>
    </>}
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor="witness">参考输入 · 达成目标</Label>
        <Input id="witness" className="font-mono" placeholder={inputExamples[draft.domain.type]} value={draft.witness}
          onChange={e => change({...draft, witness: e.target.value})}/>
      </div>
      {draft.mode !== "target" && <div className="space-y-1">
        <Label htmlFor="control">对照输入 · 程序正常且结果正确</Label>
        <Input id="control" className="font-mono" placeholder={inputExamples[draft.domain.type]} value={draft.control}
          onChange={e => change({...draft, control: e.target.value})}/>
      </div>}
    </div>
    <p className="text-xs text-muted-foreground">验题数据在答题前不可见。学生可以提交任何达成目标的数据。
      {observed && <>参考输入运行结果为 <code>{"actual" in observed ? displayReturn(observed.actual) : observed.error_type}</code>。
        {observed.reference !== undefined && <>标准程序得到 <code>{displayReturn(observed.reference)}</code>。</>}</>}
    </p>
  </div>;
}
