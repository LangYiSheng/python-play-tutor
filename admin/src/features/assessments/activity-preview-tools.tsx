import { Eye, EyeOff, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import type { ActivityDifficultyFilter } from "@/lib/course-studio-api";

interface DrawOptions {
  difficulty: ActivityDifficultyFilter;
  onDifficultyChange: (value: ActivityDifficultyFilter) => void;
  assessmentOnly?: boolean;
  onAssessmentOnlyChange: (value: boolean) => void;
  locked: boolean;
}

export function DrawSettings({ difficulty, onDifficultyChange, assessmentOnly, onAssessmentOnlyChange, locked }: DrawOptions) {
  const description = [
    assessmentOnly && "仅用测验专用题",
    difficulty === "all" ? "全部难度" : `难度${difficulty}`,
  ].filter(Boolean).join("，");
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" size="sm" variant="outline" disabled={locked}
        aria-label="抽题设置" title={`抽题设置（${description}）`} />}>
        <SlidersHorizontal aria-hidden="true" />
        <span className="max-[1180px]:hidden">抽题设置</span>
        {difficulty !== "all" && <span className="text-muted-foreground">{difficulty}</span>}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-64 max-w-[calc(100vw-2rem)] gap-3.5 p-4">
        <PopoverTitle className="font-semibold">抽题设置</PopoverTitle>
        {assessmentOnly !== undefined && (
          <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
            仅用测验专用题
            <Switch size="sm" checked={assessmentOnly} disabled={locked} onCheckedChange={onAssessmentOnlyChange} />
          </label>
        )}
        <fieldset className="min-w-0 space-y-2" disabled={locked}>
          <legend className="text-sm">题库难度</legend>
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
            {(["all", "易", "中", "难"] as const).map(level => (
              <Button type="button" key={level} size="sm" variant={difficulty === level ? "outline" : "ghost"}
                aria-pressed={difficulty === level} onClick={() => onDifficultyChange(level)}>
                {level === "all" ? "不限" : level}
              </Button>
            ))}
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}

interface PreviewActionsProps {
  redraw?: { label: string; onClick: () => void; disabled: boolean; busy?: boolean };
  showAnswers: boolean;
  onShowAnswers: (visible: boolean) => void;
  hasQuestions: boolean;
}

export function PreviewActions({ redraw, showAnswers, onShowAnswers, hasQuestions }: PreviewActionsProps) {
  const label = showAnswers ? "隐藏答案" : "显示答案";
  return (
    <>
      {redraw && (
        <Button type="button" size="sm" variant="outline" disabled={redraw.disabled || redraw.busy}
          title={redraw.label} aria-label={redraw.label} onClick={redraw.onClick}>
          <RefreshCw className={redraw.busy ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden="true" />
          <span className="max-[1180px]:hidden">{redraw.label}</span>
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" title={label} aria-label={label}
        disabled={!hasQuestions} aria-pressed={showAnswers} className="aria-pressed:bg-muted"
        onClick={() => onShowAnswers(!showAnswers)}>
        {showAnswers ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        <span className="max-[1180px]:hidden">{label}</span>
      </Button>
    </>
  );
}
