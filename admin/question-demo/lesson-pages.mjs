import { points } from '../../demos/question-studio/model.mjs'
import { candidate } from '../../demos/question-studio/activity-data.mjs'
import { choicesAt, insertedAt, insertQuestions, lessonPoints } from './lesson.mjs'

const pointFor = (db, page) => lessonPoints(db).find((p) => points[p][1] === page)
function questionView(q) {
  const { id, kind, prompt, options, difficulty, status, knowledge_point_ids, usage } = candidate(q)
  return {
    id,
    kind,
    prompt,
    options: options ?? [],
    difficulty,
    status,
    knowledge_point_ids,
    usage,
    title: q.stem,
    explanation: q.explain,
    source_page_no: points[q.p][1],
  }
}

// Existing previews store the ordered IDs only. Extra metadata is needed only
// when the teacher names a page, moves it or picks from another topic.
export function exercisePages(db) {
  return lessonPoints(db).flatMap((p) => {
    const questions = insertedAt(db, p)
    if (!questions.length) return []
    const no = points[p][1],
      info = db.lessonDetails?.[no]
    const kp = info ? info.knowledge_point_id : p
    return [
      {
        id: no,
        material_id: 8,
        after_page_no: no,
        sort_order: 0,
        block_type: 'exercise',
        title: info?.title || points[p][0] + ' · 随堂练习',
        knowledge_point_id: kp,
        knowledge_point_title: points[kp]?.[0] ?? null,
        review_page_no: info?.review_page_no ?? no,
        config: { question_ids: questions.map((q) => q.id) },
        questions: questions.map(questionView),
        missing_question_ids: [],
      },
    ]
  })
}
function savePage(db, id, body) {
  const existing = exercisePages(db)
  const old = existing.find((item) => item.id === id)
  if (id != null && !old) throw Error('原随堂练习已移除，请重新选页。')
  const no = body?.after_page_no
  if (body && !pointFor(db, no)) throw Error('请选择课件中的有效页码。')
  if (existing.some((item) => item.id !== id && item.after_page_no === no))
    throw Error('这一页已有随堂练习，请直接编辑该练习。')
  const ids = body?.config?.question_ids ?? []
  const before = old?.config.question_ids ?? []
  if (body) {
    const eligible = new Set([
      ...before,
      ...lessonPoints(db).flatMap((p) => choicesAt(db, p).map((q) => q.id)),
    ])
    if (
      !ids.length ||
      ids.length > 5 ||
      new Set(ids).size !== ids.length ||
      ids.some((q) => !eligible.has(q))
    )
      throw Error('请选择 1 至 5 道可用的题目，题目不能重复。')
  }
  db.lessonLocations ??= {}
  db.lessonDetails ??= {}
  db.inserted = db.inserted.filter((q) => !before.includes(q))
  for (const q of before) delete db.lessonLocations[q]
  if (old) delete db.lessonDetails[id]
  if (body) {
    db.inserted.push(...ids)
    for (const q of ids) db.lessonLocations[q] = pointFor(db, no)
    db.lessonDetails[no] = {
      title: body.title,
      knowledge_point_id: body.knowledge_point_id,
      review_page_no: body.review_page_no,
    }
  }
  db.revision++
  return body ? exercisePages(db).find((item) => item.id === no) : { ok: true }
}
export function exerciseService(db, route, method, body, param) {
  if (!route && method === 'GET') return { material_id: 8, total_pages: 32, items: exercisePages(db) }
  if (route === '/candidate-questions' && method === 'GET') {
    const point = Number(param('knowledge_point_id'))
    const search = param('search')?.trim().toLowerCase()
    const kind = param('kind')
    const items = lessonPoints(db)
      .filter((p) => !point || p === point)
      .flatMap((p) => choicesAt(db, p))
      .map(questionView)
      .filter((q) => (!kind || kind === q.kind) && (!search || q.prompt.toLowerCase().includes(search)))
    return { items: items.slice(0, Number(param('limit')) || 100) }
  }
  if (!route && method === 'POST') return savePage(db, null, body)
  if (/^\/\d+$/.test(route)) {
    const id = Number(route.slice(1))
    if (method === 'PUT') return savePage(db, id, body)
    if (method === 'DELETE') return savePage(db, id, null)
  }
}

export function pageSnapshot(item) {
  if (!item) return null
  return JSON.stringify([item.title, item.knowledge_point_id, item.review_page_no, item.config.question_ids])
}

// Honor the native panel's unsaved question selection, title and review page.
// A stale suspended job must never overwrite subsequent edits to a slide.
export function placeLesson(db, t, ids) {
  const draft = t.lessonDraft
  let count
  if (draft) {
    const existing = exercisePages(db).find((item) => item.id === draft.insertedPageId)
    if (draft.insertedPageId != null && (!existing || pageSnapshot(existing) !== draft.previousPage)) return 0
    const merged = [...draft.existingQuestionIds, ...ids]
    try {
      const item = savePage(db, draft.insertedPageId, {
        after_page_no: draft.afterPageNo,
        title: draft.title,
        knowledge_point_id: draft.knowledgePointId,
        review_page_no: draft.reviewPageNo,
        config: { question_ids: merged },
      })
      draft.insertedPageId = item.id
      draft.previousPage = pageSnapshot(item)
      draft.existingQuestionIds = merged
      count = ids.length
    } catch {
      return 0
    }
  } else {
    count = insertQuestions(db, ids).length
  }
  if (count)
    db.lessonResult = {
      ids,
      seq: (db.lessonResult?.seq || 0) + 1,
      pageId: draft?.afterPageNo ?? (t.id === 'single' ? t.slide : null),
    }
  return count
}
