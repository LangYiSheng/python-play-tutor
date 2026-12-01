import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CoursewarePage } from "../src/features/courseware/courseware-page";
import { render } from "./render-with-toasts";

const chapter = { id: 17, title: "基础语法", order_index: 1, owner_id: 2 };
const deck = {
  id: 9,
  title: "变量与表达式课件",
  kind: "presentation",
  status: "ready",
  chapter_ids: [17],
  owner_id: 2,
};

const sampleNarrations = {
  material_id: 9,
  title: deck.title,
  pages: [1, 2, 3].map((n) => ({
    page_no: n,
    title: n === 1 ? "封面导入" : n === 2 ? "变量绑定机制" : "命名规则与示例",
    has_text: true,
    source_chars: 18,
    source_text: `第 ${n} 页原文`,
    raw_text: `第 ${n} 页原文`,
    digest: {
      title: n === 1 ? "封面导入" : n === 2 ? "变量绑定机制" : "命名规则与示例",
      topic: `主题 ${n}`,
      tags: ["变量"],
      text: `第 ${n} 页整理稿`,
      status: "draft",
      source: "ai",
      image_state: "none",
      model: "m",
    },
    narration: {
      text: `第 ${n} 页讲解稿`,
      target_seconds: 60,
      status: "accepted",
      source: "ai_generated",
      model: "m",
      image_used: false,
      anchors: [],
      edited_by_teacher: false,
      reviewed_at: null,
      stale_reason: null,
    },
  })),
  coverage: { pages: 3, covered: 3, missing: 0, draft: 0, accepted: 3, rejected: 0, unavailable: 0, stale: 0 },
};

const sampleKnowledge = {
  chapters: [
    {
      id: 17,
      stable_id: "ch-17",
      title: "基础语法",
      order_index: 1,
      materials: [{ id: 9, stable_id: "m-9", title: deck.title, kind: "presentation", pages: 3 }],
      points: [
        {
          id: 81,
          stable_id: "kp-81",
          chapter_id: 17,
          title: "变量概念",
          section: "1.1 变量",
          brief: "理解变量引用与绑定",
          question_count: 2,
          sources: [{ material_id: 9, material_title: deck.title, pages: [2] }],
        },
        {
          id: 82,
          stable_id: "kp-82",
          chapter_id: 17,
          title: "命名规则",
          section: "1.2 标识符",
          brief: "合法变量名规范",
          question_count: 0,
          sources: [{ material_id: 9, material_title: deck.title, pages: [3] }],
        },
      ],
    },
  ],
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState({}, "", "/");
});

it("simplifies chapter tree actions into compact dropdown, animates collapse, and runs interactive page tour", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) {
      return json({
        available: true,
        voice: "Meilin",
        voice_name: "美琳",
        effective_speed: 1,
        model: "tts-1",
        pages: [],
      });
    }
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 3, items: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  // Permanent edit/delete chapter icon buttons are replaced by a compact dropdown trigger
  expect(within(tree).queryByRole("button", { name: "编辑基础语法" })).not.toBeInTheDocument();
  expect(within(tree).queryByRole("button", { name: "删除基础语法" })).not.toBeInTheDocument();

  // Compact chapter dropdown menu provides upload/edit/delete
  await user.click(within(tree).getByRole("button", { name: "更多章节操作：基础语法" }));
  expect(await screen.findByRole("menuitem", { name: "上传资料到此章" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "编辑章节" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "删除章节" })).toBeVisible();
  await user.keyboard("{Escape}");

  // Chapter list uses smooth CSS Grid collapse and hides items via aria-hidden when collapsed
  expect(within(tree).getByRole("button", { name: /变量与表达式课件/ })).toBeVisible();
  await user.click(within(tree).getByRole("button", { name: "折叠基础语法" }));
  expect(within(tree).queryByRole("button", { name: /变量与表达式课件/ })).not.toBeInTheDocument();
  await user.click(within(tree).getByRole("button", { name: "展开基础语法" }));
  expect(within(tree).getByRole("button", { name: /变量与表达式课件/ })).toBeVisible();

  // Smooth sidebar collapse keeps wrapper in DOM with aria-hidden & inert
  await user.click(within(tree).getByRole("button", { name: "收起左侧目录" }));
  expect(screen.queryByRole("complementary", { name: "章节与资料目录" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开章节目录" }));
  expect(screen.getByRole("complementary", { name: "章节与资料目录" })).toBeVisible();

  // Open material workspace and test '?' interactive animated tour
  await user.click(screen.getByRole("button", { name: "打开工作区" }));
  expect(await screen.findByRole("tab", { name: "原文整理" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "随堂练习" })).toBeVisible();
  expect(screen.queryByRole("tab", { name: "错点统计" })).not.toBeInTheDocument();

  // Top bar moves low-frequency actions into '更多' dropdown
  await user.click(screen.getByRole("button", { name: "更多资料操作" }));
  expect(await screen.findByRole("menuitem", { name: "预览原件" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "编辑资料" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "删除资料" })).toBeVisible();
  await user.keyboard("{Escape}");

  // Open '?' tour dialog, step through, and jump directly to Step 4 ('随堂练习')
  await user.click(screen.getByRole("button", { name: "页面使用教程" }));
  const tourDialog = await screen.findByRole("dialog", { name: "课件工作台使用教程" });
  expect(within(tourDialog).getByText("第 1 / 4 步")).toBeVisible();

  await user.click(within(tourDialog).getByRole("button", { name: "下一步" }));
  expect(within(tourDialog).getByText("第 2 / 4 步")).toBeVisible();

  // Click step 3 directly and jump to voice settings
  await user.click(within(tourDialog).getByRole("button", { name: /选音色、配音与试听/ }));
  expect(within(tourDialog).getByText("第 3 / 4 步")).toBeVisible();
  await user.click(within(tourDialog).getByRole("button", { name: "前往这一步" }));
  expect(await screen.findByRole("button", { name: "测算节奏" })).toBeVisible();

  // Reopen tour and jump from step 4 to '随堂练习' tab
  await user.click(screen.getByRole("button", { name: "页面使用教程" }));
  const tourAgain = await screen.findByRole("dialog", { name: "课件工作台使用教程" });
  await user.click(within(tourAgain).getByRole("button", { name: /随堂练习插页编排/ }));
  await user.click(within(tourAgain).getByRole("button", { name: "前往这一步" }));
  expect(await screen.findByRole("button", { name: "按知识点一键推荐插页" })).toBeVisible();
});

it("supports recommending inserted pages, manual creation, required toggles, slide rail badge, and AI draft approval", async () => {
  let storedItems: Array<Record<string, unknown>> = [];
  const calls: { url: string; method: string; body?: unknown }[] = [];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method !== "GET") calls.push({ url: url.pathname, method, body });

    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });

    if (url.pathname.endsWith("/inserted-pages") && method === "GET") {
      return json({ material_id: 9, total_pages: 3, items: storedItems });
    }
    if (url.pathname.endsWith("/inserted-pages/recommend") && method === "POST") {
      return json({
        material_id: 9,
        has_knowledge_points: true,
        recommendations: [
          {
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            section: "1.1 变量",
            pages: [2],
            after_page_no: 2,
            review_page_no: 2,
            title: "变量概念 · 随堂练习",
            already_exists: false,
            available_ready_count: 1,
            recommended_questions: [
              {
                id: "q-ready-1",
                title: "变量绑定基础题",
                kind: "single_choice",
                prompt: "Python 中变量本质上是？",
                options: ["对象引用", "内存地址常量"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            needs_ai_generation: false,
          },
          {
            knowledge_point_id: 82,
            knowledge_point_title: "命名规则",
            section: "1.2 标识符",
            pages: [3],
            after_page_no: 3,
            review_page_no: 3,
            title: "命名规则 · 随堂练习",
            already_exists: false,
            available_ready_count: 0,
            recommended_questions: [],
            needs_ai_generation: true,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/apply-recommendations") && method === "POST") {
      const created = {
        id: 101,
        material_id: 9,
        after_page_no: 2,
        sort_order: 0,
        block_type: "exercise",
        title: "变量概念 · 随堂练习",
        knowledge_point_id: 81,
        knowledge_point_title: "变量概念",
        review_page_no: 2,
        required: false,
        config: { question_ids: ["q-ready-1"] },
        questions: [
          {
            id: "q-ready-1",
            title: "变量绑定基础题",
            kind: "single_choice",
            prompt: "Python 中变量本质上是？",
            options: ["对象引用", "内存地址常量"],
            status: "ready",
            knowledge_point_ids: [81],
          },
        ],
        missing_question_ids: [],
      };
      storedItems = [created];
      return json({ created: [created], items: storedItems }, 201);
    }
    if (url.pathname.endsWith("/inserted-pages/required") && method === "PATCH") {
      const req = body as { required: boolean; page_ids?: number[] };
      storedItems = storedItems.map((item) => {
        if (!req.page_ids || req.page_ids.includes(item.id as number)) {
          return { ...item, required: req.required };
        }
        return item;
      });
      return json({ updated: storedItems.length, required: req.required, items: storedItems });
    }
    if (url.pathname.endsWith("/inserted-pages/candidate-questions") && method === "GET") {
      return json({
        items: [
          {
            id: "q-bank-2",
            title: "变量动态类型题",
            kind: "boolean",
            prompt: "Python 变量在使用前无需显式声明类型。",
            options: ["正确", "错误"],
            status: "ready",
            knowledge_point_ids: [81],
            matched_knowledge_point: true,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages") && method === "POST") {
      const created = {
        id: 103,
        material_id: 9,
        after_page_no: (body as { after_page_no: number }).after_page_no,
        sort_order: 0,
        block_type: "exercise",
        title: (body as { title?: string }).title || "第 1 页随堂练习",
        knowledge_point_id: (body as { knowledge_point_id?: number | null }).knowledge_point_id ?? null,
        knowledge_point_title: null,
        review_page_no: (body as { review_page_no?: number | null }).review_page_no ?? 1,
        required: Boolean((body as { required?: boolean }).required),
        config: { question_ids: ["q-bank-2"] },
        questions: [
          {
            id: "q-bank-2",
            title: "变量动态类型题",
            kind: "boolean",
            prompt: "Python 变量在使用前无需显式声明类型。",
            options: ["正确", "错误"],
            status: "ready",
            knowledge_point_ids: [81],
          },
        ],
        missing_question_ids: [],
      };
      storedItems = [...storedItems, created];
      return json(created, 201);
    }
    if (url.pathname.endsWith("/inserted-pages/ai-draft") && method === "POST") {
      return json({
        drafts: [
          {
            temp_id: "draft-1",
            title: "合法标识符判断",
            kind: "single_choice",
            prompt: "下列哪个是合法的 Python 变量名？",
            options: ["user_name", "2name"],
            answer: "user_name",
            explanation: "变量名不能以数字开头。",
            difficulty: "易",
            page_no: 3,
          },
        ],
        skipped: 0,
      });
    }
    if (url.pathname.endsWith("/inserted-pages/approve-and-insert") && method === "POST") {
      const createdPage = {
        id: 102,
        material_id: 9,
        after_page_no: 3,
        sort_order: 0,
        block_type: "exercise",
        title: "命名规则 · 随堂练习",
        knowledge_point_id: 82,
        knowledge_point_title: "命名规则",
        review_page_no: 3,
        required: false,
        config: { question_ids: ["q-ai-1"] },
        questions: [
          {
            id: "q-ai-1",
            title: "合法标识符判断",
            kind: "single_choice",
            prompt: "下列哪个是合法的 Python 变量名？（已审校）",
            options: ["user_name", "2name"],
            status: "ready",
            knowledge_point_ids: [82],
          },
        ],
        missing_question_ids: [],
      };
      storedItems = [...storedItems, createdPage];
      return json(
        {
          created_questions: createdPage.questions,
          inserted_page: createdPage,
        },
        201,
      );
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));

  // Switch to '随堂练习' tab and run one-click recommend
  await user.click(await screen.findByRole("tab", { name: "随堂练习" }));
  await user.click(await screen.findByRole("button", { name: "按知识点一键推荐插页" }));

  const recDialog = await screen.findByRole("dialog", { name: "按知识点一键推荐随堂练习页" });
  expect(await within(recDialog).findByText("变量绑定基础题")).toBeVisible();
  expect(within(recDialog).getByText(/题库暂无就绪客观题/)).toBeVisible();
  await user.click(within(recDialog).getByRole("button", { name: /批量创建插页（1）/ }));

  await waitFor(() =>
    expect(calls.some((c) => c.url.endsWith("/inserted-pages/apply-recommendations"))).toBe(true),
  );
  const insertedTab1 = await screen.findByRole("tab", { name: /^随堂练习\s*1$/ });
  expect(insertedTab1).toBeVisible();
  expect(insertedTab1.textContent).not.toContain("（1）");
  expect(insertedTab1.querySelector('[data-slot="badge"]')).toHaveTextContent("1");

  // Outline exercise card aligns flush with normal PPT rows (no ml-3 indent)
  const outlineAside = screen.getByLabelText("课件与插页页面大纲");
  const outlineCard = within(outlineAside).getByText("变量概念 · 随堂练习").closest("div.rounded-lg")!;
  expect(outlineCard.className).not.toContain("ml-3");

  // Verify slide rail embeds inserted page as an independent full-width row (no '练1' badge)
  // Single-click arms it with hint; clicking another slide cancels arming; second click or double-click jumps to editor
  await user.click(screen.getByRole("tab", { name: "原文整理" }));
  const rail = await screen.findByLabelText("幻灯片页码概览");
  expect(within(rail).queryByText(/^练\d*$/)).not.toBeInTheDocument();
  const railExerciseRow = await within(rail).findByRole("button", { name: /变量概念 · 随堂练习/ });
  expect(railExerciseRow).toHaveAttribute("aria-pressed", "false");

  await user.click(railExerciseRow);
  expect(railExerciseRow).toHaveAttribute("aria-pressed", "true");
  expect(within(rail).getByText("再点一次前往编辑随堂练习")).toBeVisible();
  expect(screen.queryByLabelText("随堂练习插页配置")).not.toBeInTheDocument();

  // Clicking another slide disarms the exercise row
  await user.click(within(rail).getByRole("button", { name: /第 1 页/ }));
  expect(within(rail).queryByText("再点一次前往编辑随堂练习")).not.toBeInTheDocument();

  // Clicking twice opens the inserted page editor
  await user.click(railExerciseRow);
  expect(within(rail).getByText("再点一次前往编辑随堂练习")).toBeVisible();
  await user.click(railExerciseRow);
  expect(await screen.findByLabelText("随堂练习插页配置")).toBeVisible();

  // Double-clicking directly opens the inserted page editor too
  await user.click(screen.getByRole("tab", { name: "原文整理" }));
  const railAgain = await screen.findByLabelText("幻灯片页码概览");
  fireEvent.doubleClick(within(railAgain).getByRole("button", { name: /变量概念 · 随堂练习/ }));
  expect(await screen.findByLabelText("随堂练习插页配置")).toBeVisible();

  // Single-page required switch invokes PATCH /required with page_ids
  const singleRequiredCheckbox = screen.getByRole("checkbox", { name: "需完成作答后继续翻页" });
  await user.click(singleRequiredCheckbox);
  await waitFor(() =>
    expect(calls).toContainEqual({
      url: "/api/teacher/courses/12/materials/9/inserted-pages/required",
      method: "PATCH",
      body: { required: true, page_ids: [101] },
    }),
  );

  // Courseware-level batch required dropdown cancels required for all pages
  await user.click(screen.getByRole("button", { name: /批量必答（1\/1）/ }));
  await user.click(await screen.findByRole("menuitem", { name: "全部取消必答" }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      url: "/api/teacher/courses/12/materials/9/inserted-pages/required",
      method: "PATCH",
      body: { required: false },
    }),
  );

  // Manual insert shows reserved '可运行代码页 · 后续开放' extension slot and supports picking from bank
  await user.click(screen.getByRole("button", { name: "手动插入练习页" }));
  expect(await screen.findByText("可运行代码页 · 后续开放")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "从题库选题" }));
  const pickerDialog = await screen.findByRole("dialog", { name: "从题库选择就绪客观题" });
  expect(await within(pickerDialog).findByText("变量动态类型题")).toBeVisible();
  await user.click(within(pickerDialog).getByRole("checkbox"));
  await user.click(within(pickerDialog).getByRole("button", { name: /添加已选题目（1）/ }));
  await user.click(screen.getByRole("button", { name: "创建随堂练习页" }));
  await waitFor(() =>
    expect(calls.some((c) => c.url.endsWith("/inserted-pages") && c.method === "POST")).toBe(true),
  );
  expect(await screen.findByRole("tab", { name: /^随堂练习\s*2$/ })).toBeVisible();

  // Trigger AI generation & teacher approval from recommend dialog's empty-bank KP
  await user.click(screen.getByRole("button", { name: "按知识点一键推荐插页" }));
  const recDialog2 = await screen.findByRole("dialog", { name: "按知识点一键推荐随堂练习页" });
  await user.click(await within(recDialog2).findByRole("button", { name: "AI 生题并采用" }));

  const aiDialog = await screen.findByRole("dialog", { name: "AI 随堂生题与教师审核" });
  await user.click(within(aiDialog).getByRole("button", { name: "生成随堂题草稿" }));
  const promptField = await within(aiDialog).findByLabelText("题干");
  expect(promptField).toHaveValue("下列哪个是合法的 Python 变量名？");
  await user.type(promptField, "（已审校）");

  await user.click(within(aiDialog).getByRole("button", { name: /审核通过并插入（1）/ }));
  await waitFor(() =>
    expect(calls.some((c) => c.url.endsWith("/inserted-pages/approve-and-insert"))).toBe(true),
  );
  const approveCall = calls.find((c) => c.url.endsWith("/inserted-pages/approve-and-insert"))!;
  expect(approveCall.body).toMatchObject({
    after_page_no: 3,
    knowledge_point_id: 82,
    approved_questions: [
      expect.objectContaining({
        prompt: "下列哪个是合法的 Python 变量名？（已审校）",
        answer: "user_name",
      }),
    ],
  });
  expect(await screen.findByRole("tab", { name: /^随堂练习\s*3$/ })).toBeVisible();
});

it("collapses advanced inserted-page fields by default with summary, omits removed stats tab, and surfaces real AI draft errors", async () => {
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) {
      return json({
        material_id: 9,
        total_pages: 3,
        items: [
          {
            id: 101,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "变量概念 · 随堂练习",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 1,
            required: false,
            config: { question_ids: ["q-1"] },
            questions: [
              {
                id: "q-1",
                title: "变量绑定基础题",
                kind: "single_choice",
                prompt: "题干",
                options: ["A", "B"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            missing_question_ids: [],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/ai-draft") && init?.method === "POST") {
      return json({ detail: "作者期 AI 模型未配置，无法生成随堂草稿" }, 409);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));

  // Removed '错点统计' tab is no longer rendered inside MaterialWorkspace
  expect(screen.queryByRole("tab", { name: "错点统计" })).not.toBeInTheDocument();

  await user.click(await screen.findByRole("tab", { name: /^随堂练习\s*1$/ }));
  expect(await screen.findByLabelText("插页标题")).toHaveValue("变量概念 · 随堂练习");

  // Advanced position/review/knowledge point fields are collapsed by default with concise summary
  const advTrigger = screen.getByRole("button", { name: /位置、回溯与知识点设置/ });
  expect(advTrigger).toHaveAttribute("aria-expanded", "false");
  expect(advTrigger).toHaveTextContent("第 2 页后 · 回溯 P1 · 变量概念");
  expect(screen.queryByRole("combobox", { name: "插入位置" })).not.toBeInTheDocument();

  await user.click(advTrigger);
  expect(advTrigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("combobox", { name: "插入位置" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "答错回溯页码" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "关联知识点" })).toBeVisible();

  // Check AI error honesty
  await user.click(screen.getByRole("button", { name: "手动插入练习页" }));
  await user.click(await screen.findByRole("button", { name: "AI 生题并审核" }));
  const aiDialog = await screen.findByRole("dialog", { name: "AI 随堂生题与教师审核" });
  await user.click(within(aiDialog).getByRole("button", { name: "生成随堂题草稿" }));
  expect(await within(aiDialog).findByText("作者期 AI 模型未配置，无法生成随堂草稿")).toBeVisible();
});

it("preserves unsaved draft edits on single required toggle, retains cross-search picks, and avoids refetching recommendations on defaultRequired toggle", async () => {
  let recommendCalls = 0;
  let applyPayload: unknown = null;
  let storedItems = [
    {
      id: 101,
      material_id: 9,
      after_page_no: 2,
      sort_order: 0,
      block_type: "exercise",
      title: "初始标题",
      knowledge_point_id: 81,
      knowledge_point_title: "变量概念",
      review_page_no: 2,
      required: false,
      config: { question_ids: ["q-init"] },
      questions: [
        {
          id: "q-init",
          title: "初始题",
          kind: "single_choice",
          prompt: "初始题干",
          options: ["A", "B"],
          status: "ready",
          knowledge_point_ids: [81],
        },
      ],
      missing_question_ids: [],
    },
  ];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages") && method === "GET") {
      return json({ material_id: 9, total_pages: 3, items: storedItems });
    }
    if (url.pathname.endsWith("/inserted-pages/required") && method === "PATCH") {
      const req = body as { required: boolean; page_ids?: number[] };
      storedItems = storedItems.map((it) =>
        !req.page_ids || req.page_ids.includes(it.id) ? { ...it, required: req.required } : it,
      );
      return json({ updated: 1, required: req.required, items: storedItems });
    }
    if (url.pathname.endsWith("/inserted-pages/candidate-questions") && method === "GET") {
      const q = url.searchParams.get("search") ?? "";
      if (q === "beta") {
        return json({
          items: [
            {
              id: "q-beta",
              title: "Beta 填空题",
              kind: "fill",
              prompt: "Beta 题干",
              options: [],
              status: "ready",
              knowledge_point_ids: [81],
            },
          ],
        });
      }
      return json({
        items: [
          {
            id: "q-alpha",
            title: "Alpha 单选题",
            kind: "single_choice",
            prompt: "Alpha 题干",
            options: ["A", "B"],
            status: "ready",
            knowledge_point_ids: [81],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/recommend") && method === "POST") {
      recommendCalls += 1;
      return json({
        material_id: 9,
        has_knowledge_points: true,
        recommendations: [
          {
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            section: "1.1 变量",
            pages: [2],
            after_page_no: 2,
            review_page_no: 2,
            title: "变量概念 · 随堂练习",
            already_exists: false,
            available_ready_count: 1,
            recommended_questions: [
              {
                id: "q-rec-1",
                title: "变量推荐题",
                kind: "single_choice",
                prompt: "题干1",
                options: ["A", "B"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            needs_ai_generation: true,
          },
          {
            knowledge_point_id: 82,
            knowledge_point_title: "命名规则",
            section: "1.2 标识符",
            pages: [3],
            after_page_no: 3,
            review_page_no: 3,
            title: "命名规则 · 随堂练习",
            already_exists: false,
            available_ready_count: 2,
            recommended_questions: [
              {
                id: "q-rec-2",
                title: "命名推荐题",
                kind: "boolean",
                prompt: "题干2",
                options: ["正确", "错误"],
                status: "ready",
                knowledge_point_ids: [82],
              },
            ],
            needs_ai_generation: false,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/apply-recommendations") && method === "POST") {
      applyPayload = body;
      return json({ created: [], items: storedItems }, 201);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  await user.click(await screen.findByRole("tab", { name: /^随堂练习\s*1$/ }));

  // 1. Edit unsaved title & review page (inside collapsible), then toggle single required switch: unsaved edits must stay intact
  const titleInput = await screen.findByLabelText("插页标题");
  expect(titleInput).toHaveValue("初始标题");
  await user.clear(titleInput);
  await user.type(titleInput, "未保存的新标题");
  await user.click(screen.getByRole("button", { name: /位置、回溯与知识点设置/ }));
  const reviewSelect = await screen.findByRole("combobox", { name: "答错回溯页码" });
  await user.click(reviewSelect);
  await user.click(await screen.findByRole("option", { name: "回溯到第 1 页" }));
  expect(reviewSelect).toHaveTextContent("回溯到第 1 页");

  const reqCheckbox = screen.getByRole("checkbox", { name: "需完成作答后继续翻页" });
  await user.click(reqCheckbox);
  await waitFor(() => expect(reqCheckbox).toHaveAttribute("aria-checked", "true"));
  expect(titleInput).toHaveValue("未保存的新标题");
  expect(reviewSelect).toHaveTextContent("回溯到第 1 页");

  // 2. Cross-search question picker must retain picks from earlier queries
  await user.click(screen.getByRole("button", { name: "从题库选题" }));
  const picker = await screen.findByRole("dialog", { name: "从题库选择就绪客观题" });
  expect(await within(picker).findByText("Alpha 单选题")).toBeVisible();
  await user.click(within(picker).getByRole("checkbox"));
  expect(within(picker).getByRole("button", { name: "添加已选题目（1）" })).toBeVisible();

  const searchInput = within(picker).getByLabelText("搜索候选客观题");
  await user.type(searchInput, "beta");
  expect(await within(picker).findByText("Beta 填空题")).toBeVisible();
  await user.click(within(picker).getByRole("checkbox"));
  expect(within(picker).getByRole("button", { name: "添加已选题目（2）" })).toBeVisible();
  await user.click(within(picker).getByRole("button", { name: "添加已选题目（2）" }));

  expect(await screen.findByText("Alpha 单选题")).toBeVisible();
  expect(screen.getByText("Beta 填空题")).toBeVisible();

  // 3. Recommend dialog: partial shortage shows '去 AI 补题', toggling defaultRequired does not refetch or reset selections
  await user.click(screen.getByRole("button", { name: "按知识点一键推荐插页" }));
  const recDialog = await screen.findByRole("dialog", { name: "按知识点一键推荐随堂练习页" });
  expect(await within(recDialog).findByText("变量推荐题")).toBeVisible();
  expect(within(recDialog).getByRole("button", { name: "去 AI 补题" })).toBeVisible();
  expect(recommendCalls).toBe(1);

  await user.click(within(recDialog).getByRole("checkbox", { name: "选择知识点「变量概念」的推荐插页" }));
  expect(within(recDialog).getByRole("button", { name: "批量创建插页（1）" })).toBeVisible();

  await user.click(within(recDialog).getByRole("checkbox", { name: "新插页默认设为必答" }));
  expect(recommendCalls).toBe(1);
  expect(within(recDialog).getByRole("button", { name: "批量创建插页（1）" })).toBeVisible();

  await user.click(within(recDialog).getByRole("button", { name: "批量创建插页（1）" }));
  await waitFor(() => expect(applyPayload).not.toBeNull());
  expect(applyPayload).toEqual({
    items: [
      expect.objectContaining({
        knowledge_point_id: 82,
        required: true,
        question_ids: ["q-rec-2"],
      }),
    ],
  });
});

it("validates AI page ranges and answers strictly, preserves fill synonym arrays, and freezes generation scope", async () => {
  const aiDraftBodies: unknown[] = [];
  let approveBody: unknown = null;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages") && method === "GET") {
      return json({ material_id: 9, total_pages: 3, items: [] });
    }
    if (url.pathname.endsWith("/inserted-pages/ai-draft") && method === "POST") {
      aiDraftBodies.push(body);
      return json({
        drafts: [
          {
            temp_id: "draft-fill",
            title: "内置长度函数",
            kind: "fill",
            prompt: "获取列表长度应调用内置函数 ____。",
            options: [],
            answer: ["len()", "len"],
            explanation: "len() 返回序列长度。",
            difficulty: "易",
            page_no: 2,
          },
          {
            temp_id: "draft-multi",
            title: "合法命名特征",
            kind: "multiple_choice",
            prompt: "以下哪些属于合法 Python 变量名？",
            options: ["_count", "score_1", "1st"],
            answer: ["_count", "score_1"],
            explanation: "变量名不能以数字开头。",
            difficulty: "中",
            page_no: 3,
          },
        ],
        skipped: 0,
      });
    }
    if (url.pathname.endsWith("/inserted-pages/approve-and-insert") && method === "POST") {
      approveBody = body;
      return json(
        {
          created_questions: [],
          inserted_page: {
            id: 201,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "变量概念 · 随堂练习",
            knowledge_point_id: null,
            knowledge_point_title: null,
            review_page_no: 2,
            required: false,
            config: { question_ids: ["q-f", "q-m"] },
            questions: [],
            missing_question_ids: [],
          },
        },
        201,
      );
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  await user.click(await screen.findByRole("tab", { name: "随堂练习" }));
  await user.click(screen.getByRole("button", { name: "在第 2 页后插入练习页" }));
  await user.click(screen.getByRole("button", { name: "AI 生题并审核" }));

  const aiDialog = await screen.findByRole("dialog", { name: "AI 随堂生题与教师审核" });
  const pagesInput = within(aiDialog).getByLabelText("参考课件页码");
  const genBtn = within(aiDialog).getByRole("button", { name: "生成随堂题草稿" });

  // Invalid out-of-range page must show error and block AI generation
  await user.clear(pagesInput);
  await user.type(pagesInput, "99");
  expect(within(aiDialog).getByText(/页码 99 超出本课件有效页码范围/)).toBeVisible();
  expect(genBtn).toBeDisabled();
  expect(aiDraftBodies).toHaveLength(0);

  // Switch scope to '按指定页码范围生成' (none) and enter spaced range '1 - 3'
  await user.click(within(aiDialog).getByRole("combobox", { name: "聚焦知识点" }));
  await user.click(await screen.findByRole("option", { name: "按指定页码范围生成" }));
  await user.clear(pagesInput);
  await user.type(pagesInput, "1 - 3");
  expect(genBtn).toBeEnabled();
  await user.click(genBtn);

  await waitFor(() => expect(aiDraftBodies).toHaveLength(1));
  expect(aiDraftBodies[0]).toMatchObject({
    knowledge_point_id: null,
    page_nos: [1, 2, 3],
  });

  // Fill synonym array renders multiline without joining commas; blank fill blocks submission
  const fillAnsInput = await within(aiDialog).findByLabelText("参考答案");
  expect(fillAnsInput).toHaveValue("len()\nlen");
  await user.clear(fillAnsInput);
  await user.type(fillAnsInput, "   ");
  expect(within(aiDialog).getByText("填空题参考答案不能为空")).toBeVisible();
  expect(within(aiDialog).getByRole("button", { name: /审核通过并插入/ })).toBeDisabled();

  await user.clear(fillAnsInput);
  await user.type(fillAnsInput, "len(){enter}len");

  // Unchecking one multiple-choice answer leaves < 2 answers and blocks submit
  const firstMultiOpt = within(aiDialog).getByRole("checkbox", { name: "草稿 2 选项 1 设为正确答案" });
  await user.click(firstMultiOpt);
  expect(within(aiDialog).getByText("多选题至少需要勾选 2 个不同的正确答案")).toBeVisible();
  expect(within(aiDialog).getByRole("button", { name: /审核通过并插入/ })).toBeDisabled();
  await user.click(firstMultiOpt);

  // Changing KP dropdown AFTER generating must warn and still submit frozen knowledge_point_id: null
  await user.click(within(aiDialog).getByRole("combobox", { name: "聚焦知识点" }));
  await user.click(await screen.findByRole("option", { name: "命名规则" }));
  expect(within(aiDialog).getByText(/当前待审草稿仍归属于生成时的/)).toBeVisible();

  await user.click(within(aiDialog).getByRole("button", { name: /审核通过并插入（2）/ }));
  await waitFor(() => expect(approveBody).not.toBeNull());
  expect(approveBody).toMatchObject({
    knowledge_point_id: null,
    approved_questions: [
      expect.objectContaining({
        kind: "fill",
        answer: ["len()", "len"],
      }),
      expect.objectContaining({
        kind: "multiple_choice",
        options: ["_count", "score_1", "1st"],
        answer: ["score_1", "_count"],
      }),
    ],
  });
});

it("handles 0-page empty decks, sparse real page numbers, and disables AI for uncategorized materials", async () => {
  const uncategorizedDeck = {
    id: 11,
    title: "未关联章节稀疏课件",
    kind: "presentation",
    status: "ready",
    chapter_ids: [],
    owner_id: 2,
  };
  const emptyDeck = {
    id: 12,
    title: "零页空课件",
    kind: "presentation",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };
  let reorderPayload: unknown = null;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([emptyDeck, uncategorizedDeck]);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 0, total: 0, message: "", failed: [] });
    }
    if (url.pathname.includes("/materials/12/narrations")) {
      return json({
        material_id: 12,
        title: emptyDeck.title,
        pages: [],
        coverage: { pages: 0, covered: 0, missing: 0, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.includes("/materials/12/inserted-pages")) {
      return json({ material_id: 12, total_pages: 0, items: [] });
    }
    if (url.pathname.includes("/materials/11/narrations")) {
      return json({
        material_id: 11,
        title: uncategorizedDeck.title,
        pages: [2, 5, 8].map((n) => ({
          page_no: n,
          title: `稀疏页 ${n}`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `稀疏页 ${n}`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: null,
        })),
        coverage: { pages: 3, covered: 0, missing: 3, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/materials/11/inserted-pages/reorder") && method === "PUT") {
      reorderPayload = body;
      return json({ material_id: 11, total_pages: 3, items: [] });
    }
    if (url.pathname.includes("/materials/11/inserted-pages")) {
      return json({
        material_id: 11,
        total_pages: 3,
        items: [
          {
            id: 301,
            material_id: 11,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "稀疏随堂页",
            knowledge_point_id: null,
            knowledge_point_title: null,
            review_page_no: 2,
            required: false,
            config: { question_ids: ["q-1"] },
            questions: [
              {
                id: "q-1",
                title: "稀疏题",
                kind: "boolean",
                prompt: "题干",
                options: ["正确", "错误"],
                status: "ready",
                knowledge_point_ids: [],
              },
            ],
            missing_question_ids: [],
          },
        ],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  // 0-page empty material: never forge 1 page, disable manual & recommend buttons
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  await user.click(await screen.findByRole("tab", { name: "随堂练习" }));
  expect(await screen.findByText("0 页课件")).toBeVisible();
  expect(screen.getByRole("button", { name: "手动插入练习页" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "按知识点一键推荐插页" })).toBeDisabled();

  // Switch to uncategorized sparse deck (pages [2, 5, 8])
  await user.click(screen.getByRole("button", { name: "展开章节目录" }));
  await user.click(screen.getByRole("button", { name: /未关联章节稀疏课件/ }));
  await user.click(await screen.findByRole("tab", { name: /^随堂练习\s*1$/ }));

  await user.click(await screen.findByRole("button", { name: /位置、回溯与知识点设置/ }));
  const afterSelect = await screen.findByRole("combobox", { name: "插入位置" });
  await user.click(afterSelect);
  const optionLabels = (await screen.findAllByRole("option")).map((o) => o.textContent?.trim());
  expect(optionLabels).toEqual(["第 2 页 PPT 后", "第 5 页 PPT 后", "第 8 页 PPT 后"]);
  await user.keyboard("{Escape}");

  // AI button disabled with explicit hint because chapter_ids is empty
  expect(screen.getByRole("button", { name: "AI 生题并审核" })).toBeDisabled();
  expect(screen.getByText("请先在编辑资料中关联章节后再使用 AI 生题")).toBeVisible();

  // Moving down from page 2 jumps to real page 5 (not 3)
  await user.click(screen.getByRole("button", { name: "下移稀疏随堂页" }));
  await waitFor(() => expect(reorderPayload).not.toBeNull());
  expect(reorderPayload).toEqual({
    items: [{ id: 301, after_page_no: 5, sort_order: 0 }],
  });
});

it("applies URL deep-link ?material=9&page=3 once without snapping back after saving edits on another slide", async () => {
  history.replaceState({}, "", "/teacher/courseware?course=12&material=9&page=3");
  let digestSaveCount = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations/1/content") && init?.method === "PUT") {
      digestSaveCount += 1;
      return json({
        page_no: 1,
        title: "封面导入",
        topic: "主题 1",
        tags: ["变量"],
        text: "已修改第1页整理稿",
        source: "teacher",
      });
    }
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 3, items: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  expect(await screen.findByText("第 3 / 3 页")).toBeVisible();

  // Navigate to slide 1, edit and save digest: must STAY on slide 1 (not snap back to 3)
  await user.click(screen.getByRole("button", { name: /第 1 页/ }));
  expect(await screen.findByText("第 1 / 3 页")).toBeVisible();
  const digestBox = await screen.findByLabelText(/整理稿正文/);
  await user.clear(digestBox);
  await user.type(digestBox, "已修改第1页整理稿");
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(digestSaveCount).toBe(1));
  expect(screen.getByText("第 1 / 3 页")).toBeVisible();
});

it("consumes chapter tour navigation intent once and keeps narrow-screen chapter tree scrollable", async () => {
  const deck2 = {
    id: 10,
    title: "循环语句课件",
    kind: "presentation",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck, deck2]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) {
      return json({ available: true, voice: "Meilin", voice_name: "美琳", effective_speed: 1, model: "tts-1", pages: [] });
    }
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 3, items: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  // Narrow-screen chapter tree wrapper & aside constrain height with max-h-[60vh] without clipping via overflow-hidden when open
  const treeAside = await screen.findByRole("complementary", { name: "章节与资料目录" });
  expect(treeAside.className).toContain("max-h-[60vh]");
  expect(treeAside.className).toContain("min-h-0");
  expect(treeAside.parentElement?.className).toContain("max-h-[60vh]");
  expect(treeAside.parentElement?.className).not.toMatch(/(^|\s)overflow-hidden(\s|$)/);

  // Trigger chapter tour step 3 ('voice') -> opens deck 1 on '口播与配音' with voice settings expanded
  await user.click(screen.getByRole("button", { name: "页面使用教程" }));
  const tourDialog = await screen.findByRole("dialog", { name: "课件工作台使用教程" });
  await user.click(within(tourDialog).getByRole("button", { name: /选音色、配音与试听/ }));
  await user.click(within(tourDialog).getByRole("button", { name: "前往这一步" }));
  expect(await screen.findByRole("button", { name: "测算节奏" })).toBeVisible();

  // Switch to deck 2: tour intent must be consumed already, so deck 2 opens on default '原文整理'
  await user.click(screen.getByRole("button", { name: "展开章节目录" }));
  await user.click(screen.getByRole("button", { name: /循环语句课件/ }));
  expect(await screen.findByLabelText(/整理稿正文/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "测算节奏" })).not.toBeInTheDocument();
});

it("auto-expands collapsed advanced settings and focuses the invalid page select on validation failure", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) {
      return json({
        material_id: 9,
        total_pages: 3,
        items: [
          {
            id: 201,
            material_id: 9,
            after_page_no: 8,
            sort_order: 0,
            block_type: "exercise",
            title: "越界插页A",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 2,
            required: false,
            config: { question_ids: ["q-1"] },
            questions: [
              {
                id: "q-1",
                title: "基础题",
                kind: "single_choice",
                prompt: "题干",
                options: ["A", "B"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            missing_question_ids: [],
          },
          {
            id: 202,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "越界回溯插页B",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 9,
            required: false,
            config: { question_ids: ["q-1"] },
            questions: [
              {
                id: "q-1",
                title: "基础题",
                kind: "single_choice",
                prompt: "题干",
                options: ["A", "B"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            missing_question_ids: [],
          },
        ],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  await user.click(await screen.findByRole("tab", { name: /^随堂练习\s*2$/ }));

  // First select out-of-range after_page_no item (id 201, after_page_no=8 > 3)
  await user.click(await screen.findByRole("button", { name: /越界插页A/ }));
  const advTrigger = screen.getByRole("button", { name: /位置、回溯与知识点设置/ });
  expect(advTrigger).toHaveAttribute("aria-expanded", "false");

  await user.click(screen.getByRole("button", { name: "保存插页设置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("当前插入位置不在本课件有效页码范围内");
  expect(advTrigger).toHaveAttribute("aria-expanded", "true");
  const afterSelect = await screen.findByRole("combobox", { name: "插入位置" });
  await waitFor(() => expect(afterSelect).toHaveFocus());

  // Switch to out-of-range review_page_no item (id 202, review_page_no=9 > 3)
  await user.click(screen.getByRole("button", { name: /^越界回溯插页B/ }));
  expect(advTrigger).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "保存插页设置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("答错回溯页码不在本课件有效页码范围内");
  expect(advTrigger).toHaveAttribute("aria-expanded", "true");
  const reviewSelect = await screen.findByRole("combobox", { name: "答错回溯页码" });
  await waitFor(() => expect(reviewSelect).toHaveFocus());
});

it("disarms slide-rail inserted-page button on knowledge group toggle and blur", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) {
      return json({
        material_id: 9,
        total_pages: 3,
        items: [
          {
            id: 101,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "变量概念 · 随堂练习",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 2,
            required: false,
            config: { question_ids: ["q-1"] },
            questions: [],
            missing_question_ids: [],
          },
        ],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));

  const rail = await screen.findByLabelText("幻灯片页码概览");
  const exerciseBtn = await within(rail).findByRole("button", { name: /变量概念 · 随堂练习/ });

  // Arm via single click, then collapse another knowledge group -> must disarm
  await user.click(exerciseBtn);
  expect(exerciseBtn).toHaveAttribute("aria-pressed", "true");
  await user.click(within(rail).getByRole("button", { name: /命名规则/ }));
  expect(exerciseBtn).toHaveAttribute("aria-pressed", "false");

  // Arm again, then blur -> must disarm
  await user.click(exerciseBtn);
  expect(exerciseBtn).toHaveAttribute("aria-pressed", "true");
  fireEvent.blur(exerciseBtn);
  expect(exerciseBtn).toHaveAttribute("aria-pressed", "false");
});

it("reuses existing inserted_page_id when clicking 去 AI 补题 from recommendation dialog", async () => {
  const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    if (method !== "GET") calls.push({ url: url.pathname, method, body });

    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) return json(sampleNarrations);
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) return json(sampleKnowledge);
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages") && method === "GET") {
      return json({
        material_id: 9,
        total_pages: 3,
        items: [
          {
            id: 101,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "变量概念 · 随堂练习",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 2,
            required: true,
            config: { question_ids: ["q-existing-1"] },
            questions: [
              {
                id: "q-existing-1",
                title: "已有第一题",
                kind: "single_choice",
                prompt: "变量是什么？",
                options: ["引用", "常量"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            missing_question_ids: [],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/recommend") && method === "POST") {
      return json({
        material_id: 9,
        has_knowledge_points: true,
        recommendations: [
          {
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            section: "1.1 变量",
            pages: [2],
            after_page_no: 2,
            review_page_no: 2,
            title: "变量概念 · 随堂练习",
            already_exists: true,
            available_ready_count: 1,
            recommended_questions: [
              {
                id: "q-existing-1",
                title: "已有第一题",
                kind: "single_choice",
                prompt: "变量是什么？",
                options: ["引用", "常量"],
                status: "ready",
                knowledge_point_ids: [81],
              },
            ],
            needs_ai_generation: true,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/ai-draft") && method === "POST") {
      return json({
        skipped: 0,
        drafts: [
          {
            temp_id: "tmp-append-1",
            title: "补充第二题",
            kind: "boolean",
            prompt: "Python 变量无需显式声明类型。",
            options: ["正确", "错误"],
            answer: true,
            explanation: "动态类型绑定。",
            difficulty: "易",
            page_no: 2,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/approve-and-insert") && method === "POST") {
      return json({
        created_questions: [{ id: "q-ai-2", title: "补充第二题", kind: "boolean" }],
        inserted_page: {
          id: 101,
          material_id: 9,
          after_page_no: 2,
          sort_order: 0,
          block_type: "exercise",
          title: "变量概念 · 随堂练习",
          knowledge_point_id: 81,
          knowledge_point_title: "变量概念",
          review_page_no: 2,
          required: true,
          config: { question_ids: ["q-existing-1", "q-ai-2"] },
          questions: [],
          missing_question_ids: [],
        },
      });
    }
    if (url.pathname.endsWith("/inserted-pages/deduplicate") && method === "POST") {
      return json({
        removed: 1,
        realigned: 1,
        items: [
          {
            id: 101,
            material_id: 9,
            after_page_no: 2,
            sort_order: 0,
            block_type: "exercise",
            title: "变量概念 · 随堂练习",
            knowledge_point_id: 81,
            knowledge_point_title: "变量概念",
            review_page_no: 2,
            required: true,
            config: { question_ids: ["q-existing-1", "q-ai-2"] },
            questions: [],
            missing_question_ids: [],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/inserted-pages/clear") && method === "POST") {
      return json({ removed: 1, realigned: 0, items: [] });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  await user.click(await screen.findByRole("tab", { name: /随堂练习/ }));
  await user.click(await screen.findByRole("button", { name: "按知识点一键推荐插页" }));

  const recDialog = await screen.findByRole("dialog", { name: "按知识点一键推荐随堂练习页" });
  await user.click(within(recDialog).getByRole("button", { name: /去 AI 补题/ }));

  const aiDialog = await screen.findByRole("dialog", { name: "AI 随堂生题与教师审核" });
  await user.click(within(aiDialog).getByRole("button", { name: "生成随堂题草稿" }));
  await user.click(await within(aiDialog).findByRole("button", { name: /审核通过并插入/ }));

  const approveCall = calls.find((c) => c.url.endsWith("/inserted-pages/approve-and-insert"));
  expect(approveCall).toBeDefined();
  expect(approveCall?.body?.inserted_page_id).toBe(101);
  expect(approveCall?.body?.existing_question_ids).toEqual(["q-existing-1"]);

  // Top toolbar '清理插页' menu supports one-click deduplicate and clear-all
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await user.click(screen.getByRole("button", { name: /清理插页/ }));
  await user.click(await screen.findByRole("menuitem", { name: "一键去重归位" }));
  expect(calls.some((c) => c.url.endsWith("/inserted-pages/deduplicate"))).toBe(true);

  await user.click(screen.getByRole("button", { name: /清理插页/ }));
  await user.click(await screen.findByRole("menuitem", { name: /清空全部插页/ }));
  expect(calls.some((c) => c.url.endsWith("/inserted-pages/clear"))).toBe(true);
});
