import { BadgeCheck, ChevronDown, LoaderCircle, Sparkles } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import type { AuthoringChecks, AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";

const summary = {
  conflict: ["需要修改", "发现明确冲突，修正前不能通过。"],
  dispute: ["复审有分歧", "独立作答与标答不一致，或题目有歧义。请逐题查看原因。"],
  decided: ["已人工确认", "复审提出了疑问，教师已单独确认这道题。"],
  computed: ["已验算", "程序或规则可以直接算出结果，与标答一致。"],
  sandbox: ["运行通过", "已在隔离环境运行。各题可以查看排法、反例、输入或程序的验证范围。"],
  matched: ["AI 复审一致", "程序未能直接验算，AI 只看题面独立作答，与标答一致。"],
  manual: ["待教师判断", "没有完整的验算或复审记录。可在题目上发起 AI 复审。"],
} as const;

function category(s: AuthoringSlot): keyof typeof summary {
  if (s.blocked_reason) return "conflict";
  if (s.ai_review?.status === "attention") return s.checked ? "decided" : "dispute";
  if (s.verification === "computed" || s.verification === "sandbox") return s.verification;
  return s.ai_review?.status === "matched" ? "matched" : "manual";
}

export function VerificationSummary({ slots }: { slots: AuthoringSlot[] }) {
  const ready = slots.filter(s => s.question && (s.status === "review" || s.status === "approved"));
  if (ready.length < 2) return null;
  const groups = (Object.keys(summary) as (keyof typeof summary)[]).map(key => {
    const group = ready.filter(s => category(s) === key);
    const paired = key === "sandbox" ? group.filter(s => s.ai_review?.status === "matched").length : 0;
    return { key, count: group.length, paired };
  }).filter(g => g.count);
  return <Popover>
    <PopoverTrigger className="wf-checks-link">验题情况<ChevronDown size={13} /></PopoverTrigger>
    <PopoverContent align="start" className="w-80 gap-3 p-4 text-sm">
      <div className="flex items-center justify-between"><strong>本批验题情况</strong>
        <span className="text-xs text-muted-foreground">{ready.length} 道题</span>
      </div>
      {groups.map(({ key, count, paired }) => <section key={key}>
        <div className="flex items-center justify-between font-medium">
          <span>{summary[key][0]}</span><span>{count} 道</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{summary[key][1]}
          {paired > 0 && "其中 " + paired + " 道也通过了 AI 复审。"}
        </p>
      </section>)}
      <p className="border-t pt-2 text-xs text-muted-foreground">每题只计一次。修改建议采用后才更新统计。</p>
    </PopoverContent>
  </Popover>;
}

function checkedScope(question: AuthoringQuestion, checks: AuthoringChecks) {
  if (checks.verification === "computed") {
    return "已根据题目中的代码或数值重新计算，结果与标答一致。解析的表述仍由你把关。";
  }
  switch (question.kind) {
    case "python":
      return checks.ai_review?.status === "matched"
        ? "参考程序和 AI 仅看公开题面后独立编写的程序，都通过了全部公开和隐藏用例。"
        : "参考程序已通过公开和隐藏用例。";
    case "code_order":
      return "按参考顺序运行后，输出与全部公开用例一致。其他能通过用例的排法也可以得分。";
    case "code_compare":
      return checks.ai_review?.status === "matched"
        ? "已运行两段程序，反例能让它们给出不同结果。AI 只看题面和两段程序独立选择，所选程序与标答一致。"
        : "已运行两段程序，反例能让它们给出不同结果。这项检查无法判断哪一段符合题意。";
    case "code_input":
      return "已运行程序，确认参考输入满足题目指定的目标。";
    default:
      return "已在隔离环境中执行用例，运行结果符合预期。";
  }
}

function proofLabel(kind: AuthoringQuestion["kind"], verification: AuthoringChecks["verification"], matched: boolean) {
  if (verification === "manual") return "AI 复审一致";
  if (verification === "computed") return "已验算";
  switch (kind) {
    case "code_compare": return matched ? "反例有效 · AI 复审一致" : "反例有效";
    case "code_order": return "参考排法通过";
    case "code_input": return "参考输入有效";
    case "python": return matched ? "用例通过 · AI 复审一致" : "用例通过";
    default: return "已通过隔离验题";
  }
}

interface Props {
  question: AuthoringQuestion;
  checks?: AuthoringChecks | null;
  busy?: boolean;
  reviewing?: boolean;
  onReview?: () => void;
}

export function Verification({ checks, question, onReview, busy, reviewing }: Props) {
  if (reviewing) return <span className="wf-proof" role="status"><LoaderCircle className="animate-spin" />AI 复审中</span>;
  if (!checks?.verification || checks.blocked_reason) return null;
  const { verification, ai_review: audit } = checks;
  const manual = verification === "manual";
  const matched = audit?.status === "matched";
  if (manual && !matched) {
    return onReview && <button type="button" className="wf-proof" disabled={busy} onClick={onReview}
      title="只给 AI 看题面，让它独立作答，再与标答比对"><Sparkles />{audit ? "重新复审" : "AI 复审"}</button>;
  }
  const label = proofLabel(question.kind, verification, matched);
  return <><Popover>
    <PopoverTrigger className="wf-proof" data-proof={manual ? "ai" : "verified"}>
      {manual ? <Sparkles /> : <BadgeCheck />}{label}<ChevronDown />
    </PopoverTrigger>
    <PopoverContent align="start" className="w-72 gap-1.5 p-3 text-sm leading-relaxed">
      <strong>{manual ? "AI 独立作答" : "验题依据"}</strong>
      <p>{manual
        ? "本题未能用程序直接验算。AI 没有看到标答或解析，只根据题面独立作答，答案与标答一致。"
        : checkedScope(question, checks)}</p>
      {matched && onReview && <Button size="sm" variant="outline" className="mt-1 self-start" disabled={busy}
        onClick={onReview}><Sparkles />再次复审</Button>}
    </PopoverContent>
  </Popover>
    {question.kind === "code_compare" && !matched && onReview &&
      <button type="button" className="wf-proof" disabled={busy} onClick={onReview}
        title="让 AI 独立选择符合题意的程序"><Sparkles />{audit ? "重新复审" : "AI 复审"}</button>}
  </>;
}
