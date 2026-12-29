// Local-only fixtures for the instructor's real activity builder. No HTTP transport.
import { buildQuestion, points, pointIds, seed, seedWork, start, makeSlot } from './model.mjs'

export const names = [
  'single_choice',
  'multiple_choice',
  'boolean',
  'fill',
  'code_order',
  'code_compare',
  'code_input',
  'fill_code',
  'debug',
  'design',
]
export const apiNames = ['single', 'multiple', 'true_false', 'fill_blank', ...names.slice(4)]
export const nativeId = (id) => ['fixed', 'goals', 'exam', 'coding'].includes(id)
export const levelMap = { 基础: '易', 适中: '中', 挑战: '难' }
export const duration = {
  single_choice: [40, 60, 90],
  multiple_choice: [60, 90, 125],
  boolean: [30, 45, 60],
  fill: [45, 60, 90],
  code_order: [70, 100, 150],
  code_compare: [100, 150, 200],
  code_input: [110, 140, 180],
  fill_code: [180, 240, 300],
  debug: [240, 300, 420],
  design: [300, 420, 600],
}
const topics = pointIds(5)
export function freshActivity(id) {
  const w = seedWork(id)
  w.slots = []
  w.targets = []
  w.scope = topics.slice()
  w.title =
    '第五章 循环结构 · ' + { goals: '客观题练习', fixed: '固定练习', exam: '测验', coding: '编程题练习' }[id]
  return w
}
export function courseDemo(previous) {
  const db = seed()
  if (previous) {
    db.templates = previous.templates
    db.defaultId = previous.defaultId
    db.nextTemplate = previous.nextTemplate
    db.bank = previous.bank
    db.seq = previous.seq
  }
  db.view = 'chapter'
  db.id = 'goals'
  db.activities = []
  db.drafts = []
  for (const w of Object.values(db.works)) {
    w.mode = ''
    if (nativeId(w.id)) db.works[w.id] = freshActivity(w.id)
  }
  const samples = [
    [0, 0, 1, 2, 3, 4, 5, 7, 9],
    [0, 1, 2, 3, 4, 6, 7, 8],
    [0, 1, 2, 3, 5, 6, 8],
    [0, 2, 3, 4, 9],
  ]
  for (let i = 0; i < 4; i++) {
    const p = topics[i]
    for (const [group, list] of [
      ['通用', samples[i]],
      [
        '测验专用',
        [
          [0, 1, 3, 7],
          [0, 2, 3],
          [0, 1, 8],
          [2, 3],
        ][i],
      ],
      ['草稿', [i, 7 + (i % 3)]],
    ]) {
      for (const k of list) {
        const n = db.seq++
        const q = buildQuestion({ p, k }, n % 17, n % 3 === 0 ? '校园' : '', ['适中', '基础', '挑战'][n % 3])
        const draft = group === '草稿'
        const item = {
          ...q,
          id: (draft ? 'D' : 'Q') + n,
          origin: draft ? '本章草稿' : '题库',
          use: draft ? '通用' : group,
          approved: !draft,
        }
        ;(draft ? db.drafts : db.bank).push(item)
      }
    }
  }
  db.bank.forEach((q, i) => {
    if (i === 0 || i === 3) q.inExam = true
    if (i === 1 || i === 4) q.inPractice = true
  })
  return db
}
export function candidate(q) {
  const p = q.p,
    k = q.k,
    slot = names[k],
    kind = k >= 7 ? 'python' : slot
  const body = k < 4 ? q.code : ''
  const prompt = q.stem + (body ? '\n\n' + body : '')
  let ans = q.answer
  if (k === 2) ans = ans === '正确'
  if (k === 1) ans = ans.split('|')
  let answer = { value: ans, reference_solution: q.reference },
    structure = null
  const input = { type: 'integer', min: 1, max: 100 }
  if (k === 4 && q.blocks) {
    const blocks = q.blocks.map((code, i) => ({ id: 'b' + i, code }))
    structure = { blocks }
    const ids = blocks.map((b) => b.id)
    answer = { orders: [[...ids.slice(1), ids[0]]] }
  }
  if (k === 5 && q.pair) {
    structure = { input, programs: { A: q.pair[0], B: q.pair[1] } }
    const [program, value] = ans.split('|')
    const [ok, bad] = q.compareOutputs || []
    answer = {
      program,
      example: { input: Number(value), A: program === 'A' ? ok : bad, B: program === 'B' ? ok : bad },
    }
  }
  if (k === 6) {
    structure = {
      version: 2,
      runner: 'solve',
      input,
      parameter: 'n',
      setup: '',
      code: q.code,
      goal: { type: 'bug', reference: q.reference },
    }
    answer = { witness: Number(ans) }
  }
  const label = q.stem.replace(/^.*?（1 ≤ n ≤ 100）。/, '')
  const title =
    (label.length > 28 ? label.slice(0, 27) + '…' : label) + (q.id.startsWith('local-') ? '' : ' · ' + q.id)
  return {
    id: q.id,
    title,
    kind,
    slot,
    coding_type: k >= 7 ? slot : null,
    knowledge_point_ids: [p],
    knowledge_point_titles: [points[p][0]],
    chapter_ids: [5],
    chapter_id: 5,
    status: q.approved ? 'ready' : 'draft',
    usage: q.use === '测验专用' ? 'assessment' : 'general',
    difficulty: levelMap[q.difficulty] || '中',
    has_samples: k >= 7,
    source_type: 'ai_generated',
    authorship: 'ai_generated',
    prompt,
    prompt_preview: prompt.replaceAll('\n', ' ').replace(/ +/g, ' '),
    source: { explanation: q.explain },
    answer,
    options: k === 2 ? [] : q.opts,
    starter_code: k >= 7 ? q.code : '',
    samples:
      k >= 7 && q.sample
        ? [
            {
              input: q.sample.split('\n')[0].slice(4),
              expected_output: q.sample.split('\n')[1]?.slice(4) || '',
            },
          ]
        : [],
    activities: [],
    hidden_cases: [],
    hints: [],
    structure,
    used_in_assessment: !!q.inExam,
    used_in_practice: !!q.inPractice,
    used_in_inserted_page: !!q.inSlide,
    can_approve: true,
    needs_example_run: false,
    revision: 1,
  }
}
export function eligible(q, cat, only = false, diff = 'all') {
  if (diff && diff !== 'all' && q.difficulty !== diff) return false
  if (cat === 'assessment')
    return (
      (!only || q.usage === 'assessment') &&
      !q.used_in_practice &&
      !q.used_in_inserted_page &&
      ![4, 5, 6].includes(names.indexOf(q.kind))
    )
  return (
    q.usage !== 'assessment' &&
    !q.used_in_assessment &&
    !q.used_in_inserted_page &&
    (cat === 'programming_practice' ? q.kind === 'python' && q.has_samples : q.kind !== 'python')
  )
}
function counts(rows) {
  const result = {}
  for (const q of rows) {
    result[q.slot] = (result[q.slot] || 0) + 1
    if (q.kind === 'python') result.python = (result.python || 0) + 1
  }
  return result
}
export function inventory(all, category, difficulty, only) {
  const filtered = all.filter((q) => eligible(q, category, only, difficulty))
  function summary(rows) {
    const ready = rows.filter((q) => q.status === 'ready'),
      draft = rows.filter((q) => q.status === 'draft')
    return {
      ready_total: ready.length,
      draft_total: draft.length,
      ready_by_slot: counts(ready),
      draft_by_slot: counts(draft),
    }
  }
  const totals = summary(filtered)
  return {
    chapter_id: 5,
    chapter_title: '第五章：循环结构',
    category,
    difficulty,
    seconds_by_slot: duration,
    ...totals,
    total_ready: totals.ready_total,
    total_draft: totals.draft_total,
    untagged_ready: 0,
    untagged_draft: 0,
    untagged_ready_by_slot: {},
    untagged_draft_by_slot: {},
    existing_activities: [],
    points: topics.map((p, i) => ({
      id: p,
      title: points[p][0],
      section: '5.' + (i + 1),
      ...summary(filtered.filter((q) => q.knowledge_point_ids.includes(p))),
    })),
  }
}
const asSlots = (nums) => nums.map((n) => names[n])
export function allocate({ category, mode, minutes, difficulty }) {
  const n = Number(minutes),
    grade = ['易', '中', '难'].indexOf(difficulty)
  const isCode = category === 'programming_practice',
    isExam = category === 'assessment'
  const recipe = isCode
    ? [
        [7, 8],
        [9, 7],
        [8, 9],
        [9, 7],
      ]
    : isExam
      ? [
          [0, 1, 3, 7, 0, 2],
          [0, 2, 1, 3, 0],
          [0, 3, 2, 8, 1],
          [0, 2, 9, 3, 0],
        ]
      : [
          [0, 4, 1, 2, 3, 0],
          [2, 6, 0, 4, 1, 3],
          [1, 0, 5, 2, 6, 0],
          [3, 0, 4, 2, 1],
        ]
  const budget = Math.max(3, (isExam ? Math.floor(n * 0.62) : Math.round(n * 0.73)) + (1 - grade) * (n / 10))
  let remaining = isCode ? Math.max(1, Math.round(n / (grade === 2 ? 7 : 5))) : budget
  const rows = topics
    .map((p, i) => {
      const number = Math.min(recipe[i].length, Math.ceil(remaining / (4 - i)))
      remaining -= number
      const slots = asSlots(recipe[i].slice(0, number))
      const target = mode === 'goals' ? Math.min(20, number * (i === 3 ? 4 : 3)) : 0
      const pool = {}
      for (let j = 0; j < target; j++) {
        const key = names[recipe[i][j % recipe[i].length]]
        pool[key] = (pool[key] || 0) + 1
      }
      return {
        knowledge_point_id: p,
        slots,
        draw: mode === 'goals' ? number : 0,
        reserve: mode === 'goals' ? target - number : 0,
        pool_by_kind: pool,
        pages: [points[p][1]],
      }
    })
    .filter((x) => x.slots.length)
  const secs = rows.flatMap((r) => r.slots).reduce((sum, k) => sum + duration[k][Math.max(0, grade)], 0)
  return {
    rows,
    estimated_seconds: secs,
    trimmed: 0,
    strategy:
      mode === 'goals'
        ? '循环边界先从代码阅读入手，循环控制和嵌套留出变式与再练题。'
        : isCode
          ? '从程序填空过渡到独立实现，重点考查循环终止和嵌套。'
          : '优先覆盖四个知识点，再按课件难点安排题型。先用已有题，缺题位置保留。',
  }
}
export function candidatesFor(all, body) {
  const filter = body.knowledge_point_ids || []
  return all.filter(
    (q) =>
      eligible(q, body.category, body.assessment_only, body.difficulty) &&
      (!filter.length || filter.includes(q.knowledge_point_ids[0])),
  )
}
export function preview(all, b) {
  const candidates = candidatesFor(all, b).filter((q) => q.status === 'ready')
  const exclude = new Set(b.exclude_question_ids || [])
  const items = candidates
    .map((q) => [q, Math.random()])
    .sort(([a, x], [b, y]) => Number(exclude.has(a.id)) - Number(exclude.has(b.id)) || x - y)
    .map((row) => row[0])
  const chosen = [],
    goal_rows = [],
    feasible = []
  let total_requested = 0
  for (const [slot, n] of Object.entries(b.quotas || {})) {
    total_requested += n
    chosen.push(
      ...items.filter((q) => (q.kind === slot || q.slot === slot) && !chosen.includes(q)).slice(0, n),
    )
  }
  for (const goal of b.goals || []) {
    const id = goal.knowledge_point_id,
      stock = items.filter((q) => q.knowledge_point_ids.includes(id) && !chosen.includes(q)),
      by = counts(stock)
    const shortages = Object.fromEntries(
      Object.entries(goal.by_kind || {}).map(([k, v]) => [k, Math.max(0, v - (by[k] || 0))]),
    )
    total_requested += goal.total
    const min = Object.entries(goal.by_kind || {}).flatMap(([k, n]) =>
      stock.filter((q) => q.slot === k).slice(0, n),
    )
    const missing = Object.values(shortages).reduce((a, b) => a + b, 0)
    const draw = [...min, ...stock.filter((q) => !min.includes(q))].slice(
      0,
      Math.max(0, goal.total - missing),
    )
    chosen.push(...draw)
    feasible.push({ knowledge_point_id: id, total: draw.length, by_kind: counts(draw) })
    goal_rows.push({
      knowledge_point_id: id,
      title: points[id][0],
      required_total: goal.total,
      available_ready: stock.length,
      reserve: goal.reserve || 0,
      by_kind: goal.by_kind,
      by_kind_shortages: shortages,
      ready_by_kind: by,
      draft_by_kind: {},
      shortage: goal.total - draw.length,
    })
  }
  return {
    ok: total_requested === chosen.length,
    category: b.category,
    mode: b.mode,
    chapter_id: 5,
    total_requested,
    total_picked: chosen.length,
    total_shortage: total_requested - chosen.length,
    global_error: '',
    questions: chosen,
    goal_rows,
    slot_rows: [],
    knowledge_coverage: {
      covered: new Set(chosen.flatMap((q) => q.knowledge_point_ids)).size,
      total: b.knowledge_point_ids?.length || topics.length,
    },
    feasible_goals: feasible,
  }
}
export function placeRequests(w, request, snap, db) {
  w.slots = []
  w.scope = snap.selectedKpIds.length ? snap.selectedKpIds : topics
  w.title = snap.title
  w.use = w.id === 'exam' ? '测验专用' : '通用'
  w.difficulty = { 易: '基础', 中: '适中', 难: '挑战' }[snap.fillDiff] || '适中'
  const tpl = db.templates.find((x) => x.id === db.defaultId) || db.templates[0]
  w.body = tpl.text
  w.template = tpl.id
  w.refs = []
  const rows = []
  function add(k, p, place) {
    const x = makeSlot(w, k, p || w.scope[rows.length % w.scope.length])
    x.place = place ?? (request.replace ? 0 : snap.selected.length) + rows.length + 1
    x.bound = !!p
    rows.push(x)
  }
  if (request.bankOnly) {
    const choices = w.id === 'coding' ? [7, 8, 9] : [0, 1, 2, 3]
    for (const k of choices) add(k)
  } else if (request.goals) {
    for (const [p, counts] of request.goals)
      apiNames.forEach((key, k) => {
        for (let i = 0; i < (counts[key] || 0); i++) add(k, p)
      })
  } else if (request.uncovered) {
    for (const p of request.uncovered) add(0, p)
  } else if (Array.isArray(snap.fixedPlan)) {
    // Generate in paper order, including holes between manually chosen questions.
    const remaining = { ...request.fixed.objectiveCounts, ...request.fixed.codingCounts }
    const bindings = [...(request.bindings || [])]
    snap.fixedPlan.forEach(({ slot, pointId, questionId }, i) => {
      if (!request.replace && questionId != null) return
      const k = names.indexOf(slot)
      const key = apiNames[k]
      if (!(remaining[key] > 0)) return
      const index = bindings.findIndex((b) => b.slot === slot && (b.pointId ?? null) === (pointId ?? null))
      if (request.bindings?.length && index < 0) return
      if (index >= 0) bindings.splice(index, 1)
      remaining[key]--
      add(k, pointId, i + 1)
    })
  } else {
    const { objectiveCounts, codingCounts } = request.fixed
    const bindings = [...(request.bindings || [])]
    apiNames.forEach((key, k) => {
      for (let i = 0; i < ((k >= 7 ? codingCounts : objectiveCounts)[key] || 0); i++) {
        const pos = bindings.findIndex((b) => b.slot === names[k] || (k >= 7 && b.slot === 'python'))
        const bound = pos >= 0 ? bindings.splice(pos, 1)[0] : null
        add(k, bound?.pointId)
      }
    })
  }
  w.slots = rows
  w.replaceAll = !!request.replace
  w.bankOnly = !!request.bankOnly
  w.priorIds = Array.isArray(snap.fixedPlan)
    ? snap.fixedPlan.map((cell) => cell.questionId ?? null)
    : snap.selected.slice()
  start(
    w,
    rows,
    w.bankOnly
      ? '另出题到题库'
      : request.replace
        ? '整套重出'
        : request.uncovered
          ? '未覆盖知识点'
          : w.id === 'goals'
            ? '按知识点补题'
            : '只补缺题',
  )
  return rows.length
}

// Preview and approval use the same matching rules. A teacher may have changed
// the paper while generation ran, so an old place number alone is never enough.
export function fixedPlacements(snapshot, w, accepted) {
  const cells = snapshot.fixedPlan
  const matches = new Map()
  const taken = new Set()
  const used = new Set(snapshot.selected)
  const assign = (s, index) => {
    matches.set(s, index)
    taken.add(index)
    if (s.ready) used.add(s.ready.id)
  }
  const candidates = accepted.map((s) => {
    const q = s.q ?? s.ready
    const slot = names[q?.k ?? s.k]
    const point = q?.p ?? s.p
    const fits = (cell) => cell.slot === slot && (cell.pointId == null || cell.pointId === point)
    return { s, fits }
  })
  for (const { s, fits } of candidates) {
    const index = s.place - 1
    const cell = cells[index]
    if (!cell || !fits(cell) || taken.has(index) || used.has(s.ready?.id)) continue
    if (!w.replaceAll && s.bound && cell.pointId == null) continue
    const prior = w.replaceAll ? w.priorIds?.[index] : null
    if ((cell.questionId ?? null) === (prior ?? null)) assign(s, index)
  }
  if (w.replaceAll) return matches
  // A reordered paper may still have the requested vacancy. Reserve explicit
  // topic requirements before using a slot whose topic is unrestricted.
  for (const unrestricted of [false, true]) {
    for (const { s, fits } of candidates) {
      if (matches.has(s) || used.has(s.ready?.id)) continue
      const index = cells.findIndex((cell, i) =>
        cell.questionId == null && !taken.has(i) && (cell.pointId == null) === unrestricted && fits(cell),
      )
      if (index >= 0) assign(s, index)
    }
  }
  return matches
}

export function applyAccepted(w, accepted) {
  const a = w.assembly
  if (!a || w.id === 'goals' || w.bankOnly) return
  if (Array.isArray(a.fixedPlan)) {
    const matches = fixedPlacements(a, w, accepted)
    const planned = new Set(a.fixedPlan.map((cell) => cell.questionId))
    const extra = a.selected.filter((id) => !planned.has(id))
    a.fresh = []
    for (const [s, i] of matches) {
      a.fixedPlan[i].questionId = s.ready.id
      a.fresh.push(s.ready.id)
    }
    const ids = a.fixedPlan.flatMap((cell) => cell.questionId == null ? [] : [cell.questionId])
    a.selected = [...new Set([...ids, ...extra])]
    a.vacancies = Object.fromEntries(Object.keys(a.vacancies ?? {}).map((slot) => [slot, 0]))
    for (const { slot, questionId } of a.fixedPlan) {
      a.vacancies[slot] = (a.vacancies[slot] ?? 0) + Number(questionId == null)
    }
    a.reassembled = true
    return
  }
  // Keep teacher edits and insert accepted questions in planned order, even across partial reviews.
  const current = a.selected.slice()
  const generated = w.slots.filter((s) => s.ready && (current.includes(s.ready.id) || accepted.includes(s)))
  for (const s of accepted) {
    const prior = w.replaceAll ? w.priorIds?.[s.place - 1] : null
    const index = current.indexOf(prior)
    if (index >= 0) {
      current[index] = s.ready.id
      continue
    }
    const later = generated.find((next) => next.place > s.place && current.includes(next.ready.id))
    if (later) current.splice(current.indexOf(later.ready.id), 0, s.ready.id)
    else current.push(s.ready.id)
  }
  a.selected = [...new Set(current)]
  a.fresh = accepted.map((s) => s.ready.id)
  a.reassembled = true
}
