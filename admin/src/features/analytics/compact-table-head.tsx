import type { ComponentProps } from "react";
import { cn } from "cn";
import { TableHead } from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function shortChapterLabel(chapter: string, chapterOrder?: number): string {
  if (
    typeof chapterOrder === "number" &&
    Number.isFinite(chapterOrder) &&
    chapterOrder > 0
  ) {
    return `第 ${chapterOrder} 章`;
  }
  const trimmed = chapter.trim();
  const zhMatch = trimmed.match(
    /^(第\s*[0-9一二三四五六七八九十百千两〇零]+\s*(?:单元|章|节|讲|课))/,
  );
  if (zhMatch) return zhMatch[1];
  const enMatch = trimmed.match(/^(Chapter\s+\d+)/i);
  if (enMatch) return enMatch[1];
  return trimmed;
}

export interface CompactTableHeadProps
  extends Omit<ComponentProps<typeof TableHead>, "title" | "onClick"> {
  chapter: string;
  chapterOrder?: number;
  title: string;
  meta?: string;
  onClick?: () => void;
}

export function CompactTableHead({
  chapter,
  chapterOrder,
  title,
  meta,
  onClick,
  className,
  ...props
}: CompactTableHeadProps) {
  const shortChapter = shortChapterLabel(chapter, chapterOrder);
  const fullLabel = chapter.trim() ? `${chapter.trim()} · ${title}` : title;
  const fallbackTitle = meta ? `${fullLabel}（${meta}）` : fullLabel;

  const content = (
    <>
      {shortChapter && (
        <span className="block truncate text-[11px] font-normal leading-tight text-muted-foreground">
          {shortChapter}
        </span>
      )}
      <span className="line-clamp-2 break-words text-[13px] font-medium leading-snug text-foreground">
        {title}
      </span>
    </>
  );

  return (
    <TableHead
      data-slot="compact-table-head"
      data-column-label={fullLabel}
      title={fallbackTitle}
      className={cn(
        "h-auto w-[156px] min-w-[128px] max-w-[168px] whitespace-normal align-top px-3 py-2",
        className,
      )}
      {...props}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            onClick ? (
              <button
                type="button"
                onClick={onClick}
                title={fallbackTitle}
                className="flex w-[132px] max-w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              />
            ) : (
              <div
                tabIndex={0}
                title={fallbackTitle}
                className="flex w-[132px] max-w-full min-w-0 flex-col gap-0.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            )
          }
        >
          {content}
        </TooltipTrigger>
        <TooltipContent className="max-w-[min(24rem,var(--available-width))] space-y-1">
          <p className="font-medium leading-snug break-words [overflow-wrap:anywhere]">{fullLabel}</p>
          {meta && <p className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{meta}</p>}
        </TooltipContent>
      </Tooltip>
    </TableHead>
  );
}
