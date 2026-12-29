import { chapter, makeSlot, pointIds, points } from '../../demos/question-studio/model.mjs'

const pageLimit = 5
const basic = (k) => Number.isInteger(k) && k >= 0 && k <= 3
const realId = (id) => typeof id === 'string' && id.length > 0 && !id.startsWith('Kbatch')

// One topic identifies one page in the demo. Older previews predate the script list.
function pages(db) {
  const deck = db.scripts?.[0]
  const section = deck?.chapter_id ?? 5
  const rows = deck?.pages ?? pointIds(section).map((p) => ({ p, page: points[p][1] }))
  return rows
    .filter(({ p }) => points[p] && chapter(p) === section)
    .sort((a, b) => a.page - b.page)
}

export function lessonPoints(db) {
  return [...new Set(pages(db).map(({ p }) => p))]
}

export function insertedAt(db, p) {
  if (!lessonPoints(db).includes(p)) return []
  const byId = new Map(
    db.bank
      .filter((q) => (db.lessonLocations?.[q.id] ?? q.p) === p && basic(q.k) && realId(q.id))
      .map((q) => [q.id, q]),
  )
  return [...new Set(db.inserted)].map((id) => byId.get(id)).filter(Boolean)
}

// Resolve IDs against the live bank again on insertion. A question may have
// been removed, reserved for a test or selected in another plan in the meantime.
function available(db, w) {
  const scope = new Set(lessonPoints(db))
  const used = new Set(db.inserted)
  if (w?.id === 'single') {
    for (const id of w.lessonDraft?.existingQuestionIds ?? []) used.add(id)
  }
  for (const activity of db.activities ?? []) {
    for (const id of activity.question_ids ?? []) used.add(id)
  }
  const choices = new Map()
  for (const q of db.bank) {
    if (!realId(q.id) || !scope.has(q.p) || !basic(q.k) || used.has(q.id)) continue
    if (!q.approved || q.risk || (q.status && q.status !== 'ready')) continue
    if (q.use === '测验专用' || q.inExam || q.inPractice || q.inSlide) continue
    choices.set(q.id, q)
  }
  return choices
}

export function choicesAt(db, p, w) {
  return [...available(db, w).values()].filter((q) => q.p === p)
}

function sync(db, w) {
  const ordered = pages(db)
  w.scope = [...new Set(ordered.map(({ p }) => p))].filter((p) => w.scope.includes(p))
  w.slots.sort((a, b) => w.scope.indexOf(a.p) - w.scope.indexOf(b.p))
  w.targets = w.slots.filter((s) => !s.ready).map((s) => s.id)
  w.slide = ordered.find(({ p }) => p === w.scope[0])?.page ?? ordered[0]?.page ?? w.slide
}

function room(db, w, p) {
  // A new exercise can follow a slide that already has a full exercise.
  const existing = w.id === 'single' ? w.lessonDraft?.existingQuestionIds : null
  return pageLimit - (existing ?? insertedAt(db, p)).length - w.slots.filter((s) => s.p === p).length
}

// Restore the teacher's own picks first. A newly added slot of the same type
// must not take a saved question, even after the worksheet was reloaded.
function useBank(db, w, slots) {
  const pool = available(db, w)
  for (const s of w.slots) if (s.ready) pool.delete(s.ready.id)
  for (const s of slots) {
    const saved = pool.get(s.lessonPick)
    if (saved && saved.p === s.p && saved.k === s.k) {
      s.ready = saved
      pool.delete(saved.id)
    }
  }
  for (const s of slots) {
    // null records an explicit AI slot, undefined means a new slot.
    if (!s.ready && s.lessonPick !== null) {
      for (const q of pool.values()) {
        if (q.p !== s.p || q.k !== s.k) continue
        s.ready = q
        pool.delete(q.id)
        break
      }
    }
    delete s.lessonPick
  }
}

export function setLessonSource(db, w, allNew) {
  if (!w.lesson || !!w.allNew === allNew || w.running || w.trial || w.alternative || w.finished) return
  if (w.recent?.length || w.slots.some((s) => s.q)) return
  w.allNew = allNew
  if (allNew) {
    for (const s of w.slots) {
      s.lessonPick = s.ready?.id ?? null
      delete s.ready
    }
  } else useBank(db, w, w.slots)
  sync(db, w)
}

function recommend(db, w, p) {
  const k = lessonPoints(db).indexOf(p) % 4
  const pool = w.allNew ? [] : choicesAt(db, p)
  const selected = pool.find((q) => q.k === k) ?? pool[0]
  const slot = makeSlot(w, selected?.k ?? k, p)
  if (selected) slot.ready = selected
  w.slots.push(slot)
}

export function initLesson(db, w, p) {
  w.lesson = true
  w.allNew = w.id === 'single'
  w.previewPoint = p
  w.seq ??= 0
  w.slots = []
  const topics = lessonPoints(db)
  if (w.id === 'single') {
    const point = topics.includes(p) ? p : topics.includes(50) ? 50 : topics[0]
    w.scope = point == null ? [] : [point]
    if (point != null && room(db, w, point) > 0) w.slots.push(makeSlot(w, 0, point))
  } else {
    w.scope = topics.filter((point) => room(db, w, point) > 0)
    for (const point of w.scope) recommend(db, w, point)
  }
  sync(db, w)
}

export function togglePage(db, w, p, on) {
  if (w.id !== 'batch' || !lessonPoints(db).includes(p) || w.scope.includes(p) === on) return
  if (on) {
    if (room(db, w, p) <= 0) return
    w.scope.push(p)
    recommend(db, w, p)
  } else {
    w.scope = w.scope.filter((point) => point !== p)
    w.slots = w.slots.filter((s) => s.p !== p)
  }
  sync(db, w)
}

function canEdit(db, w, p, k) {
  return basic(k) && lessonPoints(db).includes(p) && (w.id === 'batch' || w.scope.includes(p))
}

export function setAmount(db, w, p, k, n) {
  if (!canEdit(db, w, p, k) || !Number.isFinite(n)) return
  const cell = w.slots.filter((s) => s.p === p && s.k === k)
  const count = Math.max(0, Math.min(Math.floor(n), cell.length + room(db, w, p)))
  if (cell.length === count) return
  if (count < cell.length) {
    // Remove blank slots first, then notes, keeping bank selections for last.
    const priority = (s) => (s.ready || s.lessonPick ? 2 : s.note || s.refs?.length ? 1 : 0)
    const drop = new Set(cell.sort((a, b) => priority(b) - priority(a)).slice(count))
    w.slots = w.slots.filter((s) => !drop.has(s))
  } else {
    if (!w.scope.includes(p)) w.scope.push(p)
    const added = Array.from({ length: count - cell.length }, () => makeSlot(w, k, p))
    if (!w.allNew) useBank(db, w, added)
    w.slots.push(...added)
  }
  sync(db, w)
}

export function toggleQuestion(db, w, q, on) {
  if (w.allNew) return
  const selected = w.slots.find((s) => s.ready?.id === q.id)
  if (on) {
    if (selected || !canEdit(db, w, q.p, q.k)) return
    const question = available(db, w).get(q.id)
    if (!question || question.p !== q.p || question.k !== q.k) return
    let slot = w.slots.find((s) => s.p === q.p && s.k === q.k && !s.ready && !s.q)
    if (!slot) {
      if (room(db, w, q.p) <= 0) return
      slot = makeSlot(w, q.k, q.p)
      if (!w.scope.includes(q.p)) w.scope.push(q.p)
      w.slots.push(slot)
    }
    slot.ready = question
  } else if (selected) {
    delete selected.ready
  }
  sync(db, w)
}

export function insertQuestions(db, ids) {
  const choices = available(db)
  const counts = new Map()
  const added = []
  for (const id of ids) {
    const q = choices.get(id)
    if (!q) continue
    const count = counts.get(q.p) ?? insertedAt(db, q.p).length
    if (count >= pageLimit) continue
    counts.set(q.p, count + 1)
    choices.delete(id)
    added.push(id)
  }
  if (added.length) {
    db.inserted ??= []
    db.inserted.push(...added)
  }
  return added
}

export function removeInserted(db, id) {
  if (!db.inserted?.includes(id)) return
  db.inserted = db.inserted.filter((current) => current !== id)
  if (db.lessonLocations) delete db.lessonLocations[id]
}
