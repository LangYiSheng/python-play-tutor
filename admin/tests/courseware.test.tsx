import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContentActionDialog } from "../src/features/content-workspace/action-dialog";
import { CoursewarePage } from "../src/features/courseware/courseware-page";
import { render } from "./render-with-toasts";

const chapter = { id: 17, title: "基础语法", order_index: 1, owner_id: 2 };
const point = {
  id: 81,
  title: "表达式",
  chapter_id: 17,
  owner_id: 2,
  content: { summary_markdown: "原说明", notes: "保留附加内容" },
};
const deck = {
  id: 9,
  title: "变量与表达式课件",
  kind: "presentation",
  status: "ready",
  chapter_ids: [17],
  owner_id: 2,
};
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState({}, "", "/");
});

it("graph editing reads the selected point and saves through the curriculum editor", async () => {
  const saved = vi.fn();
  const closed = vi.fn();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const url = new URL(path, location.origin);
    if (init.method === "PUT") saved(url.pathname, JSON.parse(String(init.body)));
    return json(url.pathname.endsWith("/catalog") ? { chapters: [chapter] } : point);
  });
  const user = userEvent.setup();
  render(<ContentActionDialog courseId={12} action={{ kind: "point", mode: "edit", id: 81 }} onClose={closed} />);
  const name = await screen.findByLabelText("名称");
  expect(name).toHaveValue("表达式");
  await user.clear(name);
  await user.type(name, "表达式与求值");
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(closed).toHaveBeenCalledWith(true));
  expect(saved).toHaveBeenCalledWith("/api/teacher/courses/12/knowledge-points/81", {
    title: "表达式与求值",
    content: point.content,
  });
});

it("shows chapter-material tree, auto-collapses on PPT open, and edits digest text", async () => {
  const savedContents: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) {
      expect(url.searchParams.has("size")).toBe(false);
      return json([deck]);
    }
    if (url.pathname.endsWith("/narrations/1/content") && init?.method === "PUT") {
      savedContents.push(JSON.parse(String(init.body)));
      return json({ page_no: 1, title: "封面", topic: "导入", tags: ["变量"], text: "修订后的整理稿", source: "teacher" });
    }
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [
          {
            page_no: 1,
            title: "封面",
            has_text: true,
            source_chars: 12,
            source_text: "Python 变量概念",
            raw_text: "Python 变量概念",
            digest: { title: "封面", topic: "导入", tags: ["变量"], text: "Python 变量概念", status: "draft", source: "ai", image_state: "none", model: "m" },
            narration: null,
          },
        ],
        coverage: { pages: 1, covered: 0, missing: 1, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) {
      return json({ available: true, voice: "Meilin", model: "tts-1", pages: [{ page_no: 1, status: "draft", ready: false, seconds: null }] });
    }
    if (url.pathname.endsWith("/narrations/job")) {
      return json({ running: false, queued: false, status: "done", done: 1, total: 1, message: "", failed: [] });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 17,
            stable_id: "ch-17",
            title: "基础语法",
            order_index: 1,
            materials: [{ id: 9, stable_id: "m-9", title: "变量与表达式课件", kind: "presentation", pages: 1 }],
            points: [
              {
                id: 81,
                stable_id: "kp-81",
                chapter_id: 17,
                title: "变量概念",
                section: "1.1 变量",
                brief: "理解变量绑定",
                question_count: 2,
                sources: [{ material_id: 9, material_title: "变量与表达式课件", pages: [1] }],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-graph/tasks")) {
      return json([
        {
          kind: "audio",
          stage: "audio",
          material_id: 9,
          done: 0,
          total: 1,
          percent: null,
          queued: false,
          status: "failed",
          cancellable: true,
          retryable: true,
          started_at: "2026-11-24T10:00:00Z",
        },
      ]);
    }
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  expect(await screen.findByRole("complementary", { name: "章节与资料目录" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "打开工作区" }));
  expect(await screen.findByRole("tab", { name: "原文整理" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "口播与配音" })).toBeVisible();
  const knowledgeTab = screen.getByRole("tab", { name: /^知识点\s*1$/ });
  expect(knowledgeTab).toBeVisible();
  expect(knowledgeTab.textContent).not.toContain("（1）");
  expect(knowledgeTab.querySelector('[data-slot="badge"]')).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: "资料设置" })).toBeVisible();

  // Current slide displays mapped knowledge point pills directly on the PPT view (without numeric section prefixes)
  expect(await screen.findByText("变量 · 变量概念")).toBeVisible();

  // Courseware tasks modal holds narration/TTS tasks (instead of knowledge graph)
  await user.click(screen.getByRole("button", { name: /制作任务\s*1/ }));
  expect(await screen.findByText("语音合成")).toBeVisible();
  await user.keyboard("{Escape}");

  // Opening a PPT/PDF automatically collapses the left chapter directory for wider slides
  expect(screen.queryByRole("complementary", { name: "章节与资料目录" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开章节目录" }));
  expect(screen.getByRole("complementary", { name: "章节与资料目录" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "收起章节目录" }));
  expect(screen.queryByRole("complementary", { name: "章节与资料目录" })).not.toBeInTheDocument();

  // Teacher can directly edit and save the digest text in 原文整理
  const digestBox = await screen.findByLabelText(/整理稿正文/);
  await user.clear(digestBox);
  await user.type(digestBox, "修订后的整理稿");
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(savedContents).toHaveLength(1));
  expect(savedContents[0]).toMatchObject({ text: "修订后的整理稿" });

  // Knowledge tab lists sections + clickable page jump back to slide
  await user.click(screen.getByRole("tab", { name: /^知识点\s*1$/ }));
  expect(await screen.findByText("理解变量绑定")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /第 1 页/ }));
  expect(await screen.findByLabelText(/整理稿正文/)).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "口播与配音" }));
  expect(screen.queryByRole("button", { name: "测算节奏" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /展开配音与风格设置/ }));
  expect(await screen.findByRole("button", { name: "测算节奏" })).toBeVisible();
});

it("flips exactly one slide per mouse wheel gesture without skipping pages", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [1, 2, 3].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: null,
        })),
        coverage: { pages: 3, covered: 0, missing: 3, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 0, total: 0, message: "", failed: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));
  expect(await screen.findByText("第 1 / 3 页")).toBeVisible();

  const stage = screen.getByTitle("在此区域滚动鼠标滚轮可快速切换上 / 下一页");
  let now = 10_000;
  const dateSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    // Simulate a smooth-scroll burst spanning 260ms (ticks every 65ms): must flip ONLY 1 page (1 -> 2)
    for (let i = 0; i < 5; i += 1) {
      const ev = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
      stage.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      now += 65;
    }
    expect(await screen.findByText("第 2 / 3 页")).toBeVisible();

    // After a pause, wheel up flips back by 1 page (2 -> 1)
    now += 400;
    const up = new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true });
    stage.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    expect(await screen.findByText("第 1 / 3 页")).toBeVisible();
  } finally {
    dateSpy.mockRestore();
  }
});

it("supports dragging multiple courseware files directly onto the courseware page", async () => {
  const uploads: { url: string; fileNames: string[]; chapterIds: string | null }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/materials/upload-batch") && init?.method === "POST") {
      const form = init.body as FormData;
      const files = form.getAll("files").map((f) => (f as File).name);
      uploads.push({
        url: url.pathname + url.search,
        fileNames: files,
        chapterIds: form.get("chapter_ids") as string | null,
      });
      return new Response(
        JSON.stringify({
          created: [
            { id: 10, title: "第一章", kind: "pdf", status: "queued", filename: "第一章.pdf" },
            { id: 11, title: "第二章", kind: "presentation", status: "queued", filename: "第二章.pptx" },
          ],
          skipped: [{ filename: "readme.docx", reason: "不支持此文件类型" }],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return json({});
  });

  const { container } = render(<CoursewarePage courseId={12} />);
  expect(await screen.findByRole("button", { name: "打开工作区" })).toBeVisible();

  const dropRoot = container.firstElementChild as HTMLElement;
  const pdfFile = new File(["pdf-bytes"], "第一章.pdf", { type: "application/pdf" });
  const pptxFile = new File(["pptx-bytes"], "第二章.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
  const dataTransfer = { types: ["Files"], files: [pdfFile, pptxFile], dropEffect: "none" };

  fireEvent.dragEnter(dropRoot, { dataTransfer });
  expect(await screen.findByText("松开鼠标即可导入资料")).toBeVisible();
  expect(screen.getByText(/可一次拖入多个文件批量导入/)).toBeVisible();

  fireEvent.drop(dropRoot, { dataTransfer });
  await waitFor(() => expect(uploads).toHaveLength(1));
  expect(uploads[0]).toEqual({
    url: "/api/teacher/courses/12/materials/upload-batch",
    fileNames: ["第一章.pdf", "第二章.pptx"],
    chapterIds: null,
  });
  expect(await screen.findByText(/readme\.docx：不支持此文件类型/)).toBeVisible();
});

it("blocks .zip archives dragged onto the courseware page without uploading", async () => {
  const uploads: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/materials/upload-batch") && init?.method === "POST") {
      uploads.push(url.pathname);
      return json({ created: [], skipped: [] });
    }
    return json({});
  });

  const { container } = render(<CoursewarePage courseId={12} />);
  expect(await screen.findByRole("button", { name: "打开工作区" })).toBeVisible();

  const dropRoot = container.firstElementChild as HTMLElement;
  const zipFile = new File(["zip-bytes"], "定稿版.zip", { type: "application/zip" });
  const dataTransfer = { types: ["Files"], files: [zipFile], dropEffect: "none" };

  fireEvent.drop(dropRoot, { dataTransfer });
  expect(await screen.findByText("暂不支持上传 .zip 压缩包")).toBeVisible();
  expect(screen.getByText(/请先在本地解压后直接多选或拖入课件文件/)).toBeVisible();
  expect(uploads).toHaveLength(0);
});

it("filters out .zip files while still uploading valid courseware files and rejecting .zip in the upload dialog", async () => {
  const uploads: { fileNames: string[] }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/materials/upload-batch") && init?.method === "POST") {
      const form = init.body as FormData;
      uploads.push({ fileNames: form.getAll("files").map((f) => (f as File).name) });
      return new Response(
        JSON.stringify({
          created: [{ id: 12, title: "第三章", kind: "pdf", status: "queued", filename: "第三章.pdf" }],
          skipped: [],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return json({});
  });

  const user = userEvent.setup();
  const { container } = render(<CoursewarePage courseId={12} />);
  expect(await screen.findByRole("button", { name: "打开工作区" })).toBeVisible();

  const dropRoot = container.firstElementChild as HTMLElement;
  const zipFile = new File(["zip-bytes"], "合集.ZIP", { type: "application/zip" });
  const pdfFile = new File(["pdf-bytes"], "第三章.pdf", { type: "application/pdf" });
  fireEvent.drop(dropRoot, { dataTransfer: { types: ["Files"], files: [zipFile, pdfFile], dropEffect: "none" } });

  await waitFor(() => expect(uploads).toHaveLength(1));
  expect(uploads[0]).toEqual({ fileNames: ["第三章.pdf"] });
  expect(await screen.findByText("暂不支持上传 .zip 压缩包")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "上传资料到此章" }));
  const dialog = await screen.findByRole("dialog", { name: "上传资料" });
  const fileInput = dialog.querySelector<HTMLInputElement>("#material-file")!;
  expect(fileInput.accept).not.toContain(".zip");
  expect(fileInput.multiple).toBe(true);

  const dropZone = within(dialog).getByText("将单个或多个文件拖到此处，或点击下方选择文件").closest("div")!.parentElement!;
  fireEvent.drop(dropZone, { dataTransfer: { types: ["Files"], files: [zipFile] } });
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("暂不支持上传 .zip 压缩包");
});

it("opens right-click context menu on tree materials to edit or delete directly", async () => {
  const previewTargets: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/content-deletions/preview") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      previewTargets.push(body);
      return json({
        id: "p-mat-9",
        confirmation: deck.title,
        remove: [{ kind: "material", id: String(deck.id), title: deck.title }],
        detach: [],
        preserve: [],
        blockers: [],
        affected_students: 0,
        ending_sessions: 0,
        history_policy: "学生历史记录保留",
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  const treeItem = await within(tree).findByRole("button", { name: /变量与表达式课件/ });

  fireEvent.contextMenu(treeItem);
  expect(await screen.findByRole("menuitem", { name: "编辑资料" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "删除资料" })).toBeVisible();
  await user.click(screen.getByRole("menuitem", { name: "编辑资料" }));
  expect(await screen.findByDisplayValue("变量与表达式课件")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "取消" }));

  fireEvent.contextMenu(treeItem);
  await user.click(await screen.findByRole("menuitem", { name: "删除资料" }));
  expect(await screen.findByText("删除影响范围")).toBeVisible();
  await waitFor(() => expect(previewTargets).toHaveLength(1));
  expect(previewTargets[0]).toMatchObject({ targets: [{ kind: "material", id: "9" }] });
});

it("groups PPT slide rail by section and knowledge points with toggle to flat page list", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [1, 2, 3, 4].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: { status: "accepted", script: `讲稿 ${n}` },
        })),
        coverage: { pages: 4, covered: 4, missing: 0, draft: 0, accepted: 4, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 4, total: 4, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 17,
            stable_id: "ch-17",
            title: "基础语法",
            order_index: 1,
            materials: [{ id: 9, stable_id: "m-9", title: "变量与表达式课件", kind: "presentation", pages: 4 }],
            points: [
              {
                id: 81,
                stable_id: "kp-81",
                chapter_id: 17,
                title: "变量概念",
                section: "1.1 变量",
                brief: "理解变量绑定",
                question_count: 2,
                sources: [{ material_id: 9, material_title: "变量与表达式课件", pages: [2, 3] }],
              },
              {
                id: 82,
                stable_id: "kp-82",
                chapter_id: 17,
                title: "表达式求值",
                section: "1.2 表达式",
                brief: "运算符优先级",
                question_count: 1,
                sources: [{ material_id: 9, material_title: "变量与表达式课件", pages: [4] }],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await user.click(await screen.findByRole("button", { name: "打开工作区" }));

  const rail = await screen.findByLabelText("幻灯片页码概览");
  expect(await within(rail).findByText("封面 / 导言")).toBeVisible();
  expect(within(rail).getByText("变量")).toBeVisible();
  expect(within(rail).queryByText("1.1 变量")).not.toBeInTheDocument();
  expect(within(rail).getByText("变量概念")).toBeVisible();
  expect(within(rail).getByText("表达式")).toBeVisible();
  expect(within(rail).queryByText("1.2 表达式")).not.toBeInTheDocument();
  expect(within(rail).getByText("表达式求值")).toBeVisible();

  // Collapse a non-active group hides its pages; clicking again expands them
  const kpToggle = within(rail).getByRole("button", { name: /变量概念/ });
  expect(within(rail).getByRole("button", { name: /第 2 页/ })).toBeVisible();
  await user.click(kpToggle);
  expect(within(rail).queryByRole("button", { name: /第 2 页/ })).not.toBeInTheDocument();
  await user.click(kpToggle);
  expect(within(rail).getByRole("button", { name: /第 2 页/ })).toBeVisible();

  // Clicking a page inside a KP group navigates to that slide
  await user.click(within(rail).getByRole("button", { name: /第 3 页/ }));
  expect(await screen.findByText("第 3 / 4 页")).toBeVisible();

  // Toggle to flat page mode and back to knowledge-grouped mode via shadcn Tabs
  const modeTabs = within(rail).getByRole("tablist", { name: "页码概览视图" });
  expect(modeTabs).toHaveAttribute("data-slot", "tabs-list");
  await user.click(within(rail).getByRole("tab", { name: "页码" }));
  expect(within(rail).queryByText("变量概念")).not.toBeInTheDocument();
  await user.click(within(rail).getByRole("tab", { name: "知识点" }));
  expect(within(rail).getByText("变量概念")).toBeVisible();

  // Verify jump page input uses refined focus ring instead of heavy ring-3
  const jumpInput = screen.getByLabelText("跳到页码");
  expect(jumpInput.className).toContain("focus-visible:ring-1");
});

it("keeps open PPT workspace mounted without flashing during background conversion polling", async () => {
  let materialsFetches = 0;
  let narrationFetches = 0;
  const convertingDeck = {
    id: 10,
    title: "新上传课件",
    kind: "presentation",
    status: "processing",
    chapter_ids: [17],
    owner_id: 2,
  };

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) {
      materialsFetches += 1;
      return json([deck, { ...convertingDeck, status: materialsFetches >= 2 ? "ready" : "processing" }]);
    }
    if (url.pathname.endsWith("/narrations")) {
      narrationFetches += 1;
      return json({
        material_id: 9,
        pages: [1, 2].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: null,
        })),
        coverage: { pages: 2, covered: 0, missing: 2, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 0, total: 0, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  const openBtns = await screen.findAllByRole("button", { name: "打开工作区" });
  await user.click(openBtns[0]);
  expect(await screen.findByText("第 1 / 2 页")).toBeVisible();

  // Navigate to slide 2 before the 2.5s background poll runs
  await user.click(screen.getByRole("button", { name: /第 2 页/ }));
  expect(await screen.findByText("第 2 / 2 页")).toBeVisible();
  const initialNarrationFetches = narrationFetches;

  // Wait for the 2.5s background poll to refresh material status from processing -> ready
  await waitFor(() => expect(materialsFetches).toBeGreaterThanOrEqual(2), { timeout: 4500 });

  // Open PPT workspace must remain mounted on page 2 without re-fetching narrations
  expect(screen.getByText("第 2 / 2 页")).toBeVisible();
  expect(narrationFetches).toBe(initialNarrationFetches);
});

it("refreshes knowledge points when opening a deck whose pipeline completed in background", async () => {
  let knowledgeFetches = 0;
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [1, 2].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: { status: "accepted", script: `讲稿 ${n}` },
        })),
        coverage: { pages: 2, covered: 2, missing: 0, draft: 0, accepted: 2, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, kind: "pipeline", status: "done", done: 1, total: 1, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      knowledgeFetches += 1;
      if (knowledgeFetches === 1) {
        return json({ chapters: [{ id: 17, stable_id: "ch-17", title: "基础语法", order_index: 1, materials: [], points: [] }] });
      }
      return json({
        chapters: [
          {
            id: 17,
            stable_id: "ch-17",
            title: "基础语法",
            order_index: 1,
            materials: [{ id: 9, stable_id: "m-9", title: "变量与表达式课件", kind: "presentation", pages: 2 }],
            points: [
              {
                id: 99,
                stable_id: "kp-99",
                chapter_id: 17,
                title: "变量概念",
                section: "1.1 变量",
                brief: "变量定义",
                question_count: 0,
                sources: [{ material_id: 9, material_title: "变量与表达式课件", pages: [2] }],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  await waitFor(() => expect(knowledgeFetches).toBe(1));

  await user.click(await screen.findByRole("button", { name: "打开工作区" }));

  const rail = await screen.findByLabelText("幻灯片页码概览");
  expect(await within(rail).findByText("变量概念")).toBeVisible();
  expect(screen.getByRole("tab", { name: /^知识点\s*1$/ })).toBeVisible();
});

it("opens target material and slide directly from URL query parameters ?material=9&page=3", async () => {
  history.replaceState({}, "", "/teacher/courseware?course=12&material=9&page=3");
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [1, 2, 3].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: null,
        })),
        coverage: { pages: 3, covered: 0, missing: 3, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 3, items: [] });
    return json({});
  });

  render(<CoursewarePage courseId={12} />);
  expect(await screen.findByText("第 3 / 3 页")).toBeVisible();
  expect(screen.queryByRole("tab", { name: "错点统计" })).not.toBeInTheDocument();
});

it("shows clear alert and clears deep-link when ?material=999 no longer exists", async () => {
  history.replaceState({}, "", "/teacher/courseware?course=12&material=999&page=2");
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("目标课件（#999 · 第 2 页）已移除或不可用");
  expect(within(alert).getByRole("button", { name: "返回" })).toBeVisible();

  await user.click(within(alert).getByRole("button", { name: "清除定位" }));
  expect(screen.queryByText(/已移除或不可用/)).not.toBeInTheDocument();
  expect(location.search).toBe("?course=12");
});

it("shows clear warning banner when deep-link ?page=99 exceeds actual slide count", async () => {
  history.replaceState({}, "", "/teacher/courseware?course=12&material=9&page=99");
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [1, 2, 3].map((n) => ({
          page_no: n,
          title: `第${n}页`,
          has_text: true,
          source_chars: 10,
          source_text: `内容 ${n}`,
          raw_text: `内容 ${n}`,
          digest: { title: `第${n}页`, topic: "", tags: [], text: `内容 ${n}`, status: "draft", source: "ai", image_state: "none", model: "m" },
          narration: null,
        })),
        coverage: { pages: 3, covered: 0, missing: 3, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 3, items: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  expect(await screen.findByText(/原定位第 99 页已超出当前课件页数（共 3 页）/)).toBeVisible();
  expect(screen.getByText("第 3 / 3 页")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "关闭页码提示" }));
  expect(screen.queryByText(/原定位第 99 页已超出当前课件页数/)).not.toBeInTheDocument();
});

it("cancels stale preview metadata and fileBlob downloads when switching from slow material A to fast material B", async () => {
  const pdfA = {
    id: 21,
    title: "慢速讲义A",
    kind: "pdf",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };
  const pdfB = {
    id: 22,
    title: "快速讲义B",
    kind: "pdf",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };

  const fileASignals: AbortSignal[] = [];
  const metaASignals: AbortSignal[] = [];
  let resolveMetaA!: (res: Response) => void;
  let metaACall = 0;

  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() {
      return "blob:material-b";
    }
    static revokeObjectURL() {}
  });

  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return Promise.resolve(json({ chapters: [chapter] }));
    if (url.pathname.endsWith("/materials")) return Promise.resolve(json([pdfA, pdfB]));
    if (url.pathname.endsWith("/course-studio/knowledge")) return Promise.resolve(json({ chapters: [] }));
    if (url.pathname.endsWith("/course-graph/tasks")) return Promise.resolve(json([]));
    if (url.pathname.endsWith("/course-studio/jobs")) return Promise.resolve(json({ jobs: [] }));

    if (url.pathname.endsWith("/materials/21")) {
      metaACall += 1;
      if (metaACall === 1) {
        // First time: slow metadata A -> verify switching to fast B aborts A's metadata request and never overwrites B
        if (init?.signal) metaASignals.push(init.signal);
        return new Promise<Response>((resolve) => {
          resolveMetaA = resolve;
        });
      }
      // Second time: immediate metadata A, slow fileBlob (/materials/21/file) -> verify closing/switching aborts fileBlob
      return Promise.resolve(
        json({
          id: 21,
          title: "慢速讲义A",
          kind: "pdf",
          status: "ready",
          filename: "slow-a.pdf",
          media_type: "application/pdf",
          media_url: "/api/teacher/courses/12/materials/21/file",
        }),
      );
    }

    if (url.pathname.endsWith("/materials/22")) {
      return Promise.resolve(
        json({
          id: 22,
          title: "快速讲义B",
          kind: "pdf",
          status: "ready",
          filename: "fast-b.pdf",
          media_type: "application/pdf",
          media_url: "/api/teacher/courses/12/materials/22/file",
        }),
      );
    }

    if (url.pathname.endsWith("/materials/21/file")) {
      if (init?.signal) fileASignals.push(init.signal);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    }

    if (url.pathname.endsWith("/materials/22/file")) {
      return Promise.resolve(
        new Response("%PDF-1.4 fast B", {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        }),
      );
    }

    return Promise.resolve(json({}));
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  const itemA = await within(tree).findByRole("button", { name: /慢速讲义A/ });
  const itemB = await within(tree).findByRole("button", { name: /快速讲义B/ });

  // 1) Slow metadata A followed by fast metadata B -> A is aborted, B renders, and late A never overwrites B
  fireEvent.contextMenu(itemA);
  await user.click(await screen.findByRole("menuitem", { name: "预览原件" }));
  expect(metaASignals).toHaveLength(1);
  expect(metaASignals[0].aborted).toBe(false);

  fireEvent.contextMenu(itemB);
  await user.click(await screen.findByRole("menuitem", { name: "预览原件" }));
  expect(metaASignals[0].aborted).toBe(true);
  expect(await screen.findByTitle("快速讲义B")).toBeInTheDocument();

  await act(async () => {
    resolveMetaA(
      json({
        id: 21,
        title: "慢速讲义A",
        kind: "pdf",
        status: "ready",
        filename: "slow-a.pdf",
        media_type: "application/pdf",
        media_url: "/api/teacher/courses/12/materials/21/file",
      }),
    );
    await Promise.resolve();
  });
  expect(screen.getByTitle("快速讲义B")).toBeInTheDocument();
  expect(screen.queryByTitle("慢速讲义A")).not.toBeInTheDocument();

  // 2) Close viewer B, open preview A (slow fileBlob), then close dialog -> A's fileBlob AbortSignal is aborted cleanly
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "快速讲义B" })).not.toBeInTheDocument());

  fireEvent.contextMenu(itemA);
  await user.click(await screen.findByRole("menuitem", { name: "预览原件" }));
  await waitFor(() => expect(fileASignals).toHaveLength(1));
  expect(fileASignals[0].aborted).toBe(false);

  await user.keyboard("{Escape}");
  await waitFor(() => expect(fileASignals[0].aborted).toBe(true));
});

it("awaits slow (>2.5s) material conversion polls without overlap and backs off on consecutive 503 errors", async () => {
  vi.useFakeTimers();
  try {
    const convertingDeck = {
      id: 30,
      title: "转换中课件",
      kind: "presentation",
      status: "processing",
      chapter_ids: [17],
      owner_id: 2,
    };

    let materialsCall = 0;
    let activeMaterialsGets = 0;
    let maxConcurrentGets = 0;
    let nowMs = 0;
    const pollTimestamps: number[] = [];

    vi.stubGlobal("fetch", (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) return Promise.resolve(json({ chapters: [chapter] }));
      if (url.pathname.endsWith("/course-studio/knowledge")) return Promise.resolve(json({ chapters: [] }));
      if (url.pathname.endsWith("/course-graph/tasks")) return Promise.resolve(json([]));
      if (url.pathname.endsWith("/course-studio/jobs")) return Promise.resolve(json({ jobs: [] }));
      if (url.pathname.endsWith("/materials")) {
        materialsCall += 1;
        if (materialsCall === 1) {
          // Initial useResource load
          return Promise.resolve(json([convertingDeck]));
        }
        pollTimestamps.push(nowMs);
        activeMaterialsGets += 1;
        maxConcurrentGets = Math.max(maxConcurrentGets, activeMaterialsGets);

        if (materialsCall === 2) {
          // Poll #1 takes 4000ms (> 2500ms interval!) -> must NOT overlap with Poll #2!
          return new Promise<Response>((resolve) => {
            setTimeout(() => {
              activeMaterialsGets -= 1;
              resolve(json([convertingDeck]));
            }, 4000);
          });
        }
        if (materialsCall === 3 || materialsCall === 4) {
          // Polls #2 & #3 fail with 503 -> must trigger 2500ms -> 5000ms exponential backoff!
          activeMaterialsGets -= 1;
          return Promise.resolve(
            new Response(JSON.stringify({ detail: "gateway busy" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        activeMaterialsGets -= 1;
        return Promise.resolve(json([{ ...convertingDeck, status: "ready" }]));
      }
      return Promise.resolve(json({}));
    });

    const advance = async (ms: number) => {
      nowMs += ms;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    render(<CoursewarePage courseId={12} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(materialsCall).toBe(1);

    // t=2500ms: Poll #1 starts (takes 4000ms)
    await advance(2500);
    expect(pollTimestamps).toEqual([2500]);
    expect(activeMaterialsGets).toBe(1);

    // t=5500ms (3000ms after Poll #1 started): Poll #1 still running, NO overlap!
    await advance(3000);
    expect(pollTimestamps).toEqual([2500]);
    expect(maxConcurrentGets).toBe(1);

    // t=6500ms: Poll #1 finishes -> schedules next poll +2500ms (t=9000ms)
    await advance(1000);
    expect(activeMaterialsGets).toBe(0);

    // t=9000ms: Poll #2 fails 503 -> attempt=1 -> schedules +5000ms (t=14000ms)
    await advance(2500);
    expect(pollTimestamps).toEqual([2500, 9000]);

    // t=11500ms (+2500ms): backed off to 5000ms, so NOT fired yet!
    await advance(2500);
    expect(pollTimestamps).toEqual([2500, 9000]);

    // t=14000ms (+5000ms): Poll #3 fails 503 -> attempt=2 -> schedules +10000ms (t=24000ms)
    await advance(2500);
    expect(pollTimestamps).toEqual([2500, 9000, 14000]);

    // t=19000ms (+5000ms): backed off to 10000ms, so NOT fired yet!
    await advance(5000);
    expect(pollTimestamps).toEqual([2500, 9000, 14000]);

    // t=24000ms (+10000ms): Poll #4 succeeds and transitions deck to ready -> polling stops!
    await advance(5000);
    expect(pollTimestamps).toEqual([2500, 9000, 14000, 24000]);
    expect(maxConcurrentGets).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("aborts pending preview A and never pops up A viewer after opening material B workspace", async () => {
  const pdfA = {
    id: 21,
    title: "待预览讲义A",
    kind: "pdf",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };
  const previewSignals: AbortSignal[] = [];
  let resolvePreviewA!: (res: Response) => void;

  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return Promise.resolve(json({ chapters: [chapter] }));
    if (url.pathname.endsWith("/materials")) return Promise.resolve(json([pdfA, deck]));
    if (url.pathname.endsWith("/materials/21")) {
      if (init?.signal) previewSignals.push(init.signal);
      return new Promise<Response>((resolve) => {
        resolvePreviewA = resolve;
      });
    }
    if (url.pathname.endsWith("/narrations")) {
      return Promise.resolve(
        json({
          material_id: 9,
          pages: [{ page_no: 1, title: "第1页", has_text: true, source_chars: 6, source_text: "内容", raw_text: "内容", digest: null, narration: null }],
          coverage: { pages: 1, covered: 0, missing: 1, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
        }),
      );
    }
    if (url.pathname.endsWith("/narrations/quota")) return Promise.resolve(json({ available: true, used_today: 0, daily_limit: 50 }));
    if (url.pathname.endsWith("/narrations/audio")) return Promise.resolve(json({ available: true, voice: "Meilin", model: "tts-1", pages: [] }));
    if (url.pathname.endsWith("/narrations/job")) return Promise.resolve(json({ running: false, queued: false, status: "done", done: 0, total: 0, message: "", failed: [] }));
    if (url.pathname.endsWith("/course-studio/knowledge")) return Promise.resolve(json({ chapters: [] }));
    if (url.pathname.endsWith("/course-graph/tasks")) return Promise.resolve(json([]));
    if (url.pathname.endsWith("/course-studio/jobs")) return Promise.resolve(json({ jobs: [] }));
    return Promise.resolve(json({}));
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);
  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  const itemA = await within(tree).findByRole("button", { name: /待预览讲义A/ });
  const itemB = await within(tree).findByRole("button", { name: /变量与表达式课件/ });

  // Trigger preview A (slow metadata GET), then directly click B to open B's workspace
  fireEvent.contextMenu(itemA);
  await user.click(await screen.findByRole("menuitem", { name: "预览原件" }));
  expect(previewSignals).toHaveLength(1);
  expect(previewSignals[0].aborted).toBe(false);

  await user.click(itemB);
  expect(previewSignals[0].aborted).toBe(true);
  expect(await screen.findByText("第 1 / 1 页")).toBeVisible();

  // Late preview A response resolves -> must NEVER pop up MaterialViewer dialog over B's workspace!
  await act(async () => {
    resolvePreviewA(
      json({
        id: 21,
        title: "待预览讲义A",
        kind: "pdf",
        status: "ready",
        filename: "a.pdf",
        media_type: "application/pdf",
        media_url: "/api/teacher/courses/12/materials/21/file",
      }),
    );
    await Promise.resolve();
  });
  expect(screen.queryByRole("dialog", { name: "待预览讲义A" })).not.toBeInTheDocument();
});

it("scrolls active slide button into view after expanding a collapsed knowledge group on jump", async () => {
  const scrollTargets: string[] = [];
  const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function () {
    scrollTargets.push(this.textContent ?? "");
  };
  try {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
      if (url.pathname.endsWith("/materials")) return json([deck]);
      if (url.pathname.endsWith("/narrations")) {
        return json({
          material_id: 9,
          pages: [1, 2, 3].map((n) => ({
            page_no: n,
            title: `第${n}页`,
            has_text: true,
            source_chars: 10,
            source_text: `内容 ${n}`,
            raw_text: `内容 ${n}`,
            digest: null,
            narration: null,
          })),
          coverage: { pages: 3, covered: 0, missing: 3, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
        });
      }
      if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
      if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
      if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 3, total: 3, message: "", failed: [] });
      if (url.pathname.endsWith("/course-studio/knowledge")) {
        return json({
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
                  brief: "变量绑定",
                  question_count: 1,
                  sources: [{ material_id: 9, material_title: deck.title, pages: [2, 3] }],
                },
              ],
            },
          ],
        });
      }
      if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      return json({});
    });

    const user = userEvent.setup();
    render(<CoursewarePage courseId={12} />);
    await user.click(await screen.findByRole("button", { name: "打开工作区" }));

    const rail = await screen.findByLabelText("幻灯片页码概览");
    const kpToggle = await within(rail).findByRole("button", { name: /变量概念/ });

    // Collapse group 变量概念 (hides pages 2 & 3)
    await user.click(kpToggle);
    expect(within(rail).queryByRole("button", { name: /第 3 页/ })).not.toBeInTheDocument();
    scrollTargets.length = 0;

    // Jump directly to page 3 via jump input -> expands collapsed group AND calls scrollIntoView on mounted page 3 button!
    const jumpInput = screen.getByLabelText("跳到页码");
    await user.clear(jumpInput);
    await user.type(jumpInput, "3{Enter}");

    const page3Btn = await within(rail).findByRole("button", { name: /第 3 页/ });
    expect(page3Btn).toHaveAttribute("aria-current", "true");
    expect(scrollTargets.some((text) => text.includes("第 3 页"))).toBe(true);
  } finally {
    HTMLElement.prototype.scrollIntoView = origScrollIntoView;
  }
});

it("cancels pending original file preview immediately on new deep-link arrival even while materials list is loading", async () => {
  const pdfA = {
    id: 21,
    title: "待预览讲义A",
    kind: "pdf",
    status: "ready",
    chapter_ids: [17],
    owner_id: 2,
  };
  const failedDeck = {
    id: 25,
    title: "解析失败讲义",
    kind: "pdf",
    status: "failed",
    chapter_ids: [17],
    owner_id: 2,
  };
  const previewSignals: AbortSignal[] = [];
  let materialsCalls = 0;
  let resolveMaterialsReload!: (res: Response) => void;
  let resolvePreviewA!: (res: Response) => void;

  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const method = init?.method ?? "GET";
    if (url.pathname.endsWith("/catalog")) return Promise.resolve(json({ chapters: [chapter] }));
    if (url.pathname.endsWith("/materials") && method === "GET") {
      materialsCalls += 1;
      if (materialsCalls === 1) {
        return Promise.resolve(json([pdfA, failedDeck, deck]));
      }
      return new Promise<Response>((resolve) => {
        resolveMaterialsReload = resolve;
      });
    }
    if (url.pathname.endsWith("/materials/25/retry") && method === "POST") {
      return Promise.resolve(json({ ok: true }));
    }
    if (url.pathname.endsWith("/materials/21") && method === "GET") {
      if (init?.signal) previewSignals.push(init.signal);
      return new Promise<Response>((resolve) => {
        resolvePreviewA = resolve;
      });
    }
    if (url.pathname.endsWith("/narrations")) {
      return Promise.resolve(
        json({
          material_id: 9,
          pages: [{ page_no: 1, title: "第1页", has_text: true, source_chars: 6, source_text: "内容", raw_text: "内容", digest: null, narration: null }],
          coverage: { pages: 1, covered: 0, missing: 1, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
        }),
      );
    }
    if (url.pathname.endsWith("/narrations/quota")) return Promise.resolve(json({ available: true, used_today: 0, daily_limit: 50 }));
    if (url.pathname.endsWith("/narrations/audio")) return Promise.resolve(json({ available: true, voice: "Meilin", model: "tts-1", pages: [] }));
    if (url.pathname.endsWith("/narrations/job")) return Promise.resolve(json({ running: false, queued: false, status: "done", done: 0, total: 0, message: "", failed: [] }));
    if (url.pathname.endsWith("/course-studio/knowledge")) return Promise.resolve(json({ chapters: [] }));
    if (url.pathname.endsWith("/course-graph/tasks")) return Promise.resolve(json([]));
    if (url.pathname.endsWith("/course-studio/jobs")) return Promise.resolve(json({ jobs: [] }));
    return Promise.resolve(json({}));
  });

  const user = userEvent.setup();
  const view = render(<CoursewarePage courseId={12} routeSearch="" />);
  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  const itemFailed = await within(tree).findByRole("button", { name: /解析失败讲义/ });
  const itemA = await within(tree).findByRole("button", { name: /待预览讲义A/ });

  // 1) Trigger retry -> puts `matResource.loading` into `true` (held open via `resolveMaterialsReload`)
  fireEvent.contextMenu(itemFailed);
  await user.click(await screen.findByRole("menuitem", { name: "重新解析" }));
  await waitFor(() => expect(materialsCalls).toBe(2));

  // 2) Start slow preview A while `matResource.loading === true`
  fireEvent.contextMenu(itemA);
  await user.click(await screen.findByRole("menuitem", { name: "预览原件" }));
  expect(previewSignals).toHaveLength(1);
  expect(previewSignals[0].aborted).toBe(false);

  // 3) Deep-link `?material=9&page=1` arrives while `matResource.loading` is STILL `true` -> immediately aborts preview A!
  view.rerender(<CoursewarePage courseId={12} routeSearch="?material=9&page=1" />);
  await waitFor(() => expect(previewSignals[0].aborted).toBe(true));

  // Late preview A response must never pop open MaterialViewer
  await act(async () => {
    resolvePreviewA(
      json({
        id: 21,
        title: "待预览讲义A",
        kind: "pdf",
        status: "ready",
        filename: "a.pdf",
        media_type: "application/pdf",
        media_url: "/api/teacher/courses/12/materials/21/file",
      }),
    );
    await Promise.resolve();
  });
  expect(screen.queryByRole("dialog", { name: "待预览讲义A" })).not.toBeInTheDocument();

  // Once materials reload completes, the deep-linked deck opens cleanly
  await act(async () => {
    resolveMaterialsReload(json([pdfA, deck]));
    await Promise.resolve();
  });
  expect(await screen.findByText("第 1 / 1 页")).toBeVisible();
});

it("opens 随堂练习 tab directly via ?material=9&tab=inserted deep link", async () => {
  history.replaceState({}, "", "/teacher/courseware?course=12&material=9&tab=inserted");
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([deck]);
    if (url.pathname.endsWith("/narrations")) {
      return json({
        material_id: 9,
        pages: [{ page_no: 1, title: "第1页", has_text: true, source_chars: 10, source_text: "内容", raw_text: "内容", digest: { title: "第1页", topic: "", tags: [], text: "内容", status: "draft", source: "ai", image_state: "none", model: "m" }, narration: null }],
        coverage: { pages: 1, covered: 0, missing: 1, draft: 0, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      });
    }
    if (url.pathname.endsWith("/narrations/quota")) return json({ available: true, used_today: 0, daily_limit: 50 });
    if (url.pathname.endsWith("/narrations/audio")) return json({ available: true, voice: "Meilin", model: "tts-1", pages: [] });
    if (url.pathname.endsWith("/narrations/job")) return json({ running: false, queued: false, status: "done", done: 1, total: 1, message: "", failed: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/inserted-pages")) return json({ material_id: 9, total_pages: 1, items: [] });
    return json({});
  });

  render(<CoursewarePage courseId={12} />);
  expect(await screen.findByRole("button", { name: "按知识点一键推荐插页" })).toBeVisible();
});

it("displays Chinese 文件缺失 badge and unavailable notice for materials with missing status", async () => {
  const missingDeck = {
    id: 31,
    title: "丢失的课件",
    kind: "presentation",
    status: "missing",
    chapter_ids: [17],
    owner_id: 2,
  };
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/materials")) return json([missingDeck]);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return json([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });

  const user = userEvent.setup();
  render(<CoursewarePage courseId={12} />);

  const tree = await screen.findByRole("complementary", { name: "章节与资料目录" });
  const item = await within(tree).findByRole("button", { name: /丢失的课件/ });
  expect(within(item).getByText("文件缺失")).toBeVisible();
  expect(within(item).queryByText("missing")).not.toBeInTheDocument();

  await user.click(item);
  expect(await screen.findByText("资料源文件缺失，暂不可用；请点击「编辑与替换文件」重新上传。")).toBeVisible();
  expect(screen.queryByText("missing")).not.toBeInTheDocument();
  expect(screen.queryByText(/正在转换处理中/)).not.toBeInTheDocument();
});

