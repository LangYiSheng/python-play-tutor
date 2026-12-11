import { useId, useMemo, useState } from "react";
import { BookOpen, CirclePause, Clock3, Lock, LockOpen, Map as MapIcon } from "lucide-react";
import { Empty, ErrorNotice, PageHeader } from "@/components/common";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { formatChapterLabel, hasChapterPrefix } from "@/features/chapter-studio/chapter-title";
import { ChapterMapDialog, chapterMapSummaryLabel } from "@/features/courseware/chapter-map-dialog";
import { scoped } from "@/lib/api";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import type { Chapter, ChapterMaterialTask, Classroom, Course } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { ChapterThresholdBar } from "./chapter-progression-card";
import { ChapterTaskBoard } from "./chapter-task-board";
import "./workspace.css";

const releaseIcons = {
  published: { icon: LockOpen, label: "已开放" },
  unpublished: { icon: Lock, label: "未开放" },
  scheduled: { icon: Clock3, label: "等待开放" },
  paused: { icon: CirclePause, label: "已暂停" },
};

export function LearningTasks({ courseId, classroomId, classrooms, onOpenRelease }: {
  courseId: number;
  classroomId?: number | null;
  classrooms?: Classroom[];
  onOpenRelease?: (chapterId: number) => void;
}) {
  const id = useId();
  const course = useResource<Course>(scoped("/teacher/catalog", courseId));
  const releases = useResource<ChapterRelease[]>(classroomId ? `/teacher/classrooms/${classroomId}/releases` : null);
  const [selected, setSelected] = useState(() => Number(new URLSearchParams(location.search).get("chapter")));
  const [mapChapter, setMapChapter] = useState<Chapter | null>(null);
  const chapters = course.data?.chapters ?? [];
  const chapter = chapters.find(item => item.id === selected) ?? chapters[0];
  const chapterNumber = chapter ? chapter.order_index ?? chapters.indexOf(chapter) + 1 : null;
  const releaseByChapter = releases.data && new Map(releases.data.map(release => [release.chapter_id, release]));
  const materialTasks = useResource<{ items: ChapterMaterialTask[] }>(
    chapter ? scoped(`/teacher/chapters/${chapter.id}/material-tasks`, courseId) : null,
  );
  const chapterActivities = useMemo(
    () => (course.data?.activities ?? []).filter(
      a => chapter && a.chapter_id === chapter.id && (a.kind === "practice" || a.kind === "assessment"),
    ),
    [course.data?.activities, chapter],
  );

  function selectChapter(id: number) {
    setSelected(id);
    const url = new URL(location.href);
    url.searchParams.set("chapter", String(id));
    history.replaceState(history.state, "", url);
  }

  return <div className="space-y-4">
    <PageHeader title="学习任务" />
    <ErrorNotice message={course.error} />
    <ErrorNotice message={releases.error} />
    {course.loading ? <WorkspaceSkeleton /> : chapter && course.data ? <div className="activity-workspace">
      <nav aria-label="选择章节" className="activity-chapters">
        <h2>课程章节</h2>
        <div>{chapters.map(item => {
          const state = releaseByChapter && chapterReleaseState(releaseByChapter.get(item.id));
          const status = state ? releaseIcons[state] : null;
          const statusId = `${id}-release-${item.id}`;
          const isCurrent = item.id === chapter.id;
          return <div key={item.id} className="activity-chapter-row" data-current={isCurrent || undefined}>
            <button
              type="button"
              className="activity-chapter-select"
              aria-current={isCurrent ? "page" : undefined}
              aria-describedby={status ? statusId : undefined}
              onClick={() => selectChapter(item.id)}
            >
              <BookOpen size={16} aria-hidden="true" />
              <span>{item.title}</span>
              {status && <span id={statusId} hidden>{status.label}</span>}
            </button>
            {status && (onOpenRelease ? (
              <button
                type="button"
                className="activity-chapter-status"
                data-state={state}
                title={`${status.label} · 点击前往定时开放设置`}
                aria-label={`设置「${item.title}」的定时开放（当前：${status.label}）`}
                onClick={() => onOpenRelease(item.id)}
              >
                <status.icon size={15} aria-hidden="true" />
              </button>
            ) : (
              <span className="activity-chapter-status" data-state={state} title={status.label}>
                <status.icon size={15} aria-hidden="true" />
              </span>
            ))}
          </div>;
        })}</div>
      </nav>
      <div key={chapter.id} className="page-enter min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="activity-chapter-heading text-xl font-semibold"
            aria-label={formatChapterLabel(chapter.title, chapterNumber)}
          >
            {!hasChapterPrefix(chapter.title) && (
              <span className="activity-chapter-number" aria-hidden="true">{chapterNumber}</span>
            )}
            {chapter.title}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setMapChapter(chapter)}
          >
            <MapIcon /> 章节地图 · {chapterMapSummaryLabel(chapter)}
          </Button>
        </div>
        <ChapterThresholdBar
          chapter={chapter}
          chapterNumber={chapterNumber ?? 1}
          materialTasks={materialTasks.data?.items ?? []}
          activities={chapterActivities}
          onSaved={course.reload}
        />
        <ChapterTaskBoard
          courseId={courseId}
          chapter={chapter}
          course={course.data}
          reload={course.reload}
          materialTasks={materialTasks}
        />
      </div>
    </div> : !course.error && <Empty title="暂无章节" description="请先在「章节与课件」中创建章节。" />}
    <ChapterMapDialog
      open={Boolean(mapChapter)}
      courseId={courseId}
      chapter={mapChapter}
      classrooms={classrooms}
      defaultClassroomId={classroomId}
      onOpenChange={(next) => {
        if (!next) setMapChapter(null);
      }}
      onSaved={() => course.reload()}
    />
  </div>;
}
