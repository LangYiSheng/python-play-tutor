import { ErrorNotice } from "@/components/common";
import { ButtonLink } from "@/components/ui/button";
import { isStructuredKind } from "../../../../shared/questions";

interface FailedQuestion {
  row: { id: string; title: string };
  message: string;
}

export type ApprovalError = string | { summary: string; failed: FailedQuestion[] };

export function approvalIssue(row: FailedQuestion["row"] & { kind?: string; needs_example_run?: boolean }, message: string): ApprovalError {
  return row.needs_example_run || isStructuredKind(row.kind ?? "")
    ? { summary: "这道题未通过审核", failed: [{ row, message }] } : message;
}

export function ApprovalNotice({ courseId, error }: { courseId: number; error: ApprovalError }) {
  if (typeof error === "string") return <ErrorNotice message={error} />;
  return (
    <div role="alert" className="space-y-1 rounded-md border border-destructive/30 px-3 py-2 text-sm text-destructive">
      <p className="font-medium">{error.summary}</p>
      <ul className="max-h-44 divide-y overflow-y-auto">
        {error.failed.map(({ row, message }) => (
          <li key={row.id} className="flex items-center justify-between gap-2 py-1">
            <span className="min-w-0 break-words">{row.title}：{message}</span>
            <ButtonLink size="xs" variant="outline" aria-label={`修改 ${row.title}`}
              href={`/teacher/assessments?course=${courseId}&tab=bank&question=${encodeURIComponent(row.id)}`}>
              修改题目
            </ButtonLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
