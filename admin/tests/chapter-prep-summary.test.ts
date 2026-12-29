import { describe, expect, it } from "vitest";
import {
  computeChapterPrepSummary,
  formatPrepProgressSummary,
  groupChapterPrepTodos,
  WAITING_DECK_BADGE_LABEL,
} from "@/features/chapter-studio/chapter-prep-summary";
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

describe("computeChapterPrepSummary (unified 6-step content readiness + independent release status)", () => {
  it("reports 0% on a brand-new chapter with all 6 unmet content items matching totalCount (excluding release from prep percent)", () => {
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

    expect(res.totalCount).toBe(6);
    expect(res.doneCount).toBe(0);
    expect(res.percent).toBe(0);
    expect(res.todos).toHaveLength(6);
    expect(res.doneCount + res.todoCount).toBe(res.totalCount);
    expect(res.stages.map((s) => s.label)).toEqual(["课件准备", "练习与测验", "开放安排"]);
    expect(res.stages[0].todoCount).toBe(4);
    expect(res.stages[1].todoCount).toBe(2);
    expect(res.todos.map((t) => t.key)).toEqual([
      "decks-missing",
      "script-waiting-deck",
      "audio-waiting-deck",
      "inserted-waiting-deck",
      "practices-empty",
      "assessment-empty",
    ]);
    expect(res.todos.filter((t) => t.actionKind).map((t) => t.actionKind)).toEqual([
      "upload_deck",
      "create_practice",
      "create_assessment",
    ]);
    expect(res.releaseReady).toBe(false);
    expect(res.releaseTodo?.actionKind).toBe("open_release");
  });

  it("keeps doneCount + todoCount === totalCount (1 + 5 = 6) when a chapter has a published practice but no deck yet", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [],
      activities: [PUBLISHED_PRACTICE],
      videosByMaterialId: new Map(),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    expect(res.doneCount).toBe(1);
    expect(res.totalCount).toBe(6);
    expect(res.percent).toBe(17);
    expect(res.todoCount).toBe(5);
    expect(res.todos).toHaveLength(5);
    expect(res.doneCount + res.todos.length).toBe(res.totalCount);
    expect(res.todos.map((t) => t.key)).toEqual([
      "decks-missing",
      "script-waiting-deck",
      "audio-waiting-deck",
      "inserted-waiting-deck",
      "assessment-empty",
    ]);
  });

  it("after importing a ready PPT/PDF, reports 1/6 = 17% and prompts 一键梳理, 生成配音, and 随堂测试", () => {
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
    expect(res.totalCount).toBe(6);
    expect(res.percent).toBe(17);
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

  it("reaches 100% (6/6) ready when all 6 content steps pass and keeps release status consistent", () => {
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

    expect(res.doneCount).toBe(6);
    expect(res.totalCount).toBe(6);
    expect(res.percent).toBe(100);
    expect(res.todos).toEqual([]);
    expect(res.releaseReady).toBe(true);
    expect(res.releaseTodo).toBeNull();
    expect(res.stages.every((s) => s.done)).toBe(true);
  });

  it("keeps prep percent & todos identical regardless of classroom open/paused release state", () => {
    const baseInput = {
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      activities: [PUBLISHED_PRACTICE], // missing assessment -> 5/6 = 83%
      videosByMaterialId: new Map([[501, makeVideo()]]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesLoaded: true,
    };

    const opened = computeChapterPrepSummary({
      ...baseInput,
      releasesByClassroom: new Map([
        [100, [{ chapter_id: 10, status: "published", opens_at: null }]],
      ]),
    });
    const paused = computeChapterPrepSummary({
      ...baseInput,
      releasesByClassroom: new Map([
        [100, [{ chapter_id: 10, status: "paused", opens_at: null }]],
      ]),
    });
    const noClassroom = computeChapterPrepSummary({
      ...baseInput,
      activeClassrooms: [],
      refClassroom: null,
      releasesByClassroom: new Map(),
      releasesLoaded: false,
    });

    for (const res of [opened, paused, noClassroom]) {
      expect(res.doneCount).toBe(5);
      expect(res.totalCount).toBe(6);
      expect(res.percent).toBe(83);
      expect(res.todos.map((t) => t.key)).toEqual(["assessment-empty"]);
    }
    expect(opened.releaseReady).toBe(true);
    expect(opened.releaseTodo).toBeNull();
    expect(paused.releaseReady).toBe(false);
    expect(paused.releaseTodo?.actionKind).toBe("open_release");
    expect(paused.stages[2].done).toBe(false);
  });

  it("groups script work by deck in the authoring preview regardless of pending page count", () => {
    const chapterMaterials = [601, 602, 603].map((id) => ({ ...READY_DECK, id }));
    const result = computeChapterPrepSummary({
      reviewByDeck: true,
      chapter: BASE_CHAPTER,
      chapterMaterials,
      activities: [],
      videosByMaterialId: new Map(chapterMaterials.map(({ id }, index) => [
        id, makeVideo({ material_id: id, total_pages: 10, accepted_pages: [0, 4, 10][index] }),
      ])),
      activeClassrooms: [BASE_CLASSROOM],
      releasesByClassroom: new Map(),
      releasesLoaded: true,
    });
    expect(result.checks.find((item) => item.key === "script")?.detail).toBe("2 份课件讲稿待审");
    const scripts = result.todos.filter((t) => t.actionKind === "open_deck_script");
    expect(scripts.map((t) => t.materialId)).toEqual([601, 602]);
    expect(scripts.every((t) => t.actionLabel === "审核整份")).toBe(true);
  });

  it("formats explicit category/todo units and groups multi-deck todos by courseware name", () => {
    const deckA: Material = { ...READY_DECK, id: 601, title: "2-1列表.pptx", kind: "presentation" };
    const deckB: Material = { ...READY_DECK, id: 602, title: "2-2字典讲义.pdf", kind: "pdf" };
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [deckA, deckB],
      activities: [PUBLISHED_PRACTICE, PUBLISHED_ASSESSMENT],
      videosByMaterialId: new Map([
        [601, makeVideo({ material_id: 601, title: deckA.title, accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0 })],
        [602, makeVideo({ material_id: 602, title: deckB.title, kind: "pdf", accepted_pages: 4, playable_pages: 0, inserted_exercise_count: 0 })],
      ]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    // 3/6 categories done (decks ready, practice, assessment) = 50%, 5 concrete todos across 2 decks + inserted test
    expect(res.doneCount).toBe(3);
    expect(res.totalCount).toBe(6);
    expect(res.percent).toBe(50);
    expect(res.todoCount).toBe(5);
    expect(formatPrepProgressSummary(res)).toBe("已完成 3/6 类准备 · 5 项待办");

    const grouped = groupChapterPrepTodos(res.todos);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({
      kind: "deck_group",
      materialId: 601,
      materialTitle: "2-1列表.pptx",
      materialKind: "presentation",
    });
    if (grouped[0].kind === "deck_group") {
      expect(grouped[0].items.map((t) => t.shortText)).toEqual([
        "尚未一键梳理",
        "尚未生成配音",
        "尚未配置随堂测试",
      ]);
    }
    expect(grouped[1]).toMatchObject({
      kind: "deck_group",
      materialId: 602,
      materialTitle: "2-2字典讲义.pdf",
      materialKind: "pdf",
    });
    if (grouped[1].kind === "deck_group") {
      expect(grouped[1].items.map((t) => t.shortText)).toEqual(["有 6 页讲稿待审校", "尚未生成配音"]);
    }

    // Total concrete todo items are strictly preserved after grouping
    const totalGroupedItems = grouped.reduce(
      (sum, entry) => sum + (entry.kind === "item" ? 1 : entry.items.length),
      0,
    );
    expect(totalGroupedItems).toBe(res.todos.length);
  });

  it("groups 尚未配置随堂测试 into the single ready deck group alongside script and audio todos", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      activities: [],
      videosByMaterialId: new Map([
        [501, makeVideo({ accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0 })],
      ]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    const grouped = groupChapterPrepTodos(res.todos);
    expect(grouped.map((g) => g.kind)).toEqual(["deck_group", "item", "item"]);
    expect(grouped[0]).toMatchObject({
      kind: "deck_group",
      materialId: READY_DECK.id,
      materialTitle: READY_DECK.title,
      materialKind: READY_DECK.kind,
    });
    if (grouped[0].kind === "deck_group") {
      expect(grouped[0].items.map((t) => t.shortText)).toEqual([
        "尚未一键梳理",
        "尚未生成配音",
        "尚未配置随堂测试",
      ]);
    }
  });

  it("never jumps to 50% when a newly ready deck lacks fresh /videos stats (missing entry, stale processing record, or undefined map)", () => {
    const deckWithPageCount = {
      ...READY_DECK,
      id: 701,
      title: "第一章计算工具与计算思维.pptx",
      page_count: 14,
    } as Material;

    const scenarios: Array<{
      label: string;
      videosByMaterialId?: Map<number, CourseVideoItem>;
    }> = [
      { label: "missing entry in videos map", videosByMaterialId: new Map() },
      {
        label: "stale processing entry with total_pages=0",
        videosByMaterialId: new Map([
          [
            701,
            makeVideo({
              material_id: 701,
              title: deckWithPageCount.title,
              status: "processing",
              total_pages: 0,
              accepted_pages: 0,
              playable_pages: 0,
              inserted_exercise_count: 0,
            }),
          ],
        ]),
      },
      { label: "undefined videos map", videosByMaterialId: undefined },
    ];

    for (const scenario of scenarios) {
      const res = computeChapterPrepSummary({
        chapter: BASE_CHAPTER,
        chapterMaterials: [deckWithPageCount],
        activities: [],
        videosByMaterialId: scenario.videosByMaterialId,
        activeClassrooms: [BASE_CLASSROOM],
        refClassroom: BASE_CLASSROOM,
        releasesByClassroom: new Map([[100, []]]),
        releasesLoaded: true,
      });

      expect(res.doneCount, scenario.label).toBe(1);
      expect(res.totalCount, scenario.label).toBe(6);
      expect(res.percent, scenario.label).toBe(17);
      const grouped = groupChapterPrepTodos(res.todos);
      expect(grouped[0], scenario.label).toMatchObject({
        kind: "deck_group",
        materialId: 701,
        materialTitle: "第一章计算工具与计算思维.pptx",
      });
      if (grouped[0].kind === "deck_group") {
        expect(grouped[0].items.map((t) => t.shortText), scenario.label).toEqual([
          "尚未一键梳理",
          "尚未生成配音",
          "尚未配置随堂测试",
        ]);
        expect(grouped[0].items[0].sub, scenario.label).toContain("共 14 页");
      }
    }
  });

  it("separates the 3 deck-dependent items under 上传课件后可处理 on no-deck chapters", () => {
    const res = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [],
      activities: [PUBLISHED_PRACTICE],
      videosByMaterialId: new Map(),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    expect(formatPrepProgressSummary(res)).toBe("已完成 1/6 类准备 · 5 项待办");
    const grouped = groupChapterPrepTodos(res.todos);
    expect(grouped.map((g) => g.kind)).toEqual(["item", "waiting_deck_group", "item"]);
    expect(grouped[0]).toMatchObject({ kind: "item", key: "decks-missing" });
    expect(grouped[1]).toMatchObject({
      kind: "waiting_deck_group",
      badgeLabel: WAITING_DECK_BADGE_LABEL,
    });
    if (grouped[1].kind === "waiting_deck_group") {
      expect(grouped[1].items.map((t) => t.key)).toEqual([
        "script-waiting-deck",
        "audio-waiting-deck",
        "inserted-waiting-deck",
      ]);
      expect(grouped[1].items.every((t) => t.requiresDeck)).toBe(true);
    }
    expect(grouped[2]).toMatchObject({ kind: "item", key: "assessment-empty" });
  });

  it("populates 6 structured checks in fixed order matching doneCount, detail strings, and primary todo actions", () => {
    const partialRes = computeChapterPrepSummary({
      chapter: BASE_CHAPTER,
      chapterMaterials: [READY_DECK],
      activities: [
        PUBLISHED_PRACTICE,
        { ...PUBLISHED_ASSESSMENT, id: "act-a-draft", published: false },
      ],
      videosByMaterialId: new Map([
        [
          501,
          makeVideo({
            total_pages: 4,
            accepted_pages: 4,
            playable_pages: 4,
            inserted_exercise_count: 0,
          }),
        ],
      ]),
      activeClassrooms: [BASE_CLASSROOM],
      refClassroom: BASE_CLASSROOM,
      releasesByClassroom: new Map([[100, []]]),
      releasesLoaded: true,
    });

    expect(partialRes.checks.map((c) => c.key)).toEqual([
      "deck",
      "script",
      "audio",
      "inserted",
      "practice",
      "assessment",
    ]);
    expect(partialRes.checks.map((c) => c.label)).toEqual([
      "课件就绪",
      "讲稿梳理",
      "语音配音",
      "随堂测试",
      "闯关练习",
      "章末测验",
    ]);
    expect(partialRes.checks.map((c) => c.done)).toEqual([
      true,
      true,
      true,
      false,
      true,
      false,
    ]);
    expect(partialRes.doneCount).toBe(partialRes.checks.filter((c) => c.done).length);
    expect(partialRes.totalCount).toBe(6);
    expect(partialRes.percent).toBe(67);
    expect(partialRes.checks[1].detail).toBe("已审 4/4 页");
    expect(partialRes.checks[2].detail).toBe("已配音 4/4 页");
    expect(partialRes.checks[3].detail).toBe("尚未配置随堂小测");
    expect(partialRes.checks[3].todo?.actionKind).toBe("open_deck_inserted");
    expect(partialRes.checks[3].todo?.actionLabel).toBe("去配置随堂");
    expect(partialRes.checks[4].detail).toBe("已发布 1 项");
    expect(partialRes.checks[4].todo).toBeNull();
    expect(partialRes.checks[5].detail).toBe("1 场草稿待发布");
    expect(partialRes.checks[5].todo?.actionKind).toBe("publish_activity");
  });
});
