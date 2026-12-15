import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  Code2,
  Info,
  Presentation,
  Save,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { errorMessage, updateChapterProgression } from "@/lib/api";
import type { Activity, Chapter, ChapterMaterialTask } from "@/lib/types";

export function isStarCoursewareKind(kind?: string | null): boolean {
  const normalized = (kind ?? "").trim().toLowerCase();
  return normalized === "pdf" || normalized === "presentation";
}

type ThresholdPreset = "none" | "relaxed" | "standard" | "strict" | "custom";

const presetLabels: Record<ThresholdPreset, string> = {
  none: "不设门槛",
  relaxed: "宽松",
  standard: "标准",
  strict: "严格满星",
  custom: "自定义",
};

function detectPreset(saved: number | null | undefined, requiredCount: number): ThresholdPreset {
  if (saved === null || saved === undefined) return "standard";
  if (requiredCount === 0) return saved === 0 ? "standard" : "custom";
  if (saved === 0) return "none";
  if (saved === requiredCount) return "relaxed";
  if (saved === 3 * requiredCount) return "strict";
  return "custom";
}

interface StarRuleTier {
  stars: "★" | "★★" | "★★★";
  label: string;
  hint?: string;
}

interface StarRuleCardSpec {
  id: string;
  title: string;
  icon: typeof BookOpen;
  iconClass: string;
  tiers: StarRuleTier[];
  note?: string;
}

const STAR_RULE_CARDS: StarRuleCardSpec[] = [
  {
    id: "courseware-plain",
    title: "课件（无随堂小测）",
    icon: BookOpen,
    iconClass:
      "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
    tiers: [
      { stars: "★", label: "阅读 ≥ 1/3" },
      { stars: "★★", label: "阅读 ≥ 2/3" },
      { stars: "★★★", label: "达成全部阅读要求" },
    ],
  },
  {
    id: "courseware-quiz",
    title: "课件（含随堂小测）",
    icon: Presentation,
    iconClass: "bg-sky-500/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
    tiers: [
      { stars: "★", label: "达成全部阅读要求" },
      { stars: "★★", label: "读完且答完小测" },
      { stars: "★★★", label: "读完且小测全对（可订正）" },
    ],
  },
  {
    id: "objective-practice",
    title: "客观题练习",
    icon: ClipboardCheck,
    iconClass:
      "bg-violet-500/12 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300",
    tiers: [
      { stars: "★", label: "正确率 ≥ 30%" },
      { stars: "★★", label: "正确率 ≥ 60%" },
      { stars: "★★★", label: "正确率 ≥ 80%" },
    ],
    note: "支持整轮重刷与错题补星",
  },
  {
    id: "programming-practice",
    title: "编程题练习",
    icon: Code2,
    iconClass:
      "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
    tiers: [
      {
        stars: "★",
        label: "公开样例均值 ≥ 1/3",
        hint: "多题至少完整过 1 题",
      },
      { stars: "★★", label: "公开样例均值 ≥ 2/3" },
      { stars: "★★★", label: "全通过" },
    ],
  },
];

export function StarRulesContent({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "space-y-2.5" : "space-y-3.5"}>
      {/* 3-step visual progression flow */}
      <div
        data-star-rules-flow="true"
        className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-amber-200/75 bg-amber-50/50 px-3 py-2 text-xs dark:border-amber-900/55 dark:bg-amber-950/20"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-amber-500/20 text-[10px] font-bold text-amber-900 tabular-nums dark:text-amber-200">
            1
          </span>
          <span>完成课件阅读 / 练习攒星</span>
        </span>
        <ArrowRight
          className="size-3.5 shrink-0 text-amber-600/75 dark:text-amber-400/75"
          aria-hidden="true"
        />
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-amber-500/20 text-[10px] font-bold text-amber-900 tabular-nums dark:text-amber-200">
            2
          </span>
          <span>达到星级门槛</span>
        </span>
        <ArrowRight
          className="size-3.5 shrink-0 text-amber-600/75 dark:text-amber-400/75"
          aria-hidden="true"
        />
        <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-foreground">
          <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-emerald-600/15 text-[10px] font-bold text-emerald-700 tabular-nums dark:text-emerald-300">
            3
          </span>
          <span>解锁章末测验</span>
          <span className="rounded-full border border-amber-300/70 bg-background/80 px-1.5 py-0.5 text-[10px] font-normal text-amber-800 dark:border-amber-800/60 dark:text-amber-300">
            选做星级可补位
          </span>
        </span>
      </div>

      {/* 4 visual rule cards */}
      <div
        className={
          compact
            ? "grid grid-cols-1 gap-2"
            : "grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        }
      >
        {STAR_RULE_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.id}
              data-star-rule-card={card.id}
              className="flex flex-col rounded-lg border bg-card/85 p-3 shadow-2xs"
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md ${card.iconClass}`}
                >
                  <Icon className="size-3.5" />
                </span>
                <span className="text-xs font-semibold text-foreground">
                  {card.title}
                </span>
              </div>
              <ul className="mt-2.5 space-y-1.5">
                {card.tiers.map((tier) => (
                  <li
                    key={tier.stars}
                    className="flex items-start gap-2 text-xs leading-snug"
                  >
                    <span
                      className="inline-flex w-13 shrink-0 items-center justify-center rounded-md border border-amber-200/90 bg-amber-50 px-1.5 py-0.5 text-[11px] leading-none font-semibold tracking-tight text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      {tier.stars}
                    </span>
                    <span className="min-w-0 flex-1 text-foreground/90">
                      <span>{tier.label}</span>
                      {tier.hint && (
                        <span className="ml-1 text-[11px] text-muted-foreground">
                          （{tier.hint}）
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {card.note && (
                <p className="mt-2 border-t border-border/60 pt-1.5 text-[11px] text-muted-foreground">
                  {card.note}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom lightweight note bar */}
      <div className="flex items-start gap-2 rounded-lg border bg-muted/35 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          仅 PDF / PPT 课件计 0–3★（取历史最高星），视频与文本作参考资料；默认门槛 = 必做项数 ×
          2★（可配 0 至必做满星）。
        </span>
      </div>
    </div>
  );
}

export function StarRulesPopover() {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label="查看计星规则"
            className="text-muted-foreground"
          />
        }
      >
        <Info className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">计星规则</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[80dvh] w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto p-3.5"
      >
        <PopoverTitle className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
          <Star className="size-4 fill-amber-400 text-amber-500" aria-hidden="true" />
          计星规则
        </PopoverTitle>
        <StarRulesContent compact />
      </PopoverContent>
    </Popover>
  );
}

export function ChapterThresholdBar({
  chapter,
  chapterNumber,
  materialTasks,
  activities,
  onSaved,
}: {
  chapter: Chapter;
  chapterNumber: number;
  materialTasks: ChapterMaterialTask[];
  activities: Activity[];
  onSaved: () => void;
}) {
  const stats = useMemo(() => {
    const starMaterials = materialTasks.filter((item) => isStarCoursewareKind(item.kind));
    const requiredMaterials = starMaterials.filter((item) => item.task_role === "required").length;
    const optionalMaterials = starMaterials.filter((item) => item.task_role === "optional").length;

    const publishedPractices = activities.filter(
      (item) => item.kind === "practice" && item.published !== false,
    );
    const requiredPractices = publishedPractices.filter((item) => item.required !== false).length;
    const optionalPractices = publishedPractices.filter((item) => item.required === false).length;
    const assessmentCount = activities.filter((item) => item.kind === "assessment").length;

    const K = requiredMaterials + requiredPractices;
    return {
      K,
      optionalCount: optionalMaterials + optionalPractices,
      assessmentCount,
      requiredMaxStars: 3 * K,
      defaultThreshold: 2 * K,
    };
  }, [materialTasks, activities]);

  const savedThreshold = chapter.boss_star_threshold ?? null;
  const savedPreset = detectPreset(savedThreshold, stats.K);
  const effectiveSaved = savedThreshold ?? stats.defaultThreshold;
  const savedOutOfRange =
    savedThreshold !== null && savedThreshold > stats.requiredMaxStars;

  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<ThresholdPreset>(savedPreset);
  const [customValue, setCustomValue] = useState<string>(String(effectiveSaved));
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function openDialog() {
    setPreset(detectPreset(savedThreshold, stats.K));
    setCustomValue(
      savedThreshold !== null ? String(savedThreshold) : String(stats.defaultThreshold),
    );
    setRulesOpen(false);
    setError("");
    setOpen(true);
  }

  function handleOpenChange(next: boolean) {
    if (!next && busy) return;
    if (next) {
      openDialog();
      return;
    }
    setOpen(false);
  }

  const parsedCustom = customValue.trim() === "" ? Number.NaN : Number(customValue);
  const customValid =
    Number.isInteger(parsedCustom) && parsedCustom >= 0 && parsedCustom <= stats.requiredMaxStars;

  const targetThreshold: number | null =
    preset === "standard"
      ? null
      : preset === "none"
        ? 0
        : preset === "relaxed"
          ? stats.K
          : preset === "strict"
            ? stats.requiredMaxStars
            : customValid
              ? parsedCustom
              : null;

  const isDirty =
    preset === "custom"
      ? !customValid || parsedCustom !== savedThreshold
      : targetThreshold !== savedThreshold;

  const presets: {
    key: ThresholdPreset;
    label: string;
    detail: string;
    description: string;
    disabled?: boolean;
  }[] = [
    {
      key: "none",
      label: "不设门槛",
      detail: "0★",
      description: "学生可直接挑战测验",
    },
    {
      key: "relaxed",
      label: "宽松（1/3）",
      detail: `${stats.K}★`,
      description: "平均每项 1★",
      disabled: stats.K === 0,
    },
    {
      key: "standard",
      label: "标准（2/3）· 默认",
      detail: `${stats.defaultThreshold}★`,
      description: "平均每项 2★，推荐",
    },
    {
      key: "strict",
      label: "严格满星",
      detail: `${stats.requiredMaxStars}★`,
      description: "所有必做拿满 3★",
      disabled: stats.K === 0,
    },
    {
      key: "custom",
      label: "自定义",
      detail: `0–${stats.requiredMaxStars}★`,
      description: "指定本章测验解锁所需的具体星数",
    },
  ];

  function selectPreset(next: ThresholdPreset) {
    setPreset(next);
    setError("");
    if (next === "custom") {
      const base = targetThreshold !== null ? targetThreshold : stats.defaultThreshold;
      setCustomValue(String(Math.min(stats.requiredMaxStars, Math.max(0, base))));
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (preset === "custom" && !customValid) {
      setError(`自定义门槛须为 0 至 ${stats.requiredMaxStars} 之间的整数。`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await updateChapterProgression(chapter.id, targetThreshold);
      toast.add({
        title:
          targetThreshold === null
            ? `已恢复标准门槛（默认 ${stats.defaultThreshold}★）`
            : `章节测验门槛已保存为 ${targetThreshold}★`,
        type: "success",
      });
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        role="region"
        aria-label="章节星级门槛"
        data-warn={savedOutOfRange || undefined}
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm data-[warn]:border-amber-300 data-[warn]:bg-amber-50/60 dark:data-[warn]:border-amber-700/60 dark:data-[warn]:bg-amber-950/20"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Star className="size-4 text-amber-500" aria-hidden="true" />
          <span>测验门槛</span>
          {stats.K === 0 && !savedOutOfRange ? (
            <span className="font-normal text-muted-foreground">无必做计星</span>
          ) : (
            <>
              <span className="font-mono tabular-nums">
                {effectiveSaved}/{stats.requiredMaxStars}★
              </span>
              <Badge variant="outline" className="font-normal">
                {presetLabels[savedPreset]}
              </Badge>
            </>
          )}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          必做 {stats.K} · 选做 {stats.optionalCount} ·{" "}
          <span className="whitespace-nowrap">测验 {stats.assessmentCount}</span>
        </span>
        {stats.assessmentCount === 0 && (
          <span className="text-xs text-muted-foreground">
            本章暂无测验，门槛暂不生效
          </span>
        )}
        {savedOutOfRange && (
          <Badge variant="destructive">已保存门槛超出满星上限，请重新设置</Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" size="xs" variant="outline" onClick={openDialog}>
            <SlidersHorizontal />
            调整门槛
          </Button>
          <StarRulesPopover />
        </div>
      </div>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>章节测验门槛</DialogTitle>
            <DialogDescription>
              第 {chapterNumber} 章学生累计星数达到门槛后解锁本章测验。必做 {stats.K} 项，满{" "}
              {stats.requiredMaxStars}★；选做任务的星星可补位。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4" inert={busy}>
            <ErrorNotice message={error} />
            {savedOutOfRange && (
              <p
                role="status"
                className="rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
              >
                当前已保存的测验门槛（{savedThreshold}★）超出本章必做满星上限（
                {stats.requiredMaxStars}★），请重新选择档位并保存。
              </p>
            )}
            <fieldset className="mode-options">
              <legend className="sr-only">测验门槛档位</legend>
              <div className="mode-choices">
                {presets.map((item) => {
                  const checked = preset === item.key;
                  const disabled = busy || Boolean(item.disabled);
                  return (
                    <label
                      key={item.key}
                      className={disabled ? "cursor-not-allowed opacity-50" : undefined}
                    >
                      <input
                        type="radio"
                        name="threshold-preset"
                        className="mr-3 shrink-0"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => selectPreset(item.key)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <strong className="font-medium text-foreground">{item.label}</strong>
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {item.detail}
                          </span>
                        </span>
                        <small>{item.description}</small>
                        {item.key === "custom" && checked && (
                          <span className="mt-2 flex items-center gap-1.5">
                            <Input
                              type="number"
                              aria-label="自定义门槛星数"
                              className="h-8 w-20 font-mono text-sm tabular-nums"
                              min={0}
                              max={stats.requiredMaxStars}
                              step={1}
                              disabled={busy}
                              value={customValue}
                              onChange={(e) => {
                                setCustomValue(e.target.value);
                                setError("");
                              }}
                            />
                            <span className="text-xs text-muted-foreground tabular-nums">
                              / {stats.requiredMaxStars}★
                            </span>
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {preset === "custom" && !customValid && (
              <p className="text-xs text-destructive">
                请输入 0 至 {stats.requiredMaxStars} 之间的整数。
              </p>
            )}

            <Collapsible
              open={rulesOpen}
              onOpenChange={setRulesOpen}
              className="rounded-lg border bg-muted/20"
            >
              <CollapsibleTrigger
                type="button"
                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                <span>查看计星规则</span>
                <ChevronDown
                  className={`size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${
                    rulesOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="border-t px-3 py-2.5">
                  <StarRulesContent compact />
                </div>
              </CollapsibleContent>
            </Collapsible>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                disabled={busy || !isDirty || (preset === "custom" && !customValid)}
              >
                <Save />
                {busy ? "保存中…" : "保存门槛"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
