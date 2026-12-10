export function materialKindLabel(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (normalized === "presentation") return "PPT";
  if (normalized === "pdf") return "PDF";
  if (normalized === "video") return "视频";
  if (normalized === "markdown" || normalized === "text") return "文本";
  return normalized ? normalized.toUpperCase() : "";
}

export function materialStatusLabel(status: string): string {
  if (status === "ready") return "可用";
  if (status === "failed") return "转换失败";
  if (status === "missing") return "文件缺失";
  if (status === "queued") return "排队中";
  if (status === "processing") return "处理中";
  return status;
}
