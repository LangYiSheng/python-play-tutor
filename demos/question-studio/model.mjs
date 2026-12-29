export const kinds = [
  '单选',
  '多选',
  '判断',
  '填空',
  '代码排序',
  '代码辨析',
  '输入构造',
  '程序填空',
  '程序改错',
  '程序设计',
]
export const colors = [
  '#1d7cd5',
  '#76aedf',
  '#5f6a77',
  '#379c9f',
  '#8362c4',
  '#bb6a1e',
  '#0d9488',
  '#475569',
  '#805875',
  '#252525',
]
export const chapters = { 4: '第四章　分支结构', 5: '第五章　循环结构', 6: '第六章　列表与序列' }
export const points = {
  40: ['条件表达式', 8, '比较运算的结果为布尔值。大于等于包含阈值本身，大于则不包含。'],
  41: ['多分支选择', 16, 'if 与 elif 从上到下判断，只有第一个满足条件的分支会被执行。'],
  50: [
    'for 循环与 range()',
    12,
    'range(start, stop, step) 从 start 开始，按步长取值，不包含终点 stop。省略步长时默认是 1。',
  ],
  51: ['while 循环', 18, '每一轮先检查条件再执行循环体。如果首次判断为假，循环体一次也不会执行。'],
  52: ['break 与 continue', 24, 'break 终止当前层循环，continue 跳过本轮剩余语句，继续下一轮。'],
  53: ['循环嵌套', 29, '外层每执行一轮，内层循环都会从头开始。内层执行总次数为各轮执行次数之和。'],
  60: ['列表索引', 9, '列表正向索引从 0 开始，最后一项也可以用索引 -1 访问。'],
  61: ['切片操作', 15, '切片 items[start:stop] 包含起始位置，不包含结束位置，返回一个新列表。'],
}
export const chapter = (p) => Math.floor(+p / 10)
export const pointIds = (c) =>
  Object.keys(points)
    .map(Number)
    .filter((p) => chapter(p) === +c)
export const routes = {
  bank: ['智能题库', '独立出题，审核后存入课程题库', '存入智能题库'],
  kp: ['章节知识点', '带入当前知识点和关联课件', '入库并返回知识点'],
  single: ['随堂练习 · 单页', '为当前课件页插入随堂练习', '入库并插入课件'],
  batch: ['随堂练习 · 批量', '按选中知识点填补空位', '入库并回填插页方案'],
  goals: ['按知识点抽题', '补足各知识点的基础题与备用题', '入库并补充题池'],
  fixed: ['固定题单', '保留手选题的顺序，只补题单空位', '入库并加入题单'],
  coding: ['编程练习', '按程序填空、改错和设计分配', '入库并加入编程练习'],
  exam: ['章末测验', '按空位或未覆盖知识点补测验专用题', '入库并回填试卷'],
  paper: ['离线组卷与导出', '按章节配额补齐纸质试卷', '入库并回填离线卷'],
}
export const defaults = [
  [
    '标准均衡',
    '结合本章课件，兼顾概念理解、代码阅读和实际应用。相邻题目使用不同的考查角度，解析说明关键推理步骤。',
  ],
  ['情境应用', '使用图书借阅、校园签到或社团活动等场景。让学生解决具体问题，避免单纯背诵概念。'],
  [
    '易错诊断',
    '聚焦初学者容易忽略的边界条件。每个干扰项对应一种常见误解，在解析中说明出错原因。避免重复考查相同的代码片段。',
  ],
  ['综合挑战', '结合已学内容设计两步推理任务，重视边界值与反例，不引入后续章节的语法。'],
  ['循环边界专项', '以签到统计为背景，围绕终点不包含、零次循环和步长方向设计问题。尽量避免单纯数输出行数。'],
  ['课堂小测', '使用简短题干和少量代码，每题仅考查一个知识点，控制在两分钟内完成。'],
].map(([name, text], id) => ({
  id,
  name,
  text,
  scope: id < 4 ? '内置' : id === 4 ? '我的' : '课程',
  history: [],
}))
export const isFree = (id) => ['bank', 'kp'].includes(id)
export const isSlide = (id) => ['single', 'batch'].includes(id)
export const isPractice = (id) => ['goals', 'fixed', 'coding'].includes(id)
export const isPaper = (id) => ['exam', 'paper'].includes(id)
export const goalMode = (id) => ['goals', 'batch'].includes(id)
export function allowed(id, use) {
  if (id === 'coding') return [7, 8, 9]
  if (isSlide(id) || id === 'paper') return [0, 1, 2, 3]
  if (id === 'exam' || use === '测验专用') return [0, 1, 2, 3, 7, 8, 9]
  if (isFree(id)) return kinds.map((_, i) => i)
  return [0, 1, 2, 3, 4, 5, 6]
}
export const live = (w) => w.slots.filter((s) => !goalMode(w.id) || w.scope.includes(s.p))
export const plan = (w) => w.targets.map((id) => w.slots.find((s) => s.id === id)).filter(Boolean)
export const gaps = (w) => live(w).filter((s) => !s.ready && !s.q)
export const pending = (w) => w.slots.filter((s) => s.q)
export function slotLabel(w, s) {
  const pos = s.place || live(w).findIndex((x) => x.id === s.id) + 1
  if (w.bankOnly) return '题库新题 · ' + pos
  if (w.assembly && w.id !== 'goals') return (w.id === 'exam' ? '试卷' : '题单') + '第 ' + pos + ' 题'
  if (isSlide(w.id)) return '第 ' + points[s.p][1] + ' 页后'
  if (w.id === 'goals') return '题池 · ' + points[s.p][0]
  if (isPaper(w.id)) return '原卷第 ' + pos + ' 题 · ' + s.score + ' 分'
  return (isFree(w.id) ? '第 ' : '原题单第 ') + pos + ' 题'
}
export const status = (q) => (q.approved ? '已通过' : q.risk ? '待复核' : '待审核')
export const stem = (q) => q.stem.split('\n')[0]
export const makeSlot = (w, k, p, score) => ({
  id: ++w.seq,
  k,
  p,
  score: score ?? (k >= 7 ? 20 : k === 1 ? 8 : 5),
  note: '',
})
export const angle = (k, i) =>
  [
    '判断执行结果',
    '辨析常见误区',
    '核对边界条件',
    '补全关键表达式',
    '还原执行顺序',
    '构造反例辨析',
    '寻找边界输入',
    '补全程序',
    '定位逻辑错误',
    '独立实现',
  ][k] + (i >= 10 ? ' · ' + (i + 1) : '')
export const total = (list, fn) => list.reduce((n, x) => n + fn(x), 0)

// Alternate tasks vary the operations and error being tested, not just the sample input.
const loopVariants = {
  50: [
    [
      '从 n 倒数到 1，输出所有数的平方和。',
      's = 0\nfor i in range(n, 0, -1):\n    s += i * i\nprint(s)',
      'range(n, 0, -1)',
      'range(n, 0)',
      '递减到 1 需要负步长。默认步长为正，不会进入循环。',
      (x) => (x * (x + 1) * (2 * x + 1)) / 6,
      0,
    ],
    [
      '第 1 天存 2 枚硬币，以后每天比前一天多存 1 枚。输出前 n 天一共存入的硬币数。',
      's = 0\nfor day in range(n):\n    s += day + 2\nprint(s)',
      'day + 2',
      'day + 1',
      'day 从 0 开始，因此第 1 天的数量是 day 加 2。',
      (x) => (x * (x + 3)) / 2,
      6,
    ],
  ],
  51: [
    [
      '每个箱子最多放 2 本书。用 while 循环计算装完 n 本书最少需要几个箱子。',
      'boxes = 0\nwhile n > 0:\n    n -= 2\n    boxes += 1\nprint(boxes)',
      'boxes += 1',
      'boxes += 2',
      '每次最多取走两本书，箱子的数量只增加 1。',
      (x) => Math.ceil(x / 2),
      4,
    ],
    [
      '用 while 循环从 n 逐步减到 1，输出所有正整数的累加和。',
      's = 0\nwhile n > 0:\n    s += n\n    n -= 1\nprint(s)',
      'n > 0',
      'n > 1',
      '最后的 1 也要加到总和里，终止条件应当是 n 等于 0。',
      (x) => (x * (x + 1)) / 2,
      5,
    ],
  ],
  52: [
    [
      '从 1 依次取到 n，遇到 2 立即停止。输出停止前已经取到的数之和。',
      's = 0\nfor i in range(1, n + 1):\n    if i == 2:\n        break\n    s += i\nprint(s)',
      'break',
      'continue',
      '遇到 2 后不再读取后面的数字。continue 会继续执行循环。',
      () => 1,
      4,
    ],
    [
      '按顺序检查编号 1 到 n 的票，2 号票作废。输出有效票的张数。',
      'count = 0\nfor i in range(1, n + 1):\n    if i == 2:\n        continue\n    count += 1\nprint(count)',
      'continue',
      'break',
      '2 号票不计入总数，后续票仍然有效。',
      (x) => x - (x >= 2 ? 1 : 0),
      1,
    ],
  ],
  53: [
    [
      '台阶有 n 层，第 i 层放 i 盏灯。用嵌套循环计算所有灯的总数。',
      's = 0\nfor i in range(1, n + 1):\n    for j in range(i):\n        s += 1\nprint(s)',
      'range(i)',
      'range(i - 1)',
      '每一层的灯数等于层号，内层循环必须运行 i 次。',
      (x) => (x * (x + 1)) / 2,
      3,
    ],
    [
      '共 n 轮比赛，每轮依次得 1、2、3 分。用嵌套循环统计总得分。',
      's = 0\nfor i in range(n):\n    for j in range(1, 4):\n        s += j\nprint(s)',
      'range(1, 4)',
      'range(1, 3)',
      '每轮得分包含 3，终点需设为 4。',
      (x) => x * 6,
      9,
    ],
  ],
}
export function buildQuestion(s, n = 0, style = '', difficulty = '适中') {
  const { p, k } = s
  const a = 3 + (n % 17),
    b = a + 2,
    limit = a * 2
  const cases = {
    40: [
      'score = ' + a + '\nprint(int(score >= ' + a + '))',
      1,
      '等于阈值也满足大于等于，布尔值 True 转为整数 1。',
    ],
    41: [
      'x = ' + a + '\nif x > ' + b + ':\n    print(0)\nelif x > 1:\n    print(1)\nelse:\n    print(2)',
      1,
      '第一个条件不成立，第二个条件成立，后续分支不再执行。',
    ],
    50:
      n % 3 === 1
        ? [
            'total = 0\nfor i in range(' + a + ', ' + a + '):\n    total += 1\nprint(total)',
            0,
            '起点等于终点，序列为空，循环体没有执行。',
          ]
        : n % 3 === 2
          ? [
              'total = 0\nfor i in range(' + limit + ', 0, -2):\n    total += 1\nprint(total)',
              a,
              '步长为 -2，每轮递减 2，终点 0 不会被取到。',
            ]
          : [
              'total = 0\nfor i in range(1, ' + (a + 1) + '):\n    total += 1\nprint(total)',
              a,
              'range 不包含终点 ' + (a + 1) + '，实际依次取 1 到 ' + a + '。每轮累计一次。',
            ],
    51: [
      'x = ' + (n % 2 ? a : 0) + '\nwhile x < ' + a + ':\n    x += 1\nprint(x)',
      a,
      n % 2 ? '开始时条件已经为假，x 不会改变。' : '第一次达到 ' + a + ' 时退出循环，最后的 x 为 ' + a + '。',
    ],
    52: [
      'total = 0\nfor i in range(' +
        b +
        '):\n    if i == 1:\n        ' +
        (n % 2 ? 'break' : 'continue') +
        '\n    total += 1\nprint(total)',
      n % 2 ? 1 : b - 1,
      n % 2
        ? 'i 等于 1 时终止循环，只有 i 等于 0 时完成了累加。'
        : 'i 等于 1 时跳过累加，其他轮次都计入结果。',
    ],
    53: [
      'total = 0\nfor i in range(' + a + '):\n    for j in range(2):\n        total += 1\nprint(total)',
      limit,
      '每轮外层循环中内层会执行两次，总次数为 ' + a + ' × 2。',
    ],
    60: [
      'items = [' + a + ', ' + b + ', ' + limit + ']\nprint(items[-1])',
      limit,
      '负索引 -1 对应最后一个元素。',
    ],
    61: [
      'items = [1, 2, 3, ' + b + ', 9]\nprint(sum(items[1:3]))',
      5,
      '切片取下标 1 和 2 的值，2 与 3 相加得到 5。',
    ],
  }
  const [code, v, why] = cases[p]
  const context = /图书|借阅/.test(style)
    ? '图书馆的借阅统计程序'
    : /签到|校园/.test(style)
      ? '社团的签到统计程序'
      : /库存/.test(style)
        ? '仓库的库存统计程序'
        : '下列程序'
  const contexts = {
    40: '临界分数是否满足通过条件？请选出程序的输出。',
    41: '程序会进入哪个分支？请选择输出结果。',
    50:
      n % 3 === 1
        ? '起点与终点相同，计数器最终为多少？'
        : n % 3 === 2
          ? '倒序循环结束后，一共累计了几次？'
          : '从 1 开始编号，程序最终统计了多少项？',
    51: n % 2 ? '如果初始值恰好等于上限，程序会输出什么？' : '当条件首次不成立时，x 的值是多少？',
    52: n % 2 ? '提前结束循环时，已有多少条记录被计入？' : '跳过指定记录后，还有多少条记录被计入？',
    53: '内层循环总共执行多少次？',
    60: '负索引选中了哪个数？',
    61: '这段切片中各项的和是多少？',
  }
  const base = {
    k,
    p,
    code,
    stem: context === '下列程序' ? contexts[p] : context + '运行后，输出结果是多少？',
    explain: why,
    answer: String(v),
    opts: [],
    difficulty,
    revision: n,
  }
  const rotate = (arr) => arr.slice(n % arr.length).concat(arr.slice(0, n % arr.length))
  const out = (...values) => ({ ...base, ...Object.assign({}, ...values) })
  if (k === 0) return out({ opts: rotate([v + 1, v, v === 0 ? 3 : v - 1, v + 2].map(String)) })
  if (k === 1 && p === 52) {
    const stop = !!(n % 2)
    const correct = [stop ? 'i 等于 1 时循环结束' : 'i 等于 1 时会跳过本轮累加', '输出为 ' + v]
    return out({
      stem: '小组用循环统计有效签到次数。以下对控制流程的描述哪些正确？',
      opts: rotate([
        ...correct,
        stop ? '终止语句只跳过本轮' : '跳过本轮会直接结束整个循环',
        '每次进入循环体都会累加',
      ]),
      answer: correct.join('|'),
    })
  }
  if (k === 1 && p === 50) {
    const first = n % 3 === 1,
      down = n % 3 === 2
    const correct = [first ? '循环体不会执行' : down ? '步长为负数' : '默认步长是 1', '计数器最后为 ' + v]
    return out({
      stem: '关于 range 的取值边界和执行次数，哪些说法成立？',
      opts: rotate([...correct, '序列包含终点', '计数器最后为 ' + (v + 1)]),
      answer: correct.join('|'),
    })
  }
  if (k === 1)
    return out({
      stem: '关于这段代码的输出，以下说法哪些正确？',
      opts: rotate(['结果为 ' + v, '结果大于 ' + v, '结果小于 ' + (v + 1), '程序会报错']),
      answer: '结果为 ' + v + '|结果小于 ' + (v + 1),
    })
  if (k === 2)
    return out({
      stem: context + '会输出 ' + (v + (n % 2)) + '。这个说法正确吗？',
      opts: ['正确', '错误'],
      answer: n % 2 ? '错误' : '正确',
    })
  if (k === 3)
    return out({
      stem:
        p === 51
          ? '执行完 while 循环，变量 x 的值为 ____。'
          : p === 53
            ? '两层循环都执行完毕时，total 的值为 ____。'
            : '请在空格中填写' + context + '输出的整数。',
    })
  if (k === 4) {
    const rows = code.split('\n'),
      last = rows.pop(),
      first = rows.shift(),
      mid = rows.join('\n')
    const blocks = [first, ...(mid ? [mid] : []), last]
    return out({
      stem: '把代码块按执行顺序排列，使程序输出 ' + v + '。',
      code: '',
      blocks: [last, ...blocks.slice(0, -1)],
      answer: blocks.join('\n'),
    })
  }
  const body = {
    40: [
      '若 n 至少为 3 则输出 1，否则输出 0。',
      'print(int(n >= 3))',
      '>=',
      '>',
      '临界值 3 满足条件。',
      (x) => +(x >= 3),
    ],
    41: [
      '若 n 大于 3 则输出 2，等于 3 则输出 1，否则输出 0。',
      'if n > 3:\n    print(2)\nelif n == 3:\n    print(1)\nelse:\n    print(0)',
      'n > 3',
      'n >= 3',
      '等于 3 时应进入第二个分支。',
      (x) => (x > 3 ? 2 : +(x === 3)),
    ],
    60: [
      '把 n 和 n + 1 放入列表，输出最后一个元素。',
      'a = [n, n + 1]\nprint(a[-1])',
      'a[-1]',
      'a[0]',
      '最后一个元素可通过 -1 访问。',
      (x) => x + 1,
    ],
    61: [
      '依次存入 n、n + 1、n + 2，输出前两项的和。',
      'a = [n, n + 1, n + 2]\nprint(sum(a[:2]))',
      'a[:2]',
      'a[:1]',
      '终点为 2 时保留下标为 0、1 的两个元素。',
      (x) => 2 * x + 1,
    ],
    50: [
      '输出从 1 到 n 的整数之和，包含 n。',
      'total = 0\nfor i in range(1, n + 1):\n    total += i\nprint(total)',
      'n + 1',
      'n',
      '终点不包含在 range 中，需要写 n + 1。',
      (x) => (x * (x + 1)) / 2,
    ],
    51: [
      '从 n 开始，每轮减 1，直到等于 0。输出循环次数。',
      'total = 0\nwhile n > 0:\n    total += 1\n    n -= 1\nprint(total)',
      'n > 0',
      'n > 1',
      'n 为 1 时还要再执行一次。',
      (x) => x,
    ],
    52: [
      '从 1 数到 n，跳过 2，输出其余整数之和。',
      's = 0\nfor i in range(1, n + 1):\n    if i == 2:\n        continue\n    s += i\nprint(s)',
      'continue',
      'break',
      '跳过当前轮应使用 continue，break 会提前结束循环。',
      (x) => (x * (x + 1)) / 2 - (x >= 2 ? 2 : 0),
    ],
    53: [
      '共 n 行，每行 2 个座位。用两层循环统计座位总数。',
      's = 0\nfor i in range(n):\n    for j in range(2):\n        s += 1\nprint(s)',
      'range(2)',
      'range(1)',
      '内层每次需执行两轮。',
      (x) => 2 * x,
    ],
  }[p] || [
    '若 n 至少为 3 则输出 1，否则输出 0。',
    'print(int(n >= 3))',
    '>=',
    '>',
    '临界值 3 满足条件。',
    (x) => +(x >= 3),
  ]
  const [goal, source, token, bug, ex, fn, wrongAtThree] = loopVariants[p]?.[(n % 3) - 1] || body
  const fix = 'n = int(input())\n' + source,
    broken = fix.replace(token, bug)
  const text = '输入一个正整数 n（1 ≤ n ≤ 100）。' + goal
  const sample = '输入  ' + a + '\n输出  ' + fn(a)
  const result = { explain: ex, sample, reference: fix, answer: fix, code: broken, stem: text }
  if (k === 5)
    return out(result, {
      compareOutputs: [fn(3), wrongAtThree ?? { 40: 0, 41: 2, 50: 3, 51: 2, 52: 1, 53: 3, 60: 3, 61: 3 }[p]],
      stem: text + ' 选出正确程序，并填写一组能区分二者的输入。',
      code: '',
      pair: n % 2 ? [broken, fix] : [fix, broken],
      answer: (n % 2 ? 'B' : 'A') + '|3',
    })
  if (k === 6) return out(result, { stem: text + ' 请给出一个能让这段错误程序暴露问题的输入。', answer: '3' })
  if (k === 7)
    return out(result, { stem: '补全程序。' + text, code: fix.replace(token, '____'), answer: token })
  if (k === 8) return out(result, { stem: '请修正程序中的逻辑错误。' + text })
  return out(result, { stem: '编写程序完成以下任务。' + text, code: '' })
}
export function seedWork(id) {
  const w = {
    id,
    seq: 0,
    slots: [],
    scope: id === 'single' || id === 'kp' ? [50] : [50, 51, 52],
    targets: [],
    title:
      {
        goals: '循环巩固练习',
        coding: '循环编程练习',
        fixed: '循环基础练习',
        exam: '第五章 循环结构测验',
        paper: 'Python 期中练习卷',
      }[id] || routes[id][0],
    mode: '',
    duration: id === 'exam' ? 30 : 20,
    draw: { 50: 2, 51: 1, 52: 1, 53: 1 },
    difficulty: '适中',
    use: isPaper(id) ? '测验专用' : '通用',
    template: 2,
    body: defaults[2].text,
    refs: [],
    current: 0,
    repeat: 0,
    avoid: true,
    blind: true,
    slide: 12,
    recent: [],
  }
  let arr = {
    bank: [0, 0, 1, 2, 3, 4],
    kp: [0, 1, 3],
    goals: [0, 2, 4, 1, 0, 3, 4, 2, 0, 5, 2, 0],
    fixed: [0, 1, 2, 3, 4, 6],
    coding: [7, 8, 9],
    exam: [0, 0, 1, 2, 3, 9],
    paper: [0, 2, 3, 1, 0, 0, 1, 3],
    single: [0, 2],
    batch: [0, 2, 0, 3, 0, 1],
  }[id]
  const ready =
    {
      goals: [0, 1, 2, 4, 5, 7, 9],
      fixed: [0, 2, 3],
      coding: [0],
      exam: [0, 1, 3],
      paper: [0, 1, 4, 6],
      batch: [0, 4],
    }[id] || []
  arr.forEach((k, i) => {
    const p =
      {
        goals: [50, 50, 50, 50, 51, 51, 51, 51, 52, 52, 52, 52],
        exam: [50, 51, 52, 50, 51, 52],
        paper: [40, 41, 40, 41, 50, 51, 52, 53],
        batch: [50, 50, 51, 51, 52, 52],
      }[id]?.[i] ?? w.scope[i % w.scope.length]
    const s = makeSlot(w, k, p)
    if (ready.includes(i))
      s.ready = {
        ...buildQuestion(s, i + 5),
        id: 'K' + id + i,
        approved: true,
        origin: i === 0 ? '手选' : '题库',
      }
    w.slots.push(s)
  })
  if (isFree(id)) w.targets = w.slots.map((s) => s.id)
  return w
}
export function seed() {
  const works = Object.fromEntries(Object.keys(routes).map((id) => [id, seedWork(id)]))
  const bank = Array.from({ length: 12 }, (_, i) => ({
    ...buildQuestion({ k: [0, 1, 2, 3, 4, 0, 2, 7, 3, 8, 0, 0][i], p: 50 + (i % 4) }, i + 8),
    id: 'Q' + (124 - i),
    origin: '题库',
    use: '通用',
    approved: true,
  }))
  works.bank.mode = 'config'
  return {
    works,
    templates: structuredClone(defaults),
    defaultId: 2,
    bank,
    seq: 125,
    view: 'config',
    id: 'bank',
    nextTemplate: 6,
  }
}
export function newQ(w, s, i, shift = 0, bank = []) {
  const hint = w.body + ' ' + s.note
  const peers = plan(w).filter((x) => x.p === s.p && x.k === s.k)
  const index =
    s.k >= 5 && loopVariants[s.p]
      ? Math.max(
          0,
          peers.findIndex((x) => x.id === s.id),
        )
      : i
  const level = w.difficulty === '混合' ? ['基础', '适中', '挑战'][i % 3] : w.difficulty
  const seen = [...w.slots.filter((row) => row.id !== s.id).map((row) => row.q || row.ready), ...bank].filter(
    (other) => other && other.k === s.k && other.p === s.p,
  )
  const signature = (q) =>
    [q.stem, q.code, ...(q.blocks || []), ...(q.pair || []).slice().sort()]
      .join('\n')
      .replace(/\s+/g, ' ')
      .trim()
  const prior = new Map(seen.map((other) => [signature(other), other]))
  const first = shift || index + w.repeat
  let q = buildQuestion(s, first, hint, level)
  const attempts = s.k >= 5 ? 3 : 12
  for (let j = 1; w.avoid && j < attempts && prior.has(signature(q)); j++)
    q = buildQuestion(s, first + j, hint, level)
  const match = prior.get(signature(q))
  const near = w.avoid && (!!match || (i === 1 && !shift && w.repeat === 0))
  const example = match || seen[0] || buildQuestion(s, 0)
  return {
    ...q,
    similar: near
      ? {
          stem: example.stem,
          code: example.code || example.blocks?.join('\n') || example.pair?.join('\n'),
          id: example.id,
          exact: !!match,
        }
      : null,
    use: w.use,
    origin: 'AI 出题',
    hint,
    refs: structuredClone(w.refs),
    template: w.template,
    blind: w.blind,
    risk: near,
    approved: false,
  }
}
export function start(w, slots, reason = '只补缺题') {
  w.targets = slots.map((s) => s.id)
  w.reason = reason
  w.mode = 'config'
  w.trial = null
  w.recent = []
  w.current = w.targets[0]
}
export function commit(db, w) {
  const chosen = plan(w).filter((s) => s.q?.approved && !s.q.risk)
  w.recent = []
  for (const s of chosen) {
    const { prev, ...q } = s.q
    const saved = { ...q, id: 'Q' + db.seq++, origin: 'AI 出题', owner: w.id }
    db.bank.unshift(saved)
    w.recent.push(saved.id)
    s.ready = saved
    delete s.q
  }
  w.targets = w.targets.filter((id) => !chosen.some((s) => s.id === id))
  w.mode = plan(w).some((s) => s.q) ? 'review' : ''
  w.current = plan(w).find((s) => s.q)?.id
  w.repeat++
  w.published = false
  return chosen.length
}
