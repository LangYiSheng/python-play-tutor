const CHAPTER_PREFIX_RE = /^\s*第\s*[0-9一二三四五六七八九十百零〇两]+\s*章/u;

/**
 * 判断章名是否已以「第 X 章」开头（支持阿拉伯数字与中文数字）。
 */
export function hasChapterPrefix(title: string | null | undefined): boolean {
  return CHAPTER_PREFIX_RE.test(title ?? "");
}

/** 用在左侧已单独展示章节编号的目录。 */
export function chapterName(title: string): string {
  return title.replace(CHAPTER_PREFIX_RE, "").replace(/^\s*[:：·-]?\s*/u, "") || title;
}

/**
 * 规范化章节展示标签：若章名已含「第 X 章」前缀，直接返回章名避免叠字；
 * 否则按指定分隔符前置「第 {chapterNumber} 章」。
 */
export function formatChapterLabel(
  title: string | null | undefined,
  chapterNumber: number | null | undefined,
  separator = " ",
): string {
  const clean = (title ?? "").trim();
  if (!clean) {
    return chapterNumber != null ? `第 ${chapterNumber} 章` : "";
  }
  if (chapterNumber == null || hasChapterPrefix(clean)) {
    return clean;
  }
  return `第 ${chapterNumber} 章${separator}${clean}`;
}
