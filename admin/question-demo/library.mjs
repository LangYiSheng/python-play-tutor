import {
  chapters,
  chapter,
  pointIds,
  points,
  kinds,
  seedWork,
  start,
  makeSlot,
} from '../../demos/question-studio/model.mjs'
import { sources, normalize } from '../../demos/question-studio/tasks.mjs'

export const sections = Object.entries(chapters).map(([num, label]) => ({
  id: Number(num),
  label: label.replace('　', ' · '),
  name: label.split('　')[1],
  topics: pointIds(Number(num)),
}))
export const topics = sections.flatMap((s) => s.topics)
// A topic's position in the course directory is independent of its database id.
const directory = new Map(
  sections.flatMap((s) => s.topics.map((p, i) => [p, { chapter: s.id, number: s.id + '.' + (i + 1) }])),
)
export const bankChapter = (p) => directory.get(Number(p))?.chapter ?? (chapter(p) || 5)
export const topicNumber = (p) => directory.get(Number(p)).number
export function topicTitle(p) {
  return topicNumber(p) + ' ' + points[p][0]
}
export const sourceName = (q) =>
  q.origin === 'AI 出题' ? 'AI 生成' : q.origin === '题库' ? '示例' : q.origin
export const isPracticeOnly = (q) => q.k >= 4 && q.k <= 6
export function libraryRows(db) {
  const uses = new Map()
  const excludedFromPractice = new Set(db.inserted)
  function link(id, label) {
    if (!uses.has(id)) uses.set(id, new Set())
    uses.get(id).add(label)
  }
  for (const id of db.inserted) link(id, '随堂练习')
  for (const a of db.activities)
    for (const id of a.question_ids) {
      link(id, a.title)
      if (a.published && a.kind === 'assessment') excludedFromPractice.add(id)
    }
  for (const w of sources(db)) {
    if (w.assembly && !w.published)
      for (const id of w.assembly.selected) link(id, w.assembly.title + '（草稿）')
  }
  return db.bank.map((q) => ({
    ...q,
    refsIn: [...(uses.get(q.id) || [])],
    source: sourceName(q),
    canPractice: q.use === '通用' && !excludedFromPractice.has(q.id),
  }))
}
function totals(rows, keys, byChapter) {
  const counts = new Map(keys.map((key) => [key, { counts: kinds.map(() => 0), total: 0 }]))
  for (const q of rows) {
    const row = counts.get(byChapter ? bankChapter(q.p) : q.p)
    if (row && q.k >= 0 && q.k < kinds.length) {
      row.counts[q.k]++
      row.total++
    }
  }
  return counts
}
export function matrixFor(rows, chapterId) {
  const ids = chapterId ? sections.find((s) => s.id === Number(chapterId))?.topics || [] : topics
  const counts = totals(rows, ids, false)
  return ids.map((p) => ({ p, ...counts.get(p) }))
}
export const matrixStart = { query: '', coverage: 'all', page: 1, size: 10 }
export function distribution(rows, filter, state = matrixStart) {
  const summary = !filter.chapter
  let lines
  if (summary) {
    const counts = totals(
      rows,
      sections.map((s) => s.id),
      true,
    )
    lines = sections.map((s) => ({ id: s.id, title: s.label, ...counts.get(s.id) }))
  } else {
    lines = matrixFor(rows, filter.chapter).map((row) => ({ id: row.p, title: topicTitle(row.p), ...row }))
  }
  const large = lines.length > 10
  const query = state.query.normalize('NFKC').trim().toLowerCase()
  const matches = large
    ? lines.filter((row) => {
        const name = summary ? row.id + ' ' + row.title : row.title
        if (query && !name.normalize('NFKC').toLowerCase().includes(query)) return false
        const amount =
          filter.kind === 'python'
            ? row.counts.slice(7).reduce((a, b) => a + b, 0)
            : filter.kind !== ''
              ? row.counts[+filter.kind]
              : row.total
        return state.coverage === 'all' || (state.coverage === 'empty' ? amount === 0 : amount > 0)
      })
    : lines
  const selected = matches.findIndex((row) => row.p === Number(filter.topic))
  const page =
    selected >= 0
      ? Math.floor(selected / state.size) + 1
      : Math.max(1, Math.min(state.page, Math.ceil(matches.length / state.size)))
  const start = (page - 1) * state.size
  return { summary, large, matches, page, visible: matches.slice(start, start + state.size) }
}
export const emptyFilter = {
  chapter: '',
  q: '',
  topic: '',
  kind: '',
  level: '',
  use: '',
  origin: '',
  used: '',
}
export function filterBank(rows, filter) {
  const { q, topic, kind, level, use, origin, used } = filter
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => {
    if (filter.chapter && bankChapter(r.p) !== Number(filter.chapter)) return false
    if (topic && r.p !== Number(topic)) return false
    if (kind && (kind === 'python' ? r.k < 7 : r.k !== Number(kind))) return false
    if (level && r.difficulty !== level) return false
    if (use === '可用于练习' ? !r.canPractice : use && use !== (isPracticeOnly(r) ? '仅练习' : r.use))
      return false
    if (origin && origin !== r.source) return false
    if (used && (used === 'yes') !== Boolean(r.refsIn.length)) return false
    if (!words.length) return true
    const text = [
      r.id,
      r.stem,
      r.code,
      ...(r.blocks || []),
      ...(r.pair || []),
      ...(r.opts || []),
      points[r.p][0],
      kinds[r.k],
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}
export function editLibrary(db, ids, operation) {
  const editable = new Set(
    libraryRows(db)
      .filter((q) => ids.includes(q.id) && !q.refsIn.length)
      .map((q) => q.id),
  )
  if (!editable.size || editable.size !== ids.length) return false
  if (operation === 'delete') db.bank = db.bank.filter((q) => !editable.has(q.id))
  else {
    if (!['通用', '测验专用'].includes(operation)) return false
    if (operation === '测验专用' && db.bank.some((q) => editable.has(q.id) && isPracticeOnly(q))) return false
    for (const q of db.bank) if (editable.has(q.id)) q.use = operation
  }
  db.revision++
  return true
}
export function putQuestion(db, draft) {
  const q = { ...draft }
  delete q.refsIn
  delete q.source
  delete q.canPractice
  if (!q.stem.trim() || !q.answer.trim() || !topics.includes(q.p)) return
  if (q.k >= 8 || (q.k === 7 && !q.reference)) q.reference = q.answer
  if (q.id) {
    const before = libraryRows(db).find((row) => row.id === q.id)
    if (!before || before.refsIn.length) return
    Object.assign(
      db.bank.find((row) => row.id === q.id),
      q,
    )
  } else {
    Object.assign(q, { id: 'Q' + db.seq++, origin: '手动创建', approved: true })
    db.bank.unshift(q)
  }
  db.revision++
  return q.id
}

// Imported examples stay in a review task until the teacher accepts them.
export function importDrafts(db, { items, skip_existing, default_chapter_id }) {
  const result = { created: 0, skipped: 0, created_ids: [], skipped_ids: [], errors: [] }
  const task = seedWork('bank')
  task.slots = []
  task.title = '导入编程题'
  task.imported = true
  const prior = [...db.bank, ...sources(db).flatMap((w) => w.slots.map((s) => s.q).filter(Boolean))]
  const text = (x) => (typeof x === 'string' ? x.trim() : '')
  items.forEach((item, index) => {
    const id = text(item?.id) || '第 ' + (index + 1) + ' 题'
    const error = (detail) => result.errors.push({ id, index: index + 1, detail })
    const stem = text(item?.prompt) || text(item?.title)
    const answer = text(item?.answer?.reference_solution) || text(item?.reference_solution)
    if (!stem || !answer) return error('请补充题干 prompt 和参考程序 reference_solution。')
    const ch = Number(item.chapter_order || item.chapter_id || default_chapter_id)
    if (ch && !sections.some((s) => s.id === ch)) return error('演示仅支持第四至六章。')
    const ref = Array.isArray(item.knowledge_point_ids) ? item.knowledge_point_ids[0] : undefined
    const title = Array.isArray(item.knowledge_points) ? item.knowledge_points[0] : undefined
    const p = ref ? Number(ref) : title ? topics.find((n) => points[n][0] === title) : (ch || 5) * 10
    if (!topics.includes(p) || (ch && bankChapter(p) !== ch)) return error('请使用本章节中的知识点。')
    const duplicate = prior.some(
      (q) => (q.importId && q.importId === text(item.id)) || (q.stem === stem && q.answer === answer),
    )
    if (duplicate) {
      if (!skip_existing) return error('已有相同编号或内容的题目。')
      result.skipped_ids.push(id)
      return
    }
    const sample = item.samples?.[0]
    if (!sample || sample.input == null || sample.expected_output == null)
      return error('请提供公开样例 samples，包含 input 和 expected_output。')
    const k = { fill_code: 7, debug: 8, design: 9 }[item.coding_type ?? item.source?.coding_type] ?? 9
    if (!Number.isInteger(k)) return error('题型无效。')
    const slot = makeSlot(task, k, p)
    slot.q = {
      k,
      p,
      stem,
      answer,
      reference: answer,
      importId: text(item.id),
      code: text(item.starter_code),
      sample: '输入： ' + sample.input + '\n输出： ' + sample.expected_output,
      explain: text(item.explanation) || text(item.source?.explanation) || '请结合参考程序核对公开样例。',
      difficulty: item.difficulty === '易' ? '基础' : item.difficulty === '难' ? '挑战' : '适中',
      use: item.usage === 'assessment' ? '测验专用' : '通用',
      revision: 0,
      refs: [],
      risk: false,
      approved: false,
      origin: '导入',
    }
    task.slots.push(slot)
    prior.push(slot.q)
    result.created_ids.push(id)
  })
  result.skipped = result.skipped_ids.length
  result.created = task.slots.length
  if (result.created) {
    task.scope = [...new Set(task.slots.map((s) => s.p))]
    start(task, task.slots, '导入编程题')
    task.mode = 'review'
    db.parked.push(task)
    normalize(db)
    db.revision++
  }
  return result
}
