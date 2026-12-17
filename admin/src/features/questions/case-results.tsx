import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { sameOutput } from "../../../../shared/pythonRunner";
import {
  differentOutputs, displayProbe, displayReturn,
  type ReturnValue, type StructuredReceipt, type StructuredV2,
} from "../../../../shared/structuredQuestions";

export function showValue(value: ReturnValue, stdio: boolean) {
  return stdio ? String(value) || "（空文本）" : displayReturn(value);
}

export interface ResultRow {
  label: string;
  input: string;
  expected: string;
  outputs?: string[];
  passed?: boolean;
}

function matches(expected: ReturnValue, actual: ReturnValue, stdio: boolean) {
  if (stdio) return typeof expected === "string" && typeof actual === "string" && sameOutput(actual, expected);
  return JSON.stringify(expected) === JSON.stringify(actual);
}

/** Join by stable test IDs. A trial never sends these rows to the grading service. */
export function trialReport(structure: StructuredV2, receipt?: StructuredReceipt, correct?: string) {
  if ("goal" in structure && receipt && "observation" in receipt) {
    const { goal } = structure;
    const { observation, input } = receipt;
    if (goal.type === "bug" && observation.reference === undefined) throw new Error("缺少标准程序运行结果");
    const expected = goal.type === "target" ? goal.expected :
      goal.type === "exception" ? goal.error_type : observation.reference!;
    const success = goal.type === "exception" ? "error_type" in observation && observation.error_type === expected
      : "actual" in observation && matches(expected, observation.actual, false) !== (goal.type === "bug");
    const row: ResultRow = {
      label: "自拟输入", input: displayProbe(input, structure.input),
      expected: goal.type === "exception" ? goal.error_type : displayReturn(expected),
      outputs: ["actual" in observation ? displayReturn(observation.actual) : observation.error_type], passed: success,
    };
    return { rows: [row], success, summary: goal.type === "bug" ? "程序应正常运行且与正确结果不同" : "核对程序运行结果" };
  }
  const tests = "blocks" in structure ? structure.tests : [];
  if (receipt?.results && (receipt.results.length !== tests.length ||
    new Set(receipt.results.map(item => item.id)).size !== tests.length)) {
    throw new Error("试答结果不完整，请重新运行");
  }
  const spec = structure.input;
  const stdio = spec.type === "stdin";
  const rows = tests.map<ResultRow>((test, i) => {
    const row: ResultRow = {
      label: String(i + 1), input: spec.type === "stdin" ? showValue(test.input, true) : displayProbe(test.input, spec),
      expected: showValue(test.expected, stdio),
    };
    if (!receipt?.results) return row;
    const item = receipt.results.find(result => result.id === test.id);
    if (!item) throw new Error("试答结果不完整，请重新运行");
    if ("A" in item) {
      row.outputs = [displayReturn(item.A), displayReturn(item.B)];
      row.passed = matches(test.expected, item.A, false) && matches(test.expected, item.B, false);
    } else if (item.status === "ok") {
      row.outputs = [showValue(item.actual, stdio)];
      row.passed = matches(test.expected, item.actual, stdio);
    } else {
      row.outputs = [item.error_type];
      row.passed = false;
    }
    return row;
  });
  const passed = rows.filter(row => row.passed).length;
  let success = passed === rows.length;
  let summary = passed + " / " + rows.length + " 个公开用例通过";
  if (receipt && "program" in receipt && spec.type !== "stdin") {
    const { probe, program } = receipt;
    const valid = differentOutputs(probe);
    const selected = program === correct;
    rows.push({
      label: "自拟反例", input: displayProbe(probe.input, spec), expected: "两侧不同",
      outputs: [displayReturn(probe.A), displayReturn(probe.B)], passed: valid,
    });
    summary = (selected ? "选项正确" : "选项错误") + " · " + (valid ? "反例有效" : "反例无效");
    success = success && selected && valid;
  }
  return { rows, success, summary };
}

export function CaseResults({ rows, label }: { rows: ResultRow[]; label: string }) {
  const outputs = rows[0]?.outputs;
  return <div className="overflow-hidden rounded-md border">
    <Table className="text-xs [&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-1.5" aria-label={label}>
      <TableHeader><TableRow>
        <TableHead>用例</TableHead><TableHead>输入</TableHead><TableHead>预期</TableHead>
        {outputs && <>{outputs.length === 2 ? <><TableHead>A</TableHead><TableHead>B</TableHead></> : <TableHead>实际</TableHead>}
          <TableHead>状态</TableHead></>}
      </TableRow></TableHeader>
      <TableBody>{rows.map(row => <TableRow key={row.label}>
        <TableCell className="text-muted-foreground">{row.label}</TableCell>
        {[row.input, row.expected, ...row.outputs ?? []].map((text, i) =>
          <TableCell key={i} className="min-w-14 whitespace-pre-wrap break-all font-mono">{text}</TableCell>)}
        {row.passed !== undefined && <TableCell>
          <Badge variant={row.passed ? "secondary" : "destructive"}>{row.passed ? "通过" : "未通过"}</Badge>
        </TableCell>}
      </TableRow>)}</TableBody>
    </Table>
  </div>;
}
