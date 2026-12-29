import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";

export function Confirm({ title, children, label, onConfirm, cancel, busy, destructive }: {
  title: string; children: ReactNode; label: string; busy?: boolean; destructive?: boolean;
  onConfirm: () => void; cancel: () => void;
}) {
  return <Dialog open onOpenChange={next => !next && !busy && cancel()}>
    <DialogContent forceRenderBackdrop className="wf-publish sm:max-w-[440px]" showCloseButton={!busy}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{children}</DialogDescription>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={cancel}>取消</Button>
        <Button variant={destructive ? "destructive" : "default"} disabled={busy} onClick={onConfirm}>{label}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
