import { Button } from "@/components/ui/button";

interface QuestionSourceProps {
  freshOnly: boolean;
  onChange: (freshOnly: boolean) => void;
  disabled?: boolean;
}

export function QuestionSource({ freshOnly, onChange, disabled }: QuestionSourceProps) {
  return (
    <div
      role="group"
      aria-label="出题来源"
      className="inline-flex shrink-0 gap-0.5 rounded-lg bg-muted p-[3px]"
    >
      {["题库优先", "全部出新题"].map((label, index) => {
        const fresh = index === 1;
        return (
          <Button
            type="button"
            key={label}
            size="sm"
            variant={fresh === freshOnly ? "outline" : "ghost"}
            className="h-7 border-transparent px-3 shadow-none aria-pressed:bg-background"
            aria-pressed={fresh === freshOnly}
            disabled={disabled}
            onClick={() => {
              if (fresh !== freshOnly) onChange(fresh);
            }}
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}
