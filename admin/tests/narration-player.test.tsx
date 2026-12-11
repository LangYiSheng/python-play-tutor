import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  NarrationPlayer,
  pickInitialListenPage,
} from "@/features/materials/narration/player";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function build35PageFixture() {
  // 35 页课件：其中 5 页无音频（第 1 页封面无讲稿、第 3 页已接受未合成音频、第 10 页待审草稿、第 20 页已失效、第 35 页结语无讲稿），其余 30 页已配音可听
  const silentMap = new Map<
    number,
    "none" | "accepted_no_audio" | "draft" | "stale"
  >([
    [1, "none"],
    [3, "accepted_no_audio"],
    [10, "draft"],
    [20, "stale"],
    [35, "none"],
  ]);

  const pages = Array.from({ length: 35 }, (_, idx) => {
    const pageNo = idx + 1;
    const silentKind = silentMap.get(pageNo);
    const title =
      pageNo === 1
        ? "课程封面"
        : pageNo === 2
          ? "Python 变量与内存模型"
          : pageNo === 3
            ? "赋值语句细节"
            : pageNo === 4
              ? "引用与对象标识"
              : `核心专题第 ${pageNo} 节`;

    const narration =
      silentKind === "none"
        ? null
        : {
            text: `第 ${pageNo} 页口播讲稿：深入理解 ${title}。`,
            target_seconds: 20,
            status:
              silentKind === "draft"
                ? ("draft" as const)
                : silentKind === "stale"
                  ? ("stale" as const)
                  : ("accepted" as const),
            source: "ai_generated",
            model: "deepseek-chat",
            image_used: true,
            anchors: [],
            edited_by_teacher: false,
            reviewed_at: null,
            stale_reason: null,
          };

    return {
      page_no: pageNo,
      title,
      has_text: true,
      source_chars: 28,
      source_text: `第 ${pageNo} 页原始文本`,
      raw_text: `第 ${pageNo} 页原始文本`,
      digest: null,
      narration,
    };
  });

  const audioPages = pages.map((p) => {
    const isSilent = silentMap.has(p.page_no);
    return {
      page_no: p.page_no,
      status: p.narration?.status ?? "missing",
      ready: !isSilent,
      seconds: !isSilent ? 20 + (p.page_no % 3) * 10 : null,
    };
  });

  return {
    list: {
      material_id: 12,
      title: "Python 程序设计导论",
      coverage: {
        pages: 35,
        covered: 33,
        missing: 2,
        draft: 1,
        accepted: 31,
        rejected: 0,
        unavailable: 0,
        stale: 1,
      },
      pages,
    },
    audio: {
      available: true,
      voice: "longanhuan_v3.1",
      model: "cosyvoice-v3",
      pages: audioPages,
    },
  };
}

function installMediaAndFetchMocks(fixture = build35PageFixture()) {
  const imageRequests: number[] = [];
  const audioRequests: number[] = [];
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let urlSeq = 0;

  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    urlSeq += 1;
    const url = `blob:narration-asset-${urlSeq}`;
    createdUrls.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
    revokedUrls.push(url);
  });

  const playSpy = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockImplementation(async () => undefined);
  const pauseSpy = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => undefined);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(raw, window.location.origin);

      if (url.pathname.endsWith("/narrations")) {
        return jsonResponse(fixture.list);
      }
      if (url.pathname.endsWith("/narrations/audio")) {
        return jsonResponse(fixture.audio);
      }
      const imgMatch = /\/narrations\/(\d+)\/page-image$/.exec(url.pathname);
      if (imgMatch) {
        imageRequests.push(Number(imgMatch[1]));
        return new Response("PNG", {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      const audioMatch = /\/narrations\/(\d+)\/audio\/file$/.exec(url.pathname);
      if (audioMatch) {
        audioRequests.push(Number(audioMatch[1]));
        return new Response("MP3", {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      }
      return jsonResponse({});
    }),
  );

  return {
    fixture,
    imageRequests,
    audioRequests,
    createdUrls,
    revokedUrls,
    playSpy,
    pauseSpy,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("pickInitialListenPage", () => {
  it("picks exact playable initialPage, nearest playable on silent page (forward tie-break), or graceful fallback", () => {
    // 1. 当前浏览页本身可听 -> 直接定位当前页
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [2, 4, 5], 4)).toBe(4);

    // 2. 当前页不可听 -> 选择最近可听页；等距时优先向后
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [2, 5], 3)).toBe(2);
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [1, 5], 3)).toBe(5);
    expect(pickInitialListenPage([1, 2, 3, 4, 5], [2, 4], 3)).toBe(4);

    // 3. 未传 initialPage -> 首张可听页
    expect(pickInitialListenPage([1, 2, 3, 4], [3, 4])).toBe(3);
    expect(pickInitialListenPage([1, 2, 3, 4], [3, 4], null)).toBe(3);

    // 4. 全册尚无可听页 -> 回退第 1 页；空列表返回 null
    expect(pickInitialListenPage([1, 2, 3], [], 2)).toBe(1);
    expect(pickInitialListenPage([], [], 1)).toBeNull();
  });
});

describe("NarrationPlayer theater layout & controls", () => {
  it("renders theater stage, warm-paper subtitle, 35-segment duration track, and single-row bar without 35 numbered buttons", async () => {
    const { imageRequests } = installMediaAndFetchMocks();

    render(
      <NarrationPlayer
        courseId={1}
        materialId={12}
        title="Python 程序设计导论"
        initialPage={1}
        onClose={vi.fn()}
      />,
    );

    // 第 1 页无配音，自动定位至最近可听的第 2 页
    expect(
      await screen.findByText("第 2 / 35 页 · 30 页可听"),
    ).toBeVisible();
    expect(screen.getByText("Python 程序设计导论")).toBeVisible();
    expect(screen.getByText("Python 变量与内存模型")).toBeVisible();

    // 主舞台呈现高清幻灯片，且 PREFETCH = 5 仅预取 5 页而非全量 35 页
    const slideImg = await screen.findByRole("img", {
      name: "第 2 页：Python 变量与内存模型",
    });
    expect(slideImg).toBeVisible();
    await waitFor(() => {
      expect(imageRequests).toEqual([2, 4, 5, 6, 7]);
    });

    // 彻底移除旧版底部平铺的 35 个数字方块导航
    expect(
      screen.queryByRole("navigation", { name: "试听页码快选" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "试听第 15 页" })).toBeNull();

    // 暖纸字幕条独立呈现于控制坞上方，展示第 2 页讲稿
    const subtitleBar = screen.getByRole("status");
    expect(subtitleBar).toHaveTextContent(
      "第 2 页口播讲稿：深入理解 Python 变量与内存模型。",
    );

    // 分段进度轨道包含全部 35 个分段，区分可听段与无配音空槽
    const slider = screen.getByRole("slider", { name: "试听进度轨道" });
    expect(slider).toHaveAttribute("aria-valuemin", "1");
    expect(slider).toHaveAttribute("aria-valuemax", "35");
    expect(slider).toHaveAttribute("aria-valuenow", "2");

    const segments = slider.querySelectorAll("[data-track-page-no]");
    expect(segments).toHaveLength(35);
    expect(
      slider.querySelector('[data-track-page-no="1"]'),
    ).toHaveAttribute("data-track-playable", "false");
    expect(
      slider.querySelector('[data-track-page-no="2"]'),
    ).toHaveAttribute("data-track-playable", "true");

    // 实时时间进度与全册总时长显示，随 audio timeupdate 平滑推进分段填充
    expect(screen.getByText(/全册约/)).toBeVisible();
    const audioEl = await waitFor(() => {
      const el = document.querySelector("audio");
      expect(el).not.toBeNull();
      return el!;
    });

    Object.defineProperty(audioEl, "duration", {
      configurable: true,
      value: 40,
    });
    Object.defineProperty(audioEl, "currentTime", {
      configurable: true,
      writable: true,
      value: 10,
    });
    fireEvent.loadedMetadata(audioEl);
    fireEvent.timeUpdate(audioEl);

    expect(await screen.findByText("00:10 / 00:40")).toBeVisible();
    const page2Fill = slider.querySelector(
      '[data-track-page-no="2"] [data-slot="segment-fill"]',
    ) as HTMLElement | null;
    expect(page2Fill).not.toBeNull();
    expect(page2Fill?.style.width).toBe("25%");
  });

  it("shows clamped hover preview card (cached thumbnail or skeleton fallback) and jumps on track click", async () => {
    installMediaAndFetchMocks();

    render(
      <NarrationPlayer
        courseId={1}
        materialId={12}
        title="Python 程序设计导论"
        initialPage={2}
        onClose={vi.fn()}
      />,
    );

    await screen.findByRole("img", {
      name: "第 2 页：Python 变量与内存模型",
    });

    const slider = screen.getByRole("slider", { name: "试听进度轨道" });
    const innerTrack = slider.firstElementChild as HTMLElement;

    // 模拟 1000px 轨道布局，检验左右边界钳制与按权重命中
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 600,
      left: 0,
      top: 600,
      right: 1032,
      bottom: 624,
      width: 1032,
      height: 24,
      toJSON: () => ({}),
    });
    vi.spyOn(innerTrack, "getBoundingClientRect").mockReturnValue({
      x: 16,
      y: 606,
      left: 16,
      top: 606,
      right: 1016,
      bottom: 620,
      width: 1000,
      height: 14,
      toJSON: () => ({}),
    });

    // 1. 悬停极左侧（第 1 页无配音）：水平钳制 >= 8px，且展示无配音状态与骨架卡片
    fireEvent.mouseMove(slider, { clientX: 18 });
    let preview = screen.getByTestId("track-hover-preview");
    expect(preview.style.left).toBe("8px");
    expect(within(preview).getByText("P1 课程封面")).toBeVisible();
    expect(within(preview).getByText("无配音")).toBeVisible();

    // 2. 悬停已缓存的第 4 页：预览卡内直接展示已预取的幻灯片缩略图
    await waitFor(() => {
      fireEvent.mouseMove(slider, { clientX: 115 });
      preview = screen.getByTestId("track-hover-preview");
      expect(within(preview).getByText(/P4 引用与对象标识/)).toBeVisible();
      expect(
        within(preview).getByRole("img", { name: "P4 缩略预览" }),
      ).toBeVisible();
    });
    expect(within(preview).getByText("已配音")).toBeVisible();

    // 3. 悬停极右侧（第 35 页未缓存页）：水平钳制不溢出右边界（<= 1032 - 216 - 8 = 808px），优雅呈现文字骨架卡片
    fireEvent.mouseMove(slider, { clientX: 1015 });
    preview = screen.getByTestId("track-hover-preview");
    expect(preview.style.left).toBe("808px");
    expect(within(preview).getByText("P35 核心专题第 35 节")).toBeVisible();
    expect(
      preview.querySelector('[data-slot="preview-skeleton-card"]'),
    ).not.toBeNull();

    // 4. 点击轨道任意位置（例如第 3 页“已接受但未配音”页，权重区间 [70, 100]）：直接跳转并展示诚实无配音原因
    fireEvent.mouseMove(slider, { clientX: 96 });
    preview = screen.getByTestId("track-hover-preview");
    expect(within(preview).getByText("P3 赋值语句细节")).toBeVisible();
    expect(within(preview).getByText("待合成语音")).toBeVisible();

    fireEvent.click(slider, { clientX: 96 });
    expect(
      await screen.findByText("第 3 / 35 页 · 30 页可听"),
    ).toBeVisible();
    expect(
      screen.getByText(/本页讲稿已接受但尚未合成语音/),
    ).toBeVisible();

    // 移出轨道后预览卡收起
    fireEvent.mouseLeave(slider);
    expect(screen.queryByTestId("track-hover-preview")).toBeNull();
  });

  it("supports jumping to any of 35 pages via Page Directory popover and evicts old sliding-window blobs", async () => {
    const { revokedUrls } = installMediaAndFetchMocks();
    const user = userEvent.setup();

    render(
      <NarrationPlayer
        courseId={1}
        materialId={12}
        title="Python 程序设计导论"
        initialPage={2}
        onClose={vi.fn()}
      />,
    );

    await screen.findByText("第 2 / 35 页 · 30 页可听");

    // 打开底控栏「页面目录」浮层，搜索并一键跳至第 28 页
    await user.click(screen.getByRole("button", { name: "页面目录" }));
    const directory = await screen.findByLabelText("课件页面目录");
    expect(
      within(directory).getByText("共 35 页 · 30 页可听"),
    ).toBeVisible();

    const searchInput = within(directory).getByLabelText("搜索目录页码或标题");
    await user.type(searchInput, "28");
    await user.click(
      within(directory).getByRole("option", { name: /P28 核心专题第 28 节/ }),
    );

    expect(
      await screen.findByText("第 28 / 35 页 · 30 页可听"),
    ).toBeVisible();
    expect(
      screen.getByText("第 28 页口播讲稿：深入理解 核心专题第 28 节。"),
    ).toBeVisible();
    // 跳出原 [2,4,5,6,7] 滑动窗口后，旧页图 blob URL 已被及时回收
    expect(revokedUrls.length).toBeGreaterThanOrEqual(5);

    // 顶栏「目录（35 页）」同样支持筛选「仅可听」并跳页
    await user.click(screen.getByRole("button", { name: "目录（35 页）" }));
    const topDir = await screen.findByLabelText("课件页面目录");
    await user.click(within(topDir).getByRole("button", { name: "仅可听" }));
    expect(
      within(topDir).queryByRole("option", { name: /P1 课程封面/ }),
    ).toBeNull();
    await user.click(
      within(topDir).getByRole("option", {
        name: /P2 Python 变量与内存模型/,
      }),
    );
    expect(
      await screen.findByText("第 2 / 35 页 · 30 页可听"),
    ).toBeVisible();
  });

  it("persists subtitle toggle, font size, playback speed, and handles auto-continue across silent pages", async () => {
    window.localStorage.setItem("narration-speed", "1.2");
    installMediaAndFetchMocks();
    const user = userEvent.setup();

    render(
      <NarrationPlayer
        courseId={1}
        materialId={12}
        title="Python 程序设计导论"
        initialPage={2}
        onClose={vi.fn()}
      />,
    );

    await screen.findByRole("img", {
      name: "第 2 页：Python 变量与内存模型",
    });
    const audioEl = await waitFor(() => {
      const el = document.querySelector("audio");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(audioEl.playbackRate).toBe(1.2);

    // 切换倍速至 1.6× -> 持久化至 localStorage("narration-speed") 并同步 playbackRate
    await user.click(screen.getByRole("combobox", { name: "倍速" }));
    await user.click(await screen.findByRole("option", { name: "1.6×" }));
    expect(window.localStorage.getItem("narration-speed")).toBe("1.6");
    expect(audioEl.playbackRate).toBe(1.6);

    // 切换字幕字号为「大」，再关闭与重新开启字幕
    await user.click(screen.getByRole("button", { name: "字幕字号：大" }));
    expect(window.localStorage.getItem("narration-subtitle-size")).toBe("lg");

    const subtitleToggle = screen.getByRole("button", { name: "字幕开关" });
    await user.click(subtitleToggle);
    expect(
      screen.queryByText(
        "第 2 页口播讲稿：深入理解 Python 变量与内存模型。",
      ),
    ).toBeNull();
    expect(window.localStorage.getItem("narration-subtitles")).toBe("0");

    await user.click(subtitleToggle);
    expect(
      screen.getByText("第 2 页口播讲稿：深入理解 Python 变量与内存模型。"),
    ).toBeVisible();

    // 音频播完自动连播：第 2 页结束后自动跳过无音频的第 3 页，进入可听的第 4 页
    act(() => {
      fireEvent.ended(audioEl);
    });
    expect(
      await screen.findByText("第 4 / 35 页 · 30 页可听"),
    ).toBeVisible();

    // 关闭「自动连播」开关后，播完停留在当前页不再自动跳页
    await user.click(screen.getByRole("switch", { name: "自动连播" }));
    const page4Audio = await waitFor(() => {
      const el = document.querySelector("audio");
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.ended(page4Audio);
    });
    expect(screen.getByText("第 4 / 35 页 · 30 页可听")).toBeVisible();
  });

  it("handles Space / ArrowRight / ArrowLeft / Escape shortcuts and revokes all blob URLs on unmount", async () => {
    const { createdUrls, revokedUrls, playSpy, pauseSpy } =
      installMediaAndFetchMocks();
    const onClose = vi.fn();

    const { unmount } = render(
      <NarrationPlayer
        courseId={1}
        materialId={12}
        title="Python 程序设计导论"
        initialPage={2}
        onClose={onClose}
      />,
    );

    await screen.findByRole("img", {
      name: "第 2 页：Python 变量与内存模型",
    });
    await waitFor(() => {
      expect(document.querySelector("audio")).not.toBeNull();
    });

    // Space 键播放与暂停
    await act(async () => {
      fireEvent.keyDown(window, { key: " " });
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "暂停" })).toBeVisible();

    await act(async () => {
      fireEvent.keyDown(window, { key: " " });
    });
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "播放" })).toBeVisible();

    // ArrowRight / ArrowLeft 键盘切页
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(
      await screen.findByText("第 3 / 35 页 · 30 页可听"),
    ).toBeVisible();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(
      await screen.findByText("第 2 / 35 页 · 30 页可听"),
    ).toBeVisible();

    // Esc 关闭弹窗回调
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });

    // 卸载组件时释放全部创建的图片与音频 ObjectURL，零内存泄漏
    unmount();
    expect(createdUrls.length).toBeGreaterThan(0);
    expect(new Set(revokedUrls).size).toBe(new Set(createdUrls).size);
  });
});
