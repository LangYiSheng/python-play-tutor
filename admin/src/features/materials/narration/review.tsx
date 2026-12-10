import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NarrationWorkbench } from "./workbench";

export function NarrationReview({
  courseId,
  materialId,
  title,
  initialPage,
  onClose,
}: {
  courseId: number;
  materialId: number;
  title: string;
  initialPage?: number;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>讲义生成与审校 · {title}</DialogTitle>
          <DialogDescription>
            自动或一键生成逐页讲义与知识点；草稿经教师接受后才会出现在学生端。
          </DialogDescription>
        </DialogHeader>
        <NarrationWorkbench
          courseId={courseId}
          materialId={materialId}
          title={title}
          initialPage={initialPage}
          mode="full"
        />
      </DialogContent>
    </Dialog>
  );
}
