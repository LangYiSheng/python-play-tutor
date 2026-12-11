import * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/20 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] supports-backdrop-filter:backdrop-blur-[2px] data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 data-closed:duration-170 data-closed:ease-out data-closed:fill-mode-forwards motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  initialFocus,
  ref: forwardedRef,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "right" | "left";
  showCloseButton?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}) {
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);

  const setPopupRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      popupRef.current = node;
      if (node) {
        node.scrollTop = 0;
      }
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef && typeof forwardedRef === "object") {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  const defaultInitialFocus = React.useCallback((): HTMLElement | boolean => {
    if (popupRef.current) {
      popupRef.current.scrollTop = 0;
    }
    if (showCloseButton && closeButtonRef.current) {
      return closeButtonRef.current;
    }
    return popupRef.current ?? false;
  }, [showCloseButton]);

  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        ref={setPopupRef}
        data-slot="sheet-content"
        data-side={side}
        initialFocus={initialFocus ?? defaultInitialFocus}
        className={cn(
          "fixed inset-y-0 z-50 flex h-full w-full flex-col bg-background text-sm text-foreground shadow-xl ring-1 ring-foreground/10 duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 data-closed:duration-170 data-closed:ease-out data-closed:fill-mode-forwards motion-reduce:animate-none",
          side === "right"
            ? "right-0 border-l sm:max-w-xl data-open:slide-in-from-right data-closed:slide-out-to-right"
            : "left-0 border-r sm:max-w-xl data-open:slide-in-from-left data-closed:slide-out-to-left",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            ref={closeButtonRef}
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="absolute top-3.5 right-3.5 z-10"
                aria-label="关闭抽屉"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex shrink-0 flex-col gap-1.5 border-b px-5 py-4 pr-12", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex shrink-0 items-center justify-end gap-2 border-t bg-muted/40 px-5 py-3", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-heading text-base leading-snug font-bold", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
