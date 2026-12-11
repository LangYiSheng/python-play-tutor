import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  Upload,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { api, errorMessage, token } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { downloadRosterTemplate } from "@/lib/roster-template";
import type { StudentPreview } from "@/lib/types";
import { cn } from "cn";

export interface DetectedRosterColumns {
  header_row: number;
  student_id_header: string;
  student_id_column: number;
  name_header: string;
  name_column: number;
}

export interface ImportPreviewResponse {
  students: StudentPreview[];
  detected_columns?: DetectedRosterColumns;
}

export interface ImportStudentsDialogProps {
  classroomId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isFileDrag(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types || types.length === 0) return true;
  return Array.from(types).includes("Files");
}

function actionBadgeProps(action: StudentPreview["action"]): {
  label: string;
  variant: "outline" | "secondary";
  className?: string;
} {
  if (action === "create") {
    return {
      label: "新建",
      variant: "outline",
      className:
        "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
    };
  }
  if (action === "bind") {
    return {
      label: "加入本班",
      variant: "outline",
      className:
        "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300",
    };
  }
  return {
    label: "已在本班",
    variant: "secondary",
  };
}

export function ImportStudentsDialog({
  classroomId,
  open,
  onOpenChange,
  onImported,
}: ImportStudentsDialogProps) {
  const base = `/teacher/classrooms/${classroomId}/students`;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const requestSeqRef = useRef(0);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StudentPreview[]>([]);
  const [detectedColumns, setDetectedColumns] =
    useState<DetectedRosterColumns | null>(null);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"idle" | "parsing" | "submitting">("idle");
  const [dragActive, setDragActive] = useState(false);

  const busy = phase !== "idle";
  useDraft(open && (busy || preview.length > 0));

  function resetState() {
    requestSeqRef.current += 1;
    dragDepthRef.current = 0;
    setSelectedFile(null);
    setPreview([]);
    setDetectedColumns(null);
    setError("");
    setPhase("idle");
    setDragActive(false);
  }

  useEffect(() => {
    resetState();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [open, classroomId]);

  function close() {
    if (busy) return;
    resetState();
    onOpenChange(false);
  }

  async function parseFile(file: File | undefined) {
    if (!file || busy) return;
    const seq = ++requestSeqRef.current;
    const captured = token();
    dragDepthRef.current = 0;
    setDragActive(false);
    setSelectedFile(file);
    setPreview([]);
    setDetectedColumns(null);
    setError("");
    setPhase("parsing");
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await api.upload<ImportPreviewResponse>(
        `${base}/import-preview`,
        form,
      );
      if (seq !== requestSeqRef.current || captured !== token()) return;
      if (!result.students.length) {
        setError("未解析到可导入的学生记录，请检查表格内容后重试。");
        return;
      }
      setPreview(result.students);
      setDetectedColumns(result.detected_columns ?? null);
    } catch (e) {
      if (seq !== requestSeqRef.current || captured !== token()) return;
      setError(errorMessage(e));
    } finally {
      if (seq === requestSeqRef.current) {
        setPhase("idle");
      }
    }
  }

  async function confirmImport(e: FormEvent) {
    e.preventDefault();
    if (busy || !preview.length) return;
    const seq = ++requestSeqRef.current;
    const captured = token();
    setPhase("submitting");
    setError("");
    try {
      const students = preview.map(({ student_id, name }) => ({
        student_id,
        name,
      }));
      const result = await api.post<{
        created: number;
        existing: number;
        bound: number;
      }>(base, { students });
      if (seq !== requestSeqRef.current || captured !== token()) return;
      toast.add({
        title: "名册已导入",
        description: `新建 ${result.created} 人，加入 ${result.bound} 人，${result.existing} 人已在本班。`,
        type: "success",
      });
      resetState();
      onOpenChange(false);
      onImported();
    } catch (e) {
      if (seq !== requestSeqRef.current || captured !== token()) return;
      setError(errorMessage(e));
      setPhase("idle");
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!dragActive) setDragActive(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (busy) return;
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      void parseFile(dropped);
    }
  }

  const createCount = preview.filter((s) => s.action === "create").length;
  const bindCount = preview.filter((s) => s.action === "bind").length;
  const existingCount = preview.filter((s) => s.action === "existing").length;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) close();
      }}
    >
      <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>导入学生</DialogTitle>
          <DialogDescription>
            已有账号按学号、姓名加入本班，沿用原密码。新账号以学号为初始密码，首次登录须修改。
          </DialogDescription>
        </DialogHeader>

        <form
          className="min-w-0 space-y-4"
          aria-busy={busy}
          onSubmit={confirmImport}
        >
          <label htmlFor="roster-file" className="sr-only">
            CSV 或 XLSX 文件
          </label>
          <input
            ref={fileInputRef}
            id="roster-file"
            type="file"
            accept=".csv,.xlsx"
            className="sr-only"
            tabIndex={-1}
            disabled={busy}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (picked) void parseFile(picked);
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/35 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <FileSpreadsheet
                className="size-4 shrink-0 text-emerald-800/80 dark:text-emerald-400/80"
                aria-hidden="true"
              />
              <span>支持 .xlsx / .csv 名册文件</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void downloadRosterTemplate("xlsx")}
              >
                <Download aria-hidden="true" />
                下载 Excel 模板
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void downloadRosterTemplate("csv")}
              >
                <Download aria-hidden="true" />
                下载 CSV 模板
              </Button>
            </div>
          </div>

          <ErrorNotice message={error} />

          {preview.length > 0 ? (
            <div className="min-w-0 space-y-3">
              <div
                data-testid="roster-selected-file"
                data-dragging={dragActive ? "true" : undefined}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={cn(
                  "flex flex-wrap items-center gap-3 rounded-xl border-[1.5px] border-dashed border-[rgba(32,44,35,0.2)] bg-[rgba(247,250,247,0.65)] px-3.5 py-2.5 transition-[border-color,background-color] duration-180 ease-out motion-reduce:transition-none",
                  "data-[dragging=true]:border-[#24663f] data-[dragging=true]:bg-[#eff7f1]",
                  "dark:border-border dark:bg-muted/25 dark:data-[dragging=true]:border-emerald-500/70 dark:data-[dragging=true]:bg-emerald-950/30",
                )}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#e6f2ea] text-[#24663f] dark:bg-emerald-950/60 dark:text-emerald-300">
                  <FileSpreadsheet className="size-4.5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate text-sm font-medium text-foreground"
                    title={selectedFile?.name}
                  >
                    {selectedFile?.name ?? "已上传名册"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {dragActive
                      ? "松开鼠标立即解析名册"
                      : [
                          selectedFile
                            ? formatFileSize(selectedFile.size)
                            : null,
                          `共解析 ${preview.length} 条`,
                          "支持直接拖入新文件替换",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  更换文件
                </Button>
              </div>

              {detectedColumns ? (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <CheckCircle2
                    className="mt-0.5 size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>
                    已识别第 {detectedColumns.header_row} 行表头：学号列「
                    {detectedColumns.student_id_header}」· 姓名列「
                    {detectedColumns.name_header}」
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  共 {preview.length} 人：将新建 {createCount} 人，加入已有账号{" "}
                  {bindCount} 人，已在本班 {existingCount} 人
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {createCount > 0 ? (
                    <Badge
                      variant="outline"
                      className="border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    >
                      新建 {createCount}
                    </Badge>
                  ) : null}
                  {bindCount > 0 ? (
                    <Badge
                      variant="outline"
                      className="border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                    >
                      加入本班 {bindCount}
                    </Badge>
                  ) : null}
                  {existingCount > 0 ? (
                    <Badge variant="secondary">已在本班 {existingCount}</Badge>
                  ) : null}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border [&>[data-slot=table-container]]:max-h-60 [&>[data-slot=table-container]]:overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-9 w-14 bg-muted px-3 first:pl-3.5">
                        序号
                      </TableHead>
                      <TableHead className="h-9 bg-muted px-3">学号</TableHead>
                      <TableHead className="h-9 bg-muted px-3">姓名</TableHead>
                      <TableHead className="h-9 bg-muted px-3 text-right last:pr-3.5">
                        处理状态
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.map((student, index) => {
                      const statusBadge = actionBadgeProps(student.action);
                      return (
                        <TableRow key={student.student_id}>
                          <TableCell className="px-3 py-2 text-xs text-muted-foreground tabular-nums first:pl-3.5">
                            {index + 1}
                          </TableCell>
                          <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                            {student.student_id}
                          </TableCell>
                          <TableCell className="max-w-[180px] truncate px-3 py-2 text-sm">
                            {student.name}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right last:pr-3.5">
                            <Badge
                              variant={statusBadge.variant}
                              className={statusBadge.className}
                            >
                              {statusBadge.label}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={busy ? -1 : 0}
              aria-label="将名册文件拖到此处，或点击选择文件"
              aria-disabled={busy || undefined}
              data-testid="roster-dropzone"
              data-dragging={dragActive ? "true" : undefined}
              onClick={() => {
                if (!busy) fileInputRef.current?.click();
              }}
              onKeyDown={(e) => {
                if (busy) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "group flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-[rgba(32,44,35,0.2)] bg-[rgba(247,250,247,0.65)] px-6 py-7 text-center transition-[border-color,background-color,transform] duration-180 ease-out",
                "hover:-translate-y-px hover:border-[#24663f] hover:bg-[#eff7f1]",
                "data-[dragging=true]:-translate-y-px data-[dragging=true]:border-[#24663f] data-[dragging=true]:bg-[#eff7f1]",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                "motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:data-[dragging=true]:translate-y-0",
                "dark:border-border dark:bg-muted/25 dark:hover:border-emerald-500/70 dark:hover:bg-emerald-950/30 dark:data-[dragging=true]:border-emerald-500/70 dark:data-[dragging=true]:bg-emerald-950/30",
                busy && "pointer-events-none cursor-wait opacity-85",
              )}
            >
              {phase === "parsing" ? (
                <>
                  <div className="flex size-10 items-center justify-center rounded-full bg-[#e6f2ea] text-[#24663f] dark:bg-emerald-950/60 dark:text-emerald-300">
                    <LoaderCircle
                      className="size-5 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-sm font-medium text-foreground">
                    正在解析 {selectedFile?.name ?? "名册文件"}…
                  </p>
                  <p className="text-xs text-muted-foreground">
                    正在识别表头并校验学号与姓名，请稍候
                  </p>
                </>
              ) : (
                <>
                  <div className="flex size-10 items-center justify-center rounded-full bg-[#e6f2ea] text-[#24663f] transition-colors duration-180 group-hover:bg-[#d8ecde] group-data-[dragging=true]:bg-[#d8ecde] motion-reduce:transition-none dark:bg-emerald-950/60 dark:text-emerald-300">
                    <Upload className="size-5" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium text-foreground">
                    {dragActive
                      ? "松开鼠标立即解析名册"
                      : "将 .xlsx / .csv 文件拖到此处，或点击选择文件"}
                  </p>
                  <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                    自动识别表头包含「学号」「姓名」的列（重复列取靠前者），学号须为文本格式；
                    <span className="whitespace-nowrap">最多 500 人</span>，
                    <span className="whitespace-nowrap">2 MB</span>。
                  </p>
                </>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              取消
            </Button>
            <Button type="submit" disabled={busy || !preview.length}>
              {phase === "submitting"
                ? "处理中…"
                : phase === "parsing"
                  ? "解析中…"
                  : "确认导入"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
