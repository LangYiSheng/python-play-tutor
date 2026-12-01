import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface TourStep {
  id: string;
  badge?: string;
  title: string;
  summary: string;
  highlights?: string[];
  actionLabel?: string;
  onAction?: () => void;
  scene: ReactNode;
}

export interface PageTourDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  steps: TourStep[];
  initialStep?: number;
}

export function PageTourDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  steps,
  initialStep = 0,
}: PageTourDialogProps) {
  const safeInitial = Math.max(0, Math.min(steps.length - 1, initialStep));
  const [index, setIndex] = useState(safeInitial);

  useEffect(() => {
    if (open) {
      setIndex(Math.max(0, Math.min(steps.length - 1, initialStep)));
    }
  }, [open, initialStep, steps.length]);

  useEffect(() => {
    if (!open || steps.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "ArrowLeft") {
        setIndex((prev) => Math.max(0, prev - 1));
      } else if (event.key === "ArrowRight") {
        setIndex((prev) => Math.min(steps.length - 1, prev + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, steps.length]);

  const step = steps[index] ?? steps[0];
  if (!step) return null;

  const isFirst = index === 0;
  const isLast = index === steps.length - 1;

  function triggerStepAction() {
    onOpenChange(false);
    step.onAction?.();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle && <DialogDescription>{subtitle}</DialogDescription>}
        </DialogHeader>

        <nav aria-label="教程步骤" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {steps.map((item, idx) => {
            const active = idx === index;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "step" : undefined}
                onClick={() => setIndex(idx)}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors motion-reduce:transition-none ${
                  active
                    ? "border-primary bg-primary/8 font-medium text-foreground shadow-2xs"
                    : "border-border/70 bg-muted/20 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                <span
                  className={`grid size-4.5 shrink-0 place-items-center rounded-full text-[10px] font-semibold tabular-nums ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {idx + 1}
                </span>
                <span className="min-w-0 truncate">{item.title}</span>
              </button>
            );
          })}
        </nav>

        <div
          key={step.id}
          className="tour-stage-enter space-y-3.5"
        >
          <div className="relative flex min-h-48 items-center justify-center overflow-hidden rounded-xl border bg-muted/25 px-4 py-5">
            {step.scene}
          </div>

          <div className="space-y-2 px-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                第 {index + 1} / {steps.length} 步
              </Badge>
              {step.badge && (
                <Badge variant="outline" className="text-[11px]">
                  {step.badge}
                </Badge>
              )}
              <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {step.summary}
            </p>
            {step.highlights && step.highlights.length > 0 && (
              <ul className="grid gap-1.5 pt-0.5 text-xs text-foreground/85 sm:grid-cols-2">
                {step.highlights.map((tip) => (
                  <li
                    key={tip}
                    className="flex items-start gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1 size-1.5 shrink-0 rounded-full bg-primary/70"
                    />
                    <span className="leading-relaxed">{tip}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <DialogFooter className="items-center justify-between gap-2 sm:justify-between">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {steps.map((item, idx) => (
              <span
                key={item.id}
                className={`h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none ${
                  idx === index ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/30"
                }`}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isFirst}
              onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
            >
              <ChevronLeft /> 上一步
            </Button>
            {step.onAction && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={triggerStepAction}
              >
                {step.actionLabel ?? "前往这一步"}
                <ArrowRight />
              </Button>
            )}
            {isLast ? (
              <Button
                type="button"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                我知道了
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => setIndex((prev) => Math.min(steps.length - 1, prev + 1))}
              >
                下一步 <ChevronRight />
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
