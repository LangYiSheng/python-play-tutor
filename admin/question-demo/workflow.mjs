import { sections, bankChapter } from './library.mjs'
import { selectTopics } from './bank-distribution.mjs'
import { initLesson, insertedAt, choicesAt } from './lesson.mjs'
import { placeLesson, exercisePages, pageSnapshot } from './lesson-pages.mjs'
import { hasSlots, retainSources } from './references.mjs'
import { upgradePreview, passBatch, hasPassed } from './queue.mjs'
import { freshActivity, nativeId, placeRequests } from '../../demos/question-studio/activity-data.mjs'
import {
  acceptBatch,
  additional,
  advance,
  attach,
  batches,
  findTask,
  forSource,
  launchJob,
  normalize,
  putSource,
  sources,
  visit,
  taskState,
} from '../../demos/question-studio/tasks.mjs'
import {
  seed,
  makeSlot,
  plan,
  points,
  seedWork,
  isSlide,
  start,
  pending,
  gaps,
} from '../../demos/question-studio/model.mjs'

export const kindOf = (id) =>
  ({ goals: 'objective', fixed: 'objective', exam: 'assessment', coding: 'programming' })[id]
export const host = (db) => db.works[db.id]
export const task = (db) => findTask(db, db.panel) || host(db)
export const stageOf = (t) =>
  t.running || t.mode === 'config' || t.mode === 'trial'
    ? 2
    : t.mode === 'review' || t.mode === 'finish' || t.finished
      ? 3
      : 1
export const inFlight = (db) => batches(db).some((t) => t.running)
// Keep just enough examples to exercise the picker. A clean session has no past jobs
// or assigned work, even if the previous preview had filled every slot.
export function initial(previous, empty = false) {
  const db = seed()
  Object.assign(db, {
    demoVersion: 2,
    revision: (previous?.revision || 0) + 1,
    step: 0,
    activities: [],
    drafts: [],
    inserted: [],
    completed: [],
    panel: null,
    view: 'chapter',
    id: 'goals',
    scripts: previous?.scripts,
  })
  for (const key of ['templates', 'nextTemplate', 'defaultId']) {
    if (previous?.[key] != null) db[key] = previous[key]
  }
  for (const w of Object.values(db.works)) {
    w.mode = ''
    if (nativeId(w.id)) db.works[w.id] = freshActivity(w.id)
  }
  db.bank = empty
    ? []
    : db.bank.map((q, i) => ({
        ...q,
        use: [0, 3, 5].includes(i) ? '测验专用' : '通用',
        difficulty: ['基础', '适中', '基础', '适中', '挑战'][i % 5],
      }))
  return upgradePreview(normalize(db))
}

export function loadPreview(saved) {
  return saved?.demoVersion === 2 ? upgradePreview(normalize(saved)) : initial(saved)
}
export function remember(w, state) {
  if (!state) return
  w.assembly = globalThis.structuredClone(state)
  w.title = state.title
  w.saved = true
}
export function stashPlan(w, state) {
  if (
    w.assembly ||
    w.mode ||
    state.reassembled ||
    state.freshOnly ||
    state.manual ||
    state.allocation ||
    state.selected.length
  ) {
    remember(w, state)
  }
}
export function closeFlow(db) {
  db.step = 0
  db.view = 'chapter'
  db.panel = null
}
export function resume(db, origin, batch = null, step) {
  visit(db, origin, batch)
  db.step = step ?? stageOf(task(db))
}
export function openActivity(db, kind, editing) {
  const id = kind === 'assessment' ? 'exam' : kind === 'programming' ? 'coding' : 'goals'
  const existing = editing && sources(db).find((t) => t.activityId === editing.id)
  if (existing) return resume(db, existing.origin, existing.mode ? existing.batch : null, 1)
  const w = freshActivity(id)
  putSource(db, w)
  normalize(db)
  resume(db, w.origin, null, 1)
}
export function launchOther(db, id, p = null, preset = {}) {
  if (!['kp', 'bank', 'single', 'batch'].includes(id)) return
  const w = seedWork(id)
  if (isSlide(id)) {
    if (preset.draft) {
      const draft = preset.draft
      const before = exercisePages(db).find((item) => item.id === draft.insertedPageId)
      w.lessonDraft = { ...draft, previousPage: pageSnapshot(before) }
    }
    initLesson(db, w, p)
  }
  if (id === 'kp') {
    p ??= 50
    w.scope = [p]
    w.slide = points[p][1]
    for (const s of w.slots) s.p = p
  }
  if (id === 'bank') {
    const section =
      sections.find((s) => s.id === (p ? bankChapter(p) : preset.chapter)) || sections.find((s) => s.id === 5)
    w.scope = p && section.topics.includes(p) ? [p] : [...section.topics]
    if (Number.isInteger(preset.kind) && preset.kind >= 0 && preset.kind < 10) {
      w.slots = w.scope.map((point) => makeSlot(w, preset.kind, point))
      w.targets = w.slots.map((s) => s.id)
    }
    if (preset.use === '测验专用' && !w.slots.some((s) => [4, 5, 6].includes(s.k))) w.use = '测验专用'
    selectTopics(w, w.scope)
  }
  putSource(db, w)
  normalize(db)
  resume(db, w.origin, null, 1)
}
export function switchMode(db, state) {
  const from = host(db),
    id = from.id === 'goals' ? 'fixed' : 'goals'
  from.pair ??= from.origin
  stashPlan(from, state)
  const pair = sources(db).find((t) => t.id === id && t.pair === from.pair)
  const target = pair || Object.assign(freshActivity(id), { pair: from.pair })
  target.heading = {
    title: state.title,
    required: state.required,
    studentMaxPercent: state.studentMaxPercent,
  }
  if (target.assembly) {
    Object.assign(target.assembly, target.heading)
    target.assembly.manual = state.manual
    target.assembly.mode = id
  }
  target.manual = state.manual
  from.inactivePlan = true
  target.inactivePlan = false
  putSource(db, target)
  normalize(db)
  resume(db, target.origin, target.mode ? target.batch : null, 1)
}
export function lessonProblem(db, w) {
  if (!w.scope.length) return '请选择要插入练习的课件页'
  for (const p of w.scope) {
    const page = '第 ' + points[p][1] + ' 页'
    const rows = w.slots.filter((s) => s.p === p)
    if (!rows.length) return page + ' 还没配题'
    if (rows.length + (w.lessonDraft?.existingQuestionIds.length ?? insertedAt(db, p).length) > 5)
      return page + ' 最多插入 5 道题'
    const available = choicesAt(db, p, w)
    if (rows.some((s) => s.ready && !available.some((q) => q.id === s.ready.id && q.k === s.k)))
      return page + ' 的题库题已不可用，请重新选题'
  }
  return ''
}

export function insertReady(db) {
  const w = host(db)
  if (db.step !== 1 || !w.lesson || w.finished || w.slots.some((s) => !s.ready) || lessonProblem(db, w))
    return 0
  const added = placeLesson(
    db,
    w,
    w.slots.map((s) => s.ready.id),
  )
  if (!added) return 0
  w.finished = true
  w.mode = ''
  w.saved = false
  db.revision++
  closeFlow(db)
  return added
}
export function startBatch(db, request, state) {
  const w = host(db)
  remember(w, state)
  if (w.mode && (w.running || pending(w).length || w.trial || w.recent.length)) {
    db.panel = w.batch
    db.step = stageOf(w)
    return
  }
  const prior = w.mode ? w.batch : null
  // Match requirements by topic, type and occurrence even if the plan was reordered.
  const notes = new Map()
  for (const { p, k, note, template, refs } of plan(w)) {
    const key = p + ':' + k
    if (!notes.has(key)) notes.set(key, [])
    notes.get(key).push({ note, template, refs })
  }
  const prompt = prior && { body: w.body, template: w.template, refs: w.refs }
  if (nativeId(w.id)) {
    placeRequests(w, request, state, db)
  } else {
    const tpl = db.templates.find((t) => t.id === db.defaultId)
    w.template = tpl.id
    w.body = tpl.text
    start(w, gaps(w), '按计划出题')
  }
  if (!plan(w).length) {
    w.mode = ''
    w.finished = true
    db.step = 3
    db.panel = null
    return
  }
  if (prompt) {
    Object.assign(w, prompt)
    for (const slot of plan(w)) {
      const saved = notes.get(slot.p + ':' + slot.k)?.shift()
      if (saved?.note) Object.assign(slot, saved)
    }
  }
  w.finished = false
  w.receipt = null
  if (!prior) attach(db, w)
  db.panel = w.batch
  db.step = 2
}
export function addAlternative(db) {
  const t = task(db)
  if (!nativeId(t.id)) return
  if (!plan(t).length && !t.slots.length) return
  additional(db, t)
  task(db).finished = false
  db.step = 2
}
export function run(db, trial = false, selectedId) {
  const t = task(db)
  if (!t.body.trim() || t.running || hasSlots(t.body) || plan(t).some((s) => !s.q && hasSlots(s.note))) return
  if (trial && selectedId != null && !plan(t).some((s) => s.id === selectedId && !s.q)) return
  t.trial = null
  t.mode = 'config'
  launchJob(t, trial)
  if (trial && selectedId != null && t.running) t.running.ids = [selectedId]
  if (!t.running) t.mode = 'review'
  db.step = t.running ? 2 : 3
}
export function tick(db) {
  const active = batches(db).filter((t) => t.running)
  const prior = new Set(active.flatMap((t) => pending(t).map((s) => s.q)))
  advance(db)
  for (const t of active) {
    if (t.trial?.q) retainSources(t, t.trial, t.trial.q)
    for (const s of pending(t)) if (!prior.has(s.q)) retainSources(t, s, s.q)
  }
  if (db.step === 2 && task(db).mode === 'review' && !task(db).running) db.step = 3
}
// The explicit scope prevents a repeated partial save from accepting the rest.
export function approveAndStore(db, batch, scope = 'all') {
  const t = task(db)
  if (db.step !== 3 || t.batch !== batch || t.mode !== 'review' || t.running) return 0
  if (scope === 'all') passBatch(t)
  else if (scope !== 'approved') return 0
  const count = pending(t).filter(hasPassed).length
  if (!count) return 0
  finishBatch(db)
  if (t.mode) {
    t.current = pending(t)[0]?.id
  } else if (!t.alternative && !nativeId(t.id)) closeFlow(db)
  return count
}
export function finishBatch(db) {
  const w = host(db),
    t = task(db)
  if (t.running || t.mode !== 'review' || !pending(t).some(hasPassed)) return
  for (const s of pending(t)) if (s.excluded || s.q.risk) s.q.approved = false
  const previous = t.recent
  t.mode = 'finish'
  acceptBatch(db, t, true)
  if (t.imported) {
    for (const q of db.bank) if (t.recent.includes(q.id)) q.origin = '导入'
  }
  if (!t.bankOnly && isSlide(t.id)) {
    // On a partial review insert the teacher's bank picks once. Never put them
    // back on the slide if the teacher removed one before the next review.
    const ids =
      t.lesson && !previous.length ? t.slots.filter((s) => s.ready).map((s) => s.ready.id) : t.recent
    t.placement = { added: placeLesson(db, t, ids), total: ids.length }
  }
  t.recent = [...previous, ...t.recent]
  if (!t.alternative) {
    w.receipt.count = t.recent.length
    if (w.assembly && w.id !== 'goals') {
      w.receipt.filled = w.assembly.selected.filter((id) => t.recent.includes(id)).length
    }
  }
  if (!t.mode && plan(t).length) t.mode = 'config'
  if (t.mode) db.panel = t.batch
  else {
    t.finished = true
    // Keep a light receipt for this batch even if a later one reuses its worksheet.
    db.completed ??= []
    const { id, origin, batch, title, scope, slide, alternative, bankOnly, replaceAll, recent } = t
    db.completed.unshift({
      id,
      origin,
      batch,
      title,
      scope,
      slide,
      alternative,
      bankOnly,
      replaceAll,
      recent,
      finished: true,
    })
    db.panel = t.alternative && w.mode ? w.batch : null
  }
  db.step = t.alternative && !t.mode ? stageOf(w) : stageOf(t)
  db.revision++
  w.saved = true
}
export function save(db, state, publish) {
  const w = host(db)
  remember(w, state)
  const goals = w.id === 'goals'
  const previous = db.activities.find((a) => a.id === w.activityId)
  if (!publish && ((!previous && w.id === 'exam') || previous?.published)) {
    w.personal = true
  } else {
    const id = w.activityId || 'local-' + db.seq++
    const item = {
      id,
      chapter_id: 5,
      title: state.title,
      kind: w.id === 'exam' ? 'assessment' : 'practice',
      practice_kind: w.id === 'coding' ? 'programming' : 'objective',
      required: state.required,
      assistant_allowed: w.id !== 'exam',
      published: publish,
      order_index: previous?.order_index ?? db.activities.length + 1,
      owner_id: 8,
      npc_key: null,
      knowledge_point_ids: state.selectedKpIds,
      question_ids: goals ? [] : state.selected,
      practice_rules: goals
        ? {
            student_max_percent: state.studentMaxPercent,
            target_seconds: state.minutes * 60,
            goals: state.selectedKpIds.map((id) => state.goalsMap[id]).filter(Boolean),
          }
        : null,
    }
    if (previous) Object.assign(previous, item)
    else db.activities.push(item)
    w.activityId = id
    w.saved = true
    w.personal = false
    w.published = publish
  }
  db.revision++
  closeFlow(db)
}
export function currentJobs(db) {
  const works = sources(db)
  const activePairs = new Set(
    works.filter((t) => t.pair && !t.inactivePlan && (t.mode || t.saved || t.activityId)).map((t) => t.pair),
  )
  const drafts = works.filter(
    (t) =>
      t.saved &&
      !(t.inactivePlan && activePairs.has(t.pair)) &&
      !t.mode &&
      (t.personal || (!t.published && !t.activityId)) &&
      !forSource(db, t).some((x) => x.mode) &&
      (nativeId(t.id) || !t.finished),
  )
  return [...batches(db).filter((t) => t.mode), ...drafts]
}
export const stateLabel = (t) =>
  t.mode ? taskState(t) : t.personal ? '已存草稿' : t.finished ? '待确认' : '配题草稿'
export function resize(w, k, count) {
  const keep = w.slots.filter((s) => s.k !== k || s.ready)
  const ofKind = w.slots.filter((s) => s.k === k && !s.ready).slice(0, count)
  while (ofKind.length < count)
    ofKind.push(makeSlot(w, k, w.scope[(keep.length + ofKind.length) % w.scope.length]))
  w.slots = [...keep, ...ofKind].sort((a, b) => a.k - b.k)
}
