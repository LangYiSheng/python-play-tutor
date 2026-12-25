import { BookOpen, Columns2, Footprints, Layers, Lightbulb, Link2, MessagesSquare, PenLine, ScanSearch } from "@lucide/vue";
import type { Mention, Part } from "./conversation";

function suggestion(name: string, icon: typeof BookOpen, ...body: Part[]) {
  return { name, icon, body };
}

function join(items: Mention[]) {
  return items.flatMap<Part>((item, i) => i ? [" 和 ", item] : [item]);
}

// Construct the editable sentence locally. A suggestion must keep every selected source exactly once.
export function suggestions(items: Mention[]) {
  if (!items.length) return [];
  const all = join(items);
  const question = items.find(x => x.type === "question");
  const answer = items.find(x => x.type === "answer");
  const code = items.some(x => x.type === "code");
  const error = items.some(x => x.type === "error");
  const correct = answer?.outcome === "correct" || items.some(x => x.type === "code" && x.outcome === "correct");
  const pair = ["page", "question", "topic"].some(kind => items.filter(x => x.type === kind).length > 1);
  if (pair) return [
    suggestion("比较异同", Columns2, "对比 ", ...all, "，它们的关键区别是什么？"),
    suggestion("各举一例", Layers, "能给 ", ...all, " 各举一个生活中的例子吗？"),
    suggestion("找联系", Link2, "帮我把 ", ...all, " 串起来讲讲，有什么联系？"),
  ];
  if (error || (code && !correct)) {
    const context = question ? ["做 ", question, " 时，"] : [];
    const evidence = join(items.filter(x => x !== question));
    return [
      suggestion(error ? "定位报错" : "检查思路", ScanSearch, ...context, "请对照 ", ...evidence,
        error ? "，帮我找到出错的那一行。" : "，帮我检查思路。"),
      suggestion("追踪变量", Footprints, "结合 ", ...all, "，按执行顺序列出变量的变化。"),
      suggestion("给个提示", Lightbulb, "针对 ", ...all, "，只给我一个修改方向，先别贴完整代码。"),
    ];
  }
  const other = join(items.filter(x => x !== answer));
  const opener = answer && other.length ? ["我在做 ", ...other, "，"] : [];
  if (items.some(x => x.inline)) {
    const lead = answer && other.length
      ? ["请结合 ", ...other, "，说明 ", answer, correct ? " 为什么成立？" : " 哪里有问题？"]
      : ["结合 ", ...all, "，应该从哪里入手？"];
    return [
      suggestion(answer ? correct ? "讲讲依据" : "分析错因" : "给个提示", answer ? ScanSearch : Lightbulb, ...lead),
      suggestion("回顾概念", BookOpen, "结合 ", ...all, "，需要先理解哪个概念？"),
      suggestion("举个例子", Layers, "能结合 ", ...all, "，用生活中的例子解释一下吗？"),
    ];
  }
  if (correct) return [
    suggestion("讲讲依据", MessagesSquare, ...opener, "能结合 ", ...(answer ? [answer] : all), " 讲讲判断依据吗？"),
    suggestion("换个思路", Columns2, "对照 ", ...all, "，还有其他判断方法吗？"),
    suggestion("举一反三", PenLine, "参考 ", ...all, "，换个情境再考考我。"),
  ];
  if (answer?.outcome === "wrong") return [
    suggestion("分析错因", ScanSearch, "请结合 ", ...all, "，分析一下错因。"),
    suggestion("给个提示", Lightbulb, ...opener, "结合 ", answer, "，提醒我漏掉了哪个条件。"),
    suggestion("举个例子", Layers, ...opener, "能举例说明 ", answer, " 错在哪吗？"),
  ];
  if (answer) return [
    suggestion("检查思路", ScanSearch, ...opener, "帮我检查 ", answer, " 的思路，先别告诉我答案。"),
    suggestion("给个提示", Lightbulb, "看看 ", ...all, "，能给一个提示吗？"),
    suggestion("分步讲解", Footprints, "针对 ", ...all, "，请分步说明怎么想。"),
  ];
  if (question && !items.some(x => x.type === "reply" || x.type === "excerpt")) return [
    suggestion("给个提示", Lightbulb, "我在做 ", ...all, "，能先给一个提示吗？"),
    suggestion("梳理题意", ScanSearch, "能帮我整理 ", ...all, " 的已知条件和目标吗？"),
    suggestion("分步讲解", Footprints, "请分步讲讲 ", ...all, " 的解题思路。"),
  ];
  if (items.some(x => x.type === "reply")) return [
    suggestion("换个说法", MessagesSquare, "你刚才说 ", ...all, "，能换个更简单的说法吗？"),
    suggestion("举个例子", Layers, "你提到 ", ...all, "，能举个具体的例子吗？"),
    suggestion("继续追问", Link2, "关于 ", ...all, "，换一种情况还成立吗？"),
  ];
  if (items.length === 1 && (items[0]?.quote || items[0]?.type === "excerpt")) return [
    suggestion("通俗解释", MessagesSquare, ...all, " 这句怎么理解？"),
    suggestion("举个例子", Layers, ...all, " 能举个生活中的例子吗？"),
    suggestion("分步讲解", Footprints, ...all, " 能分几步讲给我听吗？"),
  ];
  return [
    suggestion("通俗解释", MessagesSquare, "能用简单的话解释一下 ", ...all, " 吗？"),
    suggestion("举个例子", Layers, "能结合 ", ...all, "，举个生活中的例子吗？"),
    suggestion("分步讲解", Footprints, "请把 ", ...all, " 拆成几步讲给我听。"),
  ];
}
