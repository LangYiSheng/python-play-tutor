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
  if (draft.kind === "code_input") return null;
  if (draft.kind === "code_compare") {
    const saved = draft.verification?.answer;
    const example = saved && "example" in saved ? saved.example : undefined;
    return <section aria-label="参考答案" className="space-y-2 rounded-md border bg-muted/25 p-3">
      <strong className="flex items-center gap-1.5 text-sm"><LockKeyhole className="size-3.5"/>参考答案</strong>
      <CorrectProgram program={draft.program} select={program => change({ ...draft, program })}/>
      <label className="block space-y-1 text-xs">
        <span>参考反例输入</span>
        <Input value={draft.example} placeholder={inputExamples[draft.domain.type]} maxLength={1024}
          className="h-8 font-mono" onChange={e => change({ ...draft, example: e.target.value })}/>
      </label>
      <p className="text-xs text-muted-foreground">填写一个让两段程序返回不同结果的输入。学生可以使用其他有效反例。</p>
      {example && example.A !== undefined && example.B !== undefined &&
        <p className="break-all text-xs">A 返回 <code>{displayReturn(example.A)}</code>，B 返回 <code>{displayReturn(example.B)}</code></p>}
    </section>;
  }
  const { tests, verification } = draft;
  const inputType = draft.mode === "stdio" ? "stdin" : draft.domain.type;
  return (
    <section className="space-y-2 rounded-md border p-3" aria-label="公开用例">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">公开用例 · {tests.length} / 6</strong>
        <Button type="button" size="sm" variant="outline" disabled={tests.length >= 6}
          onClick={() => change({ ...draft, tests: [...tests, newCase()] })}><Plus/>添加公开用例</Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        学生可见。至少填写两个不同的输入，并根据题意填写各自的预期输出。
        {inputType === "stdin" ? "按原样填写多行文本。" : "字符串用双引号，布尔值填 True 或 False，空值填 None，数组用 JSON。"}
      </p>
      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_1.75rem] gap-1.5 text-xs font-medium">
        <span className="text-center">#</span><span>输入</span><span>预期输出</span>
      </div>
      {tests.map((row, i) => <TestRow key={row.id} label={"公开用例 " + (i + 1) + " "} number={i + 1} row={row} inputType={inputType}
        checked={verification?.rows?.[i]} onChange={value => change({ ...draft, tests: tests.map(test => test === row ? value : test) })}
        remove={tests.length > 2 ? () => change({ ...draft, tests: tests.filter(test => test !== row) }) : undefined}/>)}
    </section>
  );
}
