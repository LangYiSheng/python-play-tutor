import { useMemo, type ReactNode } from "react";
import {
  ChevronDown,
  ClipboardList,
  Code2,
  FileCheck2,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { Empty, ErrorNotice, Loading } from "@/components/common";
import { DeleteSelection, useTableDelete } from "@/components/table-delete";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { scoped } from "@/lib/api";
import type {
  Activity,
  Chapter,
  ChapterMaterialTask,
  Course,
  QuestionCandidate,
} from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { CoursewareTaskList, ReferenceMaterialsRow } from "./chapter-materials";
import { isStarCoursewareKind } from "./chapter-progression-card";
import { ActivityDialog } from "./editor-dialog";
import { SortableActivities } from "./sortable-activities";
import { useActivityEditor } from "./use-editor";

const categories = [
  { key: "objective", label: "客观题练习", icon: ClipboardList },
  { key: "programming", label: "编程题练习", icon: Code2 },
  { key: "assessment", label: "测验", icon: FileCheck2 },
] as const;

type TaskCategory = (typeof categories)[number]["key"];

function activitySummaryMeta(a: Activity): string {
  if (a.kind === "assessment") {
    return `测验 · ${a.question_ids.length} 道题`;
  }
  const isProgramming = a.practice_kind === "programming";
  const categoryLabel = isProgramming ? "编程题练习" : "客观题练习";
  if (!isProgramming && a.practice_rules) {
    return `${categoryLabel} · 按知识点（${a.practice_rules.goals.length} 个）`;
  }
  return `${categoryLabel} · 固定题单 ${a.question_ids.length} 题`;
}

function AddTaskMenu({
  courseId,
  onCreate,
}: {
  courseId: number;
  onCreate: (category: TaskCategory) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" size="sm" />}>
        <Plus />
        <span>新增任务</span>
        <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuItem onClick={() => onCreate("objective")}>
          <ClipboardList />
          新增客观题练习
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreate("programming")}>
          <Code2 />
          新增编程题练习
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreate("assessment")}>
          <FileCheck2 />
          新增测验
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<a href={`/teacher/courseware?course=${courseId}`} />}>
          <Upload />
          上传或关联课件
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TaskSection({
  title,
  count,
  note,
  empty,
  children,
}: {
  title: string;
  count: number;
  note?: string;
  empty: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 pt-1 text-xs font-medium text-muted-foreground">
        <span>{title}</span>
        <span className="tabular-nums">· {count}</span>
        {note && <span>· {note}</span>}
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
      {children ?? (
        <p className="flex flex-wrap items-center gap-1 py-2 pl-1 text-xs text-muted-foreground">
          {empty}
        </p>
      )}
    </div>
  );
}

export function ChapterTaskBoard({
  courseId,
  chapter,
  course,
  reload,
  materialTasks,
}: {
  courseId: number;
  chapter: Chapter;
  course: Course;
  reload: () => void;
  materialTasks: ReturnType<typeof useResource<{ items: ChapterMaterialTask[] }>>;
}) {
  const editor = useActivityEditor(courseId, reload, course, chapter.id);
  const questions = useResource<QuestionCandidate[]>(
    editor.open ? scoped(`/teacher/chapters/${chapter.id}/question-candidates`, courseId) : null,
  );
  const deletion = useTableDelete<Activity>(
    (a) => scoped(`/teacher/activities/${encodeURIComponent(a.id)}`, courseId),
    reload,
    { courseId, kind: () => "activity" },
  );

  const eligibleBeforeConflict = (questions.data ?? []).filter(
    (q) =>
      q.status === "ready" &&
      (editor.kind === "assessment"
        ? q.kind !== "interactive" && q.usage !== "practice" && q.usage !== "inserted_page"
        : q.usage !== "assessment" &&
          q.usage !== "inserted_page" &&
          (q.kind === "python") === (editor.practiceKind === "programming") &&
          (q.kind !== "python" || q.has_samples)),
  );
  const candidates = eligibleBeforeConflict.filter((q) =>
    editor.kind === "assessment"
      ? !(q.conflicts_with_assessment ?? (q.used_in_practice || q.used_in_inserted_page))
      : !(q.conflicts_with_practice ?? (q.used_in_assessment || q.used_in_inserted_page)),
  );
  const excludedConflictCount = eligibleBeforeConflict.length - candidates.length;

  const items = useMemo(
    () =>
      course.activities
        .filter(
          (a) =>
            a.chapter_id === chapter.id && (a.kind === "practice" || a.kind === "assessment"),
        )
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)),
    [course.activities, chapter.id],
  );
  const practices = useMemo(() => items.filter((a) => a.kind === "practice"), [items]);
  const assessments = useMemo(() => items.filter((a) => a.kind === "assessment"), [items]);

  const allMaterialRows = useMemo(
    () => materialTasks.data?.items ?? [],
    [materialTasks.data?.items],
  );
  const coursewareRows = useMemo(
    () => allMaterialRows.filter((row) => isStarCoursewareKind(row.kind)),
    [allMaterialRows],
  );
  const referenceRows = useMemo(
    () => allMaterialRows.filter((row) => !isStarCoursewareKind(row.kind)),
    [allMaterialRows],
  );

  const total = coursewareRows.length + practices.length + assessments.length;

  const effectiveThreshold = useMemo(() => {
    const requiredMaterials = coursewareRows.filter((item) => item.task_role === "required").length;
    const requiredPractices = practices.filter(
      (item) => item.published !== false && item.required !== false,
    ).length;
    const K = requiredMaterials + requiredPractices;
    const saved = chapter.boss_star_threshold ?? null;
    return saved !== null ? Math.min(3 * K, Math.max(0, saved)) : 2 * K;
  }, [chapter.boss_star_threshold, coursewareRows, practices]);

  const assessmentNote =
    effectiveThreshold > 0 ? `达到 ${effectiveThreshold}★ 后解锁` : "无门槛，可直接挑战";

  const coursewareHref = `/teacher/courseware?course=${courseId}`;

  const renderActivityRow = (a: Activity) => {
    const category =
      categories.find((c) => c.key === (a.kind === "assessment" ? a.kind : a.practice_kind)) ??
      categories[0];
    const Icon = category.icon;
    const isObjectiveGoal =
      a.kind === "practice" && a.practice_kind !== "programming" && Boolean(a.practice_rules);
    const isRequired = a.kind === "assessment" || a.required !== false;
    const roleText = isRequired ? "必做" : "选做";
    const meta = activitySummaryMeta(a);

    return (
      <>
        <span className="task-row-icon" aria-hidden="true">
          <Icon className="size-4" />
        </span>

        <div className="task-row-main">
          <div className="task-row-title" title={a.title}>
            {a.title}
          </div>
          <div className="task-row-meta">
            <span className="task-row-meta-text" title={meta}>
              {meta}
            </span>
            <span className="task-row-compact-tags">
              <span>·</span>
              <span>{roleText}</span>
              <span>·</span>
              <span className="activity-status" data-published={a.published !== false}>
                {a.published === false ? "草稿" : "已发布"}
              </span>
            </span>
          </div>
        </div>

        <div className="task-row-role">
          <Badge
            variant={isRequired ? "outline" : "ghost"}
            className={isRequired ? "h-6 font-medium" : "h-6 text-muted-foreground"}
          >
            {roleText}
          </Badge>
        </div>

        <div className="task-row-status">
          <span className="activity-status" data-published={a.published !== false}>
            {a.published === false ? "草稿" : "已发布"}
          </span>
        </div>

        <div className="task-row-actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`编辑${a.title}`}
            onClick={() => editor.edit(a)}
          >
            <Pencil />
            编辑
          </Button>
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`更多操作：${a.title}`}
                      />
                    }
                  />
                }
              >
                <MoreHorizontal />
              </TooltipTrigger>
              <TooltipContent>更多操作</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-auto min-w-36">
              {!isObjectiveGoal && (
                <>
                  <DropdownMenuItem onClick={() => editor.edit(a, true)}>
                    <ListChecks />
                    选题
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => deletion.ask([a])}>
                <Trash2 />
                删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </>
    );
  };

  return (
    <section className="surface min-w-0 space-y-3" aria-label="学习任务">
      <header className="activity-panel-heading">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <span>学习任务</span>
          <Badge variant="secondary" className="tabular-nums">
            {total}
          </Badge>
        </h3>
        <AddTaskMenu
          courseId={courseId}
          onCreate={(key) => editor.edit(null, false, key)}
        />
      </header>

      <ErrorNotice message={(!editor.open ? editor.error : "") || materialTasks.error} />

      {materialTasks.loading && items.length === 0 ? (
        <Loading />
      ) : total === 0 ? (
        <>
          <Empty title="本章还没有学习任务">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {categories.map(({ key, label }) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => editor.edit(null, false, key)}
                >
                  <Plus />
                  新增{label}
                </Button>
              ))}
            </div>
            <ButtonLink variant="link" size="xs" href={coursewareHref}>
              去「章节与课件」上传课件
            </ButtonLink>
          </Empty>
          <ReferenceMaterialsRow rows={referenceRows} />
        </>
      ) : (
        <>
          <TaskSection
            title="课件阅读"
            count={coursewareRows.length}
            empty={
              <>
                <span>本章暂无参与计星的课件 ·</span>
                <ButtonLink
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs"
                  href={coursewareHref}
                >
                  去「章节与课件」上传
                </ButtonLink>
              </>
            }
          >
            {materialTasks.loading ? (
              <Loading rows={1} />
            ) : coursewareRows.length > 0 ? (
              <CoursewareTaskList
                courseId={courseId}
                chapterId={chapter.id}
                rows={allMaterialRows}
                onReload={materialTasks.reload}
              />
            ) : undefined}
          </TaskSection>

          <TaskSection
            title="练习"
            count={practices.length}
            empty={
              <>
                <span>暂无练习 · 快捷新增：</span>
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs"
                  onClick={() => editor.edit(null, false, "objective")}
                >
                  客观题练习
                </Button>
                <span>/</span>
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs"
                  onClick={() => editor.edit(null, false, "programming")}
                >
                  编程题练习
                </Button>
              </>
            }
          >
            {practices.length > 0 ? (
              <SortableActivities
                items={practices}
                allItems={items}
                courseId={courseId}
                chapterId={chapter.id}
                reload={reload}
                renderRow={renderActivityRow}
              />
            ) : undefined}
          </TaskSection>

          <TaskSection
            title="章节测验"
            count={assessments.length}
            note={assessmentNote}
            empty={
              <>
                <span>暂无章节测验 · 快捷新增：</span>
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs"
                  onClick={() => editor.edit(null, false, "assessment")}
                >
                  测验
                </Button>
              </>
            }
          >
            {assessments.length > 0 ? (
              <SortableActivities
                items={assessments}
                allItems={items}
                courseId={courseId}
                chapterId={chapter.id}
                reload={reload}
                renderRow={renderActivityRow}
              />
            ) : undefined}
          </TaskSection>

          <ReferenceMaterialsRow rows={referenceRows} />
        </>
      )}

      <DeleteSelection actions={deletion} />
      <ActivityDialog
        editor={editor}
        course={{ data: course }}
        questions={questions}
        candidates={candidates}
        excludedConflictCount={excludedConflictCount}
      />
    </section>
  );
}
