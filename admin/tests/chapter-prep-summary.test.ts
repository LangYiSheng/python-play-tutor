import { describe, expect, it } from "vitest";
import { computeChapterPrepSummary } from "@/features/chapter-studio/chapter-prep-summary";
import type { CourseVideoItem } from "@/lib/course-studio-api";
import type { Activity, Chapter, Classroom, Material } from "@/lib/types";

const BASE_CHAPTER: Chapter = {
  id: 10,
  title: "第一章 Python 入门",
  order_index: 1,
  owner_id: 1,
  boss_star_threshold: 99, // intentionally huge to prove threshold never pollutes prep todos
};

const BASE_CLASSROOM: Classroom = {
  id: 100,
  course_id: 1,
  name: "计科 1 班",
  teacher_id: 1,
  join_code: "ABC123",
  status: "active",
};

const READY_DECK: Material = {
  id: 501,
  title: "01-Python初识.pptx",
  kind: "presentation",
  status: "ready",
  owner_id: 1,
  chapter_ids: [10],
};

function makeVideo(overrides: Partial<CourseVideoItem> = {}): CourseVideoItem {
  return {
    material_id: 501,
    title: "01-Python初识.pptx",
    kind: "presentation",
    source_type: "narrated_deck",
    status: "ready",
    chapter_ids: [10],
    total_pages: 10,
    accepted_pages: 10,
    playable_pages: 10,
    inserted_exercise_count: 2,
    estimated_seconds: 300,
    size_bytes: 0,
    export: {
      ready: true,
      stale: true, // stale video MUST NOT trigger a prep blocker or drop readiness below 100%
      include_subtitles: true,
      page_count: 10,
      total_pages: 10,
      duration_seconds: 300,
      size_bytes: 1000,
      chapters: [],
      updated_at: null,
      stream_url: "/stream",
      download_url: "/dl",
      subtitles_url: "/srt",
    },
    active_job: null,
    media_url: null,
    ...overrides,
  };
}

const PUBLISHED_PRACTICE: Activity = {
  id: "act-p1",
  chapter_id: 10,
  title: "第一章练习",
  kind: "practice",
  practice_kind: "objective",
  npc_key: null,
  assistant_allowed: true,
  knowledge_point_ids: [],
  owner_id: 1,
  required: true,
  published: true,
  question_ids: ["q1"],
};

const PUBLISHED_ASSESSMENT: Activity = {
  id: "act-a1",
  chapter_id: 10,
  title: "第一章测验",
  kind: "assessment",
  npc_key: null,
  assistant_allowed: false,
  knowledge_point_ids: [],
  owner_id: 1,
  required: true,
  published: true,
  question_ids: ["q2"],
};

describe("computeChapterPrepSummary (minimal 7-step readiness)", () => {
  it("reports 0% on a brand-new chapter with only the core actionable prompts", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [],
      chapterPoints: [], // empty KPs must NOT create a KP todo
      activities: [],
      videosByMaterialId: new Map(),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    expect(res.totalCount).toBe(7);
    expect(res.doneCount).toBe(0);
    expect(res.percent).toBe(0);
    expect(res.stages.map((s) => s.label)).toEqual(["课件准备", "练习与测验", "开放安排"]);
    expect(res.todos.map((t) => t.actionKind)).toEqual([
      "upload_deck",
      "create_practice",
      "create_assessment",
      "open_release",
    ]);
  });

  it("after importing a ready PPT/PDF, prompts exactly 一键梳理, 生成配音, and 随堂测试", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      chapterPoints: [
        {
          id: 1,
          stable_id: "kp-1",
          chapter_id: 10,
          title: "变量定义",
          section: "1.1",
          brief: "",
          question_count: 0, // zero-question KP must NOT generate any reminder
          sources: [],
        },
      ],
      activities: [],
      videosByMaterialId: new Map([
        [501, makeVideo({ accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0 })],
      ]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    expect(res.doneCount).toBe(1);
    expect(res.totalCount).toBe(7);
    expect(res.stages[0].passed).toBe(1);
    expect(res.stages[0].total).toBe(4);
    const stage1Todos = res.todos.filter((t) => t.stage === 1);
    expect(stage1Todos.map((t) => t.actionLabel)).toEqual([
      "去一键梳理",
      "去生成配音",
      "去配置随堂",
    ]);
    expect(res.todos.some((t) => t.text.includes("知识点"))).toBe(false);
    expect(res.todos.some((t) => t.text.includes("视频"))).toBe(false);
    expect(res.todos.some((t) => t.text.includes("门槛"))).toBe(false);
  });

  it("reaches 100% ready when all 7 core steps pass (even with zero-question KPs, stale video, or high threshold)", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      chapterPoints: [
        {
          id: 1,
          stable_id: "kp-1",
          chapter_id: 10,
          title: "变量定义",
          section: "1.1",
          brief: "",
          question_count: 0,
          sources: [],
        },
      ],
      activities: [
        PUBLISHED_PRACTICE,
        PUBLISHED_ASSESSMENT,
        // Extra draft practice must NOT drop readiness once a published practice already exists
        { ...PUBLISHED_PRACTICE, id: "act-p-draft", title: "备用草稿练习", published: false },
      ],
      videosByMaterialId: new Map([[501, makeVideo()]]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([
        [
          100,
          [
            {
              chapter_id: 10,
              status: "published",
              opens_at: "2099-01-01T00:00:00Z",
            },
          ],
        ],
      ]),
      releasesLoaded: true,
    });

    expect(res.doneCount).toBe(7);
    expect(res.totalCount).toBe(7);
    expect(res.percent).toBe(100);
    expect(res.todos).toEqual([]);
    expect(res.stages.every((s) => s.done)).toBe(true);
  });

  it("holds readiness below 100% when content is ready but chapter is neither opened nor scheduled", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      activities: [PUBLISHED_PRACTICE, PUBLISHED_ASSESSMENT],
      videosByMaterialId: new Map([[501, makeVideo()]]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([
        [100, [{ chapter_id: 10, status: "paused", opens_at: null }]],
      ]),
      releasesLoaded: true,
    });

    expect(res.doneCount).toBe(6);
    expect(res.totalCount).toBe(7);
    expect(res.percent).toBe(86);
    expect(res.stages[0].done).toBe(true);
    expect(res.stages[1].done).toBe(true);
    expect(res.stages[2].done).toBe(false);
    expect(res.todos).toHaveLength(1);
    expect(res.todos[0].actionKind).toBe("open_release");
  });
});
