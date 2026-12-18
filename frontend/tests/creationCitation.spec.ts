import { describe, expect, it } from "vitest";
import { citeCurrentPage, locatePoint, type Chapter } from "../src/features/creation/model";

const chapter: Chapter = {
  id: 1, title: "数据结构",
  docs: [1, 2].map((id) => ({ id, title: String(id), count: 104 })),
  points: [
    { id: 1, title: "其他课件", locations: [{ material_id: 2, page: 49 }] },
    { id: 2, title: "集合运算", locations: [46, 49, 63].map((page) => ({ material_id: 1, page })) },
    { id: 3, title: "交集", locations: [{ material_id: 1, page: 49 }] },
  ],
};

describe("创作课件与知识点联动", () => {
  it("按课件和页码匹配，重叠时优先保留已选项", () => {
    const d = { material: 1, page: 49, point: 1, citation: null };
    expect(citeCurrentPage(chapter, d)).toBe(true);
    expect(d).toMatchObject({ point: 2, citation: 49 });
    d.point = 3;
    citeCurrentPage(chapter, d);
    expect(d.point).toBe(3);
    d.page = 40;
    expect(citeCurrentPage(chapter, d)).toBe(false);
    expect(d).toMatchObject({ point: 3, citation: 40 });
  });

  it("初次定位不自动引用，主动选择时引用匹配页并支持跨课件", () => {
    const d = { material: 1, page: 1, point: 2, citation: null };
    locatePoint(chapter, d, false);
    expect(d).toMatchObject({ page: 46, citation: null });
    d.page = 63;
    locatePoint(chapter, d, true);
    expect(d).toMatchObject({ page: 63, citation: 63 });
    d.page = 90;
    locatePoint(chapter, d, true);
    expect(d.page).toBe(63);
    d.point = 1;
    locatePoint(chapter, d, true);
    expect(d).toMatchObject({ material: 2, page: 49, citation: 49 });
  });
});
