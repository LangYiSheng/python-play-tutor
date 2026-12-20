import { CaseResults, showValue, type ResultRow } from "@/features/questions/case-results";
import {
  displayReturn, type ReturnValue, type PublicTest, type StructuredReceipt,
} from "../../../../shared/structuredQuestions";

interface CaseFeedback {
  runner?: string;
  cases?: (PublicTest & { status: string })[];
  order_numbers?: number[];
  input_expected?: ReturnValue;
  program_correct?: boolean;
  probe_valid?: boolean;
  correct_answer?: string;
  explanation?: string;
}

/** The submission snapshot owns the verdict. Never consult the current question or re-run student work. */
export function CaseSubmission({ receipt, feedback }: { receipt: StructuredReceipt; feedback: unknown }) {
  const data = (feedback ?? {}) as CaseFeedback;
  const stdio = data.runner === "stdio";
  const rows: ResultRow[] = [];
  const cases = data.cases ?? [];
  for (const [i, test] of cases.entries()) {
    const result = receipt.results?.find(item => item.id === test.id);
    if (!result) continue;
    const outputs = "A" in result ? [displayReturn(result.A), displayReturn(result.B)]
      : [result.status === "ok" ? showValue(result.actual, stdio) : result.error_type];
    rows.push({
      label: String(i + 1), input: showValue(test.input, stdio), expected: showValue(test.expected, stdio),
      passed: test.status === "accepted", outputs,
    });
  }
  const complete = cases.length > 0 && rows.length === cases.length;
  const passed = rows.filter(row => row.passed).length;
  if ("probe" in receipt) {
    const { input, A, B } = receipt.probe;
    rows.push({
      label: "自拟反例", input: displayReturn(input), expected: "两侧不同",
      outputs: [displayReturn(A), displayReturn(B)], passed: data.probe_valid,
    });
  }
  return <div className="space-y-2 text-xs">
    {"order" in receipt
      ? <><p>{data.order_numbers?.length ? "学生排法 " + data.order_numbers.join(" → ") : "已排列 " + receipt.order.length + " 个代码块"}</p>
        {receipt.indents && <p>各行缩进（级） {receipt.order.map(id => receipt.indents?.[id]).join(" → ")}</p>}</>
      : "observation" in receipt ? <p>学生输入 <code>{displayReturn(receipt.input)}</code></p>
      : <p>选择程序 {receipt.program}
        {data.program_correct !== undefined && (data.program_correct ? " · 选项正确" : " · 选项错误")}
        {data.probe_valid !== undefined && (data.probe_valid ? " · 反例有效" : " · 反例无效")}
      </p>}
    {"compile_error" in receipt
      ? <p className="text-destructive">排列后的程序无法编译（{receipt.compile_error}）</p>
      : "observation" in receipt ? <p>实际运行 <code>{"actual" in receipt.observation
          ? displayReturn(receipt.observation.actual) : receipt.observation.error_type}</code>
        {data.input_expected !== undefined && <> · 预期 <code>{displayReturn(data.input_expected)}</code></>}</p>
      : "probe" in receipt && !cases.length ? <CaseResults label="提交时的运行结果" rows={rows}/>
      : complete ? <>
        <p className="text-muted-foreground">{passed} / {cases.length} 个公开用例通过</p>
        <CaseResults label="提交时的运行结果" rows={rows}/>
      </> : <p className="text-muted-foreground">本次提交未保存完整的公开用例。</p>}
    {data.correct_answer && <details>
      <summary className="cursor-pointer font-medium">{"order" in receipt ? "一种参考解" : "示例答案"}</summary>
      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/60 p-2 font-mono">{data.correct_answer}</pre>
    </details>}
    {data.explanation && <p className="whitespace-pre-wrap break-all text-muted-foreground">{data.explanation}</p>}
  </div>;
}
