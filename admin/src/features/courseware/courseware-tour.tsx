import { useMemo } from "react";
import { Check, Headphones, Sparkles } from "lucide-react";
import { PageTourDialog, type TourStep } from "@/components/page-tour-dialog";

export type CoursewareTourTarget = "source" | "script" | "voice" | "inserted";

function SourceScene() {
  return (
    <div className="flex w-full max-w-md items-center justify-center gap-3" aria-hidden="true">
      <div className="tour-pop flex w-40 flex-col gap-2 rounded-xl border bg-background p-3 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            第 2 页 PPT
          </span>
          <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            <Sparkles size={10} /> 一键梳理
          </span>
        </div>
        <div className="space-y-1.5 rounded-md border bg-muted/35 p-2">
          <div className="h-2 w-20 rounded-full bg-foreground/20" />
          <div className="h-1.5 w-full rounded-full bg-muted-foreground/25" />
          <div className="h-1.5 w-4/5 rounded-full bg-muted-foreground/20" />
        </div>
      </div>

      <svg width="26" height="20" viewBox="0 0 26 20" fill="none" className="tour-pop-1 shrink-0 text-muted-foreground">
        <path
          d="M2 10h20m0 0-5-5m5 5-5 5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <div className="tour-float tour-pop-2 flex w-44 flex-col gap-2 rounded-xl border border-primary/25 bg-background p-3 shadow-sm">
        <div className="flex items-center justify-between text-[11px] font-medium">
          <span>整理稿正文</span>
          <kbd className="tour-pulse rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
            Ctrl+S
          </kbd>
        </div>
        <div className="space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-emerald-600/35" />
          <div className="h-1.5 w-5/6 rounded-full bg-emerald-600/25" />
          <div className="h-1.5 w-2/3 rounded-full bg-emerald-600/20" />
        </div>
        <div className="flex items-center gap-1 text-[10px] text-emerald-700">
          <Check size={11} /> 已保存整理稿
        </div>
      </div>
    </div>
  );
}

function ScriptReviewScene() {
  return (
    <div className="flex w-full max-w-md flex-col items-center gap-2.5" aria-hidden="true">
      <div className="tour-pop flex w-full items-center justify-between rounded-xl border bg-background px-3.5 py-2.5 shadow-xs">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <span className="size-2 rounded-full bg-emerald-500" />
            第 2 页口播讲解稿
          </div>
          <div className="h-1.5 w-52 rounded-full bg-muted-foreground/25" />
          <div className="h-1.5 w-40 rounded-full bg-muted-foreground/20" />
        </div>
        <span className="tour-pop-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
          <Check size={12} /> 已接受
        </span>
      </div>

      <div className="tour-pop-2 flex items-center gap-2">
        <span className="rounded-lg border bg-background px-2.5 py-1 text-[11px] text-muted-foreground shadow-2xs">
          单页微调并接受
        </span>
        <span className="text-xs text-muted-foreground">或</span>
        <span className="tour-float rounded-lg bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground shadow-xs">
          一键接受全部草稿
        </span>
      </div>
    </div>
  );
}

function VoiceSynthesisScene() {
  return (
    <div className="flex w-full max-w-md items-center justify-center gap-3.5" aria-hidden="true">
      <div className="tour-pop flex flex-col gap-1.5 rounded-xl border bg-background px-3.5 py-3 shadow-xs">
        <span className="text-[10px] font-medium text-muted-foreground">配音与风格设置</span>
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <span className="rounded-md bg-muted px-2 py-0.5">默认音色</span>
          <span className="rounded-md bg-muted px-2 py-0.5">1.0x</span>
        </div>
        <span className="text-[10px] text-muted-foreground">自然授课 · 语气可调</span>
      </div>

      <div className="tour-float tour-pop-1 flex flex-col items-center gap-2 rounded-xl border border-primary/25 bg-background px-4 py-3 shadow-sm">
        <div className="flex h-8 items-end gap-1">
          {[0, 140, 260, 80, 220, 340, 120].map((delay, idx) => (
            <span
              key={idx}
              style={{ animationDelay: `${delay}ms` }}
              className="tour-wave-bar h-7 w-1.5 rounded-full bg-primary/80"
            />
          ))}
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground">
          <Headphones size={12} /> 试听配音效果
        </span>
      </div>
    </div>
  );
}

function InsertedPagesScene() {
  return (
    <div className="flex w-full max-w-md items-center justify-center gap-3.5" aria-hidden="true">
      <div className="tour-pop flex w-44 flex-col gap-1.5 rounded-xl border bg-background p-2.5 shadow-xs">
        <div className="flex items-center justify-between rounded bg-muted/50 px-2 py-1 text-[11px]">
          <span>第 2 页 · 变量概念</span>
          <span className="text-[10px] text-muted-foreground">PPT</span>
        </div>
        <div className="tour-slide-insert flex items-center justify-between rounded-md border border-primary/40 bg-primary/8 px-2 py-1.5 text-[11px] font-medium text-primary">
          <span>＋ 随堂练习页</span>
          <span className="rounded bg-primary/15 px-1 text-[10px]">助升 3★</span>
        </div>
        <div className="flex items-center justify-between rounded bg-muted/50 px-2 py-1 text-[11px]">
          <span>第 3 页 · 命名规则</span>
          <span className="text-[10px] text-muted-foreground">PPT</span>
        </div>
      </div>

      <div className="tour-float tour-pop-2 flex w-44 flex-col gap-2 rounded-xl border bg-background p-3 shadow-sm">
        <div className="flex items-center justify-between text-[11px] font-medium">
          <span>高频易错点</span>
          <span className="text-[10px] text-destructive">首错 42%</span>
        </div>
        <div className="space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="tour-bar-grow h-full w-3/4 origin-left rounded-full bg-destructive/75" />
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              style={{ animationDelay: "120ms" }}
              className="tour-bar-grow h-full w-2/5 origin-left rounded-full bg-amber-500/80"
            />
          </div>
        </div>
        <span className="text-[10px] font-medium text-primary">点击页码 → 定位第 2 页 PPT</span>
      </div>
    </div>
  );
}

export function CoursewareTourDialog({
  open,
  onOpenChange,
  onNavigateStep,
  initialStep = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigateStep?: (target: CoursewareTourTarget) => void;
  initialStep?: number;
}) {
  const steps: TourStep[] = useMemo(
    () => [
      {
        id: "source",
        badge: "步骤 1 · 原文整理",
        title: "整理原文",
        summary:
          "在「原文整理」标签选中幻灯片，点击「一键梳理文本」自动整理全册原文与知识点，也可在右侧直接手改整理稿并按 Ctrl+S 保存。",
        highlights: [
          "支持鼠标滚轮、方向键与页码输入框快速翻页",
          "左侧目录支持按快捷键 [ 平滑收起与展开",
        ],
        actionLabel: "前往这一步",
        onAction: onNavigateStep ? () => onNavigateStep("source") : undefined,
        scene: <SourceScene />,
      },
      {
        id: "script",
        badge: "步骤 2 · 审校讲稿",
        title: "审校与接受讲稿",
        summary:
          "切到「口播与配音」检查或微调逐页讲稿；确认无误后可点击「一键接受全部草稿」，或使用「接受并下一页」快速逐页通过。",
        highlights: [
          "只有教师接受后的讲稿才会开放给学生端与配音合成",
          "可导出整理稿或口播讲稿的 Word / Markdown 文档",
        ],
        actionLabel: "前往这一步",
        onAction: onNavigateStep ? () => onNavigateStep("script") : undefined,
        scene: <ScriptReviewScene />,
      },
      {
        id: "voice",
        badge: "步骤 3 · 合成试听",
        title: "选音色、配音与试听",
        summary:
          "展开配音与风格设置即可切换个人或系统音色、朗读语气与语速；点击「生成全文配音」后，可在右上角点击「试听配音」实时检验效果。",
        highlights: [
          "配音与风格设置默认收起为一行摘要，留出更大编辑舞台",
          "后台合成期间可继续编辑其他课件，随时在「制作任务」查看进度",
        ],
        actionLabel: "前往这一步",
        onAction: onNavigateStep ? () => onNavigateStep("voice") : undefined,
        scene: <VoiceSynthesisScene />,
      },
      {
        id: "inserted",
        badge: "步骤 4 · 活态教材",
        title: "随堂练习插页编排",
        summary:
          "在「随堂练习」点击「按知识点一键推荐插页」或经 AI 生成审核后插入随堂检验题；学生的随堂与全课错题可在左侧「学情统计 → 错题与薄弱点」统一分析并一键回溯 PPT 原页。",
        highlights: [
          "随堂练习不拦截学生翻页，全部答对即可助力本课件获得 3★",
          "左侧幻灯片页码栏可直接展示随堂练习页，再次点击或双击前往编辑",
        ],
        actionLabel: "前往这一步",
        onAction: onNavigateStep ? () => onNavigateStep("inserted") : undefined,
        scene: <InsertedPagesScene />,
      },
    ],
    [onNavigateStep],
  );

  return (
    <PageTourDialog
      open={open}
      onOpenChange={onOpenChange}
      title="课件工作台使用教程"
      subtitle="四步完成课件梳理、讲稿审校、语音合成与随堂练习插页编排"
      steps={steps}
      initialStep={initialStep}
    />
  );
}
