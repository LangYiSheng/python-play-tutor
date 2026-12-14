import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { ChevronDown, FolderUp, Save, Sparkles, Upload, X } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { UploadPreview, type UploadPreviewSummary } from "./upload-preview";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Course } from "@/lib/types";
import type { useMaterialEditor } from "./use-editor";

export function MaterialDialog({
  editor,
  course,
  autoBatchMode = false,
}: {
  editor: ReturnType<typeof useMaterialEditor>;
  course: { data: Pick<Course, "chapters"> | null };
  autoBatchMode?: boolean;
}) {
  const {
    editing,
    open,
    setOpen,
    title,
    setTitle,
    chapterIds,
    setChapterIds,
    files,
    isBatchMode,
    selectFiles,
    error,
    busy,
    setDirty,
    save,
  } = editor;
  const [dragging, setDragging] = useState(false);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [previewSummary, setPreviewSummary] = useState<UploadPreviewSummary | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || files.length === 0) {
      setPreviewSummary(null);
    }
  }, [open, files]);

  const accept = ".pdf,.txt,.md,.ppt,.pptx,.mp4,.webm";
  const isAutoChapterUpload = !editing && chapterIds.length === 0;
  const showSingleTitleField =
    Boolean(editing) || (!isBatchMode && !(autoBatchMode && files.length === 0));
  const allPreviewSkipped = Boolean(
    previewSummary?.ready &&
      previewSummary.validCount === 0 &&
      previewSummary.skippedCount > 0,
  );
  const submitDisabledReason = busy
    ? ""
    : editing
      ? !title.trim()
        ? "请先填写资料名称"
        : ""
      : files.length === 0
        ? "请先选择需要上传的有效文件"
        : allPreviewSkipped
          ? "所选文件均不可导入，请重新选择有效文件"
          : showSingleTitleField && !title.trim()
            ? "请先填写资料名称"
            : "";
  const submitDisabled = busy || Boolean(submitDisabledReason);
  const chapters = course.data?.chapters ?? [];
  const dialogTitle = editing
    ? "编辑资料"
    : autoBatchMode
      ? "批量导入课件（自动识别章节）"
      : "上传资料";

  const chapterChecklist = (
    <>
      {chapters.length > 0 ? (
        <div className="check-list">
          {chapters.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={chapterIds.includes(c.id)}
                onChange={() =>
                  setChapterIds((v) =>
                    v.includes(c.id)
                      ? v.filter((id) => id !== c.id)
                      : [...v, c.id],
                  )
                }
              />
              {c.title}
            </label>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          当前课程还没有章节，导入后将按文件名自动新建对应章节。
        </p>
      )}
      {editing ? (
        <p className="hint">可调整归属章节，或取消全部勾选使其进入未归类资料。</p>
      ) : chapterIds.length > 0 ? (
        <p className="hint">已选 {chapterIds.length} 个章节，资料将直接归入所选章节（不新建章节）。</p>
      ) : (
        <p className="hint">
          未勾选指定章节时，系统将根据文件名自动识别并归入/新建对应章节（可在下方预览结果）。
        </p>
      )}
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
          setOpen(v);
          if (!v) setChaptersOpen(false);
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
        </DialogHeader>
        <form
          inert={busy}
          aria-busy={busy}
          onSubmit={save}
          onChange={() => setDirty(true)}
        >
          <ErrorNotice message={error} />

          {!editing && autoBatchMode && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground">
              <FolderUp className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-medium">
                  可一次多选或拖入整学期 PPT/PDF，系统将按文件名自动识别并创建章节
                </p>
                <p className="text-muted-foreground">
                  选好文件后可在下方实时预览每份课件归入或新建的章节，确认无误再开始入库。
                </p>
              </div>
            </div>
          )}

          {showSingleTitleField ? (
            <div className="field">
              <Label htmlFor="material-title">资料名称</Label>
              <Input
                id="material-title"
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
          ) : isBatchMode ? (
            <p className="mb-3 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              批量导入将自动以各课件文件名作为资料名称。
            </p>
          ) : null}

          <div className="field">
            <Label htmlFor="material-file">
              {editing ? "替换文件（可选）" : "文件（支持拖入或一次选择多个文件）"}
            </Label>
            <div
              className={cn(
                "rounded-lg border-2 border-dashed p-5 text-center transition-colors",
                dragging
                  ? "border-primary bg-primary/5"
                  : "border-input hover:bg-muted/20",
              )}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!dragging) setDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging(false);
                const dropped = Array.from(e.dataTransfer.files);
                if (dropped.length > 0) selectFiles(dropped);
              }}
            >
              <input
                ref={inputRef}
                id="material-file"
                type="file"
                multiple={!editing}
                required={!editing && files.length === 0}
                accept={accept}
                className="sr-only"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (picked.length > 0) selectFiles(picked);
                }}
              />
              <div className="flex flex-col items-center gap-2">
                {autoBatchMode && !editing ? (
                  <FolderUp size={20} className="text-primary" aria-hidden="true" />
                ) : (
                  <Upload size={18} className="text-muted-foreground" aria-hidden="true" />
                )}
                {files.length > 0 ? (
                  <p className="text-sm font-medium">
                    {files.length === 1
                      ? files[0].name
                      : `已选择 ${files.length} 个文件`}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {editing
                      ? "将新文件拖到此处，或点击下方选择文件"
                      : "将单个或多个文件拖到此处，或点击下方选择文件"}
                  </p>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => inputRef.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  {files.length > 0 ? "重新选择" : "选择文件"}
                </Button>
                <p className="text-xs text-muted-foreground">
                  {editing
                    ? "支持 .pdf / .ppt / .pptx / .txt / .md / .mp4 / .webm（需保持原资料类型）"
                    : "支持 .pdf / .ppt / .pptx / .txt / .md / .mp4 / .webm，可一次选择多个文件批量上传"}
                </p>
              </div>
            </div>
          </div>

          {!editing && autoBatchMode ? (
            <div className="field">
              <Collapsible
                open={chaptersOpen || chapterIds.length > 0}
                onOpenChange={setChaptersOpen}
                className="border-y py-2"
              >
                <CollapsibleTrigger
                  type="button"
                  className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-foreground transition-colors hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                    <span>
                      {chapterIds.length > 0
                        ? `已手动指定 ${chapterIds.length} 个章节`
                        : "关联章节（不选则自动按文件名分章）"}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
                      (chaptersOpen || chapterIds.length > 0) && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </CollapsibleTrigger>
                {isAutoChapterUpload && !chaptersOpen && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    未勾选指定章节时，系统将根据文件名自动识别并归入/新建对应章节（可在下方预览结果）。
                  </p>
                )}
                <CollapsibleContent className="pt-2.5">
                  <fieldset>{chapterChecklist}</fieldset>
                </CollapsibleContent>
              </Collapsible>
            </div>
          ) : (
            <fieldset className="field">
              <legend>
                {editing ? "关联章节" : "关联章节（不选则自动按文件名分章）"}
              </legend>
              {chapterChecklist}
            </fieldset>
          )}

          {!editing && files.length > 0 && open && (
            <UploadPreview
              courseId={editor.courseId}
              files={files}
              title={isBatchMode ? undefined : title}
              chapters={chapters.filter((ch) => chapterIds.includes(ch.id))}
              onSummaryChange={setPreviewSummary}
            />
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              <X aria-hidden="true" /> 取消
            </Button>
            <Button
              type="submit"
              disabled={submitDisabled}
              title={submitDisabledReason || undefined}
            >
              {editing ? <Save /> : autoBatchMode || isBatchMode ? <FolderUp /> : <Upload />}
              {busy
                ? "处理中…"
                : isBatchMode || (autoBatchMode && files.length !== 1)
                  ? "开始批量导入"
                  : "保存资料"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
