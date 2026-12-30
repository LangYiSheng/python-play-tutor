import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TopicTree, SectionRows } from "../src/features/authoring/topic-sections";
import { TypeRatio } from "../src/features/assessments/type-ratio";
import { PracticeDrawPlan } from "../src/features/assessments/practice-draw-plan";
import type { ComponentProps } from "react";
import type { KnowledgePointItem } from "../src/lib/course-studio-api";

const items = Array.from({ length: 21 }, (_, i) => ({
  id: i + 1, title: "知识点" + (i+1), section:i < 10 ? "5.1 序列" : i < 15 ? "5.2 集合" : "5.3 字典",
})) as KnowledgePointItem[];

it("expands the active point's section and selects a whole collapsed section", () => {
  const toggle = vi.fn();
  render(<TopicTree points={items} current={20} selection={[2]} toggle={toggle}>
    {p => <p key={p.id}>{p.title}</p>}
  </TopicTree>);
  expect(screen.getByText("知识点20")).toBeVisible();
  expect(screen.queryByText("知识点2")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox",{name:"选择整节 5.1 序列"}));
  expect(toggle).toHaveBeenCalledWith([1,2,3,4,5,6,7,8,9,10]);
  fireEvent.click(screen.getByRole("button",{name:/5.1 序列/}));
  expect(screen.getByText("知识点2")).toBeVisible();
});

it("keeps group totals visible when collapsed and only renders expanded rows", () => {
  render(<table><tbody><SectionRows items={items} section={row => row.section}
    summary={rows => <td>{rows.length * 5} 道</td>}>
    {p => <tr key={p.id}><td>{p.title}</td></tr>}
  </SectionRows></tbody></table>);
  expect(screen.getByText("50 道")).toBeVisible();
  expect(screen.getByText("25 道")).toBeVisible();
  expect(screen.getByText("30 道")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/5.1 序列/}));
  expect(screen.queryByText("知识点2")).toBeNull();
  expect(screen.getByText("50 道")).toBeVisible();
});

it("shows counts and percentages from the entire paper, ignoring zeroes", () => {
  render(<TypeRatio entries={[
    {label:"单选",count:2,color:"#111"},{label:"判断",count:1,color:"#222"},{label:"程序设计",count:0,color:"#333"},
  ]}/>);
  expect(screen.getByRole("img")).toHaveAccessibleName("单选 2 道 · 66.7%，判断 1 道 · 33.3%");
  expect(screen.queryByText("程序设计")).toBeNull();
});

it("shows the complete fill plan, keeps hidden sections in the total and pins only a point the teacher edits", () => {
  const change = vi.fn();
  const rows = items.map(p => ({
    pt:{...p,ready_by_slot:{},ready_total:0}, enabled:true, need:5, base:1, buffer:4, gap:5, pending:[], generating:0,
    goal:{knowledge_point_id:p.id, by_kind:{}, total:1, reserve:4},
  }));
  const props = {
    rows, sample:[], view:"matrix", onGoalRequirements:change,
    fillPlan:{total:105,quotaByKpId:new Map(items.map(p=>[p.id,
      {single:3,multiple:1,true_false:1,fill_blank:0,code_order:0,code_compare:0,code_input:0}]))},
  } as unknown as ComponentProps<typeof PracticeDrawPlan>;
  render(<PracticeDrawPlan {...props}/>);
  expect(screen.getByRole("img")).toHaveAccessibleName("单选 63 道 · 60%，多选 21 道 · 20%，判断 21 道 · 20%");
  expect(screen.queryByText("知识点20")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/增加 知识点1 单选/}));
  expect(change).toHaveBeenCalledExactlyOnceWith(rows[0].goal, expect.objectContaining({
    pool_by_kind: { single_choice:4, multiple_choice:1, boolean:1 }, by_kind:{},
  }));
});
