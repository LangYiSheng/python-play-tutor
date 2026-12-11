import { useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, BookOpen, LoaderCircle, Package, Plus, RefreshCw } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage, token } from "@/lib/api";
import {
  type AvailablePackages,
  createCourseFromPackage,
  requestId,
} from "@/lib/course-packages";
import { useResource } from "@/lib/use-resource";

export function CreateCourseDialog({
  teacherName = "",
  initialSource = "empty",
  initialPackageKey = "",
  onClose,
  onCreated,
  onOpenPackages,
}: {
  teacherName?: string;
  initialSource?: "empty" | "package";
  initialPackageKey?: string;
  onClose: () => void;
  onCreated: (course: { id: number; name: string }) => void;
  onOpenPackages?: () => void;
}) {
  const defaultTitle = teacherName.trim() ? `${teacherName.trim()}的课程` : "我的课程";
  const [source, setSource] = useState<"empty" | "package">(initialSource);
  const [packageKey, setPackageKey] = useState(initialPackageKey);
  const [name, setName] = useState(initialSource === "package" ? "" : defaultTitle);
  const [customName, setCustomName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ name: string; key: string; id: string } | null>(null);
  const catalog = useResource<AvailablePackages>(
    source === "package" ? "/teacher/course/packages" : null,
  );
  const packages = catalog.data?.items.filter((item) => item.mine || item.shared) ?? [];
  const selectedPkg = packages.find((item) => item.key === packageKey);
  const effectiveName = customName
    ? name
    : source === "package"
      ? (selectedPkg?.name ?? "")
      : name;
  const ready = Boolean(
    effectiveName.trim() &&
      (source === "empty" || (source === "package" && Boolean(selectedPkg))),
  );

  function selectSource(kind: "empty" | "package") {
    setSource(kind);
    setError("");
    if (!customName) {
      if (kind === "package") {
        const matched = packages.find((item) => item.key === packageKey);
        setName(matched ? matched.name : "");
      } else {
        setName(defaultTitle);
      }
    }
  }

  function handleOpenPackages() {
    onClose();
    if (onOpenPackages) {
      onOpenPackages();
      return;
    }
    if (location.pathname !== "/teacher/packages") {
      history.pushState({}, "", "/teacher/packages");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  }

  function selectPackage(key: string) {
    setPackageKey(key);
    if (!customName) {
      const matched = packages.find((item) => item.key === key);
      if (matched) setName(matched.name);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    const session = token();
    const title = effectiveName.trim();
    setBusy(true);
    setError("");
    try {
      let result: { id: number; name?: string };
      if (source === "package") {
        if (attempt.current?.name !== title || attempt.current.key !== packageKey) {
          attempt.current = { name: title, key: packageKey, id: requestId() };
        }
        result = await createCourseFromPackage(packageKey, title, attempt.current.id);
      } else {
        result = await api.post<{ id: number; name?: string }>("/teacher/courses", {
          name: title,
        });
      }
      if (session === token()) onCreated({ id: result.id, name: result.name || title });
    } catch (err) {
      if (session === token()) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>创建新课程</DialogTitle>
          <DialogDescription>
            选择从空白课程开始，或从已有课程包导入完整章节、课件与题库。
          </DialogDescription>
        </DialogHeader>
        <form className="grid min-w-0 gap-5" onSubmit={create}>
          <fieldset disabled={busy}>
            <legend className="mb-2 text-sm font-medium">创建方式</legend>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors hover:bg-muted/40 has-checked:border-primary has-checked:bg-primary/5">
                <input
                  type="radio"
                  name="course-source"
                  className="mt-1 shrink-0"
                  required
                  checked={source === "empty"}
                  onChange={() => selectSource("empty")}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <BookOpen className="size-3.5 text-primary" aria-hidden />
                    创建空课程
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    从零创建章节、上传课件与题库
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors hover:bg-muted/40 has-checked:border-primary has-checked:bg-primary/5">
                <input
                  type="radio"
                  name="course-source"
                  className="mt-1 shrink-0"
                  required
                  checked={source === "package"}
                  onChange={() => selectSource("package")}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <Package className="size-3.5 text-primary" aria-hidden />
                    导入课程包
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    复制章节、讲稿、配音与题库内容
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {source === "package" && (
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="course-package">课程包</Label>
              <SelectField
                className="w-full"
                id="course-package"
                disabled={busy || !packages.length}
                value={packageKey}
                onValueChange={selectPackage}
              >
                <option value="" disabled>
                  选择课程包
                </option>
                {packages.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}（{item.chapter_count} 章 · {item.question_count} 题）
                  </option>
                ))}
              </SelectField>
              {catalog.loading && (
                <div role="status" aria-busy="true" className="flex items-center gap-2 pt-0.5">
                  <span className="sr-only">正在加载课程包…</span>
                  <Skeleton className="h-3.5 w-36" />
                </div>
              )}
              {catalog.error && (
                <>
                  <ErrorNotice message={catalog.error} />
                  <Button type="button" variant="outline" size="sm" onClick={catalog.reload}>
                    <RefreshCw aria-hidden />
                    重试
                  </Button>
                </>
              )}
              {catalog.data && !packages.length && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground"
                >
                  <span>暂无可导入的课程包，可先前往课程包中心查看或导出。</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={handleOpenPackages}
                  >
                    前往课程包中心
                    <ArrowUpRight aria-hidden />
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="course-name">课程名称</Label>
            <Input
              id="course-name"
              value={effectiveName}
              required
              maxLength={200}
              disabled={busy}
              placeholder={
                source === "package"
                  ? packages.length > 0
                    ? "选择课程包后将自动带入，也可自定义名称"
                    : "请先选择可用课程包"
                  : "例如：Python 程序设计基础"
              }
              onChange={(e) => {
                setName(e.target.value);
                setCustomName(true);
              }}
            />
            <p className="text-xs text-muted-foreground">
              {source === "package"
                ? "默认带入所选课程包名称，可按需修改。"
                : "可随时在课程概览或课程中心修改课程名称。"}
            </p>
          </div>

          <ErrorNotice message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {busy ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden />
              ) : source === "package" ? (
                <Package aria-hidden />
              ) : (
                <Plus aria-hidden />
              )}
              {busy
                ? source === "package"
                  ? "正在导入…"
                  : "正在创建…"
                : source === "package"
                  ? "导入并进入课程"
                  : "创建并进入课程"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
