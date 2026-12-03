import { RefreshCw } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import type { AnalyticsScope } from "@/lib/analytics-scope";

export function AnalyticsLoadError({
  message,
  fallbackMessage = "统计数据加载失败，请稍后重试。",
  scope,
  onRetry,
  onResetScope,
}: {
  message?: string;
  fallbackMessage?: string;
  scope?: AnalyticsScope;
  onRetry: () => void;
  onResetScope?: (next: AnalyticsScope) => void;
}) {
  const showReset = Boolean(onResetScope && scope && scope.kind !== "active");
  return (
    <div className="space-y-3">
      <ErrorNotice message={message || fallbackMessage} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw />
          重试
        </Button>
        {showReset && onResetScope && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onResetScope({ kind: "active" })}
          >
            切回全部在教班级
          </Button>
        )}
      </div>
    </div>
  );
}
