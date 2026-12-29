// Run with node --test admin/question-demo/fixed-return.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { apiNames, names } from '../../demos/question-studio/activity-data.mjs'
import { forPaper, normalize } from '../../demos/question-studio/tasks.mjs'
import { plan } from '../../demos/question-studio/model.mjs'
import {
  finishBatch, host, initial, openActivity, run, startBatch, switchMode, task, tick,
} from './workflow.mjs'

function generate(kind, cells, replace = false) {
  const db = initial()
  openActivity(db, kind)
  if (kind === 'objective') switchMode(db, { mode: 'goals', selected: [] })
  const fixedPlan = cells.map(([slot, pointId, questionId]) => ({ slot, pointId, questionId }))
  const selected = fixedPlan.flatMap((cell) => cell.questionId ? [cell.questionId] : [])
  const state = {
    title: '第五章复习',
    selected,
    fixedPlan,
    mode: 'fixed',
    selectedKpIds: [50, 51, 52, 53],
    fillDiff: '中',
    totalTargetCount: cells.length,
    splitCoding: true,
  }
  const fixed = { objectiveCounts: {}, codingCounts: {} }
  const bindings = fixedPlan.filter((cell) => replace || !cell.questionId)
  for (const { slot } of bindings) {
    const k = names.indexOf(slot)
    const counts = k >= 7 ? fixed.codingCounts : fixed.objectiveCounts
    counts[apiNames[k]] = (counts[apiNames[k]] || 0) + 1
  }
  startBatch(db, { fixed, bindings: bindings.reverse(), replace }, state)
  assert.equal(plan(task(db)).length, bindings.length)
  run(db)
  for (let i = 0; task(db).running && i < 50; i++) tick(db)
  assert.equal(task(db).mode, 'review')
  return db
}

function approve(db, ...places) {
  for (const row of plan(task(db))) {
    row.q.risk = false
    row.q.approved = places.includes(row.place)
  }
  finishBatch(db)
}

test('编程练习只生成三个空位，分次通过和刷新后保持四题顺序', () => {
  let db = generate('programming', [
    ['design', 51],
    ['fill_code', 53, 'Q117'],
    ['debug', 52],
    ['design', 53],
  ])
  assert.deepEqual(plan(task(db)).map(({ place, p, k }) => [place, p, k]), [
    [1, 51, 9], [3, 52, 8], [4, 53, 9],
  ])
  approve(db, 4)
  const last = db.bank[0].id
  assert.deepEqual(host(db).assembly.selected, ['Q117', last])
  assert.deepEqual(host(db).assembly.vacancies, { design: 1, fill_code: 0, debug: 1 })
  db = normalize(JSON.parse(JSON.stringify(db)))
  approve(db, 1, 3)
  const { fixedPlan, selected, vacancies } = host(db).assembly
  assert.deepEqual(selected, [db.bank[1].id, 'Q117', db.bank[0].id, last])
  assert.deepEqual(fixedPlan.map((cell) => cell.questionId), selected)
  assert.deepEqual(vacancies, { design: 0, fill_code: 0, debug: 0 })
})

test('同题型不同知识点不可互填，教师后来选择的题保留，已通过题仍入库', () => {
  const db = generate('assessment', [['single_choice', 50], ['single_choice', 51]])
  const snapshot = host(db).assembly
  snapshot.fixedPlan[0].questionId = 'Q124'
  snapshot.selected = ['Q124']
  snapshot.fixedPlan[1].pointId = 52
  const before = db.bank.length
  assert.deepEqual(forPaper(snapshot, task(db), plan(task(db))), [])
  approve(db, 1, 2)
  assert.equal(db.bank.length, before + 2)
  assert.deepEqual(snapshot.selected, ['Q124'])
  assert.deepEqual(snapshot.fresh, [])
  assert.equal(snapshot.vacancies.single_choice, 1)
  assert.equal(host(db).receipt.filled, 0)
})

test('整套重出按原题位替换，空位不挤占编号，生成期间新换的题不被覆盖', () => {
  const db = generate('assessment', [
    ['single_choice', 50, 'Q124'],
    ['fill', 53],
    ['single_choice', 51, 'Q119'],
  ], true)
  const a = host(db).assembly
  a.fixedPlan[0].questionId = 'manual'
  a.selected[0] = 'manual'
  approve(db, 3)
  const last = db.bank[0].id
  assert.deepEqual(a.selected, ['manual', last])
  approve(db, 1, 2)
  assert.deepEqual(a.selected, ['manual', db.bank[0].id, last])
  assert.deepEqual(a.fixedPlan.map((cell) => cell.questionId), a.selected)
  assert.equal(host(db).receipt.filled, 2)
})

test('固定题单改序后按知识点和题型定位，重复槽和不限知识点各使用一次', () => {
  const db = generate('objective', [
    ['boolean', 51], ['boolean', 51], ['code_order', 53], ['fill', null],
  ])
  const a = host(db).assembly
  a.fixedPlan.reverse()
  approve(db, 1, 2, 3, 4)
  assert.equal(a.selected.length, 4)
  assert.equal(new Set(a.selected).size, 4)
  for (const cell of a.fixedPlan) {
    const q = db.bank.find((item) => item.id === cell.questionId)
    assert.equal(names[q.k], cell.slot)
    if (cell.pointId != null) assert.equal(q.p, cell.pointId)
  }
})

test('老师把首题改为不限并移动指定知识点时，优先满足指定的知识点', () => {
  const db = generate('assessment', [['single_choice', 50], ['single_choice', 51]])
  const a = host(db).assembly
  a.fixedPlan[0].pointId = null
  a.fixedPlan[1].pointId = 50
  approve(db, 1, 2)
  assert.deepEqual(a.selected.map((id) => db.bank.find((q) => q.id === id).p), [51, 50])
})

test('不限知识点的题单独通过时，保留原位，不占用相同知识点的另一道题', () => {
  const db = generate('assessment', [['single_choice', null], ['single_choice', 50]])
  const a = host(db).assembly
  approve(db, 1)
  assert.equal(a.fixedPlan[0].questionId, db.bank[0].id)
  assert.equal(a.fixedPlan[1].questionId, undefined)
})
