import type { ReactNode } from "react";
import { cn } from "cn";
import { Skeleton } from "./ui/skeleton";

function StatusRegion({
  className,
  embedded = false,
  label = "正在加载…",
  children,
}: {
  className?: string;
  embedded?: boolean;
  label?: string;
  children: ReactNode;
}) {
  if (embedded) {
    return <div className={className}>{children}</div>;
  }
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function PanelSkeleton({
  rows = 3,
  className,
  embedded,
}: {
  rows?: number;
  className?: string;
  embedded?: boolean;
}) {
  const widths = ["w-3/5", "w-4/5", "w-2/3", "w-3/4", "w-1/2"];
  return (
    <StatusRegion embedded={embedded} className={cn("space-y-3 py-5 px-4", className)}>
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-7 w-20 rounded-lg" />
      </div>
      <div className="space-y-2.5 pt-1">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className={cn("h-3.5", widths[i % widths.length])} />
        ))}
      </div>
    </StatusRegion>
  );
}

export function AppShellSkeleton() {
  return (
    <StatusRegion className="course-hub">
      <div className="hub-header">
        <div className="flex items-center gap-3">
          <Skeleton className="size-9.5 rounded-[10px]" />
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-8 w-28 rounded-lg" />
        </div>
      </div>
      <div className="flex gap-4 border-b pb-2.5">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-24" />
      </div>
      <div className="hub-grid">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="surface hub-card">
            <div className="hub-card-head">
              <Skeleton className="h-6 w-3/5" />
              <Skeleton className="size-7 rounded-md" />
            </div>
            <Skeleton className="h-3.5 w-2/5" />
            <div className="hub-card-footer">
              <Skeleton className="h-8 w-24 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </StatusRegion>
  );
}

export function HubCardsSkeleton({
  count = 2,
  inline = false,
}: {
  count?: number;
  inline?: boolean;
}) {
  const cards = Array.from({ length: count }, (_, i) => (
    <div key={i} className="surface hub-card" aria-hidden="true">
      <div className="hub-card-head">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="size-7 rounded-md" />
      </div>
      <Skeleton className="h-3.5 w-1/2" />
      <Skeleton className="h-3 w-2/3" />
      <div className="hub-card-footer">
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
    </div>
  ));
  if (inline) {
    return (
      <>
        <span role="status" aria-busy="true" className="sr-only">
          正在加载…
        </span>
        {cards}
      </>
    );
  }
  return <StatusRegion className="hub-grid">{cards}</StatusRegion>;
}

export function TableSkeleton({
  rows = 5,
  framed = true,
  className,
  embedded,
}: {
  rows?: number;
  framed?: boolean;
  className?: string;
  embedded?: boolean;
}) {
  const primaryWidths = ["w-40", "w-52", "w-36", "w-48", "w-44", "w-32"];
  const secondaryWidths = ["w-28", "w-36", "w-24", "w-32", "w-28", "w-20"];
  return (
    <StatusRegion
      embedded={embedded}
      className={cn(
        framed && "overflow-hidden rounded-[9px] border bg-background",
        className,
      )}
    >
      <div className="flex items-center gap-4 border-b bg-muted/30 px-4 py-3">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="hidden h-3.5 w-20 sm:block" />
        <Skeleton className="ml-auto h-3.5 w-14" />
      </div>
      <div className="divide-y">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className={cn("h-4 max-w-full", primaryWidths[i % primaryWidths.length])} />
              <Skeleton className={cn("h-3 max-w-full", secondaryWidths[i % secondaryWidths.length])} />
            </div>
            <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
            <Skeleton className="hidden h-3.5 w-24 md:block" />
            <div className="flex shrink-0 items-center gap-1.5">
              <Skeleton className="h-7 w-16 rounded-lg" />
              <Skeleton className="size-7 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </StatusRegion>
  );
}

export function MetricsRowSkeleton({
  count = 4,
  embedded,
}: {
  count?: number;
  embedded?: boolean;
}) {
  return (
    <StatusRegion
      embedded={embedded}
      className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-lg border bg-background p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-4 w-12 rounded-full" />
          </div>
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-2 w-full rounded-full" />
        </div>
      ))}
    </StatusRegion>
  );
}

export function DashboardSkeleton({ withHeader = true }: { withHeader?: boolean }) {
  return (
    <StatusRegion className="space-y-4">
      {withHeader && (
        <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
          <div className="space-y-2">
            <Skeleton className="h-7 w-44" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-24 rounded-lg" />
            <Skeleton className="h-8 w-16 rounded-lg" />
          </div>
        </div>
      )}
      <MetricsRowSkeleton embedded />
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border bg-background p-4 space-y-4">
          <div className="space-y-1.5 border-b pb-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <div className="space-y-3 pt-1">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="space-y-1.5">
                <div className="flex justify-between">
                  <Skeleton className="h-3.5 w-32" />
                  <Skeleton className="h-3.5 w-16" />
                </div>
                <Skeleton className="h-2.5 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>
        <div className="lg:col-span-5 rounded-xl border bg-background p-4 space-y-3">
          <div className="space-y-1.5 border-b pb-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-3.5 w-52 max-w-full" />
          </div>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="rounded-lg border p-3 space-y-2">
              <div className="flex justify-between gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-6 w-16 rounded-md" />
              </div>
              <Skeleton className="h-2 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </StatusRegion>
  );
}

export function SettingsSkeleton() {
  return (
    <StatusRegion className="space-y-4">
      <div className="rounded-[9px] border bg-background">
        <div className="flex items-center justify-between border-b px-4.5 py-3.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-7 w-28 rounded-lg" />
        </div>
        <div className="grid gap-5 p-4.5 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-8 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between rounded-[9px] border bg-background px-4.5 py-3.5">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="size-4 rounded" />
      </div>
    </StatusRegion>
  );
}

export function WorkspaceSkeleton() {
  return (
    <StatusRegion className="flex h-full min-h-[540px] flex-1 flex-col lg:flex-row">
      {/* Left rail: mirrors ChapterNavRail */}
      <div className="flex w-full shrink-0 flex-col gap-3 border-b bg-muted/15 p-3 lg:w-[272px] lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-2 pb-1">
          <div className="flex items-center gap-1.5">
            <Skeleton className="size-4 rounded" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3.5 w-4" />
          </div>
          <div className="flex items-center gap-1">
            <Skeleton className="h-6 w-12 rounded-md" />
            <Skeleton className="size-6 rounded-md" />
          </div>
        </div>
        <Skeleton className="h-8 w-full rounded-lg" />
        <div className="flex items-center gap-2 border-b pb-3">
          <Skeleton className="h-3.5 w-10 shrink-0" />
          <Skeleton className="h-7 flex-1 rounded-md" />
        </div>
        <div className="flex-1 space-y-1.5">
          {Array.from({ length: 4 }, (_, i) => (
            <div
              key={i}
              className={cn(
                "space-y-1.5 rounded-lg p-2",
                i === 0 && "bg-muted/50",
              )}
            >
              <div className="flex items-center gap-1.5">
                <Skeleton className="size-4.5 shrink-0 rounded" />
                <Skeleton className={cn("h-4", i % 2 === 0 ? "w-3/4" : "w-2/3")} />
                <Skeleton className="ml-auto size-4 shrink-0 rounded" />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-1.5 flex-1 rounded-full" />
                <Skeleton className="h-2.5 w-7 shrink-0" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-10" />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-auto space-y-1.5 border-t pt-3">
          <Skeleton className="mb-1.5 h-3 w-14" />
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-2 rounded-lg px-2 py-1.5">
              <Skeleton className="size-4 shrink-0 rounded" />
              <Skeleton className={cn("h-3.5", i === 0 ? "w-24" : i === 1 ? "w-16" : "w-20")} />
              <Skeleton className="ml-auto h-4 w-7 rounded-full" />
            </div>
          ))}
        </div>
      </div>

      {/* Right borderless chapter planning canvas */}
      <div className="min-w-0 flex-1 bg-background px-6 py-5 lg:px-10 lg:py-7">
        <div className="mx-auto w-full max-w-[1160px] space-y-6">
          {/* Chapter header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <Skeleton className="h-6 w-16 rounded-full" />
                <Skeleton className="h-6 w-48 max-w-full" />
                <Skeleton className="h-5 w-24 rounded-full" />
              </div>
              <Skeleton className="h-3.5 w-80 max-w-full" />
            </div>
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-7 w-20 rounded-md" />
              <Skeleton className="size-7 rounded-md" />
            </div>
          </div>

          {/* Prep check-up strip: 3 stage pills + large % */}
          <div className="space-y-3 border-b pb-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-8 w-32 rounded-full" />
                <Skeleton className="h-8 w-32 rounded-full" />
                <Skeleton className="h-8 w-32 rounded-full" />
              </div>
              <div className="flex items-baseline gap-1.5">
                <Skeleton className="h-8 w-16" />
                <Skeleton className="h-3.5 w-16" />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 border-t pt-2.5">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-2 rounded-full" />
                <Skeleton className="h-3.5 w-52 max-w-full" />
              </div>
              <Skeleton className="h-6 w-20 rounded-md" />
            </div>
          </div>

          {/* Stage 1: 教学资料 */}
          <div className="space-y-3.5 border-b pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-6 rounded-full" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="hidden h-3.5 w-36 sm:block" />
              </div>
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-7 w-24 rounded-md" />
                <Skeleton className="h-7 w-24 rounded-md" />
                <Skeleton className="h-7 w-28 rounded-md" />
              </div>
            </div>
            <div className="divide-y border-y">
              {Array.from({ length: 2 }, (_, i) => (
                <div key={i} className="flex flex-wrap items-center gap-3 px-2 py-3">
                  <Skeleton className="size-8 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className={cn("h-4 max-w-full", i === 0 ? "w-52" : "w-44")} />
                    <Skeleton className="h-3 w-40 max-w-full" />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Skeleton className="h-6 w-16 rounded-md" />
                    <Skeleton className="h-7 w-24 rounded-md" />
                    <Skeleton className="size-7 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Stage 2: 练习与测验 */}
          <div className="space-y-3.5 border-b pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-6 rounded-full" />
                <Skeleton className="h-5 w-24" />
                <Skeleton className="hidden h-3.5 w-48 sm:block" />
              </div>
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-7 w-20 rounded-md" />
                <Skeleton className="h-7 w-20 rounded-md" />
                <Skeleton className="h-7 w-22 rounded-md" />
              </div>
            </div>
            <div className="divide-y border-y">
              {Array.from({ length: 2 }, (_, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2.5 px-2 py-2.5">
                  <Skeleton className="h-6 w-20 shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className={cn("h-4 max-w-full", i === 0 ? "w-44" : "w-36")} />
                    <Skeleton className="h-3 w-32 max-w-full" />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Skeleton className="h-6 w-16 rounded-md" />
                    <Skeleton className="h-6 w-16 rounded-md" />
                    <Skeleton className="h-7 w-22 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Stage 3: 门槛、地图与章节安排 (3-column summary cards) */}
          <div className="space-y-3.5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-6 rounded-full" />
              <Skeleton className="h-5 w-36" />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              {Array.from({ length: 3 }, (_, i) => (
                <div
                  key={i}
                  className="flex flex-col justify-between gap-4 rounded-xl border bg-card p-3.5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-5 w-12 rounded-full" />
                    </div>
                    <Skeleton className="h-8 w-24" />
                    <Skeleton className="h-2 w-full rounded-full" />
                    <Skeleton className="h-3 w-4/5" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-7 w-20 rounded-md" />
                    <Skeleton className="h-7 w-20 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </StatusRegion>
  );
}

export function GraphSkeleton() {
  return (
    <StatusRegion className="flex flex-1 min-h-[420px] w-full flex-col items-center justify-center gap-5 p-8">
      <div className="flex items-center gap-6">
        <Skeleton className="h-10 w-32 rounded-full" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <Skeleton className="h-8 w-28 rounded-full" />
        <Skeleton className="h-8 w-32 rounded-full" />
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-6 w-24 rounded-full" />
        ))}
      </div>
    </StatusRegion>
  );
}

export function GuideSkeleton() {
  return (
    <StatusRegion className="space-y-4">
      {/* Course overview header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-7 w-48 max-w-full" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-22 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
      </div>

      {/* 7-step horizontal onboarding strip */}
      <div className="space-y-3 rounded-xl border bg-card p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div className="space-y-1.5">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3.5 w-52 max-w-full" />
          </div>
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="h-8 w-16 rounded-lg" />
          </div>
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="space-y-1.5 rounded-lg bg-muted/40 px-2.5 py-2">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>
      </div>

      {/* 4 KPI action cards */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-2.5 rounded-xl border bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="size-3.5 rounded" />
            </div>
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ))}
      </div>

      {/* Middle 2-column section: chapter prep progress & today's action items */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border bg-card">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5">
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-3.5 w-48 max-w-full" />
            </div>
            <Skeleton className="h-7 w-20 rounded-md" />
          </div>
          <div className="divide-y">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                <Skeleton className="h-5 w-14 shrink-0 rounded-full" />
                <Skeleton className={cn("h-4 flex-1", i % 2 === 0 ? "max-w-44" : "max-w-36")} />
                <Skeleton className="h-2 w-20 shrink-0 rounded-full sm:w-24" />
                <Skeleton className="h-3.5 w-8 shrink-0" />
                <Skeleton className="h-3.5 w-12 shrink-0" />
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border bg-card">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5">
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-3.5 w-52 max-w-full" />
            </div>
            <Skeleton className="h-7 w-22 rounded-md" />
          </div>
          <div className="space-y-2.5 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className={cn("h-4", i === 0 ? "w-36" : "w-32")} />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="h-6 w-16 shrink-0 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </StatusRegion>
  );
}

export function DialogSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <StatusRegion className="space-y-3 py-2">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="rounded-lg bg-muted/50 p-2.5 space-y-1.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-12" />
          </div>
        ))}
      </div>
      <div className="space-y-2 pt-1">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className={cn("h-9 w-full rounded-lg")} />
        ))}
      </div>
    </StatusRegion>
  );
}
