import { useEffect, useRef, useState } from "react";
import { Download, Eye, Info, Plus, Trash2 } from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { courseStudioApi, type ExamRecord, type KnowledgeChapter } from "@/lib/course-studio-api";
import { ExamEditor } from "./exam-editor";
import { ExamWizard } from "./exam-wizard";

export function ExamsTab({
  courseId,
  revision,
  onJobSubmitted,
  createSignal = 0,
  hideInlineCreateButton = false,
  onCountChange,
  onSubViewChange,
}: {
  courseId: number;
  revision: number;
  onJobSubmitted: () => void;
  createSignal?: number;
  hideInlineCreateButton?: boolean;
  onCountChange?: (count: number) => void;
  onSubViewChange?: (inSubView: boolean) => void;
}) {
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [chapters, setChapters] = useState<KnowledgeChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"list" | "wizard">("list");
  const [activeExam, setActiveExam] = useState<ExamRecord | null>(null);
  const [busyId, setBusyId] = useState("");
  const lastCreateSignalRef = useRef(createSignal);

  useEffect(() => {
    if (createSignal > 0 && createSignal !== lastCreateSignalRef.current) {
      lastCreateSignalRef.current = createSignal;
      setActiveExam(null);
      setMode("wizard");
    }
  }, [createSignal]);

  useEffect(() => {
    onSubViewChange?.(mode !== "list" || activeExam !== null);
  }, [mode, activeExam, onSubViewChange]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      courseStudioApi.listExams(courseId, controller.signal),
      courseStudioApi.listKnowledge(courseId, controller.signal),
    ])
      .then(([examRes, knowRes]) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(examRes?.exams) ? examRes.exams : [];
        setExams(list);
        setChapters(Array.isArray(knowRes?.chapters) ? knowRes.chapters : []);
        onCountChange?.(list.length);
        setError("");
        setLoading(false);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(e));
          setLoading(false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, revision]);

  async function downloadZip(row: ExamRecord) {
    setBusyId(row.id);
    try {
      await courseStudioApi.exportExam(courseId, row.id, "zip", "A", row.title);
      toast.add({ title: "试卷资料包已导出", type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusyId("");
    }
  }

  async function removeRow(row: ExamRecord) {
    if (!window.confirm(`确定删除试卷「${row.title}」？此操作不会影响题库已有试题。`)) return;
    setBusyId(row.id);
    try {
      await courseStudioApi.deleteExam(courseId, row.id);
      setExams((prev) => {
        const next = prev.filter((x) => x.id !== row.id);
        onCountChange?.(next.length);
        return next;
      });
      toast.add({ title: "已删除试卷", type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusyId("");
    }
  }

  if (activeExam) {
    return (
      <ExamEditor
        key={activeExam.id}
        courseId={courseId}
        exam={activeExam}
        onUpdated={(updated) => {
          setActiveExam(updated);
          setExams((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        }}
        onDeleted={(deletedId) => {
          setActiveExam(null);
          setExams((prev) => {
            const next = prev.filter((x) => x.id !== deletedId);
            onCountChange?.(next.length);
            return next;
          });
        }}
        onBack={() => setActiveExam(null)}
      />
    );
  }

  if (mode === "wizard") {
    return (
      <ExamWizard
        courseId={courseId}
        chapters={chapters}
        onCreated={(created) => {
          setExams((prev) => {
            const next = [created, ...prev];
            onCountChange?.(next.length);
            return next;
          });
          setMode("list");
          setActiveExam(created);
        }}
        onCancel={() => setMode("list")}
        onFillGapJob={onJobSubmitted}
      />
    );
  }

  return (
    <div className="space-y-4">
      <ErrorNotice message={error} />

      <Alert variant="info">
        <Info aria-hidden="true" />
        <AlertTitle>离线试卷说明</AlertTitle>
        <AlertDescription>
          离线组卷用于打印纸质卷或导出学习通（支持单卷、A/B 平行卷与双向细目表），不会作为在线活动发放给学生，也不受活动互斥占用限制；在线学生闯关的练习与章末测验请在「备课与章节」中配置。
        </AlertDescription>
      </Alert>

      {!hideInlineCreateButton && !loading && exams.length > 0 && (
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={() => setMode("wizard")}>
            <Plus aria-hidden="true" />
            新建离线试卷
          </Button>
        </div>
      )}

      <Card className="gap-0 overflow-hidden py-0">
        {loading ? (
          <TableSkeleton framed={false} rows={3} />
        ) : exams.length === 0 ? (
          <Empty
            title="本课程尚未生成试卷"
            description="配置章节范围与命题蓝图，快速生成单卷或 A/B 平行离线试卷。"
          >
            <Button type="button" size="sm" onClick={() => setMode("wizard")}>
              <Plus aria-hidden="true" />
              新建离线试卷
            </Button>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>试卷名称</TableHead>
                <TableHead>卷式与范围</TableHead>
                <TableHead>题数与总分</TableHead>
                <TableHead>更新时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {exams.map((row) => {
                const countA = row.variants.A?.questions?.length ?? 0;
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <p className="font-medium">{row.title}</p>
                      {row.subtitle && (
                        <p className="text-xs text-muted-foreground">{row.subtitle}</p>
                      )}
                    </TableCell>
                    <TableCell className="space-x-1">
                      <Badge variant="outline">{row.abMode ? "A/B 平行卷" : "单卷"}</Badge>
                      <Badge variant="secondary">{row.chapters.length} 章</Badge>
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {countA} 题 · {row.totalScore} 分
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {row.updatedAt.slice(0, 16).replace("T", " ")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => setActiveExam(row)}
                        >
                          <Eye aria-hidden="true" />
                          打开审校
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          aria-label={`导出 ${row.title} 资料包`}
                          disabled={busyId === row.id}
                          onClick={() => void downloadZip(row)}
                        >
                          <Download aria-hidden="true" />
                          导出
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`删除 ${row.title}`}
                          disabled={busyId === row.id}
                          onClick={() => void removeRow(row)}
                        >
                          <Trash2 aria-hidden="true" />
                          删除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
