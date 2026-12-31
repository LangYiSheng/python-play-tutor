import { useEffect, useMemo, useState } from "react";
import { cn } from "cn";
import { ChevronDown, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDraft } from "@/lib/drafts";
import { narrationApi, type CalibrationReport } from "./api";
import type { useNarrationReview } from "./use-review";

function parseTags(raw: string): string[] {
  return raw
    .split(/[、,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function calibrationKindLabel(kind: string): string {
  if (kind === "ocr") return "原文可疑";
  if (kind === "order") return "页内顺序";
  if (kind === "tag") return "标签";
  return "连贯性";
}

function isAsciiIdentifierChar(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9_]$/.test(ch));
}

export interface DiffHighlightSegment {
  contextPrefix: string;
  removed: string;
  added: string;
  contextSuffix: string;
  truncated: boolean;
}

/**
 * Compute a concise word/phrase-level diff by isolating the longest common
 * prefix and suffix (snapping ASCII identifier boundaries) and trimming long
 * surrounding context so calibration fixes never render full-paragraph red
 * strikethroughs.
 */
export function diffHighlight(
  before: string,
  after: string,
  contextChars = 16,
): DiffHighlightSegment {
  const bChars = Array.from(before);
  const aChars = Array.from(after);
  const minLen = Math.min(bChars.length, aChars.length);

  let prefixLen = 0;
  while (prefixLen < minLen && bChars[prefixLen] === aChars[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    bChars[bChars.length - 1 - suffixLen] === aChars[aChars.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  // Keep ASCII identifiers whole (e.g. `prin` -> `print` instead of empty -> `t`).
  let wordBacktrack = 0;
  while (
    prefixLen > 0 &&
    wordBacktrack < 24 &&
    (isAsciiIdentifierChar(bChars[prefixLen - 1]) ||
      isAsciiIdentifierChar(bChars[prefixLen]) ||
      isAsciiIdentifierChar(aChars[prefixLen])) &&
    isAsciiIdentifierChar(bChars[prefixLen - 1])
  ) {
    prefixLen -= 1;
    wordBacktrack += 1;
  }

  let wordForward = 0;
  while (
    suffixLen > 0 &&
    wordForward < 24 &&
    isAsciiIdentifierChar(bChars[bChars.length - suffixLen]) &&
    (isAsciiIdentifierChar(bChars[bChars.length - suffixLen - 1]) ||
      isAsciiIdentifierChar(aChars[aChars.length - suffixLen - 1]))
  ) {
    suffixLen -= 1;
    wordForward += 1;
  }

  // If CJK single-char replacement leaves a 1-char diff right next to CJK context,
  // keep exact changed characters while surrounding context gives clear reading cues.
  const fullPrefix = bChars.slice(0, prefixLen);
  const fullSuffix = suffixLen > 0 ? bChars.slice(bChars.length - suffixLen) : [];
  const removed = bChars.slice(prefixLen, bChars.length - suffixLen).join("");
  const added = aChars.slice(prefixLen, aChars.length - suffixLen).join("");

  let truncated = false;
  let contextPrefix = fullPrefix.join("");
  if (fullPrefix.length > contextChars) {
    contextPrefix = `…${fullPrefix.slice(-contextChars).join("")}`;
    truncated = true;
  }

  let contextSuffix = fullSuffix.join("");
  if (fullSuffix.length > contextChars) {
    contextSuffix = `${fullSuffix.slice(0, contextChars).join("")}…`;
    truncated = true;
  }

  return {
    contextPrefix,
    removed,
    added,
    contextSuffix,
    truncated,
  };
}

type SourceSubTab = "digest" | "calibration";

export interface FocusSourcePanelProps {
  review: ReturnType<typeof useNarrationReview>;
  report: CalibrationReport | null;
  courseId: number;
  materialId: number;
  onSelectPage: (pageNo: number) => void;
}

export function FocusSourcePanel({
  review,
  report,
  courseId,
  materialId,
  onSelectPage,
}: FocusSourcePanelProps) {
  const { page, busy, run } = review;
  const digest = page?.digest ?? null;

  const savedTitle = digest?.title ?? page?.title ?? "";
  const savedTopic = digest?.topic ?? "";
  const savedTags = (digest?.tags ?? []).join("、");
  const savedText = digest?.text ?? "";

  const [subTab, setSubTab] = useState<SourceSubTab>("digest");
  const [title, setTitle] = useState(savedTitle);
  const [topic, setTopic] = useState(savedTopic);
  const [tagsText, setTagsText] = useState(savedTags);
  const [text, setText] = useState(savedText);
  const [metaOpen, setMetaOpen] = useState(false);
  const [rawTextOpen, setRawTextOpen] = useState(false);
  const [otherPagesOpen, setOtherPagesOpen] = useState(false);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);
  const [expandedFixMap, setExpandedFixMap] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setTitle(savedTitle);
    setTopic(savedTopic);
    setTagsText(savedTags);
    setText(savedText);
    setExpandedFixMap({});
  }, [page?.page_no, savedTitle, savedTopic, savedTags, savedText]);

  const dirty =
    title !== savedTitle ||
    topic !== savedTopic ||
    tagsText !== savedTags ||
    text !== savedText;
  useDraft(dirty);

  const parsedTags = useMemo(() => parseTags(tagsText), [tagsText]);

  if (!page) return null;

  const allFixes = report?.fixes ?? [];
  const allIssues = report?.issues ?? [];
  const pageFixes = allFixes.filter((f) => f.page_no === page.page_no);
  const pageIssues = allIssues.filter((i) => i.page_no === page.page_no);
  const pageCalibrationCount = pageFixes.length + pageIssues.length;

  const otherCalPages = Array.from(
    new Set([...allFixes.map((f) => f.page_no), ...allIssues.map((i) => i.page_no)]),
  )
    .filter((p) => p !== page.page_no)
    .sort((a, b) => a - b);

  const usage = report?.usage;
  const totalCacheTokens =
    (usage?.cache_hit_tokens ?? 0) + (usage?.cache_miss_tokens ?? 0);
  const cacheRate =
    totalCacheTokens > 0
      ? Math.round(((usage?.cache_hit_tokens ?? 0) / totalCacheTokens) * 100)
      : null;

  async function saveDigest() {
    if (!page || !text.trim() || busy) return;
    await run(
      "save-content",
      () =>
        narrationApi.saveContent(courseId, materialId, page.page_no, {
          title: title.trim(),
          topic: topic.trim(),
          tags: parseTags(tagsText),
          text: text.trim(),
        }),
      "整理稿已保存",
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 text-xs"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (dirty && text.trim()) void saveDigest();
        }
      }}
    >
      {/* 顶部清爽二级切换条：整理稿 | 校准与原文 */}
      <div
        role="group"
        aria-label="原文面板视图切换"
        className="grid h-8 shrink-0 grid-cols-2 rounded-lg border border-border/80 bg-muted/45 p-0.5"
      >
        <button
          type="button"
          aria-pressed={subTab === "digest"}
          onClick={() => setSubTab("digest")}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
            subTab === "digest"
              ? "bg-background font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
              : "font-medium text-muted-foreground hover:text-foreground",
          )}
        >
          <span>整理稿</span>
          {dirty && (
            <span
              className="size-1.5 rounded-full bg-amber-500"
              title="整理稿有未保存修改"
              aria-hidden="true"
            />
          )}
        </button>

        <button
          type="button"
          aria-pressed={subTab === "calibration"}
          onClick={() => setSubTab("calibration")}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
            subTab === "calibration"
              ? "bg-background font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
              : "font-medium text-muted-foreground hover:text-foreground",
          )}
        >
          <span>校准与原文</span>
          {pageCalibrationCount > 0 && (
            <span
              className={cn(
                "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
                pageIssues.length > 0
                  ? "bg-amber-500/20 text-amber-800 dark:text-amber-200"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {pageCalibrationCount}
            </span>
          )}
        </button>
      </div>

      {subTab === "digest" ? (
        <div className="flex min-h-0 flex-1 flex-col justify-between gap-2.5">
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            {/* 紧凑页面标题 */}
            <div className="shrink-0 space-y-1">
              <Label
                htmlFor="focus-src-title"
                className="text-[11.5px] font-medium text-muted-foreground"
              >
                第 {page.page_no} 页标题
              </Label>
              <Input
                id="focus-src-title"
                className="h-7.5 bg-background text-xs"
                value={title}
                maxLength={80}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            {/* 可折叠轻量的「核心要点与标签」 */}
            <Collapsible
              open={metaOpen}
              onOpenChange={setMetaOpen}
              className="shrink-0 rounded-lg border border-border/75 bg-muted/20"
            >
              <CollapsibleTrigger
                type="button"
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11.5px] transition-colors hover:text-foreground"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="shrink-0 font-medium text-muted-foreground">
                    核心要点与标签
                  </span>
                  {!metaOpen && parsedTags.length > 0 ? (
                    <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                      {parsedTags.slice(0, 3).map((tag, idx) => (
                        <span
                          key={`${tag}-${idx}`}
                          className="inline-flex h-4.5 shrink-0 items-center rounded-full border border-border/80 bg-background px-2 text-[10.5px] text-foreground/80"
                        >
                          {tag}
                        </span>
                      ))}
                      {parsedTags.length > 3 && (
                        <span className="text-[10.5px] text-muted-foreground tabular-nums">
                          +{parsedTags.length - 3}
                        </span>
                      )}
                    </div>
                  ) : !metaOpen && topic.trim() ? (
                    <span className="truncate text-[11px] text-muted-foreground/80">
                      · {topic.trim()}
                    </span>
                  ) : null}
                </div>
                <ChevronDown
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
                    metaOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </CollapsibleTrigger>

              <CollapsibleContent className="space-y-2 border-t border-border/60 px-2.5 py-2">
                <div className="space-y-1">
                  <Label
                    htmlFor="focus-src-topic"
                    className="text-[11.5px] text-muted-foreground"
                  >
                    核心要点
                  </Label>
                  <Textarea
                    id="focus-src-topic"
                    rows={2}
                    className="min-h-[3.25rem] resize-none bg-background text-xs leading-relaxed"
                    value={topic}
                    maxLength={200}
                    placeholder="一句话概括本页重点"
                    onChange={(e) => setTopic(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <Label
                    htmlFor="focus-src-tags"
                    className="text-[11.5px] text-muted-foreground"
                  >
                    标签（顿号或逗号分隔）
                  </Label>
                  <Input
                    id="focus-src-tags"
                    className="h-7 bg-background text-xs"
                    value={tagsText}
                    placeholder="例如：变量、数据类型"
                    onChange={(e) => setTagsText(e.target.value)}
                  />
                  {parsedTags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {parsedTags.map((tag, idx) => (
                        <span
                          key={`${tag}-${idx}`}
                          className="inline-flex h-5 items-center rounded-full border border-border/80 bg-background px-2 text-[10.5px] text-foreground/80"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* 整理稿正文（主角，自然舒展呼吸空间） */}
            <div className="flex min-h-0 flex-1 flex-col gap-1">
              <div className="flex shrink-0 items-center justify-between">
                <Label
                  htmlFor="focus-src-text"
                  className="text-[11.5px] font-medium text-foreground"
                >
                  整理稿正文
                </Label>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {text.trim().length} 字
                </span>
              </div>
              <Textarea
                id="focus-src-text"
                className="min-h-[190px] flex-1 resize-none rounded-lg border-border/85 bg-background px-3 py-2.5 text-[13px] leading-relaxed focus-visible:border-foreground/65"
                value={text}
                maxLength={12000}
                placeholder="可点上方「梳理」自动整理，也可直接编辑（Ctrl+S 保存）"
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          </div>

          {/* 底部：仅在 dirty 时显现炭黑保存与还原，无改动时仅极轻提示 */}
          <div className="shrink-0 pt-0.5">
            {dirty ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={Boolean(busy) || !text.trim()}
                    onClick={() => void saveDigest()}
                  >
                    <Save /> {busy === "save-content" ? "保存中…" : "保存整理稿"}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setTitle(savedTitle);
                      setTopic(savedTopic);
                      setTagsText(savedTags);
                      setText(savedText);
                    }}
                  >
                    <RotateCcw /> 还原
                  </Button>
                </div>
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  保存后将提醒复审讲稿
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground/85">
                修改整理稿后将同步提醒复审本页讲稿
              </p>
            )}
          </div>
        </div>
      ) : (
        /* 「校准与原文」子视图：单层自然滚动，无任何嵌套滚动盒 */
        <div className="space-y-3">
          {/* 本页校准 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-foreground">
                第 {page.page_no} 页校准记录
              </span>
              {pageCalibrationCount > 0 && (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  自动修正 {pageFixes.length} · 待核对 {pageIssues.length}
                </span>
              )}
            </div>

            {pageCalibrationCount === 0 ? (
              <div className="rounded-lg border border-border/75 bg-muted/15 px-3 py-3 text-muted-foreground">
                本页没有校准记录。
              </div>
            ) : (
              <div className="space-y-2">
                {/* 词级精准 Diff 呈现自动修正 */}
                {pageFixes.map((fix, idx) => {
                  const diff = diffHighlight(fix.before, fix.after);
                  const isExpanded = Boolean(expandedFixMap[idx]);

                  return (
                    <div
                      key={`fix-${idx}`}
                      data-testid={`calibration-fix-card-${idx}`}
                      className="space-y-2 rounded-lg border border-border/80 bg-muted/15 p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex h-4.5 items-center rounded bg-muted px-1.5 text-[10.5px] font-medium text-foreground/80">
                            自动修正
                          </span>
                          <span className="font-medium text-foreground">
                            {fix.reason}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFixMap((prev) => ({
                              ...prev,
                              [idx]: !prev[idx],
                            }))
                          }
                          className="shrink-0 text-[11px] font-medium text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                        >
                          {isExpanded ? "收起完整对比" : "展开完整对比"}
                        </button>
                      </div>

                      <div
                        data-testid={`calibration-fix-diff-${idx}`}
                        className="rounded-md border border-border/70 bg-background px-2.5 py-2 text-xs leading-relaxed break-words"
                      >
                        {diff.contextPrefix && (
                          <span className="text-muted-foreground">
                            {diff.contextPrefix}
                          </span>
                        )}
                        {diff.removed ? (
                          <del className="mx-0.5 rounded bg-rose-500/10 px-1 py-0.5 text-rose-700 line-through decoration-rose-500/70 dark:text-rose-300">
                            {diff.removed}
                          </del>
                        ) : null}
                        <span className="mx-1 text-muted-foreground">→</span>
                        {diff.added ? (
                          <strong className="mx-0.5 rounded bg-foreground/[0.08] px-1 py-0.5 font-semibold text-foreground">
                            {diff.added}
                          </strong>
                        ) : (
                          <span className="text-muted-foreground">（已移除）</span>
                        )}
                        {diff.contextSuffix && (
                          <span className="text-muted-foreground">
                            {diff.contextSuffix}
                          </span>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="space-y-1.5 rounded-md border border-border/65 bg-muted/25 p-2 text-[11.5px] leading-relaxed">
                          <div>
                            <span className="font-medium text-muted-foreground">
                              修正前：
                            </span>
                            <span className="text-foreground/80 break-words">
                              {fix.before}
                            </span>
                          </div>
                          <div>
                            <span className="font-medium text-muted-foreground">
                              修正后：
                            </span>
                            <span className="text-foreground break-words">
                              {fix.after}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* 待核对问题：温和暖琥珀左细线 + 类别标签 + 说明 */}
                {pageIssues.map((issue, idx) => (
                  <div
                    key={`issue-${idx}`}
                    data-testid={`calibration-issue-card-${idx}`}
                    className="space-y-1 rounded-lg border border-border/80 border-l-[3px] border-l-amber-500 bg-amber-50/35 px-3 py-2.5 leading-relaxed dark:bg-amber-950/20"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-4.5 items-center rounded border border-amber-300/80 bg-amber-100/70 px-1.5 text-[10.5px] font-semibold text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/40 dark:text-amber-200">
                        {calibrationKindLabel(issue.kind)}
                      </span>
                      <span className="text-[11px] font-medium text-amber-900/85 dark:text-amber-200/85">
                        待核对
                      </span>
                    </div>
                    <p className="text-foreground/90">{issue.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 其他有校准记录的页面（紧凑折叠/横向导航条，绝不铺满底部） */}
          {otherCalPages.length > 0 && (
            <Collapsible
              open={otherPagesOpen || otherCalPages.length <= 8}
              onOpenChange={setOtherPagesOpen}
              className="rounded-lg border border-border/75 bg-muted/20 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  其他有校准记录的页面（{otherCalPages.length} 页）
                </span>
                {otherCalPages.length > 8 && (
                  <CollapsibleTrigger
                    type="button"
                    className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    <span>{otherPagesOpen ? "收起" : "展开全部"}</span>
                    <ChevronDown
                      className={cn(
                        "size-3 transition-transform duration-150",
                        otherPagesOpen && "rotate-180",
                      )}
                    />
                  </CollapsibleTrigger>
                )}
              </div>

              {otherCalPages.length <= 8 ? (
                <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
                  {otherCalPages.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onSelectPage(p)}
                      className="inline-flex h-6 shrink-0 items-center rounded-md border border-border/80 bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:border-foreground hover:bg-muted/50 tabular-nums"
                    >
                      P{p}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  {!otherPagesOpen && (
                    <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
                      {otherCalPages.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => onSelectPage(p)}
                          className="inline-flex h-6 shrink-0 items-center rounded-md border border-border/80 bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:border-foreground hover:bg-muted/50 tabular-nums"
                        >
                          P{p}
                        </button>
                      ))}
                    </div>
                  )}
                  <CollapsibleContent className="mt-1.5 flex flex-wrap gap-1.5">
                    {otherCalPages.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => onSelectPage(p)}
                        className="inline-flex h-6 items-center rounded-md border border-border/80 bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:border-foreground hover:bg-muted/50 tabular-nums"
                      >
                        P{p}
                      </button>
                    ))}
                  </CollapsibleContent>
                </>
              )}
            </Collapsible>
          )}

          {/* 原始解析文本（只读 · N 字）：默认收起，点开无嵌套滚动条随面板单层自然滚动 */}
          <Collapsible
            open={rawTextOpen}
            onOpenChange={setRawTextOpen}
            className="rounded-lg border border-border/75 bg-muted/15"
          >
            <CollapsibleTrigger
              type="button"
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="tabular-nums">
                原始解析文本（只读 · {page.raw_text?.length ?? page.source_chars} 字）
              </span>
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                  rawTextOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </CollapsibleTrigger>
            <CollapsibleContent className="border-t border-border/65 px-3 py-2.5">
              <pre
                data-testid="focus-raw-source-pre"
                className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-foreground/85"
              >
                {(page.raw_text ?? page.source_text) ||
                  "（无文本层，内容在页面图像里）"}
              </pre>
            </CollapsibleContent>
          </Collapsible>

          {/* 全册校准统计与技术详情（默认折叠） */}
          {report && (
            <Collapsible
              open={techDetailsOpen}
              onOpenChange={setTechDetailsOpen}
              className="rounded-lg border border-border/70 bg-muted/10 px-3 py-2 text-[11px] text-muted-foreground"
            >
              <CollapsibleTrigger
                type="button"
                className="flex w-full items-center justify-between gap-1 text-left transition-colors hover:text-foreground"
              >
                <span className="tabular-nums">
                  技术详情 · 全册修正 {allFixes.length} 处 / 待核对{" "}
                  {allIssues.length} 处
                </span>
                <ChevronDown
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                    techDetailsOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-1.5 border-t border-border/60 pt-1.5 tabular-nums">
                <p>
                  校准窗口 {report.windows} 个
                  {cacheRate !== null ? ` · 缓存命中 ${cacheRate}%` : ""}
                  {totalCacheTokens > 0
                    ? `（${usage?.cache_hit_tokens ?? 0} / ${totalCacheTokens} tokens）`
                    : ""}
                </p>
                {report.reused && (
                  <p className="mt-0.5">整册输入未变，复用了上一次校准结果。</p>
                )}
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}
    </div>
  );
}
