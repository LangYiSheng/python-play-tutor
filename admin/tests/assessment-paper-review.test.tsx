import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  DraftReviewRightCanvas,
  type PaperDraftReview,
  useDraftReviewSession,
} from "@/features/assessments/wizard-v2-review-pane";
import type { ActivityPreviewQuestion } from "@/lib/course-studio-api";
import * as pythonRunner from "../../shared/pythonRunner";

function draft(id: string, canApprove = true): ActivityPreviewQuestion {
  return {
    id, title: `变量题 ${id}`, kind: "single_choice", slot: "single_choice", coding_type: "",
    usage: "assessment", difficulty: "易", has_samples: false, prompt_preview: "题干",
    knowledge_point_ids: [7], knowledge_point_titles: ["变量"], can_approve: canApprove,
    usages: [], used_in_assessment: false, used_in_practice: false, used_in_inserted_page: false,
  };
}

function Review({ paper }: { paper: PaperDraftReview }) {
  const session = useDraftReviewSession({
    enabled: true, courseId: 9, chapterId: 34, category: "assessment",
    allChapterKpIds: [7], reloadSignal: 0, onInventoryMutated: () => {}, paper,
  });
  return <DraftReviewRightCanvas courseId={9} points={[]} session={session} />;
}

function renderReview(options: Partial<PaperDraftReview> = {}, failingId?: string) {
  const paper: PaperDraftReview = {
    scope: "paper", draftIds: ["q1", "q2"], drafts: [draft("q1"), draft("q2"), draft("outside")],
    assessmentOnly: true, canAdd: true, onStatus: vi.fn(), onRemove: vi.fn(), onAdd: vi.fn(),
    onBack: vi.fn(), onRefresh: vi.fn(), ...options,
  };
  const updates: string[] = [];
  const chapterRequests: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.endsWith("/activity-assembly/drafts")) {
      chapterRequests.push(JSON.parse(String(init?.body)));
      return Response.json({ items: paper.drafts, total: paper.drafts.length });
    }
    if (path.endsWith("/questions/batch-approve")) {
      const ids: string[] = JSON.parse(String(init?.body)).question_ids;
      updates.push(`${path} ${ids.join(",")}`);
      return Response.json({
        approved_ids: ids.filter((id) => id !== failingId),
        errors: failingId ? [{ id: failingId, detail: "审核失败" }] : [],
      });
    }
    const id = path.split("/").at(-1);
    if (init?.method === "PUT") {
      updates.push(`${path} ${JSON.parse(String(init.body)).status}`);
      if (failingId === id) return Response.json({ detail: "审核失败" }, { status: 409 });
    }
    return Response.json({ id, prompt: `完整题干 ${id}`, kind: "single_choice" });
  });
  const rendered = render(<Review paper={paper} />);
  return { rendered, paper, updates, chapterRequests, user: userEvent.setup() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("通过本题单先补验旧草稿，留下示例相同或失效的题，其余按原题位审核", async () => {
  const drafts = ["ready", "ok", "same", "changed"].map((id) => ({
    ...draft(id), kind: "code_compare", slot: "code_compare", needs_example_run: id !== "ready",
  }));
  const { paper, user } = renderReview({
    practiceMode: "fixed", assessmentOnly: false, draftIds: drafts.map(q => q.id), drafts,
  });
  const run = vi.fn().mockResolvedValueOnce({ A: null, B: false })
    .mockResolvedValueOnce({ A: 0, B: 0 }).mockResolvedValueOnce({ A: 0, B: 1 });
  const dispose = vi.fn();
  vi.spyOn(pythonRunner, "createComparisonRunner").mockReturnValue({ run, ready: vi.fn(), dispose });
  const calls: [string, unknown][] = [];
  const root = "/api/teacher/courses/9/questions/";
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ id: "q", kind: "code_compare" });
    calls.push([path.slice(root.length), JSON.parse(String(init.body))]);
    if (path === root + "comparison-examples") return Response.json({
      items: drafts.slice(1).map(({ id }) => ({
        id, fingerprint: id + "-hash",
        structure: { input: { type: "integer" }, programs: { A: "A", B: "B" } },
        answer: { program: "B", example: { input: 0 } },
      })),
      verified_ids: [], errors: [],
    });
    if (path === root + "comparison-examples/verify") return Response.json({
      verified_ids: ["ok"], errors: [{ id: "changed", detail: "题目已修改，请刷新后重新验证" }],
    });
    return Response.json({ approved_ids: ["ready", "ok"], errors: [] });
  });
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "通过本题单 (4)" }));
  await waitFor(() => expect(paper.onStatus).toHaveBeenCalledWith(["ready", "ok"], "approved"));
  expect(dispose).toHaveBeenCalledTimes(3);
  expect(run).toHaveBeenCalledWith(0, expect.any(AbortSignal));
  expect(calls).toEqual([
    ["comparison-examples", { question_ids: ["ok", "same", "changed"] }],
    ["comparison-examples/verify", { items: [
      { id: "ok", fingerprint: "ok-hash", A: null, B: false },
      { id: "changed", fingerprint: "changed-hash", A: 0, B: 1 },
    ] }],
    ["batch-approve", { question_ids: ["ready", "ok"], expected_status: "draft" }],
  ]);
  expect(screen.getByText(/变量题 same：两段程序都返回 0/)).toBeVisible();
  expect(screen.getByText(/变量题 changed：题目已修改/)).toBeVisible();
  expect(screen.getByRole("link", { name: "修改 变量题 same" })).toHaveAttribute("href", expect.stringContaining("question=same"));
  expect(paper.onBack).not.toHaveBeenCalled();
});

it("批量通过仅处理本卷可审核的题，移出共享题不改变其状态", async () => {
  const { paper, updates, chapterRequests, user } = renderReview({
    draftIds: ["q2", "q1", "shared", "q2"],
    drafts: [draft("q1"), draft("q2"), draft("shared", false), draft("outside")],
  });
  expect(screen.queryByText("变量题 outside")).toBeNull();
  await user.click(screen.getByRole("button", { name: "通过本卷 (2)" }));
  await waitFor(() => expect(paper.onStatus).toHaveBeenCalledWith(["q2", "q1"], "approved"));
  expect(updates).toEqual(["/api/teacher/courses/9/questions/batch-approve q2,q1"]);
  expect(chapterRequests).toHaveLength(0);
  expect(paper.onBack).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "移出试卷 变量题 shared" }));
  expect(paper.onRemove).toHaveBeenCalledWith("shared");
  expect(updates).toHaveLength(1);
});

it("从试卷打开单题只展示该题详情，通过后回到试卷", async () => {
  const { paper, user } = renderReview({ focusId: "q2" });
  expect(await screen.findByText("完整题干 q2")).toBeVisible();
  expect(screen.queryByText("变量题 q1")).toBeNull();
  expect(screen.queryByRole("button", { name: /通过本卷/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "通过 变量题 q2" }));
  await waitFor(() => expect(paper.onStatus).toHaveBeenCalledWith(["q2"], "approved"));
  expect(paper.onBack).toHaveBeenCalledTimes(1);
  expect(paper.onAdd).not.toHaveBeenCalled();
});

it("本卷审核部分失败时只回填已通过的题，保留失败题以供重试", async () => {
  const { paper, rendered, user } = renderReview({}, "q2");
  await user.click(screen.getByRole("button", { name: "通过本卷 (2)" }));
  await waitFor(() => expect(paper.onStatus).toHaveBeenCalledWith(["q1"], "approved"));
  expect(paper.onBack).not.toHaveBeenCalled();
  rendered.rerender(<Review paper={{ ...paper, draftIds: ["q2"], drafts: [draft("q2")] }} />);
  expect(screen.getByText(/已通过 1 道，1 道失败/)).toBeVisible();
  expect(screen.getByRole("button", { name: "通过 变量题 q2" })).toBeEnabled();
  expect(screen.queryByText("变量题 q1")).toBeNull();
});

it("从本章草稿通过并加入时先审核成功，再加入空位，已有题不能重复加入", async () => {
  const { paper, chapterRequests, user } = renderReview({ scope: "chapter" });
  const add = await screen.findByRole("button", { name: "通过并加入试卷 变量题 outside" });
  expect(chapterRequests).toEqual([expect.objectContaining({ chapter_id: 34, assessment_only: true })]);
  expect(screen.queryByRole("button", { name: "通过并加入试卷 变量题 q1" })).toBeNull();
  await user.click(add);
  await waitFor(() => expect(paper.onAdd).toHaveBeenCalledWith({ ...draft("outside"), status: "ready" }));
  expect(paper.onStatus).toHaveBeenCalledWith(["outside"], "approved");
});

it("未审核成功的本章题目不加入试卷，试卷已满时也不提供加入入口", async () => {
  const { paper, rendered, user } = renderReview({ scope: "chapter" }, "outside");
  await user.click(await screen.findByRole("button", { name: "通过并加入试卷 变量题 outside" }));
  expect(await screen.findByText("审核失败")).toBeVisible();
  expect(paper.onAdd).not.toHaveBeenCalled();
  expect(paper.onStatus).not.toHaveBeenCalled();
  rendered.rerender(<Review paper={{ ...paper, canAdd: false }} />);
  expect(screen.queryByRole("button", { name: /通过并加入试卷/ })).toBeNull();
});
