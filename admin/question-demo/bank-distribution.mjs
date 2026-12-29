import { kinds, makeSlot, points } from '../../demos/question-studio/model.mjs'
import { bankChapter, sections, topics } from './library.mjs'

export const kindLimit = 30
export const programmingLimit = 12

export function summarize(slots) {
  const totals = kinds.map(() => 0)
  const rows = new Map()
  for (const { k, p, ready } of slots) {
    if (ready) continue
    if (!rows.has(p))
      rows.set(
        p,
        kinds.map(() => 0),
      )
    rows.get(p)[k]++
    totals[k]++
  }
  return { rows, totals, coding: totals.slice(7).reduce((a, b) => a + b, 0) }
}

// The matrix and the generator share the same ordered slots. Keep the original
// id, note and references only for an unchanged (topic, kind, occurrence).
function assign(work, pairs) {
  const byCell = new Map()
  for (const slot of work.slots) {
    const key = slot.p + ':' + slot.k
    if (!byCell.has(key)) byCell.set(key, [])
    if (!slot.ready) byCell.get(key).push(slot)
  }
  const slots = pairs.map(({ p, k }) => byCell.get(p + ':' + k)?.shift() ?? makeSlot(work, k, p))
  work.slots = [...work.slots.filter((s) => s.ready), ...slots]
  work.targets = slots.map((s) => s.id)
}

export function spread(work, totals = summarize(work.slots).totals) {
  const pairs = []
  totals.forEach((n, k) => {
    for (let i = 0; i < n; i++) pairs.push({ k, p: work.scope[pairs.length % work.scope.length] })
  })
  assign(work, pairs)
  work.customDistribution = false
}

export function selectTopics(work, selection) {
  const scope = topics.filter((p) => selection.includes(p))
  if (!scope.length) return
  work.scope = scope
  work.slide = points[scope[0]][1]
  const labels = sections.filter((s) => scope.some((p) => bankChapter(p) === s.id)).map((s) => s.name)
  work.title = (scope.length === 1 ? points[scope[0]][0] : labels.join('、')) + ' · 题库出题'
  if (work.customDistribution) {
    assign(
      work,
      work.slots.filter((s) => !s.ready && scope.includes(s.p)),
    )
  } else spread(work)
}

// A direct edit changes only this cell. After manual edits even a column total
// changes only that type, adding to lighter rows and reducing heavier ones first.
export function changeAmount(work, k, n, point) {
  const { rows, totals, coding } = summarize(work.slots)
  const old = point == null ? totals[k] : (rows.get(point)?.[k] ?? 0)
  const max = old + Math.min(kindLimit - totals[k], k >= 7 ? programmingLimit - coding : Infinity)
  const amount = Math.max(0, Math.min(max, Math.floor(n)))
  if (!Number.isFinite(amount) || amount === old) return
  if (point == null && !work.customDistribution) {
    totals[k] = amount
    return spread(work, totals)
  }
  const counts = work.scope.map((p) => rows.get(p)?.[k] ?? 0)
  if (point != null) {
    counts[work.scope.indexOf(point)] = amount
  } else {
    const delta = amount - old
    for (let i = 0; i < Math.abs(delta); i++) {
      if (delta > 0) counts[counts.indexOf(Math.min(...counts))]++
      else counts[counts.lastIndexOf(Math.max(...counts))]--
    }
  }
  const pairs = work.slots.filter((s) => !s.ready && s.k !== k)
  counts.forEach((num, i) => {
    for (let j = 0; j < num; j++) pairs.push({ k, p: work.scope[i] })
  })
  assign(
    work,
    pairs.sort((a, b) => a.k - b.k),
  )
  work.customDistribution = true
}
