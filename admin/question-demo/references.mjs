import { chapter, chapters, points, pointIds } from '../../demos/question-studio/model.mjs'
// Only chapter 5 has a courseware deck in the demo. Other chapters have topics only.
export const topicIds = pointIds(5)
const availableTopics = [...topicIds, ...pointIds(4), ...pointIds(6)]
const available = (kind, p) => (kind === 'point' ? availableTopics : topicIds).includes(p)
export const types = { page: '课件页', point: '知识点', quote: '原文' }
export const token = (kind, p) => '⟦' + kind + ':' + p + '⟧'

const normalizeSearch = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
export function referenceResults(kind = 'all', query = '', focusPoint) {
  const keys = kind === 'all' ? Object.keys(types) : [kind]
  const ids = availableTopics.includes(focusPoint)
    ? [focusPoint, ...availableTopics.filter((p) => p !== focusPoint)]
    : availableTopics
  const term = normalizeSearch(query)
  return ids.flatMap((p) => {
    const [title, number, excerpt] = points[p]
    const page = topicIds.includes(p) ? number : null
    const section = chapters[chapter(p)]
    return keys
      .filter((key) => {
        if (!available(key, p)) return false
        const text = [title, section, types[key]]
        if (page) text.push('第' + page + '页', 'P' + page)
        if (key !== 'point') text.push(excerpt, '循环结构.pptx')
        return text.some((part) => normalizeSearch(part).includes(term))
      })
      .map((key) => ({ kind: key, p, title, page, excerpt, section }))
  })
}

const markers = /⟦(page|point|quote):(\??\d+)⟧/g
export function segments(input = '') {
  const parts = []
  let start = 0
  for (const m of input.matchAll(markers)) {
    if (start < m.index) parts.push({ text: input.slice(start, m.index) })
    const kind = m[1],
      p = Number(m[2]),
      missing = !available(kind, p)
    const label = missing
      ? '选择' + types[kind]
      : kind === 'point'
        ? points[p][0]
        : kind === 'page'
          ? '第 ' + points[p][1] + ' 页 · ' + points[p][0]
          : '“' + points[p][2].slice(0, 14) + '…”'
    parts.push({ text: m[0], kind, p, missing, label })
    start = m.index + m[0].length
  }
  if (start < input.length) parts.push({ text: input.slice(start) })
  return parts
}
export function reusable(input) {
  let seq = 0
  return input.replace(markers, (_, kind) => token(kind, '?' + ++seq))
}
export const hasSlots = (text) => segments(text).some((x) => x.missing)
export const labels = (text) =>
  segments(text)
    .map((x) => x.label || x.text)
    .join('')
export const sources = (text) => [
  ...new Set(
    segments(text)
      .filter((x) => x.kind && !x.missing)
      .map((x) => x.p),
  ),
]
export const printable = (text) =>
  segments(text)
    .map((x) =>
      x.kind && !x.missing
        ? '【' + types[x.kind] + ' · ' + x.label + '】' + points[x.p][2]
        : x.label || x.text,
    )
    .join('')
export function promptFor(t, s) {
  return [t.body, s.note].filter(Boolean).join('\n')
}
export function retainSources(t, s, q) {
  const prompt = promptFor(t, s)
  q.hint = printable(prompt)
  q.refs = sources(prompt)
  return q
}
export function saveTemplate(db, { id, name, text, isDefault }) {
  const existing = db.templates.find((x) => x.id === id && x.scope === '我的')
  const target = existing || { id: db.nextTemplate++, history: [], scope: '我的' }
  if (existing) target.history.unshift({ text: target.text, name: target.name })
  else db.templates.push(target)
  target.text = reusable(text.trim())
  target.name = name.trim()
  if (isDefault) db.defaultId = target.id
  return target
}
