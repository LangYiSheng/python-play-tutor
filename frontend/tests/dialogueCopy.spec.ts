import { beforeEach, describe, expect, it } from "vitest";
import {
  chapterGoals,
  companionChapterClearedText,
  companionGoalText,
  greeting,
  farewell,
  taskKinds,
  type TaskChapter,
  type TaskKind,
} from "../src/shared/chapterTasks";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";
import {
  formatStudentAddress,
  pickRoleAllDoneGreeting,
  pickRoleEmptyGreeting,
  pickRoleFarewellChapterComplete,
  pickRoleFarewellPaused,
  pickRoleFarewellTaskDone,
  pickRoleFarewellUnlockNext,
  pickRoleLockedGreeting,
  pickRoleReadyGreeting,
  resetCopyHistory,
  roleChatLabel,
  roleSmallTalk,
  type CopyTimePhase,
} from "../src/shared/dialogueCopy";

function samplePool(count: number, draw: (rng: () => number) => string): string[] {
  const results: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < count; i += 1) {
      results.push(draw(() => i / count));
    }
  }
  return [...new Set(results)];
}

it.each(taskKinds)("directs %s visitors to the next chapter only after completion", kind => {
  const chapter: TaskChapter = makeTaskChapter({ id: 1, title: "变量", order_index: 1, completed: true, chapter_cleared: true, tasks: [] });
  const stage = { hasNext: true, nextChapterTitle: "循环", chapterCompleted: true, remainingRequiredKinds: [] as TaskKind[] };
  for (const text of [greeting([chapter], kind, {stage}).text, farewell([], [chapter], kind, [], {stage})]) {
    expect(text).toContain("听涛小屋门前往东走");
    expect(text).toContain("《循环》");
  }
  stage.chapterCompleted = false;
  stage.remainingRequiredKinds.push("objective");
  expect(greeting([chapter], kind, {stage}).text).toContain("客观题练习");
  stage.chapterCompleted = true;
  stage.hasNext = false;
  expect(greeting([chapter], kind, {stage}).text).toContain("收官");
  expect(greeting([chapter], kind, {stage}).text).not.toContain("东门");
});

describe("formatStudentAddress", () => {
  it("appends 同学 for Chinese and ASCII student names while trimming whitespace", () => {
    expect(formatStudentAddress("林青")).toBe("林青同学");
    expect(formatStudentAddress("  小松  ")).toBe("小松同学");
    expect(formatStudentAddress("Alice")).toBe("Alice 同学");
    expect(formatStudentAddress("  User01 ")).toBe("User01 同学");
    expect(formatStudentAddress("Bob Smith")).toBe("Bob Smith 同学");
  });

  it("returns empty string for missing or blank names", () => {
    expect(formatStudentAddress()).toBe("");
    expect(formatStudentAddress("")).toBe("");
    expect(formatStudentAddress("   \t\n  ")).toBe("");
  });

  it("preserves names that already end with student or staff honorifics without duplicating suffixes", () => {
    expect(formatStudentAddress("小明同学")).toBe("小明同学");
    expect(formatStudentAddress("  小明同学 ")).toBe("小明同学");
    expect(formatStudentAddress("教师体验学生")).toBe("教师体验学生");
    expect(formatStudentAddress("学生")).toBe("学生");
    expect(formatStudentAddress("王老师")).toBe("王老师");
    expect(formatStudentAddress("陈教授")).toBe("陈教授");
    expect(formatStudentAddress("李教练")).toBe("李教练");
    expect(formatStudentAddress("张镇长")).toBe("张镇长");
    expect(formatStudentAddress("林馆长")).toBe("林馆长");
    expect(formatStudentAddress("系统管理员")).toBe("系统管理员");
  });
});

describe("NPC main-quest copy vs deep smallTalk copy", () => {
  beforeEach(() => {
    resetCopyHistory();
  });

  it("keeps all 4 NPC main-quest pools concise (1-2 sentences) while retaining dynamic variables and atmosphere", () => {
    const phases: CopyTimePhase[] = ["dawn", "day", "dusk", "night"];

    for (const kind of taskKinds) {
      expect(roleChatLabel(kind, false).length).toBeGreaterThanOrEqual(4);
      expect(roleChatLabel(kind, true).length).toBeGreaterThanOrEqual(4);

      const readyLines = [
        ...samplePool(8, (rng) => pickRoleReadyGreeting(kind, { studentName: "小松", rng })),
        ...phases.flatMap((phase) =>
          samplePool(8, (rng) =>
            pickRoleReadyGreeting(kind, { phase, raining: true, studentName: "小松", rng }),
          ),
        ),
      ];
      const uniqueReady = [...new Set(readyLines)];
      expect(uniqueReady.length).toBeGreaterThanOrEqual(10);

      const allDoneLines = samplePool(6, (rng) =>
        pickRoleAllDoneGreeting(kind, { studentName: "小松", rng }),
      );
      const emptyLines = samplePool(6, (rng) =>
        pickRoleEmptyGreeting(kind, { studentName: "小松", rng }),
      );
      const lockedLines = samplePool(6, (rng) =>
        pickRoleLockedGreeting(kind, "初识变量", "阅读讲义", { studentName: "小松", rng }),
      );
      const chapterCompleteLines = samplePool(6, (rng) =>
        pickRoleFarewellChapterComplete(kind, "初识变量", { studentName: "小松", rng }),
      );
      const unlockNextLines = samplePool(6, (rng) =>
        pickRoleFarewellUnlockNext(kind, "教授", { studentName: "小松", rng }),
      );
      const taskDoneLines = samplePool(6, (rng) =>
        pickRoleFarewellTaskDone(kind, "变量基础", { studentName: "小松", rng }),
      );
      const pausedLines = samplePool(6, (rng) =>
        pickRoleFarewellPaused(kind, true, { studentName: "小松", rng }),
      );
      const farewellDoneLines = samplePool(6, (rng) =>
        pickRoleFarewellPaused(kind, false, { studentName: "小松", rng }),
      );

      for (const line of lockedLines) {
        expect(line).toContain("初识变量");
        expect(line).toContain("阅读讲义");
      }
      for (const line of chapterCompleteLines) {
        expect(line).toContain("初识变量");
      }
      for (const line of unlockNextLines) {
        expect(line).toContain("接下来可以去找教授了");
      }
      for (const line of taskDoneLines) {
        expect(line).toContain("变量基础");
      }

      const allMainLines = [
        ...uniqueReady,
        ...allDoneLines,
        ...emptyLines,
        ...lockedLines,
        ...chapterCompleteLines,
        ...unlockNextLines,
        ...taskDoneLines,
        ...pausedLines,
        ...farewellDoneLines,
      ];

      for (const line of allMainLines) {
        expect(line).not.toContain("\n\n");
        expect(line.length).toBeGreaterThanOrEqual(18);
        expect(line.length).toBeLessThanOrEqual(62);
      }
    }
  });

  it("provides 8-10 rich two-paragraph smallTalk entries per NPC without immediate repeats", () => {
    for (const kind of taskKinds) {
      const seen = new Set<string>();
      let previous = "";
      for (let i = 0; i < 24; i += 1) {
        const line = roleSmallTalk(kind, {
          studentName: "林青",
          rng: () => (i % 9) / 9,
        });
        expect(line).not.toBe(previous);
        previous = line;
        seen.add(line);
      }

      expect(seen.size).toBeGreaterThanOrEqual(8);

      const mainSample = samplePool(6, (rng) =>
        pickRoleReadyGreeting(kind, { studentName: "林青", rng }),
      );
      const avgMainLen =
        mainSample.reduce((sum, item) => sum + item.length, 0) / mainSample.length;
      const smallTalkList = [...seen];
      const avgSmallTalkLen =
        smallTalkList.reduce((sum, item) => sum + item.length, 0) / smallTalkList.length;

      expect(avgSmallTalkLen).toBeGreaterThan(avgMainLen * 2.5);

      for (const entry of smallTalkList) {
        const paragraphs = entry.split("\n\n");
        expect(paragraphs).toHaveLength(2);
        expect(paragraphs[0]!.trim().length).toBeGreaterThan(25);
        expect(paragraphs[1]!.trim().length).toBeGreaterThan(25);
        expect(entry.length).toBeGreaterThanOrEqual(100);
        expect(entry.length).toBeLessThanOrEqual(190);
      }
    }
  });

  it("formats student addresses cleanly across named, suffixed, and empty student names without punctuation defects", () => {
    const collectAllForName = (kind: TaskKind, studentName?: string): string[] => [
      ...samplePool(8, (rng) =>
        pickRoleReadyGreeting(kind, { phase: "dawn", studentName, rng }),
      ),
      ...samplePool(8, (rng) =>
        pickRoleReadyGreeting(kind, { phase: "day", studentName, rng }),
      ),
      ...samplePool(8, (rng) =>
        pickRoleReadyGreeting(kind, { phase: "night", studentName, rng }),
      ),
      ...samplePool(6, (rng) => pickRoleAllDoneGreeting(kind, { studentName, rng })),
      ...samplePool(6, (rng) => pickRoleEmptyGreeting(kind, { studentName, rng })),
      ...samplePool(6, (rng) =>
        pickRoleLockedGreeting(kind, "第一章", "前置阅读", { studentName, rng }),
      ),
      ...samplePool(6, (rng) =>
        pickRoleFarewellChapterComplete(kind, "第一章", { studentName, rng }),
      ),
      ...samplePool(6, (rng) =>
        pickRoleFarewellUnlockNext(kind, "教授", { studentName, rng }),
      ),
      ...samplePool(6, (rng) =>
        pickRoleFarewellTaskDone(kind, "小练习", { studentName, rng }),
      ),
      ...samplePool(6, (rng) => pickRoleFarewellPaused(kind, true, { studentName, rng })),
      ...samplePool(6, (rng) => pickRoleFarewellPaused(kind, false, { studentName, rng })),
      ...samplePool(12, (rng) => roleSmallTalk(kind, { studentName, rng })),
    ];

    for (const kind of taskKinds) {
      const namedCn = collectAllForName(kind, "小松");
      expect(
        samplePool(8, (rng) => pickRoleReadyGreeting(kind, { studentName: "小松", rng })).some(
          (line) => line.includes("小松同学"),
        ),
      ).toBe(true);
      expect(
        samplePool(12, (rng) => roleSmallTalk(kind, { studentName: "小松", rng })).some((line) =>
          line.includes("小松同学"),
        ),
      ).toBe(true);
      for (const line of namedCn) {
        expect(line).not.toContain("同学同学");
        expect(line).not.toMatch(/，，|，。|，？|，！|^，/u);
      }

      const namedEn = collectAllForName(kind, "Alice");
      expect(namedEn.some((line) => line.includes("Alice 同学"))).toBe(true);
      for (const line of namedEn) {
        expect(line).not.toContain("Alice同学");
        expect(line).not.toContain("同学同学");
      }

      const previewStudent = collectAllForName(kind, "教师体验学生");
      expect(previewStudent.some((line) => line.includes("教师体验学生"))).toBe(true);
      for (const line of previewStudent) {
        expect(line).not.toContain("教师体验学生同学");
      }

      const emptyNamed = collectAllForName(kind, "   ");
      for (const line of emptyNamed) {
        expect(line).not.toContain("同学");
        expect(line).not.toMatch(/，，|，。|，？|，！|^，|\n\n，/u);
      }
    }
  });
});

describe("HUD Style 4 companion guidance copy", () => {
  it("produces natural companion lines for every learning state without mechanical拼接 sentences", () => {
    expect(companionGoalText("reading")).toBe("馆长在图书馆等你，读课件可拿星");
    expect(
      companionGoalText("reading", {
        task: makeChapterTask({
          id: "read-retry",
          title: "变量课件",
          kind: "reading",
          stars: 2,
          inline_exercise_total: 2,
          inline_exercise_answered: 2,
          inline_exercise_correct: 1,
        }),
      }),
    ).toBe("馆长留了随堂小测，改对就能满星");
    expect(companionGoalText("reading", { task: makeChapterTask({
      id: "reading", kind: "reading", title: "课件", stars: 1, inline_exercise_total: 4,
      inline_exercise_answered: 1, inline_exercise_correct: 0,
    }) })).toContain("继续阅读并订正随堂小测");
    expect(companionGoalText("objective")).toBe("教授在练习屋等你，做练习拿星星");
    expect(companionGoalText("programming")).toBe("教练在编程实验室等你，写代码拿星星");
    expect(companionGoalText("assessment")).toBe("镇长备好了章节测验，随时可考");
    expect(companionGoalText("assessment", { pendingGrading: true })).toBe(
      "镇长正在批阅测验，稍候查看结果",
    );
    expect(companionGoalText("assessment", { pendingAmendmentCount: 3 })).toBe(
      "镇长更新了 3 道题，回来补完吧",
    );
    expect(companionGoalText("assessment", { pendingAmendmentCount: 0 })).toBe(
      "镇长更新了测验，回来补完吧",
    );
    expect(companionChapterClearedText({ nextChapterOrder: 2 })).toBe(
      "第 2 章已开放，去广场出发吧",
    );
    expect(companionChapterClearedText()).toBe("本章已通关，随时可去训练场巩固");
    expect(companionChapterClearedText({ noOpenChapters: true })).toBe(
      "老师还没开放章节，先在镇里逛逛吧",
    );

    const chapter = makeTaskChapter({
      id: 1,
      title: "初识变量",
      order_index: 1,
      earned_stars: 1,
      threshold_stars: 6,
      boss_unlocked: false,
      next_star_recommendation: {
        task_id: "obj-1",
        npc_key: "professor",
        text: "开启新一轮练习，按本轮正确率计星",
      },
      tasks: [
        makeChapterTask({
          id: "obj-1",
          title: "客观题",
          kind: "objective",
          stars: 0,
          next_star_hint: "开启新一轮练习，按本轮正确率计星",
        }),
        makeChapterTask({
          id: "prog-1",
          title: "编程题",
          kind: "programming",
          stars: 0,
          next_star_hint: "提交通过更多公开样例的程序",
        }),
      ],
    });
    const goals = chapterGoals([chapter]);
    expect(goals.map((g) => g.title)).toEqual([
      "教授在练习屋等你，做练习拿星星",
      "教练在编程实验室等你，写代码拿星星",
    ]);
    for (const g of goals) {
      expect(g.title).not.toContain("拜访教授");
      expect(g.title).not.toContain("开启新一轮练习");
    }
  });
});
