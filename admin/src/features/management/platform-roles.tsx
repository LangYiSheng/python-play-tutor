import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronUp, Grid2x2, Upload } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ErrorNotice, PageHeader } from "@/components/common";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/components/select-field";
import { api, errorMessage } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { useResource } from "@/lib/use-resource";
import { CharacterPreview } from "./character-preview";

export interface CharacterAsset {
  id: string;
  kind: "portrait" | "sprite";
  name: string;
  url: string;
  frame_width?: number;
  frame_height?: number;
}
interface Role {
  key: string;
  revision: number;
  name: string;
  persona: string;
  portrait: CharacterAsset;
  sprite: CharacterAsset;
}
const roles: Record<string, string> = {
  librarian: "学习资料 · 图书馆",
  professor: "客观题练习 · 练习屋",
  coach: "编程题练习 · 编程实验室",
  mayor: "章节考试 · 镇长考场",
};

const PREVIEW_STAGE_STYLE: CSSProperties = {
  backgroundColor: "var(--muted)",
  backgroundImage:
    "linear-gradient(45deg, rgb(0 0 0 / 0.04) 25%, transparent 25%), linear-gradient(-45deg, rgb(0 0 0 / 0.04) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgb(0 0 0 / 0.04) 75%), linear-gradient(-45deg, transparent 75%, rgb(0 0 0 / 0.04) 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
};

function getGridColumnCount(container: HTMLElement | null): number {
  if (!container || typeof window === "undefined") return 6;
  const template = window.getComputedStyle(container).gridTemplateColumns.trim();
  if (!template || template === "none") return 6;
  const repeatMatch = /^repeat\((\d+),/.exec(template);
  if (repeatMatch) {
    const parsed = Number(repeatMatch[1]);
    return parsed > 0 ? parsed : 6;
  }
  const cols = template.split(/\s+/).filter(Boolean).length;
  return cols > 1 ? cols : 6;
}

function getPreferredScrollBehavior(): ScrollBehavior {
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    return "auto";
  }
  return "smooth";
}

function scrollContainerTo(scroller: HTMLElement, top: number, behavior: ScrollBehavior) {
  const clamped = Math.max(0, top);
  if (typeof scroller.scrollTo === "function") {
    scroller.scrollTo({ top: clamped, behavior });
  } else {
    scroller.scrollTop = clamped;
  }
}

function scrollOptionIntoScroller(
  scroller: HTMLElement | null,
  option: HTMLElement | null,
  behavior: ScrollBehavior,
) {
  if (!option) return;
  if (scroller) {
    const scrollerRect = scroller.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    const safeTopMargin = 12;
    const safeBottomMargin = 20;
    if (scrollerRect.height > 0 && optionRect.height > 0) {
      if (optionRect.bottom + safeBottomMargin > scrollerRect.bottom) {
        scrollContainerTo(
          scroller,
          scroller.scrollTop + (optionRect.bottom + safeBottomMargin - scrollerRect.bottom),
          behavior,
        );
      } else if (optionRect.top - safeTopMargin < scrollerRect.top) {
        scrollContainerTo(
          scroller,
          scroller.scrollTop - (scrollerRect.top - (optionRect.top - safeTopMargin)),
          behavior,
        );
      }
      return;
    }
  }
  option.scrollIntoView?.({ behavior, block: "nearest", inline: "nearest" });
}

function scrollSpritePickerIntoView(
  scroller: HTMLElement | null,
  panel: HTMLElement | null,
  option: HTMLElement | null,
) {
  const behavior = getPreferredScrollBehavior();
  if (scroller && panel) {
    const scrollerRect = scroller.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const optionRect = option?.getBoundingClientRect();
    const safeTopMargin = 12;
    const safeBottomMargin = 20;
    if (scrollerRect.height > 0 && panelRect.height > 0) {
      if (panelRect.height + safeBottomMargin <= scrollerRect.height) {
        const overflowBottom = panelRect.bottom + safeBottomMargin - scrollerRect.bottom;
        if (overflowBottom > 0) {
          scrollContainerTo(scroller, scroller.scrollTop + overflowBottom, behavior);
          return;
        }
        if (panelRect.top - safeTopMargin < scrollerRect.top) {
          scrollContainerTo(
            scroller,
            scroller.scrollTop - (scrollerRect.top - (panelRect.top - safeTopMargin)),
            behavior,
          );
          return;
        }
        return;
      }

      const alignPanelTopDelta = panelRect.top - (scrollerRect.top + safeTopMargin);
      if (optionRect && optionRect.height > 0) {
        const projectedTop = optionRect.top - alignPanelTopDelta;
        const projectedBottom = optionRect.bottom - alignPanelTopDelta;
        if (
          projectedTop >= scrollerRect.top &&
          projectedBottom + safeBottomMargin <= scrollerRect.bottom
        ) {
          if (alignPanelTopDelta !== 0) {
            scrollContainerTo(scroller, scroller.scrollTop + alignPanelTopDelta, behavior);
          }
          return;
        }
        if (optionRect.bottom + safeBottomMargin > scrollerRect.bottom) {
          scrollContainerTo(
            scroller,
            scroller.scrollTop + (optionRect.bottom + safeBottomMargin - scrollerRect.bottom),
            behavior,
          );
          return;
        }
        if (optionRect.top - safeTopMargin < scrollerRect.top) {
          scrollContainerTo(
            scroller,
            scroller.scrollTop - (scrollerRect.top - (optionRect.top - safeTopMargin)),
            behavior,
          );
          return;
        }
        return;
      }

      if (alignPanelTopDelta !== 0) {
        scrollContainerTo(scroller, scroller.scrollTop + alignPanelTopDelta, behavior);
      }
      return;
    }
  }

  (option ?? panel)?.scrollIntoView?.({ behavior, block: "nearest", inline: "nearest" });
}

function EditRole({
  role,
  assets,
  done,
}: {
  role: Role;
  assets: CharacterAsset[];
  done: (saved: boolean) => void;
}) {
  const [name, setName] = useState(role.name);
  const [persona, setPersona] = useState(role.persona);
  const [refs, setRefs] = useState({ portrait: role.portrait.id, sprite: role.sprite.id });
  const [files, setFiles] = useState<Partial<Record<CharacterAsset["kind"], File>>>({});
  const [width, setWidth] = useState(role.sprite.frame_width ?? 16);
  const [height, setHeight] = useState(role.sprite.frame_height ?? 20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [spritePickerOpen, setSpritePickerOpen] = useState(false);
  const dialogScrollRef = useRef<HTMLDivElement | null>(null);
  const spriteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const spritePanelRef = useRef<HTMLDivElement | null>(null);
  const spriteGridRef = useRef<HTMLDivElement | null>(null);
  const spriteOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasPickerOpenRef = useRef(false);

  const availablePortraits = useMemo(() => {
    const list = assets.filter((a) => a.kind === "portrait");
    if (role.portrait.id === "custom") return [role.portrait, ...list];
    return list;
  }, [assets, role.portrait]);

  const availableSprites = useMemo(() => {
    const list = assets.filter((a) => a.kind === "sprite");
    if (role.sprite.id === "custom") return [role.sprite, ...list];
    return list;
  }, [assets, role.sprite]);

  const selectedPortrait = availablePortraits.find((a) => a.id === refs.portrait);
  const selectedSprite = availableSprites.find((a) => a.id === refs.sprite);

  useEffect(() => {
    const justOpened = spritePickerOpen && !wasPickerOpenRef.current;
    wasPickerOpenRef.current = spritePickerOpen;
    if (!justOpened) return;

    const selectedIndex = availableSprites.findIndex((a) => a.id === refs.sprite);
    const focusIndex = selectedIndex >= 0 ? selectedIndex : 0;
    const targetOption = spriteOptionRefs.current[focusIndex] ?? null;

    targetOption?.focus({ preventScroll: true });
    scrollSpritePickerIntoView(
      dialogScrollRef.current,
      spritePanelRef.current,
      targetOption,
    );
  }, [spritePickerOpen, availableSprites, refs.sprite]);

  const dirty =
    name !== role.name ||
    persona !== role.persona ||
    refs.portrait !== role.portrait.id ||
    refs.sprite !== role.sprite.id ||
    !!files.portrait ||
    !!files.sprite;
  useDraft(dirty);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append(
        "metadata",
        JSON.stringify({
          name,
          persona,
          expected_revision: role.revision,
          ...refs,
          frame_width: width,
          frame_height: height,
        }),
      );
      for (const key of ["portrait", "sprite"] as const) {
        if (files[key]) form.append(key, files[key]!);
      }
      await api.upload("/admin/teaching-roles/" + role.key, form);
      done(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function selectSprite(spriteId: string) {
    setRefs((prev) => ({ ...prev, sprite: spriteId }));
    setFiles((prev) => ({ ...prev, sprite: undefined }));
  }

  function closeSpritePicker(restoreFocus = true) {
    setSpritePickerOpen(false);
    if (restoreFocus) {
      spriteTriggerRef.current?.focus();
    }
  }

  function handleSpriteGridKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    const count = availableSprites.length;
    if (count === 0) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSpritePicker(true);
      return;
    }

    const cols = getGridColumnCount(spriteGridRef.current);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % count;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + count) % count;
    else if (event.key === "ArrowDown") nextIndex = Math.min(count - 1, currentIndex + cols);
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, currentIndex - cols);
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = count - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const targetAsset = availableSprites[nextIndex];
      if (targetAsset) {
        selectSprite(targetAsset.id);
        const nextOption = spriteOptionRefs.current[nextIndex] ?? null;
        nextOption?.focus({ preventScroll: true });
        scrollOptionIntoScroller(dialogScrollRef.current, nextOption, "auto");
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy && (!dirty || window.confirm("放弃未保存的角色修改？"))) {
          done(false);
        }
      }}
    >
      <DialogContent className="editor-dialog">
        <DialogHeader className="pr-10">
          <DialogTitle>编辑教学角色 · {roles[role.key]}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          inert={busy}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div ref={dialogScrollRef} className="dialog-scroll space-y-4 pb-5 scroll-pb-6">
            <ErrorNotice message={error} />
            <label className="field">
              角色名称
              <Input
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              人设
              <Textarea
                maxLength={4000}
                value={persona}
                onChange={(e) => setPersona(e.target.value)}
              />
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="space-y-2">
                <label className="field">
                  对话立绘
                  <SelectField
                    value={refs.portrait}
                    onValueChange={(v) => {
                      setRefs((prev) => ({ ...prev, portrait: v }));
                      setFiles((prev) => ({ ...prev, portrait: undefined }));
                    }}
                  >
                    {availablePortraits.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                    <option value="upload">上传新图片</option>
                  </SelectField>
                </label>
                {refs.portrait === "upload" ? (
                  <div className="flex h-44 flex-col justify-center gap-2 rounded-lg border border-dashed border-border/90 bg-muted/20 p-4">
                    <Input
                      type="file"
                      aria-label="上传立绘"
                      required
                      accept=".jpg,.jpeg,.png,.webp"
                      onChange={(e) =>
                        setFiles((prev) => ({ ...prev, portrait: e.target.files?.[0] }))
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      支持 JPG / PNG / WebP，建议透明底半身立绘。
                    </p>
                  </div>
                ) : (
                  <div
                    data-slot="role-preview-stage"
                    style={PREVIEW_STAGE_STYLE}
                    className="flex h-44 w-full items-center justify-center overflow-hidden rounded-lg border border-border/80 p-3"
                  >
                    <CharacterPreview asset={selectedPortrait} />
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <div className="field">
                  <span>像素角色</span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      ref={spriteTriggerRef}
                      type="button"
                      variant="outline"
                      aria-label="选择像素角色"
                      aria-expanded={spritePickerOpen}
                      aria-controls="sprite-picker-panel"
                      className="h-8 min-w-0 flex-1 justify-between px-2.5 font-normal"
                      onClick={() =>
                        spritePickerOpen ? closeSpritePicker(true) : setSpritePickerOpen(true)
                      }
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {refs.sprite === "upload" ? (
                          <Upload className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <Grid2x2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span className="truncate">
                          {refs.sprite === "upload"
                            ? "自定义 PNG"
                            : (selectedSprite?.name ?? "选择像素角色")}
                        </span>
                      </span>
                      {spritePickerOpen ? (
                        <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant={refs.sprite === "upload" ? "secondary" : "outline"}
                      size="sm"
                      className="h-8 shrink-0 px-2.5 text-xs"
                      onClick={() => {
                        if (refs.sprite === "upload") {
                          const fallback = role.sprite.id !== "upload" ? role.sprite.id : (availableSprites[0]?.id ?? "");
                          selectSprite(fallback);
                          setSpritePickerOpen(true);
                        } else {
                          selectSprite("upload");
                          setSpritePickerOpen(false);
                        }
                      }}
                    >
                      {refs.sprite === "upload" ? (
                        <Grid2x2 className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Upload className="size-3.5" aria-hidden="true" />
                      )}
                      {refs.sprite === "upload" ? "选内置" : "上传自定义 PNG"}
                    </Button>
                  </div>
                </div>
                {refs.sprite === "upload" ? (
                  <div className="flex h-44 flex-col justify-center gap-2.5 rounded-lg border border-dashed border-border/90 bg-muted/20 p-4">
                    <Input
                      type="file"
                      aria-label="上传像素角色"
                      required
                      accept=".png"
                      onChange={(e) =>
                        setFiles((prev) => ({ ...prev, sprite: e.target.files?.[0] }))
                      }
                    />
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <label className="space-y-1">
                        <span>帧宽</span>
                        <Input
                          type="number"
                          min={8}
                          max={256}
                          required
                          value={width}
                          onChange={(e) => setWidth(Number(e.target.value))}
                        />
                      </label>
                      <label className="space-y-1">
                        <span>帧高</span>
                        <Input
                          type="number"
                          min={8}
                          max={256}
                          required
                          value={height}
                          onChange={(e) => setHeight(Number(e.target.value))}
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-slot="role-preview-stage"
                    style={PREVIEW_STAGE_STYLE}
                    aria-label="展开像素角色选择器"
                    title="点击展开像素角色缩略图网格"
                    onClick={() =>
                      spritePickerOpen ? closeSpritePicker(true) : setSpritePickerOpen(true)
                    }
                    className="flex h-44 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-border/80 p-3 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <CharacterPreview asset={selectedSprite} />
                  </button>
                )}
              </section>

              {spritePickerOpen && (
                <div
                  id="sprite-picker-panel"
                  ref={spritePanelRef}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      closeSpritePicker(true);
                    }
                  }}
                  className="space-y-2 rounded-lg border border-border bg-muted/20 p-3 md:col-span-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      可视化选择像素角色（共 {availableSprites.length} 个，支持方向键切换）
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => closeSpritePicker(true)}
                    >
                      收起
                    </Button>
                  </div>
                  <div
                    ref={spriteGridRef}
                    role="radiogroup"
                    aria-label="像素角色列表"
                    className="grid grid-cols-4 gap-2 p-1 sm:grid-cols-6"
                  >
                    {availableSprites.map((sprite, index) => {
                      const isSelected = refs.sprite === sprite.id;
                      const isRovingFocus =
                        isSelected ||
                        (!availableSprites.some((a) => a.id === refs.sprite) && index === 0);
                      return (
                        <button
                          key={sprite.id}
                          ref={(node) => {
                            spriteOptionRefs.current[index] = node;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          aria-label={sprite.name}
                          tabIndex={isRovingFocus ? 0 : -1}
                          onClick={() => {
                            selectSprite(sprite.id);
                            closeSpritePicker(true);
                          }}
                          onKeyDown={(event) => handleSpriteGridKeyDown(event, index)}
                          className={cn(
                            "relative flex flex-col items-center gap-1.5 rounded-lg border p-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            isSelected
                              ? "border-primary bg-primary/10 ring-2 ring-primary/30"
                              : "border-border/80 bg-background hover:border-primary/40 hover:bg-muted/40",
                          )}
                        >
                          {isSelected && (
                            <span
                              className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground"
                              aria-hidden="true"
                            >
                              <Check className="size-2.5" />
                            </span>
                          )}
                          <span
                            style={PREVIEW_STAGE_STYLE}
                            className="flex h-12 w-12 items-center justify-center rounded border border-border/60"
                          >
                            <CharacterPreview asset={sprite} size="thumb" />
                          </span>
                          <span className="w-full truncate text-[11px] leading-tight text-foreground">
                            {sprite.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => done(false)}>
              取消
            </Button>
            <Button type="submit" disabled={busy || !dirty}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TeachingRoles() {
  return <div className="space-y-4">
    <PageHeader title="教学角色" description="设置每个教学场景中的角色形象与对话风格。" />
    <PlatformRoles />
  </div>;
}

export function PlatformRoles() {
  const data = useResource<{ roles: Role[]; assets: CharacterAsset[] }>("/admin/teaching-roles");
  const [editing, setEditing] = useState<Role | null>(null);
  return (
    <section className="space-y-3">
      <ErrorNotice message={data.error} />
      {data.loading && (
        <div role="status" aria-busy="true" className="grid gap-3 xl:grid-cols-2">
          <span className="sr-only">正在加载…</span>
          {Array.from({ length: 4 }, (_, i) => (
            <div className="surface flex items-center gap-4 p-3" key={i}>
              <Skeleton className="size-12 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-36" />
              </div>
              <Skeleton className="h-8 w-14 rounded-lg" />
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 xl:grid-cols-2">
        {data.data?.roles.map((r) => (
          <div className="surface flex items-center gap-4 p-3" key={r.key}>
            <CharacterPreview compact asset={r.portrait} />
            <div className="flex-1">
              <strong>{r.name}</strong>
              <p className="hint">{roles[r.key]}</p>
            </div>
            <Button variant="outline" aria-label={`编辑${r.name}`} onClick={() => setEditing(r)}>
              编辑
            </Button>
          </div>
        ))}
      </div>
      {editing && data.data && (
        <EditRole
          role={editing}
          assets={data.data.assets}
          done={(saved) => {
            setEditing(null);
            if (saved) data.reload();
          }}
        />
      )}
    </section>
  );
}
