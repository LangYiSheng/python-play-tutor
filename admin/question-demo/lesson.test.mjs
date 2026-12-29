// Run with node --test admin/question-demo/lesson.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { gaps, plan, seedWork } from '../../demos/question-studio/model.mjs'
import {
  lessonPoints, insertedAt, choicesAt, initLesson, togglePage,
  setAmount, setLessonSource, toggleQuestion, insertQuestions, removeInserted,
} from './lesson.mjs'

const question = (id, p = 50, k = 0, attrs) => ({ id, p, k, approved: true, use: '通用', ...attrs })

function fixture(bank = []) {
  return {
    scripts: [{ pages: [{ p: 52, page: 24 }, { p: 50, page: 12 }, { p: 51, page: 18 }, { p: 53, page: 29 }] }],
    bank,
    activities: [],
    inserted: [],
    revision: 10,
  }
}

function lesson(db, id, p) {
  const w = seedWork(id)
  initLesson(db, w, p)
  assert.equal(w.lesson, true)
  assert.deepEqual(plan(w), gaps(w))
  return w
}

test('按课件页序选取本章知识点，不改讲稿顺序；旧预览没有插题记录也可使用', () => {
  const db = fixture([question('a'), question('b', 40)])
  const pages = db.scripts[0].pages
  pages.push({ p: 50, page: 13 }, { p: 40, page: 8 })
  assert.deepEqual(lessonPoints(db), [50, 51, 52, 53])
  assert.equal(pages[0].p, 52)
  assert.deepEqual(choicesAt(db, 40), [])
  db.scripts[0].pages = [{ p: 51, page: 18 }]
  assert.deepEqual(choicesAt(db, 50), [])
  assert.deepEqual(insertQuestions(db, ['a', 'b']), [])
  const old = { bank: db.bank }
  assert.deepEqual(insertedAt(old, 50), [])
  assert.deepEqual(insertQuestions(old, ['a', 'b']), ['a'])
  assert.deepEqual(old.inserted, ['a'])
})

test('选题与插入共用实时可用性校验，排除草稿、风险题、占用题、测验题和模拟题', () => {
  const db = fixture([
    question('ready'), question('draft', 50, 0, { approved: false }), question('off', 50, 3, { status: 'disabled' }),
    question('risk', 50, 0, { risk: true }), question('exam', 50, 1, { use: '测验专用' }),
    question('bound'), question('practice'), question('other', 51, 2), question('Kbatch0'),
    question('oldExam', 50, 3, { inExam: true }), question('oldPractice', 50, 3, { inPractice: true }),
    question('prior'), ...[4, 5, 6, 7, 8, 9].map((k) => question('kind' + k, 50, k)),
  ])
  db.activities.push({ kind: 'assessment', question_ids: ['bound'] }, { kind: 'practice', question_ids: ['practice'] })
  db.inserted.push('prior')
  assert.deepEqual(choicesAt(db, 50).map((q) => q.id), ['ready'])
  const w = lesson(db, 'single')
  setLessonSource(db, w, false)
  toggleQuestion(db, w, question('ready'), true)
  assert.equal(w.slots[0].ready.id, 'ready')
  db.bank[0].use = '测验专用'
  assert.deepEqual(insertQuestions(db, db.bank.map((q) => q.id)), ['other'])
  assert.deepEqual(db.inserted, ['prior', 'other'])
})

test('单页始终对应当前页，默认一个 AI 单选，不能从别页或其他题型越界选题', () => {
  const db = fixture([question('a', 51), question('b', 50), question('c', 51, 4)])
  const w = lesson(db, 'single', 51)
  assert.equal(w.allNew, true)
  assert.deepEqual(w.scope, [51])
  assert.equal(w.slide, 18)
  assert.deepEqual(plan(w).map((s) => [s.p, s.k]), [[51, 0]])
  togglePage(db, w, 51, false)
  togglePage(db, w, 50, true)
  toggleQuestion(db, w, db.bank[1], true)
  toggleQuestion(db, w, db.bank[2], true)
  toggleQuestion(db, w, question('fake', 51), true)
  setAmount(db, w, 50, 1, 2)
  setAmount(db, w, 51, 4, 2)
  assert.deepEqual(w.scope, [51])
  assert.equal(w.slots.length, 1)
  assert.equal(w.slots[0].ready, undefined)
  assert.equal(lesson(db, 'single').slide, 12)
})

test('批量推荐先选同页库题，无题才用 AI，题型轮换，不沿用内置 Kbatch 题', () => {
  const db = fixture([question('a'), question('b', 51, 2), question('c', 52), question('d', 52, 2)])
  const w = lesson(db, 'batch')
  assert.equal(w.allNew, false)
  assert.deepEqual(w.scope, [50, 51, 52, 53])
  assert.deepEqual(w.slots.map((s) => s.ready?.id), ['a', 'b', 'd', undefined])
  assert.deepEqual(plan(w).map((s) => [s.p, s.k]), [[53, 3]])
  assert.deepEqual(db.inserted, [])
  db.bank.push(question('e', 53))
  assert.deepEqual(lesson(db, 'batch').targets, [])
  assert.deepEqual(lesson(fixture(), 'batch').slots.map((s) => s.k), [0, 1, 2, 3])
})

test('调整单格先留库题和备注，勾选或取消只替换同类空位，题号和其他题位保持不变', () => {
  const db = fixture([question('a'), question('b', 50, 2)])
  const w = lesson(db, 'single')
  setAmount(db, w, 50, 0, 3)
  const [first, , third] = w.slots
  first.note = '问终止条件'
  third.note = '考查边界'
  setLessonSource(db, w, false)
  toggleQuestion(db, w, db.bank[0], true)
  toggleQuestion(db, w, db.bank[0], true)
  toggleQuestion(db, w, db.bank[1], true)
  const last = w.slots[3]
  assert.equal(last.ready.id, 'b')
  assert.equal(first.ready.id, 'a')
  setAmount(db, w, 50, 0, 2)
  assert.deepEqual(w.slots, [first, third, last])
  assert.deepEqual(w.targets, [third.id])
  toggleQuestion(db, w, db.bank[0], false)
  assert.equal(first.note, '问终止条件')
  assert.equal(first.ready, undefined)
  assert.deepEqual(w.targets, [first.id, third.id])
  setAmount(db, w, 50, 0, 0)
  assert.deepEqual(w.slots, [last])
  assert.deepEqual(w.scope, [50])
})

test('批量取消一页不动其他页，直接改格或选题会勾上该页，不多塞默认题', () => {
  const db = fixture([question('a', 51)])
  const w = lesson(db, 'batch')
  const others = w.slots.filter((s) => s.p !== 51)
  togglePage(db, w, 51, false)
  assert.deepEqual(w.slots, others)
  assert.deepEqual(w.scope, [50, 52, 53])
  setAmount(db, w, 51, 3, 2)
  assert.deepEqual(w.scope, [50, 51, 52, 53])
  assert.deepEqual(w.slots.filter((s) => s.p === 51).map((s) => s.k), [3, 3])
  setAmount(db, w, 51, 3, 0)
  assert.ok(w.scope.includes(51))
  togglePage(db, w, 51, false)
  toggleQuestion(db, w, db.bank[0], true)
  assert.deepEqual(w.scope, [50, 51, 52, 53])
  assert.deepEqual(w.slots.filter((s) => s.p === 51).map((s) => s.ready.id), ['a'])
  togglePage(db, w, 51, false)
  togglePage(db, w, 51, true)
  togglePage(db, w, 51, true)
  assert.deepEqual(w.slots.filter((s) => s.p !== 51), others)
  assert.equal(w.slots.length, 4)
  assert.deepEqual(plan(w), gaps(w))
})

test('每页已有加新增最多五题，重复提交、别的窗口先插、移出课件均不改题库', () => {
  const bank = Array.from({ length: 7 }, (_, i) => question('q' + i, 50, i % 4))
  const db = fixture([...bank, question('other', 51)])
  const before = globalThis.structuredClone(db.bank)
  assert.deepEqual(insertQuestions(db, ['q2', 'q0', 'q2', 'q1']), ['q2', 'q0', 'q1'])
  const w = lesson(db, 'single')
  setAmount(db, w, 50, 0, 8)
  assert.equal(w.slots.length, 2)
  setLessonSource(db, w, false)
  toggleQuestion(db, w, bank[3], true)
  assert.equal(w.slots.length, 2)
  toggleQuestion(db, w, bank[4], true)
  assert.equal(w.slots[0].ready.id, 'q4')
  insertQuestions(db, ['q3'])
  assert.deepEqual(insertQuestions(db, ['q0', 'q4', 'q5', 'other']), ['q4', 'other'])
  assert.deepEqual(insertQuestions(db, ['q4', 'other']), [])
  assert.deepEqual(insertedAt(db, 50).map((q) => q.id), ['q2', 'q0', 'q1', 'q3', 'q4'])
  assert.deepEqual(lesson(db, 'single').slots, [])
  assert.deepEqual(lesson(db, 'batch').scope, [51, 52, 53])
  db.scripts[0].pages = [{ p: 50, page: 12 }]
  assert.deepEqual(lesson(db, 'batch').scope, [])
  removeInserted(db, 'q1')
  assert.equal(insertedAt(db, 50).length, 4)
  assert.deepEqual(choicesAt(db, 50).map((q) => q.id), ['q1', 'q5', 'q6'])
  assert.deepEqual(db.inserted, ['q2', 'q0', 'q3', 'q4', 'other'])
  assert.deepEqual(db.bank, before)
  assert.equal(db.revision, 10)
})

test('换全部新题后保持题位与备注，不选库题、不触发生成，重载后可恢复教师选择', () => {
  const db = fixture([question('a'), question('b'), question('c', 51, 1), question('d', 52, 2)])
  const w = lesson(db, 'batch', 52)
  toggleQuestion(db, w, db.bank[0], false)
  toggleQuestion(db, w, db.bank[1], true)
  toggleQuestion(db, w, db.bank[2], false)
  togglePage(db, w, 53, false)
  w.slots[0].note = '保留边界要求'
  const original = globalThis.structuredClone(w)
  setLessonSource(db, w, true)
  toggleQuestion(db, w, db.bank[0], true)
  assert.equal(w.allNew, true)
  assert.ok(w.slots.every((s) => !s.ready && !s.q))
  assert.deepEqual(w.targets, original.slots.map((s) => s.id))
  assert.equal(w.slots[0].note, '保留边界要求')
  assert.deepEqual(w.scope, [50, 51, 52])
  assert.equal(w.running, undefined)
  assert.equal(w.mode, '')
  const restored = JSON.parse(JSON.stringify(w))
  setLessonSource(db, restored, false)
  assert.deepEqual(restored, original)
})

test('全新模式下新增页和题位不选题，切回时只匹配同页同类可用题，拒绝已占用的旧选择', () => {
  const db = fixture([question('a'), question('b'), question('c', 51, 1), question('d', 52, 0)])
  const w = lesson(db, 'batch')
  setLessonSource(db, w, true)
  togglePage(db, w, 51, false)
  togglePage(db, w, 51, true)
  setAmount(db, w, 50, 0, 2)
  setAmount(db, w, 50, 1, 1)
  assert.equal(w.slots.length, 6)
  assert.ok(w.slots.every((s) => !s.ready))
  db.inserted.push('a')
  setLessonSource(db, w, false)
  assert.deepEqual(w.slots.map((s) => s.ready?.id), ['b', undefined, undefined, 'c', 'd', undefined])
  assert.deepEqual(plan(w), gaps(w))
  assert.deepEqual(db.inserted, ['a'])
})

test('单页按当前插页已有题目计算上限，新建独立插页不受同一页已满的另一个练习影响', () => {
  const db = fixture(Array.from({ length: 7 }, (_, i) => question('q' + i)))
  db.inserted = ['q0', 'q1', 'q2', 'q3', 'q4']
  const w = seedWork('single')
  w.lessonDraft = { existingQuestionIds: [], title: '随堂复习', required: true }
  initLesson(db, w, 50)
  assert.equal(w.slots.length, 1)
  w.lessonDraft.existingQuestionIds.push('q5')
  setAmount(db, w, 50, 0, 5)
  assert.equal(w.slots.length, 4)
  setLessonSource(db, w, false)
  assert.deepEqual(choicesAt(db, 50, w).map((q) => q.id), ['q6'])
  assert.deepEqual(w.slots.map((s) => s.ready?.id), ['q6', undefined, undefined, undefined])
  assert.deepEqual(w.lessonDraft, { existingQuestionIds: ['q5'], title: '随堂复习', required: true })
  assert.deepEqual(db.inserted, ['q0', 'q1', 'q2', 'q3', 'q4'])
})

test('已运行、待审、已部分入库和已结束的任务均不能更改来源', () => {
  const db = fixture([question('a')])
  for (const state of [{ running: {} }, { trial: {} }, { recent: ['Q1'] }, { finished: true }, { draft: true }]) {
    const w = Object.assign(lesson(db, 'batch'), state)
    if (state.draft) w.slots[1].q = question('Q1', 51)
    const before = globalThis.structuredClone(w)
    setLessonSource(db, w, true)
    assert.deepEqual(w, before)
  }
})

test('手动跨知识点插入的题按课件实际位置计数，移出后再用恢复默认位置', () => {
  const db = fixture([question('a', 50)])
  db.inserted.push('a')
  db.lessonLocations = { a: 51 }
  assert.deepEqual(insertedAt(db, 50), [])
  assert.deepEqual(insertedAt(db, 51), [db.bank[0]])
  removeInserted(db, 'a')
  insertQuestions(db, ['a'])
  assert.deepEqual(insertedAt(db, 50), [db.bank[0]])
  assert.deepEqual(insertedAt(db, 51), [])
})
