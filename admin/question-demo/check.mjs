// Local checks for the branch prototype. No backend or model is involved.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  loadPreview,
  openActivity,
  startBatch,
  host,
  task,
  run,
  tick,
  resume,
  closeFlow,
  save,
  finishBatch,
  approveAndStore,
  addAlternative,
  launchOther,
  currentJobs,
  inFlight,
  switchMode,
} from './workflow.mjs'
import {
  editLibrary,
  emptyFilter,
  filterBank,
  importDrafts,
  libraryRows,
  matrixFor,
  putQuestion,
} from './library.mjs'
import { pending, plan } from '../../demos/question-studio/model.mjs'
import { courseDemo } from '../../demos/question-studio/activity-data.mjs'
import { start } from '../../demos/question-studio/model.mjs'
import { normalize, stopJob, advance, attach, launchJob } from '../../demos/question-studio/tasks.mjs'
import { catalog, service } from './service.mjs'
import { changeAmount, selectTopics, spread, summarize } from './bank-distribution.mjs'
import { insertReady, lessonProblem } from './workflow.mjs'
import { insertedAt, setAmount, removeInserted } from './lesson.mjs'
import { upgradePreview, approveDeck, queueFor, reviewOne, passBatch, regenerateFlagged } from './queue.mjs'
import { saveTemplate, hasSlots, token, sources } from './references.mjs'

const snap = (diff = {}) => ({
  title: '循环结构巩固',
  selected: [],
  selectedKpIds: [50, 51],
  fillDiff: '中',
  manual: true,
  mode: 'fixed',
  totalTargetCount: 3,
  vacancies: { single_choice: 1, boolean: 1 },
  required: true,
  splitCoding: true,
  ...diff,
})
const fixed = {
  fixed: { objectiveCounts: { single: 1, true_false: 1 }, codingCounts: {} },
  bindings: [{ slot: 'single_choice', pointId: 51 }],
}
const complete = (d) => {
  for (let n = 0; inFlight(d) && n < 50; n++) tick(d)
  assert(!inFlight(d))
}
function approve(s) {
  s.q.risk = false
  s.q.approved = true
}
function restore(d) {
  return normalize(JSON.parse(JSON.stringify(d)))
}

test('两份同类练习并行，刷新后按原任务恢复命题要求与审核状态', () => {
  let d = initial()
  const origins = []
  for (const label of ['甲班', '乙班']) {
    openActivity(d, 'objective')
    startBatch(d, { goals: [[50, { single: 2 }]] }, snap({ title: label, mode: 'goals' }))
    task(d).body = label + '边界练习'
    plan(task(d))[0].note = label + '第一题'
    origins.push([host(d).origin, task(d).batch])
    run(d)
    closeFlow(d)
  }
  d = restore(d)
  complete(d)
  assert.equal(d.step, 0)
  for (const [i, ids] of origins.entries()) {
    resume(d, ...ids)
    const name = ['甲班', '乙班'][i]
    assert.equal(host(d).title, name)
    assert.equal(task(d).body, name + '边界练习')
    assert.equal(pending(task(d))[0].note, name + '第一题')
    assert.equal(d.step, 3)
    assert.equal(pending(task(d)).length, 2)
    closeFlow(d)
  }
})
test('返回配题后改动顺序和知识点，单题要求仍对应原题型和知识点', () => {
  const d = initial()
  openActivity(d, 'assessment')
  const first = { slot: 'single_choice', pointId: 51 }
  const second = { slot: 'boolean', pointId: 50 }
  const prepare = (fixedPlan) => startBatch(d, { ...fixed, bindings: fixedPlan }, snap({ fixedPlan }))
  prepare([first, second])
  const [one, two] = plan(task(d))
  one.note = '单选要求'
  two.note = '判断要求'
  prepare([second, { ...first, pointId: 52 }])
  const [judge, single] = plan(task(d))
  assert.equal(judge.note, '判断要求')
  assert(!single.note)
})

test('手选题保留，疑似重复阻止入库，分次审核后按原题位回填并单独发布', () => {
  let d = initial()
  const prior = d.bank[0].id,
    n = d.bank.length
  openActivity(d, 'assessment')
  startBatch(d, fixed, snap({ selected: [prior] }))
  assert.equal(plan(task(d))[0].p, 51)
  run(d)
  complete(d)
  const [single, judge] = pending(task(d))
  single.q.approved = true
  single.q.risk = true
  approve(judge)
  finishBatch(d)
  assert.equal(d.bank.length, n + 1)
  assert.equal(pending(task(d)).length, 1)
  assert.equal(host(d).assembly.selected[0], prior)
  assert.equal(host(d).assembly.selected.length, 2)
  assert.equal(d.activities.length, 0)
  const last = d.bank[0].id
  d = restore(d)
  approve(pending(task(d))[0])
  finishBatch(d)
  assert.deepEqual(host(d).assembly.selected, [prior, d.bank[0].id, last])
  assert.equal(host(d).receipt.count, 2)
  assert.equal(host(d).receipt.filled, 2)
  assert.deepEqual(d.completed[0].recent, [last, d.bank[0].id])
  assert.equal(d.activities.length, 0)
  save(d, host(d).assembly, true)
  assert.equal(d.activities[0].published, true)
  assert.equal(d.activities[0].question_ids.length, 3)
})
test('额外出一批备选题只入库，主任务和题单保持不变', () => {
  const d = initial()
  openActivity(d, 'assessment')
  startBatch(d, fixed, snap({ selected: ['manual'] }))
  const batch = host(d).batch
  addAlternative(d)
  assert.notEqual(task(d).batch, batch)
  run(d)
  complete(d)
  pending(task(d)).forEach(approve)
  finishBatch(d)
  assert.equal(task(d).batch, batch)
  assert.equal(d.step, 2)
  assert.deepEqual(host(d).assembly.selected, ['manual'])
  assert.equal(currentJobs(d).filter((t) => t.origin === host(d).origin).length, 1)
})
test('只试出一题时不入库，保留后仍需审核', () => {
  const d = initial()
  const n = d.bank.length
  openActivity(d, 'programming')
  startBatch(
    d,
    { fixed: { objectiveCounts: {}, codingCounts: { design: 1 } } },
    snap({ totalTargetCount: 1, vacancies: { design: 1 } }),
  )
  run(d, true)
  complete(d)
  const t = task(d)
  assert.equal(t.mode, 'trial')
  assert.equal(d.bank.length, n)
  plan(t)[0].q = t.trial.q
  run(d)
  finishBatch(d)
  assert.equal(t.mode, 'review')
  assert.equal(d.bank.length, n)
  approve(plan(t)[0])
  finishBatch(d)
  assert.equal(host(d).assembly.selected.length, 1)
})
test('停止生成后只入库已通过题，剩余题位保留到下次继续', () => {
  const d = initial()
  openActivity(d, 'assessment')
  startBatch(d, fixed, snap({ selected: ['manual'] }))
  run(d)
  tick(d)
  stopJob(task(d))
  const t = task(d)
  assert.equal(pending(t).length, 1)
  approve(pending(t)[0])
  finishBatch(d)
  assert.equal(t.mode, 'config')
  assert.equal(plan(t).length, 1)
  run(d)
  complete(d)
  assert.equal(pending(t).length, 1)
})
test('直接调整题量后切换题单并刷新，保留两边独立的题量', () => {
  let d = initial()
  openActivity(d, 'objective')
  const goals = snap({ mode: 'goals', manual: false, reassembled: true, goalsMap: { 50: { base: 4 } } })
  const fixedPlan = snap({ manual: false, reassembled: true, totalTargetCount: 11 })
  switchMode(d, goals)
  switchMode(d, fixedPlan)
  d = restore(d)
  assert.deepEqual(host(d).assembly.goalsMap, goals.goalsMap)
  switchMode(d, goals)
  assert.equal(host(d).assembly.totalTargetCount, 11)
})
test('固定题单与抽题方案可以来回切换，已手选的题目不会丢', () => {
  const d = initial()
  openActivity(d, 'objective')
  switchMode(d, snap({ mode: 'goals' }))
  assert.equal(host(d).id, 'fixed')
  assert.equal(host(d).manual, true)
  switchMode(d, snap({ selected: ['manual'] }))
  switchMode(d, snap({ mode: 'goals' }))
  assert.deepEqual(host(d).assembly.selected, ['manual'])
  switchMode(d, snap({ selected: ['manual'] }))
  assert.equal(currentJobs(d).filter((x) => x.pair === host(d).pair).length, 1)
  switchMode(d, snap({ mode: 'goals', allocation: {} }))
  assert.equal(currentJobs(d).filter((x) => x.pair === host(d).pair).length, 1)
})
test('题库独立出题没有派生备选任务', () => {
  const db = initial()
  launchOther(db, 'bank')
  startBatch(db)
  const original = task(db)
  addAlternative(db)
  assert.equal(task(db), original)
  assert.equal(db.extra.length, 0)
})
test('随堂批量推荐已有题足够时直接插入原页，重复点击不增加，不经过生成', () => {
  const db = initial()
  launchOther(db, 'batch')
  const w = host(db)
  assert(w.slots.every((s) => s.ready))
  assert.equal(lessonProblem(db, w), '')
  assert.equal(insertReady(db), 4)
  assert.equal(insertReady(db), 0)
  assert.equal(db.step, 0)
  assert.equal(currentJobs(db).length, 0)
  for (const p of w.scope) assert.equal(insertedAt(db, p).length, 1)
})
test('随堂补题暂存、分次审核与插入，已移除的库题不会随第二次审核重新插入', () => {
  let db = initial()
  launchOther(db, 'batch')
  const w = host(db)
  const ids = w.slots.map((s) => s.ready.id)
  setAmount(db, w, 50, 2, 2)
  assert.equal(lessonProblem(db, w), '')
  startBatch(db)
  const { origin, batch } = w
  run(db)
  closeFlow(db)
  db = restore(db)
  complete(db)
  assert.equal(db.inserted.length, 0)
  resume(db, origin, batch)
  const [first, next] = pending(task(db))
  approve(first)
  next.q.risk = true
  assert.equal(approveAndStore(db, batch), 1)
  assert.equal(db.inserted.length, 5)
  assert(ids.every((id) => db.inserted.includes(id)))
  removeInserted(db, ids[0])
  approve(next)
  assert.equal(approveAndStore(db, batch), 1)
  assert.equal(db.step, 0)
  assert.equal(db.inserted.length, 5)
  assert(!db.inserted.includes(ids[0]))
  assert.equal(insertedAt(db, 50).length, 2)
  const summary = service(db, '/teacher/preparation-summary', 'GET')
  assert.equal(summary.videos[0].inserted_exercise_count, 4)
  assert.equal(summary.material_tasks_by_chapter[5][0].inline_question_count, 5)
  assert.equal(summary.chapters[0].checks.inserted, true)
})
test('随堂、插页、知识点、题库共用任务流程，回填范围独立', () => {
  for (const id of ['single', 'batch', 'kp', 'bank']) {
    const d = initial(undefined, true)
    launchOther(d, id, 51)
    startBatch(d)
    const count = plan(task(d)).length
    assert(count > 0)
    run(d)
    complete(d)
    pending(task(d)).forEach(approve)
    finishBatch(d)
    assert.equal(d.inserted.length, ['single', 'batch'].includes(id) ? count : 0)
    assert.equal(host(d).recent.length, count)
    assert.equal(d.activities.length, 0)
  }
})
test('题库三视图共用筛选，手动创建和修改后能配题，含在用题的批量操作不会部分生效', () => {
  const d = initial()
  const rows = (filter = {}) => filterBank(libraryRows(d), { ...emptyFilter, ...filter })
  assert.equal(rows({ kind: 'python' }).length, 2)
  assert.equal(rows({ topic: '51', q: 'WHILE' }).length, 3)
  assert.equal(rows({ use: '可用于练习' }).length, 9)
  assert.equal(rows({ use: '仅练习' }).length, 1)
  assert.equal(rows({ use: '通用' }).length, 8)
  const manual = putQuestion(d, {
    p: 50,
    k: 2,
    stem: 'range(0) 中是否存在整数？',
    answer: '错误',
    explain: '它是空序列。',
    difficulty: '基础',
    use: '通用',
  })
  const created = rows({ origin: '手动创建' })[0]
  assert.equal(created.id, manual)
  assert.equal(putQuestion(d, { ...created, stem: 'range(0) 至少有一个整数。' }), manual)
  assert.equal(catalog(d).find((q) => q.id === manual).prompt, 'range(0) 至少有一个整数。')
  assert(editLibrary(d, [manual], '测验专用'))
  assert.equal(rows({ use: '测验专用' }).length, 4)
  d.activities.push({ title: '练习', published: true, kind: 'practice', question_ids: [manual] })
  const free = rows({ used: 'no' })[0]
  assert.equal(rows({ used: 'yes' })[0].id, manual)
  assert.equal(editLibrary(d, [manual, free.id], 'delete'), false)
  assert.equal(putQuestion(d, created), undefined)
  assert.equal(rows().length, 13)
  assert(editLibrary(d, [free.id], 'delete'))
  assert.equal(rows().length, 12)
})
test('编程题按一次导入集中审核，重复项和缺少公开样例的题不会入库', () => {
  const db = initial(undefined, true)
  const item = {
    id: 'example',
    prompt: '读入 n ，请输出 n + 1。',
    reference_solution: 'print(int(input())+1)',
    knowledge_point_ids: [51],
    samples: [{ input: '1', expected_output: '2' }],
  }
  const result = importDrafts(db, {
    items: [item, item, { ...item, id: 'no-sample', prompt: '缺少样例', samples: [] }],
    skip_existing: true,
  })
  assert.equal(result.created, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.errors.length, 1)
  assert.equal(db.bank.length, 0)
  const imported = queue(db).review[0]
  assert.equal(imported.title, '导入编程题')
  resume(db, imported.origin, imported.batch)
  approveAndStore(db, imported.batch)
  assert.equal(db.bank.length, 1)
  assert.equal(libraryRows(db)[0].source, '导入')
  assert.equal(queue(db).review.length, 0)
  assert.equal(catalog(db)[0].samples[0].expected_output, '2')
  assert.equal(importDrafts(db, { items: [item], skip_existing: true }).skipped, 1)
})

test('跨章手动配题保留到暂存、生成和入库，每题只出现在对应知识点', () => {
  let d = initial()
  launchOther(d, 'bank')
  const w = host(d)
  const before = new Set(d.bank.map((q) => q.id))
  selectTopics(w, [61, 40, 51])
  spread(w, [2, 1])
  changeAmount(w, 9, 2, 61)
  changeAmount(w, 3, 1, 40)
  const slots = w.slots.map(({ p, k }) => [p, k])
  assert.deepEqual(slots, [
    [40, 0],
    [51, 0],
    [61, 1],
    [40, 3],
    [61, 9],
    [61, 9],
  ])
  startBatch(d)
  run(d)
  closeFlow(d)
  d = restore(d)
  complete(d)
  resume(d, w.origin, w.batch)
  const t = task(d)
  assert.deepEqual(
    pending(t).map(({ q }) => [q.p, q.k]),
    slots,
  )
  pending(t).forEach(approve)
  assert.equal(approveAndStore(d, t.batch), slots.length)
  const saved = d.bank.filter((q) => !before.has(q.id))
  assert.deepEqual(saved.map((q) => [q.p, q.k]).sort(), slots.sort())
  assert.equal(catalog(d).filter((q) => !before.has(q.id)).length, 1)
})

test('跨章调题限制单个题型和所有编程题的总数，移除知识点不将手调数量转给其他点', () => {
  const d = initial()
  launchOther(d, 'bank')
  const w = host(d)
  selectTopics(w, [40, 61])
  spread(w, [1])
  changeAmount(w, 7, 9, 40)
  changeAmount(w, 9, 10, 61)
  changeAmount(w, 0, 32, 61)
  assert.equal(summarize(w.slots).coding, 12)
  assert.equal(summarize(w.slots).totals[0], 30)
  selectTopics(w, [61])
  assert.equal(summarize(w.slots).coding, 3)
  assert.equal(summarize(w.slots).totals[0], 29)
})

test('题型矩阵带入章节和题型，生成后只改变对应单元格，第五章配题只选本章', () => {
  const d = initial()
  const before = catalog(d).length
  assert.equal(matrixFor(d.bank, 4).length, 2)
  assert.equal(matrixFor(d.bank, '').length, 8)
  for (const [p, k] of [
    [40, 0],
    [41, 3],
    [60, 9],
    [61, 2],
  ]) {
    launchOther(d, 'bank', p, { kind: k })
    startBatch(d)
    assert.deepEqual(
      plan(task(d)).map((s) => [s.p, s.k]),
      [[p, k]],
    )
    run(d)
    complete(d)
    approveAndStore(d, task(d).batch)
    const row = matrixFor(d.bank, '').find((row) => row.p === p)
    assert.equal(row.counts[k], 1)
    assert.equal(row.total, 1)
  }
  assert.equal(catalog(d).length, before)
  assert.equal(filterBank(libraryRows(d), { ...emptyFilter, chapter: '4' }).length, 2)
  assert.equal(
    matrixFor(d.bank, 5).reduce((n, row) => n + row.total, 0),
    before,
  )
  launchOther(d, 'bank', null, { chapter: 6 })
  assert.deepEqual(host(d).scope, [60, 61])
})
test('单题试出和换题都使用正在配置的题位，已完成题位不会被覆盖', () => {
  const db = initial()
  launchOther(db, 'bank')
  startBatch(db)
  const t = task(db)
  const slots = plan(t)
  const chosen = slots[3]
  chosen.note = '只考边界值'
  for (let n = 0; n < 2; n++) {
    run(db, true, chosen.id)
    complete(db)
    assert.equal(t.trial.id, chosen.id)
    assert.equal(t.trial.q.k, chosen.k)
    assert.match(t.trial.q.hint, /只考边界值/)
  }
  chosen.q = t.trial.q
  t.trial = null
  run(db, true, chosen.id)
  assert.equal(inFlight(db), false)
  run(db, true)
  complete(db)
  assert.equal(t.trial.id, slots[0].id)
})
test('题库分页和演示请求隔离', () => {
  const d = initial()
  const page = (n) => service(d, '/api/teacher/courses/7/questions?size=10&page=' + n, 'GET')
  assert.equal(page(1).items.length, 10)
  assert.equal(page(1).total, catalog(d).length)
  assert.notEqual(page(1).items[0].id, page(2).items[0].id)
  assert.equal(service(d, '/api/teacher/courses/7/delete', 'POST', {}), undefined)
})

const queue = (d) => queueFor(d, currentJobs(d))
function legacyFixture() {
  const d = normalize(courseDemo())
  const slide = d.works.single
  start(slide, slide.slots)
  attach(d, slide)
  launchJob(slide, false)
  advance(d)
  advance(d)
  return upgradePreview(
    Object.assign(d, { revision: 0, step: 0, panel: null, view: 'chapter', completed: [], inserted: [] }),
  )
}

test('首次打开精简旧样例，保留我的模板与讲稿，再次打开不清掉新成果', () => {
  const old = legacyFixture()
  const tpl = saveTemplate(old, { name: '保留这个模板', text: '编写边界条件题', isDefault: true })
  old.scripts[0].approved = true
  old.activities = [{ id: 'past' }]
  const db = loadPreview(old)
  assert.equal(queue(db).total, 0)
  assert.equal(db.activities.length, 0)
  assert.equal(db.defaultId, tpl.id)
  assert.equal(db.templates.at(-1).name, tpl.name)
  assert.equal(db.bank.length, 12)
  assert.equal(db.bank.filter((q) => q.use === '测验专用').length, 3)
  db.bank.pop()
  assert.equal(loadPreview(restore(db)).bank.length, 11)
  const blank = initial(db, true)
  assert.equal(loadPreview(restore(blank)).bank.length, 0)
  launchOther(blank, 'bank', 53)
  startBatch(blank)
  assert(plan(task(blank)).every((s) => s.p === 53))
  run(blank)
  complete(blank)
  assert.equal(queue(blank).review.length, 1)
})

test('待处理按批次和整份课件计数，旧草稿迁移一次，后台生成完成自动转待审', () => {
  const d = upgradePreview(restore(legacyFixture()))
  assert.deepEqual(
    queue(d)
      .review.map((t) => pending(t).length)
      .sort(),
    [2, 8],
  )
  assert.equal(queue(d).decks.length, 1)
  assert.equal(queue(d).count, 3)
  assert.equal(queue(d).total, 3)
  const old = d.id
  launchOther(d, 'paper')
  assert.equal(d.id, old)
  openActivity(d, 'objective')
  startBatch(d, { goals: [[50, { single: 20 }]] }, snap({ mode: 'goals' }))
  run(d)
  closeFlow(d)
  assert.equal(queue(d).running.length, 1)
  assert.equal(queue(d).count, 3)
  assert.equal(queue(d).total, 4)
  complete(d)
  assert.equal(queue(d).running.length, 0)
  assert.equal(queue(d).count, 4)
  assert(queue(d).review.some((t) => pending(t).length === 20))
})
test('整份课件讲稿需要每页非空，审核一次后不再列入待办', () => {
  const d = legacyFixture()
  const deck = queue(d).decks[0]
  const prep = () => service(d, '/teacher/preparation-summary?view=chapters', 'GET')
  assert.equal(prep().chapters[0].checks.script, false)
  deck.pages[1].text = ' '
  assert.equal(approveDeck(d, deck.id), false)
  deck.pages[1].text = '从条件表达式开始讲解。'
  assert.equal(approveDeck(d, deck.id), true)
  assert.equal(approveDeck(d, deck.id), false)
  assert.equal(queue(restore(d)).decks.length, 0)
  assert.equal(prep().chapters[0].checks.script, true)
  assert.equal(prep().videos[0].accepted_pages, prep().videos[0].total_pages)
  assert.equal(queue(d).count, 2)
})
test('整批通过排除风险题，只重出标记题，再次审核后统一入库', () => {
  const d = legacyFixture()
  const bank = queue(d).review.find((t) => t.id === 'bank')
  resume(d, bank.origin, bank.batch)
  const t = task(d),
    rows = pending(t)
  assert.equal(rows.length, 8)
  const total = d.bank.length
  const original = rows[0].q
  rows[1].q.risk = true
  passBatch(t)
  assert.equal(rows.filter((x) => x.q.approved).length, 7)
  assert.equal(d.bank.length, total)
  regenerateFlagged(d, t)
  assert.equal(rows[0].q, original)
  assert.ok(rows[1].q.prev.risk)
  assert.ok(!rows[1].q.approved)
  assert.equal(rows[1].q.risk, false)
  passBatch(t)
  finishBatch(d)
  assert.equal(d.bank.length, total + 8)
  assert.equal(queue(d).review.length, 1)
  finishBatch(d)
  assert.equal(d.bank.length, total + 8)
})
test('模板只存引用占位，整批和单题都要补齐，试出题与批量生成带入各自资料', () => {
  const d = initial()
  const text = '参照' + token('page', 50) + '、' + token('point', 51) + '和' + token('quote', 52)
  const tpl = saveTemplate(d, { name: '模拟模板', text, isDefault: true })
  assert.deepEqual(sources(text), [50, 51, 52])
  assert.deepEqual(sources(tpl.text), [])
  assert.equal(tpl.text, '参照⟦page:?1⟧、⟦point:?2⟧和⟦quote:?3⟧')
  openActivity(d, 'objective')
  startBatch(d, { goals: [[50, { single: 2 }]] }, snap({ mode: 'goals' }))
  const t = task(d)
  assert.ok(hasSlots(t.body))
  run(d)
  assert.ok(!inFlight(d))
  t.body = text
  plan(t)[0].note = tpl.text
  run(d, true)
  assert.ok(!inFlight(d))
  plan(t)[0].note = '第一道额外引用' + token('point', 53)
  run(d, true)
  complete(d)
  assert.deepEqual(t.trial.q.refs, [50, 51, 52, 53])
  run(d)
  complete(d)
  const rows = pending(t)
  assert.deepEqual(rows[0].q.refs, [50, 51, 52, 53])
  assert.deepEqual(rows[1].q.refs, [50, 51, 52])
  assert.ok(!rows[0].q.hint.includes('⟦'))
})

test('旧版重点引用随任务恢复且不重复添加，模板本身不带入旧页码', () => {
  const d = initial()
  delete d.inlineReferences
  openActivity(d, 'objective')
  startBatch(d, { goals: [[50, { single: 2 }]] }, snap({ mode: 'goals' }))
  task(d).refs = [50, 51]
  const saved = upgradePreview(restore(d))
  const hint = task(saved).body
  assert.deepEqual(sources(hint), [50, 51])
  assert.equal(task(upgradePreview(restore(saved))).body, hint)
  assert.deepEqual(sources(saved.templates.find((x) => x.id === task(saved).template).text), [])
})

test('一次通过并入库，暂留和疑似重复题不入库，重复点击无副作用', () => {
  const d = legacyFixture()
  const bank = queue(d).review.find((x) => x.id === 'bank')
  resume(d, bank.origin, bank.batch)
  const t = task(d),
    before = d.bank.length
  pending(t)[0].q.risk = true
  pending(t)[1].excluded = true
  pending(t)[1].q.approved = true
  approveAndStore(d, t.batch + 1)
  assert.equal(d.bank.length, before)
  approveAndStore(d, t.batch)
  assert.equal(d.bank.length, before + 6)
  assert.equal(pending(t).length, 2)
  assert.equal(queue(d).review.length, 2)
  assert.equal(d.step, 3)
  approveAndStore(d, t.batch)
  assert.equal(d.bank.length, before + 6)
  const held = pending(t).find((s) => s.excluded)
  assert.ok(held)
  held.excluded = false
  regenerateFlagged(d, t)
  approveAndStore(d, t.batch)
  assert.equal(d.step, 0)
  assert.equal(d.bank.length, before + 8)
  approveAndStore(d, t.batch)
  assert.equal(d.bank.length, before + 8)
})
test('通过本题只记进度，暂存恢复后只入库已通过的题，余题仍可继续审核', () => {
  let d = initial()
  launchOther(d, 'bank', 51)
  startBatch(d)
  run(d)
  complete(d)
  let t = task(d)
  const n = d.bank.length
  const [a, b, c, other] = pending(t)
  a.q.risk = c.q.risk = other.q.risk = false
  b.q.risk = true
  c.excluded = true
  reviewOne(t, a.id, true)
  assert.equal(t.current, b.id)
  reviewOne(t, b.id, true)
  reviewOne(t, c.id, true)
  assert(!b.q.approved && !c.q.approved)
  assert.equal(d.bank.length, n)
  b.q.risk = false
  reviewOne(t, b.id, true)
  assert.equal(t.current, other.id)
  reviewOne(t, b.id, false)
  assert(!b.q.approved)
  const { origin, batch } = t
  closeFlow(d)
  d = restore(d)
  resume(d, origin, batch)
  t = task(d)
  assert.equal(t.current, b.id)
  assert.equal(approveAndStore(d, batch, 'approved'), 1)
  assert.equal(approveAndStore(d, batch, 'approved'), 0)
  assert.equal(d.bank.length, n + 1)
  assert.equal(d.bank[0].stem, a.q.stem)
  assert.equal(d.step, 3)
  assert(queue(d).review.some((s) => s.batch === batch))
  assert(pending(t).some((s) => s.id === b.id))
  assert(pending(t).some((s) => s.id === other.id))
})

test('测验通过并入库只补选题，不发布，也不重复添加', () => {
  const d = initial()
  const id = d.bank[0].id
  openActivity(d, 'assessment')
  startBatch(d, fixed, snap({ selected: [id] }))
  run(d)
  complete(d)
  const t = task(d)
  for (const s of pending(t)) s.q.risk = false
  const n = d.bank.length
  approveAndStore(d, t.batch)
  approveAndStore(d, t.batch)
  assert.equal(d.bank.length, n + 2)
  assert.equal(t.assembly.selected[0], id)
  assert.equal(t.assembly.selected.length, 3)
  assert.equal(d.step, 3)
  assert.equal(d.activities.length, 0)
})
