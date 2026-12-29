import { useState, type ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as files from "@/lib/api";
import { authoringApi, type AuthoringQuestion } from "@/lib/authoring-api";
import { courseStudioApi, type KnowledgeChapter } from "@/lib/course-studio-api";
import { CoursewareRail } from "@/features/authoring/courseware-preview";
import { Composer, usePageCitation, type Prompt } from "@/features/authoring/composer";
import { pageKey, relatedPages, type PreviewSlot } from "@/features/authoring/courseware-pages";
import { ReferencePicker } from "@/features/authoring/reference-picker";
import { SourceProvider } from "@/features/authoring/sources";

const materials = [
  { id: 9, stable_id: "for", title: "循环.pptx", kind: "ppt", pages: 20 },
  { id: 10, stable_id: "while", title: "循环条件.pdf", kind: "pdf", pages: 10 },
];
const chapter: KnowledgeChapter = {
  id: 5, title: "第五章", stable_id: "5", order_index: 5, materials,
  points: [{
    id: 50, chapter_id: 5, stable_id: "50", title: "循环结构", section: "5.1", brief: "循环条件", question_count: 1,
    sources: [
      { material_id: 9, material_title: "循环.pptx", pages: [4, 2, 4, 6, 12] },
      { material_id: 10, material_title: "循环条件.pdf", pages: [2, 4] },
    ],
  }],
};
const slot: PreviewSlot = { id: "test", chapter_id: 5, point_id: 50, kind: "boolean" };
function question(mid: number, page: number): AuthoringQuestion {
  return { id: "q", title: "题目", prompt: "输出为 1。", kind: "boolean", answer: true, samples: [],
    source: { material_id: mid, page_no: page }, options: [], knowledge_point_ids: [50], chapter_ids: [5] };
}

describe("题位与课件关联", () => {
  it("优先指定页、本题引用、实际出处，保留真实页码与节选标记，不把跳页虚构成连续范围", () => {
    const links = relatedPages([chapter], {
      ...slot, refs: [{ kind: "quote", material_id: 9, page_no: 6, quote: "range(5)" }],
      question: question(10, 2),
      evidence_pages: [
        { material_id: 9, page_no: 2, excerpt: true },
        { material_id: 9, page_no: 4, focus: true },
        { material_id: 9, page_no: 6, excerpt: true },
      ],
    });
    expect(links.map(pageKey)).toEqual(["9:4", "9:6", "10:2", "9:2", "9:12", "10:4"]);
    expect(links[1]).toMatchObject({ reason: "本题引用", quote: "range(5)", excerpt: true });
    expect(links[2].reason).toBe("本题出处");
    expect(links[3].excerpt).toBe(true);
  });

  it("知识点关联多页时先定位该题实际使用的页，临时改题引用可覆盖定位", () => {
    const item: PreviewSlot = {
      ...slot, refs: [{ kind: "point", point_id: 50 }], question: question(9, 6),
    };
    expect(relatedPages([chapter], item)[0]).toMatchObject({ page_no: 6, reason: "本题出处" });
    const live = relatedPages([chapter], item, undefined, [], [{ kind: "page", material_id: 10, page_no: 4 }]);
    expect(live[0]).toMatchObject({ material_id: 10, page_no: 4, reason: "改题引用" });
  });

  it("随堂不显示其他课件和还没讲到的页面，包括旧任务与临时改题引用", () => {
    const links = relatedPages([chapter], {
      ...slot, after_page_no: 5, question: question(10, 2),
      evidence_pages: [{ material_id: 9, page_no: 6 }],
      refs: [{ kind: "point", point_id: 50 }],
    }, 9, [{ kind: "page", material_id: 10, page_no: 4 }], [{ kind: "page", material_id: 9, page_no: 12 }]);
    expect(links.map(pageKey)).toEqual(["9:2", "9:4", "9:5"]);
  });
});

function Sources({ children }: { children: ReactNode }) {
  return <SourceProvider enabled viewerId={3} courseId={7} sheet={{ entry: { type: "bank" } }}>
    {children}
  </SourceProvider>;
}

function ReferenceEditor({ initial, byChapter }: { initial: string; byChapter?: boolean }) {
  const [prompt, change] = useState<Prompt>({ text: initial, refs: [] });
  const citation = usePageCitation(prompt, false, 500);
  const item = { ...slot, point_id: byChapter ? null : 50, refs: prompt.refs,
    evidence_pages: byChapter ? undefined : [{ material_id: 9, page_no: 2, focus: true }] };
  return <Sources>
    <Composer label="要求" hint="出题" value={prompt} change={change} slot={item} limit={500} citation={citation} />
    <CoursewareRail slot={item} citation={citation} />
    <output data-testid="result">{JSON.stringify(prompt)}</output>
  </Sources>;
}

describe("关联原课件预览", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:page");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(courseStudioApi, "listKnowledge").mockResolvedValue({ chapters: [chapter] });
    vi.spyOn(authoringApi, "templates").mockResolvedValue({ templates: [] });
    vi.spyOn(authoringApi, "pages").mockImplementation(async (_, mid) => ({
      pages: [2, 4, 6, 12].map(n => ({ material_id: mid, page_no: n, text: "原文 " + mid + "/" + n, revision: "v1" })),
    }));
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("右栏一键引用当前页，保留已选文字，使用真实版本且不跳到首张或重复插入", async () => {
    const user = userEvent.setup();
    vi.spyOn(files, "fileBlob").mockResolvedValue(new Blob(["image"], { type: "image/png" }));
    render(<ReferenceEditor initial="已写好的要求" />);
    const box = screen.getByRole("textbox", { name: "要求" });
    await user.click(box);
    await user.keyboard("{Control>}a{/Control}");
    const next = await screen.findByRole("button", { name: "下一张关联课件" });
    await user.click(next);
    await user.click(next);
    await screen.findByRole("img", { name: "循环.pptx · 第 6 页" });
    await user.click(screen.getByRole("button", { name: "引用本页" }));
    expect(JSON.parse(screen.getByTestId("result").textContent!)).toEqual({
      text: "已写好的要求[引用1]", refs: [{ kind: "page", material_id: 9, page_no: 6, revision: "v1" }],
    });
    expect(screen.getByRole("img", { name: "循环.pptx · 第 6 页" })).toBeVisible();
    expect(screen.getByRole("button", { name: "已引用" })).toBeDisabled();
    expect(box.querySelectorAll("[data-ref]")).toHaveLength(1);
  });

  it("按章出题可以切换课件，引用时填补模板缺口，保持翻页与页码", async () => {
    const user = userEvent.setup();
    vi.spyOn(files, "fileBlob").mockResolvedValue(new Blob(["image"], { type: "image/png" }));
    render(<ReferenceEditor initial="参照[待引用]出题" byChapter />);
    await user.selectOptions(await screen.findByRole("combobox", { name: "本章课件" }), "10");
    await user.click(await screen.findByRole("button", { name: "下一张关联课件" }));
    await screen.findByRole("img", { name: "循环条件.pdf · 第 4 页" });
    await user.click(screen.getByRole("button", { name: "引用本页" }));
    expect(JSON.parse(screen.getByTestId("result").textContent!)).toEqual({
      text: "参照[引用1]出题", refs: [{ kind: "page", material_id: 10, page_no: 4, revision: "v1" }],
    });
    expect(screen.getByRole("img", { name: "循环条件.pdf · 第 4 页" })).toBeVisible();
    expect(screen.getByRole("button", { name: "下一张关联课件" })).toBeEnabled();
  });

  it("随题切换原图，切页释放旧资源，放大和收起保留阅读位置", async () => {
    const user = userEvent.setup();
    const read = vi.spyOn(files, "fileBlob").mockResolvedValue(new Blob(["image"], { type: "image/png" }));
    const { rerender } = render(<Sources><CoursewareRail slot={slot} /></Sources>);
    await screen.findByRole("img", { name: "循环.pptx · 第 2 页" });
    expect(read.mock.calls[0][0]).toMatch(/courses\/7\/materials\/9\/.*2\/page-image/);
    await user.click(screen.getByRole("button", { name: "下一张关联课件" }));
    await screen.findByRole("img", { name: "循环.pptx · 第 4 页" });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:page");
    await user.click(screen.getByRole("button", { name: "放大课件" }));
    await screen.findByRole("dialog", { name: "课件对照" });
    await screen.findByRole("img", { name: "循环.pptx · 第 4 页" });
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await user.click(await screen.findByRole("button", { name: "收起课件" }));
    await user.click(screen.getByRole("button", { name: "展开课件" }));
    await screen.findByRole("img", { name: "循环.pptx · 第 4 页" });
    rerender(<Sources><CoursewareRail slot={{ ...slot, id: "next", question: question(10, 2) }} /></Sources>);
    await screen.findByRole("img", { name: "循环条件.pdf · 第 2 页" });
    expect(screen.queryByText("原文 9/4")).toBeNull();
  });

  it("窄屏点开再取资料，缺图读取单页 PDF，PDF 不可用时保留原文", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
    const user = userEvent.setup();
    const read = vi.spyOn(files, "fileBlob").mockRejectedValue(new Error("暂无可用图片"))
      .mockRejectedValueOnce(new Error("图片不可用")).mockResolvedValueOnce(new Blob(["pdf"], { type: "application/pdf" }));
    render(<Sources><CoursewareRail slot={slot} /></Sources>);
    const open = await screen.findByRole("button", { name: "查看课件" });
    expect(read).not.toHaveBeenCalled();
    await user.click(open);
    await screen.findByTitle("循环.pptx · 第 2 页");
    expect(read.mock.calls[1][0]).toMatch(/\/2\/page-pdf$/);
    await user.click(screen.getByRole("button", { name: "下一张关联课件" }));
    await screen.findByText("原文 9/4");
    expect(screen.queryByTitle("循环.pptx · 第 2 页")).toBeNull();
  });

  it("引用卡内知识点可翻页预览，键盘确认引用仍指向该知识点", async () => {
    const user = userEvent.setup();
    const insert = vi.fn();
    vi.spyOn(files, "fileBlob").mockResolvedValue(new Blob(["image"], { type: "image/png" }));
    render(<Sources><ReferencePicker slot={slot} insert={insert} close={vi.fn()} /></Sources>);
    await screen.findByRole("img", { name: "循环.pptx · 第 2 页" });
    const next = screen.getByRole("button", { name: "下一张关联课件" });
    await user.click(next);
    await screen.findByRole("img", { name: "循环.pptx · 第 4 页" });
    expect(authoringApi.pages).toHaveBeenCalledOnce();
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(screen.getByRole("img", { name: "循环.pptx · 第 2 页" })).toBeVisible());
    await user.click(screen.getByRole("combobox", { name: "搜索引用" }));
    await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");
    expect(insert).toHaveBeenCalledWith({ kind: "point", point_id: 50 });
  });
});
