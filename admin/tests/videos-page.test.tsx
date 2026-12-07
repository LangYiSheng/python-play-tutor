import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VideosPage } from "../src/features/videos/videos-page";
import * as apiModule from "../src/lib/api";
import { courseStudioApi, type CourseVideosResponse } from "../src/lib/course-studio-api";

const sampleCatalog: CourseVideosResponse = {
  ffmpeg_available: true,
  chapters: [{ id: 101, title: "计算思维导论", order_index: 1 }],
  items: [
    {
      material_id: 11,
      title: "第一章 绪论课件",
      kind: "presentation",
      source_type: "narrated_deck",
      status: "ready",
      chapter_ids: [101],
      total_pages: 2,
      playable_pages: 2,
      accepted_pages: 2,
      estimated_seconds: 120,
      size_bytes: 5_242_880,
      export: {
        ready: true,
        stale: false,
        include_subtitles: true,
        page_count: 2,
        total_pages: 2,
        duration_seconds: 124,
        size_bytes: 5_242_880,
        chapters: [
          { page_no: 1, title: "课程目标", start_sec: 0, end_sec: 60, text: "欢迎来到计算思维第一课。" },
          { page_no: 2, title: "抽象与自动化", start_sec: 60, end_sec: 124, text: "抽象与自动化是计算思维的核心。" },
        ],
        updated_at: "2026-12-05T13:30:00Z",
        stream_url: "/api/teacher/courses/1/course-studio/materials/11/video/file",
        download_url: "/api/teacher/courses/1/course-studio/materials/11/video/file?download=1",
        subtitles_url: "/api/teacher/courses/1/course-studio/materials/11/video/subtitles",
      },
      active_job: null,
      media_url: null,
    },
    {
      material_id: 12,
      title: "第二讲 算法思维",
      kind: "pdf",
      source_type: "narrated_deck",
      status: "ready",
      chapter_ids: [101],
      total_pages: 5,
      playable_pages: 5,
      accepted_pages: 5,
      estimated_seconds: 300,
      size_bytes: 0,
      export: null,
      active_job: null,
      media_url: null,
    },
  ],
};

beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-video-url");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(courseStudioApi, "listJobs").mockResolvedValue({ jobs: [] });
  vi.spyOn(courseStudioApi, "listVideos").mockResolvedValue(sampleCatalog);
  vi.spyOn(apiModule, "fileBlob").mockResolvedValue(new Blob(["mp4"], { type: "video/mp4" }));
  vi.spyOn(apiModule, "download").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("displays synthesized MP4 theater, chapter outline, transcript, and triggers MP4/SRT export", async () => {
  const user = userEvent.setup();
  const downloadSrt = vi.spyOn(courseStudioApi, "downloadVideoSubtitles").mockResolvedValue();

  render(<VideosPage courseId={1} />);

  await screen.findByText("按页章节跳转");
  expect(screen.getByText("欢迎来到计算思维第一课。")).toBeInTheDocument();
  expect(screen.getByText("课程目标")).toBeInTheDocument();
  expect(screen.getByText("抽象与自动化")).toBeInTheDocument();

  await waitFor(() => {
    expect(document.querySelector("video")?.getAttribute("src")).toBe("blob:mock-video-url");
  });

  await user.click(screen.getByRole("button", { name: /下载 MP4/ }));
  expect(apiModule.download).toHaveBeenCalledWith(expect.any(Blob), "第一章 绪论课件.mp4");

  await user.click(screen.getByRole("button", { name: /导出字幕/ }));
  expect(downloadSrt).toHaveBeenCalledWith(1, 11, "第一章 绪论课件");
});

it("switches to a pending narrated deck and starts single or batch MP4 synthesis", async () => {
  const user = userEvent.setup();
  const exportSingle = vi.spyOn(courseStudioApi, "exportMaterialVideo").mockResolvedValue({
    already_current: false,
    job: {
      id: "job-vid-1",
      course_instance_id: 1,
      kind: "video_export",
      scope_key: "video_export:m:12",
      status: "queued",
      progress: { done: 0, total: 6, message: "已加入视频合成队列" },
      result: null,
      error: "",
      cancel_requested: false,
      started_at: null,
      finished_at: null,
      created_at: "2026-12-05T13:35:00Z",
      updated_at: "2026-12-05T13:35:00Z",
    },
    export: null,
  });
  const exportBatch = vi.spyOn(courseStudioApi, "exportVideosBatch").mockResolvedValue({
    enqueued: [],
    skipped_ready: 1,
    skipped_running: 0,
    skipped_unready: 0,
  });

  render(<VideosPage courseId={1} />);

  await screen.findByText("第二讲 算法思维");
  await user.click(screen.getByRole("button", { name: /第二讲 算法思维/ }));
  expect(screen.getByText("尚未合成可导出的 MP4 视频")).toBeInTheDocument();

  await user.click(screen.getByLabelText("烧录字幕"));
  await user.click(screen.getByRole("button", { name: /立即合成 MP4 视频/ }));
  expect(exportSingle).toHaveBeenCalledWith(1, 12, { include_subtitles: false, force: false });

  await user.click(screen.getByRole("button", { name: /批量合成待更新视频/ }));
  expect(exportBatch).toHaveBeenCalledWith(1, { include_subtitles: false, force: false });
});

it("does not display an older failed export banner once a newer export job has succeeded", async () => {
  vi.spyOn(courseStudioApi, "listJobs").mockResolvedValue({
    jobs: [
      {
        id: "job-done-new",
        course_instance_id: 1,
        kind: "video_export",
        scope_key: "video_export:m:11",
        status: "done",
        retried: false,
        progress: { done: 3, total: 3, message: "已完成" },
        result: { material_id: 11, page_count: 2 },
        error: "",
        cancel_requested: false,
        started_at: "2026-12-05T13:28:00Z",
        finished_at: "2026-12-05T13:30:00Z",
        created_at: "2026-12-05T13:28:00Z",
        updated_at: "2026-12-05T13:30:00Z",
      },
      {
        id: "job-failed-old",
        course_instance_id: 1,
        kind: "video_export",
        scope_key: "video_export:m:11",
        status: "failed",
        retried: false,
        progress: { done: 0, total: 3, message: "失败" },
        result: null,
        error: "旧版 ffmpeg 报错",
        cancel_requested: false,
        started_at: "2026-12-05T13:20:00Z",
        finished_at: "2026-12-05T13:21:00Z",
        created_at: "2026-12-05T13:20:00Z",
        updated_at: "2026-12-05T13:21:00Z",
      },
    ],
  });
  vi.spyOn(courseStudioApi, "listVideos").mockResolvedValue({
    ...sampleCatalog,
    items: sampleCatalog.items.map((item) =>
      item.material_id === 11
        ? {
            ...item,
            active_job: {
              id: "job-failed-old",
              course_instance_id: 1,
              kind: "video_export",
              scope_key: "video_export:m:11",
              status: "failed",
              retried: false,
              progress: { done: 0, total: 3, message: "失败" },
              result: null,
              error: "旧版 ffmpeg 报错",
              cancel_requested: false,
              started_at: "2026-12-05T13:20:00Z",
              finished_at: "2026-12-05T13:21:00Z",
              created_at: "2026-12-05T13:20:00Z",
              updated_at: "2026-12-05T13:21:00Z",
            },
          }
        : item,
    ),
  });

  render(<VideosPage courseId={1} />);
  await screen.findByText("按页章节跳转");
  expect(screen.queryByText("上次视频合成未完成")).not.toBeInTheDocument();
  expect(screen.queryByText(/旧版 ffmpeg 报错/)).not.toBeInTheDocument();
});
