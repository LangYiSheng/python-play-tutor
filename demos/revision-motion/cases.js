import { samples } from "./studio.jsx";

// The demo pairs meaningful edits, including a move of two adjacent lines.
// Every view reads the same before/after values, including the answer key.
const edits = [
  {
    request: "换成算平均分的例子，仍然考查执行顺序。",
    stem: [["Python 会先执行文件中所有的 input 语句，再执行计算语句。", "即使求平均分的语句写在读入成绩之前，Python 也会先读入全部成绩再计算。"]],
    explanation: [[samples[0].explanation, "程序从上到下执行。用到尚未赋值的变量时，程序会报错，不会跳到后面的输入语句。"]],
  },
  {
    request: "把报错题改成输出题，保留三门课的例子和输入值。",
    stem: [
      ["他坚持“先算后填表”的仪式感，把代码写成下面这样，", "他调整了读入成绩的顺序，"],
      ["程序运行的结果是？", "屏幕上会显示什么？"],
    ],
    code: [[
      "avg = (chinese + math + english) / 3\nenglish = float(input())",
      "english = float(input())\navg = (chinese + math + english) / 3",
    ]],
    answer: [["C", "A"]],
    explanation: [[samples[1].explanation, "计算 avg 之前，三门成绩都已读入。平均分为 (80 + 90 + 100) / 3 = 90，格式说明符 .1f 保留一位小数，所以输出 90.0。"]],
  },
  {
    request: "给 B 选项补上一个常见误解，在解析里解释原因。",
    B: [["保留现在的顺序", "保留现在的顺序，print 会等下一行赋值后再输出"]],
    explanation: [["输出语句会立刻读取 average，需要先给它赋值。", "print 会立即读取 average，不会等下一行执行。必须先计算平均分，再输出。"]],
  },
  {
    request: "改成保留两位小数，让学生注意末尾的零。",
    stem: [["会显示什么？", "会显示什么？请按输出格式填写。"]],
    code: [[".1f", ".2f"]],
    answer: [["85.0", "85.00"]],
    explanation: [[".1f 会让结果保留一位小数。", ".2f 会让结果保留两位小数。即使平均分是整数，也要显示小数点和两个零。"]],
  },
];

function field(name, text, swaps = []) {
  let cursor = 0;
  const parts = [];
  for (const [before, after] of swaps) {
    const start = text.indexOf(before, cursor);
    if (start < 0) throw Error("Original text changed in " + name);
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push({ before, after });
    cursor = start + before.length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  const after = parts.map(p => typeof p === "string" ? p : p.after).join("");
  return { name, before: text, after, parts, changed: text !== after };
}

export const cases = samples.map((q, index) => {
  const edit = edits[index];
  const truth = q.kind === "boolean";
  const raw = truth ? ["正确", "错误"] : q.options || [];
  const options = raw.map((text, i) => {
    const key = "ABCD"[i];
    return { ...field("选项 " + key, text, edit[key]), key };
  });
  const stem = field("题干", q.stem, edit.stem);
  const code = q.code ? field("代码", q.code, edit.code) : null;
  const answer = field("答案", truth ? (q.answer ? "A" : "B") : q.answer, edit.answer);
  const explanation = field("解析", q.explanation, edit.explanation);
  const changes = [stem, code, ...options, answer, explanation].filter(f => f?.changed);
  return { q, request: edit.request, stem, code, options, answer, explanation, changes };
});
