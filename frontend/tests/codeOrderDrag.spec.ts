import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import type { Question } from "../src/shared/types";
import CodeOrderAnswer from "../src/features/practice/questions/CodeOrderAnswer.vue";

const blocks = [
  { id: "a", code: "print(total)" },
  { id: "b", code: "for i in range(3):\n    total += i" },
  { id: "c", code: "total = 0" },
  { id: "d", code: "print('done')" },
];
const question: Question = {
  kind: "code_order", id: "addition", title: "按序累加", prompt: "先初始化", structure: { blocks },
  samples: [], options: [],
};
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderOrder(value = question) {
  const host = document.createElement("div");
  document.body.append(host);
  const wrapper = mount(CodeOrderAnswer, {
    attachTo: host,
    props: { question: value, answer: null, disabled: false, headingId: "test" },
  });
  cleanup.push(() => { wrapper.unmount(); host.remove(); });
  const rows = wrapper.findAll("li");
  const stack = wrapper.get(".order-stack");
  const rect = (top: number, height: number) => new DOMRect(40, top - host.scrollTop, 320, height);
  vi.spyOn(stack.element, "getBoundingClientRect").mockImplementation(() => rect(100, 224));
  const heights = [40, 80, 50, 30];
  let y = 100;
  rows.forEach((row, index) => {
    const top = y;
    vi.spyOn(row.element, "getBoundingClientRect").mockImplementation(() => rect(top, heights[index]!));
    y += heights[index]! + 8;
  });
  const handle = (index: number) => rows[index]!.get<HTMLButtonElement>(".order-grab");
  async function pointer(type: string, y: number, index = 0, x = 100, id = 1) {
    const target = type === "pointerdown" || type === "lostpointercapture" ? handle(index).element : window;
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
    Object.assign(e, { pointerId: id, pointerType: "touch", isPrimary: true });
    target.dispatchEvent(e);
    await nextTick();
  }
  return { wrapper, host, rows, handle, pointer, emitted: () => wrapper.emitted("update:answer") ?? [] };
}

it("commits diagonal movement and indentation together, keeps levels by id and suppresses controls for ordinary questions", async () => {
  const { wrapper, pointer, handle, emitted } = renderOrder({ ...question, structure: {
    version: 2, runner: "solve", layout: "body", can_indent: true, setup: "result = []", parameter: "nums",
    input: { type: "integer_list" }, tests: [], blocks: ["result.append(x)", "if x:", "for x in nums:", "result.sort()"].map((code, i) => ({id:blocks[i]!.id,code})),
  } });
  expect(wrapper.findAll('.depth-control')).toHaveLength(8);
  await pointer('pointerdown',120);
  await pointer('pointermove',261,0,165);
  expect(wrapper.get('.plane-preview').text()).toContain('缩进 2 级');
  expect(emitted()).toHaveLength(0);
  await pointer('pointerup',261,0,165);
  const answer = {order:['b','c','a','d'],indents:{a:2,b:0,c:0,d:0}};
  expect(emitted()).toEqual([[answer]]);
  await wrapper.setProps({answer});
  await handle(0).trigger('keydown',{key:'ArrowLeft'});
  expect(emitted()[1]).toEqual([{...answer,indents:{...answer.indents,a:1}}]);
  // Restore the original keyed DOM order for the fixed row rectangles above.
  await wrapper.setProps({answer:null});
  await pointer('pointerdown',120);
  await pointer('pointerup',120,0,136);
  expect(emitted()[2]).toEqual([{order:['a','b','c','d'],indents:{a:1,b:0,c:0,d:0}}]);
  await pointer('pointerdown',120);
  await pointer('pointerup',120,0,118);
  expect(emitted()).toHaveLength(3);
  await wrapper.setProps({question,answer:null});
  expect(wrapper.find('.depth-control').exists()).toBe(false);
});

it("moves unequal-height neighbours to leave a source-sized gap, committing only on release", async () => {
  const { wrapper, pointer, emitted, rows } = renderOrder();
  await pointer("pointerdown", 120);
  await pointer("pointermove", 123);
  expect(wrapper.find(".order-ghost").exists()).toBe(false);
  await pointer("pointermove", 261);
  const gap = wrapper.get<HTMLElement>(".order-gap");
  expect(gap.text()).toBe("放入第 3 位");
  expect(wrapper.emitted("dragging")).toEqual([[true]]);
  expect(gap.element.style.height).toBe("40px");
  expect(gap.element.style.top).toBe("146px");
  expect(wrapper.get(".order-ghost").text()).toContain("print(total)");
  expect(rows[1]!.attributes("style")).toContain("translateY(-48px)");
  expect(rows[2]!.attributes("style")).toContain("translateY(-48px)");
  expect(emitted()).toEqual([]);
  await pointer("pointerup", 261);
  expect(wrapper.emitted("dragging")).toEqual([[true], [false]]);
  expect(emitted()).toEqual([[{ order: ["b", "c", "a", "d"] }]]);
  expect(wrapper.find(".order-gap").exists()).toBe(false);
  await wrapper.setProps({ answer: { order: ["b", "c", "a", "d"] } });
  expect(wrapper.get("li code").element.textContent).toBe("for i in range(3):\n    total += i");
});

it("reaches both ends without treating a second pointer as the owner", async () => {
  const { wrapper, pointer, emitted, rows } = renderOrder();
  await pointer("pointerdown", 310, 3);
  await pointer("pointermove", 98);
  expect(wrapper.get(".order-gap").text()).toBe("放入第 1 位");
  expect(rows[0]!.attributes("style")).toContain("translateY(38px)");
  await pointer("pointerup", 314, 0, 100, 9);
  expect(emitted()).toHaveLength(0);
  await pointer("pointerup", 98);
  expect(emitted()).toEqual([[{ order: ["d", "a", "b", "c"] }]]);
  await pointer("pointerdown", 120);
  await pointer("pointerup", 330);
  expect(emitted()[1]).toEqual([{ order: ["b", "c", "d", "a"] }]);
});

it.each(["pointercancel", "lostpointercapture", "escape", "blur", "outside", "origin", "disable", "question"])(
  "cancels a drag without changing the current draft on %s",
  async (cause) => {
    const { wrapper, pointer, emitted } = renderOrder();
    await pointer("pointerdown", 120);
    await pointer("pointermove", 270);
    expect(wrapper.attributes("data-escape-layer")).toBe("true");
    if (cause === "escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    else if (cause === "blur") window.dispatchEvent(new Event("blur"));
    else if (cause === "outside") await pointer("pointerup", 270, 0, 500);
    else if (cause === "origin") await pointer("pointerup", 120);
    else if (cause === "disable") await wrapper.setProps({ disabled: true });
    else if (cause === "question") await wrapper.setProps({ question: { ...question, id: "new" } });
    else await pointer(cause, 270);
    await pointer("pointerup", 270);
    expect(wrapper.find(".order-ghost").exists()).toBe(false);
    expect(wrapper.attributes("data-escape-layer")).toBeUndefined();
    expect(wrapper.emitted("dragging")).toEqual([[true], [false]]);
    expect(emitted()).toHaveLength(0);
  },
);

it("keeps the gap aligned as the practice pane scrolls and stops auto-scroll on release", async () => {
  const { host, wrapper, pointer, emitted } = renderOrder();
  const callbacks = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callbacks.set(++sequence, callback);
    return sequence;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => callbacks.delete(id));
  host.style.overflowY = "auto";
  Object.defineProperties(host, { clientHeight: { value: 150 }, scrollHeight: { value: 400 } });
  vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 380, 150));
  await pointer("pointerdown", 120);
  await pointer("pointermove", 246);
  expect(wrapper.get(".order-gap").text()).toBe("放入第 2 位");
  const frame = callbacks.get(sequence)!;
  callbacks.delete(sequence);
  frame(16);
  await nextTick();
  expect(host.scrollTop).toBeGreaterThan(0);
  expect(wrapper.get(".order-gap").text()).toBe("放入第 3 位");
  await pointer("pointerup", 246);
  expect(callbacks.size).toBe(0);
  expect(emitted()).toEqual([[{ order: ["b", "c", "a", "d"] }]]);
});

it("allows tap selection and keyboard first/last moves without writing incomplete answers", async () => {
  const { handle, pointer, emitted } = renderOrder();
  await pointer("pointerdown", 190, 1);
  await pointer("pointerup", 190);
  expect(handle(1).attributes("aria-pressed")).toBe("true");
  expect(emitted()).toHaveLength(0);
  await pointer("pointerdown", 310, 3);
  await pointer("pointerup", 310);
  expect(emitted()[0]).toEqual([{ order: ["a", "c", "d", "b"] }]);
  await handle(2).trigger("keydown", { key: "Home" });
  await handle(1).trigger("keydown", { key: "End" });
  await handle(1).trigger("keydown", { key: "ArrowUp" });
  await handle(2).trigger("keydown", { key: "ArrowDown" });
  expect(emitted().slice(1)).toEqual([
    [{ order: ["c", "a", "b", "d"] }],
    [{ order: ["a", "c", "d", "b"] }],
    [{ order: ["b", "a", "c", "d"] }],
    [{ order: ["a", "b", "d", "c"] }],
  ]);
});
