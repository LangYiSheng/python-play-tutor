import { LockKeyhole, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { displayReturn, inputExamples, type InputType } from "../../../../shared/structuredQuestions";
import { newCase, type Casebook, type CaseRow, type Verification } from "./casebook";
import { showValue } from "./case-results";
import { CorrectProgram } from "./code-compare-fields";

type CheckedRow = NonNullable<Verification["rows"]>[number];

function TestRow({ row, label, number, inputType, onChange, remove, checked }: {
  row: CaseRow;
  label: string;
  number: number | string;
  inputType: InputType | "stdin";
  onChange: (row: CaseRow) => void;
  remove?: () => void;
  checked?: CheckedRow;
}) {
  const stdio = inputType === "stdin";
  function field(key: "input" | "expected", placeholder: string) {
    const props = {
      "aria-label": label + (key === "input" ? "输入" : "预期"),
      value: row[key], placeholder, spellCheck: false,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => onChange({ ...row, [key]: event.target.value }),
    };
    return stdio
      ? <Textarea {...props} rows={2} maxLength={1000} className="min-h-14 font-mono text-xs" />
      : <Input {...props} maxLength={key === "input" ? 1024 : 4096} className="h-8 font-mono text-xs" />;
  }
  return <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_1.75rem] items-start gap-1.5">
    <span className="pt-2 text-center text-xs text-muted-foreground">{number}</span>
    {field("input", stdio ? "标准输入" : inputExamples[inputType])}
    {field("expected", stdio ? "标准输出" : "预期值")}
    {remove && <Button size="icon-sm" type="button" variant="ghost" aria-label={"删除" + label} title={"删除" + label}
      onClick={remove}><Trash2/></Button>}
    {checked && <div className="col-span-2 col-start-2 flex flex-wrap gap-x-3 text-xs text-emerald-700 dark:text-emerald-300">
      {"actual" in checked
        ? <span className="whitespace-pre-wrap break-all">通过 · 参考结果 <code>{showValue(checked.actual, stdio)}</code></span>
        : <><span>通过</span>{(["A", "B"] as const).map(key => <span key={key} className="min-w-0 flex-1 break-all">
          {key} 返回 <code>{displayReturn(checked[key])}</code>
        </span>)}</>}
    </div>}
  </div>;
}

export function CaseFields({ draft, change }: {
  draft: Casebook; change: (value: Casebook) => void;
}) {
  const { tests, verification } = draft;
  const inputType = draft.kind === "code_order" && draft.mode === "stdio" ? "stdin" : draft.domain.type;
  const saved = verification?.answer;
  const example = saved && "example" in saved ? saved.example : null;
  const exampleResult = example && example.A !== undefined && example.B !== undefined
    ? { A: example.A, B: example.B } : undefined;
  return <>
    <section className="space-y-2 rounded-md border p-3" aria-label="公开用例">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">公开用例 · {tests.length} / 6</strong>
        <Button type="button" size="sm" variant="outline" disabled={tests.length >= 6}
          onClick={() => change({ ...draft, tests: [...tests, newCase()] })}><Plus/>添加公开用例</Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {draft.kind === "code_compare" ? "学生可见。A、B 都应返回预期值，请把能区分两者的输入留给教师验例。" : "学生可见。至少填写两个不同的输入，并根据题意填写各自的预期输出。"}
        {inputType === "stdin" ? "按原样填写多行文本。" : "字符串用双引号，布尔值填 True 或 False，空值填 None，数组用 JSON。"}
      </p>
      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_1.75rem] gap-1.5 text-xs font-medium">
        <span className="text-center">#</span><span>输入</span><span>预期输出</span>
      </div>
      {tests.map((row, i) => <TestRow key={row.id} label={"公开用例 " + (i + 1) + " "} number={i + 1} row={row} inputType={inputType}
        checked={verification?.rows?.[i]} onChange={value => change({ ...draft, tests: tests.map(test => test === row ? value : test) })}
        remove={tests.length > 2 ? () => change({ ...draft, tests: tests.filter(test => test !== row) }) : undefined}/>)}
    </section>
    {draft.kind === "code_compare" && <section aria-label="教师验例" className="space-y-2 rounded-md border bg-muted/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="flex items-center gap-1.5 text-sm"><LockKeyhole className="size-3.5"/>教师验例</strong>
        <Button type="button" size="sm" variant="outline" disabled={draft.checks.length >= 5}
          onClick={() => change({ ...draft, checks: [...draft.checks, newCase()] })}><Plus/>添加附加验例</Button>
      </div>
      <CorrectProgram program={draft.program} select={program => change({ ...draft, program })}/>
      <p className="text-xs leading-relaxed text-muted-foreground">区分验例须让两侧返回不同结果。可再添加 5 个验例，核对正确程序在边界条件下的表现。</p>
      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_1.75rem] gap-1.5 text-xs font-medium">
        <span/><span>输入</span><span>正确程序的预期输出</span>
      </div>
      <TestRow row={draft.example} inputType={inputType} number="区分" label="区分验例"
        checked={verification?.rows?.[tests.length] ?? exampleResult} onChange={example => change({ ...draft, example })}/>
      {draft.checks.map((row, i) => <TestRow key={row.id} label={"附加验例 " + (i + 1) + " "} number={i + 1} row={row} inputType={inputType}
        checked={verification?.rows?.[tests.length + i + 1]}
        onChange={value => change({ ...draft, checks: draft.checks.map(item => item === row ? value : item) })}
        remove={() => change({ ...draft, checks: draft.checks.filter(item => item !== row) })}/>)}
    </section>}
  </>;
}
