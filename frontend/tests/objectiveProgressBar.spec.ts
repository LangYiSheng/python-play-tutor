import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import ObjectiveProgressBar from "../src/features/practice/ObjectiveProgressBar.vue";

it("separates correct, wrong and pending items and crosses each tick using the exact fraction", async () => {
  const bar = mount(ObjectiveProgressBar, {
    props: { label: "第 1 轮", correct: 0, answered: 0, total: 10, showTicks: true },
  });
  const sizes = () => bar.findAll(".track span").map(part => Number((part.element as HTMLElement).style.flexGrow));
  expect(sizes()).toEqual([0, 0, 10]);
  expect(bar.findAll(".tick").map(tick => tick.text())).toEqual(["30%", "60%", "80%"]);
  for (const [correct, reached] of [[0, 0], [2, 0], [3, 1], [5, 1], [6, 2], [7, 2], [8, 3]] as const) {
    await bar.setProps({ correct, answered: 9 });
    expect(sizes()).toEqual([correct, 9 - correct, 1]);
    expect(bar.findAll(".tick.reached")).toHaveLength(reached);
  }
  await bar.setProps({ correct: 10, answered: 10 });
  expect(sizes()).toEqual([10, 0, 0]);
  await bar.setProps({ correct: 79, answered: 99, total: 99 });
  expect(bar.findAll(".tick.reached")).toHaveLength(2);
  expect(bar.get("progress").attributes("aria-valuetext")).toContain("3 星需答对 80 题");
  bar.unmount();
});
