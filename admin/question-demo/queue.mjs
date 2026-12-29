import { makeSlot, pending, points, seedWork, start, plan, newQ } from '../../demos/question-studio/model.mjs'
import { normalize, comparisonPool, batches, stopJob } from '../../demos/question-studio/tasks.mjs'

import { retainSources, topicIds, token, sources } from './references.mjs'
const narration = [
  '我们先数一数循环执行了几次。把 range 的起点和终点写在纸上，再圈出程序真正取到的最后一个数。试着解释为什么终点不在其中。',
  '先判断条件，再进入循环体。请观察计数器在什么地方发生了变化。如果一开始条件就不成立，循环体会执行几次？',
  '签到表中出现了空记录。我们可以跳过这一条，继续检查后面的记录。对比一下，如果把 continue 改为 break，程序会在哪里结束？',
  '把外层循环看作教室的排数，内层看作每排的座位。先算一排检查了几次，再推算检查整个教室需要多少次。',
]
// Upgrade only the local fixture. Preserve existing activities, prompt edits and session position.
export function upgradePreview(db) {
  for (const t of batches(db)) {
    if (t.id === 'paper' && t.running) stopJob(t)
    if (!db.inlineReferences && t.refs?.length) {
      const prior = sources(t.body)
      for (const p of t.refs) if (topicIds.includes(p) && !prior.includes(p)) t.body += ' ' + token('page', p)
    }
  }
  db.inlineReferences = true
  db.scripts ??= [
    {
      id: 8,
      title: '循环结构.pptx',
      pages: topicIds.map((p, i) => ({ p, page: points[p][1], text: narration[i] })),
    },
  ]
  if (db.drafts?.length) {
    const t = seedWork('bank')
    t.title = '循环结构 · 课堂巩固'
    t.scope = topicIds
    t.slots = db.drafts.map((q) => ({
      ...makeSlot(t, q.k, q.p),
      q: { ...q, revision: 0, risk: false, hint: t.body, refs: [] },
    }))
    start(t, t.slots, '课堂巩固')
    t.mode = 'review'
    t.batch = db.nextBatch++
    db.parked.push(t)
    db.drafts = []
  }
  if (db.id === 'paper') {
    db.id = 'goals'
    db.step = 0
    db.panel = null
  }
  return normalize(db)
}
export function approveDeck(db, id) {
  const deck = db.scripts.find((x) => x.id === id)
  if (!deck || deck.approved || !deck.pages.length || deck.pages.some((x) => !x.text.trim())) return false
  deck.approved = true
  db.revision++
  return true
}
export function queueFor(db, jobs) {
  const all = jobs.filter((t) => t.id !== 'paper')
  const review = all.filter((t) => !t.running && pending(t).length > 0 && t.mode === 'review')
  const decks = db.scripts.filter((d) => !d.approved)
  const running = all.filter((t) => t.running)
  const count = review.length + decks.length
  return { all, review, decks, running, count, total: count + running.length }
}

export const canPass = (s) => !s.q.risk && !s.excluded
export const hasPassed = (s) => canPass(s) && s.q.approved

// A mark belongs to this question version. Only an explicit save writes to the bank.
export function reviewOne(t, id, approved) {
  if (t.mode !== 'review' || t.running) return
  const rows = pending(t)
  const index = rows.findIndex((s) => s.id === id)
  const row = rows[index]
  if (!row || !canPass(row)) return
  t.individualBatch = t.batch
  row.q.approved = approved
  t.current = id
  if (approved) {
    const next = [...rows.slice(index + 1), ...rows.slice(0, index)].find((s) => !s.excluded && !s.q.approved)
    if (next) t.current = next.id
  }
}
export function passBatch(t) {
  if (t.mode !== 'review' || t.running) return
  for (const s of pending(t)) s.q.approved = canPass(s)
}
export function regenerateFlagged(db, t) {
  if (t.mode !== 'review' || t.running) return
  const list = plan(t)
  const pool = comparisonPool(db, t)
  for (const s of pending(t).filter((x) => x.q.risk)) {
    const prev = { ...s.q }
    delete prev.prev
    s.q = { ...newQ(t, s, list.indexOf(s), (prev.revision || 0) + 1, pool), prev }
    retainSources(t, s, s.q)
  }
}
