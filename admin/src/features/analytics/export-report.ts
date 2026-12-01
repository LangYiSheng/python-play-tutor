import { download, errorMessage, fileBlob } from "@/lib/api";
import { toast } from "@/components/ui/toast";

export type ActivityReportExportKind = "grades" | "details";
export type ActivityReportExportFormat = "xlsx" | "csv";
export type ActivityReportDetailsView = "matrix" | "summary";

export interface ExportActivityReportOptions {
  classroomId: number;
  classroomName?: string;
  archived?: boolean;
  kind: ActivityReportExportKind;
  fmt: ActivityReportExportFormat;
  view?: ActivityReportDetailsView;
}

function formatLocalDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function sanitizeFileSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "classroom";
}

export function buildActivityReportFilename({
  classroomId,
  classroomName,
  archived,
  kind,
  fmt,
  view,
}: ExportActivityReportOptions): string {
  const prefix =
    kind === "grades"
      ? fmt === "xlsx"
        ? "成绩表"
        : "成绩单"
      : fmt === "xlsx"
        ? "任务点明细表"
        : view === "summary"
          ? "任务点汇总"
          : "学生任务矩阵";
  const safeClass = sanitizeFileSegment(classroomName ?? `class-${classroomId}`);
  const archiveSuffix = archived ? "-已归档" : "";
  const stamp = formatLocalDate();
  return `${prefix}-${safeClass}${archiveSuffix}-${stamp}.${fmt}`;
}

export function buildActivityReportExportPath({
  classroomId,
  kind,
  fmt,
  view,
}: Pick<ExportActivityReportOptions, "classroomId" | "kind" | "fmt" | "view">): string {
  const params = new URLSearchParams({ kind, fmt });
  if (kind === "details" && fmt === "csv" && view) {
    params.set("view", view);
  }
  return `/teacher/classrooms/${classroomId}/activity-report/export?${params.toString()}`;
}

export async function exportActivityReport(
  options: ExportActivityReportOptions,
): Promise<boolean> {
  const path = buildActivityReportExportPath(options);
  const filename = buildActivityReportFilename(options);
  try {
    const blob = await fileBlob(path);
    download(blob, filename);
    toast.add({
      type: "success",
      title: "导出成功",
      description: `已开始下载 ${filename}`,
    });
    return true;
  } catch (err) {
    toast.add({
      type: "error",
      title: "导出失败",
      description: errorMessage(err),
    });
    return false;
  }
}
